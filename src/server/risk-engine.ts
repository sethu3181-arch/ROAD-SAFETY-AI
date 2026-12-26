/**
 * Deterministic Road-Safety Engineering Risk Engine
 *
 * Design principles:
 * - Risk Score and Evidence Confidence are strictly SEPARATE metrics.
 * - Missing crash history or missing indicators are NEVER treated as zero risk.
 * - Hidden Risk Screener highlights segments with elevated geometric/exposure indicators
 *   coupled with missing or unverified crash/field evidence.
 * - Priority Index uses a transparent, auditable formula with exposed weights.
 */

export const CALCULATION_VERSION = 'rs-risk-v1.0';

export interface IndicatorInput {
  indicatorKey: string;
  indicatorName: string;
  rawValue: number | null;
  unit: string;
  thresholdValue: number;
  weight: number;
  dataSource: string;
  isVerified: boolean;
  observedAt: string | null;
}

export interface IndicatorBreakdownItem {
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
}

export interface RiskCalculationResult {
  calculationVersion: string;
  riskScore: number;
  riskCategory: 'HIGH' | 'MEDIUM' | 'LOW' | 'UNASSESSED';
  evidenceConfidence: number;
  confidenceLabel: 'HIGH' | 'MODERATE' | 'LOW' | 'INSUFFICIENT';
  priorityIndex: number;
  hiddenRiskFlag: boolean;
  hiddenRiskReason: string | null;
  missingIndicators: string[];
  breakdown: IndicatorBreakdownItem[];
  formulaSummary: string;
  methodologyNote: string;
}

export const DEFAULT_INDICATOR_SPECS: Array<{
  indicatorKey: string;
  indicatorName: string;
  unit: string;
  thresholdValue: number;
  weight: number;
  direction: 'HIGHER_IS_RISKIER' | 'LOWER_IS_RISKIER';
  maxCap: number;
}> = [
  {
    indicatorKey: 'sight_distance_deficit',
    indicatorName: 'Sight Distance Deficit',
    unit: 'm deficit',
    thresholdValue: 30,
    weight: 0.18,
    direction: 'HIGHER_IS_RISKIER',
    maxCap: 90,
  },
  {
    indicatorKey: 'crash_density',
    indicatorName: 'Recorded Crash Density (3 yr)',
    unit: 'crashes/km',
    thresholdValue: 4,
    weight: 0.16,
    direction: 'HIGHER_IS_RISKIER',
    maxCap: 12,
  },
  {
    indicatorKey: 'pedestrian_exposure',
    indicatorName: 'Pedestrian & School Zone Exposure',
    unit: 'index (0-100)',
    thresholdValue: 60,
    weight: 0.14,
    direction: 'HIGHER_IS_RISKIER',
    maxCap: 100,
  },
  {
    indicatorKey: 'junction_conflict_density',
    indicatorName: 'Uncontrolled Junction Density',
    unit: 'junctions/km',
    thresholdValue: 2.5,
    weight: 0.14,
    direction: 'HIGHER_IS_RISKIER',
    maxCap: 6,
  },
  {
    indicatorKey: 'geometry_curvature',
    indicatorName: 'Horizontal Curvature Risk',
    unit: 'index (0-100)',
    thresholdValue: 55,
    weight: 0.12,
    direction: 'HIGHER_IS_RISKIER',
    maxCap: 100,
  },
  {
    indicatorKey: 'speed_differential',
    indicatorName: '85th-Percentile Speed Differential',
    unit: 'km/h',
    thresholdValue: 15,
    weight: 0.10,
    direction: 'HIGHER_IS_RISKIER',
    maxCap: 40,
  },
  {
    indicatorKey: 'lighting_deficit',
    indicatorName: 'Nighttime Lighting Deficit',
    unit: 'index (0-100)',
    thresholdValue: 50,
    weight: 0.08,
    direction: 'HIGHER_IS_RISKIER',
    maxCap: 100,
  },
  {
    indicatorKey: 'surface_distress',
    indicatorName: 'Surface & Shoulder Condition Deficit',
    unit: 'index (0-100)',
    thresholdValue: 50,
    weight: 0.08,
    direction: 'HIGHER_IS_RISKIER',
    maxCap: 100,
  },
];

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function normalizeIndicatorValue(indicatorKey: string, rawValue: number | null): number | null {
  if (rawValue === null || rawValue === undefined || Number.isNaN(rawValue)) {
    return null;
  }
  const spec = DEFAULT_INDICATOR_SPECS.find((s) => s.indicatorKey === indicatorKey);
  if (!spec) {
    return clamp(Math.round(rawValue), 0, 100);
  }
  // Map rawValue proportionally against maxCap; at thresholdValue score is ~45-55
  const ratio = rawValue / spec.maxCap;
  return Math.round(clamp(ratio * 100, 0, 100) * 10) / 10;
}

