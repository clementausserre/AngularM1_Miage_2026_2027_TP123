import { Friendship, friendPair } from '../models/Friendship.js';

export const validVisibility = value => value === 'private' || value === 'friends';

export async function canView(resource, viewerId) {
  if (!resource) return false;
  if (String(resource.ownerId) === String(viewerId)) return true;
  return resource.visibility === 'friends' && Boolean(await Friendship.exists({
    pair: friendPair(resource.ownerId, viewerId), status: 'accepted',
  }));
}

export async function friendsFilter(viewerId) {
  const rows = await Friendship.find({ status: 'accepted', $or: [{ requester: viewerId }, { recipient: viewerId }] })
    .select('requester recipient').lean();
  const ids = rows.map(row => String(row.requester) === String(viewerId) ? row.recipient : row.requester);
  return { ownerId: { $in: ids }, visibility: 'friends' };
}

export function playlistPermissions(playlist, viewerId) {
  const isOwner = String(playlist.ownerId) === String(viewerId);
  return { isOwner, canEdit: isOwner || (playlist.visibility === 'friends' && playlist.collaborative === true) };
}
