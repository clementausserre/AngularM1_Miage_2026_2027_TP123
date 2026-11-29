import { Track } from './track.model';

export type StatsPeriod = 7 | 30 | 365;

export interface DailyPlays {
  /** Jour calendaire « AAAA-MM-JJ » dans le fuseau demandé. */
  date: string;
  plays: number;
}

export interface TopTrack {
  /** null si le morceau a été supprimé depuis. */
  track: Track | null;
  plays: number;
}

/** Réponse de `GET /api/plays/stats`. */
export interface ListeningStats {
  days: StatsPeriod;
  timeZone: string;
  totalPlays: number;
  totalSeconds: number;
  distinctTracks: number;
  topTracks: TopTrack[];
  daily: DailyPlays[];
  truncated: boolean;
}
