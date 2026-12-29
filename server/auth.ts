import crypto from 'crypto';

export interface VerifiedUser {
  uid: string;
  email: string;
  displayName: string;
  username?: string;
  photoURL?: string;
  emailVerified: boolean;
}

export interface AuthError extends Error {
  status: number;
  code: string;
}

export function makeAuthError(
  message: string,
  status = 401,
  code = 'unauthorized',
): AuthError {
  const err = new Error(message) as AuthError;
  err.status = status;
  err.code = code;
  return err;
}

export function extractBearerToken(
  authHeader: string | string[] | undefined,
): string | null {
  if (!authHeader) return null;
  const value = Array.isArray(authHeader) ? authHeader[0] : authHeader;
  if (typeof value !== 'string') return null;
  const match = value.match(/^Bearer\s+(\S+)$/i);
  return match ? match[1].trim() : null;
}

const SCRYPT_KEY_LENGTH = 64;
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, SCRYPT_KEY_LENGTH).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  if (typeof password !== 'string' || typeof storedHash !== 'string') return false;
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  if (!salt || !keyHex) return false;
  try {
    const keyBuf = Buffer.from(keyHex, 'hex');
    const derived = crypto.scryptSync(password, salt, keyBuf.length);
    return keyBuf.length === derived.length && crypto.timingSafeEqual(keyBuf, derived);
  } catch {
    return false;
  }
}

export function generateSessionToken(): string {
  return crypto.randomBytes(32).toString('base64url');
}

export function hashSessionToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function getSessionExpiresAt(): Date {
  return new Date(Date.now() + SESSION_TTL_MS);
}

export function generateId(prefix = ''): string {
  const rand = crypto.randomBytes(12).toString('base64url');
  return prefix ? `${prefix}-${rand}` : rand;
}

export const VALID_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;
export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function sanitizeId(raw: string, fallbackPrefix = 'id'): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 128);
  return cleaned || generateId(fallbackPrefix);
}
