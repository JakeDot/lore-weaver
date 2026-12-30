import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import {
  AdminStorySummary,
  AdminUserSummary,
  AiSkill,
  CollaborationSession,
  CommentModerationStatus,
  CommentTargetType,
  ModelThinkingLevel,
  PublicStoryWork,
  SharedWork,
  ShareScope,
  StoryChapter,
  StoryComment,
  StoryMember,
  StoryProject,
  StoryRole,
  StorySubscription,
  StoryTurn,
  TtsVoiceName,
  UserCollection,
  UserRole,
} from '../types/story';
import { StoryReactionKey, StoryReactionSummary } from '../utils/reactions';
import { countStoryWords } from '../utils/ao3Tags';
import { ApiError, apiRequest } from '../utils/api';
import {
  sanitizeAuthorNote,
  stripChaptersForCloud,
  stripSavePointsForCloud,
  stripTagsForCloud,
  stripTurnsForCloud,
  stripUndefinedDeep,
} from '../utils/cloudSanitize';
import { getPublicStoryIdForProject, resolveDisplayUsername } from '../utils/communityStore';
import { clearSessionToken, getSessionToken, setSessionToken } from '../utils/sessionToken';

export interface AuthUser {
  uid: string;
  email: string;
  displayName: string;
  username?: string;
  photoURL?: string;
  customPhotoURL?: string;
  role?: UserRole;
}

export interface UserSettings {
  uid: string;
  displayName: string;
  username?: string;
  email: string;
  photoURL?: string;
  customPhotoURL?: string;
  role?: UserRole;
  preferredModel: string;
  thinkingLevel: ModelThinkingLevel;
  preferredVoice: TtsVoiceName;
  autoPlayNarration: boolean;
  allowedModels: string[];
  activeStoryId?: string;
}

export interface UserSettingsPatch {
  username?: string;
  preferredModel?: string;
  customPhotoURL?: string;
  thinkingLevel?: ModelThinkingLevel;
  preferredVoice?: TtsVoiceName;
  autoPlayNarration?: boolean;
  allowedModels?: string[];
  activeStoryId?: string;
}

export interface PublishShareInput {
  existingShareId?: string;
  scope: ShareScope;
  story: StoryProject;
  chapter?: StoryChapter;
  turn?: StoryTurn;
}

interface AuthContextValue {
  databaseConfigured: boolean;
  googleClientId: string;
  user: AuthUser | null;
  isAdmin: boolean;
  authReady: boolean;
  isSigningIn: boolean;
  authError: string | null;
  userSettings: UserSettings | null;
  settingsLoaded: boolean;
  syncError: string | null;
  signInWithEmail: (email: string, password: string) => Promise<void>;
  signInWithGoogle: (credential: string) => Promise<void>;
  registerWithEmail: (email: string, password: string, username?: string) => Promise<void>;
  signOutUser: () => Promise<void>;
  updateUserSettings: (patch: UserSettingsPatch) => Promise<void>;
  loadCloudStories: () => Promise<StoryProject[]>;
  syncStoryToCloud: (story: StoryProject) => Promise<void>;
  deleteStoryFromCloud: (storyId: string) => Promise<void>;
  findExistingShare: (
    sourceStoryId: string,
    scope: ShareScope,
    targetId: string,
  ) => Promise<SharedWork | null>;
  publishSharedWork: (input: PublishShareInput) => Promise<SharedWork>;
  fetchSharedWork: (shareId: string) => Promise<SharedWork | null>;
  revokeSharedWork: (shareId: string) => Promise<void>;
  findExistingCollaboration: (
    sourceStoryId: string,
  ) => Promise<CollaborationSession | null>;
  publishCollaboration: (
    story: StoryProject,
    existingCollabId?: string,
  ) => Promise<CollaborationSession>;
  joinCollaboration: (collabId: string) => Promise<CollaborationSession | null>;
  subscribeCollaboration: (
    collabId: string,
    onData: (session: CollaborationSession | null) => void,
    onError: (message: string) => void,
  ) => () => void;
  pushCollaborationUpdate: (collabId: string, story: StoryProject) => Promise<void>;
  revokeCollaboration: (collabId: string) => Promise<void>;
  listPublicStories: () => Promise<PublicStoryWork[]>;
  fetchPublicStory: (publicId: string) => Promise<PublicStoryWork | null>;
  addCommunityStoryTurn: (
    publicId: string,
    payload: { sceneTitle: string; body: string; password?: string },
  ) => Promise<PublicStoryWork>;
  syncPublicStoryListing: (story: StoryProject) => Promise<PublicStoryWork | null>;
  deletePublicStory: (publicId: string) => Promise<void>;
  updatePublicStorySettings: (
    publicId: string,
    patch: { commentModerationEnabled: boolean },
  ) => Promise<PublicStoryWork>;
  listStoryMembers: (publicId: string) => Promise<StoryMember[]>;
  assignStoryMember: (
    publicId: string,
    email: string,
    role: StoryRole,
  ) => Promise<StoryMember[]>;
  removeStoryMember: (publicId: string, targetUid: string) => Promise<StoryMember[]>;
  loadAiSkills: () => Promise<{ systemSkills: AiSkill[]; personalSkills: AiSkill[] }>;
  savePersonalAiSkills: (skills: AiSkill[]) => Promise<AiSkill[]>;
  saveSystemAiSkills: (skills: AiSkill[]) => Promise<AiSkill[]>;
  listAdminUsers: () => Promise<AdminUserSummary[]>;
  updateAdminUserRole: (uid: string, role: UserRole) => Promise<AdminUserSummary>;
  listAdminStories: () => Promise<AdminStorySummary[]>;
  fetchAdminStory: (
    ownerUid: string,
    storyId: string,
  ) => Promise<{ ownerUid: string; story: StoryProject }>;
  updateAdminStory: (ownerUid: string, story: StoryProject) => Promise<StoryProject>;
  deleteAdminStory: (ownerUid: string, storyId: string) => Promise<void>;
  listStoryComments: (publicId: string) => Promise<StoryComment[]>;
  addStoryComment: (
    publicId: string,
    payload: {
      body: string;
      targetType?: CommentTargetType;
      targetId?: string;
      targetLabel?: string;
      chapterOrSceneLabel?: string;
      parentCommentId?: string;
    },
  ) => Promise<StoryComment>;
  moderateStoryComment: (
    publicId: string,
    commentId: string,
    status: CommentModerationStatus,
  ) => Promise<StoryComment>;
  deleteStoryComment: (publicId: string, commentId: string) => Promise<void>;
  hasUserGivenKudo: (publicId: string, anonToken?: string) => Promise<boolean>;
  giveStoryKudo: (
    publicId: string,
    options?: { anonymous?: boolean; anonToken?: string },
  ) => Promise<number>;
  getStoryReactions: (
    publicId: string,
    anonToken?: string,
  ) => Promise<StoryReactionSummary>;
  toggleStoryReaction: (
    publicId: string,
    reactionKey: StoryReactionKey,
    options?: { anonymous?: boolean; anonToken?: string },
  ) => Promise<StoryReactionSummary>;
  loadCollections: () => Promise<UserCollection[]>;
  upsertCollection: (collectionItem: UserCollection) => Promise<void>;
  deleteCollection: (collectionId: string) => Promise<void>;
  loadSubscriptions: () => Promise<StorySubscription[]>;
  upsertSubscription: (subscription: StorySubscription) => Promise<void>;
  deleteSubscription: (storyId: string) => Promise<void>;
  clearAuthError: () => void;
  clearSyncError: () => void;
}

