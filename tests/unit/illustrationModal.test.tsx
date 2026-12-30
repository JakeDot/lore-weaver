import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { IllustrationModal } from '../../src/components/IllustrationModal';
import type { StoryChapter, StoryProject, StoryTurn } from '../../src/types/story';

const sampleTurn: StoryTurn = {
  id: 'turn-1',
  turnNumber: 1,
  sceneTitle: 'The Midnight Pool',
  location: 'Observatory Terrace',
  inStoryTime: '00:00',
  userAction: null,
  prose: ['Lanterns reflected off the still water beneath the stone arches.'],
  choices: [],
  selectedChoiceId: null,
  activeCharacters: ['Elara'],
  continuityNotes: [],
  continuityWarning: null,
  timestamp: 1000,
};

const sampleChapter: StoryChapter = {
  id: 'ch-1',
  chapterNumber: 1,
  title: 'Echoes After Midnight',
  summary: 'Elara unlocks the closed courtyard.',
  turnIds: ['turn-1'],
  mergedAt: 1000,
};

const sampleProject: StoryProject = {
  id: 'story-ui-1',
  title: 'Nocturne of Iron',
  universe: 'Original Fantasy',
  setting: 'Moonlit Conservatory',
  tone: 'Atmospheric',
  premise: 'A quiet midnight reckoning.',
  protagonistId: 'char-1',
  characters: [],
  crossIndex: [],
  turns: [sampleTurn],
  chapters: [sampleChapter],
  savePoints: [],
  updatedAt: 1000,
};

describe('IllustrationModal streamlined one-click workflow', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('generates a chapter illustration in one click, displays GridFS storage metadata, and saves it', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      headers: new Headers(),
      text: async () =>
        JSON.stringify({
          result: {
            url: '/api/media/507f1f77bcf86cd799439011',
            mediaId: '507f1f77bcf86cd799439011',
            storage: 'gridfs',
            mimeType: 'image/png',
            sizeBytes: 42_000,
            prompt: 'Moonlit conservatory arches over still black water.',
            caption: 'Chapter 01 — Lanterns shimmer across the closed courtyard.',
            artStyle: 'Editorial ink & watercolor plate',
            continuityChecklist: ['Stone arches intact'],
            aspectRatio: '16:9',
            modelUsed: 'gemini-3.1-flash-lite-image',
          },
        }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const onSave = vi.fn();
    const onClose = vi.fn();

    render(
      <IllustrationModal
        project={sampleProject}
        target={{ kind: 'chapter', chapter: sampleChapter, turns: [sampleTurn] }}
        modelConfig={{ model: 'gemini-4-hydrogen', thinkingLevel: 'HIGH' }}
        onClose={onClose}
        onSaveIllustration={onSave}
      />,
    );

    const genBtn = screen.getByRole('button', { name: /Generate Illustration/i });
    fireEvent.click(genBtn);

    await waitFor(() => {
      expect(screen.getByText(/Stored in GridFS/i)).toBeTruthy();
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/story/illustration-generate');
    expect(JSON.parse(String(init.body))).toMatchObject({
      targetKind: 'chapter',
      chapterId: 'ch-1',
      storyId: 'story-ui-1',
      aspectRatio: '16:9',
    });

    const saveBtn = screen.getByRole('button', { name: /Save Illustration/i });
    fireEvent.click(saveBtn);

    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave.mock.calls[0][0]).toMatchObject({
      dataUrl: '/api/media/507f1f77bcf86cd799439011',
      mediaId: '507f1f77bcf86cd799439011',
      storage: 'gridfs',
      source: 'generated',
      caption: 'Chapter 01 — Lanterns shimmer across the closed courtyard.',
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
