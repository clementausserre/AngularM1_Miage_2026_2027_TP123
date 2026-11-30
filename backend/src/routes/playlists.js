import { canView, friendsFilter, playlistPermissions, validVisibility } from '../services/sharing-access.js';
import { trackAccess } from '../services/track-access.js';
import { Router } from 'express';
import { isObjectIdOrHexString } from 'mongoose';
import { Playlist } from '../models/Playlist.js';
import { Track } from '../models/Track.js';

const validName = value => typeof value === 'string' && value.trim().length > 0 && value.trim().length <= 100;
const validIds = value => Array.isArray(value) && value.length <= 200 && value.every(id => typeof id === 'string' && isObjectIdOrHexString(id))
  && new Set(value.map(id => id.toLowerCase())).size === value.length;

async function visibleTracks(playlist, viewerId) {
  const visible = await trackAccess.viewableTracks(viewerId, playlist.trackIds);
  return playlist.trackIds.map(id => visible.get(String(id))?.track).filter(Boolean);
}
async function present(playlist, viewerId, detail = true) {
  const tracks = await visibleTracks(playlist, viewerId);
  return { id: String(playlist._id), ownerId: String(playlist.ownerId), name: playlist.name, version: playlist.version,
    visibility: playlist.visibility ?? 'private', collaborative: playlist.collaborative ?? false,
    ...playlistPermissions(playlist, viewerId),
    createdAt: playlist.createdAt, updatedAt: playlist.updatedAt,
    trackCount: tracks.length, preview: tracks[0] ?? null, ...(detail ? { tracks } : {}) };
}

