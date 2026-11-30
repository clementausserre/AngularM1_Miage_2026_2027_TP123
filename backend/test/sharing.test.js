import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { User } from '../src/models/User.js';
import { Track } from '../src/models/Track.js';
import { Playlist } from '../src/models/Playlist.js';
import { Friendship, friendPair } from '../src/models/Friendship.js';
import { Play } from '../src/models/Play.js';
import { installMemoryModel } from '../test-support/memory-model.js';
import { canView, friendsFilter } from '../src/services/sharing-access.js';
import { trackAccess } from '../src/services/track-access.js';

process.env.JWT_SECRET = crypto.randomBytes(32).toString('hex');
const { createApp } = await import('../src/app.js');
const alice = 'a'.repeat(24), bob = 'b'.repeat(24), charlie = 'c'.repeat(24);

test('visibility requires an accepted friendship and revokes access immediately', async t => {
  installMemoryModel(t, Friendship);
  installMemoryModel(t, Track);
  const track = await Track.create({ ownerId: alice, title: 'Private', originalName: 'a.mp3', storedName: 'secret.mp3', mimeType: 'audio/mpeg', size: 2 });
  assert.equal(await canView(track, alice), true);
  assert.equal(await canView(track, bob), false);
  track.visibility = 'friends';
  const relation = await Friendship.create({ pair: friendPair(alice, bob), requester: bob, recipient: alice });
  assert.equal(await canView(track, bob), false);
  await Friendship.updateOne({ _id: relation.id }, { $set: { status: 'accepted' } });
  assert.equal(await canView(track, bob), true);
  assert.equal(await canView(track, charlie), false);
  assert.deepEqual((await friendsFilter(bob)).ownerId.$in, [alice]);
  await Track.updateOne({ _id: track.id }, { $set: { visibility: 'friends' } });
  const visible = await trackAccess.findViewableTrack(bob, track.id);
  assert.equal(visible.track.visibility, 'friends');
  assert.equal(visible.track.storedName, undefined);
  await Friendship.deleteOne({ _id: relation.id });
  assert.equal(await trackAccess.findViewableTrack(bob, track.id), null);
  assert.equal(await canView({ ownerId: alice }, bob), false);
});

