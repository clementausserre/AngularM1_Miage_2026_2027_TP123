import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { afterEach, expect, it, vi } from 'vitest';
import { JamSessionComponent } from '../src/app/components/jam-session/jam-session';
import { PlayerService } from '../src/app/shared/services/player.service';
import { Jam, JamState } from '../src/app/shared/models/jam.model';

const track = { id: 'one', title: 'First', originalName: 'one.wav', mimeType: 'audio/wav', size: 50, createdAt: '', visibility: 'friends' as const };
const state: JamState = { version: 3, queue: [track, { ...track, id: 'two' }], serverTime: new Date().toISOString(),
  playback: { trackId: 'one', playing: false, positionSeconds: 0, updatedAt: new Date().toISOString() } };
const jam: Jam = { id: 'room', name: 'Session', host: { id: 'host', name: 'Host' }, role: 'host', participants: [], invitations: [], createdAt: '', ...state };
afterEach(() => { TestBed.resetTestingModule(); vi.restoreAllMocks(); });
function setup(role: 'host' | 'participant' = 'host') {
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});
  const player = { stop: vi.fn() };
  TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([]), { provide: PlayerService, useValue: player }] });
  const fixture = TestBed.createComponent(JamSessionComponent);
  fixture.componentRef.setInput('jam', { ...jam, role }); fixture.detectChanges();
  return { fixture, component: fixture.componentInstance, http: TestBed.inject(HttpTestingController), player };
}
it('sends versioned host commands once and exposes conflicts without overwriting the room', () => {
  const { component, http } = setup();
  const refresh = vi.spyOn(component.refresh, 'emit');
  component.command({ action: 'play' }); component.command({ action: 'play' });
  const request = http.expectOne('/api/jams/room/playback');
  expect(request.request.body).toEqual({ version: 3, action: 'play' });
  request.flush({ message: 'Actualisez la jam.' }, { status: 409, statusText: 'Conflict' });
  expect(component.busy()).toBe(false); expect(component.error()).toContain('Actualisez');
  expect(refresh).toHaveBeenCalledOnce(); http.verify();
});
it('reorders and removes queue entries and emits the saved state', () => {
  const { component, http } = setup();
  const updated = vi.spyOn(component.updated, 'emit');
  component.move(0, 1);
  const request = http.expectOne('/api/jams/room/queue');
  expect(request.request.body).toEqual({ version: 3, trackIds: ['two', 'one'] });
  request.flush({ ...state, version: 4, queue: [...state.queue].reverse() });
  expect(updated).toHaveBeenCalledWith(expect.objectContaining({ version: 4 })); http.verify();
});
it('hides host controls and never sends participant commands', () => {
  const { component, fixture, http } = setup('participant');
  expect(fixture.nativeElement.textContent).not.toContain('Commandes de l’hôte');
  component.command({ action: 'next' }); component.setQueue([]); component.choose();
  http.expectNone(() => true); http.verify();
});
it('stops local listening after connectivity loss and on destruction', () => {
  const { component, fixture, player, http } = setup();
  component.enable(); expect(player.stop).toHaveBeenCalledOnce();
  const audio = http.expectOne('/api/jams/room/tracks/one/audio');
  fixture.componentRef.setInput('connected', false); fixture.detectChanges();
  expect(audio.cancelled).toBe(true); expect(component.audio.enabled()).toBe(false);
  component.command({ action: 'play' }); http.expectNone('/api/jams/room/playback');
  fixture.destroy(); http.verify();
});
it('advances once when the host reaches the end, but never for participants', () => {
  const { component, fixture, http } = setup();
  fixture.componentRef.setInput('jam', { ...jam, playback: { ...state.playback, playing: true } }); fixture.detectChanges();
  component.audio.enabled.set(true);
  component.ended(); component.ended();
  const request = http.expectOne('/api/jams/room/playback');
  expect(request.request.body.action).toBe('next'); request.flush(state);
  component.ended(); http.expectNone('/api/jams/room/playback'); http.verify();
});
