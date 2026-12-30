import fs from 'fs';
import path from 'path';
import type { VerifiedUser } from '../auth.ts';
import { isAdmin } from '../auth.ts';
import {
  isAllowedImageMime,
  MEDIA_ID_RE,
  parseAndValidateImagePayload,
  sanitizeMediaFilename,
} from '../mediaUtils.ts';
import type { DataStore } from '../mongoStore.ts';
import { UNIVERSE_TEMPLATES } from '../../src/data/presets.ts';
import type {
  PublicStoryWork,
  StoryChapter,
  StoryIllustration,
  StoryProject,
  StoryTurn,
} from '../../src/types/story.ts';
import { createVersionedTurn } from '../../src/utils/turnVersioning.ts';
import {
  buildCommitBuffer,
  buildPackfile,
  buildTagBuffer,
  buildTreeBuffer,
  formatGitIdent,
  GIT_HASH_RE,
  type GitTreeEntry,
  hashGitObject,
  parseCommitBuffer,
  parsePackfile,
  parseTagBuffer,
  parseTreeBuffer,
  type StoredGitObject,
  ZERO_HASH,
} from './gitProtocol.ts';
import {
  type GitObjectDisplayHint,
  GitObjectStore,
  type GitVisibility,
  type StoredGitObjectRecord,
  type StoredGitRef,
} from './gitStore.ts';
import {
  buildChapterFilename,
  buildTurnFilename,
  parseChapterMarkdown,
  parseStoryMarkdown,
  parseTurnMarkdown,
  serializeChapterMarkdown,
  serializeStoryMarkdown,
  serializeTurnMarkdown,
  slugifyGitName,
} from './markdownSerializer.ts';

export interface GitStoryIndexEntry {
  storyId: string;
  publicId?: string;
  slug: string;
  title: string;
  isPrivate: boolean;
  treeHash: string;
  markdownHash: string;
  chapters: Array<{
    id: string;
    chapterNumber: number;
    title: string;
    filename: string;
    hash: string;
  }>;
  turns: Array<{
    id: string;
    turnNumber: number;
    title: string;
    filename: string;
    hash: string;
  }>;
  assets: Array<{
    filename: string;
    hash: string;
    size: number;
  }>;
}

export interface GitRepoManifest {
  repoKey: string;
  headCommitHash: string;
  rootTreeHash: string;
  readmeHash: string;
  stories: GitStoryIndexEntry[];
  files: Array<{ path: string; hash: string; size: number }>;
  refs: StoredGitRef[];
  recentCommits: Array<{
    hash: string;
    author: string;
    message: string;
    tree: string;
    parents: string[];
  }>;
}

export interface PushRefCommand {
  oldHash: string;
  newHash: string;
  refName: string;
}

export interface PushRefResult {
  refName: string;
  ok: boolean;
  error?: string;
}

interface TreeNodeMap {
  files: Map<string, { mode: string; hash: string }>;
  dirs: Map<string, TreeNodeMap>;
}

const VALID_REF_NAME_RE = /^refs\/(heads|tags)\/[A-Za-z0-9][A-Za-z0-9._/-]{0,160}$/;

function createEmptyTreeNode(): TreeNodeMap {
  return { files: new Map(), dirs: new Map() };
}

function isSafeRelativePath(relPath: string): boolean {
  if (!relPath || relPath.startsWith('/') || relPath.includes('\0') || relPath.includes('\\')) {
    return false;
  }
  const parts = relPath.split('/');
  for (const part of parts) {
    if (!part || part === '.' || part === '..' || part === '.git') {
      return false;
    }
  }
  return true;
}

function insertPathIntoTree(
  root: TreeNodeMap,
  relPath: string,
  hash: string,
  mode = '100644',
): void {
  if (!isSafeRelativePath(relPath)) return;
  const parts = relPath.split('/');
  let current = root;
  for (let i = 0; i < parts.length - 1; i += 1) {
    const dir = parts[i];
    let next = current.dirs.get(dir);
    if (!next) {
      next = createEmptyTreeNode();
      current.dirs.set(dir, next);
    }
    current = next;
  }
  current.files.set(parts[parts.length - 1], { mode, hash });
}

async function readStreamToBuffer(stream: NodeJS.ReadableStream): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    stream.on('data', (chunk: Buffer | string) => {
      chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
    });
    stream.on('error', reject);
    stream.on('end', () => resolve(Buffer.concat(chunks)));
  });
}

function mimeToExt(mimeType: string): string {
  switch (mimeType.toLowerCase()) {
    case 'image/png':
      return '.png';
    case 'image/jpeg':
      return '.jpg';
    case 'image/webp':
      return '.webp';
    case 'image/gif':
      return '.gif';
    case 'application/pdf':
      return '.pdf';
    default:
      return '.bin';
  }
}

export function detectBinaryMime(buf: Buffer, filename?: string): string {
  if (buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    return 'image/png';
  }
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    buf.length >= 12 &&
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }
  if (buf.length >= 6 && (buf.subarray(0, 6).toString('ascii') === 'GIF89a' || buf.subarray(0, 6).toString('ascii') === 'GIF87a')) {
    return 'image/gif';
  }
  if (buf.length >= 5 && buf.subarray(0, 5).toString('ascii') === '%PDF-') {
    return 'application/pdf';
  }
  if (buf.length >= 4 && buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.length >= 12 && buf.subarray(8, 12).toString('ascii') === 'WAVE') {
    return 'audio/wav';
  }
  if (buf.length >= 3 && (buf.subarray(0, 3).toString('ascii') === 'ID3' || (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0))) {
    return 'audio/mpeg';
  }
  if (buf.length >= 4 && buf.subarray(0, 4).toString('ascii') === 'OggS') {
    return 'audio/ogg';
  }
  const lower = (filename || '').toLowerCase();
  if (lower.endsWith('.md') || lower.endsWith('.markdown')) return 'text/markdown; charset=utf-8';
  if (lower.endsWith('.json')) return 'application/json; charset=utf-8';
  if (lower.endsWith('.txt')) return 'text/plain; charset=utf-8';
  return 'application/octet-stream';
}

function isLikelyUtf8Text(buf: Buffer): boolean {
  const sampleLen = Math.min(buf.length, 4096);
  for (let i = 0; i < sampleLen; i += 1) {
    if (buf[i] === 0x00) return false;
  }
  return true;
}

function countStoryWords(turns: StoryTurn[]): number {
  let count = 0;
  for (const turn of turns) {
    for (const para of turn.prose ?? []) {
      const trimmed = para.trim();
      if (trimmed) count += trimmed.split(/\s+/).length;
    }
  }
  return count;
}

export class GitRepoService {
  readonly objectStore: GitObjectStore;
  private readonly store: DataStore;
  private syncLocks = new Map<string, Promise<GitRepoManifest>>();

  constructor(store: DataStore) {
    this.store = store;
    this.objectStore = new GitObjectStore(store);
  }

  private async persistTreeNode(
    node: TreeNodeMap,
    visibility: GitVisibility,
    ownerUid: string | null,
    dirPath: string,
  ): Promise<string> {
    const entries: GitTreeEntry[] = [];

    for (const [name, file] of node.files.entries()) {
      entries.push({ mode: file.mode, name, hash: file.hash });
    }
    for (const [dirName, childNode] of node.dirs.entries()) {
      const childPath = dirPath ? `${dirPath}/${dirName}` : dirName;
      const childHash = await this.persistTreeNode(childNode, visibility, ownerUid, childPath);
      entries.push({ mode: '40000', name: dirName, hash: childHash });
    }

    const treeBuf = buildTreeBuffer(entries);
    const saved = await this.objectStore.putObject('tree', treeBuf, {
      visibility,
      ownerUid,
      hint: {
        virtualPath: dirPath || '/',
        filename: dirPath ? dirPath.split('/').pop() : '/',
      },
    });
    return saved.hash;
  }

