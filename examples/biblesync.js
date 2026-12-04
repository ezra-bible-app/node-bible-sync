const BibleSync = require('..');

const sync = new BibleSync({
  application: 'node-bible-sync example',
  version: '1',
  user: 'Example'
});

sync.on('error', error => console.error('BibleSync error:', error.message));
sync.on('speaker', speaker => {
  console.log(`Discovered ${speaker.user} (${speaker.speakerId}); not following automatically`);
});
sync.on('navigation', navigation => console.log('Navigation:', navigation));

async function main() {
  await sync.start('audience');
  console.log('Listening for speakers for 30 seconds.');
  await new Promise(resolve => setTimeout(resolve, 30000));
  await sync.stop();
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
