cmake_minimum_required(VERSION 3.16)
project(forumer_engine_host LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_POSITION_INDEPENDENT_CODE ON)

if(NOT NODE_INCLUDE)
    set(NODE_INCLUDE "/home/ubuntu/.nvm/versions/node/v22.23.3/include/node")
endif()

add_subdirectory(forumer_core)

add_library(forumer_engine SHARED addon.cpp bridge.cpp session.cpp)
set_target_properties(forumer_engine PROPERTIES PREFIX "" SUFFIX ".node" OUTPUT_NAME "forumer_engine")
target_include_directories(forumer_engine PRIVATE "${NODE_INCLUDE}")
target_compile_definitions(forumer_engine PRIVATE NAPI_VERSION=8 NODE_GYP_MODULE_NAME=forumer_engine)
target_link_libraries(forumer_engine PRIVATE forumer_core)
target_compile_options(forumer_engine PRIVATE -fexceptions -frtti)
