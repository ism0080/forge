# App Web

The reference React PWA for the single-app template, backed by the shared notes
API.

## Development

Run the API server and the web app together from the repo root:

```bash
pnpm dev
```

Or run them separately:

```bash
pnpm dev:api
pnpm --filter @app/web dev
```

Vite proxies `/api` and `/health` to `http://localhost:8787`. In production the
app is served at `/` alongside the API, so the SDK client uses an empty base
URL unless `VITE_API_BASE_URL` is set.

The home route reads, creates, edits, and deletes notes through the typed
`client.notes` API from `@app/sdk` with TanStack Query.
