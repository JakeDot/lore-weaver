import { UNIVERSE_TEMPLATES } from '../src/data/presets.ts';
import type { StoryComment, StoryTurn } from '../src/types/story.ts';
import type { MongoDataStore } from './mongoStore.ts';

export const DEFAULT_ADMIN_EMAIL = 'admin@folio-and-canon.local';
export const DEFAULT_DB_NAME = 'folio_and_canon';

const SEED_NOW = 1763400000000;

const INITIAL_KUDO_COUNTS: Record<string, number> = {
  'pub-hogwarts-1995': 42,
  'pub-dune-arrakeen': 29,
  'pub-meridian-1889': 36,
  'pub-container-of-secrets': 31,
  'pub-cyberpunk-2144': 38,
};

function countWords(turns: StoryTurn[]): number {
  let count = 0;
  for (const turn of turns) {
    for (const para of turn.prose) {
      const trimmed = para.trim();
      if (trimmed) count += trimmed.split(/\s+/).length;
    }
  }
  return count;
}

function publicIdForProject(projectId: string): string {
  const clean = projectId.replace(/[^a-zA-Z0-9_-]/g, '-');
  return clean.startsWith('proj-') ? `pub-${clean.slice(5)}`.slice(0, 128) : `pub-${clean}`.slice(0, 128);
}

function buildSeedComments(publicId: string): StoryComment[] {
  if (publicId === 'pub-hogwarts-1995') {
    const turnId = UNIVERSE_TEMPLATES[0]?.starterProject.turns[0]?.id ?? 'turn-hp-1';
    return [
      {
        id: 'cmt-seed-hp-1',
        storyId: publicId,
        authorUid: 'reader-luna-archive',
        authorName: 'M. Lovegood',
        body: 'The detail about the wand-core ledger excluding Muggle-born third-years sets up the Ministry conspiracy brilliantly. Already hooked.',
        targetType: 'scene',
        targetId: turnId,
        targetLabel: 'Scene 01 — The Ledger Behind the Tapestry',
        chapterOrSceneLabel: 'Scene 01 — The Ledger Behind the Tapestry',
        storyIsPrivate: false,
        createdAtMs: SEED_NOW - 1000 * 60 * 60 * 5,
        updatedAtMs: SEED_NOW - 1000 * 60 * 60 * 5,
      },
      {
        id: 'cmt-seed-hp-2',
        storyId: publicId,
        authorUid: 'reader-order-owl',
        authorName: 'Archivist Finnegan',
        body: 'Hermione’s immediate instinct to check Filch vs. Snape on the Marauder’s Map feels completely faithful to fifth-year canon.',
        targetType: 'scene',
        targetId: turnId,
        targetLabel: 'Scene 01 — The Ledger Behind the Tapestry',
        chapterOrSceneLabel: 'Scene 01 — The Ledger Behind the Tapestry',
        parentCommentId: 'cmt-seed-hp-1',
        storyIsPrivate: false,
        createdAtMs: SEED_NOW - 1000 * 60 * 60 * 2,
        updatedAtMs: SEED_NOW - 1000 * 60 * 60 * 2,
      },
    ];
  }
  if (publicId === 'pub-dune-arrakeen') {
    const turnId = UNIVERSE_TEMPLATES[1]?.starterProject.turns[0]?.id ?? 'turn-dune-1';
    return [
      {
        id: 'cmt-seed-dune-1',
        storyId: publicId,
        authorUid: 'reader-sietch-tabr',
        authorName: 'Chani of the Sietch',
        body: 'Leaving the water untouched to frame a desert kill is a razor-sharp Mentat detail. Curious how Shadout Mapes reacts.',
        targetType: 'scene',
        targetId: turnId,
        targetLabel: 'Scene 01 — Moisture on the Conservatory Stone',
        chapterOrSceneLabel: 'Scene 01 — Moisture on the Conservatory Stone',
        storyIsPrivate: false,
        createdAtMs: SEED_NOW - 1000 * 60 * 60 * 9,
        updatedAtMs: SEED_NOW - 1000 * 60 * 60 * 9,
      },
    ];
  }
  if (publicId === 'pub-meridian-1889') {
    const turnId = UNIVERSE_TEMPLATES[2]?.starterProject.turns[0]?.id ?? 'turn-pm-1';
    return [
      {
        id: 'cmt-seed-pm-1',
        storyId: publicId,
        authorUid: 'reader-harbor-watch',
        authorName: 'E. Holloway',
        body: 'A pocket astrolabe that spins backward when someone lies is such a tactile detective hook—especially under a 45-minute tide clock.',
        targetType: 'scene',
        targetId: turnId,
        targetLabel: 'Scene 01 — The Backward Escapement',
        chapterOrSceneLabel: 'Scene 01 — The Backward Escapement',
        storyIsPrivate: false,
        createdAtMs: SEED_NOW - 1000 * 60 * 60 * 14,
        updatedAtMs: SEED_NOW - 1000 * 60 * 60 * 14,
      },
    ];
  }
  if (publicId === 'pub-container-of-secrets') {
    const turnId = UNIVERSE_TEMPLATES[3]?.starterProject.turns[0]?.id ?? 'turn-cos-1';
    return [
      {
        id: 'cmt-seed-cos-1',
        storyId: publicId,
        authorUid: 'reader-bugcatcher-jakedot',
        authorName: 'Bugcatcher JakeDot',
        body: 'Snape deducting ten points from Gryffindor for blocking Port 3000 on an uncached MongoDB download is painfully accurate. Instant Mega-Kudos.',
        targetType: 'scene',
        targetId: turnId,
        targetLabel: 'Scene 01 — The Container of Secrets (Port 3000)',
        chapterOrSceneLabel: 'Scene 01 — The Container of Secrets (Port 3000)',
        storyIsPrivate: false,
        createdAtMs: SEED_NOW - 1000 * 60 * 60 * 1,
        updatedAtMs: SEED_NOW - 1000 * 60 * 60 * 1,
      },
    ];
  }
  if (publicId === 'pub-cyberpunk-2144') {
    const turnId = UNIVERSE_TEMPLATES[4]?.starterProject.turns[0]?.id ?? 'turn-cyber-1';
    return [
      {
        id: 'cmt-seed-cyber-1',
        storyId: publicId,
        authorUid: 'reader-netrunner-zero',
        authorName: 'Zero-Cool Netrunner',
        body: 'The rain-slicked noodle bar atmosphere and the quantum drive handover give off classic cyberpunk noir vibes. Brilliant opening!',
        targetType: 'scene',
        targetId: turnId,
        targetLabel: 'Scene 01 — The Rain at Pier 12',
        chapterOrSceneLabel: 'Scene 01 — The Rain at Pier 12',
        storyIsPrivate: false,
        createdAtMs: SEED_NOW - 1000 * 60 * 60 * 3,
        updatedAtMs: SEED_NOW - 1000 * 60 * 60 * 3,
      },
    ];
  }
  return [];
}

