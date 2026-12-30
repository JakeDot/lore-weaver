import React, { useEffect, useState } from 'react';
import { AuthCredentialsForm } from './AuthCredentialsForm';
import { useAuth } from '../contexts/AuthContext';
import { apiRequest } from '../utils/api';

export const CliDeviceAuthorization: React.FC = () => {
  const { authReady, databaseConfigured, user } = useAuth();
  const [userCode] = useState(() => {
    const params = new URLSearchParams(window.location.search);
    return (params.get('user_code') || '').toUpperCase();
  });
  useEffect(() => {
    window.history.replaceState(null, '', '/cli/authorize');
  }, []);
  const [status, setStatus] = useState<'idle' | 'authorizing' | 'authorized' | 'error'>('idle');
  const [error, setError] = useState('');

  const authorize = async () => {
    setStatus('authorizing');
    setError('');
    try {
      await apiRequest('POST', '/api/auth/cli/device/authorize', { userCode });
      setStatus('authorized');
    } catch (err) {
      setStatus('error');
      setError(err instanceof Error ? err.message : 'Unable to authorize Snape CLI.');
    }
  };

  return (
    <main className="flex min-h-screen items-center justify-center bg-[#F7F5F0] px-4 py-10 text-[#25231F] dark:bg-[#171614] dark:text-[#F1EEE7]">
      <section className="w-full max-w-lg rounded-2xl border border-[#DED9CE] bg-white p-6 shadow-xl dark:border-[#38352F] dark:bg-[#211F1B] sm:p-8">
        <p className="text-xs font-semibold uppercase tracking-[0.2em] text-[#81796C]">
          Lore Weaver · Snape CLI
        </p>
        <h1 className="mt-3 text-2xl font-semibold">Authorize command-line access</h1>
        {!userCode || !/^[A-Z0-9-]{8,12}$/.test(userCode) ? (
          <p className="mt-5 text-sm text-red-700 dark:text-red-300">
            This authorization link is missing a valid code. Start `snape auth login` again.
          </p>
        ) : status === 'authorized' ? (
          <div className="mt-5 space-y-3">
            <p className="text-sm">Snape CLI is authorized as {user?.email}.</p>
            <p className="text-sm text-[#81796C]">Return to the terminal to finish signing in.</p>
          </div>
        ) : !authReady ? (
          <p className="mt-5 text-sm">Loading your Lore Weaver account…</p>
        ) : !databaseConfigured ? (
          <p className="mt-5 text-sm text-red-700 dark:text-red-300">
            Account services are not configured on this Lore Weaver server.
          </p>
        ) : !user ? (
          <div className="mt-5">
            <p className="mb-4 text-sm">
              Sign in to the Lore Weaver account you want to use with Snape CLI.
            </p>
            <AuthCredentialsForm compact initialMode="login" submitLabel="Sign In to Authorize" />
          </div>
        ) : (
          <div className="mt-5 space-y-5">
            <div className="rounded-xl bg-[#F3F0E9] p-4 dark:bg-[#2C2923]">
              <p className="text-sm">Signed in as <strong>{user.email}</strong></p>
              <p className="mt-3 text-xs uppercase tracking-wider text-[#81796C]">Enter this code in your terminal</p>
              <p className="mt-1 font-mono text-2xl font-semibold tracking-widest">{userCode}</p>
            </div>
            <p className="text-sm">
              This grants Snape CLI access as your account until you log out from the CLI or the session expires.
            </p>
            {error && <p role="alert" className="text-sm text-red-700 dark:text-red-300">{error}</p>}
            <button
              type="button"
              onClick={() => void authorize()}
              disabled={status === 'authorizing'}
              className="w-full rounded-lg bg-[#514537] px-4 py-3 text-sm font-semibold text-white disabled:opacity-60 dark:bg-[#D3B991] dark:text-[#211F1B]"
            >
              {status === 'authorizing' ? 'Authorizing…' : 'Authorize Snape CLI'}
            </button>
          </div>
        )}
      </section>
    </main>
  );
};
