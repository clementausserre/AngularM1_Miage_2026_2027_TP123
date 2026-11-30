import { canView, friendsFilter, validVisibility } from './services/sharing-access.js';
import express from "express";
import cors from "cors";
import multer from "multer";
import jwt from "jsonwebtoken";
import path from "node:path";
import { User } from "./models/User.js";
import { Track, publicTrack } from "./models/Track.js";
import { UPLOADS, COVERS, removeFiles } from "./middleware/track-upload.js";
import { registerCoverRoutes } from "./routes/track-covers.js";
import { validatePasswordChange } from './middleware/validate-password-change.js';
import { validateRegistration } from './middleware/validate-registration.js';
import { readJwtSecret } from './config/jwt-secret.js';
import { friendsRouter } from './routes/friends.js';
import { playlistsRouter } from './routes/playlists.js';
import { jamsRouter } from './routes/jams.js';
import { messagesRouter } from './routes/messages.js';
import { notificationsRouter } from './routes/notifications.js';
import { playsRouter } from './routes/plays.js';
import { likesRouter } from './routes/likes.js';
import { Like } from './models/Like.js';
import { commentsRouter } from './routes/comments.js';
import { userAvatarsRouter } from './routes/user-avatars.js';
import { validateProfile } from './middleware/validate-profile.js';
import { Comment } from './models/Comment.js';

// Ce secret reste côté serveur. Il ne doit jamais être copié dans Angular.
const SECRET = readJwtSecret();

/**
 * Crée un jeton JWT contenant uniquement l'identité nécessaire à l'API.
 * Le mot de passe n'est jamais placé dans le token. `sub` signifie subject
 * et contient l'identifiant MongoDB de l'utilisateur.
 */
function token(user) {
  console.log(`[auth] Création d'un token pour l'utilisateur ${user.id}`);
  return jwt.sign({ sub: user.id, email: user.email, sessionVersion: user.sessionVersion ?? 0 }, SECRET, {
    expiresIn: "2h",
  });
}

/** Middleware Express qui protège les routes privées. */
async function auth(req, res, next) {
  const raw = req.headers.authorization;

  // Le token est transmis dans l'en-tête Authorization sous la forme
    // "Authorization: Bearer <token>". Le préfixe "Bearer " est obligatoire pour que
    // le middleware sache qu'il s'agit d'un JWT et non d'un autre type de jeton.
  if (!raw?.startsWith("Bearer ")) {
    console.warn(`[auth] Authorization absente pour ${req.method} ${req.path}`);
    return res.status(401).json({ message: "Authentification requise" });
  }

  try {
    // jwt.verify vérifie la signature et la date d'expiration du token.
    // On ne logue jamais sa valeur, car un JWT permettrait une usurpation.
    req.auth = jwt.verify(raw.slice(7), SECRET);
    console.log(`[auth] Token accepté pour ${req.auth.sub}`);
  } catch (error) {
    console.error("[auth] Token invalide ou expiré", error);
    return res.status(401).json({ message: "Jeton invalide ou expiré" });
  }
  try {
    const user = await User.findById(req.auth.sub).select('+sessionVersion');
    if (!user || (req.auth.sessionVersion ?? 0) !== (user.sessionVersion ?? 0)) {
      return res.status(401).json({ message: 'Session révoquée. Veuillez vous reconnecter.' });
    }
    next();
  } catch {
    console.error('[auth] Vérification de session indisponible');
    return res.status(503).json({ message: 'Service temporairement indisponible' });
  }
}

/**
 * Construit l'application Express sans ouvrir de port.
 * Cette séparation permet au serveur réel et aux tests de créer la même
 * application. Le port est ouvert uniquement dans server.js.
 */
