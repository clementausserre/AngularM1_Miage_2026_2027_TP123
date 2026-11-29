import mongoose from 'mongoose';

const schema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  trackId: { type: mongoose.Schema.Types.ObjectId, ref: 'Track', required: true },
  // Propriétaire du morceau au moment du like : destinataire de la notification.
  trackOwnerId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
}, { timestamps: { createdAt: true, updatedAt: false } });

// Un seul like par personne et par morceau, même en cas de double clic simultané.
schema.index({ userId: 1, trackId: 1 }, { unique: true });
// Compteur de likes d'un morceau et nettoyage à sa suppression.
schema.index({ trackId: 1 });
// Liste « Titres likés » d'un utilisateur.
schema.index({ userId: 1, createdAt: -1, _id: -1 });

export const Like = mongoose.model('Like', schema);
