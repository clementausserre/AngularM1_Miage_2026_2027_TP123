# Rapport — Guitar Practice Cloud devient un mini réseau social

Projet M1 MIAGE · Programmation web · Angular 22 / Express 5 / MongoDB Atlas

L'application de départ est un lecteur de backing tracks : chaque compte importe
ses morceaux et les écoute. L'objectif de cette étape était d'en faire un **mini
réseau social pour musiciens**. Le travail a été réparti dans le binôme :

| Membre du binôme | Fonctionnalités |
|---|---|
| **Nicolas** (ce rapport) | Messagerie privée, notifications, statistiques d'écoute, likes, commentaires horodatés |
| **Clément** | Profil public (photo, bio), recherche par nom, partage des morceaux et playlists, playlists collaboratives, jams synchronisées |

Le fil d'actualité, envisagé au départ, a été **abandonné** (pas de publications
dans l'application). Les tendances *entre amis* n'ont pas été réalisées (voir
[Limites](#6-limites-et-pistes)).

---

## 1. Travail effectué

### 1.1 Remise en état de l'environnement
Avant de développer, le projet ne démarrait pas :
- `Cannot find package 'mongoose'` : les dépendances n'étaient pas installées
  (`node_modules` exclu de Git) → `npm ci` dans `backend/` et `frontend-starter/`.
- `querySrv ENOTFOUND` : le cluster Atlas était **en pause** → reprise du cluster.
- Connexion refusée par Atlas : l'**adresse IP** de la machine n'était pas
  autorisée (Network Access).
- Angular CLI 22 refusait Node v22.17.1 → passage à **Node 24.22.3 LTS**.

### 1.2 Développement, une fonctionnalité par commit
Chaque fonctionnalité a été livrée dans un commit dédié, au format
`feat|fix|refactor(sujet): description`, une fois ses tests verts :

| Commit | Contenu |
|---|---|
| `b8da016 feat(messagerie)` | Conversations privées entre amis |
| `023eda9 feat(notifications)` | Notifications (demandes d'ami, invitations aux jams) |
| `7c10521 feat(statistiques)` | Statistiques d'écoute personnelles |
| `8e2a1e5 fix(statistiques)` | Infobulles du graphique contenues dans la carte |
| `8d98892 feat(likes)` | « J'aime » et page « Titres likés » |
| `952098d feat(commentaires)` | Commentaires horodatés sur les morceaux |
| `6e89911 fix(navigation)` | Alignement des liens Amis et Messages du menu |
| `cc73928 fix(profil)` | Photos de profil qui ne s'affichaient pas (erreur 500) |

Chaque nouvelle route est documentée dans `API_CONTRACT.md` (méthode, URL,
authentification, paramètres, corps, réponses, erreurs), conformément aux
consignes du projet.

### 1.3 Tests de bout en bout et corrections
Après chaque fonctionnalité, puis après l'intégration du travail de Clément,
l'application a été testée **dans le navigateur, avec deux comptes amis**, sur
la vraie base Atlas. Ces tests ont permis de trouver et corriger trois défauts
(voir [5.4](#54-défauts-trouvés-et-corrigés)).

### 1.4 Données et vidéo de démonstration
Trois comptes de démonstration (Léa Martin, Hugo Bernard, Camille Petit) ont été
créés avec photos, bios, morceaux avec couvertures, partages, playlist
collaborative, conversation, likes, commentaire et un an d'historique d'écoutes.
Une **vidéo de présentation de 3 min** parcourt toute l'application à partir de
ces comptes.

---

## 2. Choix techniques

### 2.1 Architecture
Le projet garde son découpage existant, sans nouvelle dépendance :

```text
Angular (composants standalone, signals) ──HTTP + JWT──▶ Express (routes) ──▶ Mongoose ──▶ MongoDB Atlas
```

Chaque fonctionnalité suit le même schéma, aligné sur les conventions déjà
présentes : un **modèle** Mongoose, un **router** Express (`xxxRouter(auth)`),
un **service** et des **composants** Angular, des **tests**, une section du
**contrat d'API**.

### 2.2 Mise à jour par polling HTTP plutôt que WebSocket
Messages et notifications sont actualisés par **polling HTTP** :
- badges (messages non lus, notifications) toutes les **30 s**, à chaque
  navigation et au retour sur l'onglet, **seulement si l'onglet est visible** ;
- conversation ouverte toutes les **10 s**, en ne demandant que les nouveaux
  messages (`?after=<dernier id>`).

Ce choix évite une nouvelle dépendance (Socket.IO), reste cohérent avec l'API
REST existante et se teste simplement (faux minuteurs côté Angular). Le délai de
quelques secondes est acceptable pour une messagerie entre amis.

### 2.3 Contrôle d'accès centralisé aux morceaux
Likes et commentaires portent sur des morceaux qui, au moment du développement,
n'étaient visibles que par leur propriétaire. Toutes leurs vérifications d'accès
passent par **une seule fonction** : `backend/src/services/track-access.js`
(`trackAccess.viewableTracks`). Lorsque la visibilité « amis » a été ajoutée,
il a suffi d'élargir cette fonction pour que likes, commentaires et leurs
notifications fonctionnent entre amis, sans toucher aux routes. Un morceau
invisible est indistinguable d'un morceau absent (404).

### 2.4 Intégrité des données
| Problème | Solution |
|---|---|
| Deux amis ouvrent la conversation en même temps | Index **unique** sur la paire d'identifiants triés (`pair`) + upsert |
| Double clic sur « J'aime » | Index **unique** `{userId, trackId}`, erreur de doublon traitée comme « déjà aimé » |
| Envois de messages simultanés | Le résumé de la conversation n'avance que vers un message plus récent |
| Notification qui échoue | Effet secondaire : l'erreur est journalisée, l'action d'origine réussit quand même |
| Notifications qui s'accumulent | Index **TTL** : suppression automatique après 90 jours |
| Morceau supprimé | Ses likes et commentaires sont supprimés ; ses écoutes sont gardées (statistiques) |
| Écoute comptée deux fois | Une écoute par lecture côté client, et doublon ignoré pendant 30 s côté serveur |

Chaque collection a les index correspondant à ses requêtes réelles (listes
paginées, compteurs de non-lus, historique par curseur).

### 2.5 Statistiques et fuseaux horaires
Les écoutes sont regroupées par **jour calendaire dans le fuseau de
l'utilisateur** (envoyé par le navigateur, validé côté serveur avec `Intl`) :
une écoute à 23 h 30 à Paris compte bien pour ce jour-là. Le calcul est une
**fonction pure** (`computeStats`), testée sur les changements d'heure et les
fins de mois. Une écoute est comptée après **30 s réellement écoutées** (ou 90 %
d'un morceau plus court) ; les sauts dans le morceau ne comptent pas.

### 2.6 Interface Angular
- **Signals** pour l'état, `computed` pour les valeurs dérivées, `inject()`.
- **Mise à jour optimiste** du « J'aime » avec retour arrière si le serveur refuse.
- **Requêtes regroupées** : les cœurs d'une page de la bibliothèque partagent
  **une seule** requête de résumé, au lieu d'une par morceau.
- **Accessibilité** : `aria-label`, `aria-pressed`, `aria-expanded`, `role="log"`
  pour la conversation, navigation au clavier (Entrée, Échap), tableau de données
  sous le graphique, zones cliquables d'au moins 44 px.
- **Graphique** : une seule série et une seule teinte, colonnes fines, infobulle au
  survol et au clavier, étiquette uniquement sur le pic.

### 2.7 Sécurité et confidentialité
- Identité toujours issue du **JWT**, jamais du corps de la requête.
- Réponses privées : `Cache-Control: private, no-store`.
- Aucun email, code ami ni nom de fichier interne exposé.
- **Contenu des messages et commentaires jamais journalisé.**
- Toutes les entrées validées (identifiants, longueurs, curseurs, fuseaux, pagination).

---

## 3. Fonctionnalités implémentées

### 3.1 Messagerie privée — `/api/conversations`
- Ouverture d'une conversation avec un **ami accepté** (bouton « Écrire » dans
  la liste d'amis), idempotente.
- Liste des conversations triée par dernier message, avec aperçu et marqueur
  « non lu » ; pastille du nombre de conversations non lues dans le menu.
- Fil de discussion : envoi avec Entrée (Maj+Entrée = retour à la ligne),
  historique par curseur (« Afficher les messages précédents »), nouveaux
  messages récupérés automatiquement.
- Si l'amitié est retirée, la conversation reste lisible mais passe en
  **lecture seule**.

### 3.2 Notifications — `/api/notifications`
- Événements notifiés : **demande d'ami**, **demande acceptée**, **invitation à
  une jam**, **« J'aime »** et **commentaire** sur un de ses morceaux.
- Cloche dans le menu avec pastille (« 99+ » au-delà), panneau des dernières
  notifications, lien vers la page concernée, « Tout marquer comme lu »,
  fermeture par Échap ou clic extérieur.
- On ne se notifie jamais soi-même ; une action refusée ne notifie pas.

### 3.3 Statistiques d'écoute — `/api/plays`
- Enregistrement automatique des écoutes par le lecteur audio.
- Page « Mes statistiques » sur **7 jours, 30 jours ou 12 mois** : nombre
  d'écoutes, temps d'écoute, morceaux différents, graphique par jour (par mois
  sur 12 mois), top 5 des morceaux avec bouton « Écouter ».
- Fonctionne aussi avec les morceaux partagés par les amis.

### 3.4 « J'aime » — `/api/tracks/:id/like`, `/api/likes`
- Bouton cœur avec compteur sur chaque morceau, page **« Titres likés »**.
- Notification au propriétaire du morceau à la création du like.

### 3.5 Commentaires horodatés — `/api/tracks/:id/comments`
- Bouton « Commentaires » dans le lecteur : panneau des commentaires du morceau
  en cours, dans l'ordre de la lecture.
- Un commentaire est rattaché à **l'instant où l'on commence à écrire** (ou au
  morceau entier si l'on décoche l'instant).
- Cliquer sur un horodatage **repositionne la lecture** ; les commentaires
  proches de la position courante sont mis en évidence.
- Suppression par l'auteur, ou **modération** par le propriétaire du morceau.

---

## 4. Démarche de test

Règle suivie : **tests unitaires pour chaque fonctionnalité**, et pour les
fonctionnalités complexes, **tests d'intégration et tests fonctionnels** en plus.

| Niveau | Outil | Ce qui est vérifié |
|---|---|---|
| Unitaire (backend) | `node --test` | Fonctions pures (validation, calcul des non-lus, statistiques, ordre des commentaires), schémas et index Mongoose |
| Intégration (backend) | `node --test` + serveur HTTP réel sur port aléatoire | Authentification, droits d'accès, codes d'erreur, pagination, doublons, requêtes simultanées |
| Fonctionnel (backend) | `node --test` | Un scénario complet par fonctionnalité entre plusieurs comptes |
| Frontend | Vitest (`ng test`) | Services, composants, affichage, erreurs, polling avec faux minuteurs |
| Bout en bout | Navigateur + base Atlas réelle | Parcours utilisateur avec deux comptes amis |

Les tests backend n'utilisent pas Atlas : un **adaptateur de persistance en
mémoire** (`backend/test-support/memory-model.js`) remplace les requêtes
Mongoose tout en gardant la vraie validation des schémas et les index uniques.
Il est réutilisé par toutes les fonctionnalités.

---

## 5. Résultats des tests

### 5.1 Suites automatisées (état final, après intégration du travail de Clément)

| Suite | Résultat |
|---|---|
| Backend (`npm test`) | **77 / 77** tests réussis (≈ 4,7 s) |
| Frontend (`ng test`) | **238 / 238** tests réussis, 25 fichiers |
| Build de production (`ng build`) | Réussi |

Tests ajoutés pour ces fonctionnalités :

| Fonctionnalité | Backend unitaires | Backend intégration | Backend fonctionnels | Frontend |
|---|---|---|---|---|
| Messagerie | 4 | 4 | 1 | 12 |
| Notifications | 2 | 3 | 1 | 9 |
| Statistiques | 5 | 2 | 1 | 14 |
| Likes | 3 | 4 | 1 | 11 |
| Commentaires | 3 | 3 | 1 | 10 |
| **Total** | **17** | **16** | **5** | **56** |

### 5.2 Les tests détectent-ils vraiment les erreurs ?
Pour chaque fonctionnalité, le code a été **volontairement cassé** à au moins un
endroit pour vérifier qu'un test échoue, puis restauré. Exemples :

| Régression introduite | Test qui l'a détectée |
|---|---|
| Ses propres messages comptés comme non lus | Unitaire `isUnread` |
| Pas de notification à l'acceptation d'une demande d'ami | Fonctionnel notifications |
| Anti-doublon d'écoute désactivé | Intégration + fonctionnel statistiques |
| Sauts dans le morceau comptés comme écoute | Frontend, compteur d'écoutes |
| Notification de like envoyée à chaque clic | Fonctionnel likes |
| Likes / commentaires non supprimés avec le morceau | Intégration likes / commentaires |
| Plus de modération par le propriétaire | Fonctionnel commentaires |
| Instant du commentaire non figé pendant l'écriture | Frontend commentaires |
| Premiers compteurs de likes perdus au chargement | Frontend likes |

Ce dernier cas était un vrai risque : le test a confirmé que, sans protection,
la première page affichée perdait ses compteurs.

### 5.3 Tests de bout en bout (base Atlas réelle)
- **Scénario API** messagerie, notifications et statistiques entre deux comptes
  amis : **40 / 40 vérifications** réussies ; index (unicité, TTL de 90 jours)
  vérifiés directement sur Atlas.
- **Navigateur**, avec deux comptes : messagerie (dont réception automatique
  d'un message en moins de 12 s), notifications, likes, commentaires horodatés,
  statistiques, puis toutes les nouveautés de Clément :

| Fonctionnalité | Résultat |
|---|---|
| Bio, photo de profil | Bio OK ; photo : **défaut trouvé**, corrigé |
| Recherche par nom | OK (sans se trouver soi-même) |
| Partage des morceaux | OK (écoute par l'ami, boutons du propriétaire masqués) |
| Likes / commentaires / écoutes entre amis | OK, notifications reçues par le propriétaire |
| Playlists partagées et collaboratives | OK (l'ami réordonne mais ne renomme pas ; morceau privé non révélé) |
| Jams synchronisées | OK : l'ami suit la lecture avec **0,05 s d'écart** |

Aucune erreur dans la console du navigateur pendant ces parcours.

### 5.4 Défauts trouvés et corrigés
| Défaut | Cause | Correction |
|---|---|---|
| Infobulle du graphique qui déborde de la carte | Infobulle centrée sur les colonnes des bords | Alignement vers l'intérieur sur le premier et le dernier quart (`8e2a1e5`) |
| « Amis » et « Messages » plus bas d'un pixel dans le menu (zoom 75 %) | Composants avec une boîte intermédiaire et une autre hauteur de ligne | `display: contents` + même hauteur de ligne (`6e89911`) |
| Photo de profil jamais affichée (erreur 500) | Projection MongoDB `select('avatar +avatar.storedName')` refusée (« Path collision ») — invisible dans les tests unitaires qui simulent la base | `select('+avatar.storedName')` (`cc73928`) |

---

## 6. Limites et pistes

- **Fichiers audio stockés sur chaque machine.** Les morceaux sont écrits dans
  `backend/data/uploads` de l'ordinateur qui fait tourner le backend, alors que
  la base Atlas est commune : un morceau importé ailleurs existe en base mais pas
  sur le disque, et sa lecture affiche « fichier introuvable ». Un stockage
  partagé (service de fichiers en ligne) serait nécessaire en production.
- **Tendances entre amis** non réalisées ; les écoutes conservent déjà le
  propriétaire du morceau, ce qui permettra de les calculer.
- **Polling** : les messages arrivent avec quelques secondes de délai ; un
  WebSocket pourrait être ajouté plus tard sans changer l'API.
- Les notifications de like et de commentaire ne précisent pas encore **quel**
  morceau est concerné.
- Défauts d'interface relevés pendant les tests, non corrigés à ce stade :
  libellé « Bio (facultatif) » sur deux lignes ; bouton de partage d'un morceau
  plus grand que les autres ; onglets « Mes morceaux / Partagés par mes amis »
  sans état actif visible ; vue des morceaux d'amis sans le nom du propriétaire ;
  libellé « Privée · Lecture seule pour les amis » contradictoire ; position
  d'une jam figée à « 0 s » tant que l'écoute n'est pas activée.
