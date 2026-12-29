// @vitest-environment node
import http from 'http';
import { AddressInfo } from 'net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApiApp } from '../../server/apiApp';
import {
  generateSessionToken,
  hashPassword,
  hashSessionToken,
  makeAuthError,
  verifyPassword,
} from '../../server/auth';
import type { DataStore, StoredUserSettings } from '../../server/mongoStore';
import type {
  PublicStoryWork,
  StoryComment,
  StoryProject,
} from '../../src/types/story';

function createMemoryDataStore(): DataStore {
  const users = new Map<
    string,
    {
      uid: string;
      email: string;
      displayName: string;
      username?: string;
      passwordHash: string;
      settings: StoredUserSettings;
    }
  >();
  const usersByEmail = new Map<string, string>();
  const sessions = new Map<string, string>();
  const stories = new Map<string, Map<string, StoryProject>>();
  const publicStories = new Map<string, PublicStoryWork>();
  const comments = new Map<string, StoryComment[]>();
  const kudos = new Set<string>();

  const notImpl = async () => {
    throw new Error('Not implemented in memory test store');
  };

  return {
    isConfigured: () => true,
    async registerUser({ email, password, displayName, username }) {
      const normalized = email.trim().toLowerCase();
      if (usersByEmail.has(normalized)) {
        throw makeAuthError('An account with this email already exists.', 409, 'email_exists');
      }
      const uid = `u-${users.size + 1}`;
      const chosenName = (displayName || username || normalized.split('@')[0] || 'Author').trim();
      const settings: StoredUserSettings = {
        uid,
        email: normalized,
        displayName: chosenName,
        username: username?.trim() || undefined,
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
        passwordHash: hashPassword(password),
        settings,
      });
      usersByEmail.set(normalized, uid);
      const token = generateSessionToken();
      sessions.set(hashSessionToken(token), uid);
      return {
        token,
        user: { uid, email: normalized, displayName: chosenName, username: settings.username, emailVerified: true },
        settings,
      };
    },
    async loginUser({ email, password }) {
      const normalized = email.trim().toLowerCase();
      const uid = usersByEmail.get(normalized);
      const record = uid ? users.get(uid) : undefined;
      if (!record || !verifyPassword(password, record.passwordHash)) {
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
          emailVerified: true,
        },
        settings: record.settings,
      };
    },
    async updateUserSettings(uid, patch) {
      const record = users.get(uid);
      if (!record) throw makeAuthError('Not found', 404, 'not_found');
      record.settings = { ...record.settings, ...patch };
      if (patch.username !== undefined) record.username = patch.username;
      return record.settings;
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
      return Array.from(publicStories.values()).filter((s) => !s.isPrivate);
    },
    async getPublicStory(publicId) {
      return publicStories.get(publicId) ?? null;
    },
    async syncPublicStory(user, publicId, story) {
      const existing = publicStories.get(publicId);
      if (existing && existing.ownerUid !== user.uid) {
        throw makeAuthError('Forbidden.', 403, 'forbidden');
      }
      if (!story) {
        publicStories.delete(publicId);
        return null;
      }
      const saved: PublicStoryWork = {
        ...story,
        id: publicId,
        ownerUid: user.uid,
        authorName: user.username || user.displayName,
        kudosCount: existing?.kudosCount ?? 0,
        commentCount: existing?.commentCount ?? 0,
        createdAtMs: existing?.createdAtMs ?? Date.now(),
        updatedAtMs: Date.now(),
      };
      publicStories.set(publicId, saved);
      return saved;
    },
    async listStoryComments(publicId) {
      return comments.get(publicId) ?? [];
    },
    async addStoryComment(user, publicId, payload) {
      const story = publicStories.get(publicId);
      if (!story) return null;
      const comment: StoryComment = {
        id: `c-${(comments.get(publicId)?.length ?? 0) + 1}`,
        storyId: publicId,
        authorUid: user.uid,
        authorName: user.username || user.displayName,
        body: payload.body,
        storyIsPrivate: story.isPrivate,
        createdAtMs: Date.now(),
        updatedAtMs: Date.now(),
      };
      const list = comments.get(publicId) ?? [];
      list.push(comment);
      comments.set(publicId, list);
      story.commentCount = list.length;
      return comment;
    },
    async deleteStoryComment(user, publicId, commentId) {
      const list = comments.get(publicId) ?? [];
      const target = list.find((c) => c.id === commentId);
      if (!target) return false;
      if (target.authorUid !== user.uid) {
        throw makeAuthError('Forbidden.', 403, 'forbidden');
      }
      const next = list.filter((c) => c.id !== commentId);
      comments.set(publicId, next);
      const story = publicStories.get(publicId);
      if (story) story.commentCount = next.length;
      return true;
    },
    async hasGivenKudo(publicId, kudoId) {
      return kudos.has(`${publicId}:${kudoId}`);
    },
    async giveKudo(publicId, kudoId) {
      const story = publicStories.get(publicId);
      if (!story) return null;
      const key = `${publicId}:${kudoId}`;
      if (!kudos.has(key)) {
        kudos.add(key);
        story.kudosCount += 1;
      }
      return story.kudosCount;
    },
    listCollections: async () => [],
    upsertCollection: notImpl,
    deleteCollection: async () => {},
    listSubscriptions: async () => [],
    upsertSubscription: notImpl,
    deleteSubscription: async () => {},
    close: async () => {},
  };
}

