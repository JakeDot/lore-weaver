export const REACTION_CATALOG = [
  { key: 'mega_kudos', emoji: '⚡', label: 'Mega Kudos', isMega: true },
  { key: 'spark', emoji: '✨', label: 'Brilliant', isMega: false },
  { key: 'fire', emoji: '🔥', label: 'Thrilling', isMega: false },
  { key: 'mind_blown', emoji: '🤯', label: 'Plot Twist', isMega: false },
  { key: 'moved', emoji: '🥹', label: 'Moved Me', isMega: false },
  { key: 'clap', emoji: '👏', label: 'Bravo', isMega: false },
  { key: 'page_turner', emoji: '📚', label: 'Page-Turner', isMega: false },
] as const;

export type StoryReactionKey = (typeof REACTION_CATALOG)[number]['key'];

export const VALID_REACTION_KEYS = new Set<string>(
  REACTION_CATALOG.map((item) => item.key),
);

export function isValidReactionKey(value: unknown): value is StoryReactionKey {
  return typeof value === 'string' && VALID_REACTION_KEYS.has(value);
}

export interface StoryReactionSummary {
  counts: Record<string, number>;
  myReactions: StoryReactionKey[];
  megaKudosCount: number;
}
