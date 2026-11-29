import { Routes } from '@angular/router';
import { authGuard } from './shared/guards/auth.guard';
import { guestGuard } from './shared/guards/guest.guard';
import { LoginPageComponent } from './components/login-page/login-page';
import { ProfilePageComponent } from './components/profile-page/profile-page';
import { RegisterPageComponent } from './components/register-page/register-page';
import { TracksPageComponent } from './components/tracks-page/tracks-page';
import { FriendsPageComponent } from './components/friends-page/friends-page';
import { PlaylistsPageComponent } from './components/playlists-page/playlists-page';

export const routes: Routes = [
  { path: '', pathMatch: 'full', redirectTo: 'tracks' },
  { path: 'login', component: LoginPageComponent, canActivate: [guestGuard] },
  { path: 'register', component: RegisterPageComponent, canActivate: [guestGuard] },
  { path: 'profile', component: ProfilePageComponent, canActivate: [authGuard] },
  { path: 'tracks', component: TracksPageComponent, canActivate: [authGuard] },
  { path: 'friends', component: FriendsPageComponent, canActivate: [authGuard] },
  { path: 'jams', loadComponent: () => import('./components/jams-page/jams-page').then(module => module.JamsPageComponent), canActivate: [authGuard] },
  { path: 'jams/:id', loadComponent: () => import('./components/jams-page/jams-page').then(module => module.JamsPageComponent), canActivate: [authGuard] },
  { path: 'playlists', component: PlaylistsPageComponent, canActivate: [authGuard] },
  { path: 'playlists/:id', component: PlaylistsPageComponent, canActivate: [authGuard] },
  { path: 'messages', loadComponent: () => import('./components/messages-page/messages-page').then(module => module.MessagesPageComponent), canActivate: [authGuard] },
  { path: 'messages/:id', loadComponent: () => import('./components/messages-page/messages-page').then(module => module.MessagesPageComponent), canActivate: [authGuard] },
  { path: 'likes', loadComponent: () => import('./components/likes-page/likes-page').then(module => module.LikesPageComponent), canActivate: [authGuard] },
  { path: 'stats', loadComponent: () => import('./components/stats-page/stats-page').then(module => module.StatsPageComponent), canActivate: [authGuard] },
  { path: '**', redirectTo: 'tracks' },
];
