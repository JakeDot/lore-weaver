import { Binary, Db, GridFSBucket, ObjectId } from 'mongodb';
import type { DataStore } from '../mongoStore.ts';
import {
  GIT_HASH_RE,
  type GitObjectType,
  hashGitObject,
  type StoredGitObject,
} from './gitProtocol.ts';

export type GitVisibility = 'public' | 'private';

export interface GitObjectDisplayHint {
  virtualPath?: string;
  filename?: string;
  mimeType?: string;
  entityType?: 'readme' | 'story' | 'chapter' | 'turn' | 'meta' | 'asset' | 'file';
  storyId?: string;
  storyTitle?: string;
  chapterNumber?: number;
  turnNumber?: number;
}

export interface StoredGitObjectRecord extends StoredGitObject {
  size: number;
  visibility: GitVisibility;
  ownerUid: string | null;
  hint?: GitObjectDisplayHint;
  createdAtMs: number;
}

export interface StoredGitRef {
  repoKey: string;
  refName: string;
  hash: string;
  updatedAtMs: number;
}

interface GitObjectDoc {
  _id: string; // 40-char SHA-1
  type: GitObjectType;
  size: number;
  data?: Binary;
  gridfsId?: ObjectId;
  visibility: GitVisibility;
  ownerUid: string | null;
  hint?: GitObjectDisplayHint;
  createdAt: Date;
}

interface GitRefDoc {
  _id: string; // `${repoKey}:${refName}`
  repoKey: string;
  refName: string;
  hash: string;
  updatedAt: Date;
}

const INLINE_BLOB_LIMIT = 2 * 1024 * 1024; // 2 MB inline in doc; larger blobs go to GridFS `git_blobs`

async function readGridFsBuffer(bucket: GridFSBucket, id: ObjectId): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    const stream = bucket.openDownloadStream(id);
    stream.on('data', (chunk: Buffer) => chunks.push(chunk));
    stream.on('error', reject);
    stream.on('end', () => resolve(Buffer.concat(chunks)));
  });
}

async function writeGridFsBuffer(
  bucket: GridFSBucket,
  hash: string,
  content: Buffer,
): Promise<ObjectId> {
  return new Promise((resolve, reject) => {
    const upload = bucket.openUploadStream(hash, {
      metadata: { gitHash: hash, size: content.length },
    });
    upload.on('error', reject);
    upload.on('finish', () => resolve(upload.id as ObjectId));
    upload.end(content);
  });
}

export class GitObjectStore {
  private readonly store: DataStore;
  private readonly memObjects = new Map<string, StoredGitObjectRecord>();
  private readonly memRefs = new Map<string, StoredGitRef>();
  private indexedDbs = new WeakSet<Db>();

  constructor(store: DataStore) {
    this.store = store;
  }

  private async getDb(): Promise<Db | null> {
    if (!this.store.getDb) return null;
    const db = await this.store.getDb();
    if (db && !this.indexedDbs.has(db)) {
      this.indexedDbs.add(db);
      await Promise.all([
        db.collection<GitRefDoc>('git_refs').createIndex({ repoKey: 1 }),
        db.collection<GitObjectDoc>('git_objects').createIndex({ visibility: 1 }),
      ]).catch(() => {
        // Non-fatal if index already exists
      });
    }
    return db;
  }

  async putObject(
    type: GitObjectType,
    content: Buffer,
    options: {
      visibility: GitVisibility;
      ownerUid?: string | null;
      hint?: GitObjectDisplayHint;
    },
  ): Promise<StoredGitObjectRecord> {
    const hash = hashGitObject(type, content);
    const nowMs = Date.now();
    const record: StoredGitObjectRecord = {
      hash,
      type,
      content,
      size: content.length,
      visibility: options.visibility,
      ownerUid: options.ownerUid ?? null,
      hint: options.hint,
      createdAtMs: nowMs,
    };

    const db = await this.getDb();
    if (!db) {
      const existing = this.memObjects.get(hash);
      if (existing) {
        const mergedVis: GitVisibility =
          existing.visibility === 'public' || options.visibility === 'public'
            ? 'public'
            : 'private';
        const merged: StoredGitObjectRecord = {
          ...existing,
          visibility: mergedVis,
          hint: options.hint ?? existing.hint,
        };
        this.memObjects.set(hash, merged);
        return merged;
      }
      this.memObjects.set(hash, record);
      return record;
    }

    const col = db.collection<GitObjectDoc>('git_objects');
    const existing = await col.findOne(
      { _id: hash },
      { projection: { _id: 1, visibility: 1, hint: 1, ownerUid: 1 } },
    );

    if (existing) {
      const updateSet: Partial<GitObjectDoc> = {};
      if (existing.visibility !== 'public' && options.visibility === 'public') {
        updateSet.visibility = 'public';
      }
      if (options.hint) {
        updateSet.hint = options.hint;
      }
      if (Object.keys(updateSet).length > 0) {
        await col.updateOne({ _id: hash }, { $set: updateSet });
      }
      return {
        ...record,
        visibility:
          existing.visibility === 'public' || options.visibility === 'public'
            ? 'public'
            : 'private',
        ownerUid: existing.ownerUid ?? record.ownerUid,
        hint: options.hint ?? existing.hint,
      };
    }

    const doc: GitObjectDoc = {
      _id: hash,
      type,
      size: content.length,
      visibility: options.visibility,
      ownerUid: options.ownerUid ?? null,
      ...(options.hint ? { hint: options.hint } : {}),
      createdAt: new Date(nowMs),
    };

    if (content.length <= INLINE_BLOB_LIMIT) {
      doc.data = new Binary(content);
    } else {
      const bucket = new GridFSBucket(db, { bucketName: 'git_blobs' });
      doc.gridfsId = await writeGridFsBuffer(bucket, hash, content);
    }

    await col.updateOne({ _id: hash }, { $setOnInsert: doc }, { upsert: true });
    return record;
  }

