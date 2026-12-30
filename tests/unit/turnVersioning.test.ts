import { describe, expect, it } from 'vitest';
import type {
  SavePoint,
  StoryProject,
  StorySnapshot,
  StoryTurn,
} from '../../src/types/story';
import {
  buildTurnVersionSavePoint,
  createVersionedTurn,
  getTurnVersionMeta,
  mergeTurnVersionsOnRestore,
  prependSavePointBounded,
  stripTurnsForAiSnapshot,
  switchTurnVersion,
} from '../../src/utils/turnVersioning';

function makeTurn(overrides: Partial<StoryTurn> = {}): StoryTurn {
  return {
    id: 'turn-1',
    turnNumber: 1,
    sceneTitle: 'The Locked Courtyard',
    location: 'North Arcade',
    inStoryTime: 'Midnight',
    userAction: 'Inspect the brass padlock',
    prose: ['Rain ticked across the slate flagstones while the padlock stayed shut.'],
    choices: [
      {
        id: 'c1',
        label: 'Pick the lock',
        intent: 'Enter quietly',
        consequenceHint: 'Risks waking the caretaker.',
      },
    ],
    selectedChoiceId: null,
    activeCharacters: ['Elara'],
    continuityNotes: ['Padlock is brass'],
    continuityWarning: null,
    illustration: {
      id: 'ill-1',
      dataUrl: '/api/media/abc123',
      caption: 'The Locked Courtyard',
      promptUsed: 'Rainy courtyard',
      artStyle: 'Ink',
      source: 'generated',
      createdAt: 1000,
    },
    prefixNote: 'Opening author note',
    suffixNote: 'Closing author note',
    timestamp: 1000,
    ...overrides,
  };
}

function makeSnapshot(turns: StoryTurn[]): StorySnapshot {
  return {
    title: 'Clockwork Nocturne',
    universe: 'Original Fantasy',
    setting: 'Sunken Conservatory',
    tone: 'Atmospheric',
    premise: 'A midnight mystery.',
    protagonistId: 'char-1',
    characters: [],
    crossIndex: [],
    turns,
    chapters: [],
  };
}

function makeProject(turns: StoryTurn[]): StoryProject {
  return {
    id: 'story-1',
    ...makeSnapshot(turns),
    savePoints: [],
    updatedAt: 1000,
  };
}

