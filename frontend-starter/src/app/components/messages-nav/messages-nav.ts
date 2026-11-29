import { Component, DOCUMENT, effect, inject, untracked } from '@angular/core';
import { NavigationEnd, Router, RouterLink, RouterLinkActive } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { filter, fromEvent, timer } from 'rxjs';
import { AuthService } from '../../shared/services/auth.service';
import { MessageService } from '../../shared/services/message.service';

export const UNREAD_POLL_MS = 30000;

/** Lien « Messages » avec la pastille des conversations non lues (polling HTTP). */
@Component({ selector: 'app-messages-nav', imports: [RouterLink, RouterLinkActive], templateUrl: './messages-nav.html', styleUrl: '../friends-nav/friends-nav.css' })
export class MessagesNavComponent {
  readonly messages = inject(MessageService);
  private readonly auth = inject(AuthService);

  constructor() {
    const doc = inject(DOCUMENT);
    effect(() => {
      const token = this.auth.token();
      untracked(() => { this.messages.reset(); if (token) this.refresh(); });
    });
    inject(Router).events.pipe(filter(event => event instanceof NavigationEnd), takeUntilDestroyed()).subscribe(() => this.refresh());
    fromEvent(doc, 'visibilitychange').pipe(takeUntilDestroyed()).subscribe(() => { if (doc.visibilityState === 'visible') this.refresh(); });
    timer(UNREAD_POLL_MS, UNREAD_POLL_MS).pipe(takeUntilDestroyed()).subscribe(() => { if (doc.visibilityState === 'visible') this.refresh(); });
  }

  private refresh(): void {
    if (this.auth.token()) this.messages.refreshUnread();
  }
}
