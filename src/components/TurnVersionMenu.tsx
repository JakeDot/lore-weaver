import React, { useEffect, useRef, useState } from 'react';
import { Bookmark, Check, ChevronDown, History, RotateCcw } from 'lucide-react';
import { StoryTurn, StoryTurnVersion } from '../types/story';
import {
  formatTurnVersionSourceLabel,
  getTurnVersionMeta,
} from '../utils/turnVersioning';

interface TurnVersionMenuProps {
  turn: StoryTurn;
  savePointIds?: Set<string>;
  onSelectVersion: (versionId: string, version: StoryTurnVersion) => void;
  onRestoreSavePoint?: (savePointId: string, version: StoryTurnVersion) => void;
  onOpenSavePoints?: () => void;
}

function formatVersionTimestamp(ts: number): string {
  try {
    return new Date(ts).toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

export const TurnVersionMenu: React.FC<TurnVersionMenuProps> = ({
  turn,
  savePointIds,
  onSelectVersion,
  onRestoreSavePoint,
  onOpenSavePoints,
}) => {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const meta = getTurnVersionMeta(turn);

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(e.target as Node)
      ) {
        setOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  if (meta.totalVersions <= 1) {
    return null;
  }

  // Show newest versions first so the latest correction is at the top, original at bottom
  const orderedVersions = [...meta.versions].reverse();

  return (
    <div ref={containerRef} className="relative inline-block">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Turn ${turn.turnNumber} versions: version ${meta.activeVersionNumber} of ${meta.totalVersions}`}
        title={
          meta.isViewingOlderVersion
            ? `Viewing older version v${meta.activeVersionNumber} of ${meta.totalVersions} — click to switch versions`
            : `Version v${meta.activeVersionNumber} of ${meta.totalVersions} — click to view older versions`
        }
        className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium border rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
          meta.isViewingOlderVersion
            ? 'text-[#B45309] dark:text-[#FCD34D] bg-[#FFFBEB] dark:bg-[#451A03]/55 border-[#FDE68A] dark:border-[#B45309]/80 hover:bg-[#FEF3C7] dark:hover:bg-[#78350F]/55'
            : 'text-[#1D4ED8] dark:text-[#93C5FD] bg-[#EFF6FF] dark:bg-[#172554]/50 border-[#BFDBFE] dark:border-[#1E40AF]/70 hover:bg-[#DBEAFE] dark:hover:bg-[#1E3A8A]/60'
        }`}
      >
        <History className="w-3.5 h-3.5" />
        <span className="font-mono tabular-nums">
          v{meta.activeVersionNumber}/{meta.totalVersions}
        </span>
        {meta.isViewingOlderVersion && (
          <span className="hidden sm:inline text-[11px] font-normal opacity-90">
            · Older
          </span>
        )}
        <ChevronDown
          className={`w-3.5 h-3.5 transition-transform ${open ? 'rotate-180' : ''}`}
        />
      </button>

      {open && (
        <div
          role="menu"
          aria-label={`Versions for Turn ${String(turn.turnNumber).padStart(2, '0')}`}
          className="absolute right-0 mt-1.5 w-80 max-w-[calc(100vw-2rem)] z-40 bg-white dark:bg-[#111827] border border-neutral-200 dark:border-[#334155] rounded-xl shadow-lg overflow-hidden"
        >
          <div className="px-3.5 py-2.5 border-b border-neutral-100 dark:border-[#1E293B] bg-neutral-50/80 dark:bg-[#0F172A]/70 flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-[#111827] dark:text-[#F1F5F9]">
              Turn {String(turn.turnNumber).padStart(2, '0')} Versions
            </span>
            <span className="text-[11px] font-mono tabular-nums text-[#6B7280] dark:text-[#94A3B8]">
              {meta.totalVersions} saved
            </span>
          </div>

          <div className="max-h-72 overflow-y-auto divide-y divide-neutral-100 dark:divide-[#1E293B]">
            {orderedVersions.map((version, idx) => {
              const isActive = meta.activeVersion?.id === version.id;
              const isLatest = idx === 0;
              const sourceLabel = formatTurnVersionSourceLabel(version.source);
              const firstLine = version.prose?.[0]?.trim() ?? '';
              const previewText =
                version.summary && version.summary !== 'Original turn'
                  ? version.summary
                  : firstLine
                    ? firstLine.slice(0, 96) + (firstLine.length > 96 ? '…' : '')
                    : version.sceneTitle;
              const hasLinkedSavePoint = Boolean(
                version.savePointId &&
                  onRestoreSavePoint &&
                  (!savePointIds || savePointIds.has(version.savePointId)),
              );

              return (
                <div
                  key={version.id}
                  className={`transition-colors ${
                    isActive
                      ? 'bg-[#EFF6FF]/75 dark:bg-[#172554]/45'
                      : 'hover:bg-neutral-50 dark:hover:bg-[#1E293B]/70'
                  }`}
                >
                  <button
                    type="button"
                    role="menuitemradio"
                    aria-checked={isActive}
                    onClick={() => {
                      setOpen(false);
                      if (!isActive) {
                        onSelectVersion(version.id, version);
                      }
                    }}
                    className="w-full text-left px-3.5 py-2.5 cursor-pointer flex items-start gap-2.5"
                  >
                    <span
                      className={`mt-0.5 w-4 h-4 rounded-full flex items-center justify-center shrink-0 ${
                        isActive
                          ? 'bg-[#1D4ED8] dark:bg-[#3B82F6] text-white'
                          : 'border border-neutral-300 dark:border-[#475569]'
                      }`}
                    >
                      {isActive && <Check className="w-2.5 h-2.5" />}
                    </span>

                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-xs font-mono font-semibold text-[#111827] dark:text-[#F1F5F9]">
                          v{version.versionNumber}
                        </span>
                        <span
                          className={`text-[10px] font-medium px-1.5 py-0.5 rounded ${
                            version.source === 'ai_rewrite'
                              ? 'bg-[#EFF6FF] dark:bg-[#1E3A8A]/60 text-[#1D4ED8] dark:text-[#93C5FD]'
                              : version.source === 'correction' ||
                                  version.source === 'manual_edit'
                                ? 'bg-[#FFFBEB] dark:bg-[#78350F]/50 text-[#B45309] dark:text-[#FCD34D]'
                                : 'bg-neutral-100 dark:bg-[#1E293B] text-[#4B5563] dark:text-[#CBD5E1]'
                          }`}
                        >
                          {sourceLabel}
                        </span>
                        {isLatest && (
                          <span className="text-[10px] font-medium text-[#15803D] dark:text-[#4ADE80]">
                            Latest
                          </span>
                        )}
                        {isActive && (
                          <span className="text-[10px] font-medium text-[#1D4ED8] dark:text-[#60A5FA]">
                            Active
                          </span>
                        )}
                      </div>

                      <p className="mt-0.5 text-xs font-medium text-[#374151] dark:text-[#E2E8F0] truncate">
                        {version.sceneTitle || `Turn ${turn.turnNumber}`}
                      </p>
                      {previewText && (
                        <p className="mt-0.5 text-[11px] text-[#6B7280] dark:text-[#94A3B8] line-clamp-2">
                          {previewText}
                        </p>
                      )}
                      <p className="mt-1 text-[10px] text-[#9CA3AF] dark:text-[#64748B]">
                        {formatVersionTimestamp(version.createdAt)}
                      </p>
                    </div>
                  </button>

                  {hasLinkedSavePoint && version.savePointId && (
                    <div className="px-3.5 pb-2 pl-10 flex items-center">
                      <button
                        type="button"
                        onClick={() => {
                          setOpen(false);
                          onRestoreSavePoint?.(version.savePointId!, version);
                        }}
                        className="inline-flex items-center gap-1 text-[11px] font-medium text-[#1D4ED8] dark:text-[#60A5FA] hover:underline cursor-pointer"
                        title="Restore the full story snapshot (including Characters & Cross-Index) saved at this version"
                      >
                        <RotateCcw className="w-3 h-3" />
                        Restore full save point
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {onOpenSavePoints && (
            <div className="px-3.5 py-2 border-t border-neutral-100 dark:border-[#1E293B] bg-neutral-50/70 dark:bg-[#0F172A]/70">
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  onOpenSavePoints();
                }}
                className="w-full inline-flex items-center justify-center gap-1.5 text-xs font-medium text-[#1D4ED8] dark:text-[#60A5FA] hover:underline cursor-pointer"
              >
                <Bookmark className="w-3.5 h-3.5" />
                Manage in Save Points &amp; Versions
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
