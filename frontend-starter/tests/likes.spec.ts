import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { MatSnackBar } from '@angular/material/snack-bar';
import { afterEach, expect, it, vi } from 'vitest';
import { LikeButtonComponent } from '../src/app/components/like-button/like-button';
import { LikesPageComponent } from '../src/app/components/likes-page/likes-page';
import { NotificationsNavComponent } from '../src/app/components/notifications-nav/notifications-nav';
import { LikeService } from '../src/app/shared/services/like.service';
import { PlayerService } from '../src/app/shared/services/player.service';
import { AuthService } from '../src/app/shared/services/auth.service';
import { Track } from '../src/app/shared/models/track.model';
import { routes } from '../src/app/routes';
import { authGuard } from '../src/app/shared/guards/auth.guard';

const track = (id: string, title = `Morceau ${id}`): Track => ({ id, title, originalName: `${id}.mp3`, mimeType: 'audio/mpeg', size: 1, createdAt: '' });
const flushMicrotasks = () => new Promise<void>(resolve => queueMicrotask(resolve));

afterEach(() => { TestBed.resetTestingModule(); vi.restoreAllMocks(); localStorage.clear(); });

function configure() {
  TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])] });
  return { http: TestBed.inject(HttpTestingController), likes: TestBed.inject(LikeService) };
}

@Component({
  imports: [LikeButtonComponent],
  template: `@for (item of tracks(); track item.id) { <app-like-button [trackId]="item.id" [trackTitle]="item.title" /> }`,
})
class LibraryHost { readonly tracks = signal([track('t1', 'Blues'), track('t2', 'Funk')]); }

// ---------- Unitaires : service ----------

it('groups the like-state requests made in the same turn, in chunks of 50', async () => {
  const { http, likes } = configure();
  likes.load('t1'); likes.load('t2'); likes.load('t1');
  http.expectNone(() => true); // rien n'est envoyé avant la fin du tour
  await flushMicrotasks();
  http.expectOne('/api/likes/summary?trackIds=t1,t2').flush({ items: [{ trackId: 't1', likes: 3, liked: true }] });
  expect(likes.stateOf('t1')).toEqual({ trackId: 't1', likes: 3, liked: true });
  expect(likes.stateOf('t2')).toBeUndefined();
  for (let i = 0; i < 51; i++) likes.load(`id${i}`);
  await flushMicrotasks();
  const requests = http.match(request => request.url === '/api/likes/summary');
  expect(requests.map(request => request.request.params.get('trackIds')!.split(',').length)).toEqual([50, 1]);
  http.verify();
});

it('updates the display immediately and rolls back when the server refuses', () => {
  const { http, likes } = configure();
  likes.toggle('t1').subscribe();
  expect(likes.stateOf('t1')).toEqual({ trackId: 't1', likes: 1, liked: true });
  const put = http.expectOne('/api/tracks/t1/like');
  expect(put.request.method).toBe('PUT');
  put.flush({ trackId: 't1', likes: 4, liked: true });
  expect(likes.stateOf('t1')?.likes).toBe(4);
  const failure = vi.fn();
  likes.toggle('t1').subscribe({ error: failure });
  expect(likes.stateOf('t1')).toEqual({ trackId: 't1', likes: 3, liked: false });
  const del = http.expectOne('/api/tracks/t1/like');
  expect(del.request.method).toBe('DELETE');
  del.flush({ message: 'down' }, { status: 500, statusText: 'Error' });
  expect(failure).toHaveBeenCalledOnce();
  expect(likes.stateOf('t1')).toEqual({ trackId: 't1', likes: 4, liked: true });
  http.verify();
});

it('forgets the previous account’s likes when the session changes', () => {
  const { http, likes } = configure();
  likes.toggle('t1').subscribe();
  http.expectOne('/api/tracks/t1/like').flush({ trackId: 't1', likes: 1, liked: true });
  TestBed.inject(AuthService).token.set('another-session');
  TestBed.tick();
  expect(likes.stateOf('t1')).toBeUndefined();
});

it('lists liked tracks page by page', () => {
  const { http, likes } = configure();
  likes.liked(2).subscribe();
  http.expectOne('/api/likes?page=2').flush({ items: [], page: 2, pages: 2, total: 13, limit: 12 });
  http.verify();
});

// ---------- Composant : bouton « J'aime » ----------

