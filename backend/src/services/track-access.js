import { isObjectIdOrHexString } from 'mongoose';
import { Track, publicTrack } from '../models/Track.js';

/**
 * Point de contrôle UNIQUE de l'accès en lecture aux pistes pour les fonctionnalités
 * sociales (likes, commentaires...). Toutes les routes concernées passent par ici.
 *
 * Règle actuelle : une piste n'est visible que par son propriétaire.
 * À étendre avec la visibilité des pistes (privé / amis / public) : il suffit de
 * modifier `viewableTracks`, les routes et leurs notifications suivront.
 */
export const trackAccess = {
  /** Pistes visibles par `viewerId` parmi `trackIds` : Map id → { track (format public), ownerId }. */
  async viewableTracks(viewerId, trackIds) {
    const ids = [...new Set(trackIds.map(String))].filter(id => isObjectIdOrHexString(id));
    if (!ids.length) return new Map();
    const rows = await Track.find({ _id: { $in: ids }, ownerId: viewerId })
      .select('-storedName -cover.storedName').lean();
    return new Map(rows.map(row => [String(row._id), { track: publicTrack(row), ownerId: String(row.ownerId) }]));
  },

  /** La piste si `viewerId` peut la voir, sinon null (absente et interdite sont indistinguables). */
  async findViewableTrack(viewerId, trackId) {
    return (await this.viewableTracks(viewerId, [trackId])).get(String(trackId)) ?? null;
  },
};
