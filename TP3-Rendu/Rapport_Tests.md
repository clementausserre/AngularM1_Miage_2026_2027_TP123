# TP3 — Rapport des tests

Première exécution le 6 octobre 2026 sur la branche `tp3-finalisation`. Dernière exécution le **16 octobre 2026** sur `main`, après l'ajout du lecteur permanent, des amis et des playlists (TD4).

Aucun test ne dépend d'un backend lancé ni de MongoDB :
- **frontend** : services réels branchés sur `HttpTestingController`, ou composants avec un `TrackService` / `MatSnackBar` simulés ;
- **backend** : serveur Express et JWT réels, accès Mongoose simulés avec `t.mock.method`.

### Résultats du 16 octobre 2026

| Commande | Résultat observé |
|---|---|
| `cd frontend-starter && npm test` (`ng test --watch=false`) | **14 fichiers, 131 tests réussis, 0 échec** |
| `cd backend && npm test` (`node --test`) | **23 tests réussis, 0 échec** (16 tests, dont 7 sous-tests dans `covers.test.js`) |
| `cd frontend-starter && npm run build` | **Compilation réussie** (`Application bundle generation complete`) |

Répartition des 131 tests frontend :

| Fichier | Tests | Contenu |
|---|---|---|
| `tracks-page.spec.ts` | 33 | upload et progression, suppression, lecture, synchronisation entre onglets, couvertures, enchaînement et playlists dans le lecteur |
| `auth-forms.spec.ts` | 13 | formulaires de connexion et d'inscription |
| `auth-return-url.spec.ts` | 13 | destinations de retour autorisées ou refusées |
| `profile-page.spec.ts` | 12 | chargement et modification du profil |
| `auth-interceptor.spec.ts` | 11 | ajout du JWT, traitement des `401` |
| `http-services.spec.ts` | 7 | requêtes HTTP de `AuthService` et `TrackService` |
| `auth-sync.spec.ts` | 7 | changement de session dans un autre onglet |
| `password-form.spec.ts` | 7 | changement de mot de passe |
| `playlists.spec.ts` | 7 | playlists (TD4) |
| `library-sync.spec.ts` | 5 | synchronisation de la bibliothèque entre onglets |
| `friends.spec.ts` | 5 | amis (TD4) |
| `covers.spec.ts` | 5 | couvertures |
| `auth-navigation.spec.ts` | 4 | guards |
| `audio-player.spec.ts` | 2 | lecteur permanent (TD4) |

### Historique

| Date | Frontend (`npm test`) | Backend |
|---|---|---|
| 6 octobre 2026 | 79 tests, 8 fichiers (vitest) | 8 tests |
| 8 octobre 2026 (fusion avec `main`) | 98 tests, 10 fichiers | 16 tests |
| 8 octobre 2026 (revue avant TD4) | 110 tests, 11 fichiers | 19 tests |
| 16 octobre 2026 | **131 tests, 14 fichiers** | **23 tests** |

## 1. Tests HTTP des services — `frontend-starter/tests/http-services.spec.ts` (nouveau)

Ces tests vérifient l'URL, la méthode, les paramètres et le corps de chaque requête. `httpMock.verify()` garantit qu'aucune requête inattendue n'est partie.

| Test | Résultat attendu | Observé |
|---|---|---|
| `AuthService.login()` envoie `POST /api/auth/login` | Méthode POST, corps `{ email, password }` ; après la réponse, token dans le signal `token` et dans `localStorage['gpc_token']`, utilisateur dans `currentUser` | ✅ |
| `AuthService.login()` après un 401 | Erreur 401 propagée ; aucun token stocké | ✅ |
| `TrackService.list(2, 5)` | `GET /api/tracks?page=2&limit=5`, page renvoyée telle quelle | ✅ |
| `TrackService.get(id)` (ajouté le 8 octobre) | `GET /api/tracks/:id` : métadonnées seules du morceau en lecture, sans téléchargement audio | ✅ |
| `TrackService.delete('abc')` | `DELETE /api/tracks/abc`, sans corps ; la réponse 204 termine l'observable | ✅ |
| `TrackService.delete()` sur une piste absente ou étrangère | Erreur 404 propagée au composant | ✅ |
| `TrackService.upload()` | `POST /api/tracks`, `reportProgress: true`, `FormData` avec `audio` (fichier) et `title` ; événements reçus dans l'ordre `Sent` → `UploadProgress (3/5)` → `Response` | ✅ |

