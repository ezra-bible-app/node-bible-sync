/* This file is part of node-bible-sync.

   Copyright (C) 2026 Tobias Klein <contact@tklein.info>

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

const BibleSync = require('../..');

const session = new BibleSync({
  application: 'Integration test',
  version: '1',
  user: process.argv[3],
  passphrase: process.argv[4] || 'BibleSync'
});

for (const type of ['speaker', 'speakerRemoved', 'presence', 'navigation', 'diagnostic']) {
  session.on(type, data => process.send({ type, data }));
}
session.on('error', error => process.send({ type: 'error', message: error.message }));

process.on('message', async command => {
  try {
    if (command.type === 'start') await session.start(command.mode);
    else if (command.type === 'send') await session.sendNavigation(command.data);
    else if (command.type === 'listen') await session.setSpeakerListening(command.speakerId, command.listening);
    else if (command.type === 'burst') {
      for (let i = 0; i < command.count; i++) {
        await session.sendNavigation({ bible: 'KJV', reference: 'John.3.16' });
        await new Promise(resolve => setTimeout(resolve, command.interval));
      }
    } else if (command.type === 'block') {
      await new Promise(resolve => process.send({ type: 'blocking' }, resolve));
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, command.duration);
    }
    else if (command.type === 'stop') await session.stop();
    else throw new Error('Unknown command');
    process.send({ type: 'result', id: command.id });
  } catch (error) {
    process.send({ type: 'result', id: command.id, error: error.message });
  }
});

session.start(process.argv[2]).then(async () => {
  if (process.argv[5] === 'immediate') {
    await session.sendNavigation({ bible: 'KJV', reference: 'John.3.15' });
  }
  process.send({ type: 'ready' });
}).catch(error => {
  process.send({ type: 'startupError', message: error.message }, () => process.exit(1));
});
