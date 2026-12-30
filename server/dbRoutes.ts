import express from 'express';
import type {
  CommentModerationStatus,
  CommentTargetType,
  ModelThinkingLevel,
  PublicStoryWork,
  SharedWork,
  ShareScope,
  StoryProject,
  StoryRole,
  StorySubscription,
  TtsVoiceName,
  UserCollection,
  UserRole,
} from '../src/types/story.ts';
import { isValidReactionKey } from '../src/utils/reactions.ts';
import { PLAYGROUND_STORY_ID } from '../src/utils/playground.ts';
import { EMAIL_RE, extractBearerToken, isAdmin, normalizeEmail, VALID_ID_RE } from './auth.ts';
import type { GoogleIdentity, VerifiedUser } from './auth.ts';
import { MEDIA_ID_RE, parseAndValidateImagePayload } from './mediaUtils.ts';
import type { DataStore, MediaKind, UserSettingsPatch } from './mongoStore.ts';
import { validateAiSkills } from './aiSkills.ts';

interface RequestWithSecurity extends express.Request {
  requestId?: string;
  authUser?: VerifiedUser;
}

const VALID_THINKING = new Set<ModelThinkingLevel>([
  'MINIMAL',
  'LOW',
  'MEDIUM',
  'HIGH',
  'XHIGH',
]);
const VALID_VOICES = new Set<TtsVoiceName>(['Kore', 'Charon', 'Fenrir', 'Puck', 'Zephyr']);
const VALID_SCOPES = new Set<ShareScope>(['story', 'chapter', 'scene']);
const VALID_COMMENT_TARGETS = new Set<CommentTargetType>(['story', 'chapter', 'scene']);
const VALID_STORY_ROLES = new Set<StoryRole>(['author', 'moderator', 'subscriber']);
const VALID_MOD_STATUSES = new Set<CommentModerationStatus>(['approved', 'pending', 'rejected']);

function getRequestId(req: express.Request): string {
  return (req as RequestWithSecurity).requestId || 'unknown';
}

function sendErr(
  res: express.Response,
  req: express.Request,
  err: unknown,
  fallbackMessage: string,
) {
  const obj = err as { status?: number; code?: string; message?: string } | null;
  const status =
    typeof obj?.status === 'number' && obj.status >= 400 && obj.status < 600
      ? obj.status
      : 500;
  const code = typeof obj?.code === 'string' ? obj.code : status === 500 ? 'internal_error' : 'request_failed';
  const message = status < 500 && typeof obj?.message === 'string' ? obj.message : fallbackMessage;
  if (status >= 500) {
    console.error(
      JSON.stringify({
        level: 'error',
        timestamp: new Date().toISOString(),
        requestId: getRequestId(req),
        method: req.method,
        path: req.originalUrl,
        status,
        code,
        message: obj?.message || String(err),
      }),
    );
  }
  return res.status(status).json({
    error: message,
    code,
    requestId: getRequestId(req),
  });
}

function isPlainObject(val: unknown): val is Record<string, unknown> {
  return typeof val === 'object' && val !== null && !Array.isArray(val);
}

function parseCommunityTarget(
  publicId: string,
  rawType: unknown,
  rawId: unknown,
  allowUnfiltered = false,
): { targetType?: CommentTargetType; targetId?: string } | null {
  const hasType = rawType !== undefined;
  const hasId = rawId !== undefined;
  if (!hasType && !hasId) {
    return allowUnfiltered ? {} : { targetType: 'story', targetId: publicId };
  }
  if (!hasType && hasId) return null;

  const requestedType = rawType === 'turn' ? 'scene' : rawType;
  if (
    typeof requestedType !== 'string' ||
    !VALID_COMMENT_TARGETS.has(requestedType as CommentTargetType)
  ) {
    return null;
  }
  const targetType = requestedType as CommentTargetType;
  const targetId = typeof rawId === 'string' ? rawId.trim() : '';
  if (targetType === 'story') {
    return !targetId || targetId === publicId
      ? { targetType, targetId: publicId }
      : null;
  }
  if (!VALID_ID_RE.test(targetId)) return null;
  return { targetType, targetId };
}

function publicTargetExists(
  story: PublicStoryWork,
  targetType: CommentTargetType,
  targetId: string,
): boolean {
  if (targetType === 'story') return story.id === targetId;
  if (targetType === 'chapter') {
    return story.chapters.some((chapter) => chapter.id === targetId);
  }
  return (
    story.turns.some((turn) => turn.id === targetId)
  );
}

