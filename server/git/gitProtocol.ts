import crypto from 'crypto';
import zlib from 'zlib';

export type GitObjectType = 'commit' | 'tree' | 'blob' | 'tag';

export interface StoredGitObject {
  hash: string;
  type: GitObjectType;
  content: Buffer;
}

export interface GitTreeEntry {
  mode: string; // '40000' for directory, '100644' for file, '100755' for exec
  name: string;
  hash: string; // 40-char lowercase hex
}

export interface ParsedGitCommit {
  tree: string;
  parents: string[];
  author: string;
  committer: string;
  message: string;
}

export interface ParsedGitTag {
  object: string;
  objectType: GitObjectType;
  tag: string;
  tagger: string;
  message: string;
}

export const ZERO_HASH = '0'.repeat(40);
export const GIT_HASH_RE = /^[0-9a-f]{40}$/;

export const MAX_PACK_BYTES = 24 * 1024 * 1024; // 24 MB
export const MAX_PACK_OBJECTS = 2500;
export const MAX_OBJECT_BYTES = 12 * 1024 * 1024; // 12 MB
export const MAX_DELTA_DEPTH = 32;

const OBJ_COMMIT = 1;
const OBJ_TREE = 2;
const OBJ_BLOB = 3;
const OBJ_TAG = 4;
const OBJ_OFS_DELTA = 6;
const OBJ_REF_DELTA = 7;

export function hashGitObject(type: GitObjectType, content: Buffer): string {
  const header = Buffer.from(`${type} ${content.length}\0`, 'utf8');
  return crypto.createHash('sha1').update(header).update(content).digest('hex');
}

export function makeGitObject(type: GitObjectType, content: Buffer): StoredGitObject {
  return {
    hash: hashGitObject(type, content),
    type,
    content,
  };
}

function treeSortKey(entry: GitTreeEntry): Buffer {
  const normalizedName = entry.mode === '40000' ? `${entry.name}/` : entry.name;
  return Buffer.from(normalizedName, 'utf8');
}

export function normalizeTreeMode(mode: string): string {
  const trimmed = mode.replace(/^0+/, '');
  if (trimmed === '40000') return '40000';
  if (trimmed === '100755') return '100755';
  if (trimmed === '120000') return '120000';
  return '100644';
}

export function buildTreeBuffer(entries: GitTreeEntry[]): Buffer {
  const normalized = entries.map((e) => ({
    mode: normalizeTreeMode(e.mode),
    name: e.name,
    hash: e.hash.toLowerCase(),
  }));

  normalized.sort((a, b) => Buffer.compare(treeSortKey(a), treeSortKey(b)));

  const parts: Buffer[] = [];
  for (const entry of normalized) {
    if (!GIT_HASH_RE.test(entry.hash)) {
      throw new Error(`Invalid tree entry hash for ${entry.name}`);
    }
    if (!entry.name || entry.name.includes('/') || entry.name.includes('\0')) {
      throw new Error(`Invalid tree entry name: ${entry.name}`);
    }
    parts.push(Buffer.from(`${entry.mode} ${entry.name}\0`, 'utf8'));
    parts.push(Buffer.from(entry.hash, 'hex'));
  }
  return Buffer.concat(parts);
}

export function parseTreeBuffer(buf: Buffer): GitTreeEntry[] {
  const entries: GitTreeEntry[] = [];
  let offset = 0;
  while (offset < buf.length) {
    const spaceIdx = buf.indexOf(0x20, offset);
    if (spaceIdx === -1) break;
    const mode = normalizeTreeMode(buf.subarray(offset, spaceIdx).toString('utf8'));
    const nulIdx = buf.indexOf(0x00, spaceIdx + 1);
    if (nulIdx === -1 || nulIdx + 21 > buf.length) break;
    const name = buf.subarray(spaceIdx + 1, nulIdx).toString('utf8');
    const hash = buf.subarray(nulIdx + 1, nulIdx + 21).toString('hex');
    entries.push({ mode, name, hash });
    offset = nulIdx + 21;
  }
  return entries;
}

