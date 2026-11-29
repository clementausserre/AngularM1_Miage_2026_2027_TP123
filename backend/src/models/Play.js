import mongoose from 'mongoose';

export const MAX_PLAY_DURATION_SECONDS = 24 * 60 * 60;

/*
 * Une écoute comptabilisée : enregistrée par le lecteur après 30 secondes
 * réellement écoutées (ou presque tout un morceau plus court). `trackOwnerId`
 * est conservé pour les futures tendances entre amis.
 */
const schema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  trackId: { type: mongoose.Schema.Types.ObjectId, ref: 'Track', required: true },
  trackOwnerId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  // Durée du morceau déclarée par le lecteur, utilisée pour le temps d'écoute cumulé.
  durationSeconds: { type: Number, min: 0, max: MAX_PLAY_DURATION_SECONDS, default: 0 },
}, { timestamps: { createdAt: true, updatedAt: false } });

// Statistiques d'un utilisateur sur une période, et anti-doublon par morceau.
schema.index({ userId: 1, createdAt: -1 });
schema.index({ userId: 1, trackId: 1, createdAt: -1 });

export const Play = mongoose.model('Play', schema);
