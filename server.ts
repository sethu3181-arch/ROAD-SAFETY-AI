import 'dotenv/config';
import http from 'http';
import path from 'path';
import express, { type Request, type Response } from 'express';
import { z } from 'zod';
import { and, desc, eq, sql } from 'drizzle-orm';
import { createServer as createViteServer } from 'vite';

import { db, pgPool } from './src/db/index.ts';
import {
  users,
  roadSegments,
  riskIndicators,
  riskAssessments,
  evidenceObservations,
  interventions,
  boqItems,
  approvalActions,
  driverAlerts,
  auditLogs,
  systemConfig,
} from './src/db/schema.ts';
import {
  createServerSession,
  getInitialAdminUsername,
  getSessionSecretStatus,
  hashPassword,
  isInitialAdminClaimed,
  purgeExpiredSessions,
  requireAuth,
  requireRole,
  revokeAllSessionsForUser,
  revokeServerSession,
  verifyPassword,
  writeAuditLog,
  type AuthRequest,
  type UserRole,
} from './src/server/auth.ts';
import {
  DEFAULT_INDICATOR_SPECS,
  evaluateSegmentRisk,
  normalizeIndicatorValue,
} from './src/server/risk-engine.ts';
import { guardianHub, haversineMeters } from './src/server/guardian.ts';
import { ensureDemoDataSeeded } from './src/server/seed-data.ts';
import { runRoadShieldAssistant } from './src/server/ai-assistant.ts';

const PORT = Number(process.env['PORT'] || 3000);
const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '6mb' })); // Supports compressed field verification photo uploads

// Safe HTTP security headers (iframe-compatible for preview environments)
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'geolocation=(self), microphone=(self), camera=(self)');
  next();
});

// Basic in-memory rate limiter for auth endpoints with bounded cleanup
const authRateMap = new Map<string, { count: number; resetAt: number }>();
function checkAuthRateLimit(ip: string): boolean {
  const now = Date.now();
  if (authRateMap.size > 1000) {
    for (const [key, val] of authRateMap.entries()) {
      if (now > val.resetAt) authRateMap.delete(key);
    }
  }
  const entry = authRateMap.get(ip);
  if (!entry || now > entry.resetAt) {
    authRateMap.set(ip, { count: 1, resetAt: now + 60_000 });
    return true;
  }
  entry.count += 1;
  return entry.count <= 30;
}

// Non-sensitive liveness / readiness check for Cloud Run & reverse proxies
app.get('/api/health', async (_req: Request, res: Response) => {
  let dbReachable = false;
  try {
    await pgPool.query('SELECT 1');
    dbReachable = true;
  } catch {
    dbReachable = false;
  }
  const secretStatus = getSessionSecretStatus();
  res.status(dbReachable ? 200 : 503).json({
    ok: dbReachable,
    status: dbReachable ? 'healthy' : 'degraded',
    environment: process.env['NODE_ENV'] === 'production' ? 'production' : 'development',
    uptimeSeconds: Math.round(process.uptime()),
    database: dbReachable ? 'reachable' : 'unreachable',
    sessionSecretPersistent: secretStatus.configuredFromEnv && secretStatus.strongLength,
    mapsConfigured: Boolean(process.env['VITE_GOOGLE_MAPS_API_KEY']),
    aiConfigured: Boolean(process.env['GEMINI_API_KEY'] && process.env['GEMINI_API_KEY'] !== 'MY_GEMINI_API_KEY'),
  });
});

// Helper: recalculate and store a deterministic risk assessment snapshot for a segment
async function recalculateSegment(segmentId: number, actorId?: number | null) {
  const [seg] = await db.select().from(roadSegments).where(eq(roadSegments.id, segmentId)).limit(1);
  if (!seg) return null;

  const inds = await db.select().from(riskIndicators).where(eq(riskIndicators.segmentId, segmentId));
  const obs = await db
    .select({ verificationStatus: evidenceObservations.verificationStatus })
    .from(evidenceObservations)
    .where(eq(evidenceObservations.segmentId, segmentId));
  const hasConflict = obs.some((o) => o.verificationStatus === 'CONFLICT_FLAGGED');

  const calc = evaluateSegmentRisk(
    inds.map((i) => ({
      indicatorKey: i.indicatorKey,
      indicatorName: i.indicatorName,
      rawValue: i.rawValue,
      unit: i.unit,
      thresholdValue: i.thresholdValue,
      weight: i.weight,
      dataSource: i.dataSource,
      isVerified: i.isVerified,
      observedAt: i.observedAt,
    })),
    seg.trafficVolumeAadt,
    seg.verificationStatus,
    hasConflict,
  );

  const [saved] = await db
    .insert(riskAssessments)
    .values({
      segmentId,
      calculationVersion: calc.calculationVersion,
      riskScore: calc.riskScore,
      riskCategory: calc.riskCategory,
      evidenceConfidence: calc.evidenceConfidence,
      confidenceLabel: calc.confidenceLabel,
      priorityIndex: calc.priorityIndex,
      missingIndicatorsJson: calc.missingIndicators,
      formulaBreakdownJson: calc.breakdown,
      hiddenRiskFlag: calc.hiddenRiskFlag,
      assessedBy: actorId ?? null,
    })
    .returning();

  return { calc, saved };
}

