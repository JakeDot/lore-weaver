// @vitest-environment node
import http from 'http';
import { AddressInfo } from 'net';
import { MongoClient, ObjectId } from 'mongodb';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApiApp } from '../../server/apiApp';
import { MongoDataStore } from '../../server/mongoStore';
import type { StoryProject } from '../../src/types/story';
import { stripChaptersForCloud, stripTurnsForCloud } from '../../src/utils/cloudSanitize';
import { createPlaygroundStory, PLAYGROUND_STORY_ID } from '../../src/utils/playground';

// Minimal valid 1x1 PNG binary (67 bytes)
const SAMPLE_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const SAMPLE_PNG_BUFFER = Buffer.from(SAMPLE_PNG_BASE64, 'base64');

function buildStory(id: string, title: string, chapterId: string): StoryProject {
  const now = Date.now();
  return {
    id,
    title,
    universe: 'Harry Potter',
    setting: 'Hogwarts Server Room (Port 3000)',
    tone: 'Dry British Wizarding Satire',
    premise: 'A flaky cloud container threatens the Triwizard Deployment.',
    protagonistId: 'char-harry',
    isPrivate: false,
    characters: [
      {
        id: 'char-harry',
        name: 'Harry Potter',
        role: 'Protagonist',
        origin: 'canon',
        summary: 'Debugging a cursed Cloud Run revision.',
        pros: ['Quick under pressure'],
        flaws: ['Skips reading deployment logs'],
        motivation: 'Get port 3000 listening before curfew.',
        voiceAndMannerisms: 'Blunt and earnest.',
        status: 'Healthy',
        location: 'Dungeon Data Center',
        inventory: ['Holly wand', 'Cracked terminal scroll'],
        relationships: [],
        deducedFromContext: false,
      },
    ],
    crossIndex: [
      {
        id: 'ci-1',
        category: 'world_rule',
        title: 'Port 3000 Binding Charm',
        detail: 'Every revision must listen on PORT=3000 before the startup probe expires.',
        tags: ['cloud', 'port-3000'],
        status: 'active',
        introducedAtTurn: 1,
        lastVerifiedTurn: 1,
        pinned: true,
      },
    ],
    turns: [
      {
        id: `turn-${id}-1`,
        turnNumber: 1,
        sceneTitle: 'The Cold Start Chamber',
        location: 'Dungeon Data Center',
        inStoryTime: 'Midnight',
        userAction: null,
        prose: [
          'The enchanted parchment console blinked red: HEALTH_CHECK_CONTAINER_ERROR.',
          'Harry raised his wand toward the humming rack while Hermione muttered over the MongoDB startup latency.',
        ],
        choices: [],
        selectedChoiceId: null,
        activeCharacters: ['Harry Potter'],
        continuityNotes: ['Port 3000 bound immediately'],
        continuityWarning: null,
        timestamp: now,
      },
    ],
    chapters: [
      {
        id: chapterId,
        chapterNumber: 1,
        title: 'The Container of Secrets',
        summary: 'The first deployment faces an unruly health check.',
        turnIds: [`turn-${id}-1`],
        mergedAt: now,
      },
    ],
    savePoints: [],
    updatedAt: now,
  };
}

