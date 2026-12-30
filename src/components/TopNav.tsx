import React from 'react';
import { GitBranch, LogIn, Monitor, Moon, Settings, Sun, User as UserIcon } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import type { ResolvedTheme, ThemeMode } from '../hooks/useTheme';

export type WorkspaceTab =
  | 'discover'
  | 'story'
  | 'chapters'
  | 'characters'
  | 'cross-index'
  | 'save-points';

interface TopNavProps {
  activeTab: WorkspaceTab;
  onSelectTab: (tab: WorkspaceTab) => void;
  onOpenNewStory: () => void;
  onOpenStudioSettings: () => void;
  onOpenAccountSettings: () => void;
  onOpenGitServer?: () => void;
  accountUsername?: string;
  themeMode?: ThemeMode;
  resolvedTheme?: ResolvedTheme;
  onCycleThemeMode?: () => void;
}

const NAV_ITEMS: Array<{ id: WorkspaceTab; label: string }> = [
  { id: 'discover', label: 'Discover' },
  { id: 'story', label: 'Story' },
  { id: 'chapters', label: 'Chapters' },
  { id: 'characters', label: 'Characters' },
  { id: 'cross-index', label: 'Cross-Index' },
  { id: 'save-points', label: 'Save Points' },
];

export const TopNav: React.FC<TopNavProps> = ({
  activeTab,
  onSelectTab,
  onOpenNewStory,
  onOpenStudioSettings,
  onOpenAccountSettings,
  onOpenGitServer,
  accountUsername,
  themeMode = 'system',
  resolvedTheme = 'light',
  onCycleThemeMode,
}) => {
  const { user } = useAuth();
  const profilePhotoURL = user?.customPhotoURL || user?.photoURL;

  const accountTooltip = user
    ? `Account (${accountUsername || user.displayName || 'Signed in'})`
    : accountUsername
      ? `Account (${accountUsername})`
      : 'Account & Sign In';

  const nextThemeLabel =
    themeMode === 'system' ? 'Light' : themeMode === 'light' ? 'Dark' : 'System';
  const themeTooltip =
    themeMode === 'system'
      ? `Theme: System (${resolvedTheme === 'dark' ? 'Dark' : 'Light'}) — switch to ${nextThemeLabel}`
      : `Theme: ${themeMode === 'dark' ? 'Dark' : 'Light'} — switch to ${nextThemeLabel}`;

  return (
    <header className="sticky top-0 z-30 bg-white dark:bg-[#111827] border-b border-neutral-200 dark:border-[#263042]">
      <div className="max-w-[1320px] mx-auto px-4 sm:px-8 min-h-16 py-2 md:py-0 flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5">
        {/* Zone 1: Single text element wordmark */}
        <button
          type="button"
          onClick={() => onSelectTab('discover')}
          className="font-editorial text-xl font-semibold tracking-tight text-[#111827] dark:text-[#F1F5F9] whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8] dark:focus-visible:ring-[#60A5FA] rounded-sm"
        >
          Lore Weaver
        </button>

        {/* Zone 2: Navigation links */}
        <nav
          aria-label="Primary Workspace"
          className="order-3 w-full md:order-none md:w-auto flex flex-wrap items-center gap-x-4 gap-y-1 sm:gap-x-6 min-w-0"
        >
          {NAV_ITEMS.map((item) => {
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectTab(item.id)}
                className={`relative py-2 md:py-5 text-sm font-medium transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8] dark:focus-visible:ring-[#60A5FA] ${
                  isActive
                    ? 'text-[#111827] dark:text-[#F1F5F9]'
                    : 'text-[#6B7280] dark:text-[#94A3B8] hover:text-[#111827] dark:hover:text-[#F1F5F9]'
                }`}
              >
                {item.label}
                {isActive && (
                  <span
                    aria-hidden="true"
                    className="absolute inset-x-0 bottom-0 h-0.5 bg-[#1D4ED8] dark:bg-[#60A5FA]"
                  />
                )}
              </button>
            );
          })}
        </nav>

        {/* Zone 3: Theme Toggle, Studio Settings Gear, Icon-only Account Button & New Story */}
        <div className="flex flex-wrap items-center gap-2 min-w-0 max-w-full">
          {onCycleThemeMode && (
            <button
              type="button"
              onClick={onCycleThemeMode}
              aria-label={themeTooltip}
              title={themeTooltip}
              data-testid="theme-toggle-btn"
              className="p-2 text-[#4B5563] dark:text-[#CBD5E1] hover:text-[#111827] dark:hover:text-[#F1F5F9] bg-white dark:bg-[#161E2E] hover:bg-neutral-50 dark:hover:bg-[#1F2937] border border-neutral-300 dark:border-[#334155] rounded-lg transition-colors shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8] dark:focus-visible:ring-[#60A5FA] cursor-pointer"
            >
              {themeMode === 'system' ? (
                <Monitor className="w-4 h-4" />
              ) : themeMode === 'dark' ? (
                <Moon className="w-4 h-4 text-[#60A5FA]" />
              ) : (
                <Sun className="w-4 h-4" />
              )}
            </button>
          )}
          {onOpenGitServer && (
            <button
              type="button"
              onClick={onOpenGitServer}
              aria-label="Git server and content hashes"
              title="Git server & /<git-hash> links"
              data-testid="git-server-btn"
              className="inline-flex items-center gap-1.5 px-2.5 py-2 text-xs font-medium text-[#4B5563] dark:text-[#CBD5E1] hover:text-[#111827] dark:hover:text-[#F1F5F9] bg-white dark:bg-[#161E2E] hover:bg-neutral-50 dark:hover:bg-[#1F2937] border border-neutral-300 dark:border-[#334155] rounded-lg transition-colors shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8] dark:focus-visible:ring-[#60A5FA] cursor-pointer"
            >
              <GitBranch className="w-3.5 h-3.5 text-[#1D4ED8] dark:text-[#60A5FA]" />
              <span className="hidden sm:inline">Git</span>
            </button>
          )}
          <button
            type="button"
            onClick={onOpenStudioSettings}
            aria-label="Studio settings"
            title="Studio settings"
            className="p-2 text-[#4B5563] dark:text-[#CBD5E1] hover:text-[#111827] dark:hover:text-[#F1F5F9] bg-white dark:bg-[#161E2E] hover:bg-neutral-50 dark:hover:bg-[#1F2937] border border-neutral-300 dark:border-[#334155] rounded-lg transition-colors shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8] dark:focus-visible:ring-[#60A5FA] cursor-pointer"
          >
            <Settings className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={onOpenAccountSettings}
            aria-label={accountTooltip}
            title={accountTooltip}
            data-testid="account-icon-btn"
            className="p-2 text-[#4B5563] dark:text-[#CBD5E1] hover:text-[#111827] dark:hover:text-[#F1F5F9] bg-white dark:bg-[#161E2E] hover:bg-neutral-50 dark:hover:bg-[#1F2937] border border-neutral-300 dark:border-[#334155] rounded-lg transition-colors shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8] dark:focus-visible:ring-[#60A5FA] cursor-pointer"
          >
            {profilePhotoURL ? (
              <img
                src={profilePhotoURL}
                alt=""
                aria-hidden="true"
                referrerPolicy="no-referrer"
                className="w-5 h-5 rounded-full object-cover"
              />
            ) : user ? (
              <UserIcon className="w-4 h-4 text-[#1D4ED8] dark:text-[#60A5FA]" />
            ) : (
              <LogIn className="w-4 h-4 text-[#1D4ED8] dark:text-[#60A5FA]" />
            )}
          </button>
          <button
            type="button"
            onClick={onOpenNewStory}
            className="px-4 py-2 text-sm font-medium text-white bg-[#1D4ED8] dark:bg-[#2563EB] hover:bg-[#1E40AF] dark:hover:bg-[#1D4ED8] rounded-lg transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8] dark:focus-visible:ring-[#60A5FA] focus-visible:ring-offset-2 dark:focus-visible:ring-offset-[#111827]"
          >
            New Story
          </button>
        </div>
      </div>
    </header>
  );
};
