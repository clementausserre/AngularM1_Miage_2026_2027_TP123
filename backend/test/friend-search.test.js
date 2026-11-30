import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { User } from '../src/models/User.js';
import { Friendship } from '../src/models/Friendship.js';
import { FriendCode } from '../src/models/FriendCode.js';
import { Notification } from '../src/models/Notification.js';
import { installFriendsStore } from '../test-support/friends-store.js';
import { installMemoryModel } from '../test-support/memory-model.js';

process.env.JWT_SECRET = crypto.randomBytes(32).toString('hex');
const { createApp } = await import('../src/app.js');

test('name search: literal case-insensitive matching, homonyms, pagination, privacy and requests by id', async t => {
  const me = 'a'.repeat(24);
  const users = new Map([[me, { _id: me, name: 'Camille', sessionVersion: 0 }]]);
  for (let i = 1; i <= 13; i++) {
    const id = i.toString(16).padStart(24, '0');
    users.set(id, { _id: id, name: 'Camille', email: 'private@example.com', passwordHash: 'private',
      avatar: { version: 'photo-v1', storedName: 'private.webp' } });
  }
  const literalId = 'b'.repeat(24);
  users.set(literalId, { _id: literalId, name: 'Cam.*' });
  const { query, relations } = installFriendsStore({ FriendCode, Friendship, users });
  installMemoryModel(t, Notification);
  t.mock.method(User, 'findById', id => query(() => users.get(String(id)) ?? null));
  let lastFilter;
  const matching = filter => {
    lastFilter = filter;
    return [...users.values()].filter(user => user._id !== filter._id.$ne && new RegExp(filter.name.$regex, filter.name.$options).test(user.name));
  };
  const find = t.mock.method(User, 'find', filter => {
    const q = query(() => matching(filter));
    q.select = fields => { assert.equal(fields, 'name avatar.version'); return q; };
    q.sort = fields => { assert.deepEqual(fields, { name: 1, _id: 1 }); return q; };
    return q;
  });
  t.mock.method(User, 'countDocuments', async filter => matching(filter).length);
  const server = createApp().listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const base = `http://127.0.0.1:${server.address().port}/api/friends`;
  const request = (route, method = 'GET', body, who = me) => fetch(base + route, { method,
    headers: { 'Content-Type': 'application/json', ...(who ? { Authorization: `Bearer ${jwt.sign({ sub: who }, process.env.JWT_SECRET)}` } : {}) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  assert.equal((await request('/search?name=cam', 'GET', undefined, null)).status, 401);
  for (const query of ['name=', 'name=a', 'name=%20%20', 'name=ca&name=mi', 'name[$ne]=x', `name=${'a'.repeat(101)}`, 'name=cam&page=0', 'name=cam&page=1.5', 'name=cam&page=100001']) {
    assert.equal((await request('/search?' + query)).status, 400);
  }
  assert.equal(find.mock.callCount(), 0);
  const response = await request('/search?name=%20cAmIl%20');
  assert.equal(response.status, 200); assert.equal(response.headers.get('cache-control'), 'private, no-store');
  const result = await response.json();
  assert.equal(result.total, 13); assert.equal(result.pages, 2); assert.equal(result.items.length, 12);
  assert.ok(result.items.every(item => item.user.id !== me));
  assert.deepEqual(Object.keys(result.items[0].user).sort(), ['avatarVersion', 'id', 'name']);
  assert.ok(result.items.every(item => item.relation === null));
  const next = await (await request('/search?name=camille&page=2')).json();
  assert.equal(next.items.length, 1); assert.equal(next.page, 2);
  assert.notEqual(next.items[0].user.id, result.items[0].user.id);
  const literal = await (await request('/search?name=.*')).json();
  assert.equal(literal.total, 1); assert.equal(literal.items[0].user.id, literalId);
  assert.equal(lastFilter.name.$regex, '\\.\\*');
  assert.equal((await (await request('/search?name=absent')).json()).total, 0);

  for (const body of [{ userId: me }, { userId: { $ne: null } }, { userId: 'invalid' }, { userId: literalId, code: 'GPC-ABCD-2345' }]) {
    assert.equal((await request('/requests', 'POST', body)).status, 400);
  }
  assert.equal((await request('/requests', 'POST', { userId: 'f'.repeat(24) })).status, 404);
  assert.equal((await request('/requests', 'POST', { userId: literalId }, null)).status, 401);
  const created = await request('/requests', 'POST', { userId: literalId.toUpperCase(), requester: 'f'.repeat(24) });
  assert.equal(created.status, 201);
  const relation = [...relations.values()][0]; assert.equal(String(relation.requester), me); assert.equal(String(relation.recipient), literalId);
  assert.equal((await request('/requests', 'POST', { userId: literalId })).status, 409);
  assert.equal((await request('/requests', 'POST', { userId: me }, literalId)).status, 409);
  const outgoing = (await (await request('/search?name=.*')).json()).items[0].relation;
  assert.equal(outgoing.direction, 'outgoing'); assert.equal(outgoing.status, 'pending');
  const incoming = (await (await request('/search?name=camille', 'GET', undefined, literalId)).json()).items.find(item => item.user.id === me);
  assert.equal(incoming.relation.direction, 'incoming');
  relation.status = 'accepted';
  assert.equal((await (await request('/search?name=.*')).json()).items[0].relation.status, 'accepted');
});
