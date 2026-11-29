import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import { User } from '../src/models/User.js';
import { Track } from '../src/models/Track.js';
import { Play } from '../src/models/Play.js';
import { validTimeZone, dayKey, calendarDays, computeStats, DUPLICATE_WINDOW_MS } from '../src/routes/plays.js';
import { installMemoryModel } from '../test-support/memory-model.js';

process.env.JWT_SECRET = crypto.randomBytes(32).toString('hex');
const { createApp } = await import('../src/app.js');
const alice = 'a'.repeat(24), bruno = 'b'.repeat(24);
const DAY = 24 * 60 * 60 * 1000;

async function setup(t) {
  t.mock.method(User, 'findById', () => ({ select: async () => ({ sessionVersion: 0 }) }));
  const tracks = installMemoryModel(t, Track);
  const plays = installMemoryModel(t, Play);
  const addTrack = async (ownerId, title) => (await Track.create({ ownerId, title, originalName: `${title}.mp3`,
    storedName: `${crypto.randomUUID()}.mp3`, mimeType: 'audio/mpeg', size: 1000 })).id;
  /** Simule une écoute passée (contourne la date de création automatique). */
  const seed = (userId, trackId, createdAt, durationSeconds = 180) => {
    const _id = String(new mongoose.Types.ObjectId());
    plays.set(_id, { _id, userId, trackId, trackOwnerId: userId, durationSeconds, createdAt });
  };
  const server = createApp().listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const base = `http://127.0.0.1:${server.address().port}/api/plays`;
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
  return { request, addTrack, seed, plays, tracks };
}

// ---------- Tests unitaires ----------

test('unit: time zones are validated and canonicalised', () => {
  assert.equal(validTimeZone(undefined), 'UTC');
  assert.equal(validTimeZone('Europe/Paris'), 'Europe/Paris');
  for (const raw of ['', 'Mars/Olympus', 42, {}, 'x'.repeat(65)]) assert.equal(validTimeZone(raw), null);
});

test('unit: calendar days follow the requested time zone, month ends and daylight saving changes', () => {
  const lateEvening = new Date('2026-11-29T23:30:00Z');
  assert.equal(dayKey(lateEvening, 'UTC'), '2026-11-29');
  assert.equal(dayKey(lateEvening, 'Europe/Paris'), '2026-11-30');
  assert.deepEqual(calendarDays(new Date('2026-03-02T12:00:00Z'), 3, 'UTC'), ['2026-02-28', '2026-03-01', '2026-03-02']);
  // Passage à l'heure d'été en France le 29 mars 2026 : aucun jour sauté ni dupliqué.
  const spring = calendarDays(new Date('2026-03-30T00:30:00+02:00'), 3, 'Europe/Paris');
  assert.deepEqual(spring, ['2026-03-28', '2026-03-29', '2026-03-30']);
  const year = calendarDays(new Date('2026-11-29T12:00:00Z'), 365, 'Europe/Paris');
  assert.equal(year.length, 365); assert.equal(new Set(year).size, 365);
  assert.equal(year[0], '2025-11-30'); assert.equal(year.at(-1), '2026-11-29');
});

test('unit: computeStats counts plays per day and track inside the calendar window only', () => {
  const now = new Date('2026-11-29T12:00:00Z');
  const plays = [
    { trackId: 't1', durationSeconds: 100, createdAt: '2026-11-29T08:00:00Z' },
    { trackId: 't1', durationSeconds: 100, createdAt: '2026-11-28T08:00:00Z' },
    { trackId: 't2', durationSeconds: 50.6, createdAt: '2026-11-27T23:30:00Z' }, // 28 nov. 0 h 30 à Paris (UTC+1)
    { trackId: 't3', durationSeconds: 999, createdAt: '2026-11-26T22:59:00Z' }, // 26 nov. 23 h 59 à Paris : hors fenêtre
  ];
  const stats = computeStats(plays, { days: 3, timeZone: 'Europe/Paris', now });
  assert.deepEqual(stats.daily, [{ date: '2026-11-27', plays: 0 }, { date: '2026-11-28', plays: 2 }, { date: '2026-11-29', plays: 1 }]);
  assert.equal(stats.totalPlays, 3);
  assert.equal(stats.totalSeconds, 251);
  assert.equal(stats.distinctTracks, 2);
  assert.deepEqual(stats.top, [{ trackId: 't1', plays: 2 }, { trackId: 't2', plays: 1 }]);
  const utc = computeStats(plays, { days: 3, timeZone: 'UTC', now });
  assert.deepEqual(utc.daily.map(day => day.plays), [1, 1, 1], 'the same plays fall on other days in UTC');
});

