import { GoogleGenAI } from '@google/genai';
import { desc, eq } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  roadSegments,
  riskAssessments,
  evidenceObservations,
  interventions,
  boqItems,
} from '../db/schema.ts';
import type { AuthUser } from './auth.ts';

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env['GEMINI_API_KEY'];
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

export interface AssistantRequest {
  question: string;
  user: AuthUser;
  mode: 'LIVE' | 'DEMO';
  context?: {
    currentRoad?: string;
    activeAlerts?: Array<{ title: string; message: string; distanceMeters?: number; source?: string }>;
    routeSummary?: { distanceText?: string; etaText?: string; destination?: string } | null;
    guardianStatus?: { connected: boolean; consented: boolean; activeWarningCount: number };
    selectedSegmentCode?: string;
  };
}

export async function runRoadShieldAssistant(req: AssistantRequest): Promise<{
  answer: string;
  groundingNote: string;
  dataClassification: string[];
}> {
  const ai = getGeminiClient();
  if (!ai) {
    throw new Error('AI Assistant service is not configured. Please verify GEMINI_API_KEY in Secrets.');
  }

  const isEngineerOrAdmin = req.user.role === 'ENGINEER' || req.user.role === 'SUPER_ADMIN';
  let groundedFacts = '';
  const dataClassification: string[] = [];

  if (!isEngineerOrAdmin) {
    // Drivers receive strictly driver-safe context (no engineering weights, raw IDs, or admin configs)
    const activeHazards = await db
      .select({
        name: roadSegments.name,
        roadName: roadSegments.roadName,
        verificationStatus: roadSegments.verificationStatus,
        hazardCategory: evidenceObservations.hazardCategory,
        severity: evidenceObservations.severity,
        description: evidenceObservations.description,
        precaution: evidenceObservations.recommendedPrecaution,
        observationDate: evidenceObservations.observationDate,
      })
      .from(evidenceObservations)
      .innerJoin(roadSegments, eq(evidenceObservations.segmentId, roadSegments.id))
      .where(eq(evidenceObservations.dataMode, req.mode))
      .limit(12);

    dataClassification.push(
      req.mode === 'DEMO'
        ? 'DEMO MODE sample records (not live road conditions)'
        : 'LIVE MODE verified records',
    );
    groundedFacts = JSON.stringify(
      {
        mode: req.mode,
        userName: req.user.displayName,
        currentRoad: req.context?.currentRoad || 'Not reported',
        routeSummary: req.context?.routeSummary || null,
        guardianStatus: req.context?.guardianStatus || null,
        activeDriverAlerts: req.context?.activeAlerts || [],
        availableSafetyRecords: activeHazards,
      },
      null,
      2,
    );
  } else {
    // Engineers & Super Admins receive authorized engineering context
    const segRows = await db
      .select({
        code: roadSegments.segmentCode,
        name: roadSegments.name,
        region: roadSegments.region,
        dataMode: roadSegments.dataMode,
        verificationStatus: roadSegments.verificationStatus,
        approvalStatus: roadSegments.approvalStatus,
        satelliteReviewStatus: roadSegments.satelliteReviewStatus,
      })
      .from(roadSegments)
      .where(eq(roadSegments.dataMode, req.mode))
      .limit(20);

    const assessments = await db
      .select({
        segmentId: riskAssessments.segmentId,
        code: roadSegments.segmentCode,
        riskScore: riskAssessments.riskScore,
        riskCategory: riskAssessments.riskCategory,
        evidenceConfidence: riskAssessments.evidenceConfidence,
        confidenceLabel: riskAssessments.confidenceLabel,
        priorityIndex: riskAssessments.priorityIndex,
        hiddenRiskFlag: riskAssessments.hiddenRiskFlag,
        missingIndicators: riskAssessments.missingIndicatorsJson,
      })
      .from(riskAssessments)
      .innerJoin(roadSegments, eq(riskAssessments.segmentId, roadSegments.id))
      .where(eq(roadSegments.dataMode, req.mode))
      .orderBy(desc(riskAssessments.priorityIndex))
      .limit(20);

    const catalogue = await db
      .select({
        code: interventions.code,
        name: interventions.name,
        category: interventions.category,
        ircReference: interventions.ircReference,
        referenceVerified: interventions.referenceVerified,
        defaultUnitRateInr: interventions.defaultUnitRateInr,
        isEstimateUnverified: interventions.isEstimateUnverified,
      })
      .from(interventions)
      .limit(12);

    const boqSummary = await db
      .select({
        segmentCode: roadSegments.segmentCode,
        quantity: boqItems.quantity,
        unit: boqItems.unit,
        totalAmountInr: boqItems.totalAmountInr,
        estimateStatus: boqItems.estimateStatus,
        selectedForBudget: boqItems.selectedForBudget,
      })
      .from(boqItems)
      .innerJoin(roadSegments, eq(boqItems.segmentId, roadSegments.id))
      .where(eq(roadSegments.dataMode, req.mode))
      .limit(20);

    dataClassification.push(
      req.mode === 'DEMO' ? 'DEMO DATA engineering records' : 'LIVE engineering records',
      'Deterministic risk calculations (rs-risk-v1.0)',
      'Unverified cost estimates flagged explicitly',
    );
    groundedFacts = JSON.stringify(
      {
        mode: req.mode,
        role: req.user.role,
        selectedSegmentCode: req.context?.selectedSegmentCode || null,
        segments: segRows,
        assessments,
        interventions: catalogue,
        boqItems: boqSummary,
      },
      null,
      2,
    );
  }

  const systemInstruction = `You are RoadShield AI Assistant, supporting the role "${req.user.role}" in ${req.mode} mode.
CRITICAL HONESTY & GROUNDING RULES:
1. Answer ONLY using the actual authorized application records supplied in the context below.
2. Clearly distinguish between:
   - Verified facts (field verified observations)
   - Calculated results (deterministic risk score, evidence confidence, priority index)
   - Historical information (past dates; note current condition is unconfirmed)
   - Estimates (unverified unit rates or BOQ values)
   - Unknown / Missing information
   - Unavailable services
3. NEVER invent road conditions, crash statistics, IRC clauses, risk scores, approvals, or live traffic data.
4. Keep Risk Score and Evidence Confidence strictly separate — never merge them.
5. Do NOT claim a high Hidden Risk screening flag is a confirmed accident blackspot.
6. If asked in DEMO mode, explicitly state that referenced sample records are DEMO DATA.
7. Keep answers concise, clear, calm, and practical. ${
    isEngineerOrAdmin
      ? 'Format engineering details clearly with exact numbers from the context.'
      : 'Use plain, driving-safe language free of internal engineering jargon, raw IDs, or developer terms.'
  }`;

  const interaction = await ai.interactions.create({
    model: 'gemini-helium',
    system_instruction: systemInstruction,
    input: `Authorized RoadShield AI Context:\n${groundedFacts}\n\nUser Question:\n${req.question}`,
    store: false,
  });

  const answer =
    interaction.output_text?.trim() ||
    'I could not generate a grounded response from the available records. Please try again.';

  return {
    answer,
    groundingNote:
      req.mode === 'DEMO'
        ? 'Grounded in DEMO MODE sample records — not confirmed live road conditions.'
        : 'Grounded in authorized RoadShield AI LIVE records.',
    dataClassification,
  };
}
