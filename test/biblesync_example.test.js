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