## 2. Mission 5 — Suppression — `frontend-starter/tests/tracks-page.spec.ts`

| Test | Résultat attendu | Observé |
|---|---|---|
| Confirmation obligatoire, annulation possible | `showModal()` appelé ; aucun `delete` avant confirmation ni après annulation | ✅ |
| Suppression réussie | `delete` appelé **une seule fois** malgré un double clic ; annulation bloquée pendant l'envoi ; audio en cours libéré (`revokeObjectURL`) ; retour à la page 1 si la page devient vide puis rechargement ; dialogue fermé, focus replacé ; SnackBar « « Blues » a été supprimé. » | ✅ |
| Échec réseau (statut 0) | SnackBar « Serveur inaccessible… » ; carte et confirmation conservées pour réessayer ; pas de rechargement | ✅ |
| Piste déjà supprimée ou appartenant à un autre (404) | SnackBar « introuvable » ; confirmation fermée ; liste rechargée | ✅ |

## 3. Mission 6 — Progression de l'upload — `frontend-starter/tests/tracks-page.spec.ts`

| Test | Résultat attendu | Observé |
|---|---|---|
| Fichier invalide (vide, `.txt`, > 25 Mo) | Message d'erreur, aucune requête envoyée | ✅ (3 cas) |
| Upload unique et réinitialisation | Un seul envoi malgré deux soumissions ; titre nettoyé ; champ fichier vidé ; retour à la page 1 | ✅ |
| Progression | `Sent` → aucun pourcentage ; 6/10 → 60 % ; 10/10 → 100 % mais pas encore de succès ; succès seulement à la réponse du serveur | ✅ |
| Taille inconnue, erreur puis nouvel essai | Pourcentage `null` si `total` est absent ; après une erreur, progression effacée, sélection conservée ; nouvel envoi possible | ✅ |
| Échec serveur 400 | « Import refusé… », sélection conservée, titre réactivé | ✅ |

## 4. Tests backend — `backend/test/security.test.js` (nouveau, extension facultative)

| Test | Résultat attendu | Observé |
|---|---|---|
| Sans JWT, sans préfixe `Bearer`, JWT invalide, JWT signé avec un autre secret | 401 dans les quatre cas, MongoDB jamais interrogé | ✅ |
| Upload sans fichier | 400 « Fichier audio requis », aucun `Track.create` | ✅ |
| Upload `text/plain` | 400 « Format audio non accepté », aucun `Track.create` | ✅ |
| `GET /api/tracks?page=2&limit=3` | Requête Mongo `{ ownerId }`, tri `createdAt` décroissant, `skip(3)`, `limit(3)`, sans `storedName` ; réponse `page: 2, limit: 3, total: 7, pages: 3`, `id` à la place de `_id` | ✅ |
| `limit=999` | Plafonné à 20 | ✅ |
| Piste d'un autre utilisateur | 404 sur `GET /api/tracks/:id/audio` et sur `DELETE /api/tracks/:id` ; filtre envoyé à Mongo `{ _id, ownerId: <utilisateur du JWT> }` | ✅ |

Ces tests s'ajoutent à `api.test.js` (santé, schémas) et à `password.test.js` (changement de mot de passe), qui passent toujours.

## 5. Tests existants non modifiés

