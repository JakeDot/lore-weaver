import React, { useState } from 'react';
import { Loader2, LogIn, UserPlus } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';

interface AuthCredentialsFormProps {
  compact?: boolean;
  initialMode?: 'login' | 'register';
  submitLabel?: string;
}

export const AuthCredentialsForm: React.FC<AuthCredentialsFormProps> = ({
  compact = false,
  initialMode = 'login',
  submitLabel,
}) => {
  const {
    signInWithEmail,
    registerWithEmail,
    isSigningIn,
    authError,
    clearAuthError,
  } = useAuth();

  const [mode, setMode] = useState<'login' | 'register'>(initialMode);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [username, setUsername] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);

  const displayedError = localError || authError;

  const switchMode = (next: 'login' | 'register') => {
    setMode(next);
    setLocalError(null);
    clearAuthError();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    clearAuthError();

    const trimmedEmail = email.trim();
    if (!trimmedEmail || !trimmedEmail.includes('@')) {
      setLocalError('Please enter a valid email address.');
      return;
    }
    if (mode === 'register' && password.trim().length < 8) {
      setLocalError('Password must be at least 8 characters.');
      return;
    }
    if (!password || !password.trim()) {
      setLocalError('Please enter your password.');
      return;
    }

    if (mode === 'register') {
      await registerWithEmail(trimmedEmail, password, username.trim() || undefined);
    } else {
      await signInWithEmail(trimmedEmail, password);
    }
  };

  return (
    <form noValidate onSubmit={(e) => void handleSubmit(e)} className={compact ? 'space-y-2.5' : 'space-y-3'}>
      <div className="inline-flex rounded border border-[#E5E0D8] dark:border-[#34302A] bg-[#F3EFE9] dark:bg-[#1E1C19] p-0.5 text-xs font-sans">
        <button
          type="button"
          onClick={() => switchMode('login')}
          className={`px-3 py-1 rounded transition-colors ${
            mode === 'login'
              ? 'bg-[#FFFFFF] dark:bg-[#2B2823] text-[#1A1A1A] dark:text-[#EFEAE2] font-medium shadow-xs'
              : 'text-[#6B6B6B] dark:text-[#9A938A] hover:text-[#1A1A1A] dark:hover:text-[#EFEAE2]'
          }`}
        >
          Sign In
        </button>
        <button
          type="button"
          onClick={() => switchMode('register')}
          className={`px-3 py-1 rounded transition-colors ${
            mode === 'register'
              ? 'bg-[#FFFFFF] dark:bg-[#2B2823] text-[#1A1A1A] dark:text-[#EFEAE2] font-medium shadow-xs'
              : 'text-[#6B6B6B] dark:text-[#9A938A] hover:text-[#1A1A1A] dark:hover:text-[#EFEAE2]'
          }`}
        >
          Create Account
        </button>
      </div>

      {displayedError && (
        <div
          role="alert"
          className="text-xs font-sans text-[#7F1D1D] dark:text-[#FCA5A5] bg-[#FEF2F2] dark:bg-[#3A1E1E] border border-[#FECACA] dark:border-[#5C2B2B] px-3 py-2 rounded"
        >
          {displayedError}
        </div>
      )}

      <div className="space-y-2">
        {mode === 'register' && (
          <div>
            <label
              htmlFor="auth-username"
              className="block text-[11px] font-sans uppercase tracking-wider text-[#6B6B6B] dark:text-[#9A938A] mb-1"
            >
              Pen Name (optional)
            </label>
            <input
              id="auth-username"
              type="text"
              autoComplete="nickname"
              maxLength={40}
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="e.g. Elena Vance"
              className="w-full px-3 py-2 text-sm font-sans bg-[#FAF8F5] dark:bg-[#1E1C19] border border-[#E5E0D8] dark:border-[#34302A] rounded text-[#1A1A1A] dark:text-[#EFEAE2] focus:outline-none focus:border-[#8B4513] dark:focus:border-[#C87D55]"
            />
          </div>
        )}

        <div>
          <label
            htmlFor="auth-email"
            className="block text-[11px] font-sans uppercase tracking-wider text-[#6B6B6B] dark:text-[#9A938A] mb-1"
          >
            Email
          </label>
          <input
            id="auth-email"
            type="email"
            autoComplete="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="author@example.com"
            className="w-full px-3 py-2 text-sm font-sans bg-[#FAF8F5] dark:bg-[#1E1C19] border border-[#E5E0D8] dark:border-[#34302A] rounded text-[#1A1A1A] dark:text-[#EFEAE2] focus:outline-none focus:border-[#8B4513] dark:focus:border-[#C87D55]"
          />
        </div>

        <div>
          <label
            htmlFor="auth-password"
            className="block text-[11px] font-sans uppercase tracking-wider text-[#6B6B6B] dark:text-[#9A938A] mb-1"
          >
            Password
          </label>
          <input
            id="auth-password"
            type="password"
            autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
            required
            minLength={mode === 'register' ? 8 : 1}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder={mode === 'register' ? 'At least 8 characters' : 'Your password'}
            className="w-full px-3 py-2 text-sm font-sans bg-[#FAF8F5] dark:bg-[#1E1C19] border border-[#E5E0D8] dark:border-[#34302A] rounded text-[#1A1A1A] dark:text-[#EFEAE2] focus:outline-none focus:border-[#8B4513] dark:focus:border-[#C87D55]"
          />
        </div>
      </div>

      <button
        type="submit"
        disabled={isSigningIn}
        className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-sans font-medium uppercase tracking-wider text-white bg-[#1A1A1A] dark:bg-[#EFEAE2] dark:text-[#1A1816] hover:bg-[#333333] dark:hover:bg-[#E0D9CE] rounded transition-colors disabled:opacity-50"
      >
        {isSigningIn ? (
          <Loader2 className="w-3.5 h-3.5 animate-spin" />
        ) : mode === 'register' ? (
          <UserPlus className="w-3.5 h-3.5" />
        ) : (
          <LogIn className="w-3.5 h-3.5" />
        )}
        {isSigningIn
          ? mode === 'register'
            ? 'Creating Account...'
            : 'Signing In...'
          : submitLabel || (mode === 'register' ? 'Create Account' : 'Sign In')}
      </button>
    </form>
  );
};
