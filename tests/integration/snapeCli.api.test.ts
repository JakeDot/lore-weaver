// @vitest-environment node
import { execFile } from 'child_process';
import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';
import { AddressInfo } from 'net';
import { promisify } from 'util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const execFileAsync = promisify(execFile);
const repoRoot = process.cwd();

describe.skipIf(process.platform === 'win32')('Snape CLI Lore Weaver API commands', () => {
  let server: http.Server;
  let baseUrl = '';
  let configDir = '';
  let workspace = '';
  const requests: Array<{ method: string; path: string; body: Record<string, unknown> | null; authorization?: string }> = [];

  beforeAll(async () => {
    configDir = fs.mkdtempSync(path.join(os.tmpdir(), 'snape-cli-test-'));
    server = http.createServer((req, res) => {
      let rawBody = '';
      req.on('data', (chunk) => { rawBody += chunk; });
      req.on('end', () => {
        const body = rawBody ? JSON.parse(rawBody) as Record<string, unknown> : null;
        const requestPath = req.url || '/';
        requests.push({
          method: req.method || 'GET',
          path: requestPath,
          body,
          authorization: req.headers.authorization,
        });
        const send = (status: number, data: unknown) => {
          res.writeHead(status, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify(data));
        };

        if (requestPath === '/api/auth/cli/device') {
          return send(201, {
            deviceCode: 'device-code-test',
            userCode: 'ABCD-EFGH',
            verificationPath: '/cli/authorize?user_code=ABCD-EFGH',
            intervalSeconds: 0,
          });
        }
        if (requestPath === '/api/auth/cli/device/token') {
          return send(200, { status: 'authorized', token: 'cli-session-token' });
        }
        if (requestPath === '/api/auth/me') {
          return send(200, { user: { uid: 'user-test', email: 'reader@example.com' } });
        }
        if (requestPath === '/api/auth/logout') return send(200, { ok: true });
        if (requestPath === '/api/snape/agent' && req.method === 'POST') {
          return send(200, {
            result: {
              summary: 'Added a continuity note.',
              edits: body?.instruction === 'unsafe edit'
                ? [{ path: '../escaped.txt', content: 'must not write' }]
                : [{ path: 'notes/continuity.txt', content: 'Keep the silver key.' }],
            },
          });
        }
        if (requestPath === '/api/public-stories') {
          return send(200, { stories: [{ id: 'public-story', title: 'Test story', authorName: 'Writer' }] });
        }
        if (requestPath === '/api/public-stories/lore-weaver-playground') {
          return send(200, { story: { id: 'lore-weaver-playground', isPlayground: true } });
        }
        if (requestPath === '/api/public-stories/public-story') {
          return send(200, { story: { id: 'public-story', isPlayground: false } });
        }
        if (requestPath === '/api/public-stories/lore-weaver-playground/turns' && req.method === 'POST') {
          return send(201, {
            story: {
              id: 'lore-weaver-playground',
              turns: [{
                turnNumber: 2,
                sceneTitle: body?.sceneTitle || 'A New Turn',
                authorName: body?.password ? 'Guest!!0123456789' : 'Guest!0123456789',
              }],
            },
          });
        }
        if (requestPath.startsWith('/api/public-stories/public-story/comments')) {
          return req.method === 'POST'
            ? send(201, { comment: body })
            : send(200, { comments: [{ body: 'A reader note', authorName: 'Reader', targetLabel: 'Turn 1' }] });
        }
        if (requestPath.startsWith('/api/public-stories/public-story/kudos')) {
          return send(200, { kudosCount: 1, hasGiven: true });
        }
        if (requestPath.startsWith('/api/public-stories/public-story/reactions')) {
          return send(200, { counts: { spark: 1 }, myReactions: ['spark'], megaKudosCount: 0 });
        }
        return send(404, { error: `Unknown test endpoint: ${requestPath}` });
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${address.port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    if (configDir) fs.rmSync(configDir, { recursive: true, force: true });
    if (workspace) fs.rmSync(workspace, { recursive: true, force: true });
  });

  it('signs in, fetches community data, and posts scoped interactions', async () => {
    const run = async (...args: string[]) => {
      const { stdout } = await execFileAsync(
        'bash',
        [path.join(repoRoot, 'scripts/snape.sh'), ...args],
        {
          cwd: repoRoot,
          timeout: 30_000,
          env: {
            ...process.env,
            SNAPE_CONFIG_DIR: configDir,
            SNAPE_SERVER_URL: baseUrl,
            SNAPE_NO_BROWSER: '1',
          },
        },
      );
      return stdout;
    };

    expect(await run('auth', 'login')).toContain('Signed in as reader@example.com');
    expect(await run('auth', 'status')).toContain('reader@example.com');
    expect(await run('community', 'stories', '--json')).toContain('Test story');
    expect(
      await run('community', 'comments', 'public-story', '--target', 'turn', '--id', 'turn-1', '--json'),
    ).toContain('A reader note');

    await run('community', 'comment', 'public-story', 'A useful note', '--target', 'turn', '--id', 'turn-1', '--json');
    expect(requests.at(-1)?.body).toMatchObject({
      body: 'A useful note',
      targetType: 'scene',
      targetId: 'turn-1',
    });

    await run('community', 'kudos', 'public-story', 'give', '--target', 'chapter', '--id', 'chapter-1', '--json');
    expect(requests.at(-1)?.body).toMatchObject({
      targetType: 'chapter',
      targetId: 'chapter-1',
    });

    await run('community', 'reactions', 'public-story', 'toggle', 'spark', '--target', 'turn', '--id', 'turn-1', '--json');
    expect(requests.at(-1)?.body).toMatchObject({
      reactionKey: 'spark',
      targetType: 'scene',
      targetId: 'turn-1',
    });
    expect(requests.at(-1)?.authorization).toBe('Bearer cli-session-token');

    workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'snape-agent-story-'));
    const storyDir = path.join(workspace, 'stories', 'agent-test');
    fs.mkdirSync(path.join(storyDir, 'assets'), { recursive: true });
    fs.writeFileSync(path.join(storyDir, 'STORY.md'), '# Test story\n');
    fs.writeFileSync(path.join(storyDir, 'assets', 'cover.png'), 'not text');
    const agentOutput = await execFileAsync(
      'bash',
      [path.join(repoRoot, 'scripts/snape.sh'), 'agent', '--story', 'agent-test', 'Add a continuity note'],
      {
        cwd: workspace,
        timeout: 30_000,
        env: {
          ...process.env,
          SNAPE_CONFIG_DIR: configDir,
          SNAPE_SERVER_URL: baseUrl,
        },
      },
    );
    expect(agentOutput.stdout).toContain('Added a continuity note.');
    expect(fs.readFileSync(path.join(storyDir, 'notes', 'continuity.txt'), 'utf8')).toBe(
      'Keep the silver key.',
    );
    expect(requests.at(-1)).toMatchObject({
      method: 'POST',
      path: '/api/snape/agent',
      authorization: 'Bearer cli-session-token',
      body: {
        instruction: 'Add a continuity note',
        files: [{ path: 'STORY.md', content: '# Test story\n' }],
      },
    });

    await expect(
      execFileAsync(
        'bash',
        [path.join(repoRoot, 'scripts/snape.sh'), 'agent', '--story', 'agent-test', 'unsafe edit'],
        {
          cwd: workspace,
          timeout: 30_000,
          env: {
            ...process.env,
            SNAPE_CONFIG_DIR: configDir,
            SNAPE_SERVER_URL: baseUrl,
          },
        },
      ),
    ).rejects.toMatchObject({ code: 1 });
    expect(fs.existsSync(path.join(workspace, 'escaped.txt'))).toBe(false);

    expect(
      await run(
        'community',
        'turn',
        'lore-weaver-playground',
        'A guest test contribution',
        '--title',
        'Test contribution',
        '--guest',
        '--password',
        'a private tripcode',
        '--json',
      ),
    ).toContain('"authorName": "Guest!!0123456789"');
    expect(requests.at(-1)?.body).toMatchObject({
      body: 'A guest test contribution',
      sceneTitle: 'Test contribution',
      password: 'a private tripcode',
    });
    expect(requests.at(-1)?.authorization).toBeUndefined();
    expect(requests.at(-2)?.authorization).toBeUndefined();

    const requestCount = requests.length;
    await expect(
      run('community', 'turn', 'public-story', 'This must not be posted.'),
    ).rejects.toMatchObject({ code: 2 });
    expect(requests.slice(requestCount).map(({ method, path }) => ({ method, path }))).toEqual([
      { method: 'GET', path: '/api/public-stories/public-story' },
    ]);

    expect(await run('auth', 'logout')).toContain('signed out');
  });
});
