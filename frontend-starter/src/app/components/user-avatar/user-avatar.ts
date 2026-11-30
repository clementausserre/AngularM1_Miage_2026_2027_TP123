import { Component, computed, effect, inject, input, signal } from '@angular/core';
import { AuthService } from '../../shared/services/auth.service';

@Component({ selector: 'app-user-avatar', templateUrl: './user-avatar.html', styleUrl: './user-avatar.css' })
export class UserAvatarComponent {
  private readonly auth = inject(AuthService);
  readonly userId = input.required<string>();
  readonly name = input.required<string>();
  readonly version = input<string | null | undefined>(null);
  readonly url = signal('');
  readonly initials = computed(() => this.name().trim().split(/\s+/).slice(0, 2)
    .map(part => Array.from(part)[0] ?? '').join('').toLocaleUpperCase('fr-FR'));

  constructor() {
    effect(onCleanup => {
      const id = this.userId(), version = this.version();
      const token = this.auth.token(); // Release the previous account's image when the session changes.
      this.url.set('');
      if (!version || !id || !token) return;
      let objectUrl = '';
      const request = this.auth.avatar(id).subscribe({
        next: blob => { if (blob.size) { objectUrl = URL.createObjectURL(blob); this.url.set(objectUrl); } },
        error: () => this.url.set(''),
      });
      onCleanup(() => { request.unsubscribe(); if (objectUrl) URL.revokeObjectURL(objectUrl); });
    });
  }
}
