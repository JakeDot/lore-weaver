import { Collection, Db, MongoClient } from 'mongodb';
import type {
  CollaborationSession,
  CommentTargetType,
  ModelThinkingLevel,
  PublicStoryWork,
  SharedWork,
  ShareScope,
  StoryComment,
  StoryProject,
  StorySubscription,
  TtsVoiceName,
  UserCollection,
} from '../src/types/story.ts';
import {
  generateId,
  generateSessionToken,
  getSessionExpiresAt,
  hashPassword,
  hashSessionToken,
  makeAuthError,
  sanitizeId,
  VALID_ID_RE,
  verifyPassword,
} from './auth.ts';
import type { VerifiedUser } from './auth.ts';

export interface StoredUserSettings {
  uid: string;
  displayName: string;
  username?: string;
  email: string;
  photoURL?: string;
  preferredModel: string;
  thinkingLevel: ModelThinkingLevel;
  preferredVoice: TtsVoiceName;
  autoPlayNarration: boolean;
  allowedModels: string[];
  activeStoryId?: string;
}

export interface UserSettingsPatch {
  username?: string;
  preferredModel?: string;
  thinkingLevel?: ModelThinkingLevel;
  preferredVoice?: TtsVoiceName;
  autoPlayNarration?: boolean;
  allowedModels?: string[];
  activeStoryId?: string;
}

export interface CollabMembershipResult {
  authorized: boolean;
  role: 'owner' | 'editor';
  displayName: string;
}

interface UserDoc {
  _id: string;
  email: string;
  displayName: string;
  username?: string;
  photoURL?: string;
  passwordHash: string;
  preferredModel: string;
  thinkingLevel: ModelThinkingLevel;
  preferredVoice: TtsVoiceName;
  autoPlayNarration: boolean;
  allowedModels: string[];
  activeStoryId?: string;
  createdAt: Date;
  updatedAt: Date;
}

interface SessionDoc {
  _id: string; // SHA-256 hash of bearer token
  uid: string;
  createdAt: Date;
  expiresAt: Date;
}

interface StoryDoc extends Omit<StoryProject, 'id' | 'updatedAt'> {
  _id: string; // `${ownerUid}:${storyId}`
  storyId: string;
  ownerUid: string;
  clientUpdatedAt: number;
  createdAt: Date;
  updatedAt: Date;
}

interface SharedWorkDoc extends SharedWork {
  _id: string;
  createdAt: Date;
  updatedAt: Date;
}

interface CollabMemberEntry {
  uid: string;
  displayName: string;
  role: 'owner' | 'editor';
  joinedAt: number;
}

interface CollaborationDoc extends CollaborationSession {
  _id: string;
  members: Record<string, CollabMemberEntry>;
  createdAt: Date;
  updatedAt: Date;
}

interface PublicStoryDoc extends PublicStoryWork {
  _id: string;
  createdAt: Date;
  updatedAt: Date;
}

interface KudoDoc {
  _id: string; // `${publicId}:${kudoId}`
  storyId: string;
  kudoId: string;
  ownerUid?: string;
  isAnonymous: boolean;
  createdAt: Date;
}

interface CommentDoc extends StoryComment {
  _id: string;
  createdAt: Date;
  updatedAt: Date;
}

interface CollectionDoc extends UserCollection {
  _id: string; // `${ownerUid}:${collectionId}`
  createdAt: Date;
  updatedAt: Date;
}

interface SubscriptionDoc extends StorySubscription {
  _id: string; // `${ownerUid}:${storyId}`
  ownerUid: string;
  createdAt: Date;
  updatedAt: Date;
}

function toPublicUser(doc: UserDoc): VerifiedUser {
  return {
    uid: doc._id,
    email: doc.email,
    displayName: doc.displayName,
    username: doc.username,
    photoURL: doc.photoURL,
    emailVerified: true,
  };
}

function toPublicSettings(doc: UserDoc): StoredUserSettings {
  return {
    uid: doc._id,
    displayName: doc.displayName,
    username: doc.username,
    email: doc.email,
    photoURL: doc.photoURL,
    preferredModel: doc.preferredModel,
    thinkingLevel: doc.thinkingLevel,
    preferredVoice: doc.preferredVoice,
    autoPlayNarration: doc.autoPlayNarration,
    allowedModels: Array.isArray(doc.allowedModels) ? doc.allowedModels : [],
    activeStoryId: doc.activeStoryId,
  };
}

function toStoryProject(doc: StoryDoc): StoryProject {
  const {
    _id: _ignoredId,
    storyId,
    ownerUid: _ignoredOwner,
    clientUpdatedAt,
    createdAt: _c,
    updatedAt: _u,
    ...rest
  } = doc;
  return {
    ...rest,
    id: storyId,
    updatedAt: typeof clientUpdatedAt === 'number' ? clientUpdatedAt : Date.now(),
  };
}

function toSharedWork(doc: SharedWorkDoc): SharedWork {
  const { _id: _ignoredId, createdAt: _c, updatedAt: _u, ...rest } = doc;
  return rest;
}

function toCollaborationSession(doc: CollaborationDoc): CollaborationSession {
  const { _id: _ignoredId, members: _m, createdAt: _c, updatedAt: _u, ...rest } = doc;
  return rest;
}

