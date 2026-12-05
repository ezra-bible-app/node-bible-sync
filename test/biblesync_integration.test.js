/* This file is part of node-bible-sync.

   Copyright (C) 2026 Tobias Klein <contact@tklein.info>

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

const path = require('path');
const { fork, spawn, spawnSync } = require('child_process');
const { randomBytes } = require('crypto');
const readline = require('readline');
const dgram = require('dgram');
const { performance } = require('perf_hooks');

const integration = process.env.BIBLESYNC_INTEGRATION === '1' ? test : test.skip;
jest.setTimeout(110000);

const timerIntegration = process.env.BIBLESYNC_TIMER_PEER ? integration : test.skip;
timerIntegration('packet-only polls preserve maintenance counters and bounded batches', () => {
  const result = spawnSync(process.env.BIBLESYNC_TIMER_PEER, [], { encoding: 'utf8', timeout: 10000 });
  expect(result.error).toBeUndefined();
  expect({ status: result.status, stderr: result.stderr }).toEqual({ status: 0, stderr: '' });
  expect(result.stdout).toContain('packet-only timers and bounded batch verified');
});

integration('measures discovery after a running speaker sends its next beacon', async () => {
  const passphrase = `nsi-test-${randomBytes(12).toString('hex')}`;
  const observer = dgram.createSocket({ type: 'udp4', reuseAddr: true });
  const beacons = [];
  let wakeBeacon;
  observer.on('message', packet => {
    if (packet[5] === 3 && packet.includes(Buffer.from(passphrase))) {
      beacons.push(performance.now());
      if (wakeBeacon) wakeBeacon();
    }
  });
  await new Promise((resolve, reject) => {
    observer.once('error', reject);
    observer.bind(22272, () => {
      try {
        observer.addMembership('239.225.27.227');
        resolve();
      } catch (error) {
        reject(error);
      }
    });
  });
  async function nextBeacon(index) {
    while (beacons.length <= index) {
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Timed out waiting for beacon')), 15000);
        wakeBeacon = () => { clearTimeout(timer); wakeBeacon = null; resolve(); };
      });
    }
    return beacons[index];
  }
  const speaker = peer('speaker', 'latency-speaker', passphrase);
  let audience;
  const latencies = [];
  const intervals = [];
  const joinWaits = [];
  try {
    await speaker.waitFor(message => message.type === 'ready');
    let previous = await nextBeacon(0);
    for (const delay of [250, 5000]) {
      await new Promise(resolve => setTimeout(resolve, Math.max(0, previous + delay - performance.now())));
      audience = peer('audience', `latency-audience-${delay}`, passphrase);
      await audience.waitFor(message => message.type === 'ready');
      const joined = performance.now();
      const discovery = audience.waitFor(message => message.type === 'speaker', 15000)
        .then(message => ({ message, time: performance.now() }));
      const arrival = await nextBeacon(latencies.length + 1);
      const found = await discovery;
      expect(found.message.data).toMatchObject({ user: 'latency-speaker', listening: false });
      expect(arrival - previous).toBeGreaterThan(8500);
      expect(arrival - previous).toBeLessThan(12000);
      expect(arrival).toBeGreaterThan(joined);
      intervals.push(arrival - previous);
      joinWaits.push(arrival - joined);
      const latency = found.time - arrival;
      latencies.push(latency);
      if (process.env.BIBLESYNC_LATENCY_BASELINE !== '1') {
        expect(latency).toBeLessThan(500);
      }
      if (delay !== 5000) {
        await audience.command('stop');
        audience.child.disconnect();
        audience = null;
      }
      previous = arrival;
    }
    console.log(`Beacon arrival-to-discovery latency (ms): ${latencies.map(n => n.toFixed(1)).join(', ')}`);
    for (let i = 3; i <= 5; i++) {
      const arrival = await nextBeacon(i);
      expect(arrival - previous).toBeGreaterThan(8500);
      expect(arrival - previous).toBeLessThan(12000);
      expect(audience.events.filter(message => message.type === 'speakerRemoved')).toEqual([]);
      intervals.push(arrival - previous);
      previous = arrival;
    }
    console.log(`Beacon intervals (ms): ${intervals.map(n => n.toFixed(1)).join(', ')}`);
    console.log(`Audience join-to-beacon waits (ms): ${joinWaits.map(n => n.toFixed(1)).join(', ')}`);
    await speaker.command('stop');
    await audience.waitFor(message => message.type === 'speakerRemoved', 35000);
    const lifetime = performance.now() - previous;
    expect(lifetime).toBeGreaterThan(27000);
    expect(lifetime).toBeLessThan(35000);
    console.log(`Last beacon-to-expiry (ms): ${lifetime.toFixed(1)}`);
  } finally {
    if (audience && audience.child.connected) await audience.command('stop').catch(() => {});
    if (audience && audience.child.connected) audience.child.disconnect();
    if (speaker.child.connected) await speaker.command('stop').catch(() => {});
    if (speaker.child.connected) speaker.child.disconnect();
    observer.close();
  }
});

function peer(mode, name, passphrase, immediate = false, environment = {}) {
  const child = fork(path.join(__dirname, 'fixtures', 'biblesync_peer.js'), [mode, name, passphrase, immediate ? 'immediate' : ''], {
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    env: { ...process.env, ...environment }
  });

  const events = [];
  const waiters = [];
  let nextId = 0;
  child.on('message', message => {
    const index = waiters.findIndex(waiter => waiter.predicate(message));
    if (index >= 0) {
      const waiter = waiters.splice(index, 1)[0];
      clearTimeout(waiter.timer);
      waiter.resolve(message);
    } else {
      events.push(message);
    }
  });
  function waitFor(predicate, timeout = 7000) {
    const index = events.findIndex(predicate);
    if (index >= 0) return Promise.resolve(events.splice(index, 1)[0]);
    return new Promise((resolve, reject) => {
      const waiter = { predicate, resolve };
      waiter.timer = setTimeout(() => {
        const index = waiters.indexOf(waiter);
        if (index >= 0) waiters.splice(index, 1);
        reject(new Error(`Timed out waiting for ${name}; received ${JSON.stringify(events)}`));
      }, timeout);
      waiters.push(waiter);
    });
  }
  async function command(type, data = {}) {
    const id = String(++nextId);
    child.send({ type, id, ...data });
    const result = await waitFor(message => message.type === 'result' && message.id === id);
    if (result.error) throw new Error(result.error);
  }
  return { child, events, waitFor, command };
}

const faultIntegration = process.env.BIBLESYNC_FAIL_SEND_LIBRARY ? integration : test.skip;
faultIntegration('startup socket failure rejects without sending an initial beacon', async () => {
  const speaker = peer('speaker', 'fault-test', 'BibleSync', false, {
    LD_PRELOAD: process.env.BIBLESYNC_FAIL_SEND_LIBRARY,
    BIBLESYNC_FAIL_BIND: '1'
  });
  let stderr = '';
  speaker.child.stderr.on('data', data => { stderr += data; });
  const exited = new Promise(resolve => speaker.child.once('exit', resolve));
  try {
    const error = await speaker.waitFor(message => message.type === 'startupError');
    expect(error.message).toContain('bind');
    await exited;
    expect(stderr).not.toContain('unexpected sendto');
  } finally {
    if (speaker.child.connected) speaker.child.disconnect();
    if (speaker.child.exitCode === null) speaker.child.kill();
  }
});

faultIntegration('periodic beacon send failure stops the session and allows restart', async () => {
  const passphrase = `nsi-test-${randomBytes(12).toString('hex')}`;
  const speaker = peer('speaker', 'fault-test', passphrase, false, {
    LD_PRELOAD: process.env.BIBLESYNC_FAIL_SEND_LIBRARY
  });
  try {
    await speaker.waitFor(message => message.type === 'ready');
    await speaker.waitFor(message => message.type === 'error' && message.message.includes('stopped after a network failure'), 15000);
    await speaker.command('start', { mode: 'speaker' });
    await speaker.command('stop');
  } finally {
    if (speaker.child.connected) await speaker.command('stop').catch(() => {});
    if (speaker.child.connected) speaker.child.disconnect();
    if (speaker.child.exitCode === null) speaker.child.kill();
  }
});

const systemIntegration = process.env.BIBLESYNC_SYSTEM_PEER ? integration : test.skip;
systemIntegration('receives navigation from the system BibleSync library used by Xiphos', async () => {
  const passphrase = `nsi-test-${randomBytes(12).toString('hex')}`;
  const audience = peer('audience', 'audience', passphrase);
  let speaker;
  try {
    await audience.waitFor(message => message.type === 'ready');
    speaker = spawn(process.env.BIBLESYNC_SYSTEM_PEER, [passphrase], { stdio: ['pipe', 'pipe', 'pipe'] });
    const lines = readline.createInterface({ input: speaker.stdout });
    await new Promise((resolve, reject) => {
      lines.once('line', line => line === 'ready' ? resolve() : reject(new Error(line)));
      speaker.once('error', reject);
      speaker.once('exit', code => reject(new Error(`System peer exited before startup (${code})`)));
    });
    const discovery = await audience.waitFor(message => message.type === 'speaker');
    expect(discovery.data.user).toBe('system-peer');
    await audience.command('listen', { speakerId: discovery.data.speakerId, listening: true });
    speaker.stdin.write('send\n');
    const message = await audience.waitFor(event => event.type === 'navigation');
    expect(message.data).toMatchObject({ bible: 'KJV', reference: 'John.3.16' });
    speaker.stdin.write('stop\n');
  } finally {
    if (speaker && speaker.exitCode === null) speaker.kill();
    if (audience.child.connected) await audience.command('stop').catch(() => {});
    if (audience.child.connected) audience.child.disconnect();
    if (audience.child.exitCode === null) audience.child.kill();
  }
});

systemIntegration('sends navigation and optional fields to the system BibleSync library', async () => {
  const passphrase = `nsi-test-${randomBytes(12).toString('hex')}`;
  const audience = spawn(process.env.BIBLESYNC_SYSTEM_PEER, [passphrase, 'audience'],
    { stdio: ['pipe', 'pipe', 'pipe'] });
  const lines = readline.createInterface({ input: audience.stdout });
  const received = [];
  const waiters = [];
  let peerError;
  function failWaiters(error) {
    peerError = error;
    for (const waiter of waiters.splice(0)) {
      clearTimeout(waiter.timer);
      waiter.reject(error);
    }
  }
  audience.on('error', failWaiters);
  audience.on('exit', code => failWaiters(new Error(`System peer exited (${code})`)));
  lines.on('line', line => {
    const index = waiters.findIndex(waiter => waiter.predicate(line));
    if (index < 0) received.push(line);
    else {
      const waiter = waiters.splice(index, 1)[0];
      clearTimeout(waiter.timer);
      waiter.resolve(line);
    }
  });
  function waitForLine(predicate) {
    if (peerError) return Promise.reject(peerError);
    const index = received.findIndex(predicate);
    if (index >= 0) return Promise.resolve(received.splice(index, 1)[0]);
    return new Promise((resolve, reject) => {
      const waiter = { predicate, resolve, reject };
      waiter.timer = setTimeout(() => {
        waiters.splice(waiters.indexOf(waiter), 1);
        reject(new Error(`Timed out waiting for system peer; received ${JSON.stringify(received)}`));
      }, 7000);
      waiters.push(waiter);
    });
  }
  let speaker;
  try {
    await waitForLine(line => line === 'ready');
    speaker = peer('speaker', 'speaker', passphrase);
    await speaker.waitFor(message => message.type === 'ready');
    await waitForLine(line => line === 'speaker');
    await speaker.command('send', { data: {
      bible: 'KJV', reference: 'John.3.16', alternateReference: 'John 3:16', group: '3'
    } });
    expect(await waitForLine(line => line.startsWith('navigation|')))
      .toBe('navigation|KJV|John.3.16|John 3:16|3|BIBLE-VERSE');
    audience.stdin.write('stop\n');
  } finally {
    lines.close();
    if (audience.exitCode === null) audience.kill();
    if (speaker && speaker.child.connected) await speaker.command('stop').catch(() => {});
    if (speaker && speaker.child.connected) speaker.child.disconnect();
    if (speaker && speaker.child.exitCode === null) speaker.child.kill();
  }
});

integration('real peers require opt-in and deliver navigation without truncation', async () => {
  const passphrase = `nsi-test-${randomBytes(12).toString('hex')}`;
  const audience = peer('audience', 'audience', passphrase);
  let speaker;
  let outsider;
  try {
    await audience.waitFor(message => message.type === 'ready');
    speaker = peer('speaker', 'speaker', passphrase, true);
    await speaker.waitFor(message => message.type === 'ready');
    const discovery = await audience.waitFor(message => message.type === 'speaker');
    expect(discovery.data.listening).toBe(false);
    await audience.waitFor(message => message.type === 'diagnostic' && message.data.message.startsWith('sync:'));
    expect(audience.events.filter(message => message.type === 'navigation')).toEqual([]);
    const navigation = { bible: 'KJV', reference: 'John.3.16', alternateReference: 'John.3.17', group: '2' };
    await speaker.command('send', { data: navigation });
    await new Promise(resolve => setTimeout(resolve, 1500));
    expect(audience.events.filter(message => message.type === 'navigation')).toEqual([]);
    await audience.command('listen', { speakerId: discovery.data.speakerId, listening: true });
    await speaker.command('send', { data: navigation });
    const received = await audience.waitFor(message => message.type === 'navigation');
    expect(received.data).toMatchObject({ ...navigation, domain: 'BIBLE-VERSE', speakerId: discovery.data.speakerId });
    await expect(audience.command('send', { data: navigation })).rejects.toThrow('Audience mode');
    await expect(speaker.command('send', { data: { bible: 'KJV', reference: 'å'.repeat(1000) } }))
      .rejects.toThrow('packet size');
    await audience.command('listen', { speakerId: discovery.data.speakerId, listening: false });
    await speaker.command('send', { data: navigation });
    await new Promise(resolve => setTimeout(resolve, 1500));
    expect(audience.events.filter(message => message.type === 'navigation')).toEqual([]);
    outsider = peer('speaker', 'outsider', `${passphrase}-other`);
    await outsider.waitFor(message => message.type === 'ready');
    await audience.waitFor(message => message.type === 'diagnostic' && message.data.message.includes('outsider'));
    expect(audience.events.filter(message => message.type === 'speaker' && message.data.user === 'outsider')).toEqual([]);
    await outsider.command('stop');
    await speaker.command('stop');
    const removed = await audience.waitFor(message => message.type === 'speakerRemoved', 37000);
    expect(removed.data.speakerId).toBe(discovery.data.speakerId);
  } finally {
    if (outsider && outsider.child.connected) await outsider.command('stop').catch(() => {});
    if (speaker && speaker.child.connected) await speaker.command('stop').catch(() => {});
    if (audience.child.connected) await audience.command('stop').catch(() => {});
    if (outsider && outsider.child.connected) outsider.child.disconnect();
    if (speaker && speaker.child.connected) speaker.child.disconnect();
    if (audience.child.connected) audience.child.disconnect();
    if (outsider && outsider.child.exitCode === null) outsider.child.kill();
    if (speaker && speaker.child.exitCode === null) speaker.child.kill();
    if (audience.child.exitCode === null) audience.child.kill();
  }
});

integration('personal peers can explicitly follow one another in both directions', async () => {
  const passphrase = `nsi-test-${randomBytes(12).toString('hex')}`;
  const first = peer('personal', 'first', passphrase);
  let second;
  try {
    await first.waitFor(message => message.type === 'ready');
    second = peer('personal', 'second', passphrase);
    await second.waitFor(message => message.type === 'ready');
    const firstDiscovery = await first.waitFor(message => message.type === 'speaker', 14000);
    const secondDiscovery = await second.waitFor(message => message.type === 'speaker', 14000);
    await first.command('listen', { speakerId: firstDiscovery.data.speakerId, listening: true });
    await second.command('listen', { speakerId: secondDiscovery.data.speakerId, listening: true });
    await first.command('send', { data: { bible: 'KJV', reference: 'John.3.16' } });
    await second.command('send', { data: { bible: 'KJV', reference: 'John.3.17' } });
    expect((await first.waitFor(message => message.type === 'navigation')).data.reference).toBe('John.3.17');
    expect((await second.waitFor(message => message.type === 'navigation')).data.reference).toBe('John.3.16');
  } finally {
    if (second && second.child.connected) await second.command('stop').catch(() => {});
    if (first.child.connected) await first.command('stop').catch(() => {});
    if (second && second.child.connected) second.child.disconnect();
    if (first.child.connected) first.child.disconnect();
    if (second && second.child.exitCode === null) second.child.kill();
    if (first.child.exitCode === null) first.child.kill();
  }
});

integration('multiple speakers require separate approval and restart cleanly', async () => {
  const passphrase = `nsi-test-${randomBytes(12).toString('hex')}`;
  const audience = peer('audience', 'main-audience', passphrase);
  const others = [];
  try {
    await audience.waitFor(message => message.type === 'ready');
    const presenceOnly = peer('audience', 'presence-only', passphrase);
    others.push(presenceOnly);
    await presenceOnly.waitFor(message => message.type === 'ready');
    await audience.waitFor(message => message.type === 'presence' && message.data.user === 'presence-only');
    expect(audience.events.filter(message => message.type === 'speaker')).toEqual([]);

    const first = peer('speaker', 'first-speaker', passphrase);
    others.push(first);
    await first.waitFor(message => message.type === 'ready');
    const firstSpeaker = (await audience.waitFor(message => message.type === 'speaker')).data;
    const second = peer('speaker', 'second-speaker', passphrase);
    others.push(second);
    await second.waitFor(message => message.type === 'ready');
    const secondSpeaker = (await audience.waitFor(message => message.type === 'speaker')).data;
    expect(firstSpeaker.listening).toBe(false);
    expect(secondSpeaker.listening).toBe(false);
    expect(firstSpeaker.speakerId).not.toBe(secondSpeaker.speakerId);
    await audience.command('listen', { speakerId: firstSpeaker.speakerId, listening: true });
    await first.command('send', { data: { bible: 'KJV', reference: 'John.3.16' } });
    await second.command('send', { data: { bible: 'KJV', reference: 'John.3.17' } });
    expect((await audience.waitFor(message => message.type === 'navigation')).data.speakerId)
      .toBe(firstSpeaker.speakerId);
    await audience.waitFor(message => message.type === 'diagnostic' && message.data.message.startsWith('sync: second-speaker'));
    expect(audience.events.filter(message => message.type === 'navigation')).toEqual([]);
    await audience.command('listen', { speakerId: firstSpeaker.speakerId, listening: false });
    await audience.command('listen', { speakerId: secondSpeaker.speakerId, listening: true });
    await second.command('send', { data: { bible: 'KJV', reference: 'John.3.18' } });
    expect((await audience.waitFor(message => message.type === 'navigation')).data.speakerId)
      .toBe(secondSpeaker.speakerId);
    await audience.command('stop');
    audience.events.length = 0;
    await second.command('send', { data: { bible: 'KJV', reference: 'John.3.19' } });
    await new Promise(resolve => setTimeout(resolve, 300));
    expect(audience.events).toEqual([]);
    await audience.command('start', { mode: 'audience' });
    const rediscovered = (await audience.waitFor(message => message.type === 'speaker', 15000)).data;
    expect(rediscovered.listening).toBe(false);
  } finally {
    for (const other of others) {
      if (other.child.connected) await other.command('stop').catch(() => {});
      if (other.child.connected) other.child.disconnect();
      if (other.child.exitCode === null) other.child.kill();
    }
    if (audience.child.connected) await audience.command('stop').catch(() => {});
    if (audience.child.connected) audience.child.disconnect();
    if (audience.child.exitCode === null) audience.child.kill();
  }
});

integration('busy receive queue reports overflow and permits restart', async () => {
  const passphrase = `nsi-test-${randomBytes(12).toString('hex')}`;
  const audience = peer('audience', 'busy-audience', passphrase);
  let speaker;
  try {
    await audience.waitFor(message => message.type === 'ready');
    speaker = peer('speaker', 'busy-speaker', passphrase);
    await speaker.waitFor(message => message.type === 'ready');
    const discovery = await audience.waitFor(message => message.type === 'speaker');
    await audience.command('listen', { speakerId: discovery.data.speakerId, listening: true });
    const block = audience.command('block', { duration: 3500 });
    await audience.waitFor(message => message.type === 'blocking');
    await speaker.command('burst', { count: 500, interval: 4 });
    await block;
    const failure = await audience.waitFor(message => message.type === 'error' && message.message.includes('event queue overflow'));
    expect(failure.message).toContain('session stopped');
    await audience.command('start', { mode: 'audience' });
    await audience.command('stop');
  } finally {
    if (speaker && speaker.child.connected) await speaker.command('stop').catch(() => {});
    if (speaker && speaker.child.connected) speaker.child.disconnect();
    if (speaker && speaker.child.exitCode === null) speaker.child.kill();
    if (audience.child.connected) await audience.command('stop').catch(() => {});
    if (audience.child.connected) audience.child.disconnect();
    if (audience.child.exitCode === null) audience.child.kill();
  }
});

integration('stop remains responsive while packets arrive and suppresses later events', async () => {
  const passphrase = `nsi-test-${randomBytes(12).toString('hex')}`;
  const audience = peer('audience', 'stop-audience', passphrase);
  let speaker;
  try {
    await audience.waitFor(message => message.type === 'ready');
    speaker = peer('speaker', 'stop-speaker', passphrase);
    await speaker.waitFor(message => message.type === 'ready');
    const discovery = await audience.waitFor(message => message.type === 'speaker');
    await audience.command('listen', { speakerId: discovery.data.speakerId, listening: true });
    const burst = speaker.command('burst', { count: 300, interval: 4 });
    await audience.waitFor(message => message.type === 'navigation');
    const start = performance.now();
    await audience.command('stop');
    expect(performance.now() - start).toBeLessThan(2000);
    audience.events.length = 0;
    await burst;
    await new Promise(resolve => setTimeout(resolve, 300));
    expect(audience.events).toEqual([]);
  } finally {
    if (speaker && speaker.child.connected) await speaker.command('stop').catch(() => {});
    if (speaker && speaker.child.connected) speaker.child.disconnect();
    if (speaker && speaker.child.exitCode === null) speaker.child.kill();
    if (audience.child.connected) await audience.command('stop').catch(() => {});
    if (audience.child.connected) audience.child.disconnect();
    if (audience.child.exitCode === null) audience.child.kill();
  }
});
