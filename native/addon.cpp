#include "bridge.h"

#define NAPI_VERSION 8
#include <node_api.h>

#include <memory>
#include <string>

namespace {

void throwError(napi_env env, const char* message) {
    napi_throw_error(env, nullptr, message);
}

bool readRequest(napi_env env, napi_callback_info info, std::string& request) {
    size_t argc = 1;
    napi_value argv;
    napi_get_cb_info(env, info, &argc, &argv, nullptr, nullptr);
    if (argc < 1) {
        throwError(env, "The Forumer engine needs a request.");
        return false;
    }
    size_t length = 0;
    napi_get_value_string_utf8(env, argv, nullptr, 0, &length);
    request.assign(length, '\0');
    napi_get_value_string_utf8(env, argv, request.data(), length + 1, &length);
    return true;
}

napi_value stringValue(napi_env env, const std::string& text) {
    napi_value out;
    napi_create_string_utf8(env, text.data(), text.size(), &out);
    return out;
}

napi_value Call(napi_env env, napi_callback_info info) {
    std::string request;
    if (!readRequest(env, info, request)) return nullptr;
    return stringValue(env, forumer_bridge::call(request));
}

struct Job {
    std::string request;
    std::string response;
    napi_deferred deferred = nullptr;
    napi_async_work work = nullptr;
};

void Execute(napi_env, void* data) {
    auto* job = static_cast<Job*>(data);
    job->response = forumer_bridge::call(job->request);
}

void Complete(napi_env env, napi_status, void* data) {
    std::unique_ptr<Job> job(static_cast<Job*>(data));
    napi_resolve_deferred(env, job->deferred, stringValue(env, job->response));
    napi_delete_async_work(env, job->work);
}

napi_value CallAsync(napi_env env, napi_callback_info info) {
    std::string request;
    if (!readRequest(env, info, request)) return nullptr;
    auto job = std::make_unique<Job>();
    job->request = std::move(request);
    napi_value promise;
    napi_create_promise(env, &job->deferred, &promise);
    napi_value name;
    napi_create_string_utf8(env, "forumer", 7, &name);
    Job* raw = job.get();
    napi_create_async_work(env, nullptr, name, Execute, Complete, raw, &raw->work);
    napi_queue_async_work(env, raw->work);
    job.release();
    return promise;
}

napi_value Init(napi_env env, napi_value exports) {
    napi_value call;
    napi_value callAsync;
    napi_create_function(env, "call", NAPI_AUTO_LENGTH, Call, nullptr, &call);
    napi_create_function(env, "callAsync", NAPI_AUTO_LENGTH, CallAsync, nullptr, &callAsync);
    napi_set_named_property(env, exports, "call", call);
    napi_set_named_property(env, exports, "callAsync", callAsync);
    return exports;
}

}  // namespace

NAPI_MODULE(NODE_GYP_MODULE_NAME, Init)
