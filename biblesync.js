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

/* Originally developed for node-sword-interface. */
const { EventEmitter } = require('events');

function field(name, value, allowEmpty = false) {
  if (typeof value !== 'string' || (!allowEmpty && !value) || /[\x00-\x1f\x7f]/.test(value)) {
    throw new TypeError(`${name} must be ${allowEmpty ? 'a' : 'a non-empty'} string without control characters`);
  }
  return value;
}

/**
 * Creates the public BibleSync class around the native addon.
 * @private
 */
function createBibleSyncClass(NativeSession) {
  /**
   * A local-network BibleSync session. Constructing a session does not use the network.
   * Attach an `error` listener before starting.
   * @class BibleSync
   * @extends EventEmitter
   * @param {Object} options - Identification and conversation options.
   * @param {String} options.application - Application name.
   * @param {String} options.version - Application version.
   * @param {String} options.user - User's display name.
   * @param {String} [options.passphrase=BibleSync] - Conversation discriminator, not a secret.
   */
  return class BibleSync extends EventEmitter {
    /**
     * @param {Object} options - Identification and conversation options.
     * @param {String} options.application - Application name.
     * @param {String} options.version - Application version.
     * @param {String} options.user - User's display name.
     * @param {String} [options.passphrase=BibleSync] - Conversation discriminator, not a secret.
     */
    constructor(options) {
      super();
      if (!options || typeof options !== 'object') throw new TypeError('BibleSync options are required');
      const settings = {
        application: field('application', options.application),
        version: field('version', options.version),
        user: field('user', options.user),
        passphrase: field('passphrase', options.passphrase === undefined ? 'BibleSync' : options.passphrase)
      };
      this._state = 'stopped';
      this._nextId = 0;
      this._pending = new Map();
      this._speakers = new Map();
      this._dispatch = message => this._handleMessage(message);
      this._native = new NativeSession(settings, this._dispatch);
    }

    _command(type, args = {}) {
      const id = String(++this._nextId);
      return new Promise((resolve, reject) => {
        this._pending.set(id, { resolve, reject });
        try {
          if (type === 'start') this._native.start(id, args.mode);
          else this._native.enqueue(id, type, args);
        } catch (error) {
          this._pending.delete(id);
          reject(error);
        }
      });
    }

    _handleMessage(message) {
      if (message.type === 'result') {
        const pending = this._pending.get(message.id);
        if (pending) {
          this._pending.delete(message.id);
          if (message.error) pending.reject(new Error(message.error));
          else pending.resolve();
        }
        return;
      }
      if (message.type === 'fatal') {
        this._state = 'stopped';
        this._speakers.clear();
        const error = new Error(message.error);
        for (const pending of this._pending.values()) pending.reject(error);
        this._pending.clear();
        this.emit('error', error);
        return;
      }
      if (this._state === 'stopping' || this._state === 'stopped') return;
      const { speakerId } = message;
      if (message.type === 'speaker') {
        const speaker = {
          speakerId, user: message.user, address: message.address,
          application: message.application, device: message.device, listening: false
        };
        this._speakers.set(speakerId, speaker);
        this.emit('speaker', { ...speaker });
      } else if (message.type === 'speakerRemoved') {
        this._speakers.delete(speakerId);
        this.emit('speakerRemoved', { speakerId });
      } else if (message.type === 'navigation') {
        this.emit('navigation', {
          speakerId, bible: message.bible, reference: message.reference,
          alternateReference: message.alternateReference, group: message.group, domain: message.domain
        });
      } else if (message.type === 'presence') {
        this.emit('presence', {
          speakerId, user: message.user, address: message.address,
          application: message.application, device: message.device
        });
      } else if (message.type === 'error') {
        this.emit('error', new Error(message.error));
      } else if (message.type === 'diagnostic') {
        this.emit('diagnostic', { speakerId, message: message.error });
      }
    }

    /**
     * Starts the session in `personal`, `speaker`, or `audience` mode.
     * Only one BibleSync session can be active in a process.
     * @memberof BibleSync
     * @instance
     * @param {String} mode - Desired BibleSync mode.
     * @returns {Promise<void>}
     */
    async start(mode) {
      if (!['personal', 'speaker', 'audience'].includes(mode)) throw new TypeError('Invalid BibleSync mode');
      if (this._state !== 'stopped') throw new Error('BibleSync session is already active or starting');
      this._state = 'starting';
      this._startPromise = this._command('start', { mode });
      try {
        await this._startPromise;
        if (this._state === 'starting') this._state = 'running';
      } catch (error) {
        this._state = 'stopped';
        throw error;
      }
    }

    /**
     * Stops networking and polling. No session events are delivered after this resolves.
     * @memberof BibleSync
     * @instance
     * @returns {Promise<void>}
     */
    async stop() {
      if (this._state === 'starting') {
        try { await this._startPromise; } catch (_) { return; }
      }
      if (this._state === 'stopped') return;
      if (this._state === 'stopping') return this._stopPromise;
      this._state = 'stopping';
      this._stopPromise = this._command('stop');
      try {
        await this._stopPromise;
        this._state = 'stopped';
        this._speakers.clear();
      } catch (error) {
        if (this._state === 'stopping') this._state = 'running';
        throw error;
      }
    }

    /**
     * Sends a navigation message. Do not send a navigation received from another peer.
     * @memberof BibleSync
     * @instance
     * @param {Object} navigation - Navigation data.
     * @param {String} navigation.bible - Bible abbreviation.
     * @param {String} navigation.reference - Standards-compliant OSIS or BibleRef reference.
     * @param {String} [navigation.alternateReference] - Optional alternate reference.
     * @param {String} [navigation.group=1] - Synchronization group from 1 to 9.
     * @param {String} [navigation.domain=BIBLE-VERSE] - Synchronization domain.
     * @returns {Promise<void>}
     */
    async sendNavigation(navigation) {
      if (this._state !== 'running') throw new Error('BibleSync session is not running');
      if (!navigation || typeof navigation !== 'object') throw new TypeError('Navigation is required');
      const data = {
        bible: field('bible', navigation.bible),
        reference: field('reference', navigation.reference),
        alternateReference: field('alternateReference', navigation.alternateReference === undefined ? '' : navigation.alternateReference, true),
        group: field('group', navigation.group === undefined ? '1' : navigation.group),
        domain: field('domain', navigation.domain === undefined ? 'BIBLE-VERSE' : navigation.domain)
      };
      if (!/^[1-9]$/.test(data.group)) throw new TypeError('group must be a digit from 1 to 9');
      if (data.domain !== 'BIBLE-VERSE') throw new TypeError('domain must be BIBLE-VERSE');
      return this._command('send', data);
    }

    /**
     * Explicitly enables or disables listening to a discovered speaker.
     * @memberof BibleSync
     * @instance
     * @param {String} speakerId - Discovered speaker UUID.
     * @param {Boolean} listening - Whether navigation from the speaker is accepted.
     * @returns {Promise<void>}
     */
    async setSpeakerListening(speakerId, listening) {
      if (this._state !== 'running') throw new Error('BibleSync session is not running');
      field('speakerId', speakerId);
      if (typeof listening !== 'boolean') throw new TypeError('listening must be a boolean');
      await this._command('listen', { speakerId, listening });
      const speaker = this._speakers.get(speakerId);
      if (speaker) speaker.listening = listening;
    }

    /**
     * Returns a snapshot of discovered speakers and their selected listening status.
     * @memberof BibleSync
     * @instance
     * @returns {Object[]}
     */
    getSpeakers() {
      return Array.from(this._speakers.values(), speaker => ({ ...speaker }));
    }
  };
}

module.exports = createBibleSyncClass;
