import { HttpErrorResponse } from '@angular/common/http';
import { Component, DestroyRef, inject, output, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormControl, ReactiveFormsModule, Validators } from '@angular/forms';
import { finalize, Subscription } from 'rxjs';
import { FriendLookup } from '../../shared/models/friend.model';
import { FriendService } from '../../shared/services/friend.service';
import { UserAvatarComponent } from '../user-avatar/user-avatar';

@Component({ selector: 'app-friend-search', imports: [ReactiveFormsModule, UserAvatarComponent], templateUrl: './friend-search.html', styleUrl: './friend-search.css' })
export class FriendSearchComponent {
  private readonly friends = inject(FriendService);
  private readonly destroyRef = inject(DestroyRef);
  private request?: Subscription;
  readonly sent = output<void>();
  readonly busyChange = output<boolean>();
  readonly name = new FormControl('', { nonNullable: true, validators: [Validators.maxLength(100),
    control => control.value.trim().length >= 2 ? null : { minlength: true }] });
  readonly items = signal<FriendLookup[]>([]);
  readonly page = signal(1);
  readonly pages = signal(1);
  readonly total = signal(0);
  readonly searched = signal(false);
  readonly loading = signal(false);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly selected = signal<FriendLookup | null>(null);

  constructor() {
    this.name.valueChanges.pipe(takeUntilDestroyed()).subscribe(() => {
      this.request?.unsubscribe(); this.items.set([]); this.selected.set(null); this.searched.set(false); this.error.set('');
    });
  }
  search(page = 1): void {
    if (this.busy() || this.name.invalid || page < 1 || (page !== 1 && page > this.pages())) return;
    this.request?.unsubscribe(); this.loading.set(true); this.error.set(''); this.selected.set(null); this.items.set([]); this.searched.set(false);
    this.request = this.friends.search(this.name.value.trim(), page).pipe(takeUntilDestroyed(this.destroyRef), finalize(() => this.loading.set(false))).subscribe({
      next: result => { this.items.set(result.items); this.page.set(result.page); this.pages.set(result.pages); this.total.set(result.total); this.searched.set(true); },
      error: (error: HttpErrorResponse) => {
        console.error('[FriendSearch] Recherche HTTP', error.status);
        this.error.set(error.status === 404
          ? 'La recherche par nom n’est pas disponible sur le serveur. Redémarrez le backend pour charger la nouvelle version, puis réessayez.'
          : error.status === 0
            ? 'Impossible de joindre le serveur. Vérifiez votre connexion puis réessayez.'
            : error.status === 400 && typeof error.error?.message === 'string'
              ? error.error.message
              : 'Le serveur n’a pas pu effectuer la recherche. Veuillez réessayer dans un instant.');
      },
    });
  }
  select(result: FriendLookup): void {
    if (!this.busy() && !this.loading() && !result.relation && this.items().includes(result)) this.selected.set(result);
  }
  send(): void {
    const result = this.selected();
    if (this.busy() || this.loading() || !result || result.relation || !this.items().includes(result)) return;
    this.busy.set(true); this.busyChange.emit(true); this.name.disable({ emitEvent: false }); this.error.set('');
    this.friends.sendToUser(result.user.id).pipe(takeUntilDestroyed(this.destroyRef), finalize(() => {
      this.busy.set(false); this.name.enable({ emitEvent: false }); this.busyChange.emit(false);
    })).subscribe({
      next: () => { this.selected.set(null); this.sent.emit(); },
      error: (error: HttpErrorResponse) => {
        this.error.set([400, 404, 409].includes(error.status) && typeof error.error?.message === 'string'
          ? error.error.message : 'La demande n’a pas pu être envoyée. Réessayez.');
        if ([404, 409].includes(error.status)) { this.items.set([]); this.selected.set(null); this.searched.set(false); }
      },
    });
  }
}
