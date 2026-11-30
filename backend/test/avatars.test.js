import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import sharp from 'sharp';
import jwt from 'jsonwebtoken';

const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'gpc-avatars-'));
const previousDirectory = process.cwd();
process.chdir(directory);
process.env.JWT_SECRET = crypto.randomBytes(32).toString('hex');
const { createApp } = await import('../src/app.js');
const { User } = await import('../src/models/User.js');
const { COVERS, UPLOADS } = await import('../src/middleware/track-upload.js');

test('avatar schema hides storage details and supports existing accounts without photos', async () => {
  const user = new User({ name: 'Camille', email: 'private@example.com', passwordHash: 'test' });
  await user.validate(); assert.equal(user.toPublic().avatarVersion, null);
  user.avatar = { version: 'v1', storedName: 'internal.webp' }; await user.validate();
  assert.equal(user.toPublic().avatarVersion, 'v1');
  assert.equal(JSON.stringify(user.toPublic()).includes('internal.webp'), false);
  assert.equal(User.schema.path('avatar').schema.path('storedName').options.select, false);
  user.avatar = { version: 'v2' }; await assert.rejects(user.validate());
});

test('avatar HTTP lifecycle: real multipart and disk, mocked MongoDB, privacy and failure cleanup', async t => {
  const owner = 'a'.repeat(24), other = 'b'.repeat(24);
  const users = new Map([owner, other].map(id => [id, new User({ _id: id, name: 'Camille', email: `${id}@example.com`, passwordHash: 'test' })]));
  let fail = false, conflict = false;
  const snapshot = id => users.has(String(id)) ? new User(users.get(String(id)).toObject()) : null;
  t.mock.method(User, 'findById', id => ({ select: async () => snapshot(id) }));
  t.mock.method(User, 'findOneAndUpdate', async (filter, update) => {
    if (fail) throw new Error('Simulated database failure');
    const user = users.get(String(filter._id));
    if (conflict || !user || (filter['avatar.version'] !== undefined && filter['avatar.version'] !== user.avatar?.version)
      || (Object.hasOwn(filter, 'avatar') && user.avatar !== null)) return null;
    user.avatar = update.$set.avatar; await user.validate(); return snapshot(user.id);
  });
  const server = createApp().listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(async () => {
    server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); process.chdir(previousDirectory);
    assert.equal(path.dirname(path.resolve(directory)), path.resolve(os.tmpdir()));
    assert.ok(path.basename(directory).startsWith('gpc-avatars-'));
    await fs.rm(directory, { recursive: true, force: true });
  });
  const base = `http://127.0.0.1:${server.address().port}/api/users`;
  const request = (route, method = 'GET', body, who = owner) => fetch(base + route, { method, body,
    headers: who ? { Authorization: `Bearer ${jwt.sign({ sub: who }, process.env.JWT_SECRET)}` } : {} });
  const image = await sharp({ create: { width: 1200, height: 900, channels: 3, background: '#174d3e' } }).png().toBuffer();
  const form = (buffer = image, type = 'image/png', field = 'avatar') => {
    const body = new FormData(); body.append(field, new Blob([buffer], { type }), 'portrait.png'); return body;
  };
  const files = async expected => {
    for (let i = 0; i < 100; i++) {
      const actual = (await fs.readdir(COVERS)).sort(), incoming = await fs.readdir(path.join(UPLOADS, '.incoming'));
      if (JSON.stringify(actual) === JSON.stringify([...expected].sort()) && !incoming.length) return;
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    assert.deepEqual((await fs.readdir(COVERS)).sort(), [...expected].sort());
    assert.deepEqual(await fs.readdir(path.join(UPLOADS, '.incoming')), []);
  };

  for (const [route, method] of [[`/${owner}/avatar`, 'GET'], ['/me/avatar', 'PUT'], ['/me/avatar', 'DELETE']]) {
    assert.equal((await request(route, method, undefined, null)).status, 401);
  }
  assert.equal((await request(`/${owner}/avatar`)).status, 404);
  assert.equal((await request('/invalid/avatar')).status, 404);
  assert.equal((await request('/me/avatar', 'PUT', new FormData())).status, 400);
  for (const body of [form(Buffer.alloc(0)), form(Buffer.from('corrupt')), form(Buffer.from('<svg/>'), 'image/svg+xml'), form(image, 'image/png', 'other')]) {
    assert.equal((await request('/me/avatar', 'PUT', body)).status, 400);
  }
  assert.equal((await request('/me/avatar', 'PUT', form(Buffer.alloc(5 * 1024 * 1024 + 1)))).status, 413);
  const oversized = await sharp({ create: { width: 4100, height: 4000, channels: 3, background: '#fff' } }).png().toBuffer();
  assert.equal((await request('/me/avatar', 'PUT', form(oversized))).status, 400);
  await files([]);
  const saved = await request('/me/avatar', 'PUT', form()); assert.equal(saved.status, 200);
  const profile = await saved.json(); assert.ok(profile.avatarVersion); assert.equal(profile.avatar, undefined);
  const first = users.get(owner).avatar.storedName; await files([first]);
  const read = await request(`/${owner}/avatar`, 'GET', undefined, other);
  assert.equal(read.status, 200); assert.equal(read.headers.get('content-type'), 'image/webp');
  assert.equal(read.headers.get('cache-control'), 'private, no-store'); assert.equal(read.headers.get('x-content-type-options'), 'nosniff');
  const metadata = await sharp(Buffer.from(await read.arrayBuffer())).metadata();
  assert.equal(metadata.format, 'webp'); assert.ok(metadata.width <= 800 && metadata.height <= 800); assert.equal(metadata.exif, undefined);
  assert.equal((await request(`/${owner}/avatar`, 'PUT', form(), other)).status, 404);
  assert.equal((await request(`/${owner}/avatar`, 'DELETE', undefined, other)).status, 404);

  fail = true; assert.equal((await request('/me/avatar', 'PUT', form())).status, 500); fail = false; await files([first]);
  conflict = true; assert.equal((await request('/me/avatar', 'PUT', form())).status, 409);
  assert.equal((await request('/me/avatar', 'DELETE')).status, 409); conflict = false; await files([first]);
  assert.equal(users.get(owner).avatar.version, profile.avatarVersion);
  const replaced = await (await request('/me/avatar', 'PUT', form())).json();
  assert.notEqual(replaced.avatarVersion, profile.avatarVersion); await files([users.get(owner).avatar.storedName]);
  assert.equal(users.get(other).avatar, null);
  const removed = await request('/me/avatar', 'DELETE'); assert.equal(removed.status, 200);
  assert.equal((await removed.json()).avatarVersion, null); await files([]);
  assert.equal((await request('/me/avatar', 'DELETE')).status, 200);
  assert.equal((await request(`/${owner}/avatar`)).status, 404);
});
