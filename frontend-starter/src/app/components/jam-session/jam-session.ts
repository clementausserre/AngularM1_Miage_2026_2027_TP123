import { AfterViewInit, Component, DestroyRef, ElementRef, computed, effect, inject, input, output, signal, untracked, viewChild } from '@angular/core';
import { FormControl, ReactiveFormsModule, Validators } from '@angular/forms';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { HttpErrorResponse } from '@angular/common/http';
import { Observable, finalize } from 'rxjs';
import { RouterLink } from '@angular/router';
import { Jam, JamCommand, JamState } from '../../shared/models/jam.model';
import { Track } from '../../shared/models/track.model';
import { JamService } from '../../shared/services/jam.service';
import { TrackService } from '../../shared/services/track.service';
import { PlayerService } from '../../shared/services/player.service';
import { JamAudioService } from '../../shared/services/jam-audio.service';

@Component({ selector: 'app-jam-session', imports: [ReactiveFormsModule, RouterLink], providers: [JamAudioService],
  templateUrl: './jam-session.html', styleUrl: './jam-session.css' })
export class JamSessionComponent implements AfterViewInit {
  readonly jam = input.required<Jam>();
  readonly connected = input(true);
  readonly updated = output<JamState>();
  readonly refresh = output<void>();
  readonly audio = inject(JamAudioService);
  private readonly service = inject(JamService);
  private readonly tracksService = inject(TrackService);
  private readonly player = inject(PlayerService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly element = viewChild.required<ElementRef<HTMLAudioElement>>('audioElement');
  readonly busy = signal(false);
  readonly error = signal('');
  readonly choosing = signal(false);
  readonly loading = signal(false);
  readonly tracks = signal<Track[]>([]);
  readonly page = signal(1);
  readonly pages = signal(1);
  readonly seek = new FormControl(0, { nonNullable: true, validators: [Validators.required, Validators.min(0), Validators.max(86400)] });
  readonly current = computed(() => this.jam().queue?.find(track => track.id === this.jam().playback?.trackId));
  private endedVersion: number | undefined;

  constructor() {
    effect(() => {
      const jam = this.jam(), connected = this.connected();
      untracked(() => {
        if (!connected) { this.audio.stop(); return; }
        if (jam.playback && jam.serverTime && jam.version !== undefined) {
          this.audio.sync(jam.id, { version: jam.version, queue: jam.queue ?? [], playback: jam.playback, serverTime: jam.serverTime, receivedAt: jam.receivedAt });
        }
      });
    });
  }
  ngAfterViewInit(): void { this.audio.attach(this.element().nativeElement); }
  enable(): void { if (this.connected()) { this.player.stop(); this.audio.enable(); } }
  command(command: JamCommand): void {
    const jam = this.jam();
    if (jam.role !== 'host' || jam.version === undefined || !this.connected() || this.busy()) return;
    this.mutate(this.service.command(jam.id, jam.version, command));
  }
  seekTo(): void { if (this.seek.valid) this.command({ action: 'seek', positionSeconds: this.seek.value }); }
  ended(): void {
    const jam = this.jam();
    if (jam.role !== 'host' || !jam.playback?.playing || !this.audio.enabled() || this.audio.loading() || this.busy() || this.endedVersion === jam.version) return;
    this.endedVersion = jam.version;
    this.command({ action: 'next' });
  }
  setQueue(ids: string[]): void {
    const jam = this.jam();
    if (jam.role !== 'host' || jam.version === undefined || this.busy() || !this.connected()) return;
    this.mutate(this.service.queue(jam.id, jam.version, ids));
  }
  add(track: Track): void {
    const ids = this.jam().queue?.map(item => item.id) ?? [];
    if (!ids.includes(track.id) && ids.length < 100) this.setQueue([...ids, track.id]);
  }
  contains(id: string): boolean { return this.jam().queue?.some(track => track.id === id) ?? false; }
  remove(id: string): void { this.setQueue(this.jam().queue?.filter(track => track.id !== id).map(track => track.id) ?? []); }
  move(index: number, delta: number): void {
    const ids = this.jam().queue?.map(track => track.id) ?? [], target = index + delta;
    if (target < 0 || target >= ids.length) return;
    [ids[index], ids[target]] = [ids[target], ids[index]];
    this.setQueue(ids);
  }
  private mutate(request: Observable<JamState>): void {
    this.busy.set(true); this.error.set('');
    request.pipe(takeUntilDestroyed(this.destroyRef), finalize(() => this.busy.set(false))).subscribe({
      next: state => this.updated.emit(state),
      error: (error: HttpErrorResponse) => {
        this.error.set([400, 404, 409].includes(error.status) && typeof error.error?.message === 'string'
          ? error.error.message : 'Commande impossible. Réessayez.');
        this.endedVersion = undefined;
        this.refresh.emit();
      },
    });
  }
  choose(page = 1): void {
    if (this.jam().role !== 'host' || this.loading()) return;
    this.choosing.set(true); this.loading.set(true); this.error.set('');
    this.tracksService.list(page, 12).pipe(takeUntilDestroyed(this.destroyRef), finalize(() => this.loading.set(false))).subscribe({
      next: result => { this.tracks.set(result.items); this.page.set(result.page); this.pages.set(result.pages); },
      error: () => this.error.set('Bibliothèque indisponible. Réessayez.'),
    });
  }
}
