# RoadShield AI — Production Deployment & Operations Checklist

> **Do NOT deploy publicly until every item under "Required Before Production" is verified.**
> This project has **not** been automatically deployed to production.

## 1. Environment Separation

| Environment | Purpose | Current Status | Notes |
|---|---|---|---|
| **Development** | AI Studio preview (`ais-dev-...run.app`) | **ACTIVE & VERIFIED** | `AUTH_SESSION_SECRET` (56 chars) injected; `GET /api/health` returns `sessionSecretPersistent: true`; DB reachable. |
| **Staging** | Controlled closed-course 2–4 phone pilot | **NOT CONFIGURED** | Recommended before public pilot with isolated DB & restricted browser key. |
| **Production** | Public / official deployment | **NOT DEPLOYED** | Do **not** assume dev secrets or settings copy automatically to production Cloud Run. |

---

## 2. Production Secrets & Environment Variables

Configure via **Cloud Run Secrets / Secret Manager** (never commit `.env` files or paste values in chat/docs):

| Variable | Scope | Requirement | Status |
|---|---|---|---|
| `AUTH_SESSION_SECRET` | Server only | Cryptographically random, **≥ 32 chars** | **Dev: PASS (56 chars)** / **Prod: Manual verification required** |
| `GEMINI_API_KEY` | Server only | Valid Gemini API key | **Dev: Configured** / **Prod: Manual verification required** |
| `SQL_HOST`, `SQL_USER`, `SQL_PASSWORD`, `SQL_DB_NAME` | Server only | Cloud SQL PostgreSQL connection | **Dev: Reachable (`asia-south1`)** / **Prod: Manual verification required** |
| `INITIAL_ADMIN_USERNAME` | Server only | Defaults to `vetrivel` (never grants rights by name alone) | **Unclaimed (`adminClaimed: false`)** |
| `VITE_GOOGLE_MAPS_API_KEY` | Browser bundle (public by design) | **Must** be restricted by HTTP referrer & API list in GCP Console | **Manual restriction required** |
| `NODE_ENV` | Server | Set to `production` to serve built `dist/` bundle | **Required on deploy** |
| `APP_URL` | Server | Exact deployed HTTPS origin | **Set after choosing final domain** |

---

## 3. Google Cloud Console — Browser API Key Restriction Steps

Apply to `VITE_GOOGLE_MAPS_API_KEY` **without breaking development access**:

1. Open **Google Cloud Console** → select the project hosting your Maps key.
2. Go to **APIs & Services → Credentials**.
3. Click the browser API key used by RoadShield AI (`VITE_GOOGLE_MAPS_API_KEY`).
4. Under **Application restrictions**, select **Websites (HTTP referrers)** and add:
   - Your approved development origin: `https://ais-dev-cuwxgllitf3atnm5clk5cg-703564386995.asia-east1.run.app/*`
   - Your approved shared preview origin (if used): `https://ais-pre-cuwxgllitf3atnm5clk5cg-703564386995.asia-east1.run.app/*`
   - **Production domain**: *add only after the final production domain is confirmed (do not invent a domain).*
5. Under **API restrictions**, select **Restrict key** and enable **only the minimum APIs actually used**:
   - **Maps JavaScript API** (live map, 2D/tilted 3D view, TrafficLayer, Street View)
   - **Places API (New)** (`AutocompleteSuggestion`, `Place.searchNearby`)
   - **Routes API** (`Route.computeRoutes`)
   - **Maps Elevation API** (`ElevationService`, optional terrain grades)
   - **Geocoding API** (server reverse-geocoding proxy `/api/driver/geocode` — *consider moving Geocoding to a separate IP-restricted server-only key in production*)
6. Click **Save** and wait ~2 minutes for propagation.
7. Reload the dev app and verify: map renders, destination autocomplete works, routes render, TrafficLayer toggles, and Street View opens.

---

## 4. Cloud SQL Backups & Point-in-Time Recovery (Manual Verification Steps)

> Administrative Cloud SQL backup settings **cannot** be inspected from the app runtime container (`NOT AVAILABLE FOR VERIFICATION`).

1. Open **Google Cloud Console → SQL**.
2. Select your PostgreSQL instance (`zippy-memento-s6t0w`, region `asia-south1`).
3. Open **Backups** in the left navigation.
4. Confirm whether **Automated daily backups** are enabled; if not, click **Edit** and enable scheduled daily backups (pick a low-traffic UTC window).
5. Enable **Point-in-time recovery (PITR)** if supported by your instance tier.
6. Confirm retention settings (e.g., 7+ automated backups, appropriate transaction log retention).
7. Perform a **safe backup verification** by cloning/restoring into a **temporary separate instance** (never overwrite or restore directly onto production data).
8. Record the recovery owner, estimated RTO/RPO, and verification date in your operations log.

---

## 5. Multi-Instance Scaling Limitation (CRITICAL)

- Both `GuardianNetworkHub` (live connected sockets & active vehicle telemetry) and `authRateMap` (auth rate limiter) store state **in memory per process**.
- **Required Cloud Run setting**: **`--max-instances=1`** until Redis or another verified shared backing store is implemented for WebSocket fan-out, vehicle state, and rate limiting.
- Do **not** silently increase `max-instances` above `1`.

---

## 6. Pre-Deployment Security & Reliability Checklist

- [x] `AUTH_SESSION_SECRET` verified in development (56 chars; `/api/health` → `sessionSecretPersistent: true`)
- [ ] Production `AUTH_SESSION_SECRET` separately configured & verified
- [ ] Production `VITE_GOOGLE_MAPS_API_KEY` HTTP referrer & minimum API restrictions applied
- [ ] Cloud SQL automated backups & PITR verified manually
- [ ] HTTPS enforced (required for browser GPS & `wss://` WebSocket)
- [ ] Confirm CORS / reverse proxy `trust proxy` and WebSocket idle timeouts
- [x] Auth rate limiting (`30 req/min/IP`), RBAC on every protected route, WS token check (`4001`)
- [x] Safe HTTP headers (`nosniff`, `Referrer-Policy`, `Permissions-Policy`)
- [x] Graceful `SIGTERM`/`SIGINT` shutdown & hourly expired-session cleanup
- [x] Non-leaky `GET /api/health` endpoint
- [x] `bun audit` clean (0 vulnerabilities across 477 packages)
- [ ] Manual initial `SUPER_ADMIN` claim (`vetrivel`) completed when ready
- [ ] Closed-course physical pilot executed (`docs/PHYSICAL_DEVICE_TEST_PLAN.md`)

---

## 7. Build, Start & Rollback Reference

- **Build command**: `npm run build` (`vite build`)
- **Type check**: `npm run lint` (`tsc --noEmit`)
- **Start command**: `npm start` (`tsx server.ts` with `NODE_ENV=production`)
- **Container limit**: `--max-instances=1` (mandatory until shared state exists)
- **Rollback procedure**:
  1. In Cloud Run, route 100% traffic back to the previous healthy revision.
  2. If `AUTH_SESSION_SECRET` changed, users cleanly re-authenticate with no database corruption.
  3. If the DB is unreachable, `/api/health` returns `503` and the frontend displays honest unavailable states rather than fabricated data.
