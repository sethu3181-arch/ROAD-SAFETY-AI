import {
  boolean,
  doublePrecision,
  integer,
  jsonb,
  pgTable,
  serial,
  text,
  timestamp,
} from 'drizzle-orm/pg-core';

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  username: text('username').unique(),
  email: text('email').notNull().unique(),
  displayName: text('display_name').notNull(),
  passwordHash: text('password_hash'),
  role: text('role').notNull().default('DRIVER'), // DRIVER | ENGINEER | SUPER_ADMIN
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
  lastLoginAt: timestamp('last_login_at'),
});

export const authSessions = pgTable('auth_sessions', {
  id: serial('id').primaryKey(),
  tokenHash: text('token_hash').notNull().unique(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  expiresAt: timestamp('expires_at').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const systemConfig = pgTable('system_config', {
  id: serial('id').primaryKey(),
  key: text('key').notNull().unique(),
  valueJson: jsonb('value_json').notNull(),
  updatedBy: integer('updated_by').references(() => users.id, { onDelete: 'set null' }),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const roadSegments = pgTable('road_segments', {
  id: serial('id').primaryKey(),
  segmentCode: text('segment_code').notNull().unique(),
  name: text('name').notNull(),
  roadName: text('road_name').notNull(),
  region: text('region').notNull(),
  dataMode: text('data_mode').notNull().default('DEMO'), // DEMO | LIVE
  startLat: doublePrecision('start_lat').notNull(),
  startLng: doublePrecision('start_lng').notNull(),
  endLat: doublePrecision('end_lat').notNull(),
  endLng: doublePrecision('end_lng').notNull(),
  lengthKm: doublePrecision('length_km').notNull(),
  laneCount: integer('lane_count').notNull().default(2),
  postedSpeedKmh: integer('posted_speed_kmh'),
  trafficVolumeAadt: integer('traffic_volume_aadt'),
  verificationStatus: text('verification_status').notNull().default('UNASSESSED'),
  approvalStatus: text('approval_status').notNull().default('DRAFT'),
  satelliteReviewStatus: text('satellite_review_status').notNull().default('PENDING'),
  satelliteImageryDate: text('satellite_imagery_date'),
  satelliteNotes: text('satellite_notes'),
  streetViewDate: text('street_view_date'),
  createdBy: integer('created_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const riskIndicators = pgTable('risk_indicators', {
  id: serial('id').primaryKey(),
  segmentId: integer('segment_id')
    .references(() => roadSegments.id, { onDelete: 'cascade' })
    .notNull(),
  indicatorKey: text('indicator_key').notNull(),
  indicatorName: text('indicator_name').notNull(),
  rawValue: doublePrecision('raw_value'),
  unit: text('unit').notNull(),
  thresholdValue: doublePrecision('threshold_value').notNull(),
  weight: doublePrecision('weight').notNull(),
  normalizedScore: doublePrecision('normalized_score'),
  dataSource: text('data_source').notNull(),
  isVerified: boolean('is_verified').notNull().default(false),
  observedAt: text('observed_at'),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const riskAssessments = pgTable('risk_assessments', {
  id: serial('id').primaryKey(),
  segmentId: integer('segment_id')
    .references(() => roadSegments.id, { onDelete: 'cascade' })
    .notNull(),
  calculationVersion: text('calculation_version').notNull(),
  riskScore: doublePrecision('risk_score').notNull(),
  riskCategory: text('risk_category').notNull(), // HIGH | MEDIUM | LOW | UNASSESSED
  evidenceConfidence: doublePrecision('evidence_confidence').notNull(),
  confidenceLabel: text('confidence_label').notNull(), // HIGH | MODERATE | LOW | INSUFFICIENT
  priorityIndex: doublePrecision('priority_index').notNull(),
  missingIndicatorsJson: jsonb('missing_indicators_json').notNull(),
  formulaBreakdownJson: jsonb('formula_breakdown_json').notNull(),
  hiddenRiskFlag: boolean('hidden_risk_flag').notNull().default(false),
  assessedBy: integer('assessed_by').references(() => users.id, { onDelete: 'set null' }),
  assessedAt: timestamp('assessed_at').defaultNow().notNull(),
});

export const evidenceObservations = pgTable('evidence_observations', {
  id: serial('id').primaryKey(),
  segmentId: integer('segment_id')
    .references(() => roadSegments.id, { onDelete: 'cascade' })
    .notNull(),
  dataMode: text('data_mode').notNull().default('DEMO'),
  evidenceLevel: integer('evidence_level').notNull().default(3),
  hazardCategory: text('hazard_category').notNull(),
  severity: text('severity').notNull().default('MEDIUM'),
  description: text('description').notNull(),
  recommendedPrecaution: text('recommended_precaution').notNull(),
  lat: doublePrecision('lat').notNull(),
  lng: doublePrecision('lng').notNull(),
  dataSource: text('data_source').notNull(),
  observationDate: text('observation_date').notNull(),
  verificationStatus: text('verification_status').notNull().default('UNVERIFIED'),
  photoDataUrl: text('photo_data_url'),
  conflictsWithId: integer('conflicts_with_id'),
  submittedBy: integer('submitted_by').references(() => users.id, { onDelete: 'set null' }),
  verifierName: text('verifier_name'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const interventions = pgTable('interventions', {
  id: serial('id').primaryKey(),
  code: text('code').notNull().unique(),
  name: text('name').notNull(),
  category: text('category').notNull(),
  description: text('description').notNull(),
  ircReference: text('irc_reference').notNull(),
  referenceVerified: boolean('reference_verified').notNull().default(false),
  unit: text('unit').notNull(),
  defaultUnitRateInr: doublePrecision('default_unit_rate_inr').notNull(),
  rateSource: text('rate_source').notNull(),
  isEstimateUnverified: boolean('is_estimate_unverified').notNull().default(true),
  estimatedRiskReductionPct: doublePrecision('estimated_risk_reduction_pct').notNull(),
  approvalStatus: text('approval_status').notNull().default('DRAFT'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const boqItems = pgTable('boq_items', {
  id: serial('id').primaryKey(),
  segmentId: integer('segment_id')
    .references(() => roadSegments.id, { onDelete: 'cascade' })
    .notNull(),
  interventionId: integer('intervention_id')
    .references(() => interventions.id, { onDelete: 'restrict' })
    .notNull(),
  quantity: doublePrecision('quantity').notNull(),
  unit: text('unit').notNull(),
  unitRateInr: doublePrecision('unit_rate_inr').notNull(),
  totalAmountInr: doublePrecision('total_amount_inr').notNull(),
  rateSource: text('rate_source').notNull(),
  estimateStatus: text('estimate_status').notNull().default('UNVERIFIED_ESTIMATE'),
  selectedForBudget: boolean('selected_for_budget').notNull().default(true),
  engineerNotes: text('engineer_notes'),
  approvalStatus: text('approval_status').notNull().default('DRAFT'),
  createdBy: integer('created_by').references(() => users.id, { onDelete: 'set null' }),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const approvalActions = pgTable('approval_actions', {
  id: serial('id').primaryKey(),
  entityType: text('entity_type').notNull(),
  entityId: integer('entity_id').notNull(),
  fromStatus: text('from_status'),
  toStatus: text('to_status').notNull(),
  comment: text('comment'),
  actorId: integer('actor_id').references(() => users.id, { onDelete: 'set null' }),
  actorName: text('actor_name').notNull(),
  actorRole: text('actor_role').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const driverAlerts = pgTable('driver_alerts', {
  id: serial('id').primaryKey(),
  userId: integer('user_id').references(() => users.id, { onDelete: 'cascade' }),
  dataMode: text('data_mode').notNull().default('LIVE'),
  alertType: text('alert_type').notNull(),
  severity: text('severity').notNull().default('INFO'),
  title: text('title').notNull(),
  message: text('message').notNull(),
  sourceLabel: text('source_label').notNull(),
  isRead: boolean('is_read').notNull().default(false),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const auditLogs = pgTable('audit_logs', {
  id: serial('id').primaryKey(),
  actorId: integer('actor_id').references(() => users.id, { onDelete: 'set null' }),
  actorLabel: text('actor_label').notNull(),
  actorRole: text('actor_role').notNull(),
  action: text('action').notNull(),
  resource: text('resource').notNull(),
  detailsJson: jsonb('details_json'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});
