# Forge Web

The reference React PWA for Forge, backed by Forge's SQLite storage with Drizzle.

## Database

This template owns its schema with Drizzle. The `notes` table in
`src/db/schema.ts` uses Forge's four managed columns — `id`, `version`,
`createdAt`, and `updatedAt` — which Forge generates and maintains for you.

`forge.json` wires the migration directory and build output:

```json
{
  "siteId": "web",
  "entry": "dist",
  "apiBaseUrl": "http://localhost:8787",
  "spa": true,
  "database": {
    "migrations": "drizzle"
  }
}
```

Generate migrations after changing the schema, then apply them:

```bash
pnpm db:generate
forge db push
```

The home route reads and writes notes through the typed `client.db.table(notes)`
client from `@app/sdk`.