  async flattenTree(
    treeHash: string,
    prefix = '',
    depth = 0,
  ): Promise<Map<string, { hash: string; mode: string }>> {
    const result = new Map<string, { hash: string; mode: string }>();
    if (depth > 16 || !GIT_HASH_RE.test(treeHash)) return result;

    const treeObj = await this.objectStore.getObjectRaw(treeHash);
    if (!treeObj || treeObj.type !== 'tree') return result;

    const entries = parseTreeBuffer(treeObj.content);
    for (const entry of entries) {
      if (!entry.name || entry.name === '.' || entry.name === '..' || entry.name.includes('/')) {
        continue;
      }
      const fullPath = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.mode === '40000') {
        const sub = await this.flattenTree(entry.hash, fullPath, depth + 1);
        for (const [p, v] of sub.entries()) {
          result.set(p, v);
        }
      } else {
        result.set(fullPath, { hash: entry.hash, mode: entry.mode });
      }
    }
    return result;
  }

  private async resolveImageSourceToBuffer(
    urlOrData: string | undefined | null,
    fallbackName: string,
  ): Promise<{ buffer: Buffer; filename: string; mimeType: string } | null> {
    if (!urlOrData || typeof urlOrData !== 'string') return null;
    const trimmed = urlOrData.trim();
    if (!trimmed) return null;

    // 1. Direct /<40-char-git-hash> reference
    if (trimmed.startsWith('/') && GIT_HASH_RE.test(trimmed.slice(1))) {
      const obj = await this.objectStore.getObjectRaw(trimmed.slice(1));
      if (obj && obj.type === 'blob') {
        const mimeType = detectBinaryMime(obj.content, obj.hint?.filename || fallbackName);
        const filename = obj.hint?.filename || `${fallbackName}${mimeToExt(mimeType)}`;
        return { buffer: obj.content, filename, mimeType };
      }
      return null;
    }

    // 2. GridFS /api/media/<objectId>
    const mediaMatch = trimmed.match(/^\/api\/media\/([0-9a-fA-F]{24})$/);
    if (mediaMatch && MEDIA_ID_RE.test(mediaMatch[1])) {
      try {
        const dl = await this.store.getMedia(mediaMatch[1]);
        if (!dl) return null;
        const buffer = await readStreamToBuffer(dl.stream);
        const mimeType = dl.meta.mimeType || detectBinaryMime(buffer, dl.meta.filename);
        const rawName = dl.meta.filename || `${fallbackName}${mimeToExt(mimeType)}`;
        const filename = isAllowedImageMime(mimeType)
          ? sanitizeMediaFilename(rawName, mimeType)
          : rawName;
        return { buffer, filename, mimeType };
      } catch {
        return null;
      }
    }

    // 3. Inline data:image/... URL
    if (trimmed.startsWith('data:image/')) {
      try {
        const parsed = parseAndValidateImagePayload({
          dataUrl: trimmed,
          filename: fallbackName,
        });
        if (!parsed.ok) return null;
        return {
          buffer: parsed.buffer,
          filename: parsed.filename,
          mimeType: parsed.mimeType,
        };
      } catch {
        return null;
      }
    }

    return null;
  }

  private async getPreservedExtraFiles(
    repoKey: string,
  ): Promise<{
    rootFiles: Map<string, { hash: string; mode: string }>;
    storyExtraAssets: Map<string, Map<string, { hash: string; mode: string }>>;
  }> {
    const rootFiles = new Map<string, { hash: string; mode: string }>();
    const storyExtraAssets = new Map<string, Map<string, { hash: string; mode: string }>>();

    const mainRef = await this.objectStore.getRef(repoKey, 'refs/heads/main');
    if (!mainRef) return { rootFiles, storyExtraAssets };

    const commitObj = await this.objectStore.getObjectRaw(mainRef.hash);
    if (!commitObj || commitObj.type !== 'commit') return { rootFiles, storyExtraAssets };

    const parsedCommit = parseCommitBuffer(commitObj.content);
    const flat = await this.flattenTree(parsedCommit.tree);

    for (const [relPath, entry] of flat.entries()) {
      if (relPath.startsWith('files/')) {
        rootFiles.set(relPath, entry);
      } else {
        const assetMatch = relPath.match(/^stories\/([^/]+)\/assets\/(.+)$/);
        if (assetMatch) {
          const [, slug, assetName] = assetMatch;
          let map = storyExtraAssets.get(slug);
          if (!map) {
            map = new Map();
            storyExtraAssets.set(slug, map);
          }
          map.set(assetName, entry);
        }
      }
    }

    return { rootFiles, storyExtraAssets };
  }

  async ensureSiteRepoSynced(): Promise<GitRepoManifest> {
    const existing = this.syncLocks.get('site');
    if (existing) return existing;

    const task = this.syncRepoInternal('site', 'public', null).finally(() => {
      if (this.syncLocks.get('site') === task) {
        this.syncLocks.delete('site');
      }
    });
    this.syncLocks.set('site', task);
    return task;
  }

  async ensureUserRepoSynced(user: VerifiedUser): Promise<GitRepoManifest> {
    const repoKey = `user:${user.uid}`;
    const existing = this.syncLocks.get(repoKey);
    if (existing) return existing;

    const task = this.syncRepoInternal(repoKey, 'private', user).finally(() => {
      if (this.syncLocks.get(repoKey) === task) {
        this.syncLocks.delete(repoKey);
      }
    });
    this.syncLocks.set(repoKey, task);
    return task;
  }

  async ensureStoryRepoSynced(
    slug: string,
    user: VerifiedUser | null,
  ): Promise<GitRepoManifest> {
    const repoKey = `story:${slug}`;
    const existing = this.syncLocks.get(repoKey);
    if (existing) return existing;

    const task = this.syncRepoInternal(repoKey, 'public', user).finally(() => {
      if (this.syncLocks.get(repoKey) === task) {
        this.syncLocks.delete(repoKey);
      }
    });
    this.syncLocks.set(repoKey, task);
    return task;
  }

  async findStoryBySlug(
    slug: string,
    user: VerifiedUser | null,
  ): Promise<{ story: StoryProject | PublicStoryWork; slug: string; isPrivate: boolean } | null> {
    const cleanSlug = slugifyGitName(slug.replace(/\.git$/, ''));
    if (!cleanSlug) return null;

    let candidateStories: Array<StoryProject | PublicStoryWork> = [];
    if (this.store.isConfigured()) {
      try {
        const publicList = await this.store.listPublicStories();
        candidateStories.push(...publicList);
        if (user) {
          const userStories = await this.store.listStories(user.uid);
          for (const s of userStories) {
            if (!candidateStories.some((c) => c.id === s.id)) {
              candidateStories.push(s);
            }
          }
        }
      } catch {
        // Fall back to presets
      }
    }

    if (candidateStories.length === 0) {
      candidateStories = UNIVERSE_TEMPLATES.map((tpl) => ({
        ...tpl.starterProject,
        isPrivate: false,
      }));
    }

    for (const story of candidateStories) {
      const sId = 'sourceStoryId' in story ? story.sourceStoryId : story.id;
      const sSlug = slugifyGitName(story.title || sId, slugifyGitName(sId, 'story'));
      if (
        sSlug === cleanSlug ||
        story.id === cleanSlug ||
        slugifyGitName(story.id) === cleanSlug ||
        ('sourceStoryId' in story &&
          (story.sourceStoryId === cleanSlug ||
            slugifyGitName(story.sourceStoryId) === cleanSlug)) ||
        ('publicStoryId' in story && story.publicStoryId === cleanSlug)
      ) {
        return {
          story,
          slug: sSlug,
          isPrivate: Boolean(story.isPrivate),
        };
      }
    }

    return null;
  }

  private async syncRepoInternal(
    repoKey: string,
    defaultVisibility: GitVisibility,
    user: VerifiedUser | null,
  ): Promise<GitRepoManifest> {
    const isStoryRepo = repoKey.startsWith('story:');
    let stories: Array<StoryProject | PublicStoryWork> = [];

    if (isStoryRepo) {
      const slug = repoKey.slice('story:'.length);
      const match = await this.findStoryBySlug(slug, user);
      if (!match) {
        throw new Error(`Story repository not found for slug: ${slug}`);
      }
      stories = [match.story];
    } else if (repoKey === 'site') {
      try {
        if (this.store.isConfigured()) {
          stories = await this.store.listPublicStories();
        }
      } catch {
        stories = [];
      }
      if (stories.length === 0) {
        // Fallback to public starter templates when DB is unconfigured or unseeded
        stories = UNIVERSE_TEMPLATES.map((tpl) => ({
          ...tpl.starterProject,
          isPrivate: false,
        }));
      }
    } else if (user) {
      try {
        if (this.store.isConfigured()) {
          stories = await this.store.listStories(user.uid);
        }
      } catch {
        stories = [];
      }
    }

    const { rootFiles, storyExtraAssets } = await this.getPreservedExtraFiles(repoKey);
    const rootTree = createEmptyTreeNode();
    const storyIndex: GitStoryIndexEntry[] = [];
    const usedSlugs = new Set<string>();

    // Keep any standalone binary files under `files/*`
    const standaloneFilesList: Array<{ path: string; hash: string; size: number }> = [];
    for (const [relPath, entry] of rootFiles.entries()) {
      insertPathIntoTree(rootTree, relPath, entry.hash, entry.mode);
      const blob = await this.objectStore.getObjectRaw(entry.hash);
      standaloneFilesList.push({
        path: relPath,
        hash: entry.hash,
        size: blob?.size ?? 0,
      });
    }

    for (const story of stories) {
      const storyId = 'sourceStoryId' in story ? story.sourceStoryId : story.id;
      const publicId = 'sourceStoryId' in story ? story.id : story.publicStoryId;
      const visibility: GitVisibility =
        repoKey === 'site' ? 'public' : story.isPrivate ? 'private' : 'public';
      const ownerUid =
        user?.uid ?? ('ownerUid' in story ? story.ownerUid : null);

      let slug = slugifyGitName(story.title || storyId, slugifyGitName(storyId, 'story'));
      if (usedSlugs.has(slug)) {
        slug = `${slug}-${slugifyGitName(storyId, '1').slice(0, 12)}`;
      }
      usedSlugs.add(slug);

      const storyNode = createEmptyTreeNode();
      const assetsIndex: Array<{ filename: string; hash: string; size: number }> = [];
      const usedAssetNames = new Set<string>();
      const assetUrlByHash = new Map<string, string>();

      const addBinaryAsset = async (
        urlOrData: string | undefined | null,
        baseName: string,
      ): Promise<string | undefined> => {
        const resolved = await this.resolveImageSourceToBuffer(urlOrData, baseName);
        if (!resolved) return undefined;
        // Deduplicate by content hash so repeated syncs are strictly idempotent
        const candidateHash = hashGitObject('blob', resolved.buffer);
        const existingUrl = assetUrlByHash.get(candidateHash);
        if (existingUrl) {
          return existingUrl;
        }
        let filename = resolved.filename;
        if (usedAssetNames.has(filename)) {
          const dot = filename.lastIndexOf('.');
          const stem = dot > 0 ? filename.slice(0, dot) : filename;
          const ext = dot > 0 ? filename.slice(dot) : '';
          filename = `${stem}-${usedAssetNames.size + 1}${ext}`;
        }
        usedAssetNames.add(filename);

        const blobObj = await this.objectStore.putObject('blob', resolved.buffer, {
          visibility,
          ownerUid,
          hint: {
            virtualPath: `stories/${slug}/assets/${filename}`,
            filename,
            mimeType: resolved.mimeType,
            entityType: 'asset',
            storyId,
            storyTitle: story.title,
          },
        });
        insertPathIntoTree(storyNode, `assets/${filename}`, blobObj.hash);
        assetsIndex.push({ filename, hash: blobObj.hash, size: blobObj.size });
        const url = `/${blobObj.hash}`;
        assetUrlByHash.set(blobObj.hash, url);
        return url;
      };

      // Preserve any previously pushed binary assets for this story
      const extraAssets = storyExtraAssets.get(slug);
      if (extraAssets) {
        for (const [assetName, entry] of extraAssets.entries()) {
          if (usedAssetNames.has(assetName)) continue;
          usedAssetNames.add(assetName);
          assetUrlByHash.set(entry.hash, `/${entry.hash}`);
          insertPathIntoTree(storyNode, `assets/${assetName}`, entry.hash, entry.mode);
          const blob = await this.objectStore.getObjectRaw(entry.hash);
          assetsIndex.push({
            filename: assetName,
            hash: entry.hash,
            size: blob?.size ?? 0,
          });
        }
      }

      const coverHashUrl = await addBinaryAsset(story.coverImage, `${slug}-cover`);

      // Serialize Turns as Markdown
      const turnHashMap = new Map<string, string>();
      const turnLinks: Array<{ turn: StoryTurn; hash: string; filename: string }> = [];
      const sortedTurns = [...(story.turns ?? [])].sort((a, b) => a.turnNumber - b.turnNumber);

      for (const turn of sortedTurns) {
        const turnIllUrl = turn.illustration?.dataUrl
          ? await addBinaryAsset(
              turn.illustration.dataUrl,
              `turn-${String(turn.turnNumber).padStart(2, '0')}-illustration`,
            )
          : undefined;

        const filename = buildTurnFilename(turn);
        const md = serializeTurnMarkdown(storyId, turn, {
          illustrationHashUrl: turnIllUrl,
        });
        const blobObj = await this.objectStore.putObject('blob', Buffer.from(md, 'utf8'), {
          visibility,
          ownerUid,
          hint: {
            virtualPath: `stories/${slug}/turns/${filename}`,
            filename,
            mimeType: 'text/markdown; charset=utf-8',
            entityType: 'turn',
            storyId,
            storyTitle: story.title,
            turnNumber: turn.turnNumber,
          },
        });
        insertPathIntoTree(storyNode, `turns/${filename}`, blobObj.hash);
        turnHashMap.set(turn.id, blobObj.hash);
        turnLinks.push({ turn, hash: blobObj.hash, filename });
      }

      // Serialize Chapters as Markdown
      const turnById = new Map(sortedTurns.map((t) => [t.id, t]));
      const chapterLinks: Array<{ chapter: StoryChapter; hash: string; filename: string }> = [];
      const sortedChapters = [...(story.chapters ?? [])].sort(
        (a, b) => a.chapterNumber - b.chapterNumber,
      );

      for (const chapter of sortedChapters) {
        const chIllUrl = chapter.illustration?.dataUrl
          ? await addBinaryAsset(
              chapter.illustration.dataUrl,
              `chapter-${String(chapter.chapterNumber).padStart(2, '0')}-illustration`,
            )
          : undefined;

        const chTurns = (chapter.turnIds ?? [])
          .map((id) => turnById.get(id))
          .filter((t): t is StoryTurn => Boolean(t));

        const filename = buildChapterFilename(chapter);
        const md = serializeChapterMarkdown(storyId, chapter, chTurns, {
          illustrationHashUrl: chIllUrl,
          turnHashMap,
        });
        const blobObj = await this.objectStore.putObject('blob', Buffer.from(md, 'utf8'), {
          visibility,
          ownerUid,
          hint: {
            virtualPath: `stories/${slug}/chapters/${filename}`,
            filename,
            mimeType: 'text/markdown; charset=utf-8',
            entityType: 'chapter',
            storyId,
            storyTitle: story.title,
            chapterNumber: chapter.chapterNumber,
          },
        });
        insertPathIntoTree(storyNode, `chapters/${filename}`, blobObj.hash);
        chapterLinks.push({ chapter, hash: blobObj.hash, filename });
      }

      // Serialize STORY.md
      const storyMd = serializeStoryMarkdown(story, {
        coverHashUrl,
        chapterLinks,
        turnLinks,
        assetLinks: assetsIndex.map((a) => ({ filename: a.filename, hash: a.hash })),
      });
      const storyMdBlob = await this.objectStore.putObject(
        'blob',
        Buffer.from(storyMd, 'utf8'),
        {
          visibility,
          ownerUid,
          hint: {
            virtualPath: `stories/${slug}/STORY.md`,
            filename: 'STORY.md',
            mimeType: 'text/markdown; charset=utf-8',
            entityType: 'story',
            storyId,
            storyTitle: story.title,
          },
        },
      );
      insertPathIntoTree(storyNode, 'STORY.md', storyMdBlob.hash);

      // Serialize meta.json for lossless studio metadata round-trips
      const metaJson = JSON.stringify(
        {
          id: storyId,
          publicId,
          protagonistId: 'protagonistId' in story ? story.protagonistId : undefined,
          tags: story.tags,
          characters: story.characters,
          crossIndex: 'crossIndex' in story ? story.crossIndex : [],
        },
        null,
        2,
      );
      const metaBlob = await this.objectStore.putObject('blob', Buffer.from(`${metaJson}\n`, 'utf8'), {
        visibility,
        ownerUid,
        hint: {
          virtualPath: `stories/${slug}/meta.json`,
          filename: 'meta.json',
          mimeType: 'application/json; charset=utf-8',
          entityType: 'meta',
          storyId,
          storyTitle: story.title,
        },
      });
      insertPathIntoTree(storyNode, 'meta.json', metaBlob.hash);

      const storyTreeHash = await this.persistTreeNode(
        storyNode,
        visibility,
        ownerUid,
        isStoryRepo ? '/' : `stories/${slug}`,
      );

      if (isStoryRepo) {
        for (const [fname, f] of storyNode.files.entries()) {
          rootTree.files.set(fname, f);
        }
        for (const [dname, d] of storyNode.dirs.entries()) {
          rootTree.dirs.set(dname, d);
        }
      } else {
        let storiesDir = rootTree.dirs.get('stories');
        if (!storiesDir) {
          storiesDir = createEmptyTreeNode();
          rootTree.dirs.set('stories', storiesDir);
        }
        storiesDir.dirs.set(slug, storyNode);
      }

      storyIndex.push({
        storyId,
        publicId,
        slug,
        title: story.title,
        isPrivate: Boolean(story.isPrivate),
        treeHash: storyTreeHash,
        markdownHash: storyMdBlob.hash,
        chapters: chapterLinks.map((c) => ({
          id: c.chapter.id,
          chapterNumber: c.chapter.chapterNumber,
          title: c.chapter.title,
          filename: c.filename,
          hash: c.hash,
        })),
        turns: turnLinks.map((t) => ({
          id: t.turn.id,
          turnNumber: t.turn.turnNumber,
          title: t.turn.sceneTitle,
          filename: t.filename,
          hash: t.hash,
        })),
        assets: assetsIndex,
      });
    }

    // Build root README.md
    const firstStory = storyIndex[0];
    const readmeLines: string[] =
      isStoryRepo && firstStory
        ? [
            '---',
            'type: readme',
            `title: ${firstStory.title}`,
            '---',
            '',
            `# ${firstStory.title}`,
            '',
            'Standalone story repository managed by Lore Weaver & Snape CLI.',
            '',
            '## Managing this story with Snape CLI',
            '',
            '```bash',
            '# Add a new turn (automatically committed to this repository)',
            './snape.sh new turn 2 "Second Scene Title"',
            '# View turn history',
            './snape.sh log',
            '# Push updates back to the studio',
            './snape.sh sync "Revise manuscript"',
            '```',
            '',
            `### Turns (${firstStory.turns.length})`,
            ...firstStory.turns.map((t) => `- **Turn ${t.turnNumber}:** [${t.title}](/${t.hash})`),
          ]
        : [
            '---',
            'type: readme',
            `title: ${repoKey === 'site' ? 'Lore Weaver Git Repository' : 'My Lore Weaver Manuscripts'}`,
            '---',
            '',
            `# ${repoKey === 'site' ? 'Lore Weaver — Content-Addressed Git Archive' : 'My Lore Weaver Manuscripts'}`,
            '',
            'Every story, chapter, turn, and binary asset on this site is exposed as a standard Git object and directly addressable at `/<git-hash>`.',
            '',
            '## Console Commands',
            '',
            '```bash',
            repoKey === 'site'
              ? 'git clone https://<site-host>/site.git'
              : 'git clone https://<site-host>/git/my.git',
            'cd site',
            '# Use the bundled Snape CLI (Linux: ./snape.sh | Windows Terminal: .\\snape.cmd)',
            './snape.sh ls',
            './snape.sh new story my-story "My Story Title"',
            './snape.sh new chapter my-story 1 "Opening Arc"',
            './snape.sh new turn my-story 2 "The Turning Point" --chapter 1',
            './snape.sh sync "Revise turn prose and add illustration"',
            '```',
            '',
            '## Stories',
            '',
            ...storyIndex.map(
              (s) =>
                `- **[${s.title}](/${s.markdownHash})** — [Browse Tree](/${s.treeHash}) · ${s.chapters.length} chapters · ${s.turns.length} turns · ${s.assets.length} binary assets`,
            ),
          ];

    const readmeBlob = await this.objectStore.putObject(
      'blob',
      Buffer.from(`${readmeLines.join('\n')}\n`, 'utf8'),
      {
        visibility: defaultVisibility,
        ownerUid: user?.uid ?? null,
        hint: {
          virtualPath: 'README.md',
          filename: 'README.md',
          mimeType: 'text/markdown; charset=utf-8',
          entityType: 'readme',
        },
      },
    );
    insertPathIntoTree(rootTree, 'README.md', readmeBlob.hash);

    // Bundle the polyglot Snape CLI script for both Linux bash (`./snape.sh`) and Windows Terminal (`.\snape.cmd`)
    try {
      const snapeScriptPath =
        fs.existsSync(path.resolve(process.cwd(), 'scripts', 'snape.sh'))
          ? path.resolve(process.cwd(), 'scripts', 'snape.sh')
          : path.resolve(process.cwd(), 'scripts', 'snape');
      if (fs.existsSync(snapeScriptPath)) {
        const rawLf = fs.readFileSync(snapeScriptPath, 'utf8').replace(/\r\n/g, '\n');
        const snapeBashBlob = await this.objectStore.putObject(
          'blob',
          Buffer.from(rawLf, 'utf8'),
          {
            visibility: defaultVisibility,
            ownerUid: user?.uid ?? null,
            hint: {
              virtualPath: 'snape.sh',
              filename: 'snape.sh',
              mimeType: 'text/plain; charset=utf-8',
              entityType: 'file',
            },
          },
        );
        insertPathIntoTree(rootTree, 'snape.sh', snapeBashBlob.hash, '100755');
        insertPathIntoTree(rootTree, 'snape', snapeBashBlob.hash, '100755');

        const rawCrlf = rawLf.replace(/\n/g, '\r\n');
        const snapeCmdBlob = await this.objectStore.putObject(
          'blob',
          Buffer.from(rawCrlf, 'utf8'),
          {
            visibility: defaultVisibility,
            ownerUid: user?.uid ?? null,
            hint: {
              virtualPath: 'snape.cmd',
              filename: 'snape.cmd',
              mimeType: 'text/plain; charset=utf-8',
              entityType: 'file',
            },
          },
        );
        insertPathIntoTree(rootTree, 'snape.cmd', snapeCmdBlob.hash, '100644');
        insertPathIntoTree(rootTree, 'snape.bat', snapeCmdBlob.hash, '100644');
      }
    } catch {
      // Optional CLI bundle
    }

    const rootTreeHash = await this.persistTreeNode(
      rootTree,
      defaultVisibility,
      user?.uid ?? null,
      '',
    );

    const existingMain = await this.objectStore.getRef(repoKey, 'refs/heads/main');
    let headCommitHash: string;

    if (existingMain) {
      const prevCommitObj = await this.objectStore.getObjectRaw(existingMain.hash);
      const prevTree =
        prevCommitObj && prevCommitObj.type === 'commit'
          ? parseCommitBuffer(prevCommitObj.content).tree
          : null;

      if (prevTree === rootTreeHash) {
        headCommitHash = existingMain.hash;
      } else {
        const ident = formatGitIdent(
          user?.displayName || 'Lore Weaver',
          user?.email || 'git@lore-weaver.local',
        );
        const commitBuf = buildCommitBuffer({
          tree: rootTreeHash,
          parents: [existingMain.hash],
          author: ident,
          message: `Sync ${storyIndex.length} ${storyIndex.length === 1 ? 'story' : 'stories'} from Lore Weaver`,
        });
        const commitObj = await this.objectStore.putObject('commit', commitBuf, {
          visibility: defaultVisibility,
          ownerUid: user?.uid ?? null,
        });
        headCommitHash = commitObj.hash;
        await this.objectStore.setRef(repoKey, 'refs/heads/main', headCommitHash);
      }
    } else {
      const ident = formatGitIdent(
        user?.displayName || 'Lore Weaver',
        user?.email || 'git@lore-weaver.local',
      );
      const commitBuf = buildCommitBuffer({
        tree: rootTreeHash,
        parents: [],
        author: ident,
        message: 'Initial Lore Weaver archive commit',
      });
      const commitObj = await this.objectStore.putObject('commit', commitBuf, {
        visibility: defaultVisibility,
        ownerUid: user?.uid ?? null,
      });
      headCommitHash = commitObj.hash;
      await this.objectStore.setRef(repoKey, 'refs/heads/main', headCommitHash);
    }

    // Expose story Save Points as real Git annotated tags when present on StoryProjects
    for (const story of stories) {
      if (!('savePoints' in story) || !Array.isArray(story.savePoints)) continue;
      const slug = slugifyGitName(story.title || story.id, 'story');
      for (const sp of story.savePoints.slice(0, 15)) {
        const tagSlug = slugifyGitName(sp.label || sp.id, 'savepoint').slice(0, 48);
        const refName = `refs/tags/${slug}/${tagSlug}`;
        const existingTag = await this.objectStore.getRef(repoKey, refName);
        if (!existingTag) {
          const tagBuf = buildTagBuffer({
            object: headCommitHash,
            objectType: 'commit',
            tag: `${slug}/${tagSlug}`,
            tagger: formatGitIdent(
              user?.displayName || 'Lore Weaver',
              user?.email || 'git@lore-weaver.local',
              sp.createdAt || Date.now(),
            ),
            message: `Save Point: ${sp.label} (Turn ${sp.turnNumber})`,
          });
          const tagObj = await this.objectStore.putObject('tag', tagBuf, {
            visibility: defaultVisibility,
            ownerUid: user?.uid ?? null,
          });
          await this.objectStore.setRef(repoKey, refName, tagObj.hash);
        }
      }
    }

    const refs = await this.objectStore.listRefs(repoKey);
    const recentCommits = await this.listRecentCommits(headCommitHash, 12);

    return {
      repoKey,
      headCommitHash,
      rootTreeHash,
      readmeHash: readmeBlob.hash,
      stories: storyIndex,
      files: standaloneFilesList,
      refs,
      recentCommits,
    };
  }

  async listRecentCommits(startHash: string, limit = 15): Promise<
    Array<{
      hash: string;
      author: string;
      message: string;
      tree: string;
      parents: string[];
    }>
  > {
    const out: Array<{
      hash: string;
      author: string;
      message: string;
      tree: string;
      parents: string[];
    }> = [];
    const visited = new Set<string>();
    const queue = [startHash];

    while (queue.length > 0 && out.length < limit) {
      const hash = queue.shift()!;
      if (!GIT_HASH_RE.test(hash) || visited.has(hash)) continue;
      visited.add(hash);

      const obj = await this.objectStore.getObjectRaw(hash);
      if (!obj || obj.type !== 'commit') continue;
      const parsed = parseCommitBuffer(obj.content);
      out.push({
        hash,
        author: parsed.author,
        message: parsed.message.trim(),
        tree: parsed.tree,
        parents: parsed.parents,
      });
      for (const p of parsed.parents) {
        if (!visited.has(p)) queue.push(p);
      }
    }
    return out;
  }

  // --- Object Graph Walk for git-upload-pack ---

  private async collectReachableSet(
    startHashes: string[],
    stopSet?: Set<string>,
  ): Promise<Map<string, StoredGitObject>> {
    const collected = new Map<string, StoredGitObject>();
    const queue: string[] = [...startHashes];

    while (queue.length > 0) {
      const hash = queue.pop()!;
      if (!GIT_HASH_RE.test(hash)) continue;
      if (collected.has(hash) || stopSet?.has(hash)) continue;

      const obj = await this.objectStore.getObjectRaw(hash);
      if (!obj) continue;

      collected.set(hash, {
        hash: obj.hash,
        type: obj.type,
        content: obj.content,
      });

      if (obj.type === 'commit') {
        const parsed = parseCommitBuffer(obj.content);
        if (parsed.tree) queue.push(parsed.tree);
        for (const p of parsed.parents) queue.push(p);
      } else if (obj.type === 'tree') {
        const entries = parseTreeBuffer(obj.content);
        for (const entry of entries) queue.push(entry.hash);
      } else if (obj.type === 'tag') {
        const parsed = parseTagBuffer(obj.content);
        if (parsed.object) queue.push(parsed.object);
      }
    }

    return collected;
  }

  async buildUploadPack(wants: string[], haves: string[]): Promise<Buffer> {
    const haveSet = new Set<string>();
    if (haves.length > 0) {
      const haveMap = await this.collectReachableSet(haves);
      for (const hash of haveMap.keys()) {
        haveSet.add(hash);
      }
    }
    const toSend = await this.collectReachableSet(wants, haveSet);
    return buildPackfile(Array.from(toSend.values()));
  }

  // --- Apply git-receive-pack Push to Git Store + MongoDB Stories/GridFS ---

  async applyPush(input: {
    repoKey: string;
    visibility: GitVisibility;
    pusher: VerifiedUser | null;
    commands: PushRefCommand[];
    packBuffer: Buffer;
  }): Promise<PushRefResult[]> {
    const { repoKey, visibility, pusher, commands, packBuffer } = input;

    // 1. Parse and store all incoming Git objects
    const incomingObjects = await parsePackfile(packBuffer, async (baseHash) => {
      const existing = await this.objectStore.getObjectRaw(baseHash);
      if (!existing) return null;
      return { hash: existing.hash, type: existing.type, content: existing.content };
    });

    for (const obj of incomingObjects) {
      await this.objectStore.putObject(obj.type, obj.content, {
        visibility,
        ownerUid: pusher?.uid ?? null,
      });
    }

    // 2. Apply each ref update command
    const results: PushRefResult[] = [];

    for (const cmd of commands) {
      if (!VALID_REF_NAME_RE.test(cmd.refName) || cmd.refName.includes('..')) {
        results.push({ refName: cmd.refName, ok: false, error: 'invalid ref name' });
        continue;
      }

      const currentRef = await this.objectStore.getRef(repoKey, cmd.refName);
      const currentHash = currentRef?.hash ?? ZERO_HASH;

      if (cmd.oldHash !== ZERO_HASH && currentHash !== cmd.oldHash) {
        results.push({
          refName: cmd.refName,
          ok: false,
          error: 'non-fast-forward (fetch first)',
        });
        continue;
      }

      if (cmd.newHash === ZERO_HASH) {
        if (cmd.refName === 'refs/heads/main') {
          results.push({
            refName: cmd.refName,
            ok: false,
            error: 'cannot delete main branch',
          });
          continue;
        }
        await this.objectStore.deleteRef(repoKey, cmd.refName);
        results.push({ refName: cmd.refName, ok: true });
        continue;
      }

      const targetObj = await this.objectStore.getObjectRaw(cmd.newHash);
      if (!targetObj) {
        results.push({
          refName: cmd.refName,
          ok: false,
          error: 'target object missing from pack',
        });
        continue;
      }

      // If pushing to main branch, sync pushed Markdown stories & binary files back into the app
      if (cmd.refName === 'refs/heads/main') {
        if (targetObj.type !== 'commit') {
          results.push({
            refName: cmd.refName,
            ok: false,
            error: 'refs/heads/main must point to a commit',
          });
          continue;
        }

        try {
          await this.ingestPushedCommitTree({
            commitHash: cmd.newHash,
            repoKey,
            visibility,
            pusher,
          });
        } catch (err) {
          results.push({
            refName: cmd.refName,
            ok: false,
            error: err instanceof Error ? err.message : 'failed to sync pushed stories',
          });
          continue;
        }
      }

      await this.objectStore.setRef(repoKey, cmd.refName, cmd.newHash);
      results.push({ refName: cmd.refName, ok: true });
    }

    return results;
  }

  private async ingestPushedCommitTree(input: {
    commitHash: string;
    repoKey: string;
    visibility: GitVisibility;
    pusher: VerifiedUser | null;
  }): Promise<void> {
    const commitObj = await this.objectStore.getObjectRaw(input.commitHash);
    if (!commitObj || commitObj.type !== 'commit') return;

    const parsedCommit = parseCommitBuffer(commitObj.content);
    const flatFiles = await this.flattenTree(parsedCommit.tree);

    // Group story files by story slug
    const storyBuckets = new Map<
      string,
      {
        storyMdHash?: string;
        metaJsonHash?: string;
        turnFiles: Array<{ filename: string; hash: string }>;
        chapterFiles: Array<{ filename: string; hash: string }>;
        assetFiles: Array<{ filename: string; hash: string }>;
      }
    >();

    for (const [relPath, entry] of flatFiles.entries()) {
      if (!isSafeRelativePath(relPath)) {
        throw new Error(`Unsafe path in pushed tree: ${relPath}`);
      }

      const blobObj = await this.objectStore.getObjectRaw(entry.hash);
      if (!blobObj || blobObj.type !== 'blob') continue;

      // Standalone files under files/*
      if (relPath.startsWith('files/')) {
        const filename = relPath.slice('files/'.length);
        const mimeType = detectBinaryMime(blobObj.content, filename);
        const hint: GitObjectDisplayHint = {
          virtualPath: relPath,
          filename,
          mimeType,
          entityType: 'file',
        };
        await this.objectStore.putObject('blob', blobObj.content, {
          visibility: input.visibility,
          ownerUid: input.pusher?.uid ?? null,
          hint,
        });
        continue;
      }

      let slug: string;
      let subPath: string;
      if (input.repoKey.startsWith('story:')) {
        slug = input.repoKey.slice('story:'.length);
        subPath = relPath;
      } else {
        const match = relPath.match(/^stories\/([^/]+)\/(.+)$/);
        if (!match) continue;
        slug = match[1];
        subPath = match[2];
      }

      let bucket = storyBuckets.get(slug);
      if (!bucket) {
        bucket = { turnFiles: [], chapterFiles: [], assetFiles: [] };
        storyBuckets.set(slug, bucket);
      }

      if (subPath === 'STORY.md') {
        bucket.storyMdHash = entry.hash;
      } else if (subPath === 'meta.json') {
        bucket.metaJsonHash = entry.hash;
      } else if (subPath.startsWith('turns/') && subPath.endsWith('.md')) {
        bucket.turnFiles.push({ filename: subPath.slice('turns/'.length), hash: entry.hash });
      } else if (subPath.startsWith('chapters/') && subPath.endsWith('.md')) {
        bucket.chapterFiles.push({
          filename: subPath.slice('chapters/'.length),
          hash: entry.hash,
        });
      } else if (subPath.startsWith('assets/')) {
        bucket.assetFiles.push({ filename: subPath.slice('assets/'.length), hash: entry.hash });
      }
    }

    if (!this.store.isConfigured() || !input.pusher) {
      // Even without DB story sync (e.g. anonymous local dev), tag hints for all blobs so /<hash> renders cleanly
      for (const [slug, bucket] of storyBuckets.entries()) {
        await this.tagBucketHints(slug, bucket, input.visibility, input.pusher?.uid ?? null);
      }
      return;
    }

    // Load existing stories so we preserve metadata, turn versions, and enforce ownership
    const existingPublic = await this.store.listPublicStories();
    const publicBySourceId = new Map(existingPublic.map((p) => [p.sourceStoryId, p]));
    const existingUserStories = await this.store.listStories(input.pusher.uid);
    const userStoryById = new Map(existingUserStories.map((s) => [s.id, s]));

    for (const [slug, bucket] of storyBuckets.entries()) {
      await this.tagBucketHints(slug, bucket, input.visibility, input.pusher.uid);

      if (!bucket.storyMdHash && bucket.turnFiles.length === 0) continue;

      const storyMdObj = bucket.storyMdHash
        ? await this.objectStore.getObjectRaw(bucket.storyMdHash)
        : null;
      const parsedStory = storyMdObj
        ? parseStoryMarkdown(storyMdObj.content.toString('utf8'), `proj-${slug}`)
        : parseStoryMarkdown(`# ${slug}\n`, `proj-${slug}`);

      let metaParsed: {
        protagonistId?: string;
        tags?: StoryProject['tags'];
        characters?: StoryProject['characters'];
        crossIndex?: StoryProject['crossIndex'];
        publicId?: string;
      } = {};
      if (bucket.metaJsonHash) {
        const metaObj = await this.objectStore.getObjectRaw(bucket.metaJsonHash);
        if (metaObj) {
          try {
            metaParsed = JSON.parse(metaObj.content.toString('utf8'));
          } catch {
            metaParsed = {};
          }
        }
      }

      const storyId = parsedStory.id;
      const existingPub = publicBySourceId.get(storyId);
      const existingOwned = userStoryById.get(storyId);

      // Ownership check: a non-admin cannot overwrite another user's public story
      if (
        existingPub &&
        existingPub.ownerUid &&
        existingPub.ownerUid !== input.pusher.uid &&
        !isAdmin(input.pusher)
      ) {
        // Only reject if the story content actually changed relative to existingPub
        const changed = await this.didStoryBucketChange(existingPub, bucket);
        if (changed) {
          throw new Error(
            `Permission denied: you do not own story "${existingPub.title}" (${storyId})`,
          );
        }
        continue;
      }

      // Map asset filenames to /<blob-hash> URLs (and mirror images into GridFS)
      const assetUrlByFilename = new Map<string, string>();
      for (const asset of bucket.assetFiles) {
        const blobObj = await this.objectStore.getObjectRaw(asset.hash);
        if (!blobObj) continue;
        const mimeType = detectBinaryMime(blobObj.content, asset.filename);
        assetUrlByFilename.set(asset.filename, `/${asset.hash}`);
        if (mimeType.startsWith('image/')) {
          try {
            await this.store.uploadMedia({
              buffer: blobObj.content,
              mimeType,
              filename: asset.filename,
              ownerUid: input.pusher.uid,
              storyId,
              kind: 'illustration',
            });
          } catch {
            // Non-fatal if image fails media limits; Git blob still serves directly at /<hash>
          }
        }
      }

      const resolveAssetUrl = (raw?: string): string | undefined => {
        if (!raw) return undefined;
        if (raw.startsWith('/') && GIT_HASH_RE.test(raw.slice(1))) return raw;
        const stripped = raw.replace(/^\.\.\/assets\//, '').replace(/^assets\//, '');
        return assetUrlByFilename.get(stripped) || raw;
      };

      // Parse Turns (creating new Turn versions automatically if prose/title changed!)
      const existingTurnsById = new Map(
        (existingOwned?.turns ?? existingPub?.turns ?? []).map((t) => [t.id, t]),
      );
      const sortedTurnFiles = [...bucket.turnFiles].sort((a, b) =>
        a.filename.localeCompare(b.filename),
      );
      const nextTurns: StoryTurn[] = [];

      for (let i = 0; i < sortedTurnFiles.length; i += 1) {
        const tf = sortedTurnFiles[i];
        const blobObj = await this.objectStore.getObjectRaw(tf.hash);
        if (!blobObj) continue;
        const parsedTurn = parseTurnMarkdown(
          blobObj.content.toString('utf8'),
          i + 1,
          `${storyId}-turn-${i + 1}`,
        );
        const existingTurn = existingTurnsById.get(parsedTurn.id);
        const resolvedIllUrl = resolveAssetUrl(parsedTurn.illustrationUrl);
        const nextIllustration: StoryIllustration | null | undefined = resolvedIllUrl
          ? {
              id: existingTurn?.illustration?.id || `ill-git-${parsedTurn.id}`,
              dataUrl: resolvedIllUrl,
              caption:
                parsedTurn.illustrationCaption ||
                existingTurn?.illustration?.caption ||
                parsedTurn.sceneTitle,
              source: existingTurn?.illustration?.source || 'uploaded',
              createdAt: existingTurn?.illustration?.createdAt || Date.now(),
            }
          : existingTurn?.illustration;

        if (existingTurn) {
          const proseChanged =
            JSON.stringify(existingTurn.prose) !== JSON.stringify(parsedTurn.prose) ||
            existingTurn.sceneTitle !== parsedTurn.sceneTitle ||
            existingTurn.location !== parsedTurn.location;

          if (proseChanged) {
            nextTurns.push(
              createVersionedTurn(
                existingTurn,
                {
                  sceneTitle: parsedTurn.sceneTitle,
                  location: parsedTurn.location,
                  inStoryTime: parsedTurn.inStoryTime,
                  activeCharacters:
                    parsedTurn.activeCharacters.length > 0
                      ? parsedTurn.activeCharacters
                      : existingTurn.activeCharacters,
                  userAction: parsedTurn.userAction,
                  prose: parsedTurn.prose,
                  prefixNote: parsedTurn.prefixNote,
                  suffixNote: parsedTurn.suffixNote,
                  continuityWarning: parsedTurn.continuityWarning,
                  illustration: nextIllustration,
                },
                {
                  source: 'manual_edit',
                  summary: `Git push (${input.commitHash.slice(0, 7)})`,
                },
              ),
            );
          } else {
            nextTurns.push({
              ...existingTurn,
              prefixNote: parsedTurn.prefixNote ?? existingTurn.prefixNote,
              suffixNote: parsedTurn.suffixNote ?? existingTurn.suffixNote,
              illustration: nextIllustration,
            });
          }
        } else {
          nextTurns.push({
            id: parsedTurn.id,
            turnNumber: parsedTurn.turnNumber,
            sceneTitle: parsedTurn.sceneTitle,
            location: parsedTurn.location,
            inStoryTime: parsedTurn.inStoryTime,
            userAction: parsedTurn.userAction,
            prose: parsedTurn.prose,
            choices: [],
            selectedChoiceId: null,
            activeCharacters: parsedTurn.activeCharacters,
            continuityNotes: [],
            continuityWarning: parsedTurn.continuityWarning,
            ...(parsedTurn.prefixNote ? { prefixNote: parsedTurn.prefixNote } : {}),
            ...(parsedTurn.suffixNote ? { suffixNote: parsedTurn.suffixNote } : {}),
            ...(nextIllustration ? { illustration: nextIllustration } : {}),
            timestamp: Date.now(),
          });
        }
      }

      if (nextTurns.length === 0) continue;

      // Parse Chapters
      const existingChById = new Map(
        (existingOwned?.chapters ?? existingPub?.chapters ?? []).map((c) => [c.id, c]),
      );
      const sortedChapterFiles = [...bucket.chapterFiles].sort((a, b) =>
        a.filename.localeCompare(b.filename),
      );
      const nextChapters: StoryChapter[] = [];

      for (let i = 0; i < sortedChapterFiles.length; i += 1) {
        const cf = sortedChapterFiles[i];
        const blobObj = await this.objectStore.getObjectRaw(cf.hash);
        if (!blobObj) continue;
        const parsedCh = parseChapterMarkdown(
          blobObj.content.toString('utf8'),
          i + 1,
          `${storyId}-ch-${i + 1}`,
        );
        const existingCh = existingChById.get(parsedCh.id);
        const resolvedChIll = resolveAssetUrl(parsedCh.illustrationUrl);
        nextChapters.push({
          id: parsedCh.id,
          chapterNumber: parsedCh.chapterNumber,
          title: parsedCh.title,
          summary: parsedCh.summary,
          turnIds: parsedCh.turnIds.length > 0 ? parsedCh.turnIds : existingCh?.turnIds ?? [],
          ...(parsedCh.prefixNote ? { prefixNote: parsedCh.prefixNote } : {}),
          ...(parsedCh.suffixNote ? { suffixNote: parsedCh.suffixNote } : {}),
          ...(resolvedChIll
            ? {
                illustration: {
                  id: existingCh?.illustration?.id || `ill-ch-git-${parsedCh.id}`,
                  dataUrl: resolvedChIll,
                  caption:
                    parsedCh.illustrationCaption ||
                    existingCh?.illustration?.caption ||
                    parsedCh.title,
                  source: existingCh?.illustration?.source || 'uploaded',
                  createdAt: existingCh?.illustration?.createdAt || Date.now(),
                },
              }
            : existingCh?.illustration
              ? { illustration: existingCh.illustration }
              : {}),
          mergedAt: existingCh?.mergedAt ?? Date.now(),
        });
      }

      const targetOwnerUid = existingPub?.ownerUid || input.pusher.uid;
      const nowMs = Date.now();
      const nextProject: StoryProject = {
        id: storyId,
        title: parsedStory.title,
        universe: parsedStory.universe,
        setting: parsedStory.setting,
        tone: parsedStory.tone,
        premise: parsedStory.premise,
        ...(parsedStory.prefixNote ? { prefixNote: parsedStory.prefixNote } : {}),
        ...(parsedStory.suffixNote ? { suffixNote: parsedStory.suffixNote } : {}),
        ...(parsedStory.coverUrl ? { coverImage: resolveAssetUrl(parsedStory.coverUrl) } : existingOwned?.coverImage ? { coverImage: existingOwned.coverImage } : {}),
        protagonistId:
          metaParsed.protagonistId ||
          existingOwned?.protagonistId ||
          metaParsed.characters?.[0]?.id ||
          'char-1',
        characters:
          metaParsed.characters ??
          existingOwned?.characters ??
          existingPub?.characters ??
          [],
        crossIndex:
          metaParsed.crossIndex ??
          existingOwned?.crossIndex ??
          [],
        turns: nextTurns,
        chapters: nextChapters,
        savePoints: existingOwned?.savePoints ?? [],
        tags: metaParsed.tags ?? existingOwned?.tags ?? existingPub?.tags,
        isPrivate: input.repoKey === 'site' ? false : parsedStory.isPrivate,
        isOpen: parsedStory.isOpen,
        isUniverse: parsedStory.isUniverse,
        publicStoryId:
          existingPub?.id ??
          metaParsed.publicId ??
          existingOwned?.publicStoryId ??
          `pub-${slugifyGitName(storyId, 'story')}`,
        updatedAt: nowMs,
      };

      if (targetOwnerUid === input.pusher.uid) {
        await this.store.upsertStory(input.pusher.uid, nextProject);
      } else if (isAdmin(input.pusher)) {
        await this.store.upsertAnyStory(targetOwnerUid, nextProject);
      }

      if (!nextProject.isPrivate) {
        const publicId =
          nextProject.publicStoryId || `pub-${slugifyGitName(storyId, 'story')}`;
        await this.store.syncPublicStory(input.pusher, publicId, {
          sourceStoryId: nextProject.id,
          title: nextProject.title,
          universe: nextProject.universe,
          setting: nextProject.setting,
          tone: nextProject.tone,
          premise: nextProject.premise,
          ...(nextProject.prefixNote ? { prefixNote: nextProject.prefixNote } : {}),
          ...(nextProject.suffixNote ? { suffixNote: nextProject.suffixNote } : {}),
          ...(nextProject.coverImage ? { coverImage: nextProject.coverImage } : {}),
          isPrivate: false,
          isOpen: nextProject.isOpen === true,
          isUniverse: nextProject.isUniverse === true,
          tags: nextProject.tags ?? existingPub?.tags ?? {
            rating: 'Not Rated',
            warnings: ['No Archive Warnings Apply'],
            categories: ['Gen'],
            fandoms: [nextProject.universe],
            relationships: [],
            characters: nextProject.characters.map((c) => c.name),
            freeforms: [],
          },
          turns: nextProject.turns,
          chapters: nextProject.chapters ?? [],
          characters: nextProject.characters,
          wordCount: countStoryWords(nextProject.turns),
        });
      }
    }
  }

  private async didStoryBucketChange(
    existingPub: PublicStoryWork,
    bucket: {
      storyMdHash?: string;
      turnFiles: Array<{ filename: string; hash: string }>;
    },
  ): Promise<boolean> {
    if (bucket.storyMdHash) {
      const obj = await this.objectStore.getObjectRaw(bucket.storyMdHash);
      if (obj) {
        const parsed = parseStoryMarkdown(obj.content.toString('utf8'), existingPub.sourceStoryId);
        if (parsed.title !== existingPub.title || parsed.premise !== existingPub.premise) {
          return true;
        }
      }
    }
    const existingTurnsById = new Map(existingPub.turns.map((t) => [t.id, t]));
    if (bucket.turnFiles.length !== existingPub.turns.length) return true;
    for (let i = 0; i < bucket.turnFiles.length; i += 1) {
      const obj = await this.objectStore.getObjectRaw(bucket.turnFiles[i].hash);
      if (!obj) continue;
      const parsed = parseTurnMarkdown(obj.content.toString('utf8'), i + 1, `t-${i + 1}`);
      const existing = existingTurnsById.get(parsed.id);
      if (!existing) return true;
      if (
        existing.sceneTitle !== parsed.sceneTitle ||
        JSON.stringify(existing.prose) !== JSON.stringify(parsed.prose)
      ) {
        return true;
      }
    }
    return false;
  }

  private async tagBucketHints(
    slug: string,
    bucket: {
      storyMdHash?: string;
      metaJsonHash?: string;
      turnFiles: Array<{ filename: string; hash: string }>;
      chapterFiles: Array<{ filename: string; hash: string }>;
      assetFiles: Array<{ filename: string; hash: string }>;
    },
    visibility: GitVisibility,
    ownerUid: string | null,
  ): Promise<void> {
    if (bucket.storyMdHash) {
      const obj = await this.objectStore.getObjectRaw(bucket.storyMdHash);
      if (obj) {
        await this.objectStore.putObject('blob', obj.content, {
          visibility,
          ownerUid,
          hint: {
            virtualPath: `stories/${slug}/STORY.md`,
            filename: 'STORY.md',
            mimeType: 'text/markdown; charset=utf-8',
            entityType: 'story',
          },
        });
      }
    }
    for (const tf of bucket.turnFiles) {
      const obj = await this.objectStore.getObjectRaw(tf.hash);
      if (obj) {
        await this.objectStore.putObject('blob', obj.content, {
          visibility,
          ownerUid,
          hint: {
            virtualPath: `stories/${slug}/turns/${tf.filename}`,
            filename: tf.filename,
            mimeType: 'text/markdown; charset=utf-8',
            entityType: 'turn',
          },
        });
      }
    }
    for (const cf of bucket.chapterFiles) {
      const obj = await this.objectStore.getObjectRaw(cf.hash);
      if (obj) {
        await this.objectStore.putObject('blob', obj.content, {
          visibility,
          ownerUid,
          hint: {
            virtualPath: `stories/${slug}/chapters/${cf.filename}`,
            filename: cf.filename,
            mimeType: 'text/markdown; charset=utf-8',
            entityType: 'chapter',
          },
        });
      }
    }
    for (const af of bucket.assetFiles) {
      const obj = await this.objectStore.getObjectRaw(af.hash);
      if (obj) {
        const mimeType = detectBinaryMime(obj.content, af.filename);
        await this.objectStore.putObject('blob', obj.content, {
          visibility,
          ownerUid,
          hint: {
            virtualPath: `stories/${slug}/assets/${af.filename}`,
            filename: af.filename,
            mimeType,
            entityType: 'asset',
          },
        });
      }
    }
  }

  async resolveObjectForViewer(
    hash: string,
    viewer?: { uid: string; isAdmin?: boolean } | null,
  ): Promise<StoredGitObjectRecord | null> {
    if (!GIT_HASH_RE.test(hash)) return null;
    let obj = await this.objectStore.getObjectForViewer(hash, viewer);
    if (!obj) {
      // Ensure site repo is synced on cold boot before returning 404
      await this.ensureSiteRepoSynced();
      obj = await this.objectStore.getObjectForViewer(hash, viewer);
    }
    if (!obj && viewer) {
      const fullUser = await this.store.getUserWithSettings(viewer.uid).catch(() => null);
      if (fullUser) {
        await this.ensureUserRepoSynced({
          uid: fullUser.user.uid,
          email: fullUser.user.email,
          displayName: fullUser.user.displayName,
          role: fullUser.user.role,
          emailVerified: fullUser.user.emailVerified ?? false,
        });
        obj = await this.objectStore.getObjectForViewer(hash, viewer);
      }
    }
    return obj;
  }

  classifyBlobForResponse(obj: StoredGitObjectRecord): {
    kind: 'markdown' | 'json' | 'text' | 'inline-binary' | 'download-binary';
    mimeType: string;
    filename: string;
  } {
    const filename = obj.hint?.filename || `${obj.hash.slice(0, 12)}.bin`;
    const detected = detectBinaryMime(obj.content, filename);

    // Check magic bytes FIRST — never trust filename over actual binary signature
    if (
      detected === 'image/png' ||
      detected === 'image/jpeg' ||
      detected === 'image/webp' ||
      detected === 'image/gif' ||
      detected === 'application/pdf' ||
      detected.startsWith('audio/')
    ) {
      return { kind: 'inline-binary', mimeType: detected, filename };
    }

    if (
      obj.hint?.mimeType?.startsWith('text/markdown') ||
      filename.toLowerCase().endsWith('.md') ||
      filename.toLowerCase().endsWith('.markdown')
    ) {
      return { kind: 'markdown', mimeType: 'text/markdown; charset=utf-8', filename };
    }

    if (filename.toLowerCase().endsWith('.json')) {
      return { kind: 'json', mimeType: 'application/json; charset=utf-8', filename };
    }

    // Check if frontmatter markdown even without hint (e.g., direct blob push)
    if (isLikelyUtf8Text(obj.content)) {
      const head = obj.content.subarray(0, 256).toString('utf8');
      if (head.startsWith('---\n') && /\ntype:\s*(story|chapter|turn|readme)\b/.test(head)) {
        return { kind: 'markdown', mimeType: 'text/markdown; charset=utf-8', filename };
      }
      if (filename.toLowerCase().endsWith('.txt')) {
        return { kind: 'text', mimeType: 'text/plain; charset=utf-8', filename };
      }
    }

    // Potentially executable types (.svg, .html, .js) or unknown binaries are forced to download safely
    return { kind: 'download-binary', mimeType: 'application/octet-stream', filename };
  }
}
