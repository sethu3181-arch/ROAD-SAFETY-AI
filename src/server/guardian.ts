import crypto from 'crypto';
import type { IncomingMessage } from 'http';
import type { Server as HttpServer } from 'http';
import { WebSocketServer, WebSocket } from 'ws';
import { resolveAuthFromToken, type UserRole } from './auth.ts';
import type {
  DataMode,
  GuardianDirection,
  GuardianIntentionStatus,
  GuardianScenario,
  GuardianUrgency,
  TrafficDensityLevel,
  TrafficDensitySummary,
  TurnIntention,
} from '../types.ts';

export type { DataMode, TurnIntention, GuardianUrgency, GuardianScenario, GuardianDirection, GuardianIntentionStatus, TrafficDensitySummary };

export interface TelemetrySample {
  lat: number;
  lng: number;
  headingDeg: number;
  speedMps: number;
  timestampMs: number;
}

export interface VehicleState {
  tempVehicleId: string; // Opaque rotating ID — never exposes user identity or reg number
  ownerUserId: number;
  mode: DataMode;
  lat: number;
  lng: number;
  speedMps: number;
  headingDeg: number; // 0-360
  accuracyMeters: number;
  currentRoad?: string;
  intendedManoeuvre: TurnIntention;
  nextManoeuvre?: TurnIntention;
  routePoints?: Array<{ lat: number; lng: number }>;
  history?: TelemetrySample[];
  timestampMs: number;
  receivedAtMs: number;
  lastSeq: number;
  isSimulated: boolean;
}

export interface ConflictWarning {
  warningId: string;
  mode: DataMode;
  scenario: GuardianScenario;
  urgency: GuardianUrgency;
  severity: 'HIGH' | 'MEDIUM' | 'LOW';
  direction: GuardianDirection;
  distanceMeters: number;
  etaSeconds: number;
  intersectionEtaDiffS?: number;
  hasPathIntersection: boolean;
  confidence: 'HIGH' | 'MODERATE' | 'LOW';
  intentionStatus: GuardianIntentionStatus;
  peerManoeuvre: TurnIntention;
  title: string;
  message: string;
  reason: string;
  precaution: string;
  voiceShouldSpeak: boolean;
  expiresAtMs: number;
  isSimulated: boolean;
}

interface SpokenRecord {
  urgencyRank: number;
  scenario: GuardianScenario;
  spokenAtMs: number;
}

interface ClientConnection {
  ws: WebSocket;
  userId: number;
  role: UserRole;
  mode: DataMode;
  tempVehicleId: string;
  consented: boolean;
  lastUpdateAtMs: number;
  updateWindowCount: number;
  updateWindowStartMs: number;
  lastSpokenByWarningKey: Map<string, SpokenRecord>;
}

const STALE_AFTER_MS = 12_000;
const MAX_GPS_ACCURACY_FOR_DIRECTION_M = 35;
const MAX_UPDATES_PER_SEC = 5;
const MAX_PLAUSIBLE_SPEED_MPS = 55; // ~198 km/h anti-spoof cap
const MAX_ROUTE_POINTS = 25;
const MAX_HISTORY_SAMPLES = 4;
const VOICE_COOLDOWN_MS = 10_000;

const URGENCY_RANK: Record<GuardianUrgency, number> = {
  CRITICAL: 4,
  HIGH: 3,
  CAUTION: 2,
  INFO: 1,
};

function toRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

function toDeg(rad: number): number {
  return (rad * 180) / Math.PI;
}

