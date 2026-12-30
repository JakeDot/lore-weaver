export type CharacterRole = 'Protagonist' | 'Companion' | 'Antagonist' | 'NPC';

export type CharacterOrigin = 'canon' | 'original' | 'emergent';

export interface CharacterRelationship {
  targetName: string;
  relation: string;
}

export interface CharacterProfile {
  id: string;
  name: string;
  role: CharacterRole;
  origin: CharacterOrigin;
  summary: string;
  pros: string[];
  flaws: string[];
  motivation: string;
  voiceAndMannerisms: string;
  status: string;
  location: string;
  inventory: string[];
  relationships: CharacterRelationship[];
  deducedFromContext: boolean;
}

export type CrossIndexCategory =
  | 'world_rule'
  | 'character_state'
  | 'location'
  | 'item'
  | 'timeline'
  | 'plot_thread';

export type CrossIndexStatus = 'active' | 'resolved' | 'conflict';

export interface CrossIndexEntry {
  id: string;
  category: CrossIndexCategory;
  title: string;
  detail: string;
  tags: string[];
  status: CrossIndexStatus;
  introducedAtTurn: number;
  lastVerifiedTurn: number;
  pinned: boolean;
}

export interface StoryChoice {
  id: string;
  label: string;
  intent: string;
  consequenceHint: string;
}

export interface StoryIllustration {
  id: string;
  dataUrl: string;
  mediaId?: string;
  storage?: 'gridfs' | 'inline';
  sizeBytes?: number;
  caption: string;
  promptUsed?: string;
  artStyle?: string;
  source: 'uploaded' | 'generated';
  createdAt: number;
}

export type TurnVersionSource =
  | 'original'
  | 'manual_edit'
  | 'correction'
  | 'ai_rewrite';

export interface StoryTurnVersion {
  id: string;
  versionNumber: number;
  source: TurnVersionSource;
  summary?: string;
  sceneTitle: string;
  location: string;
  inStoryTime: string;
  userAction: string | null;
  prose: string[];
  choices: StoryChoice[];
  activeCharacters: string[];
  continuityNotes: string[];
  continuityWarning: string | null;
  prefixNote?: string;
  suffixNote?: string;
  savePointId?: string;
  createdAt: number;
}

export interface StoryTurn {
  id: string;
  turnNumber: number;
  authorName?: string;
  sceneTitle: string;
  location: string;
  inStoryTime: string;
  userAction: string | null;
  prose: string[];
  choices: StoryChoice[];
  selectedChoiceId: string | null;
  activeCharacters: string[];
  continuityNotes: string[];
  continuityWarning: string | null;
  prefixNote?: string;
  suffixNote?: string;
  illustration?: StoryIllustration | null;
  versions?: StoryTurnVersion[];
  activeVersionId?: string;
  timestamp: number;
}

export interface StoryChapter {
  id: string;
  chapterNumber: number;
  title: string;
  summary: string;
  prefixNote?: string;
  suffixNote?: string;
  turnIds: string[];
  illustration?: StoryIllustration | null;
  mergedAt: number;
}

export interface StorySnapshot {
  title: string;
  universe: string;
  setting: string;
  tone: string;
  premise: string;
  prefixNote?: string;
  suffixNote?: string;
  protagonistId: string;
  turns: StoryTurn[];
  characters: CharacterProfile[];
  crossIndex: CrossIndexEntry[];
  chapters?: StoryChapter[];
}

export type SavePointKind = 'manual' | 'branch_backup' | 'turn_version';

export interface SavePoint {
  id: string;
  label: string;
  createdAt: number;
  turnNumber: number;
  sceneTitle: string;
  snapshot: StorySnapshot;
  kind?: SavePointKind;
  turnId?: string;
  versionId?: string;
  versionNumber?: number;
}

export type Ao3Rating =
  | 'General Audiences'
  | 'Teen And Up Audiences'
  | 'Mature'
  | 'Explicit'
  | 'Not Rated';

export type Ao3Warning =
  | 'Creator Chose Not To Use Archive Warnings'
  | 'No Archive Warnings Apply'
  | 'Graphic Depictions Of Violence'
  | 'Major Character Death'
  | 'Rape/Non-Con'
  | 'Underage Sex';

export type Ao3Category = 'Gen' | 'F/F' | 'F/M' | 'M/M' | 'Multi' | 'Other';

export interface StoryTags {
  rating: Ao3Rating;
  warnings: Ao3Warning[];
  categories: Ao3Category[];
  fandoms: string[];
  relationships: string[];
  characters: string[];
  freeforms: string[];
}

export interface StoryProject extends StorySnapshot {
  id: string;
  coverImage?: string;
  savePoints: SavePoint[];
  shareId?: string;
  collabId?: string;
  publicStoryId?: string;
  isPrivate?: boolean;
  isOpen?: boolean;
  isUniverse?: boolean;
  tags?: StoryTags;
  updatedAt: number;
}

export type StoryVisibility = 'public' | 'open' | 'universe' | 'private';

