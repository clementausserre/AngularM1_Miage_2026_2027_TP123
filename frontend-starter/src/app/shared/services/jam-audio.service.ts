import { DestroyRef, Injectable, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Subscription, finalize } from 'rxjs';
import { JamState } from '../models/jam.model';
import { JamService } from './jam.service';

/** Monotonic client time avoids depending on the participant's system clock. */
export function jamPosition(state: JamState, now = performance.now()): number {
  if (!state.playback.playing) return state.playback.positionSeconds;
  const serverElapsed = Date.parse(state.serverTime) - Date.parse(state.playback.updatedAt);
  return Math.min(86400, state.playback.positionSeconds
    + Math.max(0, serverElapsed + now - (state.receivedAt ?? now)) / 1000);
}

/** Scoped to one room component: navigating away releases both download and Blob. */
@Injectable()
export class JamAudioService {
  private readonly service = inject(JamService);
  private readonly destroyRef = inject(DestroyRef);
  private element?: HTMLAudioElement;
  private state?: JamState;
  private jamId = '';
  private trackId: string | null = null;
  private request?: Subscription;
  private generation = 0;
  private forcePosition = false;
  readonly enabled = signal(false);
  readonly loading = signal(false);
  readonly error = signal('');
  readonly blocked = signal(false);
  readonly url = signal('');
  readonly position = signal(0);

  constructor() { this.destroyRef.onDestroy(() => this.stop()); }
  attach(element: HTMLAudioElement): void { this.element = element; }
  sync(jamId: string, state: JamState): void {
    if (this.jamId === jamId && this.state && state.version < this.state.version) return;
    this.jamId = jamId;
    this.forcePosition = this.forcePosition || this.state?.playback.updatedAt !== state.playback.updatedAt;
    this.state = { ...state, receivedAt: state.receivedAt ?? performance.now() };
    if (!this.enabled()) return;
    if (this.trackId !== state.playback.trackId) this.download();
    else this.apply();
  }
  enable(): void {
    this.enabled.set(true); this.error.set(''); this.blocked.set(false);
    if (this.url()) this.apply(); else this.download();
  }
  stop(): void { this.enabled.set(false); this.release(); }
  private release(): void {
    this.generation++;
    this.request?.unsubscribe();
    this.element?.pause(); this.element?.removeAttribute('src'); this.element?.load();
    if (this.url()) URL.revokeObjectURL(this.url());
    this.url.set(''); this.trackId = null; this.position.set(0); this.blocked.set(false);
  }
  private download(): void {
    this.release(); this.error.set('');
    const trackId = this.state?.playback.trackId;
    if (!trackId) return;
    this.trackId = trackId; this.loading.set(true);
    this.request = this.service.audio(this.jamId, trackId).pipe(takeUntilDestroyed(this.destroyRef),
      finalize(() => this.loading.set(false))).subscribe({
      next: blob => {
        if (!blob.size) { this.error.set('Le fichier audio est vide.'); return; }
        this.url.set(URL.createObjectURL(blob));
      },
      error: () => { this.error.set('Audio indisponible. Réessayez ou demandez à l’hôte de changer de morceau.'); this.element?.pause(); },
    });
  }
  apply(): void {
    const audio = this.element, state = this.state;
    if (!audio || !state || !this.enabled() || !this.url() || audio.readyState < 1) return;
    const target = Math.min(jamPosition(state), Number.isFinite(audio.duration) ? audio.duration : 86400);
    // Do not seek on each poll: correct only meaningful drift, or an explicit pause/seek.
    if (this.forcePosition || Math.abs(audio.currentTime - target) > (state.playback.playing ? 0.75 : 0.1)) audio.currentTime = target;
    this.forcePosition = false;
    this.position.set(audio.currentTime);
    if (!state.playback.playing) { audio.pause(); return; }
    if (audio.paused && !audio.ended) {
      const generation = this.generation;
      void audio.play().then(() => { if (generation === this.generation) this.blocked.set(false); }, error => {
        if (generation !== this.generation) return;
        console.warn('[Jam] Lecture refusée', error?.name);
        this.blocked.set(true);
      });
    }
  }
  playbackError(): void { this.error.set('Ce format audio ne peut pas être lu par le navigateur.'); }
}
