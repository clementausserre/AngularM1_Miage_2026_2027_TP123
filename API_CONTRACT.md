# Contrat HTTP - TP1

Base : `/api`. Sauf inscription et connexion, envoyer `Authorization: Bearer <token>`.

## Partage entre amis et playlists collaboratives — 30 novembre 2026

Cette section remplace les restrictions « propriétaire uniquement » des lectures
décrites dans les sections historiques ci-dessous. Les écritures sur les fichiers
et la suppression des morceaux restent réservées au propriétaire.

`Track.visibility` et `Playlist.visibility` valent `private` ou `friends`.
Les anciens documents sans ce champ restent privés, sans migration.
`friends` donne accès à **tous les amis acceptés du propriétaire**, dans les deux
sens de la relation ; une demande en attente ne donne aucun accès. Le contrôle
est refait à chaque requête : retirer l'amitié ou rendre la ressource privée
révoque les prochains accès. Les octets déjà téléchargés ne peuvent pas être
retirés du navigateur. Aucun lien public ni partage anonyme n'est créé.

Toutes les routes ci-dessous exigent un JWT valide. Les identifiants sont des
ObjectId ; une ressource absente ou invisible renvoie `404 {message}`.

| Méthode | URL | Paramètres / corps | Réponse |
|---|---|---|---|
| GET | `/api/tracks` | `page`, `limit` inchangés ; `scope=mine` (défaut) ou `friends` | `200 Page<Track>` ; `friends` contient uniquement les morceaux partagés par les amis acceptés, sans les siens |
| PUT | `/api/tracks/:id/visibility` | JSON `{visibility:"private"\|"friends"}`, propriétaire uniquement | `200 Track` avec la visibilité enregistrée |
| GET | `/api/tracks/:id` | Aucun corps/query | `200 Track` si visible |
| GET | `/api/tracks/:id/audio` | Aucun corps/query | Flux audio si visible |
| GET | `/api/tracks/:id/cover` | Aucun corps/query | Image WebP si visible, `404` sans couverture |
| GET | `/api/playlists` | `page` entier 1..100000, défaut 1 | `200 Page<PlaylistSummary>` ; playlists personnelles et partagées par les amis, 12 par page |
| POST | `/api/playlists` | JSON `{name}`, 1..100 caractères après trim | `201 Playlist`, privée et non collaborative |
| GET | `/api/playlists/:id` | Aucun corps/query | `200 Playlist` si visible |
| PUT | `/api/playlists/:id` | JSON `{version,name?,trackIds?,visibility?,collaborative?}`, au moins un changement | `200 Playlist`, version incrémentée |
| POST | `/api/playlists/:id/tracks` | JSON `{trackId}` | `200 Playlist`, ajout idempotent d'un morceau visible par l'éditeur |
| DELETE | `/api/playlists/:id` | Aucun corps/query ; propriétaire uniquement | `204`, morceaux conservés |

`PlaylistSummary` ajoute `ownerId`, `visibility`, `collaborative` (booléen),
`isOwner` et `canEdit` aux champs existants. `Playlist` ajoute toujours `tracks`.
Le propriétaire peut renommer, modifier l'ordre, partager et supprimer. Un ami
peut lire ; lorsque `collaborative=true`, il peut aussi ajouter, retirer et
réordonner les morceaux, mais pas renommer, supprimer ou gérer le partage.
Passer en privé désactive la collaboration. Activer explicitement la
collaboration sur une playlist privée renvoie `400`.

Les permissions de chaque morceau restent indépendantes de la playlist :
`tracks`, `preview` et `trackCount` ne révèlent que les morceaux visibles par
le lecteur. Ajouter un morceau privé ne le partage pas automatiquement.
Lors d'un remplacement de `trackIds`, les références devenues invisibles à
l'éditeur sont conservées après les morceaux réordonnés. Elles comptent dans
la limite de 200 ; les références supprimées sont nettoyées au prochain ajout.
Les identifiants fournis doivent être distincts et accessibles. Les écritures
utilisent la version pour éviter d'écraser une modification concurrente (`409`).

Likes (`PUT/DELETE /api/tracks/:id/like`, `GET /api/likes`,
`GET /api/likes/summary`), commentaires (`GET/POST /api/tracks/:id/comments`)
et écoutes (`POST /api/plays`) utilisent désormais ces mêmes droits de lecture,
sans changement des paramètres ni formats de réponse. `GET /api/plays/stats`
peut afficher les morceaux partagés écoutés ; les métadonnées devenues
inaccessibles valent `null`, les compteurs d'écoutes restent conservés.

Erreurs JSON `{message}` : `400` visibilité, collaboration, contenu ou pagination
invalide ; `401` session absente/invalide ; `403` playlist visible mais opération
non autorisée ; `404` ressource absente/invisible ou mutation d'une ressource
réservée à son propriétaire ; `409` version dépassée ; `500` erreur interne ;
`503` vérification de session indisponible. Aucun nom de stockage n'est exposé.

L'interface actualise les playlists sur demande ; ce n'est pas une édition en
temps réel. Le lecteur garde la copie de l'ordre prise au lancement. Le partage
des morceaux notifie les autres onglets du même navigateur via le mécanisme de
synchronisation existant.

Le contrat HTTP ne dépend pas du choix de persistance : le backend fourni utilise Mongoose et MongoDB. MongoDB conserve les utilisateurs et métadonnées ; les octets des fichiers audio restent sur le disque du serveur.

| Méthode | Route | Requête | Réponse principale |
|---|---|---|---|
| GET | `/health` | - | `{ "status": "ok" }` |
| POST | `/auth/register` | `{name,email,password}` | `201 {token,user}` |
| POST | `/auth/login` | `{email,password}` | `200 {token,user}` |
| GET | `/users/me` | JWT | `200 User` |
| PUT | `/users/me` | `{name?,bio?}` + JWT, au moins un champ | `200 User` |
| PUT | `/users/me/password` | `{currentPassword, newPassword}` | `204` |
| PUT | `/users/me/avatar` | multipart : `avatar` + JWT | `200 User` |
| DELETE | `/users/me/avatar` | JWT, aucun corps | `200 User` |
| GET | `/users/:id/avatar` | JWT | image WebP |
| GET | `/tracks?page=1&limit=5` | JWT | `Page<Track>` |
| GET | `/tracks/:id` | JWT | `200 Track` (métadonnées uniquement) |
| POST | `/tracks` | multipart : `audio`, `title`, `cover` facultatif | `201 Track` |
| GET | `/tracks/:id/audio` | JWT | flux audio |
| GET | `/tracks/:id/cover` | JWT | image WebP |
| PUT | `/tracks/:id/cover` | multipart : `cover` + JWT | `200 Track` |
| DELETE | `/tracks/:id/cover` | JWT | `204` |
| DELETE | `/tracks/:id` | JWT | `204` (bonus) |

