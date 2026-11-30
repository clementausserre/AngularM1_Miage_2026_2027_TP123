import { isObjectIdOrHexString } from 'mongoose';
import { Track, publicTrack } from '../models/Track.js';

import { friendsFilter } from './sharing-access.js';

export const trackAccess = {
  /** Pistes visibles par `viewerId` parmi `trackIds` : Map id → { track (format public), ownerId }. */
  async viewableTracks(viewerId, trackIds) {
    const ids = [...new Set(trackIds.map(id => String(id).toLowerCase()))].filter(id => isObjectIdOrHexString(id));
    if (!ids.length) return new Map();
    const rows = await Track.find({ _id: { $in: ids } })
      .select('-storedName -cover.storedName').lean();
    const needsFriends = rows.some(row => String(row.ownerId) !== String(viewerId) && row.visibility === 'friends');
    const friends = new Set(needsFriends ? (await friendsFilter(viewerId)).ownerId.$in.map(String) : []);
    const visible = rows.filter(row => String(row.ownerId) === String(viewerId)
      || (row.visibility === 'friends' && friends.has(String(row.ownerId))));
    return new Map(visible.map(row => [String(row._id), { track: publicTrack(row), ownerId: String(row.ownerId) }]));
  },

  /** La piste si `viewerId` peut la voir, sinon null (absente et interdite sont indistinguables). */
  async findViewableTrack(viewerId, trackId) {
    return (await this.viewableTracks(viewerId, [trackId])).get(String(trackId).toLowerCase()) ?? null;
  },
};