function toPublicStoryWork(doc: PublicStoryDoc): PublicStoryWork {
  const { _id: _ignoredId, createdAt: _c, updatedAt: _u, ...rest } = doc;
  return rest;
}

function toComment(doc: CommentDoc): StoryComment {
  const { _id: _ignoredId, createdAt: _c, updatedAt: _u, ...rest } = doc;
  return rest;
}

function toUserCollection(doc: CollectionDoc): UserCollection {
  const { _id: _ignoredId, createdAt: _c, updatedAt: _u, ...rest } = doc;
  return rest;
}

function toSubscription(doc: SubscriptionDoc): StorySubscription {
  const { _id: _ignoredId, ownerUid: _o, createdAt: _c, updatedAt: _u, ...rest } = doc;
  return rest;
}

function stripUndefined<T>(value: T): T {
  if (Array.isArray(value)) {
    return value
      .filter((item) => item !== undefined)
      .map((item) => stripUndefined(item)) as unknown as T;
  }
  if (value && typeof value === 'object' && !(value instanceof Date)) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v !== undefined) {
        out[k] = stripUndefined(v);
      }
    }
    return out as T;
  }
  return value;
}

export interface DataStore {
  isConfigured: () => boolean;
  registerUser: (input: {
    email: string;
    password: string;
    displayName?: string;
    username?: string;
  }) => Promise<{ token: string; user: VerifiedUser; settings: StoredUserSettings }>;
  loginUser: (input: {
    email: string;
    password: string;
  }) => Promise<{ token: string; user: VerifiedUser; settings: StoredUserSettings }>;
  logoutToken: (token: string) => Promise<void>;
  verifySessionToken: (token: string) => Promise<VerifiedUser>;
  getUserWithSettings: (
    uid: string,
  ) => Promise<{ user: VerifiedUser; settings: StoredUserSettings } | null>;
  updateUserSettings: (uid: string, patch: UserSettingsPatch) => Promise<StoredUserSettings>;

  listStories: (uid: string) => Promise<StoryProject[]>;
  upsertStory: (uid: string, story: StoryProject) => Promise<StoryProject>;
  deleteStory: (uid: string, storyId: string) => Promise<void>;

  findExistingShare: (
    uid: string,
    sourceStoryId: string,
    scope: ShareScope,
    targetId: string,
  ) => Promise<SharedWork | null>;
  upsertSharedWork: (
    user: VerifiedUser,
    share: Omit<SharedWork, 'ownerUid' | 'authorName' | 'createdAtMs' | 'updatedAtMs'>,
  ) => Promise<SharedWork>;
  getSharedWork: (shareId: string) => Promise<SharedWork | null>;
  deleteSharedWork: (uid: string, shareId: string) => Promise<boolean>;

  findExistingCollaboration: (
    uid: string,
    sourceStoryId: string,
  ) => Promise<CollaborationSession | null>;
  upsertCollaboration: (
    user: VerifiedUser,
    collab: Omit<
      CollaborationSession,
      'ownerUid' | 'ownerName' | 'lastEditedByUid' | 'lastEditedByName' | 'createdAtMs' | 'updatedAtMs'
    >,
  ) => Promise<CollaborationSession>;
  joinCollaboration: (
    user: VerifiedUser,
    collabId: string,
  ) => Promise<CollaborationSession | null>;
  getCollaborationForMember: (
    uid: string,
    collabId: string,
  ) => Promise<CollaborationSession | null>;
  updateCollaborationForMember: (
    user: VerifiedUser,
    collabId: string,
    project: StoryProject,
  ) => Promise<CollaborationSession | null>;
  deleteCollaboration: (uid: string, collabId: string) => Promise<boolean>;
  verifyCollabRoomMembership: (
    collabId: string,
    user: VerifiedUser,
  ) => Promise<CollabMembershipResult | null>;

  listPublicStories: () => Promise<PublicStoryWork[]>;
  getPublicStory: (publicId: string) => Promise<PublicStoryWork | null>;
  syncPublicStory: (
    user: VerifiedUser,
    publicId: string,
    story: Omit<
      PublicStoryWork,
      'id' | 'ownerUid' | 'authorName' | 'kudosCount' | 'commentCount' | 'createdAtMs' | 'updatedAtMs'
    > | null,
  ) => Promise<PublicStoryWork | null>;

  listStoryComments: (publicId: string) => Promise<StoryComment[]>;
  addStoryComment: (
    user: VerifiedUser,
    publicId: string,
    payload: {
      body: string;
      targetType?: CommentTargetType;
      targetId?: string;
      targetLabel?: string;
      chapterOrSceneLabel?: string;
      parentCommentId?: string;
    },
  ) => Promise<StoryComment | null>;
  deleteStoryComment: (
    user: VerifiedUser,
    publicId: string,
    commentId: string,
  ) => Promise<boolean>;

  hasGivenKudo: (publicId: string, kudoId: string) => Promise<boolean>;
  giveKudo: (
    publicId: string,
    kudoId: string,
    ownerUid: string | null,
  ) => Promise<number | null>;

  listCollections: (uid: string) => Promise<UserCollection[]>;
  upsertCollection: (uid: string, item: UserCollection) => Promise<UserCollection>;
  deleteCollection: (uid: string, collectionId: string) => Promise<void>;

