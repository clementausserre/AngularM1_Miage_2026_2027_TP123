import { Injectable, inject, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Subscription } from 'rxjs';
import { Page } from '../models/page.model';
import { ChatMessage, ConversationSummary, HistoryCursor, MessageHistory } from '../models/message.model';

@Injectable({ providedIn: 'root' })
export class MessageService {
  private readonly http = inject(HttpClient);
  private summaryRequest?: Subscription;
  /** Nombre de conversations non lues, affiché dans la navigation. */
  readonly unread = signal(0);

  list(page = 1) { return this.http.get<Page<ConversationSummary>>('/api/conversations', { params: { page } }); }
  summary() { return this.http.get<{ unread: number }>('/api/conversations/summary'); }
  open(userId: string) { return this.http.post<ConversationSummary>('/api/conversations', { userId }); }
  get(id: string) { return this.http.get<ConversationSummary>(`/api/conversations/${id}`); }
  history(id: string, cursor: HistoryCursor = {}) {
    const params: Record<string, string> = {};
    if (cursor.before) params['before'] = cursor.before;
    if (cursor.after) params['after'] = cursor.after;
    return this.http.get<MessageHistory>(`/api/conversations/${id}/messages`, { params });
  }
  send(id: string, body: string) { return this.http.post<ChatMessage>(`/api/conversations/${id}/messages`, { body }); }
  markRead(id: string) { return this.http.put<void>(`/api/conversations/${id}/read`, {}); }

  /** Rafraîchit la pastille ; une requête plus récente annule la précédente. */
  refreshUnread(): void {
    this.summaryRequest?.unsubscribe();
    this.summaryRequest = this.summary().subscribe({
      next: result => this.unread.set(result.unread),
      error: () => console.warn('[messages] Pastille des non-lus indisponible'),
    });
  }

  reset(): void {
    this.summaryRequest?.unsubscribe();
    this.unread.set(0);
  }
}
