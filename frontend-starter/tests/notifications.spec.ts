import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { afterEach, expect, it, vi } from 'vitest';
import { NotificationsNavComponent, NOTIFICATIONS_POLL_MS } from '../src/app/components/notifications-nav/notifications-nav';
import { NotificationService } from '../src/app/shared/services/notification.service';
import { AuthService } from '../src/app/shared/services/auth.service';
import { AppNotification } from '../src/app/shared/models/notification.model';

@Component({ template: '' })
class BlankPage {}

const notice = (id: string, type: AppNotification['type'], read = false): AppNotification => ({
  id, type, read, actor: { id: 'b', name: 'Bruno Martin' }, targetId: 't', createdAt: '2026-11-29T10:00:00.000Z' });
const page = (items: AppNotification[]) => ({ items, page: 1, pages: 1, total: items.length, limit: 20 });

afterEach(() => { TestBed.resetTestingModule(); vi.restoreAllMocks(); vi.useRealTimers(); localStorage.clear(); });

function setup(unread = 2, token: string | null = 'token') {
  if (token) localStorage.setItem('gpc_token', token);
  TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting(),
    provideRouter([{ path: '**', component: BlankPage }])] });
  const fixture = TestBed.createComponent(NotificationsNavComponent), http = TestBed.inject(HttpTestingController);
  fixture.detectChanges();
  if (token) http.expectOne('/api/notifications/summary').flush({ unread });
  fixture.detectChanges();
  const bell = () => fixture.nativeElement.querySelector('button.bell') as HTMLButtonElement;
  const openPanel = (items: AppNotification[]) => {
    bell().click(); fixture.detectChanges();
    http.expectOne('/api/notifications?page=1').flush(page(items)); fixture.detectChanges();
  };
  return { fixture, component: fixture.componentInstance, http, bell, openPanel, service: TestBed.inject(NotificationService) };
}

// ---------- Unitaires : service ----------

it('calls the notification endpoints and keeps only the latest summary request', () => {
  TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
  const service = TestBed.inject(NotificationService), http = TestBed.inject(HttpTestingController);
  service.list(3).subscribe(); http.expectOne('/api/notifications?page=3').flush(page([]));
  service.markRead('n1').subscribe();
  const read = http.expectOne('/api/notifications/n1/read'); expect(read.request.method).toBe('PUT'); read.flush(null);
  service.markAllRead().subscribe();
  const all = http.expectOne('/api/notifications/read-all'); expect(all.request.method).toBe('PUT'); all.flush(null);
  service.refreshUnread(); service.refreshUnread();
  const [stale, latest] = http.match('/api/notifications/summary');
  expect(stale.cancelled).toBe(true); latest.flush({ unread: 4 });
  expect(service.unread()).toBe(4);
  service.reset(); expect(service.unread()).toBe(0);
  http.verify();
});

// ---------- Composant : cloche et panneau ----------

it('shows an accessible badge, capped at 99+', () => {
  const { fixture, bell, service } = setup(3);
  expect(bell().getAttribute('aria-label')).toBe('Notifications, 3 non lues');
  expect(fixture.nativeElement.querySelector('.badge').textContent.trim()).toBe('3');
  service.unread.set(150); fixture.detectChanges();
  expect(fixture.nativeElement.querySelector('.badge').textContent.trim()).toBe('99+');
  service.unread.set(1); fixture.detectChanges();
  expect(bell().getAttribute('aria-label')).toBe('Notifications, 1 non lue');
  service.unread.set(0); fixture.detectChanges();
  expect(fixture.nativeElement.querySelector('.badge')).toBeNull();
  expect(bell().getAttribute('aria-label')).toBe('Notifications');
});

it('opens the panel, describes each event and links to the right page', () => {
  const { fixture, bell, openPanel, http } = setup();
  openPanel([notice('1', 'jam_invitation'), notice('2', 'friend_accepted', true), notice('3', 'friend_request', true)]);
  expect(bell().getAttribute('aria-expanded')).toBe('true');
  const links = [...fixture.nativeElement.querySelectorAll('.panel a')] as HTMLAnchorElement[];
  expect(links.map(link => link.querySelector('.text > span')?.textContent?.trim())).toEqual([
    'Bruno Martin vous invite à rejoindre sa jam',
    'Bruno Martin a accepté votre demande d’ami',
    'Bruno Martin vous a envoyé une demande d’ami',
  ]);
  expect(links[0].querySelector('.avatar')?.textContent?.trim()).toBe('BM');
  expect(links.map(link => link.getAttribute('href'))).toEqual(['/jams', '/friends', '/friends']);
  expect(links[0].classList).toContain('unread');
  expect(links[1].classList).not.toContain('unread');
  http.verify();
});

