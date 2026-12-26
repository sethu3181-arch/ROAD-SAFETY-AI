import crypto from 'crypto';
import type { Request, Response, NextFunction } from 'express';
import { eq, and, gt, sql } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { users, authSessions, auditLogs, systemConfig } from '../db/schema.ts';
import { adminAuth } from '../lib/firebase-admin.ts';

export type UserRole = 'DRIVER' | 'ENGINEER' | 'SUPER_ADMIN';

export interface AuthUser {
  id: number;
  uid: string;
  username: string | null;
  email: string;
  displayName: string;
  role: UserRole;
  isActive: boolean;
}

export interface AuthRequest extends Request {
  authUser?: AuthUser;
  sessionTokenHash?: string;
}

const SESSION_DURATION_MS = 1000 * 60 * 60 * 24 * 7; // 7 days
const RAW_ENV_SESSION_SECRET = (process.env['AUTH_SESSION_SECRET'] || '').trim();
const SESSION_SECRET = RAW_ENV_SESSION_SECRET || crypto.randomBytes(32).toString('hex');

export function getSessionSecretStatus(): { configuredFromEnv: boolean; strongLength: boolean } {
  return {
    configuredFromEnv: Boolean(RAW_ENV_SESSION_SECRET),
    strongLength: RAW_ENV_SESSION_SECRET.length >= 32,
  };
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  if (!salt || !keyHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const keyBuf = Buffer.from(keyHex, 'hex');
  if (derived.length !== keyBuf.length) return false;
  return crypto.timingSafeEqual(derived, keyBuf);
}

export function hashSessionToken(token: string): string {
  return crypto.createHmac('sha256', SESSION_SECRET).update(token).digest('hex');
}

export function generateSessionToken(): string {
  return crypto.randomBytes(32).toString('base64url');
}

export function getInitialAdminUsername(): string {
  return (process.env['INITIAL_ADMIN_USERNAME'] || 'vetrivel').trim().toLowerCase();
}

export async function createServerSession(userId: number): Promise<{ token: string; expiresAt: Date }> {
  const token = generateSessionToken();
  const tokenHash = hashSessionToken(token);
  const expiresAt = new Date(Date.now() + SESSION_DURATION_MS);
  await db.insert(authSessions).values({ tokenHash, userId, expiresAt });
  return { token, expiresAt };
}

export async function revokeServerSession(tokenHash: string): Promise<void> {
  await db.delete(authSessions).where(eq(authSessions.tokenHash, tokenHash));
}

export async function revokeAllSessionsForUser(userId: number): Promise<void> {
  await db.delete(authSessions).where(eq(authSessions.userId, userId));
}

export async function purgeExpiredSessions(): Promise<void> {
  try {
    await db.delete(authSessions).where(sql`${authSessions.expiresAt} <= NOW()`);
  } catch (err) {
    console.error('Session cleanup error:', err);
  }
}

export async function writeAuditLog(params: {
  actorId?: number | null;
  actorLabel: string;
  actorRole: string;
  action: string;
  resource: string;
  details?: Record<string, unknown>;
}): Promise<void> {
  try {
    await db.insert(auditLogs).values({
      actorId: params.actorId ?? null,
      actorLabel: params.actorLabel,
      actorRole: params.actorRole,
      action: params.action,
      resource: params.resource,
      detailsJson: params.details ?? {},
    });
  } catch (err) {
    console.error('Audit log insert failed:', err);
  }
}

export async function hasSuperAdminAccount(): Promise<boolean> {
  const rows = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(users)
    .where(eq(users.role, 'SUPER_ADMIN'));
  return (rows[0]?.count ?? 0) > 0;
}

export async function isInitialAdminClaimed(): Promise<boolean> {
  const adminExists = await hasSuperAdminAccount();
  if (adminExists) return true;
  const rows = await db
    .select({ valueJson: systemConfig.valueJson })
    .from(systemConfig)
    .where(eq(systemConfig.key, 'initial_admin_claimed'))
    .limit(1);
  return Boolean(rows[0]);
}

function normalizeRole(role: string): UserRole {
  if (role === 'SUPER_ADMIN' || role === 'ENGINEER') return role;
  return 'DRIVER';
}

export async function resolveAuthFromToken(token: string): Promise<{ user: AuthUser; tokenHash?: string } | null> {
  if (!token) return null;

  // 1. Check custom server session token first (for username/password accounts)
  const tokenHash = hashSessionToken(token);
  const now = new Date();
  const sessionRows = await db
    .select({
      id: users.id,
      uid: users.uid,
      username: users.username,
      email: users.email,
      displayName: users.displayName,
      role: users.role,
      isActive: users.isActive,
    })
    .from(authSessions)
    .innerJoin(users, eq(authSessions.userId, users.id))
    .where(and(eq(authSessions.tokenHash, tokenHash), gt(authSessions.expiresAt, now)))
    .limit(1);

  if (sessionRows[0]) {
    const u = sessionRows[0];
    if (!u.isActive) return null;
    return {
      user: {
        id: u.id,
        uid: u.uid,
        username: u.username,
        email: u.email,
        displayName: u.displayName,
        role: normalizeRole(u.role),
        isActive: u.isActive,
      },
      tokenHash,
    };
  }

  // 2. Fallback: verify Firebase ID token (for Google Sign-In)
  try {
    const decoded = await adminAuth.verifyIdToken(token);
    const email = (decoded.email || `${decoded.uid}@firebase.local`).toLowerCase();
    const displayName = decoded.name || email.split('@')[0] || 'Driver';

    // Never auto-grant privileged role by username or email prefix — always default new users to DRIVER
    const upserted = await db
      .insert(users)
      .values({
        uid: decoded.uid,
        email,
        displayName,
        role: 'DRIVER',
        isActive: true,
        lastLoginAt: new Date(),
      })
      .onConflictDoUpdate({
        target: users.uid,
        set: {
          email,
          displayName,
          lastLoginAt: new Date(),
          updatedAt: new Date(),
        },
      })
      .returning({
        id: users.id,
        uid: users.uid,
        username: users.username,
        email: users.email,
        displayName: users.displayName,
        role: users.role,
        isActive: users.isActive,
      });

    const u = upserted[0];
    if (!u || !u.isActive) return null;
    return {
      user: {
        id: u.id,
        uid: u.uid,
        username: u.username,
        email: u.email,
        displayName: u.displayName,
        role: normalizeRole(u.role),
        isActive: u.isActive,
      },
    };
  } catch {
    return null;
  }
}

export async function requireAuth(req: AuthRequest, res: Response, next: NextFunction): Promise<void> {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required. Please sign in.' });
    return;
  }
  const token = header.slice('Bearer '.length).trim();
  try {
    const resolved = await resolveAuthFromToken(token);
    if (!resolved) {
      res.status(401).json({ error: 'Session expired or invalid. Please sign in again.' });
      return;
    }
    req.authUser = resolved.user;
    req.sessionTokenHash = resolved.tokenHash;
    next();
  } catch (err) {
    console.error('Auth verification error:', err);
    res.status(500).json({ error: 'Unable to verify authentication right now.' });
  }
}

export function requireRole(...allowedRoles: UserRole[]) {
  return (req: AuthRequest, res: Response, next: NextFunction): void => {
    if (!req.authUser) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    if (!allowedRoles.includes(req.authUser.role)) {
      void writeAuditLog({
        actorId: req.authUser.id,
        actorLabel: req.authUser.username || req.authUser.email,
        actorRole: req.authUser.role,
        action: 'ACCESS_DENIED',
        resource: req.originalUrl,
        details: { requiredRoles: allowedRoles, method: req.method },
      });
      res.status(403).json({
        error: 'Access denied. You do not have permission for this operation.',
      });
      return;
    }
    next();
  };
}
