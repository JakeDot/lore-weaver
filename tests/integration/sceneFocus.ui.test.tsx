import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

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

import { StoryWorkspace } from '../../src/components/StoryWorkspace';
import { UNIVERSE_TEMPLATES } from '../../src/data/presets';
import { NarrativeSpeechControls } from '../../src/hooks/useNarrativeSpeech';
import { ModelConfig, StoryDisplayMode, StoryProject, StoryTurn } from '../../src/types/story';
import { focusAndScrollToElement } from '../../src/utils/scrollFocus';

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

function makeTurn(turnNumber: number, id = `turn-${turnNumber}`): StoryTurn {
  return {
    id,
    turnNumber,
    sceneTitle: `Scene Title ${turnNumber}`,
    location: 'Observatory',
    inStoryTime: `Hour ${turnNumber}`,
    activeCharacters: [],
    userAction: `Action ${turnNumber}`,
    prose: [`Paragraph for scene ${turnNumber}.`],
    continuityNotes: [],
    continuityWarning: null,
    selectedChoiceId: null,
    timestamp: Date.now() + turnNumber,
    choices: [],
  };
}

function buildProps(
  project: StoryProject,
  displayMode: StoryDisplayMode,
  isAdvancing = false,
) {
  return {
    project,
    storyCount: 2,
    onOpenStoriesLibrary: vi.fn(),
    isAdvancing,
    pendingPrompt: isAdvancing ? 'Continue onward.' : null,
    advanceError: null,
    lastFailedAction: null,
    onAdvanceStory: vi.fn(),
    onRetryAdvance: vi.fn(),
    onDismissAdvanceError: vi.fn(),
    onBranchFromTurn: vi.fn(),
    onCreateSavePoint: vi.fn(),
    onRestoreSavePoint: vi.fn(),
    onNavigateTab: vi.fn(),
    onRunAuditAndOpen: vi.fn(),
    onOpenHtmlExport: vi.fn(),
    onCorrectTurn: vi.fn(),
    onUpdateTurnIllustration: vi.fn(),
    isRewritingScene: false,
    rewriteError: null,
    onRewriteTurn: vi.fn(async () => true),
    modelConfig: baseModelConfig,
    onChangeModelConfig: vi.fn(),
    speech: makeSpeechMock(),
    onPersistNow: vi.fn(async () => ({
      ok: true,
      location: 'local' as const,
      message: 'Saved',
    })),
    onShareStory: vi.fn(),
    onCollaborateStory: vi.fn(),
    onShareScene: vi.fn(),
    displayMode,
    onChangeDisplayMode: vi.fn(),
    publicStoryId: 'pub-focus-1',
    storyComments: [],
    currentReaderUid: 'reader-1',
    currentReaderName: 'Reader',
    onAddComment: vi.fn(),
    onDeleteComment: vi.fn(),
    collections: [],
    isSubscribed: false,
    onToggleSubscribe: vi.fn(),
    onToggleCollectionStory: vi.fn(),
    onQuickCreateCollection: vi.fn(),
  };
}