test('unit: computeStats keeps the five most played tracks with a stable tie-break and handles no plays', () => {
  const now = new Date('2026-11-29T12:00:00Z');
  const plays = ['t6', 't5', 't4', 't3', 't2', 't1', 't1'].map(trackId => ({ trackId, createdAt: now }));
  assert.deepEqual(computeStats(plays, { days: 7, timeZone: 'UTC', now }).top.map(item => item.trackId), ['t1', 't2', 't3', 't4', 't5']);
  const empty = computeStats([], { days: 7, timeZone: 'UTC', now });
  assert.deepEqual([empty.totalPlays, empty.totalSeconds, empty.distinctTracks, empty.top, empty.daily.length], [0, 0, 0, [], 7]);
});

test('unit: the play schema bounds the duration and declares its indexes', async () => {
  const base = { userId: alice, trackId: bruno, trackOwnerId: alice };
  await new Play({ ...base, durationSeconds: 240 }).validate();
  await assert.rejects(new Play({ ...base, durationSeconds: -1 }).validate());
  await assert.rejects(new Play({ ...base, durationSeconds: 86401 }).validate());
  await assert.rejects(new Play({ userId: alice }).validate());
  assert.ok(Play.schema.indexes().some(([keys]) => keys.userId === 1 && keys.createdAt === -1 && !keys.trackId));
  assert.ok(Play.schema.indexes().some(([keys]) => keys.userId === 1 && keys.trackId === 1));
});

// ---------- Tests d'intégration ----------

test('integration: recording a play validates input, ownership and duplicates', async t => {
  const { request, addTrack, plays } = await setup(t);
  const mine = await addTrack(alice, 'Blues en la'), theirs = await addTrack(bruno, 'Funk');
  assert.equal((await request('', 'POST', { trackId: mine }, null)).status, 401);
  for (const body of [{}, { trackId: 'nope' }, { trackId: mine, durationSeconds: '60' }, { trackId: mine, durationSeconds: -1 },
    { trackId: mine, durationSeconds: 86401 }, { trackId: { $ne: null } }]) {
    assert.equal((await request('', 'POST', body)).status, 400, JSON.stringify(body));
  }
  assert.equal((await request('', 'POST', { trackId: theirs, durationSeconds: 60 })).status, 404, 'cannot count someone else’s private track');
  assert.equal((await request('', 'POST', { trackId: 'c'.repeat(24) })).status, 404);

  const first = await request('', 'POST', { trackId: mine, durationSeconds: 212.4 });
  assert.equal(first.status, 201); assert.deepEqual(first.body, { counted: true });
  assert.equal(first.headers.get('cache-control'), 'private, no-store');
  const [row] = plays.values();
  assert.deepEqual([row.userId, row.trackId, row.trackOwnerId, row.durationSeconds], [alice, mine, alice, 212.4]);

  const duplicate = await request('', 'POST', { trackId: mine, durationSeconds: 212.4 });
  assert.equal(duplicate.status, 200); assert.deepEqual(duplicate.body, { counted: false });
  assert.equal(plays.size, 1);
  row.createdAt = new Date(Date.now() - DUPLICATE_WINDOW_MS - 1000);
  assert.equal((await request('', 'POST', { trackId: mine })).status, 201, 'counted again after the duplicate window');
  assert.equal(plays.size, 2);
});

