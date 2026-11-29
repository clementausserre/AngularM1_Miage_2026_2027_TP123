import { AfterViewInit, Component, ElementRef, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { AuthService } from '../../shared/services/auth.service';
import { PlayerService } from '../../shared/services/player.service';
import { ListeningService } from '../../shared/services/listening.service';
import { TrackCoverComponent } from '../track-cover/track-cover';
import { TrackCommentsComponent } from '../track-comments/track-comments';

@Component({
  selector: 'app-audio-player',
  imports: [TrackCoverComponent, TrackCommentsComponent],
  templateUrl: './audio-player.html',
  styleUrl: './audio-player.css',
})
export class AudioPlayerComponent implements AfterViewInit {
  readonly player = inject(PlayerService);
  readonly listening = inject(ListeningService);
  private readonly auth = inject(AuthService);
  private readonly audio = viewChild.required<ElementRef<HTMLAudioElement>>('audio');
  /** Position de lecture, transmise aux commentaires horodatés. */
  readonly currentTime = signal(0);
  readonly commentsOpen = signal(false);

  constructor() {
    let token = this.auth.token();
    effect(() => {
      const next = this.auth.token();
      if (next !== token) untracked(() => this.player.stop());
      token = next;
    });
  }

  ngAfterViewInit(): void { this.player.attach(this.audio().nativeElement); }

  /** Transmet la progression réelle de la lecture au compteur d'écoutes. */
  onTimeUpdate(element: HTMLAudioElement): void {
    this.currentTime.set(element.currentTime);
    const track = this.player.selectedTrack();
    if (track && !element.paused) this.listening.progress(track.id, element.currentTime, element.duration);
  }

  /** Nouveau morceau chargé : nouvelle écoute et position remise à zéro. */
  onLoadStart(): void {
    this.listening.reset();
    this.currentTime.set(0);
  }

  /** Se place à l'instant d'un commentaire et reprend la lecture si elle était en pause. */
  seekTo(seconds: number): void {
    const element = this.audio().nativeElement;
    element.currentTime = seconds;
    this.currentTime.set(seconds);
    if (element.paused) void element.play().catch(() => console.warn('[Player] Lecture automatique refusée par le navigateur'));
  }
}
