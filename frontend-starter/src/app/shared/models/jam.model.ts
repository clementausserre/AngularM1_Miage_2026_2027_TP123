import { FriendPerson } from './friend.model';
import { Track } from './track.model';

export type JamKind = 'joined' | 'invitations';
export interface JamSummary {
  id: string;
  name: string;
  host: FriendPerson;
  createdAt: string;
  role: 'host' | 'participant' | 'invited';
}
export interface Jam extends JamSummary {
  participants: FriendPerson[];
  invitations: FriendPerson[];
  version?: number;
  queue?: Track[];
  playback?: JamPlayback;
  serverTime?: string;
  receivedAt?: number;
}
export interface JamPlayback { trackId: string | null; playing: boolean; positionSeconds: number; updatedAt: string; }
export interface JamState { version: number; queue: Track[]; playback: JamPlayback; serverTime: string; receivedAt?: number; }
export interface JamCommand { action: 'select' | 'play' | 'pause' | 'seek' | 'next'; trackId?: string; positionSeconds?: number; }
