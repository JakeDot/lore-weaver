import React, { useCallback, useEffect, useState } from 'react';
import {
  Check,
  Copy,
  ExternalLink,
  FileCode2,
  FolderGit2,
  GitBranch,
  Image as ImageIcon,
  Loader2,
  RefreshCw,
  Tag,
  Terminal,
  X,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useModalScrollLock } from '../hooks/useModalScrollLock';
import { apiRequest } from '../utils/api';

interface GitStoryEntry {
  storyId: string;
  publicId?: string;
  slug: string;
  title: string;
  isPrivate: boolean;
  treeHash: string;
  markdownHash: string;
  chapters: Array<{
    id: string;
    chapterNumber: number;
    title: string;
    filename: string;
    hash: string;
  }>;
  turns: Array<{
    id: string;
    turnNumber: number;
    title: string;
    filename: string;
    hash: string;
  }>;
  assets: Array<{
    filename: string;
    hash: string;
    size: number;
  }>;
}

interface GitManifestResponse {
  repoKey: string;
  baseUrl: string;
  cloneUrl: string;
  personalCloneUrl: string;
  headCommitHash: string;
  rootTreeHash: string;
  readmeHash: string;
  stories: GitStoryEntry[];
  files: Array<{ path: string; hash: string; size: number }>;
  refs: Array<{ refName: string; hash: string; updatedAtMs: number }>;
  recentCommits: Array<{
    hash: string;
    author: string;
    message: string;
    tree: string;
    parents: string[];
  }>;
}