export function haversineMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371000;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function bearingDegrees(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const y = Math.sin(toRad(lng2 - lng1)) * Math.cos(toRad(lat2));
  const x =
    Math.cos(toRad(lat1)) * Math.sin(toRad(lat2)) -
    Math.sin(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.cos(toRad(lng2 - lng1));
  return (toDeg(Math.atan2(y, x)) + 360) % 360;
}

export function normalizeRelativeAngle(angleDeg: number): number {
  let diff = ((angleDeg + 540) % 360) - 180;
  if (diff < -180) diff += 360;
  return diff;
}

interface Vec2 {
  x: number; // East (m)
  y: number; // North (m)
}

export function toLocalMeters(lat: number, lng: number, originLat: number, originLng: number): Vec2 {
  const R = 6371000;
  const x = toRad(lng - originLng) * Math.cos(toRad(originLat)) * R;
  const y = toRad(lat - originLat) * R;
  return { x, y };
}

function distVec2(a: Vec2, b: Vec2): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

/**
 * 2D segment-segment intersection on local tangent plane.
 * Returns intersection point and normalized segment parameters t (on A) and u (on B).
 */
export function segmentIntersection(
  a1: Vec2,
  a2: Vec2,
  b1: Vec2,
  b2: Vec2,
): { point: Vec2; t: number; u: number } | null {
  const rX = a2.x - a1.x;
  const rY = a2.y - a1.y;
  const sX = b2.x - b1.x;
  const sY = b2.y - b1.y;
  const denom = rX * sY - rY * sX;
  if (Math.abs(denom) < 1e-6) return null; // Parallel or collinear

  const qpx = b1.x - a1.x;
  const qpy = b1.y - a1.y;
  const t = (qpx * sY - qpy * sX) / denom;
  const u = (qpx * rY - qpy * rX) / denom;

  if (t >= 0 && t <= 1 && u >= 0 && u <= 1) {
    return {
      point: { x: a1.x + t * rX, y: a1.y + t * rY },
      t,
      u,
    };
  }
  return null;
}

function effectiveManoeuvre(v: VehicleState): TurnIntention {
  if (v.nextManoeuvre && v.nextManoeuvre !== 'UNKNOWN') return v.nextManoeuvre;
  return v.intendedManoeuvre;
}

/**
 * Builds local-meter path polyline for a vehicle:
 * Uses actual routePoints slice when provided; otherwise projects straight or turning trajectory.
 */
function buildVehiclePath(v: VehicleState, originLat: number, originLng: number): Vec2[] {
  const start = toLocalMeters(v.lat, v.lng, originLat, originLng);

  if (v.routePoints && v.routePoints.length >= 2) {
    const pts: Vec2[] = [start];
    for (const p of v.routePoints.slice(0, MAX_ROUTE_POINTS)) {
      const lp = toLocalMeters(p.lat, p.lng, originLat, originLng);
      const last = pts[pts.length - 1];
      if (distVec2(last, lp) >= 2) {
        pts.push(lp);
      }
    }
    if (pts.length >= 2) return pts;
  }

  const horizonM = Math.max(85, Math.min(220, Math.max(v.speedMps, 4) * 14));
  const m = effectiveManoeuvre(v);
  const pts: Vec2[] = [start];

  const turnAngle = m === 'RIGHT' ? 90 : m === 'LEFT' ? -90 : m === 'U_TURN' ? 180 : 0;
  if (turnAngle === 0) {
    const rad = toRad(v.headingDeg);
    pts.push({
      x: start.x + Math.sin(rad) * horizonM,
      y: start.y + Math.cos(rad) * horizonM,
    });
    return pts;
  }

  // Approach straight ~55m toward junction then sweep through intended turn
  const approachM = Math.min(55, horizonM * 0.45);
  const hRad = toRad(v.headingDeg);
  const junc: Vec2 = {
    x: start.x + Math.sin(hRad) * approachM,
    y: start.y + Math.cos(hRad) * approachM,
  };
  pts.push(junc);

  const steps = 4;
  const arcStepM = (horizonM - approachM) / steps;
  let cur = junc;
  for (let i = 1; i <= steps; i++) {
    const frac = i / steps;
    const brng = toRad(v.headingDeg + turnAngle * frac);
    cur = {
      x: cur.x + Math.sin(brng) * arcStepM,
      y: cur.y + Math.cos(brng) * arcStepM,
    };
    pts.push(cur);
  }
  return pts;
}

export interface PathIntersectionResult {
  hasIntersection: boolean;
  egoDistM: number;
  peerDistM: number;
  point: Vec2;
}

export function findPathIntersection(egoPath: Vec2[], peerPath: Vec2[]): PathIntersectionResult | null {
  let egoAccum = 0;
  let best: PathIntersectionResult | null = null;

  for (let i = 0; i < egoPath.length - 1; i++) {
    const a1 = egoPath[i];
    const a2 = egoPath[i + 1];
    const segLenA = distVec2(a1, a2);

    let peerAccum = 0;
    for (let j = 0; j < peerPath.length - 1; j++) {
      const b1 = peerPath[j];
      const b2 = peerPath[j + 1];
      const segLenB = distVec2(b1, b2);

      const hit = segmentIntersection(a1, a2, b1, b2);
      if (hit) {
        const egoDistM = egoAccum + hit.t * segLenA;
        const peerDistM = peerAccum + hit.u * segLenB;
        if (!best || egoDistM + peerDistM < best.egoDistM + best.peerDistM) {
          best = {
            hasIntersection: true,
            egoDistM,
            peerDistM,
            point: hit.point,
          };
        }
      }
      peerAccum += segLenB;
    }
    egoAccum += segLenA;
  }

  return best;
}

function closestApproachAlongPaths(
  egoPath: Vec2[],
  peerPath: Vec2[],
): { minDistM: number; egoDistM: number; peerDistM: number } {
  // Sample points lightly to find near-miss / merge / convergence proximity
  let minDistM = Infinity;
  let bestEgoDist = 0;
  let bestPeerDist = 0;

  let egoAccum = 0;
  for (let i = 0; i < egoPath.length; i++) {
    if (i > 0) egoAccum += distVec2(egoPath[i - 1], egoPath[i]);
    let peerAccum = 0;
    for (let j = 0; j < peerPath.length; j++) {
      if (j > 0) peerAccum += distVec2(peerPath[j - 1], peerPath[j]);
      const d = distVec2(egoPath[i], peerPath[j]);
      if (d < minDistM) {
        minDistM = d;
        bestEgoDist = egoAccum;
        bestPeerDist = peerAccum;
      }
    }
  }
  return { minDistM, egoDistM: bestEgoDist, peerDistM: bestPeerDist };
}

/**
 * Validates declared/planned manoeuvre against actual recent heading changes.
 * Never reports an outdated turn intention as confirmed when vehicle movement deviates.
 */
export function detectIntentionStatus(v: VehicleState): GuardianIntentionStatus {
  const m = effectiveManoeuvre(v);
  if (m === 'UNKNOWN') return 'UNKNOWN';

  const hist = v.history ?? [];
  if (hist.length >= 2) {
    const oldest = hist[0];
    const newest = hist[hist.length - 1];
    const dtS = (newest.timestampMs - oldest.timestampMs) / 1000;
    if (dtS >= 0.4 && v.speedMps >= 1.5) {
      const headingDelta = normalizeRelativeAngle(newest.headingDeg - oldest.headingDeg);
      if (m === 'RIGHT' && headingDelta < -25) return 'DEVIATING';
      if (m === 'LEFT' && headingDelta > 25) return 'DEVIATING';
      if (m === 'STRAIGHT' && Math.abs(headingDelta) > 35) return 'DEVIATING';
      if (m === 'RIGHT' && headingDelta >= 12) return 'CONFIRMED_MOVEMENT';
      if (m === 'LEFT' && headingDelta <= -12) return 'CONFIRMED_MOVEMENT';
    }
  }

  return 'PLANNED_ROUTE';
}

/**
 * Detects sudden braking / deceleration (> 2.5 m/s^2 with >= 2 m/s drop) from recent telemetry.
 */
export function detectSuddenDeceleration(v: VehicleState): number | null {
  const hist = v.history ?? [];
  if (hist.length < 2) return null;
  const oldest = hist[0];
  const newest = hist[hist.length - 1];
  const dtS = (newest.timestampMs - oldest.timestampMs) / 1000;
  if (dtS < 0.4 || dtS > 8) return null;
  const drop = oldest.speedMps - newest.speedMps;
  const decel = drop / dtS;
  if (drop >= 2.0 && decel >= 2.5) return decel;
  return null;
}

function mapUrgencyToSeverity(u: GuardianUrgency): 'HIGH' | 'MEDIUM' | 'LOW' {
  if (u === 'CRITICAL' || u === 'HIGH') return 'HIGH';
  if (u === 'CAUTION') return 'MEDIUM';
  return 'LOW';
}

function computeUrgency(
  minEtaS: number,
  etaDiffS: number,
  hasIntersection: boolean,
  accuracyMeters: number,
): GuardianUrgency {
  const uncertaintyBufferS = Math.min(3, accuracyMeters / 12);
  const effectiveEta = Math.max(0.5, minEtaS - uncertaintyBufferS);

  if (hasIntersection && effectiveEta <= 4 && etaDiffS <= 4) return 'CRITICAL';
  if (hasIntersection && effectiveEta <= 8 && etaDiffS <= 6) return 'HIGH';
  if (effectiveEta <= 6 && etaDiffS <= 5) return 'HIGH';
  if (effectiveEta <= 12) return 'CAUTION';
  return 'INFO';
}

function sideLabel(dir: GuardianDirection): string {
  switch (dir) {
    case 'RIGHT':
      return 'right';
    case 'LEFT':
      return 'left';
    case 'OPPOSITE':
      return 'opposite direction';
    case 'BEHIND':
      return 'behind';
    case 'AHEAD':
      return 'ahead';
    default:
      return 'nearby junction';
  }
}

function manoeuvreLabel(m: TurnIntention): string {
  switch (m) {
    case 'RIGHT':
      return 'right turn';
    case 'LEFT':
      return 'left turn';
    case 'U_TURN':
      return 'U-turn';
    case 'STRAIGHT':
      return 'continuing straight';
    default:
      return 'unknown direction';
  }
}

/**
 * Computes deterministic pairwise conflict warning between ego vehicle A and peer vehicle B
 * using 2D path-intersection geometry, dynamic ETA margin, intention-vs-movement verification,
 * GPS accuracy gating, and sudden-deceleration detection.
 */
export function evaluateVehicleConflict(
  ego: VehicleState,
  peer: VehicleState,
  nowMs: number,
): ConflictWarning | null {
  if (ego.mode !== peer.mode) return null;
  if (ego.tempVehicleId === peer.tempVehicleId) return null;
  if (nowMs - peer.receivedAtMs > STALE_AFTER_MS) return null;

  const distM = haversineMeters(ego.lat, ego.lng, peer.lat, peer.lng);
  if (distM > 280) return null; // Outside cooperative intersection horizon

  const maxAcc = Math.max(ego.accuracyMeters, peer.accuracyMeters);
  const accuracyGood = maxAcc <= MAX_GPS_ACCURACY_FOR_DIRECTION_M;

  const absBearing = bearingDegrees(ego.lat, ego.lng, peer.lat, peer.lng);
  const relBearing = normalizeRelativeAngle(absBearing - ego.headingDeg);
  const headingDiff = Math.abs(normalizeRelativeAngle(peer.headingDeg - ego.headingDeg));

  const egoSpeed = Math.max(ego.speedMps, 0);
  const peerSpeed = Math.max(peer.speedMps, 0);
  const egoClosing = egoSpeed * Math.cos(toRad(ego.headingDeg - absBearing));
  const peerClosing = peerSpeed * Math.cos(toRad(peer.headingDeg - (absBearing + 180)));
  const closingSpeed = egoClosing + peerClosing;

  const egoManoeuvre = effectiveManoeuvre(ego);
  const peerManoeuvre = effectiveManoeuvre(peer);
  const intentionStatus = detectIntentionStatus(peer);
  const warningId = `cnfl-${[ego.tempVehicleId, peer.tempVehicleId].sort().join('-')}`;

  // Relative directional side (never used when GPS accuracy is poor)
  const relSide: GuardianDirection =
    relBearing >= 20 && relBearing <= 155
      ? 'RIGHT'
      : relBearing <= -20 && relBearing >= -155
        ? 'LEFT'
        : Math.abs(relBearing) <= 35
          ? headingDiff >= 140
            ? 'OPPOSITE'
            : 'AHEAD'
          : 'BEHIND';

  const peerDataAgeMs = Math.max(0, nowMs - peer.receivedAtMs);
  const isDelayedUpdate = peerDataAgeMs > 5000;

  const confidence: 'HIGH' | 'MODERATE' | 'LOW' =
    isDelayedUpdate
      ? 'LOW'
      : accuracyGood && intentionStatus !== 'DEVIATING' && egoSpeed >= 1.2 && peerSpeed >= 1.2
        ? 'HIGH'
        : accuracyGood && intentionStatus !== 'DEVIATING'
          ? 'MODERATE'
          : 'LOW';

  const delayNote = isDelayedUpdate
    ? ` (Data delayed ${Math.round(peerDataAgeMs / 1000)}s — confidence reduced.)`
    : '';

  // Priority 1: Sudden braking / deceleration ahead on a similar heading
  const peerDecel = detectSuddenDeceleration(peer);
  if (
    peerDecel !== null &&
    Math.abs(relBearing) <= 40 &&
    headingDiff <= 45 &&
    distM <= 160 &&
    accuracyGood
  ) {
    const etaS = Math.max(1, Math.round(distM / Math.max(closingSpeed, egoSpeed, 3)));
    const urgency: GuardianUrgency = etaS <= 4 ? 'CRITICAL' : etaS <= 8 ? 'HIGH' : 'CAUTION';
    return {
      warningId,
      mode: ego.mode,
      scenario: 'SUDDEN_DECEL',
      urgency,
      severity: mapUrgencyToSeverity(urgency),
      direction: 'AHEAD',
      distanceMeters: Math.round(distM),
      etaSeconds: etaS,
      hasPathIntersection: false,
      confidence,
      intentionStatus,
      peerManoeuvre,
      title: 'Sudden braking ahead',
      message: `A participating vehicle ahead is slowing down rapidly (~${peerDecel.toFixed(1)} m/s²). Reduce speed and keep a safe following distance.`,
      reason: 'Recent speed samples show sharp deceleration on a vehicle ahead along your direction.',
      precaution: 'Brake smoothly, increase following gap, and stay ready to stop.',
      voiceShouldSpeak: true,
      expiresAtMs: nowMs + 6000,
      isSimulated: ego.isSimulated || peer.isSimulated,
    };
  }

  // Build 2D local paths and check true polyline/curve intersection
  const egoPath = buildVehiclePath(ego, ego.lat, ego.lng);
  const peerPath = buildVehiclePath(peer, ego.lat, ego.lng);
  const intersection = findPathIntersection(egoPath, peerPath);
  const closest = intersection ? null : closestApproachAlongPaths(egoPath, peerPath);

  const isCrossingHeading = headingDiff >= 35 && headingDiff <= 145;
  const isOppositeHeading = headingDiff >= 145;
  const isMergingHeading = headingDiff >= 12 && headingDiff < 45;

  const hasIntersection = Boolean(intersection);
  const nearMerge = !hasIntersection && closest !== null && closest.minDistM <= 14 && distM <= 150;

  if (!hasIntersection && !nearMerge && (closingSpeed < -0.8 || (closingSpeed <= 0.8 && distM > 65))) {
    return null;
  }

  // Compute per-vehicle ETAs to intersection / closest point
  let egoEtaS: number;
  let peerEtaS: number;
  let relevantDistM: number;

  if (intersection) {
    egoEtaS = intersection.egoDistM / Math.max(egoSpeed, 2.5);
    peerEtaS = intersection.peerDistM / Math.max(peerSpeed, 2.5);
    relevantDistM = distM;
  } else if (nearMerge && closest) {
    egoEtaS = closest.egoDistM / Math.max(egoSpeed, 2.5);
    peerEtaS = closest.peerDistM / Math.max(peerSpeed, 2.5);
    relevantDistM = distM;
  } else {
    egoEtaS = distM / Math.max(closingSpeed, 3);
    peerEtaS = egoEtaS;
    relevantDistM = distM;
  }

  const etaDiffS = Math.abs(egoEtaS - peerEtaS);
  const minEtaS = Math.max(1, Math.round(Math.min(egoEtaS, peerEtaS)));
  if (minEtaS > 16 && relevantDistM > 90) return null;

  const rawUrgency = computeUrgency(minEtaS, etaDiffS, hasIntersection, maxAcc);
  const urgency: GuardianUrgency =
    isDelayedUpdate && rawUrgency === 'CRITICAL' ? 'HIGH' : rawUrgency;
  const severity = mapUrgencyToSeverity(urgency);

  // Scenario: Poor GPS accuracy or unknown peer manoeuvre -> suppress directional left/right claims
  if (!accuracyGood || peerManoeuvre === 'UNKNOWN') {
    if (!hasIntersection && !isCrossingHeading && distM > 85) return null;
    const reason = (!accuracyGood
      ? `GPS accuracy margin is wide (±${Math.round(maxAcc)} m), so exact side/turn direction is withheld.`
      : 'Participating vehicle has not provided a confirmed route or turn intention.') + delayNote;
    return {
      warningId,
      mode: ego.mode,
      scenario: 'UNKNOWN_MANOEUVRE',
      urgency: urgency === 'CRITICAL' ? 'HIGH' : urgency,
      severity: urgency === 'CRITICAL' || urgency === 'HIGH' ? 'HIGH' : 'MEDIUM',
      direction: 'INTERSECTION',
      distanceMeters: Math.round(distM),
      etaSeconds: minEtaS,
      intersectionEtaDiffS: Number(etaDiffS.toFixed(1)),
      hasPathIntersection: hasIntersection,
      confidence: 'LOW',
      intentionStatus: 'UNKNOWN',
      peerManoeuvre: 'UNKNOWN',
      title: 'Approaching vehicle — direction uncertain',
      message:
        'Another participating vehicle is approaching this junction. Its intended direction cannot be confirmed. Slow down and watch all approaches before proceeding.',
      reason,
      precaution: 'Approach cautiously, obey traffic signals, and verify cross-traffic visually.',
      voiceShouldSpeak: true,
      expiresAtMs: nowMs + 6000,
      isSimulated: ego.isSimulated || peer.isSimulated,
    };
  }

  // Scenario: Peer heading contradicts declared/planned turn intention -> never display outdated turn as confirmed!
  if (intentionStatus === 'DEVIATING') {
    return {
      warningId,
      mode: ego.mode,
      scenario: 'INTENTION_DEVIATION',
      urgency,
      severity,
      direction: relSide === 'BEHIND' ? 'INTERSECTION' : relSide,
      distanceMeters: Math.round(distM),
      etaSeconds: minEtaS,
      intersectionEtaDiffS: Number(etaDiffS.toFixed(1)),
      hasPathIntersection: hasIntersection,
      confidence: 'LOW',
      intentionStatus: 'DEVIATING',
      peerManoeuvre,
      title: `Vehicle movement changing (${sideLabel(relSide)})`,
      message: `A participating vehicle on your ${sideLabel(relSide)} is deviating from its earlier route manoeuvre. Do not rely on its prior turn plan — slow down and wait to proceed safely.`,
      reason:
        'Actual recent heading changes differ significantly from the previously declared route manoeuvre.' +
        delayNote,
      precaution: 'Slow down and follow actual vehicle movement and traffic signals.',
      voiceShouldSpeak: true,
      expiresAtMs: nowMs + 6000,
      isSimulated: ego.isSimulated || peer.isSimulated,
    };
  }

  // Scenario: Head-on conflict (opposite direction converging on same path)
  if (
    isOppositeHeading &&
    closingSpeed > -0.5 &&
    (relSide === 'OPPOSITE' || relSide === 'AHEAD') &&
    (hasIntersection || nearMerge || distM <= 120)
  ) {
    return {
      warningId,
      mode: ego.mode,
      scenario: 'HEAD_ON_CONFLICT',
      urgency,
      severity,
      direction: 'OPPOSITE',
      distanceMeters: Math.round(distM),
      etaSeconds: minEtaS,
      intersectionEtaDiffS: Number(etaDiffS.toFixed(1)),
      hasPathIntersection: hasIntersection,
      confidence,
      intentionStatus,
      peerManoeuvre,
      title: 'Oncoming vehicle conflict risk',
      message: `A participating vehicle is approaching from the opposite direction along a converging path (~${minEtaS}s). Keep left, slow down, and avoid overtaking.`,
      reason:
        (hasIntersection
          ? 'Opposite-direction trajectories intersect within the safety horizon.'
          : 'Opposite-direction vehicle is closing rapidly within lateral proximity.') + delayNote,
      precaution: 'Hold your lane, reduce speed, and do not overtake.',
      voiceShouldSpeak: true,
      expiresAtMs: nowMs + 6000,
      isSimulated: ego.isSimulated || peer.isSimulated,
    };
  }

  // Scenario: Merge conflict (low angle convergence on nearby lane/path)
  if (isMergingHeading && (hasIntersection || nearMerge)) {
    const dirText = sideLabel(relSide);
    return {
      warningId,
      mode: ego.mode,
      scenario: 'MERGE_CONFLICT',
      urgency,
      severity,
      direction: relSide === 'BEHIND' ? 'INTERSECTION' : relSide,
      distanceMeters: Math.round(distM),
      etaSeconds: minEtaS,
      intersectionEtaDiffS: Number(etaDiffS.toFixed(1)),
      hasPathIntersection: hasIntersection,
      confidence,
      intentionStatus,
      peerManoeuvre,
      title: `Merging vehicle from your ${dirText}`,
      message: `A participating vehicle from your ${dirText} appears to be merging onto your path (~${minEtaS}s). Adjust speed and maintain a safe gap.`,
      reason:
        (hasIntersection
          ? 'Planned trajectories intersect at a shallow merging angle.'
          : 'Vehicle paths converge within merging lane clearance.') + delayNote,
      precaution: 'Check mirrors and blind spots; maintain a safe distance.',
      voiceShouldSpeak: true,
      expiresAtMs: nowMs + 6000,
      isSimulated: ego.isSimulated || peer.isSimulated,
    };
  }

  // Scenario 4.3 (DYNAMIC TWO-WAY) & Known Turn Conflicts
  if (
    hasIntersection ||
    ((peerManoeuvre === 'RIGHT' || peerManoeuvre === 'LEFT' || egoManoeuvre === 'RIGHT' || egoManoeuvre === 'LEFT') &&
      (relSide === 'LEFT' || relSide === 'RIGHT' || isCrossingHeading))
  ) {
    const dirText = sideLabel(relSide);
    const peerIsTurning = peerManoeuvre === 'RIGHT' || peerManoeuvre === 'LEFT' || peerManoeuvre === 'U_TURN';
    const egoIsTurning = egoManoeuvre === 'RIGHT' || egoManoeuvre === 'LEFT' || egoManoeuvre === 'U_TURN';

    // Example 4.3A: Ego going straight, peer approaching from side with right/left turn route across path
    if (peerIsTurning && !egoIsTurning && (relSide === 'RIGHT' || relSide === 'LEFT')) {
      const mText = manoeuvreLabel(peerManoeuvre);
      return {
        warningId,
        mode: ego.mode,
        scenario: 'KNOWN_TURN_CONFLICT',
        urgency,
        severity,
        direction: relSide,
        distanceMeters: Math.round(distM),
        etaSeconds: minEtaS,
        intersectionEtaDiffS: Number(etaDiffS.toFixed(1)),
        hasPathIntersection: hasIntersection,
        confidence,
        intentionStatus,
        peerManoeuvre,
        title: `Vehicle from your ${dirText} planning ${mText}`,
        message: `A participating vehicle approaching from your ${dirText} has a planned route indicating a ${mText} across your path (~${minEtaS}s). Slow down and wait to proceed until the intersection is clear, obeying traffic signals and right-of-way rules.`,
        reason:
          (hasIntersection
            ? `Projected paths intersect ahead (arrival gap ~${etaDiffS.toFixed(1)}s). Planned route is an intention, not a guaranteed movement.`
            : `Crossing approach from your ${dirText} with overlapping turn intention.`) + delayNote,
        precaution: 'Slow down, obey traffic signals, and confirm the junction is clear before proceeding.',
        voiceShouldSpeak: true,
        expiresAtMs: nowMs + 6000,
        isSimulated: ego.isSimulated || peer.isSimulated,
      };
    }

    // Example 4.3B: Ego turning right/left, peer approaching from side continuing straight across turn path
    if (egoIsTurning && peerManoeuvre === 'STRAIGHT' && (relSide === 'RIGHT' || relSide === 'LEFT')) {
      const egoTurnText = manoeuvreLabel(egoManoeuvre);
      return {
        warningId,
        mode: ego.mode,
        scenario: 'KNOWN_TURN_CONFLICT',
        urgency,
        severity,
        direction: relSide,
        distanceMeters: Math.round(distM),
        etaSeconds: minEtaS,
        intersectionEtaDiffS: Number(etaDiffS.toFixed(1)),
        hasPathIntersection: hasIntersection,
        confidence,
        intentionStatus,
        peerManoeuvre,
        title: `Vehicle from your ${dirText} continuing straight`,
        message: `A participating vehicle approaching from your ${dirText} appears to continue straight through the intersection across your planned ${egoTurnText} (~${minEtaS}s). Slow down and wait until the junction is clear, obeying traffic signals and right-of-way rules.`,
        reason:
          (hasIntersection
            ? `Your ${egoTurnText} path intersects the straight-through path from your ${dirText} (arrival gap ~${etaDiffS.toFixed(1)}s).`
            : `Approaching cross-traffic from your ${dirText} may overlap your planned ${egoTurnText}.`) +
          delayNote,
        precaution: 'Yield where required, check cross-traffic, and wait until the lane is clear before turning.',
        voiceShouldSpeak: true,
        expiresAtMs: nowMs + 6000,
        isSimulated: ego.isSimulated || peer.isSimulated,
      };
    }

    // Dual turn conflict or general crossing path intersection
    if (peerIsTurning || egoIsTurning) {
      return {
        warningId,
        mode: ego.mode,
        scenario: 'KNOWN_TURN_CONFLICT',
        urgency,
        severity,
        direction: relSide === 'BEHIND' ? 'INTERSECTION' : relSide,
        distanceMeters: Math.round(distM),
        etaSeconds: minEtaS,
        intersectionEtaDiffS: Number(etaDiffS.toFixed(1)),
        hasPathIntersection: hasIntersection,
        confidence,
        intentionStatus,
        peerManoeuvre,
        title: `Intersection turning conflict (${dirText})`,
        message: `A participating vehicle from your ${dirText} (${manoeuvreLabel(peerManoeuvre)}) has a path that may cross yours at the upcoming junction (~${minEtaS}s). Slow down and proceed only when clear.`,
        reason:
          (hasIntersection
            ? `2D path trajectories intersect ahead (arrival gap ~${etaDiffS.toFixed(1)}s). Planned manoeuvre is not guaranteed.`
            : `Converging turning intentions detected near the junction.`) + delayNote,
        precaution: 'Slow down, watch turn indicators, and obey right-of-way rules.',
        voiceShouldSpeak: true,
        expiresAtMs: nowMs + 6000,
        isSimulated: ego.isSimulated || peer.isSimulated,
      };
    }
  }

  // Fallback directional crossing alert when both heading straight through crossing junction
  if ((relSide === 'LEFT' || relSide === 'RIGHT') && (isCrossingHeading || hasIntersection)) {
    const dirText = sideLabel(relSide);
    return {
      warningId,
      mode: ego.mode,
      scenario: 'APPROACHING_DIRECTIONAL',
      urgency,
      severity,
      direction: relSide,
      distanceMeters: Math.round(distM),
      etaSeconds: minEtaS,
      intersectionEtaDiffS: Number(etaDiffS.toFixed(1)),
      hasPathIntersection: hasIntersection,
      confidence,
      intentionStatus,
      peerManoeuvre,
      title: `Vehicle approaching from your ${dirText}`,
      message: `A participating vehicle is approaching from your ${dirText} toward the intersection (~${minEtaS}s). Slow down and watch your ${dirText} approach.`,
      reason:
        (hasIntersection
          ? `Crossing paths intersect ahead (arrival gap ~${etaDiffS.toFixed(1)}s).`
          : `Vehicle approaching on a perpendicular bearing from your ${dirText}.`) + delayNote,
      precaution: `Scan your ${dirText} approach and obey traffic signals and right-of-way.`,
      voiceShouldSpeak: true,
      expiresAtMs: nowMs + 6000,
      isSimulated: ego.isSimulated || peer.isSimulated,
    };
  }

  return null;
}

/**
 * Separate Traffic Density Awareness feature based strictly on active participating vehicles.
 * NEVER fabricates counts or implies total road traffic; explicitly distinguishes from Google Traffic layer.
 */
export function evaluateTrafficDensity(
  ego: VehicleState | null,
  peers: VehicleState[],
  nowMs: number,
): TrafficDensitySummary {
  const disclaimer =
    'Based on participating Guardian vehicles only — not total road traffic or vehicle-class detection. Enable the Google Traffic layer on the map for road-wide traffic flow.';

  if (!ego) {
    return {
      level: 'UNKNOWN',
      label: 'Insufficient participant data',
      message: 'Enable live GPS and Guardian Network participation to observe nearby participating traffic.',
      source: 'INSUFFICIENT_DATA',
      participantCountNearJunction: 0,
      slowMovingCount: 0,
      mergingCount: 0,
      queueDetected: false,
      disclaimer,
    };
  }

  const nearby = peers.filter(
    (p) =>
      p.mode === ego.mode &&
      p.tempVehicleId !== ego.tempVehicleId &&
      nowMs - p.receivedAtMs <= STALE_AFTER_MS &&
      haversineMeters(ego.lat, ego.lng, p.lat, p.lng) <= 350,
  );

  const count = nearby.length;
  const slowMovingCount = nearby.filter((p) => p.speedMps < 4.5).length;
  const stoppedCount = nearby.filter((p) => p.speedMps < 1.5).length;
  const mergingCount = nearby.filter((p) => {
    const hDiff = Math.abs(normalizeRelativeAngle(p.headingDeg - ego.headingDeg));
    return hDiff >= 15 && hDiff <= 50;
  }).length;
  const queueDetected = stoppedCount >= 2 || (slowMovingCount >= 3 && ego.speedMps < 5);

  let level: TrafficDensityLevel = 'LOW';
  let label = 'Low participant density';
  let message = 'Few participating vehicles observed nearby. Stay alert for non-participating traffic.';

  if (queueDetected) {
    level = 'CONGESTED';
    label = 'Congested participating traffic';
    message = 'Congested road ahead among participating vehicles. Reduce speed and prepare to stop.';
  } else if (count >= 4 || slowMovingCount >= 2) {
    level = 'HEAVY';
    label = 'Heavy participating traffic';
    message = 'Multiple participating vehicles approaching ahead near the upcoming junction.';
  } else if (mergingCount >= 2) {
    level = 'MODERATE';
    label = 'Merging participating traffic';
    message = 'Several participating vehicles may be merging. Maintain a safe distance.';
  } else if (count >= 2) {
    level = 'MODERATE';
    label = 'Moderate participant density';
    message = 'Multiple participating vehicles observed nearby. Watch intersection movements carefully.';
  }

  return {
    level,
    label,
    message,
    source: 'GUARDIAN_OBSERVATIONS',
    participantCountNearJunction: count,
    slowMovingCount,
    mergingCount,
    queueDetected,
    disclaimer,
  };
}

function sanitizeRoutePoints(raw: unknown): Array<{ lat: number; lng: number }> | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: Array<{ lat: number; lng: number }> = [];
  for (const pt of raw.slice(0, MAX_ROUTE_POINTS)) {
    const obj = pt as Record<string, unknown>;
    const lat = Number(obj['lat']);
    const lng = Number(obj['lng']);
    if (Number.isFinite(lat) && Number.isFinite(lng) && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180) {
      out.push({ lat, lng });
    }
  }
  return out.length >= 2 ? out : undefined;
}

