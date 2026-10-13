#include <jni.h>
#include <string>
#include <cstring>
#include <cstdlib>
#include "node.h"

extern "C" JNIEXPORT jint JNICALL
Java_dev_logos_forumermobile_NodeRuntime_startNodeWithArguments(
        JNIEnv *env,
        jobject /* this */,
        jobjectArray arguments) {
    jsize argument_count = env->GetArrayLength(arguments);
    int c_arguments_size = 0;
    for (int i = 0; i < argument_count; i++) {
        jstring item = (jstring) env->GetObjectArrayElement(arguments, i);
        const char *utf = env->GetStringUTFChars(item, nullptr);
        c_arguments_size += strlen(utf) + 1;
        env->ReleaseStringUTFChars(item, utf);
    }

    char *args_buffer = (char *) calloc(c_arguments_size, sizeof(char));
    char **argv = (char **) calloc(argument_count, sizeof(char *));
    char *current = args_buffer;

    for (int i = 0; i < argument_count; i++) {
        jstring item = (jstring) env->GetObjectArrayElement(arguments, i);
        const char *utf = env->GetStringUTFChars(item, nullptr);
        strncpy(current, utf, strlen(utf));
        argv[i] = current;
        current += strlen(utf) + 1;
        env->ReleaseStringUTFChars(item, utf);
    }

    int node_result = node::Start(argument_count, argv);
    free(args_buffer);
    free(argv);
    return jint(node_result);
}