function csvCell(value: unknown): string {
  const raw = String(value ?? '');
  const safe =
    typeof value !== 'number' && /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  if (/[",\n\r]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

// ---------- AUTH & SETUP ROUTES ----------

app.get('/api/auth/setup-status', async (_req: Request, res: Response) => {
  try {
    await ensureDemoDataSeeded();
    const claimed = await isInitialAdminClaimed();
    res.json({
      adminClaimed: claimed,
      initialAdminUsername: getInitialAdminUsername(),
      mapsConfigured: Boolean(process.env['VITE_GOOGLE_MAPS_API_KEY']),
      aiConfigured: Boolean(process.env['GEMINI_API_KEY'] && process.env['GEMINI_API_KEY'] !== 'MY_GEMINI_API_KEY'),
    });
  } catch (err) {
    console.error('Setup status error:', err);
    res.status(500).json({ error: 'Unable to check setup status.' });
  }
});

const claimAdminSchema = z.object({
  username: z.string().min(3).max(40),
  email: z.string().email(),
  displayName: z.string().min(2).max(80),
  password: z.string().min(8).max(128),
});

app.post('/api/auth/claim-admin', async (req: Request, res: Response) => {
  if (!checkAuthRateLimit(req.ip || 'unknown')) {
    res.status(429).json({ error: 'Too many requests. Please wait a minute.' });
    return;
  }
  const parsed = claimAdminSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Provide a valid username, email, display name, and password (8+ chars).' });
    return;
  }
  try {
    const targetUsername = getInitialAdminUsername();
    const cleanEmail = parsed.data.email.trim().toLowerCase();
    const cleanUsername = parsed.data.username.trim().toLowerCase();
    if (cleanUsername !== targetUsername) {
      res.status(400).json({
        error: `Initial administrator username must match configured username "${targetUsername}".`,
      });
      return;
    }

    const passwordHash = hashPassword(parsed.data.password);

    const outcome = await db.transaction(async (tx) => {
      // Transaction-scoped advisory lock prevents concurrent claim races
      await tx.execute(sql`SELECT pg_advisory_xact_lock(7342911)`);

      const existingAdmin = await tx
        .select({ count: sql<number>`count(*)::int` })
        .from(users)
        .where(eq(users.role, 'SUPER_ADMIN'));
      const existingClaim = await tx
        .select({ key: systemConfig.key })
        .from(systemConfig)
        .where(eq(systemConfig.key, 'initial_admin_claimed'))
        .limit(1);

      if ((existingAdmin[0]?.count ?? 0) > 0 || existingClaim[0]) {
        return { kind: 'ALREADY_CLAIMED' as const };
      }

      const duplicate = await tx
        .select({ id: users.id })
        .from(users)
        .where(sql`lower(${users.email}) = ${cleanEmail} OR lower(${users.username}) = ${cleanUsername}`)
        .limit(1);
      if (duplicate[0]) {
        return { kind: 'DUPLICATE' as const };
      }

      const [created] = await tx
        .insert(users)
        .values({
          uid: `local:admin:${cleanUsername}`,
          username: cleanUsername,
          email: cleanEmail,
          displayName: parsed.data.displayName.trim(),
          passwordHash,
          role: 'SUPER_ADMIN',
          isActive: true,
          lastLoginAt: new Date(),
        })
        .returning({
          id: users.id,
          uid: users.uid,
          username: users.username,
          email: users.email,
          displayName: users.displayName,
          role: users.role,
        });

      await tx
        .insert(systemConfig)
        .values({
          key: 'initial_admin_claimed',
          valueJson: { claimedAt: new Date().toISOString(), username: cleanUsername },
          updatedBy: created.id,
        });

      return { kind: 'CREATED' as const, user: created };
    });

    if (outcome.kind === 'ALREADY_CLAIMED') {
      res.status(409).json({ error: 'Initial administrator account has already been set up.' });
      return;
    }
    if (outcome.kind === 'DUPLICATE') {
      res.status(409).json({ error: 'Email or username is already registered.' });
      return;
    }

    const created = outcome.user;
    const session = await createServerSession(created.id);
    await writeAuditLog({
      actorId: created.id,
      actorLabel: cleanUsername,
      actorRole: 'SUPER_ADMIN',
      action: 'INITIAL_ADMIN_CLAIMED',
      resource: 'users',
      details: { username: cleanUsername },
    });

    res.status(201).json({
      token: session.token,
      expiresAt: session.expiresAt.toISOString(),
      user: created,
    });
  } catch (err: unknown) {
    console.error('Claim admin error:', err);
    res.status(500).json({ error: 'Could not complete administrator setup right now.' });
  }
});

const registerSchema = z.object({
  displayName: z.string().min(2).max(80),
  email: z.string().email(),
  username: z.string().min(3).max(40).optional(),
  password: z.string().min(8).max(128),
});

app.post('/api/auth/register', async (req: Request, res: Response) => {
  if (!checkAuthRateLimit(req.ip || 'unknown')) {
    res.status(429).json({ error: 'Too many requests. Please wait a minute.' });
    return;
  }
  const parsed = registerSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Enter a valid name, email, and password (minimum 8 characters).' });
    return;
  }

  try {
    const cleanEmail = parsed.data.email.trim().toLowerCase();
    const cleanUsername = parsed.data.username?.trim().toLowerCase() || null;

    // Never allow self-registration to claim privileged role or reserved initial admin username
    if (cleanUsername && cleanUsername === getInitialAdminUsername()) {
      res.status(400).json({ error: 'That username is reserved for initial administrator setup.' });
      return;
    }

    const existingEmail = await db
      .select({ id: users.id })
      .from(users)
      .where(sql`lower(${users.email}) = ${cleanEmail}`)
      .limit(1);
    if (existingEmail[0]) {
      res.status(409).json({ error: 'An account with this email already exists.' });
      return;
    }
    if (cleanUsername) {
      const existingUsername = await db
        .select({ id: users.id })
        .from(users)
        .where(sql`lower(${users.username}) = ${cleanUsername}`)
        .limit(1);
      if (existingUsername[0]) {
        res.status(409).json({ error: 'That username is already taken.' });
        return;
      }
    }

    const passwordHash = hashPassword(parsed.data.password);
    const [created] = await db
      .insert(users)
      .values({
        uid: `local:${cleanEmail}`,
        username: cleanUsername,
        email: cleanEmail,
        displayName: parsed.data.displayName.trim(),
        passwordHash,
        role: 'DRIVER', // Always defaults to DRIVER
        isActive: true,
        lastLoginAt: new Date(),
      })
      .returning({
        id: users.id,
        uid: users.uid,
        username: users.username,
        email: users.email,
        displayName: users.displayName,
        role: users.role,
      });

    const session = await createServerSession(created.id);
    await writeAuditLog({
      actorId: created.id,
      actorLabel: cleanEmail,
      actorRole: 'DRIVER',
      action: 'USER_REGISTERED',
      resource: 'users',
    });

    res.status(201).json({
      token: session.token,
      expiresAt: session.expiresAt.toISOString(),
      user: created,
    });
  } catch (err) {
    console.error('Register error:', err);
    res.status(500).json({ error: 'Registration failed. Please try another email or username.' });
  }
});

const loginSchema = z.object({
  identifier: z.string().min(2).max(120),
  password: z.string().min(1).max(128),
});

app.post('/api/auth/login', async (req: Request, res: Response) => {
  if (!checkAuthRateLimit(req.ip || 'unknown')) {
    res.status(429).json({ error: 'Too many login attempts. Please wait a minute.' });
    return;
  }
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Please enter your email/username and password.' });
    return;
  }

  try {
    const idLower = parsed.data.identifier.trim().toLowerCase();
    const matched = await db
      .select()
      .from(users)
      .where(sql`lower(${users.email}) = ${idLower} OR lower(${users.username}) = ${idLower}`)
      .limit(1);

    const user = matched[0];
    if (!user || !user.passwordHash || !verifyPassword(parsed.data.password, user.passwordHash)) {
      res.status(401).json({ error: 'Invalid credentials.' });
      return;
    }
    if (!user.isActive) {
      res.status(403).json({ error: 'This account has been deactivated. Contact an administrator.' });
      return;
    }

    await db
      .update(users)
      .set({ lastLoginAt: new Date(), updatedAt: new Date() })
      .where(eq(users.id, user.id));

    const session = await createServerSession(user.id);
    await writeAuditLog({
      actorId: user.id,
      actorLabel: user.username || user.email,
      actorRole: user.role,
      action: 'USER_LOGIN',
      resource: 'auth',
    });

    res.json({
      token: session.token,
      expiresAt: session.expiresAt.toISOString(),
      user: {
        id: user.id,
        uid: user.uid,
        username: user.username,
        email: user.email,
        displayName: user.displayName,
        role: user.role,
      },
    });
  } catch (err) {
    console.error('Login error:', err);
    res.status(500).json({ error: 'Sign-in service temporarily unavailable.' });
  }
});

app.get('/api/auth/me', requireAuth, async (req: AuthRequest, res: Response) => {
  res.json({ user: req.authUser });
});

app.post('/api/auth/logout', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    if (req.sessionTokenHash) {
      await revokeServerSession(req.sessionTokenHash);
    }
    guardianHub.disconnectUser(req.authUser!.id, 'Signed out');
    await writeAuditLog({
      actorId: req.authUser!.id,
      actorLabel: req.authUser!.username || req.authUser!.email,
      actorRole: req.authUser!.role,
      action: 'USER_LOGOUT',
      resource: 'auth',
    });
    res.json({ ok: true });
  } catch (err) {
    console.error('Logout error:', err);
    res.status(500).json({ error: 'Logout failed.' });
  }
});

// Safe profile update (strictly updates displayName only — never role or status)
const updateProfileSchema = z.object({
  displayName: z.string().trim().min(2).max(80),
});

app.patch('/api/driver/profile', requireAuth, async (req: AuthRequest, res: Response) => {
  const parsed = updateProfileSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Enter a display name between 2 and 80 characters.' });
    return;
  }
  try {
    const [updated] = await db
      .update(users)
      .set({ displayName: parsed.data.displayName, updatedAt: new Date() })
      .where(eq(users.id, req.authUser!.id))
      .returning({
        id: users.id,
        uid: users.uid,
        username: users.username,
        email: users.email,
        displayName: users.displayName,
        role: users.role,
        isActive: users.isActive,
      });
    res.json({ user: updated });
  } catch (err) {
    console.error('Profile update error:', err);
    res.status(500).json({ error: 'Unable to update profile right now.' });
  }
});

// ---------- DRIVER-SAFE ROUTES (No engineering weights, internal IDs, or developer diagnostics) ----------

