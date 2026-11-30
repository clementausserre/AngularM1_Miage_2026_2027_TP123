import path from 'node:path';
import { isObjectIdOrHexString } from 'mongoose';
import { Jam } from '../models/Jam.js';
import { Track } from '../models/Track.js';
import { UPLOADS, COVERS } from '../middleware/track-upload.js';
import { emptyPlayback, jamTracks, publicJamPlayback, transitionPlayback, MAX_POSITION } from '../services/jam-playback.js';

const validVersion = version => Number.isSafeInteger(version) && version >= 0;
const validIds = ids => Array.isArray(ids) && ids.length <= 100
  && ids.every(id => typeof id === 'string' && isObjectIdOrHexString(id))
  && new Set(ids.map(id => id.toLowerCase())).size === ids.length;

async function host(req, res, next) {
  try {
    const jam = await Jam.findOne({ _id: req.params.id, active: true, hostId: req.auth.sub }).lean();
    if (!jam) return res.status(404).json({ message: 'Jam indisponible ou vous n’en êtes pas l’hôte.' });
    if (jam.version !== req.body.version) return res.status(409).json({ message: 'La jam a changé. Actualisez puis réessayez.' });
    req.jam = jam;
    next();
  } catch (error) { next(error); }
}

async function commit(req, res, changes) {
  const saved = await Jam.findOneAndUpdate({ _id: req.jam._id, active: true, hostId: req.auth.sub, version: req.body.version },
    { $set: changes, $inc: { version: 1 } }, { new: true, runValidators: true });
  if (!saved) return res.status(409).json({ message: 'La jam a changé. Actualisez puis réessayez.' });
  res.json(await publicJamPlayback(saved.toObject ? saved.toObject() : saved));
}

export function registerJamPlaybackRoutes(router) {
  router.put('/:id/queue', (req, res, next) => {
    if (!validVersion(req.body?.version) || !validIds(req.body?.trackIds)) {
      return res.status(400).json({ message: 'Version ou file invalide : 100 morceaux maximum, sans doublon.' });
    }
    next();
  }, host, async (req, res, next) => {
    try {
      const ids = req.body.trackIds.map(id => id.toLowerCase());
      const tracks = await jamTracks({ ...req.jam, queueTrackIds: ids });
      if (tracks.length !== ids.length) return res.status(404).json({ message: 'Choisissez vos propres morceaux partagés avec vos amis.' });
      const keepCurrent = ids.includes(String(req.jam.playback?.trackId));
      await commit(req, res, { queueTrackIds: ids, ...(!keepCurrent ? { playback: emptyPlayback() } : {}) });
    } catch (error) { next(error); }
  });

  router.put('/:id/playback', (req, res, next) => {
    const body = req.body;
    if (!validVersion(body?.version) || !['select', 'play', 'pause', 'seek', 'next'].includes(body?.action)
      || (body.action === 'select' && (typeof body.trackId !== 'string' || !isObjectIdOrHexString(body.trackId)))
      || (body.action === 'seek' && (typeof body.positionSeconds !== 'number' || !Number.isFinite(body.positionSeconds)
        || body.positionSeconds < 0 || body.positionSeconds > MAX_POSITION))) {
      return res.status(400).json({ message: 'Commande de lecture invalide.' });
    }
    next();
  }, host, async (req, res, next) => {
    try {
      const command = { ...req.body, trackId: req.body.action === 'select' ? req.body.trackId.toLowerCase() : undefined };
      const playback = transitionPlayback(req.jam, await jamTracks(req.jam), command);
      if (!playback) return res.status(404).json({ message: 'Aucun morceau disponible pour cette commande.' });
      await commit(req, res, { playback });
    } catch (error) { next(error); }
  });

  for (const kind of ['audio', 'cover']) router.get(`/:id/tracks/:trackId/${kind}`, async (req, res, next) => {
    if (!isObjectIdOrHexString(req.params.trackId)) return res.status(404).json({ message: 'Morceau indisponible.' });
    try {
      const jam = await Jam.findOne({ _id: req.params.id, active: true, participantIds: req.auth.sub }).lean();
      if (!jam || !jam.queueTrackIds?.some(id => String(id) === req.params.trackId.toLowerCase())) {
        return res.status(404).json({ message: 'Morceau indisponible.' });
      }
      const track = await Track.findOne({ _id: req.params.trackId, ownerId: jam.hostId, visibility: 'friends' })
        .select('+storedName +cover.storedName').lean();
      if (!track || (kind === 'cover' && !track.cover)) return res.status(404).json({ message: 'Morceau ou couverture indisponible.' });
      res.set('X-Content-Type-Options', 'nosniff');
      res.type(kind === 'audio' ? track.mimeType : track.cover.mimeType);
      res.sendFile(path.join(kind === 'audio' ? UPLOADS : COVERS, kind === 'audio' ? track.storedName : track.cover.storedName), error => {
        if (error && !res.headersSent) next(error);
        else if (error) console.error('[jams] Transfert interrompu', { code: error.code });
      });
    } catch (error) { next(error); }
  });
}
