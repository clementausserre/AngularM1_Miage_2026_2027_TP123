import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { afterEach, expect, it, vi } from 'vitest';
import { StatsPageComponent, chartBars, niceScale, formatDuration } from '../src/app/components/stats-page/stats-page';
import { AudioPlayerComponent } from '../src/app/components/audio-player/audio-player';
import { ListeningService, playThreshold } from '../src/app/shared/services/listening.service';
import { PlayerService } from '../src/app/shared/services/player.service';
import { ListeningStats } from '../src/app/shared/models/listening.model';
import { Track } from '../src/app/shared/models/track.model';
import { routes } from '../src/app/routes';
import { authGuard } from '../src/app/shared/guards/auth.guard';

const track: Track = { id: 't1', title: 'Blues en la', originalName: 'blues.mp3', mimeType: 'audio/mpeg', size: 1, createdAt: '' };
const days = (count: number, plays: (index: number) => number = () => 0) => Array.from({ length: count }, (_, index) => ({
  date: new Date(Date.UTC(2026, 10, 29 - (count - 1 - index))).toISOString().slice(0, 10), plays: plays(index) }));
const stats = (overrides: Partial<ListeningStats> = {}): ListeningStats => ({
  days: 30, timeZone: 'Europe/Paris', totalPlays: 4, totalSeconds: 15120, distinctTracks: 2, truncated: false,
  topTracks: [{ track, plays: 3 }, { track: null, plays: 1 }],
  daily: days(30, index => (index === 29 ? 3 : index === 10 ? 1 : 0)), ...overrides });

afterEach(() => { TestBed.resetTestingModule(); vi.restoreAllMocks(); });

function listening() {
  TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
  return { service: TestBed.inject(ListeningService), http: TestBed.inject(HttpTestingController) };
}
/** Simule une lecture continue de `from` à `to` secondes, au rythme des événements timeupdate (4 par seconde). */
function playThrough(service: ListeningService, from: number, to: number, duration = 200, id = 't1') {
  for (let time = from; time <= to + 1e-9; time += 0.25) service.progress(id, time, duration);
}

// ---------- Unitaires : compteur d'écoutes ----------

it('uses a 30 second threshold, or 90 % of a shorter track', () => {
  expect(playThreshold(200)).toBe(30);
  expect(playThreshold(20)).toBe(18);
  expect(playThreshold(Number.NaN)).toBe(30);
  expect(playThreshold(Infinity)).toBe(30);
});

it('records one play after 30 seconds of real listening, with the rounded duration', () => {
  const { service, http } = listening();
  playThrough(service, 0, 29.5);
  http.expectNone('/api/plays');
  playThrough(service, 29.75, 60, 212.44);
  const request = http.expectOne('/api/plays');
  expect(request.request.method).toBe('POST');
  expect(request.request.body).toEqual({ trackId: 't1', durationSeconds: 212.4 });
  request.flush({ counted: true });
  playThrough(service, 60.25, 150, 212.44);
  http.expectNone('/api/plays');
  http.verify();
});

it('does not count seeks as listening', () => {
  const { service, http } = listening();
  playThrough(service, 0, 10);
  service.progress('t1', 100, 200); // saut détecté (écart > 2 s)
  playThrough(service, 100.25, 115);
  http.expectNone('/api/plays');
  service.seeking();
  service.progress('t1', 50, 200); // retour en arrière signalé par seeking
  playThrough(service, 50.25, 56);
  http.expectOne('/api/plays').flush({ counted: true });
  http.verify();
});

it('starts a new listening session on another track, after reset and never retries a failed request', () => {
  const { service, http } = listening();
  playThrough(service, 0, 20);
  playThrough(service, 0, 20, 200, 't2'); // changer de morceau repart de zéro
  http.expectNone('/api/plays');
  playThrough(service, 20.25, 31, 200, 't2');
  http.expectOne('/api/plays').flush({ message: 'down' }, { status: 500, statusText: 'Error' });
  playThrough(service, 31.25, 80, 200, 't2');
  http.expectNone('/api/plays');
  service.reset();
  playThrough(service, 0, 31, 200, 't2');
  expect(http.expectOne('/api/plays').request.body.trackId).toBe('t2');
  http.verify();
});

