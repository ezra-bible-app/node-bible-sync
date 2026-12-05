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

jest.mock('..');

const { EventEmitter } = require('events');
const BibleSync = require('..');

test('follows discovered speakers after startup and reports failures', async () => {
  jest.useFakeTimers();
  const log = jest.spyOn(console, 'log').mockImplementation(() => {});
  const error = jest.spyOn(console, 'error').mockImplementation(() => {});
  let finishStart;
  const sync = new EventEmitter();
  sync.start = jest.fn(() => new Promise(resolve => { finishStart = resolve; }));
  sync.stop = jest.fn().mockResolvedValue();
  sync.setSpeakerListening = jest.fn().mockResolvedValueOnce()
    .mockRejectedValueOnce(new Error('speaker expired'));
  BibleSync.mockImplementation(() => sync);

  try {
    jest.isolateModules(() => require('../examples/biblesync'));
    sync.emit('speaker', { speakerId: 'first', user: 'Alice' });
    expect(sync.setSpeakerListening).not.toHaveBeenCalled();

    finishStart();
    await Promise.resolve();
    await Promise.resolve();
    expect(sync.setSpeakerListening).toHaveBeenCalledWith('first', true);

    sync.emit('speaker', { speakerId: 'second', user: 'Bob' });
    await Promise.resolve();
    await Promise.resolve();
    expect(sync.setSpeakerListening).toHaveBeenCalledWith('second', true);
    expect(error).toHaveBeenCalledWith('Could not follow Bob (second):', 'speaker expired');

    await jest.advanceTimersByTimeAsync(30000);
    expect(sync.stop).toHaveBeenCalledTimes(1);
  } finally {
    log.mockRestore();
    error.mockRestore();
    jest.useRealTimers();
  }
});
