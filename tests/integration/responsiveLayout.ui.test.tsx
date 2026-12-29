import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../../src/contexts/AuthContext', () => ({
  useAuth: () => ({
    databaseConfigured: false,
    user: null,
    authReady: true,
    isSigningIn: false,
    authError: null,
    userSettings: null,
    settingsLoaded: true,
    syncError: null,
    signInWithEmail: vi.fn(async () => {}),
    registerWithEmail: vi.fn(async () => {}),
    signOutUser: vi.fn(async () => {}),
    updateUserSettings: vi.fn(async () => {}),
    loadCloudStories: vi.fn(async () => []),
    syncStoryToCloud: vi.fn(async () => {}),
    deleteStoryFromCloud: vi.fn(async () => {}),
    clearAuthError: vi.fn(),
    clearSyncError: vi.fn(),
  }),
  formatReadableError: (err: unknown) =>
    err instanceof Error ? err.message : String(err),
}));

vi.mock('../../src/hooks/useAvailableModels', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../src/hooks/useAvailableModels')>();
  return {
    ...actual,
    useAvailableModels: () => ({
      models: actual.FALLBACK_MODEL_OPTIONS,
      source: 'default' as const,
      error: null,
      isRefreshing: false,
      refreshModels: vi.fn(async () => {}),
    }),
  };
});

import { CharactersView } from '../../src/components/CharactersView';
import { CrossIndexView } from '../../src/components/CrossIndexView';
import { StoryWorkspace } from '../../src/components/StoryWorkspace';
import { TopNav } from '../../src/components/TopNav';
import { UNIVERSE_TEMPLATES } from '../../src/data/presets';
import { NarrativeSpeechControls } from '../../src/hooks/useNarrativeSpeech';
import { ModelConfig, StoryProject } from '../../src/types/story';

const baseModelConfig: ModelConfig = {
  model: 'gemini-4-hydrogen',
  thinkingLevel: 'HIGH',
};

function makeSpeechMock(): NarrativeSpeechControls {
  return {
    activeKey: null,
    activeLabel: null,
    activeAudioUrl: null,
    loadingKey: null,
    precomputingKey: null,
    isPlaying: false,
    currentTime: 0,
    duration: 0,
    voice: 'Charon',
    autoPlayOnReady: false,
    error: null,
    errorKey: null,
    togglePlay: vi.fn(async () => {}),
    precomputeItems: vi.fn(),
    precomputeAndMaybePlay: vi.fn(async () => {}),
    isItemReady: vi.fn(() => false),
    isItemPrecomputing: vi.fn(() => false),
    stop: vi.fn(),
    seek: vi.fn(),
    changeVoice: vi.fn(async () => {}),
    setPreferredVoice: vi.fn(),
    setAutoPlayOnReady: vi.fn(),
    hydrateAutoPlayOnReady: vi.fn(),
    clearError: vi.fn(),
  };
}

function makeProject(): StoryProject {
  const base = UNIVERSE_TEMPLATES[0].starterProject;
  return {
    ...base,
    id: 'proj-responsive',
    chapters: [
      {
        id: 'chap-1',
        chapterNumber: 1,
        title: 'An Unusually Long Chapter Title That Should Wrap Cleanly',
        summary: 'Summary',
        turnIds: [base.turns[0].id],
        mergedAt: Date.now(),
      },
    ],
  };
}

