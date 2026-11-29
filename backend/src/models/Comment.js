import mongoose from 'mongoose';

export const COMMENT_MAX_LENGTH = 500;
export const MAX_TIMESTAMP_SECONDS = 24 * 60 * 60;

/*
 * Commentaire sur un morceau, éventuellement rattaché à un instant précis
 * (`timestampSeconds`, à la manière de SoundCloud). Sans instant, il porte sur
 * le morceau entier.
 */
const schema = new mongoose.Schema({
  trackId: { type: mongoose.Schema.Types.ObjectId, ref: 'Track', required: true },
  // Propriétaire du morceau : destinataire de la notification et modérateur de ses commentaires.
  trackOwnerId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  authorId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  body: { type: String, required: true, trim: true, minlength: 1, maxlength: COMMENT_MAX_LENGTH },
  timestampSeconds: { type: Number, min: 0, max: MAX_TIMESTAMP_SECONDS, default: null },
}, { timestamps: { createdAt: true, updatedAt: false } });

// Fil des commentaires d'un morceau dans l'ordre de la lecture, et nettoyage à sa suppression.
schema.index({ trackId: 1, timestampSeconds: 1, createdAt: 1 });

export const Comment = mongoose.model('Comment', schema);
