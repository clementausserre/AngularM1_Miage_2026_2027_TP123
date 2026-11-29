import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap, provideRouter } from '@angular/router';
import { BehaviorSubject } from 'rxjs';
import { afterEach, expect, it, vi } from 'vitest';
import { MessagesPageComponent, CONVERSATION_POLL_MS } from '../src/app/components/messages-page/messages-page';
import { MessagesNavComponent, UNREAD_POLL_MS } from '../src/app/components/messages-nav/messages-nav';
import { FriendsPageComponent } from '../src/app/components/friends-page/friends-page';
import { MessageService } from '../src/app/shared/services/message.service';
import { AuthService } from '../src/app/shared/services/auth.service';
import { ChatMessage, ConversationSummary } from '../src/app/shared/models/message.model';
import { routes } from '../src/app/routes';
import { authGuard } from '../src/app/shared/guards/auth.guard';

const id = 'c'.repeat(24);
const conversation: ConversationSummary = { id, user: { id: 'b'.repeat(24), name: 'Bruno Martin' },
  lastMessageAt: '2026-11-29T10:00:00.000Z', lastPreview: 'Salut', lastFromMe: false, unread: true };
const message = (n: number, mine = false): ChatMessage => ({ id: n.toString(16).padStart(24, '0'), senderId: mine ? 'me' : 'b',
  mine, body: `Message ${n}`, createdAt: '2026-11-29T10:00:00.000Z' });
const page = <T>(items: T[], current = 1, pages = 1) => ({ items, page: current, pages, total: items.length, limit: 12 });

afterEach(() => { TestBed.resetTestingModule(); vi.restoreAllMocks(); vi.useRealTimers(); localStorage.clear(); });

function setup(open: string | null = null, history: ChatMessage[] = [message(1), message(2, true)], hasMore = false) {
  const params = new BehaviorSubject(convertToParamMap(open ? { id: open } : {}));
  TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([]),
    { provide: ActivatedRoute, useValue: { paramMap: params } }] });
  const fixture = TestBed.createComponent(MessagesPageComponent), http = TestBed.inject(HttpTestingController);
  http.expectOne('/api/conversations?page=1').flush(page([conversation]));
  if (open) {
    http.expectOne(`/api/conversations/${open}`).flush(conversation);
    http.expectOne(`/api/conversations/${open}/messages`).flush({ items: history, hasMore });
    const read = http.expectOne(`/api/conversations/${open}/read`);
    expect(read.request.method).toBe('PUT'); read.flush(null);
    http.expectOne('/api/conversations/summary').flush({ unread: 0 });
  }
  fixture.detectChanges();
  return { fixture, component: fixture.componentInstance, http, params, service: TestBed.inject(MessageService) };
}

// ---------- Unitaires : routes et service ----------

it('protects the messages routes', () => {
  for (const path of ['messages', 'messages/:id']) expect(routes.find(route => route.path === path)?.canActivate).toContain(authGuard);
});

it('builds message service requests with optional cursors', () => {
  TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
  const service = TestBed.inject(MessageService), http = TestBed.inject(HttpTestingController);
  service.history(id).subscribe(); http.expectOne(`/api/conversations/${id}/messages`).flush({ items: [], hasMore: false });
  service.history(id, { before: 'x' }).subscribe(); http.expectOne(`/api/conversations/${id}/messages?before=x`).flush({ items: [], hasMore: false });
  service.history(id, { after: 'y' }).subscribe(); http.expectOne(`/api/conversations/${id}/messages?after=y`).flush({ items: [], hasMore: false });
  service.list(2).subscribe(); http.expectOne('/api/conversations?page=2').flush(page([]));
  service.open('friend').subscribe();
  const open = http.expectOne('/api/conversations');
  expect(open.request.method).toBe('POST'); expect(open.request.body).toEqual({ userId: 'friend' }); open.flush(conversation);
  service.refreshUnread(); service.refreshUnread();
  const summaries = http.match('/api/conversations/summary');
  expect(summaries[0].cancelled).toBe(true);
  summaries[1].flush({ unread: 3 });
  expect(service.unread()).toBe(3);
  http.verify();
});

// ---------- Composant : liste, conversation, envoi ----------

it('lists conversations with their preview and unread marker', () => {
  const { fixture, http } = setup();
  const text = fixture.nativeElement.textContent;
  expect(text).toContain('Bruno Martin'); expect(text).toContain('Salut'); expect(text).toContain('Sélectionnez une conversation');
  expect(fixture.nativeElement.querySelector('a.unread')).not.toBeNull();
  http.verify();
});

it('shows an empty state without conversations', () => {
  const params = new BehaviorSubject(convertToParamMap({}));
  TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([]),
    { provide: ActivatedRoute, useValue: { paramMap: params } }] });
  const fixture = TestBed.createComponent(MessagesPageComponent), http = TestBed.inject(HttpTestingController);
  http.expectOne('/api/conversations?page=1').flush(page([]));
  fixture.detectChanges();
  expect(fixture.nativeElement.textContent).toContain('Aucune conversation pour le moment');
  http.verify();
});

it('opens a conversation, renders both sides and marks it as read', () => {
  const { fixture, component, http, service } = setup(id);
  const bubbles = fixture.nativeElement.querySelectorAll('.bubble');
  expect(bubbles.length).toBe(2);
  expect(bubbles[1].classList).toContain('mine');
  expect(component.conversations()[0].unread).toBe(false);
  expect(service.unread()).toBe(0);
  http.verify();
});