it('shows an empty state and an error state', () => {
  const { fixture, bell, http } = setup(0);
  bell().click(); fixture.detectChanges();
  http.expectOne('/api/notifications?page=1').flush(page([])); fixture.detectChanges();
  expect(fixture.nativeElement.textContent).toContain('Aucune notification pour le moment');
  bell().click(); bell().click(); fixture.detectChanges();
  http.expectOne('/api/notifications?page=1').flush({ message: 'down' }, { status: 500, statusText: 'Error' }); fixture.detectChanges();
  expect(fixture.nativeElement.querySelector('[role="alert"]').textContent).toContain('Impossible de charger');
  http.verify();
});

it('marks a notification as read when it is opened, once', () => {
  const { fixture, openPanel, http, component, service } = setup(2);
  openPanel([notice('1', 'friend_request'), notice('2', 'friend_request')]);
  const link = fixture.nativeElement.querySelector('.panel a') as HTMLAnchorElement;
  component.select(component.items()[0]);
  expect(service.unread()).toBe(1);
  const request = http.expectOne('/api/notifications/1/read');
  expect(request.request.method).toBe('PUT'); request.flush(null);
  http.expectOne('/api/notifications/summary').flush({ unread: 1 });
  component.select(component.items()[0]);
  http.expectNone('/api/notifications/1/read');
  fixture.detectChanges();
  expect(link.classList).not.toContain('unread');
  http.verify();
});

it('marks everything as read and disables the action afterwards', () => {
  const { fixture, openPanel, http, component, service } = setup(2);
  openPanel([notice('1', 'friend_request'), notice('2', 'jam_invitation')]);
  component.readAll(); component.readAll();
  const request = http.expectOne('/api/notifications/read-all');
  expect(request.request.method).toBe('PUT'); request.flush(null);
  fixture.detectChanges();
  expect(service.unread()).toBe(0);
  expect(component.items().every(item => item.read)).toBe(true);
  expect((fixture.nativeElement.querySelector('.panel-head button') as HTMLButtonElement).disabled).toBe(true);
  http.verify();
});

it('closes with Escape, an outside click or a navigation', async () => {
  const { fixture, openPanel, bell, http } = setup();
  openPanel([]);
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); fixture.detectChanges();
  expect(bell().getAttribute('aria-expanded')).toBe('false');
  openPanel([]);
  fixture.nativeElement.querySelector('.panel').click(); fixture.detectChanges();
  expect(bell().getAttribute('aria-expanded')).toBe('true');
  document.body.click(); fixture.detectChanges();
  expect(bell().getAttribute('aria-expanded')).toBe('false');
  openPanel([]);
  await TestBed.inject(Router).navigateByUrl('/jams'); fixture.detectChanges();
  expect(fixture.nativeElement.querySelector('.panel')).toBeNull();
  http.expectOne('/api/notifications/summary').flush({ unread: 0 });
  http.verify();
});

// ---------- Polling et session ----------

it('polls the badge while visible, skips hidden tabs and refreshes an open panel', () => {
  vi.useFakeTimers();
  const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
  const { http, openPanel, fixture } = setup(0);
  vi.advanceTimersByTime(NOTIFICATIONS_POLL_MS);
  http.expectOne('/api/notifications/summary').flush({ unread: 1 });
  openPanel([]);
  vi.advanceTimersByTime(NOTIFICATIONS_POLL_MS);
  http.expectOne('/api/notifications/summary').flush({ unread: 1 });
  http.expectOne('/api/notifications?page=1').flush(page([notice('1', 'friend_request')]));
  visibility.mockReturnValue('hidden');
  vi.advanceTimersByTime(NOTIFICATIONS_POLL_MS);
  http.expectNone('/api/notifications/summary');
  visibility.mockReturnValue('visible');
  document.dispatchEvent(new Event('visibilitychange'));
  http.expectOne('/api/notifications/summary').flush({ unread: 1 });
  fixture.destroy();
  vi.advanceTimersByTime(NOTIFICATIONS_POLL_MS * 2);
  http.verify();
});

it('resets on logout and does not poll without a session', () => {
  vi.useFakeTimers();
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
  const { fixture, http, openPanel, service } = setup(5);
  openPanel([notice('1', 'friend_request')]);
  TestBed.inject(AuthService).token.set(null); fixture.detectChanges();
  expect(service.unread()).toBe(0);
  expect(fixture.nativeElement.querySelector('.panel')).toBeNull();
  vi.advanceTimersByTime(NOTIFICATIONS_POLL_MS);
  http.expectNone('/api/notifications/summary');
  http.verify();
});