function parseManoeuvre(raw: unknown): TurnIntention {
  const s = String(raw || 'UNKNOWN').toUpperCase();
  return s === 'STRAIGHT' || s === 'LEFT' || s === 'RIGHT' || s === 'U_TURN' ? s : 'UNKNOWN';
}

function appendHistory(existing: VehicleState | undefined, sample: TelemetrySample): TelemetrySample[] {
  const prev = existing?.history ? existing.history.slice(-(MAX_HISTORY_SAMPLES - 1)) : [];
  return [...prev, sample];
}

class GuardianNetworkHub {
  private wss: WebSocketServer | null = null;
  private clients = new Set<ClientConnection>();
  private vehicles = new Map<string, VehicleState>();
  private staleSweeper: NodeJS.Timeout | null = null;
  private abuseCounters = {
    rateLimited: 0,
    replaysRejected: 0,
    spoofChecksFlagged: 0,
    invalidPayloads: 0,
  };

  attach(server: HttpServer): void {
    this.wss = new WebSocketServer({ server, path: '/ws/guardian', maxPayload: 64 * 1024 });

    this.wss.on('connection', async (ws: WebSocket, req: IncomingMessage) => {
      try {
        const reqUrl = new URL(req.url || '/ws/guardian', 'http://localhost');
        const token = reqUrl.searchParams.get('token') || '';
        const modeParam = reqUrl.searchParams.get('mode') === 'DEMO' ? 'DEMO' : 'LIVE';

        const resolved = await resolveAuthFromToken(token);
        if (!resolved) {
          ws.close(4001, 'Authentication required');
          return;
        }

        const conn: ClientConnection = {
          ws,
          userId: resolved.user.id,
          role: resolved.user.role,
          mode: modeParam,
          tempVehicleId: `v_${crypto.randomBytes(6).toString('hex')}`,
          consented: false,
          lastUpdateAtMs: 0,
          updateWindowCount: 0,
          updateWindowStartMs: Date.now(),
          lastSpokenByWarningKey: new Map(),
        };

        this.clients.add(conn);

        ws.send(
          JSON.stringify({
            type: 'guardian:connected',
            mode: conn.mode,
            staleAfterMs: STALE_AFTER_MS,
            consented: false,
          }),
        );

        ws.on('message', (raw) => {
          this.handleMessage(conn, raw.toString());
        });

        ws.on('close', () => {
          this.removeClient(conn);
        });

        ws.on('error', () => {
          this.removeClient(conn);
        });
      } catch (err) {
        console.error('Guardian WS connection error:', err);
        ws.close(4500, 'Server error');
      }
    });

    this.staleSweeper = setInterval(() => {
      this.sweepStaleVehicles();
    }, 3000);
  }

