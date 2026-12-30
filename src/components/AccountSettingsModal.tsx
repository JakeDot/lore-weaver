import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  AtSign,
  Camera,
  CheckCircle2,
  Loader2,
  LogOut,
  RefreshCw,
  Settings,
  Shield,
  Sliders,
  Trash2,
  User as UserIcon,
  X,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useAvailableModels } from '../hooks/useAvailableModels';
import { useModalScrollLock } from '../hooks/useModalScrollLock';
import { ModelConfig } from '../types/story';
import { apiRequest } from '../utils/api';
import { processUploadedIllustration } from '../utils/imageUpload';
import { AuthCredentialsForm } from './AuthCredentialsForm';
import { AdminConsolePanel } from './AdminConsolePanel';
import { AiSkillsPanel } from './AiSkillsPanel';

interface AccountSettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  username: string;
  onChangeUsername: (nextUsername: string) => Promise<void> | void;
  modelConfig: ModelConfig;
  onChangeModelConfig: (next: ModelConfig) => void;
  onOpenStudioSettings?: () => void;
  onAdminStoryChanged?: () => void;
}

export const AccountSettingsModal: React.FC<AccountSettingsModalProps> = ({
  isOpen,
  onClose,
  username,
  onChangeUsername,
  modelConfig,
  onChangeModelConfig,
  onOpenStudioSettings,
  onAdminStoryChanged,
}) => {
  const {
    databaseConfigured,
    user,
    isAdmin,
    authError,
    userSettings,
    syncError,
    signOutUser,
    updateUserSettings,
    clearAuthError,
  } = useAuth();
  const { models, isRefreshing, refreshModels } = useAvailableModels();

  const [draftUsername, setDraftUsername] = useState(username);
  const [selectedAllowed, setSelectedAllowed] = useState<string[]>([]);
  const [restrictModels, setRestrictModels] = useState(false);
  const [avatarFailed, setAvatarFailed] = useState(false);
  const [isUploadingAvatar, setIsUploadingAvatar] = useState(false);
  const [profilePhotoError, setProfilePhotoError] = useState<string | null>(null);
  const avatarFileRef = useRef<HTMLInputElement>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setAvatarFailed(false);
    setProfilePhotoError(null);
    setSavedNotice(null);
    setDraftUsername(username);
    const list = userSettings?.allowedModels ?? [];
    setSelectedAllowed(list);
    setRestrictModels(list.length > 0);

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, username, userSettings?.allowedModels, onClose]);

  useModalScrollLock(isOpen);

  if (!isOpen) return null;

  const handleToggleAllowedModel = (modelId: string) => {
    setSelectedAllowed((prev) =>
      prev.includes(modelId)
        ? prev.filter((id) => id !== modelId)
        : [...prev, modelId],
    );
  };

  const handleUploadAvatar = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const input = event.currentTarget;
    const file = input.files?.[0];
    if (!file || !user) return;
    setIsUploadingAvatar(true);
    setProfilePhotoError(null);
    setSavedNotice(null);
    try {
      const processed = await processUploadedIllustration(file);
      const data = await apiRequest<{
        media: { url: string } | null;
      }>('POST', '/api/media', {
        dataUrl: processed.dataUrl,
        filename: file.name,
        kind: 'upload',
      });
      if (!data.media?.url) {
        throw new Error('The uploaded profile picture could not be saved.');
      }
      await updateUserSettings({ customPhotoURL: data.media.url });
      setAvatarFailed(false);
      setSavedNotice('Profile picture updated.');
      window.setTimeout(() => setSavedNotice(null), 2600);
    } catch (err) {
      setProfilePhotoError(
        err instanceof Error ? err.message : 'Unable to upload profile picture.',
      );
    } finally {
      setIsUploadingAvatar(false);
      input.value = '';
    }
  };

  const handleRemoveAvatar = async () => {
    setProfilePhotoError(null);
    setSavedNotice(null);
    try {
      await updateUserSettings({ customPhotoURL: '' });
      setAvatarFailed(false);
      setSavedNotice('Custom profile picture removed.');
      window.setTimeout(() => setSavedNotice(null), 2600);
    } catch (err) {
      setProfilePhotoError(
        err instanceof Error ? err.message : 'Unable to remove profile picture.',
      );
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanedUsername = draftUsername.trim().slice(0, 40);
    setIsSaving(true);
    setSavedNotice(null);
    try {
      await onChangeUsername(cleanedUsername);

      if (user) {
        const nextAllowed = restrictModels ? selectedAllowed : [];
        let nextModel = modelConfig.model;
        let nextThinking = modelConfig.thinkingLevel;

        if (nextAllowed.length > 0 && !nextAllowed.includes(nextModel)) {
          nextModel = nextAllowed[0];
          const matched = models.find((m) => m.id === nextModel);
          if (matched && !matched.allowedThinkingLevels.includes(nextThinking)) {
            nextThinking = matched.defaultThinking;
          }
          onChangeModelConfig({ model: nextModel, thinkingLevel: nextThinking });
        }

        await updateUserSettings({
          username: cleanedUsername || undefined,
          preferredModel: nextModel,
          thinkingLevel: nextThinking,
          allowedModels: nextAllowed,
        });
      }

      setSavedNotice('Account username and profile saved.');
      setTimeout(() => setSavedNotice(null), 2600);
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 dark:bg-black/70 p-4 sm:p-6 overflow-hidden overscroll-contain"
      role="dialog"
      aria-modal="true"
      aria-labelledby="account-settings-heading"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-xl bg-white dark:bg-[#111827] border border-neutral-200 dark:border-[#263042] rounded-xl shadow-xl overflow-hidden max-h-[90vh] flex flex-col">
        {/* Header */}
        <div className="px-6 py-4 border-b border-neutral-200 dark:border-[#263042] flex items-start justify-between gap-4 shrink-0">
          <div className="flex items-start gap-3">
            <Sliders className="w-5 h-5 text-[#1D4ED8] dark:text-[#60A5FA] shrink-0 mt-1" />
            <div>
              <p className="text-xs text-[#6B7280] dark:text-[#94A3B8]">
                Author Handle, Account &amp; Allowed Models
              </p>
              <h2
                id="account-settings-heading"
                className="font-editorial text-xl sm:text-2xl font-semibold text-[#111827] dark:text-[#F1F5F9] mt-0.5"
              >
                Account Profile
              </h2>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close account settings"
            className="p-2 text-[#6B7280] dark:text-[#94A3B8] hover:text-[#111827] dark:hover:text-[#F8FAFC] hover:bg-neutral-100 dark:hover:bg-[#263042] rounded-lg transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 space-y-6 overflow-y-auto overscroll-contain flex-1 min-h-0">
          {(authError || syncError) && (
            <div
              role="alert"
              className="px-4 py-3 bg-[#FEF2F2] dark:bg-[#450A0A]/45 border border-[#FECACA] dark:border-[#7F1D1D]/70 rounded-lg flex items-start gap-2.5 text-xs text-[#991B1B] dark:text-[#FCA5A5]"
            >
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-[#DC2626] dark:text-[#F87171]" />
              <div className="flex-1">
                <p>{authError || syncError}</p>
                {authError && (
                  <button
                    type="button"
                    onClick={clearAuthError}
                    className="mt-1 font-semibold underline hover:no-underline"
                  >
                    Dismiss
                  </button>
                )}
              </div>
            </div>
          )}

          {savedNotice && (
            <div className="px-4 py-2.5 bg-[#F0FDF4] dark:bg-[#052E16]/45 border border-[#BBF7D0] dark:border-[#14532D]/70 rounded-lg flex items-center gap-2 text-xs text-[#15803D] dark:text-[#4ADE80]">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{savedNotice}</span>
            </div>
          )}

          {/* Custom Freely Chooseable Account Username */}
          <form id="account-profile-form" onSubmit={handleSaveProfile} className="space-y-2">
            {user && (
              <section className="flex flex-wrap items-center gap-4 pb-4 border-b border-neutral-100 dark:border-[#1E293B]">
                {(() => {
                  const photoURL =
                    userSettings?.customPhotoURL ||
                    user.customPhotoURL ||
                    user.photoURL;
                  return photoURL && !avatarFailed ? (
                    <img
                      src={photoURL}
                      alt="Profile picture preview"
                      referrerPolicy="no-referrer"
                      onError={() => setAvatarFailed(true)}
                      className="w-16 h-16 rounded-full object-cover border border-neutral-200 dark:border-[#263042] shrink-0"
                    />
                  ) : (
                    <div className="w-16 h-16 rounded-full bg-[#EFF6FF] dark:bg-[#172554]/55 border border-[#BFDBFE] dark:border-[#1E40AF]/70 flex items-center justify-center text-[#1D4ED8] dark:text-[#60A5FA] shrink-0">
                      <UserIcon className="w-7 h-7" />
                    </div>
                  );
                })()}
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    ref={avatarFileRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/gif"
                    onChange={(event) => void handleUploadAvatar(event)}
                    className="sr-only"
                    aria-label="Choose profile picture"
                  />
                  <button
                    type="button"
                    onClick={() => avatarFileRef.current?.click()}
                    disabled={isUploadingAvatar}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#1D4ED8] dark:text-[#93C5FD] bg-white dark:bg-[#111827] border border-neutral-300 dark:border-[#334155] rounded-lg hover:bg-neutral-50 dark:hover:bg-[#1E293B] disabled:opacity-60 cursor-pointer"
                  >
                    {isUploadingAvatar ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Camera className="w-3.5 h-3.5" />
                    )}
                    {isUploadingAvatar ? 'Uploading...' : 'Change picture'}
                  </button>
                  {userSettings?.customPhotoURL && (
                    <button
                      type="button"
                      onClick={() => void handleRemoveAvatar()}
                      disabled={isUploadingAvatar}
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#991B1B] dark:text-[#FCA5A5] border border-[#FECACA] dark:border-[#7F1D1D] rounded-lg hover:bg-[#FEF2F2] dark:hover:bg-[#450A0A]/45 disabled:opacity-60 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Remove custom picture
                    </button>
                  )}
                  <p className="w-full text-xs text-[#6B7280] dark:text-[#94A3B8]">
                    PNG, JPEG, WebP, or GIF. Images are resized before upload.
                  </p>
                </div>
                {profilePhotoError && (
                  <p role="alert" className="w-full text-xs text-[#991B1B] dark:text-[#FCA5A5]">
                    {profilePhotoError}
                  </p>
                )}
              </section>
            )}
            <label
              htmlFor="account-username-input"
              className="flex items-center gap-1.5 text-sm font-semibold text-[#111827] dark:text-[#F1F5F9]"
            >
              <AtSign className="w-4 h-4 text-[#1D4ED8] dark:text-[#60A5FA]" />
              Account Username
            </label>
            <input
              id="account-username-input"
              type="text"
              value={draftUsername}
              onChange={(e) => setDraftUsername(e.target.value)}
              maxLength={40}
              placeholder="Choose any author or reader pen name..."
              className="w-full px-3 py-2 text-sm text-[#111827] dark:text-[#F1F5F9] bg-white dark:bg-[#111827] border border-neutral-300 dark:border-[#334155] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1D4ED8] dark:focus:ring-[#60A5FA]"
            />
            <p className="text-xs text-[#6B7280] dark:text-[#94A3B8]">
              Displayed publicly on stories you index, comments, and non-anonymous kudos. Max 40 characters.
            </p>
          </form>

          {/* Authentication Card */}
          {!user ? (
            <section className="border border-neutral-200 dark:border-[#263042] rounded-xl p-5 space-y-4 bg-neutral-50 dark:bg-[#161E2E]">
              <div className="flex items-start gap-3">
                <Shield className="w-5 h-5 text-[#1D4ED8] dark:text-[#60A5FA] shrink-0 mt-0.5" />
                <div>
                  <h3 className="text-sm font-semibold text-[#111827] dark:text-[#F1F5F9]">
                    {databaseConfigured
                      ? 'Sign in or create an account'
                      : 'Server database not configured'}
                  </h3>
                  <p className="text-xs text-[#4B5563] dark:text-[#CBD5E1] mt-1 leading-relaxed">
                    {databaseConfigured
                      ? 'Sync your username, stories, collections, subscriptions, and model preferences to the MongoDB server database.'
                      : 'Configure the database connection on the server to enable accounts, cross-device sync, sharing, and community features.'}
                  </p>
                </div>
              </div>
              {databaseConfigured && <AuthCredentialsForm compact />}
            </section>
          ) : (
            <>
              <div className="border border-neutral-200 dark:border-[#263042] rounded-xl p-4 bg-neutral-50 dark:bg-[#161E2E] flex flex-wrap items-center justify-between gap-4">
                <div className="flex items-center gap-3 min-w-0">
                  {(user.customPhotoURL || user.photoURL) && !avatarFailed ? (
                    <img
                      src={user.customPhotoURL || user.photoURL}
                      alt={user.displayName || 'Account avatar'}
                      referrerPolicy="no-referrer"
                      onError={() => setAvatarFailed(true)}
                      className="w-10 h-10 rounded-full object-cover border border-neutral-200 dark:border-[#263042] shrink-0"
                    />
                  ) : (
                    <div className="w-10 h-10 rounded-full bg-[#EFF6FF] dark:bg-[#172554]/55 border border-[#BFDBFE] dark:border-[#1E40AF]/70 flex items-center justify-center text-[#1D4ED8] dark:text-[#60A5FA] shrink-0">
                      <UserIcon className="w-5 h-5" />
                    </div>
                  )}
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-[#111827] dark:text-[#F1F5F9] truncate">
                      {user.displayName || 'Authenticated Author'}
                    </p>
                    <p className="text-xs text-[#6B7280] dark:text-[#94A3B8] truncate">
                      {user.email} · {isAdmin ? 'Administrator' : 'Member'}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void signOutUser()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#374151] dark:text-[#CBD5E1] bg-white dark:bg-[#111827] hover:bg-neutral-100 dark:hover:bg-[#263042] border border-neutral-300 dark:border-[#334155] rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  Sign Out
                </button>
              </div>

              {/* Per-User Model Associations */}
              <section className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-neutral-100 dark:border-[#1E293B]">
                  <div>
                    <h3 className="text-sm font-semibold text-[#111827] dark:text-[#F1F5F9]">
                      Associated Models
                    </h3>
                    <p className="text-xs text-[#6B7280] dark:text-[#94A3B8] mt-0.5">
                      Restrict your profile to specific discovered models if desired.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void refreshModels()}
                    disabled={isRefreshing}
                    className="inline-flex items-center gap-1 text-xs font-medium text-[#1D4ED8] dark:text-[#60A5FA] hover:underline disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <RefreshCw
                      className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin' : ''}`}
                    />
                    Refresh
                  </button>
                </div>

                <label className="flex items-center gap-2.5 text-xs font-medium text-[#111827] dark:text-[#F1F5F9] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={!restrictModels}
                    onChange={(e) => {
                      const allowAll = e.target.checked;
                      setRestrictModels(!allowAll);
                      if (!allowAll && selectedAllowed.length === 0) {
                        setSelectedAllowed([modelConfig.model]);
                      }
                    }}
                    className="rounded border-neutral-300 dark:border-[#334155] text-[#1D4ED8] dark:text-[#60A5FA] focus:ring-[#1D4ED8] dark:focus:ring-[#60A5FA]"
                  />
                  Allow all extracted models ({models.length} available)
                </label>

                {restrictModels && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1 max-h-44 overflow-y-auto pr-1">
                    {models.map((m) => {
                      const checked = selectedAllowed.includes(m.id);
                      return (
                        <label
                          key={m.id}
                          className={`p-2.5 border rounded-lg flex items-start gap-2.5 cursor-pointer text-xs transition-colors ${
                            checked
                              ? 'border-[#BFDBFE] dark:border-[#1E40AF]/70 bg-[#EFF6FF] dark:bg-[#172554]/55'
                              : 'border-neutral-200 dark:border-[#263042] bg-white dark:bg-[#111827] hover:bg-neutral-50 dark:hover:bg-[#1E293B]'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => handleToggleAllowedModel(m.id)}
                            className="mt-0.5 rounded border-neutral-300 dark:border-[#334155] text-[#1D4ED8] dark:text-[#60A5FA] focus:ring-[#1D4ED8] dark:focus:ring-[#60A5FA]"
                          />
                          <div className="min-w-0">
                            <p className="font-medium text-[#111827] dark:text-[#F1F5F9] truncate">
                              {m.label}
                            </p>
                            <p className="text-[11px] font-mono text-[#6B7280] dark:text-[#94A3B8] truncate">
                              {m.id}
                            </p>
                          </div>
                        </label>
                      );
                    })}
                  </div>
                )}
              </section>

              <AiSkillsPanel mode="personal" />

              {isAdmin && (
                <AdminConsolePanel onStoryChanged={onAdminStoryChanged} />
              )}
            </>
          )}

          {/* Direct link to Studio Settings (avoids duplicate model/voice forms) */}
          {onOpenStudioSettings && (
            <div className="pt-2 flex items-center justify-between text-xs text-[#6B7280] dark:text-[#94A3B8] border-t border-neutral-100 dark:border-[#1E293B]">
              <span>Model selection, TTS voice &amp; auto-play live in Studio Settings.</span>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenStudioSettings();
                }}
                className="inline-flex items-center gap-1 font-medium text-[#1D4ED8] dark:text-[#60A5FA] hover:underline shrink-0 cursor-pointer"
              >
                <Settings className="w-3.5 h-3.5" />
                Studio Settings
              </button>
            </div>
          )}

          <div className="pt-3 border-t border-neutral-200 dark:border-[#263042] flex items-center justify-end gap-3">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-sm font-medium text-[#4B5563] dark:text-[#CBD5E1] hover:text-[#111827] dark:hover:text-[#F8FAFC] cursor-pointer"
            >
              Close
            </button>
            <button
              type="submit"
              form="account-profile-form"
              disabled={isSaving || (user ? restrictModels && selectedAllowed.length === 0 : false)}
              className="px-5 py-2 text-sm font-medium text-white bg-[#1D4ED8] dark:bg-[#2563EB] hover:bg-[#1E40AF] dark:hover:bg-[#1D4ED8] disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
            >
              {isSaving ? 'Saving...' : 'Save Account'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