it('renders every heart of a library page from one summary request', async () => {
  const { http } = configure();
  const fixture = TestBed.createComponent(LibraryHost);
  fixture.detectChanges();
  await flushMicrotasks();
  http.expectOne('/api/likes/summary?trackIds=t1,t2').flush({ items: [
    { trackId: 't1', likes: 2, liked: true }, { trackId: 't2', likes: 0, liked: false }] });
  fixture.detectChanges();
  const [blues, funk] = fixture.nativeElement.querySelectorAll('button') as NodeListOf<HTMLButtonElement>;
  expect(blues.getAttribute('aria-pressed')).toBe('true');
  expect(blues.getAttribute('aria-label')).toBe('Ne plus aimer Blues (2 j’aime)');
  expect(blues.textContent?.trim()).toBe('2');
  expect(funk.getAttribute('aria-pressed')).toBe('false');
  expect(funk.getAttribute('aria-label')).toBe('Aimer Funk (0 j’aime)');
  http.verify();
});

it('likes once per click burst and shows an error message when it fails', async () => {
  const { http } = configure();
  const snack = vi.spyOn(TestBed.inject(MatSnackBar), 'open');
  const fixture = TestBed.createComponent(LikeButtonComponent);
  fixture.componentRef.setInput('trackId', 't1');
  fixture.componentRef.setInput('trackTitle', 'Blues');
  fixture.detectChanges();
  await flushMicrotasks();
  http.expectOne('/api/likes/summary?trackIds=t1').flush({ items: [{ trackId: 't1', likes: 0, liked: false }] });
  const button = fixture.nativeElement.querySelector('button') as HTMLButtonElement;
  button.click(); fixture.detectChanges();
  expect(button.disabled).toBe(true);
  expect(button.getAttribute('aria-pressed')).toBe('true');
  button.click();
  http.expectOne('/api/tracks/t1/like').flush({ message: 'down' }, { status: 500, statusText: 'Error' });
  fixture.detectChanges();
  expect(button.getAttribute('aria-pressed')).toBe('false');
  expect(button.disabled).toBe(false);
  expect(snack).toHaveBeenCalledOnce();
  http.verify();
});

// ---------- Page « Titres likés » ----------

it('protects the liked tracks route', () => {
  expect(routes.find(route => route.path === 'likes')?.canActivate).toContain(authGuard);
});

it('shows liked tracks, plays them and paginates', async () => {
  const { http } = configure();
  const play = vi.spyOn(TestBed.inject(PlayerService), 'play').mockImplementation(() => undefined);
  const fixture = TestBed.createComponent(LikesPageComponent);
  http.expectOne('/api/likes?page=1').flush({ items: [{ track: track('t1', 'Blues'), likedAt: '2026-11-29T10:00:00.000Z' }],
    page: 1, pages: 2, total: 13, limit: 12 });
  fixture.detectChanges();
  await flushMicrotasks();
  http.expectOne('/api/likes/summary?trackIds=t1').flush({ items: [{ trackId: 't1', likes: 1, liked: true }] });
  fixture.detectChanges();
  expect(fixture.nativeElement.textContent).toContain('Blues');
  expect(fixture.nativeElement.textContent).toContain('Aimé le 29 novembre 2026');
  (fixture.nativeElement.querySelector('button[aria-label="Écouter Blues"]') as HTMLButtonElement).click();
  expect(play).toHaveBeenCalledExactlyOnceWith(track('t1', 'Blues'));
  fixture.componentInstance.go(2);
  http.expectOne('/api/likes?page=2').flush({ items: [], page: 2, pages: 2, total: 12, limit: 12 });
  http.verify();
});

it('shows the empty and error states of the liked tracks page', () => {
  const { http } = configure();
  const fixture = TestBed.createComponent(LikesPageComponent);
  http.expectOne('/api/likes?page=1').flush({ items: [], page: 1, pages: 1, total: 0, limit: 12 });
  fixture.detectChanges();
  expect(fixture.nativeElement.textContent).toContain('Aucun titre liké pour le moment');
  fixture.componentInstance.load();
  http.expectOne('/api/likes?page=1').flush({ message: 'down' }, { status: 500, statusText: 'Error' });
  fixture.detectChanges();
  expect(fixture.nativeElement.querySelector('[role="alert"]').textContent).toContain('Impossible de charger');
  http.verify();
});

// ---------- Notification « like » ----------

it('describes a like notification and links to the library', () => {
  configure();
  const nav = TestBed.createComponent(NotificationsNavComponent).componentInstance;
  const notice = { id: 'n', type: 'like' as const, actor: { id: 'b', name: 'Bruno' }, targetId: 't1', createdAt: '', read: false };
  expect(nav.label(notice)).toBe('Bruno a aimé votre morceau');
  expect(nav.link(notice)).toBe('/tracks');
});

it('keeps the first requests when the like service is created by the buttons themselves', async () => {
  // Comme dans l'application : aucun code n'injecte LikeService avant le premier bouton affiché.
  TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])] });
  const http = TestBed.inject(HttpTestingController);
  const fixture = TestBed.createComponent(LibraryHost);
  fixture.detectChanges();
  await flushMicrotasks();
  http.expectOne('/api/likes/summary?trackIds=t1,t2').flush({ items: [] });
  http.verify();
});
