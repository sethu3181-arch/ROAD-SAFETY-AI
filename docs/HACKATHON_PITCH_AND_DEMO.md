# RoadShield AI — IIT Madras CoERS Road Safety Hackathon 2027

## Pitch Deck Outline (10 Slides)

### Slide 1 — Project Introduction
- **RoadShield AI**: *Every Road. Every Turn. Every Life Matters.*
- Intelligent Road Safety Engineering, Live Navigation & Cooperative Guardian Network Platform.
- Built to connect two protected environments on shared, verified road-safety data: a distraction-minimized **Driver Application** and a **Road Safety Engineering Platform**.

### Slide 2 — Road Safety Problem
- Drivers often lack advance notice of approaching cross-traffic, planned turning conflicts at unsignalized junctions, sudden braking ahead, and previously identified road hazards.
- Road engineers separately deal with scattered evidence, missing data treated incorrectly as zero risk, and unverified intervention cost estimates.
- Existing navigation apps focus on travel time; they rarely pair engineering evidence with cooperative intersection awareness while preserving strict honesty about data limits.

### Slide 3 — Proposed Solution
- One full-stack platform with three strictly separated roles (`DRIVER`, `ENGINEER`, `SUPER_ADMIN`):
  - **Driver App**: Live GPS navigation, Google Maps traffic & Street View, route-aware verified/historical hazard alerts, AI safety assistant, and consent-based Guardian Network.
  - **Engineering Platform**: Hidden Risk Screener, transparent Priority Index, satellite/Street View inspection, field verification, append-only conflict log, IRC intervention catalogue, BOQ builder, budget prioritization, CSV export, and approval workflow.
  - **Super Admin Console**: User/role governance, audit logs, and live system diagnostics hidden from normal drivers.

### Slide 4 — Driver Application & Live Map
- 11 focused driver screens with clean dark-mode, high-contrast typography suited for low-glare reading.
- Modern Google Maps Platform (`Route.computeRoutes`, `Places API New`, `TrafficLayer`, `AdvancedMarker`, `Street View`).
- Explicitly distinguishes **verified live data**, **historical observations with dates**, and **map-based places (e.g. schools/hospitals)** — never presenting old records as confirmed live crashes.
- Strict separation of **LIVE MODE** and **DEMO MODE**.

### Slide 5 — Guardian Network & Multi-Vehicle Conflict Awareness
- Opt-in, anonymous (rotating temporary vehicle IDs) WebSocket safety layer.
- Evaluates **2D local-plane route-polyline intersections** and curved turn trajectories — not raw distance alone.
- **Dynamic two-way wording** for crossing conflicts (e.g., straight vs right turn: straight driver hears approaching vehicle from the **right** planning a right turn; turning driver hears approaching vehicle from the **left** continuing straight).
- Validates **declared manoeuvre vs actual heading movement**, detects sudden braking (`>2.5 m/s²`), head-on & merge angles, and downgrades/withholds directional claims on poor GPS (`>35 m`) or delayed updates (`>5 s`).
- Separate **Participant Traffic Density** readout (distinct from Google Maps traffic layer).
- Alert urgency tiers (`CRITICAL`, `HIGH`, `CAUTION`, `INFO`), directional arrow indicators, and server-side voice cooldown deduplication.

### Slide 6 — Engineering Platform
- Separates risk score from evidence confidence — missing indicators are explicitly flagged (`UNASSESSED` / `INSUFFICIENT`), never silently assumed zero risk.
- Supports field verification records with photos, append-only conflict preservation, unverified-rate labels on BOQ items, separation of duties on approval states (`Draft` -> `Implemented`), and formula-safe CSV exports.

### Slide 7 — Technical Architecture & Security
- **Frontend**: React 19, Vite, Tailwind CSS, `@vis.gl/react-google-maps` (zero legacy APIs).
- **Backend**: Node.js + Express + WebSocket (`ws`) + Drizzle ORM + PostgreSQL (Cloud SQL `asia-south1`) + Gemini AI server proxy.
- **Security**: `scrypt` password hashing + `timingSafeEqual`, DB-backed HMAC-SHA256 sessions (never stored in `localStorage`), atomic one-time `SUPER_ADMIN` claim (`vetrivel`), RBAC enforcement across REST & WS, rate limiting, replay/clock-skew checks, anti-spoof speed cap, `maxPayload` cap, strict privacy (no peer coordinates/identities broadcast), and clean `bun audit` (0 advisories).

