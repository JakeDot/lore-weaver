import { OAuth2Client } from 'google-auth-library';
import { EMAIL_RE, makeAuthError, normalizeEmail } from './auth.ts';
import type { GoogleIdentity } from './auth.ts';

const GOOGLE_ID_TOKEN_MAX_LENGTH = 16_000;
const clients = new Map<string, OAuth2Client>();

export async function verifyGoogleIdentityToken(
  idToken: string,
  clientId: string,
): Promise<GoogleIdentity> {
  if (!clientId.trim() || !idToken || idToken.length > GOOGLE_ID_TOKEN_MAX_LENGTH) {
    throw makeAuthError('Google sign-in is not configured or the credential is invalid.', 401, 'invalid_google_credential');
  }

  let payload;
  try {
    let client = clients.get(clientId);
    if (!client) {
      client = new OAuth2Client(clientId);
      clients.set(clientId, client);
    }
    const ticket = await client.verifyIdToken({ idToken, audience: clientId });
    payload = ticket.getPayload();
  } catch {
    throw makeAuthError('Google sign-in credential is invalid or expired.', 401, 'invalid_google_credential');
  }

  const rawEmail = payload?.email;
  if (
    !payload?.sub ||
    typeof rawEmail !== 'string' ||
    rawEmail.length > 254 ||
    !EMAIL_RE.test(rawEmail) ||
    payload.email_verified !== true
  ) {
    throw makeAuthError('Google must provide a verified public email address.', 401, 'unverified_google_email');
  }

  const displayName =
    typeof payload.name === 'string' ? payload.name.trim().slice(0, 120) : undefined;
  const photoURL =
    typeof payload.picture === 'string' &&
    payload.picture.startsWith('https://') &&
    payload.picture.length <= 2048
      ? payload.picture
      : undefined;

  return {
    subject: payload.sub,
    email: normalizeEmail(rawEmail),
    ...(displayName ? { displayName } : {}),
    ...(photoURL ? { photoURL } : {}),
  };
}
