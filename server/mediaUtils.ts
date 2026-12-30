import crypto from 'crypto';

export type AllowedImageMime = 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif';

export const ALLOWED_IMAGE_MIMES = new Set<AllowedImageMime>([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
]);

export const MAX_MEDIA_BYTES = 5 * 1024 * 1024; // 5 MiB binary limit
export const MAX_MEDIA_BASE64_CHARS = 7_000_000; // ~5.25 MiB base64 + data URL prefix
export const MEDIA_ID_RE = /^[a-f0-9]{24}$/i;

const MIME_TO_EXT: Record<AllowedImageMime, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
};

/**
 * Inspects binary magic bytes to determine real image type.
 * Strictly allows PNG, JPEG, WebP, and GIF; rejects SVG, HTML, scripts, and unknown formats.
 */
export function detectImageMimeFromBuffer(buf: Buffer): AllowedImageMime | null {
  if (!buf || buf.length < 12) return null;

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return 'image/png';
  }

  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return 'image/jpeg';
  }

  // GIF: GIF87a or GIF89a
  if (
    buf[0] === 0x47 &&
    buf[1] === 0x49 &&
    buf[2] === 0x46 &&
    buf[3] === 0x38 &&
    (buf[4] === 0x37 || buf[4] === 0x39) &&
    buf[5] === 0x61
  ) {
    return 'image/gif';
  }

  // WebP: RIFF....WEBP
  if (
    buf[0] === 0x52 &&
    buf[1] === 0x49 &&
    buf[2] === 0x46 &&
    buf[3] === 0x46 &&
    buf[8] === 0x57 &&
    buf[9] === 0x45 &&
    buf[10] === 0x42 &&
    buf[11] === 0x50
  ) {
    return 'image/webp';
  }

  return null;
}

export function isAllowedImageMime(value: unknown): value is AllowedImageMime {
  return typeof value === 'string' && ALLOWED_IMAGE_MIMES.has(value as AllowedImageMime);
}

export function sanitizeMediaFilename(rawFilename: string | undefined, mimeType: AllowedImageMime): string {
  const ext = MIME_TO_EXT[mimeType];
  const base = (rawFilename || '')
    .trim()
    .replace(/^.*[\\/]/, '')
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 100);
  if (!base) {
    return `illustration.${ext}`;
  }
  const lower = base.toLowerCase();
  if (
    lower.endsWith('.png') ||
    lower.endsWith('.jpg') ||
    lower.endsWith('.jpeg') ||
    lower.endsWith('.webp') ||
    lower.endsWith('.gif')
  ) {
    const stem = base.replace(/\.[a-z0-9]+$/i, '') || 'illustration';
    return `${stem}.${ext}`;
  }
  return `${base}.${ext}`;
}

export function computeMediaSha256(buf: Buffer): string {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

export type ParsedImageResult =
  | {
      ok: true;
      buffer: Buffer;
      mimeType: AllowedImageMime;
      filename: string;
      sizeBytes: number;
      sha256: string;
    }
  | {
      ok: false;
      error: string;
      status: number;
    };

export function parseAndValidateImagePayload(input: {
  dataUrl?: unknown;
  base64?: unknown;
  filename?: unknown;
}): ParsedImageResult {
  let rawBase64 = '';

  if (typeof input.dataUrl === 'string' && input.dataUrl.trim()) {
    const trimmed = input.dataUrl.trim();
    if (trimmed.length > MAX_MEDIA_BASE64_CHARS) {
      return {
        ok: false,
        error: 'Image exceeds the 5 MB maximum upload size.',
        status: 413,
      };
    }
    const commaIdx = trimmed.indexOf(',');
    if (!trimmed.startsWith('data:') || commaIdx < 0) {
      return {
        ok: false,
        error: 'Invalid image data URL format.',
        status: 400,
      };
    }
    const header = trimmed.slice(0, commaIdx).toLowerCase();
    if (!header.includes(';base64')) {
      return {
        ok: false,
        error: 'Image data URL must be base64-encoded.',
        status: 400,
      };
    }
    if (header.includes('svg')) {
      return {
        ok: false,
        error: 'SVG images are not permitted. Please upload PNG, JPEG, WebP, or GIF.',
        status: 400,
      };
    }
    rawBase64 = trimmed.slice(commaIdx + 1);
  } else if (typeof input.base64 === 'string' && input.base64.trim()) {
    rawBase64 = input.base64.trim();
    if (rawBase64.length > MAX_MEDIA_BASE64_CHARS) {
      return {
        ok: false,
        error: 'Image exceeds the 5 MB maximum upload size.',
        status: 413,
      };
    }
  } else {
    return {
      ok: false,
      error: 'An image dataUrl or base64 payload is required.',
      status: 400,
    };
  }

  const normalizedB64 = rawBase64.replace(/\s+/g, '');
  if (!normalizedB64 || !/^[A-Za-z0-9+/=]+$/.test(normalizedB64)) {
    return {
      ok: false,
      error: 'Image payload contains invalid base64 encoding.',
      status: 400,
    };
  }

  const buffer = Buffer.from(normalizedB64, 'base64');
  if (buffer.length === 0) {
    return {
      ok: false,
      error: 'Uploaded image is empty.',
      status: 400,
    };
  }
  if (buffer.length > MAX_MEDIA_BYTES) {
    return {
      ok: false,
      error: 'Image exceeds the 5 MB maximum size limit.',
      status: 413,
    };
  }

  const sniffedMime = detectImageMimeFromBuffer(buffer);
  if (!sniffedMime) {
    return {
      ok: false,
      error: 'Unsupported or corrupted image file. Only PNG, JPEG, WebP, and GIF images are allowed.',
      status: 400,
    };
  }

  const rawName = typeof input.filename === 'string' ? input.filename : undefined;
  return {
    ok: true,
    buffer,
    mimeType: sniffedMime,
    filename: sanitizeMediaFilename(rawName, sniffedMime),
    sizeBytes: buffer.length,
    sha256: computeMediaSha256(buffer),
  };
}
