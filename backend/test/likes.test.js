import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { isObjectIdOrHexString } from 'mongoose';
import { User } from '../src/models/User.js';
import { Track, publicTrack } from '../src/models/Track.js';
import { Like } from '../src/models/Like.js';
import { Notification } from '../src/models/Notification.js';
import { Comment } from '../src/models/Comment.js';
import { trackAccess } from '../src/services/track-access.js';
import { parseTrackIds, SUMMARY_MAX_TRACKS } from '../src/routes/likes.js';
import { installMemoryModel } from '../test-support/memory-model.js';

process.env.JWT_SECRET = crypto.randomBytes(32).toString('hex');
const { createApp } = await import('../src/app.js');
const alice = 'a'.repeat(24), bruno = 'b'.repeat(24), chloe = 'c'.repeat(24);

async function setup(t) {
  const names = new Map([[alice, 'Alice'], [bruno, 'Bruno'], [chloe, 'Chloé']]);
  t.mock.method(User, 'findById', () => ({ select: async () => ({ sessionVersion: 0 }) }));
  t.mock.method(User, 'find', filter => ({ select: () => ({ lean: async () =>
    filter._id.$in.map(String).filter(id => names.has(id)).map(id => ({ _id: id, name: names.get(id) })) }) }));
  const tracks = installMemoryModel(t, Track);
  const likes = installMemoryModel(t, Like, { unique: [['userId', 'trackId']] });
  const notifications = installMemoryModel(t, Notification);
  installMemoryModel(t, Comment); // la suppression d'un morceau nettoie aussi ses commentaires
  const addTrack = async (ownerId, title) => (await Track.create({ ownerId, title, originalName: `${title}.mp3`,
    storedName: `${crypto.randomUUID()}.mp3`, mimeType: 'audio/mpeg', size: 1000 })).id;
  /** Simule la future visibilité de Clément : Bruno (ami d'Alice) voit les pistes d'Alice. */
  const shareAliceWithBruno = () => t.mock.method(trackAccess, 'viewableTracks', async (viewerId, ids) => new Map(
    [...tracks.values()].filter(row => ids.map(String).includes(String(row._id))
      && (String(row.ownerId) === viewerId || (viewerId === bruno && String(row.ownerId) === alice)))
      .map(row => [String(row._id), { track: publicTrack(row), ownerId: String(row.ownerId) }])));
  const server = createApp().listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const base = `http://127.0.0.1:${server.address().port}/api`;
  const request = async (route, method = 'GET', who = alice) => {
    const response = await fetch(base + route, { method,
      headers: who ? { Authorization: `Bearer ${jwt.sign({ sub: who }, process.env.JWT_SECRET)}` } : {} });
    const text = await response.text();
    return { status: response.status, headers: response.headers, body: text ? JSON.parse(text) : null };
  };
  return { request, addTrack, shareAliceWithBruno, tracks, likes, notifications };
}

// ---------- Tests unitaires ----------

test('unit: parseTrackIds accepts 1 to 50 distinct valid identifiers', () => {
  assert.deepEqual(parseTrackIds(`${alice}, ${bruno.toUpperCase()},${alice}`), [alice, bruno]);
  const many = Array.from({ length: SUMMARY_MAX_TRACKS + 1 }, (_, i) => i.toString(16).padStart(24, '0'));
  assert.equal(parseTrackIds(many.slice(0, SUMMARY_MAX_TRACKS).join(',')).length, SUMMARY_MAX_TRACKS);
  for (const raw of [undefined, '', ',', 'bad', `${alice},bad`, many.join(','), ['x'], { $ne: null }]) {
    assert.equal(parseTrackIds(raw), null, JSON.stringify(raw));
  }
});

test('unit: the like schema enforces one like per user and track and declares its indexes', async () => {
  await new Like({ userId: alice, trackId: bruno, trackOwnerId: alice }).validate();
  await assert.rejects(new Like({ userId: alice }).validate());
  const indexes = Like.schema.indexes();
  assert.ok(indexes.some(([keys, options]) => keys.userId === 1 && keys.trackId === 1 && options.unique));
  assert.ok(indexes.some(([keys]) => keys.trackId === 1 && Object.keys(keys).length === 1));
  assert.ok(indexes.some(([keys]) => keys.userId === 1 && keys.createdAt === -1));
});

test('unit: track access is the owner only for now, and hides internal file names', async t => {
  const { addTrack } = await setup(t);
  const mine = await addTrack(alice, 'Blues');
  const own = await trackAccess.findViewableTrack(alice, mine);
  assert.equal(own.track.title, 'Blues'); assert.equal(own.ownerId, alice);
  assert.equal(own.track.storedName, undefined);
  assert.equal(await trackAccess.findViewableTrack(bruno, mine), null);
  assert.equal(await trackAccess.findViewableTrack(alice, 'invalid'), null);
  assert.deepEqual([...(await trackAccess.viewableTracks(alice, [mine, mine, 'bad', chloe])).keys()], [mine]);
  assert.ok(isObjectIdOrHexString(mine));
});

// ---------- Tests d'intégration ----------

