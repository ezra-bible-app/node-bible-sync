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

const createBibleSyncClass = require('../biblesync');

let native;

class FakeNative {
  constructor(options, callback) {
    this.options = options;
    this.callback = callback;
    this.commands = [];
    native = this;
  }
  start(id, mode) { this.commands.push({ id, type: 'start', mode }); }
  enqueue(id, type, args) { this.commands.push({ id, type, args }); }
  complete(error = '') {
    const command = this.commands.shift();
    this.callback({ type: 'result', id: command.id, error });
    return command;
  }
  emit(type, data = {}) { this.callback({ type, ...data }); }
}

const BibleSync = createBibleSyncClass(FakeNative);
const options = { application: 'Test', version: '1', user: 'Alice' };

async function started(mode = 'personal') {
  const session = new BibleSync(options);
  const promise = session.start(mode);
  native.complete();
  await promise;
  return session;
}

test('validates identity and does not start the network during construction', () => {
  expect(() => new BibleSync({ ...options, user: 'bad\nuser' })).toThrow(/control/);
  const session = new BibleSync(options);
  expect(session.getSpeakers()).toEqual([]);
  expect(native.options.passphrase).toBe('BibleSync');
  expect(native.commands).toEqual([]);
});

test('handles lifecycle failures, retries, and concurrent start', async () => {
  const session = new BibleSync(options);
  await expect(session.start('bad')).rejects.toThrow('Invalid');
  const start = session.start('audience');
  await expect(session.start('speaker')).rejects.toThrow('already active');
  native.complete('network unavailable');
  await expect(start).rejects.toThrow('network unavailable');
  const retry = session.start('speaker');
  native.complete();
  await retry;
  const stop = session.stop();
  const secondStop = session.stop();
  native.complete();
  await Promise.all([stop, secondStop]);
  await session.stop();
});

test('discovers speakers as unselected and tracks explicit listening and expiry', async () => {
  const session = await started();
  const onSpeaker = jest.fn();
  session.on('speaker', onSpeaker);
  native.emit('speaker', { speakerId: 'id', user: 'Bob', address: '127.0.0.1', application: 'App', device: 'PC' });
  expect(onSpeaker).toHaveBeenCalledWith(expect.objectContaining({ speakerId: 'id', listening: false }));
  const snapshot = session.getSpeakers();
  snapshot[0].listening = true;
  expect(session.getSpeakers()[0].listening).toBe(false);
  const listen = session.setSpeakerListening('id', true);
  expect(native.complete().args).toEqual({ speakerId: 'id', listening: true });
  await listen;
  expect(session.getSpeakers()[0].listening).toBe(true);
  native.emit('speakerRemoved', { speakerId: 'id' });
  expect(session.getSpeakers()).toEqual([]);
  const unknown = session.setSpeakerListening('id', true);
  native.complete('Unknown or expired BibleSync speaker');
  await expect(unknown).rejects.toThrow('Unknown or expired');
});

test('validates navigation and passes correct defaults to the native implementation', async () => {
  const session = await started();
  await expect(session.sendNavigation({ bible: 'KJV', reference: 'John.3.16\nbad' })).rejects.toThrow('control');
  await expect(session.sendNavigation({ bible: 'KJV', reference: 'John.3.16', group: '0' })).rejects.toThrow('group');
  await expect(session.sendNavigation({ bible: 'KJV', reference: 'John.3.16', domain: 'other' })).rejects.toThrow('domain');
  const send = session.sendNavigation({ bible: 'KJV', reference: 'John.3.16' });
  expect(native.complete().args).toEqual({
    bible: 'KJV', reference: 'John.3.16', alternateReference: '', group: '1', domain: 'BIBLE-VERSE'
  });
  await send;
});

test('suppresses events during shutdown and rejects pending commands on fatal errors', async () => {
  const session = await started();
  const onNavigation = jest.fn();
  const onError = jest.fn();
  session.on('navigation', onNavigation);
  session.on('error', onError);
  const pending = session.sendNavigation({ bible: 'KJV', reference: 'John.3.16' });
  native.emit('fatal', { error: 'overflow' });
  await expect(pending).rejects.toThrow('overflow');
  expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message: 'overflow' }));
  native.emit('navigation', { speakerId: 'id' });
  expect(onNavigation).not.toHaveBeenCalled();
});

test('does not deliver events once stop has begun', async () => {
  const session = await started();
  const onSpeaker = jest.fn();
  session.on('speaker', onSpeaker);
  const stop = session.stop();
  native.emit('speaker', { speakerId: 'id' });
  native.complete();
  await stop;
  native.emit('speaker', { speakerId: 'id' });
  expect(onSpeaker).not.toHaveBeenCalled();
});

test('a failed stop does not pretend the session has stopped', async () => {
  const session = await started();
  const stop = session.stop();
  native.complete('queue error');
  await expect(stop).rejects.toThrow('queue error');
  const retry = session.stop();
  native.complete();
  await retry;
});