export function formatGitIdent(name: string, email: string, timestampMs = Date.now()): string {
  const cleanName = (name || 'Lore Weaver').replace(/[<> \r\n]+/g, ' ').trim() || 'Lore Weaver';
  const cleanEmail = (email || 'git@lore-weaver.local').replace(/[<> \r\n]+/g, '').trim() || 'git@lore-weaver.local';
  const seconds = Math.floor(timestampMs / 1000);
  return `${cleanName} <${cleanEmail}> ${seconds} +0000`;
}

export function buildCommitBuffer(input: {
  tree: string;
  parents?: string[];
  author: string;
  committer?: string;
  message: string;
}): Buffer {
  const lines: string[] = [`tree ${input.tree}`];
  for (const parent of input.parents ?? []) {
    if (GIT_HASH_RE.test(parent)) {
      lines.push(`parent ${parent}`);
    }
  }
  lines.push(`author ${input.author}`);
  lines.push(`committer ${input.committer || input.author}`);
  const msg = input.message.endsWith('\n') ? input.message : `${input.message}\n`;
  return Buffer.from(`${lines.join('\n')}\n\n${msg}`, 'utf8');
}

export function parseCommitBuffer(buf: Buffer): ParsedGitCommit {
  const text = buf.toString('utf8');
  const sepIdx = text.indexOf('\n\n');
  const headerPart = sepIdx >= 0 ? text.slice(0, sepIdx) : text;
  const message = sepIdx >= 0 ? text.slice(sepIdx + 2) : '';

  let tree = '';
  const parents: string[] = [];
  let author = '';
  let committer = '';

  for (const line of headerPart.split('\n')) {
    if (line.startsWith('tree ')) {
      tree = line.slice(5).trim();
    } else if (line.startsWith('parent ')) {
      parents.push(line.slice(7).trim());
    } else if (line.startsWith('author ')) {
      author = line.slice(7).trim();
    } else if (line.startsWith('committer ')) {
      committer = line.slice(10).trim();
    }
  }

  return { tree, parents, author, committer, message };
}

export function buildTagBuffer(input: {
  object: string;
  objectType: GitObjectType;
  tag: string;
  tagger: string;
  message: string;
}): Buffer {
  const msg = input.message.endsWith('\n') ? input.message : `${input.message}\n`;
  const text = [
    `object ${input.object}`,
    `type ${input.objectType}`,
    `tag ${input.tag}`,
    `tagger ${input.tagger}`,
    '',
    msg,
  ].join('\n');
  return Buffer.from(text, 'utf8');
}

export function parseTagBuffer(buf: Buffer): ParsedGitTag {
  const text = buf.toString('utf8');
  const sepIdx = text.indexOf('\n\n');
  const headerPart = sepIdx >= 0 ? text.slice(0, sepIdx) : text;
  const message = sepIdx >= 0 ? text.slice(sepIdx + 2) : '';

  let object = '';
  let objectType: GitObjectType = 'commit';
  let tag = '';
  let tagger = '';

  for (const line of headerPart.split('\n')) {
    if (line.startsWith('object ')) object = line.slice(7).trim();
    else if (line.startsWith('type ')) {
      const t = line.slice(5).trim();
      if (t === 'commit' || t === 'tree' || t === 'blob' || t === 'tag') {
        objectType = t;
      }
    } else if (line.startsWith('tag ')) tag = line.slice(4).trim();
    else if (line.startsWith('tagger ')) tagger = line.slice(7).trim();
  }

  return { object, objectType, tag, tagger, message };
}

// --- Pkt-Line Wire Helpers ---

export function pktLine(data: string | Buffer): Buffer {
  const payload = typeof data === 'string' ? Buffer.from(data, 'utf8') : data;
  const totalLen = payload.length + 4;
  if (totalLen > 65520) {
    throw new Error('Pkt-line payload exceeds 65516 bytes');
  }
  const lenHex = totalLen.toString(16).padStart(4, '0');
  return Buffer.concat([Buffer.from(lenHex, 'ascii'), payload]);
}

export function pktFlush(): Buffer {
  return Buffer.from('0000', 'ascii');
}