describe('robust new-scene focus and scroll', () => {
  const origScrollTo = window.scrollTo;
  const origRaf = window.requestAnimationFrame;
  const origCaf = window.cancelAnimationFrame;

  beforeEach(() => {
    vi.useFakeTimers();
    let nextId = 1;
    window.requestAnimationFrame = (cb: FrameRequestCallback) => {
      const id = nextId++;
      window.setTimeout(() => cb(performance.now()), 0);
      return id;
    };
    window.cancelAnimationFrame = (id: number) => {
      window.clearTimeout(id);
    };
    window.scrollTo = vi.fn() as unknown as typeof window.scrollTo;
    Object.defineProperty(window, 'scrollY', { value: 0, writable: true, configurable: true });
    Object.defineProperty(window, 'innerHeight', { value: 800, writable: true, configurable: true });
  });

  afterEach(() => {
    vi.useRealTimers();
    window.scrollTo = origScrollTo;
    window.requestAnimationFrame = origRaf;
    window.cancelAnimationFrame = origCaf;
  });

  it('re-aligns on layout shift and cancels immediately when the user scrolls manually', () => {
    const el = document.createElement('article');
    el.tabIndex = -1;
    document.body.appendChild(el);

    let topValue = 500;
    vi.spyOn(el, 'getBoundingClientRect').mockImplementation(
      () =>
        ({
          top: topValue,
          bottom: topValue + 300,
          left: 0,
          right: 600,
          width: 600,
          height: 300,
          x: 0,
          y: topValue,
          toJSON: () => ({}),
        }) as DOMRect,
    );

    const cancel = focusAndScrollToElement(el, { offsetPx: 80, moveFocus: true });

    // Initial double-rAF scroll aligns 500 - 80 = 420 and focuses the article
    act(() => {
      vi.advanceTimersByTime(20);
    });
    expect(window.scrollTo).toHaveBeenCalledWith({ top: 420, behavior: 'smooth' });
    expect(document.activeElement).toBe(el);

    // Simulate layout shift pushing the scene down to 650px before settle check
    topValue = 650;
    act(() => {
      vi.advanceTimersByTime(300);
    });
    expect(window.scrollTo).toHaveBeenCalledWith({ top: 570, behavior: 'auto' });

    // User manually scrolls -> subsequent shift must NOT trigger another auto-scroll
    const callsBeforeManual = (window.scrollTo as ReturnType<typeof vi.fn>).mock.calls.length;
    window.dispatchEvent(new Event('wheel'));
    topValue = 900;
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect((window.scrollTo as ReturnType<typeof vi.fn>).mock.calls.length).toBe(callsBeforeManual);

    cancel();
    el.remove();
  });

  it('switches to the newly generated scene in scene mode and focuses the new DOM element', () => {
    const base = structuredClone(UNIVERSE_TEMPLATES[0].starterProject);
    base.id = 'focus-story-scene';
    base.turns = [makeTurn(1), makeTurn(2)];
    base.chapters = [];

    const initialProps = buildProps(base, 'scene', true);
    const { rerender } = render(<StoryWorkspace {...initialProps} />);
    expect(screen.getByText('Scene Title 2')).toBeTruthy();

    const updated: StoryProject = {
      ...base,
      turns: [...base.turns, makeTurn(3)],
    };

    rerender(<StoryWorkspace {...initialProps} project={updated} isAdvancing={false} />);

    act(() => {
      vi.advanceTimersByTime(50);
    });

    const newArticle = document.getElementById('story-turn-3');
    expect(newArticle).toBeTruthy();
    expect(document.activeElement).toBe(newArticle);
    expect(window.scrollTo).toHaveBeenCalled();
  });

  it('switches to the chapter containing the newly generated scene in chapters mode', () => {
    const ch1 = {
      id: 'ch-1',
      chapterNumber: 1,
      title: 'Opening',
      summary: '',
      turnIds: ['turn-1'],
      mergedAt: 1,
    };
    const ch2 = {
      id: 'ch-2',
      chapterNumber: 2,
      title: 'Escalation',
      summary: '',
      turnIds: ['turn-2'],
      mergedAt: 2,
    };
    const base = structuredClone(UNIVERSE_TEMPLATES[0].starterProject);
    base.id = 'focus-story-chapters';
    base.turns = [makeTurn(1), makeTurn(2)];
    base.chapters = [ch1, ch2];

    const initialProps = buildProps(base, 'chapters', true);
    const { rerender } = render(<StoryWorkspace {...initialProps} />);
    expect(document.getElementById('story-turn-1')).toBeTruthy();

    const updated: StoryProject = {
      ...base,
      turns: [...base.turns, makeTurn(3)],
      chapters: [ch1, { ...ch2, turnIds: ['turn-2', 'turn-3'] }],
    };

    rerender(<StoryWorkspace {...initialProps} project={updated} isAdvancing={false} />);

    act(() => {
      vi.advanceTimersByTime(50);
    });

    const newArticle = document.getElementById('story-turn-3');
    expect(newArticle).toBeTruthy();
    expect(document.activeElement).toBe(newArticle);
  });

  it('does not trigger a focus scroll when switching to a different story with more turns', () => {
    const storyA = structuredClone(UNIVERSE_TEMPLATES[0].starterProject);
    storyA.id = 'story-a';
    storyA.turns = [makeTurn(1, 'a-1')];
    storyA.chapters = [];

    const storyB = structuredClone(UNIVERSE_TEMPLATES[0].starterProject);
    storyB.id = 'story-b';
    storyB.turns = [makeTurn(1, 'b-1'), makeTurn(2, 'b-2'), makeTurn(3, 'b-3')];
    storyB.chapters = [];

    const initialProps = buildProps(storyA, 'story', false);
    const { rerender } = render(<StoryWorkspace {...initialProps} />);
    rerender(<StoryWorkspace {...initialProps} project={storyB} isAdvancing={false} />);

    act(() => {
      vi.advanceTimersByTime(200);
    });

    expect(window.scrollTo).not.toHaveBeenCalled();
  });
});