const VALID_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;

const DB_UNCONFIGURED_MSG =
  'Server database is not configured yet. Configure the database connection on the server to enable accounts, cloud sync, sharing, and community features.';

const AuthContext = createContext<AuthContextValue | null>(null);

function sanitizeId(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 128);
  return cleaned || `id-${Date.now()}`;
}

export function formatReadableError(err: unknown): string {
  if (err instanceof ApiError) {
    return err.message;
  }
  if (err instanceof Error) {
    return err.message;
  }
  return 'Database request failed.';
}

function sanitizeStoryForServer(story: StoryProject): StoryProject {
  return {
    ...story,
    id: sanitizeId(story.id),
    title: (story.title || 'Untitled Story').slice(0, 200),
    universe: (story.universe || '').slice(0, 200),
    setting: (story.setting || '').slice(0, 400),
    tone: (story.tone || '').slice(0, 200),
    premise: (story.premise || '').slice(0, 4000),
    prefixNote: sanitizeAuthorNote(story.prefixNote) ?? '',
    suffixNote: sanitizeAuthorNote(story.suffixNote) ?? '',
    protagonistId: (story.protagonistId || '').slice(0, 128),
    turns: stripTurnsForCloud(story.turns),
    chapters: stripChaptersForCloud(story.chapters ?? []),
    savePoints: stripSavePointsForCloud(story.savePoints ?? []),
    characters: stripUndefinedDeep(story.characters.slice(0, 100)),
    crossIndex: stripUndefinedDeep(story.crossIndex.slice(0, 2000)),
    tags: stripTagsForCloud(story.tags, story),
    isPrivate: story.isPrivate === true,
    isOpen:
      story.isPrivate !== true &&
      story.isUniverse !== true &&
      story.isOpen === true,
    isUniverse: story.isPrivate !== true && story.isUniverse === true,
    updatedAt: typeof story.updatedAt === 'number' ? story.updatedAt : Date.now(),
  };
}

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [databaseConfigured, setDatabaseConfigured] = useState(false);
  const [googleClientId, setGoogleClientId] = useState('');
  const [user, setUser] = useState<AuthUser | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [isSigningIn, setIsSigningIn] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [userSettings, setUserSettings] = useState<UserSettings | null>(null);
  const [settingsLoaded, setSettingsLoaded] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const init = async () => {
      try {
        const res = await fetch('/api/config');
        if (res.ok) {
          const data = (await res.json()) as {
            databaseConfigured?: boolean;
            googleClientId?: string;
          };
          if (active) {
            setDatabaseConfigured(Boolean(data.databaseConfigured));
            setGoogleClientId(
              typeof data.googleClientId === 'string' ? data.googleClientId.trim() : '',
            );
          }
        }
      } catch {
        // Leave databaseConfigured false when server config is unreachable
      } finally {
        if (active) {
          setAuthReady(true);
        }
      }
    };
    void init();
    return () => {
      active = false;
    };
  }, []);

  const applyAuthSession = useCallback(
    (token: string, nextUser: AuthUser, settings: UserSettings) => {
      setSessionToken(token);
      setUser(nextUser);
      setUserSettings(settings);
      setSettingsLoaded(true);
      setAuthError(null);
      setSyncError(null);
    },
    [],
  );

  const signInWithEmail = useCallback(
    async (email: string, password: string) => {
      setAuthError(null);
      if (!databaseConfigured) {
        setAuthError(DB_UNCONFIGURED_MSG);
        return;
      }
      setIsSigningIn(true);
      try {
        const data = await apiRequest<{
          token: string;
          user: AuthUser;
          settings: UserSettings;
        }>('POST', '/api/auth/login', { email, password });
        applyAuthSession(data.token, data.user, data.settings);
      } catch (err) {
        setAuthError(formatReadableError(err));
      } finally {
        setIsSigningIn(false);
      }
    },
    [databaseConfigured, applyAuthSession],
  );

  const signInWithGoogle = useCallback(
    async (credential: string) => {
      setAuthError(null);
      if (!databaseConfigured) {
        setAuthError(DB_UNCONFIGURED_MSG);
        return;
      }
      if (!googleClientId) {
        setAuthError('Google sign-in is not configured on the server.');
        return;
      }
      setIsSigningIn(true);
      try {
        const data = await apiRequest<{
          token: string;
          user: AuthUser;
          settings: UserSettings;
        }>('POST', '/api/auth/google', { credential });
        applyAuthSession(data.token, data.user, data.settings);
      } catch (err) {
        setAuthError(formatReadableError(err));
      } finally {
        setIsSigningIn(false);
      }
    },
    [databaseConfigured, googleClientId, applyAuthSession],
  );

  const registerWithEmail = useCallback(
    async (email: string, password: string, username?: string) => {
      setAuthError(null);
      if (!databaseConfigured) {
        setAuthError(DB_UNCONFIGURED_MSG);
        return;
      }
      setIsSigningIn(true);
      try {
        const data = await apiRequest<{
          token: string;
          user: AuthUser;
          settings: UserSettings;
        }>('POST', '/api/auth/register', {
          email,
          password,
          username: username?.trim() || undefined,
          displayName: username?.trim() || undefined,
        });
        applyAuthSession(data.token, data.user, data.settings);
      } catch (err) {
        setAuthError(formatReadableError(err));
      } finally {
        setIsSigningIn(false);
      }
    },
    [databaseConfigured, applyAuthSession],
  );

  const signOutUser = useCallback(async () => {
    setAuthError(null);
    try {
      if (getSessionToken()) {
        await apiRequest('POST', '/api/auth/logout');
      }
    } catch {
      // Clear local session state even if network logout fails
    } finally {
      clearSessionToken();
      setUser(null);
      setUserSettings(null);
      setSettingsLoaded(false);
      setSyncError(null);
    }
  }, []);

  const updateUserSettings = useCallback(
    async (patch: UserSettingsPatch) => {
      if (!user || !databaseConfigured) return;
      try {
        const data = await apiRequest<{ settings: UserSettings }>(
          'PATCH',
          '/api/auth/settings',
          patch,
        );
        setUserSettings(data.settings);
        setUser((prev) =>
          prev
            ? {
                ...prev,
                username: data.settings.username,
                displayName: data.settings.displayName || prev.displayName,
                customPhotoURL: data.settings.customPhotoURL,
              }
            : prev,
        );
        setSyncError(null);
      } catch (err) {
        const msg = formatReadableError(err);
        setSyncError(msg);
        throw err;
      }
    },
    [user, databaseConfigured],
  );

  const loadCloudStories = useCallback(async (): Promise<StoryProject[]> => {
    if (!user || !databaseConfigured) return [];
    try {
      const data = await apiRequest<{ stories: StoryProject[] }>('GET', '/api/stories');
      setSyncError(null);
      return Array.isArray(data.stories) ? data.stories : [];
    } catch (err) {
      setSyncError(formatReadableError(err));
      throw err;
    }
  }, [user, databaseConfigured]);

  const syncStoryToCloud = useCallback(
    async (story: StoryProject) => {
      if (!user || !databaseConfigured) return;
      const safeStory = sanitizeStoryForServer(story);
      try {
        await apiRequest('PUT', `/api/stories/${encodeURIComponent(safeStory.id)}`, {
          story: safeStory,
        });
        setSyncError(null);
      } catch (err) {
        setSyncError(formatReadableError(err));
        throw err;
      }
    },
    [user, databaseConfigured],
  );

  const deleteStoryFromCloud = useCallback(
    async (storyId: string) => {
      if (!user || !databaseConfigured) return;
      const safeId = sanitizeId(storyId);
      try {
        await apiRequest('DELETE', `/api/stories/${encodeURIComponent(safeId)}`);
        setSyncError(null);
      } catch (err) {
        setSyncError(formatReadableError(err));
        throw err;
      }
    },
    [user, databaseConfigured],
  );

  const findExistingShare = useCallback(
    async (
      sourceStoryId: string,
      scope: ShareScope,
      targetId: string,
    ): Promise<SharedWork | null> => {
      if (!user || !databaseConfigured) return null;
      const params = new URLSearchParams({
        sourceStoryId: sanitizeId(sourceStoryId),
        scope,
        targetId,
      });
      try {
        const data = await apiRequest<{ share: SharedWork | null }>(
          'GET',
          `/api/shares?${params.toString()}`,
        );
        return data.share ?? null;
      } catch (err) {
        setSyncError(formatReadableError(err));
        throw err;
      }
    },
    [user, databaseConfigured],
  );

  const publishSharedWork = useCallback(
    async (input: PublishShareInput): Promise<SharedWork> => {
      if (!databaseConfigured) {
        throw new Error(DB_UNCONFIGURED_MSG);
      }
      if (!user) {
        throw new Error('Please sign in to create a shareable link.');
      }

      const safeSourceStoryId = sanitizeId(input.story.id);
      let targetId = '';
      let workTitle = (input.story.title || 'Untitled Story').slice(0, 200);
      let summary = '';
      let sharePrefixNote = sanitizeAuthorNote(input.story.prefixNote);
      let shareSuffixNote = sanitizeAuthorNote(input.story.suffixNote);
      let rawTurns: StoryTurn[] = input.story.turns;
      let rawChapters: StoryChapter[] = input.story.chapters ?? [];

      if (input.scope === 'chapter') {
        if (!input.chapter) throw new Error('No chapter selected to share.');
        targetId = input.chapter.id.slice(0, 128);
        workTitle =
          `Chapter ${String(input.chapter.chapterNumber).padStart(2, '0')} — ${input.chapter.title}`.slice(
            0,
            200,
          );
        summary = (input.chapter.summary || '').slice(0, 1000);
        sharePrefixNote = sanitizeAuthorNote(input.chapter.prefixNote);
        shareSuffixNote = sanitizeAuthorNote(input.chapter.suffixNote);
        const turnMap = new Map(input.story.turns.map((t) => [t.id, t]));
        const chapterTurns = input.chapter.turnIds
          .map((id) => turnMap.get(id))
          .filter((t): t is StoryTurn => Boolean(t));
        if (chapterTurns.length === 0) {
          throw new Error('This chapter has no turns to share yet.');
        }
        rawTurns = chapterTurns;
        rawChapters = [input.chapter];
      } else if (input.scope === 'scene') {
        if (!input.turn) throw new Error('No turn selected to share.');
        targetId = input.turn.id.slice(0, 128);
        workTitle =
          `Turn ${String(input.turn.turnNumber).padStart(2, '0')} — ${input.turn.sceneTitle}`.slice(
            0,
            200,
          );
        sharePrefixNote = sanitizeAuthorNote(input.turn.prefixNote);
        shareSuffixNote = sanitizeAuthorNote(input.turn.suffixNote);
        rawTurns = [input.turn];
        rawChapters = [];
      }

      const payload = {
        id:
          input.existingShareId && VALID_ID_RE.test(input.existingShareId)
            ? input.existingShareId
            : '',
        scope: input.scope,
        sourceStoryId: safeSourceStoryId,
        targetId,
        storyTitle: (input.story.title || 'Untitled Story').slice(0, 200),
        workTitle,
        universe: (input.story.universe || '').slice(0, 200),
        setting: (input.story.setting || '').slice(0, 400),
        tone: (input.story.tone || '').slice(0, 200),
        premise: (input.story.premise || '').slice(0, 4000),
        summary,
        prefixNote: sharePrefixNote ?? '',
        suffixNote: shareSuffixNote ?? '',
        turns: stripTurnsForCloud(rawTurns),
        chapters: stripChaptersForCloud(rawChapters),
        characters: stripUndefinedDeep(input.story.characters.slice(0, 100)),
      };

      try {
        const data = await apiRequest<{ share: SharedWork }>('POST', '/api/shares', {
          share: payload,
        });
        setSyncError(null);
        return data.share;
      } catch (err) {
        setSyncError(formatReadableError(err));
        throw err;
      }
    },
    [databaseConfigured, user],
  );

  const fetchSharedWork = useCallback(
    async (shareId: string): Promise<SharedWork | null> => {
      if (!databaseConfigured) {
        throw new Error(DB_UNCONFIGURED_MSG);
      }
      const trimmed = shareId.trim();
      if (!VALID_ID_RE.test(trimmed)) return null;
      try {
        const data = await apiRequest<{ share: SharedWork }>(
          'GET',
          `/api/shares/${encodeURIComponent(trimmed)}`,
        );
        return data.share;
      } catch (err) {
        if (err instanceof ApiError && err.status === 404) {
          return null;
        }
        throw err;
      }
    },
    [databaseConfigured],
  );

  const revokeSharedWork = useCallback(
    async (shareId: string) => {
      if (!user || !databaseConfigured) return;
      const trimmed = shareId.trim();
      if (!VALID_ID_RE.test(trimmed)) return;
      try {
        await apiRequest('DELETE', `/api/shares/${encodeURIComponent(trimmed)}`);
        setSyncError(null);
      } catch (err) {
        setSyncError(formatReadableError(err));
        throw err;
      }
    },
    [user, databaseConfigured],
  );

  const findExistingCollaboration = useCallback(
    async (sourceStoryId: string): Promise<CollaborationSession | null> => {
      if (!user || !databaseConfigured) return null;
      const params = new URLSearchParams({ sourceStoryId: sanitizeId(sourceStoryId) });
      try {
        const data = await apiRequest<{ session: CollaborationSession | null }>(
          'GET',
          `/api/collaborations?${params.toString()}`,
        );
        return data.session ?? null;
      } catch (err) {
        setSyncError(formatReadableError(err));
        throw err;
      }
    },
    [user, databaseConfigured],
  );

  const publishCollaboration = useCallback(
    async (
      story: StoryProject,
      existingCollabId?: string,
    ): Promise<CollaborationSession> => {
      if (!databaseConfigured) {
        throw new Error(DB_UNCONFIGURED_MSG);
      }
      if (!user) {
        throw new Error('Please sign in to create a collaboration link.');
      }
      const safeProject = sanitizeStoryForServer(story);
      const id =
        existingCollabId && VALID_ID_RE.test(existingCollabId)
          ? existingCollabId
          : story.collabId && VALID_ID_RE.test(story.collabId)
            ? story.collabId
            : '';

      try {
        const data = await apiRequest<{ session: CollaborationSession }>(
          'POST',
          '/api/collaborations',
          {
            collab: {
              id,
              sourceStoryId: safeProject.id,
              project: safeProject,
            },
          },
        );
        setSyncError(null);
        return data.session;
      } catch (err) {
        setSyncError(formatReadableError(err));
        throw err;
      }
    },
    [databaseConfigured, user],
  );

  const joinCollaboration = useCallback(
    async (collabId: string): Promise<CollaborationSession | null> => {
      if (!databaseConfigured) {
        throw new Error(DB_UNCONFIGURED_MSG);
      }
      if (!user) {
        throw new Error('Sign in to join and co-author this story.');
      }
      const trimmed = collabId.trim();
      if (!VALID_ID_RE.test(trimmed)) return null;
      try {
        const data = await apiRequest<{ session: CollaborationSession }>(
          'POST',
          `/api/collaborations/${encodeURIComponent(trimmed)}/join`,
        );
        setSyncError(null);
        return data.session;
      } catch (err) {
        if (err instanceof ApiError && err.status === 404) {
          return null;
        }
        setSyncError(formatReadableError(err));
        throw err;
      }
    },
    [databaseConfigured, user],
  );

  const subscribeCollaboration = useCallback(
    (
      collabId: string,
      onData: (session: CollaborationSession | null) => void,
      onError: (message: string) => void,
    ): (() => void) => {
      const trimmed = collabId.trim();
      if (!databaseConfigured || !user || !VALID_ID_RE.test(trimmed)) {
        return () => {};
      }
      let cancelled = false;

      const poll = async () => {
        if (cancelled) return;
        try {
          const data = await apiRequest<{ session: CollaborationSession }>(
            'GET',
            `/api/collaborations/${encodeURIComponent(trimmed)}`,
          );
          if (!cancelled) {
            onData(data.session ?? null);
          }
        } catch (err) {
          if (cancelled) return;
          if (err instanceof ApiError && err.status === 404) {
            onData(null);
            return;
          }
          onError(formatReadableError(err));
        }
      };

      const timer = window.setInterval(() => {
        void poll();
      }, 4000);

      return () => {
        cancelled = true;
        window.clearInterval(timer);
      };
    },
    [databaseConfigured, user],
  );

  const pushCollaborationUpdate = useCallback(
    async (collabId: string, story: StoryProject) => {
      if (!databaseConfigured || !user) return;
      const trimmed = collabId.trim();
      if (!VALID_ID_RE.test(trimmed)) return;
      const safeProject = sanitizeStoryForServer(story);
      try {
        await apiRequest('PUT', `/api/collaborations/${encodeURIComponent(trimmed)}`, {
          project: safeProject,
        });
        setSyncError(null);
      } catch (err) {
        setSyncError(formatReadableError(err));
        throw err;
      }
    },
    [databaseConfigured, user],
  );

  const revokeCollaboration = useCallback(
    async (collabId: string) => {
      if (!databaseConfigured || !user) return;
      const trimmed = collabId.trim();
      if (!VALID_ID_RE.test(trimmed)) return;
      try {
        await apiRequest('DELETE', `/api/collaborations/${encodeURIComponent(trimmed)}`);
        setSyncError(null);
      } catch (err) {
        setSyncError(formatReadableError(err));
        throw err;
      }
    },
    [databaseConfigured, user],
  );

  const listPublicStories = useCallback(async (): Promise<PublicStoryWork[]> => {
    if (!databaseConfigured) return [];
    try {
      const data = await apiRequest<{ stories: PublicStoryWork[] }>(
        'GET',
        '/api/public-stories',
      );
      return Array.isArray(data.stories) ? data.stories : [];
    } catch {
      return [];
    }
  }, [databaseConfigured]);

  const fetchPublicStory = useCallback(
    async (publicId: string): Promise<PublicStoryWork | null> => {
      if (!databaseConfigured) return null;
      const trimmed = publicId.trim();
      if (!VALID_ID_RE.test(trimmed)) return null;
      try {
        const data = await apiRequest<{ story: PublicStoryWork }>(
          'GET',
          `/api/public-stories/${encodeURIComponent(trimmed)}`,
        );
        return data.story ?? null;
      } catch (err) {
        if (err instanceof ApiError && err.status === 404) {
          return null;
        }
        throw err;
      }
    },
    [databaseConfigured],
  );

  const addCommunityStoryTurn = useCallback(
    async (
      publicId: string,
      payload: { sceneTitle: string; body: string; password?: string },
    ): Promise<PublicStoryWork> => {
      if (!databaseConfigured) {
        throw new Error('Community story turns require a configured Lore Weaver server.');
      }
      const data = await apiRequest<{ story: PublicStoryWork }>(
        'POST',
        `/api/public-stories/${encodeURIComponent(publicId)}/turns`,
        payload,
      );
      return data.story;
    },
    [databaseConfigured],
  );

  const syncPublicStoryListing = useCallback(
    async (story: StoryProject): Promise<PublicStoryWork | null> => {
      if (!databaseConfigured || !user) return null;
      const publicId = getPublicStoryIdForProject(story);

      if (story.isPrivate || story.turns.length === 0) {
        try {
          const data = await apiRequest<{ story: PublicStoryWork | null }>(
            'PUT',
            `/api/public-stories/${encodeURIComponent(publicId)}`,
            { story: null },
          );
          return data.story ?? null;
        } catch {
          return null;
        }
      }

      const safeStory = sanitizeStoryForServer(story);
      const wordCount = countStoryWords(safeStory.turns);
      const authorName = resolveDisplayUsername({
        customUsername: userSettings?.username,
        oauthDisplayName: user.displayName,
        fallback: user.email,
      });

      try {
        const data = await apiRequest<{ story: PublicStoryWork | null }>(
          'PUT',
          `/api/public-stories/${encodeURIComponent(publicId)}`,
          {
            story: {
              sourceStoryId: safeStory.id,
              authorName,
              title: safeStory.title,
              universe: safeStory.universe,
              setting: safeStory.setting,
              tone: safeStory.tone,
              premise: safeStory.premise,
              prefixNote: safeStory.prefixNote,
              suffixNote: safeStory.suffixNote,
              isPrivate: false,
              isOpen: safeStory.isUniverse !== true && safeStory.isOpen === true,
              isUniverse: safeStory.isUniverse === true,
              tags: safeStory.tags,
              turns: safeStory.turns,
              chapters: safeStory.chapters,
              characters: safeStory.characters,
              wordCount,
            },
          },
        );
        setSyncError(null);
        return data.story ?? null;
      } catch (err) {
        setSyncError(formatReadableError(err));
        throw err;
      }
    },
    [databaseConfigured, user, userSettings?.username],
  );

  const deletePublicStory = useCallback(
    async (publicId: string): Promise<void> => {
      if (!databaseConfigured || !user) return;
      const trimmed = publicId.trim();
      if (!VALID_ID_RE.test(trimmed)) return;
      await apiRequest('DELETE', `/api/public-stories/${encodeURIComponent(trimmed)}`);
    },
    [databaseConfigured, user],
  );

  const updatePublicStorySettings = useCallback(
    async (
      publicId: string,
      patch: { commentModerationEnabled: boolean },
    ): Promise<PublicStoryWork> => {
      const data = await apiRequest<{ story: PublicStoryWork }>(
        'PATCH',
        `/api/public-stories/${encodeURIComponent(publicId.trim())}/settings`,
        patch,
      );
      return data.story;
    },
    [],
  );

  const listStoryMembers = useCallback(
    async (publicId: string): Promise<StoryMember[]> => {
      if (!databaseConfigured || !user) return [];
      const data = await apiRequest<{ members: StoryMember[] }>(
        'GET',
        `/api/public-stories/${encodeURIComponent(publicId.trim())}/members`,
      );
      return Array.isArray(data.members) ? data.members : [];
    },
    [databaseConfigured, user],
  );

  const assignStoryMember = useCallback(
    async (publicId: string, email: string, role: StoryRole): Promise<StoryMember[]> => {
      const data = await apiRequest<{ members: StoryMember[] }>(
        'POST',
        `/api/public-stories/${encodeURIComponent(publicId.trim())}/members`,
        { email, role },
      );
      return Array.isArray(data.members) ? data.members : [];
    },
    [],
  );

  const removeStoryMember = useCallback(
    async (publicId: string, targetUid: string): Promise<StoryMember[]> => {
      const data = await apiRequest<{ members: StoryMember[] }>(
        'DELETE',
        `/api/public-stories/${encodeURIComponent(publicId.trim())}/members/${encodeURIComponent(targetUid.trim())}`,
      );
      return Array.isArray(data.members) ? data.members : [];
    },
    [],
  );

  const loadAiSkills = useCallback(async () => {
    if (!databaseConfigured || !user) return { systemSkills: [], personalSkills: [] };
    return apiRequest<{ systemSkills: AiSkill[]; personalSkills: AiSkill[] }>(
      'GET',
      '/api/auth/skills',
    );
  }, [databaseConfigured, user]);

  const savePersonalAiSkills = useCallback(
    async (skills: AiSkill[]) => {
      const data = await apiRequest<{ personalSkills: AiSkill[] }>(
        'PUT',
        '/api/auth/skills',
        { skills },
      );
      return data.personalSkills;
    },
    [],
  );

  const saveSystemAiSkills = useCallback(
    async (skills: AiSkill[]) => {
      const data = await apiRequest<{ skills: AiSkill[] }>(
        'PUT',
        '/api/admin/skills',
        { skills },
      );
      return data.skills;
    },
    [],
  );

  const listAdminUsers = useCallback(async (): Promise<AdminUserSummary[]> => {
    if (!databaseConfigured || !user || user.role !== 'admin') return [];
    const data = await apiRequest<{ users: AdminUserSummary[] }>('GET', '/api/admin/users');
    return Array.isArray(data.users) ? data.users : [];
  }, [databaseConfigured, user]);

  const updateAdminUserRole = useCallback(
    async (uid: string, role: UserRole): Promise<AdminUserSummary> => {
      const data = await apiRequest<{ user: AdminUserSummary }>(
        'PATCH',
        `/api/admin/users/${encodeURIComponent(uid)}/role`,
        { role },
      );
      return data.user;
    },
    [],
  );

  const listAdminStories = useCallback(async (): Promise<AdminStorySummary[]> => {
    if (!databaseConfigured || !user || user.role !== 'admin') return [];
    const data = await apiRequest<{ stories: AdminStorySummary[] }>('GET', '/api/admin/stories');
    return Array.isArray(data.stories) ? data.stories : [];
  }, [databaseConfigured, user]);

  const fetchAdminStory = useCallback(
    async (
      ownerUid: string,
      storyId: string,
    ): Promise<{ ownerUid: string; story: StoryProject }> => {
      return apiRequest<{ ownerUid: string; story: StoryProject }>(
        'GET',
        `/api/admin/stories/${encodeURIComponent(ownerUid)}/${encodeURIComponent(storyId)}`,
      );
    },
    [],
  );

  const updateAdminStory = useCallback(
    async (ownerUid: string, story: StoryProject): Promise<StoryProject> => {
      const safeStory = sanitizeStoryForServer(story);
      const data = await apiRequest<{ story: StoryProject }>(
        'PUT',
        `/api/admin/stories/${encodeURIComponent(ownerUid)}/${encodeURIComponent(safeStory.id)}`,
        { story: safeStory },
      );
      return data.story;
    },
    [],
  );

  const deleteAdminStory = useCallback(
    async (ownerUid: string, storyId: string): Promise<void> => {
      await apiRequest(
        'DELETE',
        `/api/admin/stories/${encodeURIComponent(ownerUid)}/${encodeURIComponent(storyId)}`,
      );
    },
    [],
  );

  const listStoryComments = useCallback(
    async (publicId: string): Promise<StoryComment[]> => {
      if (!databaseConfigured) return [];
      const trimmed = publicId.trim();
      if (!VALID_ID_RE.test(trimmed)) return [];
      try {
        const data = await apiRequest<{ comments: StoryComment[] }>(
          'GET',
          `/api/public-stories/${encodeURIComponent(trimmed)}/comments`,
        );
        return Array.isArray(data.comments) ? data.comments : [];
      } catch {
        return [];
      }
    },
    [databaseConfigured],
  );

  const addStoryComment = useCallback(
    async (
      publicId: string,
      payload: {
        body: string;
        targetType?: CommentTargetType;
        targetId?: string;
        targetLabel?: string;
        chapterOrSceneLabel?: string;
        parentCommentId?: string;
      },
    ): Promise<StoryComment> => {
      if (!databaseConfigured) {
        throw new Error(DB_UNCONFIGURED_MSG);
      }
      if (!user) {
        throw new Error('Please sign in to post a comment.');
      }
      const trimmed = publicId.trim();
      const data = await apiRequest<{ comment: StoryComment }>(
        'POST',
        `/api/public-stories/${encodeURIComponent(trimmed)}/comments`,
        payload,
      );
      return data.comment;
    },
    [databaseConfigured, user],
  );

  const moderateStoryComment = useCallback(
    async (
      publicId: string,
      commentId: string,
      status: CommentModerationStatus,
    ): Promise<StoryComment> => {
      const data = await apiRequest<{ comment: StoryComment }>(
        'PATCH',
        `/api/public-stories/${encodeURIComponent(publicId.trim())}/comments/${encodeURIComponent(commentId.trim())}/moderation`,
        { status },
      );
      return data.comment;
    },
    [],
  );

  const deleteStoryComment = useCallback(
    async (publicId: string, commentId: string): Promise<void> => {
      if (!databaseConfigured || !user) return;
      await apiRequest(
        'DELETE',
        `/api/public-stories/${encodeURIComponent(publicId.trim())}/comments/${encodeURIComponent(commentId.trim())}`,
      );
    },
    [databaseConfigured, user],
  );

  const hasUserGivenKudo = useCallback(
    async (publicId: string, anonToken?: string): Promise<boolean> => {
      if (!databaseConfigured) return false;
      const trimmed = publicId.trim();
      if (!VALID_ID_RE.test(trimmed)) return false;
      const params = new URLSearchParams();
      if (anonToken) params.set('anonToken', anonToken);
      const query = params.toString() ? `?${params.toString()}` : '';
      try {
        const data = await apiRequest<{ hasGiven: boolean }>(
          'GET',
          `/api/public-stories/${encodeURIComponent(trimmed)}/kudos${query}`,
        );
        return Boolean(data.hasGiven);
      } catch {
        return false;
      }
    },
    [databaseConfigured],
  );

  const giveStoryKudo = useCallback(
    async (
      publicId: string,
      options?: { anonymous?: boolean; anonToken?: string },
    ): Promise<number> => {
      if (!databaseConfigured) {
        throw new Error(DB_UNCONFIGURED_MSG);
      }
      const trimmed = publicId.trim();
      const data = await apiRequest<{ kudosCount: number }>(
        'POST',
        `/api/public-stories/${encodeURIComponent(trimmed)}/kudos`,
        {
          anonymous: options?.anonymous === true || !user,
          anonToken: options?.anonToken,
        },
      );
      return data.kudosCount;
    },
    [databaseConfigured, user],
  );

  const getStoryReactions = useCallback(
    async (publicId: string, anonToken?: string): Promise<StoryReactionSummary> => {
      if (!databaseConfigured) {
        return { counts: {}, myReactions: [], megaKudosCount: 0 };
      }
      const trimmed = publicId.trim();
      if (!VALID_ID_RE.test(trimmed)) {
        return { counts: {}, myReactions: [], megaKudosCount: 0 };
      }
      const params = new URLSearchParams();
      if (anonToken) params.set('anonToken', anonToken);
      const query = params.toString() ? `?${params.toString()}` : '';
      try {
        return await apiRequest<StoryReactionSummary>(
          'GET',
          `/api/public-stories/${encodeURIComponent(trimmed)}/reactions${query}`,
        );
      } catch {
        return { counts: {}, myReactions: [], megaKudosCount: 0 };
      }
    },
    [databaseConfigured],
  );

  const toggleStoryReaction = useCallback(
    async (
      publicId: string,
      reactionKey: StoryReactionKey,
      options?: { anonymous?: boolean; anonToken?: string },
    ): Promise<StoryReactionSummary> => {
      if (!databaseConfigured) {
        throw new Error(DB_UNCONFIGURED_MSG);
      }
      const trimmed = publicId.trim();
      return apiRequest<StoryReactionSummary>(
        'POST',
        `/api/public-stories/${encodeURIComponent(trimmed)}/reactions`,
        {
          reactionKey,
          anonymous: options?.anonymous === true || !user,
          anonToken: options?.anonToken,
        },
      );
    },
    [databaseConfigured, user],
  );

  const loadCollections = useCallback(async (): Promise<UserCollection[]> => {
    if (!databaseConfigured || !user) return [];
    const data = await apiRequest<{ collections: UserCollection[] }>(
      'GET',
      '/api/collections',
    );
    return Array.isArray(data.collections) ? data.collections : [];
  }, [databaseConfigured, user]);

  const upsertCollection = useCallback(
    async (collectionItem: UserCollection): Promise<void> => {
      if (!databaseConfigured || !user) return;
      const safeId = sanitizeId(collectionItem.id);
      await apiRequest('PUT', `/api/collections/${encodeURIComponent(safeId)}`, {
        collection: { ...collectionItem, id: safeId },
      });
    },
    [databaseConfigured, user],
  );

  const deleteCollection = useCallback(
    async (collectionId: string): Promise<void> => {
      if (!databaseConfigured || !user) return;
      const safeId = sanitizeId(collectionId);
      await apiRequest('DELETE', `/api/collections/${encodeURIComponent(safeId)}`);
    },
    [databaseConfigured, user],
  );

  const loadSubscriptions = useCallback(async (): Promise<StorySubscription[]> => {
    if (!databaseConfigured || !user) return [];
    const data = await apiRequest<{ subscriptions: StorySubscription[] }>(
      'GET',
      '/api/subscriptions',
    );
    return Array.isArray(data.subscriptions) ? data.subscriptions : [];
  }, [databaseConfigured, user]);

  const upsertSubscription = useCallback(
    async (subscription: StorySubscription): Promise<void> => {
      if (!databaseConfigured || !user) return;
      const safeId = sanitizeId(subscription.storyId);
      await apiRequest('PUT', `/api/subscriptions/${encodeURIComponent(safeId)}`, {
        subscription: { ...subscription, storyId: safeId },
      });
    },
    [databaseConfigured, user],
  );

  const deleteSubscription = useCallback(
    async (storyId: string): Promise<void> => {
      if (!databaseConfigured || !user) return;
      const safeId = sanitizeId(storyId);
      await apiRequest('DELETE', `/api/subscriptions/${encodeURIComponent(safeId)}`);
    },
    [databaseConfigured, user],
  );

  const clearAuthError = useCallback(() => setAuthError(null), []);
  const clearSyncError = useCallback(() => setSyncError(null), []);

  const isAdmin = user?.role === 'admin';

  return (
    <AuthContext.Provider
      value={{
        databaseConfigured,
        googleClientId,
        user,
        isAdmin,
        authReady,
        isSigningIn,
        authError,
        userSettings,
        settingsLoaded,
        syncError,
        signInWithEmail,
        signInWithGoogle,
        registerWithEmail,
        signOutUser,
        updateUserSettings,
        loadCloudStories,
        syncStoryToCloud,
        deleteStoryFromCloud,
        findExistingShare,
        publishSharedWork,
        fetchSharedWork,
        revokeSharedWork,
        findExistingCollaboration,
        publishCollaboration,
        joinCollaboration,
        subscribeCollaboration,
        pushCollaborationUpdate,
        revokeCollaboration,
        listPublicStories,
        fetchPublicStory,
        addCommunityStoryTurn,
        syncPublicStoryListing,
        deletePublicStory,
        updatePublicStorySettings,
        listStoryMembers,
        assignStoryMember,
        removeStoryMember,
        loadAiSkills,
        savePersonalAiSkills,
        saveSystemAiSkills,
        listAdminUsers,
        updateAdminUserRole,
        listAdminStories,
        fetchAdminStory,
        updateAdminStory,
        deleteAdminStory,
        listStoryComments,
        addStoryComment,
        moderateStoryComment,
        deleteStoryComment,
        hasUserGivenKudo,
        giveStoryKudo,
        getStoryReactions,
        toggleStoryReaction,
        loadCollections,
        upsertCollection,
        deleteCollection,
        loadSubscriptions,
        upsertSubscription,
        deleteSubscription,
        clearAuthError,
        clearSyncError,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside an AuthProvider');
  }
  return ctx;
}
