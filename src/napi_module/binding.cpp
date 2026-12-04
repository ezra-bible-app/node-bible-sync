#include <napi.h>
#include "biblesync_session.hpp"

Napi::Object InitAll(Napi::Env env, Napi::Object exports) {
    return BibleSyncSession::Init(env, exports);
}

NODE_API_MODULE(NODE_GYP_MODULE_NAME, InitAll)
