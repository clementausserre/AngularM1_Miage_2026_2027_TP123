// Real Angular/Express/Chrome with isolated files and simulated MongoDB.
// Run after the Angular build: node backend/scripts/check-sharing-browser.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { mock } from 'node:test';
import crypto from 'node:crypto';
import express from 'express';
import jwt from 'jsonwebtoken';
import sharp from 'sharp';
import { User } from '../src/models/User.js';
import { Track } from '../src/models/Track.js';
import { Playlist } from '../src/models/Playlist.js';
import { Friendship, friendPair } from '../src/models/Friendship.js';
import { Notification } from '../src/models/Notification.js';
import { Like } from '../src/models/Like.js';
import { Play } from '../src/models/Play.js';
import { Comment } from '../src/models/Comment.js';
import { Conversation } from '../src/models/Conversation.js';
import { installMemoryModel } from '../test-support/memory-model.js';

const root = fileURLToPath(new URL('../../', import.meta.url));
const previousCwd = process.cwd(), temp = await fs.mkdtemp(path.join(os.tmpdir(), 'gpc-sharing-browser-'));
process.chdir(temp);
process.env.JWT_SECRET = crypto.randomBytes(32).toString('hex');
const { createApp } = await import('../src/app.js');
const { UPLOADS, COVERS } = await import('../src/middleware/track-upload.js');
for (const model of [Track, Playlist, Friendship, Notification, Like, Play, Comment, Conversation]) installMemoryModel({ mock }, model);
const alice = 'a'.repeat(24), bob = 'b'.repeat(24);
const users = new Map([alice, bob].map((id, i) => [id, new User({ _id: id, name: i ? 'Bob' : 'Alice', email: `${i}@example.test`, passwordHash: 'test' })]));
mock.method(User, 'findById', id => {
  const user = users.get(String(id));
  const query = { select: () => query, lean: async () => user?.toObject() ?? null,
    then: (resolve, reject) => Promise.resolve(user).then(resolve, reject) };
  return query;
});
await Friendship.create({ pair: friendPair(alice, bob), requester: alice, recipient: bob, status: 'accepted' });
await fs.mkdir(COVERS, { recursive: true });
const wav = Buffer.alloc(44 + 16000);
wav.write('RIFF'); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8);
wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
wav.writeUInt32LE(8000, 24); wav.writeUInt32LE(16000, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34);
wav.write('data', 36); wav.writeUInt32LE(16000, 40);
await fs.writeFile(path.join(UPLOADS, 'test.wav'), wav);
const cover = await sharp({ create: { width: 32, height: 32, channels: 3, background: '#174d3e' } }).webp().toBuffer();
await fs.writeFile(path.join(COVERS, 'test.webp'), cover);
const track = await Track.create({ ownerId: alice, title: 'Shared blues', originalName: 'blues.wav', storedName: 'test.wav', mimeType: 'audio/wav', size: wav.length,
  cover: { storedName: 'test.webp', mimeType: 'image/webp', size: cover.length, width: 32, height: 32, version: 'v1' } });