describe('responsive width-fit and wrapping action menus', () => {
  it('wraps TopNav header and navigation links without horizontal scrolling', () => {
    render(
      <TopNav
        activeTab="story"
        onSelectTab={vi.fn()}
        onOpenNewStory={vi.fn()}
        onOpenStudioSettings={vi.fn()}
        onOpenAccountSettings={vi.fn()}
      />,
    );

    const header = screen.getByRole('banner');
    const innerRow = header.firstElementChild;
    expect(innerRow).not.toBeNull();
    expect(innerRow?.className).toContain('flex-wrap');
    expect(innerRow?.className).toContain('min-h-16');
    expect(innerRow?.classList.contains('h-16')).toBe(false);

    const nav = screen.getByRole('navigation', { name: /primary workspace/i });
    expect(nav.className).toContain('flex-wrap');
    expect(nav.className).not.toContain('overflow-x-auto');
  });

  it('wraps StoryWorkspace masthead links, display mode toggle, chapters bar, and scene action menu', () => {
    const project = makeProject();
    render(
      <StoryWorkspace
        project={project}
        storyCount={2}
        onOpenStoriesLibrary={vi.fn()}
        isAdvancing={false}
        pendingPrompt={null}
        advanceError={null}
        lastFailedAction={null}
        onAdvanceStory={vi.fn()}
        onRetryAdvance={vi.fn()}
        onDismissAdvanceError={vi.fn()}
        onBranchFromTurn={vi.fn()}
        onCreateSavePoint={vi.fn()}
        onRestoreSavePoint={vi.fn()}
        onNavigateTab={vi.fn()}
        onRunAuditAndOpen={vi.fn()}
        onOpenHtmlExport={vi.fn()}
        onCorrectTurn={vi.fn()}
        onUpdateTurnIllustration={vi.fn()}
        onUpdateChapters={vi.fn()}
        onDeleteChapter={vi.fn()}
        isRewritingScene={false}
        rewriteError={null}
        onRewriteTurn={vi.fn(async () => true)}
        modelConfig={baseModelConfig}
        onChangeModelConfig={vi.fn()}
        speech={makeSpeechMock()}
        onPersistNow={vi.fn(async () => ({
          ok: true,
          location: 'local' as const,
          message: 'Saved',
        }))}
        onShareStory={vi.fn()}
        onCollaborateStory={vi.fn()}
        onShareScene={vi.fn()}
        displayMode="chapters"
        onChangeDisplayMode={vi.fn()}
        publicStoryId="pub-resp-1"
        storyComments={[]}
        currentReaderUid="reader-1"
        currentReaderName="Reader"
        onAddComment={vi.fn()}
        onDeleteComment={vi.fn()}
        collections={[]}
        isSubscribed={false}
        onToggleSubscribe={vi.fn()}
        onToggleCollectionStory={vi.fn()}
        onQuickCreateCollection={vi.fn()}
      />,
    );

    const mastheadLinks = screen.getByLabelText(/story share and collaboration links/i);
    expect(mastheadLinks.className).toContain('flex-wrap');
    expect(mastheadLinks.className).toContain('max-w-full');
    expect(mastheadLinks.className).not.toContain('shrink-0');

    const modeGroup = screen.getByRole('group', { name: /workspace display mode/i });
    expect(modeGroup.className).toContain('flex-wrap');
    expect(modeGroup.className).toContain('max-w-full');

    const chapterNotesBtn = screen.getByRole('button', { name: /chapter notes/i });
    expect(chapterNotesBtn.parentElement?.className).toContain('flex-wrap');
    expect(chapterNotesBtn.parentElement?.className).toContain('max-w-full');

    const listenBtn = screen.getByRole('button', { name: /listen to scene/i });
    expect(listenBtn.parentElement?.className).toContain('flex-wrap');
    expect(listenBtn.parentElement?.className).toContain('max-w-full');
    expect(listenBtn.parentElement?.className).not.toContain('shrink-0');
  });

  it('wraps CharactersView and CrossIndexView filter tab bars without overflow-x-auto', () => {
    const project = makeProject();

    const { unmount } = render(
      <CharactersView
        project={project}
        modelConfig={baseModelConfig}
        onUpsertCharacter={vi.fn()}
        onDeleteCharacter={vi.fn()}
      />,
    );
    const allRoleBtn = screen.getByRole('button', { name: 'All' });
    expect(allRoleBtn.parentElement?.className).toContain('flex-wrap');
    expect(allRoleBtn.parentElement?.className).not.toContain('overflow-x-auto');
    unmount();

    render(
      <CrossIndexView
        project={project}
        auditReport={null}
        isAuditing={false}
        onRunAudit={vi.fn()}
        onUpsertEntry={vi.fn()}
        onDeleteEntry={vi.fn()}
        onTogglePin={vi.fn()}
      />,
    );
    const allLoreBtn = screen.getByRole('button', { name: 'All Lore' });
    expect(allLoreBtn.parentElement?.className).toContain('flex-wrap');
    expect(allLoreBtn.parentElement?.className).not.toContain('overflow-x-auto');

    const auditBtn = screen.getByRole('button', { name: /audit continuity/i });
    expect(auditBtn.parentElement?.className).toContain('flex-wrap');
    expect(auditBtn.parentElement?.className).not.toContain('shrink-0');
  });
});
