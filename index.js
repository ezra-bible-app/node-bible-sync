/* This file is part of node-bible-sync.

   Copyright (C) 2019 - 2026 Tobias Klein <contact@tklein.info>

   node-bible-sync is free software: you can redistribute it and/or modify
   it under the terms of the GNU General Public License as published by
   the Free Software Foundation, either version 2 of the License, or
   (at your option) any later version.

   node-bible-sync is distributed in the hope that it will be useful,
   but WITHOUT ANY WARRANTY; without even the implied warranty of
   MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.
   See the GNU General Public License for more details.

   You should have received a copy of the GNU General Public License
   along with node-bible-sync. See the file COPYING.
   If not, see <http://www.gnu.org/licenses/>. */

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
