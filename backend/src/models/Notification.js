import mongoose from 'mongoose';

/** Types d'événements notifiés. Les likes et commentaires s'ajouteront ici. */
export const NOTIFICATION_TYPES = ['friend_request', 'friend_accepted', 'jam_invitation'];
export const NOTIFICATION_TTL_DAYS = 90;

const schema = new mongoose.Schema({
  recipientId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  actorId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  type: { type: String, enum: NOTIFICATION_TYPES, required: true },
  // Objet concerné (relation d'amitié, jam...) : sert uniquement à construire le lien côté client.
  targetId: { type: mongoose.Schema.Types.ObjectId, default: null },
  readAt: { type: Date, default: null },
}, { timestamps: true });

schema.pre('validate', function () {
  if (this.recipientId && String(this.recipientId) === String(this.actorId)) {
    this.invalidate('recipientId', 'Une personne ne se notifie pas elle-même.');
  }
});

// Liste paginée et compteur des non-lues d'un destinataire.
schema.index({ recipientId: 1, createdAt: -1, _id: -1 });
schema.index({ recipientId: 1, readAt: 1 });
// MongoDB supprime automatiquement les notifications de plus de 90 jours.
schema.index({ createdAt: 1 }, { expireAfterSeconds: NOTIFICATION_TTL_DAYS * 24 * 60 * 60 });

export const Notification = mongoose.model('Notification', schema);
