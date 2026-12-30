import crypto from 'crypto';
import type { Readable } from 'stream';
import { Collection, Db, type Filter, GridFSBucket, MongoClient, ObjectId } from 'mongodb';
import {
  computeMediaSha256,
  isAllowedImageMime,
  MEDIA_ID_RE,
  sanitizeMediaFilename,
} from './mediaUtils.ts';
import type {
  AdminStorySummary,
  AdminUserSummary,
  AiSkill,
  CollaborationSession,
  CommentModerationStatus,
  CommentTargetType,
  ModelThinkingLevel,
  PublicStoryWork,
  SharedWork,
  ShareScope,
  StoryComment,
  StoryMember,
  StoryProject,
  StoryRole,
  StorySubscription,
  StoryTurn,
  TtsVoiceName,
  UserCollection,
  UserRole,
} from '../src/types/story.ts';
import { isValidReactionKey } from '../src/utils/reactions.ts';
import { createPlaygroundStory, PLAYGROUND_STORY_ID } from '../src/utils/playground.ts';
import { createGuestIdentifier } from './guestId.ts';
import type {
  StoryReactionKey,
  StoryReactionSummary,
} from '../src/utils/reactions.ts';
import {
  generateId,
  generateSessionToken,
  getEmailLookupVariants,
  getSessionExpiresAt,
  hashPassword,
  hashSessionToken,
  isAdmin,
  makeAuthError,
  normalizeEmail,
  sanitizeId,
  VALID_ID_RE,
  verifyPassword,
} from './auth.ts';
import type { GoogleIdentity, VerifiedUser } from './auth.ts';

