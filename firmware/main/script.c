#include "script.h"
#include "utc_offsets.h"
#include "xml_data.h"

#include <ctype.h>
#include <stdbool.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "esp_check.h"
#include "esp_heap_caps.h"
#include "images.h"
#include "lauxlib.h"
#include "lua.h"
#include "lualib.h"

// NOTE: A script runs in a sandbox: it gets only the basic, string, table, math, and UTF-8 libraries, and is
// stopped when it uses more memory or runs more instructions than these limits.
#define MEMORY_LIMIT (512 * 1024)
#define INSTRUCTION_LIMIT 2000000
#define INSTRUCTION_HOOK_INTERVAL 1000
// An XML level becomes a node object and a children array. Attributes add one more level.
#define MAXIMUM_VALUE_DEPTH (2 * XML_MAXIMUM_DEPTH + 1)

static const char *TAG = "script";

struct script {
    lua_State *state;
    // References in the registry to the tables of the settings and the data, or LUA_REFNIL.
    int settings_reference;
    int location_offsets_reference;
    int data_reference;
    size_t memory_used;
    size_t memory_peak;
    int instructions_left;
    canvas_t *canvas;
};

static void *allocate(void *context, void *pointer, size_t old_size, size_t new_size)
{
    script_t *script = context;
    size_t old_used = pointer == NULL ? 0 : old_size;
    if (new_size == 0) {
        heap_caps_free(pointer);
        script->memory_used -= old_used;
        return NULL;
    }
    if (script->memory_used - old_used + new_size > MEMORY_LIMIT) {
        return NULL;
    }
    void *resized = heap_caps_realloc(pointer, new_size, MALLOC_CAP_SPIRAM | MALLOC_CAP_8BIT);
    if (resized != NULL) {
        script->memory_used = script->memory_used - old_used + new_size;
        if (script->memory_used > script->memory_peak) {
            script->memory_peak = script->memory_used;
        }
    }
    return resized;
}

static void count_instructions(lua_State *state, lua_Debug *debug)
{
    script_t *script = *(script_t **)lua_getextraspace(state);
    script->instructions_left -= INSTRUCTION_HOOK_INTERVAL;
    if (script->instructions_left <= 0) {
        luaL_error(state, "script ran too long");
    }
}

static script_t *script_of(lua_State *state)
{
    return *(script_t **)lua_getextraspace(state);
}

static canvas_t *canvas_of(lua_State *state)
{
    canvas_t *canvas = script_of(state)->canvas;
    if (canvas == NULL) {
        luaL_error(state, "drawing is only allowed in render");
    }
    return canvas;
}

static const font_t *check_font(lua_State *state, int index)
{
    static const char *const names[] = {"tiny", "small", "medium", "large", "clock", NULL};
    static const font_t *const fonts[] = {&font_tiny, &font_small, &font_medium, &font_large, &font_clock};
    return fonts[luaL_checkoption(state, index, NULL, names)];
}

static text_align_t check_align(lua_State *state, int index)
{
    static const char *const names[] = {"left", "center", "right", NULL};
    static const text_align_t aligns[] = {TEXT_ALIGN_LEFT, TEXT_ALIGN_CENTER, TEXT_ALIGN_RIGHT};
    return aligns[luaL_checkoption(state, index, "left", names)];
}

static color_t check_color(lua_State *state, int index)
{
    static const char *const names[] = {"black", "white", NULL};
    return luaL_checkoption(state, index, "black", names) == 0 ? COLOR_BLACK : COLOR_WHITE;
}

static int check_int(lua_State *state, int index)
{
    lua_Integer value = luaL_checkinteger(state, index);
    luaL_argcheck(state, value >= -10000 && value <= 10000, index, "out of range");
    return (int)value;
}

// draw.text(font, x, y, text, [align], [color]) draws the text with its baseline at y, and returns its width.
static int draw_text(lua_State *state)
{
    const font_t *font = check_font(state, 1);
    int x = check_int(state, 2);
    int y = check_int(state, 3);
    const char *text = luaL_checkstring(state, 4);
    text_align_t align = check_align(state, 5);
    color_t color = check_color(state, 6);
    lua_pushinteger(state, canvas_draw_text(canvas_of(state), font, x, y, text, align, color));
    return 1;
}

