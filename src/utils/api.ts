import { getSessionToken } from './sessionToken';

export class ApiError extends Error {
  status: number;
  code?: string;
  retryAfterSeconds?: number;

  constructor(
    message: string,
    status: number,
    code?: string,
    retryAfterSeconds?: number,
  ) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

function parseRetryAfterSeconds(headerValue: string | null): number | undefined {
  if (!headerValue) return undefined;
  const trimmed = headerValue.trim();
  if (!trimmed) return undefined;
  if (/^\d+$/.test(trimmed)) {
    const secs = Number(trimmed);
    return Number.isFinite(secs) && secs >= 0 ? secs : undefined;
  }
  const targetMs = Date.parse(trimmed);
  if (!Number.isNaN(targetMs)) {
    return Math.max(0, Math.ceil((targetMs - Date.now()) / 1000));
  }
  return undefined;
}

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

export async function apiRequest<T = Record<string, unknown>>(
  method: HttpMethod,
  url: string,
  body?: unknown,
  signal?: AbortSignal,
): Promise<T> {
  const headers: Record<string, string> = {};
  const hasBody = body !== undefined && method !== 'GET' && method !== 'DELETE';
  if (hasBody) {
    headers['Content-Type'] = 'application/json';
  }

  const sessionToken = getSessionToken();
  if (sessionToken) {
    headers.Authorization = `Bearer ${sessionToken}`;
  }

  const res = await fetch(url, {
    method,
    headers,
    signal,
    body: hasBody ? JSON.stringify(body) : undefined,
  });

  const retryAfterSeconds = parseRetryAfterSeconds(res.headers.get('retry-after'));
  const rawText = await res.text();
  let data: Record<string, unknown> | null = null;

  if (rawText.trim()) {
    try {
      data = JSON.parse(rawText) as Record<string, unknown>;
    } catch {
      const looksLikeHtml = /^\s*</.test(rawText);
      if (res.status === 413) {
        throw new ApiError(
          'Audio or story payload exceeded the server size limit. Try a shorter clip.',
          413,
          'payload_too_large',
          retryAfterSeconds,
        );
      }
      if (looksLikeHtml || !res.ok) {
        throw new ApiError(
          `Server returned an unexpected ${res.status || ''} response. Please retry in a moment.`.replace(
            /\s+/g,
            ' ',
          ),
          res.status || 500,
          undefined,
          retryAfterSeconds,
        );
      }
      throw new Error('Server returned an invalid response format.');
    }
  }

  if (!res.ok) {
    const code = data && typeof data.code === 'string' ? data.code : undefined;
    const errMsg =
      data && typeof data.error === 'string'
        ? data.error
        : res.status === 401
          ? 'Your session has expired or could not be verified. Please sign in again.'
          : res.status === 429
            ? 'Rate limit reached. Please wait a moment before retrying.'
            : `Request failed (${res.status}).`;
    throw new ApiError(errMsg, res.status, code, retryAfterSeconds);
  }

  return (data ?? {}) as T;
}

export async function postJson<T = Record<string, unknown>>(
  url: string,
  body: unknown,
  signal?: AbortSignal,
): Promise<T> {
  return apiRequest<T>('POST', url, body, signal);
}
