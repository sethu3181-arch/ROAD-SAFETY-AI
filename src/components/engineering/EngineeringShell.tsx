import React, { useEffect, useState } from 'react';
import {
  Map as GoogleMap,
  AdvancedMarker,
} from '@vis.gl/react-google-maps';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
} from 'recharts';
import {
  LayoutDashboard,
  MapPin,
  SearchCheck,
  Camera,
  BookOpen,
  Calculator,
  Wallet,
  FileSpreadsheet,
  MessageSquare,
  ShieldAlert,
  ArrowLeft,
  Download,
  CheckCircle2,
  AlertTriangle,
  Plus,
  Trash2,
} from 'lucide-react';
import { apiFetch, getActiveBearerToken } from '../../lib/api.ts';
import type {
  ApprovalActionRecord,
  BoqItemRecord,
  DataMode,
  EvidenceRecord,
  IndicatorRecord,
  InterventionRecord,
  RiskAssessmentRecord,
  RoadSegmentRecord,
  UserProfile,
} from '../../types.ts';
import { AssistantPanel } from '../driver/AssistantPanel.tsx';
import { AdminPanel } from '../admin/AdminPanel.tsx';

type EngTab =
  | 'overview'
  | 'corridor'
  | 'screener'
  | 'verification'
  | 'interventions'
  | 'boq'
  | 'budget'
  | 'reports'
  | 'assistant'
  | 'admin';

interface EngineeringShellProps {
  user: UserProfile;
  mode: DataMode;
  onModeChange: (mode: DataMode) => void;
  onBackToDriver: () => void;
}

interface OverviewResponse {
  mode: DataMode;
  isDemoData: boolean;
  kpis: {
    totalSegments: number;
    segmentsAssessed: number;
    highPriority: number;
    mediumPriority: number;
    lowPriority: number;
    unassessedCount: number;
    hiddenRiskCount: number;
    avgEvidenceConfidence: number;
    verificationPending: number;
    fieldVerified: number;
    interventionsProposed: number;
    totalBoqCostInr: number;
    selectedBoqCostInr: number;
    availableBudgetInr: number;
  };
  segments: RoadSegmentRecord[];
}

interface SegmentDetailResponse {
  segment: RoadSegmentRecord;
  indicators: IndicatorRecord[];
  latestAssessment: RiskAssessmentRecord | null;
  evidence: EvidenceRecord[];
  boq: BoqItemRecord[];
  approvals: ApprovalActionRecord[];
}

interface BudgetResponse {
  mode: DataMode;
  availableBudgetInr: number;
  totalEstimatedCostInr: number;
  selectedCostInr: number;
  remainingBudgetInr: number;
  segmentWise: Array<{
    segmentId: number;
    segmentCode: string;
    name: string;
    riskScore: number;
    evidenceConfidence: number;
    priorityIndex: number;
    totalCostInr: number;
    selectedCostInr: number;
    itemCount: number;
  }>;
  interventionWise: Array<{ category: string; amountInr: number }>;
}

const INR = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  maximumFractionDigits: 0,
});

// Compress uploaded image client-side before sending to API
async function compressImageToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const maxDim = 960;
        const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        const ctx = canvas.getContext('2d');
        if (!ctx) return reject(new Error('Canvas unavailable'));
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL('image/jpeg', 0.72));
      };
      img.onerror = () => reject(new Error('Invalid image file'));
      img.src = String(reader.result);
    };
    reader.onerror = () => reject(new Error('Failed to read file'));
    reader.readAsDataURL(file);
  });
}

