<a name="BibleSync"></a>

## BibleSync ⇐ <code>EventEmitter</code>
**Kind**: global class  
**Extends**: <code>EventEmitter</code>  

* [BibleSync](#BibleSync) ⇐ <code>EventEmitter</code>
    * [new BibleSync(options)](#new_BibleSync_new)
    * [.start(mode)](#BibleSync+start) ⇒ <code>Promise.&lt;void&gt;</code>
    * [.stop()](#BibleSync+stop) ⇒ <code>Promise.&lt;void&gt;</code>
    * [.sendNavigation(navigation)](#BibleSync+sendNavigation) ⇒ <code>Promise.&lt;void&gt;</code>
    * [.setSpeakerListening(speakerId, listening)](#BibleSync+setSpeakerListening) ⇒ <code>Promise.&lt;void&gt;</code>
    * [.getSpeakers()](#BibleSync+getSpeakers) ⇒ <code>Array.&lt;Object&gt;</code>

<a name="new_BibleSync_new"></a>

### new BibleSync(options)
A local-network BibleSync session. Constructing a session does not use the network.
Attach an `error` listener before starting.


| Param | Type | Default | Description |
| --- | --- | --- | --- |
| options | <code>Object</code> |  | Identification and conversation options. |
| options.application | <code>String</code> |  | Application name. |
| options.version | <code>String</code> |  | Application version. |
| options.user | <code>String</code> |  | User's display name. |
| [options.passphrase] | <code>String</code> | <code>BibleSync</code> | Conversation discriminator, not a secret. |

<a name="BibleSync+start"></a>

### bibleSync.start(mode) ⇒ <code>Promise.&lt;void&gt;</code>
Starts the session in `personal`, `speaker`, or `audience` mode.
Only one BibleSync session can be active in a process.

**Kind**: instance method of [<code>BibleSync</code>](#BibleSync)  

| Param | Type | Description |
| --- | --- | --- |
| mode | <code>String</code> | Desired BibleSync mode. |

<a name="BibleSync+stop"></a>

### bibleSync.stop() ⇒ <code>Promise.&lt;void&gt;</code>
Stops networking and polling. No session events are delivered after this resolves.

**Kind**: instance method of [<code>BibleSync</code>](#BibleSync)  
<a name="BibleSync+sendNavigation"></a>

### bibleSync.sendNavigation(navigation) ⇒ <code>Promise.&lt;void&gt;</code>
Sends a navigation message. Do not send a navigation received from another peer.

**Kind**: instance method of [<code>BibleSync</code>](#BibleSync)  

| Param | Type | Default | Description |
| --- | --- | --- | --- |
| navigation | <code>Object</code> |  | Navigation data. |
| navigation.bible | <code>String</code> |  | Bible abbreviation. |
| navigation.reference | <code>String</code> |  | Standards-compliant OSIS or BibleRef reference. |
| [navigation.alternateReference] | <code>String</code> |  | Optional alternate reference. |
| [navigation.group] | <code>String</code> | <code>1</code> | Synchronization group from 1 to 9. |
| [navigation.domain] | <code>String</code> | <code>BIBLE-VERSE</code> | Synchronization domain. |

<a name="BibleSync+setSpeakerListening"></a>

### bibleSync.setSpeakerListening(speakerId, listening) ⇒ <code>Promise.&lt;void&gt;</code>
Explicitly enables or disables listening to a discovered speaker.

**Kind**: instance method of [<code>BibleSync</code>](#BibleSync)  

| Param | Type | Description |
| --- | --- | --- |
| speakerId | <code>String</code> | Discovered speaker UUID. |
| listening | <code>Boolean</code> | Whether navigation from the speaker is accepted. |

<a name="BibleSync+getSpeakers"></a>

### bibleSync.getSpeakers() ⇒ <code>Array.&lt;Object&gt;</code>
Returns a snapshot of discovered speakers and their selected listening status.

**Kind**: instance method of [<code>BibleSync</code>](#BibleSync)  
