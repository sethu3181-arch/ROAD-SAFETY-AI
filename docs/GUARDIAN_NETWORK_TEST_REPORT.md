# RoadShield AI — Guardian Network Test Report

> **Important Distinction**: Automated tests verify server-side conflict math, state transitions, privacy rules, and WebSocket authentication. They do **NOT** replace closed-course physical road testing with real phones and consumer GPS.

## 1. Automated Conflict Engine & Privacy Tests (`src/server/guardian.ts`)

Executed via `npx tsx` on the current codebase (**13/13 PASS, 0 FAIL**):

| # | Test Scenario | Expected Behavior | Actual Result | Status |
|---|---|---|---|---|
| 1 | Straight vs right-turn conflict (2-way) | Both Driver A (straight) and Driver B (turning right) receive directional `KNOWN_TURN_CONFLICT` with `hasPathIntersection: true`. | `A=HIGH/RIGHT`, `B=HIGH/LEFT` | **PASS** |
| 2 | Left-turn conflict | Crossing left-turn intention flagged on `LEFT` side with intersection ETA. | `HIGH/LEFT` | **PASS** |
| 3 | Head-on conflict | Opposite converging headings emit `HEAD_ON_CONFLICT`. | `HIGH, eta=4s` | **PASS** |
| 4 | Merge conflict | Shallow converging heading (`12°–45°`) emits `MERGE_CONFLICT`. | `HIGH/RIGHT` | **PASS** |
| 5 | 3-vehicle & 4+-vehicle simultaneous conflicts + density | Multiple conflicts returned independently; separate `TrafficDensitySummary` reports `GUARDIAN_OBSERVATIONS` count only. | `3-veh=2, 4+-veh=4, density=HEAVY` | **PASS** |
| 6 | Unknown intention | Never invents turn intention; emits `UNKNOWN_MANOEUVRE`, `LOW` confidence, `INTERSECTION` direction. | `conf=LOW, dir=INTERSECTION` | **PASS** |
| 7 | Intention deviation vs actual movement | Heading deviating against declared turn flips to `INTENTION_DEVIATION` (`DEVIATING`, `LOW`). | Verified | **PASS** |
| 8 | Sudden braking ahead | Speed drop `>2.5 m/s²` emits `SUDDEN_DECEL` ahead. | `CRITICAL, eta=3s` | **PASS** |
| 9 | Poor GPS accuracy (`>35 m`) | Suppresses exact `LEFT`/`RIGHT` claims and lowers confidence to `LOW`. | Verified | **PASS** |
| 10 | Delayed update (`>5 s`) & stale expiry (`>12 s`) | `>5 s` downgrades confidence with delayed note; `>12 s` returns `null` (expires). | Verified | **PASS** |
| 11 | Passed & diverging vehicles (`<65 m`) | Opposite-direction vehicles moving apart cancel immediately even within `65 m`. | `null` returned | **PASS** |
| 12 | `DEMO` / `LIVE` isolation | Cross-mode conflict evaluation always returns `null`. | `null` returned | **PASS** |
| 13 | Route cancellation | Clearing route resets turn intention to `UNKNOWN_MANOEUVRE` without lingering turn claims. | Verified | **PASS** |

## 2. Live WebSocket Security Check

| Check | Expected | Actual | Status |
|---|---|---|---|
| Invalid auth token on `ws://localhost:3000/ws/guardian` | Rejected before telemetry accepted | Closed with code `4001` (`Authentication required`) | **PASS** |

## 3. Additional Implemented Safeguards (Verified in Code)

- `10 s` server-enforced per-warning TTS cooldown (`VOICE_COOLDOWN_MS = 10_000`), bypassed on urgency escalation or scenario change.
- `5 updates/sec` telemetry rate limit, `maxPayload: 64 KB`, `±30 s` clock-skew / replay protection, monotonic `seq`, `LIVE`-mode anti-spoof speed cap.
- Immediate purge and WebSocket close (`4002`) on logout or account deactivation.
- Privacy: rotating opaque `tempVehicleId`; exact peer lat/lng, names, emails, phone numbers, and vehicle registration numbers are never broadcast to other drivers.
- Separate Traffic Density panel clearly distinguishes Guardian participant counts from the Google Maps Traffic layer.

## 4. Physical Device Test Status

- **2-phone, 3-phone, and 4-phone closed-course LIVE MODE trials**: **`NOT TESTED`** (see `docs/PHYSICAL_DEVICE_TEST_PLAN.md`).
- **Roundabout & narrow-road real-world GPS drift trials**: **`NOT TESTED`**.
- **Real-world cellular drop/reconnect & mobile background tab suspension**: **`NOT TESTED`**.