`Page<Track>` contient `items`, `page`, `limit`, `total` et `pages`. Formats acceptés : MP3, WAV, OGG et M4A, 25 Mo maximum.

Erreurs courantes : `400` validation, `401` authentification, `404` ressource, `409` email déjà utilisé.

## Consolidation avant TD4 — 8 octobre 2026

### Profil — bio (30 novembre 2026)

`User` expose aussi `bio: string`, vide pour les comptes existants sans bio.
`PUT /api/users/me` exige un JWT et accepte `name` et/ou `bio`, sans paramètre
d'URL ni query. Les champs absents restent inchangés. `name` est une chaîne
d'au moins 2 caractères après trim ; `bio` une chaîne facultative de 500 unités
UTF-16 maximum avant trim. Une bio vide efface la précédente. Les sauts de ligne
sont conservés et le frontend affiche du texte, sans interprétation HTML.
Seuls ces deux champs sont modifiés, exclusivement sur le compte issu du JWT.
Réponse `200 User`. Erreurs JSON `{message}` : 400 corps/champs invalides,
401 session invalide, 404 compte absent, 500 erreur interne, 503 vérification
de session indisponible. Les anciennes requêtes `{name}` restent compatibles.
La bio apparaît dans le profil personnel ; elle n'est pas ajoutée aux résultats
de recherche d'amis. Aucune migration des comptes existants n'est nécessaire.

### Configuration JWT et inscription

Le serveur exige un `JWT_SECRET` explicite et non vide ; l'ancienne valeur de
secours `tp1-development-secret` est refusée. Le démarrage échoue avant l'ouverture
du port si la configuration manque. Les tests fournissent leur propre secret
aléatoire : aucun environnement n'utilise de secret de secours partagé.

`POST /api/auth/register` reste public, sans paramètres d'URL ni de query,
avec le corps JSON `{name,email,password}`. Les trois valeurs doivent être des
chaînes. Le nom doit contenir au moins 2 caractères après suppression des espaces
aux extrémités. L'email suit les règles de syntaxe de `Validators.email` d'Angular
(254 caractères maximum, partie locale de 64 maximum) et est enregistré en
minuscules. Le mot de passe contient au moins 8 unités UTF-16 et au plus 72 octets
UTF-8, comme lors de son changement ; ses espaces sont conservés.

Succès inchangé : `201 {token,user}`. Erreurs JSON `{message}` : `400` données
invalides (avant accès à MongoDB et hachage), `409` email déjà utilisé, y compris
deux inscriptions concurrentes, `500` erreur interne. Les mots de passe des
comptes existants ne sont pas réécrits par cette correction.

### Métadonnées d'un morceau

`GET /api/tracks/:id` exige `Authorization: Bearer <token>`. Aucun corps ni query.
`:id` désigne la piste du propriétaire identifié par le JWT. Réponse `200 Track`
au même format public que la liste, incluant `cover`, sans octets audio/image et
sans noms de stockage internes. Erreurs JSON `{message}` : `401` session invalide,
`404` identifiant invalide, piste absente ou appartenant à un autre utilisateur,
`500` erreur interne et `503` vérification de session indisponible.

Cette lecture permet d'actualiser la couverture du lecteur quand le morceau
n'est pas dans la page courante. Une mise à jour de métadonnées ne relance pas le
téléchargement audio. Une réponse `404` arrête et libère le morceau devenu
indisponible ; une erreur temporaire conserve la lecture.

### Synchronisation côté navigateur

Un changement de couverture réussi notifie les autres onglets via le même canal
que les imports et suppressions. Un rechargement met aussi à jour les métadonnées
du lecteur. Les onglets cachés rattrapent la modification lorsqu'ils redeviennent
visibles ; il ne s'agit pas d'une synchronisation temps réel entre appareils.

Un changement de token dans un autre onglet (connexion, déconnexion ou effacement
du stockage) actualise le token local, efface le profil et annule les requêtes
HttpClient en cours. L'onglet est ensuite rechargé sur son URL courante pour vider
les données, formulaires et fichiers audio de l'ancien compte. Les guards
réévaluent l'accès ; sans token, l'utilisateur revient à la connexion. Une simple
modification de bibliothèque ne recharge pas la page entière. Le token n'est
jamais transmis dans le canal de synchronisation de bibliothèque.

## TP2 — Couvertures des morceaux

Les URL ci-dessous sont relatives à `/api`. Toutes nécessitent un JWT valide et
une session non révoquée. Le propriétaire est déterminé par le JWT, jamais par
le formulaire. Les routes avec `:id` recherchent simultanément l'identifiant de
la piste et son propriétaire ; une piste absente ou appartenant à un autre
utilisateur renvoie `404`. Aucun paramètre de query n'est requis pour les images.

### Données publiques

`Track` expose `id`, `ownerId`, `title`, `originalName`, `mimeType`, `size`,
`createdAt` et `cover`. `cover` vaut `null` pour les anciennes pistes et les
pistes sans image. Sinon, il contient :

```json
{
  "mimeType": "image/webp",
  "size": 18420,
  "width": 800,
  "height": 600,
  "version": "identifiant-unique-de-la-couverture"
}
```

La version change à chaque remplacement. `size`, `width` et `height` décrivent
l'image transformée. Aucun nom de stockage, chemin disque ou contenu Base64
n'est exposé. La liste paginée et les réponses d'écriture utilisent le même
format public. Les paramètres et le format `Page<Track>` restent inchangés.

### Import et modification

- `POST /tracks` : multipart avec un fichier `audio` obligatoire (MP3, WAV,
  OGG ou M4A, non vide, 25 × 1024 × 1024 octets maximum), un champ texte `title`
  facultatif (nom du fichier utilisé par défaut) et au plus un fichier `cover`.
  Réponse `201 Track`. Sans `cover`, le contrat précédent continue à fonctionner.
  Si l'image est refusée, aucun morceau n'est créé. Les fichiers déjà écrits
  sont nettoyés en cas d'échec de validation ou de création en base.
- `PUT /tracks/:id/cover` : multipart contenant uniquement un fichier `cover`
  obligatoire. Ajoute ou remplace la couverture, sans modifier l'audio.
  Réponse `200 Track`. Une écriture conditionnelle sur la version observée au
  début de la requête évite d'écraser une modification concurrente : `409` si
  la piste ou sa couverture a changé pendant le traitement. L'ancienne image
  n'est supprimée qu'après l'enregistrement de la nouvelle référence.
