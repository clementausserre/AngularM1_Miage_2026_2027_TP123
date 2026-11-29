import { FriendPerson } from './friend.model';

/** Conversation privée telle que listée par `GET /api/conversations`. */
export interface ConversationSummary {
  id: string;
  user: FriendPerson;
  lastMessageAt: string | null;
  lastPreview: string;
  lastFromMe: boolean;
  unread: boolean;
}

export interface ChatMessage {
  id: string;
  senderId: string;
  mine: boolean;
  body: string;
  createdAt: string;
}

/** Page d'historique, toujours dans l'ordre chronologique. */
export interface MessageHistory {
  items: ChatMessage[];
  hasMore: boolean;
}

export interface HistoryCursor {
  before?: string;
  after?: string;
}

export const MESSAGE_MAX_LENGTH = 2000;
