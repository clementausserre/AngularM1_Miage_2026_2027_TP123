import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { afterEach, expect, it, vi } from 'vitest';
import { TrackCommentsComponent } from '../src/app/components/track-comments/track-comments';
import { AudioPlayerComponent } from '../src/app/components/audio-player/audio-player';
import { NotificationsNavComponent } from '../src/app/components/notifications-nav/notifications-nav';
import { CommentService } from '../src/app/shared/services/comment.service';
import { PlayerService } from '../src/app/shared/services/player.service';
import { TrackComment, formatTimestamp } from '../src/app/shared/models/comment.model';
import { Track } from '../src/app/shared/models/track.model';

const comment = (id: string, timestampSeconds: number | null, overrides: Partial<TrackComment> = {}): TrackComment => ({
  id, timestampSeconds, body: `Commentaire ${id}`, createdAt: '2026-11-29T10:00:00.000Z',
  author: { id: 'b', name: 'Bruno' }, mine: false, canDelete: false, ...overrides });
const list = (items: TrackComment[]) => ({ items, total: items.length, truncated: false });
const track: Track = { id: 't1', title: 'Blues en la', originalName: 'blues.mp3', mimeType: 'audio/mpeg', size: 1, createdAt: '' };

afterEach(() => { TestBed.resetTestingModule(); vi.restoreAllMocks(); });

function configure() {
  TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])] });
  return TestBed.inject(HttpTestingController);
}
function panel(items: TrackComment[] = [comment('c1', null), comment('c2', 92, { mine: true, canDelete: true, author: { id: 'a', name: 'Alice' } }), comment('c3', 180)]) {
  const http = configure();
  const fixture = TestBed.createComponent(TrackCommentsComponent);
  fixture.componentRef.setInput('trackId', 't1');
  fixture.componentRef.setInput('trackTitle', 'Blues en la');
  fixture.componentRef.setInput('currentTime', 0);
  fixture.detectChanges();
  http.expectOne('/api/tracks/t1/comments').flush(list(items));
  fixture.detectChanges();
  return { http, fixture, component: fixture.componentInstance };
}
const rows = (fixture: { nativeElement: HTMLElement }) => [...fixture.nativeElement.querySelectorAll('.list > li')] as HTMLElement[];

// ---------- Unitaires ----------

it('formats timestamps like a player', () => {
  expect(formatTimestamp(0)).toBe('0:00');
  expect(formatTimestamp(7.9)).toBe('0:07');
  expect(formatTimestamp(92.5)).toBe('1:32');
  expect(formatTimestamp(3723)).toBe('1:02:03');
  expect(formatTimestamp(-4)).toBe('0:00');
});

it('sends a timestamp rounded to a tenth only when there is one', () => {
  const http = configure();
  const service = TestBed.inject(CommentService);
  service.add('t1', 'Salut', 92.4567).subscribe();
  expect(http.expectOne('/api/tracks/t1/comments').request.body).toEqual({ body: 'Salut', timestampSeconds: 92.5 });
  service.add('t1', 'Général', null).subscribe();
  expect(http.expectOne('/api/tracks/t1/comments').request.body).toEqual({ body: 'Général' });
  service.remove('c1').subscribe();
  expect(http.expectOne('/api/comments/c1').request.method).toBe('DELETE');
});

// ---------- Composant : panneau des commentaires ----------

it('lists comments with their moment, author and the delete action only when allowed', () => {
  const { fixture } = panel();
  const [general, mine, other] = rows(fixture);
  expect(general.querySelector('.time')?.textContent?.trim()).toBe('Morceau');
  expect(mine.querySelector('button.time')?.textContent?.trim()).toBe('1:32');
  expect(mine.textContent).toContain('Vous');
  expect(other.textContent).toContain('Bruno');
  expect(mine.querySelector('.danger')).not.toBeNull();
  expect(other.querySelector('.danger')).toBeNull();
  expect(fixture.nativeElement.querySelector('h2').textContent).toContain('(3)');
});

it('highlights the comments around the current playback position and seeks when a moment is clicked', () => {
  const { fixture, component } = panel();
  const seek = vi.fn();
  component.seek.subscribe(seek);
  fixture.componentRef.setInput('currentTime', 90.5); fixture.detectChanges();
  expect(rows(fixture).map(row => row.classList.contains('now'))).toEqual([false, true, false]);
  expect(rows(fixture)[1].getAttribute('aria-current')).toBe('time');
  (rows(fixture)[2].querySelector('button.time') as HTMLButtonElement).click();
  expect(seek).toHaveBeenCalledExactlyOnceWith(180);
});

