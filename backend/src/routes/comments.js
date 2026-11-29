import { Router } from 'express';
import { isObjectIdOrHexString } from 'mongoose';
import { Comment, COMMENT_MAX_LENGTH, MAX_TIMESTAMP_SECONDS } from '../models/Comment.js';
import { User } from '../models/User.js';
import { trackAccess } from '../services/track-access.js';
import { notify } from '../services/notify.js';

export const COMMENTS_LIMIT = 200;

/** Texte nettoyé (1 à 500 caractères), sinon null. */
export function normalizeComment(raw) {
  if (typeof raw !== 'string') return null;
  const body = raw.trim();
  return body && body.length <= COMMENT_MAX_LENGTH ? body : null;
}

/** Instant du commentaire : absent/null → null ; nombre de 0 à 86400 → arrondi au dixième ; sinon undefined (invalide). */
export function normalizeTimestamp(raw) {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw < 0 || raw > MAX_TIMESTAMP_SECONDS) return undefined;
  return Math.round(raw * 10) / 10;
}

/** Ordre de lecture : d'abord les commentaires généraux, puis par instant, puis par date. */
export function compareComments(a, b) {
  const ta = a.timestampSeconds ?? -1, tb = b.timestampSeconds ?? -1;
  return ta - tb || new Date(a.createdAt) - new Date(b.createdAt) || String(a._id).localeCompare(String(b._id));
}

const noStore = (_req, res, next) => { res.set('Cache-Control', 'private, no-store'); next(); };

async function publicComments(rows, me) {
  const authorIds = [...new Set(rows.map(row => String(row.authorId)))];
  const users = authorIds.length ? await User.find({ _id: { $in: authorIds } }).select('name').lean() : [];
  const names = new Map(users.map(user => [String(user._id), user.name]));
  return rows.map(row => ({
    id: String(row._id),
    author: { id: String(row.authorId), name: names.get(String(row.authorId)) ?? 'Compte supprimé' },
    body: row.body,
    timestampSeconds: row.timestampSeconds ?? null,
    createdAt: row.createdAt,
    mine: String(row.authorId) === me,
    // L'auteur peut retirer son commentaire ; le propriétaire du morceau peut modérer ceux de son morceau.
    canDelete: String(row.authorId) === me || String(row.trackOwnerId) === me,
  }));
}

/** Routes montées sous /api, chacune protégée par l'authentification. */
export function commentsRouter(auth) {
  const router = Router();

  router.get('/tracks/:id/comments', auth, noStore, async (req, res, next) => {
    const me = req.auth.sub, trackId = String(req.params.id).toLowerCase();
    try {
      if (!(await trackAccess.findViewableTrack(me, trackId))) return res.status(404).json({ message: 'Piste inconnue' });
      const [rows, total] = await Promise.all([
        Comment.find({ trackId }).sort({ timestampSeconds: 1, createdAt: 1, _id: 1 }).limit(COMMENTS_LIMIT).lean(),
        Comment.countDocuments({ trackId }),
      ]);
      // MongoDB place déjà les null en premier en tri croissant ; le tri JS garantit le même ordre partout.
      res.json({ items: await publicComments(rows.sort(compareComments), me), total, truncated: total > rows.length });
    } catch (error) {
      console.error('[comments] Lecture impossible', { name: error.name });
      next(error);
    }
  });

  router.post('/tracks/:id/comments', auth, noStore, async (req, res, next) => {
    const body = normalizeComment(req.body?.body);
    if (!body) return res.status(400).json({ message: `Le commentaire doit contenir entre 1 et ${COMMENT_MAX_LENGTH} caractères.` });
    const timestampSeconds = normalizeTimestamp(req.body?.timestampSeconds);
    if (timestampSeconds === undefined) return res.status(400).json({ message: 'Instant du commentaire invalide.' });
    const me = req.auth.sub, trackId = String(req.params.id).toLowerCase();
    try {
      const viewable = await trackAccess.findViewableTrack(me, trackId);
      if (!viewable) return res.status(404).json({ message: 'Piste inconnue' });
      const comment = await Comment.create({ trackId, trackOwnerId: viewable.ownerId, authorId: me, body, timestampSeconds });
      // Le contenu du commentaire n'est jamais journalisé.
      console.info(`[comments] Commentaire ${comment.id} ajouté sur ${trackId}`);
      await notify({ recipient: viewable.ownerId, actor: me, type: 'comment', target: trackId });
      res.status(201).json((await publicComments([comment.toObject()], me))[0]);
    } catch (error) {
      console.error('[comments] Ajout impossible', { name: error.name });
      next(error);
    }
  });

  router.delete('/comments/:id', auth, noStore, async (req, res, next) => {
    const me = req.auth.sub;
    if (!isObjectIdOrHexString(req.params.id)) return res.status(404).json({ message: 'Commentaire introuvable.' });
    try {
      const comment = await Comment.findOne({ _id: req.params.id, $or: [{ authorId: me }, { trackOwnerId: me }] }).lean();
      // L'auteur doit encore voir le morceau ; le propriétaire le voit toujours.
      if (!comment || !(await trackAccess.findViewableTrack(me, comment.trackId))) {
        return res.status(404).json({ message: 'Commentaire introuvable.' });
      }
      await Comment.deleteOne({ _id: comment._id });
      console.info(`[comments] Commentaire ${comment._id} supprimé par ${me}`);
      res.sendStatus(204);
    } catch (error) {
      console.error('[comments] Suppression impossible', { name: error.name });
      next(error);
    }
  });

  return router;
}
