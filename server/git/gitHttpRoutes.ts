import express from 'express';
import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import { extractBearerToken, isAdmin, normalizeEmail } from '../auth.ts';
import type { VerifiedUser } from '../auth.ts';
import type { DataStore } from '../mongoStore.ts';
import {
  GIT_HASH_RE,
  MAX_PACK_BYTES,
  parseCommitBuffer,
  parsePktLines,
  parseTagBuffer,
  parseTreeBuffer,
  pktFlush,
  pktLine,
  pktSideband,
  ZERO_HASH,
} from './gitProtocol.ts';
import { GitRepoService, type PushRefCommand } from './gitRepoService.ts';
import type { StoredGitObjectRecord } from './gitStore.ts';
import { escapeHtml, renderMarkdownToSafeHtml } from './markdownSerializer.ts';

function readRawRequestBody(req: express.Request, maxBytes: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    let settled = false;

    req.on('data', (chunk: Buffer) => {
      if (settled) return;
      total += chunk.length;
      if (total > maxBytes) {
        settled = true;
        reject(Object.assign(new Error('Git request body exceeds limit.'), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('error', (err) => {
      if (!settled) {
        settled = true;
        reject(err);
      }
    });
    req.on('end', () => {
      if (settled) return;
      settled = true;
      let buf = Buffer.concat(chunks);
      const encoding = (req.headers['content-encoding'] || '').toString().toLowerCase().trim();
      if (encoding === 'gzip' && buf.length > 0) {
        try {
          buf = zlib.gunzipSync(buf, { maxOutputLength: maxBytes });
        } catch {
          reject(Object.assign(new Error('Invalid gzip Git payload.'), { status: 400 }));
          return;
        }
      }
      resolve(buf);
    });
  });
}

async function resolveGitAuthUser(
  req: express.Request,
  store: DataStore,
  verifyToken: (token: string) => Promise<VerifiedUser>,
): Promise<{ user: VerifiedUser | null; invalidAuth: boolean }> {
  const authHeader = req.headers.authorization;
  if (!authHeader || typeof authHeader !== 'string') {
    return { user: null, invalidAuth: false };
  }

  // 1. Bearer token
  const bearer = extractBearerToken(authHeader);
  if (bearer) {
    try {
      const user = await verifyToken(bearer);
      return { user, invalidAuth: false };
    } catch (err) {
      const errObj = err as { status?: number; code?: string };
      if (errObj?.status === 503 && errObj?.code === 'database_unconfigured') {
        return { user: null, invalidAuth: false };
      }
      return { user: null, invalidAuth: true };
    }
  }

  // 2. HTTP Basic Auth (used by `git clone` / `git push` in console)
  if (/^Basic\s+/i.test(authHeader)) {
    const rawB64 = authHeader.replace(/^Basic\s+/i, '').trim();
    let decoded = '';
    try {
      decoded = Buffer.from(rawB64, 'base64').toString('utf8');
    } catch {
      return { user: null, invalidAuth: true };
    }
    const colon = decoded.indexOf(':');
    if (colon === -1) return { user: null, invalidAuth: true };
    const username = decoded.slice(0, colon).trim();
    const secret = decoded.slice(colon + 1);

    // Allow passing a session Bearer token as the Basic password (e.g. git username "token")
    if (secret && secret.length >= 24) {
      try {
        const tokenUser = await verifyToken(secret);
        return { user: tokenUser, invalidAuth: false };
      } catch {
        // Fall through to email + password login
      }
    }

    if (username && secret && store.isConfigured()) {
      try {
        const login = await store.loginUser({
          email: normalizeEmail(username),
          password: secret,
        });
        return {
          user: {
            uid: login.user.uid,
            email: login.user.email,
            displayName: login.user.displayName,
            role: login.user.role,
            emailVerified: login.user.emailVerified ?? false,
          },
          invalidAuth: false,
        };
      } catch {
        return { user: null, invalidAuth: true };
      }
    }
    return { user: null, invalidAuth: true };
  }

  return { user: null, invalidAuth: false };
}

function sendGitAuthChallenge(res: express.Response, message = 'Authentication required for Git write/private access.'): void {
  res.setHeader('WWW-Authenticate', 'Basic realm="Lore Weaver Git Server", charset="UTF-8"');
  res.status(401).type('text/plain').send(`${message}\n`);
}

function buildSiteBaseUrl(req: express.Request): string {
  const proto = (req.headers['x-forwarded-proto'] || req.protocol || 'http')
    .toString()
    .split(',')[0]
    .trim();
  const host = (req.headers['x-forwarded-host'] || req.headers.host || 'localhost:3000')
    .toString()
    .split(',')[0]
    .trim();
  return `${proto}://${host}`;
}

function renderEditorialHtmlPage(input: {
  title: string;
  hash: string;
  objectType: string;
  badgeLabel: string;
  subtitle?: string;
  rawUrl?: string;
  studioUrl?: string;
  rootTreeHash?: string;
  contentHtml: string;
}): string {
  const safeTitle = escapeHtml(input.title);
  const safeHash = escapeHtml(input.hash);
  const safeBadge = escapeHtml(input.badgeLabel);
  const safeSubtitle = input.subtitle ? escapeHtml(input.subtitle) : '';

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${safeTitle} · ${safeHash.slice(0, 10)} · Lore Weaver</title>
  <style>
    :root {
      color-scheme: light dark;
      --bg: #f8f9fa;
      --surface: #ffffff;
      --ink: #111827;
      --muted: #4b5563;
      --subtle: #6b7280;
      --border: #e5e7eb;
      --accent: #1d4ed8;
      --accent-soft: #eff6ff;
      --code-bg: #f3f4f6;
    }
    @media (prefers-color-scheme: dark) {
      :root {
        --bg: #0b1120;
        --surface: #111827;
        --ink: #f1f5f9;
        --muted: #cbd5e1;
        --subtle: #94a3b8;
        --border: #263042;
        --accent: #60a5fa;
        --accent-soft: rgba(29, 78, 216, 0.22);
        --code-bg: #1e293b;
      }
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 28px 16px 64px;
      background: var(--bg);
      color: var(--ink);
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      line-height: 1.7;
    }
    .shell {
      max-width: 820px;
      margin: 0 auto;
    }
    .topbar {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      margin-bottom: 18px;
      padding: 12px 16px;
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 12px;
      font-size: 13px;
    }
    .topbar-left {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 8px;
      min-width: 0;
    }
    .badge {
      display: inline-block;
      padding: 2px 8px;
      border-radius: 6px;
      font-size: 11px;
      font-weight: 600;
      background: var(--accent-soft);
      color: var(--accent);
      text-transform: uppercase;
      letter-spacing: 0.04em;
    }
    .hash-code {
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 12px;
      color: var(--subtle);
      word-break: break-all;
    }
    .topbar-actions {
      display: flex;
      flex-wrap: wrap;
      gap: 12px;
      align-items: center;
    }
    .topbar-actions a {
      color: var(--accent);
      text-decoration: none;
      font-weight: 500;
      font-size: 12.5px;
    }
    .topbar-actions a:hover { text-decoration: underline; }
    .card {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 14px;
      padding: 36px 42px;
    }
    @media (max-width: 640px) {
      .card { padding: 22px 18px; }
    }
    .subtitle {
      font-size: 13px;
      color: var(--subtle);
      margin-bottom: 18px;
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    }
    .meta-grid {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      margin-bottom: 22px;
      padding-bottom: 16px;
      border-bottom: 1px solid var(--border);
    }
    .meta-chip {
      font-size: 12px;
      padding: 3px 9px;
      border-radius: 6px;
      border: 1px solid var(--border);
      background: var(--bg);
      color: var(--muted);
    }
    .meta-chip strong { color: var(--ink); font-weight: 600; }
    article h1 {
      font-family: Georgia, "Times New Roman", serif;
      font-size: 30px;
      line-height: 1.25;
      margin: 0 0 18px;
      font-weight: 600;
    }
    article h2 {
      font-family: Georgia, "Times New Roman", serif;
      font-size: 22px;
      margin: 28px 0 12px;
      padding-bottom: 6px;
      border-bottom: 1px solid var(--border);
    }
    article h3 {
      font-size: 15px;
      margin: 22px 0 8px;
      color: var(--muted);
      text-transform: uppercase;
      letter-spacing: 0.04em;
    }
    article p {
      font-family: Georgia, "Times New Roman", serif;
      font-size: 17.5px;
      line-height: 1.85;
      margin: 0 0 16px;
    }
    article blockquote {
      margin: 16px 0 20px;
      padding: 12px 18px;
      border-left: 3px solid var(--accent);
      background: var(--accent-soft);
      border-radius: 0 8px 8px 0;
      color: var(--muted);
      font-size: 15px;
    }
    article ul {
      padding-left: 22px;
      margin: 0 0 18px;
    }
    article li { margin-bottom: 6px; }
    article a { color: var(--accent); text-decoration: none; }
    article a:hover { text-decoration: underline; }
    article code {
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 0.88em;
      background: var(--code-bg);
      padding: 2px 5px;
      border-radius: 4px;
    }
    article pre {
      background: var(--code-bg);
      border: 1px solid var(--border);
      border-radius: 10px;
      padding: 14px 16px;
      overflow-x: auto;
      font-size: 13px;
      line-height: 1.55;
    }
    article pre code { background: none; padding: 0; }
    .lw-figure {
      margin: 20px 0 24px;
      border: 1px solid var(--border);
      border-radius: 10px;
      overflow: hidden;
      background: var(--bg);
    }
    .lw-figure img {
      display: block;
      width: 100%;
      max-height: 520px;
      object-fit: cover;
    }
    .lw-figure figcaption {
      padding: 10px 14px;
      font-size: 13px;
      color: var(--subtle);
      font-style: italic;
      border-top: 1px solid var(--border);
    }
    .tree-table {
      width: 100%;
      border-collapse: collapse;
      font-size: 14px;
    }
    .tree-table th, .tree-table td {
      text-align: left;
      padding: 10px 12px;
      border-bottom: 1px solid var(--border);
    }
    .tree-table th {
      font-size: 11px;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      color: var(--subtle);
    }
    .mono {
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 12.5px;
    }
  </style>
</head>
<body>
  <div class="shell">
    <nav class="topbar">
      <div class="topbar-left">
        <span class="badge">${safeBadge}</span>
        <span class="hash-code">${safeHash}</span>
      </div>
      <div class="topbar-actions">
        ${input.rawUrl ? `<a href="${escapeHtml(input.rawUrl)}">Raw</a>` : ''}
        ${input.rootTreeHash ? `<a href="/${escapeHtml(input.rootTreeHash)}">Repo Tree</a>` : ''}
        <a href="${escapeHtml(input.studioUrl || '/')}">Open in Lore Weaver</a>
      </div>
    </nav>
    <main class="card">
      ${safeSubtitle ? `<div class="subtitle">${safeSubtitle}</div>` : ''}
      <article>${input.contentHtml}</article>
    </main>
  </div>
</body>
</html>`;
}

export function registerGitRoutes(
  app: express.Express,
  deps: {
    store: DataStore;
    verifyToken: (token: string) => Promise<VerifiedUser>;
    applyRateLimits: (heavy: boolean) => express.RequestHandler;
  },
): GitRepoService {
  const gitService = new GitRepoService(deps.store);

  const resolveRepoContext = async (
    req: express.Request,
    res: express.Response,
    repoSlug: string,
    requireWriteAuth: boolean,
  ): Promise<{
    repoKey: string;
    visibility: 'public' | 'private';
    user: VerifiedUser | null;
  } | null> => {
    const isPersonal = repoSlug === 'my';
    const isSite = repoSlug === 'site';
    const { user, invalidAuth } = await resolveGitAuthUser(req, deps.store, deps.verifyToken);

    if (invalidAuth) {
      sendGitAuthChallenge(res, 'Invalid Git credentials.');
      return null;
    }

    if (isPersonal) {
      if (!deps.store.isConfigured()) {
        res.status(503).type('text/plain').send('Database auth is not configured for personal repositories.\n');
        return null;
      }
      if (!user) {
        sendGitAuthChallenge(res, 'Sign in with your Lore Weaver email and password to access /git/my.git.');
        return null;
      }
      return { repoKey: `user:${user.uid}`, visibility: 'private', user };
    }

    if (isSite) {
      if (requireWriteAuth && deps.store.isConfigured() && !user) {
        sendGitAuthChallenge(res, 'Sign in with your Lore Weaver email and password to push to site.git.');
        return null;
      }
      return { repoKey: 'site', visibility: 'public', user };
    }

    // Story-level repository (e.g. /the-glass-vault or /potions-notes.git)
    const storyMatch = await gitService.findStoryBySlug(repoSlug, user);
    if (!storyMatch) {
      res.status(404).type('text/plain').send(`Story repository not found for '${repoSlug}'.\n`);
      return null;
    }

    if (storyMatch.isPrivate) {
      if (!user) {
        sendGitAuthChallenge(res, `Authentication required for private story '${repoSlug}'.`);
        return null;
      }
      const ownerUid = 'ownerUid' in storyMatch.story ? storyMatch.story.ownerUid : null;
      if (ownerUid && user.uid !== ownerUid && !isAdmin(user)) {
        res.status(404).type('text/plain').send(`Story repository not found for '${repoSlug}'.\n`);
        return null;
      }
    }

    if (requireWriteAuth && deps.store.isConfigured() && !user) {
      sendGitAuthChallenge(res, `Sign in with your Lore Weaver email and password to push to story '${repoSlug}'.`);
      return null;
    }

    return {
      repoKey: `story:${storyMatch.slug}`,
      visibility: storyMatch.isPrivate ? 'private' : 'public',
      user,
    };
  };

  // --- 1. Git Smart HTTP: GET info/refs ---
  const handleInfoRefs: express.RequestHandler = async (req, res) => {
    const rawRepo = req.params.repo || '';
    const repoSlug = rawRepo.replace(/\.git$/, '');
    const service = String(req.query.service || '');
    if (service !== 'git-upload-pack' && service !== 'git-receive-pack') {
      return res.status(400).type('text/plain').send('Unsupported Git service.\n');
    }

    const ctx = await resolveRepoContext(req, res, repoSlug, service === 'git-receive-pack');
    if (!ctx) return;

    try {
      if (ctx.repoKey === 'site') {
        await gitService.ensureSiteRepoSynced();
      } else if (ctx.repoKey.startsWith('story:')) {
        const storySlug = ctx.repoKey.slice('story:'.length);
        await gitService.ensureStoryRepoSynced(storySlug, ctx.user);
      } else if (ctx.user) {
        await gitService.ensureUserRepoSynced(ctx.user);
      }

      const refs = await gitService.objectStore.listRefs(ctx.repoKey);
      const mainRef = refs.find((r) => r.refName === 'refs/heads/main') ?? refs[0];

      const capabilities =
        service === 'git-upload-pack'
          ? 'multi_ack_detailed side-band-64k ofs-delta shallow symref=HEAD:refs/heads/main agent=lore-weaver-git/1.0'
          : 'report-status delete-refs ofs-delta side-band-64k agent=lore-weaver-git/1.0';

      const packets: Buffer[] = [
        pktLine(`# service=${service}\n`),
        pktFlush(),
      ];

      if (refs.length === 0) {
        packets.push(pktLine(`${ZERO_HASH} capabilities^{}\0${capabilities}\n`));
      } else {
        let firstSent = false;
        if (service === 'git-upload-pack' && mainRef) {
          packets.push(pktLine(`${mainRef.hash} HEAD\0${capabilities}\n`));
          firstSent = true;
        }
        for (const ref of refs) {
          if (!firstSent) {
            packets.push(pktLine(`${ref.hash} ${ref.refName}\0${capabilities}\n`));
            firstSent = true;
          } else {
            packets.push(pktLine(`${ref.hash} ${ref.refName}\n`));
          }
        }
      }
      packets.push(pktFlush());

      res.setHeader('Content-Type', `application/x-${service}-advertisement`);
      res.setHeader('Cache-Control', 'no-cache');
      return res.status(200).send(Buffer.concat(packets));
    } catch (err) {
      console.error('[Git] info/refs error:', err);
      return res.status(500).type('text/plain').send('Failed to advertise Git refs.\n');
    }
  };

  // --- 2. Git Smart HTTP: POST git-upload-pack (clone / fetch / pull) ---
  const handleUploadPack: express.RequestHandler = async (req, res) => {
    const rawRepo = req.params.repo || '';
    const repoSlug = rawRepo.replace(/\.git$/, '');
    const ctx = await resolveRepoContext(req, res, repoSlug, false);
    if (!ctx) return;

    try {
      const rawBody = await readRawRequestBody(req, 4 * 1024 * 1024);
      const { lines } = parsePktLines(rawBody, false);

      const wants: string[] = [];
      const haves: string[] = [];
      let useSideband64k = false;

      for (const lineBuf of lines) {
        if (!lineBuf) continue;
        const line = lineBuf.toString('utf8').replace(/\r?\n$/, '');
        if (line.startsWith('want ')) {
          const rest = line.slice(5);
          const hash = rest.slice(0, 40);
          if (GIT_HASH_RE.test(hash)) wants.push(hash);
          if (rest.includes('side-band-64k') || rest.includes('side-band')) {
            useSideband64k = true;
          }
        } else if (line.startsWith('have ')) {
          const hash = line.slice(5, 45);
          if (GIT_HASH_RE.test(hash)) haves.push(hash);
        }
      }

      const packfile = await gitService.buildUploadPack(wants, haves);
      res.setHeader('Content-Type', 'application/x-git-upload-pack-result');
      res.setHeader('Cache-Control', 'no-cache');

      if (useSideband64k) {
        const responseBuf = Buffer.concat([
          pktLine('NAK\n'),
          pktSideband(1, packfile),
          pktFlush(),
        ]);
        return res.status(200).send(responseBuf);
      }

      return res.status(200).send(Buffer.concat([pktLine('NAK\n'), packfile]));
    } catch (err) {
      const status = (err as { status?: number })?.status || 500;
      console.error('[Git] upload-pack error:', err);
      return res.status(status).type('text/plain').send('Failed to serve git-upload-pack.\n');
    }
  };

  // --- 3. Git Smart HTTP: POST git-receive-pack (push) ---
  const handleReceivePack: express.RequestHandler = async (req, res) => {
    const rawRepo = req.params.repo || '';
    const repoSlug = rawRepo.replace(/\.git$/, '');
    const ctx = await resolveRepoContext(req, res, repoSlug, true);
    if (!ctx) return;

    try {
      const rawBody = await readRawRequestBody(req, MAX_PACK_BYTES + 256 * 1024);
      const { lines, bytesConsumed } = parsePktLines(rawBody, true);
      const packBuffer = rawBody.subarray(bytesConsumed);

      const commands: PushRefCommand[] = [];
      let reportStatus = false;
      let useSideband64k = false;

      for (const lineBuf of lines) {
        if (!lineBuf) continue;
        const nulIdx = lineBuf.indexOf(0x00);
        const cmdPart = (nulIdx >= 0 ? lineBuf.subarray(0, nulIdx) : lineBuf)
          .toString('utf8')
          .trim();
        const capPart =
          nulIdx >= 0 ? lineBuf.subarray(nulIdx + 1).toString('utf8').trim() : '';

        if (capPart.includes('report-status')) reportStatus = true;
        if (capPart.includes('side-band-64k')) useSideband64k = true;

        const parts = cmdPart.split(' ');
        if (parts.length >= 3 && GIT_HASH_RE.test(parts[0]) && GIT_HASH_RE.test(parts[1])) {
          commands.push({
            oldHash: parts[0],
            newHash: parts[1],
            refName: parts[2],
          });
        }
      }

      if (commands.length === 0) {
        return res.status(400).type('text/plain').send('No ref update commands received.\n');
      }

      let statusLines: Buffer[];
      try {
        const results = await gitService.applyPush({
          repoKey: ctx.repoKey,
          visibility: ctx.visibility,
          pusher: ctx.user,
          commands,
          packBuffer,
        });
        statusLines = [pktLine('unpack ok\n')];
        for (const r of results) {
          if (r.ok) {
            statusLines.push(pktLine(`ok ${r.refName}\n`));
          } else {
            statusLines.push(pktLine(`ng ${r.refName} ${r.error || 'rejected'}\n`));
          }
        }
        statusLines.push(pktFlush());
      } catch (err) {
        const msg = err instanceof Error ? err.message.replace(/[\r\n]+/g, ' ').slice(0, 180) : 'unpack failed';
        statusLines = [
          pktLine(`unpack ${msg}\n`),
          ...commands.map((c) => pktLine(`ng ${c.refName} unpack failed\n`)),
          pktFlush(),
        ];
      }

      res.setHeader('Content-Type', 'application/x-git-receive-pack-result');
      res.setHeader('Cache-Control', 'no-cache');

      const statusPayload = Buffer.concat(statusLines);
      if (!reportStatus) {
        return res.status(200).send(Buffer.alloc(0));
      }
      if (useSideband64k) {
        return res
          .status(200)
          .send(Buffer.concat([pktSideband(1, statusPayload), pktFlush()]));
      }
      return res.status(200).send(statusPayload);
    } catch (err) {
      const status = (err as { status?: number })?.status || 500;
      console.error('[Git] receive-pack error:', err);
      return res.status(status).type('text/plain').send('Failed to process git-receive-pack.\n');
    }
  };

  const reservedSlugs = new Set([
    'api',
    'snape',
    'snape.sh',
    'snape.cmd',
    'snape.bat',
    'assets',
    'dist',
    'src',
    'node_modules',
    'favicon.ico',
    'manifest.webmanifest',
    'sw.js',
    'robots.txt',
    'index.html',
  ]);

  const wrapRepoHandler = (
    handler: express.RequestHandler,
    explicitRepo?: 'site' | 'my',
  ): express.RequestHandler => {
    return (req, res, next) => {
      if (explicitRepo) {
        req.params.repo = explicitRepo;
      }
      const rawRepo = req.params.repo || '';
      const repoSlug = rawRepo.replace(/\.git$/, '');
      if (!repoSlug || reservedSlugs.has(repoSlug)) {
        return next();
      }
      return handler(req, res, next);
    };
  };

  // Mount Smart HTTP for explicit site.git and my.git
  for (const prefix of ['', '/git']) {
    for (const repoSlug of ['site', 'my'] as const) {
      app.get(
        `${prefix}/${repoSlug}.git/info/refs`,
        deps.applyRateLimits(false),
        wrapRepoHandler(handleInfoRefs, repoSlug),
      );
      app.post(
        `${prefix}/${repoSlug}.git/git-upload-pack`,
        deps.applyRateLimits(false),
        wrapRepoHandler(handleUploadPack, repoSlug),
      );
      app.post(
        `${prefix}/${repoSlug}.git/git-receive-pack`,
        deps.applyRateLimits(true),
        wrapRepoHandler(handleReceivePack, repoSlug),
      );
    }
  }

  // Mount Smart HTTP for any story repo:
  // /:repo.git, /:repo (e.g. git clone https://lore-weaver.ai.studio/<story>),
  // /git/:repo.git, and /stories/:repo.git
  for (const prefix of ['', '/git', '/stories']) {
    app.get(
      `${prefix}/:repo([A-Za-z0-9][A-Za-z0-9._-]{0,80})/info/refs`,
      deps.applyRateLimits(false),
      wrapRepoHandler(handleInfoRefs),
    );
    app.post(
      `${prefix}/:repo([A-Za-z0-9][A-Za-z0-9._-]{0,80})/git-upload-pack`,
      deps.applyRateLimits(false),
      wrapRepoHandler(handleUploadPack),
    );
    app.post(
      `${prefix}/:repo([A-Za-z0-9][A-Za-z0-9._-]{0,80})/git-receive-pack`,
      deps.applyRateLimits(true),
      wrapRepoHandler(handleReceivePack),
    );
  }

  // --- 4. Git Repo Manifest API for the Studio UI ---
  app.get('/api/git/manifest', deps.applyRateLimits(false), async (req, res) => {
    const scope = req.query.scope === 'my' ? 'my' : 'site';
    const { user, invalidAuth } = await resolveGitAuthUser(req, deps.store, deps.verifyToken);
    if (invalidAuth) {
      return res.status(401).json({ error: 'Invalid authentication token.', code: 'unauthorized' });
    }
    if (scope === 'my' && !user) {
      return res.status(401).json({ error: 'Sign in to inspect your personal Git repository.', code: 'unauthorized' });
    }

    try {
      const manifest =
        scope === 'my' && user
          ? await gitService.ensureUserRepoSynced(user)
          : await gitService.ensureSiteRepoSynced();
      const baseUrl = buildSiteBaseUrl(req);
      return res.json({
        ...manifest,
        baseUrl,
        cloneUrl: scope === 'my' ? `${baseUrl}/git/my.git` : `${baseUrl}/site.git`,
        personalCloneUrl: `${baseUrl}/git/my.git`,
      });
    } catch (err) {
      console.error('[Git] manifest error:', err);
      return res.status(500).json({ error: 'Failed to build Git repository manifest.', code: 'git_manifest_failed' });
    }
  });

  // --- 4b. Direct Download Routes for Polyglot Snape CLI ---
  const serveSnapeScript = (eol: 'lf' | 'crlf'): express.RequestHandler => (_req, res) => {
    try {
      const candidates = [
        path.resolve(process.cwd(), 'scripts', 'snape.sh'),
        path.resolve(process.cwd(), 'scripts', 'snape'),
      ];
      const scriptPath = candidates.find((p) => fs.existsSync(p));
      if (!scriptPath) {
        return res.status(404).type('text/plain').send('Snape CLI script not found.\n');
      }
      const lf = fs.readFileSync(scriptPath, 'utf8').replace(/\r\n/g, '\n');
      const body = eol === 'crlf' ? lf.replace(/\n/g, '\r\n') : lf;
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'public, max-age=300');
      return res.status(200).send(body);
    } catch {
      return res.status(500).type('text/plain').send('Failed to read Snape CLI script.\n');
    }
  };

  app.get('/snape.sh', deps.applyRateLimits(false), serveSnapeScript('lf'));
  app.get('/snape', deps.applyRateLimits(false), serveSnapeScript('lf'));
  app.get('/snape.cmd', deps.applyRateLimits(false), serveSnapeScript('crlf'));
  app.get('/snape.bat', deps.applyRateLimits(false), serveSnapeScript('crlf'));

  // --- 5. Content-Addressed Object Route: GET /<40-char-git-hash> ---
  app.get('/:gitHash([0-9a-f]{40})', deps.applyRateLimits(false), async (req, res) => {
    const hash = String(req.params.gitHash).toLowerCase();
    const { user } = await resolveGitAuthUser(req, deps.store, deps.verifyToken);
    const viewer = user ? { uid: user.uid, isAdmin: isAdmin(user) } : null;

    let obj: StoredGitObjectRecord | null = null;
    try {
      obj = await gitService.resolveObjectForViewer(hash, viewer);
    } catch (err) {
      console.error('[Git] hash lookup error:', err);
      return res.status(500).type('text/plain').send('Failed to load Git object.\n');
    }

    if (!obj) {
      return res.status(404).type('text/plain').send(`Git object ${hash} not found.\n`);
    }

    const cacheHeader =
      obj.visibility === 'public'
        ? 'public, max-age=31536000, immutable'
        : 'private, no-store';
    res.setHeader('ETag', `"${obj.hash}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');

    if (req.headers['if-none-match'] === `"${obj.hash}"`) {
      res.setHeader('Cache-Control', cacheHeader);
      return res.status(304).end();
    }

    const format = String(req.query.format || '').toLowerCase();
    const wantsRaw = req.query.raw === '1' || req.query.raw === 'true';
    const accept = String(req.headers.accept || '');
    const prefersHtml = accept.includes('text/html') || !accept || accept.includes('*/*');

    // JSON inspection format
    if (format === 'json') {
      res.setHeader('Cache-Control', 'no-cache');
      if (obj.type === 'tree') {
        return res.json({
          hash: obj.hash,
          type: 'tree',
          size: obj.size,
          hint: obj.hint ?? null,
          entries: parseTreeBuffer(obj.content),
        });
      }
      if (obj.type === 'commit') {
        return res.json({
          hash: obj.hash,
          type: 'commit',
          size: obj.size,
          commit: parseCommitBuffer(obj.content),
        });
      }
      if (obj.type === 'tag') {
        return res.json({
          hash: obj.hash,
          type: 'tag',
          size: obj.size,
          tag: parseTagBuffer(obj.content),
        });
      }
      const classified = gitService.classifyBlobForResponse(obj);
      return res.json({
        hash: obj.hash,
        type: 'blob',
        size: obj.size,
        mimeType: classified.mimeType,
        filename: classified.filename,
        hint: obj.hint ?? null,
        rawUrl: `/${obj.hash}?raw=1`,
      });
    }

    const siteMainRef = await gitService.objectStore.getRef('site', 'refs/heads/main');
    let rootTreeHash: string | undefined;
    if (siteMainRef) {
      const c = await gitService.objectStore.getObjectRaw(siteMainRef.hash);
      if (c && c.type === 'commit') {
        rootTreeHash = parseCommitBuffer(c.content).tree;
      }
    }

    // --- BLOB ---
    if (obj.type === 'blob') {
      const classified = gitService.classifyBlobForResponse(obj);

      if (classified.kind === 'inline-binary') {
        res.setHeader('Content-Type', classified.mimeType);
        res.setHeader('Content-Length', String(obj.content.length));
        res.setHeader('Cache-Control', cacheHeader);
        res.setHeader(
          'Content-Security-Policy',
          "default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'; sandbox",
        );
        return res.status(200).send(obj.content);
      }

      if (classified.kind === 'download-binary') {
        const safeName = classified.filename.replace(/["\\\r\n]/g, '_');
        res.setHeader('Content-Type', 'application/octet-stream');
        res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
        res.setHeader('Content-Length', String(obj.content.length));
        res.setHeader('Cache-Control', cacheHeader);
        return res.status(200).send(obj.content);
      }

      if (wantsRaw || !prefersHtml) {
        res.setHeader('Content-Type', classified.mimeType);
        res.setHeader('Cache-Control', cacheHeader);
        return res.status(200).send(obj.content);
      }

      if (classified.kind === 'markdown') {
        const rawMd = obj.content.toString('utf8');
        const { meta, bodyHtml } = renderMarkdownToSafeHtml(rawMd);
        const metaChips = Object.entries(meta)
          .filter(([k]) => !['type', 'illustration', 'cover', 'turnIds'].includes(k))
          .slice(0, 8)
          .map(
            ([k, v]) =>
              `<span class="meta-chip"><strong>${escapeHtml(k)}:</strong> ${escapeHtml(v)}</span>`,
          )
          .join('');
        const metaBar = metaChips ? `<div class="meta-grid">${metaChips}</div>` : '';
        const entityBadge =
          meta.type === 'story'
            ? 'Story'
            : meta.type === 'chapter'
              ? 'Chapter'
              : meta.type === 'turn'
                ? 'Turn'
                : 'Markdown';
        const studioUrl = obj.hint?.storyId
          ? `/?story=${encodeURIComponent(
              obj.hint.storyId.startsWith('pub-')
                ? obj.hint.storyId
                : `pub-${obj.hint.storyId.replace(/^proj-/, '')}`,
            )}`
          : '/';

        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache');
        res.setHeader(
          'Content-Security-Policy',
          "default-src 'none'; img-src 'self' https:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'",
        );
        return res.status(200).send(
          renderEditorialHtmlPage({
            title: meta.title || obj.hint?.filename || hash.slice(0, 10),
            hash: obj.hash,
            objectType: 'blob',
            badgeLabel: entityBadge,
            subtitle: obj.hint?.virtualPath,
            rawUrl: `/${obj.hash}?raw=1`,
            studioUrl,
            rootTreeHash,
            contentHtml: `${metaBar}${bodyHtml}`,
          }),
        );
      }

      // JSON or plain text in browser
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache');
      return res.status(200).send(
        renderEditorialHtmlPage({
          title: classified.filename,
          hash: obj.hash,
          objectType: 'blob',
          badgeLabel: classified.kind === 'json' ? 'JSON' : 'Text',
          subtitle: obj.hint?.virtualPath,
          rawUrl: `/${obj.hash}?raw=1`,
          rootTreeHash,
          contentHtml: `<pre><code>${escapeHtml(obj.content.toString('utf8'))}</code></pre>`,
        }),
      );
    }

    // --- TREE ---
    if (obj.type === 'tree') {
      const entries = parseTreeBuffer(obj.content);
      const rows = entries
        .map((e) => {
          const isDir = e.mode === '40000';
          const icon = isDir ? '📁' : '📄';
          return `<tr>
            <td class="mono">${escapeHtml(e.mode)}</td>
            <td><a href="/${escapeHtml(e.hash)}">${icon} ${escapeHtml(e.name)}${isDir ? '/' : ''}</a></td>
            <td class="mono"><a href="/${escapeHtml(e.hash)}">${escapeHtml(e.hash.slice(0, 12))}</a></td>
          </tr>`;
        })
        .join('\n');

      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache');
      return res.status(200).send(
        renderEditorialHtmlPage({
          title: obj.hint?.virtualPath || 'Repository Tree',
          hash: obj.hash,
          objectType: 'tree',
          badgeLabel: 'Git Tree',
          subtitle: obj.hint?.virtualPath || '/',
          rawUrl: `/${obj.hash}?format=json`,
          rootTreeHash,
          contentHtml: `<h1>${escapeHtml(obj.hint?.virtualPath || '/')}</h1>
            <table class="tree-table">
              <thead><tr><th>Mode</th><th>Name</th><th>Git Hash</th></tr></thead>
              <tbody>${rows || '<tr><td colspan="3">Empty tree</td></tr>'}</tbody>
            </table>`,
        }),
      );
    }

    // --- COMMIT ---
    if (obj.type === 'commit') {
      const parsed = parseCommitBuffer(obj.content);
      const parentsHtml =
        parsed.parents.length > 0
          ? parsed.parents
              .map((p) => `<a class="mono" href="/${escapeHtml(p)}">${escapeHtml(p)}</a>`)
              .join(', ')
          : '<em>Root commit</em>';

      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache');
      return res.status(200).send(
        renderEditorialHtmlPage({
          title: parsed.message.split('\n')[0] || 'Git Commit',
          hash: obj.hash,
          objectType: 'commit',
          badgeLabel: 'Commit',
          rawUrl: `/${obj.hash}?format=json`,
          rootTreeHash: parsed.tree,
          contentHtml: `<h1>${escapeHtml(parsed.message.trim() || 'Commit')}</h1>
            <div class="meta-grid">
              <span class="meta-chip"><strong>Author:</strong> ${escapeHtml(parsed.author)}</span>
              <span class="meta-chip"><strong>Tree:</strong> <a class="mono" href="/${escapeHtml(parsed.tree)}">${escapeHtml(parsed.tree.slice(0, 12))}</a></span>
            </div>
            <p><strong>Parent:</strong> ${parentsHtml}</p>
            <p><a href="/${escapeHtml(parsed.tree)}">Browse full repository tree &rarr;</a></p>`,
        }),
      );
    }

    // --- TAG ---
    const parsedTag = parseTagBuffer(obj.content);
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache');
    return res.status(200).send(
      renderEditorialHtmlPage({
        title: `Tag ${parsedTag.tag}`,
        hash: obj.hash,
        objectType: 'tag',
        badgeLabel: 'Save Point Tag',
        rawUrl: `/${obj.hash}?format=json`,
        rootTreeHash,
        contentHtml: `<h1>${escapeHtml(parsedTag.tag)}</h1>
          <blockquote>${escapeHtml(parsedTag.message.trim())}</blockquote>
          <p><strong>Tagger:</strong> ${escapeHtml(parsedTag.tagger)}</p>
          <p><strong>Target (${escapeHtml(parsedTag.objectType)}):</strong> <a class="mono" href="/${escapeHtml(parsedTag.object)}">${escapeHtml(parsedTag.object)}</a></p>`,
      }),
    );
  });

  return gitService;
}