- `DELETE /tracks/:id/cover` : aucun corps. Retire la couverture et son fichier,
  réponse `204` sans corps. Une piste existante sans couverture retourne aussi
  `204`. Une modification concurrente peut retourner `409`.
- `DELETE /tracks/:id` : aucun corps. Supprime la piste, son audio et sa couverture
  éventuelle ; réponse `204` sans corps. Les deux suppressions de fichiers sont
  tentées même si l'une échoue.

Contraintes des couvertures : JPEG, PNG ou WebP non animé, non vide, au maximum
5 × 1024 × 1024 octets et 16 millions de pixels. Le backend vérifie le format
décodé et refuse les SVG, les fichiers corrompus et les images animées. Sharp
applique l'orientation, réduit l'image à 800 × 800 maximum sans agrandir ni
recadrer, retire les métadonnées et encode en WebP (qualité 82).

Pour l'import combiné, Multer borne chaque fichier à 25 Mo pendant la réception,
puis le backend contrôle la limite de 5 Mo de l'image avant son décodage. Pour
`PUT`, la limite de réception est directement de 5 Mo. Le nombre de fichiers et
de champs est borné. Un titre multipart est limité à 4 096 octets.

Erreurs JSON `{ "message": "…" } : `400` fichier absent/invalide, image animée
ou trop grande en pixels, champs/fichiers inattendus, validation ; `401` JWT
absent/invalide/expiré/révoqué ; `404` piste inaccessible ; `409` modification
concurrente ; `413` fichier trop volumineux ; `500` échec interne ou nettoyage
incomplet ; `503` vérification de session indisponible. Après un `500`, actualiser
la liste : une suppression peut déjà être enregistrée en base. Un nettoyage
échoué après remplacement est journalisé sans annuler la nouvelle couverture.

### Lecture et stockage

`GET /tracks/:id/cover` retourne `200` avec le binaire WebP, `Content-Type:
image/webp`, `Cache-Control: private, no-store` et `X-Content-Type-Options:
nosniff`. Pas de corps de requête. Une couverture absente ou un fichier disparu
retourne `404` JSON. Les erreurs d'authentification et de serveur restent celles
décrites ci-dessus. Angular appelle cette route avec `HttpClient` et le JWT,
puis affiche le `Blob` via une `ObjectURL`, révoquée quand elle n'est plus utile.

MongoDB conserve seulement les métadonnées et le nom de stockage interne.
Les images sont dans `data/uploads/covers`, les fichiers en cours de traitement
dans `data/uploads/.incoming` et les audios dans `data/uploads`, relativement au
répertoire de lancement du backend. Ces dossiers sont ignorés par Git. Prévoir
un disque persistant et sauvegarder les fichiers avec MongoDB. Les compensations
gèrent les échecs ordinaires ; un arrêt brutal du processus ou un échec disque
peut laisser des fichiers orphelins à nettoyer (pas de transaction disque/MongoDB).

## Bonus — Changement de mot de passe (18 septembre 2026)

- Méthode et URL : `PUT /api/users/me/password`.
- Authentification : `Authorization: Bearer <token>` valide et non révoqué.
- Paramètres d’URL ou de requête : aucun.
- Corps JSON : `{ "currentPassword": "…", "newPassword": "…" }`. Les deux valeurs doivent être des chaînes ; le mot de passe actuel est obligatoire. Le nouveau doit contenir au moins 8 caractères (unités UTF-16), ne pas dépasser 72 octets UTF-8 et être différent de l’actuel. Les espaces ne sont pas supprimés. La confirmation est vérifiée uniquement dans le formulaire.
- Succès : `204 No Content`. Le nouveau hash bcrypt et l’incrément de version de session sont enregistrés dans une même opération conditionnelle sur l’ancien hash.
- Erreurs JSON `{message}` : `400` données invalides ou mot de passe inchangé ; `401` token absent, invalide, expiré ou révoqué ; `403` mot de passe actuel incorrect ; `409` modification concurrente ; `500` échec interne ; `503` impossibilité de vérifier la session en base.
- Un `403` sur cette route conserve la session pour permettre la correction.

Les JWT nouvellement émis incluent `sessionVersion`. Chaque route protégée compare cette version à celle du compte en base. Un ancien token sans version est traité comme une version 0, de même qu’un ancien compte sans ce champ. Après modification, les anciennes sessions sont refusées lors de leur prochaine requête protégée ; les requêtes déjà autorisées ne sont pas annulées. Le frontend efface sa session et affiche une confirmation sur `/login`, puis demande une nouvelle connexion. Tous les backends partageant la base doivent être mis à jour pour appliquer cette révocation.
# TD4 — Amis et codes personnels

Toutes les routes suivantes sont relatives à `/api/friends`, protégées par le
JWT et sa version de session. Réponses privées avec `Cache-Control: private,
no-store`. Les erreurs sont des JSON `{message}`. Les noms affichés ne deviennent
pas uniques. Aucun email, hash, code ami tiers ou contenu de bibliothèque n'est
exposé par les listes et recherches d'amis.

| Méthode | Route | Paramètres / corps | Succès |
|---|---|---|---|
| GET | `/code` | Aucun | `200 {code}` : code du compte connecté |
| GET | `/summary` | Aucun | `200 {incoming}` : nombre de demandes reçues en attente |
| GET | `/` | Query `kind=accepted\|incoming\|outgoing` (défaut accepted), `page` entier de 1 à 100000 (défaut 1) | `200 {items,page,limit:12,total,pages}` |
| POST | `/lookup` | JSON `{code}` | `200 {user:{id,name},relation:null\|{id,status,direction}}` |
| GET | `/search` | Query `name` (2..100 caractères après trim), `page` entier 1..100000 (défaut 1) | `200 Page<FriendLookup>`, 12 résultats par page |
| POST | `/requests` | JSON `{code}` ou `{userId}` (un seul mode) | `201 {id,status:"pending"}` |
| PUT | `/:id/accept` | Identifiant de relation, aucun corps requis | `204` : destinataire uniquement, demande encore en attente |
| DELETE | `/:id` | Identifiant de relation, aucun corps | `204` : annulation, refus ou retrait d'un ami |

Un élément de liste est `{id,status,createdAt,user:{id,name}}`, où `user`
désigne l'autre personne. `status` vaut `pending` ou `accepted`. `direction`
dans la recherche vaut `incoming` ou `outgoing`, du point de vue du demandeur.
La liste est triée par date décroissante puis identifiant décroissant. Elle
est paginée à 12 éléments. Les paramètres de query inconnus sont ignorés.

Le code est une chaîne `GPC-XXXX-XXXX` composée de lettres majuscules (sans I ni O)
et de chiffres 2 à 9. Recherche/envoi acceptent minuscules, espaces et tirets,
avec une entrée de 32 caractères maximum. Le code est attribué au premier GET
`/code`, pour les anciens comme les nouveaux comptes, et reste stable après
changement de nom ou de mot de passe. Ce GET peut donc créer le code absent.
La collection `friendcodes` impose un index unique sur `userId` et sur `code` ;
les collisions sont réessayées et les requêtes concurrentes réutilisent le code
déjà attribué. Les comptes utilisateurs existants ne sont pas réécrits.

La collection `friendships` conserve demandeur, destinataire, état et dates.
Un index unique sur la paire triée des identifiants empêche les doublons, même
pour deux demandes simultanées en sens inverse. L'acceptation est conditionnelle
sur destinataire et état, la suppression sur la participation à la relation.
Après refus, annulation ou retrait, une nouvelle demande est possible.

Erreurs : `400` code invalide, auto-demande ou pagination/catégorie invalide ;
`401` session invalide ; `404` code inconnu, relation absente/inaccessible,
identifiant invalide ou demande déjà traitée ; `409` relation déjà existante
(y compris demande croisée) ; `500` erreur interne ; `503` vérification de
session indisponible. La recherche indique une relation existante pour orienter
l'utilisateur vers ses demandes plutôt que renvoyer une seconde demande.

Les index sont initialisés avant l'ouverture du serveur. Aucune route de
partage de morceaux n'est ajoutée : devenir amis ne change pas les droits
d'accès aux audios ni aux couvertures. La recherche par nom exige une session.
Pas de notification temps réel : actualisation à la navigation, au retour dans
l'onglet pour la pastille, et par le bouton Actualiser pour les listes.

### Recherche par nom et photos de profil

`GET /api/friends/search?name=Camille&page=1` recherche une partie du nom,
sans distinction de majuscules/minuscules, en conservant la distinction des
accents. Les caractères spéciaux sont traités littéralement, jamais comme une
expression régulière fournie par le client. Le compte connecté est exclu.
Tri stable par `name` puis `_id` croissants ; les homonymes sont conservés.
Réponse `{items,page,limit:12,total,pages}` : chaque élément a la forme
`{user:{id,name,avatarVersion?},relation:null|{id,status,direction}}`.
La version de photo facultative est aussi exposée dans les listes d'amis et
la recherche par code. Aucun email ni code ami tiers n'est communiqué.

Après sélection d'un résultat, `POST /api/friends/requests` accepte `{userId}`,
identifiant MongoDB de la personne. Le demandeur reste déterminé par le JWT.
L'ancien corps `{code}` reste compatible. Fournir les deux est refusé (400).
Les mêmes protections contre auto-demandes (400), doublons et demandes croisées
(409) s'appliquent. Une cible inexistante renvoie 404. Recherche : 400 pour nom
ou pagination invalide. Pour les deux routes : 401 session invalide, 500 erreur
interne, 503 vérification de session indisponible. Réponses JSON `{message}`.

Toutes les routes photo exigent un JWT valide et une session non révoquée :

- `PUT /api/users/me/avatar` : aucun paramètre d'URL/query, multipart contenant
  uniquement un fichier `avatar` obligatoire. Ajoute ou remplace la photo du
  compte connecté. Réponse `200 User`.
- `DELETE /api/users/me/avatar` : aucun paramètre ni corps, retire la photo du
  compte connecté. Réponse `200 User`, également si aucune photo n'existait.
- `GET /api/users/:id/avatar` : `id` MongoDB d'un utilisateur, aucun query/corps.
  Tout utilisateur connecté peut lire une photo de profil, même sans relation
  d'amitié. Réponse `200` binaire `image/webp`, `X-Content-Type-Options: nosniff`.

`User` conserve ses champs et ajoute `avatarVersion: string|null`, y compris
dans les réponses de connexion, inscription et modification du nom. Les comptes
existants n'ont pas besoin de migration. Le schéma stocke `avatar.version` et
`avatar.storedName` ; ce dernier n'est jamais renvoyé au client.

La photo suit le même traitement que les couvertures : JPEG, PNG ou WebP non
animé, non vide, 5 Mo et 16 millions de pixels maximum ; contrôle du contenu
réel, orientation, réduction à 800 × 800 maximum sans agrandissement,
suppression des métadonnées et conversion WebP. Les fichiers utilisent le
stockage d'images existant `data/uploads/covers` (nom UUID), avec réception
temporaire dans `.incoming`. MongoDB conserve uniquement la référence.
Les écritures comparent la version observée pour détecter un remplacement
concurrent (409). L'ancien fichier est nettoyé après enregistrement ; les
fichiers temporaires et les nouveaux fichiers non enregistrés sont nettoyés
en cas d'échec. Un échec de nettoyage est journalisé ; comme pour les couvertures,
un arrêt brutal peut nécessiter un nettoyage des fichiers orphelins.

Réponses privées `Cache-Control: private, no-store`. Erreurs JSON `{message}` :
400 fichier absent/invalide/animé, trop grand en pixels ou multipart inattendu ;
401 session invalide ; 404 utilisateur/photo absent, identifiant invalide ou
fichier disparu ; 409 modification concurrente ; 413 fichier de plus de 5 Mo ;
500 erreur interne ; 503 vérification de session indisponible.
Seules les routes `/me/avatar` permettent l'écriture, sur l'identité du JWT.
Angular lit les photos via HttpClient avec JWT et libère les URL Blob au
remplacement, à la destruction du composant et à la déconnexion. Les autres
onglets et appareils voient la nouvelle photo au prochain chargement des données.

## TD4 — Playlists personnelles

Base `/api/playlists`. Toutes les routes exigent le JWT et une session valide.
Le propriétaire vient exclusivement du JWT ; chaque lecture/écriture filtre
simultanément l'identifiant et `ownerId`. Réponses privées `Cache-Control:
private, no-store`. Une playlist étrangère est indistinguable d'une absente.

| Méthode | Route | Paramètres / corps | Succès |
|---|---|---|---|
| GET | `/` | Query `page` entier 1..100000, défaut 1 | `200 Page<PlaylistSummary>`, 12 éléments par page |
| POST | `/` | JSON `{name}` | `201 Playlist`, initialement vide |
| GET | `/:id` | Identifiant MongoDB, aucun corps | `200 Playlist` |
| PUT | `/:id` | JSON `{version,name? ,trackIds?}` ; au moins un champ de modification | `200 Playlist` |
| POST | `/:id/tracks` | JSON `{trackId}` | `200 Playlist`, ajout en fin de liste sans doublon |
| DELETE | `/:id` | Aucun corps | `204`, les morceaux et fichiers sont conservés |

`PlaylistSummary` expose `id`, `name`, `version`, `createdAt`, `updatedAt`,
`trackCount` et `preview` (premier Track disponible, ou null). `Playlist` ajoute
`tracks`, la liste ordonnée des métadonnées Track au format public existant.
La liste des playlists est triée par création décroissante puis identifiant.
Les query inconnues sont ignorées. `name` est une chaîne de 1 à 100 caractères
après trim. Les doublons de nom sont autorisés. `trackIds` est un tableau de
0 à 200 identifiants distincts de morceaux appartenant au compte connecté.
Envoyer ce tableau permet de réordonner et de retirer des morceaux.

La collection MongoDB `playlists` conserve seulement le propriétaire, le nom,
les références ordonnées, une version et les dates ; aucun audio n'est copié.
`PUT` exige la version entière non négative reçue lors de la lecture et écrit
conditionnellement sur cette version, puis l'incrémente. Une modification
concurrente retourne 409 pour éviter de perdre l'ordre ou les ajouts d'un autre
onglet. L'ajout unitaire utilise aussi une écriture conditionnelle ; ajouter
un morceau déjà présent ne change ni son ordre ni la version.

Les morceaux supprimés ou inaccessibles sont filtrés à la lecture : le compteur,
l'aperçu et le détail ne les exposent plus. Les références disparues peuvent
rester en base jusqu'à la prochaine écriture du tableau ; l'ajout unitaire les
retire également. Une suppression entre la validation et l'écriture peut laisser
une référence sans cible, qui sera filtrée de la même manière. L'audio demeure
protégé par les routes existantes du propriétaire.

Erreurs JSON `{message}` : `400` nom/version/tableau invalide, doublons, plus de
200 morceaux ou pagination invalide ; `401` session invalide ; `404` playlist
ou morceau inaccessible/inexistant, ou identifiant de playlist invalide ; `409`
modification concurrente ; `500` erreur interne ; `503` vérification de session
indisponible. Les corps de création et ajout n'acceptent pas de propriétaire
fourni par le client (champs supplémentaires ignorés).

Le lecteur Angular conserve en mémoire une copie de l'ordre au lancement.
Naviguer ou modifier la playlist ne modifie pas cette file déjà lancée. Relancer
« Tout lire » applique le nouvel ordre. À sa fin, le lecteur s'arrête sans
enchaîner la bibliothèque. Un morceau devenu introuvable (audio 404) est sauté
s'il reste un suivant ; les autres erreurs gardent une action Réessayer. Une
sélection depuis la bibliothèque quitte ce mode. La suppression locale de la
playlist en cours arrête sa lecture ; une suppression depuis un autre onglet
n'efface pas la copie déjà lancée. Déconnexion et rechargement complet effacent
la file. Aucun partage de playlist avec des amis dans cette première version.

## Jams — étape 1 : salons et invitations

Base `/api/jams`. Toutes les routes exigent un JWT et une session valide, avec
`Cache-Control: private, no-store`. Les identités viennent du JWT, jamais du corps.
Une jam terminée ou inaccessible renvoie 404. Seuls les participants peuvent lire
le détail ; une invitation permet uniquement de voir le résumé dans sa liste.

| Méthode | Route | Paramètres / corps | Succès |
|---|---|---|---|
| GET | `/` | Query `kind=joined\|invitations` (défaut joined), `page` entier 1..100000 (défaut 1) | `200 Page<JamSummary>`, 12 éléments par page |
| POST | `/` | JSON `{name}` : chaîne de 1 à 100 caractères après trim | `201 {id}` ; le créateur devient hôte et premier participant |
| GET | `/:id` | Identifiant MongoDB ; aucun corps | `200 Jam` : participant uniquement |
| POST | `/:id/invitations` | JSON `{userId}` : identifiant d’un ami accepté | `204` : hôte uniquement, invitation créée |
| PUT | `/:id/membership` | Aucun corps requis | `204` : le destinataire accepte son invitation et devient participant |
| DELETE | `/:id/invitations/me` | Aucun corps | `204` : le destinataire refuse son invitation |
| DELETE | `/:id/membership` | Aucun corps | `204` : un invité quitte ; l’hôte ferme la jam pour tous |

`JamSummary` est `{id,name,host:{id,name},createdAt,role}` ; `role` vaut `host`,
`participant` ou `invited` pour l’utilisateur courant. `Jam` ajoute
`participants: Array<{id,name}>` et `invitations: Array<{id,name}>` (ce dernier
tableau est vide pour les non-hôtes). Aucun email, code ami ou fichier n’est exposé.
Les listes ne contiennent que les jams actives, triées par création puis
identifiant décroissants. Les champs supplémentaires du corps et les query
inconnues sont ignorés.

Une personne peut animer une seule jam active, imposé par un index unique partiel
sur `hostId`. Elle peut participer à plusieurs salons. Chaque jam réserve au plus
20 places, hôte, participants et invitations compris. Un ami ne peut figurer deux
fois ni être simultanément invité et participant. Seul l’hôte invite, et l’amitié
acceptée est vérifiée à l’envoi et à l’acceptation. Retirer ensuite une amitié
n’expulse pas automatiquement un participant existant. La vérification d’amitié
et l’écriture du salon ne forment pas une transaction entre collections.

La collection `jams` stocke `name`, `hostId`, `active`, `participantIds`,
`invitedIds`, `version` et les dates. Les mutations comparent la version lue puis
l’incrémentent atomiquement : une modification concurrente retourne 409, sans
écraser l’autre opération. Accepter à nouveau une invitation traitée retourne
404 (ou 409 en cas de concurrence). Un départ retire le participant ; revenir
nécessite une nouvelle invitation. La fermeture par l’hôte désactive le salon et
vide participants et invitations. Le document fermé reste en base sans être
exposé par ces routes. Fermer l’onglet ou se déconnecter ne quitte pas la jam ;
la liste décrit les membres, pas leur présence en ligne.

Erreurs JSON `{message}` : `400` nom, identifiant d’invité ou pagination invalide,
auto-invitation ; `401` session absente/invalide/révoquée ; `404` jam inaccessible,
identifiant de jam invalide, ami indisponible, invitation absente/déjà traitée ;
`409` jam déjà animée, invitation en double, capacité atteinte, amitié retirée
avant acceptation ou écriture concurrente ; `500` erreur interne ; `503`
vérification de session indisponible.

Le frontend actualise les salons/invitations toutes les 10 secondes quand la
page Jams est visible et propose Actualiser. Le détail d'une jam est actualisé
toutes les 2 secondes, hors mutation des membres. Les index sont préparés au
démarrage avant l’ouverture du serveur.

### Jams — file musicale et écoute commune (30 novembre 2026)

Toutes les routes suivantes exigent un JWT et une session valide ; les identités
proviennent du JWT. Réponses `Cache-Control: private, no-store`. `:id` et
`:trackId` / `:userId` sont des ObjectId. Aucun accès anonyme.

| Méthode | URL | Paramètres / corps | Succès |
|---|---|---|---|
| GET | `/api/jams/:id` | Aucun corps/query ; participant actif | `200 Jam` enrichi de l'état musical |
| PUT | `/api/jams/:id/queue` | JSON `{version,trackIds}` ; hôte uniquement | `200 JamState` |
| PUT | `/api/jams/:id/playback` | JSON `{version,action,trackId?,positionSeconds?}` ; hôte uniquement | `200 JamState` |
| GET | `/api/jams/:id/tracks/:trackId/audio` | Aucun corps/query ; participant actif, morceau dans la file | Flux audio |
| GET | `/api/jams/:id/tracks/:trackId/cover` | Même contrôle que l'audio | Image WebP, ou `404` sans couverture |
| DELETE | `/api/jams/:id/members/:userId` | Aucun corps/query ; hôte uniquement, cible différente de soi | `204` : retire le participant ou annule son invitation |

`JamState` est `{version,queue:Track[],playback,serverTime}`. `GET /:id` ajoute
ces champs au `Jam` existant. `playback` contient `{trackId:string|null,
playing:boolean,positionSeconds:number,updatedAt:ISODate}` ; `serverTime` est
l'heure du serveur au moment de la réponse. Les fichiers internes restent privés.
La collection `jams` ajoute `queueTrackIds` et `playback`, avec une file vide et
une lecture arrêtée par défaut ; les salons existants restent compatibles.

La file contient au plus 100 identifiants distincts. Seuls les morceaux de
l'hôte avec `visibility=friends` peuvent y figurer. Les participants de la jam
peuvent écouter via les routes de jam, y compris si l'amitié a ensuite été
retirée (l'appartenance au salon est conservée selon le contrat existant).
Le propriétaire choisit ainsi explicitement les morceaux diffusables ; un
morceau privé n'est jamais diffusé. Un invité qui n'a pas accepté n'a aucun accès.
Retirer un participant, fermer la jam, rendre un morceau privé ou le supprimer
coupe les prochains accès et le lecteur réagit à l'actualisation suivante.
Les octets déjà téléchargés ne peuvent pas être récupérés à distance.

Commandes de lecture :
- `select` exige `trackId` dans la file accessible : sélection en pause à 0 s ;
- `play` reprend la sélection, ou commence le premier morceau disponible ;
- `pause` enregistre la position atteinte selon l'horloge du serveur ;
- `seek` exige `positionSeconds`, nombre fini de 0 à 86400, et conserve
  l'état lecture/pause ;
- `next` passe au suivant en conservant l'état lecture/pause, et arrête
  la lecture à la fin de la file.

Remplacer/réordonner la file conserve la lecture courante si le morceau reste
présent ; retirer le morceau courant remet la lecture à l'arrêt. Un morceau
devenu privé ou supprimé est omis des métadonnées et sa sélection est renvoyée
à l'arrêt. Chaque commande compare la version fournie à la version serveur
et incrémente cette dernière atomiquement, y compris face aux changements de
participants. Un conflit ne rejoue pas automatiquement la commande.

Erreurs JSON `{message}` : `400` version, action, identifiants, file ou position
invalide, tentative de retirer soi-même par la route de modération ; `401`
session invalide ; `404` jam/morceau/membre inaccessible, cible absente,
commande réservée à l'hôte ou absence de morceau disponible ; `409` version
dépassée ou mutation concurrente ; `500` erreur interne ; `503` vérification
de session indisponible. Les routes de membres précédentes restent compatibles.

Le navigateur utilise une horloge monotone et l'heure serveur, avec une
estimation de la demi-latence HTTP, pour rattraper une lecture après téléchargement
ou arrivée tardive. Un écart supérieur à 0,75 s est corrigé pendant la lecture.
Chaque appareil doit activer son écoute ; un blocage de lecture automatique
affiche un bouton de reprise. Un défaut de connexion signalé arrête l'écoute
locale, qui peut être réactivée après retour du serveur. Quitter la page libère
le Blob et arrête le son, sans retirer le membre du salon. L'hôte doit garder
la page et l'écoute actives pour déclencher automatiquement le morceau suivant.
Les participants contrôlent leur volume et peuvent couper uniquement leur son.

La synchronisation utilise du polling HTTP (environ 2 s), sans WebSocket ni
microphone/WebRTC. La latence réseau et les restrictions des onglets en
arrière-plan peuvent retarder les commandes : cette fonction sert à l'écoute
commune, pas au jeu instrumental à distance avec synchronisation précise.

## Réseau social — Messagerie privée

Base `/api/conversations`. Toutes les routes exigent un JWT et une session valide,
avec `Cache-Control: private, no-store`. L'expéditeur et le lecteur viennent du JWT,
jamais du corps. Une conversation relie exactement deux amis ; une conversation
dont on n'est pas participant est indistinguable d'une conversation absente (404).
Mise à jour par polling HTTP : aucun WebSocket.

| Méthode | Route | Paramètres / corps | Succès |
|---|---|---|---|
| GET | `/` | Query `page` entier 1..100000 (défaut 1) | `200 Page<ConversationSummary>`, 12 éléments, conversations ayant au moins un message |
| GET | `/summary` | Aucun | `200 {unread}` : nombre de conversations non lues |
| POST | `/` | JSON `{userId}` : identifiant d'un ami accepté | `200 ConversationSummary` : conversation existante ou créée (idempotent) |
| GET | `/:id` | Identifiant MongoDB | `200 ConversationSummary` : participant uniquement |
| GET | `/:id/messages` | Query facultative `before=<messageId>` **ou** `after=<messageId>` | `200 {items: Message[], hasMore}` |
| POST | `/:id/messages` | JSON `{body}` : 1 à 2000 caractères après trim | `201 Message` |
| PUT | `/:id/read` | Aucun corps | `204` : marque la conversation comme lue pour l'utilisateur connecté |

`ConversationSummary` est `{id, user:{id,name}, lastMessageAt, lastPreview,
lastFromMe, unread}` : `user` est l'autre participant (`Compte supprimé` si son
compte n'existe plus), `lastMessageAt` vaut `null` tant qu'aucun message n'a été
envoyé, `lastPreview` est le dernier message sur une ligne (80 caractères maximum,
tronqué par `…`). La liste est triée par dernier message puis identifiant décroissants.
`Message` est `{id, senderId, mine, body, createdAt}` ; `mine` indique si
l'utilisateur connecté en est l'auteur. Aucun email ni code ami n'est exposé.

Historique : sans curseur, les 30 derniers messages ; avec `before`, les 30
messages qui précèdent ce message ; avec `after`, jusqu'à 100 messages qui le
suivent (utilisé par le polling). Les éléments sont toujours renvoyés dans
l'ordre chronologique ; `hasMore` indique qu'il reste des messages dans la
direction demandée. Les query inconnues et les champs supplémentaires du corps
sont ignorés.

Non-lus : une conversation est non lue lorsque son dernier message vient de
l'autre participant et est postérieur à la dernière lecture (`PUT /:id/read`).
Envoyer un message marque aussi la conversation comme lue pour son auteur.

L'amitié acceptée est vérifiée à l'ouverture et à chaque envoi. Après le retrait
de l'amitié, la conversation reste lisible et peut être marquée comme lue, mais
l'envoi retourne 409 et l'ouverture via `POST /` retourne 404.

La collection `conversations` stocke `pair` (identifiants triés, index unique :
deux ouvertures simultanées renvoient la même conversation), `participantIds`,
`lastMessageAt`, `lastSenderId`, `lastPreview`, `readAt` (date de lecture par
participant) et les dates. Le résumé n'est mis à jour que vers un message plus
récent, pour qu'un envoi concurrent plus lent ne masque pas le dernier message.
La collection `messages` stocke `conversationId`, `senderId`, `body` et les dates,
indexée par conversation et identifiant décroissant. Le contenu des messages
n'est jamais journalisé. Les index sont préparés au démarrage.

Erreurs JSON `{message}` : `400` identifiant d'ami invalide ou égal à soi-même,
corps de message invalide, curseur invalide ou `before` et `after` combinés,
pagination invalide ; `401` session absente/invalide/révoquée ; `404`
conversation inaccessible ou identifiant invalide, ami inexistant ou non accepté ;
`409` envoi alors que l'amitié a été retirée ; `500` erreur interne ; `503`
vérification de session indisponible.

## Réseau social — Notifications

Base `/api/notifications`. Toutes les routes exigent un JWT et une session
valide, avec `Cache-Control: private, no-store`. Le destinataire vient du JWT :
chacun ne voit et ne modifie que ses propres notifications. Mise à jour par
polling HTTP : aucun WebSocket.

| Méthode | Route | Paramètres / corps | Succès |
|---|---|---|---|
| GET | `/` | Query `page` entier 1..100000 (défaut 1) | `200 Page<Notification>`, 20 éléments par page |
| GET | `/summary` | Aucun | `200 {unread}` : nombre de notifications non lues |
| PUT | `/read-all` | Aucun corps | `204` : toutes les notifications non lues deviennent lues |
| PUT | `/:id/read` | Identifiant MongoDB, aucun corps | `204` : notification lue (idempotent) |

`Notification` est `{id, type, actor:{id,name}, targetId, createdAt, read}`.
`actor` est la personne à l'origine de l'événement (`Compte supprimé` si son
compte n'existe plus). `targetId` identifie l'objet concerné, ou `null`. La liste
est triée par date puis identifiant décroissants. Les query inconnues sont ignorées.

Événements notifiés (créés par le serveur, jamais par le client) :

| `type` | Déclencheur | Destinataire | `targetId` |
|---|---|---|---|
| `friend_request` | `POST /api/friends/requests` réussi | personne invitée | relation d'amitié |
| `friend_accepted` | `PUT /api/friends/:id/accept` réussi | auteur de la demande | relation d'amitié |
| `jam_invitation` | `POST /api/jams/:id/invitations` réussi | ami invité | jam |
| `like` | `PUT /api/tracks/:id/like` qui crée un like | propriétaire du morceau | morceau |
| `comment` | `POST /api/tracks/:id/comments` réussi | propriétaire du morceau | morceau |

On ne se notifie jamais soi-même. Une notification est un effet secondaire :
si sa création échoue, l'erreur est journalisée et l'action d'origine réussit
quand même (aucun changement des réponses des routes amis et jams). Une demande
refusée (409, 404...) ne crée pas de notification. Les notifications restent
dans l'historique même si l'objet concerné est ensuite retiré (demande annulée,
jam fermée) ; le client oriente alors vers la page correspondante.

Marquer comme lue conserve la date de première lecture. `read-all` ne modifie
que les notifications non lues du compte connecté.

La collection `notifications` stocke `recipientId`, `actorId`, `type`, `targetId`,
`readAt` (`null` tant que non lue) et les dates. Index : `{recipientId, createdAt,
_id}` pour la liste, `{recipientId, readAt}` pour le compteur, et un index TTL
sur `createdAt` qui supprime automatiquement les notifications après 90 jours.
Les index sont préparés au démarrage.

Erreurs JSON `{message}` : `400` pagination invalide ; `401` session
absente/invalide/révoquée ; `404` notification absente, d'un autre compte ou
identifiant invalide ; `500` erreur interne ; `503` vérification de session
indisponible.

## Réseau social — Statistiques d'écoute

Base `/api/plays`. Toutes les routes exigent un JWT et une session valide, avec
`Cache-Control: private, no-store`. L'auditeur vient du JWT. Cette première
version ne concerne que ses propres morceaux ; les tendances entre amis
s'appuieront sur les mêmes écoutes une fois la visibilité des pistes disponible.

| Méthode | Route | Paramètres / corps | Succès |
|---|---|---|---|
| POST | `/` | JSON `{trackId, durationSeconds?}` | `201 {counted:true}` écoute enregistrée, ou `200 {counted:false}` doublon ignoré |
| GET | `/stats` | Query `days=7\|30\|365` (défaut 30), `timeZone` IANA (défaut `UTC`) | `200 ListeningStats` |

Règle d'écoute (appliquée par le lecteur Angular) : une écoute est envoyée une
seule fois par lecture, après 30 secondes réellement écoutées, ou 90 % d'un
morceau plus court. Les déplacements dans le morceau ne comptent pas comme
écoute. Relire un morceau terminé ouvre une nouvelle lecture. Côté serveur, une
écoute du même morceau par le même compte dans les 30 secondes qui suivent la
précédente est ignorée (`counted:false`) ; deux envois strictement simultanés
peuvent toutefois être comptés tous les deux.

`trackId` doit désigner un morceau du compte connecté (sinon 404).
`durationSeconds` est la durée du morceau donnée par le lecteur : nombre de 0 à
86400, 0 par défaut. Elle sert au temps d'écoute cumulé.

`ListeningStats` est `{days, timeZone, totalPlays, totalSeconds, distinctTracks,
topTracks, daily, truncated}` :
- la période couvre les `days` derniers jours calendaires du fuseau `timeZone`,
  aujourd'hui compris ;
- `totalSeconds` est la somme arrondie des durées des morceaux écoutés ;
- `topTracks` contient au plus 5 éléments `{track: Track|null, plays}`, triés par
  nombre d'écoutes décroissant puis identifiant ; `track` vaut `null` si le
  morceau a été supprimé depuis (ses écoutes restent comptées) ;
- `daily` contient exactement `days` éléments `{date: "AAAA-MM-JJ", plays}`, du
  plus ancien au plus récent, jours sans écoute compris ;
- `truncated` vaut `true` si la période dépasse 20 000 écoutes (seules les plus
  récentes sont alors prises en compte).

La collection `plays` stocke `userId`, `trackId`, `trackOwnerId`,
`durationSeconds` et `createdAt`, indexée par `{userId, createdAt}` et
`{userId, trackId, createdAt}`. Supprimer un morceau ne supprime pas ses
écoutes. Les index sont préparés au démarrage.

Erreurs JSON `{message}` : `400` morceau, durée, période ou fuseau invalide ;
`401` session absente/invalide/révoquée ; `404` morceau inexistant ou d'un autre
compte ; `500` erreur interne ; `503` vérification de session indisponible.

## Réseau social — Likes

Toutes les routes exigent un JWT et une session valide, avec `Cache-Control:
private, no-store`. Le lecteur vient du JWT. L'accès à un morceau passe par un
point de contrôle unique (`backend/src/services/track-access.js`) : aujourd'hui
seul le propriétaire voit et aime ses morceaux ; quand la visibilité des pistes
sera ajoutée, l'élargir à cet endroit suffit pour que likes et notifications
fonctionnent entre amis. Un morceau invisible est indistinguable d'un morceau
absent (404).

| Méthode | Route | Paramètres / corps | Succès |
|---|---|---|---|
| PUT | `/api/tracks/:id/like` | Aucun corps | `200 LikeState` : le morceau est aimé (idempotent) |
| DELETE | `/api/tracks/:id/like` | Aucun corps | `200 LikeState` : le like est retiré (idempotent) |
| GET | `/api/likes/summary` | Query `trackIds` : 1 à 50 identifiants séparés par des virgules | `200 {items: LikeState[]}` |
| GET | `/api/likes` | Query `page` entier 1..100000 (défaut 1) | `200 Page<{track: Track, likedAt}>`, 12 par page |

`LikeState` est `{trackId, likes, liked}` : nombre total de likes du morceau et
état pour l'utilisateur connecté. Le résumé ignore les doublons, conserve l'ordre
demandé et omet les morceaux invisibles. La liste « Titres likés » est triée du
like le plus récent au plus ancien ; un morceau devenu invisible reste compté
dans `total` mais n'est pas exposé.

Un like crée une notification `like` pour le propriétaire du morceau, uniquement
à sa création (aimer à nouveau ne renotifie pas) et jamais pour soi-même. Deux
likes simultanés de la même personne ne comptent qu'une fois (index unique
`{userId, trackId}`). Supprimer un morceau (`DELETE /api/tracks/:id`) supprime
aussi ses likes (et ses commentaires) ; un échec de ce nettoyage est journalisé sans empêcher la
suppression.

La collection `likes` stocke `userId`, `trackId`, `trackOwnerId` et `createdAt`,
indexée par `{userId, trackId}` (unique), `{trackId}` et `{userId, createdAt,
_id}`. Les index sont préparés au démarrage.

Erreurs JSON `{message}` : `400` `trackIds` absent, invalide ou de plus de 50
identifiants, pagination invalide ; `401` session absente/invalide/révoquée ;
`404` morceau inexistant, invisible ou identifiant invalide ; `500` erreur
interne ; `503` vérification de session indisponible.

## Réseau social — Commentaires horodatés

Toutes les routes exigent un JWT et une session valide, avec `Cache-Control:
private, no-store`. Comme les likes, l'accès au morceau passe par
`backend/src/services/track-access.js` (propriétaire seul pour l'instant) : un
morceau invisible est indistinguable d'un morceau absent (404).

| Méthode | Route | Paramètres / corps | Succès |
|---|---|---|---|
| GET | `/api/tracks/:id/comments` | Aucun | `200 {items: Comment[], total, truncated}` |
| POST | `/api/tracks/:id/comments` | JSON `{body, timestampSeconds?}` | `201 Comment` |
| DELETE | `/api/comments/:id` | Aucun corps | `204` : auteur du commentaire ou propriétaire du morceau |

`Comment` est `{id, author:{id,name}, body, timestampSeconds, createdAt, mine,
canDelete}`. `body` contient 1 à 500 caractères après trim. `timestampSeconds`
est l'instant du morceau commenté, nombre de 0 à 86400 arrondi au dixième, ou
`null` (absent) pour un commentaire sur le morceau entier. `mine` indique si
l'utilisateur connecté en est l'auteur ; `canDelete` s'il peut le supprimer
(auteur, ou propriétaire du morceau qui modère ses commentaires).

La liste suit l'ordre de la lecture : commentaires généraux d'abord, puis par
instant croissant, puis par date de création. Elle est limitée aux 200 premiers
commentaires ; `total` donne le nombre réel et `truncated` vaut `true` au-delà.

Ajouter un commentaire notifie le propriétaire du morceau (type `comment`),
jamais soi-même. Supprimer un morceau supprime ses commentaires ; un échec de ce
nettoyage est journalisé sans empêcher la suppression. Le contenu des
commentaires n'est jamais journalisé.

La collection `comments` stocke `trackId`, `trackOwnerId`, `authorId`, `body`,
`timestampSeconds` et `createdAt`, indexée par `{trackId, timestampSeconds,
createdAt}`. Les index sont préparés au démarrage.

Erreurs JSON `{message}` : `400` texte ou instant invalide ; `401` session
absente/invalide/révoquée ; `404` morceau inexistant ou invisible, commentaire
absent, déjà supprimé ou ni écrit par soi ni sur son morceau, identifiant
invalide ; `500` erreur interne ; `503` vérification de session indisponible.