  listSubscriptions: (uid: string) => Promise<StorySubscription[]>;
  upsertSubscription: (uid: string, item: StorySubscription) => Promise<StorySubscription>;
  deleteSubscription: (uid: string, storyId: string) => Promise<void>;

  close: () => Promise<void>;
}

export class MongoDataStore implements DataStore {
  private readonly uri: string;
  private readonly dbName: string;
  private client: MongoClient | null = null;
  private db: Db | null = null;
  private connectPromise: Promise<Db> | null = null;

  constructor(uri: string, dbName = 'folio_and_canon') {
    this.uri = uri.trim();
    this.dbName = dbName.trim() || 'folio_and_canon';
  }

  isConfigured(): boolean {
    return Boolean(this.uri);
  }

  private async ensureDb(): Promise<Db> {
    if (!this.uri) {
      throw makeAuthError(
        'MongoDB is not configured on the server. Set MONGODB_URI to enable accounts and cloud sync.',
        503,
        'database_unconfigured',
      );
    }
    if (this.db) return this.db;
    if (!this.connectPromise) {
      this.connectPromise = (async () => {
        const client = new MongoClient(this.uri, {
          maxPoolSize: 10,
          serverSelectionTimeoutMS: 8000,
        });
        await client.connect();
        const db = client.db(this.dbName);
        await Promise.all([
          db.collection<UserDoc>('users').createIndex({ email: 1 }, { unique: true }),
          db
            .collection<SessionDoc>('sessions')
            .createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
          db
            .collection<StoryDoc>('stories')
            .createIndex({ ownerUid: 1, clientUpdatedAt: -1 }),
          db
            .collection<SharedWorkDoc>('sharedWorks')
            .createIndex({ ownerUid: 1, sourceStoryId: 1, scope: 1, targetId: 1 }),
          db
            .collection<CollaborationDoc>('collaborations')
            .createIndex({ ownerUid: 1, sourceStoryId: 1 }),
          db
            .collection<PublicStoryDoc>('publicStories')
            .createIndex({ updatedAtMs: -1 }),
          db
            .collection<CommentDoc>('publicStoryComments')
            .createIndex({ storyId: 1, createdAtMs: 1 }),
          db.collection<KudoDoc>('publicStoryKudos').createIndex({ storyId: 1 }),
          db
            .collection<CollectionDoc>('collections')
            .createIndex({ ownerUid: 1, updatedAtMs: -1 }),
          db
            .collection<SubscriptionDoc>('subscriptions')
            .createIndex({ ownerUid: 1, updatedAtMs: -1 }),
        ]);
        this.client = client;
        this.db = db;
        return db;
      })().catch((err) => {
        this.connectPromise = null;
        throw err;
      });
    }
    return this.connectPromise;
  }

  private col<T extends { _id: string }>(db: Db, name: string): Collection<T> {
    return db.collection<T>(name);
  }

  async registerUser(input: {
    email: string;
    password: string;
    displayName?: string;
    username?: string;
  }) {
    const db = await this.ensureDb();
    const users = this.col<UserDoc>(db, 'users');
    const sessions = this.col<SessionDoc>(db, 'sessions');

    const normalizedEmail = input.email.trim().toLowerCase();
    const existing = await users.findOne({ email: { $eq: normalizedEmail } });
    if (existing) {
      throw makeAuthError('An account with that email already exists.', 409, 'email_taken');
    }

    const uid = generateId('u');
    const now = new Date();
    const cleanUsername = input.username?.trim().slice(0, 40) || undefined;
    const cleanDisplayName =
      input.displayName?.trim().slice(0, 120) ||
      cleanUsername ||
      normalizedEmail.split('@')[0].slice(0, 120) ||
      'Author';

    const doc: UserDoc = {
      _id: uid,
      email: normalizedEmail,
      displayName: cleanDisplayName,
      username: cleanUsername,
      passwordHash: hashPassword(input.password),
      preferredModel: 'gemini-4-hydrogen',
      thinkingLevel: 'HIGH',
      preferredVoice: 'Charon',
      autoPlayNarration: false,
      allowedModels: [],
      createdAt: now,
      updatedAt: now,
    };

    try {
      await users.insertOne(stripUndefined(doc));
    } catch (err) {
      if ((err as { code?: number })?.code === 11000) {
        throw makeAuthError('An account with that email already exists.', 409, 'email_taken');
      }
      throw err;
    }

    const token = generateSessionToken();
    await sessions.insertOne({
      _id: hashSessionToken(token),
      uid,
      createdAt: now,
      expiresAt: getSessionExpiresAt(),
    });

    return { token, user: toPublicUser(doc), settings: toPublicSettings(doc) };
  }

  async loginUser(input: { email: string; password: string }) {
    const db = await this.ensureDb();
    const users = this.col<UserDoc>(db, 'users');
    const sessions = this.col<SessionDoc>(db, 'sessions');

    const normalizedEmail = input.email.trim().toLowerCase();
    const doc = await users.findOne({ email: { $eq: normalizedEmail } });
    if (!doc || !verifyPassword(input.password, doc.passwordHash)) {
      throw makeAuthError('Invalid email or password.', 401, 'invalid_credentials');
    }

    const token = generateSessionToken();
    await sessions.insertOne({
      _id: hashSessionToken(token),
      uid: doc._id,
      createdAt: new Date(),
      expiresAt: getSessionExpiresAt(),
    });

    return { token, user: toPublicUser(doc), settings: toPublicSettings(doc) };
  }

