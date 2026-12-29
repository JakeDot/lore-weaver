import express from 'express';
import type {
  CommentTargetType,
  ModelThinkingLevel,
  PublicStoryWork,
  SharedWork,
  ShareScope,
  StoryProject,
  StorySubscription,
  TtsVoiceName,
  UserCollection,
} from '../src/types/story.ts';
import { EMAIL_RE, extractBearerToken, VALID_ID_RE } from './auth.ts';
import type { VerifiedUser } from './auth.ts';
import type { DataStore, UserSettingsPatch } from './mongoStore.ts';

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

export function registerDatabaseRoutes(
  app: express.Express,
  deps: {
    store: DataStore;
    jsonSmall: express.RequestHandler;
    jsonSnapshot: express.RequestHandler;
    optionalAuth: express.RequestHandler;
    requireAuth: express.RequestHandler;
    applyRateLimits: (heavy: boolean) => express.RequestHandler;
  },
) {
  const { store, jsonSmall, jsonSnapshot, optionalAuth, requireAuth, applyRateLimits } = deps;

  // --- Auth & User Settings ---

  app.post('/api/auth/register', applyRateLimits(false), jsonSmall, async (req, res) => {
    if (!isPlainObject(req.body)) {
      return res.status(400).json({ error: 'Invalid request body.', code: 'invalid_request', requestId: getRequestId(req) });
    }
    const email = typeof req.body.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const password = typeof req.body.password === 'string' ? req.body.password : '';
    const username = typeof req.body.username === 'string' ? req.body.username.trim().slice(0, 40) : undefined;
    const displayName = typeof req.body.displayName === 'string' ? req.body.displayName.trim().slice(0, 120) : undefined;

    if (!EMAIL_RE.test(email) || email.length > 254) {
      return res.status(400).json({ error: 'Please enter a valid email address.', code: 'invalid_email', requestId: getRequestId(req) });
    }
    if (password.length < 8 || password.length > 200) {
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
    const email = typeof req.body.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const password = typeof req.body.password === 'string' ? req.body.password : '';
    if (!EMAIL_RE.test(email) || !password) {
      return res.status(400).json({ error: 'Email and password are required.', code: 'invalid_request', requestId: getRequestId(req) });
    }

    try {
      const result = await store.loginUser({ email, password });
      return res.json(result);
    } catch (err) {
      return sendErr(res, req, err, 'Unable to sign in.');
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
      await store.deleteSharedWork(authUser.uid, shareId);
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
      const session = await store.getCollaborationForMember(authUser.uid, collabId);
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
      await store.deleteCollaboration(authUser.uid, collabId);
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

  app.get('/api/public-stories/:publicId/comments', async (req, res) => {
    const publicId = String(req.params.publicId || '').trim();
    if (!VALID_ID_RE.test(publicId)) {
      return res.status(400).json({ error: 'Invalid story ID.', code: 'invalid_id', requestId: getRequestId(req) });
    }
    try {
      const comments = await store.listStoryComments(publicId);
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
    const authUser = (req as RequestWithSecurity).authUser!;
    const targetType =
      typeof req.body.targetType === 'string' && VALID_COMMENT_TARGETS.has(req.body.targetType as CommentTargetType)
        ? (req.body.targetType as CommentTargetType)
        : undefined;
    try {
      const comment = await store.addStoryComment(authUser, publicId, {
        body: req.body.body,
        targetType,
        targetId: typeof req.body.targetId === 'string' ? req.body.targetId : undefined,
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

  app.get('/api/public-stories/:publicId/kudos', optionalAuth, async (req, res) => {
    const publicId = String(req.params.publicId || '').trim();
    if (!VALID_ID_RE.test(publicId)) {
      return res.status(400).json({ error: 'Invalid story ID.', code: 'invalid_id', requestId: getRequestId(req) });
    }
    const authUser = (req as RequestWithSecurity).authUser;
    const anonToken = typeof req.query.anonToken === 'string' ? req.query.anonToken.trim() : '';
    const kudoId = authUser?.uid || (VALID_ID_RE.test(anonToken) ? anonToken : '');
    if (!kudoId) {
      return res.json({ hasGiven: false });
    }
    try {
      const hasGiven = await store.hasGivenKudo(publicId, kudoId);
      return res.json({ hasGiven });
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
    const anonymous = body.anonymous === true || !authUser;
    const anonToken = typeof body.anonToken === 'string' ? body.anonToken.trim() : '';
    const kudoId = anonymous
      ? (VALID_ID_RE.test(anonToken) ? anonToken : '')
      : (authUser?.uid || '');

    if (!kudoId) {
      return res.status(400).json({ error: 'A valid kudo identifier is required.', code: 'invalid_request', requestId: getRequestId(req) });
    }
    try {
      const kudosCount = await store.giveKudo(publicId, kudoId, anonymous ? null : authUser?.uid ?? null);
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
}
