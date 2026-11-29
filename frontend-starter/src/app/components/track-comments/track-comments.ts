import { Component, DestroyRef, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormControl, ReactiveFormsModule, Validators } from '@angular/forms';
import { Subscription, finalize } from 'rxjs';
import { CommentService } from '../../shared/services/comment.service';
import { COMMENT_MAX_LENGTH, TrackComment, formatTimestamp } from '../../shared/models/comment.model';

/** Écart (en secondes) sous lequel un commentaire est considéré « en cours » pendant la lecture. */
export const NOW_WINDOW_SECONDS = 3;

/** Commentaires horodatés du morceau en cours de lecture. */
@Component({
  selector: 'app-track-comments',
  imports: [ReactiveFormsModule],
  templateUrl: './track-comments.html',
  styleUrl: './track-comments.css',
})
export class TrackCommentsComponent {
  readonly trackId = input.required<string>();
  readonly trackTitle = input.required<string>();
  /** Position de lecture actuelle, en secondes. */
  readonly currentTime = input(0);
  /** Demande au lecteur de se placer à un instant. */
  readonly seek = output<number>();
  readonly closed = output<void>();

  private readonly service = inject(CommentService);
  private readonly destroyRef = inject(DestroyRef);
  private request?: Subscription;

  readonly maxLength = COMMENT_MAX_LENGTH;
  readonly format = formatTimestamp;
  readonly comments = signal<TrackComment[]>([]);
  readonly total = signal(0);
  readonly truncated = signal(false);
  readonly loading = signal(false);
  readonly sending = signal(false);
  readonly error = signal('');
  /** Instant figé au moment où l'on commence à écrire. */
  readonly pinnedTime = signal<number | null>(null);
  readonly body = new FormControl('', { nonNullable: true, validators: [Validators.required, Validators.maxLength(COMMENT_MAX_LENGTH)] });
  readonly attachTime = new FormControl(true, { nonNullable: true });
  readonly composeTime = computed(() => this.pinnedTime() ?? this.currentTime());

  constructor() {
    effect(() => {
      const id = this.trackId();
      untracked(() => { this.body.reset(); this.pinnedTime.set(null); this.load(id); });
    });
  }

  load(trackId = this.trackId()): void {
    this.request?.unsubscribe();
    this.loading.set(true); this.error.set('');
    this.request = this.service.list(trackId).pipe(takeUntilDestroyed(this.destroyRef), finalize(() => this.loading.set(false))).subscribe({
      next: list => { this.comments.set(list.items); this.total.set(list.total); this.truncated.set(list.truncated); },
      error: (error: HttpErrorResponse) => {
        this.comments.set([]);
        this.error.set(error.status === 404 ? 'Ce morceau n’est plus disponible.' : 'Impossible de charger les commentaires. Réessayez.');
      },
    });
  }

  /** Commencer à écrire fige l'instant commenté, même si la lecture continue. */
  startComposing(): void {
    if (this.pinnedTime() === null) this.pinnedTime.set(this.currentTime());
  }

  send(): void {
    const body = this.body.value.trim();
    if (!body || this.body.invalid || this.sending()) return;
    const trackId = this.trackId();
    const timestamp = this.attachTime.value ? this.composeTime() : null;
    this.sending.set(true); this.error.set(''); this.body.disable();
    this.service.add(trackId, body, timestamp).pipe(takeUntilDestroyed(this.destroyRef),
      finalize(() => { this.sending.set(false); this.body.enable(); })).subscribe({
      next: () => { this.body.reset(); this.pinnedTime.set(null); this.load(trackId); },
      error: (error: HttpErrorResponse) => this.error.set(error.status === 400 && typeof error.error?.message === 'string'
        ? error.error.message : 'Le commentaire n’a pas pu être publié. Réessayez.'),
    });
  }

  remove(comment: TrackComment): void {
    this.error.set('');
    this.service.remove(comment.id).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: () => {
        this.comments.update(list => list.filter(item => item.id !== comment.id));
        this.total.update(total => Math.max(0, total - 1));
      },
      error: () => this.error.set('Impossible de supprimer ce commentaire. Actualisez puis réessayez.'),
    });
  }

  /** Commentaire proche de la position de lecture actuelle. */
  isNow(comment: TrackComment): boolean {
    return comment.timestampSeconds !== null && Math.abs(this.currentTime() - comment.timestampSeconds) < NOW_WINDOW_SECONDS;
  }
}
