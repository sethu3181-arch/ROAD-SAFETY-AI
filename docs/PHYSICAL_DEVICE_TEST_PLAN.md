# RoadShield AI — Physical Multi-Device Pilot Test Plan

> **SAFETY MANDATE**: Never stage vehicle conflicts or unsafe manoeuvres in public traffic. Conduct every physical run inside a **closed course, private road, or coned empty parking area** at low speed (`≤ 15 km/h`) with trained observers on foot, clear stop lines, and an immediate manual cancellation / emergency stop protocol.
>
> **Status**: **`NOT TESTED`** on physical devices. Automated/simulated tests verify software logic only and never count as physical road validation.

---

## 1. Test Preparation Checklist

- [ ] **Controlled Site**: Closed course or private road free of public traffic; cones marking lanes, junction box, and stop lines.
- [ ] **Devices**: 2 to 4 smartphones (recent Android/iOS browsers supporting HTTPS, `geolocation`, and `wss://`).
- [ ] **Accounts**: Separate `DRIVER` account on each phone (`Device A`, `Device B`, `Device C`, `Device D`). Never share one login across two phones.
- [ ] **Mode**: Confirm **LIVE MODE** on every device (`DEMO MODE` is forbidden during physical runs).
- [ ] **Starting Positions**: Pre-marked cone positions for each approach angle (`0°`, `90°`, `180°`, `270°`).
- [ ] **Internet & Time Sync**: Stable LTE/5G or outdoor Wi-Fi; automatic network time enabled on all phones (clock drift must stay within `±30 s`).
- [ ] **Permissions**: Grant **foreground Location** permission (confirm outdoor GPS accuracy `≤ 20 m` before starting), **Notifications**, and optional **Audio/Voice** (test both Voice ON and Voice OFF across devices).
- [ ] **Observer Team**: Independent non-driving observers with stopwatches/log sheets; **drivers must never look at phones while moving**.
- [ ] **Emergency Stop & Cancellation**: Agreed hand signal / whistle to halt immediately, plus verbal instruction to tap **Stop Sharing** if any device, network, or alert behaves unexpectedly.
- [ ] **Recording**: Screen-record observer mirror/static check views and log every run in the sheet below.

---

## 2. Per-Test Recording Fields (Required for Every Run)

Record all 15 fields for every device:
1. **Test ID** (e.g., `GN-01`, `RA-05`)
2. **Date** (`YYYY-MM-DD`)
3. **Device** (`A`/`B`/`C`/`D`, OS & browser version)
4. **Network Condition** (`5G` / `4G` / `Wi-Fi` / signal strength / drop simulated)
5. **GPS Accuracy** (`±m`)
6. **Expected Behaviour**
7. **Actual Behaviour**
8. **Alert Delay** (`s` from movement/trigger to alert display)
9. **Alert Direction** (`LEFT` / `RIGHT` / `AHEAD` / `OPPOSITE` / `INTERSECTION` / `NEARBY`)
10. **Voice Playback** (`Played` / `Suppressed by cooldown` / `Muted` / `Failed`)
11. **Duplicate Alerts** (`None` / count & interval)
12. **Cancellation Behaviour** (time in `s` to clear after passing/stopping/disconnecting)
13. **Pass / Fail** (`PASS` / `FAIL` / `NOT TESTED`)
14. **Evidence** (video clip filename / screenshot ID / observer log ref)
15. **Tester Notes**

---

## 3. Guardian Network Scenarios (17 Tests — All Currently `NOT TESTED`)

| Test ID | Scenario | Phones | Movement / Trigger | Expected Behaviour & Cancellation | Status |
|---|---|---|---|---|---|
| `GN-01` | Two vehicles approaching intersection | 2 | `A` (`0°`) straight, `B` (`270°`) straight toward cone box | Directional crossing alert (`RIGHT`/`LEFT`); obeys traffic signals; clears after departure. | `NOT TESTED` |
| `GN-02` | Straight vs right turn | 2 | `A` straight (`0°`), `B` approaching from right (`270°`) with active route turning **right** | `A`: **RIGHT** planned right-turn warning. `B`: **LEFT** straight-through warning. | `NOT TESTED` |
| `GN-03` | Straight vs left turn | 2 | `A` straight (`0°`), `B` approaching from left (`90°`) with active route turning **left** | Symmetric dynamic left/right crossing conflict warnings. | `NOT TESTED` |
| `GN-04` | Head-on approach | 2 | `A` (`0°`) and `B` (`180°`) in safe separated lanes converging axis | `HEAD_ON_CONFLICT`, `OPPOSITE` arrow, advising lane discipline & no overtaking. | `NOT TESTED` |
| `GN-05` | Merge conflict | 2 | `A` (`0°`), `B` adjacent lane converging (`330°–345°`) | `MERGE_CONFLICT`, mirror/blind-spot precaution; clears once aligned/separated. | `NOT TESTED` |
| `GN-06` | Three-vehicle conflict | 3 | `A` straight, `B` right turn, `C` left approach | Top banner surfaces highest urgency/earliest ETA; Guardian page lists both conflicts. | `NOT TESTED` |
| `GN-07` | Four-vehicle simultaneous conflict | 4 | Four cone approaches (`0°`, `90°`, `180°`, `270°`) | Prioritized multi-conflict list; separate Traffic Density card shows participant count only. | `NOT TESTED` |
| `GN-08` | Route cancellation | 2 | `B` cancels active destination route during approach | Prior turn warning downgrades to `UNKNOWN_MANOEUVRE` or clears. | `NOT TESTED` |
| `GN-09` | Intention deviation | 2 | `B` declares `RIGHT`, physically turns left (`>25°` delta) | Warning switches to `INTENTION_DEVIATION` (`DEVIATING`, `LOW` confidence). | `NOT TESTED` |
| `GN-10` | Vehicles passing each other | 2 | `A` and `B` safely pass and move apart (`<65 m`) | Alert cancels promptly once diverging. | `NOT TESTED` |
| `GN-11` | Poor GPS accuracy | 2 | Move `B` under canopy/structure (`accuracy > 35 m`) | Withholds `LEFT`/`RIGHT`, reports `LOW` confidence & `INTERSECTION`. | `NOT TESTED` |
| `GN-12` | Network interruption | 2 | Airplane Mode on `B` for 15 s | `>12 s`: `B` expires and alert clears cleanly on `A`. | `NOT TESTED` |
| `GN-13` | Delayed location updates | 2 | Throttled network (`>5 s` update gap) | Warning confidence downgrades and notes delayed update. | `NOT TESTED` |
| `GN-14` | Automatic reconnection | 2 | Disable Airplane Mode on `B` | WebSocket reconnects cleanly without page refresh. | `NOT TESTED` |
| `GN-15` | Stop Sharing | 2 | `B` taps **Stop Sharing** while alert is active | Broadcast halts immediately; alert clears on `A`. | `NOT TESTED` |
| `GN-16` | Logout | 2 | `B` signs out while sharing | Server revokes session, closes WS (`4002`), removes `B` immediately. | `NOT TESTED` |
| `GN-17` | Background browser suspension | 2 | Minimize browser / lock screen on `B` for 30 s | Record OS throttling; confirm stale entry expires (`>12 s`) and never shows ghost vehicle. | `NOT TESTED` |

