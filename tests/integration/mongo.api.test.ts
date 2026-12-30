// @vitest-environment node
import crypto from 'crypto';
import http from 'http';
import { AddressInfo } from 'net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApiApp } from '../../server/apiApp';
import { createGuestIdentifier } from '../../server/guestId';
import {
  generateSessionToken,
  getEmailLookupVariants,
  hashPassword,
  hashSessionToken,
  isAdmin,
  makeAuthError,
  normalizeEmail,
  verifyPassword,
} from '../../server/auth';
import type { DataStore, StoredUserSettings } from '../../server/mongoStore';
import type {
  AdminStorySummary,
  AdminUserSummary,
  AiSkill,
  CommentModerationStatus,
  PublicStoryWork,
  StoryComment,
  StoryMember,
  StoryProject,
  StoryRole,
  UserRole,
} from '../../src/types/story';
import {
  isValidReactionKey,
  type StoryReactionKey,
  type StoryReactionSummary,
} from '../../src/utils/reactions';
import { createPlaygroundStory, PLAYGROUND_STORY_ID } from '../../src/utils/playground';
import type { SnapeAgentInput } from '../../server/storyAgent';

function createMemoryDataStore(): DataStore & {
  seedAdmin: (email: string, password: string) => Promise<{ uid: string; email: string }>;
} {
  const users = new Map<
    string,
    {
      uid: string;
      email: string;
      displayName: string;
      username?: string;
      photoURL?: string;
      role: UserRole;
      passwordHash?: string;
      googleSubject?: string;
      createdAtMs: number;
      settings: StoredUserSettings;
      personalSkills?: AiSkill[];
    }
  >();
  const usersByEmail = new Map<string, string>();
  const sessions = new Map<string, string>();
  const cliDevices = new Map<
    string,
    { userCode: string; uid?: string; expiresAtMs: number }
  >();
  const stories = new Map<string, Map<string, StoryProject>>();
  const publicStories = new Map<string, PublicStoryWork>([
    [PLAYGROUND_STORY_ID, createPlaygroundStory()],
  ]);
  const comments = new Map<string, StoryComment[]>();
  const kudos = new Set<string>();
  const reactions = new Map<string, Set<string>>();
  let systemSkills: AiSkill[] = [];

  const sanitizePublicMembers = (members?: StoryMember[]): StoryMember[] =>
    (members ?? []).map((m) => ({
      uid: m.uid,
      displayName: m.displayName,
      role: m.role,
      addedAtMs: m.addedAtMs,
    }));

  const sanitizePublicWork = (work: PublicStoryWork): PublicStoryWork => ({
    ...work,
    storyMembers: sanitizePublicMembers(work.storyMembers),
  });

  const getMemberRole = (story: PublicStoryWork | undefined, uid?: string | null): StoryRole | null => {
    if (!story || !uid) return null;
    return story.storyMembers?.find((m) => m.uid === uid)?.role ?? null;
  };

  const canManageSettings = (story: PublicStoryWork, uid: string, role: UserRole) =>
    role === 'admin' || story.ownerUid === uid || getMemberRole(story, uid) === 'author';

  const canModerate = (story: PublicStoryWork, uid: string, role: UserRole) =>
    canManageSettings(story, uid, role) || getMemberRole(story, uid) === 'moderator';

  const recalcCommentCount = (story: PublicStoryWork) => {
    const list = comments.get(story.id) ?? [];
    story.commentCount = list.filter(
      (c) => c.moderationStatus !== 'pending' && c.moderationStatus !== 'rejected',
    ).length;
  };

  const buildReactionSummary = (
    publicId: string,
    actorId: string | null,
    targetType: 'story' | 'chapter' | 'scene' = 'story',
    targetId = publicId,
  ): StoryReactionSummary => {
    const counts: Partial<Record<StoryReactionKey, number>> = {};
    const myReactions: StoryReactionKey[] = [];
    const prefix = `${publicId}:${targetType}:${targetId}:`;
    for (const [k, actors] of reactions.entries()) {
      if (!k.startsWith(prefix)) continue;
      const reactionKey = k.slice(prefix.length);
      if (!isValidReactionKey(reactionKey)) continue;
      if (actors.size > 0) counts[reactionKey] = actors.size;
      if (actorId && actors.has(actorId)) myReactions.push(reactionKey);
    }
    return {
      counts,
      myReactions,
      megaKudosCount: counts.mega_kudos ?? 0,
    };
  };

  const publicTargetExists = (
    story: PublicStoryWork,
    targetType: 'story' | 'chapter' | 'scene',
    targetId: string,
  ) =>
    targetType === 'story'
      ? targetId === story.id
      : targetType === 'chapter'
        ? story.chapters.some((chapter) => chapter.id === targetId)
        : story.turns.some((turn) => turn.id === targetId);

  const notImpl = async () => {
    throw new Error('Not implemented in memory test store');
  };

  return {
    isConfigured: () => true,
    async seedAdmin(email, password) {
      const normalized = normalizeEmail(email);
      const uid = `u-admin-${users.size + 1}`;
      const settings: StoredUserSettings = {
        uid,
        email: normalized,
        displayName: 'Admin',
        username: 'Admin',
        role: 'admin',
        preferredModel: 'gemini-4-hydrogen',
        thinkingLevel: 'HIGH',
        preferredVoice: 'Charon',
        autoPlayNarration: false,
        allowedModels: [],
      };
      users.set(uid, {
        uid,
        email: normalized,
        displayName: 'Admin',
        username: 'Admin',
        role: 'admin',
        passwordHash: hashPassword(password),
        createdAtMs: Date.now(),
        settings,
      });
      usersByEmail.set(normalized, uid);
      return { uid, email: normalized };
    },
    async registerUser({ email, password, displayName, username }) {
      const normalized = normalizeEmail(email);
      if (getEmailLookupVariants(normalized).some((v) => usersByEmail.has(v))) {
        throw makeAuthError('An account with this email already exists.', 409, 'email_exists');
      }
      const uid = `u-${users.size + 1}`;
      const chosenName = (displayName || username || normalized.split('@')[0] || 'Author').trim();
      const settings: StoredUserSettings = {
        uid,
        email: normalized,
        displayName: chosenName,
        username: username?.trim() || undefined,
        role: 'user',
        preferredModel: 'gemini-4-hydrogen',
        thinkingLevel: 'HIGH',
        preferredVoice: 'Charon',
        autoPlayNarration: false,
        allowedModels: [],
      };
      users.set(uid, {
        uid,
        email: normalized,
        displayName: chosenName,
        username: settings.username,
        role: 'user',
        passwordHash: hashPassword(password),
        createdAtMs: Date.now(),
        settings,
      });
      usersByEmail.set(normalized, uid);
      const token = generateSessionToken();
      sessions.set(hashSessionToken(token), uid);
      return {
        token,
        user: {
          uid,
          email: normalized,
          displayName: chosenName,
          username: settings.username,
          role: 'user',
          emailVerified: true,
        },
        settings,
      };
    },
    async signInWithGoogle(identity) {
      const normalized = normalizeEmail(identity.email);
      const matchedKey = getEmailLookupVariants(normalized).find((v) => usersByEmail.has(v));
      let uid = matchedKey ? usersByEmail.get(matchedKey) : undefined;
      let record = uid ? users.get(uid) : undefined;
      if (record?.googleSubject && record.googleSubject !== identity.subject) {
        throw makeAuthError('Google account conflict', 409, 'google_account_conflict');
      }
      if (!record) {
        const newUid = `u-${users.size + 1}`;
        uid = newUid;
        const displayName = identity.displayName || normalized.split('@')[0] || 'Author';
        const settings: StoredUserSettings = {
          uid: newUid,
          email: normalized,
          displayName,
          photoURL: identity.photoURL,
          role: 'user',
          preferredModel: 'gemini-4-hydrogen',
          thinkingLevel: 'HIGH',
          preferredVoice: 'Charon',
          autoPlayNarration: false,
          allowedModels: [],
        };
        record = {
          uid: newUid,
          email: normalized,
          displayName,
          photoURL: identity.photoURL,
          role: 'user',
          googleSubject: identity.subject,
          createdAtMs: Date.now(),
          settings,
        };
        users.set(newUid, record);
        usersByEmail.set(normalized, newUid);
      } else {
        record.googleSubject = identity.subject;
      }
      if (!record) {
        throw new Error('Google sign-in did not produce a user record.');
      }
      const token = generateSessionToken();
      sessions.set(hashSessionToken(token), record.uid);
      return {
        token,
        user: {
          uid: record.uid,
          email: record.email,
          displayName: record.displayName,
          username: record.username,
          photoURL: record.photoURL,
          role: record.role,
          emailVerified: true,
        },
        settings: record.settings,
      };
    },
    async createCliDeviceAuthorization() {
      const deviceCode = generateSessionToken();
      const code = crypto.randomBytes(4).toString('hex').toUpperCase();
      const userCode = `${code.slice(0, 4)}-${code.slice(4)}`;
      const expiresAtMs = Date.now() + 10 * 60 * 1000;
      cliDevices.set(deviceCode, { userCode, expiresAtMs });
      return { deviceCode, userCode, expiresAtMs };
    },
    async authorizeCliDevice(userCode, user) {
      const normalized = userCode.toUpperCase().replace(/[^A-Z0-9]/g, '');
      const found = Array.from(cliDevices.entries()).find(
        ([, device]) =>
          device.userCode.replace('-', '') === normalized &&
          device.expiresAtMs > Date.now() &&
          !device.uid,
      );
      if (!found) return false;
      found[1].uid = user.uid;
      return true;
    },
    async pollCliDeviceAuthorization(deviceCode) {
      const device = cliDevices.get(deviceCode);
      if (!device || device.expiresAtMs <= Date.now()) {
        cliDevices.delete(deviceCode);
        return { status: 'expired' };
      }
      if (!device.uid) return { status: 'pending' };
      cliDevices.delete(deviceCode);
      const token = generateSessionToken();
      sessions.set(hashSessionToken(token), device.uid);
      return { status: 'authorized', token };
    },
    async loginUser({ email, password }) {
      const normalized = normalizeEmail(email);
      const matchedKey = getEmailLookupVariants(normalized).find((v) => usersByEmail.has(v));
      const uid = matchedKey ? usersByEmail.get(matchedKey) : undefined;
      const record = uid ? users.get(uid) : undefined;
      if (!record || !record.passwordHash || !verifyPassword(password, record.passwordHash)) {
        throw makeAuthError('Invalid email or password.', 401, 'invalid_credentials');
      }
      const token = generateSessionToken();
      sessions.set(hashSessionToken(token), record.uid);
      return {
        token,
        user: {
          uid: record.uid,
          email: record.email,
          displayName: record.displayName,
          username: record.username,
          role: record.role,
          emailVerified: true,
        },
        settings: record.settings,
      };
    },
    async logoutToken(token) {
      sessions.delete(hashSessionToken(token));
    },
    async verifySessionToken(token) {
      const uid = sessions.get(hashSessionToken(token));
      const record = uid ? users.get(uid) : undefined;
      if (!record) {
        throw makeAuthError('Invalid or expired session.', 401, 'invalid_token');
      }
      return {
        uid: record.uid,
        email: record.email,
        displayName: record.displayName,
        username: record.username,
        role: record.role,
        emailVerified: true,
      };
    },
    async getUserWithSettings(uid) {
      const record = users.get(uid);
      if (!record) return null;
      return {
        user: {
          uid: record.uid,
          email: record.email,
          displayName: record.displayName,
          username: record.username,
          role: record.role,
          emailVerified: true,
        },
        settings: record.settings,
      };
    },
    async updateUserSettings(uid, patch) {
      const record = users.get(uid);
      if (!record) throw makeAuthError('Not found', 404, 'not_found');
      record.settings = { ...record.settings, ...patch, role: record.role };
      if (patch.username !== undefined) record.username = patch.username;
      return record.settings;
    },
    async getPersonalSkills(uid) {
      const record = users.get(uid);
      if (!record) throw makeAuthError('Not found', 404, 'not_found');
      return record.personalSkills ?? [];
    },
    async setPersonalSkills(uid, skills) {
      const record = users.get(uid);
      if (!record) throw makeAuthError('Not found', 404, 'not_found');
      record.personalSkills = skills;
      return skills;
    },
    async getSystemSkills() {
      return systemSkills;
    },
    async setSystemSkills(skills) {
      systemSkills = skills;
      return skills;
    },
    async listStories(uid) {
      return Array.from(stories.get(uid)?.values() ?? []);
    },
    async upsertStory(uid, story) {
      let bucket = stories.get(uid);
      if (!bucket) {
        bucket = new Map();
        stories.set(uid, bucket);
      }
      bucket.set(story.id, story);
      return story;
    },
    async deleteStory(uid, storyId) {
      stories.get(uid)?.delete(storyId);
    },
    findExistingShare: async () => null,
    upsertSharedWork: notImpl,
    getSharedWork: async () => null,
    deleteSharedWork: async () => false,
    findExistingCollaboration: async () => null,
    upsertCollaboration: notImpl,
    joinCollaboration: async () => null,
    getCollaborationForMember: async () => null,
    updateCollaborationForMember: async () => null,
    deleteCollaboration: async () => false,
    verifyCollabRoomMembership: async () => null,
    async listPublicStories() {
      return Array.from(publicStories.values())
        .filter((s) => !s.isPrivate)
        .map(sanitizePublicWork);
    },
    async getPublicStory(publicId) {
      const found = publicStories.get(publicId);
      return found ? sanitizePublicWork(found) : null;
    },
    async addCommunityStoryTurn(publicId, user, payload) {
      const story = publicStories.get(publicId);
      const body = payload.body.trim();
      const acceptsTurns =
        (publicId === PLAYGROUND_STORY_ID && story?.isPlayground) ||
        (story?.isPrivate !== true &&
          (story?.isOpen === true || story?.isUniverse === true));
      if (!acceptsTurns || !story || !body) return null;
      if (!user && !story.isPlayground && story.isUniverse !== true) {
        throw makeAuthError(
          'Sign in to contribute turns to Open stories.',
          401,
          'authentication_required',
        );
      }
      const now = Date.now();
      const turnNumber = Math.max(...story.turns.map((turn) => turn.turnNumber)) + 1;
      story.turns.push({
        id: `playturn-${turnNumber}`,
        turnNumber,
        authorName: user
          ? user.username || user.displayName
          : createGuestIdentifier(
              'memory-store-guest-id-secret',
              payload.password,
              payload.ipAddress,
            ),
        sceneTitle: payload.sceneTitle.trim() || 'A New Turn',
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
      });
      story.updatedAtMs = now;
      story.wordCount = story.turns.reduce(
        (total, turn) => total + turn.prose.join(' ').trim().split(/\s+/).filter(Boolean).length,
        0,
      );
      return sanitizePublicWork(story);
    },
    async syncPublicStory(user, publicId, story) {
      if (publicId === PLAYGROUND_STORY_ID) {
        throw makeAuthError('Forbidden.', 403, 'forbidden');
      }
      const existing = publicStories.get(publicId);
      if (existing && existing.ownerUid !== user.uid && !isAdmin(user)) {
        throw makeAuthError('Forbidden.', 403, 'forbidden');
      }
      if (!story) {
        publicStories.delete(publicId);
        return null;
      }
      const saved: PublicStoryWork = {
        ...story,
        id: publicId,
        ownerUid: existing ? existing.ownerUid : user.uid,
        authorName: existing ? existing.authorName : user.username || user.displayName,
        kudosCount: existing?.kudosCount ?? 0,
        megaKudosCount: existing?.megaKudosCount ?? 0,
        reactionCounts: existing?.reactionCounts ?? {},
        commentCount: existing?.commentCount ?? 0,
        commentModerationEnabled: existing?.commentModerationEnabled ?? false,
        storyMembers: existing?.storyMembers ?? [],
        createdAtMs: existing?.createdAtMs ?? Date.now(),
        updatedAtMs: Date.now(),
      };
      publicStories.set(publicId, saved);
      return sanitizePublicWork(saved);
    },
    async deletePublicStory(user, publicId) {
      if (publicId === PLAYGROUND_STORY_ID) return false;
      const existing = publicStories.get(publicId);
      if (!existing) return false;
      if (existing.ownerUid !== user.uid && !isAdmin(user)) {
        throw makeAuthError('Forbidden.', 403, 'forbidden');
      }
      publicStories.delete(publicId);
      comments.delete(publicId);
      for (const k of Array.from(reactions.keys())) {
        if (k.startsWith(`${publicId}:`)) reactions.delete(k);
      }
      return true;
    },
    async updatePublicStorySettings(user, publicId, patch) {
      const existing = publicStories.get(publicId);
      if (!existing) return null;
      if (!canManageSettings(existing, user.uid, user.role)) {
        throw makeAuthError('Forbidden.', 403, 'forbidden');
      }
      if (typeof patch.commentModerationEnabled === 'boolean') {
        existing.commentModerationEnabled = patch.commentModerationEnabled;
      }
      existing.updatedAtMs = Date.now();
      return sanitizePublicWork(existing);
    },
    async listStoryMembers(user, publicId) {
      const existing = publicStories.get(publicId);
      if (!existing) return null;
      const members = existing.storyMembers ?? [];
      return canManageSettings(existing, user.uid, user.role)
        ? members
        : sanitizePublicMembers(members);
    },
    async upsertStoryMemberByEmail(actor, publicId, email, role) {
      const existing = publicStories.get(publicId);
      if (!existing) return null;
      const isPrimaryOwnerOrAdmin = isAdmin(actor) || existing.ownerUid === actor.uid;
      if (!canManageSettings(existing, actor.uid, actor.role)) {
        throw makeAuthError('Forbidden.', 403, 'forbidden');
      }
      if (role === 'author' && !isPrimaryOwnerOrAdmin) {
        throw makeAuthError('Only owner or admin can assign author.', 403, 'forbidden');
      }
      const targetUid = usersByEmail.get(email.trim().toLowerCase());
      const target = targetUid ? users.get(targetUid) : undefined;
      if (!target) {
        throw makeAuthError('User not found.', 404, 'user_not_found');
      }
      const next: StoryMember[] = (existing.storyMembers ?? []).filter(
        (m) => m.uid !== target.uid,
      );
      next.push({
        uid: target.uid,
        displayName: target.username || target.displayName,
        email: target.email,
        role,
        addedAtMs: Date.now(),
      });
      existing.storyMembers = next;
      return next;
    },
    async removeStoryMember(actor, publicId, targetUid) {
      const existing = publicStories.get(publicId);
      if (!existing) return null;
      const isPrimaryOwnerOrAdmin = isAdmin(actor) || existing.ownerUid === actor.uid;
      if (!canManageSettings(existing, actor.uid, actor.role)) {
        throw makeAuthError('Forbidden.', 403, 'forbidden');
      }
      const target = (existing.storyMembers ?? []).find((m) => m.uid === targetUid);
      if (target?.role === 'author' && !isPrimaryOwnerOrAdmin) {
        throw makeAuthError('Only owner or admin can remove author.', 403, 'forbidden');
      }
      const next = (existing.storyMembers ?? []).filter((m) => m.uid !== targetUid);
      existing.storyMembers = next;
      return next;
    },
    async listAllUsers(): Promise<AdminUserSummary[]> {
      return Array.from(users.values()).map((u) => ({
        uid: u.uid,
        email: u.email,
        displayName: u.displayName,
        username: u.username,
        role: u.role,
        createdAtMs: u.createdAtMs,
        storyCount: stories.get(u.uid)?.size ?? 0,
      }));
    },
    async updateUserRole(actor, targetUid, nextRole): Promise<AdminUserSummary> {
      if (!isAdmin(actor)) throw makeAuthError('Forbidden', 403, 'forbidden');
      const target = users.get(targetUid);
      if (!target) throw makeAuthError('Not found', 404, 'not_found');
      if (target.role === 'admin' && nextRole !== 'admin') {
        if (targetUid === actor.uid) {
          throw makeAuthError('Cannot demote self', 400, 'cannot_demote_self');
        }
        const count = Array.from(users.values()).filter((u) => u.role === 'admin').length;
        if (count <= 1) {
          throw makeAuthError('Last admin', 400, 'last_admin');
        }
      }
      target.role = nextRole;
      target.settings.role = nextRole;
      return {
        uid: target.uid,
        email: target.email,
        displayName: target.displayName,
        username: target.username,
        role: target.role,
        createdAtMs: target.createdAtMs,
        storyCount: stories.get(target.uid)?.size ?? 0,
      };
    },
    async listAllStories(): Promise<AdminStorySummary[]> {
      const out: AdminStorySummary[] = [];
      for (const [ownerUid, bucket] of stories.entries()) {
        const owner = users.get(ownerUid);
        for (const s of bucket.values()) {
          out.push({
            ownerUid,
            ownerEmail: owner?.email ?? 'unknown',
            ownerDisplayName: owner?.username || owner?.displayName || 'Unknown',
            storyId: s.id,
            publicStoryId: s.publicStoryId,
            title: s.title,
            universe: s.universe,
            isPrivate: s.isPrivate === true,
            turnCount: s.turns.length,
            chapterCount: s.chapters?.length ?? 0,
            updatedAt: s.updatedAt,
          });
        }
      }
      return out;
    },
    async getAnyStory(ownerUid, storyId) {
      const found = stories.get(ownerUid)?.get(storyId);
      return found ? { ownerUid, story: found } : null;
    },
    async upsertAnyStory(ownerUid, story) {
      let bucket = stories.get(ownerUid);
      if (!bucket) {
        bucket = new Map();
        stories.set(ownerUid, bucket);
      }
      bucket.set(story.id, story);
      return story;
    },
    async deleteAnyStory(ownerUid, storyId) {
      const existing = stories.get(ownerUid)?.get(storyId);
      const removed = stories.get(ownerUid)?.delete(storyId) ?? false;
      if (existing?.publicStoryId) {
        publicStories.delete(existing.publicStoryId);
      }
      return removed;
    },
    async listStoryComments(publicId, viewer, targetType, targetId) {
      const list = comments.get(publicId) ?? [];
      const story = publicStories.get(publicId);
      const scoped = targetType && targetId
        ? list.filter((comment) =>
            targetType === 'story'
              ? !comment.targetType || comment.targetType === 'story'
              : comment.targetType === targetType && comment.targetId === targetId,
          )
        : list;
      if (viewer && story && canModerate(story, viewer.uid, viewer.role)) {
        return scoped;
      }
      return scoped.filter(
        (c) =>
          (c.moderationStatus !== 'pending' && c.moderationStatus !== 'rejected') ||
          (viewer && c.authorUid === viewer.uid && c.moderationStatus === 'pending'),
      );
    },
    async addStoryComment(user, publicId, payload) {
      const story = publicStories.get(publicId);
      if (!story) return null;
      const memberRole = getMemberRole(story, user.uid);
      const authorStoryRole: StoryComment['authorStoryRole'] = isAdmin(user)
        ? 'admin'
        : story.ownerUid === user.uid || memberRole === 'author'
          ? 'author'
          : memberRole === 'moderator'
            ? 'moderator'
            : memberRole === 'subscriber'
              ? 'subscriber'
              : undefined;
      const privileged = isAdmin(user) || canModerate(story, user.uid, user.role);
      const moderationStatus: CommentModerationStatus =
        story.commentModerationEnabled && !privileged ? 'pending' : 'approved';
      const comment: StoryComment = {
        id: `c-${(comments.get(publicId)?.length ?? 0) + 1}`,
        storyId: publicId,
        authorUid: user.uid,
        authorName: user.username || user.displayName,
        authorStoryRole,
        moderationStatus,
        body: payload.body,
        targetType: payload.targetType,
        targetId: payload.targetId,
        targetLabel: payload.targetLabel,
        storyIsPrivate: story.isPrivate,
        createdAtMs: Date.now(),
        updatedAtMs: Date.now(),
      };
      const list = comments.get(publicId) ?? [];
      list.push(comment);
      comments.set(publicId, list);
      recalcCommentCount(story);
      return comment;
    },
    async moderateStoryComment(actor, publicId, commentId, status) {
      const story = publicStories.get(publicId);
      if (!story) return null;
      if (!canModerate(story, actor.uid, actor.role)) {
        throw makeAuthError('Forbidden.', 403, 'forbidden');
      }
      const list = comments.get(publicId) ?? [];
      const target = list.find((c) => c.id === commentId);
      if (!target) return null;
      target.moderationStatus = status;
      target.moderatedByUid = actor.uid;
      target.moderatedByName = actor.username || actor.displayName;
      target.moderatedAtMs = Date.now();
      target.updatedAtMs = Date.now();
      recalcCommentCount(story);
      return target;
    },
    async deleteStoryComment(user, publicId, commentId) {
      const list = comments.get(publicId) ?? [];
      const target = list.find((c) => c.id === commentId);
      if (!target) return false;
      const story = publicStories.get(publicId);
      if (
        target.authorUid !== user.uid &&
        !(story && canModerate(story, user.uid, user.role))
      ) {
        throw makeAuthError('Forbidden.', 403, 'forbidden');
      }
      const next = list.filter((c) => c.id !== commentId);
      comments.set(publicId, next);
      if (story) recalcCommentCount(story);
      return true;
    },
    async getKudosSummary(publicId, kudoId, targetType = 'story', targetId = publicId) {
      const story = publicStories.get(publicId);
      if (!story || !publicTargetExists(story, targetType, targetId)) return null;
      const prefix = `${publicId}:${targetType}:${targetId}:`;
      const kudosCount =
        targetType === 'story'
          ? story.kudosCount
          : Array.from(kudos).filter((key) => key.startsWith(prefix)).length;
      return {
        kudosCount,
        hasGiven: kudoId
          ? kudos.has(`${prefix}${kudoId}`)
          : false,
      };
    },
    async giveKudo(publicId, kudoId, _ownerUid, targetType = 'story', targetId = publicId) {
      const story = publicStories.get(publicId);
      if (!story || !publicTargetExists(story, targetType, targetId)) return null;
      const prefix = `${publicId}:${targetType}:${targetId}:`;
      const key = `${prefix}${kudoId}`;
      if (!kudos.has(key)) {
        kudos.add(key);
        if (targetType === 'story') story.kudosCount += 1;
      }
      return targetType === 'story'
        ? story.kudosCount
        : Array.from(kudos).filter((entry) => entry.startsWith(prefix)).length;
    },
    async getStoryReactions(publicId, actorId, targetType = 'story', targetId = publicId) {
      const story = publicStories.get(publicId);
      if (!story || !publicTargetExists(story, targetType, targetId)) return null;
      return buildReactionSummary(publicId, actorId, targetType, targetId);
    },
    async toggleStoryReaction(
      publicId,
      reactionKey,
      actorId,
      _ownerUid,
      targetType = 'story',
      targetId = publicId,
    ) {
      const story = publicStories.get(publicId);
      if (!story || !publicTargetExists(story, targetType, targetId)) return null;
      const key = `${publicId}:${targetType}:${targetId}:${reactionKey}`;
      let bucket = reactions.get(key);
      if (!bucket) {
        bucket = new Set();
        reactions.set(key, bucket);
      }
      if (bucket.has(actorId)) {
        bucket.delete(actorId);
      } else {
        bucket.add(actorId);
      }
      const summary = buildReactionSummary(publicId, actorId, targetType, targetId);
      if (targetType === 'story') {
        story.reactionCounts = summary.counts;
        story.megaKudosCount = summary.megaKudosCount;
      }
      return summary;
    },
    listCollections: async () => [],
    upsertCollection: notImpl,
    deleteCollection: async () => {},
    listSubscriptions: async () => [],
    upsertSubscription: notImpl,
    deleteSubscription: async () => {},
    uploadMedia: notImpl,
    getMedia: async () => null,
    listMediaForUser: async () => [],
    deleteMedia: async () => false,
    close: async () => {},
  };
}

