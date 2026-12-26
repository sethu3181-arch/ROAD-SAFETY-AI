import React, { useEffect, useState } from 'react';
import { RefreshCw, ShieldCheck, AlertTriangle } from 'lucide-react';
import { apiFetch } from '../../lib/api.ts';
import type { AuditLogRecord, UserProfile, UserRole } from '../../types.ts';

interface SystemStatusResponse {
  services: {
    database: { status: string; latencyMs: number };
    googleMapsKey: { configured: boolean };
    geminiApiKey: { configured: boolean };
    authSessionSecret: { configuredFromEnv: boolean; strongLength: boolean };
  };
  guardian: {
    connectedSockets: number;
    activeLiveParticipants: number;
    activeDemoParticipants: number;
    staleAfterMs: number;
    abuseCounters: {
      rateLimited: number;
      replaysRejected: number;
      spoofChecksFlagged: number;
      invalidPayloads: number;
    };
  };
  tableCounts: Record<string, number>;
}

export const AdminPanel: React.FC = () => {
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [status, setStatus] = useState<SystemStatusResponse | null>(null);
  const [logs, setLogs] = useState<AuditLogRecord[]>([]);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    setError(null);
    try {
      const [u, s, l] = await Promise.all([
        apiFetch<{ users: UserProfile[] }>('/api/admin/users'),
        apiFetch<SystemStatusResponse>('/api/admin/system-status'),
        apiFetch<{ logs: AuditLogRecord[] }>('/api/admin/audit-logs'),
      ]);
      setUsers(u.users);
      setStatus(s);
      setLogs(l.logs);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load admin console.');
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const changeRole = async (id: number, role: UserRole) => {
    try {
      await apiFetch(`/api/admin/users/${id}/role`, {
        method: 'PATCH',
        body: JSON.stringify({ role }),
      });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Role update failed.');
    }
  };

  const toggleStatus = async (id: number, isActive: boolean) => {
    try {
      await apiFetch(`/api/admin/users/${id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ isActive }),
      });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Account status update failed.');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="font-display text-2xl font-bold text-white">
            Super Admin Console
          </h1>
          <p className="text-sm text-[#A1A1AA] mt-1">
            Protected user management, role assignment, service health, Guardian diagnostics, and
            security audit logs.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          className="px-3.5 py-2 rounded-lg bg-[#17191C] border border-[#2C3038] text-xs text-white flex items-center gap-2"
        >
          <RefreshCw className="w-3.5 h-3.5 text-[#FFE600]" />
          Refresh
        </button>
      </div>

      {error && (
        <div className="p-3 rounded-lg bg-[#261212] border border-[#612727] text-xs text-[#FCA5A5] flex items-center gap-2">
          <AlertTriangle className="w-4 h-4" />
          <span>{error}</span>
        </div>
      )}

      {status && (
        <div className="grid md:grid-cols-3 gap-4">
          <div className="p-4 rounded-xl bg-[#101113] border border-[#24262B] space-y-1.5 text-xs">
            <p className="text-[#FFE600] font-semibold">Services & Secrets Status</p>
            <p className="text-[#D4D4D8]">
              PostgreSQL: {status.services.database.status} ({status.services.database.latencyMs} ms)
            </p>
            <p className="text-[#D4D4D8]">
              Google Maps Key: {status.services.googleMapsKey.configured ? 'Configured' : 'Missing'}
            </p>
            <p className="text-[#D4D4D8]">
              Gemini API Key: {status.services.geminiApiKey.configured ? 'Configured' : 'Missing'}
            </p>
            <p className="text-[#D4D4D8]">
              AUTH_SESSION_SECRET:{' '}
              {status.services.authSessionSecret.configuredFromEnv
                ? status.services.authSessionSecret.strongLength
                  ? 'Configured (strong)'
                  : 'Configured (short — use 32+ chars)'
                : 'Runtime random key (set in Secrets for persistent sessions)'}
            </p>
          </div>
          <div className="p-4 rounded-xl bg-[#101113] border border-[#24262B] space-y-1.5 text-xs">
            <p className="text-[#FFE600] font-semibold">Guardian Network Diagnostics</p>
            <p className="text-[#D4D4D8] font-mono tabular-nums">
              Sockets: {status.guardian.connectedSockets}
            </p>
            <p className="text-[#D4D4D8] font-mono tabular-nums">
              Active LIVE / DEMO: {status.guardian.activeLiveParticipants} / {status.guardian.activeDemoParticipants}
            </p>
            <p className="text-[#D4D4D8] font-mono tabular-nums">
              Rate limits / Replays / Spoof: {status.guardian.abuseCounters.rateLimited} /{' '}
              {status.guardian.abuseCounters.replaysRejected} /{' '}
              {status.guardian.abuseCounters.spoofChecksFlagged}
            </p>
          </div>
          <div className="p-4 rounded-xl bg-[#101113] border border-[#24262B] space-y-1.5 text-xs">
            <p className="text-[#FFE600] font-semibold">Database Row Counts</p>
            <div className="grid grid-cols-2 gap-1 font-mono tabular-nums text-[#D4D4D8]">
              {Object.entries(status.tableCounts).map(([k, v]) => (
                <span key={k}>
                  {k}: {v}
                </span>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* User & Role Management */}
      <div className="overflow-x-auto rounded-xl border border-[#24262B] bg-[#101113]">
        <div className="px-4 py-3 border-b border-[#24262B] flex items-center gap-2 text-sm font-semibold text-white">
          <ShieldCheck className="w-4 h-4 text-[#FFE600]" />
          User & Role Management
        </div>
        <table className="w-full text-left text-xs">
          <thead className="border-b border-[#24262B] text-[#8E929B] bg-[#0B0C0E]">
            <tr>
              <th className="py-2.5 px-4">Name</th>
              <th className="py-2.5 px-4">Email / Username</th>
              <th className="py-2.5 px-4">Role</th>
              <th className="py-2.5 px-4">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#24262B]">
            {users.map((u) => (
              <tr key={u.id} className="hover:bg-[#17191C]">
                <td className="py-2.5 px-4 text-white font-medium">{u.displayName}</td>
                <td className="py-2.5 px-4 text-[#A1A1AA]">
                  {u.email}
                  {u.username ? ` (${u.username})` : ''}
                </td>
                <td className="py-2.5 px-4">
                  <select
                    value={u.role}
                    onChange={(e) => void changeRole(u.id, e.target.value as UserRole)}
                    className="h-8 px-2 rounded bg-[#17191C] border border-[#2C3038] text-xs text-[#FFE600]"
                  >
                    <option value="DRIVER">DRIVER</option>
                    <option value="ENGINEER">ENGINEER</option>
                    <option value="SUPER_ADMIN">SUPER_ADMIN</option>
                  </select>
                </td>
                <td className="py-2.5 px-4">
                  <button
                    type="button"
                    onClick={() => void toggleStatus(u.id, !u.isActive)}
                    className={`px-2.5 py-1 rounded text-[11px] border ${
                      u.isActive
                        ? 'border-[#265939] text-[#6EE7B7]'
                        : 'border-[#612727] text-[#FCA5A5]'
                    }`}
                  >
                    {u.isActive ? 'Active' : 'Disabled'}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Audit Logs */}
      <div className="overflow-x-auto rounded-xl border border-[#24262B] bg-[#101113]">
        <div className="px-4 py-3 border-b border-[#24262B] text-sm font-semibold text-white">
          Security & Engineering Audit Trail
        </div>
        <table className="w-full text-left text-xs">
          <thead className="border-b border-[#24262B] text-[#8E929B] bg-[#0B0C0E]">
            <tr>
              <th className="py-2.5 px-4">Timestamp</th>
              <th className="py-2.5 px-4">Actor</th>
              <th className="py-2.5 px-4">Action</th>
              <th className="py-2.5 px-4">Resource</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#24262B]">
            {logs.map((l) => (
              <tr key={l.id} className="hover:bg-[#17191C]">
                <td className="py-2.5 px-4 font-mono tabular-nums text-[#8E929B] whitespace-nowrap">
                  {new Date(l.createdAt).toLocaleString()}
                </td>
                <td className="py-2.5 px-4 text-[#D4D4D8]">
                  {l.actorLabel} · {l.actorRole}
                </td>
                <td className="py-2.5 px-4 font-mono text-[#FFE600]">{l.action}</td>
                <td className="py-2.5 px-4 text-[#A1A1AA]">{l.resource}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};
