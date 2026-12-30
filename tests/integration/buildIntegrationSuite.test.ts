// @vitest-environment node
import http from 'http';
import { AddressInfo } from 'net';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApiApp } from '../../server/apiApp';

describe('Build Integration Suite - Advanced Features', () => {
  let server: http.Server;
  let baseUrl = '';
  const continueSpy = vi.fn(async () => ({
    suggestions: [
      {
        label: 'Unseal the archive gate',
        intent: 'Escalate discovery inside the lower vault',
        proseSuggestion:
          'Lantern light caught the hairline seam beneath the keystone. With a quiet click, the iron bolt yielded inward.',
      },
    ],
  }));

  beforeAll(async () => {
    const app = createApiApp({
      disableRateLimiting: true,
      handlers: {
        generateBranchContinuation: continueSpy,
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
    if (server) {
      await new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
    }
  });

  it('supports AI branch continuation generation API endpoint with validation', async () => {
    const missingRes = await fetch(`${baseUrl}/api/ai/continue`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    expect(missingRes.status).toBe(400);

    const sampleSnapshot = {
      title: 'Test Manuscript',
      universe: 'Fantasy Realm',
      setting: 'Ancient Citadel',
      tone: 'Epic & Mysterious',
      premise: 'A hidden key is discovered.',
      protagonistId: 'char-1',
      turns: [
        {
          id: 'turn-1',
          turnNumber: 1,
          sceneTitle: 'The Citadel Gate',
          location: 'Ancient Citadel',
          inStoryTime: 'Dawn',
          userAction: null,
          prose: ['The gates swung open with a heavy groan.'],
          choices: [],
          selectedChoiceId: null,
          activeCharacters: ['Hero'],
          continuityNotes: [],
          continuityWarning: null,
          timestamp: Date.now(),
        },
      ],
      characters: [],
      crossIndex: [],
      chapters: [],
    };

    const res = await fetch(`${baseUrl}/api/ai/continue`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        snapshot: sampleSnapshot,
        targetTurnId: 'turn-1',
        modelConfig: { model: 'gemini-4-hydrogen', thinkingLevel: 'HIGH' },
      }),
    });

    expect(res.status).toBe(200);
    const data = (await res.json()) as {
      suggestions: Array<{ label: string; intent: string; proseSuggestion: string }>;
    };
    expect(data.suggestions).toHaveLength(1);
    expect(data.suggestions[0].label).toBe('Unseal the archive gate');
    expect(continueSpy).toHaveBeenCalledTimes(1);
  });

  it('verifies health, config, and live Git manifest endpoints', async () => {
    const healthRes = await fetch(`${baseUrl}/api/health`);
    expect(healthRes.status).toBe(200);
    const healthData = (await healthRes.json()) as { ok: boolean };
    expect(healthData.ok).toBe(true);

    const configRes = await fetch(`${baseUrl}/api/config`);
    expect(configRes.status).toBe(200);
    const configData = (await configRes.json()) as { availableModels: string[] };
    expect(Array.isArray(configData.availableModels)).toBe(true);

    const manifestRes = await fetch(`${baseUrl}/api/git/manifest`);
    expect(manifestRes.status).toBe(200);
    const manifestData = (await manifestRes.json()) as {
      headCommitHash: string;
      stories: unknown[];
    };
    expect(manifestData.headCommitHash).toMatch(/^[0-9a-f]{40}$/);
    expect(Array.isArray(manifestData.stories)).toBe(true);
  });
});
