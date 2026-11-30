import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { Jam } from '../src/models/Jam.js';
import { Track } from '../src/models/Track.js';
import { User } from '../src/models/User.js';
import { installJamsStore } from '../test-support/jams-store.js';
import { installMemoryModel } from '../test-support/memory-model.js';
import { positionAt, transitionPlayback } from '../src/services/jam-playback.js';

process.env.JWT_SECRET = crypto.randomBytes(32).toString('hex');
const { createApp } = await import('../src/app.js');
const host = 'a'.repeat(24), guest = 'b'.repeat(24), outsider = 'c'.repeat(24);

test('playback clock, pause, seek, selection and end of queue are deterministic', () => {
  const now = new Date('2026-11-30T12:00:10Z');
  const jam = { playback: { trackId: 'one', playing: true, positionSeconds: 12, updatedAt: new Date('2026-11-30T12:00:00Z') } };
  const tracks = [{ id: 'one' }, { id: 'two' }];
  assert.equal(positionAt(jam.playback, now), 22);
  assert.equal(transitionPlayback(jam, tracks, { action: 'pause' }, now).positionSeconds, 22);
  assert.equal(transitionPlayback(jam, tracks, { action: 'pause' }, now).playing, false);
  assert.equal(transitionPlayback(jam, tracks, { action: 'seek', positionSeconds: 4 }, now).positionSeconds, 4);
  assert.equal(transitionPlayback(jam, tracks, { action: 'next' }, now).trackId, 'two');
  assert.equal(transitionPlayback(jam, tracks, { action: 'select', trackId: 'two' }, now).playing, false);
  assert.equal(transitionPlayback(jam, tracks, { action: 'select', trackId: 'absent' }, now), null);
  assert.equal(transitionPlayback(jam, [], { action: 'play' }, now), null);
  const last = { playback: { ...jam.playback, trackId: 'two' } };
  assert.equal(transitionPlayback(last, tracks, { action: 'next' }, now).trackId, null);
  assert.equal(positionAt({ ...jam.playback, positionSeconds: 86400 }, now), 86400);
});

test('jam music API validates sharing, membership, host controls, conflicts and revoked tracks', async t => {
  const stored = installJamsStore(t, Jam);
  installMemoryModel(t, Track); installMemoryModel(t, User);
  for (const [id, name] of [[host, 'Host'], [guest, 'Guest'], [outsider, 'Outsider']]) {
    await User.create({ _id: id, name, email: `${id}@example.test`, passwordHash: 'test' });
  }
  const makeTrack = (ownerId, visibility) => Track.create({ ownerId, visibility, title: 'Music', originalName: 'a.wav', storedName: 'secret.wav', mimeType: 'audio/wav', size: 5 });
  const first = await makeTrack(host, 'friends'), second = await makeTrack(host, 'friends');
  const privateTrack = await makeTrack(host, 'private'), foreign = await makeTrack(guest, 'friends');
  const jam = await Jam.create({ hostId: host, name: 'Session', participantIds: [host, guest], invitedIds: [outsider] });
  const server = createApp().listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const request = (suffix = '', method = 'GET', body, who = host) => fetch(`http://127.0.0.1:${server.address().port}/api/jams/${jam.id}${suffix}`, {
    method, headers: { 'Content-Type': 'application/json', ...(who ? { Authorization: `Bearer ${jwt.sign({ sub: who }, process.env.JWT_SECRET)}` } : {}) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  for (const ids of [[privateTrack.id], [foreign.id]]) assert.equal((await request('/queue', 'PUT', { version: 0, trackIds: ids })).status, 404);
  for (const trackIds of [{ $ne: null }, ['bad'], [first.id, first.id], Array(101).fill(first.id)]) {
    assert.equal((await request('/queue', 'PUT', { version: 0, trackIds })).status, 400);
  }
  assert.equal((await request('/queue', 'PUT', { version: 0, trackIds: [] }, guest)).status, 404);
  assert.equal((await request('/playback', 'PUT', { version: 0, action: 'play' }, null)).status, 401);
  let state = await (await request('/queue', 'PUT', { version: 0, trackIds: [first.id, second.id] })).json();
  assert.deepEqual(state.queue.map(track => track.id), [first.id, second.id]);
  assert.equal(state.queue[0].storedName, undefined);
  assert.equal((await request('', 'GET', undefined, guest)).status, 200);
  assert.equal((await request('', 'GET', undefined, outsider)).status, 404);
  assert.equal((await request('/playback', 'PUT', { version: state.version, action: 'play' }, guest)).status, 404);
  for (const change of [{ action: 'bad' }, { action: 'seek', positionSeconds: -1 }, { action: 'seek', positionSeconds: '5' }, { action: 'seek', positionSeconds: 86401 }, { action: 'select', trackId: {} }]) {
    assert.equal((await request('/playback', 'PUT', { version: state.version, ...change })).status, 400);
  }
  state = await (await request('/playback', 'PUT', { version: state.version, action: 'play' })).json();
  assert.equal(state.playback.trackId, first.id); assert.equal(state.playback.playing, true);
  const writes = await Promise.all(['pause', 'next'].map(action => request('/playback', 'PUT', { version: state.version, action })));
  assert.deepEqual(writes.map(row => row.status).sort(), [200, 409]);
  state = await (await request()).json();
  state = await (await request('/playback', 'PUT', { version: state.version, action: 'select', trackId: first.id })).json();
  state = await (await request('/playback', 'PUT', { version: state.version, action: 'seek', positionSeconds: 14.5 })).json();
  assert.equal(state.playback.positionSeconds, 14.5);
  await Track.updateOne({ _id: first.id }, { $set: { visibility: 'private' } });
  state = await (await request('', 'GET', undefined, guest)).json();
  assert.equal(state.playback.trackId, null); assert.equal(state.playback.playing, false);
  assert.deepEqual(state.queue.map(track => track.id), [second.id]);
  for (const kind of ['audio', 'cover']) {
    assert.equal((await request(`/tracks/${first.id}/${kind}`, 'GET', undefined, guest)).status, 404);
    assert.equal((await request(`/tracks/${second.id}/${kind}`, 'GET', undefined, outsider)).status, 404);
  }
  assert.equal((await request('/membership', 'DELETE', undefined, guest)).status, 204);
  assert.equal((await request(`/tracks/${second.id}/audio`, 'GET', undefined, guest)).status, 404);
  assert.equal((await request('/membership', 'DELETE')).status, 204);
  assert.deepEqual(stored.get(jam.id).queueTrackIds, []);
  assert.equal((await request('/playback', 'PUT', { version: state.version, action: 'play' })).status, 404);
});
