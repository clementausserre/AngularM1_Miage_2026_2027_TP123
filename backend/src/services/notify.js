import { Notification } from '../models/Notification.js';

/**
 * Crée une notification pour `recipient` suite à une action de `actor`.
 * Une notification est un effet secondaire : son échec est journalisé mais ne
 * doit jamais faire échouer l'action principale (demande d'ami, invitation...).
 * Retourne la notification créée, ou null si rien n'a été créé.
 */
export async function notify({ recipient, actor, type, target = null }) {
  if (!recipient || !actor || String(recipient) === String(actor)) return null;
  try {
    const notification = await Notification.create({ recipientId: recipient, actorId: actor, type, targetId: target });
    console.info(`[notifications] ${type} créée pour ${recipient}`);
    return notification;
  } catch (error) {
    console.error('[notifications] Création impossible', { type, name: error?.name });
    return null;
  }
}