it('sends a trimmed message once, appends it and refreshes the list', () => {
  const { component, http } = setup(id);
  component.body.setValue('  Tu viens ?  '); component.send(); component.send();
  const request = http.expectOne(`/api/conversations/${id}/messages`);
  expect(request.request.method).toBe('POST'); expect(request.request.body).toEqual({ body: 'Tu viens ?' });
  expect(component.body.disabled).toBe(true);
  request.flush({ ...message(3, true), body: 'Tu viens ?' });
  http.expectOne('/api/conversations?page=1').flush(page([conversation]));
  expect(component.messages().at(-1)?.body).toBe('Tu viens ?');
  expect(component.body.value).toBe(''); expect(component.body.enabled).toBe(true);
  http.verify();
});

it('sends with Enter but not with Shift+Enter', () => {
  const { component, http } = setup(id);
  component.body.setValue('Ligne');
  const shift = new KeyboardEvent('keydown', { key: 'Enter', shiftKey: true });
  component.onKeydown(shift); http.expectNone(`/api/conversations/${id}/messages`);
  const enter = new KeyboardEvent('keydown', { key: 'Enter', cancelable: true });
  component.onKeydown(enter);
  expect(enter.defaultPrevented).toBe(true);
  http.expectOne(`/api/conversations/${id}/messages`).flush(message(3, true));
  http.expectOne('/api/conversations?page=1').flush(page([conversation]));
  http.verify();
});

it('switches to read-only when the friendship has ended', () => {
  const { component, fixture, http } = setup(id);
  component.body.setValue('Encore là ?'); component.send();
  http.expectOne(`/api/conversations/${id}/messages`).flush({ message: 'Vous n’êtes plus amis.' }, { status: 409, statusText: 'Conflict' });
  fixture.detectChanges();
  expect(component.readOnly()).toBe(true);
  expect(fixture.nativeElement.querySelector('textarea')).toBeNull();
  expect(fixture.nativeElement.textContent).toContain('lecture seule');
  component.send(); http.expectNone(`/api/conversations/${id}/messages`);
  http.verify();
});

it('loads older messages before the first one without duplicates', () => {
  const { component, fixture, http } = setup(id, [message(5), message(6)], true);
  fixture.detectChanges();
  expect(fixture.nativeElement.textContent).toContain('Afficher les messages précédents');
  component.loadOlder();
  http.expectOne(`/api/conversations/${id}/messages?before=${message(5).id}`).flush({ items: [message(4), message(5)], hasMore: false });
  expect(component.messages().map(item => item.body)).toEqual(['Message 4', 'Message 5', 'Message 6']);
  expect(component.hasOlder()).toBe(false);
  http.verify();
});

// ---------- Fonctionnel côté navigateur : polling ----------

it('polls only new messages while visible and marks incoming ones as read', () => {
  vi.useFakeTimers();
  const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
  const { component, http, fixture } = setup(id);
  vi.advanceTimersByTime(CONVERSATION_POLL_MS);
  http.expectOne('/api/conversations?page=1').flush(page([conversation]));
  http.expectOne(`/api/conversations/${id}/messages?after=${message(2).id}`).flush({ items: [message(3)], hasMore: false });
  http.expectOne(`/api/conversations/${id}/read`).flush(null);
  http.expectOne('/api/conversations/summary').flush({ unread: 0 });
  expect(component.messages().map(item => item.body)).toEqual(['Message 1', 'Message 2', 'Message 3']);

  visibility.mockReturnValue('hidden');
  vi.advanceTimersByTime(CONVERSATION_POLL_MS);
  http.expectNone('/api/conversations?page=1');
  fixture.destroy(); visibility.mockReturnValue('visible');
  vi.advanceTimersByTime(CONVERSATION_POLL_MS * 2);
  http.verify();
});

// ---------- Navigation : pastille des non-lus ----------

it('shows the unread badge, refreshes it periodically and clears it on logout', () => {
  vi.useFakeTimers();
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
  localStorage.setItem('gpc_token', 'token');
  TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])] });
  const fixture = TestBed.createComponent(MessagesNavComponent), http = TestBed.inject(HttpTestingController);
  fixture.detectChanges();
  http.expectOne('/api/conversations/summary').flush({ unread: 2 });
  fixture.detectChanges();
  expect(fixture.nativeElement.textContent).toContain('2');
  expect(fixture.nativeElement.querySelector('[aria-label="2 conversations non lues"]')).not.toBeNull();
  vi.advanceTimersByTime(UNREAD_POLL_MS);
  http.expectOne('/api/conversations/summary').flush({ unread: 0 });
  fixture.detectChanges();
  expect(fixture.nativeElement.querySelector('span')).toBeNull();
  TestBed.inject(AuthService).token.set(null);
  fixture.detectChanges();
  vi.advanceTimersByTime(UNREAD_POLL_MS);
  http.expectNone('/api/conversations/summary');
  http.verify();
});

// ---------- Intégration page amis → messagerie ----------

it('opens the conversation from the friends list with the « Écrire » button', () => {
  TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])] });
  const fixture = TestBed.createComponent(FriendsPageComponent), http = TestBed.inject(HttpTestingController);
  const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
  fixture.detectChanges();
  http.expectOne('/api/friends?kind=accepted&page=1').flush(page([{ id: 'r', status: 'accepted', createdAt: '', user: conversation.user }]));
  http.expectOne('/api/friends/code').flush({ code: 'GPC-ABCD-2345' });
  fixture.detectChanges();
  const button = [...fixture.nativeElement.querySelectorAll('button')]
    .find((item: unknown) => (item as HTMLButtonElement).textContent?.trim() === 'Écrire') as HTMLButtonElement;
  button.click(); button.click();
  const request = http.expectOne('/api/conversations');
  expect(request.request.body).toEqual({ userId: conversation.user.id });
  request.flush(conversation);
  expect(navigate).toHaveBeenCalledExactlyOnceWith(['/messages', id]);
  http.verify();
});
