import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DictaquillButton } from '../../src/components/DictaquillButton';
import {
  acquireRecordingAudioFocus,
  isRecordingAudioFocusActive,
  registerManagedAudioElement,
} from '../../src/utils/audioFocus';

const originalMediaDevices = navigator.mediaDevices;
const originalMediaRecorder = globalThis.MediaRecorder;
const originalAudioSession = (navigator as unknown as { audioSession?: { type: string } })
  .audioSession;

function makeMockAudio(paused: boolean, src = 'blob:http://localhost/test-audio') {
  const audio = document.createElement('audio');
  Object.defineProperty(audio, 'src', { value: src, writable: true, configurable: true });
  let isPaused = paused;
  Object.defineProperty(audio, 'paused', {
    get: () => isPaused,
    configurable: true,
  });
  Object.defineProperty(audio, 'ended', { value: false, configurable: true });
  const pause = vi.fn(() => {
    isPaused = true;
  });
  const play = vi.fn(() => {
    isPaused = false;
    return Promise.resolve();
  });
  audio.pause = pause;
  audio.play = play;
  return { audio, pause, play };
}

class MockMediaRecorder {
  static isTypeSupported = vi.fn(() => false);
  state: 'inactive' | 'recording' = 'inactive';
  mimeType = 'audio/webm';
  ondataavailable: ((ev: { data: Blob }) => void) | null = null;
  onstop: (() => void | Promise<void>) | null = null;

  constructor(_stream: MediaStream) {}

  start() {
    this.state = 'recording';
  }

  stop() {
    this.state = 'inactive';
    if (this.onstop) {
      void this.onstop();
    }
  }
}

afterEach(() => {
  Object.defineProperty(navigator, 'mediaDevices', {
    value: originalMediaDevices,
    configurable: true,
  });
  Object.defineProperty(globalThis, 'MediaRecorder', {
    value: originalMediaRecorder,
    configurable: true,
  });
  Object.defineProperty(navigator, 'audioSession', {
    value: originalAudioSession,
    configurable: true,
  });
});

describe('audioFocus & Dictaquill recording audio muting', () => {
  it('pauses registered and DOM audio while active, sets audioSession play-and-record, and restores on release', () => {
    const audioSession = { type: 'playback' };
    Object.defineProperty(navigator, 'audioSession', {
      value: audioSession,
      configurable: true,
    });

    const managedPlaying = makeMockAudio(false);
    const managedAlreadyPaused = makeMockAudio(true);
    const domPlaying = makeMockAudio(false);
    document.body.appendChild(domPlaying.audio);

    const unregister1 = registerManagedAudioElement(managedPlaying.audio);
    const unregister2 = registerManagedAudioElement(managedAlreadyPaused.audio);

    const releaseA = acquireRecordingAudioFocus();
    const releaseB = acquireRecordingAudioFocus();

    expect(isRecordingAudioFocusActive()).toBe(true);
    expect(audioSession.type).toBe('play-and-record');
    expect(managedPlaying.pause).toHaveBeenCalledTimes(1);
    expect(domPlaying.pause).toHaveBeenCalledTimes(1);
    expect(managedAlreadyPaused.pause).not.toHaveBeenCalled();

    // Releasing only one ref keeps audio paused until all holders release
    releaseA();
    expect(isRecordingAudioFocusActive()).toBe(true);
    expect(audioSession.type).toBe('play-and-record');
    expect(managedPlaying.play).not.toHaveBeenCalled();

    // Idempotent duplicate release must not decrement count early
    releaseA();
    expect(isRecordingAudioFocusActive()).toBe(true);

    releaseB();
    expect(isRecordingAudioFocusActive()).toBe(false);
    expect(audioSession.type).toBe('playback');
    expect(managedPlaying.play).toHaveBeenCalledTimes(1);
    expect(domPlaying.play).toHaveBeenCalledTimes(1);
    expect(managedAlreadyPaused.play).not.toHaveBeenCalled();

    unregister1();
    unregister2();
    domPlaying.audio.remove();
  });

  it('requests voice-communication mic constraints and pauses/restores narration around Dictaquill recording', async () => {
    const audioSession = { type: 'auto' };
    Object.defineProperty(navigator, 'audioSession', {
      value: audioSession,
      configurable: true,
    });

    const trackStop = vi.fn();
    const getUserMedia = vi.fn().mockResolvedValue({
      getTracks: () => [{ stop: trackStop }],
    });
    Object.defineProperty(navigator, 'mediaDevices', {
      value: { getUserMedia },
      configurable: true,
    });
    Object.defineProperty(globalThis, 'MediaRecorder', {
      value: MockMediaRecorder,
      configurable: true,
    });

    const narration = makeMockAudio(false);
    const unregister = registerManagedAudioElement(narration.audio);

    render(<DictaquillButton onTranscribe={vi.fn()} />);
    fireEvent.click(
      screen.getByRole('button', { name: 'Start Dictaquill speech-to-text recording' }),
    );

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Cancel recording' })).toBeInTheDocument();
    });

    expect(getUserMedia).toHaveBeenCalledWith({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    });
    expect(narration.pause).toHaveBeenCalledTimes(1);
    expect(audioSession.type).toBe('play-and-record');

    fireEvent.click(screen.getByRole('button', { name: 'Cancel recording' }));

    await waitFor(() => {
      expect(
        screen.getByRole('button', { name: 'Start Dictaquill speech-to-text recording' }),
      ).toBeInTheDocument();
    });

    expect(trackStop).toHaveBeenCalledTimes(1);
    expect(audioSession.type).toBe('auto');
    expect(narration.play).toHaveBeenCalledTimes(1);

    unregister();
  });

  it('falls back to plain audio constraint when OverconstrainedError occurs and releases focus on denial', async () => {
    const getUserMedia = vi
      .fn()
      .mockRejectedValueOnce(Object.assign(new Error('bad constraints'), { name: 'OverconstrainedError' }))
      .mockRejectedValueOnce(new Error('denied'));

    Object.defineProperty(navigator, 'mediaDevices', {
      value: { getUserMedia },
      configurable: true,
    });
    Object.defineProperty(globalThis, 'MediaRecorder', {
      value: MockMediaRecorder,
      configurable: true,
    });

    render(<DictaquillButton onTranscribe={vi.fn()} />);
    fireEvent.click(
      screen.getByRole('button', { name: 'Start Dictaquill speech-to-text recording' }),
    );

    await waitFor(() => {
      expect(getUserMedia).toHaveBeenCalledTimes(2);
    });
    expect(getUserMedia).toHaveBeenLastCalledWith({ audio: true });
    expect(isRecordingAudioFocusActive()).toBe(false);
  });
});