### Slide 8 — Prototype Demonstration & Validation
- Automated verification suite executed against live local Express + WebSocket + PostgreSQL server covering:
  - 2D path intersection geometry & dynamic two-way straight-vs-right-turn warnings.
  - 3-vehicle & 4-vehicle junction prioritization, sudden deceleration, intention deviation, unknown/poor GPS suppression.
  - Delayed-update degradation, voice cooldown deduplication, warning cancellation, `LIVE`/`DEMO` isolation, and cross-user isolation.
  - RBAC separation (`DRIVER` blocked from engineering/admin), approval separation of duties, BOQ validation, and CSV safety.
- **Honest validation note**: Physical multi-phone public-road testing has not yet been executed and is documented in `docs/PHYSICAL_DEVICE_TEST_PLAN.md`.

### Slide 9 — Impact, Feasibility & Pilot Plan
- Browser-ready deployment lowers onboarding friction for campus or controlled-corridor pilots (no app-store install required for initial testing).
- Planned safe pilot sequence (no unverified statistics or partnerships claimed):
  1. Controlled closed-course 2-phone and 3-phone GPS/latency validation.
  2. Single-corridor opt-in campus/volunteer trial with anonymized telemetry review.
  3. Municipal/highway engineer feedback on Priority Index weights and official SOR rate tables.

### Slide 10 — Conclusion & Future Scope
- RoadShield AI demonstrates an honest, security-first bridge between **cooperative driver awareness** and **evidence-based road safety engineering**.
- Does **not** claim autonomous collision prevention; always instructs drivers to obey traffic signals and right-of-way rules.
- **Future scope**: native mobile background GPS SDK, hardware V2X/OBU integration, validated road-user/vehicle-class edge detection, and authorized regional SOR rate feeds.

---

## Two-Minute Demonstration Script

> Label every step clearly as **LIVE MODE** or **DEMO MODE**. Do not claim simulated outputs are live road measurements.

- **0:00–0:15 — Problem**: Briefly state why crossing conflicts at unsignalized junctions and disconnected engineering data motivate RoadShield AI, emphasizing it assists awareness and never guarantees collision prevention.
- **0:15–0:35 — Driver Home & Live GPS (`LIVE MODE`)**: Open Driver Home, show foreground GPS status, nearby map-based places (schools/hospitals), and clear separation of verified vs historical notices.
- **0:35–0:55 — Navigation & Traffic Layer (`LIVE MODE`)**: Select a destination via Places autocomplete, compare computed routes, toggle the **Traffic** layer (explain it comes from Google Maps, distinct from Guardian participant counts), and open **Street View** showing capture date.
- **0:55–1:20 — Two-Vehicle Crossing Conflict (`DEMO MODE`)**: Switch to **Demo Mode**, open **Guardian Network**, opt in to consent, click **Straight vs Right Turn (Driver A)** to show directional right-side arrow, urgency badge, planned-route wording, and right-of-way framing. Then click **Straight vs Right Turn (Driver B)** to show the symmetric left-side straight-through perspective.
- **1:20–1:35 — Multi-Vehicle & Traffic Density (`DEMO MODE`)**: Click **4-Vehicle Intersection** to show prioritized multi-conflict alerts alongside the separate **Traffic Density (Guardian Participants Only)** card. Click **Route Deviation** and **Clear Scenarios** to demonstrate live downgrading and automatic cancellation.
- **1:35–1:50 — Engineering Platform (`DEMO MODE`)**: Switch to the protected **Engineering Platform**, open a corridor segment, show separated Risk Score vs Evidence Confidence, field verification / append-only conflict log, and BOQ item rate labels.
- **1:50–2:00 — Impact & Conclusion**: Summarize security-first design (opt-in privacy, unclaimed admin setup, RBAC), note physical multi-phone pilot testing is the next step, and close with *"Every Road. Every Turn. Every Life Matters."*

---

## Submission Checklist
- [x] Complete full-stack app (11 Driver screens, Engineering Platform, Super Admin Console)
- [x] Guardian Network 2D path-intersection engine + dynamic two-way crossing conflict wording
- [x] Separate Google Maps Traffic Layer + Guardian Participant Traffic Density card
- [x] Strict `LIVE MODE` vs `DEMO MODE` isolation
- [x] `esbuild` advisory (`GHSA-67mh-4wv8-2f99`) patched & audited clean
- [x] Production build & TypeScript checks passing
- [x] README, `.env.example`, pitch deck outline, 2-minute script, and physical test plan prepared
- [ ] Claim initial `SUPER_ADMIN` account (`vetrivel`) manually via the UI
- [ ] Configure a persistent 32+ character `AUTH_SESSION_SECRET` in production environment
- [ ] Execute controlled 2-phone & 3-phone physical device test plan before public pilot
