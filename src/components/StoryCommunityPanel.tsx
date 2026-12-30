import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Loader2,
  ShieldCheck,
  Trash2,
  UserPlus,
  Users,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { StoryMember, StoryRole } from '../types/story';

interface StoryCommunityPanelProps {
  publicStoryId: string;
  ownerDisplayName: string;
  commentModerationEnabled: boolean;
  pendingCount: number;
  canManageSettings: boolean;
  canAssignAuthor: boolean;
  initialMembers?: StoryMember[];
  onToggleModeration: (enabled: boolean) => Promise<void>;
  onMembersUpdated?: (members: StoryMember[]) => void;
}

const ROLE_LABELS: Record<StoryRole, string> = {
  author: 'Co-Author',
  moderator: 'Moderator',
  subscriber: 'Subscriber',
};

export const StoryCommunityPanel: React.FC<StoryCommunityPanelProps> = ({
  publicStoryId,
  ownerDisplayName,
  commentModerationEnabled,
  pendingCount,
  canManageSettings,
  canAssignAuthor,
  initialMembers = [],
  onToggleModeration,
  onMembersUpdated,
}) => {
  const { listStoryMembers, assignStoryMember, removeStoryMember } = useAuth();
  const [members, setMembers] = useState<StoryMember[]>(initialMembers);
  const [emailInput, setEmailInput] = useState('');
  const [roleInput, setRoleInput] = useState<StoryRole>('moderator');
  const [toggling, setToggling] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const noticeTimerRef = useRef<number | null>(null);

  useEffect(() => {
    setMembers(initialMembers);
  }, [initialMembers]);

  useEffect(() => {
    setError(null);
    setNotice(null);
  }, [publicStoryId]);

  useEffect(() => {
    if (!canAssignAuthor && roleInput === 'author') {
      setRoleInput('moderator');
    }
  }, [canAssignAuthor, roleInput]);

  useEffect(() => {
    return () => {
      if (noticeTimerRef.current !== null) {
        window.clearTimeout(noticeTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!canManageSettings) return;
    let active = true;
    void listStoryMembers(publicStoryId)
      .then((list) => {
        if (active) setMembers(list);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [canManageSettings, listStoryMembers, publicStoryId]);

  const showNotice = (msg: string) => {
    if (noticeTimerRef.current !== null) {
      window.clearTimeout(noticeTimerRef.current);
    }
    setNotice(msg);
    noticeTimerRef.current = window.setTimeout(() => {
      setNotice((curr) => (curr === msg ? null : curr));
      noticeTimerRef.current = null;
    }, 2600);
  };

  const handleToggle = async () => {
    if (!canManageSettings || toggling) return;
    setError(null);
    setToggling(true);
    try {
      await onToggleModeration(!commentModerationEnabled);
      showNotice(
        !commentModerationEnabled
          ? 'Comment moderation enabled. New reader comments now require approval.'
          : 'Comment moderation turned off. New comments appear immediately.',
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update moderation setting.');
    } finally {
      setToggling(false);
    }
  };

  const handleAddMember = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanedEmail = emailInput.trim().toLowerCase();
    if (!cleanedEmail || busy) return;
    setError(null);
    setBusy(true);
    try {
      const next = await assignStoryMember(publicStoryId, cleanedEmail, roleInput);
      setMembers(next);
      onMembersUpdated?.(next);
      setEmailInput('');
      showNotice(`Assigned ${ROLE_LABELS[roleInput]} role to ${cleanedEmail}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to assign story role.');
    } finally {
      setBusy(false);
    }
  };

  const handleRemoveMember = async (target: StoryMember) => {
    if (busy) return;
    setError(null);
    setBusy(true);
    try {
      const next = await removeStoryMember(publicStoryId, target.uid);
      setMembers(next);
      onMembersUpdated?.(next);
      showNotice(`Removed ${target.displayName} from story roles.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to remove story member.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section
      aria-label="Story roles and moderation controls"
      className="bg-white dark:bg-[#111827] border border-neutral-200 dark:border-[#263042] rounded-xl p-5 sm:p-6 space-y-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-neutral-200 dark:border-[#263042]">
        <div className="flex items-center gap-2 min-w-0">
          <ShieldCheck className="w-4 h-4 text-[#1D4ED8] dark:text-[#60A5FA] shrink-0" />
          <h2 className="text-sm font-semibold text-[#111827] dark:text-[#F1F5F9]">
            Story Moderation &amp; Roles
          </h2>
          {pendingCount > 0 && (
            <span className="text-xs font-medium text-[#B45309] dark:text-[#FBBF24]">
              · {pendingCount} pending {pendingCount === 1 ? 'comment' : 'comments'}
            </span>
          )}
        </div>

        <label
          className={`inline-flex items-center gap-2 text-xs font-medium ${
            canManageSettings
              ? 'text-[#111827] dark:text-[#F1F5F9] cursor-pointer'
              : 'text-[#6B7280] dark:text-[#94A3B8]'
          }`}
        >
          <input
            type="checkbox"
            checked={commentModerationEnabled}
            disabled={!canManageSettings || toggling}
            onChange={() => void handleToggle()}
            className="rounded border-neutral-300 dark:border-[#334155] text-[#1D4ED8] dark:text-[#60A5FA]"
          />
          <span>
            {toggling
              ? 'Updating...'
              : 'Require approval before comments appear publicly'}
          </span>
        </label>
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

      {canManageSettings && (
        <div className="space-y-4">
          <form noValidate onSubmit={handleAddMember} className="flex flex-wrap items-end gap-2.5">
            <div className="flex-1 min-w-[200px] space-y-1">
              <label
                htmlFor={`story-member-email-${publicStoryId}`}
                className="block text-[11px] font-medium text-[#4B5563] dark:text-[#CBD5E1]"
              >
                Assign Role by Account Email
              </label>
              <input
                id={`story-member-email-${publicStoryId}`}
                type="email"
                value={emailInput}
                onChange={(e) => setEmailInput(e.target.value)}
                placeholder="reader@example.com"
                className="w-full px-3 py-1.5 text-xs text-[#111827] dark:text-[#F1F5F9] bg-white dark:bg-[#111827] border border-neutral-300 dark:border-[#334155] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1D4ED8] dark:focus:ring-[#60A5FA]"
              />
            </div>

            <div className="space-y-1">
              <label
                htmlFor={`story-member-role-${publicStoryId}`}
                className="block text-[11px] font-medium text-[#4B5563] dark:text-[#CBD5E1]"
              >
                Story Role
              </label>
              <select
                id={`story-member-role-${publicStoryId}`}
                value={roleInput}
                onChange={(e) => setRoleInput(e.target.value as StoryRole)}
                className="px-2.5 py-1.5 text-xs text-[#111827] dark:text-[#F1F5F9] bg-white dark:bg-[#111827] border border-neutral-300 dark:border-[#334155] rounded-lg"
              >
                <option value="moderator">Moderator</option>
                <option value="subscriber">Subscriber</option>
                {canAssignAuthor && <option value="author">Co-Author</option>}
              </select>
            </div>

            <button
              type="submit"
              disabled={!emailInput.trim() || busy}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-50 rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
            >
              {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <UserPlus className="w-3.5 h-3.5" />}
              Assign Role
            </button>
          </form>

          <div className="space-y-2">
            <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#6B7280] dark:text-[#94A3B8]">
              <Users className="w-3.5 h-3.5" />
              Assigned Story Team
            </p>
            <div className="divide-y divide-neutral-200 dark:divide-[#263042] border border-neutral-200 dark:border-[#263042] rounded-lg bg-neutral-50/60 dark:bg-[#161E2E]/60">
              <div className="px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-medium text-[#111827] dark:text-[#F1F5F9]">
                  {ownerDisplayName}
                </span>
                <span className="text-[11px] font-medium text-[#1D4ED8] dark:text-[#60A5FA]">
                  Primary Author
                </span>
              </div>
              {members.map((m) => (
                <div
                  key={m.uid}
                  className="px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs"
                >
                  <div className="min-w-0 flex-1">
                    <span className="font-medium text-[#111827] dark:text-[#F1F5F9]">
                      {m.displayName}
                    </span>
                    {m.email && (
                      <span className="text-[#6B7280] dark:text-[#94A3B8] ml-1.5">
                        ({m.email})
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="text-[11px] text-[#4B5563] dark:text-[#CBD5E1]">
                      {ROLE_LABELS[m.role]}
                    </span>
                    {(m.role !== 'author' || canAssignAuthor) && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleRemoveMember(m)}
                        aria-label={`Remove ${m.displayName}`}
                        className="inline-flex items-center gap-1 px-2 py-1 text-[11px] text-[#DC2626] dark:text-[#F87171] hover:bg-[#FEF2F2] dark:hover:bg-[#450A0A]/40 rounded-md cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" />
                        Remove
                      </button>
                    )}
                  </div>
                </div>
              ))}
              {members.length === 0 && (
                <p className="px-3 py-2 text-xs text-[#6B7280] dark:text-[#94A3B8]">
                  No co-authors, moderators, or special subscribers assigned yet.
                </p>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
