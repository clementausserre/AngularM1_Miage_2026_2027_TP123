import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AvatarEditorComponent } from '../src/app/components/avatar-editor/avatar-editor';
import { UserAvatarComponent } from '../src/app/components/user-avatar/user-avatar';
import { AuthService } from '../src/app/shared/services/auth.service';
import { authInterceptor } from '../src/app/shared/interceptors/auth.interceptor';

const user = { id: 'a', name: 'Camille Martin', email: 'private@example.com', createdAt: '', avatarVersion: 'v1' };
beforeEach(() => {
  let count = 0;
  vi.stubGlobal('URL', class extends URL {
    static override createObjectURL = vi.fn(() => `blob:avatar-${++count}`);
    static override revokeObjectURL = vi.fn();
  });
  TestBed.configureTestingModule({ providers: [provideHttpClient(withInterceptors([authInterceptor])), provideHttpClientTesting(), provideRouter([])] });
  TestBed.inject(AuthService).token.set('credential');
});
afterEach(() => { TestBed.resetTestingModule(); vi.unstubAllGlobals(); vi.restoreAllMocks(); localStorage.clear(); });

it('loads an authenticated image and revokes URLs on replacement, removal and destruction', () => {
  const http = TestBed.inject(HttpTestingController), fixture = TestBed.createComponent(UserAvatarComponent);
  fixture.componentRef.setInput('userId', user.id); fixture.componentRef.setInput('name', user.name); fixture.detectChanges();
  expect(fixture.nativeElement.textContent).toContain('CM'); http.expectNone('/api/users/a/avatar');
  fixture.componentRef.setInput('version', 'v1'); fixture.detectChanges();
  const request = http.expectOne('/api/users/a/avatar');
  expect(request.request.headers.get('Authorization')).toBe('Bearer credential'); expect(request.request.responseType).toBe('blob');
  request.flush(new Blob(['image'])); fixture.detectChanges();
  expect(fixture.nativeElement.querySelector('img').src).toBe('blob:avatar-1');
  fixture.componentRef.setInput('version', 'v2'); fixture.detectChanges();
  expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:avatar-1');
  http.expectOne('/api/users/a/avatar').flush(new Blob(['replacement']));
  fixture.componentRef.setInput('version', null); fixture.detectChanges();
  expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:avatar-2'); expect(fixture.nativeElement.textContent).toContain('CM');
  fixture.componentRef.setInput('version', 'v3'); fixture.detectChanges();
  const pending = http.expectOne('/api/users/a/avatar'); fixture.destroy(); expect(pending.cancelled).toBe(true); http.verify();
});
it('falls back to initials when the photo cannot be loaded', () => {
  const fixture = TestBed.createComponent(UserAvatarComponent), http = TestBed.inject(HttpTestingController);
  fixture.componentRef.setInput('userId', 'a'); fixture.componentRef.setInput('name', user.name); fixture.componentRef.setInput('version', 'v1'); fixture.detectChanges();
  http.expectOne('/api/users/a/avatar').flush(new Blob(), { status: 404, statusText: 'Not Found' }); fixture.detectChanges();
  expect(fixture.nativeElement.textContent).toContain('CM'); http.verify();
});
it('releases the photo on logout without making an unauthenticated image request', () => {
  const fixture = TestBed.createComponent(UserAvatarComponent), http = TestBed.inject(HttpTestingController);
  fixture.componentRef.setInput('userId', 'a'); fixture.componentRef.setInput('name', user.name); fixture.componentRef.setInput('version', 'v1'); fixture.detectChanges();
  http.expectOne('/api/users/a/avatar').flush(new Blob(['photo'])); fixture.detectChanges();
  TestBed.inject(AuthService).logout(); fixture.detectChanges();
  expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:avatar-1'); expect(fixture.nativeElement.textContent).toContain('CM');
  http.expectNone('/api/users/a/avatar'); http.verify();
});
function editor() {
  const fixture = TestBed.createComponent(AvatarEditorComponent);
  fixture.componentRef.setInput('user', user); fixture.detectChanges();
  const input: HTMLInputElement = fixture.nativeElement.querySelector('input[type=file]');
  const choose = (file: File) => { Object.defineProperty(input, 'files', { configurable: true, value: [file] }); input.dispatchEvent(new Event('change')); fixture.detectChanges(); };
  return { fixture, component: fixture.componentInstance, choose, http: TestBed.inject(HttpTestingController) };
}
it('validates files, previews locally, saves multipart once and updates the shared profile', () => {
  const { component, choose, http, fixture } = editor();
  choose(new File([], 'empty.png', { type: 'image/png' })); component.save(); http.expectNone('/api/users/me/avatar');
  choose(new File(['svg'], 'bad.svg', { type: 'image/svg+xml' })); expect(component.invalid()).toBe(true);
  const file = new File(['photo'], 'portrait.png', { type: 'image/png' }); choose(file);
  http.expectNone('/api/users/me/avatar'); expect(fixture.nativeElement.querySelector('img').src).toBe('blob:avatar-1');
  component.save(); component.save(); const request = http.expectOne('/api/users/me/avatar');
  expect(request.request.method).toBe('PUT'); expect(request.request.body.get('avatar')).toBe(file);
  request.flush({ ...user, avatarVersion: 'v2' }); fixture.detectChanges();
  expect(TestBed.inject(AuthService).currentUser()?.avatarVersion).toBe('v2'); expect(component.file()).toBeNull();
  expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:avatar-1'); expect(component.success()).toContain('enregistrée'); http.verify();
});
it('preserves selected files after failure, supports retry and removes the saved avatar', () => {
  const { component, choose, http, fixture } = editor();
  const file = new File(['photo'], 'portrait.png', { type: 'image/png' }); choose(file); component.save();
  http.expectOne('/api/users/me/avatar').flush({}, { status: 500, statusText: 'Error' });
  expect(component.file()).toBe(file); expect(component.busy()).toBe(false); expect(component.error()).toContain('conservée');
  component.save(); http.expectOne('/api/users/me/avatar').flush({ ...user, avatarVersion: 'v2' });
  component.save(true); const remove = http.expectOne('/api/users/me/avatar'); expect(remove.request.method).toBe('DELETE');
  remove.flush({ ...user, avatarVersion: null }); fixture.detectChanges();
  expect(TestBed.inject(AuthService).currentUser()?.avatarVersion).toBeNull(); http.verify();
});
it('cancels a local selection without sending and ignores responses from a previous session', () => {
  const { component, choose, http, fixture } = editor();
  choose(new File(['photo'], 'portrait.png', { type: 'image/png' })); component.cancel(); fixture.detectChanges();
  expect(component.file()).toBeNull(); expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:avatar-1'); http.expectNone('/api/users/me/avatar');
  choose(new File(['photo'], 'portrait.png', { type: 'image/png' })); component.save();
  const request = http.expectOne('/api/users/me/avatar'); TestBed.inject(AuthService).logout();
  request.flush({ ...user, avatarVersion: 'v2' }); expect(TestBed.inject(AuthService).currentUser()).toBeNull();
  expect(component.success()).toBe(''); http.verify();
});