export function registerDatabaseRoutes(
  app: express.Express,
  deps: {
    store: DataStore;
    jsonSmall: express.RequestHandler;
    jsonSnapshot: express.RequestHandler;
    jsonBinary: express.RequestHandler;
    optionalAuth: express.RequestHandler;
    requireAuth: express.RequestHandler;
    applyRateLimits: (heavy: boolean) => express.RequestHandler;
    getClientIp: (req: express.Request) => string;
    googleClientId: string;
    verifyGoogleIdentityToken: (
      credential: string,
      clientId: string,
    ) => Promise<GoogleIdentity>;
  },
) {
  const {
    store,
    jsonSmall,
    jsonSnapshot,
    jsonBinary,
    optionalAuth,
    requireAuth,
    applyRateLimits,
    getClientIp,
    googleClientId,
    verifyGoogleIdentityToken,
  } = deps;

  const requireAdmin: express.RequestHandler = (req, res, next) => {
    requireAuth(req, res, () => {
      const authUser = (req as RequestWithSecurity).authUser;
      if (!authUser || !isAdmin(authUser)) {
        return res.status(403).json({
          error: 'Administrator access is required.',
          code: 'forbidden',
          requestId: getRequestId(req),
        });
      }
      return next();
    });
  };

  // --- Auth & User Settings ---

  app.post('/api/auth/register', applyRateLimits(false), jsonSmall, async (req, res) => {
    if (!isPlainObject(req.body)) {
      return res.status(400).json({ error: 'Invalid request body.', code: 'invalid_request', requestId: getRequestId(req) });
    }
    const email = typeof req.body.email === 'string' ? normalizeEmail(req.body.email) : '';
    const password = typeof req.body.password === 'string' ? req.body.password : '';
    const username = typeof req.body.username === 'string' ? req.body.username.trim().slice(0, 40) : undefined;
    const displayName = typeof req.body.displayName === 'string' ? req.body.displayName.trim().slice(0, 120) : undefined;

    if (!EMAIL_RE.test(email) || email.length > 254) {
      return res.status(400).json({ error: 'Please enter a valid email address.', code: 'invalid_email', requestId: getRequestId(req) });
    }
    if (password.trim().length < 8 || password.length > 200) {
      return res.status(400).json({ error: 'Password must be between 8 and 200 characters.', code: 'weak_password', requestId: getRequestId(req) });
    }

    try {
      const result = await store.registerUser({ email, password, username, displayName });
      return res.status(201).json(result);
    } catch (err) {
      return sendErr(res, req, err, 'Unable to create account.');
    }
  });

  app.post('/api/auth/login', applyRateLimits(false), jsonSmall, async (req, res) => {
    if (!isPlainObject(req.body)) {
      return res.status(400).json({ error: 'Invalid request body.', code: 'invalid_request', requestId: getRequestId(req) });
    }
    const email = typeof req.body.email === 'string' ? normalizeEmail(req.body.email) : '';
    const password = typeof req.body.password === 'string' ? req.body.password : '';
    if (!EMAIL_RE.test(email) || !password || !password.trim()) {
      return res.status(400).json({ error: 'Email and password are required.', code: 'invalid_request', requestId: getRequestId(req) });
    }

    try {
      const result = await store.loginUser({ email, password });
      return res.json(result);
    } catch (err) {
      return sendErr(res, req, err, 'Unable to sign in.');
    }
  });

  app.post('/api/auth/cli/device', applyRateLimits(false), async (req, res) => {
    try {
      const device = await store.createCliDeviceAuthorization();
      return res.status(201).json({
        ...device,
        verificationPath: `/cli/authorize?user_code=${encodeURIComponent(device.userCode)}`,
        intervalSeconds: 3,
      });
    } catch (err) {
      return sendErr(res, req, err, 'Unable to start Snape CLI authorization.');
    }
  });

  app.post(
    '/api/auth/cli/device/authorize',
    applyRateLimits(false),
    requireAuth,
    jsonSmall,
    async (req, res) => {
      const authUser = (req as RequestWithSecurity).authUser!;
      const userCode =
        isPlainObject(req.body) && typeof req.body.userCode === 'string'
          ? req.body.userCode.trim()
          : '';
      if (!/^[A-Z0-9-]{8,12}$/i.test(userCode)) {
        return res.status(400).json({
          error: 'Enter the Snape CLI code shown in your terminal.',
          code: 'invalid_device_code',
          requestId: getRequestId(req),
        });
      }
      try {
        const authorized = await store.authorizeCliDevice(userCode, authUser);
        if (!authorized) {
          return res.status(410).json({
            error: 'This Snape CLI code is invalid or expired. Start login again in the terminal.',
            code: 'expired_device_code',
            requestId: getRequestId(req),
          });
        }
        return res.json({ authorized: true });
      } catch (err) {
        return sendErr(res, req, err, 'Unable to authorize Snape CLI.');
      }
    },
  );

  app.post('/api/auth/cli/device/token', applyRateLimits(false), jsonSmall, async (req, res) => {
    const deviceCode =
      isPlainObject(req.body) && typeof req.body.deviceCode === 'string'
        ? req.body.deviceCode.trim()
        : '';
    if (!deviceCode || deviceCode.length > 128) {
      return res.status(400).json({
        error: 'A valid Snape CLI device code is required.',
        code: 'invalid_device_code',
        requestId: getRequestId(req),
      });
    }
    try {
      const result = await store.pollCliDeviceAuthorization(deviceCode);
      if (result.status === 'expired') {
        return res.status(410).json({
          error: 'Snape CLI authorization expired. Start login again.',
          code: 'expired_device_code',
          requestId: getRequestId(req),
        });
      }
      if (result.status === 'pending') {
        return res.json({ status: 'authorization_pending' });
      }
      return res.json({ status: 'authorized', token: result.token });
    } catch (err) {
      return sendErr(res, req, err, 'Unable to check Snape CLI authorization.');
    }
  });

  app.post('/api/auth/google', applyRateLimits(false), jsonSmall, async (req, res) => {
    if (!isPlainObject(req.body)) {
      return res.status(400).json({ error: 'Invalid request body.', code: 'invalid_request', requestId: getRequestId(req) });
    }
    const credential =
      typeof req.body.credential === 'string' ? req.body.credential.trim() : '';
    if (!credential || credential.length > 16_000) {
      return res.status(400).json({
        error: 'A valid Google sign-in credential is required.',
        code: 'invalid_google_credential',
        requestId: getRequestId(req),
      });
    }
    if (!googleClientId) {
      return res.status(503).json({
        error: 'Google sign-in is not configured on the server.',
        code: 'google_sign_in_unconfigured',
        requestId: getRequestId(req),
      });
    }

    try {
      const identity = await verifyGoogleIdentityToken(credential, googleClientId);
      return res.json(await store.signInWithGoogle(identity));
    } catch (err) {
      return sendErr(res, req, err, 'Unable to sign in with Google.');
    }
  });

  app.post('/api/auth/logout', applyRateLimits(false), async (req, res) => {
    const token = extractBearerToken(req.headers.authorization);
    try {
      if (token) {
        await store.logoutToken(token);
      }
      return res.json({ ok: true });
    } catch (err) {
      return sendErr(res, req, err, 'Unable to sign out.');
    }
  });

  app.get('/api/auth/me', requireAuth, async (req, res) => {
    const authUser = (req as RequestWithSecurity).authUser!;
    try {
      const data = await store.getUserWithSettings(authUser.uid);
      if (!data) {
        return res.status(404).json({ error: 'Account not found.', code: 'not_found', requestId: getRequestId(req) });
      }
      return res.json(data);
    } catch (err) {
      return sendErr(res, req, err, 'Unable to load account profile.');
    }
  });

  app.patch('/api/auth/settings', requireAuth, applyRateLimits(false), jsonSmall, async (req, res) => {
    if (!isPlainObject(req.body)) {
      return res.status(400).json({ error: 'Invalid request body.', code: 'invalid_request', requestId: getRequestId(req) });
    }
    const authUser = (req as RequestWithSecurity).authUser!;
    const patch: UserSettingsPatch = {};

    if (typeof req.body.username === 'string') {
      patch.username = req.body.username.trim().slice(0, 40);
    }
    if (typeof req.body.customPhotoURL === 'string') {
      const customPhotoURL = req.body.customPhotoURL.trim();
      if (customPhotoURL && !/^\/api\/media\/[a-f0-9]{24}$/i.test(customPhotoURL)) {
        return res.status(400).json({
          error: 'Profile pictures must use an uploaded Lore Weaver media image.',
          code: 'invalid_profile_picture',
          requestId: getRequestId(req),
        });
      }
      patch.customPhotoURL = customPhotoURL;
    }
    if (typeof req.body.preferredModel === 'string' && req.body.preferredModel.trim()) {
      patch.preferredModel = req.body.preferredModel.trim().slice(0, 100);
    }
    if (
      typeof req.body.thinkingLevel === 'string' &&
      VALID_THINKING.has(req.body.thinkingLevel as ModelThinkingLevel)
    ) {
      patch.thinkingLevel = req.body.thinkingLevel as ModelThinkingLevel;
    }
    if (
      typeof req.body.preferredVoice === 'string' &&
      VALID_VOICES.has(req.body.preferredVoice as TtsVoiceName)
    ) {
      patch.preferredVoice = req.body.preferredVoice as TtsVoiceName;
    }
    if (typeof req.body.autoPlayNarration === 'boolean') {
      patch.autoPlayNarration = req.body.autoPlayNarration;
    }
    if (Array.isArray(req.body.allowedModels)) {
      patch.allowedModels = req.body.allowedModels
        .filter((m): m is string => typeof m === 'string' && m.trim().length > 0)
        .map((m) => m.trim().slice(0, 100))
        .slice(0, 20);
    }
    if (typeof req.body.activeStoryId === 'string') {
      patch.activeStoryId = req.body.activeStoryId.trim().slice(0, 128);
    }

    try {
      const settings = await store.updateUserSettings(authUser.uid, patch);
      return res.json({ settings });
    } catch (err) {
      return sendErr(res, req, err, 'Unable to update settings.');
    }
  });

  app.get('/api/auth/skills', requireAuth, async (req, res) => {
    const uid = (req as RequestWithSecurity).authUser!.uid;
    try {
      const [systemSkills, personalSkills] = await Promise.all([
        store.getSystemSkills(),
        store.getPersonalSkills(uid),
      ]);
      return res.json({ systemSkills, personalSkills });
    } catch (err) {
      return sendErr(res, req, err, 'Unable to load AI skills.');
    }
  });

  app.put('/api/auth/skills', requireAuth, applyRateLimits(false), jsonSmall, async (req, res) => {
    if (!isPlainObject(req.body)) {
      return res.status(400).json({ error: 'Invalid request body.', code: 'invalid_request', requestId: getRequestId(req) });
    }
    const skills = validateAiSkills(req.body.skills);
    if (!skills) {
      return res.status(400).json({
        error: 'Skills must contain up to 12 entries with unique valid IDs, names up to 80 characters, and instructions up to 2,000 characters.',
        code: 'invalid_skills',
        requestId: getRequestId(req),
      });
    }

    try {
      const personalSkills = await store.setPersonalSkills(
        (req as RequestWithSecurity).authUser!.uid,
        skills,
      );
      return res.json({ personalSkills });
    } catch (err) {
      return sendErr(res, req, err, 'Unable to save personal AI skills.');
    }
  });

  // --- Private User Stories ---

  app.get('/api/stories', requireAuth, async (req, res) => {
    const authUser = (req as RequestWithSecurity).authUser!;
    try {
      const stories = await store.listStories(authUser.uid);
      return res.json({ stories });
    } catch (err) {
      return sendErr(res, req, err, 'Unable to load stories.');
    }
  });

  app.put('/api/stories/:storyId', requireAuth, applyRateLimits(false), jsonSnapshot, async (req, res) => {
    const storyId = String(req.params.storyId || '').trim();
    if (!VALID_ID_RE.test(storyId)) {
      return res.status(400).json({ error: 'Invalid story ID.', code: 'invalid_id', requestId: getRequestId(req) });
    }
    if (!isPlainObject(req.body) || !isPlainObject(req.body.story)) {
      return res.status(400).json({ error: 'Story payload is required.', code: 'invalid_request', requestId: getRequestId(req) });
    }
    const authUser = (req as RequestWithSecurity).authUser!;
    const rawStory = req.body.story as unknown as StoryProject;
    if (!Array.isArray(rawStory.turns) || !Array.isArray(rawStory.characters) || !Array.isArray(rawStory.crossIndex)) {
      return res.status(400).json({ error: 'Story turns, characters, and crossIndex must be arrays.', code: 'invalid_request', requestId: getRequestId(req) });
    }
    try {
      const saved = await store.upsertStory(authUser.uid, { ...rawStory, id: storyId });
      return res.json({ story: saved });
    } catch (err) {
      return sendErr(res, req, err, 'Unable to save story.');
    }
  });

  app.delete('/api/stories/:storyId', requireAuth, applyRateLimits(false), async (req, res) => {
    const storyId = String(req.params.storyId || '').trim();
    if (!VALID_ID_RE.test(storyId)) {
      return res.status(400).json({ error: 'Invalid story ID.', code: 'invalid_id', requestId: getRequestId(req) });
    }
    const authUser = (req as RequestWithSecurity).authUser!;
    try {
      await store.deleteStory(authUser.uid, storyId);
      return res.json({ ok: true });
    } catch (err) {
      return sendErr(res, req, err, 'Unable to delete story.');
    }
  });

  // --- Shared Works ---

  app.get('/api/shares', requireAuth, async (req, res) => {
    const authUser = (req as RequestWithSecurity).authUser!;
    const sourceStoryId = typeof req.query.sourceStoryId === 'string' ? req.query.sourceStoryId.trim() : '';
    const scope = typeof req.query.scope === 'string' ? (req.query.scope as ShareScope) : 'story';
    const targetId = typeof req.query.targetId === 'string' ? req.query.targetId.trim() : '';
    if (!sourceStoryId || !VALID_SCOPES.has(scope)) {
      return res.status(400).json({ error: 'sourceStoryId and valid scope are required.', code: 'invalid_request', requestId: getRequestId(req) });
    }
    try {
      const share = await store.findExistingShare(authUser.uid, sourceStoryId, scope, targetId);
      return res.json({ share });
    } catch (err) {
      return sendErr(res, req, err, 'Unable to look up share link.');
    }
  });

  app.post('/api/shares', requireAuth, applyRateLimits(false), jsonSnapshot, async (req, res) => {
    if (!isPlainObject(req.body) || !isPlainObject(req.body.share)) {
      return res.status(400).json({ error: 'Share payload is required.', code: 'invalid_request', requestId: getRequestId(req) });
    }
    const rawShare = req.body.share as unknown as Omit<SharedWork, 'ownerUid' | 'authorName' | 'createdAtMs' | 'updatedAtMs'>;
    if (!VALID_SCOPES.has(rawShare.scope) || !Array.isArray(rawShare.turns)) {
      return res.status(400).json({ error: 'Invalid share scope or turns.', code: 'invalid_request', requestId: getRequestId(req) });
    }
    const authUser = (req as RequestWithSecurity).authUser!;
    try {
      const share = await store.upsertSharedWork(authUser, rawShare);
      return res.json({ share });
    } catch (err) {
      return sendErr(res, req, err, 'Unable to publish share link.');
    }
  });

  app.get('/api/shares/:shareId', async (req, res) => {
    const shareId = String(req.params.shareId || '').trim();
    if (!VALID_ID_RE.test(shareId)) {
      return res.status(400).json({ error: 'Invalid share ID.', code: 'invalid_id', requestId: getRequestId(req) });
    }
    try {
      const share = await store.getSharedWork(shareId);
      if (!share) {
        return res.status(404).json({ error: 'Shared work not found.', code: 'not_found', requestId: getRequestId(req) });
      }
      return res.json({ share });
    } catch (err) {
      return sendErr(res, req, err, 'Unable to load shared work.');
    }
  });

  app.delete('/api/shares/:shareId', requireAuth, applyRateLimits(false), async (req, res) => {
    const shareId = String(req.params.shareId || '').trim();
    if (!VALID_ID_RE.test(shareId)) {
      return res.status(400).json({ error: 'Invalid share ID.', code: 'invalid_id', requestId: getRequestId(req) });
    }
    const authUser = (req as RequestWithSecurity).authUser!;
    try {
      await store.deleteSharedWork(authUser, shareId);
      return res.json({ ok: true });
    } catch (err) {
      return sendErr(res, req, err, 'Unable to revoke share link.');
    }
  });

  // --- Collaborations ---

  app.get('/api/collaborations', requireAuth, async (req, res) => {
    const authUser = (req as RequestWithSecurity).authUser!;
    const sourceStoryId = typeof req.query.sourceStoryId === 'string' ? req.query.sourceStoryId.trim() : '';
    if (!sourceStoryId) {
      return res.status(400).json({ error: 'sourceStoryId is required.', code: 'invalid_request', requestId: getRequestId(req) });
    }
    try {
      const session = await store.findExistingCollaboration(authUser.uid, sourceStoryId);
      return res.json({ session });
    } catch (err) {
      return sendErr(res, req, err, 'Unable to look up collaboration room.');
    }
  });

  app.post('/api/collaborations', requireAuth, applyRateLimits(false), jsonSnapshot, async (req, res) => {
    if (!isPlainObject(req.body) || !isPlainObject(req.body.collab)) {
      return res.status(400).json({ error: 'Collaboration payload is required.', code: 'invalid_request', requestId: getRequestId(req) });
    }
    const authUser = (req as RequestWithSecurity).authUser!;
    const raw = req.body.collab as Record<string, unknown>;
    if (!isPlainObject(raw.project) || typeof raw.sourceStoryId !== 'string') {
      return res.status(400).json({ error: 'sourceStoryId and project are required.', code: 'invalid_request', requestId: getRequestId(req) });
    }
    try {
      const session = await store.upsertCollaboration(authUser, {
        id: typeof raw.id === 'string' ? raw.id : '',
        sourceStoryId: raw.sourceStoryId,
        project: raw.project as unknown as StoryProject,
      });
      return res.json({ session });
    } catch (err) {
      return sendErr(res, req, err, 'Unable to publish collaboration room.');
    }
  });

  app.post('/api/collaborations/:collabId/join', requireAuth, applyRateLimits(false), async (req, res) => {
    const collabId = String(req.params.collabId || '').trim();
    if (!VALID_ID_RE.test(collabId)) {
      return res.status(400).json({ error: 'Invalid collaboration room ID.', code: 'invalid_id', requestId: getRequestId(req) });
    }
    const authUser = (req as RequestWithSecurity).authUser!;
    try {
      const session = await store.joinCollaboration(authUser, collabId);
      if (!session) {
        return res.status(404).json({ error: 'Collaboration room not found.', code: 'not_found', requestId: getRequestId(req) });
      }
      return res.json({ session });
    } catch (err) {
      return sendErr(res, req, err, 'Unable to join collaboration room.');
    }
  });

  app.get('/api/collaborations/:collabId', requireAuth, async (req, res) => {
    const collabId = String(req.params.collabId || '').trim();
    if (!VALID_ID_RE.test(collabId)) {
      return res.status(400).json({ error: 'Invalid collaboration room ID.', code: 'invalid_id', requestId: getRequestId(req) });
    }
    const authUser = (req as RequestWithSecurity).authUser!;
    try {
      const session = await store.getCollaborationForMember(authUser, collabId);
      if (!session) {
        return res.status(404).json({ error: 'Collaboration room not found.', code: 'not_found', requestId: getRequestId(req) });
      }
      return res.json({ session });
    } catch (err) {
      return sendErr(res, req, err, 'Unable to fetch collaboration room.');
    }
  });

  app.put('/api/collaborations/:collabId', requireAuth, applyRateLimits(false), jsonSnapshot, async (req, res) => {
    const collabId = String(req.params.collabId || '').trim();
    if (!VALID_ID_RE.test(collabId)) {
      return res.status(400).json({ error: 'Invalid collaboration room ID.', code: 'invalid_id', requestId: getRequestId(req) });
    }
    if (!isPlainObject(req.body) || !isPlainObject(req.body.project)) {
      return res.status(400).json({ error: 'Project payload is required.', code: 'invalid_request', requestId: getRequestId(req) });
    }
    const authUser = (req as RequestWithSecurity).authUser!;
    try {
      const session = await store.updateCollaborationForMember(
        authUser,
        collabId,
        req.body.project as unknown as StoryProject,
      );
      if (!session) {
        return res.status(404).json({ error: 'Collaboration room not found.', code: 'not_found', requestId: getRequestId(req) });
      }
      return res.json({ session });
    } catch (err) {
      return sendErr(res, req, err, 'Unable to update collaboration room.');
    }
  });

  app.delete('/api/collaborations/:collabId', requireAuth, applyRateLimits(false), async (req, res) => {
    const collabId = String(req.params.collabId || '').trim();
    if (!VALID_ID_RE.test(collabId)) {
      return res.status(400).json({ error: 'Invalid collaboration room ID.', code: 'invalid_id', requestId: getRequestId(req) });
    }
    const authUser = (req as RequestWithSecurity).authUser!;
    try {
      await store.deleteCollaboration(authUser, collabId);
      return res.json({ ok: true });
    } catch (err) {
      return sendErr(res, req, err, 'Unable to revoke collaboration room.');
    }
  });

  // --- Public Stories, Comments, Kudos ---

  app.get('/api/public-stories', async (req, res) => {
    try {
      const stories = await store.listPublicStories();
      return res.json({ stories });
    } catch (err) {
      return sendErr(res, req, err, 'Unable to load public stories.');
    }
  });

  app.get('/api/public-stories/:publicId', async (req, res) => {
    const publicId = String(req.params.publicId || '').trim();
    if (!VALID_ID_RE.test(publicId)) {
      return res.status(400).json({ error: 'Invalid story ID.', code: 'invalid_id', requestId: getRequestId(req) });
    }
    try {
      const story = await store.getPublicStory(publicId);
      if (!story) {
        return res.status(404).json({ error: 'Public story not found.', code: 'not_found', requestId: getRequestId(req) });
      }
      return res.json({ story });
    } catch (err) {
      return sendErr(res, req, err, 'Unable to load public story.');
    }
  });

  app.post(
    '/api/public-stories/:publicId/turns',
    optionalAuth,
    applyRateLimits(false),
    jsonSmall,
    async (req, res) => {
      const publicId = String(req.params.publicId || '').trim();
      if (!VALID_ID_RE.test(publicId)) {
        return res.status(400).json({
          error: 'Invalid story ID.',
          code: 'invalid_id',
          requestId: getRequestId(req),
        });
      }
      const body = isPlainObject(req.body) ? req.body : {};
      const text = typeof body.body === 'string' ? body.body.trim() : '';
      const sceneTitle =
        typeof body.sceneTitle === 'string' ? body.sceneTitle.trim() : '';
      const guestPassword =
        typeof body.password === 'string' ? body.password : undefined;
      if (
        !text ||
        text.length > 5000 ||
        sceneTitle.length > 100 ||
        (body.password !== undefined &&
          (guestPassword === undefined || guestPassword.length > 256))
      ) {
        return res.status(400).json({
          error: 'A turn must contain 1 to 5000 characters; its title may contain up to 100 and guest passwords up to 256.',
          code: 'invalid_request',
          requestId: getRequestId(req),
        });
      }
      try {
        const authUser = (req as RequestWithSecurity).authUser ?? null;
        const story = await store.addCommunityStoryTurn(publicId, authUser, {
          sceneTitle,
          body: text,
          password: guestPassword,
          ipAddress: getClientIp(req),
        });
        if (!story) {
          return res.status(404).json({
            error: 'This story is not open for contributions.',
            code: 'not_found',
            requestId: getRequestId(req),
          });
        }
        return res.status(201).json({ story });
      } catch (err) {
        return sendErr(res, req, err, 'Unable to post a community story turn.');
      }
    },
  );

  app.put('/api/public-stories/:publicId', requireAuth, applyRateLimits(false), jsonSnapshot, async (req, res) => {
    const publicId = String(req.params.publicId || '').trim();
    if (!VALID_ID_RE.test(publicId)) {
      return res.status(400).json({ error: 'Invalid story ID.', code: 'invalid_id', requestId: getRequestId(req) });
    }
    const authUser = (req as RequestWithSecurity).authUser!;
    const raw = isPlainObject(req.body) ? req.body.story : null;
    try {
      const story = await store.syncPublicStory(
        authUser,
        publicId,
        raw === null || raw === undefined
          ? null
          : (raw as Omit<
              PublicStoryWork,
              'id' | 'ownerUid' | 'authorName' | 'kudosCount' | 'commentCount' | 'createdAtMs' | 'updatedAtMs'
            >),
      );
      return res.json({ story });
    } catch (err) {
      return sendErr(res, req, err, 'Unable to update public story listing.');
    }
  });

  app.delete('/api/public-stories/:publicId', requireAuth, applyRateLimits(false), async (req, res) => {
    const publicId = String(req.params.publicId || '').trim();
    if (!VALID_ID_RE.test(publicId)) {
      return res.status(400).json({ error: 'Invalid story ID.', code: 'invalid_id', requestId: getRequestId(req) });
    }
    const authUser = (req as RequestWithSecurity).authUser!;
    try {
      const deleted = await store.deletePublicStory(authUser, publicId);
      return res.json({ ok: true, deleted });
    } catch (err) {
      return sendErr(res, req, err, 'Unable to delete public story listing.');
    }
  });

  app.patch('/api/public-stories/:publicId/settings', requireAuth, applyRateLimits(false), jsonSmall, async (req, res) => {
    const publicId = String(req.params.publicId || '').trim();
    if (!VALID_ID_RE.test(publicId)) {
      return res.status(400).json({ error: 'Invalid story ID.', code: 'invalid_id', requestId: getRequestId(req) });
    }
    if (!isPlainObject(req.body) || typeof req.body.commentModerationEnabled !== 'boolean') {
      return res.status(400).json({ error: 'commentModerationEnabled boolean is required.', code: 'invalid_request', requestId: getRequestId(req) });
    }
    const authUser = (req as RequestWithSecurity).authUser!;
    try {
      const story = await store.updatePublicStorySettings(authUser, publicId, {
        commentModerationEnabled: req.body.commentModerationEnabled,
      });
      if (!story) {
        return res.status(404).json({ error: 'Public story not found.', code: 'not_found', requestId: getRequestId(req) });
      }
      return res.json({ story });
    } catch (err) {
      return sendErr(res, req, err, 'Unable to update story moderation settings.');
    }
  });

  app.get('/api/public-stories/:publicId/members', requireAuth, async (req, res) => {
    const publicId = String(req.params.publicId || '').trim();
    if (!VALID_ID_RE.test(publicId)) {
      return res.status(400).json({ error: 'Invalid story ID.', code: 'invalid_id', requestId: getRequestId(req) });
    }
    const authUser = (req as RequestWithSecurity).authUser!;
    try {
      const members = await store.listStoryMembers(authUser, publicId);
      if (members === null) {
        return res.status(404).json({ error: 'Public story not found.', code: 'not_found', requestId: getRequestId(req) });
      }
      return res.json({ members });
    } catch (err) {
      return sendErr(res, req, err, 'Unable to load story members.');
    }
  });

  app.post('/api/public-stories/:publicId/members', requireAuth, applyRateLimits(false), jsonSmall, async (req, res) => {
    const publicId = String(req.params.publicId || '').trim();
    if (!VALID_ID_RE.test(publicId)) {
      return res.status(400).json({ error: 'Invalid story ID.', code: 'invalid_id', requestId: getRequestId(req) });
    }
    const body = isPlainObject(req.body) ? req.body : {};
    const email = typeof body.email === 'string' ? normalizeEmail(body.email) : '';
    const role = typeof body.role === 'string' ? (body.role as StoryRole) : ('' as StoryRole);
    if (!EMAIL_RE.test(email) || !VALID_STORY_ROLES.has(role)) {
      return res.status(400).json({ error: 'A valid member email and role (author, moderator, or subscriber) are required.', code: 'invalid_request', requestId: getRequestId(req) });
    }
    const authUser = (req as RequestWithSecurity).authUser!;
    try {
      const members = await store.upsertStoryMemberByEmail(authUser, publicId, email, role);
      if (members === null) {
        return res.status(404).json({ error: 'Public story not found.', code: 'not_found', requestId: getRequestId(req) });
      }
      return res.json({ members });
    } catch (err) {
      return sendErr(res, req, err, 'Unable to assign story role.');
    }
  });

  app.delete('/api/public-stories/:publicId/members/:targetUid', requireAuth, applyRateLimits(false), async (req, res) => {
    const publicId = String(req.params.publicId || '').trim();
    const targetUid = String(req.params.targetUid || '').trim();
    if (!VALID_ID_RE.test(publicId) || !VALID_ID_RE.test(targetUid)) {
      return res.status(400).json({ error: 'Invalid ID.', code: 'invalid_id', requestId: getRequestId(req) });
    }
    const authUser = (req as RequestWithSecurity).authUser!;
    try {
      const members = await store.removeStoryMember(authUser, publicId, targetUid);
      if (members === null) {
        return res.status(404).json({ error: 'Public story not found.', code: 'not_found', requestId: getRequestId(req) });
      }
      return res.json({ members });
    } catch (err) {
      return sendErr(res, req, err, 'Unable to remove story member.');
    }
  });

  app.get('/api/public-stories/:publicId/comments', optionalAuth, async (req, res) => {
    const publicId = String(req.params.publicId || '').trim();
    if (!VALID_ID_RE.test(publicId)) {
      return res.status(400).json({ error: 'Invalid story ID.', code: 'invalid_id', requestId: getRequestId(req) });
    }
    const target = parseCommunityTarget(
      publicId,
      req.query.targetType,
      req.query.targetId,
      true,
    );
    if (!target) {
      return res.status(400).json({
        error: 'A valid target type and target ID are required.',
        code: 'invalid_target',
        requestId: getRequestId(req),
      });
    }
    const authUser = (req as RequestWithSecurity).authUser ?? null;
    try {
      if (target.targetType && target.targetId) {
        const story = await store.getPublicStory(publicId);
        if (!story) {
          return res.status(404).json({ error: 'Public story not found.', code: 'not_found', requestId: getRequestId(req) });
        }
        if (!publicTargetExists(story, target.targetType, target.targetId)) {
          return res.status(404).json({ error: 'Story target not found.', code: 'target_not_found', requestId: getRequestId(req) });
        }
      }
      const comments = await store.listStoryComments(
        publicId,
        authUser,
        target.targetType,
        target.targetId,
      );
      return res.json({ comments });
    } catch (err) {
      return sendErr(res, req, err, 'Unable to load comments.');
    }
  });

  app.post('/api/public-stories/:publicId/comments', requireAuth, applyRateLimits(false), jsonSmall, async (req, res) => {
    const publicId = String(req.params.publicId || '').trim();
    if (!VALID_ID_RE.test(publicId)) {
      return res.status(400).json({ error: 'Invalid story ID.', code: 'invalid_id', requestId: getRequestId(req) });
    }
    if (!isPlainObject(req.body) || typeof req.body.body !== 'string' || !req.body.body.trim()) {
      return res.status(400).json({ error: 'Comment text is required.', code: 'invalid_request', requestId: getRequestId(req) });
    }
    const target = parseCommunityTarget(
      publicId,
      req.body.targetType,
      req.body.targetId,
    );
    if (!target?.targetType || !target.targetId) {
      return res.status(400).json({
        error: 'A valid target type and target ID are required.',
        code: 'invalid_target',
        requestId: getRequestId(req),
      });
    }
    const authUser = (req as RequestWithSecurity).authUser!;
    try {
      const story = await store.getPublicStory(publicId);
      if (!story) {
        return res.status(404).json({ error: 'Public story not found.', code: 'not_found', requestId: getRequestId(req) });
      }
      if (!publicTargetExists(story, target.targetType, target.targetId)) {
        return res.status(404).json({ error: 'Story target not found.', code: 'target_not_found', requestId: getRequestId(req) });
      }
      const comment = await store.addStoryComment(authUser, publicId, {
        body: req.body.body,
        targetType: target.targetType,
        targetId: target.targetId,
        targetLabel: typeof req.body.targetLabel === 'string' ? req.body.targetLabel : undefined,
        chapterOrSceneLabel:
          typeof req.body.chapterOrSceneLabel === 'string' ? req.body.chapterOrSceneLabel : undefined,
        parentCommentId:
          typeof req.body.parentCommentId === 'string' ? req.body.parentCommentId : undefined,
      });
      if (!comment) {
        return res.status(404).json({ error: 'Public story not found.', code: 'not_found', requestId: getRequestId(req) });
      }
      return res.status(201).json({ comment });
    } catch (err) {
      return sendErr(res, req, err, 'Unable to post comment.');
    }
  });

  app.patch('/api/public-stories/:publicId/comments/:commentId/moderation', requireAuth, applyRateLimits(false), jsonSmall, async (req, res) => {
    const publicId = String(req.params.publicId || '').trim();
    const commentId = String(req.params.commentId || '').trim();
    if (!VALID_ID_RE.test(publicId) || !VALID_ID_RE.test(commentId)) {
      return res.status(400).json({ error: 'Invalid ID.', code: 'invalid_id', requestId: getRequestId(req) });
    }
    const rawStatus = isPlainObject(req.body) ? req.body.status : undefined;
    if (typeof rawStatus !== 'string' || !VALID_MOD_STATUSES.has(rawStatus as CommentModerationStatus)) {
      return res.status(400).json({ error: 'Status must be "approved", "pending", or "rejected".', code: 'invalid_request', requestId: getRequestId(req) });
    }
    const authUser = (req as RequestWithSecurity).authUser!;
    try {
      const comment = await store.moderateStoryComment(
        authUser,
        publicId,
        commentId,
        rawStatus as CommentModerationStatus,
      );
      if (!comment) {
        return res.status(404).json({ error: 'Comment not found.', code: 'not_found', requestId: getRequestId(req) });
      }
      return res.json({ comment });
    } catch (err) {
      return sendErr(res, req, err, 'Unable to moderate comment.');
    }
  });

  app.delete('/api/public-stories/:publicId/comments/:commentId', requireAuth, applyRateLimits(false), async (req, res) => {
    const publicId = String(req.params.publicId || '').trim();
    const commentId = String(req.params.commentId || '').trim();
    if (!VALID_ID_RE.test(publicId) || !VALID_ID_RE.test(commentId)) {
      return res.status(400).json({ error: 'Invalid ID.', code: 'invalid_id', requestId: getRequestId(req) });
    }
    const authUser = (req as RequestWithSecurity).authUser!;
    try {
      await store.deleteStoryComment(authUser, publicId, commentId);
      return res.json({ ok: true });
    } catch (err) {
      return sendErr(res, req, err, 'Unable to delete comment.');
    }
  });

  app.get('/api/public-stories/:publicId/reactions', optionalAuth, async (req, res) => {
    const publicId = String(req.params.publicId || '').trim();
    if (!VALID_ID_RE.test(publicId)) {
      return res.status(400).json({ error: 'Invalid story ID.', code: 'invalid_id', requestId: getRequestId(req) });
    }
    const target = parseCommunityTarget(
      publicId,
      req.query.targetType,
      req.query.targetId,
    );
    if (!target?.targetType || !target.targetId) {
      return res.status(400).json({ error: 'Invalid target.', code: 'invalid_target', requestId: getRequestId(req) });
    }
    const authUser = (req as RequestWithSecurity).authUser;
    const anonToken = typeof req.query.anonToken === 'string' ? req.query.anonToken.trim() : '';
    const actorId = authUser?.uid
      ? `u-${authUser.uid}`
      : VALID_ID_RE.test(anonToken)
        ? `a-${anonToken}`
        : null;
    try {
      const reactions = await store.getStoryReactions(
        publicId,
        actorId,
        target.targetType,
        target.targetId,
      );
      if (!reactions) {
        return res.status(404).json({ error: 'Public story not found.', code: 'not_found', requestId: getRequestId(req) });
      }
      return res.json(reactions);
    } catch (err) {
      return sendErr(res, req, err, 'Unable to load reactions.');
    }
  });

  app.post('/api/public-stories/:publicId/reactions', optionalAuth, applyRateLimits(false), jsonSmall, async (req, res) => {
    const publicId = String(req.params.publicId || '').trim();
    if (!VALID_ID_RE.test(publicId)) {
      return res.status(400).json({ error: 'Invalid story ID.', code: 'invalid_id', requestId: getRequestId(req) });
    }
    const body = isPlainObject(req.body) ? req.body : {};
    const target = parseCommunityTarget(publicId, body.targetType, body.targetId);
    if (!target?.targetType || !target.targetId) {
      return res.status(400).json({ error: 'Invalid target.', code: 'invalid_target', requestId: getRequestId(req) });
    }
    const reactionKey = body.reactionKey;
    if (!isValidReactionKey(reactionKey)) {
      return res.status(400).json({ error: 'Invalid reaction key.', code: 'invalid_reaction', requestId: getRequestId(req) });
    }
    const authUser = (req as RequestWithSecurity).authUser;
    const anonymous = body.anonymous === true || !authUser;
    const anonToken = typeof body.anonToken === 'string' ? body.anonToken.trim() : '';
    const actorId = anonymous
      ? (VALID_ID_RE.test(anonToken) ? `a-${anonToken}` : '')
      : (authUser?.uid ? `u-${authUser.uid}` : '');

    if (!actorId) {
      return res.status(400).json({ error: 'A valid reaction identifier is required.', code: 'invalid_request', requestId: getRequestId(req) });
    }
    try {
      const reactions = await store.toggleStoryReaction(
        publicId,
        reactionKey,
        actorId,
        anonymous ? null : authUser?.uid ?? null,
        target.targetType,
        target.targetId,
      );
      if (!reactions) {
        return res.status(404).json({ error: 'Public story not found.', code: 'not_found', requestId: getRequestId(req) });
      }
      return res.json(reactions);
    } catch (err) {
      return sendErr(res, req, err, 'Unable to update reaction.');
    }
  });

  app.get('/api/public-stories/:publicId/kudos', optionalAuth, async (req, res) => {
    const publicId = String(req.params.publicId || '').trim();
    if (!VALID_ID_RE.test(publicId)) {
      return res.status(400).json({ error: 'Invalid story ID.', code: 'invalid_id', requestId: getRequestId(req) });
    }
    const target = parseCommunityTarget(
      publicId,
      req.query.targetType,
      req.query.targetId,
    );
    if (!target?.targetType || !target.targetId) {
      return res.status(400).json({ error: 'Invalid target.', code: 'invalid_target', requestId: getRequestId(req) });
    }
    const authUser = (req as RequestWithSecurity).authUser;
    const anonToken = typeof req.query.anonToken === 'string' ? req.query.anonToken.trim() : '';
    const kudoId = authUser?.uid
      ? `u-${authUser.uid}`
      : VALID_ID_RE.test(anonToken)
        ? `a-${anonToken}`
        : '';
    try {
      const summary = await store.getKudosSummary(
        publicId,
        kudoId || null,
        target.targetType,
        target.targetId,
      );
      if (!summary) {
        return res.status(404).json({ error: 'Story target not found.', code: 'target_not_found', requestId: getRequestId(req) });
      }
      return res.json(summary);
    } catch (err) {
      return sendErr(res, req, err, 'Unable to check kudos status.');
    }
  });

  app.post('/api/public-stories/:publicId/kudos', optionalAuth, applyRateLimits(false), jsonSmall, async (req, res) => {
    const publicId = String(req.params.publicId || '').trim();
    if (!VALID_ID_RE.test(publicId)) {
      return res.status(400).json({ error: 'Invalid story ID.', code: 'invalid_id', requestId: getRequestId(req) });
    }
    const authUser = (req as RequestWithSecurity).authUser;
    const body = isPlainObject(req.body) ? req.body : {};
    const target = parseCommunityTarget(publicId, body.targetType, body.targetId);
    if (!target?.targetType || !target.targetId) {
      return res.status(400).json({ error: 'Invalid target.', code: 'invalid_target', requestId: getRequestId(req) });
    }
    const anonymous = body.anonymous === true || !authUser;
    const anonToken = typeof body.anonToken === 'string' ? body.anonToken.trim() : '';
    const kudoId = anonymous
      ? (VALID_ID_RE.test(anonToken) ? `a-${anonToken}` : '')
      : (authUser?.uid ? `u-${authUser.uid}` : '');

    if (!kudoId) {
      return res.status(400).json({ error: 'A valid kudo identifier is required.', code: 'invalid_request', requestId: getRequestId(req) });
    }
    try {
      const kudosCount = await store.giveKudo(
        publicId,
        kudoId,
        anonymous ? null : authUser?.uid ?? null,
        target.targetType,
        target.targetId,
      );
      if (kudosCount === null) {
        return res.status(404).json({ error: 'Public story not found.', code: 'not_found', requestId: getRequestId(req) });
      }
      return res.json({ kudosCount });
    } catch (err) {
      return sendErr(res, req, err, 'Unable to record kudos.');
    }
  });

  // --- Collections & Subscriptions ---

  app.get('/api/collections', requireAuth, async (req, res) => {
    const authUser = (req as RequestWithSecurity).authUser!;
    try {
      const collections = await store.listCollections(authUser.uid);
      return res.json({ collections });
    } catch (err) {
      return sendErr(res, req, err, 'Unable to load collections.');
    }
  });

  app.put('/api/collections/:collectionId', requireAuth, applyRateLimits(false), jsonSmall, async (req, res) => {
    const collectionId = String(req.params.collectionId || '').trim();
    if (!VALID_ID_RE.test(collectionId)) {
      return res.status(400).json({ error: 'Invalid collection ID.', code: 'invalid_id', requestId: getRequestId(req) });
    }
    if (!isPlainObject(req.body) || !isPlainObject(req.body.collection)) {
      return res.status(400).json({ error: 'Collection payload is required.', code: 'invalid_request', requestId: getRequestId(req) });
    }
    const authUser = (req as RequestWithSecurity).authUser!;
    try {
      const saved = await store.upsertCollection(authUser.uid, {
        ...(req.body.collection as unknown as UserCollection),
        id: collectionId,
      });
      return res.json({ collection: saved });
    } catch (err) {
      return sendErr(res, req, err, 'Unable to save collection.');
    }
  });

  app.delete('/api/collections/:collectionId', requireAuth, applyRateLimits(false), async (req, res) => {
    const collectionId = String(req.params.collectionId || '').trim();
    if (!VALID_ID_RE.test(collectionId)) {
      return res.status(400).json({ error: 'Invalid collection ID.', code: 'invalid_id', requestId: getRequestId(req) });
    }
    const authUser = (req as RequestWithSecurity).authUser!;
    try {
      await store.deleteCollection(authUser.uid, collectionId);
      return res.json({ ok: true });
    } catch (err) {
      return sendErr(res, req, err, 'Unable to delete collection.');
    }
  });

  app.get('/api/subscriptions', requireAuth, async (req, res) => {
    const authUser = (req as RequestWithSecurity).authUser!;
    try {
      const subscriptions = await store.listSubscriptions(authUser.uid);
      return res.json({ subscriptions });
    } catch (err) {
      return sendErr(res, req, err, 'Unable to load subscriptions.');
    }
  });

  app.put('/api/subscriptions/:storyId', requireAuth, applyRateLimits(false), jsonSmall, async (req, res) => {
    const storyId = String(req.params.storyId || '').trim();
    if (!VALID_ID_RE.test(storyId)) {
      return res.status(400).json({ error: 'Invalid story ID.', code: 'invalid_id', requestId: getRequestId(req) });
    }
    if (!isPlainObject(req.body) || !isPlainObject(req.body.subscription)) {
      return res.status(400).json({ error: 'Subscription payload is required.', code: 'invalid_request', requestId: getRequestId(req) });
    }
    const authUser = (req as RequestWithSecurity).authUser!;
    try {
      const saved = await store.upsertSubscription(authUser.uid, {
        ...(req.body.subscription as unknown as StorySubscription),
        storyId,
      });
      return res.json({ subscription: saved });
    } catch (err) {
      return sendErr(res, req, err, 'Unable to save subscription.');
    }
  });

  app.delete('/api/subscriptions/:storyId', requireAuth, applyRateLimits(false), async (req, res) => {
    const storyId = String(req.params.storyId || '').trim();
    if (!VALID_ID_RE.test(storyId)) {
      return res.status(400).json({ error: 'Invalid story ID.', code: 'invalid_id', requestId: getRequestId(req) });
    }
    const authUser = (req as RequestWithSecurity).authUser!;
    try {
      await store.deleteSubscription(authUser.uid, storyId);
      return res.json({ ok: true });
    } catch (err) {
      return sendErr(res, req, err, 'Unable to remove subscription.');
    }
  });

  // --- Administrator RBAC Routes ---

  app.get('/api/admin/users', requireAdmin, async (req, res) => {
    try {
      const users = await store.listAllUsers();
      return res.json({ users });
    } catch (err) {
      return sendErr(res, req, err, 'Unable to load user directory.');
    }
  });

  app.get('/api/admin/skills', requireAdmin, async (req, res) => {
    try {
      return res.json({ skills: await store.getSystemSkills() });
    } catch (err) {
      return sendErr(res, req, err, 'Unable to load system AI skills.');
    }
  });

  app.put('/api/admin/skills', requireAdmin, applyRateLimits(false), jsonSmall, async (req, res) => {
    if (!isPlainObject(req.body)) {
      return res.status(400).json({ error: 'Invalid request body.', code: 'invalid_request', requestId: getRequestId(req) });
    }
    const skills = validateAiSkills(req.body.skills);
    if (!skills) {
      return res.status(400).json({
        error: 'Skills must contain up to 12 entries with unique valid IDs, names up to 80 characters, and instructions up to 2,000 characters.',
        code: 'invalid_skills',
        requestId: getRequestId(req),
      });
    }

    try {
      return res.json({ skills: await store.setSystemSkills(skills) });
    } catch (err) {
      return sendErr(res, req, err, 'Unable to save system AI skills.');
    }
  });

  app.patch('/api/admin/users/:uid/role', requireAdmin, applyRateLimits(false), jsonSmall, async (req, res) => {
    const targetUid = String(req.params.uid || '').trim();
    if (!VALID_ID_RE.test(targetUid)) {
      return res.status(400).json({ error: 'Invalid user ID.', code: 'invalid_id', requestId: getRequestId(req) });
    }
    const rawRole = isPlainObject(req.body) ? req.body.role : undefined;
    if (rawRole !== 'admin' && rawRole !== 'user') {
      return res.status(400).json({ error: 'Role must be "user" or "admin".', code: 'invalid_role', requestId: getRequestId(req) });
    }
    const authUser = (req as RequestWithSecurity).authUser!;
    try {
      const user = await store.updateUserRole(authUser, targetUid, rawRole as UserRole);
      return res.json({ user });
    } catch (err) {
      return sendErr(res, req, err, 'Unable to update user role.');
    }
  });

  app.get('/api/admin/stories', requireAdmin, async (req, res) => {
    try {
      const stories = await store.listAllStories();
      return res.json({ stories });
    } catch (err) {
      return sendErr(res, req, err, 'Unable to load stories.');
    }
  });

  app.get('/api/admin/stories/:ownerUid/:storyId', requireAdmin, async (req, res) => {
    const ownerUid = String(req.params.ownerUid || '').trim();
    const storyId = String(req.params.storyId || '').trim();
    if (!VALID_ID_RE.test(ownerUid) || !VALID_ID_RE.test(storyId)) {
      return res.status(400).json({ error: 'Invalid owner or story ID.', code: 'invalid_id', requestId: getRequestId(req) });
    }
    try {
      const result = await store.getAnyStory(ownerUid, storyId);
      if (!result) {
        return res.status(404).json({ error: 'Story not found.', code: 'not_found', requestId: getRequestId(req) });
      }
      return res.json(result);
    } catch (err) {
      return sendErr(res, req, err, 'Unable to load story.');
    }
  });

  app.put('/api/admin/stories/:ownerUid/:storyId', requireAdmin, applyRateLimits(false), jsonSnapshot, async (req, res) => {
    const ownerUid = String(req.params.ownerUid || '').trim();
    const storyId = String(req.params.storyId || '').trim();
    if (!VALID_ID_RE.test(ownerUid) || !VALID_ID_RE.test(storyId)) {
      return res.status(400).json({ error: 'Invalid owner or story ID.', code: 'invalid_id', requestId: getRequestId(req) });
    }
    if (!isPlainObject(req.body) || !isPlainObject(req.body.story)) {
      return res.status(400).json({ error: 'Story payload is required.', code: 'invalid_request', requestId: getRequestId(req) });
    }
    const rawStory = req.body.story as unknown as StoryProject;
    if (!Array.isArray(rawStory.turns) || !Array.isArray(rawStory.characters) || !Array.isArray(rawStory.crossIndex)) {
      return res.status(400).json({ error: 'Story turns, characters, and crossIndex must be arrays.', code: 'invalid_request', requestId: getRequestId(req) });
    }
    try {
      const saved = await store.upsertAnyStory(ownerUid, { ...rawStory, id: storyId });
      return res.json({ story: saved });
    } catch (err) {
      return sendErr(res, req, err, 'Unable to save story.');
    }
  });

  app.delete('/api/admin/stories/:ownerUid/:storyId', requireAdmin, applyRateLimits(false), async (req, res) => {
    const ownerUid = String(req.params.ownerUid || '').trim();
    const storyId = String(req.params.storyId || '').trim();
    if (!VALID_ID_RE.test(ownerUid) || !VALID_ID_RE.test(storyId)) {
      return res.status(400).json({ error: 'Invalid owner or story ID.', code: 'invalid_id', requestId: getRequestId(req) });
    }
    try {
      const deleted = await store.deleteAnyStory(ownerUid, storyId);
      return res.json({ ok: true, deleted });
    } catch (err) {
      return sendErr(res, req, err, 'Unable to delete story.');
    }
  });

  // --- GridFS Binary Media Storage ---

  app.get('/api/media', requireAuth, async (req, res) => {
    const authUser = (req as RequestWithSecurity).authUser!;
    try {
      const media = await store.listMediaForUser(authUser.uid);
      return res.json({ media });
    } catch (err) {
      return sendErr(res, req, err, 'Unable to load media files.');
    }
  });

  app.post('/api/media', requireAuth, applyRateLimits(false), jsonBinary, async (req, res) => {
    if (!isPlainObject(req.body)) {
      return res.status(400).json({
        error: 'Invalid request body.',
        code: 'invalid_request',
        requestId: getRequestId(req),
      });
    }
    const parsed = parseAndValidateImagePayload({
      dataUrl: req.body.dataUrl,
      base64: req.body.base64,
      filename: req.body.filename,
    });
    if (!parsed.ok) {
      return res.status(parsed.status).json({
        error: parsed.error,
        code: parsed.status === 413 ? 'payload_too_large' : 'invalid_media',
        requestId: getRequestId(req),
      });
    }

    const rawKind = req.body.kind;
    const kind: MediaKind =
      rawKind === 'illustration' || rawKind === 'cover' || rawKind === 'upload'
        ? rawKind
        : 'upload';
    const storyId =
      typeof req.body.storyId === 'string' && VALID_ID_RE.test(req.body.storyId.trim())
        ? req.body.storyId.trim()
        : undefined;
    const authUser = (req as RequestWithSecurity).authUser!;

    try {
      const media = await store.uploadMedia({
        buffer: parsed.buffer,
        mimeType: parsed.mimeType,
        filename: parsed.filename,
        ownerUid: authUser.uid,
        storyId,
        kind,
      });
      return res.status(201).json({ media });
    } catch (err) {
      return sendErr(res, req, err, 'Unable to store image in GridFS.');
    }
  });

  app.get('/api/media/:mediaId', async (req, res) => {
    const mediaId = String(req.params.mediaId || '').trim();
    if (!MEDIA_ID_RE.test(mediaId)) {
      return res.status(400).json({
        error: 'Invalid media ID.',
        code: 'invalid_id',
        requestId: getRequestId(req),
      });
    }
    try {
      const found = await store.getMedia(mediaId);
      if (!found) {
        return res.status(404).json({
          error: 'Media file not found.',
          code: 'not_found',
          requestId: getRequestId(req),
        });
      }

      const { meta, stream } = found;
      const etag = `"${meta.sha256}"`;
      res.setHeader('Content-Type', meta.mimeType);
      res.setHeader('Content-Length', String(meta.sizeBytes));
      res.setHeader('ETag', etag);
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
      res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');

      const ifNoneMatch = req.headers['if-none-match'];
      if (typeof ifNoneMatch === 'string' && ifNoneMatch.trim() === etag) {
        stream.destroy();
        return res.status(304).end();
      }

      res.on('close', () => {
        if (!res.writableEnded) {
          stream.destroy();
        }
      });

      stream.on('error', (err) => {
        if (!res.headersSent) {
          sendErr(res, req, err, 'Unable to stream media file.');
        } else {
          res.destroy();
        }
      });

      stream.pipe(res);
      return;
    } catch (err) {
      return sendErr(res, req, err, 'Unable to load media file.');
    }
  });

  app.delete('/api/media/:mediaId', requireAuth, applyRateLimits(false), async (req, res) => {
    const mediaId = String(req.params.mediaId || '').trim();
    if (!MEDIA_ID_RE.test(mediaId)) {
      return res.status(400).json({
        error: 'Invalid media ID.',
        code: 'invalid_id',
        requestId: getRequestId(req),
      });
    }
    const authUser = (req as RequestWithSecurity).authUser!;
    try {
      const deleted = await store.deleteMedia(authUser, mediaId);
      if (!deleted) {
        return res.status(404).json({
          error: 'Media file not found.',
          code: 'not_found',
          requestId: getRequestId(req),
        });
      }
      return res.json({ ok: true, deleted: true });
    } catch (err) {
      return sendErr(res, req, err, 'Unable to delete media file.');
    }
  });
}