export async function seedDatabaseWithSamples(
  store: MongoDataStore,
  options: {
    adminEmail: string;
    adminPassword: string;
    adminDisplayName?: string;
    adminUsername?: string;
  },
): Promise<{ adminUid: string; adminEmail: string; seededStories: number }> {
  const adminUser = await store.upsertSeedAdminUser({
    email: options.adminEmail,
    password: options.adminPassword,
    displayName: options.adminDisplayName ?? 'Archive Administrator',
    username: options.adminUsername ?? 'Admin',
  });

  for (let idx = 0; idx < UNIVERSE_TEMPLATES.length; idx += 1) {
    const tpl = UNIVERSE_TEMPLATES[idx];
    const base = tpl.starterProject;
    const publicId = publicIdForProject(base.id);
    const updatedAtMs = SEED_NOW - idx * 1000 * 60 * 60 * 3;
    const comments = buildSeedComments(publicId);
    const kudosCount = INITIAL_KUDO_COUNTS[publicId] ?? 12;

    await store.seedSampleStory(adminUser, base, {
      publicId,
      authorName: 'Folio & Canon Editorial',
      kudosCount,
      comments,
      wordCount: countWords(base.turns),
      updatedAtMs,
    });
  }

  return {
    adminUid: adminUser.uid,
    adminEmail: adminUser.email,
    seededStories: UNIVERSE_TEMPLATES.length,
  };
}