export function pktSideband(band: 1 | 2 | 3, data: Buffer | string): Buffer {
  const payload = typeof data === 'string' ? Buffer.from(data, 'utf8') : data;
  const chunks: Buffer[] = [];
  const maxChunk = 65510;
  for (let offset = 0; offset < payload.length; offset += maxChunk) {
    const slice = payload.subarray(offset, offset + maxChunk);
    chunks.push(pktLine(Buffer.concat([Buffer.from([band]), slice])));
  }
  return Buffer.concat(chunks);
}

export interface ParsedPktResult {
  lines: Array<Buffer | null>; // null indicates a flush packet (0000)
  bytesConsumed: number;
}

export function parsePktLines(buf: Buffer, stopAfterFirstFlush = false): ParsedPktResult {
  const lines: Array<Buffer | null> = [];
  let offset = 0;

  while (offset + 4 <= buf.length) {
    const hex = buf.subarray(offset, offset + 4).toString('ascii');
    if (!/^[0-9a-fA-F]{4}$/.test(hex)) {
      break;
    }
    const len = parseInt(hex, 16);
    if (len === 0) {
      lines.push(null);
      offset += 4;
      if (stopAfterFirstFlush) break;
      continue;
    }
    if (len === 1 || len === 2) {
      // delim / response-end pkt
      offset += 4;
      continue;
    }
    if (len < 4 || offset + len > buf.length) {
      break;
    }
    lines.push(buf.subarray(offset + 4, offset + len));
    offset += len;
  }

  return { lines, bytesConsumed: offset };
}

// --- Packfile v2 Builder ---

function objectTypeToPackCode(type: GitObjectType): number {
  switch (type) {
    case 'commit':
      return OBJ_COMMIT;
    case 'tree':
      return OBJ_TREE;
    case 'blob':
      return OBJ_BLOB;
    case 'tag':
      return OBJ_TAG;
  }
}

function packCodeToObjectType(code: number): GitObjectType | null {
  switch (code) {
    case OBJ_COMMIT:
      return 'commit';
    case OBJ_TREE:
      return 'tree';
    case OBJ_BLOB:
      return 'blob';
    case OBJ_TAG:
      return 'tag';
    default:
      return null;
  }
}

function encodePackObjectHeader(typeCode: number, size: number): Buffer {
  const bytes: number[] = [];
  let remaining = size;
  let first = ((typeCode & 0x07) << 4) | (remaining & 0x0f);
  remaining = Math.floor(remaining / 16);
  if (remaining > 0) first |= 0x80;
  bytes.push(first);

  while (remaining > 0) {
    let next = remaining & 0x7f;
    remaining = Math.floor(remaining / 128);
    if (remaining > 0) next |= 0x80;
    bytes.push(next);
  }
  return Buffer.from(bytes);
}

export function buildPackfile(objects: StoredGitObject[]): Buffer {
  const seen = new Set<string>();
  const unique: StoredGitObject[] = [];
  for (const obj of objects) {
    if (!seen.has(obj.hash)) {
      seen.add(obj.hash);
      unique.push(obj);
    }
  }

  const header = Buffer.alloc(12);
  header.write('PACK', 0, 'ascii');
  header.writeUInt32BE(2, 4);
  header.writeUInt32BE(unique.length, 8);

  const chunks: Buffer[] = [header];
  for (const obj of unique) {
    chunks.push(encodePackObjectHeader(objectTypeToPackCode(obj.type), obj.content.length));
    chunks.push(zlib.deflateSync(obj.content));
  }

  const body = Buffer.concat(chunks);
  const checksum = crypto.createHash('sha1').update(body).digest();
  return Buffer.concat([body, checksum]);
}

// --- Packfile v2 Parser (including OFS_DELTA & REF_DELTA) ---

function readDeltaSize(delta: Buffer, startOffset: number): { size: number; nextOffset: number } {
  let offset = startOffset;
  let size = 0;
  let shift = 0;
  while (offset < delta.length) {
    const byte = delta[offset++];
    size += (byte & 0x7f) * Math.pow(2, shift);
    shift += 7;
    if ((byte & 0x80) === 0) {
      return { size, nextOffset: offset };
    }
    if (shift > 35) {
      throw new Error('Delta varint size overflow');
    }
  }
  throw new Error('Unexpected end of delta header');
}