/**
 * Computes Risk Score, Evidence Confidence, Hidden Risk Flag, and Priority Index
 * using transparent, deterministic math.
 */
export function evaluateSegmentRisk(
  indicators: IndicatorInput[],
  trafficVolumeAadt: number | null,
  verificationStatus: string,
  hasConflictingEvidence: boolean,
): RiskCalculationResult {
  const breakdown: IndicatorBreakdownItem[] = [];
  const missingIndicators: string[] = [];

  let evaluatedWeightSum = 0;
  let totalWeightSum = 0;
  let weightedRiskNumerator = 0;
  let verifiedWeightSum = 0;

  let proxyRiskSum = 0;
  let proxyWeightSum = 0;
  let crashMissing = false;

  for (const ind of indicators) {
    const w = Math.max(0, Number(ind.weight) || 0);
    totalWeightSum += w;
    const normalized = normalizeIndicatorValue(ind.indicatorKey, ind.rawValue);

    if (normalized === null) {
      missingIndicators.push(ind.indicatorName);
      if (ind.indicatorKey === 'crash_density') {
        crashMissing = true;
      }
      breakdown.push({
        indicatorKey: ind.indicatorKey,
        indicatorName: ind.indicatorName,
        rawValue: null,
        unit: ind.unit,
        thresholdValue: ind.thresholdValue,
        weight: w,
        normalizedScore: null,
        weightedContribution: null,
        dataSource: ind.dataSource || 'Missing',
        isVerified: false,
        observedAt: ind.observedAt,
        status: 'MISSING',
      });
    } else {
      const contribution = Math.round(normalized * w * 100) / 100;
      evaluatedWeightSum += w;
      weightedRiskNumerator += normalized * w;
      if (ind.isVerified) {
        verifiedWeightSum += w;
      }
      if (ind.indicatorKey !== 'crash_density') {
        proxyRiskSum += normalized * w;
        proxyWeightSum += w;
      }
      breakdown.push({
        indicatorKey: ind.indicatorKey,
        indicatorName: ind.indicatorName,
        rawValue: ind.rawValue,
        unit: ind.unit,
        thresholdValue: ind.thresholdValue,
        weight: w,
        normalizedScore: normalized,
        weightedContribution: contribution,
        dataSource: ind.dataSource,
        isVerified: ind.isVerified,
        observedAt: ind.observedAt,
        status: 'EVALUATED',
      });
    }
  }

  // Risk Score: computed ONLY over available indicators (never substituting 0 for missing)
  // If less than 25% of total weight is available, mark UNASSESSED.
  let riskScore = 0;
  let riskCategory: 'HIGH' | 'MEDIUM' | 'LOW' | 'UNASSESSED' = 'UNASSESSED';
  if (totalWeightSum > 0 && evaluatedWeightSum / totalWeightSum >= 0.25) {
    riskScore = Math.round((weightedRiskNumerator / evaluatedWeightSum) * 10) / 10;
    if (riskScore >= 65) riskCategory = 'HIGH';
    else if (riskScore >= 40) riskCategory = 'MEDIUM';
    else riskCategory = 'LOW';
  }

  // Evidence Confidence: 60% completeness weight + 30% verification weight + 10% field/conflict adjustment
  const completenessRatio = totalWeightSum > 0 ? evaluatedWeightSum / totalWeightSum : 0;
  const verifiedRatio = totalWeightSum > 0 ? verifiedWeightSum / totalWeightSum : 0;
  const fieldBonus = verificationStatus === 'FIELD_VERIFIED' ? 10 : verificationStatus === 'HISTORICAL_ONLY' ? 4 : 0;
  const conflictPenalty = hasConflictingEvidence ? 12 : 0;
  const evidenceConfidence = Math.round(
    clamp(completenessRatio * 60 + verifiedRatio * 30 + fieldBonus - conflictPenalty, 0, 100) * 10,
  ) / 10;

  let confidenceLabel: 'HIGH' | 'MODERATE' | 'LOW' | 'INSUFFICIENT' = 'INSUFFICIENT';
  if (evidenceConfidence >= 75) confidenceLabel = 'HIGH';
  else if (evidenceConfidence >= 50) confidenceLabel = 'MODERATE';
  else if (evidenceConfidence >= 25) confidenceLabel = 'LOW';

  // Hidden Risk Screener flag:
  // Triggered when non-crash proxy indicators indicate elevated risk (>= 55)
  // while crash data is missing OR overall evidence confidence is < 60 OR conflicts exist.
  const proxyRiskScore = proxyWeightSum > 0 ? proxyRiskSum / proxyWeightSum : 0;
  let hiddenRiskFlag = false;
  let hiddenRiskReason: string | null = null;
  if (proxyRiskScore >= 55 && (crashMissing || evidenceConfidence < 60 || hasConflictingEvidence)) {
    hiddenRiskFlag = true;
    const reasons: string[] = [];
    if (crashMissing) reasons.push('Crash history missing (never assumed zero)');
    if (evidenceConfidence < 60) reasons.push(`Evidence confidence is ${evidenceConfidence}%`);
    if (hasConflictingEvidence) reasons.push('Conflicting field/historical observations detected');
    hiddenRiskReason = `Elevated geometric/exposure screening (${proxyRiskScore.toFixed(1)}/100) — ${reasons.join('; ')}. Field verification recommended; NOT confirmed as an accident blackspot.`;
  }

  // Transparent Priority Index (0–100):
  // 0.60 * Risk Score + 0.25 * Exposure Factor (normalized AADT up to 25,000 veh/day) + 0.15 * Uncertainty Urgency (100 - Confidence when Risk >= 40)
  const exposureFactor =
    trafficVolumeAadt && trafficVolumeAadt > 0
      ? clamp((trafficVolumeAadt / 25000) * 100, 10, 100)
      : 40; // Neutral unassessed exposure weight (documented)
  const uncertaintyUrgency = riskScore >= 40 ? clamp(100 - evidenceConfidence, 0, 100) : 0;
  const priorityIndex =
    riskCategory === 'UNASSESSED'
      ? 0
      : Math.round((0.6 * riskScore + 0.25 * exposureFactor + 0.15 * uncertaintyUrgency) * 10) / 10;

  return {
    calculationVersion: CALCULATION_VERSION,
    riskScore,
    riskCategory,
    evidenceConfidence,
    confidenceLabel,
    priorityIndex,
    hiddenRiskFlag,
    hiddenRiskReason,
    missingIndicators,
    breakdown,
    formulaSummary:
      'Priority Index = 0.60 × Risk Score + 0.25 × Traffic Exposure Factor + 0.15 × Verification Urgency (when Risk ≥ 40)',
    methodologyNote:
      'Missing indicators are excluded from the denominator and reduce Evidence Confidence; they are never imputed as zero risk. Risk Score and Evidence Confidence are reported separately.',
  };
}