app.get('/api/driver/nearby-hazards', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    await ensureDemoDataSeeded();
    const mode = req.query['mode'] === 'DEMO' ? 'DEMO' : 'LIVE';
    const lat = Number(req.query['lat']);
    const lng = Number(req.query['lng']);
    const radiusM = Math.min(Math.max(Number(req.query['radiusM'] || 5000), 200), 50000);

    // Strictly isolate LIVE vs DEMO records
    const rows = await db
      .select({
        title: evidenceObservations.hazardCategory,
        severity: evidenceObservations.severity,
        reason: evidenceObservations.description,
        precaution: evidenceObservations.recommendedPrecaution,
        lat: evidenceObservations.lat,
        lng: evidenceObservations.lng,
        source: evidenceObservations.dataSource,
        observationDate: evidenceObservations.observationDate,
        verificationStatus: evidenceObservations.verificationStatus,
        evidenceLevel: evidenceObservations.evidenceLevel,
        roadName: roadSegments.roadName,
        segmentLabel: roadSegments.name,
        streetViewDate: roadSegments.streetViewDate,
      })
      .from(evidenceObservations)
      .innerJoin(roadSegments, eq(evidenceObservations.segmentId, roadSegments.id))
      .where(eq(evidenceObservations.dataMode, mode))
      .orderBy(evidenceObservations.evidenceLevel, desc(evidenceObservations.createdAt))
      .limit(100);

    const hasCoords = Number.isFinite(lat) && Number.isFinite(lng);
    const enriched = rows
      .map((r) => {
        const distanceMeters = hasCoords ? Math.round(haversineMeters(lat, lng, r.lat, r.lng)) : null;
        const isUnverified =
          r.verificationStatus === 'UNVERIFIED' ||
          r.verificationStatus === 'PENDING_REVIEW' ||
          r.verificationStatus === 'CONFLICT_FLAGGED';
        const isHistorical =
          !isUnverified && (r.verificationStatus === 'HISTORICAL' || r.evidenceLevel >= 3);
        return {
          title: r.title,
          severity: r.severity,
          reason: r.reason,
          precaution: r.precaution,
          lat: r.lat,
          lng: r.lng,
          distanceMeters,
          source: r.source,
          observationDate: r.observationDate,
          verificationLabel:
            r.verificationStatus === 'VERIFIED'
              ? 'Verified field observation'
              : r.verificationStatus === 'CONFLICT_FLAGGED'
                ? 'Conflicting records — unverified, proceed carefully'
                : isUnverified
                  ? 'Unverified report — confirm visually'
                  : 'Historical information',
          historicalBanner: isHistorical
            ? 'HISTORICAL INFORMATION – Current road condition has not been confirmed.'
            : null,
          roadName: r.roadName,
          segmentLabel: r.segmentLabel,
          streetViewDate: r.streetViewDate,
          isDemoData: mode === 'DEMO',
        };
      })
      .filter((item) => (hasCoords && item.distanceMeters !== null ? item.distanceMeters <= radiusM : true))
      .sort((a, b) => (a.distanceMeters ?? 999999) - (b.distanceMeters ?? 999999));

    res.json({
      mode,
      hazards: enriched,
      notice:
        mode === 'DEMO'
          ? 'Showing clearly labelled DEMO sample records. Not verified live road conditions.'
          : enriched.length === 0
            ? 'No verified live hazard records near this location yet. Stay alert and follow posted signage.'
            : null,
    });
  } catch (err) {
    console.error('Nearby hazards error:', err);
    res.status(500).json({ error: 'Road safety information unavailable — stay alert.' });
  }
});

app.get('/api/driver/geocode', requireAuth, async (req: AuthRequest, res: Response) => {
  const lat = Number(req.query['lat']);
  const lng = Number(req.query['lng']);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    res.status(400).json({ error: 'Valid coordinates required.' });
    return;
  }
  const key = process.env['VITE_GOOGLE_MAPS_API_KEY'];
  if (!key) {
    res.json({ roadName: null, formattedAddress: null, unavailable: true });
    return;
  }
  try {
    const url = `https://maps.googleapis.com/maps/api/geocode/json?latlng=${encodeURIComponent(`${lat},${lng}`)}&key=${encodeURIComponent(key)}`;
    const response = await fetch(url);
    const data = (await response.json()) as {
      status?: string;
      results?: Array<{ formatted_address?: string; address_components?: Array<{ long_name: string; types: string[] }> }>;
    };
    if (!response.ok || data.status !== 'OK' || !data.results?.[0]) {
      res.json({ roadName: null, formattedAddress: null, unavailable: true });
      return;
    }
    const first = data.results[0];
    const routeComp = first.address_components?.find((c) => c.types.includes('route'));
    res.json({
      roadName: routeComp?.long_name || null,
      formattedAddress: first.formatted_address || null,
      unavailable: false,
    });
  } catch (err) {
    console.error('Geocode proxy error:', err);
    res.json({ roadName: null, formattedAddress: null, unavailable: true });
  }
});

app.get('/api/driver/notifications', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const rows = await db
      .select({
        id: driverAlerts.id,
        dataMode: driverAlerts.dataMode,
        alertType: driverAlerts.alertType,
        severity: driverAlerts.severity,
        title: driverAlerts.title,
        message: driverAlerts.message,
        sourceLabel: driverAlerts.sourceLabel,
        isRead: driverAlerts.isRead,
        createdAt: driverAlerts.createdAt,
      })
      .from(driverAlerts)
      .where(eq(driverAlerts.userId, req.authUser!.id))
      .orderBy(desc(driverAlerts.createdAt))
      .limit(50);

    res.json({ notifications: rows });
  } catch (err) {
    console.error('Notifications fetch error:', err);
    res.status(500).json({ error: 'Unable to load notifications.' });
  }
});

const createAlertSchema = z.object({
  dataMode: z.enum(['LIVE', 'DEMO']),
  alertType: z.enum(['ROAD_AHEAD', 'GUARDIAN_CONFLICT', 'ROUTE_WARNING', 'SYSTEM', 'HISTORICAL_INFO']),
  severity: z.enum(['HIGH', 'MEDIUM', 'LOW', 'INFO']),
  title: z.string().min(2).max(160),
  message: z.string().min(2).max(500),
  sourceLabel: z.string().min(2).max(120),
});

app.post('/api/driver/alerts', requireAuth, async (req: AuthRequest, res: Response) => {
  const parsed = createAlertSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid alert payload.' });
    return;
  }
  try {
    const [created] = await db
      .insert(driverAlerts)
      .values({
        userId: req.authUser!.id,
        ...parsed.data,
      })
      .returning();
    res.status(201).json({ notification: created });
  } catch (err) {
    console.error('Alert save error:', err);
    res.status(500).json({ error: 'Unable to record notification.' });
  }
});

app.post('/api/driver/notifications/:id/read', requireAuth, async (req: AuthRequest, res: Response) => {
  const id = Number(req.params['id']);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'Invalid notification ID.' });
    return;
  }
  try {
    await db
      .update(driverAlerts)
      .set({ isRead: true })
      .where(and(eq(driverAlerts.id, id), eq(driverAlerts.userId, req.authUser!.id)));
    res.json({ ok: true });
  } catch (err) {
    console.error('Mark read error:', err);
    res.status(500).json({ error: 'Failed to update notification.' });
  }
});

// ---------- AI ASSISTANT (Role-scoped grounding via Gemini Interactions API) ----------

const assistantSchema = z.object({
  question: z.string().min(2).max(1000),
  mode: z.enum(['LIVE', 'DEMO']).default('LIVE'),
  context: z.any().optional(),
});

app.post('/api/ai/assistant', requireAuth, async (req: AuthRequest, res: Response) => {
  const parsed = assistantSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Please enter a valid question.' });
    return;
  }
  try {
    await ensureDemoDataSeeded();
    const result = await runRoadShieldAssistant({
      question: parsed.data.question,
      user: req.authUser!,
      mode: parsed.data.mode,
      context: parsed.data.context,
    });
    res.json(result);
  } catch (err: unknown) {
    console.error('AI assistant error:', err);
    const msg = err instanceof Error ? err.message : 'AI Assistant is temporarily unavailable.';
    res.status(503).json({ error: msg });
  }
});

// ---------- ENGINEERING PLATFORM ROUTES (ENGINEER & SUPER_ADMIN ONLY) ----------

async function loadSegmentsWithLatestAssessment(mode: 'DEMO' | 'LIVE') {
  const segs = await db
    .select()
    .from(roadSegments)
    .where(eq(roadSegments.dataMode, mode))
    .orderBy(roadSegments.segmentCode);

  const assessments = await db
    .select()
    .from(riskAssessments)
    .orderBy(desc(riskAssessments.assessedAt));

  const latestBySeg = new Map<number, typeof assessments[number]>();
  for (const a of assessments) {
    if (!latestBySeg.has(a.segmentId)) latestBySeg.set(a.segmentId, a);
  }

  const obsRows = await db
    .select({
      segmentId: evidenceObservations.segmentId,
      verificationStatus: evidenceObservations.verificationStatus,
    })
    .from(evidenceObservations);

  const conflictCountBySeg = new Map<number, number>();
  for (const o of obsRows) {
    if (o.verificationStatus === 'CONFLICT_FLAGGED') {
      conflictCountBySeg.set(o.segmentId, (conflictCountBySeg.get(o.segmentId) ?? 0) + 1);
    }
  }

  return segs.map((s) => ({
    ...s,
    latestAssessment: latestBySeg.get(s.id) ?? null,
    conflictCount: conflictCountBySeg.get(s.id) ?? 0,
  }));
}

