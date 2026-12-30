import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  Bell,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  GitFork,
  Heart,
  Tag,
  Trash2,
  Zap,
} from 'lucide-react';
import {
  CommentModerationStatus,
  CommentTargetType,
  PublicStoryWork,
  StoryComment,
  StoryDisplayMode,
  StoryMember,
  StoryProject,
  StoryTurn,
  UserCollection,
} from '../types/story';
import { REACTION_CATALOG, StoryReactionKey, StoryReactionSummary } from '../utils/reactions';
import { buildPublicStoryUrl } from '../utils/storyLinks';
import { AuthorNoteBlock } from './AuthorNoteBlock';
import { CommentAddPayload, CommentsSection } from './CommentsSection';
import { StoryCommunityPanel } from './StoryCommunityPanel';
import { StoryFloatingBar } from './StoryFloatingBar';

interface PublicStoryViewProps {
  story: PublicStoryWork;
  comments: StoryComment[];
  hasGivenKudo: boolean;
  isSignedIn: boolean;
  currentReaderUid: string;
  currentReaderName: string;
  isOwner: boolean;
  displayMode: StoryDisplayMode;
  onChangeDisplayMode: (mode: StoryDisplayMode) => void;
  collections: UserCollection[];
  isSubscribed: boolean;
  onToggleSubscribe: () => void;
  onToggleCollectionStory: (collectionId: string, storyId: string) => void;
  onQuickCreateCollection: (name: string, storyId: string) => void;
  onBackToIndex: () => void;
  onGiveKudo: (
    storyId: string,
    options?: { anonymous?: boolean },
  ) => Promise<void> | void;
  onPostTurn?: (
    storyId: string,
    payload: { sceneTitle: string; body: string; password?: string },
  ) => Promise<void> | void;
  onAddComment: (
    storyId: string,
    payload: CommentAddPayload,
  ) => Promise<void> | void;
  onDeleteComment: (storyId: string, commentId: string) => Promise<void> | void;
  onOpenInStudio: (project: StoryProject) => void;
  onEditTagsAndVisibility?: () => void;
  onDeleteStory?: () => Promise<void> | void;
  reactions?: StoryReactionSummary;
  onToggleReaction?: (
    storyId: string,
    reactionKey: StoryReactionKey,
    options?: { anonymous?: boolean },
  ) => Promise<void> | void;
  canManageStoryRoles?: boolean;
  canAssignAuthor?: boolean;
  canModerateComments?: boolean;
  onToggleCommentModeration?: (enabled: boolean) => Promise<void>;
  onModerateComment?: (
    storyId: string,
    commentId: string,
    status: CommentModerationStatus,
  ) => Promise<void> | void;
  onStoryMembersUpdated?: (members: StoryMember[]) => void;
}

