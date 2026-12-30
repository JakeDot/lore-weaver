// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { PublicStoryView } from '../../src/components/PublicStoryView';
import { createPlaygroundStory, PLAYGROUND_STORY_ID } from '../../src/utils/playground';

vi.mock('../../src/components/CommentsSection', () => ({
  CommentsSection: () => null,
}));

vi.mock('../../src/components/StoryFloatingBar', () => ({
  StoryFloatingBar: () => null,
}));

describe('Playground story UI', () => {
  it('lets guests post a public turn and switches to the new turn view', async () => {
    const onPostTurn = vi.fn().mockResolvedValue(undefined);
    const onChangeDisplayMode = vi.fn();
    render(
      <PublicStoryView
        story={createPlaygroundStory()}
        comments={[]}
        hasGivenKudo={false}
        isSignedIn={false}
        currentReaderUid="guest"
        currentReaderName="Guest"
        isOwner={false}
        displayMode="story"
        onChangeDisplayMode={onChangeDisplayMode}
        collections={[]}
        isSubscribed={false}
        onToggleSubscribe={vi.fn()}
        onToggleCollectionStory={vi.fn()}
        onQuickCreateCollection={vi.fn()}
        onBackToIndex={vi.fn()}
        onGiveKudo={vi.fn()}
        onPostTurn={onPostTurn}
        onAddComment={vi.fn()}
        onDeleteComment={vi.fn()}
        onOpenInStudio={vi.fn()}
      />,
    );

    fireEvent.change(screen.getByLabelText('Turn title (optional)'), {
      target: { value: 'A new beginning' },
    });
    fireEvent.change(screen.getByLabelText(/Your contribution/), {
      target: { value: 'The door opened onto a starlit sea.' },
    });
    fireEvent.change(screen.getByLabelText(/Guest ID password/), {
      target: { value: 'a private tripcode password' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Post Turn' }));

    await waitFor(() => {
      expect(onPostTurn).toHaveBeenCalledWith(PLAYGROUND_STORY_ID, {
        sceneTitle: 'A new beginning',
        body: 'The door opened onto a starlit sea.',
        password: 'a private tripcode password',
      });
    });
    expect(onChangeDisplayMode).toHaveBeenCalledWith('scene');
    expect(await screen.findByRole('status')).toHaveTextContent(
      'Your turn is now part of the shared story.',
    );
  });
});
