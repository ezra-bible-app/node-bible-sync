{
  "variables": {
    "is_ios%": "<!(node -e \"console.log(process.env.SDKROOT?.includes('iPhone') || process.env.PLATFORM === 'ios' ? 1 : 0)\")",
    "ios_ver%": "<!(node -e \"console.log(process.env.IPHONEOS_DEPLOYMENT_TARGET || '13.0')\")",
    "ios_sdk": "<!(node -e \"console.log(process.env.SDKROOT?.includes('iPhoneSimulator') ? 'iphonesimulator' : 'iphoneos')\")"
  },
  "targets": [
    {
      "target_name": "node_bible_sync",
      "actions": [{
        "action_name": "prepare_biblesync",
        "inputs": ["scripts/fetch_biblesync.js", "scripts/prepare_biblesync.js"],
        "outputs": ["<(SHARED_INTERMEDIATE_DIR)/biblesync.cc", "<(SHARED_INTERMEDIATE_DIR)/biblesync.hh"],
        "action": ["node", "<(module_root_dir)/scripts/prepare_biblesync.js", "<(SHARED_INTERMEDIATE_DIR)/biblesync.cc"]
      }],
      "sources": [
        "<(SHARED_INTERMEDIATE_DIR)/biblesync.cc",
        "src/napi_module/biblesync_session.cpp",
        "src/napi_module/binding.cpp"
      ],
      "include_dirs": [
        "<(module_root_dir)/src/biblesync_compat",
        "<(SHARED_INTERMEDIATE_DIR)",
        "<(module_root_dir)/biblesync/include",
        "<!@(node -p \"require('node-addon-api').include\")"
      ],
      "defines": ["NAPI_DISABLE_CPP_EXCEPTIONS"],
      "conditions": [
        ["OS=='win'", {
          "defines": ["WIN32", "_WINSOCK_DEPRECATED_NO_WARNINGS"],
          "libraries": ["-lWs2_32.lib", "-lRpcrt4.lib"]
        }],
        ["OS=='android'", {
          "ldflags": ["-Wl,-z,max-page-size=16384"]
        }],
        ["is_ios==1", {
          "type": "shared_library",
          "xcode_settings": {
            "SDKROOT": "<(ios_sdk)",
            "IPHONEOS_DEPLOYMENT_TARGET": "<(ios_ver)",
            "ONLY_ACTIVE_ARCH": "YES"
          }
        }]
      ]
    },
    {
      "target_name": "node_bible_sync.framework",
      "type": "none",
      "dependencies": ["node_bible_sync"],
      "conditions": [
        ["is_ios==1", {
          "actions": [{
            "action_name": "create_framework",
            "inputs": [],
            "outputs": ["<(PRODUCT_DIR)/node_bible_sync.framework"],
            "action": ["sh", "scripts/ios_framework_postbuild.sh", "<(PRODUCT_DIR)", "node_bible_sync"]
          }]
        }]
      ]
    }
  ]
}
