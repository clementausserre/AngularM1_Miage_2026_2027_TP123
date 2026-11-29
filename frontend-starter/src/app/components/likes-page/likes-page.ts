import { Component, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { Subscription, finalize } from 'rxjs';
import { LikeService } from '../../shared/services/like.service';
import { PlayerService } from '../../shared/services/player.service';
import { LikedTrack } from '../../shared/models/like.model';
import { Track } from '../../shared/models/track.model';
import { LikeButtonComponent } from '../like-button/like-button';
import { TrackCoverComponent } from '../track-cover/track-cover';

/** « Titres likés » : les morceaux aimés, du plus récent au plus ancien. */
@Component({
  imports: [RouterLink, LikeButtonComponent, TrackCoverComponent],
  templateUrl: './likes-page.html',
  styleUrl: './likes-page.css',
})
export class LikesPageComponent {
  private readonly likes = inject(LikeService);
  private readonly player = inject(PlayerService);
  private readonly destroyRef = inject(DestroyRef);
  private request?: Subscription;

  readonly items = signal<LikedTrack[]>([]);
  readonly page = signal(1);
  readonly pages = signal(1);
  readonly total = signal(0);
  readonly loading = signal(false);
  readonly error = signal('');

  constructor() { this.load(); }

  load(): void {
    this.request?.unsubscribe();
    this.loading.set(true); this.error.set('');
    this.request = this.likes.liked(this.page()).pipe(takeUntilDestroyed(this.destroyRef), finalize(() => this.loading.set(false))).subscribe({
      next: result => {
        if (result.page > result.pages) { this.page.set(result.pages); this.load(); return; }
        this.items.set(result.items); this.pages.set(result.pages); this.total.set(result.total);
      },
      error: () => this.error.set('Impossible de charger vos titres likés. Réessayez.'),
    });
  }

  go(page: number): void {
    if (this.loading() || page < 1 || page > this.pages()) return;
    this.page.set(page); this.load();
  }

  play(track: Track): void { this.player.play(track); }

  likedOn(value: string): string {
    return new Date(value).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });
  }
}
