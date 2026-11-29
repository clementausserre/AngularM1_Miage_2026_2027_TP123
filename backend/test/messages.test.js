import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { User } from '../src/models/User.js';
import { Friendship, friendPair } from '../src/models/Friendship.js';
import { Conversation } from '../src/models/Conversation.js';
import { Message } from '../src/models/Message.js';
import { normalizeBody, preview, isUnread } from '../src/routes/messages.js';
import { installMemoryModel } from '../test-support/memory-model.js';

process.env.JWT_SECRET = crypto.randomBytes(32).toString('hex');
const { createApp } = await import('../src/app.js');
const alice = 'a'.repeat(24), bruno = 'b'.repeat(24), chloe = 'c'.repeat(24);

async function setup(t) {
  const users = new Map([[alice, 'Alice'], [bruno, 'Bruno'], [chloe, 'Chloé']].map(([id, name]) => [id, { _id: id, name }]));
  const friendships = new Set([friendPair(alice, bruno)]);
  t.mock.method(User, 'findById', () => ({ select: async () => ({ sessionVersion: 0 }) }));
  t.mock.method(User, 'find', filter => ({ select: () => ({ lean: async () =>
    [...users.values()].filter(user => filter._id.$in.map(String).includes(user._id)) }) }));
  t.mock.method(User, 'exists', async filter => users.has(String(filter._id)));
  t.mock.method(Friendship, 'findOne', filter => ({ lean: async () =>
    filter.status === 'accepted' && friendships.has(filter.pair) ? { status: 'accepted' } : null }));
  const conversations = installMemoryModel(t, Conversation, { unique: [['pair']] });
  const messages = installMemoryModel(t, Message);
  const server = createApp().listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const base = `http://127.0.0.1:${server.address().port}/api/conversations`;
  const request = async (route = '', method = 'GET', body, who = alice) => {
    const response = await fetch(base + route, {
      method,
      headers: { 'Content-Type': 'application/json',
        ...(who ? { Authorization: `Bearer ${jwt.sign({ sub: who }, process.env.JWT_SECRET)}` } : {}) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await response.text();
    return { status: response.status, headers: response.headers, body: text ? JSON.parse(text) : null };
  };
  const open = async (who = alice, userId = who === alice ? bruno : alice) => {
    const response = await request('', 'POST', { userId }, who);
    assert.equal(response.status, 200);
    return `/${response.body.id}`;
  };
  return { request, open, friendships, conversations, messages, users };
}

// ---------- Tests unitaires ----------

test('unit: normalizeBody trims and bounds the text', () => {
  assert.equal(normalizeBody('  Salut ! '), 'Salut !');
  assert.equal(normalizeBody('x'.repeat(2000)), 'x'.repeat(2000));
  for (const raw of [undefined, null, 42, {}, ['x'], '', '   \n ', 'x'.repeat(2001)]) assert.equal(normalizeBody(raw), null);
});

test('unit: preview flattens whitespace and truncates to 80 characters', () => {
  assert.equal(preview('Ligne 1\n\n  ligne   2'), 'Ligne 1 ligne 2');
  const long = preview('a'.repeat(200));
  assert.equal(long.length, 80);
  assert.ok(long.endsWith('…'));
  assert.equal(preview('b'.repeat(80)), 'b'.repeat(80));
});

test('unit: isUnread only counts the other person’s message after the last read', () => {
  const at = new Date('2026-11-29T10:00:00Z');
  assert.equal(isUnread({ lastMessageAt: null, lastSenderId: null }, alice), false);
  assert.equal(isUnread({ lastMessageAt: at, lastSenderId: alice }, alice), false);
  assert.equal(isUnread({ lastMessageAt: at, lastSenderId: bruno }, alice), true);
  assert.equal(isUnread({ lastMessageAt: at, lastSenderId: bruno, readAt: { [alice]: at } }, alice), false);
  assert.equal(isUnread({ lastMessageAt: at, lastSenderId: bruno, readAt: new Map([[alice, new Date(at - 1)]]) }, alice), true);
});

test('unit: schemas enforce two distinct participants, bounded bodies and the needed indexes', async () => {
  await assert.rejects(new Conversation({ pair: 'x', participantIds: [alice] }).validate());
  await assert.rejects(new Conversation({ pair: 'x', participantIds: [alice, alice] }).validate());
  await assert.rejects(new Conversation({ pair: 'x', participantIds: [alice, bruno], lastPreview: 'x'.repeat(81) }).validate());
  await new Conversation({ pair: friendPair(alice, bruno), participantIds: [alice, bruno] }).validate();
  const message = { conversationId: chloe, senderId: alice };
  await assert.rejects(new Message({ ...message, body: '   ' }).validate());
  await assert.rejects(new Message({ ...message, body: 'x'.repeat(2001) }).validate());
  await new Message({ ...message, body: 'ok' }).validate();
  assert.ok(Conversation.schema.path('pair').options.unique);
  assert.ok(Conversation.schema.indexes().some(([keys]) => keys.participantIds === 1 && keys.lastMessageAt === -1));
  assert.ok(Message.schema.indexes().some(([keys]) => keys.conversationId === 1 && keys._id === -1));
});

// ---------- Tests d'intégration (HTTP + middleware + routes + persistance simulée) ----------

test('integration: authentication, validation and access control', async t => {
  const { request, open } = await setup(t);
  for (const [route, method] of [['', 'GET'], ['/summary', 'GET'], ['', 'POST']]) {
    assert.equal((await request(route, method, method === 'POST' ? {} : undefined, null)).status, 401);
  }
  for (const userId of [undefined, 42, 'invalid', alice, { $ne: null }]) {
    assert.equal((await request('', 'POST', { userId })).status, 400);
  }
  assert.equal((await request('', 'POST', { userId: chloe })).status, 404, 'non-friend');
  assert.equal((await request('', 'POST', { userId: 'd'.repeat(24) })).status, 404, 'unknown user');
  for (const query of ['?page=0', '?page=1.5', '?page=100001']) assert.equal((await request(query)).status, 400);
  assert.equal((await request('/invalid')).status, 404);

  const route = await open();
  const detail = await request(route);
  assert.equal(detail.headers.get('cache-control'), 'private, no-store');
  assert.deepEqual(detail.body.user, { id: bruno, name: 'Bruno' });
  for (const [path, method] of [['', 'GET'], ['/messages', 'GET'], ['/messages', 'POST'], ['/read', 'PUT']]) {
    assert.equal((await request(route + path, method, method === 'POST' ? { body: 'intrus' } : undefined, chloe)).status, 404,
      `${method} ${path} must be hidden from non-participants`);
  }
  for (const body of [undefined, '', '   ', 'x'.repeat(2001), 12, ['x']]) {
    assert.equal((await request(route + '/messages', 'POST', { body })).status, 400);
  }
  for (const query of ['?before=nope', '?after=1', `?before=${alice}&after=${alice}`]) {
    assert.equal((await request(route + '/messages' + query)).status, 400);
  }
});

test('integration: opening is idempotent, including two simultaneous openings', async t => {
  const { request, open, conversations } = await setup(t);
  const [first, second] = await Promise.all([request('', 'POST', { userId: bruno }), request('', 'POST', { userId: alice }, bruno)]);
  assert.equal(first.body.id, second.body.id);
  assert.equal(conversations.size, 1);
  assert.equal(await open(), `/${first.body.id}`);
  assert.equal(await open(alice, bruno.toUpperCase()), `/${first.body.id}`);
  // An empty conversation is not listed until its first message.
  assert.equal((await request()).body.total, 0);
});

test('integration: history cursors return chronological pages and new messages for polling', async t => {
  const { request, open } = await setup(t);
  const route = await open();
  const sent = [];
  for (let i = 1; i <= 35; i++) {
    const response = await request(route + '/messages', 'POST', { body: `Message ${i}` }, i % 2 ? alice : bruno);
    assert.equal(response.status, 201);
    sent.push(response.body);
  }
  assert.deepEqual(Object.keys(sent[0]).sort(), ['body', 'createdAt', 'id', 'mine', 'senderId']);
  const latest = (await request(route + '/messages')).body;
  assert.equal(latest.items.length, 30);
  assert.equal(latest.hasMore, true);
  assert.equal(latest.items[0].body, 'Message 6');
  assert.equal(latest.items.at(-1).body, 'Message 35');
  assert.equal(latest.items.at(-1).mine, true);
  const older = (await request(`${route}/messages?before=${latest.items[0].id}`)).body;
  assert.deepEqual(older.items.map(item => item.body), ['Message 1', 'Message 2', 'Message 3', 'Message 4', 'Message 5']);
  assert.equal(older.hasMore, false);
  const fresh = (await request(`${route}/messages?after=${sent[32].id}`, 'GET', undefined, bruno)).body;
  assert.deepEqual(fresh.items.map(item => [item.body, item.mine]), [['Message 34', true], ['Message 35', false]]);
  assert.deepEqual((await request(`${route}/messages?after=${sent[34].id}`)).body, { items: [], hasMore: false });
});

test('integration: the conversation list is paginated by most recent message', async t => {
  const { request, users, friendships } = await setup(t);
  const routes = [];
  for (let i = 1; i <= 13; i++) {
    const id = i.toString(16).padStart(24, '0');
    users.set(id, { _id: id, name: `Ami ${i}` });
    friendships.add(friendPair(alice, id));
    const route = `/${(await request('', 'POST', { userId: id })).body.id}`;
    routes.push(route);
    await request(route + '/messages', 'POST', { body: `Bonjour ${i}` }, id);
  }
  await request(routes[0] + '/messages', 'POST', { body: 'Je remonte en tête' });
  const first = (await request()).body;
  assert.equal(first.total, 13); assert.equal(first.pages, 2); assert.equal(first.items.length, 12);
  assert.equal(first.items[0].user.name, 'Ami 1');
  assert.equal(first.items[0].lastPreview, 'Je remonte en tête');
  assert.equal(first.items[0].lastFromMe, true);
  assert.equal(first.items[0].unread, false);
  assert.equal(first.items[1].user.name, 'Ami 13');
  assert.equal(first.items[1].unread, true);
  assert.equal((await request('?page=2')).body.items[0].user.name, 'Ami 2');
  assert.equal((await request('/summary')).body.unread, 12);
});

// ---------- Test fonctionnel (scénario utilisateur de bout en bout) ----------

test('functional: two friends chat, read receipts update the badge, and an ended friendship freezes the conversation', async t => {
  const { request, open, friendships } = await setup(t);
  assert.deepEqual((await request('/summary', 'GET', undefined, bruno)).body, { unread: 0 });

  // Alice écrit à Bruno.
  const route = await open(alice);
  assert.equal((await request(route + '/messages', 'POST', { body: '  Tu viens à la jam ce soir ?  ' })).status, 201);
  assert.equal((await request('/summary')).body.unread, 0, 'own messages are never unread');

  // Bruno voit une conversation non lue, avec l'aperçu.
  assert.deepEqual((await request('/summary', 'GET', undefined, bruno)).body, { unread: 1 });
  const list = (await request('', 'GET', undefined, bruno)).body;
  assert.equal(list.items[0].user.name, 'Alice');
  assert.equal(list.items[0].lastPreview, 'Tu viens à la jam ce soir ?');
  assert.equal(list.items[0].unread, true);

  // Bruno ouvre la conversation depuis sa liste d'amis : même conversation, puis il la lit.
  assert.equal(await open(bruno), route);
  const history = (await request(route + '/messages', 'GET', undefined, bruno)).body;
  assert.deepEqual(history.items.map(item => [item.body, item.mine]), [['Tu viens à la jam ce soir ?', false]]);
  assert.equal((await request(route + '/read', 'PUT', undefined, bruno)).status, 204);
  assert.deepEqual((await request('/summary', 'GET', undefined, bruno)).body, { unread: 0 });

  // Bruno répond : c'est maintenant Alice qui a un non-lu.
  await request(route + '/messages', 'POST', { body: 'Oui, j’apporte ma basse' }, bruno);
  assert.deepEqual((await request('/summary')).body, { unread: 1 });
  assert.deepEqual((await request('/summary', 'GET', undefined, bruno)).body, { unread: 0 });

  // L'amitié est retirée : l'historique reste lisible mais plus aucun envoi n'est possible.
  friendships.clear();
  assert.equal((await request(route + '/messages', 'POST', { body: 'Encore là ?' })).status, 409);
  assert.equal((await request(route + '/messages')).body.items.length, 2);
  assert.equal((await request(route + '/read', 'PUT')).status, 204);
  assert.equal((await request('', 'POST', { userId: bruno })).status, 404);
});
