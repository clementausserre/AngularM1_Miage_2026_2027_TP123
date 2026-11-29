import { AfterViewInit, Component, ElementRef, effect, inject, untracked, viewChild } from '@angular/core';
import { AuthService } from '../../shared/services/auth.service';
import { PlayerService } from '../../shared/services/player.service';
import { ListeningService } from '../../shared/services/listening.service';
import { TrackCoverComponent } from '../track-cover/track-cover';

@Component({
  selector: 'app-audio-player',
  imports: [TrackCoverComponent],
  templateUrl: './audio-player.html',
  styleUrl: './audio-player.css',
})
export class AudioPlayerComponent implements AfterViewInit {
  readonly player = inject(PlayerService);
  readonly listening = inject(ListeningService);
  private readonly auth = inject(AuthService);
  private readonly audio = viewChild.required<ElementRef<HTMLAudioElement>>('audio');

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
    const track = this.player.selectedTrack();
    if (track && !element.paused) this.listening.progress(track.id, element.currentTime, element.duration);
  }
}
