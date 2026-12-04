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
