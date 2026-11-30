import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Jam, JamKind, JamSummary, JamState, JamCommand } from '../models/jam.model';
import { Observable, defer, map } from 'rxjs';
import { Page } from '../models/page.model';

@Injectable({ providedIn: 'root' })
export class JamService {
  private readonly http = inject(HttpClient);
  list(kind: JamKind, page = 1) { return this.http.get<Page<JamSummary>>('/api/jams', { params: { kind, page } }); }
  get(id: string) { return this.timed(this.http.get<Jam>(`/api/jams/${id}`)); }
  queue(id: string, version: number, trackIds: string[]) {
    return this.timed(this.http.put<JamState>(`/api/jams/${id}/queue`, { version, trackIds }));
  }
  command(id: string, version: number, command: JamCommand) {
    return this.timed(this.http.put<JamState>(`/api/jams/${id}/playback`, { version, ...command }));
  }
  audio(id: string, trackId: string) { return this.http.get(`/api/jams/${id}/tracks/${trackId}/audio`, { responseType: 'blob' }); }
  private timed<T>(request: Observable<T>) {
    return defer(() => {
      const start = performance.now();
      return request.pipe(map(result => ({ ...result, receivedAt: start + (performance.now() - start) / 2 })));
    });
  }
  create(name: string) { return this.http.post<{ id: string }>('/api/jams', { name }); }
  invite(id: string, userId: string) { return this.http.post<void>(`/api/jams/${id}/invitations`, { userId }); }
  accept(id: string) { return this.http.put<void>(`/api/jams/${id}/membership`, {}); }
  decline(id: string) { return this.http.delete<void>(`/api/jams/${id}/invitations/me`); }
  leave(id: string) { return this.http.delete<void>(`/api/jams/${id}/membership`); }
  removeMember(id: string, userId: string) { return this.http.delete<void>(`/api/jams/${id}/members/${userId}`); }
}
