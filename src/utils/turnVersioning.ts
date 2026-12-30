import type {
  SavePoint,
  StoryProject,
  StorySnapshot,
  StoryTurn,
  StoryTurnVersion,
  TurnVersionSource,
} from '../types/story.ts';

const MAX_TURN_VERSIONS = 30;
const MAX_TOTAL_SAVE_POINTS = 50;

function cloneTurnFieldsForVersion(
  turn: Pick<
    StoryTurn,
    | 'sceneTitle'
    | 'location'
    | 'inStoryTime'
    | 'userAction'
    | 'prose'
    | 'choices'
    | 'activeCharacters'
    | 'continuityNotes'
    | 'continuityWarning'
    | 'prefixNote'
    | 'suffixNote'
  >,
) {
  return {
    sceneTitle: turn.sceneTitle ?? '',
    location: turn.location ?? '',
    inStoryTime: turn.inStoryTime ?? '',
    userAction: turn.userAction ?? null,
    prose: Array.isArray(turn.prose) ? [...turn.prose] : [],
    choices: Array.isArray(turn.choices)
      ? turn.choices.map((c) => ({ ...c }))
      : [],
    activeCharacters: Array.isArray(turn.activeCharacters)
      ? [...turn.activeCharacters]
      : [],
    continuityNotes: Array.isArray(turn.continuityNotes)
      ? [...turn.continuityNotes]
      : [],
    continuityWarning: turn.continuityWarning ?? null,
    ...(turn.prefixNote !== undefined ? { prefixNote: turn.prefixNote } : {}),
    ...(turn.suffixNote !== undefined ? { suffixNote: turn.suffixNote } : {}),
  };
}

