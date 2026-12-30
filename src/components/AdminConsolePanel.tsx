import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  Check,
  Loader2,
  Pencil,
  RefreshCw,
  Shield,
  Sparkles,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { AdminStorySummary, AdminUserSummary, StoryProject, UserRole } from '../types/story';
import { getPublicStoryIdForProject } from '../utils/communityStore';
import { AiSkillsPanel } from './AiSkillsPanel';

interface AdminConsolePanelProps {
  onStoryChanged?: () => void;
}

export const AdminConsolePanel: React.FC<AdminConsolePanelProps> = ({ onStoryChanged }) => {
  const {
    user,
    listAdminUsers,
    updateAdminUserRole,
    listAdminStories,
    fetchAdminStory,
    updateAdminStory,
    deleteAdminStory,
    syncPublicStoryListing,
  } = useAuth();

  const [tab, setTab] = useState<'stories' | 'users' | 'skills'>('stories');
  const [stories, setStories] = useState<AdminStorySummary[]>([]);
  const [users, setUsers] = useState<AdminUserSummary[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [pendingDeleteKey, setPendingDeleteKey] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const [editing, setEditing] = useState<{ ownerUid: string; story: StoryProject } | null>(null);
  const [draftTitle, setDraftTitle] = useState('');
  const [draftUniverse, setDraftUniverse] = useState('');
  const [draftSetting, setDraftSetting] = useState('');
  const [draftTone, setDraftTone] = useState('');
  const [draftPremise, setDraftPremise] = useState('');
  const [draftIsPrivate, setDraftIsPrivate] = useState(false);
  const [savingEdit, setSavingEdit] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [nextStories, nextUsers] = await Promise.all([
        listAdminStories(),
        listAdminUsers(),
      ]);
      setStories(nextStories);
      setUsers(nextUsers);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load admin records.');
    } finally {
      setLoading(false);
    }
  }, [listAdminStories, listAdminUsers]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const showNotice = (msg: string) => {
    setNotice(msg);
    window.setTimeout(() => setNotice((curr) => (curr === msg ? null : curr)), 2800);
  };

  const handleOpenEdit = async (summary: AdminStorySummary) => {
    const key = `${summary.ownerUid}:${summary.storyId}`;
    setBusyKey(key);
    setError(null);
    try {
      const result = await fetchAdminStory(summary.ownerUid, summary.storyId);
      setEditing(result);
      setDraftTitle(result.story.title);
      setDraftUniverse(result.story.universe);
      setDraftSetting(result.story.setting);
      setDraftTone(result.story.tone);
      setDraftPremise(result.story.premise);
      setDraftIsPrivate(result.story.isPrivate === true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load story for editing.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleSaveEdit = async () => {
    if (!editing) return;
    setSavingEdit(true);
    setError(null);
    try {
      const updatedStory: StoryProject = {
        ...editing.story,
        title: draftTitle.trim() || 'Untitled Story',
        universe: draftUniverse.trim(),
        setting: draftSetting.trim(),
        tone: draftTone.trim(),
        premise: draftPremise.trim(),
        isPrivate: draftIsPrivate,
        publicStoryId: editing.story.publicStoryId || getPublicStoryIdForProject(editing.story),
        updatedAt: Date.now(),
      };
      await updateAdminStory(editing.ownerUid, updatedStory);
      // Keep public directory synchronized if the story is public or being hidden
      await syncPublicStoryListing(updatedStory).catch(() => {});
      setEditing(null);
      await loadData();
      onStoryChanged?.();
      showNotice(`Saved changes to "${updatedStory.title}".`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save story changes.');
    } finally {
      setSavingEdit(false);
    }
  };

  const handleConfirmDelete = async (summary: AdminStorySummary) => {
    const key = `${summary.ownerUid}:${summary.storyId}`;
    setBusyKey(key);
    setError(null);
    try {
      await deleteAdminStory(summary.ownerUid, summary.storyId);
      setPendingDeleteKey(null);
      await loadData();
      onStoryChanged?.();
      showNotice(`Deleted "${summary.title}".`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete story.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleRoleToggle = async (target: AdminUserSummary) => {
    const nextRole: UserRole = target.role === 'admin' ? 'user' : 'admin';
    setBusyKey(`user:${target.uid}`);
    setError(null);
    try {
      const updated = await updateAdminUserRole(target.uid, nextRole);
      setUsers((prev) => prev.map((u) => (u.uid === updated.uid ? updated : u)));
      showNotice(
        `${updated.displayName} is now ${updated.role === 'admin' ? 'an Administrator' : 'a Member'}.`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update user role.');
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <section className="space-y-4 pt-4 border-t border-neutral-200 dark:border-[#263042]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <Shield className="w-4 h-4 text-[#1D4ED8] dark:text-[#60A5FA] shrink-0" />
          <h3 className="text-sm font-semibold text-[#111827] dark:text-[#F1F5F9]">
            Administrator Console
          </h3>
        </div>
        <button
          type="button"
          onClick={() => void loadData()}
          disabled={loading}
          className="inline-flex items-center gap-1 text-xs font-medium text-[#1D4ED8] dark:text-[#60A5FA] hover:underline disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-2 border-b border-neutral-200 dark:border-[#263042] pb-2">
        <button
          type="button"
          onClick={() => setTab('stories')}
          className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
            tab === 'stories'
              ? 'bg-[#EFF6FF] dark:bg-[#172554]/60 text-[#1D4ED8] dark:text-[#60A5FA] border border-[#BFDBFE] dark:border-[#1E40AF]/70'
              : 'text-[#4B5563] dark:text-[#CBD5E1] hover:bg-neutral-100 dark:hover:bg-[#1E293B] border border-transparent'
          }`}
        >
          <BookOpen className="w-3.5 h-3.5" />
          All Stories ({stories.length})
        </button>
        <button
          type="button"
          onClick={() => setTab('users')}
          className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
            tab === 'users'
              ? 'bg-[#EFF6FF] dark:bg-[#172554]/60 text-[#1D4ED8] dark:text-[#60A5FA] border border-[#BFDBFE] dark:border-[#1E40AF]/70'
              : 'text-[#4B5563] dark:text-[#CBD5E1] hover:bg-neutral-100 dark:hover:bg-[#1E293B] border border-transparent'
          }`}
        >
          <Users className="w-3.5 h-3.5" />
          Users &amp; Roles ({users.length})
        </button>
        <button
          type="button"
          onClick={() => setTab('skills')}
          className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
            tab === 'skills'
              ? 'bg-[#EFF6FF] dark:bg-[#172554]/60 text-[#1D4ED8] dark:text-[#60A5FA] border border-[#BFDBFE] dark:border-[#1E40AF]/70'
              : 'text-[#4B5563] dark:text-[#CBD5E1] hover:bg-neutral-100 dark:hover:bg-[#1E293B] border border-transparent'
          }`}
        >
          <Sparkles className="w-3.5 h-3.5" />
          AI Skills
        </button>
      </div>

      {error && (
        <div
          role="alert"
          className="px-3 py-2 bg-[#FEF2F2] dark:bg-[#450A0A]/45 border border-[#FECACA] dark:border-[#7F1D1D]/70 rounded-lg flex items-start gap-2 text-xs text-[#991B1B] dark:text-[#FCA5A5]"
        >
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {notice && (
        <div className="px-3 py-2 bg-[#F0FDF4] dark:bg-[#052E16]/45 border border-[#BBF7D0] dark:border-[#14532D]/70 rounded-lg flex items-center gap-2 text-xs text-[#15803D] dark:text-[#4ADE80]">
          <Check className="w-4 h-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      {editing && (
        <div className="p-4 border border-[#BFDBFE] dark:border-[#1E40AF]/70 bg-[#EFF6FF]/40 dark:bg-[#172554]/25 rounded-xl space-y-3">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-semibold text-[#111827] dark:text-[#F1F5F9]">
              Editing Story
            </p>
            <button
              type="button"
              onClick={() => setEditing(null)}
              aria-label="Cancel editing story"
              className="p-1 text-[#6B7280] hover:text-[#111827] dark:hover:text-[#F8FAFC] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="text-[11px] font-medium text-[#4B5563] dark:text-[#CBD5E1]">
                Title
              </label>
              <input
                type="text"
                value={draftTitle}
                onChange={(e) => setDraftTitle(e.target.value)}
                className="w-full px-2.5 py-1.5 text-xs text-[#111827] dark:text-[#F1F5F9] bg-white dark:bg-[#111827] border border-neutral-300 dark:border-[#334155] rounded-lg"
              />
            </div>
            <div className="space-y-1">
              <label className="text-[11px] font-medium text-[#4B5563] dark:text-[#CBD5E1]">
                Universe
              </label>
              <input
                type="text"
                value={draftUniverse}
                onChange={(e) => setDraftUniverse(e.target.value)}
                className="w-full px-2.5 py-1.5 text-xs text-[#111827] dark:text-[#F1F5F9] bg-white dark:bg-[#111827] border border-neutral-300 dark:border-[#334155] rounded-lg"
              />
            </div>
            <div className="space-y-1">
              <label className="text-[11px] font-medium text-[#4B5563] dark:text-[#CBD5E1]">
                Setting
              </label>
              <input
                type="text"
                value={draftSetting}
                onChange={(e) => setDraftSetting(e.target.value)}
                className="w-full px-2.5 py-1.5 text-xs text-[#111827] dark:text-[#F1F5F9] bg-white dark:bg-[#111827] border border-neutral-300 dark:border-[#334155] rounded-lg"
              />
            </div>
            <div className="space-y-1">
              <label className="text-[11px] font-medium text-[#4B5563] dark:text-[#CBD5E1]">
                Tone
              </label>
              <input
                type="text"
                value={draftTone}
                onChange={(e) => setDraftTone(e.target.value)}
                className="w-full px-2.5 py-1.5 text-xs text-[#111827] dark:text-[#F1F5F9] bg-white dark:bg-[#111827] border border-neutral-300 dark:border-[#334155] rounded-lg"
              />
            </div>
          </div>
          <div className="space-y-1">
            <label className="text-[11px] font-medium text-[#4B5563] dark:text-[#CBD5E1]">
              Premise
            </label>
            <textarea
              rows={3}
              value={draftPremise}
              onChange={(e) => setDraftPremise(e.target.value)}
              className="w-full px-2.5 py-1.5 text-xs text-[#111827] dark:text-[#F1F5F9] bg-white dark:bg-[#111827] border border-neutral-300 dark:border-[#334155] rounded-lg resize-y"
            />
          </div>
          <label className="flex items-center gap-2 text-xs text-[#111827] dark:text-[#F1F5F9] cursor-pointer">
            <input
              type="checkbox"
              checked={draftIsPrivate}
              onChange={(e) => setDraftIsPrivate(e.target.checked)}
              className="rounded border-neutral-300 dark:border-[#334155]"
            />
            Mark story as private (hide from public index)
          </label>
          <div className="flex flex-wrap items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setEditing(null)}
              className="px-3 py-1.5 text-xs font-medium text-[#4B5563] dark:text-[#CBD5E1] hover:text-[#111827] dark:hover:text-[#F8FAFC] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={savingEdit}
              onClick={() => void handleSaveEdit()}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-50 rounded-lg cursor-pointer"
            >
              {savingEdit && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              Save Changes
            </button>
          </div>
        </div>
      )}

      {loading && stories.length === 0 && users.length === 0 ? (
        <div className="flex items-center gap-2 text-xs text-[#6B7280] dark:text-[#94A3B8] py-3">
          <Loader2 className="w-4 h-4 animate-spin" />
          Loading records...
        </div>
      ) : tab === 'stories' ? (
        <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
          {stories.length === 0 ? (
            <p className="text-xs text-[#6B7280] dark:text-[#94A3B8] py-2">
              No stories stored in the database yet.
            </p>
          ) : (
            stories.map((s) => {
              const key = `${s.ownerUid}:${s.storyId}`;
              const isConfirming = pendingDeleteKey === key;
              const isBusy = busyKey === key;
              return (
                <div
                  key={key}
                  className="p-3 border border-neutral-200 dark:border-[#263042] rounded-lg bg-white dark:bg-[#111827] flex flex-wrap items-center justify-between gap-2"
                >
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-semibold text-[#111827] dark:text-[#F1F5F9] truncate">
                      {s.title}
                    </p>
                    <p className="text-[11px] text-[#6B7280] dark:text-[#94A3B8] truncate">
                      {s.ownerDisplayName} ({s.ownerEmail}) · {s.turnCount} turns ·{' '}
                      {s.isPrivate ? 'Private' : 'Public'}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    {isConfirming ? (
                      <>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleConfirmDelete(s)}
                          className="px-2.5 py-1 text-[11px] font-medium text-white bg-[#DC2626] hover:bg-[#B91C1C] disabled:opacity-50 rounded-md cursor-pointer"
                        >
                          {isBusy ? 'Deleting...' : 'Confirm Delete'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setPendingDeleteKey(null)}
                          className="px-2 py-1 text-[11px] font-medium text-[#4B5563] dark:text-[#CBD5E1] hover:bg-neutral-100 dark:hover:bg-[#1E293B] rounded-md cursor-pointer"
                        >
                          Cancel
                        </button>
                      </>
                    ) : (
                      <>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleOpenEdit(s)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-[#1D4ED8] dark:text-[#60A5FA] bg-[#EFF6FF] dark:bg-[#172554]/50 hover:bg-[#DBEAFE] dark:hover:bg-[#1E3A8A]/60 rounded-md cursor-pointer"
                        >
                          <Pencil className="w-3 h-3" />
                          Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => setPendingDeleteKey(key)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-[#DC2626] dark:text-[#F87171] bg-[#FEF2F2] dark:bg-[#450A0A]/40 hover:bg-[#FEE2E2] dark:hover:bg-[#7F1D1D]/50 rounded-md cursor-pointer"
                        >
                          <Trash2 className="w-3 h-3" />
                          Delete
                        </button>
                      </>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      ) : tab === 'users' ? (
        <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
          {users.map((u) => {
            const isSelf = user?.uid === u.uid;
            const isBusy = busyKey === `user:${u.uid}`;
            return (
              <div
                key={u.uid}
                className="p-3 border border-neutral-200 dark:border-[#263042] rounded-lg bg-white dark:bg-[#111827] flex flex-wrap items-center justify-between gap-2"
              >
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-semibold text-[#111827] dark:text-[#F1F5F9] truncate">
                    {u.username || u.displayName}{' '}
                    <span className="font-normal text-[#6B7280] dark:text-[#94A3B8]">
                      · {u.role === 'admin' ? 'Administrator' : 'Member'}
                    </span>
                  </p>
                  <p className="text-[11px] text-[#6B7280] dark:text-[#94A3B8] truncate">
                    {u.email} · {u.storyCount} {u.storyCount === 1 ? 'story' : 'stories'}
                  </p>
                </div>
                {!isSelf && (
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void handleRoleToggle(u)}
                    className="px-2.5 py-1 text-[11px] font-medium text-[#111827] dark:text-[#F1F5F9] bg-neutral-100 dark:bg-[#1E293B] hover:bg-neutral-200 dark:hover:bg-[#334155] border border-neutral-300 dark:border-[#334155] rounded-md disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    {isBusy
                      ? 'Updating...'
                      : u.role === 'admin'
                        ? 'Revoke Admin'
                        : 'Make Admin'}
                  </button>
                )}
              </div>
            );
          })}
        </div>
      ) : (
        <AiSkillsPanel mode="system" />
      )}
    </section>
  );
};