  async logoutToken(token: string): Promise<void> {
    if (!this.isConfigured() || !token) return;
    const db = await this.ensureDb();
    await this.col<SessionDoc>(db, 'sessions').deleteOne({
      _id: { $eq: hashSessionToken(token) },
    });
  }

  async verifySessionToken(token: string): Promise<VerifiedUser> {
    if (!token || typeof token !== 'string') {
      throw makeAuthError('Authentication token is required.', 401, 'unauthorized');
    }
    const db = await this.ensureDb();
    const sessions = this.col<SessionDoc>(db, 'sessions');
    const users = this.col<UserDoc>(db, 'users');

    const tokenHash = hashSessionToken(token.trim());
    const session = await sessions.findOne({ _id: { $eq: tokenHash } });
    if (!session || session.expiresAt.getTime() <= Date.now()) {
      if (session) {
        await sessions.deleteOne({ _id: { $eq: tokenHash } });
      }
      throw makeAuthError('Authentication token has expired.', 401, 'token_expired');
    }

    const userDoc = await users.findOne({ _id: { $eq: session.uid } });
    if (!userDoc) {
      throw makeAuthError('Account associated with session not found.', 401, 'unauthorized');
    }
    return toPublicUser(userDoc);
  }

  async getUserWithSettings(uid: string) {
    const db = await this.ensureDb();
    const doc = await this.col<UserDoc>(db, 'users').findOne({ _id: { $eq: uid } });
    if (!doc) return null;
    return { user: toPublicUser(doc), settings: toPublicSettings(doc) };
  }

  async updateUserSettings(uid: string, patch: UserSettingsPatch): Promise<StoredUserSettings> {
    const db = await this.ensureDb();
    const users = this.col<UserDoc>(db, 'users');

    const setFields: Record<string, unknown> = { updatedAt: new Date() };
    if (patch.username !== undefined) {
      const clean = patch.username.trim().slice(0, 40);
      setFields.username = clean;
      if (clean) setFields.displayName = clean;
    }
    if (patch.preferredModel !== undefined) {
      setFields.preferredModel = patch.preferredModel.trim().slice(0, 100);
    }
    if (patch.thinkingLevel !== undefined) {
      setFields.thinkingLevel = patch.thinkingLevel;
    }
    if (patch.preferredVoice !== undefined) {
      setFields.preferredVoice = patch.preferredVoice;
    }
    if (patch.autoPlayNarration !== undefined) {
      setFields.autoPlayNarration = patch.autoPlayNarration;
    }
    if (patch.allowedModels !== undefined) {
      setFields.allowedModels = patch.allowedModels.slice(0, 20);
    }
    if (patch.activeStoryId !== undefined) {
      setFields.activeStoryId = patch.activeStoryId.trim().slice(0, 128);
    }

    const updated = await users.findOneAndUpdate(
      { _id: { $eq: uid } },
      { $set: setFields },
      { returnDocument: 'after' },
    );
    if (!updated) {
      throw makeAuthError('User account not found.', 404, 'not_found');
    }
    return toPublicSettings(updated);
  }

  async listStories(uid: string): Promise<StoryProject[]> {
    const db = await this.ensureDb();
    const docs = await this.col<StoryDoc>(db, 'stories')
      .find({ ownerUid: { $eq: uid } })
      .sort({ clientUpdatedAt: -1 })
      .toArray();
    return docs.map(toStoryProject);
  }

  async upsertStory(uid: string, story: StoryProject): Promise<StoryProject> {
    const db = await this.ensureDb();
    const stories = this.col<StoryDoc>(db, 'stories');
    const storyId = sanitizeId(story.id, 'story');
    const docId = `${uid}:${storyId}`;
    const now = new Date();
    const clientUpdatedAt =
      typeof story.updatedAt === 'number' && Number.isFinite(story.updatedAt)
        ? story.updatedAt
        : Date.now();

    const { id: _ignored, ...storyBody } = story;
    const setDoc: Record<string, unknown> = stripUndefined({
      ...storyBody,
      storyId,
      ownerUid: uid,
      clientUpdatedAt,
      updatedAt: now,
    });

    await stories.updateOne(
      { _id: { $eq: docId }, ownerUid: { $eq: uid } },
      {
        $set: setDoc,
        $setOnInsert: { _id: docId, createdAt: now },
      },
      { upsert: true },
    );
    return { ...story, id: storyId, updatedAt: clientUpdatedAt };
  }

  async deleteStory(uid: string, storyId: string): Promise<void> {
    const db = await this.ensureDb();
    const safeId = sanitizeId(storyId, 'story');
    await this.col<StoryDoc>(db, 'stories').deleteOne({
      _id: { $eq: `${uid}:${safeId}` },
      ownerUid: { $eq: uid },
    });
  }

  async findExistingShare(
    uid: string,
    sourceStoryId: string,
    scope: ShareScope,
    targetId: string,
  ): Promise<SharedWork | null> {
    const db = await this.ensureDb();
    const doc = await this.col<SharedWorkDoc>(db, 'sharedWorks').findOne({
      ownerUid: { $eq: uid },
      sourceStoryId: { $eq: sanitizeId(sourceStoryId, 'story') },
      scope: { $eq: scope },
      targetId: { $eq: targetId.trim().slice(0, 128) },
    });
    return doc ? toSharedWork(doc) : null;
  }

