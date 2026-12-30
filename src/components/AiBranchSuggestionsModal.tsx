import React, { useState } from 'react';
import { Loader2, Sparkles, X } from 'lucide-react';
import { useModalScrollLock } from '../hooks/useModalScrollLock';
import type { ModelConfig, StoryProject, StoryTurn } from '../types/story';

interface AiBranchSuggestionsModalProps {
  isOpen: boolean;
  onClose: () => void;
  project: StoryProject;
  activeTurn: StoryTurn | null;
  modelConfig?: ModelConfig;
  onApplySuggestion: (prose: string, choiceLabel: string) => void;
}

export const AiBranchSuggestionsModal: React.FC<AiBranchSuggestionsModalProps> = ({
  isOpen,
  onClose,
  project,
  activeTurn,
  modelConfig,
  onApplySuggestion,
}) => {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [suggestions, setSuggestions] = useState<
    Array<{ label: string; intent: string; proseSuggestion: string }>
  >([]);

  useModalScrollLock(isOpen);

  if (!isOpen) return null;

  const handleGenerate = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/ai/continue', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          snapshot: {
            title: project.title,
            universe: project.universe,
            setting: project.setting,
            tone: project.tone,
            premise: project.premise,
            protagonistId: project.protagonistId,
            turns: project.turns,
            characters: project.characters,
            crossIndex: project.crossIndex,
            chapters: project.chapters,
          },
          targetTurnId: activeTurn?.id,
          modelConfig,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to generate branch continuations.');
      }
      setSuggestions(data.suggestions || []);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 dark:bg-black/70 p-4 backdrop-blur-xs"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="ai-branch-suggestions-title"
        className="w-full max-w-2xl rounded-2xl bg-white dark:bg-[#111827] border border-neutral-200 dark:border-[#263042] p-6 text-[#111827] dark:text-[#F1F5F9] shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-neutral-200 dark:border-[#263042] pb-4">
          <div className="flex items-center gap-3">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-50 dark:bg-indigo-950/50 text-indigo-600 dark:text-indigo-400">
              <Sparkles className="w-4 h-4" />
            </span>
            <div>
              <h3 id="ai-branch-suggestions-title" className="text-lg font-semibold">
                AI Branch Continuation Suggestions
              </h3>
              <p className="text-xs text-[#6B7280] dark:text-[#94A3B8]">
                Style-matched narrative directions generated from your active manuscript
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close suggestions"
            className="rounded-lg p-1.5 text-[#6B7280] dark:text-[#94A3B8] hover:bg-neutral-100 dark:hover:bg-[#1E293B] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="my-6 space-y-4">
          {suggestions.length === 0 && !loading && (
            <div className="text-center py-8">
              <p className="text-sm text-[#4B5563] dark:text-[#94A3B8] mb-4">
                Analyze the active scene and draft three distinct narrative forks matching your story tone.
              </p>
              <button
                type="button"
                onClick={handleGenerate}
                className="rounded-xl bg-[#1D4ED8] hover:bg-[#1E40AF] px-5 py-2.5 text-sm font-medium text-white transition-colors cursor-pointer"
              >
                Generate Style-Matched Forks
              </button>
            </div>
          )}

          {loading && (
            <div className="py-12 text-center">
              <Loader2 className="inline-block h-7 w-7 animate-spin text-[#1D4ED8] dark:text-[#60A5FA]" />
              <p className="mt-3 text-sm text-[#6B7280] dark:text-[#94A3B8]">
                Synthesizing narrative continuation branches...
              </p>
            </div>
          )}

          {error && (
            <div className="rounded-xl bg-[#FEF2F2] dark:bg-[#450A0A]/45 border border-[#FECACA] dark:border-[#7F1D1D]/70 p-4 text-sm text-[#B91C1C] dark:text-[#FCA5A5]">
              {error}
            </div>
          )}

          {suggestions.length > 0 && !loading && (
            <div className="space-y-3">
              {suggestions.map((s, idx) => (
                <div
                  key={idx}
                  className="rounded-xl border border-neutral-200 dark:border-[#263042] bg-neutral-50 dark:bg-[#0F172A] p-4 hover:border-[#1D4ED8]/40 transition-colors"
                >
                  <div className="flex items-center justify-between gap-2 mb-2">
                    <span className="inline-flex items-center rounded-md bg-indigo-50 dark:bg-indigo-950/50 px-2.5 py-1 text-xs font-medium text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800">
                      Fork {idx + 1}: {s.label}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        onApplySuggestion(s.proseSuggestion, s.label);
                        onClose();
                      }}
                      className="rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] px-3 py-1 text-xs font-medium text-white transition-colors cursor-pointer"
                    >
                      Adopt into Story
                    </button>
                  </div>
                  <p className="text-xs text-[#6B7280] dark:text-[#94A3B8] italic mb-2">
                    Intent: {s.intent}
                  </p>
                  <p className="text-sm leading-relaxed font-serif">{s.proseSuggestion}</p>
                </div>
              ))}
              <div className="pt-2 text-center">
                <button
                  type="button"
                  onClick={handleGenerate}
                  className="text-xs text-[#1D4ED8] dark:text-[#60A5FA] hover:underline cursor-pointer"
                >
                  Generate alternative branches
                </button>
              </div>
            </div>
          )}
        </div>

        <div className="flex justify-end border-t border-neutral-200 dark:border-[#263042] pt-4">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl bg-neutral-100 dark:bg-[#1E293B] px-4 py-2 text-sm font-medium text-[#374151] dark:text-[#E2E8F0] hover:bg-neutral-200 dark:hover:bg-[#334155] cursor-pointer"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
};