  async getObjectRaw(hash: string): Promise<StoredGitObjectRecord | null> {
    if (!GIT_HASH_RE.test(hash)) return null;
    const db = await this.getDb();
    if (!db) {
      return this.memObjects.get(hash) ?? null;
    }

    const doc = await db.collection<GitObjectDoc>('git_objects').findOne({ _id: hash });
    if (!doc) return null;

    let content: Buffer;
    if (doc.data) {
      content = Buffer.from(doc.data.buffer);
    } else if (doc.gridfsId) {
      const bucket = new GridFSBucket(db, { bucketName: 'git_blobs' });
      content = await readGridFsBuffer(bucket, doc.gridfsId);
    } else {
      content = Buffer.alloc(0);
    }

    return {
      hash: doc._id,
      type: doc.type,
      content,
      size: doc.size,
      visibility: doc.visibility,
      ownerUid: doc.ownerUid ?? null,
      hint: doc.hint,
      createdAtMs: doc.createdAt?.getTime?.() ?? Date.now(),
    };
  }

  async getObjectForViewer(
    hash: string,
    viewer?: { uid: string; isAdmin?: boolean } | null,
  ): Promise<StoredGitObjectRecord | null> {
    const obj = await this.getObjectRaw(hash);
    if (!obj) return null;
    if (obj.visibility === 'public') return obj;
    if (viewer && (viewer.isAdmin || (obj.ownerUid && obj.ownerUid === viewer.uid))) {
      return obj;
    }
    return null;
  }

  async setRef(repoKey: string, refName: string, hash: string): Promise<void> {
    if (!GIT_HASH_RE.test(hash)) {
      throw new Error(`Invalid ref hash: ${hash}`);
    }
    const nowMs = Date.now();
    const id = `${repoKey}:${refName}`;
    const db = await this.getDb();
    if (!db) {
      this.memRefs.set(id, { repoKey, refName, hash, updatedAtMs: nowMs });
      return;
    }

    await db.collection<GitRefDoc>('git_refs').updateOne(
      { _id: id },
      {
        $set: {
          repoKey,
          refName,
          hash,
          updatedAt: new Date(nowMs),
        },
      },
      { upsert: true },
    );
  }

  async deleteRef(repoKey: string, refName: string): Promise<void> {
    const id = `${repoKey}:${refName}`;
    const db = await this.getDb();
    if (!db) {
      this.memRefs.delete(id);
      return;
    }
    await db.collection<GitRefDoc>('git_refs').deleteOne({ _id: id });
  }

  async getRef(repoKey: string, refName: string): Promise<StoredGitRef | null> {
    const id = `${repoKey}:${refName}`;
    const db = await this.getDb();
    if (!db) {
      return this.memRefs.get(id) ?? null;
    }
    const doc = await db.collection<GitRefDoc>('git_refs').findOne({ _id: id });
    if (!doc) return null;
    return {
      repoKey: doc.repoKey,
      refName: doc.refName,
      hash: doc.hash,
      updatedAtMs: doc.updatedAt?.getTime?.() ?? Date.now(),
    };
  }

  async listRefs(repoKey: string): Promise<StoredGitRef[]> {
    const db = await this.getDb();
    if (!db) {
      return Array.from(this.memRefs.values())
        .filter((r) => r.repoKey === repoKey)
        .sort((a, b) => a.refName.localeCompare(b.refName));
    }
    const docs = await db
      .collection<GitRefDoc>('git_refs')
      .find({ repoKey })
      .sort({ refName: 1 })
      .toArray();
    return docs.map((doc) => ({
      repoKey: doc.repoKey,
      refName: doc.refName,
      hash: doc.hash,
      updatedAtMs: doc.updatedAt?.getTime?.() ?? Date.now(),
    }));
  }
}
