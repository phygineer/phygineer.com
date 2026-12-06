# phygineer.com
The research project

## Local Development

```bash
npm install
npm run migrate
npm run dev
```

Run tests:

```bash
npm test
```

## API, PocketBase Auth & SQL Migrations

- **Non-clashing API prefix:** Express routes are mounted under `/rest` so they do not collide with PocketBase (`/api/` and `/_/`).
- **Health:** `GET /rest/health` (with `/health` redirecting to `/rest/health`)
- **PocketBase Admin Auth:** `/admin` signs in against `${POCKETBASE_URL}/api/collections/_superusers/auth-with-password` (proxied via `POST /rest/auth/login`) and validates bearer tokens on `POST`, `PUT`, `PATCH`, and `DELETE` requests to `/rest/*`. Set `POCKETBASE_URL=` empty to disable PocketBase write auth locally, or set `ADMIN_API_KEY` for script access.
- **Migrations:** Put numbered `.sql` files in `migrations/` and run `npm run migrate` (pending migrations also run on `npm run build` and server startup unless `AUTO_MIGRATE=false`).
- **Categories CRUD:** `GET /rest/categories`, `GET /rest/categories/:slugOrId`, `POST /rest/categories`, `PATCH|PUT /rest/categories/:id`, `DELETE /rest/categories/:id`
- **Experiments CRUD:** `GET /rest/experiments?category=&q=&status=&difficulty=&page=&limit=`, `GET /rest/experiments/:slugOrId`, `POST /rest/experiments`, `PATCH|PUT /rest/experiments/:id`, `DELETE /rest/experiments/:id`

## Hostinger Node.js Deployment

- **Entry file:** `server.js`
- **Start command:** `npm start`
- **Build command:** `npm run build`
- **Port:** Reads `process.env.PORT` (defaults to `3000` locally)
- **Static files:** Served from `public/`
- **Database:** MySQL pool in `src/db.js` (`DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_NAME`, optional `DB_SSL=true`)
- **Environment variables:** Set `DB_HOST=localhost` and `POCKETBASE_URL=https://phygineer.com` in Hostinger hPanel; for local dev against the same DB, copy `.env.example` to `.env`, enable Remote MySQL in hPanel for your IP, and use Hostinger's remote hostname as `DB_HOST`.