it('counts a short track once almost all of it has been heard', () => {
  const { service, http } = listening();
  playThrough(service, 0, 17.5, 20);
  http.expectNone('/api/plays');
  playThrough(service, 17.75, 18.5, 20);
  expect(http.expectOne('/api/plays').request.body).toEqual({ trackId: 't1', durationSeconds: 20 });
  http.verify();
});

it('requests statistics for a period and a time zone', () => {
  const { service, http } = listening();
  service.stats(7, 'Europe/Paris').subscribe();
  http.expectOne('/api/plays/stats?days=7&timeZone=Europe/Paris').flush(stats());
  http.verify();
});

// ---------- Unitaires : mise en forme du graphique ----------

it('builds daily columns with sparse labels, or monthly columns over a year', () => {
  const week = chartBars(days(7, index => index), 7);
  expect(week.map(bar => bar.showLabel)).toEqual(Array(7).fill(true));
  expect(week.at(-1)?.fullLabel).toBe('dimanche 29 novembre');
  const month = chartBars(days(30), 30);
  expect(month.filter(bar => bar.showLabel).map(bar => bar.key)).toEqual(['2026-11-01', '2026-11-08', '2026-11-15', '2026-11-22', '2026-11-29']);
  const year = chartBars(days(365, () => 1), 365);
  expect(year.length).toBe(13);
  expect(year[0]).toMatchObject({ key: '2025-11', plays: 1, fullLabel: 'novembre 2025' }); // seul le 30 novembre 2025 est dans la fenêtre
  expect(year.at(-1)).toMatchObject({ key: '2026-11', plays: 29 });
  expect(year.reduce((sum, bar) => sum + bar.plays, 0)).toBe(365);
});

it('rounds the scale to clean steps and formats durations', () => {
  expect(niceScale(0)).toEqual({ top: 1, ticks: [0, 1] });
  expect(niceScale(3)).toEqual({ top: 3, ticks: [0, 1, 2, 3] });
  expect(niceScale(17)).toEqual({ top: 20, ticks: [0, 5, 10, 15, 20] });
  expect(niceScale(130).ticks).toEqual([0, 50, 100, 150]);
  expect(formatDuration(0)).toBe('0 min');
  expect(formatDuration(2700)).toBe('45 min');
  expect(formatDuration(15120)).toBe('4 h 12 min');
  expect(formatDuration(3900)).toBe('1 h 05 min');
});

// ---------- Composant : page des statistiques ----------

function page(initial: ListeningStats = stats()) {
  TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])] });
  const fixture = TestBed.createComponent(StatsPageComponent), http = TestBed.inject(HttpTestingController);
  const component = fixture.componentInstance;
  http.expectOne(`/api/plays/stats?days=30&timeZone=${component.timeZone}`).flush(initial);
  fixture.detectChanges();
  return { fixture, component, http };
}

it('protects the statistics route', () => {
  expect(routes.find(route => route.path === 'stats')?.canActivate).toContain(authGuard);
});

it('shows the headline figures, the chart with a single peak label and the data table', () => {
  const { fixture } = page();
  const text = fixture.nativeElement.textContent;
  expect(text).toContain('Écoutes'); expect(text).toContain('4 h 12 min'); expect(text).toContain('Morceaux différents');
  expect(fixture.nativeElement.querySelectorAll('.bars .col').length).toBe(30);
  const peaks = fixture.nativeElement.querySelectorAll('.peak');
  expect(peaks.length).toBe(1); expect(peaks[0].textContent.trim()).toBe('3');
  const last = fixture.nativeElement.querySelectorAll('.bars .col')[29] as HTMLElement;
  expect(last.getAttribute('aria-label')).toBe('dimanche 29 novembre : 3 écoutes');
  expect(last.tabIndex).toBe(0);
  expect(fixture.nativeElement.querySelectorAll('tbody tr').length).toBe(30);
});