describe('MongoDB GridFS binary storage & streamlined chapter illustration evaluation', () => {
  let mongod: MongoMemoryServer;
  let store: MongoDataStore;
  let inspectClient: MongoClient;
  let server: http.Server;
  let baseUrl = '';

  const dbName = 'folio_gridfs_test';

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create({
      instance: { dbName },
    });
    const uri = mongod.getUri();
    store = new MongoDataStore(uri, dbName);
    inspectClient = new MongoClient(uri);
    await inspectClient.connect();

    const app = createApiApp({
      store,
      handlers: {
        generateIllustrationImage: async (input) => ({
          imageBase64: SAMPLE_PNG_BASE64,
          mimeType: 'image/png',
          prompt:
            input.customPrompt ||
            'Candlelit stone dungeon filled with brass servers glowing emerald on port 3000.',
          caption:
            input.caption || 'Chapter 01 — The Container of Secrets awakens at midnight.',
          artStyle: input.artStyle || input.stylePreference || 'Editorial ink & watercolor plate',
          continuityChecklist: [
            'Holly wand held in right hand',
            'Port 3000 rune glowing on the terminal',
          ],
          aspectRatio: input.aspectRatio || '16:9',
          modelUsed: 'gemini-3.1-flash-lite-image',
        }),
      },
    });

    server = http.createServer(app);
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  }, 30_000);

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await store.close();
    await inspectClient.close();
    await mongod.stop();
  }, 15_000);

  it('posts multiple stories, generates a chapter illustration into GridFS, streams with ETag/headers, and preserves URLs across cloud sync', async () => {
    // 1. Register two users: author & reader
    const regAuthor = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'author-gridfs@example.com',
        password: 'StrongPassword123!',
        username: 'GridAuthor',
      }),
    });
    expect(regAuthor.status).toBe(201);
    const authorSession = (await regAuthor.json()) as {
      token: string;
      user: { uid: string };
    };

    const regReader = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'reader-gridfs@example.com',
        password: 'StrongPassword123!',
        username: 'GridReader',
      }),
    });
    expect(regReader.status).toBe(201);
    const readerSession = (await regReader.json()) as {
      token: string;
      user: { uid: string };
    };

    const cliStartRes = await fetch(`${baseUrl}/api/auth/cli/device`, { method: 'POST' });
    expect(cliStartRes.status).toBe(201);
    const cliDevice = (await cliStartRes.json()) as {
      deviceCode: string;
      userCode: string;
    };
    const cliAuthorizeRes = await fetch(`${baseUrl}/api/auth/cli/device/authorize`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${readerSession.token}`,
      },
      body: JSON.stringify({ userCode: cliDevice.userCode }),
    });
    expect(cliAuthorizeRes.status).toBe(200);
    const cliTokenRes = await fetch(`${baseUrl}/api/auth/cli/device/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deviceCode: cliDevice.deviceCode }),
    });
    expect(cliTokenRes.status).toBe(200);
    const cliSession = (await cliTokenRes.json()) as { token: string };
    expect(
      (
        await fetch(`${baseUrl}/api/auth/me`, {
          headers: { Authorization: `Bearer ${cliSession.token}` },
        })
      ).status,
    ).toBe(200);

    // 2. Post two stories to MongoDB
    const story1 = buildStory('story-gridfs-1', 'The Container of Secrets', 'ch-gridfs-1');
    const story2 = buildStory('story-gridfs-2', 'Midnight at the Connection Pool', 'ch-gridfs-2');

    for (const st of [story1, story2]) {
      const saveRes = await fetch(`${baseUrl}/api/stories/${st.id}`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authorSession.token}`,
        },
        body: JSON.stringify({
          story: {
            ...st,
            turns: stripTurnsForCloud(st.turns),
            chapters: stripChaptersForCloud(st.chapters ?? []),
          },
        }),
      });
      expect(saveRes.status).toBe(200);
    }

    const listStoriesRes = await fetch(`${baseUrl}/api/stories`, {
      headers: { Authorization: `Bearer ${authorSession.token}` },
    });
    expect(listStoriesRes.status).toBe(200);
    const listed = (await listStoriesRes.json()) as { stories: StoryProject[] };
    expect(listed.stories.length).toBe(2);

    // 3. One-click generate a chapter illustration for story1 -> automatically saved in MongoDB GridFS
    const genRes = await fetch(`${baseUrl}/api/story/illustration-generate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authorSession.token}`,
      },
      body: JSON.stringify({
        snapshot: {
          title: story1.title,
          universe: story1.universe,
          setting: story1.setting,
          tone: story1.tone,
          premise: story1.premise,
          protagonistId: story1.protagonistId,
          turns: story1.turns,
          characters: story1.characters,
          crossIndex: story1.crossIndex,
          chapters: story1.chapters,
        },
        targetKind: 'chapter',
        chapterId: 'ch-gridfs-1',
        storyId: story1.id,
        stylePreference: 'Editorial ink & watercolor plate',
        aspectRatio: '16:9',
      }),
    });
    expect(genRes.status).toBe(200);
    const genBody = (await genRes.json()) as {
      result: {
        url: string;
        mediaId: string;
        storage: string;
        mimeType: string;
        sizeBytes: number;
        caption: string;
        artStyle: string;
        prompt: string;
        continuityChecklist: string[];
      };
    };

    expect(genBody.result.storage).toBe('gridfs');
    expect(genBody.result.mediaId).toMatch(/^[a-f0-9]{24}$/i);
    expect(genBody.result.url).toBe(`/api/media/${genBody.result.mediaId}`);
    expect(genBody.result.mimeType).toBe('image/png');
    expect(genBody.result.sizeBytes).toBe(SAMPLE_PNG_BUFFER.length);
    expect(genBody.result.continuityChecklist.length).toBe(2);

    // Verify GridFS collections (media.files & media.chunks) directly in MongoDB
    const db = inspectClient.db(dbName);
    const fileDoc = await db
      .collection('media.files')
      .findOne({ _id: new ObjectId(genBody.result.mediaId) });
    expect(fileDoc).toBeTruthy();
    expect(fileDoc?.metadata?.ownerUid).toBe(authorSession.user.uid);
    expect(fileDoc?.metadata?.storyId).toBe(story1.id);
    expect(fileDoc?.metadata?.kind).toBe('illustration');

    const chunkCount = await db
      .collection('media.chunks')
      .countDocuments({ files_id: new ObjectId(genBody.result.mediaId) });
    expect(chunkCount).toBe(1);

    // 4. Attach GridFS illustration URL to chapter, sanitize for cloud, persist & publish story
    story1.chapters![0].illustration = {
      id: 'ill-ch-1',
      dataUrl: genBody.result.url,
      mediaId: genBody.result.mediaId,
      storage: 'gridfs',
      sizeBytes: genBody.result.sizeBytes,
      caption: genBody.result.caption,
      artStyle: genBody.result.artStyle,
      promptUsed: genBody.result.prompt,
      source: 'generated',
      createdAt: Date.now(),
    };

    const sanitizedStory1: StoryProject = {
      ...story1,
      turns: stripTurnsForCloud(story1.turns),
      chapters: stripChaptersForCloud(story1.chapters ?? []),
    };
    expect(sanitizedStory1.chapters?.[0]?.illustration?.dataUrl).toBe(genBody.result.url);

    const updateStoryRes = await fetch(`${baseUrl}/api/stories/${story1.id}`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authorSession.token}`,
      },
      body: JSON.stringify({ story: sanitizedStory1 }),
    });
    expect(updateStoryRes.status).toBe(200);

    const publishRes = await fetch(`${baseUrl}/api/public-stories/pub-gridfs-1`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authorSession.token}`,
      },
      body: JSON.stringify({
        story: {
          sourceStoryId: story1.id,
          title: story1.title,
          universe: story1.universe,
          setting: story1.setting,
          tone: story1.tone,
          premise: story1.premise,
          isPrivate: false,
          tags: {
            rating: 'General Audiences',
            warnings: ['No Archive Warnings Apply'],
            categories: ['Gen'],
            fandoms: ['Harry Potter'],
            relationships: [],
            characters: ['Harry Potter'],
            freeforms: ['Cloud Run', 'GridFS'],
          },
          turns: sanitizedStory1.turns,
          chapters: sanitizedStory1.chapters,
          characters: sanitizedStory1.characters,
          wordCount: 42,
        },
      }),
    });
    expect(publishRes.status).toBe(200);

    const targetCommentRes = await fetch(
      `${baseUrl}/api/public-stories/pub-gridfs-1/comments`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${readerSession.token}`,
        },
        body: JSON.stringify({
          body: 'The first turn opens beautifully.',
          targetType: 'turn',
          targetId: story1.turns[0].id,
        }),
      },
    );
    expect(targetCommentRes.status).toBe(201);
    const targetCommentsRes = await fetch(
      `${baseUrl}/api/public-stories/pub-gridfs-1/comments?targetType=scene&targetId=${story1.turns[0].id}`,
      { headers: { Authorization: `Bearer ${readerSession.token}` } },
    );
    const targetComments = (await targetCommentsRes.json()) as { comments: Array<{ targetId?: string }> };
    expect(targetComments.comments).toHaveLength(1);
    expect(targetComments.comments[0].targetId).toBe(story1.turns[0].id);

    const targetKudoRes = await fetch(`${baseUrl}/api/public-stories/pub-gridfs-1/kudos`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${readerSession.token}`,
      },
      body: JSON.stringify({
        targetType: 'scene',
        targetId: story1.turns[0].id,
      }),
    });
    expect((await targetKudoRes.json() as { kudosCount: number }).kudosCount).toBe(1);
    const targetKudoSummary = await fetch(
      `${baseUrl}/api/public-stories/pub-gridfs-1/kudos?targetType=turn&targetId=${story1.turns[0].id}`,
      { headers: { Authorization: `Bearer ${readerSession.token}` } },
    );
    expect(await targetKudoSummary.json()).toEqual({ kudosCount: 1, hasGiven: true });

    const targetReactionRes = await fetch(
      `${baseUrl}/api/public-stories/pub-gridfs-1/reactions`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${readerSession.token}`,
        },
        body: JSON.stringify({
          reactionKey: 'spark',
          targetType: 'chapter',
          targetId: 'ch-gridfs-1',
        }),
      },
    );
    expect(
      ((await targetReactionRes.json()) as { counts: Record<string, number> }).counts.spark,
    ).toBe(1);

    // Fetch public story back and confirm chapter illustration URL survived intact
    const getPublicRes = await fetch(`${baseUrl}/api/public-stories/pub-gridfs-1`);
    expect(getPublicRes.status).toBe(200);
    const pubPayload = (await getPublicRes.json()) as {
      story: { chapters: Array<{ illustration?: { dataUrl?: string; mediaId?: string } }> };
    };
    expect(pubPayload.story.chapters[0]?.illustration?.dataUrl).toBe(genBody.result.url);
    expect(pubPayload.story.chapters[0]?.illustration?.mediaId).toBe(genBody.result.mediaId);

    // 5. Stream the binary back from GET /api/media/:mediaId and verify security/caching headers
    const downloadRes = await fetch(`${baseUrl}${genBody.result.url}`);
    expect(downloadRes.status).toBe(200);
    expect(downloadRes.headers.get('content-type')).toBe('image/png');
    expect(downloadRes.headers.get('x-content-type-options')).toBe('nosniff');
    expect(downloadRes.headers.get('content-security-policy')).toContain("default-src 'none'");
    expect(downloadRes.headers.get('cache-control')).toContain('immutable');
    const etag = downloadRes.headers.get('etag');
    expect(etag).toBeTruthy();

    const downloadedBytes = Buffer.from(await downloadRes.arrayBuffer());
    expect(downloadedBytes.equals(SAMPLE_PNG_BUFFER)).toBe(true);

    // Conditional GET returns 304 Not Modified
    const cachedRes = await fetch(`${baseUrl}${genBody.result.url}`, {
      headers: { 'If-None-Match': etag! },
    });
    expect(cachedRes.status).toBe(304);

    // 6. Test user binary upload via POST /api/media + list via GET /api/media
    const uploadRes = await fetch(`${baseUrl}/api/media`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authorSession.token}`,
      },
      body: JSON.stringify({
        dataUrl: `data:image/png;base64,${SAMPLE_PNG_BASE64}`,
        filename: 'chapter-plate.png',
        storyId: story2.id,
        kind: 'upload',
      }),
    });
    expect(uploadRes.status).toBe(201);
    const uploaded = (await uploadRes.json()) as {
      media: { id: string; url: string; mimeType: string; sizeBytes: number };
    };
    expect(uploaded.media.mimeType).toBe('image/png');
    expect(uploaded.media.sizeBytes).toBe(SAMPLE_PNG_BUFFER.length);

    const listMediaRes = await fetch(`${baseUrl}/api/media`, {
      headers: { Authorization: `Bearer ${authorSession.token}` },
    });
    expect(listMediaRes.status).toBe(200);
    const mediaList = (await listMediaRes.json()) as { media: Array<{ id: string }> };
    expect(mediaList.media.length).toBe(2);

    // 7. Security checks: reject SVG XSS attempt, corrupted binary, malformed ID, unauthenticated upload, unauthorized delete
    const svgRes = await fetch(`${baseUrl}/api/media`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authorSession.token}`,
      },
      body: JSON.stringify({
        dataUrl: `data:image/svg+xml;base64,${Buffer.from('<svg onload="alert(1)"></svg>').toString('base64')}`,
        filename: 'xss.svg',
      }),
    });
    expect(svgRes.status).toBe(400);

    const fakePngRes = await fetch(`${baseUrl}/api/media`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authorSession.token}`,
      },
      body: JSON.stringify({
        dataUrl: `data:image/png;base64,${Buffer.from('<html>not a png</html>').toString('base64')}`,
        filename: 'spoof.png',
      }),
    });
    expect(fakePngRes.status).toBe(400);

    const unauthUpload = await fetch(`${baseUrl}/api/media`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        dataUrl: `data:image/png;base64,${SAMPLE_PNG_BASE64}`,
      }),
    });
    expect(unauthUpload.status).toBe(401);

    const badIdRes = await fetch(`${baseUrl}/api/media/not-a-valid-objectid`);
    expect(badIdRes.status).toBe(400);

    // Reader cannot delete Author's GridFS image
    const forbiddenDel = await fetch(`${baseUrl}/api/media/${uploaded.media.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${readerSession.token}` },
    });
    expect(forbiddenDel.status).toBe(403);

    // Author deletes their uploaded image -> removed from GridFS files & chunks
    const ownerDel = await fetch(`${baseUrl}/api/media/${uploaded.media.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${authorSession.token}` },
    });
    expect(ownerDel.status).toBe(200);

    const afterDelGet = await fetch(`${baseUrl}/api/media/${uploaded.media.id}`);
    expect(afterDelGet.status).toBe(404);

    const remainingChunks = await db
      .collection('media.chunks')
      .countDocuments({ files_id: new ObjectId(uploaded.media.id) });
    expect(remainingChunks).toBe(0);
  }, 30_000);

  it('persists concurrent public Playground turns with distinct ordered numbers', async () => {
    const seed = await store.getPublicStory(PLAYGROUND_STORY_ID);
    expect(seed?.isPlayground).toBe(true);

    const responses = await Promise.all([
      fetch(`${baseUrl}/api/public-stories/${PLAYGROUND_STORY_ID}/turns`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ body: 'First public continuation.' }),
      }),
      fetch(`${baseUrl}/api/public-stories/${PLAYGROUND_STORY_ID}/turns`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ body: 'Second public continuation.' }),
      }),
    ]);
    expect(responses.map((response) => response.status)).toEqual([201, 201]);

    const story = await store.getPublicStory(PLAYGROUND_STORY_ID);
    expect(story?.turns.map((turn) => turn.turnNumber)).toEqual([1, 2, 3]);
    const ipGuestNames = story?.turns.slice(1).map((turn) => turn.authorName) ?? [];
    expect(ipGuestNames[0]).toMatch(/^Guest![a-f0-9]{10}$/);
    expect(ipGuestNames[1]).toBe(ipGuestNames[0]);
    expect(story?.turns.slice(1).map((turn) => turn.prose[0])).toEqual(
      expect.arrayContaining(['First public continuation.', 'Second public continuation.']),
    );

    const passwordTurn = async (text: string) =>
      fetch(`${baseUrl}/api/public-stories/${PLAYGROUND_STORY_ID}/turns`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ body: text, password: 'a stable guest phrase' }),
      });
    expect((await passwordTurn('Tripcode turn one.')).status).toBe(201);
    expect((await passwordTurn('Tripcode turn two.')).status).toBe(201);
    const updatedStory = await store.getPublicStory(PLAYGROUND_STORY_ID);
    const tripcodeTurns = updatedStory?.turns.slice(-2) ?? [];
    expect(tripcodeTurns[0]?.authorName).toMatch(/^Guest!![a-f0-9]{10}$/);
    expect(tripcodeTurns[1]?.authorName).toBe(tripcodeTurns[0]?.authorName);
    expect(JSON.stringify(updatedStory)).not.toContain('a stable guest phrase');
  }, 30_000);

  it('requires accounts for Open turns, permits Universe guests, and preserves closed turns', async () => {
    const account = await store.registerUser({
      email: 'open-story-owner@example.com',
      password: 'StrongPassword123!',
      displayName: 'Open Story Owner',
    });
    const seed = createPlaygroundStory();
    const openStory = {
      sourceStoryId: 'open-story-source',
      authorName: account.user.displayName,
      title: 'A Shared Chronicle',
      universe: seed.universe,
      setting: seed.setting,
      tone: seed.tone,
      premise: seed.premise,
      isPrivate: false,
      isOpen: true,
      isUniverse: false,
      tags: seed.tags,
      turns: seed.turns,
      chapters: [],
      characters: [],
      wordCount: seed.wordCount,
    };
    const publicId = 'open-story-gridfs';
    await store.syncPublicStory(account.user, publicId, openStory);

    const response = await fetch(`${baseUrl}/api/public-stories/${publicId}/turns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ body: 'A guest must sign in to contribute here.' }),
    });
    expect(response.status).toBe(401);

    const signedInResponse = await fetch(
      `${baseUrl}/api/public-stories/${publicId}/turns`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${account.token}`,
        },
        body: JSON.stringify({
          body: 'A signed-in reader contributes to the Open story.',
        }),
      },
    );
    expect(signedInResponse.status).toBe(201);
    const contributedStory = await store.getPublicStory(publicId);
    expect(contributedStory?.turns.map((turn) => turn.turnNumber)).toEqual([1, 2]);
    expect(contributedStory?.turns[1].authorName).toBe('Open Story Owner');

    const universeId = 'universe-story-gridfs';
    await store.syncPublicStory(account.user, universeId, {
      ...openStory,
      isOpen: false,
      isUniverse: true,
      sourceStoryId: 'universe-story-source',
      title: 'A Universe Chronicle',
    });
    const universeResponse = await fetch(
      `${baseUrl}/api/public-stories/${universeId}/turns`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ body: 'A guest contributes to the Universe story.' }),
      },
    );
    expect(universeResponse.status).toBe(201);
    const universeStory = await store.getPublicStory(universeId);
    expect(universeStory?.isUniverse).toBe(true);
    expect(universeStory?.turns[1].authorName).toMatch(/^Guest![a-f0-9]{10}$/);

    await store.syncPublicStory(account.user, publicId, {
      ...openStory,
      isOpen: false,
    });
    const closedStory = await store.getPublicStory(publicId);
    expect(closedStory?.isOpen).toBe(false);
    expect(closedStory?.turns.map((turn) => turn.turnNumber)).toEqual([1, 2]);
    await expect(
      store.addCommunityStoryTurn(publicId, null, {
        sceneTitle: '',
        body: 'This contribution should be refused.',
        ipAddress: '203.0.113.8',
      }),
    ).rejects.toMatchObject({ status: 401 });

    expect(await store.deletePublicStory(account.user, publicId)).toBe(true);
    expect(
      await inspectClient
        .db(dbName)
        .collection('playgroundTurns')
        .countDocuments({ storyId: publicId }),
    ).toBe(0);
  }, 30_000);
});
