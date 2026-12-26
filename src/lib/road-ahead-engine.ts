import type { DriverHazard, GpsSnapshot } from '../types.ts';

export type RoadAheadClassification =
  | 'VERIFIED_HAZARD'
  | 'HISTORICAL_RECORD'
  | 'MAP_DERIVED_FEATURE'
  | 'UNVERIFIED_REPORT';

export type RoadAheadCategory =
  | 'SCHOOL_POI'
  | 'VERIFIED_SCHOOL_ZONE'
  | 'PEDESTRIAN_CROSSING'
  | 'BUSY_INTERSECTION'
  | 'HOSPITAL'
  | 'SHARP_LEFT_TURN'
  | 'SHARP_RIGHT_TURN'
  | 'HAIRPIN_BEND'
  | 'WINDING_SECTION'
  | 'STEEP_DOWNHILL'
  | 'STEEP_UPHILL'
  | 'MOUNTAIN_ROAD'
  | 'VERIFIED_ROAD_HAZARD'
  | 'HISTORICAL_HAZARD'
  | 'ROADWORK_CONSTRUCTION'
  | 'ACCIDENT_PRONE_SECTION'
  | 'BLIND_CURVE';

export interface LatLng {
  lat: number;
  lng: number;
}

export interface ElevationSample extends LatLng {
  elevationM: number;
}

export interface NearbyPlaceItem extends LatLng {
  name: string;
  type: string; // e.g. 'School zone', 'Hospital', 'Pedestrian crossing'
  rawType?: string; // e.g. 'school', 'hospital'
}

export interface RoadAheadWarning {
  warningId: string;
  category: RoadAheadCategory;
  classification: RoadAheadClassification;
  severity: 'HIGH' | 'MEDIUM' | 'LOW' | 'INFO';
  title: string;
  message: string;
  precaution: string;
  lat: number;
  lng: number;
  distanceMeters: number;
  direction: 'LEFT' | 'RIGHT' | 'AHEAD' | 'NEARBY';
  source: string;
  verificationStatus: string;
  lastUpdated: string;
  confidence: 'HIGH' | 'MODERATE' | 'LOW';
  isRouteRelevant: boolean;
  isDemoData: boolean;
  voiceShouldSpeak?: boolean;
}

const EARTH_RADIUS_M = 6371000;
const MAX_GPS_ACCURACY_FOR_HIGH_CONF_M = 35;
const MAX_GPS_ACCURACY_FOR_DIRECTION_M = 45;

function toRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

function toDeg(rad: number): number {
  return (rad * 180) / Math.PI;
}

