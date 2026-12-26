export type UserRole = 'DRIVER' | 'ENGINEER' | 'SUPER_ADMIN';
export type DataMode = 'LIVE' | 'DEMO';

export interface UserProfile {
  id: number;
  uid: string;
  username: string | null;
  email: string;
  displayName: string;
  role: UserRole;
  isActive?: boolean;
  createdAt?: string;
  lastLoginAt?: string | null;
}

export interface DriverHazard {
  title: string;
  severity: 'HIGH' | 'MEDIUM' | 'LOW' | 'INFO';
  reason: string;
  precaution: string;
  lat: number;
  lng: number;
  distanceMeters: number | null;
  source: string;
  observationDate: string;
  verificationLabel: string;
  historicalBanner: string | null;
  roadName: string;
  segmentLabel: string;
  streetViewDate: string | null;
  isDemoData: boolean;
}

export interface DriverNotification {
  id: number;
  dataMode: DataMode;
  alertType: string;
  severity: 'HIGH' | 'MEDIUM' | 'LOW' | 'INFO';
  title: string;
  message: string;
  sourceLabel: string;
  isRead: boolean;
  createdAt: string;
}

export type TurnIntention = 'STRAIGHT' | 'LEFT' | 'RIGHT' | 'U_TURN' | 'UNKNOWN';
export type GuardianUrgency = 'CRITICAL' | 'HIGH' | 'CAUTION' | 'INFO';
export type GuardianScenario =
  | 'KNOWN_TURN_CONFLICT'
  | 'UNKNOWN_MANOEUVRE'
  | 'APPROACHING_DIRECTIONAL'
  | 'HEAD_ON_CONFLICT'
  | 'MERGE_CONFLICT'
  | 'SUDDEN_DECEL'
  | 'INTENTION_DEVIATION';
export type GuardianDirection = 'LEFT' | 'RIGHT' | 'AHEAD' | 'OPPOSITE' | 'BEHIND' | 'INTERSECTION';
export type GuardianIntentionStatus =
  | 'PLANNED_ROUTE'
  | 'CONFIRMED_MOVEMENT'
  | 'DEVIATING'
  | 'UNKNOWN';

export interface GuardianWarning {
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

export type TrafficDensityLevel = 'LOW' | 'MODERATE' | 'HEAVY' | 'CONGESTED' | 'UNKNOWN';

export interface TrafficDensitySummary {
  level: TrafficDensityLevel;
  label: string;
  message: string;
  source: 'GUARDIAN_OBSERVATIONS' | 'INSUFFICIENT_DATA';
  participantCountNearJunction: number;
  slowMovingCount: number;
  mergingCount: number;
  queueDetected: boolean;
  disclaimer: string;
}

export interface GpsSnapshot {
  lat: number;
  lng: number;
  speedMps: number | null;
  headingDeg: number | null;
  accuracyMeters: number;
  timestampMs: number;
}

export interface RouteStepSummary {
  instruction: string;
  distanceMeters: number;
  maneuver?: string;
}

export interface RouteOptionSummary {
  id: string;
  label: string;
  distanceMeters: number;
  durationMillis: number;
  steps: RouteStepSummary[];
  path: Array<{ lat: number; lng: number }>;
  rawRoute?: google.maps.routes.Route;
}

export interface IndicatorRecord {
  id: number;
  segmentId: number;
  indicatorKey: string;
  indicatorName: string;
  rawValue: number | null;
  unit: string;
  thresholdValue: number;
  weight: number;
  normalizedScore: number | null;
  dataSource: string;
  isVerified: boolean;
  observedAt: string | null;
}

export interface RiskAssessmentRecord {
  id: number;
  segmentId: number;
  calculationVersion: string;
  riskScore: number;
  riskCategory: 'HIGH' | 'MEDIUM' | 'LOW' | 'UNASSESSED';
  evidenceConfidence: number;
  confidenceLabel: 'HIGH' | 'MODERATE' | 'LOW' | 'INSUFFICIENT';
  priorityIndex: number;
  missingIndicatorsJson: string[];
  formulaBreakdownJson: Array<{
    indicatorKey: string;
    indicatorName: string;
    rawValue: number | null;
    unit: string;
    thresholdValue: number;
    weight: number;
    normalizedScore: number | null;
    weightedContribution: number | null;
    dataSource: string;
    isVerified: boolean;
    observedAt: string | null;
    status: 'EVALUATED' | 'MISSING';
  }>;
  hiddenRiskFlag: boolean;
  assessedAt: string;
}

export interface RoadSegmentRecord {
  id: number;
  segmentCode: string;
  name: string;
  roadName: string;
  region: string;
  dataMode: DataMode;
  startLat: number;
  startLng: number;
  endLat: number;
  endLng: number;
  lengthKm: number;
  laneCount: number;
  postedSpeedKmh: number | null;
  trafficVolumeAadt: number | null;
  verificationStatus: string;
  approvalStatus: string;
  satelliteReviewStatus: string;
  satelliteImageryDate: string | null;
  satelliteNotes: string | null;
  streetViewDate: string | null;
  latestAssessment?: RiskAssessmentRecord | null;
  conflictCount?: number;
}

export interface EvidenceRecord {
  id: number;
  segmentId: number;
  dataMode: DataMode;
  evidenceLevel: number;
  hazardCategory: string;
  severity: 'HIGH' | 'MEDIUM' | 'LOW' | 'INFO';
  description: string;
  recommendedPrecaution: string;
  lat: number;
  lng: number;
  dataSource: string;
  observationDate: string;
  verificationStatus: string;
  photoDataUrl: string | null;
  conflictsWithId: number | null;
  verifierName: string | null;
  createdAt: string;
}

export interface InterventionRecord {
  id: number;
  code: string;
  name: string;
  category: string;
  description: string;
  ircReference: string;
  referenceVerified: boolean;
  unit: string;
  defaultUnitRateInr: number;
  rateSource: string;
  isEstimateUnverified: boolean;
  estimatedRiskReductionPct: number;
  approvalStatus: string;
}

export interface BoqItemRecord {
  id: number;
  segmentId: number;
  segmentCode: string;
  segmentName: string;
  interventionId: number;
  interventionCode: string;
  interventionName: string;
  interventionCategory: string;
  ircReference: string;
  quantity: number;
  unit: string;
  unitRateInr: number;
  totalAmountInr: number;
  rateSource: string;
  estimateStatus: 'OFFICIAL_SOR' | 'QUOTATION' | 'UNVERIFIED_ESTIMATE';
  selectedForBudget: boolean;
  engineerNotes: string | null;
  approvalStatus: string;
}

export interface ApprovalActionRecord {
  id: number;
  entityType: string;
  entityId: number;
  fromStatus: string | null;
  toStatus: string;
  comment: string | null;
  actorName: string;
  actorRole: string;
  createdAt: string;
}

export interface AuditLogRecord {
  id: number;
  actorLabel: string;
  actorRole: string;
  action: string;
  resource: string;
  detailsJson: Record<string, unknown> | null;
  createdAt: string;
}
