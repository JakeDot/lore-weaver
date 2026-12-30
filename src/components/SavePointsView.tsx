import React, { useMemo, useRef, useState } from 'react';
import {
  Bookmark,
  Check,
  CheckCircle2,
  Download,
  FileText,
  History,
  Loader2,
  RotateCcw,
  SlidersHorizontal,
  Trash2,
  Upload,
} from 'lucide-react';
import { SavePoint, StoryProject, StoryTurnVersion } from '../types/story';
import {
  downloadStoryArchiveJson,
  downloadStoryHtml,
} from '../utils/htmlExport';
import { downloadStoryPdf } from '../utils/pdfExport';
import {
  formatTurnVersionSourceLabel,
  getTurnVersionMeta,
} from '../utils/turnVersioning';

interface SavePointsViewProps {
  project: StoryProject;
  onCreateSavePoint: (label: string) => void;
  onRestoreSavePoint: (saveId: string) => void;
  onDeleteSavePoint: (saveId: string) => void;
  onSwitchTurnVersion?: (turnId: string, versionId: string) => void;
  onSwitchTurnVersionAndOpen?: (turnId: string, versionId: string) => void;
  onImportProject: (project: StoryProject) => void;
  onOpenImportStory?: () => void;
  onOpenHtmlExport: () => void;
}

type SavePointFilter = 'all' | 'manual' | 'turn_version';