export interface StoredUserSettings {
  uid: string;
  displayName: string;
  username?: string;
  email: string;
  photoURL?: string;
  customPhotoURL?: string;
  role: UserRole;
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
  customPhotoURL?: string;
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

export type MediaKind = 'illustration' | 'cover' | 'upload';

export interface StoredMediaMeta {
  id: string;
  url: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
  ownerUid: string | null;
  storyId?: string;
  kind: MediaKind;
  createdAtMs: number;
}

export interface MediaDownloadResult {
  meta: StoredMediaMeta;
  stream: Readable;
}

export interface CliDeviceAuthorization {
  deviceCode: string;
  userCode: string;
  expiresAtMs: number;
}

export interface CliDevicePollResult {
  status: 'pending' | 'authorized' | 'expired';
  token?: string;
}

export interface KudosSummary {
  kudosCount: number;
  hasGiven: boolean;
}

export interface UploadMediaInput {
  buffer: Buffer;
  mimeType: string;
  filename: string;
  ownerUid?: string | null;
  storyId?: string;
  kind?: MediaKind;
}

interface GridFsFileDoc {
  _id: ObjectId;
  length: number;
  chunkSize: number;
  uploadDate: Date;
  filename: string;
  metadata?: {
    mimeType?: string;
    ownerUid?: string | null;
    storyId?: string;
    kind?: MediaKind;
    sha256?: string;
    sizeBytes?: number;
    uploadedAtMs?: number;
  };
}

interface UserDoc {
  _id: string;
  email: string;
  displayName: string;
  username?: string;
  photoURL?: string;
  customPhotoURL?: string;
  role?: UserRole;
  passwordHash?: string;
  googleSub?: string;
  preferredModel: string;
  thinkingLevel: ModelThinkingLevel;
  preferredVoice: TtsVoiceName;
  autoPlayNarration: boolean;
  allowedModels: string[];
  activeStoryId?: string;
  personalSkills?: AiSkill[];
  createdAt: Date;
  updatedAt: Date;
}

interface SystemSkillsDoc {
  _id: string;
  skills: AiSkill[];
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

interface PlaygroundTurnDoc {
  _id: string;
  storyId: string;
  turnNumber: number;
  turn: StoryTurn;
  storyOwnerUid?: string;
  authorUid?: string;
  createdAtMs: number;
}

interface PlaygroundCounterDoc {
  _id: string;
  storyId?: string;
  storyOwnerUid?: string;
  nextTurnNumber: number;
}

interface GuestIdSecretDoc {
  _id: string;
  value: string;
}

interface KudoDoc {
  _id: string; // Story kudos retain `${publicId}:${kudoId}` for legacy compatibility.
  storyId: string;
  kudoId: string;
  targetType?: CommentTargetType;
  targetId?: string;
  ownerUid?: string;
  isAnonymous: boolean;
  createdAt: Date;
}

interface ReactionDoc {
  _id: string; // Story reactions retain `${publicId}:${reactionKey}:${actorId}`.
  storyId: string;
  reactionKey: StoryReactionKey;
  actorId: string;
  targetType?: CommentTargetType;
  targetId?: string;
  ownerUid?: string;
  isAnonymous: boolean;
  createdAt: Date;
}

interface CliDeviceAuthorizationDoc {
  _id: string;
  userCodeHash: string;
  uid?: string;
  createdAt: Date;
  expiresAt: Date;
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

function normalizeRole(role: unknown): UserRole {
  return role === 'admin' ? 'admin' : 'user';
}

const CLI_DEVICE_TTL_MS = 10 * 60 * 1000;
const CLI_USER_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function generateCliUserCode(): string {
  const bytes = crypto.randomBytes(8);
  let code = '';
  for (const byte of bytes) {
    code += CLI_USER_CODE_ALPHABET[byte & 31];
  }
  return `${code.slice(0, 4)}-${code.slice(4)}`;
}

function normalizeCommunityTarget(
  publicId: string,
  targetType?: CommentTargetType,
  targetId?: string,
): { targetType: CommentTargetType; targetId: string } | null {
  if (!targetType && !targetId) return { targetType: 'story', targetId: publicId };
  if (!targetType) return null;
  if (targetType === 'story') {
    return !targetId || targetId === publicId
      ? { targetType, targetId: publicId }
      : null;
  }
  return targetId && VALID_ID_RE.test(targetId) ? { targetType, targetId } : null;
}

function publicTargetExists(
  story: PublicStoryWork,
  targetType: CommentTargetType,
  targetId: string,
): boolean {
  if (targetType === 'story') return targetId === story.id;
  if (targetType === 'chapter') {
    return story.chapters.some((chapter) => chapter.id === targetId);
  }
  return story.turns.some((turn) => turn.id === targetId);
}

function toPublicUser(doc: UserDoc): VerifiedUser {
  return {
    uid: doc._id,
    email: doc.email,
    displayName: doc.displayName,
    username: doc.username,
    photoURL: doc.photoURL,
    customPhotoURL: doc.customPhotoURL,
    role: normalizeRole(doc.role),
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
    customPhotoURL: doc.customPhotoURL,
    role: normalizeRole(doc.role),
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

function sanitizePublicMembers(members?: StoryMember[]): StoryMember[] {
  if (!Array.isArray(members)) return [];
  return members.map(({ uid, displayName, role, addedAtMs }) => ({
    uid,
    displayName,
    role,
    addedAtMs,
  }));
}

function getStoryRoleForMember(
  story: { ownerUid: string; storyMembers?: StoryMember[] },
  uid: string,
): StoryRole | null {
  if (story.ownerUid === uid) return 'author';
  const entry = Array.isArray(story.storyMembers)
    ? story.storyMembers.find((m) => m.uid === uid)
    : undefined;
  return entry?.role ?? null;
}

function canManageStorySettings(
  story: { ownerUid: string; storyMembers?: StoryMember[] },
  user: VerifiedUser | null | undefined,
): boolean {
  if (!user) return false;
  if (isAdmin(user)) return true;
  if (story.ownerUid === user.uid) return true;
  return getStoryRoleForMember(story, user.uid) === 'author';
}

function canModerateStoryComments(
  story: { ownerUid: string; storyMembers?: StoryMember[] },
  user: VerifiedUser | null | undefined,
): boolean {
  if (!user) return false;
  if (canManageStorySettings(story, user)) return true;
  return getStoryRoleForMember(story, user.uid) === 'moderator';
}

function toPublicStoryWork(doc: PublicStoryDoc, includeMemberEmails = false): PublicStoryWork {
  const { _id: _ignoredId, createdAt: _c, updatedAt: _u, ...rest } = doc;
  return {
    ...rest,
    megaKudosCount: typeof doc.megaKudosCount === 'number' ? doc.megaKudosCount : 0,
    reactionCounts:
      doc.reactionCounts && typeof doc.reactionCounts === 'object' ? doc.reactionCounts : {},
    commentModerationEnabled: doc.commentModerationEnabled === true,
    storyMembers: includeMemberEmails
      ? Array.isArray(doc.storyMembers)
        ? doc.storyMembers
        : []
      : sanitizePublicMembers(doc.storyMembers),
  };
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
  signInWithGoogle: (
    identity: GoogleIdentity,
  ) => Promise<{ token: string; user: VerifiedUser; settings: StoredUserSettings }>;
  createCliDeviceAuthorization: () => Promise<CliDeviceAuthorization>;
  authorizeCliDevice: (userCode: string, user: VerifiedUser) => Promise<boolean>;
  pollCliDeviceAuthorization: (deviceCode: string) => Promise<CliDevicePollResult>;
  logoutToken: (token: string) => Promise<void>;
  verifySessionToken: (token: string) => Promise<VerifiedUser>;
  getUserWithSettings: (
    uid: string,
  ) => Promise<{ user: VerifiedUser; settings: StoredUserSettings } | null>;
  updateUserSettings: (uid: string, patch: UserSettingsPatch) => Promise<StoredUserSettings>;
  getPersonalSkills: (uid: string) => Promise<AiSkill[]>;
  setPersonalSkills: (uid: string, skills: AiSkill[]) => Promise<AiSkill[]>;
  getSystemSkills: () => Promise<AiSkill[]>;
  setSystemSkills: (skills: AiSkill[]) => Promise<AiSkill[]>;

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
  deleteSharedWork: (user: VerifiedUser, shareId: string) => Promise<boolean>;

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
    user: VerifiedUser,
    collabId: string,
  ) => Promise<CollaborationSession | null>;
  updateCollaborationForMember: (
    user: VerifiedUser,
    collabId: string,
    project: StoryProject,
  ) => Promise<CollaborationSession | null>;
  deleteCollaboration: (user: VerifiedUser, collabId: string) => Promise<boolean>;
  verifyCollabRoomMembership: (
    collabId: string,
    user: VerifiedUser,
  ) => Promise<CollabMembershipResult | null>;

  listPublicStories: () => Promise<PublicStoryWork[]>;
  getPublicStory: (publicId: string) => Promise<PublicStoryWork | null>;
  addCommunityStoryTurn: (
    publicId: string,
    user: VerifiedUser | null,
    payload: {
      sceneTitle: string;
      body: string;
      password?: string;
      ipAddress: string;
    },
  ) => Promise<PublicStoryWork | null>;
  syncPublicStory: (
    user: VerifiedUser,
    publicId: string,
    story: Omit<
      PublicStoryWork,
      'id' | 'ownerUid' | 'authorName' | 'kudosCount' | 'commentCount' | 'createdAtMs' | 'updatedAtMs'
    > | null,
  ) => Promise<PublicStoryWork | null>;
  deletePublicStory: (user: VerifiedUser, publicId: string) => Promise<boolean>;
  updatePublicStorySettings: (
    user: VerifiedUser,
    publicId: string,
    patch: { commentModerationEnabled?: boolean },
  ) => Promise<PublicStoryWork | null>;
  listStoryMembers: (
    user: VerifiedUser,
    publicId: string,
  ) => Promise<StoryMember[] | null>;
  upsertStoryMemberByEmail: (
    actor: VerifiedUser,
    publicId: string,
    email: string,
    role: StoryRole,
  ) => Promise<StoryMember[] | null>;
  removeStoryMember: (
    actor: VerifiedUser,
    publicId: string,
    targetUid: string,
  ) => Promise<StoryMember[] | null>;

  listAllUsers: () => Promise<AdminUserSummary[]>;
  updateUserRole: (
    actor: VerifiedUser,
    targetUid: string,
    nextRole: UserRole,
  ) => Promise<AdminUserSummary>;
  listAllStories: () => Promise<AdminStorySummary[]>;
  getAnyStory: (
    ownerUid: string,
    storyId: string,
  ) => Promise<{ ownerUid: string; story: StoryProject } | null>;
  upsertAnyStory: (ownerUid: string, story: StoryProject) => Promise<StoryProject>;
  deleteAnyStory: (ownerUid: string, storyId: string) => Promise<boolean>;

  listStoryComments: (
    publicId: string,
    viewer?: VerifiedUser | null,
    targetType?: CommentTargetType,
    targetId?: string,
  ) => Promise<StoryComment[]>;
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
  moderateStoryComment: (
    actor: VerifiedUser,
    publicId: string,
    commentId: string,
    status: CommentModerationStatus,
  ) => Promise<StoryComment | null>;
  deleteStoryComment: (
    user: VerifiedUser,
    publicId: string,
    commentId: string,
  ) => Promise<boolean>;

  getKudosSummary: (
    publicId: string,
    kudoId: string | null,
    targetType?: CommentTargetType,
    targetId?: string,
  ) => Promise<KudosSummary | null>;
  giveKudo: (
    publicId: string,
    kudoId: string,
    ownerUid: string | null,
    targetType?: CommentTargetType,
    targetId?: string,
  ) => Promise<number | null>;
  getStoryReactions: (
    publicId: string,
    actorId: string | null,
    targetType?: CommentTargetType,
    targetId?: string,
  ) => Promise<StoryReactionSummary | null>;
  toggleStoryReaction: (
    publicId: string,
    reactionKey: StoryReactionKey,
    actorId: string,
    ownerUid: string | null,
    targetType?: CommentTargetType,
    targetId?: string,
  ) => Promise<StoryReactionSummary | null>;

  listCollections: (uid: string) => Promise<UserCollection[]>;
  upsertCollection: (uid: string, item: UserCollection) => Promise<UserCollection>;
  deleteCollection: (uid: string, collectionId: string) => Promise<void>;

  listSubscriptions: (uid: string) => Promise<StorySubscription[]>;
  upsertSubscription: (uid: string, item: StorySubscription) => Promise<StorySubscription>;
  deleteSubscription: (uid: string, storyId: string) => Promise<void>;

  uploadMedia: (input: UploadMediaInput) => Promise<StoredMediaMeta>;
  getMedia: (mediaId: string) => Promise<MediaDownloadResult | null>;
  listMediaForUser: (uid: string) => Promise<StoredMediaMeta[]>;
  deleteMedia: (user: VerifiedUser, mediaId: string) => Promise<boolean>;
  getDb?: () => Promise<Db | null>;

  close: () => Promise<void>;
}

export class MongoDataStore implements DataStore {
  private uri: string;
  private readonly dbName: string;
  private client: MongoClient | null = null;
  private db: Db | null = null;
  private connectPromise: Promise<Db> | null = null;
  private initPromise: Promise<void> | null = null;

  constructor(uri: string, dbName = 'folio_and_canon') {
    this.uri = uri.trim();
    this.dbName = dbName.trim() || 'folio_and_canon';
  }

  setUri(uri: string): void {
    this.uri = uri.trim();
  }

  setInitPromise(promise: Promise<void> | null): void {
    if (!promise) {
      this.initPromise = null;
      return;
    }
    const tracked = promise.finally(() => {
      if (this.initPromise === tracked) {
        this.initPromise = null;
      }
    });
    this.initPromise = tracked;
  }

  isConfigured(): boolean {
    return Boolean(this.uri || this.initPromise);
  }

  async getDb(): Promise<Db | null> {
    if (!this.isConfigured()) return null;
    try {
      return await this.ensureDb();
    } catch {
      return null;
    }
  }

  private async ensureDb(): Promise<Db> {
    if (!this.uri && this.initPromise) {
      try {
        await this.initPromise;
      } catch {
        // Background initialization failure is logged by the runtime; fall through to 503 if still unconfigured
      }
    }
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
          connectTimeoutMS: 8000,
          socketTimeoutMS: 30000,
        });
        await client.connect();
        const db = client.db(this.dbName);
        await Promise.all([
          db.collection<UserDoc>('users').createIndex({ email: 1 }, { unique: true }),
          db.collection<UserDoc>('users').createIndex({ googleSub: 1 }, { unique: true, sparse: true }),
          db.collection<CliDeviceAuthorizationDoc>('cliDeviceAuthorizations').createIndex(
            { userCodeHash: 1 },
            { unique: true },
          ),
          db.collection<CliDeviceAuthorizationDoc>('cliDeviceAuthorizations').createIndex(
            { expiresAt: 1 },
            { expireAfterSeconds: 0 },
          ),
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
            .collection<PlaygroundTurnDoc>('playgroundTurns')
            .createIndex({ storyId: 1, turnNumber: 1 }, { unique: true }),
          db
            .collection<CommentDoc>('publicStoryComments')
            .createIndex({ storyId: 1, createdAtMs: 1 }),
          db
            .collection<CommentDoc>('publicStoryComments')
            .createIndex({ storyId: 1, targetType: 1, targetId: 1, createdAtMs: 1 }),
          db
            .collection<KudoDoc>('publicStoryKudos')
            .createIndex({ storyId: 1, targetType: 1, targetId: 1 }),
          db
            .collection<ReactionDoc>('publicStoryReactions')
            .createIndex({ storyId: 1, targetType: 1, targetId: 1 }),
          db
            .collection<CollectionDoc>('collections')
            .createIndex({ ownerUid: 1, updatedAtMs: -1 }),
          db
            .collection<SubscriptionDoc>('subscriptions')
            .createIndex({ ownerUid: 1, updatedAtMs: -1 }),
          db
            .collection('media.files')
            .createIndex({ 'metadata.ownerUid': 1, uploadDate: -1 }),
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

    const normalizedEmail = normalizeEmail(input.email);
    const lookupVariants = getEmailLookupVariants(normalizedEmail);
    const existing = await users.findOne({ email: { $in: lookupVariants } });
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
      role: 'user',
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

    if (typeof input.password !== 'string' || !input.password.trim()) {
      throw makeAuthError('Email and password are required.', 400, 'invalid_request');
    }
    const normalizedEmail = normalizeEmail(input.email);
    const lookupVariants = getEmailLookupVariants(normalizedEmail);
    const doc = await users.findOne({ email: { $in: lookupVariants } });
    if (!doc?.passwordHash || !verifyPassword(input.password, doc.passwordHash)) {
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

  async signInWithGoogle(identity: GoogleIdentity) {
    const db = await this.ensureDb();
    const users = this.col<UserDoc>(db, 'users');
    const sessions = this.col<SessionDoc>(db, 'sessions');
    const email = normalizeEmail(identity.email);
    const emailVariants = getEmailLookupVariants(email);

    let user = await users.findOne({ googleSub: { $eq: identity.subject } });
    if (!user) {
      user = await users.findOne({ email: { $in: emailVariants } });
    }

    if (user) {
      if (user.googleSub && user.googleSub !== identity.subject) {
        throw makeAuthError(
          'This email is already linked to a different Google account.',
          409,
          'google_account_conflict',
        );
      }

      const setFields: Record<string, unknown> = {
        googleSub: identity.subject,
        updatedAt: new Date(),
      };
      if (user.googleSub === identity.subject && user.email !== email) {
        setFields.email = email;
      }
      if (!user.photoURL && identity.photoURL) {
        setFields.photoURL = identity.photoURL;
      }
      if (!user.username && !user.displayName && identity.displayName) {
        setFields.displayName = identity.displayName;
      }

      try {
        user =
          (await users.findOneAndUpdate(
            { _id: { $eq: user._id } },
            { $set: setFields },
            { returnDocument: 'after' },
          )) ?? user;
      } catch (err) {
        if ((err as { code?: number })?.code === 11000) {
          throw makeAuthError('This Google account email is already in use.', 409, 'email_taken');
        }
        throw err;
      }
    } else {
      const now = new Date();
      const newUser: UserDoc = {
        _id: generateId('u'),
        email,
        displayName: identity.displayName || email.split('@')[0] || 'Author',
        photoURL: identity.photoURL,
        googleSub: identity.subject,
        role: 'user',
        preferredModel: 'gemini-4-hydrogen',
        thinkingLevel: 'HIGH',
        preferredVoice: 'Charon',
        autoPlayNarration: false,
        allowedModels: [],
        createdAt: now,
        updatedAt: now,
      };

      try {
        await users.insertOne(stripUndefined(newUser));
        user = newUser;
      } catch (err) {
        if ((err as { code?: number })?.code !== 11000) throw err;
        const competingUser = await users.findOne({
          $or: [
            { googleSub: { $eq: identity.subject } },
            { email: { $in: emailVariants } },
          ],
        });
        if (!competingUser) throw err;
        if (competingUser.googleSub && competingUser.googleSub !== identity.subject) {
          throw makeAuthError(
            'This email is already linked to a different Google account.',
            409,
            'google_account_conflict',
          );
        }
        user =
          (await users.findOneAndUpdate(
            { _id: { $eq: competingUser._id } },
            {
              $set: {
                googleSub: identity.subject,
                updatedAt: new Date(),
                ...(!competingUser.photoURL && identity.photoURL
                  ? { photoURL: identity.photoURL }
                  : {}),
              },
            },
            { returnDocument: 'after' },
          )) ?? competingUser;
      }
    }

    const token = generateSessionToken();
    await sessions.insertOne({
      _id: hashSessionToken(token),
      uid: user._id,
      createdAt: new Date(),
      expiresAt: getSessionExpiresAt(),
    });

    return { token, user: toPublicUser(user), settings: toPublicSettings(user) };
  }

  async createCliDeviceAuthorization(): Promise<CliDeviceAuthorization> {
    const db = await this.ensureDb();
    const devices = this.col<CliDeviceAuthorizationDoc>(db, 'cliDeviceAuthorizations');
    const deviceCode = generateSessionToken();
    const expiresAt = new Date(Date.now() + CLI_DEVICE_TTL_MS);
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const userCode = generateCliUserCode();
      try {
        await devices.insertOne({
          _id: hashSessionToken(deviceCode),
          userCodeHash: hashSessionToken(userCode.replace('-', '')),
          createdAt: new Date(),
          expiresAt,
        });
        return { deviceCode, userCode, expiresAtMs: expiresAt.getTime() };
      } catch (err) {
        if ((err as { code?: number })?.code !== 11000 || attempt === 2) throw err;
      }
    }
    throw new Error('Unable to create CLI authorization code.');
  }

  async authorizeCliDevice(userCode: string, user: VerifiedUser): Promise<boolean> {
    const normalizedCode = userCode.toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!/^[A-Z2-9]{8}$/.test(normalizedCode)) return false;
    const db = await this.ensureDb();
    const result = await this.col<CliDeviceAuthorizationDoc>(db, 'cliDeviceAuthorizations').updateOne(
      {
        userCodeHash: { $eq: hashSessionToken(normalizedCode) },
        uid: { $exists: false },
        expiresAt: { $gt: new Date() },
      },
      { $set: { uid: user.uid } },
    );
    return result.modifiedCount === 1;
  }

  async pollCliDeviceAuthorization(deviceCode: string): Promise<CliDevicePollResult> {
    if (!deviceCode || deviceCode.length > 128) return { status: 'expired' };
    const db = await this.ensureDb();
    const devices = this.col<CliDeviceAuthorizationDoc>(db, 'cliDeviceAuthorizations');
    const deviceId = hashSessionToken(deviceCode);
    const device = await devices.findOne({ _id: { $eq: deviceId } });
    if (!device || device.expiresAt.getTime() <= Date.now()) {
      if (device) await devices.deleteOne({ _id: { $eq: deviceId } });
      return { status: 'expired' };
    }
    if (!device.uid) return { status: 'pending' };

    const claimed = await devices.findOneAndDelete({
      _id: { $eq: deviceId },
      uid: { $eq: device.uid },
      expiresAt: { $gt: new Date() },
    });
    if (!claimed) return { status: 'expired' };

    const token = generateSessionToken();
    await this.col<SessionDoc>(db, 'sessions').insertOne({
      _id: hashSessionToken(token),
      uid: device.uid,
      createdAt: new Date(),
      expiresAt: getSessionExpiresAt(),
    });
    return { status: 'authorized', token };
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
    const unsetFields: Record<string, ''> = {};
    if (patch.username !== undefined) {
      const clean = patch.username.trim().slice(0, 40);
      setFields.username = clean;
      if (clean) setFields.displayName = clean;
    }
    if (patch.preferredModel !== undefined) {
      setFields.preferredModel = patch.preferredModel.trim().slice(0, 100);
    }
    if (patch.customPhotoURL !== undefined) {
      if (patch.customPhotoURL) {
        setFields.customPhotoURL = patch.customPhotoURL;
      } else {
        unsetFields.customPhotoURL = '';
      }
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
      {
        $set: setFields,
        ...(Object.keys(unsetFields).length > 0 ? { $unset: unsetFields } : {}),
      },
      { returnDocument: 'after' },
    );
    if (!updated) {
      throw makeAuthError('User account not found.', 404, 'not_found');
    }
    return toPublicSettings(updated);
  }

  async getPersonalSkills(uid: string): Promise<AiSkill[]> {
    const db = await this.ensureDb();
    const user = await this.col<UserDoc>(db, 'users').findOne({ _id: { $eq: uid } });
    if (!user) throw makeAuthError('User account not found.', 404, 'not_found');
    return Array.isArray(user.personalSkills) ? user.personalSkills : [];
  }

  async setPersonalSkills(uid: string, skills: AiSkill[]): Promise<AiSkill[]> {
    const db = await this.ensureDb();
    const updated = await this.col<UserDoc>(db, 'users').findOneAndUpdate(
      { _id: { $eq: uid } },
      { $set: { personalSkills: skills, updatedAt: new Date() } },
      { returnDocument: 'after' },
    );
    if (!updated) throw makeAuthError('User account not found.', 404, 'not_found');
    return Array.isArray(updated.personalSkills) ? updated.personalSkills : [];
  }

  async getSystemSkills(): Promise<AiSkill[]> {
    const db = await this.ensureDb();
    const config = await this.col<SystemSkillsDoc>(db, 'aiSettings').findOne({
      _id: { $eq: 'global-skills' },
    });
    return Array.isArray(config?.skills) ? config.skills : [];
  }

  async setSystemSkills(skills: AiSkill[]): Promise<AiSkill[]> {
    const db = await this.ensureDb();
    await this.col<SystemSkillsDoc>(db, 'aiSettings').updateOne(
      { _id: { $eq: 'global-skills' } },
      { $set: { skills, updatedAt: new Date() } },
      { upsert: true },
    );
    return skills;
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

  async deleteSharedWork(user: VerifiedUser, shareId: string): Promise<boolean> {
    if (!VALID_ID_RE.test(shareId)) return false;
    const db = await this.ensureDb();
    const filter = isAdmin(user)
      ? { _id: { $eq: shareId } }
      : { _id: { $eq: shareId }, ownerUid: { $eq: user.uid } };
    const res = await this.col<SharedWorkDoc>(db, 'sharedWorks').deleteOne(filter);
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
    user: VerifiedUser,
    collabId: string,
  ): Promise<CollaborationSession | null> {
    if (!VALID_ID_RE.test(collabId)) return null;
    const db = await this.ensureDb();
    const doc = await this.col<CollaborationDoc>(db, 'collaborations').findOne({
      _id: { $eq: collabId },
    });
    if (!doc) return null;
    if (!isAdmin(user) && doc.ownerUid !== user.uid && !doc.members?.[user.uid]) {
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
    if (!isAdmin(user) && existing.ownerUid !== user.uid && !existing.members?.[user.uid]) {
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

  async deleteCollaboration(user: VerifiedUser, collabId: string): Promise<boolean> {
    if (!VALID_ID_RE.test(collabId)) return false;
    const db = await this.ensureDb();
    const filter = isAdmin(user)
      ? { _id: { $eq: collabId } }
      : { _id: { $eq: collabId }, ownerUid: { $eq: user.uid } };
    const res = await this.col<CollaborationDoc>(db, 'collaborations').deleteOne(filter);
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

    if (doc.ownerUid === user.uid || isAdmin(user)) {
      return {
        authorized: true,
        role: doc.ownerUid === user.uid ? 'owner' : 'editor',
        displayName: (
          doc.ownerUid === user.uid
            ? doc.ownerName || user.username || user.displayName || 'Author'
            : user.username || user.displayName || 'Admin'
        ).slice(0, 120),
      };
    }

    return null;
  }

  private async ensurePlaygroundStory(db: Db): Promise<PublicStoryDoc> {
    const seed = createPlaygroundStory();
    const now = new Date();
    const storiesCol = this.col<PublicStoryDoc>(db, 'publicStories');
    let story: PublicStoryDoc | null;
    try {
      story = await storiesCol.findOneAndUpdate(
        { _id: { $eq: PLAYGROUND_STORY_ID } },
        {
          $setOnInsert: {
            ...seed,
            _id: PLAYGROUND_STORY_ID,
            createdAt: now,
            updatedAt: now,
          },
        },
        { upsert: true, returnDocument: 'after' },
      );
    } catch (err) {
      if ((err as { code?: number })?.code !== 11000) throw err;
      story = await storiesCol.findOne({ _id: { $eq: PLAYGROUND_STORY_ID } });
    }
    if (!story || story.isPlayground !== true) {
      throw makeAuthError('The reserved Playground story ID is unavailable.', 409, 'reserved_id');
    }

    const lastPostedTurn = await this.col<PlaygroundTurnDoc>(db, 'playgroundTurns')
      .find({ storyId: { $eq: PLAYGROUND_STORY_ID } })
      .sort({ turnNumber: -1 })
      .limit(1)
      .next();
    try {
      await this.col<PlaygroundCounterDoc>(db, 'playgroundCounters').updateOne(
        { _id: { $eq: PLAYGROUND_STORY_ID } },
        {
          $max: {
            nextTurnNumber: Math.max(
              1,
              lastPostedTurn?.turnNumber ?? 0,
              ...story.turns.map((turn) => turn.turnNumber),
            ),
          },
        },
        { upsert: true },
      );
    } catch (err) {
      if ((err as { code?: number })?.code !== 11000) throw err;
    }
    return story;
  }

  private async hydratePublicStory(
    db: Db,
    doc: PublicStoryDoc,
    postedTurns?: StoryTurn[],
  ): Promise<PublicStoryWork> {
    const story = toPublicStoryWork(doc);
    const additionalTurns =
      postedTurns ??
      (await this.col<PlaygroundTurnDoc>(db, 'playgroundTurns')
        .find({ storyId: { $eq: story.id } })
        .sort({ turnNumber: 1 })
        .toArray())
        .filter(
          (turnDoc) =>
            story.isPlayground || turnDoc.storyOwnerUid === story.ownerUid,
        )
        .map((turnDoc) => turnDoc.turn);
    if (additionalTurns.length === 0) return story;

    const turnsById = new Map(story.turns.map((turn) => [turn.id, turn]));
    for (const turn of additionalTurns) {
      turnsById.set(turn.id, turn);
    }
    const turns = [...turnsById.values()].sort(
      (left, right) => left.turnNumber - right.turnNumber,
    );
    return {
      ...story,
      turns,
      wordCount: turns.reduce(
        (total, turn) =>
          total + turn.prose.join(' ').trim().split(/\s+/).filter(Boolean).length,
        0,
      ),
    };
  }

  private async getGuestIdSecret(db: Db): Promise<string> {
    const col = this.col<GuestIdSecretDoc>(db, 'serverSecrets');
    let secret = await col.findOne({ _id: { $eq: 'playground-guest-id' } });
    if (!secret) {
      try {
        await col.insertOne({
          _id: 'playground-guest-id',
          value: crypto.randomBytes(32).toString('base64url'),
        });
      } catch (err) {
        if ((err as { code?: number })?.code !== 11000) throw err;
      }
      secret = await col.findOne({ _id: { $eq: 'playground-guest-id' } });
    }
    if (!secret?.value) {
      throw new Error('Unable to load the Playground guest ID secret.');
    }
    return secret.value;
  }

  async listPublicStories(): Promise<PublicStoryWork[]> {
    const db = await this.ensureDb();
    const playgroundDoc = await this.ensurePlaygroundStory(db);
    const docs = await this.col<PublicStoryDoc>(db, 'publicStories')
      .find({
        isPrivate: { $eq: false },
        _id: { $ne: PLAYGROUND_STORY_ID },
      })
      .sort({ updatedAtMs: -1 })
      .limit(199)
      .toArray();
    const allDocs = [...docs, playgroundDoc];
    const turnDocs = await this.col<PlaygroundTurnDoc>(db, 'playgroundTurns')
      .find({ storyId: { $in: allDocs.map((doc) => doc._id) } })
      .sort({ turnNumber: 1 })
      .toArray();
    const docsById = new Map(allDocs.map((doc) => [doc._id, doc]));
    const turnsByStory = new Map<string, StoryTurn[]>();
    for (const turnDoc of turnDocs) {
      const storyDoc = docsById.get(turnDoc.storyId);
      if (
        !storyDoc ||
        (!storyDoc.isPlayground && turnDoc.storyOwnerUid !== storyDoc.ownerUid)
      ) {
        continue;
      }
      const storyTurns = turnsByStory.get(turnDoc.storyId) ?? [];
      storyTurns.push(turnDoc.turn);
      turnsByStory.set(turnDoc.storyId, storyTurns);
    }
    const stories = await Promise.all(
      allDocs.map((doc) =>
        this.hydratePublicStory(db, doc, turnsByStory.get(doc._id) ?? []),
      ),
    );
    return stories.sort((left, right) => right.updatedAtMs - left.updatedAtMs);
  }

  async getPublicStory(publicId: string): Promise<PublicStoryWork | null> {
    if (!VALID_ID_RE.test(publicId)) return null;
    const db = await this.ensureDb();
    if (publicId === PLAYGROUND_STORY_ID) await this.ensurePlaygroundStory(db);
    const doc = await this.col<PublicStoryDoc>(db, 'publicStories').findOne({
      _id: { $eq: publicId },
    });
    return doc ? this.hydratePublicStory(db, doc) : null;
  }

  async addCommunityStoryTurn(
    publicId: string,
    user: VerifiedUser | null,
    payload: {
      sceneTitle: string;
      body: string;
      password?: string;
      ipAddress: string;
    },
  ): Promise<PublicStoryWork | null> {
    if (!VALID_ID_RE.test(publicId)) return null;
    const sceneTitle = payload.sceneTitle.trim().slice(0, 100) || 'A New Turn';
    const body = payload.body.trim();
    if (!body || body.length > 5000) return null;

    const db = await this.ensureDb();
    const publicStories = this.col<PublicStoryDoc>(db, 'publicStories');
    const storyDoc =
      publicId === PLAYGROUND_STORY_ID
        ? await this.ensurePlaygroundStory(db)
        : await publicStories.findOne({
            _id: { $eq: publicId },
            isPrivate: { $eq: false },
            $or: [
              { isOpen: { $eq: true } },
              { isUniverse: { $eq: true } },
            ],
          });
    if (!storyDoc || (publicId === PLAYGROUND_STORY_ID && !storyDoc.isPlayground)) {
      return null;
    }
    if (!user && !storyDoc.isPlayground && storyDoc.isUniverse !== true) {
      throw makeAuthError(
        'Sign in to contribute turns to Open stories.',
        401,
        'authentication_required',
      );
    }
    const story = await this.hydratePublicStory(db, storyDoc);
    const counterCollection = this.col<PlaygroundCounterDoc>(db, 'playgroundCounters');
    const counterId = story.isPlayground
      ? PLAYGROUND_STORY_ID
      : `${publicId}:${storyDoc.ownerUid}`;
    try {
      await counterCollection.updateOne(
        { _id: { $eq: counterId } },
        {
          $setOnInsert: {
            storyId: publicId,
            storyOwnerUid: storyDoc.ownerUid,
          },
          $max: {
            nextTurnNumber: Math.max(
              1,
              ...story.turns.map((turn) => turn.turnNumber),
            ),
          },
        },
        { upsert: true },
      );
    } catch (err) {
      if ((err as { code?: number })?.code !== 11000) throw err;
    }
    const counter = await counterCollection.findOneAndUpdate(
      { _id: { $eq: counterId } },
      { $inc: { nextTurnNumber: 1 } },
      { returnDocument: 'after' },
    );
    if (!counter) {
      throw new Error('Unable to allocate a community story turn number.');
    }

    const now = Date.now();
    const authorName = user
      ? (user.username || user.displayName || 'Author').slice(0, 120)
      : createGuestIdentifier(
          await this.getGuestIdSecret(db),
          payload.password,
          payload.ipAddress,
        );
    const turn: StoryTurn = {
      id: generateId('playturn'),
      turnNumber: counter.nextTurnNumber,
      authorName,
      sceneTitle,
      location: story.isPlayground ? 'The Playground' : story.setting || 'The Story',
      inStoryTime: 'Now',
      userAction: null,
      prose: body.split(/\r?\n/).map((line) => line.trim()).filter(Boolean),
      choices: [],
      selectedChoiceId: null,
      activeCharacters: [],
      continuityNotes: [],
      continuityWarning: null,
      timestamp: now,
    };
    await this.col<PlaygroundTurnDoc>(db, 'playgroundTurns').insertOne(
      stripUndefined({
        _id: turn.id,
        storyId: publicId,
        storyOwnerUid: storyDoc.ownerUid,
        turnNumber: turn.turnNumber,
        turn,
        authorUid: user?.uid,
        createdAtMs: now,
      }),
    );
    await publicStories.updateOne(
      { _id: { $eq: publicId } },
      { $max: { updatedAtMs: now, updatedAt: new Date(now) } },
    );
    return this.getPublicStory(publicId);
  }

  async syncPublicStory(
    user: VerifiedUser,
    publicId: string,
    story: Omit<
      PublicStoryWork,
      'id' | 'ownerUid' | 'authorName' | 'kudosCount' | 'commentCount' | 'createdAtMs' | 'updatedAtMs'
    > | null,
  ): Promise<PublicStoryWork | null> {
    if (publicId === PLAYGROUND_STORY_ID) {
      throw makeAuthError('The Playground story is managed by Lore Weaver.', 403, 'forbidden');
    }
    if (!VALID_ID_RE.test(publicId)) {
      throw makeAuthError('Invalid public story ID.', 400, 'invalid_id');
    }
    const db = await this.ensureDb();
    const col = this.col<PublicStoryDoc>(db, 'publicStories');
    const existing = await col.findOne({ _id: { $eq: publicId } });
    if (existing && existing.ownerUid !== user.uid && !isAdmin(user)) {
      throw makeAuthError('You do not own this public story listing.', 403, 'forbidden');
    }

    if (!story || story.isPrivate) {
      const filter = isAdmin(user)
        ? { _id: { $eq: publicId } }
        : { _id: { $eq: publicId }, ownerUid: { $eq: user.uid } };
      await col.deleteOne(filter);
      return null;
    }
    if (!existing) {
      await Promise.all([
        this.col<PlaygroundTurnDoc>(db, 'playgroundTurns').deleteMany({
          storyId: { $eq: publicId },
          storyOwnerUid: { $ne: user.uid },
        }),
        this.col<PlaygroundCounterDoc>(db, 'playgroundCounters').deleteMany({
          storyId: { $eq: publicId },
          storyOwnerUid: { $ne: user.uid },
        }),
      ]);
    }

    const now = new Date();
    // Preserve original owner/author when an admin edits someone else's public story
    const preservedOwnerUid = existing ? existing.ownerUid : user.uid;
    const preservedAuthorName = existing
      ? existing.authorName
      : (user.username || user.displayName || 'Author').slice(0, 120);

    const payload: PublicStoryDoc = stripUndefined({
      ...story,
      _id: publicId,
      id: publicId,
      ownerUid: preservedOwnerUid,
      authorName: preservedAuthorName,
      isPrivate: false,
      isOpen: story.isUniverse !== true && story.isOpen === true,
      isUniverse: story.isUniverse === true,
      kudosCount: existing?.kudosCount ?? 0,
      megaKudosCount: existing?.megaKudosCount ?? 0,
      reactionCounts: existing?.reactionCounts ?? {},
      commentCount: existing?.commentCount ?? 0,
      commentModerationEnabled: existing?.commentModerationEnabled ?? false,
      storyMembers: existing?.storyMembers ?? [],
      createdAtMs: existing?.createdAtMs ?? now.getTime(),
      updatedAtMs: now.getTime(),
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    });

    await col.replaceOne({ _id: { $eq: publicId } }, payload, { upsert: true });
    return toPublicStoryWork(payload);
  }

  async deletePublicStory(user: VerifiedUser, publicId: string): Promise<boolean> {
    if (publicId === PLAYGROUND_STORY_ID) {
      throw makeAuthError('The Playground story cannot be deleted.', 403, 'forbidden');
    }
    if (!VALID_ID_RE.test(publicId)) return false;
    const db = await this.ensureDb();
    const col = this.col<PublicStoryDoc>(db, 'publicStories');
    const existing = await col.findOne({ _id: { $eq: publicId } });
    if (!existing) return false;
    if (existing.ownerUid !== user.uid && !isAdmin(user)) {
      throw makeAuthError('You do not own this public story listing.', 403, 'forbidden');
    }
    const res = await col.deleteOne({ _id: { $eq: publicId } });
    if (res.deletedCount > 0) {
      await Promise.all([
        this.col<CommentDoc>(db, 'publicStoryComments').deleteMany({
          storyId: { $eq: publicId },
        }),
        this.col<KudoDoc>(db, 'publicStoryKudos').deleteMany({
          storyId: { $eq: publicId },
        }),
        this.col<ReactionDoc>(db, 'publicStoryReactions').deleteMany({
          storyId: { $eq: publicId },
        }),
        this.col<PlaygroundTurnDoc>(db, 'playgroundTurns').deleteMany({
          storyId: { $eq: publicId },
        }),
        this.col<PlaygroundCounterDoc>(db, 'playgroundCounters').deleteOne({
          _id: { $eq: publicId },
        }),
        this.col<PlaygroundCounterDoc>(db, 'playgroundCounters').deleteMany({
          storyId: { $eq: publicId },
        }),
      ]);
      return true;
    }
    return false;
  }

  async updatePublicStorySettings(
    user: VerifiedUser,
    publicId: string,
    patch: { commentModerationEnabled?: boolean },
  ): Promise<PublicStoryWork | null> {
    if (!VALID_ID_RE.test(publicId)) return null;
    const db = await this.ensureDb();
    const col = this.col<PublicStoryDoc>(db, 'publicStories');
    const existing = await col.findOne({ _id: { $eq: publicId } });
    if (!existing) return null;
    if (!canManageStorySettings(existing, user)) {
      throw makeAuthError(
        'Only the story author or an administrator can change moderation settings.',
        403,
        'forbidden',
      );
    }

    const setFields: Record<string, unknown> = { updatedAt: new Date() };
    if (typeof patch.commentModerationEnabled === 'boolean') {
      setFields.commentModerationEnabled = patch.commentModerationEnabled;
    }

    const updated = await col.findOneAndUpdate(
      { _id: { $eq: publicId } },
      { $set: setFields },
      { returnDocument: 'after' },
    );
    return updated ? toPublicStoryWork(updated) : null;
  }

  async listStoryMembers(
    user: VerifiedUser,
    publicId: string,
  ): Promise<StoryMember[] | null> {
    if (!VALID_ID_RE.test(publicId)) return null;
    const db = await this.ensureDb();
    const existing = await this.col<PublicStoryDoc>(db, 'publicStories').findOne({
      _id: { $eq: publicId },
    });
    if (!existing) return null;
    const canViewEmails = canManageStorySettings(existing, user);
    return canViewEmails
      ? Array.isArray(existing.storyMembers)
        ? existing.storyMembers
        : []
      : sanitizePublicMembers(existing.storyMembers);
  }

  async upsertStoryMemberByEmail(
    actor: VerifiedUser,
    publicId: string,
    email: string,
    role: StoryRole,
  ): Promise<StoryMember[] | null> {
    if (!VALID_ID_RE.test(publicId)) return null;
    const db = await this.ensureDb();
    const col = this.col<PublicStoryDoc>(db, 'publicStories');
    const existing = await col.findOne({ _id: { $eq: publicId } });
    if (!existing) return null;
    if (!canManageStorySettings(existing, actor)) {
      throw makeAuthError(
        'Only the story author or an administrator can manage story roles.',
        403,
        'forbidden',
      );
    }
    if (role === 'author' && existing.ownerUid !== actor.uid && !isAdmin(actor)) {
      throw makeAuthError(
        'Only the primary owner or an administrator can assign co-authors.',
        403,
        'forbidden',
      );
    }

    const normalizedEmail = normalizeEmail(email);
    const lookupVariants = getEmailLookupVariants(normalizedEmail);
    const targetUser = await this.col<UserDoc>(db, 'users').findOne({
      email: { $in: lookupVariants },
    });
    if (!targetUser) {
      throw makeAuthError('No registered account found with that email address.', 404, 'user_not_found');
    }
    if (targetUser._id === existing.ownerUid) {
      throw makeAuthError('The primary story owner already holds the author role.', 400, 'owner_role_fixed');
    }

    const currentMembers = Array.isArray(existing.storyMembers) ? existing.storyMembers : [];
    const nextMember: StoryMember = {
      uid: targetUser._id,
      displayName: (targetUser.username || targetUser.displayName || 'Member').slice(0, 120),
      email: targetUser.email,
      role,
      addedAtMs: Date.now(),
    };
    const nextMembers = [
      ...currentMembers.filter((m) => m.uid !== targetUser._id),
      nextMember,
    ];

    await col.updateOne(
      { _id: { $eq: publicId } },
      { $set: { storyMembers: nextMembers, updatedAt: new Date() } },
    );
    return nextMembers;
  }

  async removeStoryMember(
    actor: VerifiedUser,
    publicId: string,
    targetUid: string,
  ): Promise<StoryMember[] | null> {
    if (!VALID_ID_RE.test(publicId) || !VALID_ID_RE.test(targetUid)) return null;
    const db = await this.ensureDb();
    const col = this.col<PublicStoryDoc>(db, 'publicStories');
    const existing = await col.findOne({ _id: { $eq: publicId } });
    if (!existing) return null;
    if (!canManageStorySettings(existing, actor)) {
      throw makeAuthError(
        'Only the story author or an administrator can manage story roles.',
        403,
        'forbidden',
      );
    }
    const currentMembers = Array.isArray(existing.storyMembers) ? existing.storyMembers : [];
    const target = currentMembers.find((m) => m.uid === targetUid);
    if (target?.role === 'author' && existing.ownerUid !== actor.uid && !isAdmin(actor)) {
      throw makeAuthError(
        'Only the primary owner or an administrator can remove a co-author.',
        403,
        'forbidden',
      );
    }

    const nextMembers = currentMembers.filter((m) => m.uid !== targetUid);
    await col.updateOne(
      { _id: { $eq: publicId } },
      { $set: { storyMembers: nextMembers, updatedAt: new Date() } },
    );
    return nextMembers;
  }

  private async recalculateApprovedCommentCount(db: Db, publicId: string): Promise<number> {
    const count = await this.col<CommentDoc>(db, 'publicStoryComments').countDocuments({
      storyId: { $eq: publicId },
      moderationStatus: { $nin: ['pending', 'rejected'] },
    });
    await this.col<PublicStoryDoc>(db, 'publicStories').updateOne(
      { _id: { $eq: publicId } },
      { $set: { commentCount: count } },
    );
    return count;
  }

  async listStoryComments(
    publicId: string,
    viewer?: VerifiedUser | null,
    targetType?: CommentTargetType,
    targetId?: string,
  ): Promise<StoryComment[]> {
    if (!VALID_ID_RE.test(publicId)) return [];
    const db = await this.ensureDb();
    const story = await this.getPublicStory(publicId);
    const query: Filter<CommentDoc> = { storyId: { $eq: publicId } };
    if (targetType || targetId) {
      const target = normalizeCommunityTarget(publicId, targetType, targetId);
      if (!target || !story || !publicTargetExists(story, target.targetType, target.targetId)) {
        return [];
      }
      if (target.targetType === 'story') {
        query.$or = [
          { targetType: 'story', targetId: publicId },
          { targetType: { $exists: false } },
        ];
      } else {
        query.targetType = target.targetType;
        query.targetId = target.targetId;
      }
    }
    const docs = await this.col<CommentDoc>(db, 'publicStoryComments')
      .find(query)
      .sort({ createdAtMs: 1 })
      .toArray();

    const viewerCanModerate = story ? canModerateStoryComments(story, viewer) : isAdmin(viewer);
    const filtered = viewerCanModerate
      ? docs
      : docs.filter((c) => {
          const status = c.moderationStatus ?? 'approved';
          if (status === 'approved') return true;
          if (status === 'pending' && viewer && c.authorUid === viewer.uid) return true;
          return false;
        });

    return filtered.map((c) => ({
      ...toComment(c),
      moderationStatus: c.moderationStatus ?? 'approved',
    }));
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
    const story = await this.getPublicStory(publicId);
    if (!story) return null;

    // Resolve commenter's authoritative story-level badge on the server
    let authorStoryRole: StoryRole | 'admin' | undefined;
    if (isAdmin(user)) {
      authorStoryRole = 'admin';
    } else {
      const explicitRole = getStoryRoleForMember(story, user.uid);
      if (explicitRole) {
        authorStoryRole = explicitRole;
      } else {
        const sub = await this.col<SubscriptionDoc>(db, 'subscriptions').findOne({
          _id: { $eq: `${user.uid}:${publicId}` },
        });
        if (sub) authorStoryRole = 'subscriber';
      }
    }

    const requiresModeration =
      story.commentModerationEnabled === true && !canModerateStoryComments(story, user);
    const moderationStatus: CommentModerationStatus = requiresModeration ? 'pending' : 'approved';

    let verifiedParentId: string | undefined;
    const rawParentId = payload.parentCommentId?.trim().slice(0, 128);
    if (rawParentId && VALID_ID_RE.test(rawParentId)) {
      const parent = await this.col<CommentDoc>(db, 'publicStoryComments').findOne({
        _id: { $eq: rawParentId },
        storyId: { $eq: publicId },
      });
      if (
        parent &&
        ((parent.moderationStatus ?? 'approved') === 'approved' ||
          canModerateStoryComments(story, user))
      ) {
        verifiedParentId = parent._id;
      }
    }

    const now = new Date();
    const commentId = generateId('cm');
    const doc: CommentDoc = stripUndefined({
      _id: commentId,
      id: commentId,
      storyId: publicId,
      authorUid: user.uid,
      authorName: (user.username || user.displayName || 'Reader').slice(0, 120),
      authorStoryRole,
      body: payload.body.trim().slice(0, 4000),
      targetType: payload.targetType,
      targetId: payload.targetId?.trim().slice(0, 128),
      targetLabel: payload.targetLabel?.trim().slice(0, 200),
      chapterOrSceneLabel: payload.chapterOrSceneLabel?.trim().slice(0, 200),
      parentCommentId: verifiedParentId,
      moderationStatus,
      storyIsPrivate: story.isPrivate === true,
      createdAtMs: now.getTime(),
      updatedAtMs: now.getTime(),
      createdAt: now,
      updatedAt: now,
    });

    await this.col<CommentDoc>(db, 'publicStoryComments').insertOne(doc);
    if (moderationStatus === 'approved') {
      await this.recalculateApprovedCommentCount(db, publicId);
    }
    return toComment(doc);
  }

  async moderateStoryComment(
    actor: VerifiedUser,
    publicId: string,
    commentId: string,
    status: CommentModerationStatus,
  ): Promise<StoryComment | null> {
    if (!VALID_ID_RE.test(publicId) || !VALID_ID_RE.test(commentId)) return null;
    const db = await this.ensureDb();
    const story = await this.col<PublicStoryDoc>(db, 'publicStories').findOne({
      _id: { $eq: publicId },
    });
    if (!story) return null;
    if (!canModerateStoryComments(story, actor)) {
      throw makeAuthError(
        'Only the story author, moderators, or an administrator can moderate comments.',
        403,
        'forbidden',
      );
    }

    const now = new Date();
    const updated = await this.col<CommentDoc>(db, 'publicStoryComments').findOneAndUpdate(
      { _id: { $eq: commentId }, storyId: { $eq: publicId } },
      {
        $set: {
          moderationStatus: status,
          moderatedByUid: actor.uid,
          moderatedByName: (actor.username || actor.displayName || 'Moderator').slice(0, 120),
          moderatedAtMs: now.getTime(),
          updatedAtMs: now.getTime(),
          updatedAt: now,
        },
      },
      { returnDocument: 'after' },
    );
    if (!updated) return null;
    await this.recalculateApprovedCommentCount(db, publicId);
    return toComment(updated);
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

    const isModerator = story ? canModerateStoryComments(story, user) : isAdmin(user);
    const isAuthor = comment.authorUid === user.uid;
    if (!isModerator && !isAuthor) {
      throw makeAuthError('You can only delete your own comments.', 403, 'forbidden');
    }

    const res = await commentsCol.deleteOne({
      _id: { $eq: commentId },
      storyId: { $eq: publicId },
    });
    if (res.deletedCount > 0 && story) {
      await this.recalculateApprovedCommentCount(db, publicId);
      return true;
    }
    return false;
  }

  async getKudosSummary(
    publicId: string,
    kudoId: string | null,
    targetType?: CommentTargetType,
    targetId?: string,
  ): Promise<KudosSummary | null> {
    if (
      !VALID_ID_RE.test(publicId) ||
      (kudoId !== null && !/^[a-zA-Z0-9_-]{1,140}$/.test(kudoId))
    ) {
      return null;
    }
    const target = normalizeCommunityTarget(publicId, targetType, targetId);
    if (!target) return null;
    const db = await this.ensureDb();
    const story = await this.getPublicStory(publicId);
    if (!story || !publicTargetExists(story, target.targetType, target.targetId)) return null;

    const docId =
      target.targetType === 'story'
        ? `${publicId}:${kudoId}`
        : `${publicId}:${target.targetType}:${target.targetId}:${kudoId}`;
    const hasGiven =
      kudoId !== null &&
      Boolean(await this.col<KudoDoc>(db, 'publicStoryKudos').findOne({ _id: { $eq: docId } }));
    const kudosCount =
      target.targetType === 'story'
        ? story.kudosCount ?? 0
        : await this.col<KudoDoc>(db, 'publicStoryKudos').countDocuments({
            storyId: { $eq: publicId },
            targetType: { $eq: target.targetType },
            targetId: { $eq: target.targetId },
          });
    return { kudosCount, hasGiven };
  }

  async giveKudo(
    publicId: string,
    kudoId: string,
    ownerUid: string | null,
    targetType?: CommentTargetType,
    targetId?: string,
  ): Promise<number | null> {
    if (!VALID_ID_RE.test(publicId) || !/^[a-zA-Z0-9_-]{1,140}$/.test(kudoId)) return null;
    const target = normalizeCommunityTarget(publicId, targetType, targetId);
    if (!target) return null;
    const db = await this.ensureDb();
    const storiesCol = this.col<PublicStoryDoc>(db, 'publicStories');
    const story = await this.getPublicStory(publicId);
    if (!story || !publicTargetExists(story, target.targetType, target.targetId)) return null;

    const isStoryTarget = target.targetType === 'story';
    const docId = isStoryTarget
      ? `${publicId}:${kudoId}`
      : `${publicId}:${target.targetType}:${target.targetId}:${kudoId}`;
    try {
      await this.col<KudoDoc>(db, 'publicStoryKudos').insertOne(
        stripUndefined({
          _id: docId,
          storyId: publicId,
          kudoId,
          ...(!isStoryTarget
            ? { targetType: target.targetType, targetId: target.targetId }
            : {}),
          ownerUid: ownerUid ?? undefined,
          isAnonymous: !ownerUid,
          createdAt: new Date(),
        }),
      );
    } catch (err) {
      if ((err as { code?: number })?.code === 11000) {
        if (isStoryTarget) return story.kudosCount ?? 0;
        return this.col<KudoDoc>(db, 'publicStoryKudos').countDocuments({
          storyId: { $eq: publicId },
          targetType: { $eq: target.targetType },
          targetId: { $eq: target.targetId },
        });
      }
      throw err;
    }

    if (!isStoryTarget) {
      return this.col<KudoDoc>(db, 'publicStoryKudos').countDocuments({
        storyId: { $eq: publicId },
        targetType: { $eq: target.targetType },
        targetId: { $eq: target.targetId },
      });
    }

    const updated = await storiesCol.findOneAndUpdate(
      { _id: { $eq: publicId } },
      { $inc: { kudosCount: 1 } },
      { returnDocument: 'after' },
    );
    return updated?.kudosCount ?? (story.kudosCount ?? 0) + 1;
  }

  async getStoryReactions(
    publicId: string,
    actorId: string | null,
    targetType?: CommentTargetType,
    targetId?: string,
  ): Promise<StoryReactionSummary | null> {
    if (!VALID_ID_RE.test(publicId)) return null;
    const target = normalizeCommunityTarget(publicId, targetType, targetId);
    if (!target) return null;
    const db = await this.ensureDb();
    const story = await this.getPublicStory(publicId);
    if (!story || !publicTargetExists(story, target.targetType, target.targetId)) return null;

    const reactionsCol = this.col<ReactionDoc>(db, 'publicStoryReactions');
    const myReactions: StoryReactionKey[] = [];
    const isStoryTarget = target.targetType === 'story';
    const targetFilter: Filter<ReactionDoc> = isStoryTarget
      ? {
          $or: [
            { targetType: { $exists: false } },
            { targetType: 'story', targetId: publicId },
          ],
        }
      : { targetType: target.targetType, targetId: target.targetId };
    const scopedReactions = await reactionsCol
      .find({ storyId: { $eq: publicId }, ...targetFilter })
      .toArray();
    for (const reaction of scopedReactions) {
      if (isValidReactionKey(reaction.reactionKey)) {
        if (actorId && reaction.actorId === actorId) myReactions.push(reaction.reactionKey);
      }
    }

    const counts: Record<string, number> = {};
    if (isStoryTarget && story.reactionCounts && typeof story.reactionCounts === 'object') {
      for (const [k, v] of Object.entries(story.reactionCounts)) {
        if (isValidReactionKey(k) && typeof v === 'number' && v > 0) {
          counts[k] = v;
        }
      }
    } else {
      for (const reaction of scopedReactions) {
        if (isValidReactionKey(reaction.reactionKey)) {
          counts[reaction.reactionKey] = (counts[reaction.reactionKey] ?? 0) + 1;
        }
      }
    }
    return {
      counts,
      myReactions,
      megaKudosCount: isStoryTarget
        ? Math.max(0, story.megaKudosCount ?? counts.mega_kudos ?? 0)
        : counts.mega_kudos ?? 0,
    };
  }

  async toggleStoryReaction(
    publicId: string,
    reactionKey: StoryReactionKey,
    actorId: string,
    ownerUid: string | null,
    targetType?: CommentTargetType,
    targetId?: string,
  ): Promise<StoryReactionSummary | null> {
    if (
      !VALID_ID_RE.test(publicId) ||
      !/^[a-zA-Z0-9_-]{1,140}$/.test(actorId) ||
      !isValidReactionKey(reactionKey)
    ) {
      return null;
    }
    const target = normalizeCommunityTarget(publicId, targetType, targetId);
    if (!target) return null;
    const db = await this.ensureDb();
    const storiesCol = this.col<PublicStoryDoc>(db, 'publicStories');
    const story = await this.getPublicStory(publicId);
    if (!story || !publicTargetExists(story, target.targetType, target.targetId)) return null;

    const reactionsCol = this.col<ReactionDoc>(db, 'publicStoryReactions');
    const isStoryTarget = target.targetType === 'story';
    const docId = isStoryTarget
      ? `${publicId}:${reactionKey}:${actorId}`
      : `${publicId}:${target.targetType}:${target.targetId}:${reactionKey}:${actorId}`;
    const existing = await reactionsCol.findOne({ _id: { $eq: docId } });

    if (existing) {
      await reactionsCol.deleteOne({ _id: { $eq: docId } });
    } else {
      try {
        await reactionsCol.insertOne(
          stripUndefined({
            _id: docId,
            storyId: publicId,
            reactionKey,
            actorId,
            ...(!isStoryTarget
              ? { targetType: target.targetType, targetId: target.targetId }
              : {}),
            ownerUid: ownerUid ?? undefined,
            isAnonymous: !ownerUid,
            createdAt: new Date(),
          }),
        );
      } catch (err) {
        if ((err as { code?: number })?.code !== 11000) throw err;
      }
    }

    // Recompute exact reaction count from source documents so counts can never drift negative
    if (isStoryTarget) {
      const keyCount = await reactionsCol.countDocuments({
        storyId: { $eq: publicId },
        reactionKey: { $eq: reactionKey },
        targetType: { $exists: false },
      });
      const setFields: Record<string, unknown> = {
        [`reactionCounts.${reactionKey}`]: keyCount,
      };
      if (reactionKey === 'mega_kudos') {
        setFields.megaKudosCount = keyCount;
      }
      await storiesCol.updateOne({ _id: { $eq: publicId } }, { $set: setFields });
    }

    return this.getStoryReactions(
      publicId,
      actorId,
      target.targetType,
      target.targetId,
    );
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

  async listAllUsers(): Promise<AdminUserSummary[]> {
    const db = await this.ensureDb();
    const [users, stories] = await Promise.all([
      this.col<UserDoc>(db, 'users')
        .find({}, { projection: { passwordHash: 0 } })
        .sort({ createdAt: 1 })
        .toArray(),
      this.col<StoryDoc>(db, 'stories')
        .find({}, { projection: { ownerUid: 1 } })
        .toArray(),
    ]);
    const counts = new Map<string, number>();
    for (const s of stories) {
      counts.set(s.ownerUid, (counts.get(s.ownerUid) ?? 0) + 1);
    }
    return users.map((u) => ({
      uid: u._id,
      email: u.email,
      displayName: u.displayName,
      username: u.username,
      role: normalizeRole(u.role),
      createdAtMs: u.createdAt instanceof Date ? u.createdAt.getTime() : Date.now(),
      storyCount: counts.get(u._id) ?? 0,
    }));
  }

  async updateUserRole(
    actor: VerifiedUser,
    targetUid: string,
    nextRole: UserRole,
  ): Promise<AdminUserSummary> {
    if (!isAdmin(actor)) {
      throw makeAuthError('Administrator access is required.', 403, 'forbidden');
    }
    if (!VALID_ID_RE.test(targetUid)) {
      throw makeAuthError('Invalid user ID.', 400, 'invalid_id');
    }
    const role: UserRole = nextRole === 'admin' ? 'admin' : 'user';
    const db = await this.ensureDb();
    const usersCol = this.col<UserDoc>(db, 'users');
    const target = await usersCol.findOne({ _id: { $eq: targetUid } });
    if (!target) {
      throw makeAuthError('User account not found.', 404, 'not_found');
    }
    if (normalizeRole(target.role) === 'admin' && role !== 'admin') {
      if (targetUid === actor.uid) {
        throw makeAuthError('You cannot remove your own administrator role.', 400, 'cannot_demote_self');
      }
      const adminCount = await usersCol.countDocuments({ role: { $eq: 'admin' } });
      if (adminCount <= 1) {
        throw makeAuthError('At least one administrator account must remain.', 400, 'last_admin');
      }
    }

    const updated = await usersCol.findOneAndUpdate(
      { _id: { $eq: targetUid } },
      { $set: { role, updatedAt: new Date() } },
      { returnDocument: 'after', projection: { passwordHash: 0 } },
    );
    if (!updated) {
      throw makeAuthError('User account not found.', 404, 'not_found');
    }
    const storyCount = await this.col<StoryDoc>(db, 'stories').countDocuments({
      ownerUid: { $eq: targetUid },
    });
    return {
      uid: updated._id,
      email: updated.email,
      displayName: updated.displayName,
      username: updated.username,
      role: normalizeRole(updated.role),
      createdAtMs: updated.createdAt instanceof Date ? updated.createdAt.getTime() : Date.now(),
      storyCount,
    };
  }

  async listAllStories(): Promise<AdminStorySummary[]> {
    const db = await this.ensureDb();
    const [stories, users] = await Promise.all([
      this.col<StoryDoc>(db, 'stories')
        .find(
          {},
          {
            projection: {
              ownerUid: 1,
              storyId: 1,
              publicStoryId: 1,
              title: 1,
              universe: 1,
              isPrivate: 1,
              turns: 1,
              chapters: 1,
              clientUpdatedAt: 1,
            },
          },
        )
        .sort({ clientUpdatedAt: -1 })
        .limit(500)
        .toArray(),
      this.col<UserDoc>(db, 'users')
        .find({}, { projection: { email: 1, displayName: 1, username: 1 } })
        .toArray(),
    ]);
    const userMap = new Map(users.map((u) => [u._id, u]));
    return stories.map((s) => {
      const owner = userMap.get(s.ownerUid);
      return {
        ownerUid: s.ownerUid,
        ownerEmail: owner?.email ?? 'unknown',
        ownerDisplayName: owner?.username || owner?.displayName || 'Unknown Author',
        storyId: s.storyId,
        publicStoryId: s.publicStoryId,
        title: s.title || 'Untitled Story',
        universe: s.universe || '',
        isPrivate: s.isPrivate === true,
        turnCount: Array.isArray(s.turns) ? s.turns.length : 0,
        chapterCount: Array.isArray(s.chapters) ? s.chapters.length : 0,
        updatedAt: typeof s.clientUpdatedAt === 'number' ? s.clientUpdatedAt : Date.now(),
      };
    });
  }

  async getAnyStory(
    ownerUid: string,
    storyId: string,
  ): Promise<{ ownerUid: string; story: StoryProject } | null> {
    if (!VALID_ID_RE.test(ownerUid) || !VALID_ID_RE.test(storyId)) return null;
    const db = await this.ensureDb();
    const doc = await this.col<StoryDoc>(db, 'stories').findOne({
      _id: { $eq: `${ownerUid}:${storyId}` },
      ownerUid: { $eq: ownerUid },
    });
    if (!doc) return null;
    return { ownerUid: doc.ownerUid, story: toStoryProject(doc) };
  }

  async upsertAnyStory(ownerUid: string, story: StoryProject): Promise<StoryProject> {
    if (!VALID_ID_RE.test(ownerUid)) {
      throw makeAuthError('Invalid owner ID.', 400, 'invalid_id');
    }
    return this.upsertStory(ownerUid, story);
  }

  async deleteAnyStory(ownerUid: string, storyId: string): Promise<boolean> {
    if (!VALID_ID_RE.test(ownerUid) || !VALID_ID_RE.test(storyId)) return false;
    const db = await this.ensureDb();
    const safeStoryId = sanitizeId(storyId, 'story');
    const storiesCol = this.col<StoryDoc>(db, 'stories');
    const existing = await storiesCol.findOne({
      _id: { $eq: `${ownerUid}:${safeStoryId}` },
      ownerUid: { $eq: ownerUid },
    });
    const res = await storiesCol.deleteOne({
      _id: { $eq: `${ownerUid}:${safeStoryId}` },
      ownerUid: { $eq: ownerUid },
    });

    // Also remove any linked public story listing and its comments/kudos
    const pubCol = this.col<PublicStoryDoc>(db, 'publicStories');
    const linkedPublics = await pubCol
      .find(
        existing?.publicStoryId && VALID_ID_RE.test(existing.publicStoryId)
          ? {
              $or: [
                { _id: { $eq: existing.publicStoryId } },
                { ownerUid: { $eq: ownerUid }, sourceStoryId: { $eq: safeStoryId } },
              ],
            }
          : { ownerUid: { $eq: ownerUid }, sourceStoryId: { $eq: safeStoryId } },
      )
      .toArray();

    for (const pub of linkedPublics) {
      await Promise.all([
        pubCol.deleteOne({ _id: { $eq: pub._id } }),
        this.col<CommentDoc>(db, 'publicStoryComments').deleteMany({
          storyId: { $eq: pub._id },
        }),
        this.col<KudoDoc>(db, 'publicStoryKudos').deleteMany({
          storyId: { $eq: pub._id },
        }),
        this.col<ReactionDoc>(db, 'publicStoryReactions').deleteMany({
          storyId: { $eq: pub._id },
        }),
      ]);
    }

    return res.deletedCount > 0 || linkedPublics.length > 0;
  }

  async upsertSeedAdminUser(input: {
    email: string;
    password: string;
    displayName?: string;
    username?: string;
  }): Promise<VerifiedUser> {
    const db = await this.ensureDb();
    const users = this.col<UserDoc>(db, 'users');
    const normalizedEmail = normalizeEmail(input.email);
    const lookupVariants = getEmailLookupVariants(normalizedEmail);
    const existing = await users.findOne({ email: { $in: lookupVariants } });
    if (existing) {
      const updates: Record<string, unknown> = {};
      if (existing.role !== 'admin') updates.role = 'admin';
      if (existing.email !== normalizedEmail) updates.email = normalizedEmail;
      if (Object.keys(updates).length > 0) {
        updates.updatedAt = new Date();
        const updated = await users.findOneAndUpdate(
          { _id: { $eq: existing._id } },
          { $set: updates },
          { returnDocument: 'after' },
        );
        return toPublicUser(updated ?? existing);
      }
      return toPublicUser(existing);
    }

    const uid = generateId('u-admin');
    const now = new Date();
    const cleanUsername = input.username?.trim().slice(0, 40) || 'Admin';
    const cleanDisplayName = input.displayName?.trim().slice(0, 120) || 'Archive Administrator';
    const doc: UserDoc = {
      _id: uid,
      email: normalizedEmail,
      displayName: cleanDisplayName,
      username: cleanUsername,
      role: 'admin',
      passwordHash: hashPassword(input.password),
      preferredModel: 'gemini-4-hydrogen',
      thinkingLevel: 'HIGH',
      preferredVoice: 'Charon',
      autoPlayNarration: false,
      allowedModels: [],
      createdAt: now,
      updatedAt: now,
    };
    await users.insertOne(stripUndefined(doc));
    return toPublicUser(doc);
  }

  async seedSampleStory(
    owner: VerifiedUser,
    story: StoryProject,
    publicMeta: {
      publicId: string;
      authorName: string;
      kudosCount: number;
      comments: StoryComment[];
      wordCount: number;
      updatedAtMs: number;
    },
  ): Promise<void> {
    const db = await this.ensureDb();
    const storyId = sanitizeId(story.id, 'story');
    const docId = `${owner.uid}:${storyId}`;
    const storiesCol = this.col<StoryDoc>(db, 'stories');
    const existingStory = await storiesCol.findOne({ _id: { $eq: docId } });
    if (!existingStory) {
      await this.upsertStory(owner.uid, {
        ...story,
        id: storyId,
        publicStoryId: publicMeta.publicId,
        isPrivate: false,
        updatedAt: publicMeta.updatedAtMs,
      });
    }

    const publicId = sanitizeId(publicMeta.publicId, 'pub');
    const pubCol = this.col<PublicStoryDoc>(db, 'publicStories');
    const existingPub = await pubCol.findOne({ _id: { $eq: publicId } });
    if (!existingPub) {
      const now = new Date(publicMeta.updatedAtMs);
      const payload: PublicStoryDoc = stripUndefined({
        _id: publicId,
        id: publicId,
        ownerUid: owner.uid,
        sourceStoryId: storyId,
        authorName: publicMeta.authorName,
        title: story.title,
        universe: story.universe,
        setting: story.setting,
        tone: story.tone,
        premise: story.premise,
        prefixNote: story.prefixNote,
        suffixNote: story.suffixNote,
        coverImage: story.coverImage,
        isPrivate: false,
        tags: story.tags ?? {
          rating: 'Teen And Up Audiences',
          warnings: ['No Archive Warnings Apply'],
          categories: ['Gen'],
          fandoms: [story.universe],
          relationships: [],
          characters: [],
          freeforms: [],
        },
        turns: story.turns,
        chapters: story.chapters ?? [],
        characters: story.characters,
        wordCount: publicMeta.wordCount,
        kudosCount: publicMeta.kudosCount,
        commentCount: publicMeta.comments.length,
        isLocalSeed: true,
        createdAtMs: publicMeta.updatedAtMs,
        updatedAtMs: publicMeta.updatedAtMs,
        createdAt: now,
        updatedAt: now,
      });
      await pubCol.insertOne(payload);

      if (publicMeta.comments.length > 0) {
        const commentsCol = this.col<CommentDoc>(db, 'publicStoryComments');
        for (const c of publicMeta.comments) {
          const existingComment = await commentsCol.findOne({ _id: { $eq: c.id } });
          if (!existingComment) {
            await commentsCol.insertOne(
              stripUndefined({
                ...c,
                _id: c.id,
                storyId: publicId,
                createdAt: new Date(c.createdAtMs),
                updatedAt: new Date(c.updatedAtMs),
              }),
            );
          }
        }
      }
    }
  }

  private getMediaBucket(db: Db): GridFSBucket {
    return new GridFSBucket(db, {
      bucketName: 'media',
      chunkSizeBytes: 255 * 1024,
    });
  }

  private toStoredMediaMeta(doc: GridFsFileDoc): StoredMediaMeta {
    const id = doc._id.toHexString();
    const rawMime = doc.metadata?.mimeType;
    const mimeType = isAllowedImageMime(rawMime) ? rawMime : 'application/octet-stream';
    const rawKind = doc.metadata?.kind;
    const kind: MediaKind =
      rawKind === 'illustration' || rawKind === 'cover' || rawKind === 'upload'
        ? rawKind
        : 'upload';
    const sizeBytes =
      typeof doc.metadata?.sizeBytes === 'number' && Number.isFinite(doc.metadata.sizeBytes)
        ? doc.metadata.sizeBytes
        : doc.length;
    const createdAtMs =
      typeof doc.metadata?.uploadedAtMs === 'number' && Number.isFinite(doc.metadata.uploadedAtMs)
        ? doc.metadata.uploadedAtMs
        : doc.uploadDate instanceof Date
          ? doc.uploadDate.getTime()
          : Date.now();

    return {
      id,
      url: `/api/media/${id}`,
      filename: doc.filename || `media-${id}`,
      mimeType,
      sizeBytes,
      sha256: typeof doc.metadata?.sha256 === 'string' ? doc.metadata.sha256 : id,
      ownerUid: typeof doc.metadata?.ownerUid === 'string' ? doc.metadata.ownerUid : null,
      storyId: typeof doc.metadata?.storyId === 'string' ? doc.metadata.storyId : undefined,
      kind,
      createdAtMs,
    };
  }

  async uploadMedia(input: UploadMediaInput): Promise<StoredMediaMeta> {
    const db = await this.ensureDb();
    const bucket = this.getMediaBucket(db);
    const safeMime = isAllowedImageMime(input.mimeType) ? input.mimeType : 'image/png';
    const safeFilename = sanitizeMediaFilename(input.filename, safeMime);
    const sha256 = computeMediaSha256(input.buffer);
    const uploadedAtMs = Date.now();
    const kind: MediaKind =
      input.kind === 'illustration' || input.kind === 'cover' || input.kind === 'upload'
        ? input.kind
        : 'upload';
    const safeStoryId =
      typeof input.storyId === 'string' && VALID_ID_RE.test(input.storyId.trim())
        ? input.storyId.trim()
        : undefined;
    const ownerUid =
      typeof input.ownerUid === 'string' && input.ownerUid.trim() ? input.ownerUid.trim() : null;

    const uploadStream = bucket.openUploadStream(safeFilename, {
      metadata: stripUndefined({
        mimeType: safeMime,
        ownerUid,
        storyId: safeStoryId,
        kind,
        sha256,
        sizeBytes: input.buffer.length,
        uploadedAtMs,
      }),
    });

    await new Promise<void>((resolve, reject) => {
      uploadStream.on('finish', () => resolve());
      uploadStream.on('error', (err) => reject(err));
      uploadStream.end(input.buffer);
    });

    const id = uploadStream.id.toHexString();
    return {
      id,
      url: `/api/media/${id}`,
      filename: safeFilename,
      mimeType: safeMime,
      sizeBytes: input.buffer.length,
      sha256,
      ownerUid,
      storyId: safeStoryId,
      kind,
      createdAtMs: uploadedAtMs,
    };
  }

  async getMedia(mediaId: string): Promise<MediaDownloadResult | null> {
    if (!MEDIA_ID_RE.test(mediaId) || !ObjectId.isValid(mediaId)) {
      return null;
    }
    const db = await this.ensureDb();
    const objectId = new ObjectId(mediaId);
    const doc = await db.collection<GridFsFileDoc>('media.files').findOne({
      _id: { $eq: objectId },
    });
    if (!doc) return null;

    const bucket = this.getMediaBucket(db);
    const stream = bucket.openDownloadStream(objectId);
    return {
      meta: this.toStoredMediaMeta(doc),
      stream,
    };
  }

  async listMediaForUser(uid: string): Promise<StoredMediaMeta[]> {
    const db = await this.ensureDb();
    const docs = await db
      .collection<GridFsFileDoc>('media.files')
      .find({ 'metadata.ownerUid': { $eq: uid } })
      .sort({ uploadDate: -1 })
      .limit(200)
      .toArray();
    return docs.map((d) => this.toStoredMediaMeta(d));
  }

  async deleteMedia(user: VerifiedUser, mediaId: string): Promise<boolean> {
    if (!MEDIA_ID_RE.test(mediaId) || !ObjectId.isValid(mediaId)) {
      return false;
    }
    const db = await this.ensureDb();
    const objectId = new ObjectId(mediaId);
    const doc = await db.collection<GridFsFileDoc>('media.files').findOne({
      _id: { $eq: objectId },
    });
    if (!doc) return false;

    const ownerUid = doc.metadata?.ownerUid ?? null;
    if (!isAdmin(user) && (!ownerUid || ownerUid !== user.uid)) {
      throw makeAuthError(
        'You do not have permission to delete this media file.',
        403,
        'forbidden',
      );
    }

    const bucket = this.getMediaBucket(db);
    await bucket.delete(objectId);
    return true;
  }

  async close(): Promise<void> {
    if (this.initPromise) {
      await this.initPromise.catch(() => {});
      this.initPromise = null;
    }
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
  return Boolean(getMongoUri() || defaultStore?.isConfigured());
}

export function setDefaultMongoStore(store: MongoDataStore | null): void {
  defaultStore = store;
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
