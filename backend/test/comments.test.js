import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import { User } from '../src/models/User.js';
import { Track, publicTrack } from '../src/models/Track.js';
import { Like } from '../src/models/Like.js';
import { Comment, COMMENT_MAX_LENGTH } from '../src/models/Comment.js';
import { Notification } from '../src/models/Notification.js';
import { trackAccess } from '../src/services/track-access.js';
import { normalizeComment, normalizeTimestamp, compareComments, COMMENTS_LIMIT } from '../src/routes/comments.js';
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
  const comments = installMemoryModel(t, Comment);
  const notifications = installMemoryModel(t, Notification);
  installMemoryModel(t, Like);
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
  const request = async (route, method = 'GET', body, who = alice) => {
    const response = await fetch(base + route, { method,
      headers: { 'Content-Type': 'application/json', ...(who ? { Authorization: `Bearer ${jwt.sign({ sub: who }, process.env.JWT_SECRET)}` } : {}) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    const text = await response.text();
    return { status: response.status, headers: response.headers, body: text ? JSON.parse(text) : null };
  };
  const comment = (trackId, body, timestampSeconds, who = alice) =>
    request(`/tracks/${trackId}/comments`, 'POST', timestampSeconds === undefined ? { body } : { body, timestampSeconds }, who);
  return { request, comment, addTrack, shareAliceWithBruno, comments, notifications };
}

// ---------- Tests unitaires ----------

test('unit: comment text and timestamp are validated and normalised', () => {
  assert.equal(normalizeComment('  Super solo  '), 'Super solo');
  assert.equal(normalizeComment('x'.repeat(COMMENT_MAX_LENGTH)).length, COMMENT_MAX_LENGTH);
  for (const raw of [undefined, null, 3, {}, '', '   ', 'x'.repeat(COMMENT_MAX_LENGTH + 1)]) assert.equal(normalizeComment(raw), null);
  assert.equal(normalizeTimestamp(undefined), null);
  assert.equal(normalizeTimestamp(null), null);
  assert.equal(normalizeTimestamp(0), 0);
  assert.equal(normalizeTimestamp(92.4567), 92.5);
  for (const raw of [-1, 86401, '92', Number.NaN, Infinity, {}]) assert.equal(normalizeTimestamp(raw), undefined, String(raw));
});

test('unit: comments are ordered like the playback (general ones first, then by instant, then by date)', () => {
  const rows = [
    { _id: '3', timestampSeconds: 30, createdAt: '2026-11-29T10:00:02Z' },
    { _id: '1', timestampSeconds: null, createdAt: '2026-11-29T10:00:05Z' },
    { _id: '2', timestampSeconds: 30, createdAt: '2026-11-29T10:00:01Z' },
    { _id: '4', timestampSeconds: 5, createdAt: '2026-11-29T10:00:09Z' },
  ];
  assert.deepEqual(rows.sort(compareComments).map(row => row._id), ['1', '4', '2', '3']);
});

test('unit: the comment schema bounds its fields and indexes the playback order', async () => {
  const base = { trackId: bruno, trackOwnerId: alice, authorId: alice, body: 'ok' };
  await new Comment(base).validate();
  await assert.rejects(new Comment({ ...base, body: ' ' }).validate());
  await assert.rejects(new Comment({ ...base, timestampSeconds: -2 }).validate());
  await assert.rejects(new Comment({ ...base, authorId: undefined }).validate());
  assert.ok(Comment.schema.indexes().some(([keys]) => keys.trackId === 1 && keys.timestampSeconds === 1));
});

// ---------- Tests d'intégration ----------

test('integration: authentication, validation and access to the track', async t => {
  const { request, comment, addTrack } = await setup(t);
  const mine = await addTrack(alice, 'Blues'), theirs = await addTrack(bruno, 'Funk');
  assert.equal((await request(`/tracks/${mine}/comments`, 'GET', undefined, null)).status, 401);
  assert.equal((await comment(mine, 'ok', undefined, null)).status, 401);
  assert.equal((await request('/comments/x', 'DELETE', undefined, null)).status, 401);
  assert.equal((await request(`/tracks/${theirs}/comments`)).status, 404, 'private track of someone else');
  assert.equal((await comment(theirs, 'Salut')).status, 404);
  assert.equal((await request('/tracks/invalid/comments')).status, 404);
  for (const body of [undefined, '', '   ', 'x'.repeat(COMMENT_MAX_LENGTH + 1), 42]) {
    assert.equal((await request(`/tracks/${mine}/comments`, 'POST', { body })).status, 400, JSON.stringify(body));
  }
  for (const timestampSeconds of [-1, 86401, '12', { $gt: 0 }]) {
    assert.equal((await comment(mine, 'ok', timestampSeconds)).status, 400, JSON.stringify(timestampSeconds));
  }
});

test('integration: comments are created, listed in playback order and deleted by their author', async t => {
  const { request, comment, addTrack, comments, notifications } = await setup(t);
  const mine = await addTrack(alice, 'Blues');
  const created = await comment(mine, '  Le solo commence ici  ', 92.46);
  assert.equal(created.status, 201);
  assert.equal(created.headers.get('cache-control'), 'private, no-store');
  assert.deepEqual(Object.keys(created.body).sort(), ['author', 'body', 'canDelete', 'createdAt', 'id', 'mine', 'timestampSeconds']);
  assert.deepEqual([created.body.body, created.body.timestampSeconds, created.body.author, created.body.mine, created.body.canDelete],
    ['Le solo commence ici', 92.5, { id: alice, name: 'Alice' }, true, true]);
  await comment(mine, 'Intro', 3);
  await comment(mine, 'Très bon morceau en général');
  assert.equal(notifications.size, 0, 'commenting one’s own track notifies nobody');

  const list = await request(`/tracks/${mine}/comments`);
  assert.deepEqual(list.body.items.map(item => [item.timestampSeconds, item.body]),
    [[null, 'Très bon morceau en général'], [3, 'Intro'], [92.5, 'Le solo commence ici']]);
  assert.deepEqual([list.body.total, list.body.truncated], [3, false]);

  assert.equal((await request('/comments/invalid', 'DELETE')).status, 404);
  assert.equal((await request(`/comments/${created.body.id}`, 'DELETE', undefined, bruno)).status, 404, 'not the author nor the owner');
  assert.equal((await request(`/comments/${created.body.id}`, 'DELETE')).status, 204);
  assert.equal((await request(`/comments/${created.body.id}`, 'DELETE')).status, 404);
  assert.equal(comments.size, 2);
});

test('integration: long threads are capped and deleting a track deletes its comments', async t => {
  const { request, addTrack, comments } = await setup(t);
  const mine = await addTrack(alice, 'Blues');
  for (let i = 0; i <= COMMENTS_LIMIT; i++) {
    const _id = String(new mongoose.Types.ObjectId());
    comments.set(_id, { _id, trackId: mine, trackOwnerId: alice, authorId: alice, body: `n°${i}`, timestampSeconds: i, createdAt: new Date() });
  }
  const list = await request(`/tracks/${mine}/comments`);
  assert.deepEqual([list.body.items.length, list.body.total, list.body.truncated], [COMMENTS_LIMIT, COMMENTS_LIMIT + 1, true]);
  assert.equal(list.body.items[0].body, 'n°0');
  assert.equal((await request(`/tracks/${mine}`, 'DELETE')).status, 204);
  assert.equal(comments.size, 0);
});

// ---------- Test fonctionnel (avec la future visibilité entre amis simulée) ----------

test('functional: a friend comments a precise moment, the owner is notified and can moderate', async t => {
  const { request, comment, addTrack, shareAliceWithBruno, notifications } = await setup(t);
  const blues = await addTrack(alice, 'Blues en la');
  assert.equal((await comment(blues, 'Joli !', 10, bruno)).status, 404, 'not shared yet');

  shareAliceWithBruno();
  const fromBruno = (await comment(blues, 'Ce bend à 1:32 est parfait', 92, bruno)).body;
  const another = (await comment(blues, 'Et la fin aussi', 180, bruno)).body;
  assert.equal(notifications.size, 2);
  const [notice] = (await request('/notifications')).body.items;
  assert.deepEqual([notice.type, notice.actor.name, notice.targetId], ['comment', 'Bruno', blues]);

  // Alice voit les commentaires de Bruno, qu'elle peut modérer sans en être l'autrice.
  const aliceView = (await request(`/tracks/${blues}/comments`)).body.items;
  assert.deepEqual(aliceView.map(item => [item.author.name, item.timestampSeconds, item.mine, item.canDelete]),
    [['Bruno', 92, false, true], ['Bruno', 180, false, true]]);
  // Bruno ne peut supprimer que les siens ; Chloé ne voit rien.
  assert.ok((await request(`/tracks/${blues}/comments`, 'GET', undefined, bruno)).body.items.every(item => item.mine && item.canDelete));
  assert.equal((await request(`/tracks/${blues}/comments`, 'GET', undefined, chloe)).status, 404);
  assert.equal((await request(`/comments/${fromBruno.id}`, 'DELETE')).status, 204, 'the owner moderates');
  assert.equal((await request(`/comments/${another.id}`, 'DELETE', undefined, bruno)).status, 204, 'the author removes their own');
  assert.equal((await request(`/tracks/${blues}/comments`)).body.total, 0);
});
