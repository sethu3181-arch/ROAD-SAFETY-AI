# RoadShield AI — 10-Slide Pitch Deck Outline
**IIT Madras CoERS Road Safety Hackathon 2027**

> Use alongside `docs/PITCH_DECK.html`. Replace `[SCREENSHOT]` placeholders with real captures from your running app. Do not add unverified metrics, partnerships, or collision-prevention claims.

### Slide 1 — Title
- **RoadShield AI**: *Every Road. Every Turn. Every Life Matters.*
- Driver slogan: *Navigate Smart. Drive Safe.*
- Team placeholder: `[Team Name · Members · Institution]`
- Tag: Prototype for IIT Madras CoERS Road Safety Hackathon 2027

### Slide 2 — The Problem
- Drivers lack advance awareness of cross-traffic turning intentions at unsignalized junctions and upcoming road-geometry/surface hazards.
- Road engineers work with scattered evidence where missing crash records are often misread as "zero risk."
- Ordinary navigation optimizes ETA, rarely bridging verified engineering safety data with transparent, privacy-first cooperative alerts.

### Slide 3 — Proposed Solution
- One platform connecting **two role-separated environments**:
  1. **Driver Road Safety Application**: Live GPS, route guidance, road-ahead awareness, Guardian Network cooperative alerts, AI safety assistant.
  2. **Road Safety Engineering Platform**: Risk Score + Evidence Confidence screening, append-only field verification, IRC catalogue, BOQ, budget prioritization, approval workflow.
  3. **Super Admin Console**: User/role governance, audit logs, diagnostics (hidden from drivers).

### Slide 4 — Driver Application (`[SCREENSHOT: Driver Home]`)
- Personalized greeting, foreground live GPS, destination routing, Google Traffic layer toggle, 2D/tilted map & Street View capture date.
- **Single unified road-ahead engine** classifying 4 honest tiers: `VERIFIED`, `MAP-DERIVED`, `HISTORICAL`, `UNVERIFIED`.
- Consecutive curves (`right → left → right`), hairpins, elevation grade estimates, schools (POI ≠ official zone), route filtering & automatic passed-hazard cancellation.
- Strict `LIVE MODE` vs `DEMO MODE` separation.

### Slide 5 — Guardian Network (`[SCREENSHOT: Guardian Network DEMO]`)
- Opt-in, anonymous (rotating temporary IDs) WebSocket conflict engine — **never proximity-only**.
- Intersects **2D projected paths & ETAs** for straight-vs-right-turn (symmetric 2-way wording), left-turn, head-on, merge, sudden braking (`>2.5 m/s²`), and 3/4+ vehicle conflicts.
- Compares planned route vs actual heading (`DEVIATING`), suppresses directional claims when GPS accuracy `>35 m` or updates delay `>5 s`, expires stale vehicles after `12 s`, and cancels diverging passes.
- Separate **Participant Traffic Density** readout (distinct from Google Traffic).

### Slide 6 — Engineering Platform (`[SCREENSHOT: Risk Screener]`)
- Deterministic risk engine keeping **Risk Score** and **Evidence Confidence** strictly separate.
- Missing crash data is never imputed as zero risk (triggers **Hidden Risk** flag).
- Append-only field verification preserving location, source, date, verifier, photo evidence, and conflicting reports.
- IRC intervention catalogue (general references flagged for edition/clause confirmation), BOQ estimates, budget prioritisation, formula-safe CSV exports, and approval separation of duties.

### Slide 7 — Technology & Architecture
- **Frontend**: React 19, TypeScript, Vite, Tailwind CSS v4, `@vis.gl/react-google-maps`, `recharts`.
- **Backend**: Node.js + Express (`server.ts`) + WebSocket (`ws` on `/ws/guardian`).
- **Database**: Cloud SQL for PostgreSQL (`asia-south1`) with Drizzle ORM (12 parameterized tables).
- **External APIs**: Google Maps Platform (Maps JS, Places New, Routes, Elevation, Geocoding proxy, Street View) + Gemini API server proxy.
- **Security**: Persistent 56-char `AUTH_SESSION_SECRET`, HMAC-SHA256 DB sessions (never in `localStorage`), `scrypt` passwords, atomic one-time `SUPER_ADMIN` claim (`vetrivel`), RBAC, rate limiting, replay/clock-skew checks, `bun audit` clean (0 advisories).

### Slide 8 — Innovation & Differentiation
- Combines **cooperative multi-vehicle path-intersection conflicts**, **route-geometry road-ahead awareness**, and **engineering evidence management** in one platform.
- Strict honesty by design: never fabricates blind curves, school-zone speed limits, live municipal feeds, vehicle-class camera detection, or zero-risk scores from missing data.
- Privacy by design: zero peer exact coordinates, names, plates, or phones broadcast; no raw GPS tracks stored in PostgreSQL.

### Slide 9 — Validation, Results & Honest Limitations
- **Completed & Automated (`PASS`)**: `23/23` unit/integration tests (Guardian 13/13, Road-Ahead 8/8 suites, Risk Engine 2/2), `10/10` live-server security checks, `vite build`, `tsc --noEmit`, `bun audit` (0 advisories).
- **Not Yet Physically Tested**: 2-, 3-, and 4-phone closed-course `LIVE MODE` trials (`docs/PHYSICAL_DEVICE_TEST_PLAN.md` ready).
- **Known Limits**: Single-instance in-memory WS/rate-limit state (`max-instances=1` for pilot), mobile browser background GPS throttling, dependence on network & participating vehicles, advisory-only alerts.

### Slide 10 — Impact, Pilot Plan & Future Roadmap
- **Controlled Pilot Plan**: (1) Manual admin claim & GCP key restrictions → (2) Closed-course 2–4 phone tests → (3) Opt-in campus/single-corridor trial → (4) Qualified engineer review of IRC clauses & SOR rates.
- **Future Roadmap (Planned)**: Shared Redis backing for multi-instance WS scaling, native mobile background GPS SDK, hardware V2X/OBU bridge, validated municipal roadworks & crash-record integrations.
- Closing: ***"Every Road. Every Turn. Every Life Matters."***
