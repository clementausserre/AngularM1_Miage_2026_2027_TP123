import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { User } from '../src/models/User.js';
import { FriendCode } from '../src/models/FriendCode.js';
import { Friendship } from '../src/models/Friendship.js';
import { Jam } from '../src/models/Jam.js';
import { Notification, NOTIFICATION_TTL_DAYS } from '../src/models/Notification.js';
import { notify } from '../src/services/notify.js';
import { installMemoryModel } from '../test-support/memory-model.js';
import { installFriendsStore } from '../test-support/friends-store.js';
import { installJamsStore } from '../test-support/jams-store.js';

process.env.JWT_SECRET = crypto.randomBytes(32).toString('hex');
const { createApp } = await import('../src/app.js');
const alice = 'a'.repeat(24), bruno = 'b'.repeat(24), chloe = 'c'.repeat(24);

async function setup(t, { failingNotifications = false } = {}) {
  const users = new Map([[alice, 'Alice'], [bruno, 'Bruno'], [chloe, 'Chloé']]
    .map(([id, name]) => [id, { _id: id, name, sessionVersion: 0 }]));
  const { query } = installFriendsStore({ FriendCode, Friendship, users });
  t.mock.method(User, 'findById', id => query(() => users.get(String(id)) ?? null));
  t.mock.method(User, 'find', filter => query(() => [...users.values()].filter(user => filter._id.$in.map(String).includes(user._id))));
  t.mock.method(User, 'exists', async filter => users.has(String(filter._id)) ? { _id: filter._id } : null);
  installJamsStore(t, Jam);
  const notifications = installMemoryModel(t, Notification);
  if (failingNotifications) t.mock.method(Notification, 'create', async () => { throw new Error('MongoDB indisponible'); });
  const server = createApp().listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const base = `http://127.0.0.1:${server.address().port}/api`;
  const request = async (route, method = 'GET', body, who = alice) => {
    const response = await fetch(base + route, {
      method,
      headers: { 'Content-Type': 'application/json',
        ...(who ? { Authorization: `Bearer ${jwt.sign({ sub: who }, process.env.JWT_SECRET)}` } : {}) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await response.text();
    return { status: response.status, headers: response.headers, body: text ? JSON.parse(text) : null };
  };
  /** Envoie une demande d'ami via la vraie route, comme le ferait l'interface. */
  const befriend = async (from, to) => {
    const { body: { code } } = await request('/friends/code', 'GET', undefined, to);
    const sent = await request('/friends/requests', 'POST', { code }, from);
    assert.equal(sent.status, 201);
    return sent.body.id;
  };
  return { request, befriend, notifications, users };
}

// ---------- Tests unitaires ----------

test('unit: the schema validates types, refuses self-notifications and declares its indexes', async () => {
  const base = { recipientId: alice, actorId: bruno, type: 'friend_request' };
  await new Notification(base).validate();
  await assert.rejects(new Notification({ ...base, type: 'like_storm' }).validate());
  await assert.rejects(new Notification({ ...base, actorId: alice }).validate());
  await assert.rejects(new Notification({ recipientId: alice, type: 'friend_request' }).validate());
  const indexes = Notification.schema.indexes();
  assert.ok(indexes.some(([keys]) => keys.recipientId === 1 && keys.createdAt === -1));
  assert.ok(indexes.some(([keys]) => keys.recipientId === 1 && keys.readAt === 1));
  assert.ok(indexes.some(([keys, options]) => keys.createdAt === 1 && options.expireAfterSeconds === NOTIFICATION_TTL_DAYS * 86400));
});

test('unit: notify creates one notification, skips self or incomplete events and never throws', async t => {
  const rows = installMemoryModel(t, Notification);
  const created = await notify({ recipient: bruno, actor: alice, type: 'friend_request', target: chloe });
  assert.ok(created);
  assert.equal(rows.size, 1);
  const [row] = rows.values();
  assert.deepEqual([row.recipientId, row.actorId, row.type, row.targetId, row.readAt], [bruno, alice, 'friend_request', chloe, null]);
  assert.equal(await notify({ recipient: alice, actor: alice, type: 'friend_request' }), null);
  assert.equal(await notify({ recipient: null, actor: alice, type: 'friend_request' }), null);
  assert.equal(await notify({ recipient: bruno, actor: alice, type: 'unknown' }), null, 'validation errors are swallowed');
  assert.equal(rows.size, 1);
  t.mock.method(Notification, 'create', async () => { throw new Error('down'); });
  assert.equal(await notify({ recipient: bruno, actor: alice, type: 'friend_request' }), null);
});

// ---------- Tests d'intégration ----------

test('integration: a notification failure never breaks the friend request that triggered it', async t => {
  const { request, befriend } = await setup(t, { failingNotifications: true });
  await befriend(alice, bruno);
  const incoming = await request('/friends?kind=incoming', 'GET', undefined, bruno);
  assert.equal(incoming.body.total, 1);
  assert.deepEqual((await request('/notifications/summary', 'GET', undefined, bruno)).body, { unread: 0 });
});

test('integration: authentication, list format, ordering, pagination and privacy', async t => {
  const { request, users } = await setup(t);
  for (const [route, method] of [['/notifications', 'GET'], ['/notifications/summary', 'GET'], ['/notifications/read-all', 'PUT']]) {
    assert.equal((await request(route, method, undefined, null)).status, 401);
  }
  for (const query of ['?page=0', '?page=2.5', '?page=100001']) assert.equal((await request('/notifications' + query)).status, 400);
  for (let i = 0; i < 21; i++) await notify({ recipient: alice, actor: i % 2 ? bruno : chloe, type: 'jam_invitation', target: bruno });
  await notify({ recipient: bruno, actor: alice, type: 'friend_request' });
  users.delete(chloe);

  const first = await request('/notifications');
  assert.equal(first.headers.get('cache-control'), 'private, no-store');
  assert.equal(first.body.total, 21); assert.equal(first.body.pages, 2); assert.equal(first.body.items.length, 20);
  const newest = first.body.items[0];
  assert.deepEqual(Object.keys(newest).sort(), ['actor', 'createdAt', 'id', 'read', 'targetId', 'type']);
  assert.deepEqual([newest.type, newest.actor, newest.targetId, newest.read], ['jam_invitation', { id: chloe, name: 'Compte supprimé' }, bruno, false]);
  assert.equal(first.body.items[1].actor.name, 'Bruno');
  assert.ok(first.body.items.every((item, i, list) => i === 0 || item.createdAt <= list[i - 1].createdAt));
  assert.equal((await request('/notifications?page=2')).body.items.length, 1);
  assert.deepEqual((await request('/notifications/summary')).body, { unread: 21 });
  assert.equal((await request('/notifications', 'GET', undefined, bruno)).body.total, 1, 'each user only sees their own');
});

test('integration: marking as read is restricted to the recipient, idempotent and keeps the first read date', async t => {
  const { request, notifications } = await setup(t);
  const mine = await notify({ recipient: alice, actor: bruno, type: 'friend_accepted' });
  await notify({ recipient: alice, actor: chloe, type: 'friend_request' });
  const theirs = await notify({ recipient: bruno, actor: alice, type: 'friend_request' });
  assert.equal((await request(`/notifications/${theirs.id}/read`, 'PUT')).status, 404);
  assert.equal(notifications.get(theirs.id).readAt, null);
  assert.equal((await request('/notifications/invalid/read', 'PUT')).status, 404);
  assert.equal((await request(`/notifications/${'d'.repeat(24)}/read`, 'PUT')).status, 404);
  assert.equal((await request(`/notifications/${mine.id}/read`, 'PUT')).status, 204);
  const firstRead = notifications.get(mine.id).readAt;
  assert.ok(firstRead instanceof Date);
  assert.equal((await request(`/notifications/${mine.id}/read`, 'PUT')).status, 204);
  assert.equal(notifications.get(mine.id).readAt, firstRead);
  assert.deepEqual((await request('/notifications/summary')).body, { unread: 1 });
  assert.equal((await request('/notifications/read-all', 'PUT')).status, 204);
  assert.deepEqual((await request('/notifications/summary')).body, { unread: 0 });
  assert.equal(notifications.get(mine.id).readAt, firstRead, 'read-all does not rewrite older reads');
  assert.equal(notifications.get(theirs.id).readAt, null, 'read-all only touches the caller’s notifications');
});

// ---------- Test fonctionnel (scénario de bout en bout via les vraies routes) ----------

test('functional: friend request, acceptance and jam invitation each notify the right person', async t => {
  const { request, befriend } = await setup(t);

  // Alice envoie une demande d'ami à Bruno : Bruno est notifié, pas Alice.
  const relationId = await befriend(alice, bruno);
  assert.deepEqual((await request('/notifications/summary', 'GET', undefined, bruno)).body, { unread: 1 });
  assert.deepEqual((await request('/notifications/summary')).body, { unread: 0 });
  const [requestNotice] = (await request('/notifications', 'GET', undefined, bruno)).body.items;
  assert.deepEqual([requestNotice.type, requestNotice.actor.name, requestNotice.targetId], ['friend_request', 'Alice', relationId]);

  // Bruno accepte : Alice est notifiée.
  assert.equal((await request(`/friends/${relationId}/accept`, 'PUT', {}, bruno)).status, 204);
  const [accepted] = (await request('/notifications')).body.items;
  assert.deepEqual([accepted.type, accepted.actor.name, accepted.targetId, accepted.read], ['friend_accepted', 'Bruno', relationId, false]);

  // Alice crée une jam et invite Bruno : Bruno reçoit une invitation liée à la jam.
  const jam = await request('/jams', 'POST', { name: 'Répète du jeudi' });
  assert.equal((await request(`/jams/${jam.body.id}/invitations`, 'POST', { userId: bruno })).status, 204);
  // Une invitation refusée par la jam (doublon) ne notifie pas une seconde fois.
  assert.equal((await request(`/jams/${jam.body.id}/invitations`, 'POST', { userId: bruno })).status, 409);
  const brunoList = (await request('/notifications', 'GET', undefined, bruno)).body;
  assert.deepEqual(brunoList.items.map(item => item.type), ['jam_invitation', 'friend_request']);
  assert.equal(brunoList.items[0].targetId, jam.body.id);
  assert.deepEqual((await request('/notifications/summary', 'GET', undefined, bruno)).body, { unread: 2 });

  // Chacun lit ses notifications : les pastilles reviennent à zéro.
  assert.equal((await request('/notifications/read-all', 'PUT', undefined, bruno)).status, 204);
  assert.equal((await request(`/notifications/${accepted.id}/read`, 'PUT')).status, 204);
  assert.deepEqual((await request('/notifications/summary', 'GET', undefined, bruno)).body, { unread: 0 });
  assert.deepEqual((await request('/notifications/summary')).body, { unread: 0 });
  assert.ok((await request('/notifications', 'GET', undefined, bruno)).body.items.every(item => item.read));
});
