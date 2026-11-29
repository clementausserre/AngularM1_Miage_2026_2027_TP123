import { Component, DestroyRef, DOCUMENT, ElementRef, Injector, afterNextRender, inject, signal, viewChild } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { FormControl, ReactiveFormsModule, Validators } from '@angular/forms';
import { Subscription, finalize, timer } from 'rxjs';
import { MessageService } from '../../shared/services/message.service';
import { ChatMessage, ConversationSummary, MESSAGE_MAX_LENGTH } from '../../shared/models/message.model';

export const CONVERSATION_POLL_MS = 10000;

@Component({
  imports: [RouterLink, ReactiveFormsModule],
  templateUrl: './messages-page.html',
  styleUrl: './messages-page.css',
})
export class MessagesPageComponent {
  private readonly service = inject(MessageService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly document = inject(DOCUMENT);
  private readonly injector = inject(Injector);
  private readonly thread = viewChild<ElementRef<HTMLElement>>('thread');
  private listRequest?: Subscription;
  private conversationRequest?: Subscription;
  private historyRequest?: Subscription;
  private sendRequest?: Subscription;
  private readRequest?: Subscription;

  readonly maxLength = MESSAGE_MAX_LENGTH;
  readonly id = signal<string | null>(null);
  readonly conversations = signal<ConversationSummary[]>([]);
  readonly page = signal(1);
  readonly pages = signal(1);
  readonly listLoading = signal(false);
  readonly listError = signal('');
  readonly conversation = signal<ConversationSummary | null>(null);
  readonly messages = signal<ChatMessage[]>([]);
  readonly hasOlder = signal(false);
  readonly loading = signal(false);
  readonly loadingOlder = signal(false);
  readonly sending = signal(false);
  readonly error = signal('');
  readonly readOnly = signal(false);
  readonly body = new FormControl('', { nonNullable: true, validators: [Validators.required, Validators.maxLength(MESSAGE_MAX_LENGTH)] });

  constructor() {
    inject(ActivatedRoute).paramMap.pipe(takeUntilDestroyed()).subscribe(params => {
      [this.conversationRequest, this.historyRequest, this.sendRequest, this.readRequest].forEach(request => request?.unsubscribe());
      this.id.set(params.get('id'));
      this.conversation.set(null); this.messages.set([]); this.hasOlder.set(false);
      this.error.set(''); this.readOnly.set(false); this.body.reset();
      this.loadList();
      const id = this.id();
      if (id) this.openConversation(id);
    });
    timer(CONVERSATION_POLL_MS, CONVERSATION_POLL_MS).pipe(takeUntilDestroyed()).subscribe(() => {
      if (this.document.visibilityState === 'visible') this.poll();
    });
  }

  loadList(silent = false): void {
    this.listRequest?.unsubscribe();
    if (!silent) { this.listLoading.set(true); this.listError.set(''); }
    this.listRequest = this.service.list(this.page()).pipe(takeUntilDestroyed(this.destroyRef), finalize(() => this.listLoading.set(false))).subscribe({
      next: result => {
        if (result.page > result.pages) { this.page.set(result.pages); this.loadList(silent); return; }
        this.conversations.set(result.items); this.pages.set(result.pages); this.listError.set('');
      },
      error: () => { if (!silent) this.listError.set('Impossible de charger vos conversations. Réessayez.'); },
    });
  }

  go(page: number): void {
    if (this.listLoading() || page < 1 || page > this.pages()) return;
    this.page.set(page); this.loadList();
  }

  private openConversation(id: string): void {
    this.loading.set(true);
    this.conversationRequest = this.service.get(id).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: conversation => this.conversation.set(conversation),
      error: (error: HttpErrorResponse) => { this.loading.set(false); this.error.set(this.message(error)); },
    });
    this.historyRequest = this.service.history(id).pipe(takeUntilDestroyed(this.destroyRef), finalize(() => this.loading.set(false))).subscribe({
      next: history => {
        this.messages.set(history.items); this.hasOlder.set(history.hasMore);
        this.scrollToEnd();
        this.markRead(id);
      },
      error: (error: HttpErrorResponse) => this.error.set(this.message(error)),
    });
  }

  /** Récupère uniquement les nouveaux messages de la conversation ouverte, puis actualise la liste. */
  poll(): void {
    this.loadList(true);
    const id = this.id();
    if (!id || this.loading() || this.loadingOlder() || this.sending() || !this.conversation()) return;
    const last = this.messages().at(-1);
    this.historyRequest?.unsubscribe();
    this.historyRequest = this.service.history(id, last ? { after: last.id } : {}).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: history => {
        if (this.id() !== id || !history.items.length) return;
        this.append(history.items);
        if (history.items.some(message => !message.mine)) this.markRead(id);
      },
      error: () => console.warn('[messages] Actualisation de la conversation impossible'),
    });
  }

  loadOlder(): void {
    const id = this.id(), first = this.messages()[0];
    if (!id || !first || this.loadingOlder()) return;
    this.loadingOlder.set(true);
    this.service.history(id, { before: first.id }).pipe(takeUntilDestroyed(this.destroyRef), finalize(() => this.loadingOlder.set(false))).subscribe({
      next: history => {
        if (this.id() !== id) return;
        this.messages.update(current => this.merge(history.items, current));
        this.hasOlder.set(history.hasMore);
      },
      error: (error: HttpErrorResponse) => this.error.set(this.message(error)),
    });
  }

  send(): void {
    const id = this.id(), body = this.body.value.trim();
    if (!id || !body || this.body.invalid || this.sending() || this.readOnly()) return;
    this.sending.set(true); this.error.set(''); this.body.disable();
    this.sendRequest = this.service.send(id, body).pipe(takeUntilDestroyed(this.destroyRef),
      finalize(() => { this.sending.set(false); if (!this.readOnly()) this.body.enable(); })).subscribe({
      next: message => { this.body.reset(); this.append([message]); this.loadList(true); },
      error: (error: HttpErrorResponse) => {
        if (error.status === 409) this.readOnly.set(true);
        this.error.set(this.message(error));
      },
    });
  }

  /** Entrée envoie le message, Maj+Entrée insère un retour à la ligne. */
  onKeydown(event: KeyboardEvent): void {
    if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return;
    event.preventDefault();
    this.send();
  }

  initials(name: string): string {
    return name.trim().split(/\s+/).slice(0, 2).map(part => Array.from(part)[0] ?? '').join('').toLocaleUpperCase('fr-FR');
  }

  time(value: string | null): string {
    if (!value) return '';
    const date = new Date(value);
    const today = new Date().toDateString() === date.toDateString();
    return today
      ? date.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })
      : date.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });
  }

  private markRead(id: string): void {
    this.readRequest?.unsubscribe();
    this.readRequest = this.service.markRead(id).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: () => {
        this.conversations.update(list => list.map(item => item.id === id ? { ...item, unread: false } : item));
        this.service.refreshUnread();
      },
      error: () => console.warn('[messages] Marquage comme lu impossible'),
    });
  }

  private append(items: ChatMessage[]): void {
    this.messages.update(current => this.merge(current, items));
    this.scrollToEnd();
  }

  /** Concatène deux pages chronologiques sans doublon (un envoi et un polling peuvent se croiser). */
  private merge(first: ChatMessage[], second: ChatMessage[]): ChatMessage[] {
    const seen = new Set(first.map(message => message.id));
    return [...first, ...second.filter(message => !seen.has(message.id))];
  }

  private scrollToEnd(): void {
    afterNextRender(() => {
      const element = this.thread()?.nativeElement;
      if (element) element.scrollTop = element.scrollHeight;
    }, { injector: this.injector });
  }

  private message(error: HttpErrorResponse): string {
    return [400, 404, 409].includes(error.status) && typeof error.error?.message === 'string'
      ? error.error.message : 'Opération impossible. Vérifiez votre connexion et réessayez.';
  }
}