export function applyGitDelta(base: Buffer, delta: Buffer): Buffer {
  let offset = 0;
  const srcInfo = readDeltaSize(delta, offset);
  offset = srcInfo.nextOffset;
  if (srcInfo.size !== base.length) {
    throw new Error(`Delta base size mismatch: expected ${srcInfo.size}, got ${base.length}`);
  }

  const dstInfo = readDeltaSize(delta, offset);
  offset = dstInfo.nextOffset;
  if (dstInfo.size > MAX_OBJECT_BYTES) {
    throw new Error('Delta target exceeds maximum allowed object size');
  }

  const out = Buffer.allocUnsafe(dstInfo.size);
  let outPos = 0;

  while (offset < delta.length) {
    const cmd = delta[offset++];
    if (cmd & 0x80) {
      let cpOff = 0;
      let cpSize = 0;
      if (cmd & 0x01) cpOff |= delta[offset++];
      if (cmd & 0x02) cpOff |= delta[offset++] << 8;
      if (cmd & 0x04) cpOff |= delta[offset++] << 16;
      if (cmd & 0x08) cpOff += delta[offset++] * 0x1000000;
      if (cmd & 0x10) cpSize |= delta[offset++];
      if (cmd & 0x20) cpSize |= delta[offset++] << 8;
      if (cmd & 0x40) cpSize |= delta[offset++] << 16;
      if (cpSize === 0) cpSize = 0x10000;

      if (cpOff < 0 || cpOff + cpSize > base.length || outPos + cpSize > out.length) {
        throw new Error('Delta copy instruction out of bounds');
      }
      base.copy(out, outPos, cpOff, cpOff + cpSize);
      outPos += cpSize;
    } else if (cmd > 0) {
      if (offset + cmd > delta.length || outPos + cmd > out.length) {
        throw new Error('Delta insert instruction out of bounds');
      }
      delta.copy(out, outPos, offset, offset + cmd);
      offset += cmd;
      outPos += cmd;
    } else {
      throw new Error('Invalid delta opcode 0x00');
    }
  }

  if (outPos !== dstInfo.size) {
    throw new Error(`Delta output size mismatch: expected ${dstInfo.size}, got ${outPos}`);
  }
  return out;
}

interface RawPackEntry {
  entryOffset: number;
  typeCode: number;
  data: Buffer;
  baseOffset?: number;
  baseHash?: string;
}

