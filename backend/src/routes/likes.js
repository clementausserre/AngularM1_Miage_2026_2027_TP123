import { Router } from 'express';
import { isObjectIdOrHexString } from 'mongoose';
import { Like } from '../models/Like.js';
import { trackAccess } from '../services/track-access.js';
import { notify } from '../services/notify.js';

export const SUMMARY_MAX_TRACKS = 50;
const PAGE_SIZE = 12;

/** Liste d'identifiants « a,b,c » : 1 à 50 identifiants valides, doublons retirés. Sinon null. */
export function parseTrackIds(raw) {
  if (typeof raw !== 'string' || !raw) return null;
  const ids = [...new Set(raw.split(',').map(id => id.trim().toLowerCase()))];
  if (!ids.length || ids.length > SUMMARY_MAX_TRACKS || !ids.every(id => isObjectIdOrHexString(id))) return null;
  return ids;
}

const noStore = (_req, res, next) => { res.set('Cache-Control', 'private, no-store'); next(); };

/**
 * Routes des likes. Elles sont montées sous /api et portent chacune le middleware
 * d'authentification (un router.use(auth) protégerait aussi les autres routes /api).
 */
export function likesRouter(auth) {
  const router = Router();

  const likeState = async (trackId, me) => ({
    trackId, likes: await Like.countDocuments({ trackId }), liked: Boolean(await Like.exists({ userId: me, trackId })),
  });

  /** Aimer un morceau (idempotent). */
  router.put('/tracks/:id/like', auth, noStore, async (req, res, next) => {
    const me = req.auth.sub, trackId = String(req.params.id).toLowerCase();
    try {
      const viewable = await trackAccess.findViewableTrack(me, trackId);
      if (!viewable) return res.status(404).json({ message: 'Piste inconnue' });
      let created = true;
      try {
        await Like.create({ userId: me, trackId, trackOwnerId: viewable.ownerId });
      } catch (error) {
        if (error.code !== 11000) throw error;
        created = false; // déjà aimé (éventuellement par une requête simultanée)
      }
      if (created) {
        console.info(`[likes] ${me} aime ${trackId}`);
        await notify({ recipient: viewable.ownerId, actor: me, type: 'like', target: trackId });
      }
      res.json(await likeState(trackId, me));
    } catch (error) {
      console.error('[likes] Like impossible', { name: error.name });
      next(error);
    }
  });

  /** Retirer son like (idempotent). */
  router.delete('/tracks/:id/like', auth, noStore, async (req, res, next) => {
    const me = req.auth.sub, trackId = String(req.params.id).toLowerCase();
    try {
      if (!(await trackAccess.findViewableTrack(me, trackId))) return res.status(404).json({ message: 'Piste inconnue' });
      const result = await Like.deleteOne({ userId: me, trackId });
      if (result.deletedCount) console.info(`[likes] ${me} n'aime plus ${trackId}`);
      res.json(await likeState(trackId, me));
    } catch (error) {
      console.error('[likes] Retrait du like impossible', { name: error.name });
      next(error);
    }
  });

  /** Compteurs et état « aimé » pour une liste de morceaux visibles (ex. une page de la bibliothèque). */
  router.get('/likes/summary', auth, noStore, async (req, res, next) => {
    const ids = parseTrackIds(req.query.trackIds);
    if (!ids) return res.status(400).json({ message: `trackIds doit contenir 1 à ${SUMMARY_MAX_TRACKS} identifiants séparés par des virgules.` });
    const me = req.auth.sub;
    try {
      const viewable = await trackAccess.viewableTracks(me, ids);
      const visibleIds = ids.filter(id => viewable.has(id));
      const [likes, mine] = await Promise.all([
        Like.find({ trackId: { $in: visibleIds } }).select('trackId').lean(),
        Like.find({ userId: me, trackId: { $in: visibleIds } }).select('trackId').lean(),
      ]);
      const counts = new Map();
      for (const like of likes) counts.set(String(like.trackId), (counts.get(String(like.trackId)) ?? 0) + 1);
      const liked = new Set(mine.map(like => String(like.trackId)));
      res.json({ items: visibleIds.map(trackId => ({ trackId, likes: counts.get(trackId) ?? 0, liked: liked.has(trackId) })) });
    } catch (error) {
      console.error('[likes] Résumé impossible', { name: error.name });
      next(error);
    }
  });

  /** « Titres likés » : morceaux aimés par l'utilisateur, du plus récent au plus ancien. */
  router.get('/likes', auth, noStore, async (req, res, next) => {
    const page = Number(req.query.page ?? 1);
    if (!Number.isSafeInteger(page) || page < 1 || page > 100000) return res.status(400).json({ message: 'Pagination invalide.' });
    const me = req.auth.sub;
    try {
      const filter = { userId: me };
      const [rows, total] = await Promise.all([
        Like.find(filter).sort({ createdAt: -1, _id: -1 }).skip((page - 1) * PAGE_SIZE).limit(PAGE_SIZE).lean(),
        Like.countDocuments(filter),
      ]);
      const viewable = await trackAccess.viewableTracks(me, rows.map(row => row.trackId));
      // Un morceau devenu invisible reste compté dans `total` mais n'est pas exposé.
      const items = rows.filter(row => viewable.has(String(row.trackId)))
        .map(row => ({ track: viewable.get(String(row.trackId)).track, likedAt: row.createdAt }));
      res.json({ items, page, limit: PAGE_SIZE, total, pages: Math.max(1, Math.ceil(total / PAGE_SIZE)) });
    } catch (error) {
      console.error('[likes] Liste des titres likés impossible', { name: error.name });
      next(error);
    }
  });

  return router;
}