test('integration: authentication, access control and idempotent like / unlike', async t => {
  const { request, addTrack, likes, notifications } = await setup(t);
  const mine = await addTrack(alice, 'Blues'), theirs = await addTrack(bruno, 'Funk');
  for (const [route, method] of [[`/tracks/${mine}/like`, 'PUT'], [`/tracks/${mine}/like`, 'DELETE'], ['/likes', 'GET'], [`/likes/summary?trackIds=${mine}`, 'GET']]) {
    assert.equal((await request(route, method, null)).status, 401, `${method} ${route}`);
  }
  for (const method of ['PUT', 'DELETE']) {
    assert.equal((await request(`/tracks/${theirs}/like`, method)).status, 404, 'private track of someone else');
    assert.equal((await request('/tracks/invalid/like', method)).status, 404);
    assert.equal((await request(`/tracks/${chloe}/like`, method)).status, 404);
  }
  const first = await request(`/tracks/${mine}/like`, 'PUT');
  assert.equal(first.status, 200);
  assert.equal(first.headers.get('cache-control'), 'private, no-store');
  assert.deepEqual(first.body, { trackId: mine, likes: 1, liked: true });
  assert.deepEqual((await request(`/tracks/${mine.toUpperCase()}/like`, 'PUT')).body, { trackId: mine, likes: 1, liked: true });
  assert.equal(likes.size, 1);
  assert.equal(notifications.size, 0, 'liking one’s own track notifies nobody');
  assert.deepEqual((await request(`/tracks/${mine}/like`, 'DELETE')).body, { trackId: mine, likes: 0, liked: false });
  assert.deepEqual((await request(`/tracks/${mine}/like`, 'DELETE')).body, { trackId: mine, likes: 0, liked: false });
  assert.equal(likes.size, 0);
});

test('integration: simultaneous likes are counted once', async t => {
  const { request, addTrack, likes } = await setup(t);
  const mine = await addTrack(alice, 'Blues');
  const responses = await Promise.all([1, 2, 3].map(() => request(`/tracks/${mine}/like`, 'PUT')));
  assert.ok(responses.every(response => response.status === 200 && response.body.liked));
  assert.equal(likes.size, 1);
});

test('integration: the summary validates its input and only describes visible tracks', async t => {
  const { request, addTrack } = await setup(t);
  const one = await addTrack(alice, 'Un'), two = await addTrack(alice, 'Deux'), theirs = await addTrack(bruno, 'Funk');
  for (const query of ['', '?trackIds=', '?trackIds=bad', `?trackIds=${Array(51).fill(0).map((_, i) => i.toString(16).padStart(24, '0')).join(',')}`]) {
    assert.equal((await request(`/likes/summary${query}`)).status, 400, query);
  }
  await request(`/tracks/${one}/like`, 'PUT');
  const summary = await request(`/likes/summary?trackIds=${one},${two},${theirs}`);
  assert.deepEqual(summary.body.items, [{ trackId: one, likes: 1, liked: true }, { trackId: two, likes: 0, liked: false }]);
});

test('integration: liked tracks are listed newest first, paginated, and cleaned when a track is deleted', async t => {
  const { request, addTrack, likes } = await setup(t);
  const ids = [];
  for (let i = 1; i <= 13; i++) {
    ids.push(await addTrack(alice, `Morceau ${i}`));
    await request(`/tracks/${ids.at(-1)}/like`, 'PUT');
  }
  assert.equal((await request('/likes?page=0')).status, 400);
  const first = await request('/likes');
  assert.deepEqual([first.body.total, first.body.pages, first.body.items.length], [13, 2, 12]);
  assert.equal(first.body.items[0].track.title, 'Morceau 13');
  assert.ok(first.body.items[0].likedAt);
  assert.equal(first.body.items[0].track.storedName, undefined);
  assert.equal((await request('/likes?page=2')).body.items[0].track.title, 'Morceau 1');

  // Supprimer un morceau via la vraie route supprime aussi ses likes.
  assert.equal((await request(`/tracks/${ids[12]}`, 'DELETE')).status, 204);
  assert.equal(likes.size, 12);
  assert.equal((await request('/likes')).body.items[0].track.title, 'Morceau 12');
});

// ---------- Test fonctionnel (avec la future visibilité entre amis simulée) ----------

test('functional: once a friend can see a track, their like notifies the owner and appears everywhere', async t => {
  const { request, addTrack, shareAliceWithBruno, notifications } = await setup(t);
  const blues = await addTrack(alice, 'Blues en la');
  assert.equal((await request(`/tracks/${blues}/like`, 'PUT', bruno)).status, 404, 'not shared yet');

  shareAliceWithBruno();
  await request(`/tracks/${blues}/like`, 'PUT'); // Alice aime son propre morceau : pas de notification
  assert.deepEqual((await request(`/tracks/${blues}/like`, 'PUT', bruno)).body, { trackId: blues, likes: 2, liked: true });
  await request(`/tracks/${blues}/like`, 'PUT', bruno); // un second clic ne renotifie pas
  assert.equal(notifications.size, 1);
  const [notice] = (await request('/notifications')).body.items;
  assert.deepEqual([notice.type, notice.actor.name, notice.targetId, notice.read], ['like', 'Bruno', blues, false]);

  assert.deepEqual((await request(`/likes/summary?trackIds=${blues}`, 'GET', alice)).body.items, [{ trackId: blues, likes: 2, liked: true }]);
  assert.equal((await request('/likes', 'GET', bruno)).body.items[0].track.title, 'Blues en la');
  assert.equal((await request(`/likes/summary?trackIds=${blues}`, 'GET', chloe)).body.items.length, 0, 'still hidden from strangers');

  assert.deepEqual((await request(`/tracks/${blues}/like`, 'DELETE', bruno)).body, { trackId: blues, likes: 1, liked: false });
  assert.equal((await request(`/tracks/${blues}`, 'DELETE')).status, 204);
  assert.equal((await request('/likes', 'GET', alice)).body.total, 0);
});