export async function parsePackfile(
  pack: Buffer,
  resolveExternalBase: (hash: string) => Promise<StoredGitObject | null>,
): Promise<StoredGitObject[]> {
  if (pack.length === 0) {
    return [];
  }
  if (pack.length > MAX_PACK_BYTES) {
    throw new Error('Incoming Git packfile exceeds maximum allowed size');
  }
  if (pack.length < 32) {
    throw new Error('Incoming Git packfile is truncated');
  }
  if (pack.subarray(0, 4).toString('ascii') !== 'PACK') {
    throw new Error('Invalid Git packfile signature');
  }
  const version = pack.readUInt32BE(4);
  if (version !== 2 && version !== 3) {
    throw new Error(`Unsupported Git packfile version: ${version}`);
  }
  const objectCount = pack.readUInt32BE(8);
  if (objectCount > MAX_PACK_OBJECTS) {
    throw new Error(`Packfile contains too many objects (${objectCount} > ${MAX_PACK_OBJECTS})`);
  }

  // Verify SHA-1 trailer
  const body = pack.subarray(0, pack.length - 20);
  const expectedChecksum = pack.subarray(pack.length - 20);
  const actualChecksum = crypto.createHash('sha1').update(body).digest();
  if (!crypto.timingSafeEqual(expectedChecksum, actualChecksum)) {
    throw new Error('Git packfile checksum verification failed');
  }

  const rawEntries: RawPackEntry[] = [];
  let offset = 12;

  for (let i = 0; i < objectCount; i += 1) {
    if (offset >= body.length) {
      throw new Error('Unexpected end of Git packfile entries');
    }
    const entryOffset = offset;
    let c = body[offset++];
    const typeCode = (c >> 4) & 0x07;
    let expectedSize = c & 0x0f;
    let shift = 4;
    while (c & 0x80) {
      if (offset >= body.length) throw new Error('Truncated pack object size header');
      c = body[offset++];
      expectedSize += (c & 0x7f) * Math.pow(2, shift);
      shift += 7;
      if (shift > 35) throw new Error('Pack object size header overflow');
    }
    if (expectedSize > MAX_OBJECT_BYTES) {
      throw new Error(`Pack object exceeds maximum allowed size (${MAX_OBJECT_BYTES} bytes)`);
    }

    let baseOffset: number | undefined;
    let baseHash: string | undefined;

    if (typeCode === OBJ_OFS_DELTA) {
      if (offset >= body.length) throw new Error('Truncated OFS_DELTA header');
      let b = body[offset++];
      let negOffset = b & 0x7f;
      while (b & 0x80) {
        if (offset >= body.length) throw new Error('Truncated OFS_DELTA offset');
        b = body[offset++];
        negOffset = ((negOffset + 1) << 7) | (b & 0x7f);
      }
      baseOffset = entryOffset - negOffset;
      if (baseOffset < 12 || baseOffset >= entryOffset) {
        throw new Error('Invalid OFS_DELTA base offset');
      }
    } else if (typeCode === OBJ_REF_DELTA) {
      if (offset + 20 > body.length) throw new Error('Truncated REF_DELTA base hash');
      baseHash = body.subarray(offset, offset + 20).toString('hex');
      offset += 20;
    }

    const inflated = zlib.inflateSync(body.subarray(offset), {
      info: true,
      maxOutputLength: MAX_OBJECT_BYTES,
    }) as unknown as { buffer: Buffer; engine: { bytesWritten: number } };

    const consumed = inflated.engine.bytesWritten;
    if (!consumed || consumed <= 0) {
      throw new Error('Failed to advance packfile stream after inflate');
    }
    offset += consumed;

    rawEntries.push({
      entryOffset,
      typeCode,
      data: inflated.buffer,
      baseOffset,
      baseHash,
    });
  }

  const resolvedByOffset = new Map<number, StoredGitObject>();
  const resolvedByHash = new Map<string, StoredGitObject>();
  const results: StoredGitObject[] = [];

  // First pass: direct non-delta objects
  const pendingDeltas: RawPackEntry[] = [];
  for (const entry of rawEntries) {
    const directType = packCodeToObjectType(entry.typeCode);
    if (directType) {
      const obj = makeGitObject(directType, entry.data);
      resolvedByOffset.set(entry.entryOffset, obj);
      resolvedByHash.set(obj.hash, obj);
      results.push(obj);
    } else if (entry.typeCode === OBJ_OFS_DELTA || entry.typeCode === OBJ_REF_DELTA) {
      pendingDeltas.push(entry);
    } else {
      throw new Error(`Unsupported Git pack object type: ${entry.typeCode}`);
    }
  }

  // Iterative resolution of delta objects (bounded by MAX_DELTA_DEPTH passes)
  let remaining = pendingDeltas;
  let pass = 0;
  while (remaining.length > 0 && pass < MAX_DELTA_DEPTH) {
    pass += 1;
    const nextRemaining: RawPackEntry[] = [];
    for (const entry of remaining) {
      let baseObj: StoredGitObject | null | undefined;
      if (entry.typeCode === OBJ_OFS_DELTA && entry.baseOffset !== undefined) {
        baseObj = resolvedByOffset.get(entry.baseOffset);
      } else if (entry.typeCode === OBJ_REF_DELTA && entry.baseHash) {
        baseObj =
          resolvedByHash.get(entry.baseHash) ??
          (await resolveExternalBase(entry.baseHash));
      }

      if (!baseObj) {
        nextRemaining.push(entry);
        continue;
      }

      const content = applyGitDelta(baseObj.content, entry.data);
      const obj = makeGitObject(baseObj.type, content);
      resolvedByOffset.set(entry.entryOffset, obj);
      resolvedByHash.set(obj.hash, obj);
      results.push(obj);
    }
    if (nextRemaining.length === remaining.length) {
      throw new Error('Unresolvable delta base object in Git packfile');
    }
    remaining = nextRemaining;
  }

  if (remaining.length > 0) {
    throw new Error('Exceeded maximum delta chain depth in Git packfile');
  }

  return results;
}
