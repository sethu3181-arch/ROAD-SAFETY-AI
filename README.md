# RoadShield AI

**Intelligent Road Safety, Live Navigation & Cooperative Vehicle-Awareness Platform**

> *"Every Road. Every Turn. Every Life Matters."*
> *"Navigate Smart. Drive Safe."* — *Your intelligent road safety companion.*

---

## Problem Statement

Road crashes frequently involve preventable awareness failures:
- **Intersection, turning & merging conflicts**: Drivers lack advance notice of another vehicle's planned turn across an unsignalized junction.
- **Road-ahead hazards**: Unfamiliar sharp turns, hairpins, consecutive curves, steep gradients, school crossings, and work zones surprise approaching drivers.
- **Limited participating-vehicle awareness**: Existing navigation apps optimize ETA without cooperative path-intersection warnings.
- **Disconnected engineering evidence**: Road safety engineers deal with scattered records where missing crash data is mistakenly treated as zero risk.

## Proposed Solution

RoadShield AI connects **two strictly separated, role-protected environments** on a shared PostgreSQL backend:

1. **Driver Road Safety Application**: Distraction-minimized dark UI providing foreground live GPS, route guidance, Google Traffic layer, route-geometry road-ahead warnings, AI safety assistant, Permission Centre, and opt-in **Guardian Network** cooperative warnings.
2. **Road Safety Engineering Platform** (`ENGINEER` / `SUPER_ADMIN`): Risk Screener (Risk Score separated from Evidence Confidence), Hidden Risk flag, append-only field verification, IRC intervention catalogue, BOQ builder, budget prioritisation, formula-safe CSV exports, approval workflow, and Super Admin Console.

---

## Major Features

- **Live Map & Foreground GPS**: Interactive Google Map (2D, supported tilt/3D buildings, Satellite, Street View with capture date) and real-time location without requiring a destination.
- **Destination Navigation**: Google Places API (New) autocomplete, `Route.computeRoutes`, point-to-segment route filtering, route recalculation, and automatic cancellation of passed hazards.
- **Road-Ahead Hazard Awareness** (`src/lib/road-ahead-engine.ts`): Single unified engine distinguishing 4 strict tiers — `VERIFIED_HAZARD`, `MAP_DERIVED_FEATURE`, `HISTORICAL_RECORD`, and `UNVERIFIED_REPORT` — covering school POIs vs verified school zones, sharp turns, hairpins, consecutive curves (with direction sequence), elevation grades, mountain roads, pedestrian crossings, busy intersections, verified blind curves, accident-prone sections (`>180 d` downgraded), and roadworks.
- **Guardian Network Conflict Engine** (`src/server/guardian.ts`): Authenticated opt-in WebSocket layer using 2D local-plane path intersections and ETAs (straight-vs-right-turn 2-way warnings, left-turn, head-on, merge, sudden deceleration, 3/4+ vehicle conflicts, intention deviation vs heading, poor-GPS suppression, delayed-update downgrade, `12 s` stale expiry, diverging-pass cancellation, `10 s` server TTS cooldown).
- **Separate Traffic Information**: Google Maps `TrafficLayer` is kept visually and logically distinct from Guardian participating-vehicle density.
- **Voice & Visual Warnings**: Cooldown-gated spoken alerts synchronized with accessible visual banners and directional arrows.
- **Engineering Risk Assessment**: Deterministic scoring where missing indicators are never imputed as zero risk.
- **Security & RBAC**: Persistent HMAC-SHA256 DB sessions, `scrypt` passwords, strict backend RBAC (`DRIVER`, `ENGINEER`, `SUPER_ADMIN`), atomic one-time `vetrivel` admin claim, rate limiting, and zero-PII peer broadcasting.

---

## Architecture

```mermaid
flowchart LR
  subgraph Client["Browser Client (React 19 + Vite + Tailwind v4)"]
    D["Driver App\n(Map, Road-Ahead Engine, Permission Centre)"]
    E["Engineering Platform\n& Super Admin Console"]
  end

  subgraph Server["Node.js + Express (server.ts)"]
    AUTH["Auth & RBAC\n(scrypt + HMAC-SHA256 DB Sessions)"]
    API["REST APIs\n(/api/driver/*, /api/eng/*, /api/admin/*)"]
    WS["Guardian Network WS\n(/ws/guardian, in-memory hub)"]
    RISK["Deterministic Risk Engine\n(src/server/risk-engine.ts)"]
    AI["AI Assistant Proxy\n(@google/genai)"]
  end

  DB["Cloud SQL PostgreSQL\n(Drizzle ORM · 12 Tables)"]
  GMAPS["Google Maps Platform\n(Maps JS, Places New, Routes,\nElevation, Geocoding, Street View)"]

  D -->|HTTPS + Bearer| API
  D -->|WSS + Token| WS
  D -->|Browser Key| GMAPS
  E -->|HTTPS + Bearer| API
  API --> AUTH
  API --> RISK
  API --> AI
  API --> DB
  API --> GMAPS
  WS --> AUTH
```

---

## Setup Instructions