it('lists the most played tracks, plays them and anonymises deleted ones', () => {
  const { fixture } = page();
  const play = vi.spyOn(TestBed.inject(PlayerService), 'play').mockImplementation(() => undefined);
  const items = fixture.nativeElement.querySelectorAll('.top li') as NodeListOf<HTMLElement>;
  expect(items[0].textContent).toContain('Blues en la'); expect(items[0].textContent).toContain('3 écoutes');
  expect(items[1].textContent).toContain('Morceau supprimé'); expect(items[1].textContent).toContain('1 écoute');
  expect(items[1].querySelector('button')).toBeNull();
  (items[0].querySelector('button') as HTMLButtonElement).click();
  expect(play).toHaveBeenCalledExactlyOnceWith(track);
  expect((items[0].querySelector('.meter span') as HTMLElement).style.width).toBe('100%');
});

it('switches period, cancels the stale request and shows the empty and error states', () => {
  const { fixture, component, http } = page();
  const zone = component.timeZone;
  component.setPeriod(7);
  const stale = http.expectOne(`/api/plays/stats?days=7&timeZone=${zone}`);
  component.setPeriod(365);
  expect(stale.cancelled).toBe(true);
  http.expectOne(`/api/plays/stats?days=365&timeZone=${zone}`).flush(stats({ days: 365, totalPlays: 0, totalSeconds: 0,
    distinctTracks: 0, topTracks: [], daily: days(365) }));
  fixture.detectChanges();
  expect(fixture.nativeElement.textContent).toContain('Aucune écoute sur cette période');
  expect(fixture.nativeElement.querySelector('button[aria-pressed="true"]').textContent.trim()).toBe('12 mois');
  component.load();
  http.expectOne(`/api/plays/stats?days=365&timeZone=${zone}`).flush({ message: 'down' }, { status: 500, statusText: 'Error' });
  fixture.detectChanges();
  expect(fixture.nativeElement.querySelector('[role="alert"]').textContent).toContain('Impossible de charger');
  http.verify();
});

// ---------- Intégration : lecteur audio → compteur d'écoutes ----------

it('forwards real playback progress from the audio player to the play counter', () => {
  TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])] });
  const fixture = TestBed.createComponent(AudioPlayerComponent);
  fixture.detectChanges();
  const progress = vi.spyOn(TestBed.inject(ListeningService), 'progress');
  const player = TestBed.inject(PlayerService);
  fixture.componentInstance.onTimeUpdate({ paused: false, currentTime: 5, duration: 200 } as HTMLAudioElement);
  expect(progress).not.toHaveBeenCalled(); // aucun morceau sélectionné
  player.selectedTrack.set(track);
  fixture.componentInstance.onTimeUpdate({ paused: true, currentTime: 5, duration: 200 } as HTMLAudioElement);
  expect(progress).not.toHaveBeenCalled(); // en pause
  fixture.componentInstance.onTimeUpdate({ paused: false, currentTime: 5, duration: 200 } as HTMLAudioElement);
  expect(progress).toHaveBeenCalledExactlyOnceWith('t1', 5, 200);
});

it('aligns tooltips inward near the chart edges so they never overflow the card', () => {
  const { fixture, component } = page();
  const columns = [...fixture.nativeElement.querySelectorAll('.bars > div')] as HTMLElement[];
  expect(columns.length).toBe(30);
  expect(columns.every(column => column.classList.contains('col'))).toBe(true);
  expect(columns[0].classList).toContain('tip-start');
  expect(columns[15].classList).toContain('tip-center');
  expect(columns[29].classList).toContain('tip-end');
  expect([0, 1, 2, 3, 4, 5, 6].map(index => component.tipAlign(index, 7)))
    .toEqual(['tip-start', 'tip-start', 'tip-center', 'tip-center', 'tip-center', 'tip-center', 'tip-end']);
});