export function haversineDistanceM(a: LatLng, b: LatLng): number {
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h = sinLat * sinLat + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * sinLng * sinLng;
  return 2 * EARTH_RADIUS_M * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

export function bearingDeg(from: LatLng, to: LatLng): number {
  const y = Math.sin(toRad(to.lng - from.lng)) * Math.cos(toRad(to.lat));
  const x =
    Math.cos(toRad(from.lat)) * Math.sin(toRad(to.lat)) -
    Math.sin(toRad(from.lat)) * Math.cos(toRad(to.lat)) * Math.cos(toRad(to.lng - from.lng));
  return (toDeg(Math.atan2(y, x)) + 360) % 360;
}

export function signedAngleDiffDeg(fromDeg: number, toDegVal: number): number {
  let diff = ((toDegVal - fromDeg + 540) % 360) - 180;
  if (diff < -180) diff += 360;
  return diff;
}

function findNearestIndex(path: LatLng[], point: LatLng): { idx: number; distM: number } {
  let bestIdx = 0;
  let bestDist = Infinity;
  for (let i = 0; i < path.length; i++) {
    const d = haversineDistanceM(path[i], point);
    if (d < bestDist) {
      bestDist = d;
      bestIdx = i;
    }
  }
  return { idx: bestIdx, distM: bestDist };
}

/**
 * Checks whether a point lies near the upcoming slice of a route polyline using
 * point-to-segment projection (so sparse straight segments never miss on-route hazards).
 * Returns along-route distance ahead (meters) if within corridorMeters, else null.
 */
export function distanceAheadOnRoute(
  routePath: LatLng[],
  driverPos: LatLng,
  target: LatLng,
  corridorMeters = 120,
  maxAheadMeters = 2500,
): number | null {
  if (routePath.length < 2) return null;
  const refLatRad = toRad(driverPos.lat);
  const metersPerLat = 111320;
  const metersPerLng = Math.max(1, 111320 * Math.cos(refLatRad));
  const toXY = (p: LatLng) => ({
    x: (p.lng - driverPos.lng) * metersPerLng,
    y: (p.lat - driverPos.lat) * metersPerLat,
  });

  // Find driver's closest projection on the polyline so we measure strictly ahead
  let bestStartSeg = 0;
  let bestStartT = 0;
  let bestDriverDistSq = Infinity;
  const dXY = { x: 0, y: 0 };

  for (let i = 0; i < routePath.length - 1; i++) {
    const a = toXY(routePath[i]);
    const b = toXY(routePath[i + 1]);
    const abx = b.x - a.x;
    const aby = b.y - a.y;
    const lenSq = abx * abx + aby * aby;
    const t = lenSq > 0 ? Math.max(0, Math.min(1, ((dXY.x - a.x) * abx + (dXY.y - a.y) * aby) / lenSq)) : 0;
    const px = a.x + t * abx;
    const py = a.y + t * aby;
    const distSq = (dXY.x - px) ** 2 + (dXY.y - py) ** 2;
    if (distSq < bestDriverDistSq) {
      bestDriverDistSq = distSq;
      bestStartSeg = i;
      bestStartT = t;
    }
  }

  const tXY = toXY(target);
  let accum = 0;
  let bestAlong: number | null = null;
  let bestCross = Infinity;

  for (let i = bestStartSeg; i < routePath.length - 1; i++) {
    const a = toXY(routePath[i]);
    const b = toXY(routePath[i + 1]);
    const abx = b.x - a.x;
    const aby = b.y - a.y;
    const segLen = Math.hypot(abx, aby);
    if (segLen <= 0.001) continue;

    const minT = i === bestStartSeg ? bestStartT : 0;
    const rawT = ((tXY.x - a.x) * abx + (tXY.y - a.y) * aby) / (segLen * segLen);
    if (i === bestStartSeg && rawT < minT && (minT - rawT) * segLen > 15) {
      accum += (1 - minT) * segLen;
      if (accum > maxAheadMeters) break;
      continue;
    }
    const t = Math.max(minT, Math.min(1, rawT));
    const px = a.x + t * abx;
    const py = a.y + t * aby;
    const cross = Math.hypot(tXY.x - px, tXY.y - py);
    const along = accum + (t - minT) * segLen;

    if (along <= maxAheadMeters && cross <= corridorMeters && cross < bestCross) {
      bestCross = cross;
      bestAlong = along;
    }

    accum += (1 - minT) * segLen;
    if (accum > maxAheadMeters) break;
  }

  return bestAlong;
}

/**
 * Analyzes real route polyline geometry to identify upcoming sharp turns, hairpin bends,
 * and winding multi-curve sections. Never invents curve classifications or blind-bend claims.
 */
export function analyzeRouteCurvature(
  routePath: LatLng[],
  gps: GpsSnapshot | null,
  maxLookaheadM = 1200,
  nowDate = new Date().toISOString().slice(0, 10),
): RoadAheadWarning[] {
  if (routePath.length < 3) return [];
  const startIdx = gps ? findNearestIndex(routePath, gps).idx : 0;
  const confidence: 'HIGH' | 'MODERATE' | 'LOW' =
    !gps || gps.accuracyMeters <= MAX_GPS_ACCURACY_FOR_HIGH_CONF_M
      ? 'MODERATE'
      : 'LOW';

  // Build cumulative distances along upcoming route slice
  const pts: Array<LatLng & { distM: number }> = [{ ...routePath[startIdx], distM: 0 }];
  let total = 0;
  for (let i = startIdx + 1; i < routePath.length; i++) {
    const seg = haversineDistanceM(routePath[i - 1], routePath[i]);
    if (seg < 6) continue; // Skip GPS jitter
    total += seg;
    pts.push({ ...routePath[i], distM: total });
    if (total >= maxLookaheadM) break;
  }
  if (pts.length < 3) return [];

  const detectedCurves: Array<{ idx: number; distM: number; angle: number; lat: number; lng: number }> = [];
  for (let i = 1; i < pts.length - 1; i++) {
    const prev = pts[i - 1];
    const curr = pts[i];
    const next = pts[i + 1];
    const lenIn = haversineDistanceM(prev, curr);
    const lenOut = haversineDistanceM(curr, next);
    if (lenIn < 10 || lenOut < 10) continue;

    // Look ahead across a short apex arc (<= 75m) so 2-segment hairpins (~80deg + ~80deg) classify as HAIRPIN_BEND
    const brngIn = bearingDeg(prev, curr);
    const brngOut = bearingDeg(curr, next);
    const turnImmediate = signedAngleDiffDeg(brngIn, brngOut);

    let turnWide = turnImmediate;
    if (i + 2 < pts.length && pts[i + 1].distM - curr.distM <= 75) {
      const brngWide = bearingDeg(pts[i + 1], pts[i + 2]);
      const combined = turnImmediate + signedAngleDiffDeg(brngOut, brngWide);
      if (Math.abs(combined) > Math.abs(turnImmediate)) {
        turnWide = combined;
      }
    }

    const chosen =
      Math.abs(turnWide) >= 115 && Math.sign(turnWide) === Math.sign(turnImmediate)
        ? turnWide
        : turnImmediate;

    if (Math.abs(chosen) >= 42) {
      // Avoid duplicate detections within 65 m
      const last = detectedCurves[detectedCurves.length - 1];
      if (!last || curr.distM - last.distM >= 65) {
        detectedCurves.push({ idx: i, distM: curr.distM, angle: chosen, lat: curr.lat, lng: curr.lng });
      }
    }
  }

  const warnings: RoadAheadWarning[] = [];
  const emittedIds = new Set<string>();

  for (const c of detectedCurves.slice(0, 3)) {
    const roundedDist = Math.max(20, Math.round(c.distM / 10) * 10);
    const isHairpin = Math.abs(c.angle) >= 115;
    const isRight = c.angle > 0;
    const category: RoadAheadCategory = isHairpin
      ? 'HAIRPIN_BEND'
      : isRight
        ? 'SHARP_RIGHT_TURN'
        : 'SHARP_LEFT_TURN';
    const warningId = `curve-${category}-${Math.round(c.lat * 10000)}-${Math.round(c.lng * 10000)}`;
    if (emittedIds.has(warningId)) continue;
    emittedIds.add(warningId);

    const dirLabel = isRight ? 'right' : 'left';
    warnings.push({
      warningId,
      category,
      classification: 'MAP_DERIVED_FEATURE',
      severity: isHairpin ? 'HIGH' : 'MEDIUM',
      title: isHairpin
        ? 'Hairpin bend ahead'
        : `Sharp ${dirLabel}-hand curve ahead`,
      message: isHairpin
        ? `Hairpin bend ahead in ${roundedDist} metres. Approach carefully and reduce speed.`
        : `Sharp ${dirLabel}-hand curve in ${roundedDist} metres. Reduce speed.`,
      precaution: isHairpin
        ? 'Slow down before entering the bend, keep to your lane, and watch for oncoming vehicles.'
        : 'Reduce speed before the curve and maintain steady steering control.',
      lat: c.lat,
      lng: c.lng,
      distanceMeters: Math.round(c.distM),
      direction: isRight ? 'RIGHT' : 'LEFT',
      source: 'Google Maps route geometry',
      verificationStatus: 'Map-derived geometry (not field-verified blind bend)',
      lastUpdated: nowDate,
      confidence,
      isRouteRelevant: true,
      isDemoData: false,
    });
  }

  // Detect winding road section (3+ consecutive significant curves within 750 m)
  if (detectedCurves.length >= 3 && detectedCurves[2].distM - detectedCurves[0].distM <= 750) {
    const first = detectedCurves[0];
    const seqDirs = detectedCurves.slice(0, 4).map((c) => (c.angle > 0 ? 'right' : 'left')).join(' → ');
    const roundedDist = Math.max(20, Math.round(first.distM / 10) * 10);
    warnings.push({
      warningId: `winding-${Math.round(first.lat * 1000)}-${Math.round(first.lng * 1000)}`,
      category: 'WINDING_SECTION',
      classification: 'MAP_DERIVED_FEATURE',
      severity: 'MEDIUM',
      title: 'Winding road section ahead',
      message: `Winding road section in ${roundedDist} metres (${detectedCurves.length} consecutive curves: ${seqDirs}). Adjust your speed and stay in your lane.`,
      precaution: 'Maintain moderate speed and avoid overtaking through consecutive bends.',
      lat: first.lat,
      lng: first.lng,
      distanceMeters: Math.round(first.distM),
      direction: 'AHEAD',
      source: 'Google Maps route geometry',
      verificationStatus: 'Map-derived geometry (not field-verified blind bends)',
      lastUpdated: nowDate,
      confidence,
      isRouteRelevant: true,
      isDemoData: false,
    });
  }

  return warnings;
}

/**
 * Analyzes real elevation samples along the active route to detect steep uphill/downhill
 * gradients and mountain/hilly terrain. Never claims terrain alone proves a road hazard.
 */
export function analyzeElevationProfile(
  samples: ElevationSample[],
  gps: GpsSnapshot | null,
  hasWindingCurves = false,
  nowDate = new Date().toISOString().slice(0, 10),
): RoadAheadWarning[] {
  if (samples.length < 3) return [];
  const startIdx = gps ? findNearestIndex(samples, gps).idx : 0;
  const ahead = samples.slice(startIdx);
  if (ahead.length < 2) return [];

  const warnings: RoadAheadWarning[] = [];
  let accumDist = 0;
  let totalElevGain = 0;
  let totalElevLoss = 0;
  let steepestDown: { gradePct: number; distM: number; lat: number; lng: number } | null = null;
  let steepestUp: { gradePct: number; distM: number; lat: number; lng: number } | null = null;

  for (let i = 1; i < ahead.length; i++) {
    const prev = ahead[i - 1];
    const curr = ahead[i];
    const segDist = haversineDistanceM(prev, curr);
    if (segDist < 40) continue; // Guard against short-chord noise
    const deltaElev = curr.elevationM - prev.elevationM;
    const gradePct = (deltaElev / segDist) * 100;
    accumDist += segDist;
    if (deltaElev > 0) totalElevGain += deltaElev;
    else totalElevLoss += Math.abs(deltaElev);

    if (accumDist <= 1500) {
      if (gradePct <= -6.5 && (!steepestDown || gradePct < steepestDown.gradePct)) {
        steepestDown = { gradePct, distM: accumDist, lat: curr.lat, lng: curr.lng };
      }
      if (gradePct >= 6.5 && (!steepestUp || gradePct > steepestUp.gradePct)) {
        steepestUp = { gradePct, distM: accumDist, lat: curr.lat, lng: curr.lng };
      }
    }
  }

  if (steepestDown) {
    const g = Math.abs(steepestDown.gradePct).toFixed(1);
    warnings.push({
      warningId: `elev-down-${Math.round(steepestDown.lat * 1000)}-${Math.round(steepestDown.lng * 1000)}`,
      category: 'STEEP_DOWNHILL',
      classification: 'MAP_DERIVED_FEATURE',
      severity: Math.abs(steepestDown.gradePct) >= 9 ? 'HIGH' : 'MEDIUM',
      title: `Steep downhill gradient (~${g}%)`,
      message: `Steep downhill section ahead (~${g}% estimated grade) in ${Math.round(steepestDown.distM)} metres. Control your speed and watch braking.`,
      precaution: 'Use lower gear / engine braking where appropriate. Terrain estimate does not confirm surface hazard.',
      lat: steepestDown.lat,
      lng: steepestDown.lng,
      distanceMeters: Math.round(steepestDown.distM),
      direction: 'AHEAD',
      source: 'Google Maps elevation profile',
      verificationStatus: 'Estimated from terrain elevation (not field-verified)',
      lastUpdated: nowDate,
      confidence: 'MODERATE',
      isRouteRelevant: true,
      isDemoData: false,
    });
  } else if (steepestUp) {
    const g = steepestUp.gradePct.toFixed(1);
    warnings.push({
      warningId: `elev-up-${Math.round(steepestUp.lat * 1000)}-${Math.round(steepestUp.lng * 1000)}`,
      category: 'STEEP_UPHILL',
      classification: 'MAP_DERIVED_FEATURE',
      severity: 'LOW',
      title: `Steep uphill gradient (~${g}%)`,
      message: `Steep uphill section ahead (~${g}% estimated grade) in ${Math.round(steepestUp.distM)} metres. Anticipate slower-moving vehicles.`,
      precaution: 'Keep safe spacing behind heavy vehicles and avoid overtaking on climbs.',
      lat: steepestUp.lat,
      lng: steepestUp.lng,
      distanceMeters: Math.round(steepestUp.distM),
      direction: 'AHEAD',
      source: 'Google Maps elevation profile',
      verificationStatus: 'Estimated from terrain elevation (not field-verified)',
      lastUpdated: nowDate,
      confidence: 'MODERATE',
      isRouteRelevant: true,
      isDemoData: false,
    });
  }

  // Mountain / hilly road classification requires meaningful elevation variation (never fabricated)
  if ((totalElevGain + totalElevLoss >= 45 && accumDist >= 250) || (hasWindingCurves && totalElevGain + totalElevLoss >= 25)) {
    const samplePt = ahead[Math.min(1, ahead.length - 1)];
    warnings.push({
      warningId: `mountain-${Math.round(samplePt.lat * 100)}-${Math.round(samplePt.lng * 100)}`,
      category: 'MOUNTAIN_ROAD',
      classification: 'MAP_DERIVED_FEATURE',
      severity: 'MEDIUM',
      title: 'Mountain / hilly road section',
      message: 'Mountain road ahead. Expect winding sections and elevation changes — adjust your speed accordingly.',
      precaution: 'Terrain data alone does not establish a hazardous condition. Stay alert and obey posted signs.',
      lat: samplePt.lat,
      lng: samplePt.lng,
      distanceMeters: Math.round(haversineDistanceM(ahead[0], samplePt)),
      direction: 'AHEAD',
      source: 'Google Maps elevation & route geometry',
      verificationStatus: 'Map-derived terrain estimate',
      lastUpdated: nowDate,
      confidence: 'MODERATE',
      isRouteRelevant: true,
      isDemoData: false,
    });
  }

  return warnings;
}

/**
 * Classifies nearby Places POIs (schools, hospitals, pedestrian crossings) strictly separating
 * map-based places from officially verified school zones or road hazards.
 * Never invents school hours or speed restrictions.
 */
export function classifyNearbyPlacesAhead(
  places: NearbyPlaceItem[],
  gps: GpsSnapshot | null,
  routePath: LatLng[] | null,
  nowDate = new Date().toISOString().slice(0, 10),
): RoadAheadWarning[] {
  if (!gps || places.length === 0) return [];
  const hasRoute = Boolean(routePath && routePath.length >= 2);
  const accuracyGood = gps.accuracyMeters <= MAX_GPS_ACCURACY_FOR_DIRECTION_M;
  const results: RoadAheadWarning[] = [];

  for (const p of places) {
    const directDist = haversineDistanceM(gps, p);
    if (directDist > 1200) continue;

    let isRelevant = true;
    let distM = directDist;
    if (hasRoute && routePath) {
      const along = distanceAheadOnRoute(routePath, gps, p, 140, 1500);
      if (along === null) {
        isRelevant = false;
        continue; // Off-route POI suppressed when navigating
      }
      distM = along;
    }

    const typeLower = (p.rawType || p.type).toLowerCase();
    const isSchool = typeLower.includes('school');
    const isHospital = typeLower.includes('hospital');
    const isCrossing = typeLower.includes('crossing') || typeLower.includes('pedestrian');

    let direction: 'LEFT' | 'RIGHT' | 'AHEAD' | 'NEARBY' = 'NEARBY';
    if (accuracyGood && gps.headingDeg !== null && gps.speedMps !== null && gps.speedMps >= 1.5) {
      const rel = signedAngleDiffDeg(gps.headingDeg, bearingDeg(gps, p));
      // Cancel passed POIs behind the moving vehicle when driving without a route
      if (!hasRoute && Math.abs(rel) > 110 && distM > 25) continue;
      if (Math.abs(rel) <= 35) direction = 'AHEAD';
      else if (rel > 35 && rel <= 135) direction = 'RIGHT';
      else if (rel < -35 && rel >= -135) direction = 'LEFT';
    }

    const category: RoadAheadCategory = isSchool
      ? 'SCHOOL_POI'
      : isHospital
        ? 'HOSPITAL'
        : isCrossing
          ? 'PEDESTRIAN_CROSSING'
          : 'VERIFIED_ROAD_HAZARD';

    const roundedDist = Math.round(distM);
    const title = isSchool
      ? `School nearby: ${p.name}`
      : isHospital
        ? `Hospital nearby: ${p.name}`
        : isCrossing
          ? `Pedestrian crossing nearby`
          : p.name;

    const message = isSchool
      ? `School POI (${p.name}) within ${roundedDist} m. Watch for children and pedestrians (not confirmed as an officially signed school zone; speed limits not assumed).`
      : isHospital
        ? `Hospital (${p.name}) within ${roundedDist} m. Watch for ambulances and pedestrians.`
        : isCrossing
          ? `Pedestrian crossing within ${roundedDist} m. Prepare to yield and watch for pedestrians.`
          : `${p.name} within ${roundedDist} m.`;

    results.push({
      warningId: `poi-${category}-${p.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
      category,
      classification: 'MAP_DERIVED_FEATURE',
      severity: isCrossing ? 'MEDIUM' : isSchool ? 'MEDIUM' : 'INFO',
      title,
      message,
      precaution: isSchool
        ? 'Reduce speed cautiously and obey any posted school-zone signs.'
        : isHospital
          ? 'Reduce noise/speed and yield to emergency vehicles.'
          : 'Slow down and check for pedestrians.',
      lat: p.lat,
      lng: p.lng,
      distanceMeters: roundedDist,
      direction,
      source: 'Google Places API (New)',
      verificationStatus: 'Map-based place (not a verified hazard or official zone boundary)',
      lastUpdated: nowDate,
      confidence: accuracyGood ? 'MODERATE' : 'LOW',
      isRouteRelevant: isRelevant,
      isDemoData: false,
    });
  }

  return results;
}

/**
 * Converts verified/historical/unverified backend road hazard records into unified RoadAheadWarnings,
 * filtering to the active route when navigating, cancelling passed hazards behind a moving vehicle,
 * and downgrading outdated observations (>180 days).
 */
export function classifyBackendHazards(
  hazards: DriverHazard[],
  gps: GpsSnapshot | null,
  routePath: LatLng[] | null,
  nowMs = Date.now(),
): RoadAheadWarning[] {
  const hasRoute = Boolean(routePath && routePath.length >= 2 && gps);
  const out: RoadAheadWarning[] = [];
  const OUTDATED_MS = 180 * 24 * 60 * 60 * 1000;

  for (const h of hazards) {
    let distM: number | null = h.distanceMeters;
    let direction: 'LEFT' | 'RIGHT' | 'AHEAD' | 'NEARBY' = 'NEARBY';

    if (gps) {
      if (hasRoute && routePath) {
        const along = distanceAheadOnRoute(routePath, gps, { lat: h.lat, lng: h.lng }, 180, 3000);
        if (along === null) continue; // Only emit route-relevant or unpassed warnings when navigating
        distM = along;
        direction = 'AHEAD';
      } else {
        distM = haversineDistanceM(gps, { lat: h.lat, lng: h.lng });
        if (
          gps.accuracyMeters <= MAX_GPS_ACCURACY_FOR_DIRECTION_M &&
          gps.headingDeg !== null &&
          gps.speedMps !== null &&
          gps.speedMps >= 1.5
        ) {
          const rel = signedAngleDiffDeg(gps.headingDeg, bearingDeg(gps, { lat: h.lat, lng: h.lng }));
          // Automatically cancel warning after driver passes the hazard location
          if (Math.abs(rel) > 110 && distM > 25) continue;
          if (Math.abs(rel) <= 35) direction = 'AHEAD';
          else if (rel > 35 && rel <= 135) direction = 'RIGHT';
          else if (rel < -35 && rel >= -135) direction = 'LEFT';
        }
      }
    }

    const titleLower = h.title.toLowerCase();
    const verLower = (h.verificationLabel || '').toLowerCase();
    const parsedDateMs = Date.parse(h.observationDate);
    const isOutdated = Number.isFinite(parsedDateMs) && nowMs - parsedDateMs > OUTDATED_MS;
    const isHistorical = Boolean(h.historicalBanner) || isOutdated;
    const isUnverified =
      !isHistorical &&
      (verLower.includes('unverified') || verLower.includes('pending') || verLower.includes('conflict'));
    const isVerifiedSchoolZone = !isHistorical && !isUnverified && titleLower.includes('school zone');
    const isCrossing = titleLower.includes('crossing') || titleLower.includes('pedestrian');
    const isIntersection = titleLower.includes('intersection') || titleLower.includes('junction');
    const isBlindCurve = titleLower.includes('blind curve') || titleLower.includes('blind bend');
    const isAccidentProne =
      titleLower.includes('accident') ||
      titleLower.includes('blackspot') ||
      titleLower.includes('crash-prone') ||
      titleLower.includes('collision-prone');
    const isRoadwork =
      titleLower.includes('roadwork') || titleLower.includes('construction') || titleLower.includes('work zone');

    const category: RoadAheadCategory = isHistorical
      ? 'HISTORICAL_HAZARD'
      : isVerifiedSchoolZone
        ? 'VERIFIED_SCHOOL_ZONE'
        : isBlindCurve
          ? 'BLIND_CURVE'
          : isAccidentProne
            ? 'ACCIDENT_PRONE_SECTION'
            : isCrossing
              ? 'PEDESTRIAN_CROSSING'
              : isIntersection
                ? 'BUSY_INTERSECTION'
                : isRoadwork
                  ? 'ROADWORK_CONSTRUCTION'
                  : 'VERIFIED_ROAD_HAZARD';

    const classification: RoadAheadClassification = isHistorical
      ? 'HISTORICAL_RECORD'
      : isUnverified
        ? 'UNVERIFIED_REPORT'
        : 'VERIFIED_HAZARD';

    const message = isVerifiedSchoolZone
      ? `School zone ahead${distM !== null ? ` in ${Math.round(distM)} metres` : ''}. Reduce speed and watch for children.`
      : isHistorical
        ? `${h.title} (${isOutdated ? 'Outdated' : 'Historical'} observation: ${h.observationDate} — not confirmed as a current live hazard).`
        : isUnverified
          ? `${h.title} (Unverified report — verify road conditions visually).`
          : `${h.reason}${distM !== null ? ` (~${Math.round(distM)} m away)` : ''}`;

    const confidence: 'HIGH' | 'MODERATE' | 'LOW' = isOutdated || isUnverified
      ? 'LOW'
      : isHistorical
        ? 'MODERATE'
        : 'HIGH';

    out.push({
      warningId: `hz-${h.segmentLabel}-${h.title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
      category,
      classification,
      severity: isOutdated && h.severity === 'HIGH' ? 'MEDIUM' : h.severity,
      title: h.title,
      message,
      precaution: h.precaution,
      lat: h.lat,
      lng: h.lng,
      distanceMeters: Math.round(distM ?? 0),
      direction,
      source: h.source,
      verificationStatus: isOutdated ? `${h.verificationLabel} (Outdated)` : h.verificationLabel,
      lastUpdated: h.observationDate,
      confidence,
      isRouteRelevant: true,
      isDemoData: h.isDemoData,
    });
  }

  return out;
}

/**
 * Per-hazard cooldown & approach deduplicator so repeated warnings never spam audio or UI.
 */
export class AlertCooldownTracker {
  private lastAlerts = new Map<string, { atMs: number; distM: number; severityRank: number }>();
  private readonly cooldownMs: number;

  constructor(cooldownMs = 45_000) {
    this.cooldownMs = cooldownMs;
  }

  private rank(sev: RoadAheadWarning['severity']): number {
    if (sev === 'HIGH') return 3;
    if (sev === 'MEDIUM') return 2;
    if (sev === 'LOW') return 1;
    return 0;
  }

  apply(warnings: RoadAheadWarning[], nowMs = Date.now()): RoadAheadWarning[] {
    const activeIds = new Set(warnings.map((w) => w.warningId));
    for (const id of Array.from(this.lastAlerts.keys())) {
      if (!activeIds.has(id)) this.lastAlerts.delete(id);
    }

    return warnings.map((w) => {
      const prev = this.lastAlerts.get(w.warningId);
      const sevRank = this.rank(w.severity);
      const cooledDown = !prev || nowMs - prev.atMs >= this.cooldownMs;
      const significantlyCloser = prev ? w.distanceMeters <= prev.distM * 0.5 && w.distanceMeters <= 350 : false;
      const escalated = prev ? sevRank > prev.severityRank : true;
      const shouldSpeak = cooledDown || significantlyCloser || escalated;

      if (shouldSpeak) {
        this.lastAlerts.set(w.warningId, {
          atMs: nowMs,
          distM: w.distanceMeters,
          severityRank: sevRank,
        });
      }
      return { ...w, voiceShouldSpeak: shouldSpeak };
    });
  }
}

export function buildRoadAheadWarnings(params: {
  gps: GpsSnapshot | null;
  routePath: LatLng[] | null;
  hazards: DriverHazard[];
  nearbyPlaces: NearbyPlaceItem[];
  elevationSamples: ElevationSample[];
  cooldownTracker?: AlertCooldownTracker;
  nowMs?: number;
}): RoadAheadWarning[] {
  const { gps, routePath, hazards, nearbyPlaces, elevationSamples, cooldownTracker, nowMs = Date.now() } = params;
  const nowDate = new Date(nowMs).toISOString().slice(0, 10);
  const curves = routePath && routePath.length >= 3 ? analyzeRouteCurvature(routePath, gps, 1200, nowDate) : [];
  const hasWinding = curves.some((c) => c.category === 'WINDING_SECTION' || c.category === 'HAIRPIN_BEND');
  const elev = elevationSamples.length >= 3 ? analyzeElevationProfile(elevationSamples, gps, hasWinding, nowDate) : [];
  const pois = classifyNearbyPlacesAhead(nearbyPlaces, gps, routePath, nowDate);
  const backend = classifyBackendHazards(hazards, gps, routePath, nowMs);

  const combined = [...backend, ...curves, ...elev, ...pois];

  // Prioritize verified hazards first, then map-derived features, historical, and unverified reports
  const classRank: Record<RoadAheadClassification, number> = {
    VERIFIED_HAZARD: 4,
    MAP_DERIVED_FEATURE: 3,
    HISTORICAL_RECORD: 2,
    UNVERIFIED_REPORT: 1,
  };
  const sevRank: Record<RoadAheadWarning['severity'], number> = {
    HIGH: 4,
    MEDIUM: 3,
    LOW: 2,
    INFO: 1,
  };

  combined.sort((a, b) => {
    const cr = classRank[b.classification] - classRank[a.classification];
    if (cr !== 0) return cr;
    const sr = sevRank[b.severity] - sevRank[a.severity];
    if (sr !== 0) return sr;
    return a.distanceMeters - b.distanceMeters;
  });

  const capped = combined.slice(0, 8);
  return cooldownTracker ? cooldownTracker.apply(capped, nowMs) : capped;
}
