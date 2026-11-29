import { Injectable, effect, inject, signal, untracked } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable, catchError, tap, throwError } from 'rxjs';
import { Page } from '../models/page.model';
import { LIKE_SUMMARY_MAX, LikeState, LikedTrack } from '../models/like.model';
import { AuthService } from './auth.service';

/**
 * État partagé des likes. Les boutons d'une même page demandent leur état pendant
 * le même rendu : ces demandes sont regroupées en une seule requête de résumé.
 */
@Injectable({ providedIn: 'root' })
export class LikeService {
  private readonly http = inject(HttpClient);
  private readonly pending = new Set<string>();
  private flushQueued = false;
  private readonly states = signal<ReadonlyMap<string, LikeState>>(new Map());

  constructor() {
    // Les états appartiennent au compte connecté : on les oublie à chaque changement de session.
    // Seul un vrai changement de session compte : la première exécution de l'effet ne doit pas
    // effacer les demandes déjà faites par les boutons qui ont créé ce service.
    const auth = inject(AuthService);
    let token = auth.token();
    effect(() => {
      const next = auth.token();
      if (next === token) return;
      token = next;
      untracked(() => { this.states.set(new Map()); this.pending.clear(); });
    });
  }

  /** État connu d'un morceau (lu dans un contexte réactif), ou undefined avant le premier chargement. */
  stateOf(trackId: string): LikeState | undefined { return this.states().get(trackId); }

  /** Demande l'état d'un morceau ; les demandes d'un même tour sont envoyées ensemble. */
  load(trackId: string): void {
    this.pending.add(trackId);
    if (this.flushQueued) return;
    this.flushQueued = true;
    queueMicrotask(() => this.flush());
  }

  /** Aime ou n'aime plus, avec mise à jour immédiate de l'affichage et retour arrière en cas d'échec. */
  toggle(trackId: string): Observable<LikeState> {
    const previous = this.stateOf(trackId) ?? { trackId, likes: 0, liked: false };
    this.set({ trackId, liked: !previous.liked, likes: Math.max(0, previous.likes + (previous.liked ? -1 : 1)) });
    const request = previous.liked
      ? this.http.delete<LikeState>(`/api/tracks/${trackId}/like`)
      : this.http.put<LikeState>(`/api/tracks/${trackId}/like`, {});
    return request.pipe(
      tap(state => this.set(state)),
      catchError(error => { this.set(previous); return throwError(() => error); }),
    );
  }

  liked(page = 1) { return this.http.get<Page<LikedTrack>>('/api/likes', { params: { page } }); }

  private flush(): void {
    this.flushQueued = false;
    const ids = [...this.pending];
    this.pending.clear();
    for (let start = 0; start < ids.length; start += LIKE_SUMMARY_MAX) {
      const chunk = ids.slice(start, start + LIKE_SUMMARY_MAX);
      this.http.get<{ items: LikeState[] }>('/api/likes/summary', { params: { trackIds: chunk.join(',') } }).subscribe({
        next: result => this.states.update(states => {
          const next = new Map(states);
          for (const state of result.items) next.set(state.trackId, state);
          return next;
        }),
        error: () => console.warn('[likes] Résumé indisponible'),
      });
    }
  }

  private set(state: LikeState): void {
    this.states.update(states => new Map(states).set(state.trackId, state));
  }
}
