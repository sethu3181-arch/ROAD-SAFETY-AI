import { eq } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  roadSegments,
  riskIndicators,
  riskAssessments,
  evidenceObservations,
  interventions,
  boqItems,
  systemConfig,
} from '../db/schema.ts';
import { DEFAULT_INDICATOR_SPECS, evaluateSegmentRisk, normalizeIndicatorValue } from './risk-engine.ts';

interface SeedSegmentSpec {
  segmentCode: string;
  name: string;
  roadName: string;
  region: string;
  startLat: number;
  startLng: number;
  endLat: number;
  endLng: number;
  lengthKm: number;
  laneCount: number;
  postedSpeedKmh: number;
  trafficVolumeAadt: number;
  verificationStatus: string;
  approvalStatus: string;
  satelliteReviewStatus: string;
  satelliteImageryDate: string;
  streetViewDate: string;
  indicators: Record<string, number | null>;
  verifiedKeys: string[];
  hazardCategory: string;
  severity: 'HIGH' | 'MEDIUM' | 'LOW';
  description: string;
  precaution: string;
  observationDate: string;
  addConflict?: boolean;
}

// Clearly labelled DEMO DATA segments (RS-01 to RS-15) — NEVER mixed into LIVE mode warnings!
const DEMO_SEGMENTS: SeedSegmentSpec[] = [
  {
    segmentCode: 'RS-01',
    name: 'School Zone & Blind Crest',
    roadName: 'Demo Highway SH-A (KM 1.2–2.4)',
    region: 'DEMO CORRIDOR',
    startLat: 11.0168,
    startLng: 76.9558,
    endLat: 11.0245,
    endLng: 76.9632,
    lengthKm: 1.2,
    laneCount: 2,
    postedSpeedKmh: 50,
    trafficVolumeAadt: 18500,
    verificationStatus: 'FIELD_VERIFIED',
    approvalStatus: 'APPROVED',
    satelliteReviewStatus: 'REVIEWED',
    satelliteImageryDate: '2025-11-14',
    streetViewDate: '2025-09-02',
    indicators: {
      sight_distance_deficit: 65,
      crash_density: null, // Missing crash record triggers Hidden Risk Screener!
      pedestrian_exposure: 88,
      junction_conflict_density: 4.0,
      geometry_curvature: 58,
      speed_differential: 28,
      lighting_deficit: 62,
      surface_distress: 45,
    },
    verifiedKeys: ['sight_distance_deficit', 'pedestrian_exposure', 'junction_conflict_density'],
    hazardCategory: 'School Zone & Limited Sight Distance',
    severity: 'HIGH',
    description: 'Sample school frontage near crest curve with limited forward sight distance.',
    precaution: 'Reduce speed and watch for pedestrians crossing.',
    observationDate: '2026-02-18',
    addConflict: true,
  },
  {
    segmentCode: 'RS-02',
    name: 'Uncontrolled Four-Leg Junction',
    roadName: 'Demo Highway SH-A (KM 2.4–3.6)',
    region: 'DEMO CORRIDOR',
    startLat: 11.0245,
    startLng: 76.9632,
    endLat: 11.0318,
    endLng: 76.9711,
    lengthKm: 1.2,
    laneCount: 4,
    postedSpeedKmh: 60,
    trafficVolumeAadt: 24200,
    verificationStatus: 'FIELD_VERIFIED',
    approvalStatus: 'UNDER_REVIEW',
    satelliteReviewStatus: 'REVIEWED',
    satelliteImageryDate: '2025-11-14',
    streetViewDate: '2025-09-02',
    indicators: {
      sight_distance_deficit: 48,
      crash_density: 8.5,
      pedestrian_exposure: 72,
      junction_conflict_density: 5.0,
      geometry_curvature: 30,
      speed_differential: 31,
      lighting_deficit: 55,
      surface_distress: 40,
    },
    verifiedKeys: ['sight_distance_deficit', 'crash_density', 'pedestrian_exposure', 'junction_conflict_density', 'speed_differential'],
    hazardCategory: 'Busy Intersection / Conflict Point',
    severity: 'HIGH',
    description: 'Sample multi-leg intersection experiencing high right-turn conflict density.',
    precaution: 'Slow down and observe crossing traffic from both sides.',
    observationDate: '2026-03-04',
  },
  {
    segmentCode: 'RS-03',
    name: 'Hospital Access Merge',
    roadName: 'Demo Ring Road (KM 0.8–1.9)',
    region: 'DEMO CORRIDOR',
    startLat: 11.0318,
    startLng: 76.9711,
    endLat: 11.0389,
    endLng: 76.9788,
    lengthKm: 1.1,
    laneCount: 4,
    postedSpeedKmh: 50,
    trafficVolumeAadt: 21000,
    verificationStatus: 'VERIFICATION_REQUIRED',
    approvalStatus: 'SUBMITTED',
    satelliteReviewStatus: 'CONCERN_FLAGGED',
    satelliteImageryDate: '2025-11-14',
    streetViewDate: '2025-08-21',
    indicators: {
      sight_distance_deficit: 35,
      crash_density: 4.5,
      pedestrian_exposure: 82,
      junction_conflict_density: 3.5,
      geometry_curvature: 22,
      speed_differential: 19,
      lighting_deficit: 30,
      surface_distress: 32,
    },
    verifiedKeys: ['pedestrian_exposure'],
    hazardCategory: 'Hospital Access & Pedestrian Crossing',
    severity: 'MEDIUM',
    description: 'Sample emergency access gate overlapping with bus stop and crosswalk.',
    precaution: 'Watch for emergency vehicles and slow-moving pedestrians.',
    observationDate: '2025-12-10',
  },
  {
    segmentCode: 'RS-04',
    name: 'River Bridge Approach Curve',
    roadName: 'Demo Bypass Rd (KM 4.0–5.5)',
    region: 'DEMO CORRIDOR',
    startLat: 11.0389,
    startLng: 76.9788,
    endLat: 11.0455,
    endLng: 76.9895,
    lengthKm: 1.5,
    laneCount: 2,
    postedSpeedKmh: 60,
    trafficVolumeAadt: 14500,
    verificationStatus: 'HISTORICAL_ONLY',
    approvalStatus: 'VERIFICATION_REQUIRED',
    satelliteReviewStatus: 'PENDING',
    satelliteImageryDate: '2025-06-05',
    streetViewDate: '2024-11-18',
    indicators: {
      sight_distance_deficit: 58,
      crash_density: null,
      pedestrian_exposure: 25,
      junction_conflict_density: 1.5,
      geometry_curvature: 84,
      speed_differential: 33,
      lighting_deficit: 78,
      surface_distress: 66,
    },
    verifiedKeys: ['geometry_curvature'],
    hazardCategory: 'Sharp Curve & Shoulder Drop-Off',
    severity: 'HIGH',
    description: 'Sample sharp approach curve before narrow bridge deck. Historical data only.',
    precaution: 'Reduce speed before curve entry and stay within lane.',
    observationDate: '2024-12-01',
  },
  {
    segmentCode: 'RS-05',
    name: 'Market Square Pedestrian Stretch',
    roadName: 'Demo Town Arterial (KM 0.0–0.9)',
    region: 'DEMO CORRIDOR',
    startLat: 11.0102,
    startLng: 76.9502,
    endLat: 11.0168,
    endLng: 76.9558,
    lengthKm: 0.9,
    laneCount: 2,
    postedSpeedKmh: 30,
    trafficVolumeAadt: 16200,
    verificationStatus: 'FIELD_VERIFIED',
    approvalStatus: 'APPROVED',
    satelliteReviewStatus: 'REVIEWED',
    satelliteImageryDate: '2025-11-14',
    streetViewDate: '2025-09-02',
    indicators: {
      sight_distance_deficit: 28,
      crash_density: 6.2,
      pedestrian_exposure: 95,
      junction_conflict_density: 4.5,
      geometry_curvature: 18,
      speed_differential: 16,
      lighting_deficit: 42,
      surface_distress: 55,
    },
    verifiedKeys: ['pedestrian_exposure', 'crash_density', 'lighting_deficit', 'surface_distress'],
    hazardCategory: 'High Pedestrian Activity Zone',
    severity: 'HIGH',
    description: 'Sample market corridor with roadside parking obstructing pedestrian sight lines.',
    precaution: 'Keep speed low and expect sudden pedestrian crossings.',
    observationDate: '2026-01-22',
  },
  {
    segmentCode: 'RS-06',
    name: 'Industrial Freight Turnout',
    roadName: 'Demo Freight Corridor (KM 6.0–7.8)',
    region: 'DEMO CORRIDOR',
    startLat: 11.0455,
    startLng: 76.9895,
    endLat: 11.0532,
    endLng: 77.0012,
    lengthKm: 1.8,
    laneCount: 4,
    postedSpeedKmh: 70,
    trafficVolumeAadt: 19800,
    verificationStatus: 'VERIFICATION_REQUIRED',
    approvalStatus: 'DRAFT',
    satelliteReviewStatus: 'REVIEWED',
    satelliteImageryDate: '2025-10-19',
    streetViewDate: '2025-04-12',
    indicators: {
      sight_distance_deficit: 42,
      crash_density: 5.0,
      pedestrian_exposure: 30,
      junction_conflict_density: 3.0,
      geometry_curvature: 25,
      speed_differential: 29,
      lighting_deficit: 68,
      surface_distress: 72,
    },
    verifiedKeys: ['surface_distress', 'lighting_deficit'],
    hazardCategory: 'Heavy Vehicle Merge Zone',
    severity: 'MEDIUM',
    description: 'Sample heavy commercial vehicle exit with speed differential vs through traffic.',
    precaution: 'Maintain safe following distance around heavy vehicles.',
    observationDate: '2025-10-29',
  },
  {
    segmentCode: 'RS-07',
    name: 'Suburban Rail Crossing Approach',
    roadName: 'Demo Connector Rd (KM 2.0–3.1)',
    region: 'DEMO CORRIDOR',
    startLat: 11.0041,
    startLng: 76.9425,
    endLat: 11.0102,
    endLng: 76.9502,
    lengthKm: 1.1,
    laneCount: 2,
    postedSpeedKmh: 40,
    trafficVolumeAadt: 12400,
    verificationStatus: 'FIELD_VERIFIED',
    approvalStatus: 'UNDER_REVIEW',
    satelliteReviewStatus: 'REVIEWED',
    satelliteImageryDate: '2025-11-14',
    streetViewDate: '2025-07-08',
    indicators: {
      sight_distance_deficit: 50,
      crash_density: 3.8,
      pedestrian_exposure: 52,
      junction_conflict_density: 2.0,
      geometry_curvature: 36,
      speed_differential: 18,
      lighting_deficit: 48,
      surface_distress: 60,
    },
    verifiedKeys: ['sight_distance_deficit', 'surface_distress'],
    hazardCategory: 'Level Crossing Approach',
    severity: 'MEDIUM',
    description: 'Sample sloped approach toward railway crossing with faded rumble strips.',
    precaution: 'Prepare to stop and avoid queuing across tracks.',
    observationDate: '2026-01-11',
  },
  {
    segmentCode: 'RS-08',
    name: 'Residential Avenue Straight',
    roadName: 'Demo East Avenue (KM 0.5–1.5)',
    region: 'DEMO CORRIDOR',
    startLat: 11.0195,
    startLng: 76.9742,
    endLat: 11.0241,
    endLng: 76.9825,
    lengthKm: 1.0,
    laneCount: 2,
    postedSpeedKmh: 40,
    trafficVolumeAadt: 6800,
    verificationStatus: 'FIELD_VERIFIED',
    approvalStatus: 'IMPLEMENTED',
    satelliteReviewStatus: 'REVIEWED',
    satelliteImageryDate: '2025-11-14',
    streetViewDate: '2025-09-02',
    indicators: {
      sight_distance_deficit: 12,
      crash_density: 1.0,
      pedestrian_exposure: 38,
      junction_conflict_density: 1.0,
      geometry_curvature: 10,
      speed_differential: 8,
      lighting_deficit: 18,
      surface_distress: 22,
    },
    verifiedKeys: ['sight_distance_deficit', 'crash_density', 'pedestrian_exposure', 'lighting_deficit'],
    hazardCategory: 'Standard Residential Section',
    severity: 'LOW',
    description: 'Sample residential stretch with completed traffic calming markings.',
    precaution: 'Maintain posted speed limit.',
    observationDate: '2026-02-02',
  },
  {
    segmentCode: 'RS-09',
    name: 'Highway Off-Ramp Divergence',
    roadName: 'Demo Expressway Loop (KM 8.0–9.3)',
    region: 'DEMO CORRIDOR',
    startLat: 11.0532,
    startLng: 77.0012,
    endLat: 11.0615,
    endLng: 77.0094,
    lengthKm: 1.3,
    laneCount: 4,
    postedSpeedKmh: 80,
    trafficVolumeAadt: 26500,
    verificationStatus: 'HISTORICAL_ONLY',
    approvalStatus: 'VERIFICATION_REQUIRED',
    satelliteReviewStatus: 'CONCERN_FLAGGED',
    satelliteImageryDate: '2025-05-11',
    streetViewDate: '2024-10-03',
    indicators: {
      sight_distance_deficit: 40,
      crash_density: null,
      pedestrian_exposure: 15,
      junction_conflict_density: 3.8,
      geometry_curvature: 62,
      speed_differential: 37,
      lighting_deficit: 74,
      surface_distress: null,
    },
    verifiedKeys: ['speed_differential'],
    hazardCategory: 'High-Speed Ramp Divergence',
    severity: 'HIGH',
    description: 'Sample expressway off-ramp lacking recent field inspection.',
    precaution: 'Signal early and decelerate on exit ramp.',
    observationDate: '2024-11-12',
  },
  {
    segmentCode: 'RS-10',
    name: 'Bus Bay & Crosswalk Cluster',
    roadName: 'Demo University Rd (KM 1.1–2.0)',
    region: 'DEMO CORRIDOR',
    startLat: 11.0082,
    startLng: 76.9688,
    endLat: 11.0145,
    endLng: 76.9742,
    lengthKm: 0.9,
    laneCount: 4,
    postedSpeedKmh: 50,
    trafficVolumeAadt: 17300,
    verificationStatus: 'FIELD_VERIFIED',
    approvalStatus: 'SUBMITTED',
    satelliteReviewStatus: 'REVIEWED',
    satelliteImageryDate: '2025-11-14',
    streetViewDate: '2025-09-02',
    indicators: {
      sight_distance_deficit: 30,
      crash_density: 3.2,
      pedestrian_exposure: 78,
      junction_conflict_density: 2.8,
      geometry_curvature: 14,
      speed_differential: 20,
      lighting_deficit: 34,
      surface_distress: 28,
    },
    verifiedKeys: ['pedestrian_exposure', 'crash_density', 'sight_distance_deficit'],
    hazardCategory: 'Pedestrian Crossing & Transit Stop',
    severity: 'MEDIUM',
    description: 'Sample university transit stop with peak pedestrian surges.',
    precaution: 'Yield to pedestrians crossing behind stopped buses.',
    observationDate: '2026-02-10',
  },
  {
    segmentCode: 'RS-11',
    name: 'Hillside Hairpin Approach',
    roadName: 'Demo Ridge Rd (KM 12.0–13.4)',
    region: 'DEMO CORRIDOR',
    startLat: 11.0615,
    startLng: 77.0094,
    endLat: 11.0708,
    endLng: 77.0155,
    lengthKm: 1.4,
    laneCount: 2,
    postedSpeedKmh: 40,
    trafficVolumeAadt: 5400,
    verificationStatus: 'UNASSESSED',
    approvalStatus: 'DRAFT',
    satelliteReviewStatus: 'PENDING',
    satelliteImageryDate: '2024-08-22',
    streetViewDate: '2023-05-14',
    indicators: {
      sight_distance_deficit: 72,
      crash_density: null,
      pedestrian_exposure: null,
      junction_conflict_density: 1.0,
      geometry_curvature: 92,
      speed_differential: null,
      lighting_deficit: 88,
      surface_distress: null,
    },
    verifiedKeys: [],
    hazardCategory: 'Blind Curve (Unassessed)',
    severity: 'MEDIUM',
    description: 'Sample hillside curve with incomplete evidence record.',
    precaution: 'Use low gear and stay alert; current road condition unconfirmed.',
    observationDate: '2024-08-22',
  },
  {
    segmentCode: 'RS-12',
    name: 'Median Opening U-Turn Gap',
    roadName: 'Demo Highway SH-A (KM 3.6–4.8)',
    region: 'DEMO CORRIDOR',
    startLat: 11.0241,
    startLng: 76.9825,
    endLat: 11.0312,
    endLng: 76.9921,
    lengthKm: 1.2,
    laneCount: 4,
    postedSpeedKmh: 60,
    trafficVolumeAadt: 22100,
    verificationStatus: 'FIELD_VERIFIED',
    approvalStatus: 'APPROVED',
    satelliteReviewStatus: 'REVIEWED',
    satelliteImageryDate: '2025-11-14',
    streetViewDate: '2025-09-02',
    indicators: {
      sight_distance_deficit: 36,
      crash_density: 7.4,
      pedestrian_exposure: 50,
      junction_conflict_density: 4.8,
      geometry_curvature: 16,
      speed_differential: 26,
      lighting_deficit: 46,
      surface_distress: 38,
    },
    verifiedKeys: ['crash_density', 'junction_conflict_density', 'speed_differential'],
    hazardCategory: 'Median U-Turn Conflict',
    severity: 'HIGH',
    description: 'Sample informal median gap creating unexpected U-turn conflicts.',
    precaution: 'Watch right lane closely for turning vehicles.',
    observationDate: '2026-03-01',
  },
  {
    segmentCode: 'RS-13',
    name: 'Park Perimeter Cycle Lane',
    roadName: 'Demo Greenbelt Rd (KM 0.2–1.2)',
    region: 'DEMO CORRIDOR',
    startLat: 11.0015,
    startLng: 76.9585,
    endLat: 11.0082,
    endLng: 76.9688,
    lengthKm: 1.0,
    laneCount: 2,
    postedSpeedKmh: 35,
    trafficVolumeAadt: 7200,
    verificationStatus: 'FIELD_VERIFIED',
    approvalStatus: 'IMPLEMENTED',
    satelliteReviewStatus: 'REVIEWED',
    satelliteImageryDate: '2025-11-14',
    streetViewDate: '2025-09-02',
    indicators: {
      sight_distance_deficit: 14,
      crash_density: 0.8,
      pedestrian_exposure: 44,
      junction_conflict_density: 1.2,
      geometry_curvature: 12,
      speed_differential: 10,
      lighting_deficit: 15,
      surface_distress: 18,
    },
    verifiedKeys: ['sight_distance_deficit', 'crash_density', 'lighting_deficit', 'surface_distress'],
    hazardCategory: 'Cycle & Pedestrian Edge',
    severity: 'LOW',
    description: 'Sample low-speed greenbelt road with refreshed pavement markings.',
    precaution: 'Leave safe clearance when overtaking cyclists.',
    observationDate: '2026-02-20',
  },
  {
    segmentCode: 'RS-14',
    name: 'Flood-Prone Underpass Dip',
    roadName: 'Demo North Underpass (KM 5.1–5.9)',
    region: 'DEMO CORRIDOR',
    startLat: 11.0365,
    startLng: 76.9522,
    endLat: 11.0432,
    endLng: 76.9589,
    lengthKm: 0.8,
    laneCount: 2,
    postedSpeedKmh: 40,
    trafficVolumeAadt: 15800,
    verificationStatus: 'VERIFICATION_REQUIRED',
    approvalStatus: 'SUBMITTED',
    satelliteReviewStatus: 'REVIEWED',
    satelliteImageryDate: '2025-10-08',
    streetViewDate: '2025-06-15',
    indicators: {
      sight_distance_deficit: 38,
      crash_density: 2.9,
      pedestrian_exposure: 36,
      junction_conflict_density: 1.8,
      geometry_curvature: 28,
      speed_differential: 22,
      lighting_deficit: 80,
      surface_distress: 76,
    },
    verifiedKeys: ['lighting_deficit', 'surface_distress'],
    hazardCategory: 'Drainage & Underpass Visibility',
    severity: 'MEDIUM',
    description: 'Sample low-lying underpass prone to lighting outages and surface water.',
    precaution: 'Avoid entering flooded underpass; reduce speed for reduced visibility.',
    observationDate: '2025-11-28',
  },
  {
    segmentCode: 'RS-15',
    name: 'Unassessed Rural Link Road',
    roadName: 'Demo Outer Link (KM 14.0–15.6)',
    region: 'DEMO CORRIDOR',
    startLat: 11.0485,
    startLng: 76.9412,
    endLat: 11.0578,
    endLng: 76.9478,
    lengthKm: 1.6,
    laneCount: 2,
    postedSpeedKmh: 50,
    trafficVolumeAadt: 3100,
    verificationStatus: 'UNASSESSED',
    approvalStatus: 'DRAFT',
    satelliteReviewStatus: 'PENDING',
    satelliteImageryDate: null as unknown as string,
    streetViewDate: null as unknown as string,
    indicators: {
      sight_distance_deficit: null,
      crash_density: null,
      pedestrian_exposure: 20,
      junction_conflict_density: null,
      geometry_curvature: null,
      speed_differential: null,
      lighting_deficit: null,
      surface_distress: null,
    },
    verifiedKeys: [],
    hazardCategory: 'Unassessed Corridor',
    severity: 'LOW',
    description: 'Sample unassessed link demonstrating insufficient-evidence policy.',
    precaution: 'Road safety information unavailable — stay alert.',
    observationDate: '2025-01-10',
  },
];

