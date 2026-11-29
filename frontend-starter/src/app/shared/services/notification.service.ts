import { Injectable, inject, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Subscription } from 'rxjs';
import { Page } from '../models/page.model';
import { AppNotification } from '../models/notification.model';

@Injectable({ providedIn: 'root' })
export class NotificationService {
  private readonly http = inject(HttpClient);
  private summaryRequest?: Subscription;
  /** Nombre de notifications non lues, affiché sur la cloche. */
  readonly unread = signal(0);

  list(page = 1) { return this.http.get<Page<AppNotification>>('/api/notifications', { params: { page } }); }
  summary() { return this.http.get<{ unread: number }>('/api/notifications/summary'); }
  markRead(id: string) { return this.http.put<void>(`/api/notifications/${id}/read`, {}); }
  markAllRead() { return this.http.put<void>('/api/notifications/read-all', {}); }

  /** Rafraîchit la pastille ; une requête plus récente annule la précédente. */
  refreshUnread(): void {
    this.summaryRequest?.unsubscribe();
    this.summaryRequest = this.summary().subscribe({
      next: result => this.unread.set(result.unread),
      error: () => console.warn('[notifications] Pastille indisponible'),
    });
  }

  reset(): void {
    this.summaryRequest?.unsubscribe();
    this.unread.set(0);
  }
}