  private clearSimulatedPeersForClient(conn: ClientConnection): void {
    for (const [key, v] of this.vehicles.entries()) {
      if (v.isSimulated && v.ownerUserId === conn.userId && key.startsWith(`sim_${conn.tempVehicleId}_`)) {
        this.vehicles.delete(key);
      }
    }
  }

  private removeClient(conn: ClientConnection): void {
    this.clients.delete(conn);
    this.vehicles.delete(conn.tempVehicleId);
    this.clearSimulatedPeersForClient(conn);
    conn.lastSpokenByWarningKey.clear();
    this.recomputeAndDispatch(conn.mode);
  }

  disconnectUser(userId: number, reason = 'Session ended'): void {
    for (const conn of Array.from(this.clients)) {
      if (conn.userId === userId) {
        this.removeClient(conn);
        if (conn.ws.readyState === WebSocket.OPEN || conn.ws.readyState === WebSocket.CONNECTING) {
          conn.ws.close(4002, reason);
        }
      }
    }
  }

  private handleMessage(conn: ClientConnection, rawText: string): void {
    let payload: Record<string, unknown>;
    try {
      payload = JSON.parse(rawText) as Record<string, unknown>;
    } catch {
      this.abuseCounters.invalidPayloads += 1;
      return;
    }

    const msgType = String(payload['type'] || '');

    if (msgType === 'guardian:set_consent') {
      const nextConsent = Boolean(payload['consented']);
      const nextMode: DataMode = payload['mode'] === 'DEMO' ? 'DEMO' : 'LIVE';
      if (nextMode !== conn.mode) {
        this.vehicles.delete(conn.tempVehicleId);
        this.clearSimulatedPeersForClient(conn);
        conn.lastSpokenByWarningKey.clear();
        conn.mode = nextMode;
      }
      conn.consented = nextConsent;
      if (!nextConsent) {
        this.vehicles.delete(conn.tempVehicleId);
        this.clearSimulatedPeersForClient(conn);
        conn.lastSpokenByWarningKey.clear();
      }
      conn.ws.send(
        JSON.stringify({
          type: 'guardian:consent_ack',
          consented: conn.consented,
          mode: conn.mode,
          warnings: [],
          trafficDensity: evaluateTrafficDensity(null, [], Date.now()),
        }),
      );
      this.recomputeAndDispatch(conn.mode);
      return;
    }

    if (msgType === 'guardian:stop_sharing') {
      conn.consented = false;
      this.vehicles.delete(conn.tempVehicleId);
      this.clearSimulatedPeersForClient(conn);
      conn.lastSpokenByWarningKey.clear();
      conn.ws.send(
        JSON.stringify({
          type: 'guardian:stopped',
          warnings: [],
          trafficDensity: evaluateTrafficDensity(null, [], Date.now()),
        }),
      );
      this.recomputeAndDispatch(conn.mode);
      return;
    }

    if (msgType === 'guardian:telemetry') {
      if (!conn.consented) {
        conn.ws.send(
          JSON.stringify({ type: 'guardian:error', message: 'Explicit location-sharing consent is required first.' }),
        );
        return;
      }

      const now = Date.now();
      if (now - conn.updateWindowStartMs > 1000) {
        conn.updateWindowStartMs = now;
        conn.updateWindowCount = 0;
      }
      conn.updateWindowCount += 1;
      if (conn.updateWindowCount > MAX_UPDATES_PER_SEC) {
        this.abuseCounters.rateLimited += 1;
        return;
      }

      const lat = Number(payload['lat']);
      const lng = Number(payload['lng']);
      const speedMps = Number(payload['speedMps'] ?? 0);
      const headingDeg = Number(payload['headingDeg'] ?? 0);
      const accuracyMeters = Number(payload['accuracyMeters'] ?? 50);
      const timestampMs = Number(payload['timestampMs'] ?? now);
      const seq = Number(payload['seq'] ?? 0);
      const validManoeuvre = parseManoeuvre(payload['intendedManoeuvre']);
      const validNextManoeuvre = payload['nextManoeuvre'] ? parseManoeuvre(payload['nextManoeuvre']) : undefined;
      const routePoints = sanitizeRoutePoints(payload['routePoints']);
      const currentRoad =
        typeof payload['currentRoad'] === 'string' ? payload['currentRoad'].slice(0, 120) : undefined;

      if (
        !Number.isFinite(lat) ||
        !Number.isFinite(lng) ||
        lat < -90 ||
        lat > 90 ||
        lng < -180 ||
        lng > 180 ||
        !Number.isFinite(accuracyMeters) ||
        accuracyMeters < 0
      ) {
        this.abuseCounters.invalidPayloads += 1;
        return;
      }

      const existing = this.vehicles.get(conn.tempVehicleId);
      if (
        !Number.isFinite(timestampMs) ||
        Math.abs(now - timestampMs) > 30_000 ||
        (existing && seq > 0 && seq <= existing.lastSeq) ||
        (existing && timestampMs < existing.timestampMs)
      ) {
        this.abuseCounters.replaysRejected += 1;
        return;
      }

      // Anti-spoof velocity jump check (LIVE mode only)
      if (conn.mode === 'LIVE' && existing) {
        const dtSec = Math.max(0.25, (now - existing.receivedAtMs) / 1000);
        const jumped = haversineMeters(existing.lat, existing.lng, lat, lng);
        if (jumped / dtSec > MAX_PLAUSIBLE_SPEED_MPS + 20) {
          this.abuseCounters.spoofChecksFlagged += 1;
          conn.ws.send(
            JSON.stringify({
              type: 'guardian:error',
              message: 'Location jump rejected due to GPS accuracy validation.',
            }),
          );
          return;
        }
      }

      const clampedSpeed = Math.max(0, Math.min(speedMps, MAX_PLAUSIBLE_SPEED_MPS));
      const normHeading = ((headingDeg % 360) + 360) % 360;

      this.vehicles.set(conn.tempVehicleId, {
        tempVehicleId: conn.tempVehicleId,
        ownerUserId: conn.userId,
        mode: conn.mode,
        lat,
        lng,
        speedMps: clampedSpeed,
        headingDeg: normHeading,
        accuracyMeters,
        currentRoad,
        intendedManoeuvre: validManoeuvre,
        nextManoeuvre: validNextManoeuvre,
        routePoints,
        history: appendHistory(existing, {
          lat,
          lng,
          headingDeg: normHeading,
          speedMps: clampedSpeed,
          timestampMs,
        }),
        timestampMs,
        receivedAtMs: now,
        lastSeq: seq > 0 ? seq : (existing?.lastSeq ?? 0) + 1,
        isSimulated: conn.mode === 'DEMO',
      });
      conn.lastUpdateAtMs = now;
      this.recomputeAndDispatch(conn.mode);
      return;
    }

    // Explicitly gated DEMO-only simulation injection (NEVER enters LIVE mode)
    if (msgType === 'guardian:demo_peer_update') {
      if (conn.mode !== 'DEMO') {
        conn.ws.send(
          JSON.stringify({
            type: 'guardian:error',
            message: 'Simulated peer vehicles are strictly forbidden in LIVE mode.',
          }),
        );
        return;
      }
      const peers = Array.isArray(payload['peers']) ? payload['peers'] : [];
      const now = Date.now();
      for (const [key] of this.vehicles.entries()) {
        if (key.startsWith(`sim_${conn.tempVehicleId}_`)) {
          this.vehicles.delete(key);
        }
      }
      peers.slice(0, 8).forEach((p, idx) => {
        const peerObj = p as Record<string, unknown>;
        const lat = Number(peerObj['lat']);
        const lng = Number(peerObj['lng']);
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
        const validManoeuvre = parseManoeuvre(peerObj['intendedManoeuvre']);
        const validNext = peerObj['nextManoeuvre'] ? parseManoeuvre(peerObj['nextManoeuvre']) : undefined;
        const routePoints = sanitizeRoutePoints(peerObj['routePoints']);
        const rawHist = Array.isArray(peerObj['history']) ? peerObj['history'] : [];
        const history: TelemetrySample[] = rawHist
          .slice(-MAX_HISTORY_SAMPLES)
          .map((h) => {
            const ho = h as Record<string, unknown>;
            return {
              lat: Number(ho['lat'] ?? lat),
              lng: Number(ho['lng'] ?? lng),
              headingDeg: ((Number(ho['headingDeg'] ?? 0) % 360) + 360) % 360,
              speedMps: Math.max(0, Math.min(Number(ho['speedMps'] ?? 0), MAX_PLAUSIBLE_SPEED_MPS)),
              timestampMs: Number(ho['timestampMs'] ?? now),
            };
          })
          .filter((s) => Number.isFinite(s.lat) && Number.isFinite(s.lng));

        const simId = `sim_${conn.tempVehicleId}_${idx}`;
        this.vehicles.set(simId, {
          tempVehicleId: simId,
          ownerUserId: conn.userId,
          mode: 'DEMO',
          lat,
          lng,
          speedMps: Math.max(0, Math.min(Number(peerObj['speedMps'] ?? 8), MAX_PLAUSIBLE_SPEED_MPS)),
          headingDeg: ((Number(peerObj['headingDeg'] ?? 0) % 360) + 360) % 360,
          accuracyMeters: Math.max(1, Number(peerObj['accuracyMeters'] ?? 5)),
          intendedManoeuvre: validManoeuvre,
          nextManoeuvre: validNext,
          routePoints,
          history: history.length > 0 ? history : undefined,
          timestampMs: now,
          receivedAtMs: now,
          lastSeq: now,
          isSimulated: true,
        });
      });
      this.recomputeAndDispatch('DEMO');
    }
  }

