type AudioSessionType =
  | 'auto'
  | 'playback'
  | 'transient'
  | 'transient-solo'
  | 'ambient'
  | 'play-and-record';

interface NavigatorWithAudioSession extends Navigator {
  audioSession?: {
    type: AudioSessionType;
  };
}

const managedMediaElements = new Set<HTMLMediaElement>();
const pausedMediaElements = new Set<HTMLMediaElement>();

let activeFocusCount = 0;
let previousAudioSessionType: AudioSessionType | null = null;
let pausedSpeechSynthesis = false;

function getAudioSession(): NavigatorWithAudioSession['audioSession'] | undefined {
  if (typeof navigator === 'undefined') return undefined;
  return (navigator as NavigatorWithAudioSession).audioSession;
}

export function registerManagedAudioElement(element: HTMLMediaElement): () => void {
  managedMediaElements.add(element);
  return () => {
    managedMediaElements.delete(element);
    pausedMediaElements.delete(element);
  };
}

export function isRecordingAudioFocusActive(): boolean {
  return activeFocusCount > 0;
}

function collectPlayingElements(): HTMLMediaElement[] {
  const candidates = new Set<HTMLMediaElement>(managedMediaElements);
  if (typeof document !== 'undefined') {
    document.querySelectorAll('audio, video').forEach((node) => {
      if (node instanceof HTMLMediaElement) {
        candidates.add(node);
      }
    });
  }
  const playing: HTMLMediaElement[] = [];
  for (const el of candidates) {
    if (!el.paused && !el.ended) {
      playing.push(el);
    }
  }
  return playing;
}

/**
 * Mutes/pauses all in-app audio and hints to the OS (via Audio Session API
 * where supported) that the device is capturing voice so background audio can
 * pause or duck. Returns an idempotent release function that restores state.
 */
export function acquireRecordingAudioFocus(): () => void {
  activeFocusCount += 1;

  if (activeFocusCount === 1) {
    const audioSession = getAudioSession();
    if (audioSession) {
      try {
        previousAudioSessionType = audioSession.type;
        audioSession.type = 'play-and-record';
      } catch {
        previousAudioSessionType = null;
      }
    }

    for (const el of collectPlayingElements()) {
      try {
        el.pause();
        pausedMediaElements.add(el);
      } catch {
        // Ignore media pause failures
      }
    }

    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        if (window.speechSynthesis.speaking && !window.speechSynthesis.paused) {
          window.speechSynthesis.pause();
          pausedSpeechSynthesis = true;
        }
      } catch {
        pausedSpeechSynthesis = false;
      }
    }
  }

  let released = false;
  return () => {
    if (released) return;
    released = true;
    activeFocusCount = Math.max(0, activeFocusCount - 1);

    if (activeFocusCount === 0) {
      const audioSession = getAudioSession();
      if (audioSession && previousAudioSessionType !== null) {
        try {
          audioSession.type = previousAudioSessionType;
        } catch {
          // Ignore restore errors
        }
      }
      previousAudioSessionType = null;

      if (pausedSpeechSynthesis && typeof window !== 'undefined' && 'speechSynthesis' in window) {
        try {
          window.speechSynthesis.resume();
        } catch {
          // Ignore resume errors
        }
      }
      pausedSpeechSynthesis = false;

      const toResume = Array.from(pausedMediaElements);
      pausedMediaElements.clear();
      for (const el of toResume) {
        if (el.paused && !el.ended && el.src) {
          try {
            const result = el.play();
            if (result && typeof result.catch === 'function') {
              result.catch(() => {});
            }
          } catch {
            // Ignore autoplay restriction or detached media errors
          }
        }
      }
    }
  };
}
