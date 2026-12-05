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

const { Worker } = require('worker_threads');
const { spawnSync } = require('child_process');
const os = require('os');
const { randomBytes } = require('crypto');
const BibleSync = require('..');
const addon = require('../build/Release/node_bible_sync.node');

const options = { application: 'Native test', version: '1', user: 'Tester',
  passphrase: `nsi-test-${randomBytes(12).toString('hex')}` };

test('native binding rejects invalid construction and command arguments', () => {
  expect(() => new addon.BibleSyncSession({}, () => {})).toThrow('identification fields');
  const native = new addon.BibleSyncSession(options, () => {});
  expect(() => native.start('1', 'invalid')).toThrow('Invalid BibleSync mode');
  expect(() => native.enqueue('2', 'listen', {})).toThrow('speaker ID');
  expect(() => native.enqueue('3', 'send', {})).toThrow('navigation fields');
  expect(() => native.enqueue('4', 'stop', {})).toThrow('not running');
});

test('native sessions enforce process-wide exclusivity and support restart', async () => {
  const first = new BibleSync(options);
  const second = new BibleSync(options);
  await first.start('audience');
  try {
    await expect(second.start('speaker')).rejects.toThrow('already active');
    await expect(first.sendNavigation({ bible: 'KJV', reference: 'John.3.16' }))
      .rejects.toThrow('Audience mode');
    await expect(first.setSpeakerListening('unknown', true)).rejects.toThrow('Unknown or expired');
  } finally {
    await first.stop();
  }
  await second.start('speaker');
  try {
    await expect(second.setSpeakerListening('unknown', true)).rejects.toThrow('Speaker mode');
    await expect(second.sendNavigation({ bible: 'KJV', reference: 'é'.repeat(1000) }))
      .rejects.toThrow('packet size');
  } finally {
    await second.stop();
  }
  await second.start('audience');
  await second.stop();
});

test('failed startup releases its active-session slot', async () => {
  const bad = new BibleSync({ ...options, user: 'x'.repeat(2000) });
  const next = new BibleSync(options);
  await expect(bad.start('speaker')).rejects.toThrow('packet size');
  await next.start('audience');
  await next.stop();
});

test('enforces the actual protocol byte limit without truncating UTF-8', async () => {
  const session = new BibleSync(options);
  const device = process.platform === 'win32' ? 'Windows PC' : `${os.machine()}: ${os.type()} @ ${os.hostname()}`;
  const system = process.platform === 'win32' ? 'Windows' : process.platform === 'linux' ? 'Linux' : 'UNIX';
  const fields = {
    'app.name': options.application, 'app.version': options.version,
    'app.inst.uuid': '0'.repeat(36), 'app.os': system, 'app.device': device,
    'app.user': options.user, 'msg.sync.passPhrase': options.passphrase,
    'msg.sync.bibleAbbrev': 'KJV', 'msg.sync.domain': 'BIBLE-VERSE',
    'msg.sync.group': '1', 'msg.sync.altVerse': '', 'msg.sync.verse': ''
  };
  const overhead = Object.entries(fields).reduce(
    (sum, [key, value]) => sum + Buffer.byteLength(key) + Buffer.byteLength(value) + 2, 0
  );
  const limit = 1248 - overhead;
  expect(limit).toBeGreaterThan(0);
  await session.start('speaker');
  try {
    await session.sendNavigation({ bible: 'KJV', reference: 'x'.repeat(limit) });
    await expect(session.sendNavigation({ bible: 'KJV', reference: 'x'.repeat(limit + 1) }))
      .rejects.toThrow('packet size');
    await expect(session.sendNavigation({ bible: 'KJV', reference: 'é'.repeat(Math.floor(limit / 2) + 1) }))
      .rejects.toThrow('packet size');
  } finally {
    await session.stop();
  }
});

test('repeated immediate restarts preserve exclusive ownership', async () => {
  const session = new BibleSync(options);
  const other = new BibleSync(options);
  for (let i = 0; i < 20; i++) {
    await session.start('audience');
    await expect(other.start('audience')).rejects.toThrow('already active');
    await session.stop();
  }
});

test('the active-session limit also applies to worker environments', async () => {
  const session = new BibleSync(options);
  await session.start('audience');
  try {
    const worker = new Worker(`
      const { parentPort, workerData } = require('worker_threads');
      const Native = require(workerData);
      const session = new Native({ application: 'worker', version: '1', user: 'worker' });
      session.start('audience').then(
        () => parentPort.postMessage('unexpected success'),
        error => parentPort.postMessage(error.message)
      );
    `, { eval: true, workerData: require.resolve('..') });
    const message = await new Promise((resolve, reject) => {
      worker.once('message', resolve);
      worker.once('error', reject);
    });

    expect(message).toMatch(/already active/);
    await worker.terminate();
  } finally {
    await session.stop();
  }
});

test('worker teardown closes an active session and releases its slot', async () => {
  const worker = new Worker(`
    const { parentPort, workerData } = require('worker_threads');
    const Native = require(workerData);
    const session = new Native({ application: 'worker', version: '1', user: 'worker' });
    session.start('audience').then(() => parentPort.postMessage('ready'), error => {
      parentPort.postMessage(error.message);
    });
  `, { eval: true, workerData: require.resolve('..') });
  const message = await new Promise((resolve, reject) => {
    worker.once('message', resolve);
    worker.once('error', reject);
  });
  expect(message).toBe('ready');
  await worker.terminate();
  const next = new BibleSync(options);
  await next.start('audience');
  await next.stop();
});

test('explicit process exit does not hang with an active session', () => {
  const script = `
    const Native = require(${JSON.stringify(require.resolve('..'))});
    const session = new Native({ application: 'exit', version: '1', user: 'exit' });
    session.start('audience').then(() => process.exit(0), () => process.exit(1));
  `;
  const result = spawnSync(process.execPath, ['-e', script], { timeout: 5000, encoding: 'utf8' });
  expect(result.error).toBeUndefined();
  expect(result.status).toBe(0);
});
