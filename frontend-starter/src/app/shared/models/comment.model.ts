import { FriendPerson } from './friend.model';

/** Commentaire d'un morceau, éventuellement rattaché à un instant de la lecture. */
export interface TrackComment {
  id: string;
  author: FriendPerson;
  body: string;
  /** Instant commenté en secondes, ou null pour un commentaire sur tout le morceau. */
  timestampSeconds: number | null;
  createdAt: string;
  mine: boolean;
  canDelete: boolean;
}

export interface CommentList {
  items: TrackComment[];
  total: number;
  truncated: boolean;
}

export const COMMENT_MAX_LENGTH = 500;

/** « 0:07 », « 1:32 », « 1:02:03 ». */
export function formatTimestamp(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(total / 3600), minutes = Math.floor((total % 3600) / 60), rest = total % 60;
  const ss = String(rest).padStart(2, '0');
  return hours ? `${hours}:${String(minutes).padStart(2, '0')}:${ss}` : `${minutes}:${ss}`;
}
