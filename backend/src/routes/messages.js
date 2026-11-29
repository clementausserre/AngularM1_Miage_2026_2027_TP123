import { Router } from 'express';
import { isObjectIdOrHexString } from 'mongoose';
import { Conversation } from '../models/Conversation.js';
import { Message, MESSAGE_MAX_LENGTH } from '../models/Message.js';
import { User } from '../models/User.js';
import { Friendship, friendPair } from '../models/Friendship.js';

const PAGE_SIZE = 12;
const HISTORY_SIZE = 30;
const POLL_SIZE = 100;
const PREVIEW_LENGTH = 80;

/** Retourne le texte nettoyé d'un message, ou null s'il est absent, vide ou trop long. */
export function normalizeBody(raw) {
  if (typeof raw !== 'string') return null;
  const body = raw.trim();
  return body && body.length <= MESSAGE_MAX_LENGTH ? body : null;
}

/** Aperçu d'une ligne affiché dans la liste des conversations. */
export function preview(body) {
  const flat = body.replace(/\s+/g, ' ').trim();
  return flat.length <= PREVIEW_LENGTH ? flat : `${flat.slice(0, PREVIEW_LENGTH - 1)}…`;
}

/** Une conversation est non lue si le dernier message vient de l'autre et suit la dernière lecture. */
export function isUnread(conversation, me) {
  const { lastMessageAt, lastSenderId, readAt } = conversation;
  if (!lastMessageAt || !lastSenderId || String(lastSenderId) === me) return false;
  const read = readAt instanceof Map ? readAt.get(me) : readAt?.[me];
  return !read || new Date(lastMessageAt) > new Date(read);
}

const areFriends = async (a, b) =>
  Boolean(await Friendship.findOne({ pair: friendPair(a, b), status: 'accepted' }).lean());

const otherParticipant = (conversation, me) =>
  conversation.participantIds.map(String).find(id => id !== me) ?? me;

async function publicConversations(rows, me) {
  const others = rows.map(row => otherParticipant(row, me));
  const users = await User.find({ _id: { $in: others } }).select('name').lean();
  const names = new Map(users.map(user => [String(user._id), user.name]));
  return rows.map((row, index) => ({
    id: String(row._id),
    user: { id: others[index], name: names.get(others[index]) ?? 'Compte supprimé' },
    lastMessageAt: row.lastMessageAt ?? null,
    lastPreview: row.lastPreview ?? '',
    lastFromMe: row.lastSenderId ? String(row.lastSenderId) === me : false,
    unread: isUnread(row, me),
  }));
}

const publicMessage = (row, me) => ({
  id: String(row._id), senderId: String(row.senderId), mine: String(row.senderId) === me,
  body: row.body, createdAt: row.createdAt,
});