export type StoryDisplayMode = 'scene' | 'chapters' | 'story';

export type CommentTargetType = 'story' | 'chapter' | 'scene';

export type StoryRole = 'author' | 'moderator' | 'subscriber';

export type CommentModerationStatus = 'approved' | 'pending' | 'rejected';

export interface StoryMember {
  uid: string;
  displayName: string;
  email?: string;
  role: StoryRole;
  addedAtMs: number;
}

export interface PublicStoryWork {
  id: string;
  isPlayground?: boolean;
  isOpen?: boolean;
  isUniverse?: boolean;
  ownerUid: string;
  sourceStoryId: string;
  authorName: string;
  title: string;
  universe: string;
  setting: string;
  tone: string;
  premise: string;
  prefixNote?: string;
  suffixNote?: string;
  coverImage?: string;
  isPrivate: boolean;
  tags: StoryTags;
  turns: StoryTurn[];
  chapters: StoryChapter[];
  characters: CharacterProfile[];
  wordCount: number;
  kudosCount: number;
  megaKudosCount?: number;
  reactionCounts?: Record<string, number>;
  commentCount: number;
  commentModerationEnabled?: boolean;
  storyMembers?: StoryMember[];
  isLocalSeed?: boolean;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface StoryComment {
  id: string;
  storyId: string;
  authorUid: string;
  authorName: string;
  authorStoryRole?: StoryRole | 'admin';
  body: string;
  targetType?: CommentTargetType;
  targetId?: string;
  targetLabel?: string;
  chapterOrSceneLabel?: string;
  parentCommentId?: string;
  moderationStatus?: CommentModerationStatus;
  moderatedByUid?: string;
  moderatedByName?: string;
  moderatedAtMs?: number;
  storyIsPrivate: boolean;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface StoryKudoRecord {
  id: string;
  uid: string;
  displayName: string;
  isAnonymous: boolean;
  storyIsPrivate: boolean;
  createdAtMs: number;
}

export interface UserCollection {
  id: string;
  ownerUid: string;
  name: string;
  description: string;
  isPrivate: boolean;
  storyIds: string[];
  createdAtMs: number;
  updatedAtMs: number;
}

export interface StorySubscription {
  storyId: string;
  storyTitle: string;
  authorName: string;
  lastSeenTurnCount: number;
  lastSeenChapterCount: number;
  subscribedAtMs: number;
  updatedAtMs: number;
}

export interface ContinuityAuditFinding {
  severity: 'verified' | 'warning' | 'contradiction';
  title: string;
  explanation: string;
  suggestedFix?: string;
  affectedEntryId?: string;
}

export interface ContinuityAuditReport {
  checkedAt: number;
  summary: string;
  findings: ContinuityAuditFinding[];
}

export type SupportedModelId = string;

export type ModelThinkingLevel = 'MINIMAL' | 'LOW' | 'MEDIUM' | 'HIGH' | 'XHIGH';

export interface ModelConfig {
  model: SupportedModelId;
  thinkingLevel: ModelThinkingLevel;
}

export interface AiSkill {
  id: string;
  name: string;
  instructions: string;
}

export interface DiscoveredModelOption {
  id: string;
  label: string;
  description: string;
  allowedThinkingLevels: ModelThinkingLevel[];
  defaultThinking: ModelThinkingLevel;
  supportsThinkingLevel: boolean;
  inputTokenLimit?: number;
  outputTokenLimit?: number;
}

export type TtsVoiceName = 'Kore' | 'Charon' | 'Fenrir' | 'Puck' | 'Zephyr';

export type ShareScope = 'story' | 'chapter' | 'scene';

export interface SharedWork {
  id: string;
  ownerUid: string;
  authorName: string;
  scope: ShareScope;
  sourceStoryId: string;
  targetId: string;
  storyTitle: string;
  workTitle: string;
  universe: string;
  setting: string;
  tone: string;
  premise: string;
  summary: string;
  prefixNote?: string;
  suffixNote?: string;
  turns: StoryTurn[];
  chapters: StoryChapter[];
  characters: CharacterProfile[];
  createdAtMs: number;
  updatedAtMs: number;
}

export interface CollaborationSession {
  id: string;
  ownerUid: string;
  ownerName: string;
  sourceStoryId: string;
  project: StoryProject;
  lastEditedByUid: string;
  lastEditedByName: string;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface CollabParticipant {
  clientId: string;
  displayName: string;
  joinedAt: number;
}

export type UserRole = 'user' | 'admin';

export interface AdminUserSummary {
  uid: string;
  email: string;
  displayName: string;
  username?: string;
  role: UserRole;
  createdAtMs: number;
  storyCount: number;
}

export interface AdminStorySummary {
  ownerUid: string;
  ownerEmail: string;
  ownerDisplayName: string;
  storyId: string;
  publicStoryId?: string;
  title: string;
  universe: string;
  isPrivate: boolean;
  turnCount: number;
  chapterCount: number;
  updatedAt: number;
}