  async upsertSharedWork(
    user: VerifiedUser,
    share: Omit<SharedWork, 'ownerUid' | 'authorName' | 'createdAtMs' | 'updatedAtMs'>,
  ): Promise<SharedWork> {
    const db = await this.ensureDb();
    const col = this.col<SharedWorkDoc>(db, 'sharedWorks');
    const shareId = VALID_ID_RE.test(share.id) ? share.id : generateId('sh');

    const existing = await col.findOne({ _id: { $eq: shareId } });
    if (existing && existing.ownerUid !== user.uid) {
      throw makeAuthError('You do not own this share link.', 403, 'forbidden');
    }

    const now = new Date();
    const payload: SharedWorkDoc = stripUndefined({
      ...share,
      _id: shareId,
      id: shareId,
      ownerUid: user.uid,
      authorName: (user.username || user.displayName || 'Author').slice(0, 120),
      createdAtMs: existing?.createdAtMs ?? now.getTime(),
      updatedAtMs: now.getTime(),
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    });

    await col.replaceOne({ _id: { $eq: shareId } }, payload, { upsert: true });
    return toSharedWork(payload);
  }

  async getSharedWork(shareId: string): Promise<SharedWork | null> {
    if (!VALID_ID_RE.test(shareId)) return null;
    const db = await this.ensureDb();
    const doc = await this.col<SharedWorkDoc>(db, 'sharedWorks').findOne({
      _id: { $eq: shareId },
    });
    return doc ? toSharedWork(doc) : null;
  }

  async deleteSharedWork(uid: string, shareId: string): Promise<boolean> {
    if (!VALID_ID_RE.test(shareId)) return false;
    const db = await this.ensureDb();
    const res = await this.col<SharedWorkDoc>(db, 'sharedWorks').deleteOne({
      _id: { $eq: shareId },
      ownerUid: { $eq: uid },
    });
    return res.deletedCount > 0;
  }

  async findExistingCollaboration(
    uid: string,
    sourceStoryId: string,
  ): Promise<CollaborationSession | null> {
    const db = await this.ensureDb();
    const doc = await this.col<CollaborationDoc>(db, 'collaborations').findOne({
      ownerUid: { $eq: uid },
      sourceStoryId: { $eq: sanitizeId(sourceStoryId, 'story') },
    });
    return doc ? toCollaborationSession(doc) : null;
  }

  async upsertCollaboration(
    user: VerifiedUser,
    collab: Omit<
      CollaborationSession,
      'ownerUid' | 'ownerName' | 'lastEditedByUid' | 'lastEditedByName' | 'createdAtMs' | 'updatedAtMs'
    >,
  ): Promise<CollaborationSession> {
    const db = await this.ensureDb();
    const col = this.col<CollaborationDoc>(db, 'collaborations');
    const collabId = VALID_ID_RE.test(collab.id) ? collab.id : generateId('co');

    const existing = await col.findOne({ _id: { $eq: collabId } });
    if (existing && existing.ownerUid !== user.uid) {
      throw makeAuthError('You do not own this collaboration room.', 403, 'forbidden');
    }

    const now = new Date();
    const displayName = (user.username || user.displayName || 'Author').slice(0, 120);
    const members: Record<string, CollabMemberEntry> = {
      ...(existing?.members ?? {}),
      [user.uid]: {
        uid: user.uid,
        displayName,
        role: 'owner',
        joinedAt: existing?.members?.[user.uid]?.joinedAt ?? now.getTime(),
      },
    };

    const payload: CollaborationDoc = stripUndefined({
      ...collab,
      _id: collabId,
      id: collabId,
      ownerUid: user.uid,
      ownerName: displayName,
      lastEditedByUid: user.uid,
      lastEditedByName: displayName,
      createdAtMs: existing?.createdAtMs ?? now.getTime(),
      updatedAtMs: now.getTime(),
      members,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    });

    await col.replaceOne({ _id: { $eq: collabId } }, payload, { upsert: true });
    return toCollaborationSession(payload);
  }

  async joinCollaboration(
    user: VerifiedUser,
    collabId: string,
  ): Promise<CollaborationSession | null> {
    if (!VALID_ID_RE.test(collabId)) return null;
    const db = await this.ensureDb();
    const col = this.col<CollaborationDoc>(db, 'collaborations');
    const existing = await col.findOne({ _id: { $eq: collabId } });
    if (!existing) return null;

    const displayName = (user.username || user.displayName || 'Collaborator').slice(0, 120);
    const role: 'owner' | 'editor' = existing.ownerUid === user.uid ? 'owner' : 'editor';
    const memberEntry: CollabMemberEntry = {
      uid: user.uid,
      displayName,
      role,
      joinedAt: existing.members?.[user.uid]?.joinedAt ?? Date.now(),
    };

    const updated = await col.findOneAndUpdate(
      { _id: { $eq: collabId } },
      { $set: { [`members.${user.uid}`]: memberEntry } },
      { returnDocument: 'after' },
    );
    return updated ? toCollaborationSession(updated) : null;
  }

