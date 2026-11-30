/** Only explicitly provided profile fields may be changed. */
export function validateProfile(req, res, next) {
  const body = req.body;
  if (!body || typeof body !== 'object' || Array.isArray(body)
    || (!Object.hasOwn(body, 'name') && !Object.hasOwn(body, 'bio'))) {
    return res.status(400).json({ message: 'Indiquez un nom ou une bio à modifier.' });
  }
  const changes = {};
  if (Object.hasOwn(body, 'name')) {
    if (typeof body.name !== 'string' || body.name.trim().length < 2) {
      return res.status(400).json({ message: 'Le nom doit contenir au moins 2 caractères.' });
    }
    changes.name = body.name.trim();
  }
  if (Object.hasOwn(body, 'bio')) {
    if (typeof body.bio !== 'string' || body.bio.length > 500) {
      return res.status(400).json({ message: 'La bio doit être un texte de 500 caractères maximum.' });
    }
    changes.bio = body.bio.trim();
  }
  req.profileChanges = changes;
  next();
}
