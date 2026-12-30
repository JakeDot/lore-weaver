import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { SceneCorrectionModal } from '../../src/components/SceneCorrectionModal';
import { TurnVersionMenu } from '../../src/components/TurnVersionMenu';
import type { StoryTurn } from '../../src/types/story';
import { createVersionedTurn } from '../../src/utils/turnVersioning';

const baseTurn: StoryTurn = {
  id: 'turn-1',
  turnNumber: 1,
  sceneTitle: 'The Midnight Pool',
  location: 'Observatory Terrace',
  inStoryTime: '00:00',
  userAction: 'Check the locked gate',
  prose: ['The wrought-iron gate stood shut beside the darkened water.'],
  choices: [
    {
      id: 'c1',
      label: 'Wait until dawn',
      intent: 'Respect the sign',
      consequenceHint: 'Avoids triggering the night watch.',
    },
  ],
  selectedChoiceId: null,
  activeCharacters: ['Elara'],
  continuityNotes: ['Pool is closed at night'],
  continuityWarning: null,
  timestamp: 1000,
};

describe('SceneCorrectionModal', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('uses Turn terminology and surfaces a visible alert if Rewrite with AI is clicked with no changes', async () => {
    const onRewriteWithAi = vi.fn().mockResolvedValue(true);
    const onSaveCorrection = vi.fn();
    const onClose = vi.fn();

    render(
      <SceneCorrectionModal
        turn={baseTurn}
        isRewriting={false}
        rewriteError={null}
        onClose={onClose}
        onSaveCorrection={onSaveCorrection}
        onRewriteWithAi={onRewriteWithAi}
      />,
    );

    expect(screen.getByText(/Correct & Rewrite Turn 01/i)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Rewrite Turn with AI/i }));

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toMatch(/Enter correction instructions/i);
    expect(onRewriteWithAi).not.toHaveBeenCalled();
  });

  it('submits Rewrite with AI cleanly when a correction instruction is entered', async () => {
    const onRewriteWithAi = vi.fn().mockResolvedValue(true);
    const onSaveCorrection = vi.fn();
    const onClose = vi.fn();

    render(
      <SceneCorrectionModal
        turn={baseTurn}
        isRewriting={false}
        rewriteError={null}
        onClose={onClose}
        onSaveCorrection={onSaveCorrection}
        onRewriteWithAi={onRewriteWithAi}
      />,
    );

    const instructionInput = screen.getByLabelText(
      /Correction \/ Rewrite Instructions for the Model/i,
    );
    fireEvent.change(instructionInput, {
      target: { value: 'Elara should notice the pool is closed at night.' },
    });

    fireEvent.click(screen.getByRole('button', { name: /Rewrite Turn with AI/i }));

    await waitFor(() => {
      expect(onRewriteWithAi).toHaveBeenCalledTimes(1);
    });
    expect(onRewriteWithAi.mock.calls[0][0].targetTurnId).toBe('turn-1');
    expect(onRewriteWithAi.mock.calls[0][0].correctionInstruction).toContain(
      'pool is closed at night',
    );
    await waitFor(() => {
      expect(onClose).toHaveBeenCalledTimes(1);
    });
  });

  it('allows one-click Rewrite with AI when the turn has an active continuityWarning', async () => {
    const onRewriteWithAi = vi.fn().mockResolvedValue(true);

    render(
      <SceneCorrectionModal
        turn={{
          ...baseTurn,
          continuityWarning: 'Elara already handed the key to Snape in Turn 1.',
        }}
        isRewriting={false}
        rewriteError={null}
        onClose={vi.fn()}
        onSaveCorrection={vi.fn()}
        onRewriteWithAi={onRewriteWithAi}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /Rewrite Turn with AI/i }));

    await waitFor(() => {
      expect(onRewriteWithAi).toHaveBeenCalledTimes(1);
    });
    expect(onRewriteWithAi.mock.calls[0][0].correctionInstruction).toContain(
      'continuity notice',
    );
  });
});

describe('TurnVersionMenu', () => {
  it('opens version history dropdown, switches to v1, and triggers linked SavePoint restore', () => {
    const versionedTurn = createVersionedTurn(
      baseTurn,
      {
        sceneTitle: 'The Midnight Pool (Revised)',
        prose: ['Revised prose after correction.'],
      },
      {
        source: 'ai_rewrite',
        summary: 'Fixed gate detail',
        previousVersionSavePointId: 'sp-tv-1',
        now: 2000,
      },
    );

    const onSelectVersion = vi.fn();
    const onRestoreSavePoint = vi.fn();

    render(
      <TurnVersionMenu
        turn={versionedTurn}
        savePointIds={new Set(['sp-tv-1'])}
        onSelectVersion={onSelectVersion}
        onRestoreSavePoint={onRestoreSavePoint}
      />,
    );

    const trigger = screen.getByRole('button', { name: /Turn 1 versions/i });
    expect(trigger.textContent).toContain('v2/2');
    fireEvent.click(trigger);

    expect(screen.getByText('Turn 01 Versions')).toBeTruthy();

    const restoreBtn = screen.getByRole('button', {
      name: /Restore full save point/i,
    });
    fireEvent.click(restoreBtn);
    expect(onRestoreSavePoint).toHaveBeenCalledTimes(1);
    expect(onRestoreSavePoint.mock.calls[0][0]).toBe('sp-tv-1');

    // Re-open and select v1 directly
    fireEvent.click(trigger);
    const radios = screen.getAllByRole('menuitemradio');
    // Newest first: index 0 is v2 (active), index 1 is v1
    fireEvent.click(radios[1]);
    expect(onSelectVersion).toHaveBeenCalledTimes(1);
    expect(onSelectVersion.mock.calls[0][0]).toBe(versionedTurn.versions![0].id);
  });
});