  private applyVoiceCooldown(conn: ClientConnection, warnings: ConflictWarning[], now: number): ConflictWarning[] {
    const activeIds = new Set(warnings.map((w) => w.warningId));
    // Clear expired/resolved warnings so a returning conflict can announce cleanly again
    for (const key of Array.from(conn.lastSpokenByWarningKey.keys())) {
      if (!activeIds.has(key)) {
        conn.lastSpokenByWarningKey.delete(key);
      }
    }

    return warnings.map((w) => {
      const prev = conn.lastSpokenByWarningKey.get(w.warningId);
      const nextRank = URGENCY_RANK[w.urgency];
      const escalated = prev ? nextRank > prev.urgencyRank || w.scenario !== prev.scenario : true;
      const cooledDown = !prev || now - prev.spokenAtMs >= VOICE_COOLDOWN_MS;
      const shouldSpeak = escalated || cooledDown;
      if (shouldSpeak) {
        conn.lastSpokenByWarningKey.set(w.warningId, {
          urgencyRank: nextRank,
          scenario: w.scenario,
          spokenAtMs: now,
        });
      }
      return { ...w, voiceShouldSpeak: shouldSpeak };
    });
  }

  private sweepStaleVehicles(): void {
    const now = Date.now();
    let changedLive = false;
    let changedDemo = false;
    for (const [id, v] of this.vehicles.entries()) {
      if (now - v.receivedAtMs > STALE_AFTER_MS) {
        this.vehicles.delete(id);
        if (v.mode === 'LIVE') changedLive = true;
        else changedDemo = true;
      }
    }
    if (changedLive) this.recomputeAndDispatch('LIVE');
    if (changedDemo) this.recomputeAndDispatch('DEMO');
  }

