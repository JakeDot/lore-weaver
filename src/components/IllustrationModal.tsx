import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Database,
  ImagePlus,
  Loader2,
  RefreshCw,
  Sparkles,
  Trash2,
  Upload,
  Wand2,
  X,
} from 'lucide-react';
import { useModalScrollLock } from '../hooks/useModalScrollLock';
import {
  ModelConfig,
  StoryChapter,
  StoryIllustration,
  StoryProject,
  StorySnapshot,
  StoryTurn,
} from '../types/story';
import { postJson } from '../utils/api';
import {
  processUploadedIllustration,
  uploadIllustrationToGridFs,
} from '../utils/imageUpload';
import { IllustrationFigure } from './IllustrationFigure';

export type IllustrationTarget =
  | { kind: 'scene'; turn: StoryTurn }
  | { kind: 'chapter'; chapter: StoryChapter; turns: StoryTurn[] };

export interface IllustrationPromptResponse {
  prompt: string;
  caption: string;
  artStyle: string;
  continuityChecklist: string[];
}

export interface IllustrationGenerateResponse {
  url: string;
  mediaId?: string;
  storage: 'gridfs' | 'inline';
  mimeType: string;
  sizeBytes: number;
  prompt: string;
  caption: string;
  artStyle: string;
  continuityChecklist: string[];
  aspectRatio: AspectRatioOption;
  modelUsed: string;
}

type AspectRatioOption = '16:9' | '4:3' | '3:2' | '1:1';
type StudioTab = 'generate' | 'upload';

interface IllustrationModalProps {
  project: StoryProject;
  target: IllustrationTarget | null;
  modelConfig: ModelConfig;
  onClose: () => void;
  onSaveIllustration: (illustration: StoryIllustration | null) => void;
}

const STYLE_PRESETS = [
  'Editorial ink & watercolor plate',
  'Classic oil painting bookplate',
  'Charcoal & sepia engraving',
  'Atmospheric cinema still',
];

const ASPECT_RATIO_OPTIONS: Array<{ value: AspectRatioOption; label: string }> = [
  { value: '16:9', label: '16:9 Wide' },
  { value: '3:2', label: '3:2 Editorial' },
  { value: '4:3', label: '4:3 Bookplate' },
  { value: '1:1', label: '1:1 Square' },
];

function buildSnapshot(project: StoryProject): StorySnapshot {
  return {
    title: project.title,
    universe: project.universe,
    setting: project.setting,
    tone: project.tone,
    premise: project.premise,
    protagonistId: project.protagonistId,
    turns: project.turns,
    characters: project.characters,
    crossIndex: project.crossIndex,
    chapters: project.chapters ?? [],
  };
}

function formatByteSize(bytes?: number): string {
  if (!bytes || !Number.isFinite(bytes)) return '';
  if (bytes < 1024) return `${bytes} B`;
  const kb = Math.max(1, Math.round(bytes / 1024));
  if (kb < 1024) return `${kb} KB`;
  return `${(kb / 1024).toFixed(1)} MB`;
}

