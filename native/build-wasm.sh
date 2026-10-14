#!/bin/sh
# Browser build of forumer_core plus the JSON bridge. The laptop page loads
# public/forumer-engine.js. Host and Android builds use native/CMakeLists.txt
# and android/app/CMakeLists.txt instead.
set -eu
root=$(CDPATH= cd -- "$(dirname "$0")/.." && pwd)
tmp=${TMPDIR:-/tmp}/forumer-wasm
mkdir -p "$tmp" "$root/public"
emcc -O2 \
  -I "$root/native/third_party/sqlite" \
  -DSQLITE_OMIT_LOAD_EXTENSION -DSQLITE_THREADSAFE=0 \
  -c "$root/native/third_party/sqlite/sqlite3.c" \
  -o "$tmp/sqlite3.o"
em++ -std=c++20 -O2 -fexceptions \
  -I "$root/native/forumer_core/include" \
  -I "$root/native/third_party/include" \
  -I "$root/native/third_party/sodium-wasm/include" \
  -I "$root/native/third_party/sqlite" \
  "$root"/native/forumer_core/src/*.cpp \
  "$root/native/bridge.cpp" \
  "$tmp/sqlite3.o" \
  "$root/native/third_party/sodium-wasm/lib/libsodium.a" \
  -sDISABLE_EXCEPTION_CATCHING=0 \
  -sALLOW_MEMORY_GROWTH=1 \
  -sMODULARIZE=1 \
  -sEXPORT_NAME=createForumerEngine \
  -sEXPORTED_FUNCTIONS='["_forumer_call","_malloc","_free"]' \
  -sEXPORTED_RUNTIME_METHODS='["UTF8ToString","stringToUTF8","lengthBytesUTF8"]' \
  -sENVIRONMENT=web,worker,node \
  -sSINGLE_FILE=1 \
  -o "$root/public/forumer-engine.js"