export const PublicStoryView: React.FC<PublicStoryViewProps> = ({
  story,
  comments,
  hasGivenKudo,
  isSignedIn,
  currentReaderUid,
  currentReaderName,
  isOwner,
  displayMode,
  onChangeDisplayMode,
  collections,
  isSubscribed,
  onToggleSubscribe,
  onToggleCollectionStory,
  onQuickCreateCollection,
  onBackToIndex,
  onGiveKudo,
  onPostTurn,
  onAddComment,
  onDeleteComment,
  onOpenInStudio,
  onEditTagsAndVisibility,
  onDeleteStory,
  reactions,
  onToggleReaction,
  canManageStoryRoles = false,
  canAssignAuthor = false,
  canModerateComments = false,
  onToggleCommentModeration,
  onModerateComment,
  onStoryMembersUpdated,
}) => {
  const [selectedTurnIndex, setSelectedTurnIndex] = useState(0);
  const [selectedChapterIdx, setSelectedChapterIdx] = useState(0);
  const [giveAnonymously, setGiveAnonymously] = useState(!isSignedIn);
  const [givingKudo, setGivingKudo] = useState(false);
  const [togglingReactionKey, setTogglingReactionKey] = useState<string | null>(null);
  const [megaBurst, setMegaBurst] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [deletingStory, setDeletingStory] = useState(false);
  const [playgroundTitle, setPlaygroundTitle] = useState('');
  const [playgroundBody, setPlaygroundBody] = useState('');
  const [guestTurnPassword, setGuestTurnPassword] = useState('');
  const [postingTurn, setPostingTurn] = useState(false);
  const [postTurnError, setPostTurnError] = useState('');
  const [postTurnMessage, setPostTurnMessage] = useState('');

  useEffect(() => {
    setSelectedTurnIndex(0);
    setSelectedChapterIdx(0);
  }, [story.id]);

  useEffect(() => {
    if (!isSignedIn) setGiveAnonymously(true);
  }, [isSignedIn]);

  const chapterGroups = useMemo(() => {
    if (!story.chapters || story.chapters.length === 0) {
      return [
        {
          id: story.id,
          title: 'Story Manuscript',
          summary: '',
          prefixNote: undefined as string | undefined,
          suffixNote: undefined as string | undefined,
          turns: story.turns,
          isSynthetic: true,
        },
      ];
    }
    const turnMap = new Map(story.turns.map((t) => [t.id, t]));
    const assigned = new Set<string>();
    const groups = story.chapters
      .map((ch) => {
        const chTurns = ch.turnIds
          .map((id) => turnMap.get(id))
          .filter((t): t is StoryTurn => Boolean(t));
        chTurns.forEach((t) => assigned.add(t.id));
        return {
          id: ch.id,
          title: `Chapter ${String(ch.chapterNumber).padStart(2, '0')} — ${ch.title}`,
          summary: ch.summary,
          prefixNote: ch.prefixNote,
          suffixNote: ch.suffixNote,
          turns: chTurns,
          isSynthetic: false,
        };
      })
      .filter((g) => g.turns.length > 0);

    const unassigned = story.turns.filter((t) => !assigned.has(t.id));
    if (unassigned.length > 0) {
      groups.push({
        id: `${story.id}-unassigned`,
        title: 'Recent Unassigned Turns',
        summary: '',
        prefixNote: undefined as string | undefined,
        suffixNote: undefined as string | undefined,
        turns: unassigned,
        isSynthetic: true,
      });
    }
    return groups;
  }, [story.chapters, story.turns, story.id]);

  const clampedTurnIndex = Math.min(
    Math.max(0, selectedTurnIndex),
    Math.max(0, story.turns.length - 1),
  );
  const activeTurn = story.turns[clampedTurnIndex];

  const clampedChapterIdx = Math.min(
    Math.max(0, selectedChapterIdx),
    Math.max(0, chapterGroups.length - 1),
  );
  const activeChapterGroup = chapterGroups[clampedChapterIdx];

  const commentScopeConfig: {
    scope: CommentTargetType;
    targetId: string;
    targetLabel?: string;
  } = (() => {
    if (displayMode === 'scene' && activeTurn) {
      return {
        scope: 'scene',
        targetId: activeTurn.id,
        targetLabel: `Turn ${String(activeTurn.turnNumber).padStart(2, '0')} — ${activeTurn.sceneTitle}`,
      };
    }
    if (displayMode === 'chapters' && activeChapterGroup && !activeChapterGroup.isSynthetic) {
      return {
        scope: 'chapter',
        targetId: activeChapterGroup.id,
        targetLabel: activeChapterGroup.title,
      };
    }
    return {
      scope: 'story',
      targetId: story.id,
      targetLabel: story.title,
    };
  })();

  const handleKudoClick = async () => {
    if (hasGivenKudo || givingKudo) return;
    setGivingKudo(true);
    try {
      await onGiveKudo(story.id, { anonymous: giveAnonymously || !isSignedIn });
    } finally {
      setGivingKudo(false);
    }
  };

  const handleCopyLink = async () => {
    const url = buildPublicStoryUrl(window.location.origin, story.id);
    try {
      await navigator.clipboard.writeText(url);
      setCopiedLink(true);
      window.setTimeout(() => setCopiedLink(false), 1800);
    } catch {
      // Ignore clipboard error
    }
  };

  const handlePostTurn = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!onPostTurn || !playgroundBody.trim() || postingTurn) return;
    setPostingTurn(true);
    setPostTurnError('');
    setPostTurnMessage('');
    try {
      await onPostTurn(story.id, {
        sceneTitle: playgroundTitle.trim(),
        body: playgroundBody.trim(),
        ...(!isSignedIn && guestTurnPassword
          ? { password: guestTurnPassword }
          : {}),
      });
      setSelectedTurnIndex(story.turns.length);
      onChangeDisplayMode('scene');
      setPlaygroundTitle('');
      setPlaygroundBody('');
      setGuestTurnPassword('');
      setPostTurnMessage('Your turn is now part of the shared story.');
    } catch (err) {
      setPostTurnError(
        err instanceof Error ? err.message : 'Unable to post your turn.',
      );
    } finally {
      setPostingTurn(false);
    }
  };

  const handleForkToStudio = () => {
    onOpenInStudio({
      id: `proj-fork-${Date.now().toString(36)}`,
      title: `${story.title} (Studio Copy)`,
      universe: story.universe,
      setting: story.setting,
      tone: story.tone,
      premise: story.premise,
      prefixNote: story.prefixNote,
      suffixNote: story.suffixNote,
      coverImage: story.coverImage,
      protagonistId: story.characters[0]?.id ?? '',
      turns: JSON.parse(JSON.stringify(story.turns)),
      characters: JSON.parse(JSON.stringify(story.characters)),
      crossIndex: [],
      chapters: JSON.parse(JSON.stringify(story.chapters ?? [])),
      savePoints: [],
      isPrivate: true,
      tags: JSON.parse(JSON.stringify(story.tags)),
      updatedAt: Date.now(),
    });
  };

  const renderTurn = (turn: StoryTurn) => (
    <div key={turn.id} className="space-y-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="font-editorial text-xl font-semibold text-[#111827] dark:text-[#F1F5F9]">
          Turn {String(turn.turnNumber).padStart(2, '0')} — {turn.sceneTitle}
        </h3>
        <p className="text-xs text-[#6B7280] dark:text-[#94A3B8]">
          {turn.location} · {turn.inStoryTime}
        </p>
      </div>
      {turn.authorName && (
        <p className="text-xs text-[#6B7280] dark:text-[#94A3B8]">
          Written by {turn.authorName}
        </p>
      )}
      {turn.userAction && (
        <p className="text-xs italic text-[#4B5563] dark:text-[#CBD5E1] px-3.5 py-2 bg-[#F8FAFC] dark:bg-[#161E2E] border border-neutral-200 dark:border-[#263042] rounded-lg">
          Author Direction: {turn.userAction}
        </p>
      )}
      {turn.prefixNote && (
        <AuthorNoteBlock
          variant="prefix"
          scope="scene"
          note={turn.prefixNote}
          compact
        />
      )}
      <div className="space-y-4 text-base text-[#1F2937] dark:text-[#E2E8F0] leading-[1.78] font-editorial">
        {turn.prose.map((para, pIdx) => (
          <p key={pIdx}>{para}</p>
        ))}
      </div>
      {turn.suffixNote && (
        <AuthorNoteBlock
          variant="suffix"
          scope="scene"
          note={turn.suffixNote}
          compact
        />
      )}
    </div>
  );

  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-8 pt-8 pb-28 space-y-8">
      {/* Top Reader Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-neutral-200 dark:border-[#263042]">
        <button
          type="button"
          onClick={onBackToIndex}
          className="inline-flex items-center gap-1.5 text-sm font-medium text-[#1D4ED8] dark:text-[#60A5FA] hover:underline cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" />
          Back to Story Index
        </button>

        <div className="flex flex-wrap items-center gap-2">
          {isOwner && onEditTagsAndVisibility && (
            <button
              type="button"
              onClick={onEditTagsAndVisibility}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#111827] dark:text-[#F1F5F9] bg-white dark:bg-[#111827] hover:bg-neutral-50 dark:hover:bg-[#1E293B] border border-neutral-300 dark:border-[#334155] rounded-lg cursor-pointer"
            >
              <Tag className="w-3.5 h-3.5 text-[#1D4ED8] dark:text-[#60A5FA]" />
              Edit Tags &amp; Privacy
            </button>
          )}
          {isOwner && onDeleteStory && (
            confirmingDelete ? (
              <div className="inline-flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={deletingStory}
                  onClick={async () => {
                    setDeletingStory(true);
                    try {
                      await onDeleteStory();
                    } finally {
                      setDeletingStory(false);
                      setConfirmingDelete(false);
                    }
                  }}
                  className="px-2.5 py-1.5 text-xs font-medium text-white bg-[#DC2626] hover:bg-[#B91C1C] disabled:opacity-50 rounded-lg cursor-pointer"
                >
                  {deletingStory ? 'Deleting...' : 'Confirm Delete'}
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmingDelete(false)}
                  className="px-2.5 py-1.5 text-xs font-medium text-[#4B5563] dark:text-[#CBD5E1] bg-white dark:bg-[#111827] border border-neutral-300 dark:border-[#334155] rounded-lg cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmingDelete(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#DC2626] dark:text-[#F87171] bg-white dark:bg-[#111827] hover:bg-[#FEF2F2] dark:hover:bg-[#450A0A]/40 border border-[#FECACA] dark:border-[#7F1D1D]/70 rounded-lg cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Delete Story
              </button>
            )
          )}
          <button
            type="button"
            onClick={onToggleSubscribe}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border rounded-lg cursor-pointer ${
              isSubscribed
                ? 'bg-[#EFF6FF] dark:bg-[#172554]/55 border-[#BFDBFE] dark:border-[#1E40AF]/70 text-[#1D4ED8] dark:text-[#60A5FA]'
                : 'bg-white dark:bg-[#111827] border-neutral-300 dark:border-[#334155] text-[#111827] dark:text-[#F1F5F9] hover:bg-neutral-50 dark:hover:bg-[#1E293B]'
            }`}
          >
            <Bell className="w-3.5 h-3.5" />
            {isSubscribed ? 'Subscribed' : 'Subscribe'}
          </button>
          <button
            type="button"
            onClick={handleCopyLink}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#111827] dark:text-[#F1F5F9] bg-white dark:bg-[#111827] hover:bg-neutral-50 dark:hover:bg-[#1E293B] border border-neutral-300 dark:border-[#334155] rounded-lg cursor-pointer"
          >
            {copiedLink ? (
              <>
                <Check className="w-3.5 h-3.5 text-[#15803D] dark:text-[#4ADE80]" />
                Link Copied
              </>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5 text-[#4B5563] dark:text-[#CBD5E1]" />
                Copy Story URL
              </>
            )}
          </button>
          <button
            type="button"
            onClick={handleForkToStudio}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-[#1D4ED8] dark:bg-[#2563EB] hover:bg-[#1E40AF] dark:hover:bg-[#1D4ED8] rounded-lg cursor-pointer"
          >
            <GitFork className="w-3.5 h-3.5" />
            Branch in Studio
          </button>
        </div>
      </div>

      {/* AO3-Style Work Metadata Card */}
      <section className="bg-white dark:bg-[#111827] border border-neutral-200 dark:border-[#263042] rounded-xl p-6 sm:p-8 space-y-6">
        <div className="space-y-2 border-b border-neutral-200 dark:border-[#263042] pb-5">
          <p className="text-xs text-[#6B7280] dark:text-[#94A3B8]">
            {story.universe} <span aria-hidden="true">·</span> {story.setting}
          </p>
          <h1 className="font-editorial text-3xl sm:text-4xl font-semibold text-[#111827] dark:text-[#F1F5F9] text-balance">
            {story.title}
          </h1>
          <p className="text-sm text-[#4B5563] dark:text-[#CBD5E1]">
            by <span className="font-medium text-[#111827] dark:text-[#F1F5F9]">{story.authorName}</span>
          </p>
        </div>

        <dl className="grid grid-cols-1 sm:grid-cols-[150px_1fr] gap-y-2 gap-x-5 text-xs leading-relaxed">
          <dt className="font-semibold text-[#4B5563] dark:text-[#CBD5E1]">Rating</dt>
          <dd className="font-medium text-[#111827] dark:text-[#F1F5F9]">{story.tags.rating}</dd>

          <dt className="font-semibold text-[#4B5563] dark:text-[#CBD5E1]">Archive Warnings</dt>
          <dd className="font-medium text-[#111827] dark:text-[#F1F5F9]">{story.tags.warnings.join(', ')}</dd>

          <dt className="font-semibold text-[#4B5563] dark:text-[#CBD5E1]">Category</dt>
          <dd className="text-[#111827] dark:text-[#F1F5F9]">{story.tags.categories.join(', ')}</dd>

          <dt className="font-semibold text-[#4B5563] dark:text-[#CBD5E1]">Fandoms</dt>
          <dd className="text-[#111827] dark:text-[#F1F5F9]">{story.tags.fandoms.join(', ')}</dd>

          {story.tags.relationships.length > 0 && (
            <>
              <dt className="font-semibold text-[#4B5563] dark:text-[#CBD5E1]">Relationships</dt>
              <dd className="text-[#111827] dark:text-[#F1F5F9]">{story.tags.relationships.join(', ')}</dd>
            </>
          )}

          {story.tags.characters.length > 0 && (
            <>
              <dt className="font-semibold text-[#4B5563] dark:text-[#CBD5E1]">Characters</dt>
              <dd className="text-[#111827] dark:text-[#F1F5F9]">{story.tags.characters.join(', ')}</dd>
            </>
          )}

          {story.tags.freeforms.length > 0 && (
            <>
              <dt className="font-semibold text-[#4B5563] dark:text-[#CBD5E1]">Additional Tags</dt>
              <dd className="text-[#111827] dark:text-[#F1F5F9]">{story.tags.freeforms.join(', ')}</dd>
            </>
          )}

          <dt className="font-semibold text-[#4B5563] dark:text-[#CBD5E1]">Stats</dt>
          <dd className="font-mono text-[#4B5563] dark:text-[#CBD5E1] tabular-nums">
            Published {new Date(story.createdAtMs).toLocaleDateString()} · Words:{' '}
            {story.wordCount.toLocaleString()} · Turns: {story.turns.length} ·
            Comments: {comments.length} · Kudos: {story.kudosCount}
          </dd>
        </dl>

        <div className="pt-4 border-t border-neutral-200 dark:border-[#263042] space-y-1.5">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-[#4B5563] dark:text-[#CBD5E1]">
            Summary
          </h2>
          <p className="text-sm text-[#1F2937] dark:text-[#E2E8F0] leading-relaxed">{story.premise}</p>
        </div>
      </section>

      {(story.isPlayground ||
        story.isUniverse ||
        (story.isOpen && isSignedIn)) &&
        onPostTurn && (
        <form
          onSubmit={(event) => void handlePostTurn(event)}
          className="rounded-xl border border-[#BFDBFE] dark:border-[#1E40AF]/70 bg-[#EFF6FF] dark:bg-[#172554]/40 p-5 sm:p-6 space-y-3"
        >
          <div>
            <h2 className="font-semibold text-[#1E3A8A] dark:text-[#BFDBFE]">
              Add the next turn
            </h2>
            <p className="mt-1 text-xs text-[#1D4ED8] dark:text-[#93C5FD]">
              Posting as {isSignedIn ? currentReaderName || 'Reader' : 'Guest'}.
              {story.isOpen
                ? 'Signed-in readers can add turns.'
                : 'Guests and signed-in readers can add turns.'}{' '}
              Contributions become part of this public story.
            </p>
          </div>
          <label className="block text-xs font-medium text-[#1E3A8A] dark:text-[#BFDBFE]">
            Turn title (optional)
            <input
              value={playgroundTitle}
              onChange={(event) => {
                setPlaygroundTitle(event.target.value);
                setPostTurnMessage('');
              }}
              maxLength={100}
              className="mt-1 w-full rounded-lg border border-[#BFDBFE] dark:border-[#1E40AF] bg-white dark:bg-[#111827] px-3 py-2 text-sm text-[#111827] dark:text-[#F1F5F9]"
              placeholder="A New Turn"
            />
          </label>
          {!isSignedIn && (
            <label className="block text-xs font-medium text-[#1E3A8A] dark:text-[#BFDBFE]">
              Guest ID password (optional)
              <input
                type="password"
                autoComplete="new-password"
                value={guestTurnPassword}
                onChange={(event) => {
                  setGuestTurnPassword(event.target.value);
                  setPostTurnMessage('');
                }}
                maxLength={256}
                className="mt-1 w-full rounded-lg border border-[#BFDBFE] dark:border-[#1E40AF] bg-white dark:bg-[#111827] px-3 py-2 text-sm text-[#111827] dark:text-[#F1F5F9]"
                placeholder="Use the same password for a stable Guest ID"
              />
              <span className="mt-1 block font-normal">
                Only a short keyed hash is shown publicly; the password is not stored.
              </span>
            </label>
          )}
          <label className="block text-xs font-medium text-[#1E3A8A] dark:text-[#BFDBFE]">
            Your contribution
            <textarea
              required
              value={playgroundBody}
              onChange={(event) => {
                setPlaygroundBody(event.target.value);
                setPostTurnMessage('');
              }}
              maxLength={5000}
              rows={5}
              className="mt-1 w-full resize-y rounded-lg border border-[#BFDBFE] dark:border-[#1E40AF] bg-white dark:bg-[#111827] px-3 py-2 text-sm leading-relaxed text-[#111827] dark:text-[#F1F5F9]"
              placeholder="Continue the story..."
            />
            <span className="mt-1 block text-right font-mono text-[11px]">
              {playgroundBody.length}/5000
            </span>
          </label>
          {postTurnError && (
            <p role="alert" className="text-sm text-red-700 dark:text-red-300">
              {postTurnError}
            </p>
          )}
          {postTurnMessage && (
            <p role="status" className="text-sm text-green-800 dark:text-green-300">
              {postTurnMessage}
            </p>
          )}
          <button
            type="submit"
            disabled={postingTurn || !playgroundBody.trim()}
            className="rounded-lg bg-[#1D4ED8] px-4 py-2 text-sm font-semibold text-white hover:bg-[#1E40AF] disabled:cursor-not-allowed disabled:opacity-50"
          >
            {postingTurn ? 'Posting...' : 'Post Turn'}
          </button>
        </form>
      )}

      {/* Inline View Toggle + Scope Navigation */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-white dark:bg-[#111827] border border-neutral-200 dark:border-[#263042] rounded-xl px-5 py-3">
        <div
          role="group"
          aria-label="Reader display scope"
          className="inline-flex flex-wrap items-center bg-neutral-100 dark:bg-[#1E293B] border border-neutral-200 dark:border-[#263042] rounded-lg p-0.5 max-w-full"
        >
          {(
            [
              { id: 'scene', label: 'Current Turn' },
              { id: 'chapters', label: 'Chapters' },
              { id: 'story', label: 'Full Story' },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => onChangeDisplayMode(item.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                displayMode === item.id
                  ? 'bg-white dark:bg-[#111827] text-[#1D4ED8] dark:text-[#60A5FA] shadow-xs'
                  : 'text-[#4B5563] dark:text-[#CBD5E1] hover:text-[#111827] dark:hover:text-[#F8FAFC]'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        {displayMode === 'scene' && story.turns.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <button
              type="button"
              disabled={clampedTurnIndex === 0}
              onClick={() => setSelectedTurnIndex((i) => Math.max(0, i - 1))}
              className="p-1.5 border border-neutral-300 dark:border-[#334155] rounded-md disabled:opacity-40 hover:bg-neutral-50 dark:hover:bg-[#1E293B] cursor-pointer"
              aria-label="Previous turn"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
            </button>
            <span className="font-mono text-[#111827] dark:text-[#F1F5F9]">
              Turn {clampedTurnIndex + 1} of {story.turns.length}
            </span>
            <button
              type="button"
              disabled={clampedTurnIndex >= story.turns.length - 1}
              onClick={() =>
                setSelectedTurnIndex((i) => Math.min(story.turns.length - 1, i + 1))
              }
              className="p-1.5 border border-neutral-300 dark:border-[#334155] rounded-md disabled:opacity-40 hover:bg-neutral-50 dark:hover:bg-[#1E293B] cursor-pointer"
              aria-label="Next turn"
            >
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {displayMode === 'chapters' && chapterGroups.length > 1 && (
          <select
            aria-label="Select chapter to read"
            value={clampedChapterIdx}
            onChange={(e) => setSelectedChapterIdx(Number(e.target.value))}
            className="px-2.5 py-1.5 text-xs text-[#111827] dark:text-[#F1F5F9] bg-white dark:bg-[#111827] border border-neutral-300 dark:border-[#334155] rounded-lg min-w-0 max-w-full"
          >
            {chapterGroups.map((g, idx) => (
              <option key={g.id} value={idx}>
                {g.title}
              </option>
            ))}
          </select>
        )}
      </div>

      {/* Readable Prose Container (Respects Current Scene / Chapters / Full Story) */}
      <article className="bg-white dark:bg-[#111827] border border-neutral-200 dark:border-[#263042] rounded-xl p-6 sm:p-10 space-y-10">
        {story.prefixNote &&
          (displayMode === 'story' ||
            (displayMode === 'chapters' && clampedChapterIdx === 0) ||
            (displayMode === 'scene' && clampedTurnIndex === 0)) && (
            <AuthorNoteBlock
              variant="prefix"
              scope="story"
              note={story.prefixNote}
            />
          )}

        {displayMode === 'scene' && activeTurn && (
          <section className="space-y-8">{renderTurn(activeTurn)}</section>
        )}

        {displayMode === 'chapters' && activeChapterGroup && (
          <section className="space-y-8">
            <header className="border-b border-neutral-200 dark:border-[#263042] pb-3">
              <h2 className="font-editorial text-2xl font-semibold text-[#111827] dark:text-[#F1F5F9]">
                {activeChapterGroup.title}
              </h2>
              {activeChapterGroup.summary && (
                <p className="text-sm text-[#4B5563] dark:text-[#CBD5E1] mt-1">
                  {activeChapterGroup.summary}
                </p>
              )}
            </header>
            {activeChapterGroup.prefixNote && (
              <AuthorNoteBlock
                variant="prefix"
                scope="chapter"
                note={activeChapterGroup.prefixNote}
                compact
              />
            )}
            <div className="space-y-9">
              {activeChapterGroup.turns.map(renderTurn)}
            </div>
            {activeChapterGroup.suffixNote && (
              <AuthorNoteBlock
                variant="suffix"
                scope="chapter"
                note={activeChapterGroup.suffixNote}
                compact
              />
            )}
          </section>
        )}

        {displayMode === 'story' &&
          chapterGroups.map((group) => (
            <section key={group.id} className="space-y-8">
              <header className="border-b border-neutral-200 dark:border-[#263042] pb-3">
                <h2 className="font-editorial text-2xl font-semibold text-[#111827] dark:text-[#F1F5F9]">
                  {group.title}
                </h2>
                {group.summary && (
                  <p className="text-sm text-[#4B5563] dark:text-[#CBD5E1] mt-1">{group.summary}</p>
                )}
              </header>
              {group.prefixNote && (
                <AuthorNoteBlock
                  variant="prefix"
                  scope="chapter"
                  note={group.prefixNote}
                  compact
                />
              )}
              <div className="space-y-9">{group.turns.map(renderTurn)}</div>
              {group.suffixNote && (
                <AuthorNoteBlock
                  variant="suffix"
                  scope="chapter"
                  note={group.suffixNote}
                  compact
                />
              )}
            </section>
          ))}

        {story.suffixNote &&
          (displayMode === 'story' ||
            (displayMode === 'chapters' &&
              clampedChapterIdx === chapterGroups.length - 1) ||
            (displayMode === 'scene' &&
              clampedTurnIndex === story.turns.length - 1)) && (
            <AuthorNoteBlock
              variant="suffix"
              scope="story"
              note={story.suffixNote}
            />
          )}

        {/* Kudos & Community Reactions Bar (Discord-style Mega-Kudos & Reactions) */}
        <div className="pt-6 border-t border-neutral-200 dark:border-[#263042] space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1">
              <p className="text-sm font-medium text-[#111827] dark:text-[#F1F5F9]">
                {hasGivenKudo
                  ? 'You have left kudos on this work.'
                  : 'Enjoyed this story? Leave kudos or drop a reaction for the author.'}
              </p>
              <p className="font-mono text-xs text-[#6B7280] dark:text-[#94A3B8] tabular-nums">
                {story.kudosCount} {story.kudosCount === 1 ? 'person' : 'people'} left kudos
                {(reactions?.megaKudosCount ?? story.megaKudosCount ?? 0) > 0 && (
                  <>
                    {' '}· {reactions?.megaKudosCount ?? story.megaKudosCount ?? 0} mega-kudos
                  </>
                )}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              {!hasGivenKudo && (
                <label className="inline-flex items-center gap-1.5 text-xs text-[#4B5563] dark:text-[#CBD5E1] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={giveAnonymously || !isSignedIn}
                    disabled={!isSignedIn}
                    onChange={(e) => setGiveAnonymously(e.target.checked)}
                    className="rounded border-neutral-300 dark:border-[#334155] text-[#1D4ED8] dark:text-[#60A5FA]"
                  />
                  Anonymous
                </label>
              )}

              <button
                type="button"
                onClick={() => void handleKudoClick()}
                disabled={hasGivenKudo || givingKudo}
                data-testid="give-kudos-btn"
                className={`inline-flex items-center justify-center gap-2 px-4 py-2 text-sm font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
                  hasGivenKudo
                    ? 'bg-[#FEF2F2] dark:bg-[#450A0A]/45 border-[#FECACA] dark:border-[#7F1D1D]/70 text-[#991B1B] dark:text-[#FCA5A5] cursor-default'
                    : 'bg-white dark:bg-[#111827] hover:bg-[#FEF2F2] dark:hover:bg-[#450A0A]/60 border-neutral-300 dark:border-[#334155] hover:border-[#FCA5A5] dark:hover:border-[#B91C1C] text-[#111827] dark:text-[#F1F5F9] cursor-pointer'
                }`}
              >
                <Heart
                  className={`w-4 h-4 ${
                    hasGivenKudo ? 'fill-[#DC2626] dark:fill-[#F87171] text-[#DC2626] dark:text-[#F87171]' : 'text-[#DC2626] dark:text-[#F87171]'
                  }`}
                />
                {hasGivenKudo ? 'Kudos Given' : 'Give Kudos ♥'}
              </button>

              {onToggleReaction && (() => {
                const megaActive = Boolean(reactions?.myReactions.includes('mega_kudos'));
                const megaCount =
                  reactions?.megaKudosCount ?? story.megaKudosCount ?? 0;
                return (
                  <button
                    type="button"
                    data-testid="mega-kudos-btn"
                    disabled={togglingReactionKey === 'mega_kudos'}
                    onClick={async () => {
                      setTogglingReactionKey('mega_kudos');
                      if (!megaActive) {
                        setMegaBurst(true);
                        window.setTimeout(() => setMegaBurst(false), 450);
                      }
                      try {
                        await onToggleReaction(story.id, 'mega_kudos', {
                          anonymous: giveAnonymously || !isSignedIn,
                        });
                      } finally {
                        setTogglingReactionKey(null);
                      }
                    }}
                    className={`inline-flex items-center justify-center gap-1.5 px-4 py-2 text-sm font-semibold rounded-lg border transition-transform motion-reduce:transition-none whitespace-nowrap shrink-0 cursor-pointer ${
                      megaBurst ? 'scale-105' : 'scale-100'
                    } ${
                      megaActive
                        ? 'bg-[#FEF3C7] dark:bg-[#78350F]/50 border-[#F59E0B] dark:border-[#FBBF24] text-[#92400E] dark:text-[#FDE68A]'
                        : 'bg-white dark:bg-[#111827] hover:bg-[#FFFBEB] dark:hover:bg-[#78350F]/30 border-[#FCD34D] dark:border-[#B45309] text-[#B45309] dark:text-[#FBBF24]'
                    }`}
                  >
                    <Zap className={`w-4 h-4 ${megaActive ? 'fill-current' : ''}`} />
                    <span>Mega Kudos</span>
                    <span className="font-mono text-xs tabular-nums">{megaCount}</span>
                  </button>
                );
              })()}
            </div>
          </div>

          {onToggleReaction && (
            <div
              role="group"
              aria-label="Community reactions"
              className="flex flex-wrap items-center gap-2"
            >
              {REACTION_CATALOG.filter((item) => !item.isMega).map((item) => {
                const active = Boolean(reactions?.myReactions.includes(item.key));
                const count =
                  reactions?.counts[item.key] ?? story.reactionCounts?.[item.key] ?? 0;
                return (
                  <button
                    key={item.key}
                    type="button"
                    disabled={togglingReactionKey === item.key}
                    aria-pressed={active}
                    title={item.label}
                    onClick={async () => {
                      setTogglingReactionKey(item.key);
                      try {
                        await onToggleReaction(story.id, item.key, {
                          anonymous: giveAnonymously || !isSignedIn,
                        });
                      } finally {
                        setTogglingReactionKey(null);
                      }
                    }}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs rounded-lg border transition-colors cursor-pointer whitespace-nowrap ${
                      active
                        ? 'bg-[#EFF6FF] dark:bg-[#172554]/60 border-[#60A5FA] dark:border-[#3B82F6] text-[#1D4ED8] dark:text-[#93C5FD] font-semibold'
                        : 'bg-neutral-50 dark:bg-[#161E2E] hover:bg-neutral-100 dark:hover:bg-[#1E293B] border-neutral-200 dark:border-[#263042] text-[#374151] dark:text-[#CBD5E1]'
                    }`}
                  >
                    <span aria-hidden="true">{item.emoji}</span>
                    <span>{item.label}</span>
                    {count > 0 && (
                      <span className="font-mono text-[11px] tabular-nums">{count}</span>
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </article>

      {(canManageStoryRoles || canModerateComments) && onToggleCommentModeration && (
        <StoryCommunityPanel
          publicStoryId={story.id}
          ownerDisplayName={story.authorName}
          commentModerationEnabled={story.commentModerationEnabled === true}
          pendingCount={comments.filter((c) => c.moderationStatus === 'pending').length}
          canManageSettings={canManageStoryRoles}
          canAssignAuthor={canAssignAuthor}
          initialMembers={story.storyMembers}
          onToggleModeration={onToggleCommentModeration}
          onMembersUpdated={onStoryMembersUpdated}
        />
      )}

      {/* Hierarchical Reader Comments Section (rolls scene -> chapter -> story) */}
      <CommentsSection
        storyId={story.id}
        comments={comments}
        chapters={story.chapters ?? []}
        turns={story.turns}
        scope={commentScopeConfig.scope}
        targetId={commentScopeConfig.targetId}
        targetLabel={commentScopeConfig.targetLabel}
        currentReaderUid={currentReaderUid}
        currentReaderName={currentReaderName}
        isOwner={isOwner}
        canModerate={canModerateComments}
        commentModerationEnabled={story.commentModerationEnabled === true}
        onAddComment={onAddComment}
        onDeleteComment={onDeleteComment}
        onModerateComment={onModerateComment}
      />

      {/* Hovering Overlay Storywide Menu Bar */}
      <StoryFloatingBar
        displayMode={displayMode}
        onChangeDisplayMode={onChangeDisplayMode}
        storyIdForLibrary={story.id}
        collections={collections}
        isSubscribed={isSubscribed}
        onToggleSubscribe={onToggleSubscribe}
        onToggleCollectionStory={onToggleCollectionStory}
        onQuickCreateCollection={onQuickCreateCollection}
        onShareStory={handleCopyLink}
      />
    </div>
  );
};
