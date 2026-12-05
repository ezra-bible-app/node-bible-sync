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

const BibleSync = require('..');

const sync = new BibleSync({
  application: 'node-bible-sync example',
  version: '1',
  user: 'Example'
});

let startPromise;

sync.on('error', error => console.error('BibleSync error:', error.message));
sync.on('speaker', async speaker => {
  console.log(`Discovered ${speaker.user} (${speaker.speakerId})`);
  try {
    await startPromise;
    await sync.setSpeakerListening(speaker.speakerId, true);
    console.log(`Following ${speaker.user} (${speaker.speakerId})`);
  } catch (error) {
    console.error(`Could not follow ${speaker.user} (${speaker.speakerId}):`, error.message);
  }
});
sync.on('navigation', navigation => console.log('Navigation:', navigation));

async function main() {
  startPromise = sync.start('audience');
  await startPromise;
  console.log('Listening for speakers for 30 seconds.');
  await new Promise(resolve => setTimeout(resolve, 30000));
  await sync.stop();
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