// draw.measure(font, text) returns the width of the text.
static int draw_measure(lua_State *state)
{
    const font_t *font = check_font(state, 1);
    lua_pushinteger(state, canvas_text_width(font, luaL_checkstring(state, 2)));
    return 1;
}

// draw.rect(x, y, width, height, [color]) fills a rectangle.
static int draw_rect(lua_State *state)
{
    canvas_fill_rect(canvas_of(state), check_int(state, 1), check_int(state, 2), check_int(state, 3),
                     check_int(state, 4), check_color(state, 5));
    return 0;
}

// draw.line(x0, y0, x1, y1, [thickness], [color]) draws a line.
static int draw_line(lua_State *state)
{
    int thickness = (int)luaL_optinteger(state, 5, 1);
    luaL_argcheck(state, thickness >= 1 && thickness <= 32, 5, "out of range");
    canvas_draw_line(canvas_of(state), check_int(state, 1), check_int(state, 2), check_int(state, 3),
                     check_int(state, 4), thickness, check_color(state, 6));
    return 0;
}

// draw.circle(x, y, radius, [color]) fills a circle.
static int draw_circle(lua_State *state)
{
    int radius = check_int(state, 3);
    luaL_argcheck(state, radius >= 0 && radius <= 1000, 3, "out of range");
    canvas_fill_circle(canvas_of(state), check_int(state, 1), check_int(state, 2), radius, check_color(state, 4));
    return 0;
}

// draw.cap_height(font) returns the height of digits and capital letters above the baseline.
static int draw_cap_height(lua_State *state)
{
    lua_pushinteger(state, font_cap_height(check_font(state, 1)));
    return 1;
}

// draw.line_height(font) returns the distance between the baselines of lines of text.
static int draw_line_height(lua_State *state)
{
    lua_pushinteger(state, font_line_height(check_font(state, 1)));
    return 1;
}

// The image of an image parameter, which is its ID, or NULL when it is not set or has not loaded.
static const image_t *image_at(lua_State *state, int index)
{
    return lua_type(state, index) == LUA_TSTRING ? images_find(lua_tostring(state, index)) : NULL;
}

// draw.image(image, x, y, [color]) draws the ink of the image with its top left at (x, y). An image that is not
// set draws nothing.
static int draw_image(lua_State *state)
{
    const image_t *image = image_at(state, 1);
    int x = check_int(state, 2);
    int y = check_int(state, 3);
    color_t color = check_color(state, 4);
    if (image != NULL) {
        canvas_draw_bitmap(canvas_of(state), x, y, image->width, image->height, image->pixels, color);
    }
    return 0;
}

// draw.image_size(image) returns {width, height} of the image, or nil when it is not set.
static int draw_image_size(lua_State *state)
{
    const image_t *image = image_at(state, 1);
    if (image == NULL) {
        lua_pushnil(state);
        return 1;
    }
    lua_createtable(state, 0, 2);
    lua_pushinteger(state, image->width);
    lua_setfield(state, -2, "width");
    lua_pushinteger(state, image->height);
    lua_setfield(state, -2, "height");
    return 1;
}

static const luaL_Reg draw_functions[] = {
    {"image", draw_image},
    {"image_size", draw_image_size},
    {"text", draw_text},
    {"measure", draw_measure},
    {"rect", draw_rect},
    {"line", draw_line},
    {"circle", draw_circle},
    {"cap_height", draw_cap_height},
    {"line_height", draw_line_height},
    {NULL, NULL},
};

static void open_libraries(lua_State *state)
{
    static const luaL_Reg libraries[] = {
        {LUA_GNAME, luaopen_base},          {LUA_STRLIBNAME, luaopen_string}, {LUA_TABLIBNAME, luaopen_table},
        {LUA_MATHLIBNAME, luaopen_math},    {LUA_UTF8LIBNAME, luaopen_utf8},  {NULL, NULL},
    };
    for (const luaL_Reg *library = libraries; library->func != NULL; library++) {
        luaL_requiref(state, library->name, library->func, 1);
        lua_pop(state, 1);
    }
    // The base library can read files and run code from them, which a script must not.
    static const char *const removed[] = {"dofile", "loadfile", "load", "collectgarbage", NULL};
    for (const char *const *name = removed; *name != NULL; name++) {
        lua_pushnil(state);
        lua_setglobal(state, *name);
    }
    luaL_newlib(state, draw_functions);
    lua_setglobal(state, "draw");
}

