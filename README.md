# 📚 RecyBook

Application web de gestion de livres. La base est **initialisée une seule fois à partir d'une vidéo** de votre
armoire / bibliothèque, puis gérée depuis l'interface web.

- **Client** : Angular 22 (composants autonomes, signals, sans zone.js)
- **Serveur** : Express 5 en TypeScript, base SQLite via le module `node:sqlite` intégré à Node (aucune dépendance native)
- **Initialisation depuis une vidéo** (ligne de commande) : ffmpeg + Claude (`claude-opus-5-5`, vision) via le SDK `@anthropic-ai/sdk`

## Installation

Prérequis : Node.js 22.13 ou plus récent.

```bash
npm install          # installe aussi server/ et client/
npm run seed         # initialise la base avec les livres des vidéos des meubles 1 à 3
```

### Développement

```bash
npm run dev
```

Lance le serveur Express sur <http://localhost:3000> (rechargé à chaque modification) et le serveur de
développement Angular sur <http://localhost:4200>, qui redirige `/api` et `/frames` vers Express.
Ouvrez <http://localhost:4200>.

### Production

```bash
npm run build        # compile Angular (client/dist/) et le serveur (server/dist/)
npm start            # Express sert l'API et l'application sur http://localhost:3000
```

### Docker

```bash
docker build -t recybook .
docker run -d -p 8080:3000 -v recybook-data:/app/data --name recybook recybook
```

Ouvrez <http://localhost:8080>. Au premier démarrage, la base est initialisée avec les livres des meubles 1 à 3 (`seed/`) ;
le volume `recybook-data` conserve la base et vos modifications d'un conteneur à l'autre.
L'image ne contient pas ffmpeg : pour initialiser la base depuis une autre vidéo, lancez
`npm run import-video` hors de Docker, puis copiez le dossier `data/` dans le volume.

Variables d'environnement : `PORT` (défaut 3000), `RECYBOOK_DATA` (dossier des données, défaut `data/`),
`GOOGLE_BOOKS_API_KEY` (facultatif, voir « Couvertures »), `RECYBOOK_COVERS=off` (désactive la recherche
automatique des couvertures, par exemple hors ligne).

## Notes des lecteurs

Au démarrage, le serveur cherche en arrière-plan la note moyenne des lecteurs de chaque livre, sur
**Open Library**, sinon sur **Google Books**. Elle s'affiche sous vos étoiles avec le nombre de votes, et reste
séparée de votre note personnelle. Beaucoup de livres en français ont peu ou pas de votes sur ces sites :
une moyenne sur 2 ou 3 votes est peu fiable.

```bash
npm run web-ratings             # cherche les notes jamais cherchées
npm run web-ratings -- --all    # recommence pour tous les livres
```

`RECYBOOK_WEB_RATINGS=off` désactive la recherche automatique.

## Résumés

