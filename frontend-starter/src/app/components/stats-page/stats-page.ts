import { Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { Subscription, finalize } from 'rxjs';
import { ListeningService } from '../../shared/services/listening.service';
import { PlayerService } from '../../shared/services/player.service';
import { DailyPlays, ListeningStats, StatsPeriod } from '../../shared/models/listening.model';
import { Track } from '../../shared/models/track.model';

export interface ChartBar { key: string; label: string; fullLabel: string; plays: number; showLabel: boolean; }

const utcDate = (day: string) => new Date(`${day}T12:00:00Z`);
const format = (day: string, options: Intl.DateTimeFormatOptions) =>
  utcDate(day).toLocaleDateString('fr-FR', { ...options, timeZone: 'UTC' });

/** Colonnes du graphique : un jour par colonne, ou un mois sur un an. */
export function chartBars(daily: DailyPlays[], days: StatsPeriod): ChartBar[] {
  if (days === 365) {
    const months = new Map<string, number>();
    for (const day of daily) months.set(day.date.slice(0, 7), (months.get(day.date.slice(0, 7)) ?? 0) + day.plays);
    return [...months].map(([month, plays]) => ({ key: month, plays, showLabel: true,
      label: format(`${month}-01`, { month: 'short' }), fullLabel: format(`${month}-01`, { month: 'long', year: 'numeric' }) }));
  }
  return daily.map((day, index) => ({
    key: day.date, plays: day.plays,
    // Sur 30 jours, une étiquette par semaine alignée sur aujourd'hui.
    showLabel: days === 7 || (daily.length - 1 - index) % 7 === 0,
    label: days === 7 ? format(day.date, { weekday: 'short', day: 'numeric' }) : format(day.date, { day: 'numeric', month: 'short' }),
    fullLabel: format(day.date, { weekday: 'long', day: 'numeric', month: 'long' }),
  }));
}

/** Échelle « ronde » (pas de 1, 2 ou 5 × 10ⁿ, au moins 1) couvrant `max`. */
export function niceScale(max: number): { top: number; ticks: number[] } {
  if (max <= 0) return { top: 1, ticks: [0, 1] };
  const raw = max / 4;
  const magnitude = 10 ** Math.floor(Math.log10(raw));
  const step = Math.max(1, Math.ceil([1, 2, 5, 10].map(m => m * magnitude).find(value => value >= raw) ?? raw));
  const top = Math.ceil(max / step) * step;
  return { top, ticks: Array.from({ length: top / step + 1 }, (_, index) => index * step) };
}

/** « 0 min », « 45 min », « 4 h 05 min ». */
export function formatDuration(seconds: number): string {
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  return `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, '0')} min`;
}

@Component({
  imports: [RouterLink],
  templateUrl: './stats-page.html',
  styleUrl: './stats-page.css',
})
export class StatsPageComponent {
  private readonly service = inject(ListeningService);
  private readonly player = inject(PlayerService);
  private readonly destroyRef = inject(DestroyRef);
  private request?: Subscription;

  readonly periods: { value: StatsPeriod; label: string }[] = [
    { value: 7, label: '7 jours' }, { value: 30, label: '30 jours' }, { value: 365, label: '12 mois' }];
  readonly timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  readonly period = signal<StatsPeriod>(30);
  readonly stats = signal<ListeningStats | null>(null);
  readonly loading = signal(false);
  readonly error = signal('');

  readonly bars = computed(() => { const stats = this.stats(); return stats ? chartBars(stats.daily, stats.days) : []; });
  readonly scale = computed(() => niceScale(Math.max(0, ...this.bars().map(bar => bar.plays))));
  /** Seule la colonne la plus haute porte sa valeur (étiquetage sélectif). */
  readonly peakKey = computed(() => {
    const peak = this.bars().reduce<ChartBar | null>((best, bar) => !best || bar.plays > best.plays ? bar : best, null);
    return peak && peak.plays > 0 ? peak.key : null;
  });
  readonly topMax = computed(() => Math.max(1, ...(this.stats()?.topTracks.map(item => item.plays) ?? [])));
  readonly duration = computed(() => formatDuration(this.stats()?.totalSeconds ?? 0));

  constructor() { this.load(); }

  setPeriod(period: StatsPeriod): void {
    if (period === this.period() && this.stats()) return;
    this.period.set(period);
    this.load();
  }

  load(): void {
    this.request?.unsubscribe();
    this.loading.set(true); this.error.set('');
    this.request = this.service.stats(this.period(), this.timeZone).pipe(takeUntilDestroyed(this.destroyRef), finalize(() => this.loading.set(false))).subscribe({
      next: stats => this.stats.set(stats),
      error: () => this.error.set('Impossible de charger vos statistiques. Réessayez.'),
    });
  }

  play(track: Track): void { this.player.play(track); }

  height(plays: number): number { return (plays / this.scale().top) * 100; }

  /** Alignement de l'infobulle : vers la droite pour le premier quart, vers la gauche pour le dernier. */
  tipAlign(index: number, count: number): 'tip-start' | 'tip-center' | 'tip-end' {
    if (index < count / 4) return 'tip-start';
    return index >= (count * 3) / 4 ? 'tip-end' : 'tip-center';
  }

  plural(count: number, word: string): string { return `${count.toLocaleString('fr-FR')} ${word}${count > 1 ? 's' : ''}`; }
}
