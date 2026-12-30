import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  Copy,
  Download,
  Loader2,
  RotateCcw,
  Terminal,
  X,
} from 'lucide-react';
import { useModalScrollLock } from '../hooks/useModalScrollLock';

type SnapePlatform = 'unix' | 'windows';

interface SnapeTargetConfig {
  id: SnapePlatform;
  label: string;
  filename: string;
  endpoint: string;
  lineEnding: 'LF' | 'CRLF';
  hint: string;
}

const SNAPE_TARGETS: Record<SnapePlatform, SnapeTargetConfig> = {
  unix: {
    id: 'unix',
    label: 'snape.sh (Linux/macOS)',
    filename: 'snape.sh',
    endpoint: '/snape.sh',
    lineEnding: 'LF',
    hint: 'Save anywhere on your PATH and run: chmod +x snape.sh',
  },
  windows: {
    id: 'windows',
    label: 'snape.cmd (Windows)',
    filename: 'snape.cmd',
    endpoint: '/snape.cmd',
    lineEnding: 'CRLF',
    hint: 'Works directly in Windows Terminal, CMD, or PowerShell 5.1+',
  },
};

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  return `${kb.toFixed(kb >= 10 ? 0 : 1)} KB`;
}

interface SnapeCliModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const SnapeCliModal: React.FC<SnapeCliModalProps> = ({ isOpen, onClose }) => {
  const [platform, setPlatform] = useState<SnapePlatform>('unix');
  const [originals, setOriginals] = useState<Partial<Record<SnapePlatform, string>>>({});
  const [drafts, setDrafts] = useState<Partial<Record<SnapePlatform, string>>>({});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [downloaded, setDownloaded] = useState(false);

  const gutterRef = useRef<HTMLDivElement | null>(null);
  const copyTimerRef = useRef<number | null>(null);
  const downloadTimerRef = useRef<number | null>(null);