Au démarrage, le serveur cherche aussi en arrière-plan le résumé de chaque livre, sur **Google Books**
(description de l'éditeur, en français quand elle existe) et **Open Library**. Un résumé en français est
toujours préféré. Un résumé en anglais est traduit en français :

- pour les livres des meubles déjà analysés, avec les traductions fournies dans `seed/resumes_traduits.json` (sans clé) ;
- pour les autres, par Claude, si `ANTHROPIC_API_KEY` est définie (`RECYBOOK_TRANSLATE=off` pour s'en passer).
  Sans clé, le résumé reste en anglais et la fiche l'indique.

Les résumés anglais déjà enregistrés sont traduits au démarrage suivant. Un résumé saisi à la main en anglais
n'est traduit que sur demande, avec le bouton « Traduire en français » de la fiche.
Le résumé se modifie dans la fiche du livre : un résumé saisi à la main n'est plus jamais remplacé
automatiquement, sauf en cliquant « Rechercher le résumé ».

```bash
npm run summaries               # cherche les résumés jamais cherchés
npm run summaries -- --all      # recommence pour tous les livres (sauf résumés saisis à la main)
```

`RECYBOOK_SUMMARIES=off` désactive la recherche automatique. Google Books limite le nombre de requêtes
sans clé : définir `GOOGLE_BOOKS_API_KEY` donne nettement plus de résumés en français.

## Initialisation de la base

L'import vidéo ne sert qu'à **remplir la base au départ** ; il n'est pas proposé dans l'interface web.

### Avec les vidéos déjà analysées (meubles 1 à 3)

Les livres reconnus dans les vidéos sont fournis dans `seed/meubleN.json`, avec les images sources dans
`seed/frames/` :

| Meuble | Vidéo | Fiches | Étagères |
|---|---|---|---|
| 1 | `Meuble 1.mp4` | 222 | 6 |
| 2 | `PXL_20261219_142955508.TS.mp4` (auteurs M à P) | 167 | 6 |
| 3 | `PXL_20261219_143946316.TS.mp4` (auteurs P à S) | 174 | 6 |

```bash
npm run seed                 # ajoute les livres absents (relancer après l'ajout d'un meuble)
npm run seed -- --replace    # vide d'abord la base, puis charge tous les meubles
```

Avec Docker, une base déjà créée n'est pas touchée au démarrage. Pour y ajouter les nouveaux meubles :
`docker exec recybook node server/dist/seed.js` (ou `--replace` pour tout recharger).

Les livres arrivent avec le statut « à vérifier ». Un titre présent en plusieurs exemplaires n'a qu'une fiche,
le nombre d'exemplaires est indiqué en note. Relisez en priorité les fiches dont la note signale une tranche
peu lisible (confiance < 0,7), et celles de l'étagère du bas, filmée seulement en bord d'image.

### Avec une autre vidéo

Nécessite `ffmpeg` et une clé API Anthropic :

```bash
export ANTHROPIC_API_KEY=sk-ant-...
npm run import-video -- ma_video.mp4 --shelf-hint "Armoire salon" [--interval 1.5]
```

1. `ffmpeg` extrait une image toutes les 1,5 s et supprime les images quasi identiques.
2. Les images sont envoyées par lots de 6 à Claude, qui lit les tranches et couvertures et renvoie pour
   chaque livre : titre, auteur, éditeur, année, ISBN, genre, langue, étagère, et sa confiance dans la lecture
   (sortie JSON structurée). Une requête refusée par les filtres de sécurité est relancée automatiquement sur
   un autre modèle (`fallbacks: "default"`).
3. Les doublons (même livre vu sur plusieurs images, ou déjà en base) sont éliminés.
4. Les livres sont ajoutés avec le statut **« à vérifier »** et l'image d'où ils viennent.

## Couvertures

Les vignettes affichent la **couverture officielle** de chaque livre, cherchée automatiquement :

1. par ISBN, s'il est renseigné (Open Library) ;
2. par titre et auteur dans [Open Library](https://openlibrary.org), en préférant une édition française ;
3. sinon dans Google Books.

Un résultat dont le titre ne correspond pas est écarté, pour éviter d'afficher la couverture d'un autre livre.

La recherche se fait **en arrière-plan** au démarrage du serveur (pour les livres jamais cherchés, par exemple
après `npm run seed`), à l'ajout d'un livre, et quand son titre, son auteur, son éditeur ou son ISBN change.
Les images sont gardées en cache dans `data/covers/` : le navigateur ne charge que des images servies par
RecyBook.

Dans la fiche d'un livre, vous pouvez relancer la recherche (« Rechercher la couverture ») ou coller l'URL d'une
couverture de votre choix. Pour tout chercher d'un coup et voir la liste des livres sans couverture :

```bash
npm run covers            # livres jamais cherchés
npm run covers -- --all   # tous les livres
```

L'API Google Books limite le nombre de requêtes anonymes ; avec beaucoup de livres, définissez
`GOOGLE_BOOKS_API_KEY` (clé gratuite sur Google Cloud).

## Fonctionnalités

- Recherche (titre, auteur, ISBN, notes), filtres par statut / étagère / genre / note, tri
- Note sur 5 étoiles, dans la liste ou la fiche (recliquer la note actuelle l'efface)
- Note des lecteurs récupérée sur le web (Open Library, sinon Google Books), avec le nombre de votes
- Résumé de chaque livre récupéré sur le web (Google Books, Open Library), modifiable dans la fiche
- Ajout, modification, suppression ; couverture officielle de chaque livre
- Case « Lu », validation livre par livre ou en une fois
- Export CSV (compatible Excel)

## Structure

```
client/                 application Angular
  src/app/library/      bibliothèque (liste, filtres, statistiques)
  src/app/book-dialog/  fiche livre
  src/app/star-rating/  note sur 5 étoiles
  src/app/api.service.ts
server/                 serveur Express
  src/index.ts          API REST + service de l'application compilée
  src/db.ts             schéma SQLite et dédoublonnage
  src/videoImport.ts    initialisation depuis une vidéo (ffmpeg + Claude), en ligne de commande
  src/seed.ts           initialisation avec les livres de seed/
  src/covers.ts         recherche et cache des couvertures (Open Library, Google Books)
  src/webRatings.ts     notes des lecteurs (Open Library, Google Books)
  src/summaries.ts      résumés (Google Books, Open Library)
  src/translate.ts      traduction des résumés anglais (traductions fournies, sinon Claude)
seed/                   livres identifiés dans les vidéos des meubles + images
data/                   base SQLite, couvertures en cache, images extraites (non versionné)
```

## API

| Méthode | Route | Rôle |
|---|---|---|
| GET | `/api/books?q=&status=&shelf=&genre=&min_rating=&sort=` | liste filtrée (`min_rating` : 1 à 5 = au moins N étoiles, 0 = pas noté ; `sort` : position, title, author, rating, web_rating, recent) |
| POST | `/api/books/:id/web-rating/search` | relance la recherche de la note des lecteurs |
| POST | `/api/books/:id/summary/search` | recherche le résumé sur le web (remplace le résumé actuel) |
| POST | `/api/books/:id/summary/translate` | traduit en français le résumé anglais enregistré |
| GET / PATCH / DELETE | `/api/books/:id` | lire, modifier, supprimer un livre |
| POST | `/api/books` | ajouter un livre |
| POST | `/api/books/validate-all` | valider tous les livres « à vérifier » |
| GET | `/api/books/:id/cover` | image de la couverture (404 si aucune) |
| POST | `/api/books/:id/cover/search` | relancer la recherche de couverture |
| GET | `/api/stats` | compteurs, étagères et genres |
| GET | `/api/export.csv` | export CSV |
