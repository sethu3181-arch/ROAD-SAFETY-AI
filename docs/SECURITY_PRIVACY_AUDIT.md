# RoadShield AI — Security & Privacy Audit (All 9 Data Flows)

> Status legend: `PASS` (verified in code/automated tests), `NEEDS USER ACTION` (external console configuration required), `UNVERIFIED` (requires live cloud/field confirmation).

## End-to-End Information Flow Audit

| # | Flow Boundary | Data Handled | Security & Privacy Controls | Status |
|---|---|---|---|---|
| 1 | **Google Maps Services** (browser Maps JS, Places New, Routes, Geocoding proxy, Street View, Elevation) | Map tiles, POIs, routes, elevation samples, imagery dates | Separate browser key (`VITE_GOOGLE_MAPS_API_KEY`); reverse geocoding proxied server-side. Never mixed with Guardian peer positions or used to train AI models. | `PASS` (code) / `NEEDS USER ACTION` (HTTP referrer & API restrictions in GCP Console) |
| 2 | **Device GPS** (`navigator.geolocation`) | Foreground lat/lng, speed, heading, accuracy, timestamp | Requested only on explicit user action / prior grant; pause/resume/stop controls in Live GPS & Permission Centre. Never claims background browser tracking. | `PASS` |
| 3 | **Driver Application** (React SPA) | UI state, in-memory bearer token, non-sensitive `rs_voice_enabled` pref | **No session tokens stored in `localStorage`.** Zero `process.env` secrets in frontend bundle. Driver UI excludes developer logs, raw IDs, and engineering controls. | `PASS` |
| 4 | **Guardian Network** (in-memory hub) | Rotating opaque `tempVehicleId`, speed, heading, accuracy, optional route slice & next manoeuvre | Explicit opt-in consent separate from GPS permission. Peer lat/lng, emails, names, phone numbers, and vehicle registration numbers are **never** broadcast to other drivers. No public live tracking map. | `PASS` |
| 5 | **Backend APIs** (Express `server.ts`) | Auth, driver hazards, engineering records, BOQ, AI proxy | `requireAuth` + `requireRole` RBAC on every protected route, Zod input validation, auth rate limiting (`30 req/min/IP`), safe HTTP headers (`nosniff`, `Referrer-Policy`, `Permissions-Policy`), formula-safe CSV export, non-leaky `GET /api/health`. | `PASS` |
| 6 | **WebSocket** (`/ws/guardian`) | Authenticated Guardian telemetry & conflict warnings | Token verified before connection (`4001` reject), `maxPayload: 64 KB`, `5 updates/sec` rate limit, `±30 s` clock-skew / replay / monotonic `seq` rejection, `LIVE` anti-spoof speed cap, strict `LIVE`/`DEMO` isolation, per-socket `DEMO` peer scoping, immediate purge & `4002` close on logout/deactivation/stop-sharing. | `PASS` |
| 7 | **Database** (Cloud SQL PostgreSQL + Drizzle ORM) | Users, `auth_sessions`, segments, indicators, assessments, evidence, BOQ, approvals, audit logs | Parameterized Drizzle ORM queries only; credentials server-side only; `scrypt` + `timingSafeEqual` passwords; HMAC-SHA256 hashed session tokens with 7-day expiry & hourly purge; raw Guardian GPS tracks are **never** persisted to PostgreSQL. | `PASS` (code) / `NEEDS USER ACTION` (enable automated daily backups in GCP Console) |
| 8 | **Engineering Platform** | Risk scores, confidence, evidence, field photos, append-only conflicts, BOQ, approvals | Restricted to `ENGINEER` / `SUPER_ADMIN` (`DRIVER` receives `403`). Separation of duties (`APPROVED`/`REJECTED`/`IMPLEMENTED` require `SUPER_ADMIN`). Missing indicators never treated as zero risk. | `PASS` |
| 9 | **Super Admin Console** | User roles, system status, audit logs | Restricted to `SUPER_ADMIN` (`403` for others). Last active `SUPER_ADMIN` demotion guard. Initial `vetrivel` claim locked atomically via `pg_advisory_xact_lock(7342911)`. Zero secret values printed in UI or logs. | `PASS` |

## Additional Audit Findings
- **Logging hygiene (`PASS`)**: Verified zero `console.log`/`warn`/`error` calls print raw GPS lat/lng coordinates or secret values.
- **Retention & deletion (`PASS`)**: Live Guardian telemetry lives strictly in memory, expires automatically after `12 s`, and is deleted immediately on `guardian:stop_sharing`, disconnect, logout, or account deactivation.
- **Dependency audit (`PASS`)**: `GHSA-67mh-4wv8-2f99` (`esbuild`) patched via override; `bun audit` clean (0 advisories across 477 packages).
- **Session secret (`PASS`)**: `AUTH_SESSION_SECRET` is configured in the development backend runtime (56 characters, meeting the 32-character minimum); `GET /api/health` confirms `"sessionSecretPersistent": true`. Production deployment secrets must be verified separately before publishing.
- **Google Maps billing & quotas (`UNVERIFIED`)**: Billing tier, quota alerts, and referrer restrictions must be confirmed by the project owner in Google Cloud Console. RoadShield AI does **not** assume Google Maps secures application-level vehicle sharing.

