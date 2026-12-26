# RoadShield AI — Road-Ahead Data Quality & Classification Guide

All road-ahead hazard evaluation runs through a single unified engine: `/src/lib/road-ahead-engine.ts`. No duplicate warning engines exist.

## 1. The Four Strict Classification Tiers

| Classification | UI Badge | Priority Rank | Meaning & Trust Level |
|---|---|---|---|
| `VERIFIED_HAZARD` | **Verified** | 4 (Highest) | Confirmed recent observation (`evidenceLevel === 1`, `VERIFIED`, `≤ 180 days` old) recorded by an authorized `ENGINEER` or `SUPER_ADMIN` with location, source, date, and verifier name. |
| `MAP_DERIVED_FEATURE` | **Map-derived** | 3 | Computed strictly from Google Maps route geometry, Elevation API samples, or Google Places API (New) POIs. Useful situational context — **never** a field-verified hazard boundary. |
| `HISTORICAL_RECORD` | **Historical** | 2 | Past observation (`evidenceLevel ≥ 3`, `HISTORICAL`, or `> 180 days` old). Explicitly labelled with observation date and disclaimer — **never** presented as a confirmed current live hazard. Records `> 180 days` downgrade `HIGH` severity to `MEDIUM` and confidence to `LOW`. |
| `UNVERIFIED_REPORT` | **Unverified** | 1 (Lowest) | Active observation marked `UNVERIFIED`, `PENDING_REVIEW`, or `CONFLICT_FLAGGED`. Always carries `LOW` confidence and advises visual verification. |

## 2. Category-by-Category Data Rules

| Category | Source | Tier(s) | Automated Test | Honest Constraints |
|---|---|---|---|---|
| **Schools (`SCHOOL_POI`)** | Google Places API (New) | `MAP_DERIVED_FEATURE` | `PASS` | Identifies nearby school POIs only — **not** an official school-zone boundary. Speed limits and operating hours are never invented. |
| **Verified School Zones (`VERIFIED_SCHOOL_ZONE`)** | Engineering DB (`evidence_observations`) | `VERIFIED_HAZARD` | `PASS` | Requires verified backend field records. |
| **Pedestrian Crossings (`PEDESTRIAN_CROSSING`)** | Places API / Engineering DB | `MAP_DERIVED_FEATURE` / `VERIFIED_HAZARD` | `PASS` | Coverage varies by map data and field surveys. |
| **Sharp Left / Right Turns** | Route polyline geometry | `MAP_DERIVED_FEATURE` | `PASS` | Requires active route polyline (`≥ 42°` turn angle). |
| **Hairpin Bends (`HAIRPIN_BEND`)** | Route polyline geometry (≤75 m apex window) | `MAP_DERIVED_FEATURE` | `PASS` | Explicitly labelled *"not field-verified blind bend"*. |
| **Consecutive Curves (`WINDING_SECTION`)** | Route polyline geometry | `MAP_DERIVED_FEATURE` | `PASS` | Requires `≥ 3` significant curves (`≥ 42°`) within `750 m`; displays direction sequence (e.g., `right → left → right`); gentle bends ignored; auto-cancels after passing. |
| **Blind Curves (`BLIND_CURVE`)** | Engineering DB **only** | `VERIFIED_HAZARD` / `UNVERIFIED_REPORT` | `PASS` | **Never** inferred from sharp bends, mountain roads, or satellite imagery. Requires verified field records. |
| **Mountain Roads (`MOUNTAIN_ROAD`)** | Elevation API + route geometry | `MAP_DERIVED_FEATURE` | `PASS` | Terrain estimate only — does not confirm surface distress or rockfall hazards. |
| **Steep Uphill / Downhill Gradients** | Google Elevation API (max 24 pts/route) | `MAP_DERIVED_FEATURE` | `PASS` | Labelled as **estimated grade (%)**; fails silently to empty when quota/data unavailable. |
| **Busy Intersections (`BUSY_INTERSECTION`)** | Engineering DB | `VERIFIED_HAZARD` | `PASS` | Not backed by a live municipal traffic feed. |
| **Accident-Prone Sections (`ACCIDENT_PRONE_SECTION`)** | Engineering DB | `VERIFIED_HAZARD` / `HISTORICAL_RECORD` | `PASS` | No crash rates, statistics, or government records are invented. Outdated records (`> 180 days`) downgrade to `HISTORICAL_RECORD`. |
| **Roadworks & Construction (`ROADWORK_CONSTRUCTION`)** | Engineering DB | `VERIFIED_HAZARD` / `UNVERIFIED_REPORT` | `PASS` | No live municipal roadworks feed is connected; relies on backend records with observation dates and sources. |

## 3. Operating Modes & Warning Timing

- **No-Destination Mode**: Uses foreground GPS, heading, and speed (`≥ 1.5 m/s`, accuracy `≤ 45 m`) to surface nearby POIs and backend hazards without fabricating route geometry. Passed hazards behind the moving vehicle (`|rel| > 110°`, `dist > 25 m`) auto-cancel.
- **Destination Navigation Mode**: Uses point-to-segment projection (`distanceAheadOnRoute`) on sparse or dense route polylines to include only upcoming on-route features, exclude off-route noise, recalculate when routes change, and cancel passed items immediately (`> 15 m` behind).
- **Poor GPS & Missing Data**: Accuracy `> 45 m` downgrades confidence to `LOW` and direction to `NEARBY`. Missing geometry/hazards emit `0` warnings and display honest *"Road risk data unavailable"* / *"Not assessed"* states — never zero risk.
- **Alert Deduplication & Cooldown**: `AlertCooldownTracker` (45 s default cooldown) re-triggers only on closer approach (`≤ 50%` distance and `≤ 350 m`), severity escalation, or cooldown expiry. Active Guardian Network warnings always take priority over road-ahead TTS.

## 4. Engineering Field-Verification Workflow

Engineers (`ENGINEER` / `SUPER_ADMIN`) submit append-only records via `POST /api/eng/segments/:id/evidence`, capturing:
- Location (`lat`, `lng`), hazard category, description, recommended precaution, severity (`HIGH`/`MEDIUM`/`LOW`/`INFO`)
- Observation date, data source, evidence level (`1` = `VERIFIED`, `2–5` = `HISTORICAL`)
- Optional compressed photo (`jpeg`/`jpg`/`png`/`webp` data URI)
- Conflict link (`flagConflictWithId` → `CONFLICT_FLAGGED` without overwriting prior evidence)
- Verifier name (`req.authUser.displayName`) and creation timestamp (`createdAt`)

Only verified records surface as `VERIFIED_HAZARD` in the Driver Application. No synthetic hazards are inserted into `LIVE MODE`.
