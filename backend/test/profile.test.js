import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { User } from '../src/models/User.js';
import { validateProfile } from '../src/middleware/validate-profile.js';

process.env.JWT_SECRET = crypto.randomBytes(32).toString('hex');
const { createApp } = await import('../src/app.js');

test('profile validation only allows typed name/bio fields and preserves omitted fields', () => {
  for (const body of [undefined, [], {}, { bio: null }, { bio: {} }, { bio: 'x'.repeat(501) }, { name: 12 }, { name: ' ' }]) {
    let status, called = false;
    validateProfile({ body }, { status: code => { status = code; return { json() {} }; } }, () => { called = true; });
    assert.equal(status, 400); assert.equal(called, false);
  }
  const req = { body: { bio: '  Blues\nJazz  ', email: 'forged@example.com', avatar: { version: 'forged' } } };
  validateProfile(req, {}, () => {});
  assert.deepEqual(req.profileChanges, { bio: 'Blues\nJazz' });
});

test('bio schema supports old accounts, 500 characters, empty bios and plain text', async () => {
  const user = new User({ name: 'Test', email: 'test@example.com', passwordHash: 'hash' });
  assert.equal(user.toPublic().bio, '');
  user.bio = 'x'.repeat(500); await user.validate();
  user.bio = 'x'.repeat(501); await assert.rejects(user.validate());
  user.bio = '<b>Blues</b>\nJazz'; await user.validate(); assert.equal(user.toPublic().bio, '<b>Blues</b>\nJazz');
  user.bio = ''; await user.validate();
});

test('profile HTTP: authenticated partial updates, clear bio, validation before writes and identity from JWT', async t => {
  const id = 'a'.repeat(24);
  const user = new User({ _id: id, name: 'Camille', bio: 'Ancienne bio', email: 'private@example.com', passwordHash: 'hash' });
  const query = { select: () => query, then: resolve => Promise.resolve(user).then(resolve) };
  t.mock.method(User, 'findById', () => query);
  const update = t.mock.method(User, 'findByIdAndUpdate', async (target, changes, options) => {
    assert.equal(target, id); assert.equal(options.runValidators, true);
    Object.assign(user, changes.$set); await user.validate(); return user;
  });
  const server = createApp().listen(0, '127.0.0.1'); await new Promise(resolve => server.once('listening', resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const url = `http://127.0.0.1:${server.address().port}/api/users/me`;
  const request = (body, authorized = true) => fetch(url, { method: 'PUT', headers: { 'Content-Type': 'application/json',
    ...(authorized ? { Authorization: `Bearer ${jwt.sign({ sub: id }, process.env.JWT_SECRET)}` } : {}) }, body: JSON.stringify(body) });
  assert.equal((await request({ bio: 'New' }, false)).status, 401);
  assert.equal((await request({ bio: 123 })).status, 400); assert.equal(update.mock.callCount(), 0);
  let response = await request({ bio: '  Guitare\nBlues  ', id: 'b'.repeat(24), email: 'changed@example.com' });
  assert.equal(response.status, 200); assert.equal((await response.json()).bio, 'Guitare\nBlues');
  assert.equal(user.name, 'Camille'); assert.equal(user.email, 'private@example.com');
  response = await request({ name: 'Nouveau nom' }); assert.equal(response.status, 200);
  assert.equal((await response.json()).bio, 'Guitare\nBlues');
  response = await request({ name: 'Camille', bio: '' }); assert.equal((await response.json()).bio, '');
  const read = await fetch(url, { headers: { Authorization: `Bearer ${jwt.sign({ sub: id }, process.env.JWT_SECRET)}` } });
  assert.equal((await read.json()).bio, '');
});
