#pragma once

#include "cJSON.h"

#define XML_MAXIMUM_DEPTH 16

// Reads a UTF-8 XML document as {name, attributes?, text?, children?}. Returns NULL on failure.
cJSON *xml_data_parse(const char *body);