describe('server MongoDB API routes, password hashing, and RBAC', () => {
  let server: http.Server;
  let baseUrl = '';
  let adminEmail = 'admin-test@folio-and-canon.local';
  let adminPassword = '';
  let lastSkillAwareConfig: { managedSkillInstructions?: string } | undefined;
  let lastSnapeAgentInput: SnapeAgentInput | undefined;

  beforeAll(async () => {
    adminPassword = crypto.randomBytes(16).toString('base64url');
    const store = createMemoryDataStore();
    await store.seedAdmin(adminEmail, adminPassword);
    const app = createApiApp({
      store,
      googleClientId: 'test-google-client.apps.googleusercontent.com',
      verifyGoogleIdentityToken: async (credential, clientId) => {
        if (
          credential !== 'valid-test-credential' ||
          clientId !== 'test-google-client.apps.googleusercontent.com'
        ) {
          throw makeAuthError('Invalid Google credential', 401, 'invalid_google_credential');
        }
        return {
          subject: 'google-subject-skills-test',
          email: 'google-author@example.com',
          displayName: 'Google Author',
          photoURL: 'https://example.com/avatar.png',
        };
      },
      handlers: {
        runSnapeAgent: async (input) => {
          lastSnapeAgentInput = input;
          return { summary: 'Updated story notes.', edits: [{ path: 'STORY.md', content: '# Updated' }] };
        },
        deduceUniverseAndCast: async (input, modelConfig) => {
          lastSkillAwareConfig = modelConfig;
          return {
            title: input.title || 'Test Story',
            universe: input.universe,
            setting: input.setting,
            tone: input.tone,
            premise: input.premise,
            protagonistId: 'test-character',
            turns: [],
            characters: [],
            crossIndex: [],
          };
        },
      },
    });
    server = http.createServer(app);
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  });

  it('hashes passwords with unique per-user salts and verifies timing-safely', () => {
    const h1 = hashPassword('correct horse battery staple');
    const h2 = hashPassword('correct horse battery staple');
    expect(h1).not.toBe(h2);
    expect(verifyPassword('correct horse battery staple', h1)).toBe(true);
    expect(verifyPassword('wrong password', h1)).toBe(false);
  });

  it('reports databaseConfigured: true on /api/config and enforces auth on private routes', async () => {
    const configRes = await fetch(`${baseUrl}/api/config`);
    expect(configRes.status).toBe(200);
    const config = (await configRes.json()) as {
      databaseConfigured: boolean;
      googleClientId: string;
    };
    expect(config.databaseConfigured).toBe(true);
    expect(config.googleClientId).toBe('test-google-client.apps.googleusercontent.com');

    const storiesUnauth = await fetch(`${baseUrl}/api/stories`);
    expect(storiesUnauth.status).toBe(401);

    const adminUnauth = await fetch(`${baseUrl}/api/admin/stories`);
    expect(adminUnauth.status).toBe(401);
  });

  it('authenticates and validates Snape workspace-agent requests', async () => {
    const unauthenticated = await fetch(`${baseUrl}/api/snape/agent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ instruction: 'Edit story', files: [] }),
    });
    expect(unauthenticated.status).toBe(401);

    const loginResponse = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: adminEmail, password: adminPassword }),
    });
    const { token } = (await loginResponse.json()) as { token: string };
    const headers = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    };
    const invalidPath = await fetch(`${baseUrl}/api/snape/agent`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        instruction: 'Edit story',
        files: [{ path: '../outside.md', content: 'nope' }],
      }),
    });
    expect(invalidPath.status).toBe(400);

    const oversizedFile = await fetch(`${baseUrl}/api/snape/agent`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        instruction: 'Edit story',
        files: [{ path: 'large.md', content: 'x'.repeat(100_001) }],
      }),
    });
    expect(oversizedFile.status).toBe(400);

    const tooManyFiles = await fetch(`${baseUrl}/api/snape/agent`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        instruction: 'Edit story',
        files: Array.from({ length: 51 }, (_, index) => ({
          path: `file-${index}.md`,
          content: '',
        })),
      }),
    });
    expect(tooManyFiles.status).toBe(400);

    const accepted = await fetch(`${baseUrl}/api/snape/agent`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        instruction: 'Improve the story notes.',
        files: [{ path: 'STORY.md', content: '# Original' }],
      }),
    });
    expect(accepted.status).toBe(200);
    expect(await accepted.json()).toMatchObject({
      result: {
        summary: 'Updated story notes.',
        edits: [{ path: 'STORY.md', content: '# Updated' }],
      },
    });
    expect(lastSnapeAgentInput).toEqual({
      instruction: 'Improve the story notes.',
      files: [{ path: 'STORY.md', content: '# Original' }],
    });
  });

  it('publishes the shared Playground and accepts guest and signed-in turns', async () => {
    const listResponse = await fetch(`${baseUrl}/api/public-stories`);
    const listData = (await listResponse.json()) as { stories: PublicStoryWork[] };
    const playground = listData.stories.find((story) => story.id === PLAYGROUND_STORY_ID);
    expect(playground?.isPlayground).toBe(true);
    expect(playground?.turns[0].sceneTitle).toBe('The Doorway');

    const guestResponse = await fetch(
      `${baseUrl}/api/public-stories/${PLAYGROUND_STORY_ID}/turns`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sceneTitle: 'A guest turn', body: 'A guest continues the story.' }),
      },
    );
    expect(guestResponse.status).toBe(201);
    const guestData = (await guestResponse.json()) as { story: PublicStoryWork };
    const ipGuestName = guestData.story.turns.at(-1)?.authorName ?? '';
    expect(ipGuestName).toMatch(/^Guest![a-f0-9]{10}$/);
    expect(guestData.story.turns.at(-1)).toMatchObject({
      sceneTitle: 'A guest turn',
    });

    const sameIpResponse = await fetch(
      `${baseUrl}/api/public-stories/${PLAYGROUND_STORY_ID}/turns`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ body: 'The same guest posts again.' }),
      },
    );
    const sameIpData = (await sameIpResponse.json()) as { story: PublicStoryWork };
    expect(sameIpData.story.turns.at(-1)?.authorName).toBe(ipGuestName);

    const otherIpResponse = await fetch(
      `${baseUrl}/api/public-stories/${PLAYGROUND_STORY_ID}/turns`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Forwarded-For': '203.0.113.19',
        },
        body: JSON.stringify({ body: 'A different address posts.' }),
      },
    );
    const otherIpData = (await otherIpResponse.json()) as { story: PublicStoryWork };
    expect(otherIpData.story.turns.at(-1)?.authorName).toMatch(/^Guest![a-f0-9]{10}$/);
    expect(otherIpData.story.turns.at(-1)?.authorName).not.toBe(ipGuestName);

    const passwordPost = async (bodyText: string, password: string) => {
      const response = await fetch(
        `${baseUrl}/api/public-stories/${PLAYGROUND_STORY_ID}/turns`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ body: bodyText, password }),
        },
      );
      expect(response.status).toBe(201);
      return (await response.json()) as { story: PublicStoryWork };
    };
    const tripcodeOne = await passwordPost('A password-protected guest turn.', 'long guest secret');
    const tripcodeTwo = await passwordPost('The same guest returns.', 'long guest secret');
    const tripcodeName = tripcodeOne.story.turns.at(-1)?.authorName ?? '';
    expect(tripcodeName).toMatch(/^Guest!![a-f0-9]{10}$/);
    expect(tripcodeTwo.story.turns.at(-1)?.authorName).toBe(tripcodeName);
    expect(JSON.stringify(tripcodeOne)).not.toContain('long guest secret');

    const invalidResponse = await fetch(
      `${baseUrl}/api/public-stories/${PLAYGROUND_STORY_ID}/turns`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ body: '   ' }),
      },
    );
    expect(invalidResponse.status).toBe(400);

    const overlongPasswordResponse = await fetch(
      `${baseUrl}/api/public-stories/${PLAYGROUND_STORY_ID}/turns`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ body: 'A guest turn.', password: 'x'.repeat(257) }),
      },
    );
    expect(overlongPasswordResponse.status).toBe(400);

    const loginResponse = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: adminEmail, password: adminPassword }),
    });
    const loginData = (await loginResponse.json()) as { token: string };
    const signedInResponse = await fetch(
      `${baseUrl}/api/public-stories/${PLAYGROUND_STORY_ID}/turns`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${loginData.token}`,
        },
        body: JSON.stringify({ body: 'An account holder adds another turn.' }),
      },
    );
    expect(signedInResponse.status).toBe(201);
    const signedInData = (await signedInResponse.json()) as { story: PublicStoryWork };
    expect(signedInData.story.turns.at(-1)?.authorName).not.toBe('Guest');
  });

  it('requires accounts for Open turns and allows guest turns on Universe stories', async () => {
    const loginResponse = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: adminEmail, password: adminPassword }),
    });
    const loginData = (await loginResponse.json()) as { token: string };
    const seed = createPlaygroundStory();
    const publishStory = async (
      id: string,
      visibility: 'open' | 'universe' | 'public',
    ) =>
      fetch(`${baseUrl}/api/public-stories/${id}`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${loginData.token}`,
        },
        body: JSON.stringify({
          story: {
            ...seed,
            id,
            sourceStoryId: `source-${id}`,
            isPlayground: false,
            isOpen: visibility === 'open',
            isUniverse: visibility === 'universe',
            isPrivate: false,
            title: `${visibility} Story`,
          },
        }),
      });

    expect((await publishStory('open-story', 'open')).status).toBe(200);
    expect((await publishStory('universe-story', 'universe')).status).toBe(200);
    expect((await publishStory('listed-story', 'public')).status).toBe(200);

    const openGuestResponse = await fetch(
      `${baseUrl}/api/public-stories/open-story/turns`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ body: 'A guest must sign in to add this turn.' }),
      },
    );
    expect(openGuestResponse.status).toBe(401);

    const openSignedInResponse = await fetch(
      `${baseUrl}/api/public-stories/open-story/turns`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${loginData.token}`,
        },
        body: JSON.stringify({ body: 'An account holder adds this turn.' }),
      },
    );
    expect(openSignedInResponse.status).toBe(201);
    const openSignedInData = (await openSignedInResponse.json()) as { story: PublicStoryWork };
    expect(openSignedInData.story.isOpen).toBe(true);
    expect(openSignedInData.story.turns.at(-1)?.authorName).not.toMatch(/^Guest/);
    expect(openSignedInData.story.turns.at(-1)?.turnNumber).toBe(2);

    const universeGuestResponse = await fetch(
      `${baseUrl}/api/public-stories/universe-story/turns`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ body: 'A guest adds a Universe turn.' }),
      },
    );
    expect(universeGuestResponse.status).toBe(201);
    const universeGuestData = (await universeGuestResponse.json()) as { story: PublicStoryWork };
    expect(universeGuestData.story.isUniverse).toBe(true);
    expect(universeGuestData.story.turns.at(-1)?.authorName).toMatch(/^Guest![a-f0-9]{10}$/);
    expect(universeGuestData.story.turns.at(-1)?.turnNumber).toBe(2);

    const publicTurnResponse = await fetch(
      `${baseUrl}/api/public-stories/listed-story/turns`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ body: 'This story is not open for contributions.' }),
      },
    );
    expect(publicTurnResponse.status).toBe(404);
  });

  it('authorizes a CLI device through an existing signed-in web account exactly once', async () => {
    const startResponse = await fetch(`${baseUrl}/api/auth/cli/device`, { method: 'POST' });
    expect(startResponse.status).toBe(201);
    const device = (await startResponse.json()) as {
      deviceCode: string;
      userCode: string;
      verificationPath: string;
      intervalSeconds: number;
    };
    expect(device.userCode).toMatch(/^[A-Z0-9]{4}-[A-Z0-9]{4}$/);
    expect(device.verificationPath).toContain(encodeURIComponent(device.userCode));
    expect(device.intervalSeconds).toBeGreaterThan(0);

    const pending = await fetch(`${baseUrl}/api/auth/cli/device/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deviceCode: device.deviceCode }),
    });
    expect((await pending.json() as { status: string }).status).toBe('authorization_pending');

    const account = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'cli-device@example.com', password: 'strong-password-cli' }),
    });
    const accountData = (await account.json()) as { token: string };
    const authorized = await fetch(`${baseUrl}/api/auth/cli/device/authorize`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${accountData.token}`,
      },
      body: JSON.stringify({ userCode: device.userCode.toLowerCase() }),
    });
    expect(authorized.status).toBe(200);

    const tokenResponse = await fetch(`${baseUrl}/api/auth/cli/device/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deviceCode: device.deviceCode }),
    });
    const tokenData = (await tokenResponse.json()) as { status: string; token: string };
    expect(tokenData.status).toBe('authorized');
    expect(tokenData.token).toBeTruthy();

    const me = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Authorization: `Bearer ${tokenData.token}` },
    });
    expect(me.status).toBe(200);

    const replay = await fetch(`${baseUrl}/api/auth/cli/device/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deviceCode: device.deviceCode }),
    });
    expect(replay.status).toBe(410);
  });

  it('creates and reuses passwordless accounts through verified Google sign-in', async () => {
    const signIn = () =>
      fetch(`${baseUrl}/api/auth/google`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ credential: 'valid-test-credential' }),
      });

    const invalidResponse = await fetch(`${baseUrl}/api/auth/google`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ credential: 'invalid-test-credential' }),
    });
    expect(invalidResponse.status).toBe(401);

    const firstResponse = await signIn();
    expect(firstResponse.status).toBe(200);
    const first = (await firstResponse.json()) as {
      token: string;
      user: { uid: string; email: string };
    };
    expect(first.user.email).toBe('google-author@example.com');

    const secondResponse = await signIn();
    expect(secondResponse.status).toBe(200);
    const second = (await secondResponse.json()) as {
      user: { uid: string };
    };
    expect(second.user.uid).toBe(first.user.uid);

    const passwordLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'google-author@example.com',
        password: 'any-password-here',
      }),
    });
    expect(passwordLogin.status).toBe(401);
  });

  it('keeps personal skills private and restricts system skill management to admins', async () => {
    const registration = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'skills-user@example.com',
        password: 'strong-password-skills',
      }),
    });
    const userToken = ((await registration.json()) as { token: string }).token;
    const userHeaders = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${userToken}`,
    };
    const adminLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: adminEmail, password: adminPassword }),
    });
    const adminToken = ((await adminLogin.json()) as { token: string }).token;
    const adminHeaders = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    };

    const savedPersonal = await fetch(`${baseUrl}/api/auth/skills`, {
      method: 'PUT',
      headers: userHeaders,
      body: JSON.stringify({
        skills: [{ id: 'personal-style', name: 'Concise prose', instructions: 'Prefer concise paragraphs.' }],
      }),
    });
    expect(savedPersonal.status).toBe(200);
    const personalData = (await savedPersonal.json()) as { personalSkills: Array<{ id: string }> };
    expect(personalData.personalSkills.map((skill) => skill.id)).toEqual(['personal-style']);

    const forbiddenUpdate = await fetch(`${baseUrl}/api/admin/skills`, {
      method: 'PUT',
      headers: userHeaders,
      body: JSON.stringify({ skills: [] }),
    });
    expect(forbiddenUpdate.status).toBe(403);

    const savedSystem = await fetch(`${baseUrl}/api/admin/skills`, {
      method: 'PUT',
      headers: adminHeaders,
      body: JSON.stringify({
        skills: [{ id: 'global-tone', name: 'Continuity', instructions: 'Preserve established story facts.' }],
      }),
    });
    expect(savedSystem.status).toBe(200);

    const loadedSkills = await fetch(`${baseUrl}/api/auth/skills`, { headers: userHeaders });
    const loadedData = (await loadedSkills.json()) as {
      systemSkills: Array<{ id: string }>;
      personalSkills: Array<{ id: string }>;
    };
    expect(loadedData.systemSkills.map((skill) => skill.id)).toEqual(['global-tone']);
    expect(loadedData.personalSkills.map((skill) => skill.id)).toEqual(['personal-style']);

    const generated = await fetch(`${baseUrl}/api/story/deduce-universe`, {
      method: 'POST',
      headers: userHeaders,
      body: JSON.stringify({
        universe: 'Original',
        setting: 'A harbor',
        premise: 'A lighthouse keeper receives a letter.',
      }),
    });
    expect(generated.status).toBe(200);
    expect(lastSkillAwareConfig?.managedSkillInstructions).toContain('Preserve established story facts.');
    expect(lastSkillAwareConfig?.managedSkillInstructions).toContain('Prefer concise paragraphs.');

    const invalidSkills = await fetch(`${baseUrl}/api/auth/skills`, {
      method: 'PUT',
      headers: userHeaders,
      body: JSON.stringify({
        skills: [{ id: 'bad id', name: 'Invalid', instructions: 'Reject invalid identifiers.' }],
      }),
    });
    expect(invalidSkills.status).toBe(400);
  });

  it('supports register, login, story CRUD, public story publishing, comments, kudos, and cross-user isolation', async () => {
    // Registration must ignore any attempted role escalation
    const regA = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'alice@example.com',
        password: 'strong-password-1',
        username: 'AliceVance',
        role: 'admin',
      }),
    });
    expect(regA.status).toBe(201);
    const regAData = (await regA.json()) as {
      token: string;
      user: { uid: string; role: string };
    };
    expect(regAData.token).toBeTruthy();
    expect(regAData.user.role).toBe('user');

    const authA = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${regAData.token}`,
    };

    // Regular user cannot self-promote via settings or access admin routes
    const selfPromote = await fetch(`${baseUrl}/api/auth/settings`, {
      method: 'PATCH',
      headers: authA,
      body: JSON.stringify({ role: 'admin', username: 'AliceVance' }),
    });
    expect(selfPromote.status).toBe(200);
    const selfPromoteData = (await selfPromote.json()) as { settings: { role: string } };
    expect(selfPromoteData.settings.role).toBe('user');

    const invalidProfilePicture = await fetch(`${baseUrl}/api/auth/settings`, {
      method: 'PATCH',
      headers: authA,
      body: JSON.stringify({ customPhotoURL: 'https://example.com/avatar.png' }),
    });
    expect(invalidProfilePicture.status).toBe(400);

    const profilePicture = await fetch(`${baseUrl}/api/auth/settings`, {
      method: 'PATCH',
      headers: authA,
      body: JSON.stringify({
        customPhotoURL: '/api/media/0123456789abcdef01234567',
      }),
    });
    expect(profilePicture.status).toBe(200);
    const profilePictureData = (await profilePicture.json()) as {
      settings: { customPhotoURL?: string };
    };
    expect(profilePictureData.settings.customPhotoURL).toBe(
      '/api/media/0123456789abcdef01234567',
    );

    expect((await fetch(`${baseUrl}/api/admin/users`, { headers: authA })).status).toBe(403);
    expect((await fetch(`${baseUrl}/api/admin/stories`, { headers: authA })).status).toBe(403);

    // Upsert private story
    const saveStoryRes = await fetch(`${baseUrl}/api/stories/story-1`, {
      method: 'PUT',
      headers: authA,
      body: JSON.stringify({
        story: {
          id: 'story-1',
          title: 'Clockwork Harbor',
          universe: 'Steampunk',
          setting: 'Pier 9',
          tone: 'Mystery',
          premise: 'A lantern goes dark.',
          protagonistId: 'c-1',
          publicStoryId: 'pub-story-1',
          turns: [{ id: 't-1', turnNumber: 1, prose: ['Fog settled.'] }],
          characters: [],
          crossIndex: [],
        },
      }),
    });
    expect(saveStoryRes.status).toBe(200);

    // Publish public story
    const pubRes = await fetch(`${baseUrl}/api/public-stories/pub-story-1`, {
      method: 'PUT',
      headers: authA,
      body: JSON.stringify({
        story: {
          sourceStoryId: 'story-1',
          title: 'Clockwork Harbor',
          universe: 'Steampunk',
          setting: 'Pier 9',
          tone: 'Mystery',
          premise: 'A lantern goes dark.',
          isPrivate: false,
          tags: { rating: 'General', warnings: [], fandoms: [], relationships: [], characters: [], freeformTags: [], completionStatus: 'WIP' },
          turns: [{ id: 't-1', turnNumber: 1, prose: ['Fog settled.'] }],
          chapters: [{ id: 'ch-1', chapterNumber: 1, title: 'Arrival', turnIds: ['t-1'] }],
          characters: [],
          wordCount: 2,
        },
      }),
    });
    expect(pubRes.status).toBe(200);

    const turnComment = await fetch(
      `${baseUrl}/api/public-stories/pub-story-1/comments`,
      {
        method: 'POST',
        headers: authA,
        body: JSON.stringify({
          body: 'The scene’s opening image is vivid.',
          targetType: 'turn',
          targetId: 't-1',
        }),
      },
    );
    expect(turnComment.status).toBe(201);
    const turnCommentData = (await turnComment.json()) as { comment: StoryComment };
    expect(turnCommentData.comment.targetType).toBe('scene');
    expect(
      (
        (await (
          await fetch(
            `${baseUrl}/api/public-stories/pub-story-1/comments?targetType=turn&targetId=t-1`,
            { headers: authA },
          )
        ).json()) as { comments: StoryComment[] }
      ).comments.map((comment) => comment.id),
    ).toContain(turnCommentData.comment.id);
    expect(
      (
        (await (
          await fetch(
            `${baseUrl}/api/public-stories/pub-story-1/comments?targetType=chapter&targetId=ch-1`,
          )
        ).json()) as { comments: StoryComment[] }
      ).comments,
    ).toHaveLength(0);
    expect(
      (
        await fetch(
          `${baseUrl}/api/public-stories/pub-story-1/comments?targetType=turn&targetId=missing`,
        )
      ).status,
    ).toBe(404);

    const chapterKudo = await fetch(`${baseUrl}/api/public-stories/pub-story-1/kudos`, {
      method: 'POST',
      headers: authA,
      body: JSON.stringify({ targetType: 'chapter', targetId: 'ch-1' }),
    });
    expect((await chapterKudo.json() as { kudosCount: number }).kudosCount).toBe(1);
    const duplicateChapterKudo = await fetch(
      `${baseUrl}/api/public-stories/pub-story-1/kudos`,
      {
        method: 'POST',
        headers: authA,
        body: JSON.stringify({ targetType: 'chapter', targetId: 'ch-1' }),
      },
    );
    expect((await duplicateChapterKudo.json() as { kudosCount: number }).kudosCount).toBe(1);
    const chapterKudoSummary = await fetch(
      `${baseUrl}/api/public-stories/pub-story-1/kudos?targetType=chapter&targetId=ch-1`,
      { headers: authA },
    );
    expect(await chapterKudoSummary.json()).toEqual({ kudosCount: 1, hasGiven: true });

    const turnReaction = await fetch(
      `${baseUrl}/api/public-stories/pub-story-1/reactions`,
      {
        method: 'POST',
        headers: authA,
        body: JSON.stringify({
          reactionKey: 'spark',
          targetType: 'turn',
          targetId: 't-1',
        }),
      },
    );
    const turnReactionData = (await turnReaction.json()) as StoryReactionSummary;
    expect(turnReactionData.counts.spark).toBe(1);
    expect(turnReactionData.myReactions).toContain('spark');
    const turnReactionSummary = await fetch(
      `${baseUrl}/api/public-stories/pub-story-1/reactions?targetType=turn&targetId=t-1`,
      { headers: authA },
    );
    expect((await turnReactionSummary.json() as StoryReactionSummary).counts.spark).toBe(1);
    const storyReactionSummary = await fetch(
      `${baseUrl}/api/public-stories/pub-story-1/reactions`,
      { headers: authA },
    );
    expect((await storyReactionSummary.json() as StoryReactionSummary).counts.spark).toBeUndefined();

    // Register second user Bob
    const regB = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'bob@example.com',
        password: 'strong-password-2',
      }),
    });
    expect(regB.status).toBe(201);
    const regBData = (await regB.json()) as { token: string; user: { uid: string } };
    const authB = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${regBData.token}`,
    };

    // Bob cannot see Alice's private stories or overwrite/delete Alice's public listing
    const bobStories = (await (await fetch(`${baseUrl}/api/stories`, { headers: authB })).json()) as {
      stories: StoryProject[];
    };
    expect(bobStories.stories).toEqual([]);

    expect(
      (
        await fetch(`${baseUrl}/api/public-stories/pub-story-1`, {
          method: 'PUT',
          headers: authB,
          body: JSON.stringify({ story: null }),
        })
      ).status,
    ).toBe(403);

    expect(
      (
        await fetch(`${baseUrl}/api/public-stories/pub-story-1`, {
          method: 'DELETE',
          headers: authB,
        })
      ).status,
    ).toBe(403);

    // Bob posts a comment and gives duplicate-safe kudos
    const commentRes = await fetch(`${baseUrl}/api/public-stories/pub-story-1/comments`, {
      method: 'POST',
      headers: authB,
      body: JSON.stringify({ body: 'Great atmospheric opening!' }),
    });
    expect(commentRes.status).toBe(201);
    const commentData = (await commentRes.json()) as { comment: StoryComment };

    const kudo1 = (await (
      await fetch(`${baseUrl}/api/public-stories/pub-story-1/kudos`, {
        method: 'POST',
        headers: authB,
        body: JSON.stringify({ anonymous: false }),
      })
    ).json()) as { kudosCount: number };
    const kudo2 = (await (
      await fetch(`${baseUrl}/api/public-stories/pub-story-1/kudos`, {
        method: 'POST',
        headers: authB,
        body: JSON.stringify({ anonymous: false }),
      })
    ).json()) as { kudosCount: number };
    expect(kudo1.kudosCount).toBe(1);
    expect(kudo2.kudosCount).toBe(1);

    // Admin login must reject empty, whitespace-only, and wrong passwords
    expect(
      (
        await fetch(`${baseUrl}/api/auth/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: adminEmail, password: '' }),
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await fetch(`${baseUrl}/api/auth/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: adminEmail, password: '        ' }),
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await fetch(`${baseUrl}/api/auth/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: adminEmail, password: 'wrong-password' }),
        })
      ).status,
    ).toBe(401);

    // Admin signs in and exercises full RBAC rights
    const adminLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: adminEmail, password: adminPassword }),
    });
    expect(adminLogin.status).toBe(200);
    const adminData = (await adminLogin.json()) as {
      token: string;
      user: { uid: string; role: string };
    };
    expect(adminData.user.role).toBe('admin');

    const authAdmin = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminData.token}`,
    };

    // Admin lists all stories including Alice's
    const allStoriesRes = await fetch(`${baseUrl}/api/admin/stories`, { headers: authAdmin });
    expect(allStoriesRes.status).toBe(200);
    const allStories = (await allStoriesRes.json()) as { stories: AdminStorySummary[] };
    expect(allStories.stories.some((s) => s.storyId === 'story-1' && s.ownerUid === regAData.user.uid)).toBe(true);

    // Admin edits Alice's story
    const editRes = await fetch(`${baseUrl}/api/admin/stories/${regAData.user.uid}/story-1`, {
      method: 'PUT',
      headers: authAdmin,
      body: JSON.stringify({
        story: {
          id: 'story-1',
          title: 'Clockwork Harbor (Edited by Admin)',
          universe: 'Steampunk',
          setting: 'Pier 9',
          tone: 'Mystery',
          premise: 'Updated premise.',
          protagonistId: 'c-1',
          publicStoryId: 'pub-story-1',
          turns: [{ id: 't-1', turnNumber: 1, prose: ['Fog settled.'] }],
          characters: [],
          crossIndex: [],
        },
      }),
    });
    expect(editRes.status).toBe(200);
    const edited = (await editRes.json()) as { story: StoryProject };
    expect(edited.story.title).toBe('Clockwork Harbor (Edited by Admin)');

    // Admin moderates Bob's comment
    const modCommentRes = await fetch(
      `${baseUrl}/api/public-stories/pub-story-1/comments/${commentData.comment.id}`,
      { method: 'DELETE', headers: authAdmin },
    );
    expect(modCommentRes.status).toBe(200);

    // Admin cannot demote themselves
    const demoteSelf = await fetch(`${baseUrl}/api/admin/users/${adminData.user.uid}/role`, {
      method: 'PATCH',
      headers: authAdmin,
      body: JSON.stringify({ role: 'user' }),
    });
    expect(demoteSelf.status).toBe(400);

    // Admin promotes Bob and then revokes Bob's admin role
    const promoteBob = await fetch(`${baseUrl}/api/admin/users/${regBData.user.uid}/role`, {
      method: 'PATCH',
      headers: authAdmin,
      body: JSON.stringify({ role: 'admin' }),
    });
    expect(promoteBob.status).toBe(200);
    expect(((await promoteBob.json()) as { user: { role: string } }).user.role).toBe('admin');

    const demoteBob = await fetch(`${baseUrl}/api/admin/users/${regBData.user.uid}/role`, {
      method: 'PATCH',
      headers: authAdmin,
      body: JSON.stringify({ role: 'user' }),
    });
    expect(demoteBob.status).toBe(200);
    expect(((await demoteBob.json()) as { user: { role: string } }).user.role).toBe('user');

    // Admin deletes Alice's story (including its linked public story)
    const delStoryRes = await fetch(`${baseUrl}/api/admin/stories/${regAData.user.uid}/story-1`, {
      method: 'DELETE',
      headers: authAdmin,
    });
    expect(delStoryRes.status).toBe(200);
    expect((await fetch(`${baseUrl}/api/public-stories/pub-story-1`)).status).toBe(404);

    // Logout revokes token
    await fetch(`${baseUrl}/api/auth/logout`, { method: 'POST', headers: authA });
    const meAfterLogout = await fetch(`${baseUrl}/api/auth/me`, { headers: authA });
    expect(meAfterLogout.status).toBe(401);
  });

  it('supports story-level roles, toggleable comment moderation, and Discord-style reactions & Mega-Kudos', async () => {
    const ownerRes = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'owner@example.com', password: 'strong-password-1', username: 'StoryOwner' }),
    });
    const owner = (await ownerRes.json()) as { token: string; user: { uid: string } };
    const authOwner = { 'Content-Type': 'application/json', Authorization: `Bearer ${owner.token}` };

    const modRes = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'mod@example.com', password: 'strong-password-2', username: 'ModHelper' }),
    });
    const mod = (await modRes.json()) as { token: string; user: { uid: string } };
    const authMod = { 'Content-Type': 'application/json', Authorization: `Bearer ${mod.token}` };

    const subRes = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'sub@example.com', password: 'strong-password-3', username: 'LoyalReader' }),
    });
    const sub = (await subRes.json()) as { token: string; user: { uid: string } };
    const authSub = { 'Content-Type': 'application/json', Authorization: `Bearer ${sub.token}` };

    // Owner publishes a story
    const pubRes = await fetch(`${baseUrl}/api/public-stories/pub-community-1`, {
      method: 'PUT',
      headers: authOwner,
      body: JSON.stringify({
        story: {
          sourceStoryId: 's-comm-1',
          title: 'Starlight Archive',
          universe: 'Sci-Fi',
          setting: 'Orbital Library',
          tone: 'Wonder',
          premise: 'A vault of dreams awakens.',
          isPrivate: false,
          tags: { rating: 'General', warnings: [], fandoms: [], relationships: [], characters: [], freeformTags: [], completionStatus: 'WIP' },
          turns: [{ id: 't-1', turnNumber: 1, prose: ['Stars hummed outside the glass.'] }],
          chapters: [],
          characters: [],
          wordCount: 5,
        },
      }),
    });
    expect(pubRes.status).toBe(200);

    // Non-owner cannot assign roles or toggle moderation
    expect(
      (await fetch(`${baseUrl}/api/public-stories/pub-community-1/members`, {
        method: 'POST',
        headers: authSub,
        body: JSON.stringify({ email: 'mod@example.com', role: 'moderator' }),
      })).status,
    ).toBe(403);
    expect(
      (await fetch(`${baseUrl}/api/public-stories/pub-community-1/settings`, {
        method: 'PATCH',
        headers: authSub,
        body: JSON.stringify({ commentModerationEnabled: true }),
      })).status,
    ).toBe(403);

    // Owner assigns moderator and subscriber
    expect(
      (await fetch(`${baseUrl}/api/public-stories/pub-community-1/members`, {
        method: 'POST',
        headers: authOwner,
        body: JSON.stringify({ email: 'mod@example.com', role: 'moderator' }),
      })).status,
    ).toBe(200);
    expect(
      (await fetch(`${baseUrl}/api/public-stories/pub-community-1/members`, {
        method: 'POST',
        headers: authOwner,
        body: JSON.stringify({ email: 'sub@example.com', role: 'subscriber' }),
      })).status,
    ).toBe(200);

    // Public read strips member emails
    const publicStory = (await (await fetch(`${baseUrl}/api/public-stories/pub-community-1`)).json()) as {
      story: PublicStoryWork;
    };
    expect(publicStory.story.storyMembers?.every((m) => m.email === undefined)).toBe(true);

    // Owner enables comment moderation
    const modToggle = await fetch(`${baseUrl}/api/public-stories/pub-community-1/settings`, {
      method: 'PATCH',
      headers: authOwner,
      body: JSON.stringify({ commentModerationEnabled: true }),
    });
    expect(modToggle.status).toBe(200);
    expect(((await modToggle.json()) as { story: PublicStoryWork }).story.commentModerationEnabled).toBe(true);

    // Subscriber posts a comment -> enters pending queue with subscriber badge
    const subCmtRes = await fetch(`${baseUrl}/api/public-stories/pub-community-1/comments`, {
      method: 'POST',
      headers: authSub,
      body: JSON.stringify({ body: 'Loved the glass dome imagery!', authorStoryRole: 'admin' }),
    });
    expect(subCmtRes.status).toBe(201);
    const subCmt = ((await subCmtRes.json()) as { comment: StoryComment }).comment;
    expect(subCmt.moderationStatus).toBe('pending');
    expect(subCmt.authorStoryRole).toBe('subscriber');

    // Public unauthenticated reader does NOT see pending comment; commentCount remains 0
    const publicCmts = ((await (await fetch(`${baseUrl}/api/public-stories/pub-community-1/comments`)).json()) as {
      comments: StoryComment[];
    }).comments;
    expect(publicCmts).toHaveLength(0);
    const afterPending = ((await (await fetch(`${baseUrl}/api/public-stories/pub-community-1`)).json()) as {
      story: PublicStoryWork;
    }).story;
    expect(afterPending.commentCount).toBe(0);

    // Author of comment and moderator both see pending comment
    const subView = ((await (await fetch(`${baseUrl}/api/public-stories/pub-community-1/comments`, { headers: authSub })).json()) as {
      comments: StoryComment[];
    }).comments;
    expect(subView).toHaveLength(1);
    const modView = ((await (await fetch(`${baseUrl}/api/public-stories/pub-community-1/comments`, { headers: authMod })).json()) as {
      comments: StoryComment[];
    }).comments;
    expect(modView).toHaveLength(1);

    // Moderator approves comment -> becomes public and increments commentCount
    const approveRes = await fetch(
      `${baseUrl}/api/public-stories/pub-community-1/comments/${subCmt.id}/moderation`,
      {
        method: 'PATCH',
        headers: authMod,
        body: JSON.stringify({ status: 'approved' }),
      },
    );
    expect(approveRes.status).toBe(200);
    expect(((await approveRes.json()) as { comment: StoryComment }).comment.moderationStatus).toBe('approved');
    const publicAfterApprove = ((await (await fetch(`${baseUrl}/api/public-stories/pub-community-1/comments`)).json()) as {
      comments: StoryComment[];
    }).comments;
    expect(publicAfterApprove).toHaveLength(1);
    const storyAfterApprove = ((await (await fetch(`${baseUrl}/api/public-stories/pub-community-1`)).json()) as {
      story: PublicStoryWork;
    }).story;
    expect(storyAfterApprove.commentCount).toBe(1);

    // Rejecting invalid reaction key returns 400
    const badReact = await fetch(`${baseUrl}/api/public-stories/pub-community-1/reactions`, {
      method: 'POST',
      headers: authSub,
      body: JSON.stringify({ reactionKey: 'nonexistent_key' }),
    });
    expect(badReact.status).toBe(400);

    // Toggle Mega-Kudos & Spark reaction on and off
    const megaOn = ((await (await fetch(`${baseUrl}/api/public-stories/pub-community-1/reactions`, {
      method: 'POST',
      headers: authSub,
      body: JSON.stringify({ reactionKey: 'mega_kudos' }),
    })).json()) as StoryReactionSummary);
    expect(megaOn.megaKudosCount).toBe(1);
    expect(megaOn.myReactions).toContain('mega_kudos');

    const sparkOn = ((await (await fetch(`${baseUrl}/api/public-stories/pub-community-1/reactions`, {
      method: 'POST',
      headers: authMod,
      body: JSON.stringify({ reactionKey: 'spark' }),
    })).json()) as StoryReactionSummary);
    expect(sparkOn.counts.spark).toBe(1);
    expect(sparkOn.megaKudosCount).toBe(1);

    // Anonymous caller passing subscriber's uid as anonToken cannot read or toggle subscriber's reaction
    const spoofRead = ((await (
      await fetch(`${baseUrl}/api/public-stories/pub-community-1/reactions?anonToken=${sub.user.uid}`)
    ).json()) as StoryReactionSummary);
    expect(spoofRead.myReactions).not.toContain('mega_kudos');
    const spoofToggle = ((await (
      await fetch(`${baseUrl}/api/public-stories/pub-community-1/reactions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reactionKey: 'mega_kudos', anonymous: true, anonToken: sub.user.uid }),
      })
    ).json()) as StoryReactionSummary);
    expect(spoofToggle.megaKudosCount).toBe(2); // Separate anonymous reaction, did NOT remove subscriber's

    // Clean up anonymous spoof reaction
    await fetch(`${baseUrl}/api/public-stories/pub-community-1/reactions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reactionKey: 'mega_kudos', anonymous: true, anonToken: sub.user.uid }),
    });

    const megaOff = ((await (await fetch(`${baseUrl}/api/public-stories/pub-community-1/reactions`, {
      method: 'POST',
      headers: authSub,
      body: JSON.stringify({ reactionKey: 'mega_kudos' }),
    })).json()) as StoryReactionSummary);
    expect(megaOff.megaKudosCount).toBe(0);
    expect(megaOff.myReactions).not.toContain('mega_kudos');
  });

  it('normalizes punycode and Unicode IDN email addresses interchangeably for auth and ADMIN_EMAIL', async () => {
    expect(normalizeEmail('J@Ã.AT')).toBe('j@xn--3ca.at');
    expect(normalizeEmail('j@XN--3CA.AT')).toBe('j@xn--3ca.at');
    expect(getEmailLookupVariants('j@xn--3ca.at')).toContain('j@ã.at');
    expect(getEmailLookupVariants('j@ã.at')).toContain('j@xn--3ca.at');

    // Register using Unicode IDN domain
    const regIdn = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'IDN@bücher.de',
        password: 'strong-idn-password',
        username: 'IdnAuthor',
      }),
    });
    expect(regIdn.status).toBe(201);
    const regIdnData = (await regIdn.json()) as { user: { email: string } };
    expect(regIdnData.user.email).toBe('idn@xn--bcher-kva.de');

    // Sign in using punycode form
    const loginPuny = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'idn@xn--bcher-kva.de',
        password: 'strong-idn-password',
      }),
    });
    expect(loginPuny.status).toBe(200);

    // Duplicate registration using punycode form is blocked (409)
    const dupPuny = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'idn@xn--bcher-kva.de',
        password: 'strong-idn-password',
      }),
    });
    expect(dupPuny.status).toBe(409);
  });
});