// Intervention catalogue citing general IRC standard numbers only — clauses must be verified against latest official IRC editions prior to tender!
const INTERVENTION_CATALOGUE = [
  {
    code: 'INT-SIG-01',
    name: 'Retroreflective Warning & Regulatory Signage',
    category: 'Signage',
    description: 'High-intensity micro-prismatic road signs for school zones, curves, and junctions.',
    ircReference: 'IRC:67 (Verify applicable edition and clause before tender)',
    referenceVerified: false,
    unit: 'nos',
    defaultUnitRateInr: 6800,
    rateSource: 'Unverified planning estimate (replace with state SOR)',
    isEstimateUnverified: true,
    estimatedRiskReductionPct: 14,
    approvalStatus: 'APPROVED',
  },
  {
    code: 'INT-MRK-01',
    name: 'Thermoplastic Road Markings & Zebra Crossings',
    category: 'Road Markings',
    description: 'Centerline, edge line, stop line, and high-visibility pedestrian crossing markings.',
    ircReference: 'IRC:35 (Verify applicable edition and clause before tender)',
    referenceVerified: false,
    unit: 'sq.m',
    defaultUnitRateInr: 620,
    rateSource: 'Unverified planning estimate (replace with state SOR)',
    isEstimateUnverified: true,
    estimatedRiskReductionPct: 16,
    approvalStatus: 'APPROVED',
  },
  {
    code: 'INT-SPD-01',
    name: 'Rumble Strips & Speed Calming Tables',
    category: 'Speed Management',
    description: 'Transverse bar markings / raised pedestrian tables near schools and junctions.',
    ircReference: 'IRC:99 (Verify applicable edition and clause before tender)',
    referenceVerified: false,
    unit: 'set',
    defaultUnitRateInr: 42000,
    rateSource: 'Unverified planning estimate (replace with state SOR)',
    isEstimateUnverified: true,
    estimatedRiskReductionPct: 24,
    approvalStatus: 'APPROVED',
  },
  {
    code: 'INT-PED-01',
    name: 'Signalized Pedestrian Crossing with Refuge Island',
    category: 'Pedestrian Crossing',
    description: 'Pedestrian-actuated signal phase with raised refuge island and tactile paving.',
    ircReference: 'IRC:103 (Verify applicable edition and clause before tender)',
    referenceVerified: false,
    unit: 'unit',
    defaultUnitRateInr: 285000,
    rateSource: 'Unverified planning estimate (replace with quotation)',
    isEstimateUnverified: true,
    estimatedRiskReductionPct: 28,
    approvalStatus: 'UNDER_REVIEW',
  },
  {
    code: 'INT-JCT-01',
    name: 'Junction Channelization & Median Closure',
    category: 'Junction Improvement',
    description: 'Geometric splitter islands, turning pockets, and controlled median gap closure.',
    ircReference: 'IRC:SP:84 / IRC:SP:88 (Verify edition and clause for road class)',
    referenceVerified: false,
    unit: 'junction',
    defaultUnitRateInr: 490000,
    rateSource: 'Unverified planning estimate (replace with detailed DPR)',
    isEstimateUnverified: true,
    estimatedRiskReductionPct: 32,
    approvalStatus: 'APPROVED',
  },
  {
    code: 'INT-LGT-01',
    name: 'LED Corridor & Junction Street Lighting',
    category: 'Lighting',
    description: 'High-efficiency LED luminaires focused on junctions, crosswalks, and curves.',
    ircReference: 'IRC:SP:84 (Verify lighting lux standards for road category)',
    referenceVerified: false,
    unit: 'pole',
    defaultUnitRateInr: 34500,
    rateSource: 'Unverified planning estimate (replace with electrical SOR)',
    isEstimateUnverified: true,
    estimatedRiskReductionPct: 20,
    approvalStatus: 'APPROVED',
  },
  {
    code: 'INT-BAR-01',
    name: 'W-Beam Metal Crash Barrier & Delineators',
    category: 'Barriers',
    description: 'Roadside containment barrier on sharp bridge approaches and embankment drop-offs.',
    ircReference: 'IRC:119 (Verify containment level and edition before tender)',
    referenceVerified: false,
    unit: 'm',
    defaultUnitRateInr: 3400,
    rateSource: 'Unverified planning estimate (replace with state SOR)',
    isEstimateUnverified: true,
    estimatedRiskReductionPct: 26,
    approvalStatus: 'APPROVED',
  },
  {
    code: 'INT-VIS-01',
    name: 'Sight-Distance Vegetation Clearing & Convex Mirrors',
    category: 'Visibility',
    description: 'Removal of visual obstructions inside sight triangles and corner delineators.',
    ircReference: 'IRC:SP:88 (Verify sight triangle audit procedure)',
    referenceVerified: false,
    unit: 'site',
    defaultUnitRateInr: 18500,
    rateSource: 'Unverified planning estimate (replace with maintenance SOR)',
    isEstimateUnverified: true,
    estimatedRiskReductionPct: 12,
    approvalStatus: 'APPROVED',
  },
];

