import React, { useEffect, useState } from 'react';
import { Check, Copy, GitMerge, Loader2, RefreshCw, X } from 'lucide-react';
import { useModalScrollLock } from '../hooks/useModalScrollLock';
import type { StoryProject } from '../types/story';
import { getSessionToken } from '../utils/sessionToken';

interface GitManifestStorySummary {
  id: string;
  slug: string;
  title: string;
  storyFileHash: string;
  chapters: Array<{ id: string; filename: string; hash: string }>;
  turns: Array<{ id: string; filename: string; hash: string }>;
}

interface GitManifestSummary {
  headCommitHash: string;
  rootTreeHash: string;
  siteCloneUrl: string;
  stories: GitManifestStorySummary[];
}

interface GitMergeModalProps {
  isOpen: boolean;
  onClose: () => void;
  project: StoryProject;
}

export const GitMergeModal: React.FC<GitMergeModalProps> = ({ isOpen, onClose, project }) => {
  const [activeTab, setActiveTab] = useState<'status' | 'tree' | 'rebase'>('status');
  const [manifest, setManifest] = useState<GitManifestSummary | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedCmd, setCopiedCmd] = useState<string | null>(null);

  useModalScrollLock(isOpen);

  const loadManifest = async () => {
    setLoading(true);
    setError(null);
    try {
      const token = getSessionToken();
      const res = await fetch('/api/git/manifest', {
        headers: token ? { Authorization: `Bearer ${token}` } : undefined,
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to load Git repository manifest.');
      }
      setManifest(data as GitManifestSummary);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!isOpen) return;
    void loadManifest();
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const matchedStory = manifest?.stories.find(
    (s) => s.id === project.id || s.title === project.title,
  );
  const storySlug = matchedStory?.slug || project.id.replace(/^proj-/, '');
  const rebaseCmd = `git fetch origin && git pull --rebase origin main && ./snape.sh sync "Reconcile ${storySlug}"`;

  const copyCommand = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedCmd(key);
      setTimeout(() => setCopiedCmd(null), 2000);
    } catch {
      // Clipboard API unavailable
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
        aria-labelledby="git-merge-heading"
        className="w-full max-w-2xl rounded-2xl bg-white dark:bg-[#111827] border border-neutral-200 dark:border-[#263042] p-6 text-[#111827] dark:text-[#F1F5F9] shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-neutral-200 dark:border-[#263042] pb-4">
          <div className="flex items-center gap-3">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-amber-50 dark:bg-amber-950/50 text-amber-600 dark:text-amber-400">
              <GitMerge className="w-4 h-4" />
            </span>
            <div>
              <h3 id="git-merge-heading" className="text-lg font-semibold">
                Git Sync &amp; Merge Inspector
              </h3>
              <p className="text-xs text-[#6B7280] dark:text-[#94A3B8]">
                Content-addressed tree status and conflict resolution for {storySlug}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => void loadManifest()}
              aria-label="Refresh repository manifest"
              className="rounded-lg p-1.5 text-[#6B7280] dark:text-[#94A3B8] hover:bg-neutral-100 dark:hover:bg-[#1E293B] cursor-pointer"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Git merge inspector"
              className="rounded-lg p-1.5 text-[#6B7280] dark:text-[#94A3B8] hover:bg-neutral-100 dark:hover:bg-[#1E293B] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="flex gap-2 border-b border-neutral-200 dark:border-[#263042] py-3">
          {(
            [
              { id: 'status', label: 'HEAD & Story State' },
              { id: 'tree', label: `Objects (${matchedStory ? matchedStory.turns.length : project.turns.length} Turns)` },
              { id: 'rebase', label: 'Rebase & Conflict Sync' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                activeTab === tab.id
                  ? 'bg-[#1D4ED8] text-white'
                  : 'text-[#6B7280] dark:text-[#94A3B8] hover:bg-neutral-100 dark:hover:bg-[#1E293B]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="my-6 space-y-4 min-h-[210px]">
          {loading && !manifest ? (
            <div className="py-12 flex items-center justify-center gap-2 text-sm text-[#6B7280] dark:text-[#94A3B8]">
              <Loader2 className="w-4 h-4 animate-spin" />
              Loading live Git tree manifest...
            </div>
          ) : error ? (
            <div className="rounded-xl bg-[#FEF2F2] dark:bg-[#450A0A]/45 border border-[#FECACA] dark:border-[#7F1D1D]/70 p-4 text-xs text-[#B91C1C] dark:text-[#FCA5A5]">
              {error}
            </div>
          ) : (
            <>
              {activeTab === 'status' && (
                <div className="space-y-3">
                  <div className="rounded-xl bg-neutral-50 dark:bg-[#0F172A] border border-neutral-200 dark:border-[#263042] p-4 font-mono text-xs space-y-2">
                    <p className="text-[#15803D] dark:text-[#4ADE80]">
                      HEAD commit: {manifest?.headCommitHash || 'unavailable'}
                    </p>
                    <p className="text-[#4B5563] dark:text-[#CBD5E1]">
                      Root tree:   {manifest?.rootTreeHash || 'unavailable'}
                    </p>
                    <p className="text-[#4B5563] dark:text-[#CBD5E1]">
                      Story blob:  {matchedStory?.storyFileHash || 'local unsynced draft'}
                    </p>
                    <p className="text-[#6B7280] dark:text-[#94A3B8]">
                      Remote path: stories/{storySlug}/ ({project.chapters?.length ?? 0} chapters, {project.turns.length} turns)
                    </p>
                  </div>
                  <p className="text-xs text-[#6B7280] dark:text-[#94A3B8]">
                    All manuscript revisions pushed through Git update Turn versions non-destructively via SHA-1 blob hashes.
                  </p>
                </div>
              )}

              {activeTab === 'tree' && (
                <div className="max-h-60 overflow-y-auto space-y-1.5 font-mono text-xs">
                  {matchedStory ? (
                    <>
                      {matchedStory.chapters.map((ch) => (
                        <div
                          key={ch.id}
                          className="rounded-lg bg-neutral-50 dark:bg-[#0F172A] border border-neutral-200 dark:border-[#263042] px-3 py-2 flex items-center justify-between gap-2"
                        >
                          <span className="truncate">chapters/{ch.filename}</span>
                          <span className="text-[#6B7280] dark:text-[#94A3B8] shrink-0">
                            /{ch.hash.slice(0, 12)}
                          </span>
                        </div>
                      ))}
                      {matchedStory.turns.map((turn) => (
                        <div
                          key={turn.id}
                          className="rounded-lg bg-neutral-50 dark:bg-[#0F172A] border border-neutral-200 dark:border-[#263042] px-3 py-2 flex items-center justify-between gap-2"
                        >
                          <span className="truncate">turns/{turn.filename}</span>
                          <span className="text-[#6B7280] dark:text-[#94A3B8] shrink-0">
                            /{turn.hash.slice(0, 12)}
                          </span>
                        </div>
                      ))}
                    </>
                  ) : (
                    <p className="text-sm text-[#6B7280] dark:text-[#94A3B8] py-8 text-center">
                      No remote Git tree found yet for this story. Sync to publish initial objects.
                    </p>
                  )}
                </div>
              )}

              {activeTab === 'rebase' && (
                <div className="space-y-3">
                  <p className="text-xs text-[#4B5563] dark:text-[#94A3B8] leading-relaxed">
                    When collaborating across local Git clones and cloud edits, rebase before pushing so Turn frontmatter IDs stay aligned cleanly:
                  </p>
                  <div className="relative rounded-xl bg-neutral-50 dark:bg-[#0F172A] border border-neutral-200 dark:border-[#263042] p-3.5 font-mono text-xs overflow-x-auto">
                    <code>{rebaseCmd}</code>
                  </div>
                  <button
                    type="button"
                    onClick={() => void copyCommand('rebase', rebaseCmd)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] px-3.5 py-2 text-xs font-medium text-white transition-colors cursor-pointer"
                  >
                    {copiedCmd === 'rebase' ? (
                      <Check className="w-3.5 h-3.5" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                    {copiedCmd === 'rebase' ? 'Copied command' : 'Copy Rebase & Sync Command'}
                  </button>
                </div>
              )}
            </>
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
