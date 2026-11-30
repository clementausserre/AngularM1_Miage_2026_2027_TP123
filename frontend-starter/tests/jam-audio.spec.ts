import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { afterEach, expect, it, vi } from 'vitest';
import { JamAudioService, jamPosition } from '../src/app/shared/services/jam-audio.service';
import { JamState } from '../src/app/shared/models/jam.model';

const state: JamState = { version: 1, queue: [], serverTime: '2026-11-30T12:00:05Z', receivedAt: 1000,
  playback: { trackId: 'one', playing: true, positionSeconds: 10, updatedAt: '2026-11-30T12:00:00Z' } };
afterEach(() => { TestBed.resetTestingModule(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
function setup() {
  TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting(), JamAudioService] });
  const service = TestBed.inject(JamAudioService), http = TestBed.inject(HttpTestingController);
  vi.spyOn(performance, 'now').mockReturnValue(2000);
  vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:jam'), revokeObjectURL: vi.fn() });
  const element = { currentTime: 0, duration: 120, readyState: 1, paused: true, ended: false,
    play: vi.fn().mockResolvedValue(undefined), pause: vi.fn(), load: vi.fn(), removeAttribute: vi.fn() };
  service.attach(element as unknown as HTMLAudioElement);
  return { service, http, element };
}
it('uses server elapsed time plus monotonic network time, without the device clock', () => {
  expect(jamPosition(state, 2000)).toBe(16);
  expect(jamPosition({ ...state, playback: { ...state.playback, playing: false } }, 5000)).toBe(10);
});
it('requires a gesture, catches up after download and corrects drift without downloading again', () => {
  const { service, http, element } = setup();
  service.sync('room', state); http.expectNone('/api/jams/room/tracks/one/audio');
  service.enable(); http.expectOne('/api/jams/room/tracks/one/audio').flush(new Blob(['audio']));
  service.apply(); expect(element.currentTime).toBe(16); expect(element.play).toHaveBeenCalled();
  element.currentTime = 15.9; element.paused = false;
  service.sync('room', state); expect(element.currentTime).toBe(15.9);
  element.currentTime = 3; service.sync('room', state); expect(element.currentTime).toBe(16);
  http.verify();
});
it('applies host pause and seek, and ignores an older response', () => {
  const { service, http, element } = setup();
  service.sync('room', state); service.enable(); http.expectOne('/api/jams/room/tracks/one/audio').flush(new Blob(['audio']));
  const paused = { ...state, version: 2, playback: { ...state.playback, playing: false, positionSeconds: 8, updatedAt: state.serverTime } };
  service.sync('room', paused); expect(element.currentTime).toBe(8); expect(element.pause).toHaveBeenCalled();
  service.sync('room', state); expect(element.currentTime).toBe(8); http.verify();
});
it('cancels downloads on a track switch or departure and releases object URLs', () => {
  const { service, http } = setup();
  service.sync('room', state); service.enable();
  const old = http.expectOne('/api/jams/room/tracks/one/audio');
  service.sync('room', { ...state, version: 2, playback: { ...state.playback, trackId: 'two' } });
  expect(old.cancelled).toBe(true);
  http.expectOne('/api/jams/room/tracks/two/audio').flush(new Blob(['audio']));
  service.stop(); expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:jam');
  expect(service.url()).toBe(''); expect(service.enabled()).toBe(false); http.verify();
});
it('offers a retry after browser autoplay refusal and HTTP errors', async () => {
  const { service, http, element } = setup();
  service.sync('room', state); service.enable();
  http.expectOne('/api/jams/room/tracks/one/audio').flush(null, { status: 503, statusText: 'Unavailable' });
  expect(service.error()).not.toBe('');
  service.enable(); http.expectOne('/api/jams/room/tracks/one/audio').flush(new Blob(['audio']));
  element.play.mockRejectedValueOnce(new DOMException('Denied', 'NotAllowedError'));
  service.apply(); await Promise.resolve(); expect(service.blocked()).toBe(true);
  service.enable(); await Promise.resolve(); expect(service.blocked()).toBe(false); http.verify();
});
