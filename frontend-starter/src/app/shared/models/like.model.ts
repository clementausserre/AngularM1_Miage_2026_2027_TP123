import { Track } from './track.model';

/** Nombre de likes d'un morceau et état pour l'utilisateur connecté. */
export interface LikeState {
  trackId: string;
  likes: number;
  liked: boolean;
}

/** Élément de la liste « Titres likés ». */
export interface LikedTrack {
  track: Track;
  likedAt: string;
}

export const LIKE_SUMMARY_MAX = 50;
