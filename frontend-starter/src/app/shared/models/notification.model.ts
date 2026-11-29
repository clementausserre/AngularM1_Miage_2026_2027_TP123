import { FriendPerson } from './friend.model';

export type NotificationType = 'friend_request' | 'friend_accepted' | 'jam_invitation' | 'like' | 'comment';

/** Notification telle que renvoyée par `GET /api/notifications`. */
export interface AppNotification {
  id: string;
  type: NotificationType;
  actor: FriendPerson;
  targetId: string | null;
  createdAt: string;
  read: boolean;
}