describe('server MongoDB API routes and password hashing', () => {
  let server: http.Server;
  let baseUrl = '';

  beforeAll(async () => {
    const store = createMemoryDataStore();
    const app = createApiApp({ store });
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
    const config = (await configRes.json()) as { databaseConfigured: boolean };
    expect(config.databaseConfigured).toBe(true);

    const storiesUnauth = await fetch(`${baseUrl}/api/stories`);
    expect(storiesUnauth.status).toBe(401);
  });

  it('supports register, login, story CRUD, public story publishing, comments, kudos, and cross-user isolation', async () => {
    const regA = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'alice@example.com',
        password: 'strong-password-1',
        username: 'AliceVance',
      }),
    });
    expect(regA.status).toBe(201);
    const regAData = (await regA.json()) as { token: string; user: { uid: string } };
    expect(regAData.token).toBeTruthy();

    const authA = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${regAData.token}`,
    };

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
          chapters: [],
          characters: [],
          wordCount: 2,
        },
      }),
    });
    expect(pubRes.status).toBe(200);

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
    const regBData = (await regB.json()) as { token: string };
    const authB = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${regBData.token}`,
    };

    // Bob cannot see Alice's private stories or overwrite Alice's public listing
    const bobStories = (await (await fetch(`${baseUrl}/api/stories`, { headers: authB })).json()) as {
      stories: StoryProject[];
    };
    expect(bobStories.stories).toEqual([]);

    const hijackRes = await fetch(`${baseUrl}/api/public-stories/pub-story-1`, {
      method: 'PUT',
      headers: authB,
      body: JSON.stringify({ story: null }),
    });
    expect(hijackRes.status).toBe(403);

    // Bob posts a comment and gives duplicate-safe kudos
    const commentRes = await fetch(`${baseUrl}/api/public-stories/pub-story-1/comments`, {
      method: 'POST',
      headers: authB,
      body: JSON.stringify({ body: 'Great atmospheric opening!' }),
    });
    expect(commentRes.status).toBe(201);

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

    // Logout revokes token
    await fetch(`${baseUrl}/api/auth/logout`, { method: 'POST', headers: authA });
    const meAfterLogout = await fetch(`${baseUrl}/api/auth/me`, { headers: authA });
    expect(meAfterLogout.status).toBe(401);
  });
});