### Requirements
- Node.js 20+ (or compatible runtime with `tsx`)
- PostgreSQL database (Cloud SQL PostgreSQL configured for this project in `asia-south1`)
- Google Maps Platform API key & Gemini API key

### Installation
```bash
npm install
```

### Environment Variables (names only — see `.env.example`)
- `AUTH_SESSION_SECRET` — Server-only random secret (`≥ 32` characters) for HMAC-SHA256 session signing
- `GEMINI_API_KEY` — Server-side Gemini API key
- `VITE_GOOGLE_MAPS_API_KEY` — Google Maps browser key (restrict HTTP referrers & APIs in GCP Console)
- `SQL_HOST`, `SQL_USER`, `SQL_PASSWORD`, `SQL_DB_NAME` — PostgreSQL credentials (server-side only)
- `INITIAL_ADMIN_USERNAME` — Optional override for one-time initial admin claim (default: `vetrivel`)
- `NODE_ENV` — `development` or `production`
- `APP_URL` — Deployed HTTPS base URL

### Commands
```bash
# Development server (port 3000)
npm run dev

# TypeScript check
npm run lint

# Production build
npm run build

# Production start (requires NODE_ENV=production and single instance max-instances=1)
npm start
```

### Database Schema
Managed via Drizzle ORM (`src/db/schema.ts`, 12 tables). Never commit `.env` files or real credentials.

### Initial Administrator Setup
The initial `SUPER_ADMIN` username (`vetrivel`) is **not** automatically claimed and receives no privileges from its username alone. Claim it manually once through the login screen's **Initial Administrator Setup** form (locked atomically via PostgreSQL advisory lock).

---

## Safety Limitations

- **Advisory only**: RoadShield AI assists driver awareness and **never guarantees collision prevention**. Always obey signals, posted signs, and right-of-way rules.
- **GPS accuracy**: Consumer smartphone GPS drifts (`±3–15 m` open sky, worse near buildings/trees/flyovers); directional side claims are withheld when accuracy degrades.
- **Browser background limits**: Web browsers pause or stop GPS tracking when minimized, locked, or throttled by battery saver.
- **Network & participation dependence**: Cooperative Guardian warnings require internet connectivity and active opt-in participation from other vehicles.
- **Map & data coverage**: Places, Elevation, Traffic, and Street View vary by region. 3D/Street View imagery does not detect potholes, surface damage, or vehicle classes automatically. No live municipal roadworks or crash feeds are connected.
- **Physical tests pending**: Automated tests passed, but closed-course 2–4 phone physical road tests are **`NOT TESTED`** (`docs/PHYSICAL_DEVICE_TEST_PLAN.md`).
- **Single-instance constraint**: Pilot deployment requires **`max-instances=1`** because `GuardianNetworkHub` and `authRateMap` use in-memory state.

---

## Screenshots & Demo Video

- `[PLACEHOLDER]` Driver Home & Live GPS Screenshot (`LIVE MODE`)
- `[PLACEHOLDER]` Destination Navigation & Road-Ahead Warnings Screenshot (`LIVE MODE`)
- `[PLACEHOLDER]` Guardian Network Crossing Conflict Screenshot (`DEMO MODE`)
- `[PLACEHOLDER]` Engineering Risk Screener & BOQ Screenshot (`DEMO MODE`)
- `[PLACEHOLDER]` Two-Minute Demo Video URL (script in `docs/DEMO_SCRIPT.md`)

---

## Project Documentation

- [`docs/SECURITY_AUDIT.md`](docs/SECURITY_AUDIT.md) — Final security audit & manual admin claim guide
- [`docs/SECURITY_PRIVACY_AUDIT.md`](docs/SECURITY_PRIVACY_AUDIT.md) — End-to-end 9-flow privacy audit
- [`docs/ROAD_AHEAD_DATA_GUIDE.md`](docs/ROAD_AHEAD_DATA_GUIDE.md) — 4 classification tiers & field-verification rules
- [`docs/GUARDIAN_NETWORK_TEST_REPORT.md`](docs/GUARDIAN_NETWORK_TEST_REPORT.md) — Automated test results & physical status
- [`docs/PHYSICAL_DEVICE_TEST_PLAN.md`](docs/PHYSICAL_DEVICE_TEST_PLAN.md) — 33-scenario controlled closed-course test plan
- [`docs/DEPLOYMENT_CHECKLIST.md`](docs/DEPLOYMENT_CHECKLIST.md) — Production secrets, GCP key restrictions & Cloud SQL backups
- [`docs/HACKATHON_SUBMISSION_CHECKLIST.md`](docs/HACKATHON_SUBMISSION_CHECKLIST.md) — IIT Madras CoERS 2027 submission tracker
- [`docs/DEMO_SCRIPT.md`](docs/DEMO_SCRIPT.md) — Timed 2-minute demonstration script
- [`docs/PITCH_DECK_OUTLINE.md`](docs/PITCH_DECK_OUTLINE.md) & [`docs/PITCH_DECK.html`](docs/PITCH_DECK.html) — 10-slide presentation deck
