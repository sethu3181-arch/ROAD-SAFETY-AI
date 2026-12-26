import React, { useState } from 'react';
import { Shield, Lock, UserPlus, LogIn, KeyRound, AlertTriangle } from 'lucide-react';
import { signInWithGoogle } from '../lib/firebase.ts';
import { apiFetch, setSessionToken } from '../lib/api.ts';
import type { UserProfile } from '../types.ts';

interface AuthViewProps {
  adminClaimed: boolean;
  initialAdminUsername: string;
  onAuthenticated: (user: UserProfile) => void;
}

type AuthTab = 'login' | 'register' | 'setup';

export const AuthView: React.FC<AuthViewProps> = ({
  adminClaimed,
  initialAdminUsername,
  onAuthenticated,
}) => {
  const [tab, setTab] = useState<AuthTab>('login');
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [username, setUsername] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const data = await apiFetch<{ token: string; user: UserProfile }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ identifier, password }),
      });
      setSessionToken(data.token);
      onAuthenticated(data.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to sign in.');
    } finally {
      setLoading(false);
    }
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const data = await apiFetch<{ token: string; user: UserProfile }>('/api/auth/register', {
        method: 'POST',
        body: JSON.stringify({
          displayName,
          email,
          username: username.trim() || undefined,
          password,
        }),
      });
      setSessionToken(data.token);
      onAuthenticated(data.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Registration failed.');
    } finally {
      setLoading(false);
    }
  };

  const handleClaimAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const data = await apiFetch<{ token: string; user: UserProfile }>('/api/auth/claim-admin', {
        method: 'POST',
        body: JSON.stringify({
          username: username || initialAdminUsername,
          email,
          displayName,
          password,
        }),
      });
      setSessionToken(data.token);
      onAuthenticated(data.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Administrator setup failed.');
    } finally {
      setLoading(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setError(null);
    setLoading(true);
    try {
      await signInWithGoogle();
      setSessionToken(null);
      const me = await apiFetch<{ user: UserProfile }>('/api/auth/me');
      onAuthenticated(me.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Google sign-in could not be completed.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#0B0C0E] text-[#F4F4F5] grid lg:grid-cols-12">
      {/* Left Brand / Road Safety Panel */}
      <div className="lg:col-span-6 flex flex-col justify-between p-8 md:p-14 border-b lg:border-b-0 lg:border-r border-[#262A31] bg-[#0B0C0E]">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-lg bg-[#FACC15] flex items-center justify-center text-[#0B0C0E]">
            <Shield className="w-6 h-6" strokeWidth={2.5} />
          </div>
          <span className="font-display text-xl font-bold tracking-tight text-white">
            RoadShield AI
          </span>
        </div>

        <div className="py-12 lg:py-0 max-w-xl">
          <p className="text-sm font-medium text-[#FACC15] mb-3 tracking-wide">
            Navigate Smart. Drive Safe.
          </p>
          <h1 className="font-display text-4xl md:text-5xl font-bold text-white leading-[1.1] tracking-tight mb-5" style={{ textWrap: 'balance' }}>
            Every Road. Every Turn. Every Life Matters.
          </h1>
          <p className="text-base text-[#A1A1AA] leading-relaxed max-w-md">
            Your intelligent road safety companion — uniting live navigation, consent-based
            Guardian Network conflict awareness, and transparent road-safety engineering in one
            connected platform.
          </p>

          <div className="mt-10 grid grid-cols-2 gap-6 pt-8 border-t border-[#262A31]">
            <div>
              <p className="text-sm font-semibold text-white">Driver Companion</p>
              <p className="text-xs text-[#A1A1AA] mt-1 leading-relaxed">
                Immediate GPS awareness, route-specific warnings, historical evidence alerts, and
                real-time Guardian protection.
              </p>
            </div>
            <div>
              <p className="text-sm font-semibold text-white">Engineering Platform</p>
              <p className="text-xs text-[#A1A1AA] mt-1 leading-relaxed">
                Hidden Risk Screener, separate Evidence Confidence, field verification, IRC
                catalogue, BOQ, and budget prioritisation.
              </p>
            </div>
          </div>
        </div>

        <p className="text-xs text-[#71717A]">
          New accounts default to Driver access. Privileged roles are assigned only by an
          authorized administrator.
        </p>
      </div>

      {/* Right Authentication Form Panel */}
      <div className="lg:col-span-6 flex items-center justify-center p-6 md:p-12 bg-[#101215]">
        <div className="w-full max-w-md">
          <div className="mb-8">
            <h2 className="font-display text-2xl font-semibold text-white">
              {tab === 'login'
                ? 'Sign in to RoadShield AI'
                : tab === 'register'
                  ? 'Create Driver Account'
                  : 'Initial Administrator Setup'}
            </h2>
            <p className="text-sm text-[#A1A1AA] mt-1">
              {tab === 'login'
                ? 'Access live road safety guidance or your authorized workspace.'
                : tab === 'register'
                  ? 'All new registrations start with standard Driver permissions.'
                  : `Claim the one-time initial administrator account (${initialAdminUsername}).`}
            </p>
          </div>

          {/* Segmented Auth Tabs */}
          <div className="flex items-center gap-1 p-1 bg-[#181B20] border border-[#262A31] rounded-lg mb-6">
            <button
              type="button"
              onClick={() => {
                setTab('login');
                setError(null);
              }}
              className={`flex-1 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                tab === 'login'
                  ? 'bg-[#FACC15] text-[#0B0C0E]'
                  : 'text-[#A1A1AA] hover:text-white'
              }`}
            >
              Sign In
            </button>
            <button
              type="button"
              onClick={() => {
                setTab('register');
                setError(null);
              }}
              className={`flex-1 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                tab === 'register'
                  ? 'bg-[#FACC15] text-[#0B0C0E]'
                  : 'text-[#A1A1AA] hover:text-white'
              }`}
            >
              Create Account
            </button>
            {!adminClaimed && (
              <button
                type="button"
                onClick={() => {
                  setTab('setup');
                  setUsername(initialAdminUsername);
                  setError(null);
                }}
                className={`flex-1 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  tab === 'setup'
                    ? 'bg-[#FACC15] text-[#0B0C0E]'
                    : 'text-[#A1A1AA] hover:text-white'
                }`}
              >
                Admin Setup
              </button>
            )}
          </div>

          {error && (
            <div
              role="alert"
              className="mb-5 p-3 rounded-lg bg-[#2A1515] border border-[#5C2424] text-[#FCA5A5] text-sm flex items-start gap-2.5"
            >
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {tab === 'login' && (
            <form onSubmit={handleLogin} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-[#D4D4D8] mb-1.5">
                  Email or Username
                </label>
                <input
                  type="text"
                  required
                  autoComplete="username"
                  value={identifier}
                  onChange={(e) => setIdentifier(e.target.value)}
                  placeholder="name@example.com"
                  className="w-full h-11 px-3.5 rounded-lg bg-[#181B20] border border-[#2C3038] text-white placeholder-[#71717A] text-sm focus:outline-none focus:border-[#FACC15]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#D4D4D8] mb-1.5">
                  Password
                </label>
                <input
                  type="password"
                  required
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter your password"
                  className="w-full h-11 px-3.5 rounded-lg bg-[#181B20] border border-[#2C3038] text-white placeholder-[#71717A] text-sm focus:outline-none focus:border-[#FACC15]"
                />
              </div>
              <button
                type="submit"
                disabled={loading}
                className="w-full h-11 rounded-lg bg-[#FACC15] hover:bg-[#EAB308] text-[#0B0C0E] font-semibold text-sm flex items-center justify-center gap-2 transition-colors disabled:opacity-60"
              >
                <LogIn className="w-4 h-4" />
                {loading ? 'Signing in...' : 'Sign In'}
              </button>
            </form>
          )}

          {tab === 'register' && (
            <form onSubmit={handleRegister} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-[#D4D4D8] mb-1.5">
                  Full Name
                </label>
                <input
                  type="text"
                  required
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="Your full name"
                  className="w-full h-11 px-3.5 rounded-lg bg-[#181B20] border border-[#2C3038] text-white placeholder-[#71717A] text-sm focus:outline-none focus:border-[#FACC15]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#D4D4D8] mb-1.5">
                  Email Address
                </label>
                <input
                  type="email"
                  required
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                  className="w-full h-11 px-3.5 rounded-lg bg-[#181B20] border border-[#2C3038] text-white placeholder-[#71717A] text-sm focus:outline-none focus:border-[#FACC15]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#D4D4D8] mb-1.5">
                  Username (optional)
                </label>
                <input
                  type="text"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="Choose a username"
                  className="w-full h-11 px-3.5 rounded-lg bg-[#181B20] border border-[#2C3038] text-white placeholder-[#71717A] text-sm focus:outline-none focus:border-[#FACC15]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#D4D4D8] mb-1.5">
                  Password (minimum 8 characters)
                </label>
                <input
                  type="password"
                  required
                  minLength={8}
                  autoComplete="new-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Create a strong password"
                  className="w-full h-11 px-3.5 rounded-lg bg-[#181B20] border border-[#2C3038] text-white placeholder-[#71717A] text-sm focus:outline-none focus:border-[#FACC15]"
                />
              </div>
              <button
                type="submit"
                disabled={loading}
                className="w-full h-11 rounded-lg bg-[#FACC15] hover:bg-[#EAB308] text-[#0B0C0E] font-semibold text-sm flex items-center justify-center gap-2 transition-colors disabled:opacity-60"
              >
                <UserPlus className="w-4 h-4" />
                {loading ? 'Creating account...' : 'Create Driver Account'}
              </button>
            </form>
          )}

          {tab === 'setup' && !adminClaimed && (
            <form onSubmit={handleClaimAdmin} className="space-y-4">
              <div className="p-3 rounded-lg bg-[#1D1A0E] border border-[#524315] text-xs text-[#FDE047] flex items-start gap-2">
                <KeyRound className="w-4 h-4 shrink-0 mt-0.5" />
                <span>
                  This one-time setup securely hashes your chosen password and locks permanently
                  once completed.
                </span>
              </div>
              <div>
                <label className="block text-xs font-medium text-[#D4D4D8] mb-1.5">
                  Configured Admin Username
                </label>
                <input
                  type="text"
                  required
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  className="w-full h-11 px-3.5 rounded-lg bg-[#181B20] border border-[#2C3038] text-white text-sm focus:outline-none focus:border-[#FACC15]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#D4D4D8] mb-1.5">
                  Full Name
                </label>
                <input
                  type="text"
                  required
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="Vetrivel"
                  className="w-full h-11 px-3.5 rounded-lg bg-[#181B20] border border-[#2C3038] text-white placeholder-[#71717A] text-sm focus:outline-none focus:border-[#FACC15]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#D4D4D8] mb-1.5">
                  Email Address
                </label>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="admin@roadshield.local"
                  className="w-full h-11 px-3.5 rounded-lg bg-[#181B20] border border-[#2C3038] text-white placeholder-[#71717A] text-sm focus:outline-none focus:border-[#FACC15]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#D4D4D8] mb-1.5">
                  Choose Administrator Password (8+ chars)
                </label>
                <input
                  type="password"
                  required
                  minLength={8}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Strong password"
                  className="w-full h-11 px-3.5 rounded-lg bg-[#181B20] border border-[#2C3038] text-white placeholder-[#71717A] text-sm focus:outline-none focus:border-[#FACC15]"
                />
              </div>
              <button
                type="submit"
                disabled={loading}
                className="w-full h-11 rounded-lg bg-[#FACC15] hover:bg-[#EAB308] text-[#0B0C0E] font-semibold text-sm flex items-center justify-center gap-2 transition-colors disabled:opacity-60"
              >
                <Lock className="w-4 h-4" />
                {loading ? 'Configuring...' : 'Complete Administrator Setup'}
              </button>
            </form>
          )}

          <div className="my-6 flex items-center gap-3">
            <div className="h-px flex-1 bg-[#262A31]" />
            <span className="text-xs text-[#71717A]">or continue with</span>
            <div className="h-px flex-1 bg-[#262A31]" />
          </div>

          <button
            type="button"
            disabled={loading}
            onClick={handleGoogleSignIn}
            className="w-full h-11 rounded-lg bg-[#181B20] hover:bg-[#22262D] border border-[#2C3038] text-white font-medium text-sm flex items-center justify-center gap-2.5 transition-colors disabled:opacity-60"
          >
            <svg className="w-4 h-4" viewBox="0 0 24 24" aria-hidden="true">
              <path
                fill="#4285F4"
                d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
              />
              <path
                fill="#34A853"
                d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
              />
              <path
                fill="#FBBC05"
                d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
              />
              <path
                fill="#EA4335"
                d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
              />
            </svg>
            Continue with Google
          </button>
        </div>
      </div>
    </div>
  );
};
