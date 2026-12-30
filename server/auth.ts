import crypto from 'crypto';
import { domainToASCII, domainToUnicode } from 'url';
import type { UserRole } from '../src/types/story.ts';

export interface VerifiedUser {
  uid: string;
  email: string;
  displayName: string;
  username?: string;
  photoURL?: string;
  customPhotoURL?: string;
  role: UserRole;
  emailVerified: boolean;
}

export interface GoogleIdentity {
  subject: string;
  email: string;
  displayName?: string;
  photoURL?: string;
}

export function isAdmin(user: VerifiedUser | null | undefined): boolean {
  return user?.role === 'admin';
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
  if (typeof password !== 'string' || !password.trim() || typeof storedHash !== 'string') {
    return false;
  }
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

/**
 * Normalizes an email address into lowercase canonical form with IDN domains
 * converted to Punycode (ASCII / A-label via IDNA/UTS #46).
 */
export function normalizeEmail(raw: string): string {
  const trimmed = raw.trim();
  const atIdx = trimmed.lastIndexOf('@');
  if (atIdx <= 0 || atIdx === trimmed.length - 1) {
    return trimmed.toLowerCase();
  }
  const local = trimmed.slice(0, atIdx).toLowerCase();
  const domainRaw = trimmed.slice(atIdx + 1).trim();
  const asciiDomain = domainToASCII(domainRaw).toLowerCase();
  const domain = asciiDomain || domainRaw.toLowerCase();
  return `${local}@${domain}`;
}

/**
 * Returns canonical punycode and (if distinct) Unicode domain variants so
 * lookups seamlessly match records stored before punycode normalization.
 */
export function getEmailLookupVariants(raw: string): string[] {
  const canonical = normalizeEmail(raw);
  const atIdx = canonical.lastIndexOf('@');
  if (atIdx <= 0 || atIdx === canonical.length - 1) {
    return [canonical];
  }
  const local = canonical.slice(0, atIdx);
  const domain = canonical.slice(atIdx + 1);
  const unicodeDomain = domainToUnicode(domain).toLowerCase();
  const variants = new Set<string>([canonical]);
  if (unicodeDomain) {
    variants.add(`${local}@${unicodeDomain}`);
  }
  return Array.from(variants);
}

export function sanitizeId(raw: string, fallbackPrefix = 'id'): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 128);
  return cleaned || generateId(fallbackPrefix);
}