interface GitServerModalProps {
  isOpen: boolean;
  activeStoryId?: string;
  onClose: () => void;
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export const GitServerModal: React.FC<GitServerModalProps> = ({
  isOpen,
  activeStoryId,
  onClose,
}) => {
  const { user } = useAuth();
  const [scope, setScope] = useState<'site' | 'my'>('site');
  const [manifest, setManifest] = useState<GitManifestResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [expandedStorySlug, setExpandedStorySlug] = useState<string | null>(null);

  useModalScrollLock(isOpen);

  const loadManifest = useCallback(
    async (targetScope: 'site' | 'my') => {
      setLoading(true);
      setError(null);
      try {
        const data = await apiRequest<GitManifestResponse>(
          'GET',
          `/api/git/manifest?scope=${targetScope}`,
        );
        setManifest(data);
        const matched = data.stories.find(
          (s) => s.storyId === activeStoryId || s.publicId === activeStoryId,
        );
        if (matched) {
          setExpandedStorySlug(matched.slug);
        } else if (data.stories[0]) {
          setExpandedStorySlug(data.stories[0].slug);
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to load Git archive.');
      } finally {
        setLoading(false);
      }
    },
    [activeStoryId],
  );

  useEffect(() => {
    if (!isOpen) return;
    const effectiveScope = scope === 'my' && !user ? 'site' : scope;
    if (effectiveScope !== scope) setScope(effectiveScope);
    void loadManifest(effectiveScope);
  }, [isOpen, scope, user, loadManifest]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const copyText = (key: string, text: string) => {
    navigator.clipboard?.writeText(text).catch(() => {});
    setCopiedKey(key);
    setTimeout(() => {
      setCopiedKey((prev) => (prev === key ? null : prev));
    }, 1800);
  };

  const baseUrl =
    manifest?.baseUrl || (typeof window !== 'undefined' ? window.location.origin : '');
  const cloneCmd = manifest
    ? `git clone ${manifest.cloneUrl}`
    : `git clone ${baseUrl}/site.git`;

  const tags = (manifest?.refs ?? []).filter((r) => r.refName.startsWith('refs/tags/'));

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 dark:bg-black/70 p-4 sm:p-6 overflow-hidden overscroll-contain"
      role="dialog"
      aria-modal="true"
      aria-labelledby="git-server-modal-title"
    >
      <div className="w-full max-w-3xl bg-white dark:bg-[#111827] border border-neutral-200 dark:border-[#263042] rounded-xl shadow-xl overflow-hidden max-h-[90vh] flex flex-col">
        {/* Header */}
        <div className="px-6 py-4 border-b border-neutral-200 dark:border-[#263042] flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <GitBranch className="w-5 h-5 text-[#1D4ED8] dark:text-[#60A5FA] shrink-0" />
            <div className="min-w-0">
              <h2
                id="git-server-modal-title"
                className="font-editorial text-xl font-semibold text-[#111827] dark:text-[#F1F5F9] truncate"
              >
                Git Server &amp; Content-Addressed Hashes
              </h2>
              <p className="text-xs text-[#6B7280] dark:text-[#94A3B8]">
                Manage Markdown stories, chapters, turns, and binary files from the console or open any object at <code className="font-mono">/&lt;git-hash&gt;</code>.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Git server dialog"
            className="p-2 text-[#6B7280] dark:text-[#94A3B8] hover:text-[#111827] dark:hover:text-[#F8FAFC] hover:bg-neutral-100 dark:hover:bg-[#263042] rounded-lg"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-6 space-y-5 overflow-y-auto overscroll-contain flex-1 min-h-0">
          {/* Repo Scope Selector & Refresh */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="inline-flex rounded-lg border border-neutral-200 dark:border-[#334155] p-0.5 bg-neutral-50 dark:bg-[#0F172A]">
              <button
                type="button"
                onClick={() => setScope('site')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                  scope === 'site'
                    ? 'bg-white dark:bg-[#1E293B] text-[#111827] dark:text-[#F1F5F9] shadow-xs'
                    : 'text-[#6B7280] dark:text-[#94A3B8] hover:text-[#111827] dark:hover:text-[#F1F5F9]'
                }`}
              >
                Public Archive (site.git)
              </button>
              <button
                type="button"
                disabled={!user}
                onClick={() => setScope('my')}
                title={user ? 'Clone & push your private and public manuscripts' : 'Sign in to access your personal repository'}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                  scope === 'my'
                    ? 'bg-white dark:bg-[#1E293B] text-[#111827] dark:text-[#F1F5F9] shadow-xs'
                    : 'text-[#6B7280] dark:text-[#94A3B8] hover:text-[#111827] dark:hover:text-[#F1F5F9]'
                } disabled:opacity-40 disabled:cursor-not-allowed`}
              >
                My Manuscripts (my.git)
              </button>
            </div>

            <button
              type="button"
              disabled={loading}
              onClick={() => void loadManifest(scope)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#374151] dark:text-[#CBD5E1] bg-white dark:bg-[#161E2E] border border-neutral-300 dark:border-[#334155] hover:bg-neutral-50 dark:hover:bg-[#1F2937] rounded-lg transition-colors cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              Sync &amp; Refresh
            </button>
          </div>

          {/* Console Clone Command */}
          <div className="p-4 rounded-xl bg-neutral-50 dark:bg-[#0F172A] border border-neutral-200 dark:border-[#263042] space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-[#111827] dark:text-[#F1F5F9]">
                <Terminal className="w-4 h-4 text-[#1D4ED8] dark:text-[#60A5FA]" />
                Console Git Commands
              </div>
              <button
                type="button"
                onClick={() => copyText('clone', cloneCmd)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-[#1D4ED8] dark:text-[#60A5FA] bg-white dark:bg-[#111827] border border-neutral-200 dark:border-[#334155] rounded-md hover:bg-neutral-50 dark:hover:bg-[#1E293B] cursor-pointer"
              >
                {copiedKey === 'clone' ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-[#15803D]" />
                    Copied
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    Copy Clone Command
                  </>
                )}
              </button>
            </div>
            <pre className="text-xs font-mono text-[#111827] dark:text-[#E2E8F0] bg-white dark:bg-[#111827] border border-neutral-200 dark:border-[#263042] rounded-lg p-3 overflow-x-auto leading-relaxed">
{`${cloneCmd}
# Edit Markdown turns/chapters or add binary files in files/ or stories/<slug>/assets/
git add . && git commit -m "Update manuscript" && git push`}
            </pre>
            <p className="text-[11px] text-[#6B7280] dark:text-[#94A3B8]">
              Use your Lore Weaver account email and password when <code className="font-mono">git push</code> or <code className="font-mono">my.git</code> asks for credentials.
            </p>
          </div>

          {/* Polyglot Snape CLI Panel */}
          <div className="p-4 rounded-xl bg-neutral-50 dark:bg-[#0F172A] border border-neutral-200 dark:border-[#263042] space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-[#111827] dark:text-[#F1F5F9]">
                <Terminal className="w-4 h-4 text-[#1D4ED8] dark:text-[#60A5FA]" />
                Snape CLI (<code className="font-mono">snape</code>) — Linux Bash &amp; Windows Terminal
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() =>
                    copyText(
                      'snape-linux',
                      `curl -fsSL ${baseUrl}/snape -o snape && chmod +x snape`,
                    )
                  }
                  className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-[#1D4ED8] dark:text-[#60A5FA] bg-white dark:bg-[#111827] border border-neutral-200 dark:border-[#334155] rounded-md hover:bg-neutral-50 dark:hover:bg-[#1E293B] cursor-pointer"
                >
                  {copiedKey === 'snape-linux' ? (
                    <Check className="w-3 h-3 text-[#15803D]" />
                  ) : (
                    <Copy className="w-3 h-3" />
                  )}
                  Linux / macOS
                </button>
                <button
                  type="button"
                  onClick={() =>
                    copyText(
                      'snape-win',
                      `irm ${baseUrl}/snape.cmd -OutFile snape.cmd`,
                    )
                  }
                  className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-[#1D4ED8] dark:text-[#60A5FA] bg-white dark:bg-[#111827] border border-neutral-200 dark:border-[#334155] rounded-md hover:bg-neutral-50 dark:hover:bg-[#1E293B] cursor-pointer"
                >
                  {copiedKey === 'snape-win' ? (
                    <Check className="w-3 h-3 text-[#15803D]" />
                  ) : (
                    <Copy className="w-3 h-3" />
                  )}
                  Windows Terminal
                </button>
              </div>
            </div>
            <pre className="text-xs font-mono text-[#111827] dark:text-[#E2E8F0] bg-white dark:bg-[#111827] border border-neutral-200 dark:border-[#263042] rounded-lg p-3 overflow-x-auto leading-relaxed">
{`# Already bundled inside every clone as ./snape and .\\snape.cmd — or download directly:
# Linux/macOS: curl -fsSL ${baseUrl}/snape -o snape && chmod +x snape
# Windows:     irm ${baseUrl}/snape.cmd -OutFile snape.cmd

snape ls                                          # List stories & binary files with hashes
snape tree <story-slug>                           # Show Story -> Chapter -> Turn hierarchy
snape new story <slug> "Story Title"              # Create a Story sub-object
snape new chapter <slug> 1 "Chapter One"          # Create a Chapter sub-object
snape new turn <slug> 2 "The Reveal" --chapter 1  # Add a Turn inside Chapter 1
snape gen markdown "Rain over the spire" --out a.md   # Offline Markov text/markdown/html gen
snape gen icon "crimson cauldron" --out icon.png      # Procedural PNG/SVG icon & art gen
snape gen turn <slug> 3 "Storm" --illustrate          # Auto-draft Turn + PNG artwork
snape attach <slug> ./art.png --turn 2            # Attach binary file & get /<git-hash>
snape savepoint <slug> draft-v1 && snape sync     # Tag Save Point & push to server`}
            </pre>
          </div>

          {error && (
            <div className="p-3.5 rounded-lg bg-[#FEF2F2] dark:bg-[#450A0A]/45 border border-[#FECACA] dark:border-[#7F1D1D]/70 text-xs text-[#B91C1C] dark:text-[#FCA5A5]">
              {error}
            </div>
          )}

          {loading && !manifest ? (
            <div className="py-10 flex items-center justify-center gap-2 text-sm text-[#6B7280] dark:text-[#94A3B8]">
              <Loader2 className="w-4 h-4 animate-spin" />
              Building content-addressed Git tree...
            </div>
          ) : manifest ? (
            <>
              {/* Top-Level Content-Addressed Hashes */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                {[
                  { label: 'HEAD Commit', hash: manifest.headCommitHash },
                  { label: 'Root Tree', hash: manifest.rootTreeHash },
                  { label: 'README.md', hash: manifest.readmeHash },
                ].map((item) => (
                  <div
                    key={item.label}
                    className="p-3 rounded-lg border border-neutral-200 dark:border-[#263042] bg-white dark:bg-[#161E2E] flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="text-[11px] font-medium text-[#6B7280] dark:text-[#94A3B8]">
                        {item.label}
                      </div>
                      <a
                        href={`/${item.hash}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-xs font-mono text-[#1D4ED8] dark:text-[#60A5FA] hover:underline truncate block"
                      >
                        /{item.hash.slice(0, 12)}…
                      </a>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => copyText(item.hash, `${baseUrl}/${item.hash}`)}
                        title={`Copy ${baseUrl}/${item.hash}`}
                        className="p-1.5 text-[#6B7280] dark:text-[#94A3B8] hover:text-[#111827] dark:hover:text-[#F8FAFC] rounded hover:bg-neutral-100 dark:hover:bg-[#1E293B] cursor-pointer"
                      >
                        {copiedKey === item.hash ? (
                          <Check className="w-3.5 h-3.5 text-[#15803D]" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                      </button>
                      <a
                        href={`/${item.hash}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        title={`Open /${item.hash} in browser`}
                        className="p-1.5 text-[#6B7280] dark:text-[#94A3B8] hover:text-[#1D4ED8] dark:hover:text-[#60A5FA] rounded hover:bg-neutral-100 dark:hover:bg-[#1E293B]"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                    </div>
                  </div>
                ))}
              </div>

              {/* Stories & Markdown / Binary Hash Index */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-[#6B7280] dark:text-[#94A3B8]">
                    Stories, Chapters, Turns &amp; Assets ({manifest.stories.length})
                  </h3>
                </div>

                {manifest.stories.map((story) => {
                  const isExpanded = expandedStorySlug === story.slug;
                  return (
                    <div
                      key={story.slug}
                      className="border border-neutral-200 dark:border-[#263042] rounded-xl overflow-hidden bg-white dark:bg-[#161E2E]"
                    >
                      <div className="px-4 py-3 flex flex-wrap items-center justify-between gap-2 bg-neutral-50/70 dark:bg-[#0F172A]/60">
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedStorySlug(isExpanded ? null : story.slug)
                          }
                          className="flex items-center gap-2 text-left min-w-0 cursor-pointer"
                        >
                          <FolderGit2 className="w-4 h-4 text-[#1D4ED8] dark:text-[#60A5FA] shrink-0" />
                          <span className="text-sm font-semibold text-[#111827] dark:text-[#F1F5F9] truncate">
                            {story.title}
                          </span>
                          <span className="text-[11px] font-mono text-[#6B7280] dark:text-[#94A3B8]">
                            ({story.turns.length} turns · {story.chapters.length} ch · {story.assets.length} files)
                          </span>
                        </button>

                        <div className="flex items-center gap-2">
                          <a
                            href={`/${story.markdownHash}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-mono text-[#1D4ED8] dark:text-[#60A5FA] bg-[#EFF6FF] dark:bg-[#172554]/50 rounded hover:underline"
                          >
                            STORY.md · {story.markdownHash.slice(0, 8)}
                            <ExternalLink className="w-3 h-3" />
                          </a>
                          <button
                            type="button"
                            onClick={() =>
                              copyText(
                                story.markdownHash,
                                `${baseUrl}/${story.markdownHash}`,
                              )
                            }
                            className="p-1 text-[#6B7280] hover:text-[#111827] dark:hover:text-[#F8FAFC] cursor-pointer"
                            title="Copy story hash URL"
                          >
                            {copiedKey === story.markdownHash ? (
                              <Check className="w-3.5 h-3.5 text-[#15803D]" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" />
                            )}
                          </button>
                        </div>
                      </div>

                      {isExpanded && (
                        <div className="p-4 space-y-3 border-t border-neutral-100 dark:border-[#1E293B]">
                          {story.chapters.length > 0 && (
                            <div className="space-y-1">
                              <div className="text-[11px] font-semibold text-[#6B7280] dark:text-[#94A3B8]">
                                Chapters (Markdown)
                              </div>
                              {story.chapters.map((ch) => (
                                <div
                                  key={ch.id}
                                  className="flex items-center justify-between gap-2 text-xs py-1"
                                >
                                  <span className="inline-flex items-center gap-1.5 text-[#374151] dark:text-[#E2E8F0] truncate">
                                    <FileCode2 className="w-3.5 h-3.5 text-[#6B7280] shrink-0" />
                                    Chapter {String(ch.chapterNumber).padStart(2, '0')} — {ch.title}
                                  </span>
                                  <div className="flex items-center gap-1.5 shrink-0">
                                    <a
                                      href={`/${ch.hash}`}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="font-mono text-[11px] text-[#1D4ED8] dark:text-[#60A5FA] hover:underline"
                                    >
                                      /{ch.hash.slice(0, 10)}
                                    </a>
                                    <button
                                      type="button"
                                      onClick={() => copyText(ch.hash, `${baseUrl}/${ch.hash}`)}
                                      className="p-0.5 text-[#6B7280] hover:text-[#111827] dark:hover:text-[#F8FAFC] cursor-pointer"
                                      title="Copy chapter hash URL"
                                    >
                                      {copiedKey === ch.hash ? (
                                        <Check className="w-3 h-3 text-[#15803D]" />
                                      ) : (
                                        <Copy className="w-3 h-3" />
                                      )}
                                    </button>
                                  </div>
                                </div>
                              ))}
                            </div>
                          )}

                          <div className="space-y-1">
                            <div className="text-[11px] font-semibold text-[#6B7280] dark:text-[#94A3B8]">
                              Turns (Markdown)
                            </div>
                            {story.turns.map((turn) => (
                              <div
                                key={turn.id}
                                className="flex items-center justify-between gap-2 text-xs py-1"
                              >
                                <span className="inline-flex items-center gap-1.5 text-[#374151] dark:text-[#E2E8F0] truncate">
                                  <FileCode2 className="w-3.5 h-3.5 text-[#6B7280] shrink-0" />
                                  Turn {String(turn.turnNumber).padStart(2, '0')} — {turn.title}
                                </span>
                                <div className="flex items-center gap-1.5 shrink-0">
                                  <a
                                    href={`/${turn.hash}`}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="font-mono text-[11px] text-[#1D4ED8] dark:text-[#60A5FA] hover:underline"
                                  >
                                    /{turn.hash.slice(0, 10)}
                                  </a>
                                  <button
                                    type="button"
                                    onClick={() => copyText(turn.hash, `${baseUrl}/${turn.hash}`)}
                                    className="p-0.5 text-[#6B7280] hover:text-[#111827] dark:hover:text-[#F8FAFC] cursor-pointer"
                                    title="Copy turn hash URL"
                                  >
                                    {copiedKey === turn.hash ? (
                                      <Check className="w-3 h-3 text-[#15803D]" />
                                    ) : (
                                      <Copy className="w-3 h-3" />
                                    )}
                                  </button>
                                </div>
                              </div>
                            ))}
                          </div>

                          {story.assets.length > 0 && (
                            <div className="space-y-1">
                              <div className="text-[11px] font-semibold text-[#6B7280] dark:text-[#94A3B8]">
                                Binary Assets
                              </div>
                              {story.assets.map((asset) => (
                                <div
                                  key={asset.hash + asset.filename}
                                  className="flex items-center justify-between gap-2 text-xs py-1"
                                >
                                  <span className="inline-flex items-center gap-1.5 text-[#374151] dark:text-[#E2E8F0] truncate">
                                    <ImageIcon className="w-3.5 h-3.5 text-[#6B7280] shrink-0" />
                                    {asset.filename}
                                    <span className="text-[11px] text-[#9CA3AF]">
                                      ({formatBytes(asset.size)})
                                    </span>
                                  </span>
                                  <a
                                    href={`/${asset.hash}`}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="font-mono text-[11px] text-[#1D4ED8] dark:text-[#60A5FA] hover:underline shrink-0"
                                  >
                                    /{asset.hash.slice(0, 10)}
                                  </a>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* Standalone Files & Tags */}
              {manifest.files.length > 0 && (
                <div className="space-y-1.5">
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-[#6B7280] dark:text-[#94A3B8]">
                    Standalone Binary Files ({manifest.files.length})
                  </h3>
                  <div className="border border-neutral-200 dark:border-[#263042] rounded-xl divide-y divide-neutral-100 dark:divide-[#1E293B]">
                    {manifest.files.map((f) => (
                      <div
                        key={f.path}
                        className="px-4 py-2 flex items-center justify-between gap-2 text-xs"
                      >
                        <span className="font-mono text-[#374151] dark:text-[#E2E8F0] truncate">
                          {f.path}{' '}
                          <span className="text-[#9CA3AF]">({formatBytes(f.size)})</span>
                        </span>
                        <a
                          href={`/${f.hash}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="font-mono text-[#1D4ED8] dark:text-[#60A5FA] hover:underline shrink-0"
                        >
                          /{f.hash.slice(0, 12)}
                        </a>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {tags.length > 0 && (
                <div className="space-y-1.5">
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-[#6B7280] dark:text-[#94A3B8]">
                    Save Point Tags ({tags.length})
                  </h3>
                  <div className="flex flex-wrap gap-1.5">
                    {tags.map((t) => (
                      <a
                        key={t.refName}
                        href={`/${t.hash}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-mono bg-neutral-100 dark:bg-[#1E293B] text-[#374151] dark:text-[#CBD5E1] rounded-md hover:text-[#1D4ED8] dark:hover:text-[#60A5FA]"
                      >
                        <Tag className="w-3 h-3" />
                        {t.refName.replace(/^refs\/tags\//, '')}
                      </a>
                    ))}
                  </div>
                </div>
              )}
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
};
