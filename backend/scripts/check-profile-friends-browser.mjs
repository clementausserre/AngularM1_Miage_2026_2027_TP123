// Real Angular + Express + Chrome; isolated files and simulated MongoDB, no Atlas.
// Build Angular first, then: node backend/scripts/check-profile-friends-browser.mjs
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
import { FriendCode } from '../src/models/FriendCode.js';
import { Friendship } from '../src/models/Friendship.js';
import { Notification } from '../src/models/Notification.js';
import { Conversation } from '../src/models/Conversation.js';
import { installFriendsStore } from '../test-support/friends-store.js';
import { installMemoryModel } from '../test-support/memory-model.js';

const root = fileURLToPath(new URL('../../', import.meta.url));
const previousCwd = process.cwd(), temp = await fs.mkdtemp(path.join(os.tmpdir(), 'gpc-profile-browser-'));
process.chdir(temp);
process.env.JWT_SECRET = crypto.randomBytes(32).toString('hex');
const { createApp } = await import('../src/app.js');
const me = 'a'.repeat(24), friend = 'b'.repeat(24), homonym = 'c'.repeat(24);
const users = new Map([me, friend, homonym].map((id, index) => [id,
  new User({ _id: id, name: index ? 'Camille Martin' : 'Mon profil', email: `${index}@example.test`, passwordHash: 'test', createdAt: new Date() })]));
const { relations, query } = installFriendsStore({ FriendCode, Friendship, users });
installMemoryModel({ mock }, Notification); installMemoryModel({ mock }, Conversation);
mock.method(User, 'findById', id => {
  const value = users.get(String(id));
  const result = { select: () => result, lean: async () => value?.toObject() ?? null,
    then: (resolve, reject) => Promise.resolve(value ? new User(value.toObject()) : null).then(resolve, reject) };
  return result;
});
const search = filter => [...users.values()].filter(user => String(user._id) !== filter._id.$ne
  && new RegExp(filter.name.$regex, filter.name.$options).test(user.name));
