const path = require('path');

let addon;
if (process.platform === 'ios') {
  const modulePath = path.join(__dirname, '../../../../Frameworks/node_bible_sync.framework/node_bible_sync');
  const module = { exports: {} };
  process.dlopen(module, modulePath);
  addon = module.exports;
} else {
  addon = require('./build/Release/node_bible_sync.node');
}

module.exports = require('./biblesync')(addon.BibleSyncSession);