static void copy_error(lua_State *state, char *error, size_t error_size)
{
    const char *message = lua_tostring(state, -1);
    snprintf(error, error_size, "%s", message == NULL ? "unknown error" : message);
    lua_pop(state, 1);
}

static int run_protected(script_t *script, int arguments, int results, char *error, size_t error_size)
{
    script->instructions_left = INSTRUCTION_LIMIT;
    lua_sethook(script->state, count_instructions, LUA_MASKCOUNT, INSTRUCTION_HOOK_INTERVAL);
    int status = lua_pcall(script->state, arguments, results, 0);
    lua_sethook(script->state, NULL, 0, 0);
    if (status != LUA_OK) {
        copy_error(script->state, error, error_size);
    }
    return status;
}

// Pushes the JSON value as Lua does: an object as a table, an array as a sequence, and an integral number as an
// integer, as wasmoon does in the preview. Null pushes nothing, and returns false.
static bool push_json(lua_State *state, const cJSON *value, int depth)
{
    if (depth > MAXIMUM_VALUE_DEPTH) {
        luaL_error(state, "data is nested too deeply");
    }
    luaL_checkstack(state, 3, "data is nested too deeply");
    if (cJSON_IsBool(value)) {
        lua_pushboolean(state, cJSON_IsTrue(value));
    } else if (cJSON_IsNumber(value)) {
        double number = value->valuedouble;
        lua_Integer integer = (lua_Integer)number;
        if ((double)integer == number && number >= -9007199254740991.0 && number <= 9007199254740991.0) {
            lua_pushinteger(state, integer);
        } else {
            lua_pushnumber(state, number);
        }
    } else if (cJSON_IsString(value)) {
        lua_pushstring(state, value->valuestring);
    } else if (cJSON_IsArray(value)) {
        lua_createtable(state, cJSON_GetArraySize(value), 0);
        lua_Integer index = 1;
        const cJSON *item;
        cJSON_ArrayForEach(item, value)
        {
            if (push_json(state, item, depth + 1)) {
                lua_rawseti(state, -2, index);
            }
            index++;
        }
    } else if (cJSON_IsObject(value)) {
        lua_newtable(state);
        const cJSON *item;
        cJSON_ArrayForEach(item, value)
        {
            if (push_json(state, item, depth + 1)) {
                lua_setfield(state, -2, item->string);
            }
        }
    } else {
        return false;
    }
    return true;
}

static int reference_json(lua_State *state, const cJSON *value)
{
    if (value == NULL || !push_json(state, value, 0)) {
        return LUA_REFNIL;
    }
    return luaL_ref(state, LUA_REGISTRYINDEX);
}

static int store_settings(lua_State *state)
{
    script_t *script = script_of(state);
    script->settings_reference = reference_json(state, lua_touserdata(state, 1));
    const cJSON *locations = lua_touserdata(state, 2);
    if (cJSON_IsObject(locations)) {
        // Keep schedules private and charge them to the same memory limit as the widget's settings.
        lua_newtable(state);
        const cJSON *location;
        cJSON_ArrayForEach(location, locations)
        {
            utc_offsets_t *offsets = lua_newuserdatauv(state, sizeof(*offsets), 0);
            utc_offsets_parse(location, offsets);
            lua_setfield(state, -2, location->string);
        }
        script->location_offsets_reference = luaL_ref(state, LUA_REGISTRYINDEX);
    }
    return 0;
}

static int store_data(lua_State *state)
{
    script_t *script = script_of(state);
    const cJSON *data = lua_touserdata(state, 1);
    luaL_unref(state, LUA_REGISTRYINDEX, script->data_reference);
    script->data_reference = LUA_REFNIL;
    script->data_reference = reference_json(state, data);
    return 0;
}

