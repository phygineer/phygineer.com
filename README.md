# phygineer.com
The research project

## Local Development

```bash
npm install
npm run dev
```

Run tests:

```bash
npm test
```

## Hostinger Node.js Deployment

- **Entry file:** `server.js`
- **Start command:** `npm start`
- **Port:** Reads `process.env.PORT` (defaults to `3000` locally)
- **Static files:** Served from `public/`
- **Database:** MySQL pool in `src/db.js` (`DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_NAME`, optional `DB_SSL=true`)
- **Environment variables:** Set `DB_HOST=localhost` in Hostinger hPanel; for local dev against the same DB, copy `.env.example` to `.env`, enable Remote MySQL in hPanel for your IP, and use Hostinger's remote hostname as `DB_HOST`.