export function messagesRouter(auth) {
  const router = Router();
  router.use(auth);
  router.use((_req, res, next) => { res.set('Cache-Control', 'private, no-store'); next(); });

  const findMine = (id, me) => Conversation.findOne({ _id: id, participantIds: me }).lean();

  /** Conversations ayant au moins un message, de la plus récente à la plus ancienne. */
  router.get('/', async (req, res, next) => {
    const page = Number(req.query.page ?? 1);
    if (!Number.isSafeInteger(page) || page < 1 || page > 100000) {
      return res.status(400).json({ message: 'Pagination invalide.' });
    }
    const filter = { participantIds: req.auth.sub, lastMessageAt: { $ne: null } };
    try {
      const [rows, total] = await Promise.all([
        Conversation.find(filter).sort({ lastMessageAt: -1, _id: -1 })
          .skip((page - 1) * PAGE_SIZE).limit(PAGE_SIZE).lean(),
        Conversation.countDocuments(filter),
      ]);
      res.json({ items: await publicConversations(rows, req.auth.sub), page, limit: PAGE_SIZE, total,
        pages: Math.max(1, Math.ceil(total / PAGE_SIZE)) });
    } catch (error) {
      console.error('[messages] Lecture des conversations impossible', { name: error.name });
      next(error);
    }
  });

  /** Nombre de conversations non lues, utilisé par la pastille de navigation. */
  router.get('/summary', async (req, res, next) => {
    const me = req.auth.sub;
    try {
      // Le nombre de conversations est borné par le nombre d'amis : le filtrage final reste côté serveur.
      const rows = await Conversation.find({ participantIds: me, lastSenderId: { $nin: [null, me] } })
        .select('lastMessageAt lastSenderId readAt').lean();
      res.json({ unread: rows.filter(row => isUnread(row, me)).length });
    } catch (error) {
      console.error('[messages] Résumé des non-lus impossible', { name: error.name });
      next(error);
    }
  });

  /** Ouvre (ou retrouve) la conversation avec un ami accepté. */
  router.post('/', async (req, res, next) => {
    const raw = req.body?.userId;
    const me = req.auth.sub;
    if (typeof raw !== 'string' || !isObjectIdOrHexString(raw) || raw.toLowerCase() === me) {
      return res.status(400).json({ message: 'Choisissez un ami.' });
    }
    const userId = raw.toLowerCase();
    const pair = friendPair(me, userId);
    try {
      if (!(await areFriends(me, userId)) || !(await User.exists({ _id: userId }))) {
        console.warn(`[messages] Ouverture refusée : ${userId} n'est pas un ami de ${me}`);
        return res.status(404).json({ message: 'Cet ami n’est plus disponible.' });
      }
      let row;
      try {
        row = await Conversation.findOneAndUpdate({ pair },
          { $setOnInsert: { pair, participantIds: pair.split(':') } },
          { upsert: true, returnDocument: 'after', runValidators: true, setDefaultsOnInsert: true }).lean();
      } catch (error) {
        if (error.code !== 11000) throw error;
        // Les deux amis ont ouvert la conversation en même temps : on réutilise celle qui a gagné.
        row = await Conversation.findOne({ pair }).lean();
      }
      console.info(`[messages] Conversation ${row._id} ouverte par ${me}`);
      res.json((await publicConversations([row], me))[0]);
    } catch (error) {
      console.error('[messages] Ouverture de conversation impossible', { name: error.name });
      next(error);
    }
  });

  router.param('id', (_req, res, next, id) => {
    if (!isObjectIdOrHexString(id)) return res.status(404).json({ message: 'Conversation introuvable.' });
    next();
  });

  router.get('/:id', async (req, res, next) => {
    try {
      const row = await findMine(req.params.id, req.auth.sub);
      if (!row) return res.status(404).json({ message: 'Conversation introuvable.' });
      res.json((await publicConversations([row], req.auth.sub))[0]);
    } catch (error) {
      console.error('[messages] Lecture de conversation impossible', { name: error.name });
      next(error);
    }
  });

  /**
   * Historique par curseur. Sans curseur : les 30 derniers messages.
   * `before=<id>` : messages plus anciens ; `after=<id>` : nouveaux messages (polling).
   * Les éléments sont toujours renvoyés dans l'ordre chronologique.
   */
  router.get('/:id/messages', async (req, res, next) => {
    const { before, after } = req.query;
    const invalid = cursor => cursor !== undefined && (typeof cursor !== 'string' || !isObjectIdOrHexString(cursor));
    if (invalid(before) || invalid(after) || (before && after)) {
      return res.status(400).json({ message: 'Curseur invalide.' });
    }
    const me = req.auth.sub;
    try {
      const conversation = await findMine(req.params.id, me);
      if (!conversation) return res.status(404).json({ message: 'Conversation introuvable.' });
      const filter = { conversationId: conversation._id };
      if (before) filter._id = { $lt: before };
      if (after) filter._id = { $gt: after };
      const size = after ? POLL_SIZE : HISTORY_SIZE;
      const rows = await Message.find(filter).sort({ _id: after ? 1 : -1 }).limit(size + 1).lean();
      const items = rows.slice(0, size);
      if (!after) items.reverse();
      res.json({ items: items.map(row => publicMessage(row, me)), hasMore: rows.length > size });
    } catch (error) {
      console.error('[messages] Lecture des messages impossible', { name: error.name });
      next(error);
    }
  });

  router.post('/:id/messages', async (req, res, next) => {
    const body = normalizeBody(req.body?.body);
    if (!body) {
      return res.status(400).json({ message: `Le message doit contenir entre 1 et ${MESSAGE_MAX_LENGTH} caractères.` });
    }
    const me = req.auth.sub;
    try {
      const conversation = await findMine(req.params.id, me);
      if (!conversation) return res.status(404).json({ message: 'Conversation introuvable.' });
      if (!(await areFriends(me, otherParticipant(conversation, me)))) {
        return res.status(409).json({ message: 'Vous n’êtes plus amis : cette conversation est en lecture seule.' });
      }
      const message = await Message.create({ conversationId: conversation._id, senderId: me, body });
      // Le résumé n'avance que vers un message plus récent : un envoi concurrent plus lent ne masque pas le dernier.
      await Conversation.updateOne(
        { _id: conversation._id, $or: [{ lastMessageAt: null }, { lastMessageAt: { $lte: message.createdAt } }] },
        { $set: { lastMessageAt: message.createdAt, lastSenderId: me, lastPreview: preview(body),
          [`readAt.${me}`]: message.createdAt } });
      // Le contenu du message n'est jamais journalisé.
      console.info(`[messages] Message ${message.id} envoyé dans ${conversation._id}`);
      res.status(201).json(publicMessage(message, me));
    } catch (error) {
      console.error('[messages] Envoi impossible', { name: error.name });
      next(error);
    }
  });

  router.put('/:id/read', async (req, res, next) => {
    const me = req.auth.sub;
    try {
      const result = await Conversation.updateOne({ _id: req.params.id, participantIds: me },
        { $set: { [`readAt.${me}`]: new Date() } });
      if (!result.matchedCount) return res.status(404).json({ message: 'Conversation introuvable.' });
      res.sendStatus(204);
    } catch (error) {
      console.error('[messages] Marquage comme lu impossible', { name: error.name });
      next(error);
    }
  });

  return router;
}