static void push_settings(lua_State *state, const script_t *script)
{
    if (script->settings_reference == LUA_REFNIL) {
        lua_newtable(state);
    } else {
        lua_rawgeti(state, LUA_REGISTRYINDEX, script->settings_reference);
    }
}

// Sets the global `images` to the IDs of the widget's own images by their names, or to an empty table.
static int set_images(lua_State *state)
{
    const cJSON *images = lua_touserdata(state, 1);
    if (!cJSON_IsObject(images) || !push_json(state, images, 0)) {
        lua_newtable(state);
    }
    lua_setglobal(state, "images");
    return 0;
}

esp_err_t script_load(const char *source, size_t length, const char *name, const cJSON *images,
                      const cJSON *settings, const cJSON *location_offsets, script_t **result, char *error,
                      size_t error_size)
{
    script_t *script = calloc(1, sizeof(script_t));
    ESP_RETURN_ON_FALSE(script != NULL, ESP_ERR_NO_MEM, TAG, "Out of memory");
    script->state = lua_newstate(allocate, script);
    if (script->state == NULL) {
        free(script);
        snprintf(error, error_size, "not enough memory");
        return ESP_ERR_NO_MEM;
    }
    *(script_t **)lua_getextraspace(script->state) = script;
    open_libraries(script->state);

    // Only source text is accepted, since precompiled chunks can crash the interpreter.
    script->settings_reference = LUA_REFNIL;
    script->location_offsets_reference = LUA_REFNIL;
    script->data_reference = LUA_REFNIL;
    lua_pushcfunction(script->state, set_images);
    lua_pushlightuserdata(script->state, (void *)images);
    int status = run_protected(script, 1, 0, error, error_size);
    if (status == LUA_OK) {
        status = luaL_loadbufferx(script->state, source, length, name, "t");
        if (status != LUA_OK) {
            copy_error(script->state, error, error_size);
        } else {
            status = run_protected(script, 0, 0, error, error_size);
        }
    }
    if (status == LUA_OK) {
        // NOTE: The table is made in protected mode, since running out of memory raises an error.
        lua_pushcfunction(script->state, store_settings);
        lua_pushlightuserdata(script->state, (void *)settings);
        lua_pushlightuserdata(script->state, (void *)location_offsets);
        status = run_protected(script, 2, 0, error, error_size);
    }
    if (status != LUA_OK) {
        script_free(script);
        return ESP_FAIL;
    }
    *result = script;
    return ESP_OK;
}

esp_err_t script_set_data(script_t *script, const cJSON *data, char *error, size_t error_size)
{
    lua_pushcfunction(script->state, store_data);
    lua_pushlightuserdata(script->state, (void *)data);
    return run_protected(script, 1, 0, error, error_size) == LUA_OK ? ESP_OK : ESP_FAIL;
}

// Calls widget.data[name].url(settings), and returns what it returns, as runner.url in web/shared/lua-screen.ts does.
static int call_data_url(lua_State *state)
{
    const char *name = lua_touserdata(state, 1);
    lua_settop(state, 0);
    if (lua_getglobal(state, "widget") == LUA_TTABLE && lua_getfield(state, -1, "data") == LUA_TTABLE &&
        lua_getfield(state, -1, name) == LUA_TTABLE && lua_getfield(state, -1, "url") == LUA_TFUNCTION) {
        push_settings(state, script_of(state));
        lua_call(state, 1, 1);
        return 1;
    }
    return luaL_error(state, "data '%s' needs an http or https URL", name);
}

// As isDataUrl in web/shared/widget-definition.ts.
static bool is_data_url(const char *url, size_t length)
{
    size_t scheme_length = strncmp(url, "https://", 8) == 0 ? 8 : strncmp(url, "http://", 7) == 0 ? 7 : 0;
    if (scheme_length == 0 || length <= scheme_length || length > SCRIPT_MAXIMUM_URL_LENGTH) {
        return false;
    }
    for (size_t index = 0; index < length; index++) {
        if (url[index] == '\0' || isspace((unsigned char)url[index])) {
            return false;
        }
    }
    return true;
}