const contribution = await Track.create({ ownerId: bob, visibility: 'friends', title: 'Bob music', originalName: 'bob.wav', storedName: 'test.wav', mimeType: 'audio/wav', size: wav.length });
const playlist = await Playlist.create({ ownerId: alice, name: 'Together', trackIds: [track.id] });
const app = createApp(), dist = path.join(root, 'frontend-starter/dist/gpc/browser');
app.use(express.static(dist));
app.get(/^(?!\/api).*/, (_req, res) => res.sendFile(path.join(dist, 'index.html')));
const server = app.listen(0, '127.0.0.1'); await new Promise(resolve => server.once('listening', resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const network = [], errors = [], delay = ms => new Promise(resolve => setTimeout(resolve, ms));
let browser, socket;
async function waitFor(check, label) {
  for (let i = 0; i < 150; i++) { if (await check()) return; await delay(100); }
  throw new Error(`Timed out: ${label}`);
}
try {
  browser = spawn(process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe', [
    '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${path.join(temp, 'chrome')}`,
    '--no-first-run', '--no-default-browser-check', 'about:blank',
  ], { windowsHide: true, stdio: 'ignore' });
  let launchError, port; browser.on('error', error => { launchError = error; });
  await waitFor(async () => {
    if (launchError) throw launchError;
    try { port = (await fs.readFile(path.join(temp, 'chrome/DevToolsActivePort'), 'utf8')).split('\n')[0]; return true; }
    catch (error) { if (error.code !== 'ENOENT') throw error; return false; }
  }, 'Chrome startup');
  const pages = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  socket = new WebSocket(pages.find(page => page.type === 'page').webSocketDebuggerUrl);
  await new Promise(resolve => socket.addEventListener('open', resolve, { once: true }));
  let sequence = 0; const pending = new Map();
  socket.addEventListener('message', event => {
    const message = JSON.parse(event.data);
    if (message.id) {
      const callback = pending.get(message.id); pending.delete(message.id);
      if (message.error) callback.reject(new Error(message.error.message)); else callback.resolve(message.result);
    } else if (message.method === 'Runtime.exceptionThrown') errors.push(message.params.exceptionDetails.text);
    else if (message.method === 'Network.requestWillBeSent' && /\/api\//.test(message.params.request.url)) {
      const request = message.params.request;
      network.push({ method: request.method, path: new URL(request.url).pathname,
        authorized: !!(request.headers.Authorization || request.headers.authorization) });
    }
  });
  const call = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++sequence; pending.set(id, { resolve, reject }); socket.send(JSON.stringify({ id, method, params }));
  });
  const evaluate = async expression => {
    const result = await call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
    return result.result?.value;
  };
  const has = text => evaluate(`document.body.textContent.includes(${JSON.stringify(text)})`);
  const click = (text, selector = 'button') => evaluate(`(() => {
    const button = [...document.querySelectorAll(${JSON.stringify(selector)})].find(b => b.textContent.trim() === ${JSON.stringify(text)});
    if (!button || button.disabled) throw new Error('Unavailable button'); button.click(); })()`);
  const fill = (selector, value) => evaluate(`(() => { const input = document.querySelector(${JSON.stringify(selector)});
    input.value = ${JSON.stringify(value)}; input.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await call('Runtime.enable'); await call('Network.enable'); await call('Page.enable');

  const login = async (id, route) => {
    await call('Page.navigate', { url: origin + '/login' });
    await waitFor(() => evaluate('location.origin === ' + JSON.stringify(origin)), 'Origin ready');
    const token = jwt.sign({ sub: id, sessionVersion: 0 }, process.env.JWT_SECRET);
    await evaluate(`localStorage.setItem('gpc_token', ${JSON.stringify(token)})`);
    await call('Page.navigate', { url: origin + route });
  };
  await login(alice, '/tracks');
  await waitFor(() => has('Shared blues'), 'Owner library');
  await evaluate(`document.querySelector('.track-card > button').click()`);
  await waitFor(async () => (await Track.findById(track.id)).visibility === 'friends', 'Track sharing saved');
  await call('Page.navigate', { url: origin + '/playlists/' + playlist.id });
  await waitFor(() => evaluate(`!!document.querySelector('.sharing input')`), 'Sharing settings');
  await evaluate(`document.querySelector('.sharing input').click()`);
  await waitFor(() => evaluate(`document.querySelectorAll('.sharing input').length === 2`), 'Collaboration checkbox');
  await evaluate(`document.querySelectorAll('.sharing input')[1].click(); document.querySelector('.sharing button').click()`);
  await waitFor(async () => (await Playlist.findById(playlist.id)).collaborative === true, 'Collaborative playlist saved');
  await login(bob, '/tracks');
  await waitFor(() => has('Bob music'), 'Friend library');
  await evaluate(`document.querySelectorAll('.page-heading .actions button')[1].click()`);
  await waitFor(() => has('Shared blues'), 'Shared library');
  assert.equal(await evaluate(`!!document.querySelector('.delete-button')`), false);
  assert.equal(await evaluate(`!!document.querySelector('app-cover-editor')`), false);
  await waitFor(() => evaluate(`!!document.querySelector('app-track-cover img')?.naturalWidth`), 'Shared cover');
  await evaluate(`document.querySelector('.play-area').click()`);
  await waitFor(() => network.some(row => row.path === `/api/tracks/${track.id}/audio`), 'Shared audio request');
  await call('Page.navigate', { url: origin + '/playlists/' + playlist.id });
  await waitFor(() => has('Shared blues'), 'Collaborator playlist');
  assert.equal(await evaluate(`!!document.querySelector('.sharing')`), false);
  assert.equal(await evaluate(`!!document.querySelector('.playlist-toolbar .danger')`), false);
  assert.equal(await evaluate(`document.querySelectorAll('.track-actions button').length`), 3);
  await call('Page.navigate', { url: origin + '/tracks' });
  await waitFor(() => has('Bob music'), 'Contribution library');
  await evaluate(`document.querySelector('app-add-to-playlist > button').click()`);
  await waitFor(() => evaluate(`!!document.querySelector('app-add-to-playlist dialog[open] .choices button')`), 'Playlist chooser');
  await evaluate(`document.querySelector('app-add-to-playlist dialog[open] .choices button').click()`);
  await waitFor(async () => (await Playlist.findById(playlist.id)).trackIds.includes(contribution.id), 'Collaborative addition');
  await call('Page.navigate', { url: origin + '/playlists/' + playlist.id });
  await waitFor(() => has('Bob music'), 'Updated playlist');
  await evaluate(`document.querySelectorAll('.track-actions')[1].querySelector('button').click()`);
  await waitFor(async () => (await Playlist.findById(playlist.id)).trackIds[0] === contribution.id, 'Collaborative reorder');
  for (const width of [390, 900]) {
    await call('Emulation.setDeviceMetricsOverride', { width, height: 844, deviceScaleFactor: 1, mobile: width < 500 });
    assert.equal(await evaluate('document.documentElement.scrollWidth <= innerWidth'), true, `Overflow at ${width}`);
  }
  await Friendship.deleteMany({});
  await click('Actualiser');
  await waitFor(() => evaluate(`!document.querySelector('.track-list')`), 'Access revoked');
  assert.ok(network.every(row => row.authorized));
  for (const [method, endpoint] of [['PUT', `/api/tracks/${track.id}/visibility`], ['GET', `/api/tracks/${track.id}/audio`], ['GET', `/api/tracks/${track.id}/cover`], ['PUT', `/api/playlists/${playlist.id}`], ['POST', `/api/playlists/${playlist.id}/tracks`]]) {
    assert.ok(network.some(row => row.method === method && row.path === endpoint), `${method} ${endpoint}`);
  }
  assert.deepEqual(errors, []);
  console.log('SHARING BROWSER PASS: owner sharing, collaborator controls, shared cover/audio, add/reorder, friendship revocation, authenticated Network, mobile/tablet; simulated MongoDB.');
  await call('Browser.close');
} finally {
  socket?.close(); browser?.kill(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve));
  mock.restoreAll(); process.chdir(previousCwd);
  assert.equal(path.dirname(path.resolve(temp)), path.resolve(os.tmpdir())); assert.ok(path.basename(temp).startsWith('gpc-sharing-browser-'));
  await delay(1000); await fs.rm(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
}