---

## 4. Road-Ahead Awareness Scenarios (16 Tests — All Currently `NOT TESTED`)

| Test ID | Scenario | Mode | Expected Behaviour | Status |
|---|---|---|---|---|
| `RA-01` | School POI | Free / Nav | Labelled **Map-derived** (`School nearby`), no invented hours or speed limit. | `NOT TESTED` |
| `RA-02` | Verified school zone | Free / Nav | Requires verified DB record; labelled **Verified**. | `NOT TESTED` |
| `RA-03` | Sharp left & right turns | Nav | `MAP_DERIVED_FEATURE` with accurate direction (`LEFT`/`RIGHT`) & dynamic distance. | `NOT TESTED` |
| `RA-04` | Hairpin bend | Nav | `HAIRPIN_BEND`, `HIGH` severity, notes *not field-verified blind bend*. | `NOT TESTED` |
| `RA-05` | Consecutive curves | Nav | `WINDING_SECTION` showing curve direction sequence; cancels after passing. | `NOT TESTED` |
| `RA-06` | Mountain road | Nav | `MOUNTAIN_ROAD` terrain estimate; never claims surface distress. | `NOT TESTED` |
| `RA-07` | Steep uphill & downhill | Nav | Labelled as **estimated grade (%)** from Elevation API. | `NOT TESTED` |
| `RA-08` | Pedestrian crossing | Free / Nav | Map-derived or verified DB record; clear yield precaution. | `NOT TESTED` |
| `RA-09` | Busy intersection | Free / Nav | Only from verified backend DB records; never invented. | `NOT TESTED` |
| `RA-10` | Verified blind curve | Free / Nav | Shown **only** if verified backend record exists; never inferred from sharp bend. | `NOT TESTED` |
| `RA-11` | Historical accident-prone section | Free / Nav | Shows date & source; labelled **Historical** (`>180 d` downgraded). | `NOT TESTED` |
| `RA-12` | Roadworks / construction | Free / Nav | Verified vs **Unverified** labelled distinctly; no fake live municipal feed. | `NOT TESTED` |
| `RA-13` | No-destination driving | Free | Surfaces nearby POIs & hazards without entering a destination; cancels passed items. | `NOT TESTED` |
| `RA-14` | Destination navigation | Nav | Filters out off-route hazards; orders upcoming alerts along active route. | `NOT TESTED` |
| `RA-15` | Route recalculation | Nav | Re-evaluates hazards on new route and removes old route hazards. | `NOT TESTED` |
| `RA-16` | Poor GPS & missing geometry | Free / Nav | `LOW` confidence / `NEARBY` on poor GPS; `0` fabricated warnings on missing geometry. | `NOT TESTED` |

---

## 5. Field Result Log Template

| Test ID | Date | Device | Network | GPS (±m) | Expected | Actual | Delay (s) | Direction | Voice | Dupes | Cancel (s) | Pass/Fail | Evidence | Notes |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| `GN-01` | | | | | | | | | | | | `NOT TESTED` | | |
| `GN-02` | | | | | | | | | | | | `NOT TESTED` | | |
| `RA-01` | | | | | | | | | | | | `NOT TESTED` | | |
| `RA-05` | | | | | | | | | | | | `NOT TESTED` | | |

---

## 6. Safety Restrictions & Known Limits
- Do **not** test alerts by creating dangerous real-world traffic conflicts.
- Do **not** instruct drivers to read or operate phones while moving.
- Consumer phone GPS typically exhibits `±3–15 m` open-sky error; mobile browsers suspend tracking when minimized or locked.
- Device clock drift `> ±30 s` triggers replay-protection rejection — enable automatic network time.
- RoadShield AI provides **advisory awareness only** and **never guarantees collision prevention**.