esp_err_t script_data_url(script_t *script, const char *name, char *url, char *error, size_t error_size)
{
    lua_State *state = script->state;
    lua_pushcfunction(state, call_data_url);
    lua_pushlightuserdata(state, (void *)name);
    if (run_protected(script, 1, 1, error, error_size) != LUA_OK) {
        return ESP_FAIL;
    }
    size_t length = 0;
    const char *value = lua_type(state, -1) == LUA_TSTRING ? lua_tolstring(state, -1, &length) : NULL;
    bool is_valid = value != NULL && is_data_url(value, length);
    if (is_valid) {
        memcpy(url, value, length + 1);
    } else {
        snprintf(error, error_size, "data '%s' needs an http or https URL", name);
    }
    lua_pop(state, 1);
    return is_valid ? ESP_OK : ESP_FAIL;
}

static void push_field(lua_State *state, const char *name, int value)
{
    lua_pushinteger(state, value);
    lua_setfield(state, -2, name);
}

// A cached screen can span a daylight saving change without a network fetch.
static int update_location_offsets(lua_State *state)
{
    script_t *script = script_of(state);
    time_t now = (time_t)lua_tointeger(state, 1);
    push_settings(state, script);
    int settings = lua_gettop(state);
    if (!lua_istable(state, settings)) {
        return 0;
    }
    lua_rawgeti(state, LUA_REGISTRYINDEX, script->location_offsets_reference);
    lua_pushnil(state);
    while (lua_next(state, -2)) {
        const utc_offsets_t *offsets = lua_touserdata(state, -1);
        lua_pushvalue(state, -2);
        if (lua_rawget(state, settings) == LUA_TTABLE && offsets->count > 0) {
            lua_pushliteral(state, "utc_offset");
            lua_pushinteger(state, utc_offset_at(offsets, now));
            lua_rawset(state, -3);
        }
        lua_pop(state, 2);
    }
    return 0;
}

esp_err_t script_render(script_t *script, canvas_t *canvas, script_rect_t slot, time_t now, const struct tm *time,
                        int32_t utc_offset, const char *time_zone, char *error, size_t error_size)
{
    lua_State *state = script->state;
    if (script->location_offsets_reference != LUA_REFNIL) {
        lua_pushcfunction(state, update_location_offsets);
        lua_pushinteger(state, now);
        if (run_protected(script, 1, 0, error, error_size) != LUA_OK) {
            return ESP_FAIL;
        }
    }
    if (lua_getglobal(state, "render") != LUA_TFUNCTION) {
        lua_pop(state, 1);
        snprintf(error, error_size, "the script does not define render");
        return ESP_FAIL;
    }

    lua_createtable(state, 0, 4);
    push_field(state, "x", slot.x);
    push_field(state, "y", slot.y);
    push_field(state, "width", slot.width);
    push_field(state, "height", slot.height);

    lua_createtable(state, 0, 9);
    push_field(state, "year", time->tm_year + 1900);
    push_field(state, "month", time->tm_mon + 1);
    push_field(state, "day", time->tm_mday);
    push_field(state, "hour", time->tm_hour);
    push_field(state, "minute", time->tm_min);
    push_field(state, "second", time->tm_sec);
    push_field(state, "weekday", time->tm_wday + 1);
    push_field(state, "utc_offset", utc_offset);
    lua_pushstring(state, time_zone);
    lua_setfield(state, -2, "time_zone");

    push_settings(state, script);
    lua_rawgeti(state, LUA_REGISTRYINDEX, script->data_reference);

    script->canvas = canvas;
    canvas_set_clip(canvas, slot.x, slot.y, slot.width, slot.height);
    int status = run_protected(script, 4, 0, error, error_size);
    canvas_clear_clip(canvas);
    script->canvas = NULL;
    // NOTE: A full collection after each render keeps the memory of a script that runs once a minute small.
    lua_gc(state, LUA_GCCOLLECT);
    return status == LUA_OK ? ESP_OK : ESP_FAIL;
}

size_t script_memory_used(const script_t *script)
{
    return script->memory_used;
}

size_t script_memory_peak(const script_t *script)
{
    return script->memory_peak;
}

void script_free(script_t *script)
{
    if (script == NULL) {
        return;
    }
    if (script->state != NULL) {
        lua_close(script->state);
    }
    free(script);
}