test('integration: statistics validate the period and time zone and only include the caller’s plays', async t => {
  const { request, addTrack, seed, tracks } = await setup(t);
  for (const query of ['?days=0', '?days=14', '?days=abc', '?timeZone=Mars/Olympus', '?timeZone=']) {
    assert.equal((await request('/stats' + query)).status, 400, query);
  }
  assert.equal((await request('/stats', 'GET', undefined, null)).status, 401);

  const kept = await addTrack(alice, 'Blues en la'), removed = await addTrack(alice, 'Ancienne prise');
  const now = Date.now();
  seed(alice, kept, new Date(now - 60 * 1000), 200);
  seed(alice, kept, new Date(now - 2 * DAY), 200);
  seed(alice, removed, new Date(now - 3 * DAY), 100);
  seed(alice, kept, new Date(now - 40 * DAY), 200); // hors 30 jours, dans l'année
  seed(bruno, kept, new Date(now - 60 * 1000), 999);
  tracks.delete(removed);

  const month = await request('/stats?days=30&timeZone=Europe/Paris');
  assert.equal(month.status, 200);
  assert.equal(month.body.days, 30); assert.equal(month.body.timeZone, 'Europe/Paris');
  assert.deepEqual([month.body.totalPlays, month.body.totalSeconds, month.body.distinctTracks], [3, 500, 2]);
  assert.equal(month.body.daily.length, 30);
  assert.equal(month.body.daily.reduce((sum, day) => sum + day.plays, 0), 3);
  assert.equal(month.body.topTracks[0].plays, 2);
  assert.equal(month.body.topTracks[0].track.title, 'Blues en la');
  assert.equal(month.body.topTracks[0].track.storedName, undefined, 'no internal file name');
  assert.deepEqual(month.body.topTracks[1], { track: null, plays: 1 }, 'deleted tracks stay counted but anonymous');
  assert.equal(month.body.truncated, false);

  assert.equal((await request('/stats?days=365')).body.totalPlays, 4);
  assert.equal((await request('/stats?days=7')).body.totalPlays, 3);
  assert.equal((await request('/stats')).body.days, 30, 'defaults to 30 days in UTC');
  assert.equal((await request('/stats', 'GET', undefined, bruno)).body.totalPlays, 1);
});

// ---------- Test fonctionnel ----------

test('functional: a musician’s listening sessions build their weekly statistics', async t => {
  const { request, addTrack, seed, plays } = await setup(t);
  const blues = await addTrack(alice, 'Blues en la'), funk = await addTrack(alice, 'Funk en mi');
  assert.deepEqual((await request('/stats?days=7')).body.topTracks, [], 'nothing before the first play');

  // Lundi et mardi derniers (simulés), puis aujourd'hui via le lecteur.
  seed(alice, blues, new Date(Date.now() - 2 * DAY), 240);
  seed(alice, funk, new Date(Date.now() - 1 * DAY), 300);
  assert.equal((await request('', 'POST', { trackId: blues, durationSeconds: 240 })).status, 201);
  // L'utilisateur relance immédiatement le même morceau : ce n'est pas une nouvelle écoute.
  assert.deepEqual((await request('', 'POST', { trackId: blues, durationSeconds: 240 })).body, { counted: false });
  assert.equal((await request('', 'POST', { trackId: funk, durationSeconds: 300 })).status, 201);
  assert.equal(plays.size, 4);

  const week = (await request('/stats?days=7&timeZone=UTC')).body;
  assert.equal(week.totalPlays, 4);
  assert.equal(week.totalSeconds, 1080);
  assert.equal(week.distinctTracks, 2);
  assert.deepEqual(week.daily.slice(-3).map(day => day.plays), [1, 1, 2]);
  // À égalité d'écoutes, l'ordre est stable (identifiant croissant).
  const expected = [[blues, 'Blues en la'], [funk, 'Funk en mi']].sort((a, b) => a[0].localeCompare(b[0]))
    .map(([, title]) => [title, 2]);
  assert.deepEqual(week.topTracks.map(item => [item.track.title, item.plays]), expected);
});
