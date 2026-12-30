import React, { useEffect, useState } from 'react';
import { BarChart3, Check, X } from 'lucide-react';
import { useModalScrollLock } from '../hooks/useModalScrollLock';
import type { StoryProject, StoryTurn } from '../types/story';

interface StoryPollsModalProps {
  isOpen: boolean;
  onClose: () => void;
  project: StoryProject;
  activeTurn: StoryTurn | null;
  onVoteChoice: (choiceId: string) => void;
}

export const StoryPollsModal: React.FC<StoryPollsModalProps> = ({
  isOpen,
  onClose,
  project,
  activeTurn,
  onVoteChoice,
}) => {
  const [votesByTurn, setVotesByTurn] = useState<Record<string, Record<string, number>>>({});
  const [votedByTurn, setVotedByTurn] = useState<Record<string, string | null>>({});

  useModalScrollLock(isOpen);

  useEffect(() => {
    if (!isOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const turnKey = activeTurn?.id || 'default';
  const choices = activeTurn?.choices || [];
  const turnVotes = votesByTurn[turnKey] || {};
  const userVotedId = votedByTurn[turnKey] ?? null;
  const totalVotes = choices.reduce((sum, choice) => sum + (turnVotes[choice.id] || 0), 0);

  const handleVote = (choiceId: string) => {
    const previousChoice = votedByTurn[turnKey];
    setVotedByTurn((prev) => ({ ...prev, [turnKey]: choiceId }));
    setVotesByTurn((prev) => {
      const current = { ...(prev[turnKey] || {}) };
      if (previousChoice && current[previousChoice]) {
        current[previousChoice] = Math.max(0, current[previousChoice] - 1);
      }
      current[choiceId] = (current[choiceId] || 0) + 1;
      return { ...prev, [turnKey]: current };
    });
    onVoteChoice(choiceId);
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
        aria-labelledby="story-polls-heading"
        className="w-full max-w-xl rounded-2xl bg-white dark:bg-[#111827] border border-neutral-200 dark:border-[#263042] p-6 text-[#111827] dark:text-[#F1F5F9] shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-neutral-200 dark:border-[#263042] pb-4">
          <div className="flex items-center gap-3">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-purple-50 dark:bg-purple-950/50 text-purple-600 dark:text-purple-400">
              <BarChart3 className="w-4 h-4" />
            </span>
            <div>
              <h3 id="story-polls-heading" className="text-lg font-semibold">
                Reader Voting Poll
              </h3>
              <p className="text-xs text-[#6B7280] dark:text-[#94A3B8]">
                Vote on active scene branching forks for &ldquo;{project.title}&rdquo;
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close reader polls"
            className="rounded-lg p-1.5 text-[#6B7280] dark:text-[#94A3B8] hover:bg-neutral-100 dark:hover:bg-[#1E293B] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="my-6 space-y-4">
          <div className="rounded-xl bg-neutral-50 dark:bg-[#0F172A] border border-neutral-200 dark:border-[#263042] p-4">
            <p className="text-xs font-semibold uppercase tracking-wider text-purple-600 dark:text-purple-400 mb-1">
              Active Scene Fork
            </p>
            <h4 className="text-sm font-medium mb-1">
              {activeTurn?.sceneTitle || 'Current Turning Point'}
            </h4>
            <p className="text-xs text-[#6B7280] dark:text-[#94A3B8]">
              Select your preferred narrative direction below ({totalVotes} {totalVotes === 1 ? 'vote' : 'votes'} cast).
            </p>
          </div>

          {choices.length === 0 ? (
            <div className="rounded-xl border border-neutral-200 dark:border-[#263042] p-6 text-center text-sm text-[#6B7280] dark:text-[#94A3B8]">
              The active turn does not have branching choices yet. Advance or generate forks to open a poll.
            </div>
          ) : (
            <div className="space-y-3">
              {choices.map((choice) => {
                const count = turnVotes[choice.id] || 0;
                const pct = totalVotes > 0 ? Math.round((count / totalVotes) * 100) : 0;
                const isSelected = userVotedId === choice.id;

                return (
                  <button
                    key={choice.id}
                    type="button"
                    onClick={() => handleVote(choice.id)}
                    className={`w-full text-left relative overflow-hidden rounded-xl border p-4 cursor-pointer transition-colors ${
                      isSelected
                        ? 'border-purple-500 bg-purple-50/60 dark:bg-purple-950/30'
                        : 'border-neutral-200 dark:border-[#263042] bg-white dark:bg-[#0F172A] hover:border-purple-300 dark:hover:border-purple-700'
                    }`}
                  >
                    <div
                      className="absolute inset-y-0 left-0 bg-purple-500/10 dark:bg-purple-500/20 transition-all duration-300"
                      style={{ width: `${pct}%` }}
                    />
                    <div className="relative z-10 flex items-center justify-between gap-2 mb-1">
                      <span className="text-sm font-medium">{choice.label}</span>
                      <span className="text-xs font-semibold text-purple-700 dark:text-purple-300 shrink-0">
                        {pct}% ({count})
                      </span>
                    </div>
                    <p className="relative z-10 text-xs text-[#6B7280] dark:text-[#94A3B8]">
                      {choice.intent}
                    </p>
                  </button>
                );
              })}
            </div>
          )}

          {userVotedId && (
            <div className="flex items-center justify-center gap-1.5 rounded-xl bg-[#ECFDF5] dark:bg-[#064E3B]/40 border border-[#A7F3D0] dark:border-[#047857] p-3 text-xs text-[#047857] dark:text-[#6EE7B7]">
              <Check className="w-3.5 h-3.5" />
              Vote recorded for the active turn poll.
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