  async getCollaborationForMember(
    uid: string,
    collabId: string,
  ): Promise<CollaborationSession | null> {
    if (!VALID_ID_RE.test(collabId)) return null;
    const db = await this.ensureDb();
    const doc = await this.col<CollaborationDoc>(db, 'collaborations').findOne({
      _id: { $eq: collabId },
    });
    if (!doc) return null;
    if (doc.ownerUid !== uid && !doc.members?.[uid]) {
      throw makeAuthError(
        'Join this collaboration room first to access its manuscript.',
        403,
        'forbidden',
      );
    }
    return toCollaborationSession(doc);
  }

  async updateCollaborationForMember(
    user: VerifiedUser,
    collabId: string,
    project: StoryProject,
  ): Promise<CollaborationSession | null> {
    if (!VALID_ID_RE.test(collabId)) return null;
    const db = await this.ensureDb();
    const col = this.col<CollaborationDoc>(db, 'collaborations');
    const existing = await col.findOne({ _id: { $eq: collabId } });
    if (!existing) return null;
    if (existing.ownerUid !== user.uid && !existing.members?.[user.uid]) {
      throw makeAuthError('You are not a member of this collaboration room.', 403, 'forbidden');
    }

    const now = new Date();
    const editorName = (user.username || user.displayName || 'Collaborator').slice(0, 120);
    const updated = await col.findOneAndUpdate(
      { _id: { $eq: collabId } },
      {
        $set: stripUndefined({
          project,
          lastEditedByUid: user.uid,
          lastEditedByName: editorName,
          updatedAtMs: now.getTime(),
          updatedAt: now,
        }),
      },
      { returnDocument: 'after' },
    );
    return updated ? toCollaborationSession(updated) : null;
  }

  async deleteCollaboration(uid: string, collabId: string): Promise<boolean> {
    if (!VALID_ID_RE.test(collabId)) return false;
    const db = await this.ensureDb();
    const res = await this.col<CollaborationDoc>(db, 'collaborations').deleteOne({
      _id: { $eq: collabId },
      ownerUid: { $eq: uid },
    });
    return res.deletedCount > 0;
  }

  async verifyCollabRoomMembership(
    collabId: string,
    user: VerifiedUser,
  ): Promise<CollabMembershipResult | null> {
    if (!VALID_ID_RE.test(collabId) || !VALID_ID_RE.test(user.uid)) {
      return null;
    }
    const db = await this.ensureDb();
    const doc = await this.col<CollaborationDoc>(db, 'collaborations').findOne({
      _id: { $eq: collabId },
    });
    if (!doc) return null;

    const member = doc.members?.[user.uid];
    if (member) {
      return {
        authorized: true,
        role: doc.ownerUid === user.uid || member.role === 'owner' ? 'owner' : 'editor',
        displayName: (
          member.displayName ||
          user.username ||
          user.displayName ||
          'Collaborator'
        ).slice(0, 120),
      };
    }

    if (doc.ownerUid === user.uid) {
      return {
        authorized: true,
        role: 'owner',
        displayName: (
          doc.ownerName ||
          user.username ||
          user.displayName ||
          'Author'
        ).slice(0, 120),
      };
    }

    return null;
  }

  async listPublicStories(): Promise<PublicStoryWork[]> {
    const db = await this.ensureDb();
    const docs = await this.col<PublicStoryDoc>(db, 'publicStories')
      .find({ isPrivate: { $eq: false } })
      .sort({ updatedAtMs: -1 })
      .limit(200)
      .toArray();
    return docs.map(toPublicStoryWork);
  }

  async getPublicStory(publicId: string): Promise<PublicStoryWork | null> {
    if (!VALID_ID_RE.test(publicId)) return null;
    const db = await this.ensureDb();
    const doc = await this.col<PublicStoryDoc>(db, 'publicStories').findOne({
      _id: { $eq: publicId },
    });
    return doc ? toPublicStoryWork(doc) : null;
  }

  async syncPublicStory(
    user: VerifiedUser,
    publicId: string,
    story: Omit<
      PublicStoryWork,
      'id' | 'ownerUid' | 'authorName' | 'kudosCount' | 'commentCount' | 'createdAtMs' | 'updatedAtMs'
    > | null,
  ): Promise<PublicStoryWork | null> {
    if (!VALID_ID_RE.test(publicId)) {
      throw makeAuthError('Invalid public story ID.', 400, 'invalid_id');
    }
    const db = await this.ensureDb();
    const col = this.col<PublicStoryDoc>(db, 'publicStories');
    const existing = await col.findOne({ _id: { $eq: publicId } });
    if (existing && existing.ownerUid !== user.uid) {
      throw makeAuthError('You do not own this public story listing.', 403, 'forbidden');
    }

    if (!story || story.isPrivate) {
      await col.deleteOne({ _id: { $eq: publicId }, ownerUid: { $eq: user.uid } });
      return null;
    }

    const now = new Date();
    const payload: PublicStoryDoc = stripUndefined({
      ...story,
      _id: publicId,
      id: publicId,
      ownerUid: user.uid,
      authorName: (user.username || user.displayName || 'Author').slice(0, 120),
      isPrivate: false,
      kudosCount: existing?.kudosCount ?? 0,
      commentCount: existing?.commentCount ?? 0,
      createdAtMs: existing?.createdAtMs ?? now.getTime(),
      updatedAtMs: now.getTime(),
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    });

    await col.replaceOne({ _id: { $eq: publicId } }, payload, { upsert: true });
    return toPublicStoryWork(payload);
  }