export const SavePointsView: React.FC<SavePointsViewProps> = ({
  project,
  onCreateSavePoint,
  onRestoreSavePoint,
  onDeleteSavePoint,
  onSwitchTurnVersion,
  onSwitchTurnVersionAndOpen,
  onImportProject,
  onOpenImportStory,
  onOpenHtmlExport,
}) => {
  const [label, setLabel] = useState('');
  const [filter, setFilter] = useState<SavePointFilter>('all');
  const [importError, setImportError] = useState<string | null>(null);
  const [downloadToast, setDownloadToast] = useState<string | null>(null);
  const [isExportingPdf, setIsExportingPdf] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const latestTurn = project.turns[project.turns.length - 1];

  const versionedTurns = useMemo(
    () =>
      project.turns
        .map((turn) => ({ turn, meta: getTurnVersionMeta(turn) }))
        .filter(({ meta }) => meta.totalVersions > 1),
    [project.turns],
  );

  const savePointIdSet = useMemo(
    () => new Set(project.savePoints.map((sp) => sp.id)),
    [project.savePoints],
  );

  const manualCount = useMemo(
    () => project.savePoints.filter((sp) => sp.kind !== 'turn_version').length,
    [project.savePoints],
  );

  const turnVersionSpCount = useMemo(
    () => project.savePoints.filter((sp) => sp.kind === 'turn_version').length,
    [project.savePoints],
  );

  const filteredSavePoints = useMemo(() => {
    if (filter === 'manual') {
      return project.savePoints.filter((sp) => sp.kind !== 'turn_version');
    }
    if (filter === 'turn_version') {
      return project.savePoints.filter((sp) => sp.kind === 'turn_version');
    }
    return project.savePoints;
  }, [project.savePoints, filter]);

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    const finalLabel =
      label.trim() ||
      `Turn ${String(latestTurn?.turnNumber ?? 1).padStart(2, '0')} — ${
        latestTurn?.sceneTitle ?? 'Checkpoint'
      }`;
    onCreateSavePoint(finalLabel);
    setLabel('');
  };

  const handleExport = () => {
    const filename = downloadStoryArchiveJson(project);
    setDownloadToast(`Saved ${filename}`);
    setTimeout(() => setDownloadToast(null), 2600);
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    setImportError(null);
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      let parsed: StoryProject;
      try {
        parsed = JSON.parse(text) as StoryProject;
      } catch {
        throw new Error('Selected file is not a valid JSON story archive.');
      }
      if (!parsed.title || !Array.isArray(parsed.turns) || !Array.isArray(parsed.characters)) {
        throw new Error('Invalid story archive format.');
      }
      onImportProject(parsed);
    } catch (err) {
      setImportError(
        err instanceof Error ? err.message : 'Unable to read story archive file.',
      );
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const renderSavePointBadge = (sp: SavePoint) => {
    if (sp.kind === 'turn_version') {
      return (
        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-medium rounded bg-[#EFF6FF] dark:bg-[#172554]/60 text-[#1D4ED8] dark:text-[#93C5FD]">
          <History className="w-2.5 h-2.5" />
          Turn {sp.versionNumber ? `v${sp.versionNumber}` : 'Version'}
        </span>
      );
    }
    if (sp.kind === 'branch_backup') {
      return (
        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-medium rounded bg-[#FFFBEB] dark:bg-[#78350F]/50 text-[#B45309] dark:text-[#FCD34D]">
          Branch Backup
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-medium rounded bg-neutral-100 dark:bg-[#1E293B] text-[#4B5563] dark:text-[#CBD5E1]">
        Checkpoint
      </span>
    );
  };

  return (
    <div className="max-w-[1040px] mx-auto px-4 sm:px-8 py-8 space-y-8">
      {/* Header */}
      <div className="pb-6 border-b border-neutral-200 dark:border-[#263042]">
        <p className="text-xs text-[#6B7280] dark:text-[#94A3B8]">
          {project.title} <span aria-hidden="true">·</span> {project.universe}
        </p>
        <h1 className="font-editorial text-3xl font-semibold text-[#111827] dark:text-[#F1F5F9] mt-1">
          Save Points &amp; Turn Versions
        </h1>
        <p className="text-sm text-[#4B5563] dark:text-[#CBD5E1] mt-1.5 max-w-2xl">
          Capture full checkpoints of narrative history, character states, and Cross-Index lore—or switch individual Turns between revised versions. Restoring a Save Point preserves all Turn versions.
        </p>
      </div>

      {downloadToast && (
        <div className="px-4 py-2.5 text-sm text-[#15803D] dark:text-[#4ADE80] bg-[#F0FDF4] dark:bg-[#052E16]/45 border border-[#BBF7D0] dark:border-[#14532D]/70 rounded-lg flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{downloadToast}</span>
        </div>
      )}

      {importError && (
        <div className="p-3.5 text-sm text-[#991B1B] dark:text-[#FCA5A5] bg-[#FEF2F2] dark:bg-[#450A0A]/45 border border-[#FECACA] dark:border-[#7F1D1D]/70 rounded-lg">
          {importError}
        </div>
      )}

      {/* Create Save Point Form */}
      <form
        onSubmit={handleSave}
        className="bg-white dark:bg-[#111827] border border-neutral-200 dark:border-[#263042] rounded-xl p-5 flex flex-col sm:flex-row items-stretch sm:items-end gap-4"
      >
        <div className="flex-1">
          <label
            htmlFor="save-point-label"
            className="block text-sm font-medium text-[#111827] dark:text-[#F1F5F9] mb-1.5"
          >
            Create Checkpoint from Current State
          </label>
          <input
            id="save-point-label"
            type="text"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder={`e.g., Before confronting Snape (Turn ${String(
              latestTurn?.turnNumber ?? 1,
            ).padStart(2, '0')})`}
            className="w-full px-3.5 py-2 text-sm border border-neutral-300 dark:border-[#334155] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1D4ED8] dark:focus:ring-[#60A5FA] focus:border-[#1D4ED8] dark:focus:border-[#60A5FA]"
          />
        </div>
        <button
          type="submit"
          className="inline-flex items-center justify-center gap-2 px-5 py-2 text-sm font-medium text-white bg-[#1D4ED8] dark:bg-[#2563EB] hover:bg-[#1E40AF] dark:hover:bg-[#1D4ED8] rounded-lg transition-colors whitespace-nowrap shrink-0"
        >
          <Bookmark className="w-4 h-4" />
          Save Point
        </button>
      </form>

      {/* Versioned Turns Section */}
      {versionedTurns.length > 0 && (
        <section aria-label="Turn version history" className="space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <History className="w-4 h-4 text-[#1D4ED8] dark:text-[#60A5FA]" />
              <h2 className="text-base font-semibold text-[#111827] dark:text-[#F1F5F9]">
                Turn Versions
              </h2>
            </div>
            <span className="text-xs font-mono tabular-nums text-[#6B7280] dark:text-[#94A3B8]">
              {versionedTurns.length}{' '}
              {versionedTurns.length === 1 ? 'turn' : 'turns'} revised
            </span>
          </div>

          <div className="space-y-3">
            {versionedTurns.map(({ turn, meta }) => {
              const orderedVersions = [...meta.versions].reverse();
              return (
                <div
                  key={turn.id}
                  className="bg-white dark:bg-[#111827] border border-neutral-200 dark:border-[#263042] rounded-xl overflow-hidden"
                >
                  <div className="px-5 py-3.5 bg-neutral-50/80 dark:bg-[#0F172A]/70 border-b border-neutral-200 dark:border-[#263042] flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <span className="text-xs font-mono tabular-nums text-[#1D4ED8] dark:text-[#60A5FA] font-medium">
                        Turn {String(turn.turnNumber).padStart(2, '0')}
                      </span>{' '}
                      <span className="text-sm font-semibold text-[#111827] dark:text-[#F1F5F9]">
                        {turn.sceneTitle}
                      </span>
                    </div>
                    <span className="text-xs font-mono tabular-nums text-[#6B7280] dark:text-[#94A3B8]">
                      Active: v{meta.activeVersionNumber} of {meta.totalVersions}
                    </span>
                  </div>

                  <div className="divide-y divide-neutral-100 dark:divide-[#1E293B]">
                    {orderedVersions.map((version: StoryTurnVersion, idx: number) => {
                      const isActive = meta.activeVersion?.id === version.id;
                      const isLatest = idx === 0;
                      const hasSavePoint = Boolean(
                        version.savePointId && savePointIdSet.has(version.savePointId),
                      );
                      return (
                        <div
                          key={version.id}
                          className={`px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                            isActive
                              ? 'bg-[#EFF6FF]/60 dark:bg-[#172554]/35'
                              : 'hover:bg-neutral-50/70 dark:hover:bg-[#1E293B]/60'
                          }`}
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-xs font-mono font-semibold text-[#111827] dark:text-[#F1F5F9]">
                                v{version.versionNumber}
                              </span>
                              <span className="text-[11px] font-medium px-1.5 py-0.5 rounded bg-neutral-100 dark:bg-[#1E293B] text-[#4B5563] dark:text-[#CBD5E1]">
                                {formatTurnVersionSourceLabel(version.source)}
                              </span>
                              {isLatest && (
                                <span className="text-[11px] font-medium text-[#15803D] dark:text-[#4ADE80]">
                                  Latest
                                </span>
                              )}
                              {isActive && (
                                <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#1D4ED8] dark:text-[#60A5FA]">
                                  <Check className="w-3 h-3" />
                                  Active
                                </span>
                              )}
                              <span className="text-[11px] text-[#6B7280] dark:text-[#94A3B8]">
                                {new Date(version.createdAt).toLocaleString()}
                              </span>
                            </div>
                            <p className="text-xs font-medium text-[#374151] dark:text-[#E2E8F0] mt-1 truncate">
                              {version.sceneTitle}
                            </p>
                            {version.summary && (
                              <p className="text-xs text-[#6B7280] dark:text-[#94A3B8] mt-0.5 line-clamp-1">
                                {version.summary}
                              </p>
                            )}
                          </div>

                          <div className="flex flex-wrap items-center gap-2 shrink-0">
                            {onSwitchTurnVersion && !isActive && (
                              <button
                                type="button"
                                onClick={() => {
                                  if (onSwitchTurnVersionAndOpen) {
                                    onSwitchTurnVersionAndOpen(turn.id, version.id);
                                  } else {
                                    onSwitchTurnVersion(turn.id, version.id);
                                  }
                                }}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#111827] dark:text-[#F1F5F9] bg-white dark:bg-[#111827] border border-neutral-300 dark:border-[#334155] hover:bg-neutral-100 dark:hover:bg-[#263042] rounded-lg transition-colors whitespace-nowrap cursor-pointer"
                              >
                                <History className="w-3.5 h-3.5 text-[#1D4ED8] dark:text-[#60A5FA]" />
                                Use v{version.versionNumber}
                              </button>
                            )}
                            {hasSavePoint && version.savePointId && (
                              <button
                                type="button"
                                onClick={() => onRestoreSavePoint(version.savePointId!)}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#1D4ED8] dark:text-[#93C5FD] bg-[#EFF6FF] dark:bg-[#172554]/50 border border-[#BFDBFE] dark:border-[#1E40AF]/70 hover:bg-[#DBEAFE] dark:hover:bg-[#1E3A8A]/60 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
                                title="Restore the entire story (including Characters & Cross-Index) to this Turn version's Save Point"
                              >
                                <RotateCcw className="w-3.5 h-3.5" />
                                Restore Full Story
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Save Points List */}
      <section aria-label="Saved checkpoints">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <div className="flex items-center gap-3">
            <h2 className="text-base font-semibold text-[#111827] dark:text-[#F1F5F9]">
              Saved Checkpoints
            </h2>
            <span className="text-xs font-mono tabular-nums text-[#6B7280] dark:text-[#94A3B8]">
              {filteredSavePoints.length} of {project.savePoints.length}
            </span>
          </div>

          {project.savePoints.length > 0 && (
            <div className="inline-flex items-center rounded-lg border border-neutral-200 dark:border-[#263042] bg-neutral-50 dark:bg-[#0F172A] p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setFilter('all')}
                className={`px-2.5 py-1 rounded-md font-medium transition-colors cursor-pointer ${
                  filter === 'all'
                    ? 'bg-white dark:bg-[#1E293B] text-[#111827] dark:text-[#F1F5F9] shadow-xs'
                    : 'text-[#6B7280] dark:text-[#94A3B8] hover:text-[#111827] dark:hover:text-[#F1F5F9]'
                }`}
              >
                All ({project.savePoints.length})
              </button>
              <button
                type="button"
                onClick={() => setFilter('manual')}
                className={`px-2.5 py-1 rounded-md font-medium transition-colors cursor-pointer ${
                  filter === 'manual'
                    ? 'bg-white dark:bg-[#1E293B] text-[#111827] dark:text-[#F1F5F9] shadow-xs'
                    : 'text-[#6B7280] dark:text-[#94A3B8] hover:text-[#111827] dark:hover:text-[#F1F5F9]'
                }`}
              >
                Checkpoints ({manualCount})
              </button>
              <button
                type="button"
                onClick={() => setFilter('turn_version')}
                className={`px-2.5 py-1 rounded-md font-medium transition-colors cursor-pointer ${
                  filter === 'turn_version'
                    ? 'bg-white dark:bg-[#1E293B] text-[#111827] dark:text-[#F1F5F9] shadow-xs'
                    : 'text-[#6B7280] dark:text-[#94A3B8] hover:text-[#111827] dark:hover:text-[#F1F5F9]'
                }`}
              >
                Turn Versions ({turnVersionSpCount})
              </button>
            </div>
          )}
        </div>

        {filteredSavePoints.length === 0 ? (
          <div className="bg-white dark:bg-[#111827] border border-neutral-200 dark:border-[#263042] rounded-xl p-10 text-center">
            <p className="text-sm font-medium text-[#111827] dark:text-[#F1F5F9]">
              {project.savePoints.length === 0
                ? 'No save points recorded yet'
                : 'No save points match this filter'}
            </p>
            <p className="text-sm text-[#6B7280] dark:text-[#94A3B8] mt-1 max-w-md mx-auto">
              {project.savePoints.length === 0
                ? 'Save a checkpoint before risky branching decisions—or correct a Turn to capture an automatic version snapshot.'
                : 'Switch back to All to inspect all checkpoints and Turn version snapshots.'}
            </p>
          </div>
        ) : (
          <div className="bg-white dark:bg-[#111827] border border-neutral-200 dark:border-[#263042] rounded-xl divide-y divide-neutral-200 dark:divide-[#263042]">
            {filteredSavePoints.map((sp: SavePoint) => (
              <div
                key={sp.id}
                className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 hover:bg-neutral-50/70 dark:hover:bg-[#1E293B]/70 transition-colors"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-[#6B7280] dark:text-[#94A3B8] font-mono tabular-nums">
                    {renderSavePointBadge(sp)}
                    <span>Turn {String(sp.turnNumber).padStart(2, '0')}</span>
                    <span aria-hidden="true">·</span>
                    <span>{new Date(sp.createdAt).toLocaleString()}</span>
                  </div>
                  <h3 className="text-base font-semibold text-[#111827] dark:text-[#F1F5F9] mt-1 truncate">
                    {sp.label}
                  </h3>
                  <p className="text-xs text-[#4B5563] dark:text-[#CBD5E1] mt-1">
                    {sp.sceneTitle} <span aria-hidden="true">·</span>{' '}
                    <span className="font-mono tabular-nums">
                      {sp.snapshot.characters.length} characters
                    </span>{' '}
                    <span aria-hidden="true">·</span>{' '}
                    <span className="font-mono tabular-nums">
                      {sp.snapshot.crossIndex.length} lore entries
                    </span>
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {sp.kind === 'turn_version' &&
                    sp.turnId &&
                    sp.versionId &&
                    onSwitchTurnVersion && (
                      <button
                        type="button"
                        onClick={() => {
                          if (onSwitchTurnVersionAndOpen) {
                            onSwitchTurnVersionAndOpen(sp.turnId!, sp.versionId!);
                          } else {
                            onSwitchTurnVersion(sp.turnId!, sp.versionId!);
                          }
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#1D4ED8] dark:text-[#93C5FD] bg-[#EFF6FF] dark:bg-[#172554]/50 border border-[#BFDBFE] dark:border-[#1E40AF]/70 hover:bg-[#DBEAFE] dark:hover:bg-[#1E3A8A]/60 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
                      >
                        <History className="w-3.5 h-3.5" />
                        Switch Turn Only
                      </button>
                    )}
                  <button
                    type="button"
                    onClick={() => onRestoreSavePoint(sp.id)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium text-[#111827] dark:text-[#F1F5F9] bg-white dark:bg-[#111827] border border-neutral-300 dark:border-[#334155] hover:bg-neutral-100 dark:hover:bg-[#263042] rounded-lg transition-colors whitespace-nowrap cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5 text-[#1D4ED8] dark:text-[#60A5FA]" />
                    Restore
                  </button>
                  <button
                    type="button"
                    onClick={() => onDeleteSavePoint(sp.id)}
                    aria-label={`Delete save point ${sp.label}`}
                    className="p-2 text-[#6B7280] dark:text-[#94A3B8] hover:text-[#DC2626] dark:hover:text-[#FCA5A5] hover:bg-neutral-100 dark:hover:bg-[#263042] rounded-lg transition-colors cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Bottom Archive & Download Bar */}
      <footer
        aria-label="Archive and Manuscript Downloads"
        className="pt-6 border-t border-neutral-200 dark:border-[#263042] flex flex-col sm:flex-row sm:items-center justify-between gap-4"
      >
        <div className="flex flex-wrap items-center gap-2.5">
          {onOpenImportStory && (
            <button
              type="button"
              onClick={onOpenImportStory}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-[#111827] dark:text-[#F1F5F9] bg-white dark:bg-[#111827] border border-neutral-300 dark:border-[#334155] hover:bg-neutral-50 dark:hover:bg-[#1E293B] rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Upload className="w-4 h-4 text-[#1D4ED8] dark:text-[#60A5FA]" />
              Import URL / Doc
            </button>
          )}
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-[#111827] dark:text-[#F1F5F9] bg-white dark:bg-[#111827] border border-neutral-300 dark:border-[#334155] hover:bg-neutral-50 dark:hover:bg-[#1E293B] rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <Upload className="w-4 h-4 text-[#4B5563] dark:text-[#CBD5E1]" />
            Import JSON
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept="application/json,.json"
            onChange={handleFileChange}
            className="hidden"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2.5 min-w-0 max-w-full">
          <button
            type="button"
            disabled={isExportingPdf}
            onClick={async () => {
              setIsExportingPdf(true);
              try {
                const filename = await downloadStoryPdf(project);
                setDownloadToast(`Saved ${filename}`);
                setTimeout(() => setDownloadToast(null), 2600);
              } finally {
                setIsExportingPdf(false);
              }
            }}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-[#1D4ED8] dark:bg-[#2563EB] hover:bg-[#1E40AF] dark:hover:bg-[#1D4ED8] disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            {isExportingPdf ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                Generating PDF...
              </>
            ) : (
              <>
                <FileText className="w-4 h-4" />
                Download PDF
              </>
            )}
          </button>
          <button
            type="button"
            onClick={() => {
              const filename = downloadStoryHtml(project);
              setDownloadToast(`Saved ${filename}`);
              setTimeout(() => setDownloadToast(null), 2600);
            }}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-[#111827] dark:text-[#F1F5F9] bg-white dark:bg-[#111827] border border-neutral-300 dark:border-[#334155] hover:bg-neutral-50 dark:hover:bg-[#1E293B] rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <Download className="w-4 h-4 text-[#1D4ED8] dark:text-[#60A5FA]" />
            Download HTML
          </button>
          <button
            type="button"
            onClick={handleExport}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-[#111827] dark:text-[#F1F5F9] bg-white dark:bg-[#111827] border border-neutral-300 dark:border-[#334155] hover:bg-neutral-50 dark:hover:bg-[#1E293B] rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <Download className="w-4 h-4 text-[#4B5563] dark:text-[#CBD5E1]" />
            Download JSON
          </button>
          <button
            type="button"
            onClick={onOpenHtmlExport}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-[#111827] dark:text-[#F1F5F9] bg-white dark:bg-[#111827] border border-neutral-300 dark:border-[#334155] hover:bg-neutral-50 dark:hover:bg-[#1E293B] rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <SlidersHorizontal className="w-4 h-4 text-[#4B5563] dark:text-[#CBD5E1]" />
            Export Options
          </button>
        </div>
      </footer>
    </div>
  );
};
