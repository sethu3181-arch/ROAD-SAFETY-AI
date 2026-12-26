import { useEffect, useState } from 'react';
import { APIProvider } from '@vis.gl/react-google-maps';
import { onAuthStateChanged } from 'firebase/auth';
import { Loader2 } from 'lucide-react';
import { auth, firebaseSignOut } from './lib/firebase.ts';
import { apiFetch, setSessionToken } from './lib/api.ts';
import type { DataMode, UserProfile } from './types.ts';
import { AuthView } from './components/AuthView.tsx';
import { DriverShell } from './components/driver/DriverShell.tsx';
import { EngineeringShell } from './components/engineering/EngineeringShell.tsx';

const GOOGLE_MAPS_API_KEY = (import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined) || '';

export default function App() {
  const [initializing, setInitializing] = useState(true);
  const [user, setUser] = useState<UserProfile | null>(null);
  const [adminClaimed, setAdminClaimed] = useState(true);
  const [initialAdminUsername, setInitialAdminUsername] = useState('vetrivel');
  const [workspace, setWorkspace] = useState<'driver' | 'engineering'>('driver');
  const [mode, setMode] = useState<DataMode>('LIVE');
  const [quotaExceeded, setQuotaExceeded] = useState(false);

  // Listen for Google Maps Platform quota events globally (Case A)
  useEffect(() => {
    const onQuota = () => setQuotaExceeded(true);
    window.addEventListener('gmp-quota-exceeded', onQuota);
    return () => window.removeEventListener('gmp-quota-exceeded', onQuota);
  }, []);

  // Load initial setup status + check active Firebase Auth session
  useEffect(() => {
    let active = true;

    apiFetch<{ adminClaimed: boolean; initialAdminUsername: string }>('/api/auth/setup-status')
      .then((res) => {
        if (!active) return;
        setAdminClaimed(res.adminClaimed);
        setInitialAdminUsername(res.initialAdminUsername || 'vetrivel');
      })
      .catch(() => {});

    const unsub = onAuthStateChanged(auth, async (fbUser) => {
      if (!active) return;
      if (fbUser) {
        try {
          const me = await apiFetch<{ user: UserProfile }>('/api/auth/me');
          if (active) setUser(me.user);
        } catch {
          if (active) setUser(null);
        }
      }
      if (active) setInitializing(false);
    });

    return () => {
      active = false;
      unsub();
    };
  }, []);

  const handleLogout = async () => {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // Proceed with local sign-out even if server session already expired
    }
    setSessionToken(null);
    try {
      await firebaseSignOut();
    } catch {
      // No Firebase session active
    }
    setUser(null);
    setWorkspace('driver');
    setMode('LIVE');
  };

  const canAccessEngineering = user?.role === 'ENGINEER' || user?.role === 'SUPER_ADMIN';

  return (
    <div className="min-h-screen bg-[#0B0C0E] text-[#F4F4F5] flex flex-col">
      {quotaExceeded && (
        <div className="bg-amber-50 border-b border-amber-200 text-amber-900 px-4 py-2.5 text-xs md:text-sm text-center sticky top-0 z-50 shadow-sm">
          <span>
            Google Maps Platform quota reached. If you are the app owner, visit{' '}
            <a
              href="https://developers.google.com/maps/ai/ai-studio?utm_campaign=gmp_mcp_codeassist_v1_aistudio#quota_exceeded_errors"
              target="_blank"
              rel="noopener noreferrer"
              className="underline font-semibold text-amber-950 hover:text-amber-800"
            >
              maps developer site
            </a>{' '}
            for instructions to update your account.
          </span>
        </div>
      )}

      {initializing ? (
        <div className="flex-1 flex items-center justify-center gap-3 text-sm text-[#A1A1AA]">
          <Loader2 className="w-5 h-5 animate-spin text-[#FACC15]" />
          <span>Starting RoadShield AI...</span>
        </div>
      ) : !user ? (
        <AuthView
          adminClaimed={adminClaimed}
          initialAdminUsername={initialAdminUsername}
          onAuthenticated={(profile) => {
            setUser(profile);
            setWorkspace('driver');
            setAdminClaimed(true);
          }}
        />
      ) : (
        <APIProvider
          apiKey={GOOGLE_MAPS_API_KEY}
          language="en"
          region="IN"
        >
          {workspace === 'engineering' && canAccessEngineering ? (
            <EngineeringShell
              user={user}
              mode={mode}
              onModeChange={setMode}
              onBackToDriver={() => setWorkspace('driver')}
            />
          ) : (
            <DriverShell
              user={user}
              mode={mode}
              onModeChange={setMode}
              onLogout={() => void handleLogout()}
              onUserUpdated={(updated) => setUser(updated)}
              onSwitchToEngineering={
                canAccessEngineering
                  ? () => {
                      setMode('DEMO');
                      setWorkspace('engineering');
                    }
                  : undefined
              }
            />
          )}
        </APIProvider>
      )}
    </div>
  );
}