app.get('/api/eng/overview', requireAuth, requireRole('ENGINEER', 'SUPER_ADMIN'), async (req: AuthRequest, res: Response) => {
  try {
    await ensureDemoDataSeeded();
    const mode: 'DEMO' | 'LIVE' = req.query['mode'] === 'LIVE' ? 'LIVE' : 'DEMO';
    const segments = await loadSegmentsWithLatestAssessment(mode);
    const boqRows = await db
      .select({
        totalAmountInr: boqItems.totalAmountInr,
        selectedForBudget: boqItems.selectedForBudget,
      })
      .from(boqItems)
      .innerJoin(roadSegments, eq(boqItems.segmentId, roadSegments.id))
      .where(eq(roadSegments.dataMode, mode));

    const budgetCfg = await db
      .select({ valueJson: systemConfig.valueJson })
      .from(systemConfig)
      .where(eq(systemConfig.key, 'default_available_budget_inr'))
      .limit(1);
    const availableBudgetInr = Number((budgetCfg[0]?.valueJson as { amountInr?: number } | undefined)?.amountInr ?? 2500000);

    const assessed = segments.filter((s) => s.latestAssessment && s.latestAssessment.riskCategory !== 'UNASSESSED');
    const highPriority = assessed.filter((s) => s.latestAssessment?.riskCategory === 'HIGH').length;
    const mediumPriority = assessed.filter((s) => s.latestAssessment?.riskCategory === 'MEDIUM').length;
    const lowPriority = assessed.filter((s) => s.latestAssessment?.riskCategory === 'LOW').length;
    const unassessedCount = segments.length - assessed.length;
    const hiddenRiskCount = segments.filter((s) => s.latestAssessment?.hiddenRiskFlag).length;
    const verificationPending = segments.filter(
      (s) => s.verificationStatus === 'VERIFICATION_REQUIRED' || s.verificationStatus === 'HISTORICAL_ONLY' || s.verificationStatus === 'UNASSESSED',
    ).length;
    const fieldVerified = segments.filter((s) => s.verificationStatus === 'FIELD_VERIFIED').length;
    const avgConfidence =
      assessed.length > 0
        ? Math.round(
            (assessed.reduce((acc, s) => acc + (s.latestAssessment?.evidenceConfidence ?? 0), 0) / assessed.length) * 10,
          ) / 10
        : 0;

    const totalBoqCostInr = boqRows.reduce((acc, r) => acc + r.totalAmountInr, 0);
    const selectedBoqCostInr = boqRows.filter((r) => r.selectedForBudget).reduce((acc, r) => acc + r.totalAmountInr, 0);

    res.json({
      mode,
      isDemoData: mode === 'DEMO',
      kpis: {
        totalSegments: segments.length,
        segmentsAssessed: assessed.length,
        highPriority,
        mediumPriority,
        lowPriority,
        unassessedCount,
        hiddenRiskCount,
        avgEvidenceConfidence: avgConfidence,
        verificationPending,
        fieldVerified,
        interventionsProposed: boqRows.length,
        totalBoqCostInr,
        selectedBoqCostInr,
        availableBudgetInr,
      },
      segments,
    });
  } catch (err) {
    console.error('Engineering overview error:', err);
    res.status(500).json({ error: 'Unable to load engineering overview.' });
  }
});

app.get('/api/eng/segments', requireAuth, requireRole('ENGINEER', 'SUPER_ADMIN'), async (req: AuthRequest, res: Response) => {
  try {
    await ensureDemoDataSeeded();
    const mode: 'DEMO' | 'LIVE' = req.query['mode'] === 'LIVE' ? 'LIVE' : 'DEMO';
    const segments = await loadSegmentsWithLatestAssessment(mode);
    res.json({ mode, segments });
  } catch (err) {
    console.error('Load segments error:', err);
    res.status(500).json({ error: 'Unable to load road segments.' });
  }
});

app.get('/api/eng/segments/:id', requireAuth, requireRole('ENGINEER', 'SUPER_ADMIN'), async (req: AuthRequest, res: Response) => {
  const id = Number(req.params['id']);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'Invalid segment ID.' });
    return;
  }
  try {
    const [seg] = await db.select().from(roadSegments).where(eq(roadSegments.id, id)).limit(1);
    if (!seg) {
      res.status(404).json({ error: 'Road segment not found.' });
      return;
    }
    const [indicators, assessments, evidence, boq, approvals] = await Promise.all([
      db.select().from(riskIndicators).where(eq(riskIndicators.segmentId, id)),
      db
        .select()
        .from(riskAssessments)
        .where(eq(riskAssessments.segmentId, id))
        .orderBy(desc(riskAssessments.assessedAt))
        .limit(5),
      db
        .select()
        .from(evidenceObservations)
        .where(eq(evidenceObservations.segmentId, id))
        .orderBy(evidenceObservations.evidenceLevel, desc(evidenceObservations.createdAt)),
      db
        .select({
          id: boqItems.id,
          interventionId: boqItems.interventionId,
          interventionName: interventions.name,
          ircReference: interventions.ircReference,
          quantity: boqItems.quantity,
          unit: boqItems.unit,
          unitRateInr: boqItems.unitRateInr,
          totalAmountInr: boqItems.totalAmountInr,
          rateSource: boqItems.rateSource,
          estimateStatus: boqItems.estimateStatus,
          selectedForBudget: boqItems.selectedForBudget,
          engineerNotes: boqItems.engineerNotes,
          approvalStatus: boqItems.approvalStatus,
        })
        .from(boqItems)
        .innerJoin(interventions, eq(boqItems.interventionId, interventions.id))
        .where(eq(boqItems.segmentId, id)),
      db
        .select()
        .from(approvalActions)
        .where(and(eq(approvalActions.entityType, 'SEGMENT'), eq(approvalActions.entityId, id)))
        .orderBy(desc(approvalActions.createdAt)),
    ]);

    res.json({
      segment: seg,
      indicators,
      latestAssessment: assessments[0] ?? null,
      assessmentHistory: assessments,
      evidence,
      boq,
      approvals,
    });
  } catch (err) {
    console.error('Segment detail error:', err);
    res.status(500).json({ error: 'Unable to load segment details.' });
  }
});

const createSegmentSchema = z.object({
  segmentCode: z.string().min(2).max(24),
  name: z.string().min(2).max(120),
  roadName: z.string().min(2).max(160),
  region: z.string().min(2).max(80),
  dataMode: z.enum(['LIVE', 'DEMO']).default('LIVE'),
  startLat: z.number().min(-90).max(90),
  startLng: z.number().min(-180).max(180),
  endLat: z.number().min(-90).max(90),
  endLng: z.number().min(-180).max(180),
  lengthKm: z.number().positive(),
  laneCount: z.number().int().min(1).max(12).default(2),
  postedSpeedKmh: z.number().int().min(10).max(140).nullable().optional(),
  trafficVolumeAadt: z.number().int().min(0).nullable().optional(),
});

app.post('/api/eng/segments', requireAuth, requireRole('ENGINEER', 'SUPER_ADMIN'), async (req: AuthRequest, res: Response) => {
  const parsed = createSegmentSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid segment details.' });
    return;
  }
  try {
    const [seg] = await db
      .insert(roadSegments)
      .values({
        ...parsed.data,
        segmentCode: parsed.data.segmentCode.trim().toUpperCase(),
        verificationStatus: 'UNASSESSED',
        approvalStatus: 'DRAFT',
        createdBy: req.authUser!.id,
      })
      .returning();

    // Initialize default indicator slots as NULL (missing data — never assumed zero!)
    await db.insert(riskIndicators).values(
      DEFAULT_INDICATOR_SPECS.map((s) => ({
        segmentId: seg.id,
        indicatorKey: s.indicatorKey,
        indicatorName: s.indicatorName,
        rawValue: null,
        unit: s.unit,
        thresholdValue: s.thresholdValue,
        weight: s.weight,
        normalizedScore: null,
        dataSource: 'Missing / Awaiting Field Data',
        isVerified: false,
      })),
    );

    await recalculateSegment(seg.id, req.authUser!.id);
    await writeAuditLog({
      actorId: req.authUser!.id,
      actorLabel: req.authUser!.username || req.authUser!.email,
      actorRole: req.authUser!.role,
      action: 'SEGMENT_CREATED',
      resource: `road_segments/${seg.segmentCode}`,
      details: { dataMode: seg.dataMode },
    });
    res.status(201).json({ segment: seg });
  } catch (err) {
    console.error('Create segment error:', err);
    res.status(500).json({ error: 'Unable to create road segment. Segment code may already exist.' });
  }
});

const updateIndicatorsSchema = z.object({
  indicators: z.array(
    z.object({
      indicatorKey: z.string(),
      rawValue: z.number().nullable(),
      weight: z.number().min(0).max(1).optional(),
      thresholdValue: z.number().min(0).optional(),
      dataSource: z.string().min(1).max(160).optional(),
      isVerified: z.boolean().optional(),
      observedAt: z.string().nullable().optional(),
    }),
  ),
});

