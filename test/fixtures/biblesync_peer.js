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