Ils passent tous : `auth-forms`, `auth-interceptor` (l'en-tête `Authorization: Bearer …` est bien ajouté), `auth-navigation` (le guard redirige un visiteur sans token), `auth-return-url`, `password-form`, `profile-page` et les tests audio de `tracks-page`.

## 6. Synchronisation entre onglets (amélioration, 8 octobre 2026)

Un ajout ou une suppression dans un onglet met à jour la bibliothèque des autres onglets sans clic sur « Actualiser ». Le mécanisme repose sur `BroadcastChannel` (onglets du même navigateur) et sur `visibilitychange` (retour sur l'onglet).

`frontend-starter/tests/library-sync.spec.ts` (nouveau), avec un faux `BroadcastChannel` et un faux `document` :

| Test | Résultat attendu | Observé |
|---|---|---|
| Notification après une modification | Message `'changed'` sur le canal `gpc-library`, sans aucune donnée | ✅ |
| Message reçu par un onglet visible | Demande de rechargement émise | ✅ |
| Onglet caché | Pas de rechargement tant qu'il est caché ; rechargement au retour sur l'onglet | ✅ |
| Fermeture de l'application | Canal fermé | ✅ |
| Navigateur sans `BroadcastChannel` | Pas d'erreur ; rechargement au retour sur l'onglet conservé | ✅ |

`frontend-starter/tests/tracks-page.spec.ts` (tests ajoutés) :

| Test | Résultat attendu | Observé |
|---|---|---|
| Notification des autres onglets | Envoyée uniquement après un upload réussi (pas pendant la progression) et après une suppression réussie | ✅ |
| Échec d'upload ou suppression en 404 | Aucune notification | ✅ |
| Rechargement silencieux | Nouvelle requête `list`, sans « Chargement… » ; ancienne liste visible jusqu'à la réponse, puis remplacée | ✅ |
| Échec du rechargement silencieux | Liste conservée, aucun message d'erreur | ✅ |
| Page courante disparue (pistes supprimées ailleurs) | Bascule automatique sur la dernière page existante | ✅ |
| Destruction de la page | Plus aucun rechargement | ✅ |

Vérification manuelle à faire, avec le backend connecté et deux onglets sur « Mes morceaux » côte à côte :
- importer une piste dans le premier : elle apparaît dans le second ;
- la supprimer : elle disparaît du second.

## 7. Preuves Network

Réalisées le 16 octobre 2026, avec le backend connecté à MongoDB Atlas (les premières tentatives avaient échoué car l'IP n'était pas autorisée). Le token est masqué sur chaque capture.

- [x] Capture d'une requête `DELETE /api/tracks/:id` → 204 après confirmation : [Suppression_DELETE.png](Capture_Network/Suppression_DELETE.png)
- [x] Capture de l'upload `POST /api/tracks` (multipart) et de la barre de progression, en « 3G » : [Upload_Progression.png](Capture_Network/Upload_Progression.png)
- [x] Console : aucune erreur venant de l'application, aucun mot de passe ni JWT affiché. Seule ligne rouge : `GET /favicon.ico 404`, requête automatique du navigateur (le projet n'a pas d'icône).

Les captures du TP2 (pagination, upload multipart, lecture authentifiée) sont dans [`TP2-Rendu/Capture_Network/`](../TP2-Rendu/Capture_Network/) et commentées dans [`TP2-Rendu/Questions.md`](../TP2-Rendu/Questions.md).

## 8. Corrections de la revue avant TD4 — 8 octobre 2026

Résultats exécutés après correction : **110 tests frontend dans 11 fichiers,
19 tests backend, tous réussis ; compilation Angular réussie**.

| Vérification ajoutée | Résultat observé |
|---|---|
| Configuration JWT absente, vide ou ancienne valeur de secours | Refus explicite, y compris en environnement de test ; les suites utilisent des secrets aléatoires |
| Inscription : types invalides, nom trop court, email invalide, mot de passe > 72 octets | `400` avant MongoDB et avant hachage |
| Limite exacte avec ASCII, accents et emojis | 72 octets acceptés ; dépassement refusé ; espaces du mot de passe conservés |
| Email déjà utilisé, y compris conflit d'index concurrent | `409` |
| Session changée ou supprimée dans un autre onglet | Profil vidé, requêtes en cours annulées, nouvel état de session adopté puis rechargement |
| Événement storage obsolète, clé sans rapport et retour sur un onglet caché | Valeur courante utilisée ; préférences sans rapport ignorées ; rattrapage au retour |
| Réponse de profil reçue après déconnexion | Ancien utilisateur non restauré |
| Couverture modifiée ou retirée | Notification des autres onglets et actualisation du lecteur sans requête audio supplémentaire |
| Morceau en lecture hors de la page affichée | Lecture de ses seules métadonnées via `GET /api/tracks/:id` |
| Morceau devenu inaccessible | `404` : arrêt et libération du lecteur ; erreur temporaire : lecture conservée |
| Métadonnées HTTP | JWT et propriétaire contrôlés ; noms internes de fichiers jamais retournés |

Vérification navigateur automatisée supplémentaire avec
`node .cover-browser-check.mjs` : **réussie** sur Chrome sans fenêtre, avec deux
onglets, un serveur Express temporaire et MongoDB simulé. Vérification des requêtes
multipart authentifiées, modification/suppression de couverture, mise à jour de
la couverture du lecteur sans changement de son URL audio, séparation des données
lors d'un changement de compte et redirection après déconnexion dans l'autre
onglet. Le fichier audio est une fixture synthétique ; cet essai ne valide pas
la qualité de lecture d'un véritable morceau. Les fichiers temporaires sont
nettoyés à la fin.

Ces résultats complètent les captures Network réalisées avec Atlas
(section 7).

## 9. Tests ajoutés avec le TD4 — 8 et 9 octobre 2026

Ces fonctionnalités dépassent le TP3, mais leurs tests font partie des suites lancées ci-dessus. Les tests du TP3 (sections 1 à 4) passent toujours après ces ajouts.

**Frontend**

| Fichier | Ce qui est vérifié | Observé |
|---|---|---|
| `audio-player.spec.ts` | Le lecteur permanent s'arrête à la déconnexion ou quand la session change | ✅ (2 cas) |
| `tracks-page.spec.ts` (lecteur) | Enchaînement automatique sur la page suivante et arrêt au dernier morceau ; annulation d'un enchaînement en attente ; nouvel essai après échec ; reprise du même morceau sans nouveau téléchargement ; lecture d'une playlist dans son ordre, morceau manquant sauté | ✅ |
| `friends.spec.ts` | Route protégée ; recherche confirmée avant envoi, recherche obsolète annulée ; doublon refusé ; acceptation avec mise à jour de la pastille ; confirmation conservée si la suppression échoue | ✅ (5 tests) |
| `playlists.spec.ts` | Routes protégées ; réordonnancement avec la version attendue ; conflit d'édition signalé ; lecture via le lecteur partagé ; arrêt seulement si la playlist active est supprimée ; création puis navigation ; ajout sans double soumission | ✅ (7 tests) |

**Backend**

| Fichier | Ce qui est vérifié | Observé |
|---|---|---|
| `friends.test.js` | Index uniques (codes, paires) ; cycle HTTP complet des amis, confidentialité, validation, requêtes concurrentes | ✅ |
| `playlists.test.js` | Limites du schéma et doublons ; cycle HTTP des playlists privées, ordre, éditions concurrentes, morceaux supprimés | ✅ |
| `registration.test.js` | Secret JWT obligatoire ; validation de l'inscription (types, limite de 72 octets UTF-8) avant persistance et hachage | ✅ |
| `security.test.js` (ajout) | Métadonnées d'une piste : JWT exigé, propriétaire contrôlé, noms de fichiers internes jamais renvoyés | ✅ |

## 10. Photo de profil et recherche d'amis par nom — 30 novembre 2026

Vérification complète : **212 tests frontend réussis** (22 fichiers),
**69 tests backend réussis**, **build Angular réussi**. Les avertissements
jsdom sur `HTMLMediaElement.pause/load` déjà présents n'empêchent pas les tests.

| Fichier | Vérifications ajoutées | Observé |
|---|---|---|
| `frontend-starter/tests/avatars.spec.ts` | Validation et aperçu local, multipart avec JWT, doubles soumissions, mise à jour du profil partagé, conservation après échec, remplacement/retrait, libération des Blob, annulation à la destruction et déconnexion, réponse d'ancienne session ignorée | ✅ 6 tests |
| `frontend-starter/tests/friend-search.spec.ts` | Nom invalide, homonymes distincts, confirmation par identifiant, pagination, annulation des recherches obsolètes, absence de résultats, relations existantes, erreurs et conflits | ✅ 4 tests |
| `backend/test/avatars.test.js` | Schéma et sérialisation publique ; cycle HTTP avec vrais fichiers multipart et Sharp : droits, taille/type/contenu, dimensions, transformation WebP, remplacement, retrait, conflit et nettoyage après échec | ✅ 2 tests |
| `backend/test/friend-search.test.js` | Recherche partielle sans casse, caractères regex littéraux, validation, pagination, exclusion de soi, données privées absentes, demandes par identifiant, doublons et demandes croisées | ✅ 1 test |

Les tests existants de recherche par code ami et d'édition du nom continuent
de passer. La persistance est simulée ; aucun test n'utilise MongoDB Atlas.
Les tests d'images emploient un répertoire temporaire isolé, nettoyé à la fin.

Le parcours Chrome automatisé `backend/scripts/check-profile-friends-browser.mjs`
a également réussi avec le vrai build Angular et Express : aperçu sans upload,
enregistrement de photo, persistance au rechargement, remplacement et retrait,
recherche de deux homonymes, sélection et confirmation, affichage de la demande
existante. Les événements Network confirment les méthodes/URL et la présence
de l'authentification pour les photos et les amis. Aucun débordement horizontal
de page ou de dialogue aux largeurs 390 et 900 pixels ; aucune exception JavaScript.
Les comptes et MongoDB sont simulés pour ce parcours aussi.

Reproduction depuis la racine, après `npm run build` dans `frontend-starter` :

```bash
node backend/scripts/check-profile-friends-browser.mjs
```

Chrome doit être installé ; `CHROME_PATH` permet d'indiquer un autre chemin.

### Correction du message de recherche après installation

Le backend resté lancé avant l'ajout des routes répondait `404 Cannot GET
/api/friends/search`. Après son redémarrage, la recherche authentifiée renvoie
200 directement sur le port 3000 et via le proxy Angular sur le port 4200,
avec la base configurée. Aucune donnée utilisateur n'a été modifiée par cette
vérification. Le frontend distingue désormais route absente (404), connexion
impossible, saisie refusée (400) et erreur serveur. Les **8 tests ciblés** de
`friend-search.spec.ts` passent, ainsi que le build Angular ; les 4 nouveaux cas
vérifient les messages et la possibilité de réessayer.

### Bio et modification de photo depuis l'avatar

Suites complètes : **220 tests frontend** (23 fichiers) et **72 tests backend**
réussis, build Angular réussi. Les nouveaux cas de `profile-page.spec.ts` et
`profile-avatar-dialog.spec.ts` couvrent la bio (chargement, modification,
effacement, limite de 500 caractères, annulation, conservation après erreur),
son affichage comme texte et l'ouverture de l'éditeur depuis les initiales.
Fermer la fenêtre détruit l'éditeur sans perdre les brouillons du profil ;
la fermeture est bloquée pendant un upload.

`backend/test/profile.test.js` vérifie la validation des types, le schéma,
la compatibilité des comptes existants et des mises à jour du nom seul,
les modifications partielles, l'effacement et l'identité issue du JWT.

Le parcours Chrome isolé vérifie l'enregistrement de bio et sa présence après
rechargement, la fenêtre photo accessible depuis l'avatar, le remplacement et
le retrait de photo, le retour du focus au bouton et le profil aux largeurs
390 et 900 pixels. Après l'ajustement du focus, les **16 tests ciblés du profil**,
le build et le parcours Chrome ont été relancés avec succès.