export function playlistsRouter(auth) {
  const router = Router();
  router.use(auth);
  router.use((_req, res, next) => { res.set('Cache-Control', 'private, no-store'); next(); });
  router.param('id', (req, res, next, id) => {
    if (!isObjectIdOrHexString(id)) return res.status(404).json({ message: 'Playlist introuvable.' });
    next();
  });
  router.get('/', async (req, res, next) => {
    const page = Number(req.query.page ?? 1);
    if (!Number.isSafeInteger(page) || page < 1 || page > 100000) return res.status(400).json({ message: 'Page invalide.' });
    try {
      const filter = { $or: [{ ownerId: req.auth.sub }, await friendsFilter(req.auth.sub)] };
      const [rows, total] = await Promise.all([
        Playlist.find(filter).sort({ createdAt: -1, _id: -1 }).skip((page - 1) * 12).limit(12).lean(),
        Playlist.countDocuments(filter),
      ]);
      res.json({ items: await Promise.all(rows.map(row => present(row, req.auth.sub, false))), page, limit: 12, total, pages: Math.max(1, Math.ceil(total / 12)) });
    } catch (error) { next(error); }
  });
  router.post('/', (req, res, next) => {
    if (!validName(req.body?.name)) return res.status(400).json({ message: 'Choisissez un nom de 1 à 100 caractères.' });
    next();
  }, async (req, res, next) => {
    try {
      const row = await Playlist.create({ ownerId: req.auth.sub, name: req.body.name.trim() });
      res.status(201).json(await present(row, req.auth.sub));
    } catch (error) { next(error); }
  });
  router.get('/:id', async (req, res, next) => {
    try {
      const row = await Playlist.findOne({ _id: req.params.id }).lean();
      if (!await canView(row, req.auth.sub)) return res.status(404).json({ message: 'Playlist introuvable.' });
      res.json(await present(row, req.auth.sub));
    } catch (error) { next(error); }
  });
  router.put('/:id', (req, res, next) => {
    const body = req.body;
    if (!body || !Number.isSafeInteger(body.version) || body.version < 0 ||
      (body.name === undefined && body.trackIds === undefined && body.visibility === undefined && body.collaborative === undefined) ||
      (body.name !== undefined && !validName(body.name)) ||
      (body.visibility !== undefined && !validVisibility(body.visibility)) ||
      (body.collaborative !== undefined && typeof body.collaborative !== 'boolean') ||
      (body.trackIds !== undefined && !validIds(body.trackIds))) {
      return res.status(400).json({ message: 'Nom, liste de morceaux ou version invalide (200 morceaux maximum, sans doublon).' });
    }
    next();
  }, async (req, res, next) => {
    try {
      const filter = { _id: req.params.id };
      const row = await Playlist.findOne(filter).lean();
      if (!await canView(row, req.auth.sub)) return res.status(404).json({ message: 'Playlist introuvable.' });
      const permissions = playlistPermissions(row, req.auth.sub);
      if (!permissions.canEdit || (!permissions.isOwner && (req.body.name !== undefined || req.body.visibility !== undefined || req.body.collaborative !== undefined))) {
        return res.status(403).json({ message: 'Seul le propriétaire peut gérer cette playlist et son partage.' });
      }
      const update = {};
      if (req.body.visibility !== undefined) update.visibility = req.body.visibility;
      if (req.body.collaborative !== undefined) update.collaborative = req.body.collaborative;
      if ((update.visibility ?? row.visibility ?? 'private') === 'private') {
        if (req.body.collaborative === true) return res.status(400).json({ message: 'Partagez la playlist avec vos amis avant de la rendre collaborative.' });
        update.collaborative = false;
      }
      if (req.body.name !== undefined) update.name = req.body.name.trim();
      if (req.body.trackIds !== undefined) {
        const ids = req.body.trackIds.map(id => id.toLowerCase());
        const visible = await trackAccess.viewableTracks(req.auth.sub, ids);
        if (visible.size !== ids.length) return res.status(404).json({ message: 'Un morceau est absent ou inaccessible. Actualisez la playlist.' });
        // Preserve references hidden from this editor; changing an order cannot erase somebody else's private tracks.
        const existing = await trackAccess.viewableTracks(req.auth.sub, row.trackIds);
        const hidden = row.trackIds.map(String).filter(id => !existing.has(id) && !ids.includes(id));
        update.trackIds = [...ids, ...hidden];
        if (update.trackIds.length > 200) return res.status(400).json({ message: '200 morceaux maximum, y compris les morceaux masqués.' });
      }
      const saved = await Playlist.findOneAndUpdate({ ...filter, version: req.body.version },
        { $set: update, $inc: { version: 1 } }, { new: true, runValidators: true }).lean();
      if (!saved) return res.status(409).json({ message: 'Cette playlist a changé. Actualisez-la avant de réessayer.' });
      res.json(await present(saved, req.auth.sub));
    } catch (error) { next(error); }
  });
  router.post('/:id/tracks', (req, res, next) => {
    if (typeof req.body?.trackId !== 'string' || !isObjectIdOrHexString(req.body.trackId)) return res.status(400).json({ message: 'Morceau invalide.' });
    next();
  }, async (req, res, next) => {
    try {
      const filter = { _id: req.params.id };
      const row = await Playlist.findOne(filter).lean();
      if (!await canView(row, req.auth.sub)) return res.status(404).json({ message: 'Playlist introuvable.' });
      if (!playlistPermissions(row, req.auth.sub).canEdit) return res.status(403).json({ message: 'Cette playlist est en lecture seule.' });
      const track = await trackAccess.findViewableTrack(req.auth.sub, req.body.trackId);
      if (!track) return res.status(404).json({ message: 'Morceau introuvable.' });
      // Prune deleted references when adding, without changing the order of surviving tracks.
      const remaining = await Track.find({ _id: { $in: row.trackIds } }).select('_id').lean();
      const existing = new Set(remaining.map(item => String(item._id)));
      const ids = row.trackIds.map(String).filter(id => existing.has(id));
      if (ids.includes(track.track.id)) return res.json(await present(row, req.auth.sub));
      if (ids.length >= 200) return res.status(400).json({ message: 'Cette playlist contient déjà 200 morceaux.' });
      const saved = await Playlist.findOneAndUpdate({ ...filter, version: row.version },
        { $set: { trackIds: [...ids, track.track.id] }, $inc: { version: 1 } }, { new: true, runValidators: true }).lean();
      if (!saved) return res.status(409).json({ message: 'La playlist a changé. Réessayez l’ajout.' });
      res.json(await present(saved, req.auth.sub));
    } catch (error) { next(error); }
  });
  router.delete('/:id', async (req, res, next) => {
    try {
      const row = await Playlist.findOneAndDelete({ _id: req.params.id, ownerId: req.auth.sub });
      if (!await canView(row, req.auth.sub)) return res.status(404).json({ message: 'Playlist introuvable.' });
      res.sendStatus(204);
    } catch (error) { next(error); }
  });
  return router;
}
