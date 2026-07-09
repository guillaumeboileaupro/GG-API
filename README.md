# Personal Cloud API

API NestJS + MongoDB avec auth JWT + refresh, groups/memberships et ACL.

## Prerequis
- Node.js LTS
- MongoDB

## Installation

```bash
npm install
```

## Configuration

Créez `.env` (non versionné), puis renseignez les variables nécessaires.

## Demarrage

```bash
npm run start:dev
```

Swagger est disponible sur `http://localhost:3000/docs`.

## Tests

Tests unitaires:

```bash
npm test
```

Couverture:

```bash
npm run test:cov
```

La couverture est volontairement progressive :

- elle cible d'abord les fichiers exécutables critiques (`service`, `controller`, `guard`, `strategy`, `middleware` et quelques utilitaires `common`) ;
- elle exclut `dto`, `schema`, `module` et `spec` pour éviter un rapport bruité dès la première étape ;
- le périmètre pourra être élargi ensuite quand les prochains lots seront couverts.

Exécution ciblée d'un spec:

```bash
npm test -- --runInBand src/auth/auth.service.spec.ts
```

Règles pratiques:

- lancer les tests depuis `personal-cloud-api`
- ne pas commiter le répertoire `coverage/`
- préférer `--runInBand` pour les specs ciblés quand un diagnostic précis est nécessaire

## Exemples cURL

### Register

```bash
curl -X POST http://localhost:3000/auth/register \
  -H 'Content-Type: application/json' \
  -d '{"email":"test@example.com","password":"secret","displayName":"Test"}'
```

### Login

```bash
curl -X POST http://localhost:3000/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"email":"test@example.com","password":"secret"}'
```

### Refresh

```bash
curl -X POST http://localhost:3000/auth/refresh \
  -H 'Content-Type: application/json' \
  -d '{"refreshToken":"<token>"}'
```

### Upload Drive File

```bash
curl -X POST http://localhost:3000/drive/files \
  -H 'Authorization: Bearer <accessToken>' \
  -F "file=@/path/to/image.jpg"
```

### Create Photo

```bash
curl -X POST http://localhost:3000/photos \
  -H 'Authorization: Bearer <accessToken>' \
  -H 'Content-Type: application/json' \
  -d '{"fileId":"<fileId>","takenAt":"2024-01-01T12:00:00Z"}'
```

### Analyze photo with AI keywords

```bash
curl -X POST http://localhost:3000/photos/<photoId>/ai/analyze \
  -H 'Authorization: Bearer <accessToken>' \
  -H 'Content-Type: application/json' \
  -d '{"keywords":["plage","soleil"]}'
```

### Search photos by AI keywords

```bash
curl -X GET 'http://localhost:3000/photos/ai/search?keywords=plage,soleil&limit=40' \
  -H 'Authorization: Bearer <accessToken>'
```

## Gmail (OAuth + API)

### Configuration Google Cloud

1. Créez un projet Google Cloud.
2. Activez l’API Gmail (et Drive si besoin).
3. Configurez l’écran de consentement OAuth (External) et ajoutez vos utilisateurs de test.
4. Créez un OAuth Client “Web application”.
5. Ajoutez l’URI de redirection autorisé :
   - `http://localhost:3000/mail/google/callback`

### Variables d’environnement

Remplissez ces variables dans `.env` :

```
GOOGLE_CLIENT_ID=
GOOGLE_CLIENT_SECRET=
GOOGLE_REDIRECT_URI=http://localhost:3000/mail/google/callback
BASE_URL=http://localhost:3000
SESSION_SECRET=change_me_session
```

### Flux OAuth

- Lancez le front et connectez-vous à votre compte.
- Ouvrez la page Mail, cliquez “Connecter Google”.
- Google redirige vers `/mail/google/callback` et l’app stocke les tokens en MongoDB.

### CSRF

Toutes les routes `POST/PUT/DELETE` du module mail exigent un token CSRF (`x-csrf-token`),
obtenu via `GET /mail/csrf`. Le frontend gère ce token automatiquement.
