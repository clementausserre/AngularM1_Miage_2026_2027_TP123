import { Router } from 'express';
import { isObjectIdOrHexString } from 'mongoose';
import { Notification } from '../models/Notification.js';
import { User } from '../models/User.js';

const PAGE_SIZE = 20;

async function publicNotifications(rows) {
  const actorIds = [...new Set(rows.map(row => String(row.actorId)))];
  const users = await User.find({ _id: { $in: actorIds } }).select('name').lean();
  const names = new Map(users.map(user => [String(user._id), user.name]));
  return rows.map(row => ({
    id: String(row._id),
    type: row.type,
    actor: { id: String(row.actorId), name: names.get(String(row.actorId)) ?? 'Compte supprimé' },
    targetId: row.targetId ? String(row.targetId) : null,
    createdAt: row.createdAt,
    read: Boolean(row.readAt),
  }));
}

export function notificationsRouter(auth) {
  const router = Router();
  router.use(auth);
  router.use((_req, res, next) => { res.set('Cache-Control', 'private, no-store'); next(); });

  /** Notifications du compte connecté, des plus récentes aux plus anciennes. */
  router.get('/', async (req, res, next) => {
    const page = Number(req.query.page ?? 1);
    if (!Number.isSafeInteger(page) || page < 1 || page > 100000) {
      return res.status(400).json({ message: 'Pagination invalide.' });
    }
    const filter = { recipientId: req.auth.sub };
    try {
      const [rows, total] = await Promise.all([
        Notification.find(filter).sort({ createdAt: -1, _id: -1 }).skip((page - 1) * PAGE_SIZE).limit(PAGE_SIZE).lean(),
        Notification.countDocuments(filter),
      ]);
      res.json({ items: await publicNotifications(rows), page, limit: PAGE_SIZE, total,
        pages: Math.max(1, Math.ceil(total / PAGE_SIZE)) });
    } catch (error) {
      console.error('[notifications] Lecture impossible', { name: error.name });
      next(error);
    }
  });

  router.get('/summary', async (req, res, next) => {
    try {
      res.json({ unread: await Notification.countDocuments({ recipientId: req.auth.sub, readAt: null }) });
    } catch (error) {
      console.error('[notifications] Compteur indisponible', { name: error.name });
      next(error);
    }
  });

  router.put('/read-all', async (req, res, next) => {
    try {
      const result = await Notification.updateMany({ recipientId: req.auth.sub, readAt: null }, { $set: { readAt: new Date() } });
      console.info(`[notifications] ${result.modifiedCount} notification(s) marquée(s) comme lue(s) pour ${req.auth.sub}`);
      res.sendStatus(204);
    } catch (error) {
      console.error('[notifications] Marquage global impossible', { name: error.name });
      next(error);
    }
  });

  router.param('id', (_req, res, next, id) => {
    if (!isObjectIdOrHexString(id)) return res.status(404).json({ message: 'Notification introuvable.' });
    next();
  });

  /** Marque une notification comme lue ; la date de première lecture est conservée. */
  router.put('/:id/read', async (req, res, next) => {
    const filter = { _id: req.params.id, recipientId: req.auth.sub };
    try {
      const result = await Notification.updateOne({ ...filter, readAt: null }, { $set: { readAt: new Date() } });
      if (!result.matchedCount && !(await Notification.exists(filter))) {
        return res.status(404).json({ message: 'Notification introuvable.' });
      }
      res.sendStatus(204);
    } catch (error) {
      console.error('[notifications] Marquage impossible', { name: error.name });
      next(error);
    }
  });

  return router;
}