test('shared playlists: read-only, collaboration, hidden tracks, owner controls, conflicts and revocation', async t => {
  const tracks = installMemoryModel(t, Track);
  const playlists = installMemoryModel(t, Playlist);
  installMemoryModel(t, Friendship);
  installMemoryModel(t, Play);
  t.mock.method(User, 'findById', () => ({ select: async () => ({ sessionVersion: 0 }) }));
  await Friendship.create({ pair: friendPair(alice, bob), requester: alice, recipient: bob, status: 'accepted' });
  const makeTrack = (ownerId, visibility) => Track.create({ ownerId, visibility, title: 'Music', originalName: 'music.mp3', storedName: 'secret.mp3', mimeType: 'audio/mpeg', size: 5 });
  const privateTrack = await makeTrack(alice, 'private'), sharedTrack = await makeTrack(alice, 'friends'), contribution = await makeTrack(bob, 'friends');
  const server = createApp().listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const request = (url, who = alice, method = 'GET', body) => fetch(`http://127.0.0.1:${server.address().port}/api${url}`, {
    method, headers: { 'Content-Type': 'application/json', ...(who ? { Authorization: `Bearer ${jwt.sign({ sub: who }, process.env.JWT_SECRET)}` } : {}) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  assert.equal((await request(`/tracks/${sharedTrack.id}`, bob)).status, 200);
  assert.equal((await request(`/tracks/${sharedTrack.id}`, bob)).headers.get('cache-control'), 'private, no-store');
  assert.equal((await request(`/tracks/${privateTrack.id}`, bob)).status, 404);
  assert.equal((await request(`/tracks/${sharedTrack.id}`, charlie)).status, 404);
  assert.equal((await request(`/tracks/${sharedTrack.id}/visibility`, bob, 'PUT', { visibility: 'private' })).status, 404);
  assert.equal((await request(`/tracks/${sharedTrack.id}/visibility`, alice, 'PUT', { visibility: { $ne: null } })).status, 400);
  assert.equal((await request(`/tracks/${sharedTrack.id}/visibility`, null, 'PUT', { visibility: 'private' })).status, 401);
  assert.deepEqual((await (await request('/tracks?scope=friends', bob)).json()).items.map(row => row.id), [sharedTrack.id]);
  assert.equal((await request('/plays', bob, 'POST', { trackId: sharedTrack.id })).status, 201);
  let list = await (await request('/playlists', alice, 'POST', { name: 'Together' })).json();
  const url = `/playlists/${list.id}`;
  list = await (await request(url, alice, 'PUT', { version: list.version, trackIds: [privateTrack.id, sharedTrack.id], visibility: 'friends' })).json();
  const readOnly = await (await request(url, bob)).json();
  assert.equal(readOnly.canEdit, false); assert.equal(readOnly.isOwner, false);
  assert.deepEqual(readOnly.tracks.map(row => row.id), [sharedTrack.id]);
  assert.equal((await request(url, charlie)).status, 404);
  assert.equal((await request(url, bob, 'PUT', { version: list.version, trackIds: [] })).status, 403);
  assert.equal((await request(`${url}/tracks`, bob, 'POST', { trackId: contribution.id })).status, 403);
  list = await (await request(url, alice, 'PUT', { version: list.version, collaborative: true })).json();
  for (const change of [{ name: 'Stolen' }, { visibility: 'private' }, { collaborative: false }]) {
    assert.equal((await request(url, bob, 'PUT', { version: list.version, ...change })).status, 403);
  }
  assert.equal((await request(url, bob, 'DELETE')).status, 404);
  list = await (await request(`${url}/tracks`, bob, 'POST', { trackId: contribution.id })).json();
  assert.equal(list.canEdit, true);
  list = await (await request(url, bob, 'PUT', { version: list.version, trackIds: [contribution.id, sharedTrack.id] })).json();
  assert.deepEqual(list.tracks.map(row => row.id), [contribution.id, sharedTrack.id]);
  assert.ok(playlists.get(list.id).trackIds.includes(privateTrack.id));
  const writes = await Promise.all(['One', 'Two'].map(name => request(url, alice, 'PUT', { version: list.version, name })));
  assert.deepEqual(writes.map(row => row.status).sort(), [200, 409]);
  assert.equal((await request(`/tracks/${sharedTrack.id}/visibility`, alice, 'PUT', { visibility: 'private' })).status, 200);
  assert.equal((await request(`/tracks/${sharedTrack.id}`, bob)).status, 404);
  assert.equal((await request(`/tracks/${sharedTrack.id}/audio`, bob)).status, 404);
  assert.equal((await request(`/tracks/${sharedTrack.id}/cover`, bob)).status, 404);
  assert.equal((await request(`/tracks/${sharedTrack.id}/like`, bob, 'PUT')).status, 404);
  assert.equal((await request(`/tracks/${sharedTrack.id}/comments`, bob)).status, 404);
  const stats = await (await request('/plays/stats', bob)).json();
  assert.equal(stats.totalPlays, 1);
  assert.equal(stats.topTracks[0].track, null);
  assert.equal((await (await request('/playlists', bob)).json()).total, 1);
  await Friendship.deleteMany({});
  assert.equal((await request(url, bob)).status, 404);
  assert.equal((await request(`${url}/tracks`, bob, 'POST', { trackId: contribution.id })).status, 404);
  assert.equal((await (await request('/playlists', bob)).json()).total, 0);
  list = await (await request(url)).json();
  list = await (await request(url, alice, 'PUT', { version: list.version, visibility: 'private' })).json();
  assert.equal(list.collaborative, false);
  assert.equal((await request(url, alice, 'PUT', { version: list.version, collaborative: true })).status, 400);
  assert.equal((await request(url, alice, 'DELETE')).status, 204);
  assert.equal(tracks.size, 3);
});