export const IllustrationModal: React.FC<IllustrationModalProps> = ({
  project,
  target,
  modelConfig,
  onClose,
  onSaveIllustration,
}) => {
  const existingIllustration =
    target?.kind === 'scene'
      ? target.turn.illustration ?? null
      : target?.kind === 'chapter'
        ? target.chapter.illustration ?? null
        : null;

  const defaultCaption =
    target?.kind === 'scene'
      ? `Turn ${String(target.turn.turnNumber).padStart(2, '0')} — ${target.turn.sceneTitle}`
      : target?.kind === 'chapter'
        ? `Chapter ${String(target.chapter.chapterNumber).padStart(2, '0')} — ${target.chapter.title}`
        : '';

  const [activeTab, setActiveTab] = useState<StudioTab>('generate');
  const [dataUrl, setDataUrl] = useState<string>('');
  const [mediaId, setMediaId] = useState<string | undefined>(undefined);
  const [storageMode, setStorageMode] = useState<'gridfs' | 'inline' | undefined>(undefined);
  const [sizeBytes, setSizeBytes] = useState<number | undefined>(undefined);
  const [source, setSource] = useState<'uploaded' | 'generated'>('generated');
  const [caption, setCaption] = useState<string>('');
  const [artStyle, setArtStyle] = useState<string>('');
  const [promptUsed, setPromptUsed] = useState<string>('');
  const [uploadMeta, setUploadMeta] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [isProcessingUpload, setIsProcessingUpload] = useState(false);
  const [isDragging, setIsDragging] = useState(false);

  const [stylePreference, setStylePreference] = useState<string>(STYLE_PRESETS[0]);
  const [aspectRatio, setAspectRatio] = useState<AspectRatioOption>('16:9');
  const [isGeneratingImage, setIsGeneratingImage] = useState(false);
  const [isGeneratingPrompt, setIsGeneratingPrompt] = useState(false);
  const [generationError, setGenerationError] = useState<string | null>(null);
  const [continuityChecklist, setContinuityChecklist] = useState<string[]>([]);
  const [showPromptDetails, setShowPromptDetails] = useState(false);
  const [copiedPrompt, setCopiedPrompt] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!target) return;
    setActiveTab('generate');
    setDataUrl(existingIllustration?.dataUrl ?? '');
    setMediaId(existingIllustration?.mediaId);
    setStorageMode(
      existingIllustration?.storage ??
        (existingIllustration?.dataUrl?.startsWith('/api/media/') ? 'gridfs' : undefined),
    );
    setSizeBytes(existingIllustration?.sizeBytes);
    setSource(existingIllustration?.source ?? 'generated');
    setCaption(existingIllustration?.caption ?? defaultCaption);
    setArtStyle(existingIllustration?.artStyle ?? '');
    setPromptUsed(existingIllustration?.promptUsed ?? '');
    setUploadMeta(null);
    setUploadError(null);
    setIsProcessingUpload(false);
    setIsDragging(false);
    setIsGeneratingImage(false);
    setIsGeneratingPrompt(false);
    setGenerationError(null);
    setContinuityChecklist([]);
    setShowPromptDetails(false);
    setCopiedPrompt(false);

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [target, existingIllustration, defaultCaption, onClose]);

  useModalScrollLock(Boolean(target));

  if (!target) return null;

  const headingTitle =
    target.kind === 'scene'
      ? `Turn ${String(target.turn.turnNumber).padStart(2, '0')} Illustration`
      : `Chapter ${String(target.chapter.chapterNumber).padStart(2, '0')} Illustration`;

  const subTitle =
    target.kind === 'scene'
      ? `${target.turn.sceneTitle} · ${target.turn.location}`
      : `${target.chapter.title} · ${target.turns.length} ${
          target.turns.length === 1 ? 'turn' : 'turns'
        }`;

  const buildTargetPayload = () =>
    target.kind === 'scene'
      ? {
          snapshot: buildSnapshot(project),
          targetKind: 'scene' as const,
          turnId: target.turn.id,
          storyId: project.id,
          stylePreference,
          modelConfig,
        }
      : {
          snapshot: buildSnapshot(project),
          targetKind: 'chapter' as const,
          chapterId: target.chapter.id,
          storyId: project.id,
          stylePreference,
          modelConfig,
        };

  const handleGenerateIllustration = async (useEditedPrompt = false) => {
    setGenerationError(null);
    setUploadError(null);
    setIsGeneratingImage(true);
    try {
      const payload = {
        ...buildTargetPayload(),
        aspectRatio,
        ...(useEditedPrompt && promptUsed.trim()
          ? {
              customPrompt: promptUsed.trim(),
              caption: caption.trim() || undefined,
              artStyle: artStyle.trim() || undefined,
            }
          : {}),
      };

      const data = await postJson<{ result: IllustrationGenerateResponse }>(
        '/api/story/illustration-generate',
        payload,
      );
      const result = data.result;
      setDataUrl(result.url);
      setMediaId(result.mediaId);
      setStorageMode(result.storage);
      setSizeBytes(result.sizeBytes);
      setSource('generated');
      setCaption(result.caption || defaultCaption);
      setArtStyle(result.artStyle || stylePreference);
      setPromptUsed(result.prompt || '');
      if (result.continuityChecklist?.length > 0) {
        setContinuityChecklist(result.continuityChecklist);
      }
      setUploadMeta(
        result.storage === 'gridfs'
          ? `Stored in GridFS · ${formatByteSize(result.sizeBytes)}`
          : `Local plate · ${formatByteSize(result.sizeBytes)}`,
      );
    } catch (err) {
      setGenerationError(
        err instanceof Error
          ? err.message
          : 'Unable to generate chapter illustration.',
      );
    } finally {
      setIsGeneratingImage(false);
    }
  };

  const handleDraftPromptOnly = async () => {
    setGenerationError(null);
    setIsGeneratingPrompt(true);
    setShowPromptDetails(true);
    try {
      const data = await postJson<{ result: IllustrationPromptResponse }>(
        '/api/story/illustration-prompt',
        buildTargetPayload(),
      );
      setPromptUsed(data.result.prompt);
      if (data.result.caption) setCaption(data.result.caption);
      if (data.result.artStyle) setArtStyle(data.result.artStyle);
      setContinuityChecklist(data.result.continuityChecklist ?? []);
    } catch (err) {
      setGenerationError(
        err instanceof Error
          ? err.message
          : 'Unable to draft illustration prompt.',
      );
    } finally {
      setIsGeneratingPrompt(false);
    }
  };

  const handleFile = async (file: File) => {
    setUploadError(null);
    setGenerationError(null);
    setIsProcessingUpload(true);
    try {
      const processed = await processUploadedIllustration(file);
      const stored = await uploadIllustrationToGridFs({
        dataUrl: processed.dataUrl,
        filename: file.name || 'illustration.webp',
        storyId: project.id,
        kind: 'illustration',
      });

      if (stored) {
        setDataUrl(stored.url);
        setMediaId(stored.id);
        setStorageMode('gridfs');
        setSizeBytes(stored.sizeBytes);
        setUploadMeta(
          `Stored in GridFS · ${processed.width} × ${processed.height}px · ${formatByteSize(stored.sizeBytes)}`,
        );
      } else {
        setDataUrl(processed.dataUrl);
        setMediaId(undefined);
        setStorageMode('inline');
        setSizeBytes(processed.approxKb * 1024);
        setUploadMeta(
          `Local draft · ${processed.width} × ${processed.height}px · ~${processed.approxKb} KB`,
        );
      }
      setSource('uploaded');
      if (!caption.trim()) {
        setCaption(defaultCaption);
      }
    } catch (err) {
      setUploadError(
        err instanceof Error ? err.message : 'Unable to process image upload.',
      );
    } finally {
      setIsProcessingUpload(false);
    }
  };

  const handleFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) {
      void handleFile(file);
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      void handleFile(file);
    }
  };

  const handleCopyPrompt = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedPrompt(true);
      setTimeout(() => setCopiedPrompt(false), 2000);
    } catch {
      // Clipboard may be restricted in non-HTTPS contexts
    }
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    if (!dataUrl) {
      setUploadError('Generate or upload an illustration image first before saving.');
      return;
    }
    const saved: StoryIllustration = {
      id: existingIllustration?.id ?? `ill-${Date.now()}`,
      dataUrl,
      mediaId,
      storage: storageMode ?? (dataUrl.startsWith('/api/media/') ? 'gridfs' : 'inline'),
      sizeBytes,
      caption: caption.trim() || defaultCaption,
      artStyle: artStyle.trim() || undefined,
      promptUsed: promptUsed.trim() || undefined,
      source,
      createdAt: existingIllustration?.createdAt ?? Date.now(),
    };
    onSaveIllustration(saved);
    onClose();
  };

  const handleRemove = () => {
    onSaveIllustration(null);
    onClose();
  };

  const previewIllustration: StoryIllustration | null = dataUrl
    ? {
        id: 'preview',
        dataUrl,
        mediaId,
        storage: storageMode,
        sizeBytes,
        caption: caption.trim() || defaultCaption,
        artStyle: artStyle.trim() || undefined,
        promptUsed: promptUsed.trim() || undefined,
        source,
        createdAt: Date.now(),
      }
    : null;

  const isBusy = isGeneratingImage || isGeneratingPrompt || isProcessingUpload;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 dark:bg-black/70 p-4 sm:p-6 overflow-hidden overscroll-contain"
      role="dialog"
      aria-modal="true"
      aria-labelledby="illustration-modal-heading"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-3xl bg-white dark:bg-[#111827] border border-neutral-200 dark:border-[#263042] rounded-xl shadow-xl overflow-hidden max-h-[92vh] flex flex-col">
        {/* Header */}
        <div className="px-6 py-4 border-b border-neutral-200 dark:border-[#263042] flex items-start justify-between gap-4 shrink-0">
          <div className="flex items-start gap-3 min-w-0">
            <ImagePlus className="w-5 h-5 text-[#1D4ED8] dark:text-[#60A5FA] shrink-0 mt-1" />
            <div className="min-w-0">
              <p className="text-xs font-mono tabular-nums text-[#6B7280] dark:text-[#94A3B8]">
                {subTitle}
              </p>
              <h2
                id="illustration-modal-heading"
                className="font-editorial text-xl sm:text-2xl font-semibold text-[#111827] dark:text-[#F1F5F9] mt-0.5 text-balance"
              >
                {headingTitle}
              </h2>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close illustration studio"
            className="p-2 text-[#6B7280] dark:text-[#94A3B8] hover:text-[#111827] dark:hover:text-[#F8FAFC] hover:bg-neutral-100 dark:hover:bg-[#263042] rounded-lg shrink-0 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Mode Switcher */}
        <div className="px-6 pt-3 border-b border-neutral-200 dark:border-[#263042] flex items-center justify-between gap-3 bg-neutral-50/70 dark:bg-[#0F172A]/60 shrink-0">
          <div className="flex items-center gap-1" role="tablist" aria-label="Illustration source">
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'generate'}
              onClick={() => setActiveTab('generate')}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold border-b-2 transition-colors whitespace-nowrap ${
                activeTab === 'generate'
                  ? 'border-[#1D4ED8] dark:border-[#60A5FA] text-[#1D4ED8] dark:text-[#60A5FA]'
                  : 'border-transparent text-[#6B7280] dark:text-[#94A3B8] hover:text-[#111827] dark:hover:text-[#F1F5F9]'
              }`}
            >
              <Wand2 className="w-3.5 h-3.5" />
              Generate Artwork
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'upload'}
              onClick={() => setActiveTab('upload')}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold border-b-2 transition-colors whitespace-nowrap ${
                activeTab === 'upload'
                  ? 'border-[#1D4ED8] dark:border-[#60A5FA] text-[#1D4ED8] dark:text-[#60A5FA]'
                  : 'border-transparent text-[#6B7280] dark:text-[#94A3B8] hover:text-[#111827] dark:hover:text-[#F1F5F9]'
              }`}
            >
              <Upload className="w-3.5 h-3.5" />
              Upload Image
            </button>
          </div>
          {storageMode === 'gridfs' && (
            <span className="inline-flex items-center gap-1 text-[11px] font-mono text-[#15803D] dark:text-[#4ADE80] pb-2">
              <Database className="w-3 h-3" />
              GridFS{sizeBytes ? ` · ${formatByteSize(sizeBytes)}` : ''}
            </span>
          )}
        </div>

        {/* Scrollable Body */}
        <form onSubmit={handleSave} className="p-6 space-y-6 overflow-y-auto overscroll-contain flex-1 min-h-0">
          {activeTab === 'generate' ? (
            <section className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-semibold text-[#111827] dark:text-[#F1F5F9]">
                    One-Click Canon Illustration
                  </h3>
                  <p className="text-xs text-[#4B5563] dark:text-[#CBD5E1] mt-0.5">
                    Drafts a continuity-checked brief from your prose and cast, renders the plate in-app, and stores it in MongoDB GridFS.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void handleGenerateIllustration(false)}
                  disabled={isBusy}
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-[#1D4ED8] dark:bg-[#2563EB] hover:bg-[#1E40AF] dark:hover:bg-[#1D4ED8] disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0 shadow-xs"
                >
                  {isGeneratingImage ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      Generating Plate...
                    </>
                  ) : previewIllustration ? (
                    <>
                      <RefreshCw className="w-3.5 h-3.5" />
                      Regenerate Illustration
                    </>
                  ) : (
                    <>
                      <Sparkles className="w-3.5 h-3.5" />
                      Generate Illustration
                    </>
                  )}
                </button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div className="md:col-span-2 space-y-1.5">
                  <label
                    htmlFor="illustration-style-pref"
                    className="block text-xs font-medium text-[#111827] dark:text-[#F1F5F9]"
                  >
                    Art Style &amp; Medium
                  </label>
                  <input
                    id="illustration-style-pref"
                    type="text"
                    value={stylePreference}
                    onChange={(e) => setStylePreference(e.target.value)}
                    placeholder="e.g., Editorial ink & watercolor plate, classic oil bookplate..."
                    className="w-full px-3 py-2 text-sm border border-neutral-300 dark:border-[#334155] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1D4ED8] dark:focus:ring-[#60A5FA]"
                  />
                </div>
                <div className="space-y-1.5">
                  <label
                    htmlFor="illustration-aspect-ratio"
                    className="block text-xs font-medium text-[#111827] dark:text-[#F1F5F9]"
                  >
                    Frame Aspect Ratio
                  </label>
                  <select
                    id="illustration-aspect-ratio"
                    value={aspectRatio}
                    onChange={(e) => setAspectRatio(e.target.value as AspectRatioOption)}
                    className="w-full px-3 py-2 text-sm border border-neutral-300 dark:border-[#334155] bg-white dark:bg-[#111827] text-[#111827] dark:text-[#F1F5F9] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1D4ED8] dark:focus:ring-[#60A5FA]"
                  >
                    {ASPECT_RATIO_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {STYLE_PRESETS.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setStylePreference(preset)}
                    className={`px-2.5 py-1 text-xs rounded-md border transition-colors whitespace-nowrap ${
                      stylePreference === preset
                        ? 'bg-[#EFF6FF] dark:bg-[#172554]/55 text-[#1D4ED8] dark:text-[#60A5FA] border-[#BFDBFE] dark:border-[#1E40AF]/70 font-medium'
                        : 'bg-white dark:bg-[#111827] text-[#4B5563] dark:text-[#CBD5E1] border-neutral-200 dark:border-[#263042] hover:bg-neutral-50 dark:hover:bg-[#1E293B]'
                    }`}
                  >
                    {preset}
                  </button>
                ))}
              </div>

              {generationError && (
                <div
                  role="alert"
                  className="px-3.5 py-2.5 bg-[#FEF2F2] dark:bg-[#450A0A]/45 border border-[#FECACA] dark:border-[#7F1D1D]/70 rounded-lg flex items-start gap-2 text-xs text-[#991B1B] dark:text-[#FCA5A5]"
                >
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-[#DC2626] dark:text-[#F87171]" />
                  <div className="flex-1 space-y-1">
                    <p>{generationError}</p>
                    <div className="flex flex-wrap items-center gap-3">
                      <button
                        type="button"
                        onClick={() => void handleGenerateIllustration(false)}
                        className="font-semibold underline hover:no-underline"
                      >
                        Retry generation
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDraftPromptOnly()}
                        className="font-semibold underline hover:no-underline"
                      >
                        Draft prompt only
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {/* Optional Collapsible Prompt & Continuity Controls */}
              <div className="border border-neutral-200 dark:border-[#263042] rounded-lg overflow-hidden">
                <button
                  type="button"
                  onClick={() => setShowPromptDetails((prev) => !prev)}
                  className="w-full px-3.5 py-2.5 bg-neutral-50 dark:bg-[#161E2E] flex items-center justify-between text-xs font-medium text-[#374151] dark:text-[#CBD5E1] hover:text-[#111827] dark:hover:text-[#F8FAFC] transition-colors"
                >
                  <span>Prompt &amp; Canon Continuity Controls (Optional)</span>
                  {showPromptDetails ? (
                    <ChevronUp className="w-4 h-4" />
                  ) : (
                    <ChevronDown className="w-4 h-4" />
                  )}
                </button>
                {showPromptDetails && (
                  <div className="p-3.5 space-y-3 bg-white dark:bg-[#111827] border-t border-neutral-200 dark:border-[#263042]">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <label
                        htmlFor="illustration-prompt-notes"
                        className="text-xs font-medium text-[#111827] dark:text-[#F1F5F9]"
                      >
                        Canon Art Direction Prompt
                      </label>
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleDraftPromptOnly()}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-[#111827] dark:text-[#F1F5F9] bg-neutral-50 dark:bg-[#161E2E] hover:bg-neutral-100 dark:hover:bg-[#1E293B] border border-neutral-200 dark:border-[#263042] disabled:opacity-50 rounded-md transition-colors whitespace-nowrap"
                        >
                          {isGeneratingPrompt ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : (
                            <Sparkles className="w-3 h-3 text-[#1D4ED8] dark:text-[#60A5FA]" />
                          )}
                          Draft Prompt Only
                        </button>
                        {promptUsed.trim() && (
                          <>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleGenerateIllustration(true)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-[#1D4ED8] dark:text-[#60A5FA] bg-[#EFF6FF] dark:bg-[#172554]/55 hover:bg-[#DBEAFE] dark:hover:bg-[#1E3A8A]/60 border border-[#BFDBFE] dark:border-[#1E40AF]/70 disabled:opacity-50 rounded-md transition-colors whitespace-nowrap"
                            >
                              <Wand2 className="w-3 h-3" />
                              Render Edited Prompt
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleCopyPrompt(promptUsed)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-[#111827] dark:text-[#F1F5F9] bg-white dark:bg-[#111827] hover:bg-neutral-50 dark:hover:bg-[#1E293B] border border-neutral-200 dark:border-[#263042] rounded-md transition-colors whitespace-nowrap"
                            >
                              {copiedPrompt ? (
                                <>
                                  <Check className="w-3 h-3 text-[#15803D] dark:text-[#4ADE80]" />
                                  Copied
                                </>
                              ) : (
                                <>
                                  <Copy className="w-3 h-3" />
                                  Copy
                                </>
                              )}
                            </button>
                          </>
                        )}
                      </div>
                    </div>

                    <textarea
                      id="illustration-prompt-notes"
                      rows={3}
                      value={promptUsed}
                      onChange={(e) => setPromptUsed(e.target.value)}
                      placeholder="Auto-filled during generation, or write/edit a custom art prompt and click Render Edited Prompt..."
                      className="w-full px-3 py-2 text-xs border border-neutral-300 dark:border-[#334155] rounded-lg resize-y focus:outline-none focus:ring-2 focus:ring-[#1D4ED8] dark:focus:ring-[#60A5FA]"
                    />

                    {continuityChecklist.length > 0 && (
                      <div className="space-y-1">
                        <p className="text-xs font-semibold text-[#111827] dark:text-[#F1F5F9]">
                          Canon Visual Continuity Checks
                        </p>
                        <ul className="text-xs text-[#4B5563] dark:text-[#CBD5E1] space-y-1 list-disc pl-4">
                          {continuityChecklist.map((item, idx) => (
                            <li key={idx}>{item}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </section>
          ) : (
            <section className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-[#111827] dark:text-[#F1F5F9]">
                    Upload Custom Artwork
                  </h3>
                  <p className="text-xs text-[#4B5563] dark:text-[#CBD5E1] mt-0.5">
                    Upload PNG, JPEG, WebP, or GIF artwork. Signed-in uploads are stored as binaries in MongoDB GridFS.
                  </p>
                </div>
              </div>

              <input
                ref={fileInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif"
                onChange={handleFileInputChange}
                className="sr-only"
                aria-label="Choose illustration image file"
              />

              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDragging(true);
                }}
                onDragLeave={() => setIsDragging(false)}
                onDrop={handleDrop}
                className={`border-2 border-dashed rounded-xl p-5 text-center transition-colors ${
                  isDragging
                    ? 'border-[#1D4ED8] dark:border-[#60A5FA] bg-[#EFF6FF] dark:bg-[#172554]/55'
                    : 'border-neutral-300 dark:border-[#334155] bg-neutral-50 dark:bg-[#161E2E] hover:border-neutral-400 dark:hover:border-[#64748B]'
                }`}
              >
                <Upload className="w-5 h-5 text-[#1D4ED8] dark:text-[#60A5FA] mx-auto mb-2" />
                <p className="text-sm font-medium text-[#111827] dark:text-[#F1F5F9]">
                  {isProcessingUpload
                    ? 'Optimizing & uploading illustration...'
                    : previewIllustration
                      ? 'Drop a new image here or browse to replace artwork'
                      : 'Drag and drop an illustration here, or choose a file'}
                </p>
                <p className="text-xs text-[#6B7280] dark:text-[#94A3B8] mt-1">
                  PNG, JPEG, WebP, or GIF up to 20 MB (optimized under 5 MB in GridFS)
                </p>
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => fileInputRef.current?.click()}
                  className="mt-3 inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-medium text-[#111827] dark:text-[#F1F5F9] bg-white dark:bg-[#111827] hover:bg-neutral-100 dark:hover:bg-[#263042] border border-neutral-300 dark:border-[#334155] disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap"
                >
                  <ImagePlus className="w-3.5 h-3.5 text-[#1D4ED8] dark:text-[#60A5FA]" />
                  {previewIllustration ? 'Choose Replacement Image' : 'Browse Image File'}
                </button>
              </div>
            </section>
          )}

          {uploadError && (
            <div
              role="alert"
              className="px-3.5 py-2.5 bg-[#FEF2F2] dark:bg-[#450A0A]/45 border border-[#FECACA] dark:border-[#7F1D1D]/70 rounded-lg flex items-center gap-2 text-xs text-[#991B1B] dark:text-[#FCA5A5]"
            >
              <AlertTriangle className="w-4 h-4 shrink-0 text-[#DC2626] dark:text-[#F87171]" />
              <span>{uploadError}</span>
            </div>
          )}

          {/* Live Preview */}
          {isGeneratingImage && !previewIllustration && (
            <div className="border border-neutral-200 dark:border-[#263042] rounded-xl py-12 px-6 bg-neutral-50 dark:bg-[#161E2E] flex flex-col items-center justify-center text-center gap-2">
              <Loader2 className="w-6 h-6 animate-spin text-[#1D4ED8] dark:text-[#60A5FA]" />
              <p className="text-sm font-medium text-[#111827] dark:text-[#F1F5F9]">
                Composing canon art brief and rendering plate...
              </p>
              <p className="text-xs text-[#6B7280] dark:text-[#94A3B8]">
                This usually takes a few seconds and saves directly to GridFS.
              </p>
            </div>
          )}

          {previewIllustration && (
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[#111827] dark:text-[#F1F5F9]">
                  Illustration Preview
                </span>
                {uploadMeta && (
                  <span className="text-xs font-mono tabular-nums text-[#6B7280] dark:text-[#94A3B8]">
                    {uploadMeta}
                  </span>
                )}
              </div>
              <IllustrationFigure
                illustration={previewIllustration}
                fallbackAlt={defaultCaption}
                compact
              />
            </div>
          )}

          {/* Caption & Medium */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label
                htmlFor="illustration-caption"
                className="block text-xs font-medium text-[#111827] dark:text-[#F1F5F9] mb-1"
              >
                Figure Caption
              </label>
              <input
                id="illustration-caption"
                type="text"
                value={caption}
                onChange={(e) => setCaption(e.target.value)}
                placeholder={defaultCaption}
                className="w-full px-3.5 py-2 text-sm border border-neutral-300 dark:border-[#334155] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1D4ED8] dark:focus:ring-[#60A5FA]"
              />
            </div>
            <div>
              <label
                htmlFor="illustration-art-style"
                className="block text-xs font-medium text-[#111827] dark:text-[#F1F5F9] mb-1"
              >
                Art Medium / Credit (Optional)
              </label>
              <input
                id="illustration-art-style"
                type="text"
                value={artStyle}
                onChange={(e) => setArtStyle(e.target.value)}
                placeholder="e.g., Editorial ink & watercolor plate"
                className="w-full px-3.5 py-2 text-sm border border-neutral-300 dark:border-[#334155] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1D4ED8] dark:focus:ring-[#60A5FA]"
              />
            </div>
          </div>

          {/* Footer Actions */}
          <div className="pt-3 border-t border-neutral-200 dark:border-[#263042] flex flex-wrap items-center justify-between gap-3">
            <div>
              {existingIllustration && (
                <button
                  type="button"
                  onClick={handleRemove}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#DC2626] dark:text-[#F87171] hover:bg-[#FEF2F2] dark:hover:bg-[#450A0A]/60 border border-[#FECACA] dark:border-[#7F1D1D]/70 rounded-lg transition-colors whitespace-nowrap"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Remove Illustration
                </button>
              )}
            </div>
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 text-sm font-medium text-[#4B5563] dark:text-[#CBD5E1] hover:text-[#111827] dark:hover:text-[#F8FAFC]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={!dataUrl || isBusy}
                className="px-5 py-2 text-sm font-medium text-white bg-[#1D4ED8] dark:bg-[#2563EB] hover:bg-[#1E40AF] dark:hover:bg-[#1D4ED8] disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap"
              >
                Save Illustration
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};