describe('turnVersioning utilities', () => {
  it('creates v1 and v2 on first correction while preserving attachments and linking SavePoint', () => {
    const original = makeTurn();
    const updated = createVersionedTurn(
      original,
      {
        sceneTitle: 'The Unlatched Courtyard',
        prose: ['Rain ticked across the slate flagstones, and the brass padlock hung open.'],
      },
      {
        source: 'ai_rewrite',
        summary: 'Padlock should already be open',
        previousVersionSavePointId: 'sp-tv-turn-1-v1',
        now: 2000,
      },
    );

    expect(updated.sceneTitle).toBe('The Unlatched Courtyard');
    expect(updated.prose[0]).toContain('hung open');
    expect(updated.illustration?.dataUrl).toBe('/api/media/abc123');
    expect(updated.prefixNote).toBe('Opening author note');
    expect(updated.suffixNote).toBe('Closing author note');
    expect(updated.versions).toHaveLength(2);
    expect(updated.versions?.[0].versionNumber).toBe(1);
    expect(updated.versions?.[0].source).toBe('original');
    expect(updated.versions?.[0].savePointId).toBe('sp-tv-turn-1-v1');
    expect(updated.versions?.[0].prose[0]).toContain('stayed shut');
    expect(updated.versions?.[1].versionNumber).toBe(2);
    expect(updated.versions?.[1].source).toBe('ai_rewrite');
    expect(updated.activeVersionId).toBe(updated.versions?.[1].id);

    const meta = getTurnVersionMeta(updated);
    expect(meta.activeVersionNumber).toBe(2);
    expect(meta.totalVersions).toBe(2);
    expect(meta.isViewingOlderVersion).toBe(false);
  });

  it('switches between older and newer versions without losing history', () => {
    const original = makeTurn();
    const v2 = createVersionedTurn(
      original,
      { prose: ['Revised paragraph v2.'] },
      { source: 'correction', summary: 'Fix continuity', now: 2000 },
    );
    const v3 = createVersionedTurn(
      v2,
      { prose: ['Third revision v3.'] },
      { source: 'ai_rewrite', summary: 'Sharpen dialogue', now: 3000 },
    );

    expect(v3.versions).toHaveLength(3);
    const v1Id = v3.versions![0].id;
    const v3Id = v3.versions![2].id;

    const viewingV1 = switchTurnVersion(v3, v1Id);
    expect(viewingV1.prose[0]).toContain('stayed shut');
    expect(viewingV1.versions).toHaveLength(3);
    expect(getTurnVersionMeta(viewingV1).isViewingOlderVersion).toBe(true);
    expect(getTurnVersionMeta(viewingV1).activeVersionNumber).toBe(1);

    const backToV3 = switchTurnVersion(viewingV1, v3Id);
    expect(backToV3.prose[0]).toBe('Third revision v3.');
    expect(getTurnVersionMeta(backToV3).isViewingOlderVersion).toBe(false);
    expect(getTurnVersionMeta(backToV3).activeVersionNumber).toBe(3);
  });

  it('integrates with SavePoints and preserves newer turn versions when restoring an older snapshot', () => {
    const original = makeTurn();
    const projectBefore = makeProject([original]);
    const snapshotBefore = makeSnapshot([original]);

    const sp = buildTurnVersionSavePoint(
      projectBefore,
      original,
      snapshotBefore,
      'Before AI rewrite',
      2000,
    );
    expect(sp.kind).toBe('turn_version');
    expect(sp.turnId).toBe('turn-1');
    expect(sp.versionNumber).toBe(1);
    expect(sp.label).toContain('Turn 01 (v1)');

    const v2 = createVersionedTurn(
      original,
      { prose: ['Newer v2 prose after rewrite.'] },
      {
        source: 'ai_rewrite',
        summary: 'AI rewrite',
        previousVersionSavePointId: sp.id,
        now: 2000,
      },
    );

    // Restore the older snapshot (which only had unversioned original turn)
    const restoredTurns = mergeTurnVersionsOnRestore([v2], snapshotBefore.turns);
    expect(restoredTurns).toHaveLength(1);
    expect(restoredTurns[0].prose[0]).toContain('stayed shut');
    expect(restoredTurns[0].versions).toHaveLength(2);
    expect(restoredTurns[0].versions?.[0].savePointId).toBe(sp.id);
    expect(restoredTurns[0].versions?.[1].prose[0]).toBe('Newer v2 prose after rewrite.');
    expect(getTurnVersionMeta(restoredTurns[0]).isViewingOlderVersion).toBe(true);
  });

  it('bounds save points by evicting oldest automatic turn_version entries before manual checkpoints', () => {
    const baseTurn = makeTurn();
    const snap = makeSnapshot([baseTurn]);

    let list: SavePoint[] = Array.from({ length: 50 }, (_, idx) => ({
      id: `sp-${idx}`,
      label: idx === 49 ? 'Manual Checkpoint' : `Auto ${idx}`,
      createdAt: 1000 + idx,
      turnNumber: 1,
      sceneTitle: 'Title',
      snapshot: snap,
      kind: idx === 49 ? 'manual' : 'turn_version',
    }));

    list = prependSavePointBounded(list, {
      id: 'sp-newest',
      label: 'Newest Auto',
      createdAt: 9999,
      turnNumber: 1,
      sceneTitle: 'Title',
      snapshot: snap,
      kind: 'turn_version',
    });

    expect(list).toHaveLength(50);
    expect(list[0].id).toBe('sp-newest');
    expect(list.some((sp) => sp.id === 'sp-49' && sp.kind === 'manual')).toBe(true);
    expect(list.some((sp) => sp.id === 'sp-48')).toBe(false);
  });

  it('strips versions and inline data URLs from AI snapshots while keeping /api/media URLs', () => {
    const v2 = createVersionedTurn(
      makeTurn({
        illustration: {
          id: 'ill-inline',
          dataUrl: 'data:image/png;base64,AAAA',
          caption: 'Inline',
          promptUsed: 'Prompt',
          artStyle: 'Ink',
          source: 'generated',
          createdAt: 1000,
        },
      }),
      { prose: ['Updated'] },
      { source: 'correction', now: 2000 },
    );
    const gridfsTurn = makeTurn({ id: 'turn-2', turnNumber: 2 });

    const stripped = stripTurnsForAiSnapshot([v2, gridfsTurn]);
    expect(stripped[0].versions).toBeUndefined();
    expect(stripped[0].activeVersionId).toBeUndefined();
    expect(stripped[0].illustration?.dataUrl).toBe('');
    expect(stripped[1].illustration?.dataUrl).toBe('/api/media/abc123');
  });
});
