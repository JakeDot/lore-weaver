import React, { useEffect, useState } from 'react';
import { AlertTriangle, Flag, Loader2, RefreshCw, X } from 'lucide-react';
import { useModalScrollLock } from '../hooks/useModalScrollLock';
import { CrossIndexCategory, CrossIndexEntry, StoryTurn } from '../types/story';
import { DictaquillButton } from './DictaquillButton';

export interface RewriteCorrectionPayload {
  targetTurnId: string;
  correctionInstruction: string;
  editedFields: {
    sceneTitle: string;
    location: string;
    inStoryTime: string;
    userAction: string | null;
    activeCharacters: string[];
    continuityWarning: string | null;
    draftProse?: string[];
  };
  newLoreCorrection?: Omit<CrossIndexEntry, 'id'>;
}

interface SceneCorrectionModalProps {
  turn: StoryTurn | null;
  isRewriting: boolean;
  rewriteError: string | null;
  onClearError?: () => void;
  onClose: () => void;
  onSaveCorrection: (
    updatedTurn: StoryTurn,
    newLoreCorrection?: Omit<CrossIndexEntry, 'id'>,
  ) => void;
  onRewriteWithAi: (payload: RewriteCorrectionPayload) => Promise<boolean>;
}

export const SceneCorrectionModal: React.FC<SceneCorrectionModalProps> = ({
  turn,
  isRewriting,
  rewriteError,
  onClearError,
  onClose,
  onSaveCorrection,
  onRewriteWithAi,
}) => {
  const [sceneTitle, setSceneTitle] = useState('');
  const [location, setLocation] = useState('');
  const [inStoryTime, setInStoryTime] = useState('');
  const [userAction, setUserAction] = useState('');
  const [proseText, setProseText] = useState('');
  const [activeCharsText, setActiveCharsText] = useState('');
  const [continuityWarning, setContinuityWarning] = useState('');
  const [correctionInstruction, setCorrectionInstruction] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Optional Cross-Index lore rule to prevent future recurrence
  const [addLoreRule, setAddLoreRule] = useState(false);
  const [loreCategory, setLoreCategory] = useState<CrossIndexCategory>('world_rule');
  const [loreTitle, setLoreTitle] = useState('');
  const [loreDetail, setLoreDetail] = useState('');

  const busy = isRewriting || isSubmitting;

  useEffect(() => {
    if (turn) {
      const safeProse = Array.isArray(turn.prose) ? turn.prose : [];
      const safeChars = Array.isArray(turn.activeCharacters) ? turn.activeCharacters : [];
      setSceneTitle(turn.sceneTitle ?? '');
      setLocation(turn.location ?? '');
      setInStoryTime(turn.inStoryTime ?? '');
      setUserAction(turn.userAction ?? '');
      setProseText(safeProse.join('\n\n'));
      setActiveCharsText(safeChars.join(', '));
      setContinuityWarning(turn.continuityWarning ?? '');
      setCorrectionInstruction('');
      setLocalError(null);
      setIsSubmitting(false);
      setAddLoreRule(false);
      setLoreCategory('world_rule');
      setLoreTitle('');
      setLoreDetail('');
      onClearError?.();
    }
  }, [turn, onClearError]);

  useEffect(() => {
    if (!turn) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [turn, busy, onClose]);

  useModalScrollLock(Boolean(turn));

  if (!turn) return null;

  const origSceneTitle = turn.sceneTitle ?? '';
  const origLocation = turn.location ?? '';
  const origInStoryTime = turn.inStoryTime ?? '';
  const origUserAction = turn.userAction ?? '';
  const origProse = Array.isArray(turn.prose) ? turn.prose : [];
  const origChars = Array.isArray(turn.activeCharacters) ? turn.activeCharacters : [];
  const origNotes = Array.isArray(turn.continuityNotes) ? turn.continuityNotes : [];
  const origWarning = turn.continuityWarning ?? '';

  const clearErrors = () => {
    if (localError) setLocalError(null);
    if (rewriteError) onClearError?.();
  };

  const buildNewLoreCorrection = (): Omit<CrossIndexEntry, 'id'> | undefined => {
    if (addLoreRule && loreTitle.trim() && loreDetail.trim()) {
      return {
        category: loreCategory,
        title: loreTitle.trim(),
        detail: loreDetail.trim(),
        tags: ['manual-correction', `turn-${turn.turnNumber}`],
        status: 'active',
        introducedAtTurn: turn.turnNumber,
        lastVerifiedTurn: turn.turnNumber,
        pinned: true,
      };
    }
    return undefined;
  };

  const parseDraftProse = (): string[] =>
    proseText
      .split(/\n\s*\n/)
      .map((p) => p.trim())
      .filter(Boolean);

  const parseChars = (): string[] =>
    activeCharsText
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

  const handleSaveManualOnly = () => {
    if (busy) return;
    setLocalError(null);
    if (addLoreRule && (!loreTitle.trim() || !loreDetail.trim())) {
      setLocalError(
        'Enter both a Correction Title and Canonical Detail to pin a Cross-Index rule, or uncheck that option.',
      );
      return;
    }

    const parsedParagraphs = parseDraftProse();
    if (parsedParagraphs.length === 0 && origProse.length === 0) {
      setLocalError('Turn prose cannot be empty.');
      return;
    }

    const parsedChars = parseChars();
    const nextNotes = [...origNotes];
    if (correctionInstruction.trim()) {
      nextNotes.push(`Manual correction: ${correctionInstruction.trim()}`);
    }

    const updatedTurn: StoryTurn = {
      ...turn,
      sceneTitle: sceneTitle.trim() || origSceneTitle || `Turn ${turn.turnNumber}`,
      location: location.trim() || origLocation || 'Unspecified Location',
      inStoryTime: inStoryTime.trim() || origInStoryTime || 'Unspecified Time',
      userAction: userAction.trim() ? userAction.trim() : null,
      prose: parsedParagraphs.length > 0 ? parsedParagraphs : origProse,
      activeCharacters: parsedChars,
      continuityWarning: continuityWarning.trim() ? continuityWarning.trim() : null,
      continuityNotes: nextNotes,
    };

    onSaveCorrection(updatedTurn, buildNewLoreCorrection());
    onClose();
  };

  const handleRewriteSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setLocalError(null);
    onClearError?.();

    if (addLoreRule && (!loreTitle.trim() || !loreDetail.trim())) {
      setLocalError(
        'Enter both a Correction Title and Canonical Detail to pin a Cross-Index rule, or uncheck that option.',
      );
      return;
    }

    const parsedParagraphs = parseDraftProse();
    if (parsedParagraphs.length === 0) {
      setLocalError('Turn prose cannot be empty before rewriting.');
      return;
    }

    const parsedChars = parseChars();
    const newLore = buildNewLoreCorrection();

    const proseChanged = proseText.trim() !== origProse.join('\n\n').trim();
    const metadataChanged =
      sceneTitle.trim() !== origSceneTitle.trim() ||
      location.trim() !== origLocation.trim() ||
      inStoryTime.trim() !== origInStoryTime.trim() ||
      userAction.trim() !== origUserAction.trim() ||
      activeCharsText.trim() !== origChars.join(', ').trim() ||
      continuityWarning.trim() !== origWarning.trim();

    const hasActiveWarning = Boolean(origWarning.trim());
    const effectiveInstruction =
      correctionInstruction.trim() ||
      (hasActiveWarning && !proseChanged && !metadataChanged && !newLore
        ? `Resolve the active continuity notice: ${origWarning.trim()}`
        : '');

    if (!effectiveInstruction && !proseChanged && !metadataChanged && !newLore) {
      setLocalError(
        'Enter correction instructions, adjust turn details, or add a Cross-Index rule so the AI knows what to fix.',
      );
      return;
    }

    setIsSubmitting(true);
    try {
      const ok = await onRewriteWithAi({
        targetTurnId: turn.id,
        correctionInstruction: effectiveInstruction,
        editedFields: {
          sceneTitle: sceneTitle.trim() || origSceneTitle || `Turn ${turn.turnNumber}`,
          location: location.trim() || origLocation || 'Unspecified Location',
          inStoryTime: inStoryTime.trim() || origInStoryTime || 'Unspecified Time',
          userAction:
            turn.turnNumber > 1
              ? userAction.trim()
                ? userAction.trim()
                : null
              : null,
          activeCharacters: parsedChars,
          continuityWarning: continuityWarning.trim() ? continuityWarning.trim() : null,
          draftProse: proseChanged && parsedParagraphs.length > 0 ? parsedParagraphs : undefined,
        },
        newLoreCorrection: newLore,
      });

      if (ok) {
        onClose();
      }
    } catch (err) {
      setLocalError(
        err instanceof Error
          ? err.message
          : 'Unable to rewrite turn retroactively. Please retry.',
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const displayError = localError || rewriteError;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 dark:bg-black/70 p-4 sm:p-6 overflow-hidden overscroll-contain"
      role="dialog"
      aria-modal="true"
      aria-labelledby="scene-correction-heading"
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) {
          onClose();
        }
      }}
    >
      <div className="w-full max-w-2xl bg-white dark:bg-[#111827] border border-neutral-200 dark:border-[#263042] rounded-xl shadow-xl overflow-hidden max-h-[90vh] flex flex-col">
        {/* Header */}
        <div className="px-6 py-4 border-b border-neutral-200 dark:border-[#263042] flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-2.5">
            <Flag className="w-4 h-4 text-[#D97706] dark:text-[#FBBF24]" />
            <div>
              <h2
                id="scene-correction-heading"
                className="font-editorial text-xl font-semibold text-[#111827] dark:text-[#F1F5F9]"
              >
                Correct &amp; Rewrite Turn {String(turn.turnNumber).padStart(2, '0')}
              </h2>
              <p className="text-xs text-[#6B7280] dark:text-[#94A3B8]">
                Creates a new version of this turn while keeping previous versions in the Turn menu and Save Points.
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            aria-label="Close correction dialog"
            className="p-2 text-[#6B7280] dark:text-[#94A3B8] hover:text-[#111827] dark:hover:text-[#F8FAFC] hover:bg-neutral-100 dark:hover:bg-[#263042] disabled:opacity-40 rounded-lg"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Form Wrapper (scrollable body + sticky footer so error & buttons stay visible) */}
        <form
          noValidate
          onSubmit={handleRewriteSubmit}
          className="flex flex-col flex-1 min-h-0 overflow-hidden"
        >
          <div className="p-6 space-y-4 overflow-y-auto overscroll-contain flex-1 min-h-0">
            <div>
              <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
                <label
                  htmlFor="correction-instruction-input"
                  className="block text-xs font-medium text-[#111827] dark:text-[#F1F5F9]"
                >
                  Correction / Rewrite Instructions for the Model
                </label>
                <DictaquillButton
                  disabled={busy}
                  contextHint={`Turn ${turn.turnNumber}: ${origSceneTitle}. Characters: ${origChars.join(', ')}`}
                  onTranscribe={(dictated) => {
                    clearErrors();
                    setCorrectionInstruction((prev) =>
                      prev.trim() ? `${prev.trimEnd()} ${dictated}` : dictated,
                    );
                  }}
                />
              </div>
              <textarea
                id="correction-instruction-input"
                rows={3}
                value={correctionInstruction}
                disabled={busy}
                onChange={(e) => {
                  clearErrors();
                  setCorrectionInstruction(e.target.value);
                }}
                placeholder="e.g., Hermione wasn't carrying the Marauder's Map here—Harry kept it in his cloak, and Snape should arrive two minutes later after hearing the alarm."
                className="w-full px-3 py-2 text-sm border border-neutral-300 dark:border-[#334155] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1D4ED8] dark:focus:ring-[#60A5FA] disabled:bg-neutral-50 dark:disabled:bg-[#161E2E]"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label
                  htmlFor="correction-scene-title"
                  className="block text-xs font-medium text-[#111827] dark:text-[#F1F5F9] mb-1"
                >
                  Turn Title
                </label>
                <input
                  id="correction-scene-title"
                  type="text"
                  disabled={busy}
                  value={sceneTitle}
                  onChange={(e) => {
                    clearErrors();
                    setSceneTitle(e.target.value);
                  }}
                  className="w-full px-3 py-2 text-sm border border-neutral-300 dark:border-[#334155] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1D4ED8] dark:focus:ring-[#60A5FA] disabled:bg-neutral-50 dark:disabled:bg-[#161E2E]"
                />
              </div>
              <div>
                <label
                  htmlFor="correction-location"
                  className="block text-xs font-medium text-[#111827] dark:text-[#F1F5F9] mb-1"
                >
                  Location
                </label>
                <input
                  id="correction-location"
                  type="text"
                  disabled={busy}
                  value={location}
                  onChange={(e) => {
                    clearErrors();
                    setLocation(e.target.value);
                  }}
                  className="w-full px-3 py-2 text-sm border border-neutral-300 dark:border-[#334155] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1D4ED8] dark:focus:ring-[#60A5FA] disabled:bg-neutral-50 dark:disabled:bg-[#161E2E]"
                />
              </div>
              <div>
                <label
                  htmlFor="correction-time"
                  className="block text-xs font-medium text-[#111827] dark:text-[#F1F5F9] mb-1"
                >
                  In-Story Time
                </label>
                <input
                  id="correction-time"
                  type="text"
                  disabled={busy}
                  value={inStoryTime}
                  onChange={(e) => {
                    clearErrors();
                    setInStoryTime(e.target.value);
                  }}
                  className="w-full px-3 py-2 text-sm border border-neutral-300 dark:border-[#334155] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1D4ED8] dark:focus:ring-[#60A5FA] disabled:bg-neutral-50 dark:disabled:bg-[#161E2E]"
                />
              </div>
            </div>

            {turn.turnNumber > 1 && (
              <div>
                <label
                  htmlFor="correction-user-action"
                  className="block text-xs font-medium text-[#111827] dark:text-[#F1F5F9] mb-1"
                >
                  Prompt / Action Taken
                </label>
                <textarea
                  id="correction-user-action"
                  rows={2}
                  disabled={busy}
                  value={userAction}
                  onChange={(e) => {
                    clearErrors();
                    setUserAction(e.target.value);
                  }}
                  placeholder="Edit the prompt or action recorded for this turn..."
                  className="w-full px-3 py-2 text-sm border border-neutral-300 dark:border-[#334155] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1D4ED8] dark:focus:ring-[#60A5FA] disabled:bg-neutral-50 dark:disabled:bg-[#161E2E]"
                />
              </div>
            )}

            <div>
              <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
                <label
                  htmlFor="correction-prose"
                  className="block text-xs font-medium text-[#111827] dark:text-[#F1F5F9]"
                >
                  Turn Prose (edit directly or leave as reference for the model rewrite)
                </label>
                <DictaquillButton
                  disabled={busy}
                  contextHint={`Turn ${turn.turnNumber}: ${origSceneTitle}. Characters: ${origChars.join(', ')}`}
                  onTranscribe={(dictated) => {
                    clearErrors();
                    setProseText((prev) =>
                      prev.trim() ? `${prev.trimEnd()}\n\n${dictated}` : dictated,
                    );
                  }}
                />
              </div>
              <textarea
                id="correction-prose"
                rows={6}
                disabled={busy}
                value={proseText}
                onChange={(e) => {
                  clearErrors();
                  setProseText(e.target.value);
                }}
                className="w-full px-3.5 py-2.5 text-sm leading-relaxed border border-neutral-300 dark:border-[#334155] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1D4ED8] dark:focus:ring-[#60A5FA] disabled:bg-neutral-50 dark:disabled:bg-[#161E2E]"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label
                  htmlFor="correction-chars"
                  className="block text-xs font-medium text-[#111827] dark:text-[#F1F5F9] mb-1"
                >
                  Present Characters (comma-separated)
                </label>
                <input
                  id="correction-chars"
                  type="text"
                  disabled={busy}
                  value={activeCharsText}
                  onChange={(e) => {
                    clearErrors();
                    setActiveCharsText(e.target.value);
                  }}
                  className="w-full px-3 py-2 text-sm border border-neutral-300 dark:border-[#334155] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1D4ED8] dark:focus:ring-[#60A5FA] disabled:bg-neutral-50 dark:disabled:bg-[#161E2E]"
                />
              </div>
              <div>
                <label
                  htmlFor="correction-warning"
                  className="block text-xs font-medium text-[#111827] dark:text-[#F1F5F9] mb-1"
                >
                  Continuity Notice (clear to dismiss)
                </label>
                <input
                  id="correction-warning"
                  type="text"
                  disabled={busy}
                  value={continuityWarning}
                  onChange={(e) => {
                    clearErrors();
                    setContinuityWarning(e.target.value);
                  }}
                  placeholder="No active notice"
                  className="w-full px-3 py-2 text-sm border border-neutral-300 dark:border-[#334155] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1D4ED8] dark:focus:ring-[#60A5FA] disabled:bg-neutral-50 dark:disabled:bg-[#161E2E]"
                />
              </div>
            </div>

            {/* Optional Cross-Index Invariant */}
            <div className="pt-3 border-t border-neutral-200 dark:border-[#263042] space-y-3">
              <label className="flex items-center gap-2 text-sm font-medium text-[#111827] dark:text-[#F1F5F9] cursor-pointer">
                <input
                  type="checkbox"
                  disabled={busy}
                  checked={addLoreRule}
                  onChange={(e) => {
                    clearErrors();
                    setAddLoreRule(e.target.checked);
                  }}
                  className="rounded border-neutral-300 dark:border-[#334155] text-[#1D4ED8] dark:text-[#60A5FA] focus:ring-[#1D4ED8] dark:focus:ring-[#60A5FA]"
                />
                Also pin a Cross-Index rule so this rewrite and future turns obey it
              </label>

              {addLoreRule && (
                <div className="p-4 bg-neutral-50 dark:bg-[#161E2E] border border-neutral-200 dark:border-[#263042] rounded-xl space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-[160px_1fr] gap-3">
                    <div>
                      <label className="block text-xs font-medium text-[#111827] dark:text-[#F1F5F9] mb-1">
                        Category
                      </label>
                      <select
                        disabled={busy}
                        value={loreCategory}
                        onChange={(e) =>
                          setLoreCategory(e.target.value as CrossIndexCategory)
                        }
                        className="w-full px-2.5 py-2 text-xs bg-white dark:bg-[#111827] border border-neutral-300 dark:border-[#334155] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1D4ED8] dark:focus:ring-[#60A5FA]"
                      >
                        <option value="world_rule">World Rule</option>
                        <option value="character_state">Character Fact</option>
                        <option value="item">Item</option>
                        <option value="location">Location</option>
                        <option value="timeline">Timeline</option>
                        <option value="plot_thread">Plot Thread</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-[#111827] dark:text-[#F1F5F9] mb-1">
                        Correction Title
                      </label>
                      <input
                        type="text"
                        disabled={busy}
                        value={loreTitle}
                        onChange={(e) => {
                          clearErrors();
                          setLoreTitle(e.target.value);
                        }}
                        placeholder="e.g., Snape was in the dungeons during curfew"
                        className="w-full px-3 py-2 text-xs bg-white dark:bg-[#111827] border border-neutral-300 dark:border-[#334155] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1D4ED8] dark:focus:ring-[#60A5FA]"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#111827] dark:text-[#F1F5F9] mb-1">
                      Canonical Detail
                    </label>
                    <textarea
                      rows={2}
                      disabled={busy}
                      value={loreDetail}
                      onChange={(e) => {
                        clearErrors();
                        setLoreDetail(e.target.value);
                      }}
                      placeholder="State the corrected canon fact or constraint..."
                      className="w-full px-3 py-2 text-xs bg-white dark:bg-[#111827] border border-neutral-300 dark:border-[#334155] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1D4ED8] dark:focus:ring-[#60A5FA]"
                    />
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Sticky Footer with always-visible error banner & actions */}
          <div className="px-6 py-4 border-t border-neutral-200 dark:border-[#263042] bg-neutral-50/70 dark:bg-[#0F172A]/70 space-y-3 shrink-0">
            {displayError && (
              <div
                role="alert"
                className="px-4 py-2.5 bg-[#FEF2F2] dark:bg-[#450A0A]/45 border border-[#FECACA] dark:border-[#7F1D1D]/70 rounded-lg flex items-start gap-2.5 text-xs sm:text-sm text-[#B91C1C] dark:text-[#FCA5A5]"
              >
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{displayError}</span>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3">
              <button
                type="button"
                disabled={busy}
                onClick={handleSaveManualOnly}
                className="px-3.5 py-2 text-xs font-medium text-[#374151] dark:text-[#CBD5E1] bg-white dark:bg-[#111827] border border-neutral-300 dark:border-[#334155] hover:bg-neutral-50 dark:hover:bg-[#1E293B] disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap"
              >
                Save Manual Edits Only
              </button>

              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  disabled={busy}
                  onClick={onClose}
                  className="px-4 py-2 text-sm font-medium text-[#4B5563] dark:text-[#CBD5E1] hover:text-[#111827] dark:hover:text-[#F8FAFC] disabled:opacity-50 whitespace-nowrap"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-[#1D4ED8] dark:bg-[#2563EB] hover:bg-[#1E40AF] dark:hover:bg-[#1D4ED8] disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap"
                >
                  {busy ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      Rewriting Turn...
                    </>
                  ) : (
                    <>
                      <RefreshCw className="w-4 h-4" />
                      Rewrite Turn with AI
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};
