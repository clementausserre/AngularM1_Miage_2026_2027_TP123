import { canView } from '../services/sharing-access.js';
import { Router } from 'express';
import { isObjectIdOrHexString } from 'mongoose';
import { Play, MAX_PLAY_DURATION_SECONDS } from '../models/Play.js';
import { Track, publicTrack } from '../models/Track.js';

export const STATS_PERIODS = [7, 30, 365];
export const DUPLICATE_WINDOW_MS = 30 * 1000;
const TOP_SIZE = 5;
const MAX_PLAYS_READ = 20000;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Fuseau IANA valide (ex. Europe/Paris), sinon null. */
export function validTimeZone(raw) {
  if (raw === undefined) return 'UTC';
  if (typeof raw !== 'string' || !raw || raw.length > 64) return null;
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: raw }).resolvedOptions().timeZone;
  } catch {
    return null;
  }
}

/** Jour calendaire « AAAA-MM-JJ » d'une date dans un fuseau donné. */
export function dayKey(date, timeZone) {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
}

/** Les `days` jours calendaires se terminant aujourd'hui (dans le fuseau), du plus ancien au plus récent. */
export function calendarDays(now, days, timeZone) {
  const today = new Date(`${dayKey(now, timeZone)}T00:00:00Z`);
  return Array.from({ length: days }, (_, index) =>
    new Date(today.getTime() - (days - 1 - index) * DAY_MS).toISOString().slice(0, 10));
}

/**
 * Calcule les statistiques à partir des écoutes (fonction pure, testée unitairement).
 * Seules les écoutes tombant dans les `days` derniers jours calendaires du fuseau sont comptées.
 */
export function computeStats(plays, { days, timeZone, now = new Date() }) {
  const keys = calendarDays(now, days, timeZone);
  const daily = new Map(keys.map(key => [key, 0]));
  const perTrack = new Map();
  let totalPlays = 0, totalSeconds = 0;
  for (const play of plays) {
    const key = dayKey(new Date(play.createdAt), timeZone);
    if (!daily.has(key)) continue;
    daily.set(key, daily.get(key) + 1);
    totalPlays += 1;
    totalSeconds += play.durationSeconds ?? 0;
    const id = String(play.trackId);
    perTrack.set(id, (perTrack.get(id) ?? 0) + 1);
  }
  const top = [...perTrack].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, TOP_SIZE)
    .map(([trackId, count]) => ({ trackId, plays: count }));
  return {
    totalPlays, totalSeconds: Math.round(totalSeconds), distinctTracks: perTrack.size, top,
    daily: keys.map(date => ({ date, plays: daily.get(date) })),
  };
}

export function playsRouter(auth) {
  const router = Router();
  router.use(auth);
  router.use((_req, res, next) => { res.set('Cache-Control', 'private, no-store'); next(); });

  /** Enregistre une écoute comptabilisée par le lecteur. */
  router.post('/', async (req, res, next) => {
    const { trackId, durationSeconds = 0 } = req.body ?? {};
    if (typeof trackId !== 'string' || !isObjectIdOrHexString(trackId)) {
      return res.status(400).json({ message: 'Morceau invalide.' });
    }
    if (typeof durationSeconds !== 'number' || !Number.isFinite(durationSeconds)
      || durationSeconds < 0 || durationSeconds > MAX_PLAY_DURATION_SECONDS) {
      return res.status(400).json({ message: 'Durée invalide.' });
    }
    const me = req.auth.sub;
    try {
      // Une écoute n'est acceptée que si le morceau reste visible au moment de la requête.
      const track = await Track.findOne({ _id: trackId }).select('ownerId visibility').lean();
      if (!await canView(track, me)) return res.status(404).json({ message: 'Piste inconnue' });
      const recent = await Play.exists({ userId: me, trackId, createdAt: { $gt: new Date(Date.now() - DUPLICATE_WINDOW_MS) } });
      if (recent) {
        console.info(`[plays] Écoute ignorée (doublon récent) pour ${trackId}`);
        return res.json({ counted: false });
      }
      await Play.create({ userId: me, trackId, trackOwnerId: track.ownerId, durationSeconds });
      console.info(`[plays] Écoute enregistrée : ${trackId} par ${me}`);
      res.status(201).json({ counted: true });
    } catch (error) {
      console.error('[plays] Enregistrement impossible', { name: error.name });
      next(error);
    }
  });

  /** Statistiques personnelles sur 7, 30 ou 365 jours calendaires. */
  router.get('/stats', async (req, res, next) => {
    const days = Number(req.query.days ?? 30);
    if (!STATS_PERIODS.includes(days)) {
      return res.status(400).json({ message: `Période invalide : ${STATS_PERIODS.join(', ')} jours.` });
    }
    const timeZone = validTimeZone(req.query.timeZone);
    if (!timeZone) return res.status(400).json({ message: 'Fuseau horaire invalide.' });
    const me = req.auth.sub;
    const now = new Date();
    try {
      // Un jour de marge couvre tous les décalages horaires ; computeStats filtre ensuite par jour calendaire.
      const plays = await Play.find({ userId: me, createdAt: { $gte: new Date(now.getTime() - (days + 1) * DAY_MS) } })
        .sort({ createdAt: -1 }).limit(MAX_PLAYS_READ).select('trackId durationSeconds createdAt').lean();
      const stats = computeStats(plays, { days, timeZone, now });
      const tracks = stats.top.length
        ? await Track.find({ _id: { $in: stats.top.map(item => item.trackId) } })
          .select('-storedName -cover.storedName').lean()
        : [];
      const visible = (await Promise.all(tracks.map(async track => await canView(track, me) ? track : null))).filter(Boolean);
      const byId = new Map(visible.map(track => [String(track._id), publicTrack(track)]));
      res.json({
        days, timeZone,
        totalPlays: stats.totalPlays, totalSeconds: stats.totalSeconds, distinctTracks: stats.distinctTracks,
        topTracks: stats.top.map(item => ({ track: byId.get(item.trackId) ?? null, plays: item.plays })),
        daily: stats.daily,
        truncated: plays.length === MAX_PLAYS_READ,
      });
    } catch (error) {
      console.error('[plays] Statistiques indisponibles', { name: error.name });
      next(error);
    }
  });

  return router;
}
