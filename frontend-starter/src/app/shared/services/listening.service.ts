import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { ListeningStats, StatsPeriod } from '../models/listening.model';

/** Une écoute compte après 30 s réellement écoutées… */
export const PLAY_THRESHOLD_SECONDS = 30;
/** …ou 90 % d'un morceau plus court. */
export const SHORT_TRACK_RATIO = 0.9;
/** Au-delà, l'écart entre deux `timeupdate` est un saut dans le morceau, pas de l'écoute. */
const MAX_TICK_SECONDS = 2;
const MAX_DURATION_SECONDS = 24 * 60 * 60;

interface ListeningSession { trackId: string; listened: number; last: number | null; counted: boolean; }

/** Seuil d'écoute pour un morceau de durée donnée (durée inconnue : 30 s). */
export function playThreshold(duration: number): number {
  return Number.isFinite(duration) && duration > 0 ? Math.min(PLAY_THRESHOLD_SECONDS, duration * SHORT_TRACK_RATIO) : PLAY_THRESHOLD_SECONDS;
}

/**
 * Compte les écoutes du lecteur et lit les statistiques personnelles.
 * Une seule écoute est envoyée par lecture : un nouveau chargement ou la fin du morceau ouvre une nouvelle lecture.
 */
@Injectable({ providedIn: 'root' })
export class ListeningService {
  private readonly http = inject(HttpClient);
  private session: ListeningSession | null = null;

  stats(days: StatsPeriod, timeZone: string) {
    return this.http.get<ListeningStats>('/api/plays/stats', { params: { days, timeZone } });
  }

  record(trackId: string, durationSeconds: number) {
    return this.http.post<{ counted: boolean }>('/api/plays', { trackId, durationSeconds });
  }

  /** Appelé à chaque `timeupdate` pendant la lecture. */
  progress(trackId: string, currentTime: number, duration: number): void {
    if (this.session?.trackId !== trackId) this.session = { trackId, listened: 0, last: null, counted: false };
    const session = this.session;
    if (session.last !== null) {
      const delta = currentTime - session.last;
      if (delta > 0 && delta <= MAX_TICK_SECONDS) session.listened += delta;
    }
    session.last = currentTime;
    if (session.counted || session.listened < playThreshold(duration)) return;
    session.counted = true;
    const seconds = Number.isFinite(duration) && duration > 0 ? Math.min(Math.round(duration * 10) / 10, MAX_DURATION_SECONDS) : 0;
    this.record(trackId, seconds).subscribe({
      next: result => console.debug('[listening] Écoute', result.counted ? 'enregistrée' : 'ignorée (doublon)', trackId),
      // Pas de nouvel essai : une écoute perdue vaut mieux qu'une écoute comptée deux fois.
      error: () => console.warn('[listening] Écoute non enregistrée', trackId),
    });
  }

  /** Un déplacement dans le morceau n'est pas de l'écoute. */
  seeking(): void {
    if (this.session) this.session.last = null;
  }

  /** Nouveau chargement ou fin du morceau : la prochaine lecture est une nouvelle écoute. */
  reset(): void {
    this.session = null;
  }
}
