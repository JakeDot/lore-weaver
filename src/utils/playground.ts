import type { PublicStoryWork } from '../types/story';

export const PLAYGROUND_STORY_ID = 'lore-weaver-playground';

export function createPlaygroundStory(now = Date.now()): PublicStoryWork {
  const starterTurn = {
    id: 'playground-opening',
    turnNumber: 1,
    sceneTitle: 'The Doorway',
    location: 'A quiet meadow',
    inStoryTime: 'A moment ago',
    userAction: null,
    prose: [
      'A door appeared in the middle of the meadow. It had no hinges, no handle, and a note pinned to its surface: “Whoever opens this must decide what happens next.”',
    ],
    choices: [],
    selectedChoiceId: null,
    activeCharacters: [],
    continuityNotes: [],
    continuityWarning: null,
    timestamp: now,
    authorName: 'Lore Weaver Community',
  };

  return {
    id: PLAYGROUND_STORY_ID,
    ownerUid: 'system-playground',
    sourceStoryId: PLAYGROUND_STORY_ID,
    authorName: 'Lore Weaver Community',
    title: 'Playground',
    universe: 'Lore Weaver',
    setting: 'A shared story',
    tone: 'Collaborative',
    premise:
      'Add the next turn to this open community story. Build on what came before and leave room for the next writer.',
    isPrivate: false,
    isOpen: true,
    isPlayground: true,
    tags: {
      rating: 'Not Rated',
      warnings: ['Creator Chose Not To Use Archive Warnings'],
      categories: ['Other'],
      fandoms: [],
      relationships: [],
      characters: [],
      freeforms: ['Collaborative Story', 'Open Playground'],
    },
    turns: [starterTurn],
    chapters: [],
    characters: [],
    wordCount: starterTurn.prose.join(' ').trim().split(/\s+/).length,
    kudosCount: 0,
    megaKudosCount: 0,
    reactionCounts: {},
    commentCount: 0,
    commentModerationEnabled: false,
    createdAtMs: now,
    updatedAtMs: now,
  };
}
