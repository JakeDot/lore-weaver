import crypto from 'crypto';

export function createGuestIdentifier(
  secret: string,
  password: string | undefined,
  ipAddress: string,
): string {
  const passwordValue =
    typeof password === 'string' && password.length > 0 ? password : undefined;
  const usesPassword = passwordValue !== undefined;
  const digest = crypto
    .createHmac('sha256', secret)
    .update(usesPassword ? 'playground-password\0' : 'playground-ip\0')
    .update(passwordValue ?? ipAddress)
    .digest('hex')
    .slice(0, 10);
  return `Guest${usesPassword ? '!!' : '!'}${digest}`;
}