  const target = SNAPE_TARGETS[platform];
  const originalContent = originals[platform];
  const content = drafts[platform] ?? originalContent ?? '';
  const isLoaded = originalContent !== undefined;
  const isModified = isLoaded && content !== originalContent;

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      if (downloadTimerRef.current !== null) window.clearTimeout(downloadTimerRef.current);
    };
  }, []);

  useModalScrollLock(isOpen);

  const fetchScript = useCallback(async (targetPlatform: SnapePlatform, signal?: AbortSignal) => {
    const cfg = SNAPE_TARGETS[targetPlatform];
    setLoading(true);
    setError(null);
    try {
      const response = await fetch(cfg.endpoint, {
        method: 'GET',
        cache: 'no-store',
        signal,
      });
      if (!response.ok) {
        throw new Error(`Could not load ${cfg.filename} (HTTP ${response.status}).`);
      }
      const text = await response.text();
      if (signal?.aborted) return;
      setOriginals((prev) => ({ ...prev, [targetPlatform]: text }));
      setDrafts((prev) => ({
        ...prev,
        [targetPlatform]: prev[targetPlatform] ?? text,
      }));
    } catch (err) {
      if (signal?.aborted) return;
      setError(
        err instanceof Error ? err.message : `Failed to fetch ${cfg.filename}.`,
      );
    } finally {
      if (!signal?.aborted) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    if (originals[platform] !== undefined) {
      setError(null);
      setLoading(false);
      return;
    }
    const controller = new AbortController();
    void fetchScript(platform, controller.signal);
    return () => controller.abort();
  }, [isOpen, platform, originals, fetchScript]);

  useEffect(() => {
    if (gutterRef.current) {
      gutterRef.current.scrollTop = 0;
    }
  }, [platform, isOpen]);

  const { lineCount, byteSize, lineNumbersText } = useMemo(() => {
    if (!content) {
      return { lineCount: 0, byteSize: 0, lineNumbersText: '1' };
    }
    const lines = content.split(/\r?\n/);
    const count = lines.length;
    const numbers = Array.from({ length: count }, (_, idx) => String(idx + 1)).join('\n');
    const bytes = new TextEncoder().encode(content).length;
    return { lineCount: count, byteSize: bytes, lineNumbersText: numbers };
  }, [content]);

  const handleCopy = async () => {
    if (!content) return;
    try {
      await navigator.clipboard.writeText(content);
      setCopied(true);
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setError('Clipboard access is unavailable. You can select the script in the editor and copy it manually.');
    }
  };

  const handleDownload = () => {
    if (!content) return;
    const normalized =
      target.lineEnding === 'CRLF'
        ? content.replace(/\r?\n/g, '\r\n')
        : content.replace(/\r\n/g, '\n');
    const blob = new Blob([normalized], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = target.filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);

    setDownloaded(true);
    if (downloadTimerRef.current !== null) window.clearTimeout(downloadTimerRef.current);
    downloadTimerRef.current = window.setTimeout(() => setDownloaded(false), 1800);
  };

  const handleReset = () => {
    if (originalContent === undefined) return;
    setDrafts((prev) => ({ ...prev, [platform]: originalContent }));
  };

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 dark:bg-black/70 p-4 sm:p-6 overflow-hidden overscroll-contain"
      role="dialog"
      aria-modal="true"
      aria-labelledby="snape-cli-heading"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-4xl bg-white dark:bg-[#111827] border border-neutral-200 dark:border-[#263042] rounded-xl shadow-xl overflow-hidden max-h-[90vh] flex flex-col">
        {/* Header */}
        <div className="px-6 py-4 border-b border-neutral-200 dark:border-[#263042] flex items-start justify-between gap-4 shrink-0">
          <div className="flex items-start gap-3">
            <Terminal className="w-5 h-5 text-[#1D4ED8] dark:text-[#60A5FA] shrink-0 mt-1" />
            <div>
              <p className="text-xs text-[#6B7280] dark:text-[#94A3B8]">
                Polyglot command-line client for cloning, syncing, and managing stories via Git
              </p>
              <h2
                id="snape-cli-heading"
                className="font-editorial text-xl sm:text-2xl font-semibold text-[#111827] dark:text-[#F1F5F9] mt-0.5"
              >
                Snape CLI
              </h2>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Snape CLI modal"
            className="p-1.5 text-[#6B7280] dark:text-[#94A3B8] hover:text-[#111827] dark:hover:text-[#F8FAFC] hover:bg-neutral-100 dark:hover:bg-[#263042] rounded-lg transition-colors shrink-0 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Platform Switcher & Editor Toolbar */}
        <div className="px-6 py-2.5 border-b border-neutral-200 dark:border-[#263042] bg-neutral-50/70 dark:bg-[#0F172A] flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div
            role="tablist"
            aria-label="Script platform"
            className="inline-flex items-center rounded-lg border border-neutral-200 dark:border-[#263042] bg-white dark:bg-[#111827] p-0.5"
          >
            {(['unix', 'windows'] as const).map((id) => {
              const cfg = SNAPE_TARGETS[id];
              const active = platform === id;
              return (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => {
                    setPlatform(id);
                    setCopied(false);
                    setDownloaded(false);
                  }}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                    active
                      ? 'bg-[#1D4ED8] text-white'
                      : 'text-[#4B5563] dark:text-[#CBD5E1] hover:text-[#111827] dark:hover:text-[#F8FAFC]'
                  }`}
                >
                  {cfg.label}
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-3 text-xs text-[#6B7280] dark:text-[#94A3B8]">
            {isLoaded && (
              <span className="font-mono tabular-nums">
                {target.filename} · {target.lineEnding} · {lineCount} lines · {formatBytes(byteSize)}
              </span>
            )}
            {isModified && (
              <button
                type="button"
                onClick={handleReset}
                className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-[#4B5563] dark:text-[#CBD5E1] hover:text-[#111827] dark:hover:text-[#F8FAFC] border border-neutral-300 dark:border-[#334155] bg-white dark:bg-[#111827] hover:bg-neutral-50 dark:hover:bg-[#1E293B] rounded-md transition-colors cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Reset
              </button>
            )}
          </div>
        </div>

        {/* Code Editor Body */}
        <div className="flex-1 min-h-0 flex flex-col bg-[#0B1120] relative overflow-hidden">
          {loading && !isLoaded ? (
            <div className="flex-1 min-h-[340px] flex flex-col items-center justify-center gap-2 text-sm text-[#94A3B8]">
              <Loader2 className="w-5 h-5 animate-spin text-[#60A5FA]" />
              <span>Loading {target.filename}…</span>
            </div>
          ) : error && !isLoaded ? (
            <div className="flex-1 min-h-[340px] flex flex-col items-center justify-center gap-3 p-6 text-center">
              <AlertCircle className="w-6 h-6 text-rose-400" />
              <p className="text-sm text-rose-200 max-w-md">{error}</p>
              <button
                type="button"
                onClick={() => void fetchScript(platform)}
                className="px-3.5 py-1.5 text-xs font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg transition-colors cursor-pointer"
              >
                Retry
              </button>
            </div>
          ) : (
            <>
              {error && (
                <div className="px-4 py-2 bg-rose-950/60 border-b border-rose-800/60 text-xs text-rose-200 flex items-center justify-between gap-3 shrink-0">
                  <span>{error}</span>
                  <button
                    type="button"
                    onClick={() => setError(null)}
                    className="text-rose-300 hover:text-white cursor-pointer"
                    aria-label="Dismiss message"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
              <div className="flex flex-1 min-h-[340px] h-[52vh] overflow-hidden font-mono text-[13px] leading-6">
                <div
                  ref={gutterRef}
                  aria-hidden="true"
                  className="select-none overflow-hidden py-4 pl-4 pr-3 text-right text-[#475569] bg-[#080D1A] border-r border-[#1E293B] whitespace-pre shrink-0 tabular-nums"
                >
                  {lineNumbersText}
                </div>
                <textarea
                  aria-label="Snape CLI script editor"
                  value={content}
                  onChange={(e) =>
                    setDrafts((prev) => ({ ...prev, [platform]: e.target.value }))
                  }
                  onScroll={(e) => {
                    if (gutterRef.current) {
                      gutterRef.current.scrollTop = e.currentTarget.scrollTop;
                    }
                  }}
                  spellCheck={false}
                  autoCapitalize="off"
                  autoCorrect="off"
                  wrap="off"
                  className="flex-1 w-full h-full resize-none bg-[#0B1120] text-[#E2E8F0] p-4 outline-none overflow-auto whitespace-pre selection:bg-[#1D4ED8]/50 font-mono text-[13px] leading-6 focus:ring-0"
                />
              </div>
            </>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-3.5 border-t border-neutral-200 dark:border-[#263042] flex flex-wrap items-center justify-between gap-3 shrink-0 bg-neutral-50/60 dark:bg-[#0F172A]">
          <span className="text-xs text-[#6B7280] dark:text-[#94A3B8]">
            {target.hint}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void handleCopy()}
              disabled={!content}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#111827] dark:text-[#F1F5F9] bg-white dark:bg-[#111827] border border-neutral-300 dark:border-[#334155] hover:bg-neutral-50 dark:hover:bg-[#1E293B] disabled:opacity-50 disabled:cursor-not-allowed rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {copied ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                  Copied
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" />
                  Copy
                </>
              )}
            </button>
            <button
              type="button"
              onClick={handleDownload}
              disabled={!content}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-50 disabled:cursor-not-allowed rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {downloaded ? (
                <>
                  <Check className="w-3.5 h-3.5" />
                  Downloaded
                </>
              ) : (
                <>
                  <Download className="w-3.5 h-3.5" />
                  Download {target.filename}
                </>
              )}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-1.5 text-xs font-medium text-[#111827] dark:text-[#F1F5F9] bg-white dark:bg-[#111827] border border-neutral-300 dark:border-[#334155] hover:bg-neutral-50 dark:hover:bg-[#1E293B] rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Close
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