export const EngineeringShell: React.FC<EngineeringShellProps> = ({
  user,
  mode,
  onModeChange,
  onBackToDriver,
}) => {
  const [tab, setTab] = useState<EngTab>('overview');
  const [overview, setOverview] = useState<OverviewResponse | null>(null);
  const [selectedSegId, setSelectedSegId] = useState<number | null>(null);
  const [segDetail, setSegDetail] = useState<SegmentDetailResponse | null>(null);
  const [interventions, setInterventions] = useState<InterventionRecord[]>([]);
  const [boqItems, setBoqItems] = useState<BoqItemRecord[]>([]);
  const [budget, setBudget] = useState<BudgetResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Satellite review form
  const [satStatus, setSatStatus] = useState<'PENDING' | 'REVIEWED' | 'CONCERN_FLAGGED'>('PENDING');
  const [satDate, setSatDate] = useState('');
  const [satNotes, setSatNotes] = useState('');

  // Field verification form
  const [obsCategory, setObsCategory] = useState('');
  const [obsSeverity, setObsSeverity] = useState<'HIGH' | 'MEDIUM' | 'LOW'>('MEDIUM');
  const [obsDesc, setObsDesc] = useState('');
  const [obsPrecaution, setObsPrecaution] = useState('');
  const [obsSource, setObsSource] = useState('Live Field Inspection');
  const [obsDate, setObsDate] = useState(new Date().toISOString().slice(0, 10));
  const [obsPhoto, setObsPhoto] = useState<string | null>(null);
  const [obsConflictId, setObsConflictId] = useState<number | null>(null);

  // BOQ add form
  const [newBoqSegId, setNewBoqSegId] = useState<number | ''>('');
  const [newBoqIntId, setNewBoqIntId] = useState<number | ''>('');
  const [newBoqQty, setNewBoqQty] = useState('1');
  const [newBoqNotes, setNewBoqNotes] = useState('');
  const [budgetInput, setBudgetInput] = useState('');

  // Approval comment
  const [approvalComment, setApprovalComment] = useState('');

  // New live segment form
  const [showNewSeg, setShowNewSeg] = useState(false);
  const [newSegCode, setNewSegCode] = useState('');
  const [newSegName, setNewSegName] = useState('');
  const [newSegRoad, setNewSegRoad] = useState('');
  const [newSegLat, setNewSegLat] = useState('11.0168');
  const [newSegLng, setNewSegLng] = useState('76.9558');

  const loadAll = async () => {
    setError(null);
    try {
      const [ov, ints, boq, bud] = await Promise.all([
        apiFetch<OverviewResponse>(`/api/eng/overview?mode=${mode}`),
        apiFetch<{ interventions: InterventionRecord[] }>('/api/eng/interventions'),
        apiFetch<{ items: BoqItemRecord[] }>(`/api/eng/boq?mode=${mode}`),
        apiFetch<BudgetResponse>(`/api/eng/budget?mode=${mode}`),
      ]);
      setOverview(ov);
      setInterventions(ints.interventions);
      setBoqItems(boq.items);
      setBudget(bud);
      setBudgetInput(String(bud.availableBudgetInr));
      if (ov.segments.length > 0 && !ov.segments.some((s) => s.id === selectedSegId)) {
        setSelectedSegId(ov.segments[0].id);
      } else if (ov.segments.length === 0) {
        setSelectedSegId(null);
        setSegDetail(null);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load engineering data.');
    }
  };

  useEffect(() => {
    void loadAll();
  }, [mode]);

  const loadSegmentDetail = async (id: number) => {
    try {
      const detail = await apiFetch<SegmentDetailResponse>(`/api/eng/segments/${id}`);
      setSegDetail(detail);
      setSatStatus(detail.segment.satelliteReviewStatus as 'PENDING' | 'REVIEWED' | 'CONCERN_FLAGGED');
      setSatDate(detail.segment.satelliteImageryDate || '');
      setSatNotes(detail.segment.satelliteNotes || '');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load segment details.');
    }
  };

  useEffect(() => {
    if (selectedSegId) {
      void loadSegmentDetail(selectedSegId);
    }
  }, [selectedSegId]);

  const flashNotice = (msg: string) => {
    setNotice(msg);
    window.setTimeout(() => setNotice(null), 4000);
  };

  const handleSaveSatellite = async () => {
    if (!segDetail) return;
    try {
      await apiFetch(`/api/eng/segments/${segDetail.segment.id}/satellite`, {
        method: 'PATCH',
        body: JSON.stringify({
          satelliteReviewStatus: satStatus,
          satelliteImageryDate: satDate || null,
          satelliteNotes: satNotes || null,
        }),
      });
      flashNotice('Satellite imagery review saved.');
      await loadSegmentDetail(segDetail.segment.id);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save satellite review.');
    }
  };

  const handleAddEvidence = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!segDetail) return;
    try {
      const lat = (segDetail.segment.startLat + segDetail.segment.endLat) / 2;
      const lng = (segDetail.segment.startLng + segDetail.segment.endLng) / 2;
      await apiFetch(`/api/eng/segments/${segDetail.segment.id}/evidence`, {
        method: 'POST',
        body: JSON.stringify({
          hazardCategory: obsCategory,
          severity: obsSeverity,
          description: obsDesc,
          recommendedPrecaution: obsPrecaution,
          lat,
          lng,
          dataSource: obsSource,
          observationDate: obsDate,
          evidenceLevel: 1,
          flagConflictWithId: obsConflictId,
          photoDataUrl: obsPhoto,
        }),
      });
      setObsCategory('');
      setObsDesc('');
      setObsPrecaution('');
      setObsPhoto(null);
      setObsConflictId(null);
      flashNotice('Field verification record appended to immutable evidence ledger.');
      await loadSegmentDetail(segDetail.segment.id);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save field evidence.');
    }
  };

  const handleApproval = async (toStatus: string) => {
    if (!segDetail) return;
    try {
      await apiFetch('/api/eng/approval', {
        method: 'POST',
        body: JSON.stringify({
          entityType: 'SEGMENT',
          entityId: segDetail.segment.id,
          toStatus,
          comment: approvalComment.trim() || undefined,
        }),
      });
      setApprovalComment('');
      flashNotice(`Segment status updated to ${toStatus}.`);
      await loadSegmentDetail(segDetail.segment.id);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Approval update failed.');
    }
  };

  const handleCreateSegment = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const lat = Number(newSegLat);
      const lng = Number(newSegLng);
      await apiFetch('/api/eng/segments', {
        method: 'POST',
        body: JSON.stringify({
          segmentCode: newSegCode,
          name: newSegName,
          roadName: newSegRoad,
          region: mode === 'DEMO' ? 'DEMO CORRIDOR' : 'LIVE FIELD',
          dataMode: mode,
          startLat: lat,
          startLng: lng,
          endLat: lat + 0.008,
          endLng: lng + 0.008,
          lengthKm: 1.0,
        }),
      });
      setShowNewSeg(false);
      setNewSegCode('');
      setNewSegName('');
      setNewSegRoad('');
      flashNotice('New road segment created with unassessed indicator baseline.');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create road segment.');
    }
  };

  const handleAddBoq = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newBoqSegId || !newBoqIntId) return;
    const intObj = interventions.find((i) => i.id === Number(newBoqIntId));
    if (!intObj) return;
    try {
      await apiFetch('/api/eng/boq', {
        method: 'POST',
        body: JSON.stringify({
          segmentId: Number(newBoqSegId),
          interventionId: intObj.id,
          quantity: Number(newBoqQty),
          unit: intObj.unit,
          unitRateInr: intObj.defaultUnitRateInr,
          rateSource: intObj.rateSource,
          estimateStatus: 'UNVERIFIED_ESTIMATE',
          engineerNotes: newBoqNotes || undefined,
        }),
      });
      setNewBoqNotes('');
      setNewBoqQty('1');
      flashNotice('BOQ line item added as unverified estimate.');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to add BOQ item.');
    }
  };

  const handleExportCsv = async (type: 'segments' | 'boq') => {
    try {
      const token = await getActiveBearerToken();
      const res = await fetch(`/api/eng/reports/export?type=${type}&mode=${mode}`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!res.ok) throw new Error('Export denied or failed.');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `roadshield-${mode.toLowerCase()}-${type}.csv`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Export failed.');
    }
  };

  const navTabs: Array<{ id: EngTab; label: string; icon: React.ReactNode; adminOnly?: boolean }> = [
    { id: 'overview', label: 'Overview', icon: <LayoutDashboard className="w-4 h-4" /> },
    { id: 'corridor', label: 'Corridor Map', icon: <MapPin className="w-4 h-4" /> },
    { id: 'screener', label: 'Hidden Risk Screener', icon: <SearchCheck className="w-4 h-4" /> },
    { id: 'verification', label: 'Field & Satellite', icon: <Camera className="w-4 h-4" /> },
    { id: 'interventions', label: 'IRC Interventions', icon: <BookOpen className="w-4 h-4" /> },
    { id: 'boq', label: 'BOQ Builder', icon: <Calculator className="w-4 h-4" /> },
    { id: 'budget', label: 'Budget Prioritisation', icon: <Wallet className="w-4 h-4" /> },
    { id: 'reports', label: 'Reports & Approvals', icon: <FileSpreadsheet className="w-4 h-4" /> },
    { id: 'assistant', label: 'AI Assistant', icon: <MessageSquare className="w-4 h-4" /> },
    {
      id: 'admin',
      label: 'Super Admin',
      icon: <ShieldAlert className="w-4 h-4" />,
      adminOnly: true,
    },
  ];

  const chartData =
    overview?.segments.map((s) => ({
      code: s.segmentCode,
      risk: s.latestAssessment?.riskScore ?? 0,
      confidence: s.latestAssessment?.evidenceConfidence ?? 0,
    })) ?? [];

  return (
    <div className="min-h-screen bg-[#070708] text-[#F4F4F5] flex flex-col lg:flex-row">
      {/* Control-Room Matte Black Sidebar */}
      <aside className="lg:w-64 shrink-0 border-b lg:border-b-0 lg:border-r border-[#24262B] bg-[#070708] flex flex-col">
        <div className="h-16 px-5 border-b border-[#24262B] flex items-center justify-between">
          <div>
            <p className="font-display text-base font-bold text-[#FFE600] leading-none">
              RoadShield Engineering
            </p>
            <p className="text-[11px] text-[#8E929B] mt-1">{user.role.replace('_', ' ')}</p>
          </div>
        </div>

        <nav className="flex lg:flex-col overflow-x-auto lg:overflow-y-auto p-3 gap-1">
          {navTabs
            .filter((t) => !t.adminOnly || user.role === 'SUPER_ADMIN')
            .map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`flex items-center gap-2.5 px-3 py-2.5 rounded-lg text-xs font-medium whitespace-nowrap transition-colors ${
                  tab === t.id
                    ? 'bg-[#17191C] text-[#FFE600] border border-[#3B3912]'
                    : 'text-[#A1A1AA] hover:text-white hover:bg-[#101113] border border-transparent'
                }`}
              >
                {t.icon}
                <span>{t.label}</span>
              </button>
            ))}
        </nav>

        <div className="p-3 border-t border-[#24262B] mt-auto hidden lg:block">
          <button
            type="button"
            onClick={onBackToDriver}
            className="w-full py-2.5 px-3 rounded-lg bg-[#101113] hover:bg-[#17191C] border border-[#24262B] text-xs text-white flex items-center justify-center gap-2"
          >
            <ArrowLeft className="w-3.5 h-3.5 text-[#FFE600]" />
            Driver Companion
          </button>
        </div>
      </aside>

      {/* Main Engineering Viewport */}
      <main className="flex-1 min-w-0 flex flex-col">
        <header className="px-5 md:px-8 py-3.5 border-b border-[#24262B] bg-[#0B0C0E] flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 text-xs">
            <button
              type="button"
              onClick={onBackToDriver}
              className="lg:hidden px-2.5 py-1.5 rounded bg-[#17191C] text-[#FFE600]"
            >
              ← Driver
            </button>
            <span className={mode === 'DEMO' ? 'text-[#FFE600] font-semibold' : 'text-white font-semibold'}>
              {mode === 'DEMO' ? 'DEMO DATA (RS-01 to RS-15)' : 'LIVE ENGINEERING RECORDS'}
            </span>
            <span className="text-[#52525B]">·</span>
            <span className="text-[#A1A1AA]">{user.displayName}</span>
          </div>

          <div className="flex items-center gap-2">
            <div className="flex items-center p-0.5 rounded-lg bg-[#101113] border border-[#24262B]">
              <button
                type="button"
                onClick={() => onModeChange('DEMO')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md ${
                  mode === 'DEMO' ? 'bg-[#FFE600] text-[#070708]' : 'text-[#A1A1AA]'
                }`}
              >
                Demo Corridor
              </button>
              <button
                type="button"
                onClick={() => onModeChange('LIVE')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md ${
                  mode === 'LIVE' ? 'bg-[#FFE600] text-[#070708]' : 'text-[#A1A1AA]'
                }`}
              >
                Live Data
              </button>
            </div>
            <button
              type="button"
              onClick={() => setShowNewSeg(true)}
              className="px-3 py-1.5 rounded-lg bg-[#17191C] hover:bg-[#24262B] border border-[#32363E] text-xs text-white flex items-center gap-1.5"
            >
              <Plus className="w-3.5 h-3.5 text-[#FFE600]" />
              Add Segment
            </button>
          </div>
        </header>

        <div className="flex-1 overflow-y-auto p-5 md:p-8 max-w-[1520px] w-full mx-auto space-y-6">
          {error && (
            <div className="p-3.5 rounded-lg bg-[#261212] border border-[#612727] text-xs text-[#FCA5A5] flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}
          {notice && (
            <div className="p-3.5 rounded-lg bg-[#132419] border border-[#265939] text-xs text-[#6EE7B7] flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{notice}</span>
            </div>
          )}

          {/* OVERVIEW */}
          {tab === 'overview' && overview && (
            <div className="space-y-6">
              <div>
                <h1 className="font-display text-2xl font-bold text-white">
                  Engineering Overview
                </h1>
                <p className="text-sm text-[#A1A1AA] mt-1">
                  Risk Score and Evidence Confidence are tracked separately. All figures originate
                  directly from PostgreSQL records.
                </p>
              </div>

              <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                {[
                  { label: 'Segments Assessed', value: `${overview.kpis.segmentsAssessed} / ${overview.kpis.totalSegments}`, accent: 'text-[#FFE600]' },
                  { label: 'High Priority', value: overview.kpis.highPriority, accent: 'text-[#D94848]' },
                  { label: 'Medium / Low', value: `${overview.kpis.mediumPriority} / ${overview.kpis.lowPriority}`, accent: 'text-white' },
                  { label: 'Hidden Risk Flagged', value: overview.kpis.hiddenRiskCount, accent: 'text-[#FFE600]' },
                  { label: 'Avg Evidence Confidence', value: `${overview.kpis.avgEvidenceConfidence}%`, accent: 'text-white' },
                  { label: 'Verification Pending', value: overview.kpis.verificationPending, accent: 'text-[#D99B26]' },
                  { label: 'Field Verified', value: overview.kpis.fieldVerified, accent: 'text-[#2E9E6B]' },
                  { label: 'Selected BOQ / Budget', value: INR.format(overview.kpis.selectedBoqCostInr), accent: 'text-[#FFE600]' },
                ].map((kpi) => (
                  <div
                    key={kpi.label}
                    className="p-4 rounded-xl bg-[#101113] border border-[#24262B]"
                  >
                    <p className="text-xs text-[#A1A1AA]">{kpi.label}</p>
                    <p className={`text-2xl font-mono tabular-nums font-bold mt-2 ${kpi.accent}`}>
                      {kpi.value}
                    </p>
                  </div>
                ))}
              </div>

              {overview.segments.length === 0 ? (
                <div className="p-10 rounded-xl bg-[#101113] border border-[#24262B] text-center text-sm text-[#A1A1AA]">
                  No LIVE road segments recorded yet. Click &ldquo;Add Segment&rdquo; to create your
                  first field segment, or switch to &ldquo;Demo Corridor&rdquo; to inspect sample
                  segments RS-01 to RS-15.
                </div>
              ) : (
                <div className="p-5 rounded-xl bg-[#101113] border border-[#24262B]">
                  <h2 className="font-display text-sm font-semibold text-white mb-4">
                    Risk Score vs Evidence Confidence (Separate Series — {mode})
                  </h2>
                  <div className="h-[280px] w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={chartData}>
                        <CartesianGrid stroke="#24262B" strokeDasharray="3 3" />
                        <XAxis dataKey="code" stroke="#8E929B" fontSize={11} />
                        <YAxis domain={[0, 100]} stroke="#8E929B" fontSize={11} />
                        <Tooltip
                          contentStyle={{
                            backgroundColor: '#101113',
                            borderColor: '#24262B',
                            fontSize: 12,
                          }}
                        />
                        <Bar dataKey="risk" name="Risk Score" fill="#D94848" radius={[3, 3, 0, 0]} />
                        <Bar
                          dataKey="confidence"
                          name="Evidence Confidence (%)"
                          fill="#FFE600"
                          radius={[3, 3, 0, 0]}
                        />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* CORRIDOR MAP */}
          {tab === 'corridor' && overview && (
            <div className="space-y-5">
              <div>
                <h1 className="font-display text-2xl font-bold text-white">
                  Corridor Engineering Map
                </h1>
                <p className="text-sm text-[#A1A1AA] mt-1">
                  Inspect road segments, verification status, and evidence confidence.{' '}
                  {mode === 'DEMO'
                    ? 'DEMO DATA: sample corridor RS-01 to RS-15.'
                    : 'LIVE DATA: authorized field segments.'}
                </p>
              </div>
              <div className="grid lg:grid-cols-12 gap-5 items-stretch">
                <div className="lg:col-span-4 max-h-[560px] overflow-y-auto space-y-2">
                  {overview.segments.map((s) => {
                    const active = s.id === selectedSegId;
                    const cat = s.latestAssessment?.riskCategory || 'UNASSESSED';
                    return (
                      <button
                        key={s.id}
                        type="button"
                        onClick={() => setSelectedSegId(s.id)}
                        className={`w-full text-left p-3.5 rounded-lg border transition-colors ${
                          active
                            ? 'bg-[#17191C] border-[#FFE600]'
                            : 'bg-[#101113] border-[#24262B] hover:border-[#3A3D45]'
                        }`}
                      >
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-mono font-semibold text-[#FFE600]">
                            {s.segmentCode}
                          </span>
                          <span
                            className={
                              cat === 'HIGH'
                                ? 'text-[#D94848] font-semibold'
                                : cat === 'MEDIUM'
                                  ? 'text-[#FFE600]'
                                  : 'text-[#8E929B]'
                            }
                          >
                            {cat}
                          </span>
                        </div>
                        <p className="text-sm font-medium text-white mt-0.5">{s.name}</p>
                        <p className="text-[11px] text-[#8E929B] mt-1 font-mono tabular-nums">
                          Risk {s.latestAssessment?.riskScore ?? '—'} · Confidence{' '}
                          {s.latestAssessment?.evidenceConfidence ?? 0}% · {s.verificationStatus}
                        </p>
                      </button>
                    );
                  })}
                </div>
                <div className="lg:col-span-8 h-[560px] rounded-xl overflow-hidden border border-[#24262B]">
                  {import.meta.env.VITE_GOOGLE_MAPS_API_KEY ? (
                    <GoogleMap
                      defaultCenter={
                        overview.segments[0]
                          ? {
                              lat: overview.segments[0].startLat,
                              lng: overview.segments[0].startLng,
                            }
                          : { lat: 11.0168, lng: 76.9558 }
                      }
                    defaultZoom={12}
                    mapId="DEMO_MAP_ID"
                    mapTypeId="hybrid"
                    gestureHandling="greedy"
                    internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
                    style={{ width: '100%', height: '100%' }}
                  >
                    {overview.segments.map((s) => {
                      const cat = s.latestAssessment?.riskCategory || 'UNASSESSED';
                      const bg =
                        cat === 'HIGH'
                          ? 'bg-[#D94848] text-white'
                          : cat === 'MEDIUM'
                            ? 'bg-[#FFE600] text-[#070708]'
                            : cat === 'LOW'
                              ? 'bg-[#2E9E6B] text-white'
                              : 'bg-[#52525B] text-white';
                      return (
                        <AdvancedMarker
                          key={s.id}
                          position={{
                            lat: (s.startLat + s.endLat) / 2,
                            lng: (s.startLng + s.endLng) / 2,
                          }}
                          onClick={() => setSelectedSegId(s.id)}
                          title={`${s.segmentCode} — ${s.name}`}
                        >
                          <div
                            className={`px-2 py-0.5 rounded text-[10px] font-mono font-bold border border-black shadow cursor-pointer ${bg}`}
                          >
                            {s.segmentCode}
                          </div>
                        </AdvancedMarker>
                      );
                    })}
                    </GoogleMap>
                  ) : (
                    <div className="h-full bg-[#101113] flex items-center justify-center p-6 text-center text-xs text-[#A1A1AA]">
                      Google Maps API key is not configured. No fabricated map tiles are displayed.
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* HIDDEN RISK SCREENER */}
          {tab === 'screener' && (
            <div className="space-y-6">
              <div>
                <h1 className="font-display text-2xl font-bold text-white">
                  Hidden Risk Screener
                </h1>
                <p className="text-sm text-[#A1A1AA] mt-1">
                  Transparent, deterministic indicator breakdown. A high screening score does not
                  confirm an accident blackspot without supporting field evidence.
                </p>
              </div>

              <div className="flex flex-wrap gap-2">
                {overview?.segments.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => setSelectedSegId(s.id)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-mono border ${
                      s.id === selectedSegId
                        ? 'bg-[#FFE600] text-[#070708] border-[#FFE600] font-bold'
                        : 'bg-[#101113] text-[#D4D4D8] border-[#24262B]'
                    }`}
                  >
                    {s.segmentCode}
                    {s.latestAssessment?.hiddenRiskFlag ? ' !' : ''}
                  </button>
                ))}
              </div>

              {segDetail?.latestAssessment && (
                <div className="space-y-5">
                  <div className="grid sm:grid-cols-4 gap-4">
                    <div className="p-4 rounded-xl bg-[#101113] border border-[#24262B]">
                      <p className="text-xs text-[#A1A1AA]">Risk Score (Separate)</p>
                      <p className="text-2xl font-mono tabular-nums font-bold text-[#D94848] mt-1">
                        {segDetail.latestAssessment.riskScore} / 100
                      </p>
                      <p className="text-xs text-[#D4D4D8] mt-1">
                        {segDetail.latestAssessment.riskCategory}
                      </p>
                    </div>
                    <div className="p-4 rounded-xl bg-[#101113] border border-[#24262B]">
                      <p className="text-xs text-[#A1A1AA]">Evidence Confidence (Separate)</p>
                      <p className="text-2xl font-mono tabular-nums font-bold text-[#FFE600] mt-1">
                        {segDetail.latestAssessment.evidenceConfidence}%
                      </p>
                      <p className="text-xs text-[#D4D4D8] mt-1">
                        {segDetail.latestAssessment.confidenceLabel}
                      </p>
                    </div>
                    <div className="p-4 rounded-xl bg-[#101113] border border-[#24262B]">
                      <p className="text-xs text-[#A1A1AA]">Priority Index</p>
                      <p className="text-2xl font-mono tabular-nums font-bold text-white mt-1">
                        {segDetail.latestAssessment.priorityIndex}
                      </p>
                      <p className="text-[11px] text-[#8E929B] mt-1">
                        0.60 Risk + 0.25 Exposure + 0.15 Urgency
                      </p>
                    </div>
                    <div className="p-4 rounded-xl bg-[#101113] border border-[#24262B]">
                      <p className="text-xs text-[#A1A1AA]">Hidden Risk Flag</p>
                      <p
                        className={`text-lg font-bold mt-2 ${
                          segDetail.latestAssessment.hiddenRiskFlag
                            ? 'text-[#FFE600]'
                            : 'text-[#8E929B]'
                        }`}
                      >
                        {segDetail.latestAssessment.hiddenRiskFlag
                          ? 'Verification Needed'
                          : 'Not Flagged'}
                      </p>
                    </div>
                  </div>

                  <div className="overflow-x-auto rounded-xl border border-[#24262B] bg-[#101113]">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-[#24262B] text-[#8E929B] bg-[#0B0C0E]">
                        <tr>
                          <th className="py-3 px-4">Indicator</th>
                          <th className="py-3 px-4 text-right">Value</th>
                          <th className="py-3 px-4 text-right">Threshold</th>
                          <th className="py-3 px-4 text-right">Weight</th>
                          <th className="py-3 px-4 text-right">Score</th>
                          <th className="py-3 px-4 text-right">Contribution</th>
                          <th className="py-3 px-4">Source / Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#24262B]">
                        {segDetail.latestAssessment.formulaBreakdownJson.map((row) => (
                          <tr key={row.indicatorKey} className="hover:bg-[#17191C]">
                            <td className="py-3 px-4 text-white font-medium">
                              {row.indicatorName}
                            </td>
                            <td className="py-3 px-4 text-right font-mono tabular-nums text-[#D4D4D8]">
                              {row.rawValue !== null ? `${row.rawValue} ${row.unit}` : 'Missing'}
                            </td>
                            <td className="py-3 px-4 text-right font-mono tabular-nums text-[#8E929B]">
                              {row.thresholdValue}
                            </td>
                            <td className="py-3 px-4 text-right font-mono tabular-nums text-[#8E929B]">
                              {(row.weight * 100).toFixed(0)}%
                            </td>
                            <td className="py-3 px-4 text-right font-mono tabular-nums text-white">
                              {row.normalizedScore !== null ? row.normalizedScore.toFixed(1) : '—'}
                            </td>
                            <td className="py-3 px-4 text-right font-mono tabular-nums text-[#FFE600]">
                              {row.weightedContribution !== null
                                ? row.weightedContribution.toFixed(2)
                                : 'Excluded'}
                            </td>
                            <td className="py-3 px-4 text-[#A1A1AA]">
                              {row.status === 'MISSING'
                                ? 'Missing (not assumed zero)'
                                : `${row.dataSource}${row.isVerified ? ' · Verified' : ' · Historical'}`}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* FIELD VERIFICATION & SATELLITE IMAGERY VALIDATION */}
          {tab === 'verification' && segDetail && (
            <div className="space-y-6">
              <div>
                <h1 className="font-display text-2xl font-bold text-white">
                  Field Verification & Satellite Imagery Review — {segDetail.segment.segmentCode}
                </h1>
                <p className="text-sm text-[#A1A1AA] mt-1">
                  Satellite imagery supports alignment context only; it does not prove live road
                  defects. Observations are append-only to preserve conflicting historical records.
                </p>
              </div>

              <div className="grid lg:grid-cols-2 gap-6">
                {/* Satellite Review Card */}
                <div className="p-5 rounded-xl bg-[#101113] border border-[#24262B] space-y-4">
                  <h2 className="font-display text-base font-semibold text-white">
                    Satellite Corridor Validation
                  </h2>
                  <div className="grid sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs text-[#A1A1AA] mb-1">Review Status</label>
                      <select
                        value={satStatus}
                        onChange={(e) =>
                          setSatStatus(e.target.value as 'PENDING' | 'REVIEWED' | 'CONCERN_FLAGGED')
                        }
                        className="w-full h-10 px-3 rounded-lg bg-[#17191C] border border-[#2C3038] text-xs text-white"
                      >
                        <option value="PENDING">Pending</option>
                        <option value="REVIEWED">Reviewed</option>
                        <option value="CONCERN_FLAGGED">Concern Flagged</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs text-[#A1A1AA] mb-1">Imagery Date</label>
                      <input
                        type="date"
                        value={satDate}
                        onChange={(e) => setSatDate(e.target.value)}
                        className="w-full h-10 px-3 rounded-lg bg-[#17191C] border border-[#2C3038] text-xs text-white"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block text-xs text-[#A1A1AA] mb-1">Engineer Notes</label>
                    <textarea
                      rows={3}
                      value={satNotes}
                      onChange={(e) => setSatNotes(e.target.value)}
                      placeholder="Alignment, junction geometry, visible vegetation obstruction..."
                      className="w-full p-3 rounded-lg bg-[#17191C] border border-[#2C3038] text-xs text-white"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleSaveSatellite()}
                    className="px-4 py-2 rounded-lg bg-[#FFE600] text-[#070708] text-xs font-semibold"
                  >
                    Save Satellite Review
                  </button>
                </div>

                {/* Live Field Observation Form */}
                <form
                  onSubmit={handleAddEvidence}
                  className="p-5 rounded-xl bg-[#101113] border border-[#24262B] space-y-3"
                >
                  <h2 className="font-display text-base font-semibold text-white">
                    Log Field Verification Observation
                  </h2>
                  <div className="grid sm:grid-cols-2 gap-3">
                    <input
                      required
                      placeholder="Hazard category (e.g. Faded Crossing)"
                      value={obsCategory}
                      onChange={(e) => setObsCategory(e.target.value)}
                      className="h-10 px-3 rounded-lg bg-[#17191C] border border-[#2C3038] text-xs text-white"
                    />
                    <select
                      value={obsSeverity}
                      onChange={(e) => setObsSeverity(e.target.value as 'HIGH' | 'MEDIUM' | 'LOW')}
                      className="h-10 px-3 rounded-lg bg-[#17191C] border border-[#2C3038] text-xs text-white"
                    >
                      <option value="HIGH">High Severity</option>
                      <option value="MEDIUM">Medium Severity</option>
                      <option value="LOW">Low Severity</option>
                    </select>
                  </div>
                  <textarea
                    required
                    rows={2}
                    placeholder="Observation description..."
                    value={obsDesc}
                    onChange={(e) => setObsDesc(e.target.value)}
                    className="w-full p-3 rounded-lg bg-[#17191C] border border-[#2C3038] text-xs text-white"
                  />
                  <input
                    required
                    placeholder="Recommended driver precaution..."
                    value={obsPrecaution}
                    onChange={(e) => setObsPrecaution(e.target.value)}
                    className="w-full h-10 px-3 rounded-lg bg-[#17191C] border border-[#2C3038] text-xs text-white"
                  />
                  <div className="grid sm:grid-cols-2 gap-3">
                    <input
                      required
                      value={obsSource}
                      onChange={(e) => setObsSource(e.target.value)}
                      className="h-10 px-3 rounded-lg bg-[#17191C] border border-[#2C3038] text-xs text-white"
                    />
                    <input
                      required
                      type="date"
                      value={obsDate}
                      onChange={(e) => setObsDate(e.target.value)}
                      className="h-10 px-3 rounded-lg bg-[#17191C] border border-[#2C3038] text-xs text-white"
                    />
                  </div>
                  <div className="flex flex-wrap items-center gap-3">
                    <label className="px-3 py-2 rounded-lg bg-[#17191C] border border-[#2C3038] text-xs text-white cursor-pointer">
                      {obsPhoto ? 'Photo attached (compressed)' : 'Upload / Capture Photo'}
                      <input
                        type="file"
                        accept="image/*"
                        capture="environment"
                        className="hidden"
                        onChange={async (e) => {
                          const f = e.target.files?.[0];
                          if (!f) return;
                          try {
                            const url = await compressImageToDataUrl(f);
                            setObsPhoto(url);
                          } catch {
                            setError('Could not compress selected image.');
                          }
                        }}
                      />
                    </label>
                    <select
                      value={obsConflictId ?? ''}
                      onChange={(e) => setObsConflictId(e.target.value ? Number(e.target.value) : null)}
                      className="h-9 px-2.5 rounded-lg bg-[#17191C] border border-[#2C3038] text-xs text-[#D4D4D8]"
                    >
                      <option value="">No conflict with prior record</option>
                      {segDetail.evidence.map((ev) => (
                        <option key={ev.id} value={ev.id}>
                          Flag conflict with #{ev.id} ({ev.observationDate})
                        </option>
                      ))}
                    </select>
                  </div>
                  <button
                    type="submit"
                    className="px-4 py-2 rounded-lg bg-[#FFE600] text-[#070708] text-xs font-semibold"
                  >
                    Submit Evidence Record
                  </button>
                </form>
              </div>

              {/* Immutable Evidence Ledger */}
              <div className="space-y-3">
                <h2 className="font-display text-base font-semibold text-white">
                  Evidence History (Original Records Preserved)
                </h2>
                {segDetail.evidence.map((ev) => (
                  <div
                    key={ev.id}
                    className="p-4 rounded-xl bg-[#101113] border border-[#24262B] flex flex-col sm:flex-row gap-4 justify-between"
                  >
                    <div className="space-y-1">
                      <p className="text-xs font-mono text-[#FFE600]">
                        Level {ev.evidenceLevel} · {ev.verificationStatus} · {ev.observationDate} ·{' '}
                        {ev.dataSource}
                        {ev.conflictsWithId ? ` · Conflicts with #${ev.conflictsWithId}` : ''}
                      </p>
                      <h3 className="text-sm font-semibold text-white">{ev.hazardCategory}</h3>
                      <p className="text-xs text-[#D4D4D8]">{ev.description}</p>
                      <p className="text-xs text-[#A1A1AA]">Precaution: {ev.recommendedPrecaution}</p>
                    </div>
                    {ev.photoDataUrl && (
                      <img
                        src={ev.photoDataUrl}
                        alt={ev.hazardCategory}
                        referrerPolicy="no-referrer"
                        className="w-32 h-24 object-cover rounded-lg border border-[#24262B] shrink-0"
                      />
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* INTERVENTION CATALOGUE & IRC REFERENCES */}
          {tab === 'interventions' && (
            <div className="space-y-5">
              <div>
                <h1 className="font-display text-2xl font-bold text-white">
                  Intervention Catalogue & IRC References
                </h1>
                <p className="text-sm text-[#A1A1AA] mt-1">
                  Standard codes listed below are general planning references. Verify the latest
                  official IRC edition, clause, and local SOR rate prior to tender approval.
                </p>
              </div>
              <div className="overflow-x-auto rounded-xl border border-[#24262B] bg-[#101113]">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-[#24262B] text-[#8E929B] bg-[#0B0C0E]">
                    <tr>
                      <th className="py-3 px-4">Code</th>
                      <th className="py-3 px-4">Intervention</th>
                      <th className="py-3 px-4">Category</th>
                      <th className="py-3 px-4">IRC Reference</th>
                      <th className="py-3 px-4 text-right">Indicative Rate</th>
                      <th className="py-3 px-4">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#24262B]">
                    {interventions.map((i) => (
                      <tr key={i.id} className="hover:bg-[#17191C]">
                        <td className="py-3 px-4 font-mono text-[#FFE600]">{i.code}</td>
                        <td className="py-3 px-4 text-white font-medium">{i.name}</td>
                        <td className="py-3 px-4 text-[#D4D4D8]">{i.category}</td>
                        <td className="py-3 px-4 text-[#D4D4D8]">{i.ircReference}</td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-white">
                          {INR.format(i.defaultUnitRateInr)} / {i.unit}
                        </td>
                        <td className="py-3 px-4 text-[#D99B26]">
                          {i.isEstimateUnverified ? 'Unverified Estimate' : 'Verified SOR'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* BOQ BUILDER */}
          {tab === 'boq' && (
            <div className="space-y-6">
              <div>
                <h1 className="font-display text-2xl font-bold text-white">
                  Bill of Quantities (BOQ)
                </h1>
                <p className="text-sm text-[#A1A1AA] mt-1">
                  Transparent quantities, unit rates, and rate provenance. Unverified estimates are
                  explicitly flagged.
                </p>
              </div>

              <form
                onSubmit={handleAddBoq}
                className="p-4 rounded-xl bg-[#101113] border border-[#24262B] grid md:grid-cols-5 gap-3 items-end"
              >
                <div>
                  <label className="block text-xs text-[#A1A1AA] mb-1">Segment</label>
                  <select
                    required
                    value={newBoqSegId}
                    onChange={(e) => setNewBoqSegId(Number(e.target.value))}
                    className="w-full h-10 px-2.5 rounded-lg bg-[#17191C] border border-[#2C3038] text-xs text-white"
                  >
                    <option value="">Select segment</option>
                    {overview?.segments.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.segmentCode} — {s.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs text-[#A1A1AA] mb-1">Intervention</label>
                  <select
                    required
                    value={newBoqIntId}
                    onChange={(e) => setNewBoqIntId(Number(e.target.value))}
                    className="w-full h-10 px-2.5 rounded-lg bg-[#17191C] border border-[#2C3038] text-xs text-white"
                  >
                    <option value="">Select intervention</option>
                    {interventions.map((i) => (
                      <option key={i.id} value={i.id}>
                        {i.code} — {i.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs text-[#A1A1AA] mb-1">Quantity</label>
                  <input
                    required
                    type="number"
                    min="0.1"
                    step="0.1"
                    value={newBoqQty}
                    onChange={(e) => setNewBoqQty(e.target.value)}
                    className="w-full h-10 px-3 rounded-lg bg-[#17191C] border border-[#2C3038] text-xs text-white font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[#A1A1AA] mb-1">Notes</label>
                  <input
                    value={newBoqNotes}
                    onChange={(e) => setNewBoqNotes(e.target.value)}
                    placeholder="Site notes..."
                    className="w-full h-10 px-3 rounded-lg bg-[#17191C] border border-[#2C3038] text-xs text-white"
                  />
                </div>
                <button
                  type="submit"
                  className="h-10 px-4 rounded-lg bg-[#FFE600] text-[#070708] text-xs font-semibold"
                >
                  Add Line Item
                </button>
              </form>

              <div className="overflow-x-auto rounded-xl border border-[#24262B] bg-[#101113]">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-[#24262B] text-[#8E929B] bg-[#0B0C0E]">
                    <tr>
                      <th className="py-3 px-4">Budget</th>
                      <th className="py-3 px-4">Segment</th>
                      <th className="py-3 px-4">Intervention</th>
                      <th className="py-3 px-4 text-right">Qty</th>
                      <th className="py-3 px-4 text-right">Rate</th>
                      <th className="py-3 px-4 text-right">Total</th>
                      <th className="py-3 px-4">Estimate Status</th>
                      <th className="py-3 px-4"></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#24262B]">
                    {boqItems.map((b) => (
                      <tr key={b.id} className="hover:bg-[#17191C]">
                        <td className="py-3 px-4">
                          <input
                            type="checkbox"
                            checked={b.selectedForBudget}
                            onChange={async (e) => {
                              try {
                                await apiFetch(`/api/eng/boq/${b.id}`, {
                                  method: 'PATCH',
                                  body: JSON.stringify({ selectedForBudget: e.target.checked }),
                                });
                                await loadAll();
                              } catch (err) {
                                setError(err instanceof Error ? err.message : 'Unable to update BOQ selection.');
                              }
                            }}
                          />
                        </td>
                        <td className="py-3 px-4 font-mono text-[#FFE600]">{b.segmentCode}</td>
                        <td className="py-3 px-4 text-white">{b.interventionName}</td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums">
                          {b.quantity} {b.unit}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums">
                          {INR.format(b.unitRateInr)}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-[#FFE600]">
                          {INR.format(b.totalAmountInr)}
                        </td>
                        <td className="py-3 px-4 text-[#D99B26]">{b.estimateStatus}</td>
                        <td className="py-3 px-4 text-right">
                          <button
                            type="button"
                            onClick={async () => {
                              try {
                                await apiFetch(`/api/eng/boq/${b.id}`, { method: 'DELETE' });
                                await loadAll();
                              } catch (err) {
                                setError(err instanceof Error ? err.message : 'Unable to delete BOQ item.');
                              }
                            }}
                            className="text-[#8E929B] hover:text-[#FCA5A5]"
                            aria-label="Delete BOQ item"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* BUDGET PRIORITISATION */}
          {tab === 'budget' && budget && (
            <div className="space-y-6">
              <div className="flex flex-wrap items-end justify-between gap-4">
                <div>
                  <h1 className="font-display text-2xl font-bold text-white">
                    Budget Prioritisation
                  </h1>
                  <p className="text-sm text-[#A1A1AA] mt-1">
                    Ranked transparently by Priority Index — never an unexplained optimization score.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    value={budgetInput}
                    onChange={(e) => setBudgetInput(e.target.value)}
                    className="h-9 w-40 px-3 rounded-lg bg-[#101113] border border-[#2C3038] text-xs text-white font-mono"
                  />
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        await apiFetch('/api/eng/budget/available', {
                          method: 'PATCH',
                          body: JSON.stringify({ amountInr: Number(budgetInput) }),
                        });
                        flashNotice('Available budget updated.');
                        await loadAll();
                      } catch (err) {
                        setError(err instanceof Error ? err.message : 'Unable to update available budget.');
                      }
                    }}
                    className="h-9 px-3 rounded-lg bg-[#FFE600] text-[#070708] text-xs font-semibold"
                  >
                    Set Budget
                  </button>
                </div>
              </div>

              <div className="grid sm:grid-cols-3 gap-4">
                <div className="p-4 rounded-xl bg-[#101113] border border-[#24262B]">
                  <p className="text-xs text-[#A1A1AA]">Available Budget</p>
                  <p className="text-2xl font-mono tabular-nums font-bold text-white mt-1">
                    {INR.format(budget.availableBudgetInr)}
                  </p>
                </div>
                <div className="p-4 rounded-xl bg-[#101113] border border-[#24262B]">
                  <p className="text-xs text-[#A1A1AA]">Selected Implementation Cost</p>
                  <p className="text-2xl font-mono tabular-nums font-bold text-[#FFE600] mt-1">
                    {INR.format(budget.selectedCostInr)}
                  </p>
                </div>
                <div className="p-4 rounded-xl bg-[#101113] border border-[#24262B]">
                  <p className="text-xs text-[#A1A1AA]">Remaining Budget</p>
                  <p
                    className={`text-2xl font-mono tabular-nums font-bold mt-1 ${
                      budget.remainingBudgetInr < 0 ? 'text-[#D94848]' : 'text-[#2E9E6B]'
                    }`}
                  >
                    {INR.format(budget.remainingBudgetInr)}
                  </p>
                </div>
              </div>

              <div className="overflow-x-auto rounded-xl border border-[#24262B] bg-[#101113]">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-[#24262B] text-[#8E929B] bg-[#0B0C0E]">
                    <tr>
                      <th className="py-3 px-4">Segment</th>
                      <th className="py-3 px-4 text-right">Priority Index</th>
                      <th className="py-3 px-4 text-right">Risk Score</th>
                      <th className="py-3 px-4 text-right">Evidence Conf.</th>
                      <th className="py-3 px-4 text-right">Total Est. Cost</th>
                      <th className="py-3 px-4 text-right">Selected Cost</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#24262B]">
                    {budget.segmentWise.map((row) => (
                      <tr key={row.segmentId} className="hover:bg-[#17191C]">
                        <td className="py-3 px-4">
                          <span className="font-mono text-[#FFE600] mr-2">{row.segmentCode}</span>
                          <span className="text-white">{row.name}</span>
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold text-[#FFE600]">
                          {row.priorityIndex.toFixed(1)}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-[#D94848]">
                          {row.riskScore.toFixed(1)}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-[#D4D4D8]">
                          {row.evidenceConfidence.toFixed(1)}%
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums">
                          {INR.format(row.totalCostInr)}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-white">
                          {INR.format(row.selectedCostInr)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* REPORTS & APPROVAL WORKFLOW */}
          {tab === 'reports' && (
            <div className="space-y-6">
              <div>
                <h1 className="font-display text-2xl font-bold text-white">
                  Reports & Approval Workflow
                </h1>
                <p className="text-sm text-[#A1A1AA] mt-1">
                  Exports and approval transitions are restricted to authorized Engineers and Super
                  Admins and recorded in the audit log.
                </p>
              </div>

              <div className="flex flex-wrap gap-3">
                <button
                  type="button"
                  onClick={() => void handleExportCsv('segments')}
                  className="px-4 py-2.5 rounded-lg bg-[#FFE600] text-[#070708] text-xs font-semibold flex items-center gap-2"
                >
                  <Download className="w-4 h-4" />
                  Export Segment Assessment CSV
                </button>
                <button
                  type="button"
                  onClick={() => void handleExportCsv('boq')}
                  className="px-4 py-2.5 rounded-lg bg-[#17191C] border border-[#2C3038] text-white text-xs font-semibold flex items-center gap-2"
                >
                  <Download className="w-4 h-4 text-[#FFE600]" />
                  Export BOQ Report CSV
                </button>
              </div>

              {segDetail && (
                <div className="p-5 rounded-xl bg-[#101113] border border-[#24262B] space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h2 className="font-display text-base font-semibold text-white">
                        Approval Workflow — {segDetail.segment.segmentCode}: {segDetail.segment.name}
                      </h2>
                      <p className="text-xs text-[#A1A1AA] mt-0.5">
                        Current Status:{' '}
                        <span className="text-[#FFE600] font-semibold">
                          {segDetail.segment.approvalStatus}
                        </span>
                      </p>
                    </div>
                  </div>
                  <input
                    value={approvalComment}
                    onChange={(e) => setApprovalComment(e.target.value)}
                    placeholder="Optional review comment..."
                    className="w-full h-10 px-3 rounded-lg bg-[#17191C] border border-[#2C3038] text-xs text-white"
                  />
                  <div className="flex flex-wrap gap-2">
                    {[
                      'DRAFT',
                      'SUBMITTED',
                      'UNDER_REVIEW',
                      'VERIFICATION_REQUIRED',
                      'APPROVED',
                      'REJECTED',
                      'IMPLEMENTED',
                    ].map((st) => {
                      const adminOnly = ['APPROVED', 'REJECTED', 'IMPLEMENTED'].includes(st);
                      const disabled = adminOnly && user.role !== 'SUPER_ADMIN';
                      return (
                        <button
                          key={st}
                          type="button"
                          disabled={disabled}
                          title={disabled ? 'Requires Super Admin authorization' : undefined}
                          onClick={() => void handleApproval(st)}
                          className="px-3 py-1.5 rounded-lg bg-[#17191C] hover:bg-[#24262B] border border-[#2C3038] text-[11px] font-medium text-white disabled:opacity-40 disabled:cursor-not-allowed"
                        >
                          Set {st.replace(/_/g, ' ')}
                          {disabled ? ' (Admin)' : ''}
                        </button>
                      );
                    })}
                  </div>
                  {segDetail.approvals.length > 0 && (
                    <div className="pt-3 border-t border-[#24262B] space-y-2">
                      {segDetail.approvals.map((a) => (
                        <div key={a.id} className="text-xs text-[#A1A1AA]">
                          <span className="text-white font-medium">{a.actorName}</span> ({a.actorRole})
                          moved status from {a.fromStatus || '—'} to{' '}
                          <span className="text-[#FFE600]">{a.toStatus}</span>
                          {a.comment ? ` — "${a.comment}"` : ''}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* ENGINEERING AI ASSISTANT */}
          {tab === 'assistant' && (
            <AssistantPanel
              mode={mode}
              role={user.role}
              context={{ selectedSegmentCode: segDetail?.segment.segmentCode }}
            />
          )}

          {/* SUPER ADMIN PANEL */}
          {tab === 'admin' && user.role === 'SUPER_ADMIN' && <AdminPanel />}
        </div>
      </main>

      {/* Add Segment Modal */}
      {showNewSeg && (
        <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4">
          <form
            onSubmit={handleCreateSegment}
            className="w-full max-w-md p-6 rounded-xl bg-[#101113] border border-[#24262B] space-y-4"
          >
            <h2 className="font-display text-lg font-bold text-white">
              Add New Road Segment ({mode})
            </h2>
            <input
              required
              placeholder="Segment Code (e.g. LIVE-01)"
              value={newSegCode}
              onChange={(e) => setNewSegCode(e.target.value)}
              className="w-full h-10 px-3 rounded-lg bg-[#17191C] border border-[#2C3038] text-sm text-white"
            />
            <input
              required
              placeholder="Segment Name"
              value={newSegName}
              onChange={(e) => setNewSegName(e.target.value)}
              className="w-full h-10 px-3 rounded-lg bg-[#17191C] border border-[#2C3038] text-sm text-white"
            />
            <input
              required
              placeholder="Road / Highway Name"
              value={newSegRoad}
              onChange={(e) => setNewSegRoad(e.target.value)}
              className="w-full h-10 px-3 rounded-lg bg-[#17191C] border border-[#2C3038] text-sm text-white"
            />
            <div className="grid grid-cols-2 gap-3">
              <input
                required
                placeholder="Start Lat"
                value={newSegLat}
                onChange={(e) => setNewSegLat(e.target.value)}
                className="h-10 px-3 rounded-lg bg-[#17191C] border border-[#2C3038] text-sm text-white font-mono"
              />
              <input
                required
                placeholder="Start Lng"
                value={newSegLng}
                onChange={(e) => setNewSegLng(e.target.value)}
                className="h-10 px-3 rounded-lg bg-[#17191C] border border-[#2C3038] text-sm text-white font-mono"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowNewSeg(false)}
                className="px-4 py-2 rounded-lg text-xs text-[#A1A1AA] hover:text-white"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-[#FFE600] text-[#070708] text-xs font-semibold"
              >
                Create Segment
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