  private recomputeAndDispatch(mode: DataMode): void {
    const now = Date.now();
    const activeInMode: VehicleState[] = [];
    for (const v of this.vehicles.values()) {
      if (v.mode === mode && now - v.receivedAtMs <= STALE_AFTER_MS) {
        activeInMode.push(v);
      }
    }

    for (const conn of this.clients) {
      if (conn.mode !== mode || conn.ws.readyState !== WebSocket.OPEN) continue;

      const ego = this.vehicles.get(conn.tempVehicleId) ?? null;
      const scopedPeers = activeInMode.filter((peer) => {
        if (ego && peer.tempVehicleId === ego.tempVehicleId) return false;
        // Scope simulated DEMO peer vehicles strictly to the simulating socket owner
        if (
          peer.isSimulated &&
          peer.tempVehicleId.startsWith('sim_') &&
          !peer.tempVehicleId.startsWith(`sim_${conn.tempVehicleId}_`)
        ) {
          return false;
        }
        return true;
      });

      let warnings: ConflictWarning[] = [];
      if (conn.consented && ego) {
        for (const peer of scopedPeers) {
          const warning = evaluateVehicleConflict(ego, peer, now);
          if (warning) warnings.push(warning);
        }
      }

      // Sort highest urgency first, then earliest ETA
      warnings.sort((a, b) => {
        const diff = URGENCY_RANK[b.urgency] - URGENCY_RANK[a.urgency];
        return diff !== 0 ? diff : a.etaSeconds - b.etaSeconds;
      });
      warnings = this.applyVoiceCooldown(conn, warnings, now);

      const trafficDensity = evaluateTrafficDensity(conn.consented ? ego : null, scopedPeers, now);

      // Privacy safeguard: NEVER send peer exact lat/lng, identity, or temp IDs to ordinary drivers
      conn.ws.send(
        JSON.stringify({
          type: 'guardian:update',
          mode,
          consented: conn.consented,
          nearbyParticipantCount: scopedPeers.length,
          warnings,
          trafficDensity,
          updatedAtMs: now,
        }),
      );
    }
  }

  getDiagnostics() {
    const now = Date.now();
    let liveCount = 0;
    let demoCount = 0;
    for (const v of this.vehicles.values()) {
      if (now - v.receivedAtMs > STALE_AFTER_MS) continue;
      if (v.mode === 'LIVE') liveCount += 1;
      else demoCount += 1;
    }
    return {
      connectedSockets: this.clients.size,
      activeLiveParticipants: liveCount,
      activeDemoParticipants: demoCount,
      staleAfterMs: STALE_AFTER_MS,
      abuseCounters: { ...this.abuseCounters },
    };
  }

  close(): void {
    if (this.staleSweeper) clearInterval(this.staleSweeper);
    this.wss?.close();
  }
}

export const guardianHub = new GuardianNetworkHub();
