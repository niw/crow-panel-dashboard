#include "xml_data.h"

#include <stdbool.h>
#include <stdlib.h>
#include <string.h>
#include <strings.h>

#include "esp_heap_caps.h"
#include "expat.h"

// Applies to elements plus attributes. The response size is already bounded by the data cache.
#define MAXIMUM_ENTRIES 4096

typedef struct {
    cJSON *node;
    cJSON *children;
    char *text;
    size_t length;
    size_t capacity;
} element_t;

typedef struct {
    XML_Parser parser;
    cJSON *root;
    element_t elements[XML_MAXIMUM_DEPTH];
    int depth;
    unsigned entries;
    bool failed;
} document_t;

static void *allocate(size_t size)
{
    return heap_caps_malloc(size, MALLOC_CAP_SPIRAM | MALLOC_CAP_8BIT);
}

static void *resize(void *memory, size_t size)
{
    return heap_caps_realloc(memory, size, MALLOC_CAP_SPIRAM | MALLOC_CAP_8BIT);
}

static void stop(document_t *document)
{
    document->failed = true;
    XML_StopParser(document->parser, XML_FALSE);
}

static void start_element(void *context, const XML_Char *name, const XML_Char **attributes)
{
    document_t *document = context;
    if (document->failed) {
        return;
    }
    if (document->depth == XML_MAXIMUM_DEPTH || ++document->entries > MAXIMUM_ENTRIES) {
        stop(document);
        return;
    }

    cJSON *node = cJSON_CreateObject();
    if (node == NULL || cJSON_AddStringToObject(node, "name", name) == NULL) {
        cJSON_Delete(node);
        stop(document);
        return;
    }
    if (document->depth == 0) {
        document->root = node;
    } else {
        element_t *parent = &document->elements[document->depth - 1];
        if (parent->children == NULL) {
            parent->children = cJSON_AddArrayToObject(parent->node, "children");
        }
        if (parent->children == NULL || !cJSON_AddItemToArray(parent->children, node)) {
            cJSON_Delete(node);
            stop(document);
            return;
        }
    }
    document->elements[document->depth++] = (element_t){.node = node};

    if (*attributes != NULL) {
        cJSON *values = cJSON_AddObjectToObject(node, "attributes");
        if (values == NULL) {
            stop(document);
            return;
        }
        for (const XML_Char **pair = attributes; *pair != NULL; pair += 2) {
            if (++document->entries > MAXIMUM_ENTRIES || cJSON_AddStringToObject(values, pair[0], pair[1]) == NULL) {
                stop(document);
                return;
            }
        }
    }
}

static void append_text(void *context, const XML_Char *text, int length)
{
    document_t *document = context;
    if (document->failed || document->depth == 0 || length == 0) {
        return;
    }
    element_t *element = &document->elements[document->depth - 1];
    size_t required = element->length + (size_t)length + 1;
    if (required > element->capacity) {
        size_t capacity = element->capacity == 0 ? 64 : element->capacity;
        while (capacity < required) {
            capacity *= 2;
        }
        char *storage = resize(element->text, capacity);
        if (storage == NULL) {
            stop(document);
            return;
        }
        element->text = storage;
        element->capacity = capacity;
    }
    memcpy(element->text + element->length, text, length);
    element->length += length;
}

static bool is_xml_space(char character)
{
    return character == ' ' || character == '\t' || character == '\n' || character == '\r';
}

static void end_element(void *context, const XML_Char *name)
{
    (void)name;
    document_t *document = context;
    if (document->failed) {
        return;
    }
    element_t *element = &document->elements[--document->depth];
    size_t first = 0;
    size_t end = element->length;
    while (first < end && is_xml_space(element->text[first])) {
        first++;
    }
    while (first < end && is_xml_space(element->text[end - 1])) {
        end--;
    }
    if (end > first) {
        element->text[end] = '\0';
        if (cJSON_AddStringToObject(element->node, "text", element->text + first) == NULL) {
            stop(document);
        }
    }
    free(element->text);
}

static void check_declaration(void *context, const XML_Char *version, const XML_Char *encoding, int standalone)
{
    (void)standalone;
    if ((version != NULL && strcmp(version, "1.0") != 0) ||
        (encoding != NULL && strcasecmp(encoding, "UTF-8") != 0)) {
        stop(context);
    }
}

static void reject_doctype(void *context, const XML_Char *name, const XML_Char *system_id,
                           const XML_Char *public_id, int has_internal_subset)
{
    (void)name;
    (void)system_id;
    (void)public_id;
    (void)has_internal_subset;
    stop(context);
}

cJSON *xml_data_parse(const char *body)
{
    const XML_Memory_Handling_Suite memory = {.malloc_fcn = allocate, .realloc_fcn = resize, .free_fcn = free};
    XML_Parser parser = XML_ParserCreate_MM("UTF-8", &memory, NULL);
    if (parser == NULL) {
        return NULL;
    }
    document_t document = {.parser = parser};
    XML_SetUserData(parser, &document);
    XML_SetElementHandler(parser, start_element, end_element);
    XML_SetCharacterDataHandler(parser, append_text);
    XML_SetXmlDeclHandler(parser, check_declaration);
    XML_SetStartDoctypeDeclHandler(parser, reject_doctype);

    enum XML_Status status = XML_Parse(parser, body, strlen(body), XML_TRUE);
    XML_ParserFree(parser);
    while (document.depth > 0) {
        free(document.elements[--document.depth].text);
    }
    if (status != XML_STATUS_OK || document.failed) {
        cJSON_Delete(document.root);
        return NULL;
    }
    return document.root;
}
