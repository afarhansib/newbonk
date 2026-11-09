#!/bin/sh
# Build the Bedrock biome sampler (cubiomes-bedrock, MC 26.60) as a Node addon.
set -eu
cd "$(dirname "$0")/.."

NODE_INC="$(node -e '
const fs = require("fs")
const path = require("path")
const prefix = path.resolve(path.dirname(process.execPath), "..")
const candidates = [
  path.join(prefix, "include", "node"),
  "/usr/local/include/node",
  "/usr/include/node"
]
const hit = candidates.find((dir) => fs.existsSync(path.join(dir, "node_api.h")))
if (!hit) {
  console.error("node_api.h not found. Tried: " + candidates.join(", "))
  process.exit(1)
}
process.stdout.write(hit)
')"

mkdir -p build
cc -shared -fPIC -O3 -fwrapv \
  -I"$NODE_INC" \
  -Ivendor/cubiomes-bedrock \
  native/biome_addon.c \
  vendor/cubiomes-bedrock/noise.c \
  vendor/cubiomes-bedrock/biomes.c \
  vendor/cubiomes-bedrock/layers.c \
  vendor/cubiomes-bedrock/biomenoise.c \
  vendor/cubiomes-bedrock/cave.c \
  vendor/cubiomes-bedrock/generator.c \
  vendor/cubiomes-bedrock/finders.c \
  vendor/cubiomes-bedrock/util.c \
  vendor/cubiomes-bedrock/quadbase.c \
  vendor/cubiomes-bedrock/mt.c \
  -lm \
  -o build/biome.node

echo "Built build/biome.node"