app.patch('/api/eng/segments/:id/indicators', requireAuth, requireRole('ENGINEER', 'SUPER_ADMIN'), async (req: AuthRequest, res: Response) => {
  const id = Number(req.params['id']);
  const parsed = updateIndicatorsSchema.safeParse(req.body);
  if (!Number.isInteger(id) || id <= 0 || !parsed.success) {
    res.status(400).json({ error: 'Invalid indicators update payload.' });
    return;
  }
  try {
    for (const item of parsed.data.indicators) {
      await db
        .update(riskIndicators)
        .set({
          rawValue: item.rawValue,
          normalizedScore: normalizeIndicatorValue(item.indicatorKey, item.rawValue),
          ...(item.weight !== undefined ? { weight: item.weight } : {}),
          ...(item.thresholdValue !== undefined ? { thresholdValue: item.thresholdValue } : {}),
          ...(item.dataSource ? { dataSource: item.dataSource } : {}),
          ...(item.isVerified !== undefined ? { isVerified: item.isVerified } : {}),
          ...(item.observedAt !== undefined ? { observedAt: item.observedAt } : {}),
          updatedAt: new Date(),
        })
        .where(and(eq(riskIndicators.segmentId, id), eq(riskIndicators.indicatorKey, item.indicatorKey)));
    }
    const result = await recalculateSegment(id, req.authUser!.id);
    await writeAuditLog({
      actorId: req.authUser!.id,
      actorLabel: req.authUser!.username || req.authUser!.email,
      actorRole: req.authUser!.role,
      action: 'INDICATORS_UPDATED',
      resource: `road_segments/${id}`,
    });
    res.json({ assessment: result?.saved ?? null, breakdown: result?.calc ?? null });
  } catch (err) {
    console.error('Indicator update error:', err);
    res.status(500).json({ error: 'Unable to update risk indicators.' });
  }
});

app.patch('/api/eng/segments/:id/satellite', requireAuth, requireRole('ENGINEER', 'SUPER_ADMIN'), async (req: AuthRequest, res: Response) => {
  const id = Number(req.params['id']);
  const schema = z.object({
    satelliteReviewStatus: z.enum(['PENDING', 'REVIEWED', 'CONCERN_FLAGGED']),
    satelliteImageryDate: z.string().max(40).nullable().optional(),
    satelliteNotes: z.string().max(1000).nullable().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!Number.isInteger(id) || id <= 0 || !parsed.success) {
    res.status(400).json({ error: 'Invalid satellite review update.' });
    return;
  }
  try {
    const [updated] = await db
      .update(roadSegments)
      .set({
        satelliteReviewStatus: parsed.data.satelliteReviewStatus,
        satelliteImageryDate: parsed.data.satelliteImageryDate ?? null,
        satelliteNotes: parsed.data.satelliteNotes ?? null,
        updatedAt: new Date(),
      })
      .where(eq(roadSegments.id, id))
      .returning();
    await writeAuditLog({
      actorId: req.authUser!.id,
      actorLabel: req.authUser!.username || req.authUser!.email,
      actorRole: req.authUser!.role,
      action: 'SATELLITE_REVIEW_UPDATED',
      resource: `road_segments/${id}`,
      details: { status: parsed.data.satelliteReviewStatus },
    });
    res.json({ segment: updated });
  } catch (err) {
    console.error('Satellite review error:', err);
    res.status(500).json({ error: 'Unable to save satellite review.' });
  }
});

const evidenceSchema = z.object({
  hazardCategory: z.string().min(2).max(120),
  severity: z.enum(['HIGH', 'MEDIUM', 'LOW', 'INFO']),
  description: z.string().min(5).max(1500),
  recommendedPrecaution: z.string().min(3).max(400),
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  dataSource: z.string().min(2).max(120),
  observationDate: z.string().min(4).max(32),
  evidenceLevel: z.number().int().min(1).max(5).default(1),
  flagConflictWithId: z.number().int().nullable().optional(),
  photoDataUrl: z.string().max(4_000_000).nullable().optional(),
});

app.post('/api/eng/segments/:id/evidence', requireAuth, requireRole('ENGINEER', 'SUPER_ADMIN'), async (req: AuthRequest, res: Response) => {
  const id = Number(req.params['id']);
  const parsed = evidenceSchema.safeParse(req.body);
  if (!Number.isInteger(id) || id <= 0 || !parsed.success) {
    res.status(400).json({ error: 'Invalid field verification observation.' });
    return;
  }
  try {
    const [seg] = await db.select().from(roadSegments).where(eq(roadSegments.id, id)).limit(1);
    if (!seg) {
      res.status(404).json({ error: 'Segment not found.' });
      return;
    }

    // Validate photoDataUrl only permits safe image data URIs
    if (parsed.data.photoDataUrl && !/^data:image\/(jpeg|jpg|png|webp);base64,/i.test(parsed.data.photoDataUrl)) {
      res.status(400).json({ error: 'Only compressed JPEG, PNG, or WebP photos are allowed.' });
      return;
    }

    // Append-only evidence history — NEVER silently overwrites prior records!
    const verificationStatus = parsed.data.flagConflictWithId
      ? 'CONFLICT_FLAGGED'
      : parsed.data.evidenceLevel === 1
        ? 'VERIFIED'
        : 'HISTORICAL';

    const [created] = await db
      .insert(evidenceObservations)
      .values({
        segmentId: id,
        dataMode: seg.dataMode,
        evidenceLevel: parsed.data.evidenceLevel,
        hazardCategory: parsed.data.hazardCategory,
        severity: parsed.data.severity,
        description: parsed.data.description,
        recommendedPrecaution: parsed.data.recommendedPrecaution,
        lat: parsed.data.lat,
        lng: parsed.data.lng,
        dataSource: parsed.data.dataSource,
        observationDate: parsed.data.observationDate,
        verificationStatus,
        conflictsWithId: parsed.data.flagConflictWithId ?? null,
        photoDataUrl: parsed.data.photoDataUrl ?? null,
        submittedBy: req.authUser!.id,
        verifierName: req.authUser!.displayName,
      })
      .returning();

    const nextSegStatus = parsed.data.flagConflictWithId ? 'VERIFICATION_REQUIRED' : parsed.data.evidenceLevel === 1 ? 'FIELD_VERIFIED' : seg.verificationStatus;
    await db
      .update(roadSegments)
      .set({ verificationStatus: nextSegStatus, updatedAt: new Date() })
      .where(eq(roadSegments.id, id));

    await recalculateSegment(id, req.authUser!.id);
    await writeAuditLog({
      actorId: req.authUser!.id,
      actorLabel: req.authUser!.username || req.authUser!.email,
      actorRole: req.authUser!.role,
      action: parsed.data.flagConflictWithId ? 'EVIDENCE_CONFLICT_LOGGED' : 'FIELD_EVIDENCE_LOGGED',
      resource: `road_segments/${seg.segmentCode}`,
    });

    res.status(201).json({ observation: created });
  } catch (err) {
    console.error('Field verification insert error:', err);
    res.status(500).json({ error: 'Unable to save field verification record.' });
  }
});

const approvalSchema = z.object({
  entityType: z.enum(['SEGMENT', 'BOQ', 'INTERVENTION']),
  entityId: z.number().int().positive(),
  toStatus: z.enum([
    'DRAFT',
    'SUBMITTED',
    'UNDER_REVIEW',
    'VERIFICATION_REQUIRED',
    'APPROVED',
    'REJECTED',
    'IMPLEMENTED',
  ]),
  comment: z.string().max(500).optional(),
});

app.post('/api/eng/approval', requireAuth, requireRole('ENGINEER', 'SUPER_ADMIN'), async (req: AuthRequest, res: Response) => {
  const parsed = approvalSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid approval transition request.' });
    return;
  }
  // Separation of duties: final approval, rejection, and implementation require SUPER_ADMIN
  const adminOnlyTargets = new Set(['APPROVED', 'REJECTED', 'IMPLEMENTED']);
  if (adminOnlyTargets.has(parsed.data.toStatus) && req.authUser!.role !== 'SUPER_ADMIN') {
    await writeAuditLog({
      actorId: req.authUser!.id,
      actorLabel: req.authUser!.username || req.authUser!.email,
      actorRole: req.authUser!.role,
      action: 'APPROVAL_ROLE_DENIED',
      resource: `${parsed.data.entityType}/${parsed.data.entityId}`,
      details: { attemptedStatus: parsed.data.toStatus },
    });
    res.status(403).json({
      error: `Only a Super Admin can move a record to ${parsed.data.toStatus}. Engineers may submit for review.`,
    });
    return;
  }
  try {
    let fromStatus: string | null = null;
    if (parsed.data.entityType === 'SEGMENT') {
      const [row] = await db.select().from(roadSegments).where(eq(roadSegments.id, parsed.data.entityId)).limit(1);
      if (!row) {
        res.status(404).json({ error: 'Segment not found.' });
        return;
      }
      fromStatus = row.approvalStatus;
      await db
        .update(roadSegments)
        .set({ approvalStatus: parsed.data.toStatus, updatedAt: new Date() })
        .where(eq(roadSegments.id, parsed.data.entityId));
    } else if (parsed.data.entityType === 'BOQ') {
      const [row] = await db.select().from(boqItems).where(eq(boqItems.id, parsed.data.entityId)).limit(1);
      if (!row) {
        res.status(404).json({ error: 'BOQ item not found.' });
        return;
      }
      fromStatus = row.approvalStatus;
      await db
        .update(boqItems)
        .set({ approvalStatus: parsed.data.toStatus, updatedAt: new Date() })
        .where(eq(boqItems.id, parsed.data.entityId));
    } else {
      const [row] = await db.select().from(interventions).where(eq(interventions.id, parsed.data.entityId)).limit(1);
      if (!row) {
        res.status(404).json({ error: 'Intervention not found.' });
        return;
      }
      fromStatus = row.approvalStatus;
      await db
        .update(interventions)
        .set({ approvalStatus: parsed.data.toStatus })
        .where(eq(interventions.id, parsed.data.entityId));
    }

    const [actionRow] = await db
      .insert(approvalActions)
      .values({
        entityType: parsed.data.entityType,
        entityId: parsed.data.entityId,
        fromStatus,
        toStatus: parsed.data.toStatus,
        comment: parsed.data.comment ?? null,
        actorId: req.authUser!.id,
        actorName: req.authUser!.displayName,
        actorRole: req.authUser!.role,
      })
      .returning();

    await writeAuditLog({
      actorId: req.authUser!.id,
      actorLabel: req.authUser!.username || req.authUser!.email,
      actorRole: req.authUser!.role,
      action: 'APPROVAL_TRANSITION',
      resource: `${parsed.data.entityType}/${parsed.data.entityId}`,
      details: { fromStatus, toStatus: parsed.data.toStatus },
    });

    res.json({ action: actionRow });
  } catch (err) {
    console.error('Approval transition error:', err);
    res.status(500).json({ error: 'Unable to update approval workflow status.' });
  }
});

