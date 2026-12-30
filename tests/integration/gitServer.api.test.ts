// @vitest-environment node
import { execFile } from 'child_process';
import fs from 'fs';
import http from 'http';
import { AddressInfo } from 'net';
import os from 'os';
import path from 'path';
import { promisify } from 'util';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApiApp } from '../../server/apiApp';
import { MongoDataStore } from '../../server/mongoStore';
import type { StoryProject } from '../../src/types/story';

const execFileAsync = promisify(execFile);

// Minimal valid 1x1 PNG binary (67 bytes)
const SAMPLE_PNG_BUFFER = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64',
);

const SAMPLE_SVG_BUFFER = Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg"><script>alert("xss")</script></svg>',
  'utf8',
);

function buildSampleProject(id: string, title: string, isPrivate: boolean): StoryProject {
  const now = Date.now();
  return {
    id,
    title,
    universe: 'Arcane Archives',
    setting: 'The Glass Athenaeum',
    tone: 'Atmospheric',
    premise: 'A chronicler discovers a vault where every revision leaves a hash.',
    protagonistId: 'char-1',
    isPrivate,
    characters: [
      {
        id: 'char-1',
        name: 'Lyra Vance',
        role: 'Protagonist',
        origin: 'original',
        summary: 'Keeps the glass indices.',
        pros: ['Observant'],
        flaws: ['Stubborn'],
        motivation: 'Preserve the true chronology.',
        voiceAndMannerisms: 'Measured and dry.',
        status: 'Healthy',
        location: 'Vault Nine',
        inventory: ['Brass key'],
        relationships: [],
        deducedFromContext: false,
      },
    ],
    crossIndex: [],
    turns: [
      {
        id: `${id}-turn-1`,
        turnNumber: 1,
        sceneTitle: 'The First Entry',
        location: 'Vault Nine',
        inStoryTime: 'Midnight',
        userAction: 'Open the iron ledger',
        prose: [
          'Lantern light spilled across the slate floor.',
          'Someone had written <script>alert(1)</script> in the margin—yet the ink stayed harmless.',
        ],
        choices: [],
        selectedChoiceId: null,
        activeCharacters: ['Lyra Vance'],
        continuityNotes: [],
        continuityWarning: null,
        timestamp: now,
      },
    ],
    chapters: [
      {
        id: `${id}-ch-1`,
        chapterNumber: 1,
        title: 'The Ledger of Hashes',
        summary: 'Lyra opens the sealed ledger at midnight.',
        turnIds: [`${id}-turn-1`],
        mergedAt: now,
      },
    ],
    savePoints: [
      {
        id: `sp-${id}-1`,
        label: 'Initial Draft',
        createdAt: now,
        turnNumber: 1,
        sceneTitle: 'The First Entry',
        snapshot: {
          turns: [],
          chapters: [],
          characters: [],
          crossIndex: [],
          title,
          universe: 'Arcane Archives',
          setting: 'The Glass Athenaeum',
          tone: 'Atmospheric',
          premise: 'A chronicler discovers a vault where every revision leaves a hash.',
          protagonistId: 'char-1',
        },
      },
    ],
    updatedAt: now,
  };
}

async function runGit(
  cwd: string,
  args: string[],
  envExtra?: Record<string, string>,
): Promise<string> {
  const { stdout } = await execFileAsync('git', args, {
    cwd,
    encoding: 'utf8',
    timeout: 15_000,
    env: {
      ...process.env,
      GIT_TERMINAL_PROMPT: '0',
      GIT_AUTHOR_NAME: 'Test Chronicler',
      GIT_AUTHOR_EMAIL: 'author@example.com',
      GIT_COMMITTER_NAME: 'Test Chronicler',
      GIT_COMMITTER_EMAIL: 'author@example.com',
      ...envExtra,
    },
  });
  return stdout;
}

