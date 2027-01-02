import type { Request, Response, NextFunction } from 'express';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { adminAuth } from '../lib/firebase-admin.ts';
import { getOrCreateUser } from '../db/queries.ts';
import type { users } from '../db/schema.ts';

export type DbUser = typeof users.$inferSelect;

export interface AuthRequest extends Request {
  user?: DecodedIdToken;
  dbUser?: DbUser;
}

export function getClientIp(req: Request): string {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.trim()) {
    return fwd.split(',')[0].trim().slice(0, 64);
  }
  return (req.ip || req.socket.remoteAddress || 'unknown').slice(0, 64);
}

/**
 * Verifies the Firebase ID token, resolves the corresponding database account,
 * and rejects suspended accounts across all protected API routes.
 */
export const requireAuth = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Unauthorized: Missing authentication token' });
    return;
  }

  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    res.status(401).json({ error: 'Unauthorized: Empty authentication token' });
    return;
  }

  let decoded: DecodedIdToken;
  try {
    decoded = await adminAuth.verifyIdToken(token);
  } catch (error) {
    console.error('Error verifying Firebase ID token:', error);
    res.status(401).json({ error: 'Unauthorized: Invalid or expired session token' });
    return;
  }

  req.user = decoded;

  try {
    const email = decoded.email ?? `${decoded.uid}@user.local`;
    const name = typeof decoded.name === 'string' ? decoded.name : undefined;
    const dbUser = await getOrCreateUser(decoded.uid, email, name);

    if (dbUser.isSuspended) {
      res.status(403).json({
        error: 'Your account has been suspended by an administrator. Contact your admin to restore access.',
        code: 'ACCOUNT_SUSPENDED',
      });
      return;
    }

    req.dbUser = dbUser;
    next();
  } catch (error) {
    console.error('Error resolving authenticated user account:', error);
    res.status(500).json({ error: 'Unable to verify account status.' });
  }
};

/**
 * Enforces server-side Administrator role verification after requireAuth.
 */
export const requireAdmin = (req: AuthRequest, res: Response, next: NextFunction): void => {
  if (!req.dbUser) {
    res.status(401).json({ error: 'Unauthorized: Authentication required.' });
    return;
  }

  if (req.dbUser.role !== 'admin' || req.dbUser.isSuspended) {
    res.status(403).json({
      error: 'Forbidden: Administrator privileges are required to access this resource.',
      code: 'ADMIN_REQUIRED',
    });
    return;
  }

  // Prevent intermediate proxies or browsers from caching privileged admin responses
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.setHeader('Pragma', 'no-cache');
  next();
};

/**
 * Lightweight in-memory sliding-window rate limiter for Admin API routes.
 */
const rateBuckets = new Map<string, number[]>();

export function createAdminRateLimiter(options: { windowMs: number; maxRequests: number }) {
  const { windowMs, maxRequests } = options;

  return (req: AuthRequest, res: Response, next: NextFunction): void => {
    const now = Date.now();
    const key = `${req.user?.uid ?? getClientIp(req)}:${req.method === 'GET' ? 'read' : 'write'}`;
    const timestamps = (rateBuckets.get(key) ?? []).filter((ts) => now - ts < windowMs);

    if (timestamps.length >= maxRequests) {
      res.status(429).json({
        error: 'Too many admin requests. Please wait a moment before trying again.',
      });
      return;
    }

    timestamps.push(now);
    rateBuckets.set(key, timestamps);

    // Occasional cleanup to keep memory bounded
    if (rateBuckets.size > 500) {
      for (const [bucketKey, list] of rateBuckets.entries()) {
        if (list.every((ts) => now - ts >= windowMs)) {
          rateBuckets.delete(bucketKey);
        }
      }
    }

    next();
  };
}