// Interventions & IRC Catalogue
app.get('/api/eng/interventions', requireAuth, requireRole('ENGINEER', 'SUPER_ADMIN'), async (_req: AuthRequest, res: Response) => {
  try {
    await ensureDemoDataSeeded();
    const rows = await db.select().from(interventions).orderBy(interventions.category, interventions.code);
    res.json({ interventions: rows });
  } catch (err) {
    console.error('Interventions error:', err);
    res.status(500).json({ error: 'Unable to load intervention catalogue.' });
  }
});

const createInterventionSchema = z.object({
  code: z.string().min(2).max(32),
  name: z.string().min(2).max(160),
  category: z.string().min(2).max(80),
  description: z.string().min(4).max(600),
  ircReference: z.string().min(2).max(180),
  referenceVerified: z.boolean().default(false),
  unit: z.string().min(1).max(24),
  defaultUnitRateInr: z.number().positive(),
  rateSource: z.string().min(2).max(160),
  isEstimateUnverified: z.boolean().default(true),
  estimatedRiskReductionPct: z.number().min(0).max(95),
});

app.post('/api/eng/interventions', requireAuth, requireRole('ENGINEER', 'SUPER_ADMIN'), async (req: AuthRequest, res: Response) => {
  const parsed = createInterventionSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid intervention record.' });
    return;
  }
  try {
    const [created] = await db
      .insert(interventions)
      .values({ ...parsed.data, code: parsed.data.code.toUpperCase(), approvalStatus: 'DRAFT' })
      .returning();
    res.status(201).json({ intervention: created });
  } catch (err) {
    console.error('Create intervention error:', err);
    res.status(500).json({ error: 'Unable to create intervention. Code may already exist.' });
  }
});

// BOQ & Budget Prioritisation
app.get('/api/eng/boq', requireAuth, requireRole('ENGINEER', 'SUPER_ADMIN'), async (req: AuthRequest, res: Response) => {
  try {
    await ensureDemoDataSeeded();
    const mode: 'DEMO' | 'LIVE' = req.query['mode'] === 'LIVE' ? 'LIVE' : 'DEMO';
    const rows = await db
      .select({
        id: boqItems.id,
        segmentId: boqItems.segmentId,
        segmentCode: roadSegments.segmentCode,
        segmentName: roadSegments.name,
        interventionId: boqItems.interventionId,
        interventionCode: interventions.code,
        interventionName: interventions.name,
        interventionCategory: interventions.category,
        ircReference: interventions.ircReference,
        quantity: boqItems.quantity,
        unit: boqItems.unit,
        unitRateInr: boqItems.unitRateInr,
        totalAmountInr: boqItems.totalAmountInr,
        rateSource: boqItems.rateSource,
        estimateStatus: boqItems.estimateStatus,
        selectedForBudget: boqItems.selectedForBudget,
        engineerNotes: boqItems.engineerNotes,
        approvalStatus: boqItems.approvalStatus,
      })
      .from(boqItems)
      .innerJoin(roadSegments, eq(boqItems.segmentId, roadSegments.id))
      .innerJoin(interventions, eq(boqItems.interventionId, interventions.id))
      .where(eq(roadSegments.dataMode, mode))
      .orderBy(roadSegments.segmentCode, interventions.code);

    res.json({ mode, items: rows });
  } catch (err) {
    console.error('BOQ fetch error:', err);
    res.status(500).json({ error: 'Unable to load BOQ items.' });
  }
});

const boqCreateSchema = z.object({
  segmentId: z.number().int().positive(),
  interventionId: z.number().int().positive(),
  quantity: z.number().positive(),
  unit: z.string().min(1).max(24),
  unitRateInr: z.number().positive(),
  rateSource: z.string().min(2).max(160),
  estimateStatus: z.enum(['OFFICIAL_SOR', 'QUOTATION', 'UNVERIFIED_ESTIMATE']).default('UNVERIFIED_ESTIMATE'),
  selectedForBudget: z.boolean().default(true),
  engineerNotes: z.string().max(500).optional(),
});

app.post('/api/eng/boq', requireAuth, requireRole('ENGINEER', 'SUPER_ADMIN'), async (req: AuthRequest, res: Response) => {
  const parsed = boqCreateSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid BOQ item details.' });
    return;
  }
  try {
    const [segExists] = await db
      .select({ id: roadSegments.id })
      .from(roadSegments)
      .where(eq(roadSegments.id, parsed.data.segmentId))
      .limit(1);
    const [intExists] = await db
      .select({ id: interventions.id })
      .from(interventions)
      .where(eq(interventions.id, parsed.data.interventionId))
      .limit(1);
    if (!segExists || !intExists) {
      res.status(404).json({ error: 'Selected road segment or intervention was not found.' });
      return;
    }
    const totalAmountInr = Math.round(parsed.data.quantity * parsed.data.unitRateInr * 100) / 100;
    const [created] = await db
      .insert(boqItems)
      .values({
        ...parsed.data,
        totalAmountInr,
        engineerNotes: parsed.data.engineerNotes ?? null,
        approvalStatus: 'DRAFT',
        createdBy: req.authUser!.id,
      })
      .returning();
    await writeAuditLog({
      actorId: req.authUser!.id,
      actorLabel: req.authUser!.username || req.authUser!.email,
      actorRole: req.authUser!.role,
      action: 'BOQ_ITEM_CREATED',
      resource: `boq_items/${created.id}`,
      details: { totalAmountInr },
    });
    res.status(201).json({ item: created });
  } catch (err) {
    console.error('BOQ create error:', err);
    res.status(500).json({ error: 'Unable to add BOQ item.' });
  }
});

app.patch('/api/eng/boq/:id', requireAuth, requireRole('ENGINEER', 'SUPER_ADMIN'), async (req: AuthRequest, res: Response) => {
  const id = Number(req.params['id']);
  const schema = z.object({
    quantity: z.number().positive().optional(),
    unitRateInr: z.number().positive().optional(),
    selectedForBudget: z.boolean().optional(),
    estimateStatus: z.enum(['OFFICIAL_SOR', 'QUOTATION', 'UNVERIFIED_ESTIMATE']).optional(),
    rateSource: z.string().min(2).max(160).optional(),
    engineerNotes: z.string().max(500).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!Number.isInteger(id) || id <= 0 || !parsed.success) {
    res.status(400).json({ error: 'Invalid BOQ update.' });
    return;
  }
  try {
    const [existing] = await db.select().from(boqItems).where(eq(boqItems.id, id)).limit(1);
    if (!existing) {
      res.status(404).json({ error: 'BOQ item not found.' });
      return;
    }
    const qty = parsed.data.quantity ?? existing.quantity;
    const rate = parsed.data.unitRateInr ?? existing.unitRateInr;
    const [updated] = await db
      .update(boqItems)
      .set({
        quantity: qty,
        unitRateInr: rate,
        totalAmountInr: Math.round(qty * rate * 100) / 100,
        ...(parsed.data.selectedForBudget !== undefined ? { selectedForBudget: parsed.data.selectedForBudget } : {}),
        ...(parsed.data.estimateStatus ? { estimateStatus: parsed.data.estimateStatus } : {}),
        ...(parsed.data.rateSource ? { rateSource: parsed.data.rateSource } : {}),
        ...(parsed.data.engineerNotes !== undefined ? { engineerNotes: parsed.data.engineerNotes } : {}),
        updatedAt: new Date(),
      })
      .where(eq(boqItems.id, id))
      .returning();
    await writeAuditLog({
      actorId: req.authUser!.id,
      actorLabel: req.authUser!.username || req.authUser!.email,
      actorRole: req.authUser!.role,
      action: 'BOQ_ITEM_UPDATED',
      resource: `boq_items/${id}`,
      details: { selectedForBudget: updated.selectedForBudget, totalAmountInr: updated.totalAmountInr },
    });
    res.json({ item: updated });
  } catch (err) {
    console.error('BOQ update error:', err);
    res.status(500).json({ error: 'Unable to update BOQ item.' });
  }
});

app.delete('/api/eng/boq/:id', requireAuth, requireRole('ENGINEER', 'SUPER_ADMIN'), async (req: AuthRequest, res: Response) => {
  const id = Number(req.params['id']);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'Invalid BOQ ID.' });
    return;
  }
  try {
    const deleted = await db.delete(boqItems).where(eq(boqItems.id, id)).returning({ id: boqItems.id });
    if (!deleted[0]) {
      res.status(404).json({ error: 'BOQ item not found.' });
      return;
    }
    await writeAuditLog({
      actorId: req.authUser!.id,
      actorLabel: req.authUser!.username || req.authUser!.email,
      actorRole: req.authUser!.role,
      action: 'BOQ_ITEM_DELETED',
      resource: `boq_items/${id}`,
    });
    res.json({ ok: true });
  } catch (err) {
    console.error('BOQ delete error:', err);
    res.status(500).json({ error: 'Unable to delete BOQ item.' });
  }
});