it('pins the moment when the user starts writing, even if playback continues', () => {
  const { fixture, component, http } = panel([]);
  fixture.componentRef.setInput('currentTime', 61.2); fixture.detectChanges();
  const textarea = fixture.nativeElement.querySelector('textarea') as HTMLTextAreaElement;
  textarea.dispatchEvent(new Event('focus'));
  fixture.componentRef.setInput('currentTime', 75); fixture.detectChanges();
  expect(fixture.nativeElement.querySelector('.attach').textContent).toContain('À 1:01');
  component.body.setValue('  Belle transition  ');
  component.send(); component.send();
  const request = http.expectOne('/api/tracks/t1/comments');
  expect(request.request.body).toEqual({ body: 'Belle transition', timestampSeconds: 61.2 });
  request.flush(comment('new', 61.2, { mine: true, canDelete: true }));
  http.expectOne('/api/tracks/t1/comments').flush(list([comment('new', 61.2, { mine: true, canDelete: true })]));
  fixture.detectChanges();
  expect(component.body.value).toBe('');
  expect(component.pinnedTime()).toBeNull();
  expect(fixture.nativeElement.querySelector('.attach').textContent).toContain('À 1:15');
  http.verify();
});

it('posts a general comment when the moment is unchecked and shows server validation errors', () => {
  const { component, http, fixture } = panel([]);
  component.attachTime.setValue(false);
  component.body.setValue('Super morceau');
  component.send();
  const request = http.expectOne('/api/tracks/t1/comments');
  expect(request.request.body).toEqual({ body: 'Super morceau' });
  request.flush({ message: 'Le commentaire doit contenir entre 1 et 500 caractères.' }, { status: 400, statusText: 'Bad Request' });
  fixture.detectChanges();
  expect(fixture.nativeElement.querySelector('[role="alert"]').textContent).toContain('entre 1 et 500');
  expect(component.body.value).toBe('Super morceau');
  expect(component.body.enabled).toBe(true);
  http.verify();
});

it('deletes a comment and reloads when the track changes', () => {
  const { fixture, component, http } = panel();
  component.remove(component.comments()[1]);
  const request = http.expectOne('/api/comments/c2');
  expect(request.request.method).toBe('DELETE'); request.flush(null);
  fixture.detectChanges();
  expect(rows(fixture).length).toBe(2);
  expect(fixture.nativeElement.querySelector('h2').textContent).toContain('(2)');
  component.body.setValue('brouillon');
  fixture.componentRef.setInput('trackId', 't2'); fixture.detectChanges();
  http.expectOne('/api/tracks/t2/comments').flush(list([]));
  fixture.detectChanges();
  expect(component.body.value).toBe('');
  expect(fixture.nativeElement.textContent).toContain('Aucun commentaire');
  http.verify();
});

it('explains when the track is no longer available', () => {
  const http = configure();
  const fixture = TestBed.createComponent(TrackCommentsComponent);
  fixture.componentRef.setInput('trackId', 'gone');
  fixture.componentRef.setInput('trackTitle', 'Ancien');
  fixture.detectChanges();
  http.expectOne('/api/tracks/gone/comments').flush({ message: 'Piste inconnue' }, { status: 404, statusText: 'Not Found' });
  fixture.detectChanges();
  expect(fixture.nativeElement.querySelector('[role="alert"]').textContent).toContain('plus disponible');
});

// ---------- Intégration : lecteur audio ----------

it('opens the comments of the playing track from the player and seeks the audio', () => {
  const http = configure();
  const fixture = TestBed.createComponent(AudioPlayerComponent);
  fixture.detectChanges();
  TestBed.inject(PlayerService).selectedTrack.set(track);
  fixture.detectChanges();
  const toggle = fixture.nativeElement.querySelector('.comments-toggle') as HTMLButtonElement;
  expect(toggle.getAttribute('aria-expanded')).toBe('false');
  toggle.click(); fixture.detectChanges();
  expect(toggle.getAttribute('aria-expanded')).toBe('true');
  http.expectOne('/api/tracks/t1/comments').flush(list([comment('c1', 42)]));
  fixture.detectChanges();
  expect(fixture.nativeElement.querySelector('app-track-comments')).not.toBeNull();

  const audio = fixture.nativeElement.querySelector('audio') as HTMLAudioElement;
  const play = vi.spyOn(audio, 'play').mockResolvedValue(undefined);
  (fixture.nativeElement.querySelector('app-track-comments button.time') as HTMLButtonElement).click();
  expect(audio.currentTime).toBe(42);
  expect(fixture.componentInstance.currentTime()).toBe(42);
  expect(play).toHaveBeenCalledOnce();

  fixture.componentInstance.onLoadStart();
  expect(fixture.componentInstance.currentTime()).toBe(0);
  toggle.click(); fixture.detectChanges();
  expect(fixture.nativeElement.querySelector('app-track-comments')).toBeNull();
});

it('describes a comment notification and links to the library', () => {
  configure();
  const nav = TestBed.createComponent(NotificationsNavComponent).componentInstance;
  const notice = { id: 'n', type: 'comment' as const, actor: { id: 'b', name: 'Bruno' }, targetId: 't1', createdAt: '', read: false };
  expect(nav.label(notice)).toBe('Bruno a commenté votre morceau');
  expect(nav.link(notice)).toBe('/tracks');
});
