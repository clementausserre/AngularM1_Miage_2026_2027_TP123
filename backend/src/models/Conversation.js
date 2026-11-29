import mongoose from 'mongoose';

const userId = { type: mongoose.Schema.Types.ObjectId, ref: 'User' };

/*
 * Une conversation privée relie exactement deux amis. `pair` (identifiants triés,
 * comme pour Friendship) garantit une seule conversation par paire, même si les
 * deux personnes l'ouvrent en même temps. Le dernier message est résumé ici pour
 * lister les conversations et compter les non-lus sans parcourir les messages.
 */
const schema = new mongoose.Schema({
  pair: { type: String, required: true, unique: true },
  participantIds: {
    type: [userId],
    validate: {
      validator: ids => ids.length === 2 && String(ids[0]) !== String(ids[1]),
      message: 'Une conversation relie exactement deux personnes distinctes.',
    },
  },
  lastMessageAt: { type: Date, default: null },
  lastSenderId: { ...userId, default: null },
  lastPreview: { type: String, default: '', maxlength: 80 },
  // Date de dernière lecture par participant (clé = identifiant utilisateur).
  readAt: { type: Map, of: Date, default: {} },
}, { timestamps: true });

schema.index({ participantIds: 1, lastMessageAt: -1, _id: -1 });

export const Conversation = mongoose.model('Conversation', schema);
