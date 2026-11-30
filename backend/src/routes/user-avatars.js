import path from 'node:path';
import { Router } from 'express';
import { isObjectIdOrHexString } from 'mongoose';
import { User } from '../models/User.js';
import { COVERS, uploadAvatar, prepareCover, removeFiles, uploadError } from '../middleware/track-upload.js';

/** Same validated image pipeline and disk lifecycle as track covers. */
export function userAvatarsRouter(auth) {
  const router = Router();
  router.use(['/me/avatar', '/:id/avatar'], auth,
    (_req, res, next) => { res.set('Cache-Control', 'private, no-store'); next(); });
  const ownProfile = async (req, res, next) => {
    try {
      req.profile = await User.findById(req.auth.sub).select('+avatar.storedName');
      if (!req.profile) return res.status(404).json({ message: 'Utilisateur inconnu.' });
      next();
    } catch (error) { next(error); }
  };
  const filter = req => ({ _id: req.auth.sub, ...(req.profile.avatar
    ? { 'avatar.version': req.profile.avatar.version } : { avatar: null }) });

  router.put('/me/avatar', ownProfile, uploadAvatar, async (req, res, next) => {
    let avatar, committed = false;
    try {
      avatar = await prepareCover(req.file);
      const user = await User.findOneAndUpdate(filter(req), { $set: { avatar } }, { new: true, runValidators: true });
      if (!user) throw uploadError('La photo a changé. Actualisez votre profil puis réessayez.', 409);
      committed = true;
      if (req.profile.avatar) await removeFiles([path.join(COVERS, req.profile.avatar.storedName)]);
      res.json(user.toPublic());
    } catch (error) { next(error); }
    finally {
      await removeFiles([req.file?.path, !committed && avatar ? path.join(COVERS, avatar.storedName) : null]);
    }
  });
  router.delete('/me/avatar', ownProfile, async (req, res, next) => {
    try {
      const user = await User.findOneAndUpdate(filter(req), { $set: { avatar: null } }, { new: true, runValidators: true });
      if (!user) throw uploadError('La photo a changé. Actualisez votre profil puis réessayez.', 409);
      if (req.profile.avatar) await removeFiles([path.join(COVERS, req.profile.avatar.storedName)]);
      res.json(user.toPublic());
    } catch (error) { next(error); }
  });
  router.get('/:id/avatar', async (req, res, next) => {
    try {
      if (!isObjectIdOrHexString(req.params.id)) return res.status(404).json({ message: 'Photo introuvable.' });
      const user = await User.findById(req.params.id).select('avatar +avatar.storedName');
      if (!user?.avatar) return res.status(404).json({ message: 'Photo introuvable.' });
      res.set('X-Content-Type-Options', 'nosniff').type('image/webp');
      res.sendFile(path.join(COVERS, user.avatar.storedName), error => {
        if (error) {
          console.error('[avatars] Lecture impossible', { code: error.code });
          if (!res.headersSent) {
            if (error.code === 'ENOENT' || error.status === 404) return res.status(404).json({ message: 'Photo introuvable.' });
            next(error);
          }
        }
      });
    } catch (error) { next(error); }
  });
  return router;
}