  async listStoryComments(publicId: string): Promise<StoryComment[]> {
    if (!VALID_ID_RE.test(publicId)) return [];
    const db = await this.ensureDb();
    const docs = await this.col<CommentDoc>(db, 'publicStoryComments')
      .find({ storyId: { $eq: publicId } })
      .sort({ createdAtMs: 1 })
      .toArray();
    return docs.map(toComment);
  }

  async addStoryComment(
    user: VerifiedUser,
    publicId: string,
    payload: {
      body: string;
      targetType?: CommentTargetType;
      targetId?: string;
      targetLabel?: string;
      chapterOrSceneLabel?: string;
      parentCommentId?: string;
    },
  ): Promise<StoryComment | null> {
    if (!VALID_ID_RE.test(publicId)) return null;
    const db = await this.ensureDb();
    const storiesCol = this.col<PublicStoryDoc>(db, 'publicStories');
    const story = await storiesCol.findOne({ _id: { $eq: publicId } });
    if (!story) return null;

    const now = new Date();
    const commentId = generateId('cm');
    const doc: CommentDoc = stripUndefined({
      _id: commentId,
      id: commentId,
      storyId: publicId,
      authorUid: user.uid,
      authorName: (user.username || user.displayName || 'Reader').slice(0, 120),
      body: payload.body.trim().slice(0, 4000),
      targetType: payload.targetType,
      targetId: payload.targetId?.trim().slice(0, 128),
      targetLabel: payload.targetLabel?.trim().slice(0, 200),
      chapterOrSceneLabel: payload.chapterOrSceneLabel?.trim().slice(0, 200),
      parentCommentId: payload.parentCommentId?.trim().slice(0, 128),
      storyIsPrivate: story.isPrivate === true,
      createdAtMs: now.getTime(),
      updatedAtMs: now.getTime(),
      createdAt: now,
      updatedAt: now,
    });

    await this.col<CommentDoc>(db, 'publicStoryComments').insertOne(doc);
    await storiesCol.updateOne(
      { _id: { $eq: publicId } },
      { $inc: { commentCount: 1 } },
    );
    return toComment(doc);
  }

  async deleteStoryComment(
    user: VerifiedUser,
    publicId: string,
    commentId: string,
  ): Promise<boolean> {
    if (!VALID_ID_RE.test(publicId) || !VALID_ID_RE.test(commentId)) return false;
    const db = await this.ensureDb();
    const storiesCol = this.col<PublicStoryDoc>(db, 'publicStories');
    const commentsCol = this.col<CommentDoc>(db, 'publicStoryComments');

    const [story, comment] = await Promise.all([
      storiesCol.findOne({ _id: { $eq: publicId } }),
      commentsCol.findOne({ _id: { $eq: commentId }, storyId: { $eq: publicId } }),
    ]);
    if (!comment) return false;

    const isOwner = story?.ownerUid === user.uid;
    const isAuthor = comment.authorUid === user.uid;
    if (!isOwner && !isAuthor) {
      throw makeAuthError('You can only delete your own comments.', 403, 'forbidden');
    }

    const res = await commentsCol.deleteOne({
      _id: { $eq: commentId },
      storyId: { $eq: publicId },
    });
    if (res.deletedCount > 0 && story) {
      const nextCount = Math.max(0, (story.commentCount ?? 1) - 1);
      await storiesCol.updateOne(
        { _id: { $eq: publicId } },
        { $set: { commentCount: nextCount } },
      );
      return true;
    }
    return false;
  }

  async hasGivenKudo(publicId: string, kudoId: string): Promise<boolean> {
    if (!VALID_ID_RE.test(publicId) || !VALID_ID_RE.test(kudoId)) return false;
    const db = await this.ensureDb();
    const doc = await this.col<KudoDoc>(db, 'publicStoryKudos').findOne({
      _id: { $eq: `${publicId}:${kudoId}` },
    });
    return Boolean(doc);
  }

  async giveKudo(
    publicId: string,
    kudoId: string,
    ownerUid: string | null,
  ): Promise<number | null> {
    if (!VALID_ID_RE.test(publicId) || !VALID_ID_RE.test(kudoId)) return null;
    const db = await this.ensureDb();
    const storiesCol = this.col<PublicStoryDoc>(db, 'publicStories');
    const story = await storiesCol.findOne({ _id: { $eq: publicId } });
    if (!story) return null;

    const docId = `${publicId}:${kudoId}`;
    try {
      await this.col<KudoDoc>(db, 'publicStoryKudos').insertOne(
        stripUndefined({
          _id: docId,
          storyId: publicId,
          kudoId,
          ownerUid: ownerUid ?? undefined,
          isAnonymous: !ownerUid,
          createdAt: new Date(),
        }),
      );
    } catch (err) {
      if ((err as { code?: number })?.code === 11000) {
        return story.kudosCount ?? 0;
      }
      throw err;
    }

    const updated = await storiesCol.findOneAndUpdate(
      { _id: { $eq: publicId } },
      { $inc: { kudosCount: 1 } },
      { returnDocument: 'after' },
    );
    return updated?.kudosCount ?? (story.kudosCount ?? 0) + 1;
  }

