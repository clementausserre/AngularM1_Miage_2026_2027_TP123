import { Component, DestroyRef, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatSnackBar } from '@angular/material/snack-bar';
import { finalize } from 'rxjs';
import { LikeService } from '../../shared/services/like.service';

/** Bouton « J'aime » d'un morceau, avec le nombre de likes. */
@Component({
  selector: 'app-like-button',
  templateUrl: './like-button.html',
  styleUrl: './like-button.css',
})
export class LikeButtonComponent {
  readonly trackId = input.required<string>();
  readonly trackTitle = input.required<string>();
  private readonly likes = inject(LikeService);
  private readonly snackBar = inject(MatSnackBar);
  private readonly destroyRef = inject(DestroyRef);

  readonly pending = signal(false);
  readonly state = computed(() => this.likes.stateOf(this.trackId()));
  readonly liked = computed(() => this.state()?.liked ?? false);
  readonly count = computed(() => this.state()?.likes ?? 0);
  readonly label = computed(() => {
    const count = this.count();
    return `${this.liked() ? 'Ne plus aimer' : 'Aimer'} ${this.trackTitle()} (${count} j’aime)`;
  });

  constructor() {
    effect(() => { const id = this.trackId(); untracked(() => this.likes.load(id)); });
  }

  toggle(): void {
    if (this.pending()) return;
    this.pending.set(true);
    this.likes.toggle(this.trackId()).pipe(takeUntilDestroyed(this.destroyRef), finalize(() => this.pending.set(false))).subscribe({
      error: () => this.snackBar.open('Impossible de mettre à jour le « J’aime ». Réessayez.', 'Fermer', { duration: 5000 }),
    });
  }
}