export function createApp() {
  const app = express();

  // Journaliser la fin de chaque requête permet de suivre méthode, URL,
  // statut et durée sans exposer les corps contenant des mots de passe.
  app.use((req, res, next) => {
    const startedAt = Date.now();
    res.on("finish", () => {
      console.log(
        `[http] ${req.method} ${req.originalUrl} -> ${res.statusCode} (${Date.now() - startedAt} ms)`,
      );
    });
    next();
  });

  // CORS est nécessaire pour que le frontend Angular puisse appeler l'API.
  // C'est-à-dire que le navigateur autorise les requêtes cross-origin depuis localhost:4200.
  // Dans un vrai projet, il est recommandé de limiter les origines autorisées.
  app.use(cors());

  // Express ne gère pas nativement le JSON : ce middleware transforme le corps JSON en objet JavaScript 
  // accessible via req.body.
  // Il est placé avant les routes pour que toutes les requêtes JSON soient traitées.
  app.use(express.json());
  app.use('/api/tracks', (_req, res, next) => { res.set('Cache-Control', 'private, no-store'); next(); });
  app.use('/api/friends', friendsRouter(auth));
  app.use('/api/users', userAvatarsRouter(auth));
  app.use('/api/playlists', playlistsRouter(auth));
  app.use('/api/jams', jamsRouter(auth));
  app.use('/api/conversations', messagesRouter(auth));
  app.use('/api/notifications', notificationsRouter(auth));
  app.use('/api/plays', playsRouter(auth));
  app.use('/api', likesRouter(auth));
  app.use('/api', commentsRouter(auth));

  /** Endpoint public utilisé pour vérifier que l'API répond. */
  app.get("/api/health", (_req, res) => {
    console.log("[health] Vérification de l'API");
    res.json({ status: "ok" });
  });

  /** Requête POST pour "insertion" de donnée.
   * Inscrit un utilisateur et renvoie un token avec ses données publiques. 
   * @param {Object} req - La requête HTTP.
   * @param {Object} res - La réponse HTTP.
   * @param {Function} next - La fonction de middleware suivante.
   */
  app.post("/api/auth/register", validateRegistration, async (req, res, next) => {
    try {
      const { name, email, password } = req.body || {};
      console.log(`[auth] Tentative d'inscription pour ${email || "email absent"}`);

      // Vérifie si l'email est déjà utilisé avant de créer un nouvel utilisateur.
      if (await User.exists({ email: String(email).toLowerCase() })) {
        console.warn(`[auth] Email déjà utilisé : ${email}`);
        return res.status(409).json({ message: "Email déjà utilisé" });
      }

      // Crée l'utilisateur et le stocke dans MongoDB. Le mot de passe est haché
      // par le hook pre('validate') défini dans le schéma Mongoose.
      const user = await User.create({ name, email, password });
      console.log(`[auth] Utilisateur créé : ${user.id}`);
      res.status(201).json({ token: token(user), user: user.toPublic() });
    } catch (error) {
      console.error("[auth] Erreur pendant l'inscription", { name: error.name, code: error.code });
      if (error.code === 11000) return res.status(409).json({ message: 'Email déjà utilisé' });
      next(error);
    }
  });

  /** Vérifie les identifiants et ouvre une session JWT. Les identifiants sont envoyés dans le corps de la 
   * requête par un HTTP POST. */
  app.post("/api/auth/login", async (req, res, next) => {
    try {
        // req.body est déjà un objet JavaScript grâce au middleware express.json() placé plus haut.
        // il contient les champs email et password envoyés par le frontend Angular.
      const email = String(req.body?.email || "").toLowerCase();
      console.log(`[auth] Tentative de connexion pour ${email || "email absent"}`);

      // Sélectionne le mot de passe haché pour vérifier les identifiants.
      // User est un modèle Mongoose qui correspond au schéma défini dans models/User.js.
      // on envoie les requête à MongoDB via cet objet. Le mot de passe haché est stocké dans 
      // passwordHash, mais il n'est pas renvoyé par défaut dans les requêtes pour 
      // des raisons de sécurité.
      const user = await User.findOne({ email }).select("+passwordHash +sessionVersion");

      if (!user || !(await user.verifyPassword(req.body?.password || ""))) {
        console.warn(`[auth] Identifiants incorrects pour ${email}`);
        return res.status(401).json({ message: "Identifiants incorrects" });
      }

      console.log(`[auth] Connexion réussie : ${user.id}`);
      res.json({ token: token(user), user: user.toPublic() });
    } catch (error) {
      console.error("[auth] Erreur pendant la connexion", error);
      next(error);
    }
  });

  /** Retourne le profil public de l'utilisateur identifié par le JWT. 
   * Les paramètres sont :
   * @param auth - Le middleware qui vérifie le JWT et ajoute req.auth. 
   * @param {Object} req - La requête HTTP.
   * @param {Object} res - La réponse HTTP.
   * @param {Function} next - La fonction de middleware suivante.
  */
  app.get("/api/users/me", auth, async (req, res, next) => {
    try {
        // req.auth.sub contient l'identifiant MongoDB de l'utilisateur 
        // extrait du JWT par le middleware auth. ici req.auth est un objet ajouté par le middleware 
        // auth à la requête, et sub est la propriété qui contient l'identifiant de l'utilisateur.
      const user = await User.findById(req.auth.sub);
      if (!user) {
        console.warn(`[user] Profil introuvable : ${req.auth.sub}`);
        return res.status(404).json({ message: "Utilisateur inconnu" });
      }

      console.log(`[user] Profil envoyé : ${user.id}`);
      res.json(user.toPublic());
    } catch (error) {
      console.error("[user] Erreur de lecture du profil", error);
      next(error);
    }
  });

  /** Modifie le nom et/ou la bio de l'utilisateur connecté. */
  app.put("/api/users/me", auth, validateProfile, async (req, res, next) => {
    try {
      const user = await User.findByIdAndUpdate(
        req.auth.sub,
        { $set: req.profileChanges },
        { new: true, runValidators: true },
      );

      if (!user) {
        console.warn(`[user] Mise à jour impossible : ${req.auth.sub}`);
        return res.status(404).json({ message: "Utilisateur inconnu" });
      }

      console.log(`[user] Profil mis à jour : ${user.id}`);
      res.json(user.toPublic());
    } catch (error) {
      console.error("[user] Erreur de mise à jour du profil", error);
      next(error);
    }
  });

  app.put('/api/users/me/password', auth, validatePasswordChange, async (req, res) => {
    const { currentPassword, newPassword } = req.body ?? {};
    try {
      const user = await User.findById(req.auth.sub).select('+passwordHash');
      if (!user) return res.status(401).json({ message: 'Session invalide' });
      if (!(await user.verifyPassword(currentPassword))) {
        return res.status(403).json({ message: 'Mot de passe actuel incorrect' });
      }
      if (await user.verifyPassword(newPassword)) {
        return res.status(400).json({ message: 'Le nouveau mot de passe doit être différent.' });
      }
      const result = await user.replacePassword(newPassword);
      if (result.modifiedCount !== 1) {
        return res.status(409).json({ message: 'Le mot de passe a déjà changé. Reconnectez-vous.' });
      }
      console.info('[user] Mot de passe modifié et anciennes sessions révoquées');
      return res.sendStatus(204);
    } catch {
      console.error('[user] Échec du changement de mot de passe');
      return res.status(500).json({ message: 'Impossible de modifier le mot de passe' });
    }
  });

  /** Bibliothèque personnelle, ou morceaux partagés par les amis acceptés. */
  app.get("/api/tracks", auth, async (req, res, next) => {
    try {
      const page = Math.max(1, Number(req.query.page) || 1);
      const limit = Math.min(20, Math.max(1, Number(req.query.limit) || 5));
      if (req.query.scope !== undefined && !['mine', 'friends'].includes(req.query.scope)) return res.status(400).json({ message: 'Visibilité invalide.' });
      const filter = req.query.scope === 'friends' ? await friendsFilter(req.auth.sub) : { ownerId: req.auth.sub };

      console.log(`[tracks] Lecture page=${page}, limit=${limit}, user=${req.auth.sub}`);

      // La lecture des pistes et le comptage total sont parallélisés pour réduire la latence.
      // on utilise Promise.all pour exécuter les deux opérations en parallèle. 
      // Track.find() récupère les pistes de l'utilisateur avec pagination, 
      // tandis que Track.countDocuments() compte le nombre total de pistes pour cet utilisateur.
      // Promise.all attend que les deux opérations soient terminées avant de continuer et les résultats
        // sont stockés dans les variables items et total.
      const [items, total] = await Promise.all([
        Track.find(filter)
          .sort({ createdAt: -1 })
          .skip((page - 1) * limit)
          .limit(limit)
          .select("-storedName")
          .lean(),
        Track.countDocuments(filter),
      ]);

      // items.map(track) crée un nouveau tableau publicItems en transformant chaque piste pour inclure 
      // uniquement les champs nécessaires à l'API.
      // L'identifiant MongoDB (_id) est converti en chaîne de caractères (id) pour être plus lisible 
      // côté frontend.
      // Le champ _id (généré par MongoDB) est supprimé pour éviter de l'exposer dans la réponse JSON.
      const publicItems = items.map(publicTrack);

      console.log(`[tracks] ${publicItems.length} piste(s) envoyée(s) sur ${total}`);

      // envoi de la réponse JSON avec les pistes publiques, la page actuelle, la limite par page, 
      // le nombre total de pistes et le nombre total de pages.
      res.json({
        items: publicItems,
        page,
        limit,
        total,
        pages: Math.max(1, Math.ceil(total / limit)),
      });
    } catch (error) {
      console.error("[tracks] Erreur de pagination", error);
      next(error);
    }
  });

  app.put('/api/tracks/:id/visibility', auth, (req, res, next) => {
    if (!validVisibility(req.body?.visibility)) return res.status(400).json({ message: 'Visibilité invalide.' });
    next();
  }, async (req, res, next) => {
    try {
      const track = await Track.findOneAndUpdate({ _id: req.params.id, ownerId: req.auth.sub },
        { $set: { visibility: req.body.visibility } }, { new: true, runValidators: true });
      if (!track) return res.status(404).json({ message: 'Piste inconnue' });
      res.json(publicTrack(track));
    } catch (error) { next(error); }
  });

  registerCoverRoutes(app, auth);

  /** Metadata for the playing track, including when it is outside the current page. */
  app.get('/api/tracks/:id', auth, async (req, res, next) => {
    try {
      const track = await Track.findOne({ _id: req.params.id }).select('-storedName -cover.storedName');
      if (!await canView(track, req.auth.sub)) return res.status(404).json({ message: 'Piste inconnue' });
      res.json(publicTrack(track));
    } catch (error) {
      console.error('[tracks] Lecture des métadonnées impossible', { name: error.name });
      next(error);
    }
  });

  /** Envoie le contenu binaire après contrôle de la visibilité. */
  app.get("/api/tracks/:id/audio", auth, async (req, res, next) => {
    try {
      const track = await Track.findOne({
        _id: req.params.id,
      }).select("+storedName +cover.storedName");

      if (!await canView(track, req.auth.sub)) {
        console.warn(`[tracks] Audio introuvable ou interdit : ${req.params.id}`);
        return res.status(404).json({ message: "Piste inconnue" });
      }

      const audioPath = path.join(UPLOADS, track.storedName);
      res.type(track.mimeType);
      // Ce callback permet de loguer le succès ou l'erreur du transfert.
      res.sendFile(audioPath, (error) => {
        if (error) {
          console.error(`[tracks] Erreur d'envoi audio ${track.id}`, error);
          if (!res.headersSent) next(error);
          return;
        }
        console.log(`[tracks] Audio envoyé : ${track.id}`);
      });
    } catch (error) {
      console.error("[tracks] Erreur de préparation du flux audio", error);
      next(error);
    }
  });

  /** Supprime la métadonnée et le fichier physique correspondant. */
  app.delete("/api/tracks/:id", auth, async (req, res, next) => {
    try {
      const track = await Track.findOneAndDelete({
        _id: req.params.id,
        ownerId: req.auth.sub,
      }).select("+storedName +cover.storedName");

      if (!track) {
        console.warn(`[tracks] Suppression impossible : ${req.params.id}`);
        return res.status(404).json({ message: "Piste inconnue" });
      }

      // Les likes d'un morceau supprimé n'ont plus d'objet ; un échec n'empêche pas la suppression.
      await Like.deleteMany({ trackId: track._id }).catch(error =>
        console.error('[tracks] Nettoyage des likes impossible', { name: error.name }));
      // Même chose pour ses commentaires.
      await Comment.deleteMany({ trackId: track._id }).catch(error =>
        console.error('[tracks] Nettoyage des commentaires impossible', { name: error.name }));

      const cleaned = await removeFiles([
        path.join(UPLOADS, track.storedName),
        track.cover ? path.join(COVERS, track.cover.storedName) : null,
      ]);
      if (!cleaned) {
        return res.status(500).json({ message: 'Morceau retiré, mais nettoyage des fichiers incomplet. Actualisez la bibliothèque.' });
      }

      res.status(204).end();
    } catch (error) {
      console.error("[tracks] Erreur de suppression", error);
      next(error);
    }
  });

  /** Gestionnaire central des erreurs connues de l'application. */
  app.use((error, _req, res, next) => {
    // Parser errors may contain the entire request body, including passwords.
    console.error('[error] Échec HTTP', { name: error?.name, status: error?.status ?? 500 });
    if (error?.type === 'entity.parse.failed') {
      return res.status(400).json({ message: 'Corps JSON invalide' });
    }

    if (error?.uploadValidation) {
      return res.status(error.status).json({ message: error.message });
    }
    if (error instanceof multer.MulterError) {
      if (error.field === 'avatar' || _req.path === '/api/users/me/avatar') {
        return res.status(error.code === 'LIMIT_FILE_SIZE' ? 413 : 400).json({ message:
          error.code === 'LIMIT_FILE_SIZE' ? 'La photo dépasse la limite de 5 Mo.' : 'Envoyez uniquement une photo dans le champ avatar.' });
      }
      const tooLarge = error.code === 'LIMIT_FILE_SIZE';
      return res.status(tooLarge ? 413 : 400).json({ message: tooLarge
        ? (error.field === 'cover' ? 'La couverture dépasse la taille autorisée (5 Mo maximum).' : 'Le fichier audio dépasse la limite de 25 Mo.')
        : 'Envoi invalide : un audio, une couverture facultative et un titre sont autorisés.' });
    }
    if (error?.name === "ValidationError") {
      return res.status(400).json({ message: error.message });
    }
    if (error?.name === "CastError") {
      return res.status(404).json({ message: "Ressource inconnue" });
    }

    res.status(500).json({ message: 'Erreur interne du serveur.' });
  });

  return app;
}
