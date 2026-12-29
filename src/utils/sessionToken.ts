/**
 * In-memory Bearer session token storage.
 * Kept strictly in module memory rather than localStorage/sessionStorage
 * to avoid persisting credentials in browser storage accessible to XSS.
 */
let activeSessionToken: string | null = null;

export function getSessionToken(): string | null {
  return activeSessionToken;
}

export function setSessionToken(token: string | null): void {
  activeSessionToken = token && token.trim() ? token.trim() : null;
}

export function clearSessionToken(): void {
  activeSessionToken = null;
}
