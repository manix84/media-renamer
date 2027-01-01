# Private Media Renamer metadata Worker

This optional personal deployment relays the built-in TMDB, TVDB Aired, and AniList metadata calls. Matching, caches, paths, files, renaming, generated sidecars and third-party extension integrations remain on the desktop; artwork is still requested from its existing CDN. The Worker is stateless except for a short-lived, in-memory TVDB login token. It does not use D1, KV, R2, or persistent request logs/metadata caches. Cloudflare and providers may process ordinary network information. Do not enable request body logging or tracing containing titles or credentials.

## Deploy (Cloudflare Free Workers)

Create a dedicated Worker named `media-renamer-api` (do not reuse Media Scout's Worker or its secrets). For staging while the Worker pull request is open, connect this repository with production branch `feat/private-metadata-worker`. Switch the production branch to `main` only after the reviewed changes are merged and verified.

| Workers Builds setting | Value |
| --- | --- |
| Root directory | `/` |
| Build command | `node --test worker/index.check.mjs` |
| Deploy command | `npx --yes wrangler@4.173.0 deploy --config worker/wrangler.jsonc` |
| Preview builds | Disabled |

If the first build ran against `main` before the Worker files were merged, retrying that build uses the original revision. Correct the production branch and trigger a new build from the feature branch (for example, by pushing a new commit). Confirm the new build uses the intended branch and revision before configuring credentials.

Optional build variable: `SKIP_DEPENDENCY_INSTALL=1` in **Settings → Builds → Build variables and secrets**. The Worker tests use Node's standard library and the deploy command invokes the pinned Wrangler version directly, so Cloudflare does not need to install the Electron desktop application's dependencies. This is a build variable, not a runtime secret.

Before enabling the desktop connection, configure **Settings → Variables and Secrets** on the **runtime Worker**, not Builds. Use Secret for all credential values:

- `MEDIA_RENAMER_WORKER_KEY`: generate a random URL-safe access key (e.g. `openssl rand -hex 32`). Keep it private, and use the same key in Media Renamer. Do not put it in source, a Vite variable, a URL, a GitHub secret for packaging, or screenshots.
- `TMDB_ACCESS_TOKEN`: TMDB API read access token.
- `TVDB_API_KEY`: optional eligible TVDB API key; required for TVDB Aired show numbering.
- `TVDB_SUBSCRIBER_PIN`: optional subscriber PIN, only when required by the account. Use only credentials whose licence permits this private relay. Do not distribute this key, relay, or subscriber access to others.

AniList uses a fixed read-only title-alias query, without a key. Worker secrets must be present at runtime; an unset/invalid relay key fails closed. The Worker exposes only a small set of authenticated read-only operations, not an unrestricted proxy. It does not accept or return provider login credentials. Do not ship the private access key in the public app. Keep Free-plan quotas in mind; the app's existing local cache helps limit requests.

## Connect a desktop installation

In **Preferences → API keys**, enter your exact deployed HTTPS Worker origin (for example the `workers.dev` URL supplied by Cloudflare) and the private access key. Choose **Verify and enable Worker**. An authenticated status check confirms the endpoint and that TMDB credentials are configured. TVDB status indicates whether its runtime key is present; this check does not validate the upstream provider licence/token. Both settings are saved together in the existing secure credential vault. This opt-in avoids changing current installations or publishing a private key. Existing direct credentials remain available if you explicitly remove the saved Worker configuration. Metadata Worker mode never silently falls back to direct provider requests if a request fails. Removing the saved configuration restores environment configuration if present, otherwise direct mode.

For a local developer-managed configuration instead, set both `MEDIA_RENAMER_WORKER_URL` and `MEDIA_RENAMER_WORKER_KEY` in a private `.env` (or environment) and restart the app. A saved setting takes precedence. Do not commit populated files. Partial or invalid settings fail closed.

## Verify before switching releases

1. Deploy the Worker, verify authenticated status, and check an actual known TMDB search, TVDB Aired episode lookup and AniList alias lookup. Use synthetic/example titles rather than real library names. Confirm the Worker rejects unauthenticated and unsupported routes.
2. In an isolated Media Renamer profile, enable the Worker; check movie and show selection, episode ordering, artwork and existing cache. Verify the app still renames a synthetic file locally and that network inspection shows no direct metadata API calls while enabled. Turn the Worker off temporarily; cached data and local renaming should remain usable, and new requests should report a clear error with no direct API fallback. Existing direct credentials must survive removal of the Worker setting.
3. Repeat on released Windows/macOS/Linux packages before deciding whether to remove the legacy bundled TMDB helper or make a Worker the distribution default. Never distribute a shared private key. This change deliberately leaves the current packaging/release helper unchanged until migration is verified.

## Local test (no account or secrets)

```bash
node --test worker/index.check.mjs
npm run check
npx --yes wrangler@4.173.0 deploy --config worker/wrangler.jsonc --dry-run --outdir /tmp/media-renamer-worker-dry-run
```

The tests inject synthetic provider responses, so no private library data, real provider keys or production Cloudflare calls are required. `--dry-run` does not publish or configure a Worker.
