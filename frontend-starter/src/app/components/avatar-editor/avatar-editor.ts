import { HttpErrorResponse } from '@angular/common/http';
import { Component, DestroyRef, inject, input, output, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { finalize } from 'rxjs';
import { AuthService } from '../../shared/services/auth.service';
import { User } from '../../shared/models/user.model';
import { CoverPickerComponent } from '../cover-picker/cover-picker';

@Component({ selector: 'app-avatar-editor', imports: [CoverPickerComponent], templateUrl: './avatar-editor.html', styleUrl: './avatar-editor.css' })
export class AvatarEditorComponent {
  private readonly auth = inject(AuthService);
  private readonly destroyRef = inject(DestroyRef);
  readonly user = input.required<User>();
  readonly disabled = input(false);
  readonly updated = output<User>();
  readonly busyChange = output<boolean>();
  readonly file = signal<File | null>(null);
  readonly invalid = signal(false);
  readonly busy = signal(false);
  readonly resetKey = signal(0);
  readonly error = signal('');
  readonly success = signal('');

  cancel(): void {
    if (this.busy() || this.disabled()) return;
    this.file.set(null); this.invalid.set(false); this.resetKey.update(key => key + 1);
    this.error.set(''); this.success.set('');
  }
  save(remove = false): void {
    if (this.busy() || this.disabled() || (remove ? !this.user().avatarVersion : !this.file() || this.invalid())) return;
    this.busy.set(true); this.busyChange.emit(true); this.error.set(''); this.success.set('');
    this.auth.updateAvatar(remove ? null : this.file()).pipe(takeUntilDestroyed(this.destroyRef), finalize(() => {
      this.busy.set(false); this.busyChange.emit(false);
    })).subscribe({
      next: user => {
        this.updated.emit(user); this.file.set(null); this.invalid.set(false); this.resetKey.update(key => key + 1);
        this.success.set(remove ? 'Photo de profil retirée.' : 'Photo de profil enregistrée.');
      },
      error: (error: HttpErrorResponse) => {
        console.error('[AvatarEditor] Modification HTTP', error.status);
        this.error.set([400, 409, 413].includes(error.status) && typeof error.error?.message === 'string'
          ? error.error.message : 'La photo n’a pas pu être enregistrée. Votre sélection est conservée : réessayez.');
      },
    });
  }
}
