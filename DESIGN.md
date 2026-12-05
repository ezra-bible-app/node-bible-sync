# Design and call flow

`node-bible-sync` is a Node.js wrapper around the BibleSync C++ library. It
connects an application-facing JavaScript API to BibleSync's multicast
networking while keeping blocking and network work off the JavaScript thread.

## Layers

| Layer | Responsibility |
| --- | --- |
| Calling application | Creates a session, selects its mode, decides which speakers to follow, and handles navigation/events. |
| JavaScript wrapper ([biblesync.js](biblesync.js)) | Public `BibleSync` API, input validation, lifecycle state, Promise tracking, speaker snapshots, and `EventEmitter` events. |
| Module entry ([index.js](index.js)) | Loads the compiled native addon and supplies its `BibleSyncSession` class to the JavaScript wrapper. |
| N-API adapter ([binding.cpp](src/napi_module/binding.cpp), [biblesync_session.cpp](src/napi_module/biblesync_session.cpp), [biblesync_session.hpp](src/napi_module/biblesync_session.hpp)) | Exposes the native class, queues commands, owns the worker thread, maps native callbacks to messages, and bridges native and JavaScript threads. |
| BibleSync C++ library | Session modes, multicast networking, packet transmission and reception, speaker discovery, and navigation callbacks. |

The upstream library source is fetched and adapted during the build. The
`node_bible_sync` target compiles it alongside the N-API adapter; see
[binding.gyp](binding.gyp) and [prepare_biblesync.js](scripts/prepare_biblesync.js).

## Example application

This example shows the application-level API. A real application would usually
update its Bible view from the `navigation` event.

```js
const BibleSync = require('node-bible-sync');
const sync = new BibleSync({
  application: 'My Bible App',
  version: '1.0',
  user: 'Alice'
});

sync.on('error', error => console.error('BibleSync:', error));
sync.on('speaker', async speaker => {
  // Discovery does not automatically mean that this speaker is followed.
  await sync.setSpeakerListening(speaker.speakerId, true);
});
sync.on('navigation', navigation => {
  console.log('Navigate to', navigation.reference);
});

await sync.start('personal');
await sync.sendNavigation({ bible: 'KJV', reference: 'John.3.16' });
```

## Starting a session

When the application calls `start('personal')`, the calls proceed as follows:

```text
application
  → BibleSync.start('personal')
  → BibleSync._command('start', { mode: 'personal' })
  → NativeSession.start(commandId, mode)       [N-API]
  → worker thread: BibleSyncSession::Run(...)
  → BibleSync::setMode(BSP_MODE_PERSONAL, Callback, passphrase)
  → native "result" message
  → BibleSync._handleMessage(message)
  → start() Promise resolves or rejects
```

`start()` first validates the mode and changes the wrapper state to `starting`.
`_command()` creates a command ID and stores the Promise's resolve/reject
functions in `_pending`. The N-API `Start()` method claims the process-wide
active-session slot and launches `BibleSyncSession::Run()` on a worker thread.
The worker constructs a BibleSync object, maps the mode string to the
corresponding native mode, and starts the library with `setMode()`.

The worker reports startup completion as a result message with the command ID.
The JavaScript callback routes it through `_handleMessage()`, which finds the
matching entry in `_pending` and settles the Promise. On success, `start()`
changes the JS state to `running`. Only one session may be active in a process.

## Following a discovered speaker

The worker polls for incoming packets. Packet-only receive polling occurs about
every 100 ms; the one-second maintenance tick also performs speaker aging and
beacon-related work. When BibleSync reports a newly discovered speaker, the
callback path is:

```text
BibleSync library
  → BibleSyncSession::Callback(cmd = 'S', ...)
  → BibleSyncSession::OnEvent(...)
  → Emit("speaker", ...)
  → N-API ThreadSafeFunction
  → JS this._dispatch(message)
  → BibleSync._handleMessage(message)
  → EventEmitter emits "speaker"
  → application's "speaker" listener
```

The native library callback runs on the worker thread, not the Node.js event
loop. `Emit()` therefore uses a N-API ThreadSafeFunction to deliver the message
back safely to JavaScript. The wrapper records the discovered speaker and emits
the public `speaker` event.

Speakers begin with `listening: false`; on discovery the native adapter also
explicitly disables listening for that speaker. To opt in, the application
calls `setSpeakerListening(speakerId, true)`:

```text
application's speaker listener
  → BibleSync.setSpeakerListening(speakerId, true)
  → BibleSync._command('listen', ...)
  → NativeSession.enqueue(commandId, 'listen', args)
  → native command queue
  → worker: BibleSync::listenToSpeaker(true, speakerId)
  → native "result" message
  → Promise resolves; JS speaker snapshot is updated
```

Speaker discovery and receiving navigation are separate: discovery alone does
not opt the application into following the speaker.

## Sending navigation

For `sendNavigation({ bible: 'KJV', reference: 'John.3.16' })`, the path is:

```text
application
  → BibleSync.sendNavigation(navigation)
  → validate fields and apply defaults
  → BibleSync._command('send', data)
  → NativeSession.enqueue(commandId, 'send', data)   [N-API]
  → native command queue
  → worker: BibleSync::Transmit(...)
  → native "result" message
  → BibleSync._handleMessage(message)
  → sendNavigation() Promise resolves or rejects
```

The wrapper defaults `group` to `"1"`, `domain` to `"BIBLE-VERSE"`, and the
alternate reference to an empty string. It validates the fields before
forwarding the command. The worker checks the session mode and packet size
before calling `Transmit()`. An audience-mode session cannot send, so its
send command returns an error and the Promise rejects.

The Promise reports whether the native transmit operation succeeded; it is not
an acknowledgment that another device received or displayed the navigation.

## Receiving navigation

After a speaker is followed, a received navigation packet is delivered through
the same native callback and thread-safe bridge:

```text
BibleSync::ReceivePackets() / BibleSync::Receive()
  → BibleSyncSession::Callback(cmd = 'N', ...)
  → BibleSyncSession::OnEvent(...)
  → Emit("navigation", fields...)
  → N-API ThreadSafeFunction
  → JS this._dispatch(message)
  → BibleSync._handleMessage(message)
  → EventEmitter emits "navigation"
  → application's "navigation" listener
```

The wrapper maps the native callback fields to a JS object containing
`speakerId`, `bible`, `reference`, `alternateReference`, `group`, and `domain`.
The application decides how to apply that reference to its own UI. It should
not blindly send received navigation back out, which could create an echo
between peers.

## Stopping and errors

`stop()` queues a stop command. The worker disables the native BibleSync mode,
clears speaker state, marks the session inactive, and returns a result. The
wrapper resolves the Promise and clears its speaker snapshot. Session events
are suppressed during shutdown, so none are delivered after `stop()` resolves.

Ordinary command failures return an error in the command's result message and
reject its Promise. Native events such as errors and diagnostics are mapped to
the corresponding JS events. A fatal worker failure rejects pending commands,
sets the wrapper state to stopped, and emits `error`; the application must
explicitly start again if it wants a new session.

For API signatures, options, and event payloads, see [API.md](API.md).