let seedCompleted = false;

export async function ensureDemoDataSeeded(): Promise<void> {
  if (seedCompleted) return;
  try {
    const existingConfig = await db
      .select({ key: systemConfig.key })
      .from(systemConfig)
      .where(eq(systemConfig.key, 'demo_seed_v1'))
      .limit(1);

    if (existingConfig[0]) {
      seedCompleted = true;
      return;
    }

    // Seed system defaults
    await db
      .insert(systemConfig)
      .values([
        {
          key: 'default_available_budget_inr',
          valueJson: { amountInr: 2500000, currency: 'INR', label: 'Annual Demo Safety Budget' },
        },
        {
          key: 'guardian_retention_policy',
          valueJson: { staleAfterSeconds: 12, historyRetention: 'NONE_STORED' },
        },
      ])
      .onConflictDoNothing();

    // Seed intervention catalogue
    const interventionIdMap = new Map<string, number>();
    for (const item of INTERVENTION_CATALOGUE) {
      const inserted = await db
        .insert(interventions)
        .values(item)
        .onConflictDoNothing({ target: interventions.code })
        .returning({ id: interventions.id, code: interventions.code });
      if (inserted[0]) {
        interventionIdMap.set(inserted[0].code, inserted[0].id);
      } else {
        const fetched = await db
          .select({ id: interventions.id })
          .from(interventions)
          .where(eq(interventions.code, item.code))
          .limit(1);
        if (fetched[0]) interventionIdMap.set(item.code, fetched[0].id);
      }
    }

    // Seed DEMO segments RS-01 to RS-15
    for (const seg of DEMO_SEGMENTS) {
      const existingSeg = await db
        .select({ id: roadSegments.id })
        .from(roadSegments)
        .where(eq(roadSegments.segmentCode, seg.segmentCode))
        .limit(1);
      if (existingSeg[0]) continue;

      const [createdSeg] = await db
        .insert(roadSegments)
        .values({
          segmentCode: seg.segmentCode,
          name: seg.name,
          roadName: seg.roadName,
          region: seg.region,
          dataMode: 'DEMO',
          startLat: seg.startLat,
          startLng: seg.startLng,
          endLat: seg.endLat,
          endLng: seg.endLng,
          lengthKm: seg.lengthKm,
          laneCount: seg.laneCount,
          postedSpeedKmh: seg.postedSpeedKmh,
          trafficVolumeAadt: seg.trafficVolumeAadt,
          verificationStatus: seg.verificationStatus,
          approvalStatus: seg.approvalStatus,
          satelliteReviewStatus: seg.satelliteReviewStatus,
          satelliteImageryDate: seg.satelliteImageryDate || null,
          satelliteNotes:
            seg.satelliteReviewStatus === 'REVIEWED'
              ? 'Demo satellite context reviewed for road alignment; field verification required for defects.'
              : null,
          streetViewDate: seg.streetViewDate || null,
        })
        .returning({ id: roadSegments.id });

      const indInputs = DEFAULT_INDICATOR_SPECS.map((spec) => {
        const rawValue = seg.indicators[spec.indicatorKey] ?? null;
        const isVerified = seg.verifiedKeys.includes(spec.indicatorKey) && rawValue !== null;
        return {
          indicatorKey: spec.indicatorKey,
          indicatorName: spec.indicatorName,
          rawValue,
          unit: spec.unit,
          thresholdValue: spec.thresholdValue,
          weight: spec.weight,
          dataSource: rawValue === null ? 'Missing / Not Reported' : isVerified ? 'Demo Field Inspection' : 'Demo Historical Record',
          isVerified,
          observedAt: rawValue === null ? null : seg.observationDate,
        };
      });

      await db.insert(riskIndicators).values(
        indInputs.map((i) => ({
          segmentId: createdSeg.id,
          indicatorKey: i.indicatorKey,
          indicatorName: i.indicatorName,
          rawValue: i.rawValue,
          unit: i.unit,
          thresholdValue: i.thresholdValue,
          weight: i.weight,
          normalizedScore: normalizeIndicatorValue(i.indicatorKey, i.rawValue),
          dataSource: i.dataSource,
          isVerified: i.isVerified,
          observedAt: i.observedAt,
        })),
      );

      const midLat = (seg.startLat + seg.endLat) / 2;
      const midLng = (seg.startLng + seg.endLng) / 2;

      const [firstObs] = await db
        .insert(evidenceObservations)
        .values({
          segmentId: createdSeg.id,
          dataMode: 'DEMO',
          evidenceLevel: seg.verificationStatus === 'FIELD_VERIFIED' ? 1 : seg.verificationStatus === 'HISTORICAL_ONLY' ? 3 : 5,
          hazardCategory: seg.hazardCategory,
          severity: seg.severity,
          description: seg.description,
          recommendedPrecaution: seg.precaution,
          lat: midLat,
          lng: midLng,
          dataSource: seg.verificationStatus === 'FIELD_VERIFIED' ? 'Demo Field Audit' : 'Demo Historical Archive',
          observationDate: seg.observationDate,
          verificationStatus: seg.verificationStatus === 'FIELD_VERIFIED' ? 'VERIFIED' : 'HISTORICAL',
          verifierName: seg.verificationStatus === 'FIELD_VERIFIED' ? 'Sample Engineer (DEMO)' : null,
        })
        .returning({ id: evidenceObservations.id });

      let hasConflict = false;
      if (seg.addConflict && firstObs) {
        hasConflict = true;
        await db.insert(evidenceObservations).values({
          segmentId: createdSeg.id,
          dataMode: 'DEMO',
          evidenceLevel: 3,
          hazardCategory: 'Conflicting Speed Sign Observation',
          severity: 'MEDIUM',
          description:
            'Newer sample observation reported faded school zone sign, conflicting with earlier record stating sign was newly installed.',
          recommendedPrecaution: 'Field re-verification required before closing discrepancy.',
          lat: midLat + 0.0004,
          lng: midLng - 0.0003,
          dataSource: 'Demo Subsequent Observation',
          observationDate: '2026-03-09',
          verificationStatus: 'CONFLICT_FLAGGED',
          conflictsWithId: firstObs.id,
          verifierName: 'Pending Field Audit',
        });
      }

      const assessment = evaluateSegmentRisk(indInputs, seg.trafficVolumeAadt, seg.verificationStatus, hasConflict);
      await db.insert(riskAssessments).values({
        segmentId: createdSeg.id,
        calculationVersion: assessment.calculationVersion,
        riskScore: assessment.riskScore,
        riskCategory: assessment.riskCategory,
        evidenceConfidence: assessment.evidenceConfidence,
        confidenceLabel: assessment.confidenceLabel,
        priorityIndex: assessment.priorityIndex,
        missingIndicatorsJson: assessment.missingIndicators,
        formulaBreakdownJson: assessment.breakdown,
        hiddenRiskFlag: assessment.hiddenRiskFlag,
      });

      // Seed representative BOQ items on top priority demo segments
      const boqPlan: Array<{ segCode: string; intCode: string; qty: number; note: string }> = [
        { segCode: 'RS-01', intCode: 'INT-SPD-01', qty: 2, note: 'School zone approach speed calming (DEMO estimate).' },
        { segCode: 'RS-01', intCode: 'INT-SIG-01', qty: 8, note: 'School warning & crest chevron signs (DEMO estimate).' },
        { segCode: 'RS-02', intCode: 'INT-JCT-01', qty: 1, note: 'Junction channelization island (DEMO estimate).' },
        { segCode: 'RS-02', intCode: 'INT-LGT-01', qty: 6, note: 'Junction high-lux LED poles (DEMO estimate).' },
        { segCode: 'RS-04', intCode: 'INT-BAR-01', qty: 140, note: 'Bridge approach W-beam barrier (DEMO estimate).' },
        { segCode: 'RS-05', intCode: 'INT-PED-01', qty: 1, note: 'Market crosswalk signalized refuge (DEMO estimate).' },
        { segCode: 'RS-05', intCode: 'INT-MRK-01', qty: 120, note: 'Thermoplastic zebra & lane markings (DEMO estimate).' },
        { segCode: 'RS-12', intCode: 'INT-JCT-01', qty: 1, note: 'Median gap regularization (DEMO estimate).' },
      ];

      for (const bp of boqPlan.filter((p) => p.segCode === seg.segmentCode)) {
        const intId = interventionIdMap.get(bp.intCode);
        const intMeta = INTERVENTION_CATALOGUE.find((c) => c.code === bp.intCode);
        if (!intId || !intMeta) continue;
        await db.insert(boqItems).values({
          segmentId: createdSeg.id,
          interventionId: intId,
          quantity: bp.qty,
          unit: intMeta.unit,
          unitRateInr: intMeta.defaultUnitRateInr,
          totalAmountInr: bp.qty * intMeta.defaultUnitRateInr,
          rateSource: intMeta.rateSource,
          estimateStatus: 'UNVERIFIED_ESTIMATE',
          selectedForBudget: bp.segCode !== 'RS-12',
          engineerNotes: bp.note,
          approvalStatus: seg.approvalStatus === 'APPROVED' ? 'APPROVED' : 'DRAFT',
        });
      }
    }

    await db
      .insert(systemConfig)
      .values({
        key: 'demo_seed_v1',
        valueJson: { seededAt: new Date().toISOString(), segmentCount: DEMO_SEGMENTS.length },
      })
      .onConflictDoNothing();

    seedCompleted = true;
  } catch (err) {
    console.error('Demo seed failed:', err);
  }
}
