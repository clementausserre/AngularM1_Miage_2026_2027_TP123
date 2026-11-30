import { Track, publicTrack } from '../models/Track.js';

export const MAX_POSITION = 86400;
export const emptyPlayback = (now = new Date()) => ({ trackId: null, playing: false, positionSeconds: 0, updatedAt: now });

// Only the host's explicitly shared tracks can be broadcast inside this room.
export async function jamTracks(jam) {
  if (!jam.queueTrackIds?.length) return [];
  const tracks = await Track.find({ _id: { $in: jam.queueTrackIds }, ownerId: jam.hostId, visibility: 'friends' })
    .select('-storedName -cover.storedName').lean();
  const byId = new Map(tracks.map(track => [String(track._id), publicTrack(track)]));
  return jam.queueTrackIds.map(id => byId.get(String(id))).filter(Boolean);
}

export function positionAt(playback, now = new Date()) {
  const elapsed = playback.playing ? Math.max(0, (now.getTime() - new Date(playback.updatedAt).getTime()) / 1000) : 0;
  return Math.min(MAX_POSITION, playback.positionSeconds + elapsed);
}

export function transitionPlayback(jam, tracks, command, now = new Date()) {
  const current = jam.playback ?? emptyPlayback(now);
  const ids = tracks.map(track => track.id);
  const active = ids.includes(String(current.trackId));
  const state = active ? { ...current, trackId: String(current.trackId), positionSeconds: positionAt(current, now), updatedAt: now } : emptyPlayback(now);
  switch (command.action) {
    case 'select':
      if (!ids.includes(command.trackId)) return null;
      return { trackId: command.trackId, playing: false, positionSeconds: 0, updatedAt: now };
    case 'next': {
      const next = ids[active ? ids.indexOf(String(current.trackId)) + 1 : 0];
      return next ? { trackId: next, playing: current.playing, positionSeconds: 0, updatedAt: now } : emptyPlayback(now);
    }
    case 'play':
      if (!state.trackId) state.trackId = ids[0] ?? null;
      return state.trackId ? { ...state, playing: true } : null;
    case 'pause': return { ...state, playing: false };
    case 'seek': return state.trackId ? { ...state, positionSeconds: command.positionSeconds } : null;
    default: return null;
  }
}

export async function publicJamPlayback(jam) {
  const queue = await jamTracks(jam);
  const playback = jam.playback && queue.some(track => track.id === String(jam.playback.trackId))
    ? { ...jam.playback, trackId: String(jam.playback.trackId) } : emptyPlayback();
  return { version: jam.version, queue, playback, serverTime: new Date().toISOString() };
}
