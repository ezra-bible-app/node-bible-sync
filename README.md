# node-bible-sync

`node-bible-sync` exposes [BibleSync](https://github.com/karlkleinpaste/biblesync)
local-network Bible navigation to Node.js applications, including Ezra Bible
App. It is independent of node-sword-interface and does not require SWORD.

## BibleSync credits

BibleSync was written by Karl Kleinpaste. BibleSync's implementation is declared public domain by its authors, this package is GPL-2.0-or-later.

## Installation

Install with `npm install node-bible-sync`. Building requires Git, a C++
compiler and a Node.js native-addon toolchain. The build downloads pinned
BibleSync 2.2.0 source and applies portability adaptations without modifying the
checkout.

## Usage

```js
const BibleSync = require('node-bible-sync');
const sync = new BibleSync({
  application: 'My Bible App',
  version: '1.0',
  user: 'Alice',
  passphrase: 'BibleSync'
});

sync.on('error', error => console.error('BibleSync:', error));
sync.on('speaker', speaker => {
  // Let the user decide whether to follow this speaker.
  console.log('Speaker:', speaker.user, speaker.speakerId);
  // await sync.setSpeakerListening(speaker.speakerId, true);
});
sync.on('speakerRemoved', ({ speakerId }) => console.log('Speaker left:', speakerId));
sync.on('navigation', navigation => {
  console.log('Navigate to:', navigation.reference);
  // Do not rebroadcast received navigation.
});

async function useBibleSync() {
  await sync.start('personal'); // also: 'speaker' or 'audience'
  await sync.sendNavigation({ bible: 'KJV', reference: 'John.3.16' });
  await sync.stop();
}
```

In personal mode, a session can send and receive navigation; speaker mode sends
only; audience mode receives only. Discovered speakers are initially **not**
followed. Use `setSpeakerListening(id, true)` to opt in and `getSpeakers()`
for a snapshot. All sends are explicit. Use OSIS or BibleRef references;
alternate references and groups 1–9 are supported. Oversized packets are
rejected rather than truncated. Chat is not exposed.

| Event | Payload |
| --- | --- |
| `speaker` | `{ speakerId, user, address, application, device, listening }` |
| `speakerRemoved` | `{ speakerId }` |
| `navigation` | `{ speakerId, bible, reference, alternateReference, group, domain }` |
| `presence` | `{ speakerId, user, address, application, device }` |
| `diagnostic` | `{ speakerId, message }` |
| `error` | An `Error`; attach a listener before starting |

`start`, `stop`, `sendNavigation` and `setSpeakerListening` return promises.
Only one session may be active per process, and it keeps the Node.js event loop
alive until stopped. If a network failure disables the session or its event
queue overflows, it emits an error and must be restarted explicitly. See
[API.md](API.md) for the full API, and [DESIGN.md](DESIGN.md) for the
implementation layers and end-to-end call flow.

**BibleSync is not authenticated or encrypted.** The passphrase separates
conversations, but does not protect them from observation or spoofing. Do not
use it as a password or rely on it on an untrusted network. IPv4 multicast
`239.225.27.227`, UDP port `22272`, must be supported by the network and firewall.

The worker checks for incoming packets approximately every 100 ms while active;
beacon transmission and speaker aging still use a one-second maintenance tick.
Discovery of an already-running speaker also depends on when its next beacon
arrives: standard speakers send one roughly every 10 seconds. These polling
intervals are not latency guarantees, especially under load.

Mobile hosts are responsible for permissions and lifecycle handling. Android
may require Wi-Fi/multicast permissions and a `WifiManager.MulticastLock`; iOS
may require a local-network usage description and multicast entitlement. Stop
or suspend the session when the host cannot receive multicast. A successful
native build does not establish device networking compatibility.
The timed polling increases idle worker wakeups compared with a one-second
poll; its battery impact depends on the device and has not been measured on
mobile hardware.

## Example

After installing dependencies and building the addon, run the
[example](examples/biblesync.js) from the repository root:

```sh
node examples/biblesync.js
```

It starts an audience session with the default `BibleSync` passphrase,
automatically follows discovered speakers, logs their navigation, and stops
after 30 seconds. The other participant must use the same passphrase and a
network that supports the multicast traffic described above. Only automatically
follow speakers on a network where you are comfortable receiving their messages.

## Tests

Run `npm test -- --runInBand` after building. Native session tests require IPv4
multicast access. On GitHub-hosted macOS runners, the workflow runs those tests
as root to work around [local network privacy restrictions](https://github.com/actions/runner-images/issues/10924);
the remaining tests run without elevated privileges. The Linux workflow additionally
supports a manually triggered multicast, network-failure and installed
BibleSync-library interoperability run. To run multicast and fault tests locally:

```sh
cc -shared -fPIC test/fixtures/biblesync_fail_send.c -ldl -o build/biblesync-fail-send.so
c++ -std=c++11 -pthread -Isrc/biblesync_compat -Ibuild/Release/obj/gen \
  test/fixtures/biblesync_packet_timers.cpp build/Release/obj/gen/biblesync.cc \
  -o build/biblesync-packet-timers
BIBLESYNC_INTEGRATION=1 BIBLESYNC_FAIL_SEND_LIBRARY="$PWD/build/biblesync-fail-send.so" \
  BIBLESYNC_TIMER_PEER="$PWD/build/biblesync-packet-timers" \
  npm test -- --runInBand test/biblesync_integration.test.js
```

These tests require local IPv4 multicast; the compiler commands shown are for
Linux. The timing test runs for roughly 80 seconds to observe several
standard beacon cycles and subsequent expiry. Set `BIBLESYNC_SYSTEM_PEER` to the
compiled `test/fixtures/biblesync_system_peer.cpp` linked against an installed
BibleSync library to also run bidirectional interoperability tests. See the
Linux CI workflow for compilation.
