import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { afterEach, expect, it, vi } from 'vitest';
import { FriendSearchComponent } from '../src/app/components/friend-search/friend-search';

afterEach(() => { TestBed.resetTestingModule(); vi.restoreAllMocks(); });
const first = { user: { id: 'a', name: 'Camille' }, relation: null };
const second = { user: { id: 'b', name: 'Camille' }, relation: null };
const page = { items: [first, second], page: 1, pages: 2, total: 13, limit: 12 };
function setup() {
  TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
  const fixture = TestBed.createComponent(FriendSearchComponent);
  fixture.detectChanges();
  return { fixture, component: fixture.componentInstance, http: TestBed.inject(HttpTestingController) };
}
it('validates the name, displays homonyms and sends only the confirmed user id once', () => {
  const { fixture, component, http } = setup();
  component.name.setValue(' a '); component.search(); http.expectNone(req => req.url.includes('/search'));
  component.name.setValue('  cam  '); component.search();
  http.expectOne('/api/friends/search?name=cam&page=1').flush(page); fixture.detectChanges();
  expect(fixture.nativeElement.querySelectorAll('li').length).toBe(2);
  component.send(); http.expectNone('/api/friends/requests');
  component.select(second);
  const sent = vi.fn(); component.sent.subscribe(sent);
  component.send(); component.send();
  const request = http.expectOne('/api/friends/requests');
  expect(request.request.body).toEqual({ userId: 'b' }); expect(component.name.disabled).toBe(true);
  request.flush({ id: 'r', status: 'pending' });
  expect(sent).toHaveBeenCalledOnce(); expect(component.name.enabled).toBe(true); http.verify();
});
it('cancels stale searches and clears confirmation when input or page changes', () => {
  const { component, http, fixture } = setup();
  component.name.setValue('cam'); component.search(); const stale = http.expectOne('/api/friends/search?name=cam&page=1');
  component.name.setValue('Camille'); expect(stale.cancelled).toBe(true);
  component.search(); http.expectOne('/api/friends/search?name=Camille&page=1').flush(page);
  component.select(first); component.search(2); expect(component.selected()).toBeNull();
  const pending = http.expectOne('/api/friends/search?name=Camille&page=2');
  fixture.destroy(); expect(pending.cancelled).toBe(true); http.verify();
});
it('shows existing relationships, empty results and search errors without allowing a duplicate', () => {
  const { component, http, fixture } = setup();
  component.name.setValue('cam'); component.search();
  const existing = { ...first, relation: { id: 'r', status: 'pending' as const, direction: 'incoming' as const } };
  http.expectOne('/api/friends/search?name=cam&page=1').flush({ ...page, items: [existing] });
  fixture.detectChanges(); expect(fixture.nativeElement.textContent).toContain('Demande reçue');
  component.select(existing); component.send(); http.expectNone('/api/friends/requests');
  component.search(); http.expectOne('/api/friends/search?name=cam&page=1').flush({}, { status: 500, statusText: 'Error' });
  expect(component.error()).toContain('réessayer');
  component.search(); http.expectOne('/api/friends/search?name=cam&page=1').flush({ ...page, items: [], total: 0, pages: 1 });
  fixture.detectChanges(); expect(fixture.nativeElement.textContent).toContain('Aucun utilisateur'); http.verify();
});
it('preserves a selection on a network failure but invalidates it after a relationship conflict', () => {
  const { component, http } = setup();
  component.name.setValue('cam'); component.search(); http.expectOne('/api/friends/search?name=cam&page=1').flush(page);
  component.select(first); component.send(); http.expectOne('/api/friends/requests').flush({}, { status: 500, statusText: 'Error' });
  expect(component.selected()).toEqual(first); expect(component.busy()).toBe(false);
  component.send(); http.expectOne('/api/friends/requests').flush({ message: 'Relation existante.' }, { status: 409, statusText: 'Conflict' });
  expect(component.selected()).toBeNull(); expect(component.items()).toEqual([]);
  expect(component.error()).toBe('Relation existante.'); http.verify();
});
it.each([
  [404, {}, 'Redémarrez le backend'],
  [0, {}, 'Impossible de joindre le serveur'],
  [400, { message: 'Nom invalide.' }, 'Nom invalide.'],
  [500, {}, 'Le serveur n’a pas pu effectuer la recherche'],
])('explains HTTP %s search errors and allows retry', (status, body, message) => {
  const { component, http } = setup();
  component.name.setValue('cam'); component.search();
  const request = http.expectOne('/api/friends/search?name=cam&page=1');
  if (status === 0) request.error(new ProgressEvent('error'));
  else request.flush(body, { status, statusText: 'Error' });
  expect(component.error()).toContain(message); expect(component.loading()).toBe(false);
  component.search(); http.expectOne('/api/friends/search?name=cam&page=1').flush(page);
  expect(component.error()).toBe(''); expect(component.items()).toHaveLength(2); http.verify();
});
