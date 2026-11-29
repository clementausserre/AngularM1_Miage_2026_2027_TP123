import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { CommentList, TrackComment } from '../models/comment.model';

@Injectable({ providedIn: 'root' })
export class CommentService {
  private readonly http = inject(HttpClient);

  list(trackId: string) { return this.http.get<CommentList>(`/api/tracks/${trackId}/comments`); }

  add(trackId: string, body: string, timestampSeconds: number | null) {
    return this.http.post<TrackComment>(`/api/tracks/${trackId}/comments`,
      timestampSeconds === null ? { body } : { body, timestampSeconds: Math.round(timestampSeconds * 10) / 10 });
  }

  remove(id: string) { return this.http.delete<void>(`/api/comments/${id}`); }
}
