#define NAPI_VERSION 8
#include <node_api.h>

#include <stdint.h>
#include <stdlib.h>
#include <string.h>

#include "generator.h"
#include "util.h"

#define HEADER_BYTES 24
#define MAX_EDGE 256

static Generator *generator;
static unsigned char colors[256][3];
static int ready;
static uint64_t applied_seed;
static int applied_dim = 999;

static int read_i32 (napi_env env, napi_value value, const char *name, int32_t *out) {
  if (napi_get_value_int32(env, value, out) != napi_ok) {
    napi_throw_error(env, NULL, name);
    return 0;
  }
  return 1;
}

static int floor_div (int value, int scale) {
  if (value >= 0) return value / scale;
  return -(((-value) + scale - 1) / scale);
}

static int ensure_generator (napi_env env, const char *seed_text, int dim) {
  char *end = NULL;
  long long parsed;

  if (!ready) {
    generator = calloc(1, sizeof *generator);
    if (!generator) {
      napi_throw_error(env, NULL, "out of memory");
      return 0;
    }
    setupGenerator(generator, MC_26_60, 0);
    initBiomeColors(colors);
    ready = 1;
    applied_dim = 999;
  }

  parsed = strtoll(seed_text, &end, 10);
  if (!seed_text[0] || (end && *end)) {
    napi_throw_error(env, NULL, "seed must be an integer");
    return 0;
  }
  if ((uint64_t) parsed != applied_seed || dim != applied_dim) {
    applySeed(generator, dim, (uint64_t) parsed);
    applied_seed = (uint64_t) parsed;
    applied_dim = dim;
  }
  return 1;
}

static napi_value sample (napi_env env, napi_callback_info info) {
  size_t argc = 8;
  napi_value argv[8];
  napi_value buffer;
  char seed_text[64];
  size_t seed_len = 0;
  int32_t dim, block_x, block_z, sx, sz, scale, y_block;
  int range_x, range_z, range_y;
  int32_t origin_x, origin_z;
  Range range;
  int *ids;
  void *buffer_data = NULL;
  uint8_t *out;
  size_t pixels;

  napi_get_cb_info(env, info, &argc, argv, NULL, NULL);
  if (argc < 8) {
    napi_throw_error(env, NULL, "expected seed, dim, x, z, sx, sz, scale, y");
    return NULL;
  }
  if (napi_get_value_string_utf8(env, argv[0], seed_text, sizeof seed_text, &seed_len) != napi_ok || !seed_len) {
    napi_throw_error(env, NULL, "bad seed");
    return NULL;
  }
  if (!read_i32(env, argv[1], "bad dim", &dim)) return NULL;
  if (!read_i32(env, argv[2], "bad x", &block_x)) return NULL;
  if (!read_i32(env, argv[3], "bad z", &block_z)) return NULL;
  if (!read_i32(env, argv[4], "bad sx", &sx)) return NULL;
  if (!read_i32(env, argv[5], "bad sz", &sz)) return NULL;
  if (!read_i32(env, argv[6], "bad scale", &scale)) return NULL;
  if (!read_i32(env, argv[7], "bad y", &y_block)) return NULL;

  if (dim != DIM_OVERWORLD && dim != DIM_NETHER && dim != DIM_END) {
    napi_throw_error(env, NULL, "dim must be -1, 0, or 1");
    return NULL;
  }
  if (sx < 1 || sz < 1 || sx > MAX_EDGE || sz > MAX_EDGE) {
    napi_throw_error(env, NULL, "sample size out of range");
    return NULL;
  }
  if (scale != 1 && scale != 4 && scale != 16 && scale != 64 && scale != 256) {
    napi_throw_error(env, NULL, "scale must be 1, 4, 16, 64, or 256");
    return NULL;
  }
  if (!ensure_generator(env, seed_text, dim)) return NULL;

  if (scale == 1) {
    range_x = block_x;
    range_z = block_z;
    range_y = y_block;
    origin_x = block_x;
    origin_z = block_z;
  } else {
    range_x = floor_div(block_x, scale);
    range_z = floor_div(block_z, scale);
    range_y = floor_div(y_block, 4);
    origin_x = range_x * scale;
    origin_z = range_z * scale;
  }

  range = (Range) { scale, range_x, range_z, sx, sz, range_y, 1 };
  ids = allocCache(generator, range);
  if (!ids || genBiomes(generator, ids, range) != 0) {
    free(ids);
    napi_throw_error(env, NULL, "biome generation failed");
    return NULL;
  }

  pixels = (size_t) sx * (size_t) sz * 3;
  if (napi_create_buffer(env, HEADER_BYTES + pixels, &buffer_data, &buffer) != napi_ok || !buffer_data) {
    free(ids);
    napi_throw_error(env, NULL, "buffer failed");
    return NULL;
  }
  out = buffer_data;
  memcpy(out + 0, &origin_x, 4);
  memcpy(out + 4, &origin_z, 4);
  memcpy(out + 8, &scale, 4);
  memcpy(out + 12, &sx, 4);
  memcpy(out + 16, &sz, 4);
  memcpy(out + 20, &dim, 4);
  biomesToImage(out + HEADER_BYTES, colors, ids, (unsigned) sx, (unsigned) sz, 1, 1);
  free(ids);
  return buffer;
}

static napi_value version_name (napi_env env, napi_callback_info info) {
  napi_value value;
  (void) info;
  napi_create_string_utf8(env, "26.60", NAPI_AUTO_LENGTH, &value);
  return value;
}

static napi_value init (napi_env env, napi_value exports) {
  napi_value fn, ver;
  napi_create_function(env, "sample", NAPI_AUTO_LENGTH, sample, NULL, &fn);
  napi_create_function(env, "version", NAPI_AUTO_LENGTH, version_name, NULL, &ver);
  napi_set_named_property(env, exports, "sample", fn);
  napi_set_named_property(env, exports, "version", ver);
  return exports;
}

NAPI_MODULE(biome, init)