app.get('/api/eng/budget', requireAuth, requireRole('ENGINEER', 'SUPER_ADMIN'), async (req: AuthRequest, res: Response) => {
  try {
    await ensureDemoDataSeeded();
    const mode: 'DEMO' | 'LIVE' = req.query['mode'] === 'LIVE' ? 'LIVE' : 'DEMO';
    const budgetCfg = await db
      .select({ valueJson: systemConfig.valueJson })
      .from(systemConfig)
      .where(eq(systemConfig.key, 'default_available_budget_inr'))
      .limit(1);
    const availableBudgetInr = Number((budgetCfg[0]?.valueJson as { amountInr?: number } | undefined)?.amountInr ?? 2500000);

    const segments = await loadSegmentsWithLatestAssessment(mode);
    const boqRows = await db
      .select({
        id: boqItems.id,
        segmentId: boqItems.segmentId,
        segmentCode: roadSegments.segmentCode,
        category: interventions.category,
        totalAmountInr: boqItems.totalAmountInr,
        selectedForBudget: boqItems.selectedForBudget,
      })
      .from(boqItems)
      .innerJoin(roadSegments, eq(boqItems.segmentId, roadSegments.id))
      .innerJoin(interventions, eq(boqItems.interventionId, interventions.id))
      .where(eq(roadSegments.dataMode, mode));

    const segmentCostMap = new Map<number, { total: number; selected: number; count: number }>();
    const categoryCostMap = new Map<string, number>();

    for (const r of boqRows) {
      const prev = segmentCostMap.get(r.segmentId) ?? { total: 0, selected: 0, count: 0 };
      prev.total += r.totalAmountInr;
      if (r.selectedForBudget) prev.selected += r.totalAmountInr;
      prev.count += 1;
      segmentCostMap.set(r.segmentId, prev);

      categoryCostMap.set(r.category, (categoryCostMap.get(r.category) ?? 0) + r.totalAmountInr);
    }

    const segmentWise = segments
      .map((s) => {
        const c = segmentCostMap.get(s.id) ?? { total: 0, selected: 0, count: 0 };
        return {
          segmentId: s.id,
          segmentCode: s.segmentCode,
          name: s.name,
          riskScore: s.latestAssessment?.riskScore ?? 0,
          evidenceConfidence: s.latestAssessment?.evidenceConfidence ?? 0,
          priorityIndex: s.latestAssessment?.priorityIndex ?? 0,
          totalCostInr: c.total,
          selectedCostInr: c.selected,
          itemCount: c.count,
        };
      })
      .sort((a, b) => b.priorityIndex - a.priorityIndex);

    const interventionWise = Array.from(categoryCostMap.entries()).map(([category, amountInr]) => ({
      category,
      amountInr,
    }));

    const totalEstimatedCostInr = boqRows.reduce((acc, r) => acc + r.totalAmountInr, 0);
    const selectedCostInr = boqRows.filter((r) => r.selectedForBudget).reduce((acc, r) => acc + r.totalAmountInr, 0);

    res.json({
      mode,
      availableBudgetInr,
      totalEstimatedCostInr,
      selectedCostInr,
      remainingBudgetInr: availableBudgetInr - selectedCostInr,
      segmentWise,
      interventionWise,
    });
  } catch (err) {
    console.error('Budget error:', err);
    res.status(500).json({ error: 'Unable to calculate budget summary.' });
  }
});

app.patch('/api/eng/budget/available', requireAuth, requireRole('ENGINEER', 'SUPER_ADMIN'), async (req: AuthRequest, res: Response) => {
  const schema = z.object({ amountInr: z.number().nonnegative().max(10_000_000_000) });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Enter a valid budget amount.' });
    return;
  }
  try {
    await db
      .insert(systemConfig)
      .values({
        key: 'default_available_budget_inr',
        valueJson: { amountInr: parsed.data.amountInr, currency: 'INR' },
        updatedBy: req.authUser!.id,
      })
      .onConflictDoUpdate({
        target: systemConfig.key,
        set: {
          valueJson: { amountInr: parsed.data.amountInr, currency: 'INR' },
          updatedBy: req.authUser!.id,
          updatedAt: new Date(),
        },
      });
    res.json({ availableBudgetInr: parsed.data.amountInr });
  } catch (err) {
    console.error('Budget update error:', err);
    res.status(500).json({ error: 'Unable to update available budget.' });
  }
});

// CSV Export for authorized Engineering reports
app.get('/api/eng/reports/export', requireAuth, requireRole('ENGINEER', 'SUPER_ADMIN'), async (req: AuthRequest, res: Response) => {
  const type = String(req.query['type'] || 'segments');
  const mode: 'DEMO' | 'LIVE' = req.query['mode'] === 'LIVE' ? 'LIVE' : 'DEMO';
  try {
    if (type === 'boq') {
      const rows = await db
        .select({
          segmentCode: roadSegments.segmentCode,
          segmentName: roadSegments.name,
          intervention: interventions.name,
          ircReference: interventions.ircReference,
          quantity: boqItems.quantity,
          unit: boqItems.unit,
          unitRateInr: boqItems.unitRateInr,
          totalAmountInr: boqItems.totalAmountInr,
          estimateStatus: boqItems.estimateStatus,
          rateSource: boqItems.rateSource,
          approvalStatus: boqItems.approvalStatus,
        })
        .from(boqItems)
        .innerJoin(roadSegments, eq(boqItems.segmentId, roadSegments.id))
        .innerJoin(interventions, eq(boqItems.interventionId, interventions.id))
        .where(eq(roadSegments.dataMode, mode));

      const header = 'Segment Code,Segment Name,Intervention,IRC Reference,Quantity,Unit,Unit Rate (INR),Total (INR),Estimate Status,Rate Source,Approval Status';
      const lines = rows.map((r) =>
        [
          r.segmentCode,
          r.segmentName,
          r.intervention,
          r.ircReference,
          r.quantity,
          r.unit,
          r.unitRateInr,
          r.totalAmountInr,
          r.estimateStatus,
          r.rateSource,
          r.approvalStatus,
        ]
          .map(csvCell)
          .join(','),
      );
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="roadshield-${mode.toLowerCase()}-boq.csv"`);
      res.send([header, ...lines].join('\n'));
      return;
    }

    const segments = await loadSegmentsWithLatestAssessment(mode);
    const header =
      'Segment Code,Name,Road Name,Data Mode,Length (km),Risk Score,Risk Category,Evidence Confidence (%),Confidence Label,Priority Index,Hidden Risk Flag,Verification Status,Approval Status,Satellite Review';
    const lines = segments.map((s) =>
      [
        s.segmentCode,
        s.name,
        s.roadName,
        s.dataMode,
        s.lengthKm,
        s.latestAssessment?.riskScore ?? 'N/A',
        s.latestAssessment?.riskCategory ?? 'UNASSESSED',
        s.latestAssessment?.evidenceConfidence ?? 0,
        s.latestAssessment?.confidenceLabel ?? 'INSUFFICIENT',
        s.latestAssessment?.priorityIndex ?? 0,
        s.latestAssessment?.hiddenRiskFlag ? 'YES' : 'NO',
        s.verificationStatus,
        s.approvalStatus,
        s.satelliteReviewStatus,
      ]
        .map(csvCell)
        .join(','),
    );
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="roadshield-${mode.toLowerCase()}-segments.csv"`);
    res.send([header, ...lines].join('\n'));
  } catch (err) {
    console.error('Export error:', err);
    res.status(500).json({ error: 'Unable to export report.' });
  }
});

