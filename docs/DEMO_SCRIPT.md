# RoadShield AI — Two-Minute Demonstration Video Script

> **Honesty Requirement**: Label every recorded segment visibly as **`LIVE MODE`** or **`DEMO MODE`**. Never describe a simulated scenario as a live road test.

## Shot List, Timing & Narration

### 0:00–0:15 — Introduction & Problem
- **Screen**: Title slide (`docs/PITCH_DECK.html`, Slide 1–2) or Driver Home landing frame.
- **Show**: Project name, tagline (*"Every Road. Every Turn. Every Life Matters."*), and concise problem visual (unsignalized junction turning conflicts + disconnected engineering risk data).
- **Narration**: *"Drivers rarely get advance notice of another vehicle's planned turn across an intersection or verified road hazards ahead, while road engineers work with disconnected, incomplete data. Meet RoadShield AI — an advisory road safety platform uniting live navigation, cooperative vehicle awareness, and evidence-based engineering."*
- **Devices**: Single laptop screen.

### 0:15–0:35 — Driver Home, Greeting & Live GPS (`LIVE MODE`)
- **Screen**: Driver Home screen (`LIVE MODE` clearly visible).
- **Show**: Personalized time-aware greeting, slogans (*"Navigate Smart. Drive Safe."*), foreground GPS status badge, live interactive Google Map, nearby map-derived places (e.g., school/hospital POIs), and Permission Centre status.
- **Narration**: *"In LIVE MODE, drivers get immediate awareness without entering a destination — personalized greeting, live foreground GPS, and nearby map-derived places clearly distinguished from officially verified school zones or historical records."*
- **Devices**: 1 device (browser with foreground GPS enabled).

### 0:35–0:55 — Destination Navigation & Road-Ahead Warnings (`LIVE MODE`)
- **Screen**: Navigation view & map.
- **Show**: Selecting a destination with Places autocomplete, computed route polyline, **Traffic** layer toggle (note source: Google Maps), upcoming road-ahead warning card with classification badge (`Map-derived` / `Verified` / `Historical` / `Unverified`), and Street View capture date if available.
- **Narration**: *"When navigating, RoadShield AI evaluates actual route geometry for sharp turns, hairpins, consecutive curves, and estimated elevation gradients — while filtering out off-route noise and cancelling warnings automatically after you pass them. The Google Traffic layer stays clearly separate from Guardian participant counts."*
- **Devices**: 1 device.

### 0:55–1:20 — Guardian Network Multi-Vehicle Conflict (`DEMO MODE`)
- **Screen**: Switch explicitly to **`DEMO MODE`** → open **Guardian Network**.
- **Show**: Explicit opt-in consent button → click **Straight vs Right Turn (Driver A)** showing **RIGHT** arrow, urgency badge, planned-route wording, and right-of-way framing. Then switch to **Driver B** perspective (**LEFT** arrow, straight-through vehicle). Briefly trigger **4-Vehicle Intersection** (showing separate Traffic Density card) and **Route Deviation** / **Clear Scenarios**.
- **Narration**: *"Now switching to DEMO MODE to illustrate our Guardian Network conflict engine. Unlike proximity alerts, it intersects 2D projected paths and ETAs. Driver A hears a right-side planned turn warning; Driver B hears left-side cross-traffic continuing straight. If a driver deviates from their route or stops sharing, the warning immediately downgrades or clears. In real life, this requires participating phones with live GPS."*
- **Devices**: Single laptop in `DEMO MODE` (multi-phone `LIVE MODE` footage only once physically tested!).

### 1:20–1:40 — Engineering Platform (`DEMO MODE`)
- **Screen**: Switch to the RBAC-protected **Engineering Platform**.
- **Show**: Corridor Overview, Risk Screener showing **Risk Score separate from Evidence Confidence**, Hidden Risk flag (missing crash data never treated as zero risk), append-only field verification record with verifier/date/source, and BOQ item with estimate status label.
- **Narration**: *"Behind role-based access, engineers assess segments where Risk Score and Evidence Confidence stay strictly separate — missing crash data is never assumed zero risk. Engineers log append-only field verifications with dates and sources, which feed approved hazards back to drivers."*
- **Devices**: 1 device (`ENGINEER` or `SUPER_ADMIN` session).

### 1:40–1:55 — Technology, Automated Testing & Honest Validation
- **Screen**: `docs/PITCH_DECK.html` Slide 7 & Slide 9.
- **Show**: Stack overview (React, Express, WebSocket, Cloud SQL PostgreSQL, Google Maps Platform, Gemini AI), `23/23` automated tests passing, `10/10` live security checks, `bun audit` clean, and explicit note: **physical multi-phone road testing is next (plan prepared)**.
- **Narration**: *"Built on React, Express, WebSocket, PostgreSQL, and Google Maps Platform with persistent HMAC session signing, strict RBAC, and zero-PII location sharing. All 23 automated engine tests and 10 live security checks pass; controlled 2-to-4-phone physical road testing is scheduled next."*
- **Devices**: 1 laptop screen.

### 1:55–2:00 — Closing Statement
- **Screen**: Title / Closing slide (`docs/PITCH_DECK.html`, Slide 10).
- **Narration**: *"RoadShield AI assists driver awareness — it never replaces safe driving or traffic laws. Every Road. Every Turn. Every Life Matters."*

---

## Backup Plan if Live Network or GPS Fails During Recording
1. Keep pre-recorded clean clips of Navigation & Map rendering (`LIVE MODE`) ready locally before recording the voiceover.
2. Run the Guardian conflict and Engineering demos in **`DEMO MODE`** (no GPS dependency) — label them explicitly as `DEMO MODE`.
3. Never splice simulated clips into a segment labelled `LIVE MODE`.