function makeVersionId(turnId: string, versionNumber: number, now: number): string {
  return `${turnId}-v${versionNumber}-${now.toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

/**
 * Ensures a turn has a baseline version array (seeding v1 from the current turn if absent)
 * and syncs any in-place edits made to the currently active version before branching/switching.
 */
function ensureSeededVersions(turn: StoryTurn): {
  versions: StoryTurnVersion[];
  activeVersionId: string;
} {
  const existing = Array.isArray(turn.versions) ? turn.versions : [];
  if (existing.length === 0) {
    const v1: StoryTurnVersion = {
      id: `${turn.id}-v1`,
      versionNumber: 1,
      source: 'original',
      summary: 'Original turn',
      ...cloneTurnFieldsForVersion(turn),
      createdAt: typeof turn.timestamp === 'number' ? turn.timestamp : Date.now(),
    };
    return { versions: [v1], activeVersionId: v1.id };
  }

  const activeId =
    turn.activeVersionId && existing.some((v) => v.id === turn.activeVersionId)
      ? turn.activeVersionId
      : existing[existing.length - 1].id;

  const synced = existing.map((v) =>
    v.id === activeId
      ? {
          ...v,
          ...cloneTurnFieldsForVersion(turn),
        }
      : v,
  );
  return { versions: synced, activeVersionId: activeId };
}

export interface CreateTurnVersionOptions {
  source: TurnVersionSource;
  summary?: string;
  previousVersionSavePointId?: string;
  now?: number;
}

/**
 * Applies a turn correction / AI rewrite as a brand-new version while keeping
 * the previous version(s) intact in `turn.versions` and optionally linking the
 * pre-correction version to an auto-captured SavePoint.
 */
export function createVersionedTurn(
  existingTurn: StoryTurn,
  nextTurn: Partial<StoryTurn>,
  options: CreateTurnVersionOptions,
): StoryTurn {
  const now = options.now ?? Date.now();
  const { versions: seeded, activeVersionId } = ensureSeededVersions(existingTurn);

  const baseVersions = options.previousVersionSavePointId
    ? seeded.map((v) =>
        v.id === activeVersionId && !v.savePointId
          ? { ...v, savePointId: options.previousVersionSavePointId }
          : v,
      )
    : seeded;

  const highestVersionNum = baseVersions.reduce(
    (max, v) => Math.max(max, v.versionNumber),
    0,
  );
  const nextVersionNumber = highestVersionNum + 1;

  const mergedNext: StoryTurn = {
    ...existingTurn,
    ...nextTurn,
    id: existingTurn.id,
    turnNumber: existingTurn.turnNumber,
    illustration:
      nextTurn.illustration !== undefined
        ? nextTurn.illustration
        : existingTurn.illustration,
    prefixNote:
      nextTurn.prefixNote !== undefined
        ? nextTurn.prefixNote
        : existingTurn.prefixNote,
    suffixNote:
      nextTurn.suffixNote !== undefined
        ? nextTurn.suffixNote
        : existingTurn.suffixNote,
    selectedChoiceId:
      nextTurn.selectedChoiceId !== undefined
        ? nextTurn.selectedChoiceId
        : existingTurn.selectedChoiceId,
    timestamp: now,
  };

  const trimmedSummary = options.summary?.trim();
  const newVersion: StoryTurnVersion = {
    id: makeVersionId(existingTurn.id, nextVersionNumber, now),
    versionNumber: nextVersionNumber,
    source: options.source,
    ...(trimmedSummary ? { summary: trimmedSummary.slice(0, 180) } : {}),
    ...cloneTurnFieldsForVersion(mergedNext),
    createdAt: now,
  };

  let combined = [...baseVersions, newVersion];
  if (combined.length > MAX_TURN_VERSIONS) {
    combined = [combined[0], ...combined.slice(-(MAX_TURN_VERSIONS - 1))];
  }

  return {
    ...mergedNext,
    versions: combined,
    activeVersionId: newVersion.id,
  };
}

/**
 * Builds an automatic SavePoint for the pre-correction state of a turn so turn
 * versioning integrates directly with Save Points & full-story rollback.
 */
export function buildTurnVersionSavePoint(
  project: StoryProject,
  targetTurn: StoryTurn,
  snapshot: StorySnapshot,
  reasonLabel: string,
  now = Date.now(),
): SavePoint {
  const { versions, activeVersionId } = ensureSeededVersions(targetTurn);
  const activeVersion =
    versions.find((v) => v.id === activeVersionId) ?? versions[versions.length - 1];
  const turnNumStr = String(targetTurn.turnNumber).padStart(2, '0');
  const titlePart = targetTurn.sceneTitle?.trim() || `Turn ${turnNumStr}`;

  return {
    id: `sp-tv-${targetTurn.id}-v${activeVersion.versionNumber}-${now.toString(36)}`,
    label: `Turn ${turnNumStr} (v${activeVersion.versionNumber}) — ${reasonLabel}`,
    createdAt: now,
    turnNumber: targetTurn.turnNumber,
    sceneTitle: titlePart,
    snapshot,
    kind: 'turn_version',
    turnId: targetTurn.id,
    versionId: activeVersion.id,
    versionNumber: activeVersion.versionNumber,
  };
}

/**
 * Prepends a SavePoint while bounding total SavePoints without evicting manual
 * checkpoints unless manual checkpoints alone exceed the cap.
 */
export function prependSavePointBounded(
  existing: SavePoint[],
  next: SavePoint,
): SavePoint[] {
  const combined = [next, ...existing];
  if (combined.length <= MAX_TOTAL_SAVE_POINTS) {
    return combined;
  }
  // Prefer evicting oldest automatic turn_version save points first
  const out = [...combined];
  for (let i = out.length - 1; i >= 0 && out.length > MAX_TOTAL_SAVE_POINTS; i -= 1) {
    if (out[i].kind === 'turn_version') {
      out.splice(i, 1);
    }
  }
  return out.slice(0, MAX_TOTAL_SAVE_POINTS);
}

/**
 * Switches a turn's active displayed content to a previously saved version,
 * preserving all other versions in `turn.versions`.
 */
export function switchTurnVersion(
  turn: StoryTurn,
  targetVersionId: string,
): StoryTurn {
  if (!Array.isArray(turn.versions) || turn.versions.length === 0) {
    return turn;
  }
  const { versions, activeVersionId } = ensureSeededVersions(turn);
  if (targetVersionId === activeVersionId) {
    return turn;
  }
  const target = versions.find((v) => v.id === targetVersionId);
  if (!target) {
    return turn;
  }

  return {
    ...turn,
    ...cloneTurnFieldsForVersion(target),
    versions,
    activeVersionId: target.id,
  };
}

/**
 * When restoring a SavePoint, merges turn version histories from the current
 * project into the restored turns so restoring an older checkpoint never wipes
 * newer turn versions — they stay accessible behind the Turn's version menu.
 */
export function mergeTurnVersionsOnRestore(
  currentTurns: StoryTurn[],
  restoredTurns: StoryTurn[],
): StoryTurn[] {
  const currentById = new Map<string, StoryTurn>();
  for (const t of currentTurns) {
    currentById.set(t.id, t);
  }

  return restoredTurns.map((restoredTurn) => {
    const currentTurn = currentById.get(restoredTurn.id);
    if (!currentTurn) {
      return restoredTurn;
    }

    const currentHasVersions =
      Array.isArray(currentTurn.versions) && currentTurn.versions.length > 0;
    const restoredHasVersions =
      Array.isArray(restoredTurn.versions) && restoredTurn.versions.length > 0;

    if (!currentHasVersions && !restoredHasVersions) {
      return restoredTurn;
    }

    const restoredSeed = ensureSeededVersions(restoredTurn);
    const currentSeed = ensureSeededVersions(currentTurn);

    const byId = new Map<string, StoryTurnVersion>();
    for (const v of restoredSeed.versions) {
      byId.set(v.id, v);
    }
    for (const v of currentSeed.versions) {
      const existing = byId.get(v.id);
      if (!existing) {
        byId.set(v.id, v);
      } else if (!existing.savePointId && v.savePointId) {
        byId.set(v.id, { ...existing, savePointId: v.savePointId });
      }
    }

    const mergedVersions = Array.from(byId.values()).sort((a, b) =>
      a.versionNumber !== b.versionNumber
        ? a.versionNumber - b.versionNumber
        : a.createdAt - b.createdAt,
    );

    const activeId = byId.has(restoredSeed.activeVersionId)
      ? restoredSeed.activeVersionId
      : mergedVersions[mergedVersions.length - 1].id;

    return {
      ...restoredTurn,
      versions: mergedVersions.slice(-MAX_TURN_VERSIONS),
      activeVersionId: activeId,
    };
  });
}

export interface TurnVersionMeta {
  versions: StoryTurnVersion[];
  activeVersion: StoryTurnVersion | null;
  activeVersionNumber: number;
  latestVersionNumber: number;
  totalVersions: number;
  isViewingOlderVersion: boolean;
}

export function getTurnVersionMeta(turn: StoryTurn): TurnVersionMeta {
  const versions = Array.isArray(turn.versions) ? turn.versions : [];
  if (versions.length <= 1) {
    return {
      versions,
      activeVersion: versions[0] ?? null,
      activeVersionNumber: versions[0]?.versionNumber ?? 1,
      latestVersionNumber: versions[0]?.versionNumber ?? 1,
      totalVersions: Math.max(1, versions.length),
      isViewingOlderVersion: false,
    };
  }

  const active =
    versions.find((v) => v.id === turn.activeVersionId) ??
    versions[versions.length - 1];
  const latest = versions[versions.length - 1];

  return {
    versions,
    activeVersion: active,
    activeVersionNumber: active.versionNumber,
    latestVersionNumber: latest.versionNumber,
    totalVersions: versions.length,
    isViewingOlderVersion: active.id !== latest.id,
  };
}

export function formatTurnVersionSourceLabel(source: TurnVersionSource): string {
  switch (source) {
    case 'ai_rewrite':
      return 'AI Rewrite';
    case 'correction':
      return 'Correction';
    case 'manual_edit':
      return 'Manual Edit';
    case 'original':
    default:
      return 'Original';
  }
}

/**
 * Strips version history and inline base64 illustrations from turns before sending
 * a snapshot to AI endpoints (prevents context bloat and 413 payload errors).
 */
export function stripTurnsForAiSnapshot(turns: StoryTurn[]): StoryTurn[] {
  return turns.map((turn) => {
    const copy: StoryTurn = JSON.parse(JSON.stringify(turn));
    delete copy.versions;
    delete copy.activeVersionId;
    if (copy.illustration?.dataUrl?.startsWith('data:')) {
      copy.illustration = {
        ...copy.illustration,
        dataUrl: '',
      };
    }
    return copy;
  });
}