  async listCollections(uid: string): Promise<UserCollection[]> {
    const db = await this.ensureDb();
    const docs = await this.col<CollectionDoc>(db, 'collections')
      .find({ ownerUid: { $eq: uid } })
      .sort({ updatedAtMs: -1 })
      .toArray();
    return docs.map(toUserCollection);
  }

  async upsertCollection(uid: string, item: UserCollection): Promise<UserCollection> {
    const db = await this.ensureDb();
    const collectionId = sanitizeId(item.id, 'col');
    const docId = `${uid}:${collectionId}`;
    const now = new Date();
    const payload: CollectionDoc = {
      _id: docId,
      id: collectionId,
      ownerUid: uid,
      name: (item.name || 'Untitled Collection').trim().slice(0, 120),
      description: (item.description || '').trim().slice(0, 1000),
      isPrivate: item.isPrivate === true,
      storyIds: Array.isArray(item.storyIds) ? item.storyIds.slice(0, 500) : [],
      createdAtMs: typeof item.createdAtMs === 'number' ? item.createdAtMs : now.getTime(),
      updatedAtMs: now.getTime(),
      createdAt: now,
      updatedAt: now,
    };

    await this.col<CollectionDoc>(db, 'collections').updateOne(
      { _id: { $eq: docId }, ownerUid: { $eq: uid } },
      {
        $set: {
          id: payload.id,
          name: payload.name,
          description: payload.description,
          isPrivate: payload.isPrivate,
          storyIds: payload.storyIds,
          updatedAtMs: payload.updatedAtMs,
          updatedAt: now,
        },
        $setOnInsert: {
          _id: docId,
          ownerUid: uid,
          createdAtMs: payload.createdAtMs,
          createdAt: now,
        },
      },
      { upsert: true },
    );
    return toUserCollection(payload);
  }

  async deleteCollection(uid: string, collectionId: string): Promise<void> {
    const db = await this.ensureDb();
    const safeId = sanitizeId(collectionId, 'col');
    await this.col<CollectionDoc>(db, 'collections').deleteOne({
      _id: { $eq: `${uid}:${safeId}` },
      ownerUid: { $eq: uid },
    });
  }

  async listSubscriptions(uid: string): Promise<StorySubscription[]> {
    const db = await this.ensureDb();
    const docs = await this.col<SubscriptionDoc>(db, 'subscriptions')
      .find({ ownerUid: { $eq: uid } })
      .sort({ updatedAtMs: -1 })
      .toArray();
    return docs.map(toSubscription);
  }

  async upsertSubscription(uid: string, item: StorySubscription): Promise<StorySubscription> {
    const db = await this.ensureDb();
    const storyId = sanitizeId(item.storyId, 'story');
    const docId = `${uid}:${storyId}`;
    const now = new Date();
    const payload: SubscriptionDoc = {
      _id: docId,
      ownerUid: uid,
      storyId,
      storyTitle: (item.storyTitle || 'Untitled Story').trim().slice(0, 200),
      authorName: (item.authorName || 'Author').trim().slice(0, 120),
      lastSeenTurnCount: Math.max(0, Math.floor(item.lastSeenTurnCount || 0)),
      lastSeenChapterCount: Math.max(0, Math.floor(item.lastSeenChapterCount || 0)),
      subscribedAtMs:
        typeof item.subscribedAtMs === 'number' ? item.subscribedAtMs : now.getTime(),
      updatedAtMs: now.getTime(),
      createdAt: now,
      updatedAt: now,
    };

    await this.col<SubscriptionDoc>(db, 'subscriptions').updateOne(
      { _id: { $eq: docId }, ownerUid: { $eq: uid } },
      {
        $set: {
          storyId: payload.storyId,
          storyTitle: payload.storyTitle,
          authorName: payload.authorName,
          lastSeenTurnCount: payload.lastSeenTurnCount,
          lastSeenChapterCount: payload.lastSeenChapterCount,
          updatedAtMs: payload.updatedAtMs,
          updatedAt: now,
        },
        $setOnInsert: {
          _id: docId,
          ownerUid: uid,
          subscribedAtMs: payload.subscribedAtMs,
          createdAt: now,
        },
      },
      { upsert: true },
    );
    return toSubscription(payload);
  }

  async deleteSubscription(uid: string, storyId: string): Promise<void> {
    const db = await this.ensureDb();
    const safeId = sanitizeId(storyId, 'story');
    await this.col<SubscriptionDoc>(db, 'subscriptions').deleteOne({
      _id: { $eq: `${uid}:${safeId}` },
      ownerUid: { $eq: uid },
    });
  }

  async close(): Promise<void> {
    if (this.client) {
      await this.client.close();
      this.client = null;
      this.db = null;
      this.connectPromise = null;
    }
  }
}

let defaultStore: MongoDataStore | null = null;

export function getMongoUri(): string {
  return (process.env.MONGODB_URI || '').trim();
}

export function isMongoConfigured(): boolean {
  return Boolean(getMongoUri());
}

export function getDefaultMongoStore(): MongoDataStore {
  const uri = getMongoUri();
  const dbName = (process.env.MONGODB_DB_NAME || 'folio_and_canon').trim();
  if (!defaultStore) {
    defaultStore = new MongoDataStore(uri, dbName);
  }
  return defaultStore;
}

export async function closeDefaultMongoStore(): Promise<void> {
  if (defaultStore) {
    await defaultStore.close();
    defaultStore = null;
  }
}