// ---------- SUPER ADMIN ROUTES ----------

app.get('/api/admin/users', requireAuth, requireRole('SUPER_ADMIN'), async (_req: AuthRequest, res: Response) => {
  try {
    const rows = await db
      .select({
        id: users.id,
        username: users.username,
        email: users.email,
        displayName: users.displayName,
        role: users.role,
        isActive: users.isActive,
        createdAt: users.createdAt,
        lastLoginAt: users.lastLoginAt,
      })
      .from(users)
      .orderBy(desc(users.createdAt));
    res.json({ users: rows });
  } catch (err) {
    console.error('Admin users error:', err);
    res.status(500).json({ error: 'Unable to load users.' });
  }
});

app.patch('/api/admin/users/:id/role', requireAuth, requireRole('SUPER_ADMIN'), async (req: AuthRequest, res: Response) => {
  const id = Number(req.params['id']);
  const schema = z.object({ role: z.enum(['DRIVER', 'ENGINEER', 'SUPER_ADMIN']) });
  const parsed = schema.safeParse(req.body);
  if (!Number.isInteger(id) || id <= 0 || !parsed.success) {
    res.status(400).json({ error: 'Invalid role update request.' });
    return;
  }
  try {
    const [target] = await db.select().from(users).where(eq(users.id, id)).limit(1);
    if (!target) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }
    const previousRole = target.role as UserRole;
    if (previousRole === 'SUPER_ADMIN' && parsed.data.role !== 'SUPER_ADMIN') {
      const activeAdmins = await db
        .select({ count: sql<number>`count(*)::int` })
        .from(users)
        .where(and(eq(users.role, 'SUPER_ADMIN'), eq(users.isActive, true)));
      if ((activeAdmins[0]?.count ?? 0) <= 1 && target.isActive) {
        res.status(400).json({ error: 'Cannot demote the last active Super Admin account.' });
        return;
      }
    }
    await db
      .update(users)
      .set({ role: parsed.data.role, updatedAt: new Date() })
      .where(eq(users.id, id));
    if (previousRole !== parsed.data.role) {
      guardianHub.disconnectUser(id, 'Account role updated');
    }

    await writeAuditLog({
      actorId: req.authUser!.id,
      actorLabel: req.authUser!.username || req.authUser!.email,
      actorRole: req.authUser!.role,
      action: 'USER_ROLE_CHANGED',
      resource: `users/${id}`,
      details: { targetEmail: target.email, from: previousRole, to: parsed.data.role },
    });
    res.json({ ok: true, id, role: parsed.data.role });
  } catch (err) {
    console.error('Role update error:', err);
    res.status(500).json({ error: 'Unable to update user role.' });
  }
});

app.patch('/api/admin/users/:id/status', requireAuth, requireRole('SUPER_ADMIN'), async (req: AuthRequest, res: Response) => {
  const id = Number(req.params['id']);
  const schema = z.object({ isActive: z.boolean() });
  const parsed = schema.safeParse(req.body);
  if (!Number.isInteger(id) || id <= 0 || !parsed.success) {
    res.status(400).json({ error: 'Invalid status update request.' });
    return;
  }
  if (id === req.authUser!.id && !parsed.data.isActive) {
    res.status(400).json({ error: 'You cannot deactivate your own active administrator account.' });
    return;
  }
  try {
    const [target] = await db.select().from(users).where(eq(users.id, id)).limit(1);
    if (!target) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }
    await db.update(users).set({ isActive: parsed.data.isActive, updatedAt: new Date() }).where(eq(users.id, id));
    if (!parsed.data.isActive) {
      await revokeAllSessionsForUser(id);
      guardianHub.disconnectUser(id, 'Account deactivated');
    }
    await writeAuditLog({
      actorId: req.authUser!.id,
      actorLabel: req.authUser!.username || req.authUser!.email,
      actorRole: req.authUser!.role,
      action: parsed.data.isActive ? 'USER_ACTIVATED' : 'USER_DEACTIVATED',
      resource: `users/${id}`,
    });
    res.json({ ok: true });
  } catch (err) {
    console.error('User status error:', err);
    res.status(500).json({ error: 'Unable to update account status.' });
  }
});

app.get('/api/admin/system-status', requireAuth, requireRole('SUPER_ADMIN'), async (_req: AuthRequest, res: Response) => {
  try {
    const start = Date.now();
    await pgPool.query('SELECT 1');
    const dbLatencyMs = Date.now() - start;

    const tableCounts = await Promise.all([
      db.select({ c: sql<number>`count(*)::int` }).from(users),
      db.select({ c: sql<number>`count(*)::int` }).from(roadSegments),
      db.select({ c: sql<number>`count(*)::int` }).from(evidenceObservations),
      db.select({ c: sql<number>`count(*)::int` }).from(riskAssessments),
      db.select({ c: sql<number>`count(*)::int` }).from(boqItems),
      db.select({ c: sql<number>`count(*)::int` }).from(auditLogs),
    ]);

    res.json({
      services: {
        database: { status: 'Connected', latencyMs: dbLatencyMs },
        googleMapsKey: { configured: Boolean(process.env['VITE_GOOGLE_MAPS_API_KEY']) },
        geminiApiKey: {
          configured: Boolean(process.env['GEMINI_API_KEY'] && process.env['GEMINI_API_KEY'] !== 'MY_GEMINI_API_KEY'),
        },
        authSessionSecret: getSessionSecretStatus(),
      },
      guardian: guardianHub.getDiagnostics(),
      tableCounts: {
        users: tableCounts[0][0]?.c ?? 0,
        roadSegments: tableCounts[1][0]?.c ?? 0,
        evidenceObservations: tableCounts[2][0]?.c ?? 0,
        riskAssessments: tableCounts[3][0]?.c ?? 0,
        boqItems: tableCounts[4][0]?.c ?? 0,
        auditLogs: tableCounts[5][0]?.c ?? 0,
      },
    });
  } catch (err) {
    console.error('System diagnostics error:', err);
    res.status(500).json({ error: 'Unable to load system diagnostics.' });
  }
});

app.get('/api/admin/audit-logs', requireAuth, requireRole('SUPER_ADMIN'), async (_req: AuthRequest, res: Response) => {
  try {
    const logs = await db
      .select()
      .from(auditLogs)
      .orderBy(desc(auditLogs.createdAt))
      .limit(100);
    res.json({ logs });
  } catch (err) {
    console.error('Audit logs error:', err);
    res.status(500).json({ error: 'Unable to load audit logs.' });
  }
});

// ---------- VITE / STATIC FRONTEND MOUNT ----------

function validateStartupConfig(): void {
  const secretStatus = getSessionSecretStatus();
  if (!secretStatus.configuredFromEnv) {
    console.warn(
      '[Config] AUTH_SESSION_SECRET is not set. Using a cryptographically random ephemeral key for this process; configure AUTH_SESSION_SECRET (32+ chars) in Secrets so sessions persist cleanly across restarts.',
    );
  } else if (!secretStatus.strongLength) {
    console.warn(
      '[Config] AUTH_SESSION_SECRET is shorter than 32 characters. Consider rotating to a stronger secret.',
    );
  }
  if (!process.env['VITE_GOOGLE_MAPS_API_KEY']) {
    console.warn('[Config] VITE_GOOGLE_MAPS_API_KEY is missing. Maps, Places, Routes, and Geocoding will show unavailable states.');
  }
  if (!process.env['GEMINI_API_KEY'] || process.env['GEMINI_API_KEY'] === 'MY_GEMINI_API_KEY') {
    console.warn('[Config] GEMINI_API_KEY is missing. AI Assistant routes will return 503 until configured.');
  }
}

async function startServer() {
  validateStartupConfig();
  const httpServer = http.createServer(app);
  guardianHub.attach(httpServer);

  // Periodically remove expired session rows without delaying startup
  const sessionPurgeTimer = setInterval(() => {
    void purgeExpiredSessions();
  }, 60 * 60 * 1000);
  sessionPurgeTimer.unref();

  if (process.env['NODE_ENV'] !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`RoadShield AI server listening on http://0.0.0.0:${PORT}`);
  });

  // Graceful shutdown for clean restarts and container stops
  let shuttingDown = false;
  const shutdown = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[Server] Received ${signal} — shutting down gracefully...`);
    clearInterval(sessionPurgeTimer);
    guardianHub.close();
    httpServer.close(() => {
      void pgPool.end().finally(() => process.exit(0));
    });
    setTimeout(() => process.exit(1), 10_000).unref();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

startServer().catch((err) => {
  console.error('Fatal server startup error:', err);
  process.exit(1);
});
