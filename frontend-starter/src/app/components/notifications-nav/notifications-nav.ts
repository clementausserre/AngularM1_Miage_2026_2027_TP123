import { Component, DestroyRef, DOCUMENT, ElementRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { NavigationEnd, Router, RouterLink } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Subscription, filter, finalize, fromEvent, timer } from 'rxjs';
import { AuthService } from '../../shared/services/auth.service';
import { NotificationService } from '../../shared/services/notification.service';
import { AppNotification } from '../../shared/models/notification.model';

export const NOTIFICATIONS_POLL_MS = 30000;

/** Cloche de l'en-tête : pastille des non-lues et panneau des dernières notifications. */
@Component({ selector: 'app-notifications-nav', imports: [RouterLink], templateUrl: './notifications-nav.html', styleUrl: './notifications-nav.css' })
export class NotificationsNavComponent {
  readonly notifications = inject(NotificationService);
  private readonly auth = inject(AuthService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private listRequest?: Subscription;
  private readRequest?: Subscription;

  readonly open = signal(false);
  readonly items = signal<AppNotification[]>([]);
  readonly loading = signal(false);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly badge = computed(() => this.notifications.unread() > 99 ? '99+' : String(this.notifications.unread()));
  readonly buttonLabel = computed(() => {
    const unread = this.notifications.unread();
    return unread ? `Notifications, ${unread} non lue${unread > 1 ? 's' : ''}` : 'Notifications';
  });

  constructor() {
    const doc = inject(DOCUMENT);
    effect(() => {
      const token = this.auth.token();
      untracked(() => {
        this.listRequest?.unsubscribe(); this.readRequest?.unsubscribe();
        this.close(); this.items.set([]); this.notifications.reset();
        if (token) this.notifications.refreshUnread();
      });
    });
    inject(Router).events.pipe(filter(event => event instanceof NavigationEnd), takeUntilDestroyed()).subscribe(() => {
      this.close(); this.refresh();
    });
    fromEvent(doc, 'visibilitychange').pipe(takeUntilDestroyed()).subscribe(() => { if (doc.visibilityState === 'visible') this.refresh(); });
    timer(NOTIFICATIONS_POLL_MS, NOTIFICATIONS_POLL_MS).pipe(takeUntilDestroyed()).subscribe(() => {
      if (doc.visibilityState !== 'visible') return;
      this.refresh();
      if (this.open()) this.loadList(true);
    });
    fromEvent<KeyboardEvent>(doc, 'keydown').pipe(takeUntilDestroyed()).subscribe(event => {
      if (event.key === 'Escape' && this.open()) this.close();
    });
    fromEvent<MouseEvent>(doc, 'click').pipe(takeUntilDestroyed()).subscribe(event => {
      if (this.open() && !this.host.nativeElement.contains(event.target as Node)) this.close();
    });
  }

  toggle(): void {
    if (this.open()) { this.close(); return; }
    this.open.set(true);
    this.loadList();
  }

  close(): void { this.open.set(false); }

  loadList(silent = false): void {
    this.listRequest?.unsubscribe();
    if (!silent) { this.loading.set(true); this.error.set(''); }
    this.listRequest = this.notifications.list().pipe(takeUntilDestroyed(this.destroyRef), finalize(() => this.loading.set(false))).subscribe({
      next: page => { this.items.set(page.items); this.error.set(''); },
      error: () => { if (!silent) this.error.set('Impossible de charger les notifications. Réessayez.'); },
    });
  }

  /** Ouvrir une notification la marque comme lue ; la navigation est assurée par le lien. */
  select(item: AppNotification): void {
    if (item.read) return;
    this.items.update(list => list.map(entry => entry.id === item.id ? { ...entry, read: true } : entry));
    this.notifications.unread.update(count => Math.max(0, count - 1));
    this.notifications.markRead(item.id).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: () => this.notifications.refreshUnread(),
      error: () => { console.warn('[notifications] Marquage comme lu impossible'); this.notifications.refreshUnread(); },
    });
  }

  readAll(): void {
    if (this.busy() || !this.notifications.unread()) return;
    this.busy.set(true); this.error.set('');
    this.readRequest = this.notifications.markAllRead().pipe(takeUntilDestroyed(this.destroyRef), finalize(() => this.busy.set(false))).subscribe({
      next: () => {
        this.items.update(list => list.map(entry => ({ ...entry, read: true })));
        this.notifications.unread.set(0);
      },
      error: () => this.error.set('Impossible de marquer les notifications comme lues. Réessayez.'),
    });
  }

  label(item: AppNotification): string {
    const name = item.actor.name;
    switch (item.type) {
      case 'friend_request': return `${name} vous a envoyé une demande d’ami`;
      case 'friend_accepted': return `${name} a accepté votre demande d’ami`;
      case 'jam_invitation': return `${name} vous invite à rejoindre sa jam`;
      case 'like': return `${name} a aimé votre morceau`;
      case 'comment': return `${name} a commenté votre morceau`;
      // Un type ajouté plus tard côté serveur reste affichable par une ancienne version du client.
      default: return `Nouvelle activité de ${name}`;
    }
  }

  /** Page à ouvrir : un invité ne peut pas encore voir le détail de la jam, d'où la liste des invitations. */
  link(item: AppNotification): string {
    if (item.type === 'like' || item.type === 'comment') return '/tracks';
    return item.type === 'jam_invitation' ? '/jams' : '/friends';
  }

  initials(name: string): string {
    return name.trim().split(/\s+/).slice(0, 2).map(part => Array.from(part)[0] ?? '').join('').toLocaleUpperCase('fr-FR');
  }

  time(value: string): string {
    const date = new Date(value);
    return new Date().toDateString() === date.toDateString()
      ? date.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })
      : date.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });
  }

  private refresh(): void {
    if (this.auth.token()) this.notifications.refreshUnread();
  }
}