mock.method(User, 'find', filter => query(() => search(filter)));
mock.method(User, 'countDocuments', async filter => search(filter).length);
mock.method(User, 'findOneAndUpdate', async (filter, update) => {
  const user = users.get(String(filter._id));
  if (!user || (filter['avatar.version'] && filter['avatar.version'] !== user.avatar?.version)) return null;
  user.avatar = update.$set.avatar; await user.validate(); return new User(user.toObject());
});
mock.method(User, 'findByIdAndUpdate', async (id, update) => {
  const user = users.get(String(id)); if (!user) return null;
  Object.assign(user, update.$set); await user.validate(); return new User(user.toObject());
});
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
    else if (message.method === 'Network.requestWillBeSent' && /\/api\/(users|friends)/.test(message.params.request.url)) {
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
  const token = jwt.sign({ sub: me, sessionVersion: 0 }, process.env.JWT_SECRET);
  await call('Page.addScriptToEvaluateOnNewDocument', { source: `localStorage.setItem('gpc_token', ${JSON.stringify(token)});` });
  await call('Page.navigate', { url: origin + '/profile' });
  await waitFor(() => evaluate(`!!document.querySelector('#profile-bio')`), 'Profile ready');
  assert.equal(await evaluate(`!!document.querySelector('#profile-avatar')`), false);
  await fill('#profile-bio', 'Guitare et blues\nDepuis 2020');
  await click('Enregistrer les changements'); await waitFor(() => has('Votre profil a été mis à jour.'), 'Bio saved');
  await evaluate(`document.querySelector('button[aria-label="Modifier ma photo de profil"]').click()`);
  await waitFor(() => evaluate(`!!document.querySelector('#profile-avatar')`), 'Avatar dialog ready');
  const imagePath = path.join(temp, 'portrait.png');
  await sharp({ create: { width: 200, height: 200, channels: 3, background: '#174d3e' } }).png().toFile(imagePath);
  const chooseImage = async () => {
    const { root: document } = await call('DOM.getDocument');
    const { nodeId } = await call('DOM.querySelector', { nodeId: document.nodeId, selector: '#profile-avatar' });
    await call('DOM.setFileInputFiles', { nodeId, files: [imagePath] });
  };
  await chooseImage(); await waitFor(() => evaluate(`!!document.querySelector('app-cover-picker img')`), 'Local preview');
  assert.equal(network.some(request => request.method === 'PUT' && request.path.endsWith('/avatar')), false);
  await click('Enregistrer la photo'); await waitFor(() => has('Photo de profil enregistrée.'), 'Avatar saved');
  await waitFor(() => evaluate(`!!document.querySelector('app-user-avatar img')?.naturalWidth`), 'Authenticated avatar displayed');
  const version = users.get(me).avatar.version;
  await call('Page.reload'); await waitFor(() => evaluate(`!!document.querySelector('app-user-avatar img')?.naturalWidth`), 'Avatar survives reload');
  assert.equal(await evaluate(`document.querySelector('#profile-bio').value`), 'Guitare et blues\nDepuis 2020');
  await evaluate(`document.querySelector('button[aria-label="Modifier ma photo de profil"]').click()`);
  await waitFor(() => evaluate(`!!document.querySelector('#profile-avatar')`), 'Avatar dialog reopened');
  await chooseImage(); await click('Enregistrer la photo'); await waitFor(() => users.get(me).avatar.version !== version, 'Replacement saved');
  await waitFor(() => has('Photo de profil enregistrée.'), 'Replacement confirmed');
  await click('Retirer ma photo'); await waitFor(() => has('Photo de profil retirée.'), 'Avatar removed');
  assert.equal(users.get(me).avatar, null);
  await click('Fermer', 'dialog[open] button');
  await waitFor(() => evaluate(`!document.querySelector('#profile-avatar')`), 'Editor destroyed on close');
  assert.equal(await evaluate(`document.activeElement.getAttribute('aria-label')`), 'Modifier ma photo de profil');
  for (const width of [390, 900]) {
    await call('Emulation.setDeviceMetricsOverride', { width, height: 844, deviceScaleFactor: 1, mobile: width < 500 });
    assert.equal(await evaluate('document.documentElement.scrollWidth <= innerWidth'), true, `Profile overflow at ${width}`);
  }
  await call('Page.navigate', { url: origin + '/friends' }); await waitFor(() => has('Votre communauté commence ici'), 'Friends ready');
  await click('+ Ajouter un ami'); await click('Par nom');
  await fill('#friend-name-input', 'camille'); await click('Rechercher', 'app-friend-search button');
  await waitFor(() => has('2 résultat(s)'), 'Homonyms found');
  assert.equal(await evaluate(`document.querySelectorAll('app-friend-search li').length`), 2);
  await click('Sélectionner', 'app-friend-search button'); await click('Confirmer l’envoi');
  await waitFor(() => has('Demande envoyée.'), 'Request sent');
  assert.equal(relations.size, 1); assert.equal(String([...relations.values()][0].recipient), friend);
  await click('+ Ajouter un ami'); await click('Par nom');
  await fill('#friend-name-input', 'camille'); await click('Rechercher', 'app-friend-search button');
  await waitFor(() => has('Demande déjà envoyée.'), 'Existing request shown');
  for (const width of [390, 900]) {
    await call('Emulation.setDeviceMetricsOverride', { width, height: 844, deviceScaleFactor: 1, mobile: width < 500 });
    assert.equal(await evaluate('document.documentElement.scrollWidth <= innerWidth'), true, `Page overflow at ${width}`);
    assert.equal(await evaluate(`(() => { const d = document.querySelector('dialog[open]'); return d.scrollWidth <= d.clientWidth; })()`), true, `Dialog overflow at ${width}`);
  }
  await click('Fermer', 'dialog[open] button');
  assert.ok(network.every(request => request.authorized));
  for (const [method, endpoint] of [['PUT', '/api/users/me/avatar'], ['GET', `/api/users/${me}/avatar`], ['DELETE', '/api/users/me/avatar'], ['GET', '/api/friends/search'], ['POST', '/api/friends/requests']]) {
    assert.ok(network.some(request => request.method === method && request.path === endpoint), `${method} ${endpoint}`);
  }
  assert.deepEqual(errors, []);
  console.log('PROFILE/FRIENDS BROWSER PASS: bio save/reload, avatar modal/focus, preview, upload, reload, replace/remove, homonyms, confirmation, duplicate state, authenticated Network requests, mobile/tablet layout; simulated MongoDB.');
  await call('Browser.close');
} finally {
  socket?.close(); browser?.kill(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve));
  mock.restoreAll(); process.chdir(previousCwd);
  assert.equal(path.dirname(path.resolve(temp)), path.resolve(os.tmpdir())); assert.ok(path.basename(temp).startsWith('gpc-profile-browser-'));
  await delay(1000); await fs.rm(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
}