describe('Git Server, /<git-hash> Content Addressing, and Snape CLI', () => {
  let mongoServer: MongoMemoryServer;
  let store: MongoDataStore;
  let server: http.Server;
  let baseUrl: string;
  let authedBaseUrl: string;
  let tmpRoot: string;

  let authorToken = '';
  let authorUid = '';
  let otherToken = '';

  const authorEmail = 'git-author@example.com';
  const authorPassword = 'LongSecurePassword123!';

  beforeAll(async () => {
    mongoServer = await MongoMemoryServer.create();
    store = new MongoDataStore(mongoServer.getUri(), 'lore_weaver_git_test');

    const author = await store.registerUser({
      email: authorEmail,
      password: authorPassword,
      displayName: 'Git Author',
    });
    authorToken = author.token;
    authorUid = author.user.uid;

    const other = await store.registerUser({
      email: 'other-reader@example.com',
      password: 'OtherSecurePassword123!',
      displayName: 'Other Reader',
    });
    otherToken = other.token;

    // Seed one public story (with GridFS cover) and one private story for author
    const coverMedia = await store.uploadMedia({
      buffer: SAMPLE_PNG_BUFFER,
      mimeType: 'image/png',
      filename: 'cover.png',
      ownerUid: authorUid,
      storyId: 'proj-glass-vault',
      kind: 'cover',
    });

    const pubProj = buildSampleProject('proj-glass-vault', 'The Glass Vault', false);
    pubProj.coverImage = `/api/media/${coverMedia.id}`;
    pubProj.publicStoryId = 'pub-glass-vault';
    await store.upsertStory(authorUid, pubProj);

    await store.syncPublicStory(
      {
        uid: authorUid,
        email: authorEmail,
        displayName: 'Git Author',
        role: 'user',
        emailVerified: true,
      },
      'pub-glass-vault',
      {
        sourceStoryId: pubProj.id,
        title: pubProj.title,
        universe: pubProj.universe,
        setting: pubProj.setting,
        tone: pubProj.tone,
        premise: pubProj.premise,
        coverImage: pubProj.coverImage,
        isPrivate: false,
        tags: {
          rating: 'General Audiences',
          warnings: ['No Archive Warnings Apply'],
          categories: ['Gen'],
          fandoms: [pubProj.universe],
          relationships: [],
          characters: ['Lyra Vance'],
          freeforms: [],
        },
        turns: pubProj.turns,
        chapters: pubProj.chapters ?? [],
        characters: pubProj.characters,
        wordCount: 24,
      },
    );

    const privProj = buildSampleProject('proj-secret-diary', 'Secret Vault Diary', true);
    await store.upsertStory(authorUid, privProj);

    const app = createApiApp({
      store,
      disableRateLimiting: true,
    });

    server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const { port } = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${port}`;
    authedBaseUrl = `http://${encodeURIComponent(authorEmail)}:${encodeURIComponent(authorPassword)}@127.0.0.1:${port}`;
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'lw-git-test-'));
  }, 60_000);

  afterAll(async () => {
    if (tmpRoot) fs.rmSync(tmpRoot, { recursive: true, force: true });
    if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
    if (store) await store.close();
    if (mongoServer) await mongoServer.stop();
  });

  it('clones /site.git with real git CLI, passes git fsck, and renders Markdown & binary blobs at /<git-hash>', async () => {
    const cloneDir = path.join(tmpRoot, 'site-clone');
    await runGit(tmpRoot, ['clone', `${baseUrl}/site.git`, cloneDir]);

    // Repository integrity check
    const fsckOut = await runGit(cloneDir, ['fsck', '--full']);
    expect(fsckOut).not.toContain('error:');
    expect(fsckOut).not.toContain('missing');

    // Bundled files & Markdown structure exist
    expect(fs.existsSync(path.join(cloneDir, 'README.md'))).toBe(true);
    expect(fs.existsSync(path.join(cloneDir, 'snape'))).toBe(true);
    expect(fs.existsSync(path.join(cloneDir, 'snape.cmd'))).toBe(true);

    const storyDir = path.join(cloneDir, 'stories', 'the-glass-vault');
    const storyMdPath = path.join(storyDir, 'STORY.md');
    expect(fs.existsSync(storyMdPath)).toBe(true);

    const turnFiles = fs.readdirSync(path.join(storyDir, 'turns'));
    expect(turnFiles.length).toBe(1);
    const turnPath = path.join(storyDir, 'turns', turnFiles[0]);

    const chapterFiles = fs.readdirSync(path.join(storyDir, 'chapters'));
    expect(chapterFiles.length).toBe(1);
    const chapterPath = path.join(storyDir, 'chapters', chapterFiles[0]);

    const assetFiles = fs.readdirSync(path.join(storyDir, 'assets'));
    expect(assetFiles.length).toBeGreaterThanOrEqual(1);
    const coverPath = path.join(storyDir, 'assets', assetFiles[0]);

    // Compute exact Git hashes via git hash-object and fetch directly at /<git-hash>
    const storyHash = (await runGit(cloneDir, ['hash-object', storyMdPath])).trim();
    const chapterHash = (await runGit(cloneDir, ['hash-object', chapterPath])).trim();
    const turnHash = (await runGit(cloneDir, ['hash-object', turnPath])).trim();
    const coverHash = (await runGit(cloneDir, ['hash-object', coverPath])).trim();
    const headHash = (await runGit(cloneDir, ['rev-parse', 'HEAD'])).trim();

    // 1. Turn Markdown renders as normal HTML in browser with XSS escaped
    const turnHtmlRes = await fetch(`${baseUrl}/${turnHash}`, {
      headers: { Accept: 'text/html' },
    });
    expect(turnHtmlRes.status).toBe(200);
    expect(turnHtmlRes.headers.get('content-type')).toContain('text/html');
    expect(turnHtmlRes.headers.get('x-content-type-options')).toBe('nosniff');
    const turnHtml = await turnHtmlRes.text();
    expect(turnHtml).toContain('The First Entry');
    expect(turnHtml).toContain('Lantern light spilled across the slate floor.');
    expect(turnHtml).not.toContain('<script>alert(1)</script>');
    expect(turnHtml).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');

    // 2. ?raw=1 returns exact Markdown bytes + ETag 304 works
    const turnRawRes = await fetch(`${baseUrl}/${turnHash}?raw=1`);
    expect(turnRawRes.status).toBe(200);
    expect(turnRawRes.headers.get('content-type')).toContain('text/markdown');
    const turnRawText = await turnRawRes.text();
    expect(turnRawText).toBe(fs.readFileSync(turnPath, 'utf8'));

    const notModRes = await fetch(`${baseUrl}/${turnHash}?raw=1`, {
      headers: { 'If-None-Match': `"${turnHash}"` },
    });
    expect(notModRes.status).toBe(304);

    // 3. Story and Chapter render normally in browser
    const storyHtmlRes = await fetch(`${baseUrl}/${storyHash}`, { headers: { Accept: 'text/html' } });
    expect(storyHtmlRes.status).toBe(200);
    expect(await storyHtmlRes.text()).toContain('The Glass Vault');

    const chHtmlRes = await fetch(`${baseUrl}/${chapterHash}`, { headers: { Accept: 'text/html' } });
    expect(chHtmlRes.status).toBe(200);
    expect(await chHtmlRes.text()).toContain('The Ledger of Hashes');

    // 4. Cover binary PNG serves inline at /<coverHash> with immutable cache
    const coverRes = await fetch(`${baseUrl}/${coverHash}`);
    expect(coverRes.status).toBe(200);
    expect(coverRes.headers.get('content-type')).toBe('image/png');
    expect(coverRes.headers.get('cache-control')).toContain('immutable');
    const coverBytes = Buffer.from(await coverRes.arrayBuffer());
    expect(coverBytes.equals(SAMPLE_PNG_BUFFER)).toBe(true);

    // 5. Commit & ?format=json inspection work at /<headHash>
    const commitJsonRes = await fetch(`${baseUrl}/${headHash}?format=json`);
    expect(commitJsonRes.status).toBe(200);
    const commitJson = (await commitJsonRes.json()) as { hash: string; type: string };
    expect(commitJson.hash).toBe(headHash);
    expect(commitJson.type).toBe('commit');
  });

  it('rejects unauthenticated push, accepts authenticated push of binary files & Markdown edits, and versions Turns', async () => {
    // Unauthenticated info/refs for git-receive-pack returns 401 Basic challenge
    const unauthRes = await fetch(`${baseUrl}/site.git/info/refs?service=git-receive-pack`);
    expect(unauthRes.status).toBe(401);
    expect(unauthRes.headers.get('www-authenticate')).toContain('Basic');

    const workDir = path.join(tmpRoot, 'push-clone');
    await runGit(tmpRoot, ['clone', `${authedBaseUrl}/site.git`, workDir]);

    // 1. Add binary PNG and dangerous SVG under files/
    const filesDir = path.join(workDir, 'files');
    fs.mkdirSync(filesDir, { recursive: true });
    const pngPath = path.join(filesDir, 'badge.png');
    const svgPath = path.join(filesDir, 'xss.svg');
    fs.writeFileSync(pngPath, SAMPLE_PNG_BUFFER);
    fs.writeFileSync(svgPath, SAMPLE_SVG_BUFFER);

    // 2. Edit Turn 1 prose in Markdown to verify Turn versioning on push
    const turnDir = path.join(workDir, 'stories', 'the-glass-vault', 'turns');
    const turnFile = path.join(turnDir, fs.readdirSync(turnDir)[0]);
    const originalMd = fs.readFileSync(turnFile, 'utf8');
    fs.writeFileSync(
      turnFile,
      originalMd.replace(
        'Lantern light spilled across the slate floor.',
        'Silver lantern light spilled across the obsidian floor after git push.',
      ),
      'utf8',
    );

    await runGit(workDir, ['add', '-A']);
    await runGit(workDir, ['commit', '-m', 'Add binary assets and revise Turn 1']);
    await runGit(workDir, ['push', 'origin', 'main']);

    // Verify PNG serves inline at /<pngHash>
    const pngHash = (await runGit(workDir, ['hash-object', pngPath])).trim();
    const pngRes = await fetch(`${baseUrl}/${pngHash}`);
    expect(pngRes.status).toBe(200);
    expect(pngRes.headers.get('content-type')).toBe('image/png');
    expect(Buffer.from(await pngRes.arrayBuffer()).equals(SAMPLE_PNG_BUFFER)).toBe(true);

    // Verify SVG is forced to safe download (never rendered inline as image/svg+xml)
    const svgHash = (await runGit(workDir, ['hash-object', svgPath])).trim();
    const svgRes = await fetch(`${baseUrl}/${svgHash}`);
    expect(svgRes.status).toBe(200);
    expect(svgRes.headers.get('content-type')).toBe('application/octet-stream');
    expect(svgRes.headers.get('content-disposition')).toContain('attachment');

    // Verify edited Turn automatically created a new version in MongoDB
    const updatedStories = await store.listStories(authorUid);
    const updatedVault = updatedStories.find((s) => s.id === 'proj-glass-vault');
    expect(updatedVault).toBeDefined();
    expect(updatedVault!.turns[0].prose[0]).toContain('obsidian floor after git push');
    expect(updatedVault!.turns[0].versions?.length).toBeGreaterThanOrEqual(2);
  });

  it('enforces strict privacy isolation on /git/my.git and private /<git-hash> objects', async () => {
    const anonMy = await fetch(`${baseUrl}/git/my.git/info/refs?service=git-upload-pack`);
    expect(anonMy.status).toBe(401);

    const myDir = path.join(tmpRoot, 'my-clone');
    await runGit(tmpRoot, ['clone', `${authedBaseUrl}/git/my.git`, myDir]);

    const secretStoryMd = path.join(myDir, 'stories', 'secret-vault-diary', 'STORY.md');
    expect(fs.existsSync(secretStoryMd)).toBe(true);
    const secretHash = (await runGit(myDir, ['hash-object', secretStoryMd])).trim();

    // Anonymous viewer gets 404 on private hash
    const anonBlobRes = await fetch(`${baseUrl}/${secretHash}`);
    expect(anonBlobRes.status).toBe(404);

    // Another signed-in user gets 404 on private hash
    const otherBlobRes = await fetch(`${baseUrl}/${secretHash}`, {
      headers: { Authorization: `Bearer ${otherToken}` },
    });
    expect(otherBlobRes.status).toBe(404);

    // Owner gets 200 and rendered Markdown
    const ownerBlobRes = await fetch(`${baseUrl}/${secretHash}`, {
      headers: { Authorization: `Bearer ${authorToken}`, Accept: 'text/html' },
    });
    expect(ownerBlobRes.status).toBe(200);
    expect(await ownerBlobRes.text()).toContain('Secret Vault Diary');
  });

  it('serves polyglot Snape CLI at /snape and /snape.cmd and executes sub-object workflow end-to-end', async () => {
    // Direct HTTP download checks for both /snape.sh and /snape
    const unixShRes = await fetch(`${baseUrl}/snape.sh`);
    expect(unixShRes.status).toBe(200);
    const unixShText = await unixShRes.text();
    expect(unixShText).toContain('__SNAPE_BATCH_BLOCK__');
    expect(unixShText).not.toContain('\r\n');

    const unixRes = await fetch(`${baseUrl}/snape`);
    expect(unixRes.status).toBe(200);
    const unixText = await unixRes.text();
    expect(unixText).toContain('__SNAPE_BATCH_BLOCK__');

    const winRes = await fetch(`${baseUrl}/snape.cmd`);
    expect(winRes.status).toBe(200);
    const winText = await winRes.text();
    expect(winText).toContain('\r\n');
    expect(winText).toContain('# __SNAPE_PS_START__');
    expect(winText).not.toContain('??'); // PowerShell 5.1 compatibility check

    // Run the bundled ./snape.sh CLI inside a real cloned repository
    const snapeWork = path.join(tmpRoot, 'snape-clone');
    await runGit(tmpRoot, ['clone', `${authedBaseUrl}/site.git`, snapeWork]);

    const snapeBin = path.join(snapeWork, 'snape.sh');
    expect(fs.existsSync(snapeBin)).toBe(true);
    fs.chmodSync(snapeBin, 0o755);

    const runSnape = async (args: string[], cwd = snapeWork): Promise<string> => {
      const { stdout } = await execFileAsync(snapeBin, args, {
        cwd,
        encoding: 'utf8',
        timeout: 15_000,
        env: {
          ...process.env,
          GIT_TERMINAL_PROMPT: '0',
          GIT_AUTHOR_NAME: 'Severus Chronicler',
          GIT_AUTHOR_EMAIL: 'snape@example.com',
          GIT_COMMITTER_NAME: 'Severus Chronicler',
          GIT_COMMITTER_EMAIL: 'snape@example.com',
        },
      });
      return stdout;
    };

    // 1. Git passthrough in snape: run `snape status` and `snape log`
    const statusOut = await runSnape(['status']);
    expect(statusOut).toContain('On branch main');

    // 2. Clone an individual story directly using `snape clone <url>`
    const storyCloneTarget = path.join(tmpRoot, 'glass-story-clone');
    const cloneOut = await runSnape(
      ['clone', `${authedBaseUrl}/the-glass-vault`, storyCloneTarget],
      tmpRoot,
    );
    expect(cloneOut).toContain('Successfully cloned the-glass-vault');
    expect(fs.existsSync(path.join(storyCloneTarget, 'STORY.md'))).toBe(true);
    expect(fs.existsSync(path.join(storyCloneTarget, 'turns'))).toBe(true);

    // 3. List existing stories in site clone
    const lsOut = await runSnape(['ls']);
    expect(lsOut).toContain('the-glass-vault');

    // 4. Create story -> chapter -> turn sub-objects with auto-commit
    const newStoryOut = await runSnape(['new', 'story', 'potions-notes', 'Half-Blood Potions']);
    expect(newStoryOut).toContain('stories/potions-notes/STORY.md');
    expect(newStoryOut).toContain('Committed to story repo (potions-notes)');

    const newChOut = await runSnape([
      'new',
      'chapter',
      'potions-notes',
      '1',
      'Advanced Potion-Making',
    ]);
    expect(newChOut).toContain('chapter-01-advanced-potion-making.md');

    const newTurnOut = await runSnape([
      'new',
      'turn',
      'potions-notes',
      '2',
      'Margin Notes',
      '--chapter',
      '1',
    ]);
    expect(newTurnOut).toContain('Linked proj-potions-notes-turn-2 into chapter 1');
    expect(newTurnOut).toContain('Committed to story repo (potions-notes)');

    // 5. Attach a binary PNG to Turn 2
    const sampleArt = path.join(tmpRoot, 'cauldron.png');
    fs.writeFileSync(sampleArt, SAMPLE_PNG_BUFFER);
    const attachOut = await runSnape(['attach', 'potions-notes', sampleArt, '--turn', '2']);
    expect(attachOut).toContain('Linked illustration into');

    // 6. Inspect hierarchy & hash
    const treeOut = await runSnape(['tree', 'potions-notes']);
    expect(treeOut).toContain('CHAPTERS');
    expect(treeOut).toContain('chapter-01');
    expect(treeOut).toContain('-> turn-02');
    expect(treeOut).toContain('cauldron.png');

    const turn2HashOut = (await runSnape(['hash', 'potions-notes/turn-02']))
      .trim()
      .split('\n')[0]
      .trim();
    expect(turn2HashOut).toMatch(/^[0-9a-f]{40}$/);

    // 7. Verify story commit log via `snape log`
    const storyLogOut = await runSnape(['log', 'potions-notes']);
    expect(storyLogOut).toContain('Add Turn 02: Margin Notes');
    expect(storyLogOut).toContain('Initialize story potions-notes');

    // 8. Create Save Point tag and sync to live Git server
    await runSnape(['savepoint', 'potions-notes', 'v1-draft', 'First Potions Save Point']);
    const syncOut = await runSnape(['sync']);
    expect(syncOut).toContain('Synced HEAD:');

    // 9. Verify pushed turn renders normally in browser at /<turn2HashOut> and story synced to MongoDB
    const turn2Res = await fetch(`${baseUrl}/${turn2HashOut}`, {
      headers: { Accept: 'text/html' },
    });
    expect(turn2Res.status).toBe(200);
    const turn2Html = await turn2Res.text();
    expect(turn2Html).toContain('Margin Notes');

    const publicStories = await store.listPublicStories();
    const pushedPotions = publicStories.find((s) => s.title === 'Half-Blood Potions');
    expect(pushedPotions).toBeDefined();
    expect(pushedPotions!.chapters.length).toBe(1);
    expect(pushedPotions!.turns.length).toBe(2);

    // Verify Save Point Git tag is advertised by the server
    const refsRes = await fetch(`${baseUrl}/site.git/info/refs?service=git-upload-pack`);
    const refsText = await refsRes.text();
    expect(refsText).toContain('refs/tags/potions-notes/v1-draft');
  });

  it('generates offline text, markdown, html, icon/illustration PNG & SVG assets, and illustrated turns via snape gen', async () => {
    const { zlib } = await import('node:zlib').then((m) => ({ zlib: m }));
    const snapeWork = path.join(tmpRoot, 'snape-gen-work');
    await runGit(tmpRoot, ['clone', `${authedBaseUrl}/site.git`, snapeWork]);

    const snapeBin = path.join(snapeWork, 'snape.sh');
    fs.chmodSync(snapeBin, 0o755);

    const runSnape = async (args: string[], cwd = snapeWork): Promise<string> => {
      const { stdout } = await execFileAsync(snapeBin, args, {
        cwd,
        encoding: 'utf8',
        timeout: 20_000,
        env: {
          ...process.env,
          GIT_TERMINAL_PROMPT: '0',
          GIT_AUTHOR_NAME: 'Severus Chronicler',
          GIT_AUTHOR_EMAIL: 'snape@example.com',
          GIT_COMMITTER_NAME: 'Severus Chronicler',
          GIT_COMMITTER_EMAIL: 'snape@example.com',
        },
      });
      return stdout;
    };

    // 1. Model capability & corpus inspection
    const modelOut = await runSnape(['model']);
    expect(modelOut).toContain('Snape Local Generative Engine');
    expect(modelOut).toContain('Vocabulary size:');

    // 2. Deterministic plain text generation trained on workspace stories
    const txtOut1 = await runSnape(['gen', 'text', 'obsidian lantern cellar', '--words', '45', '--seed', '77']);
    const txtOut2 = await runSnape(['gen', 'text', 'obsidian lantern cellar', '--words', '45', '--seed', '77']);
    expect(txtOut1).toBe(txtOut2);
    expect(txtOut1.trim().split(/\s+/).length).toBeGreaterThanOrEqual(25);

    // 3. Structured Markdown generation with frontmatter & motif bullets
    const mdPath = path.join(snapeWork, 'generated-lore.md');
    await runSnape([
      'gen',
      'markdown',
      'obsidian circuit vault',
      '--title',
      'Vault Observations',
      '--frontmatter',
      '--words',
      '60',
      '--out',
      mdPath,
    ]);
    const mdContent = fs.readFileSync(mdPath, 'utf8');
    expect(mdContent).toContain('generator: snape-local-markov-v1');
    expect(mdContent).toContain('# Vault Observations');
    expect(mdContent).toContain('## Prompt Motifs');

    // 4. Standalone HTML5 generation with XSS entity escaping & procedural inline SVG art
    const htmlPath = path.join(snapeWork, 'chronicle.html');
    await runSnape([
      'gen',
      'html',
      'Crimson <Cauldron> & Eclipse',
      '--words',
      '50',
      '--out',
      htmlPath,
    ]);
    const htmlContent = fs.readFileSync(htmlPath, 'utf8');
    expect(htmlContent).toContain('<!doctype html>');
    expect(htmlContent).toContain('Crimson &lt;Cauldron&gt; &amp; Eclipse');
    expect(htmlContent).not.toContain('Crimson <Cauldron>');
    expect(htmlContent).toContain('<svg xmlns="http://www.w3.org/2000/svg"');

    // 5. Binary RGBA PNG icon & SVG icon generation
    const iconPngPath = path.join(snapeWork, 'crest.png');
    await runSnape(['gen', 'icon', 'emerald alchemy flask', '--size', '48', '--out', iconPngPath]);
    const iconBuf = fs.readFileSync(iconPngPath);
    expect(iconBuf.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))).toBe(true);
    let pos = 8;
    const idatParts: Buffer[] = [];
    let ihdrW = 0;
    let ihdrH = 0;
    while (pos < iconBuf.length) {
      const len = iconBuf.readUInt32BE(pos);
      const tag = iconBuf.subarray(pos + 4, pos + 8).toString('ascii');
      const data = iconBuf.subarray(pos + 8, pos + 8 + len);
      if (tag === 'IHDR') {
        ihdrW = data.readUInt32BE(0);
        ihdrH = data.readUInt32BE(4);
      }
      if (tag === 'IDAT') idatParts.push(data);
      pos += 12 + len;
    }
    expect(ihdrW).toBe(48);
    expect(ihdrH).toBe(48);
    const inflatedIcon = zlib.inflateSync(Buffer.concat(idatParts));
    expect(inflatedIcon.length).toBe((1 + 48 * 4) * 48);

    const iconSvgPath = path.join(snapeWork, 'crest.svg');
    await runSnape(['gen', 'icon', 'azure crescent moon', '--format', 'svg', '--out', iconSvgPath]);
    const iconSvg = fs.readFileSync(iconSvgPath, 'utf8');
    expect(iconSvg).toContain('<svg');
    expect(iconSvg).toContain('width="64"');

    // 6. Auto-generated illustrated story Turn pushed via `snape sync` & served inline at /<git-hash>
    await runSnape(['new', 'story', 'alchemist-notes', 'Alchemist Notes']);
    await runSnape(['new', 'chapter', 'alchemist-notes', '1', 'First Distillations']);
    const genTurnOut = await runSnape([
      'gen',
      'turn',
      'alchemist-notes',
      '2',
      'Subterranean Neon Alembic',
      '--chapter',
      '1',
      '--words',
      '45',
      '--illustrate',
    ]);
    expect(genTurnOut).toContain('Generated turn artwork ->');
    expect(genTurnOut).toContain('Linked proj-alchemist-notes-turn-2 into chapter 1');

    const turnArtPath = path.join(
      snapeWork,
      'stories',
      'alchemist-notes',
      'assets',
      'turn-02-subterranean-neon-alembic.png',
    );
    expect(fs.existsSync(turnArtPath)).toBe(true);
    const turnArtHash = (await runGit(snapeWork, ['hash-object', turnArtPath])).trim();

    await runSnape(['sync', 'Push snape generated turn and artwork', '0']);

    const pushedArtRes = await fetch(`${baseUrl}/${turnArtHash}`);
    expect(pushedArtRes.status).toBe(200);
    expect(pushedArtRes.headers.get('content-type')).toBe('image/png');
    expect(Buffer.from(await pushedArtRes.arrayBuffer()).equals(fs.readFileSync(turnArtPath))).toBe(true);
  });
});
