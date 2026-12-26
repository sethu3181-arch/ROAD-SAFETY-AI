import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Shield,
  Home,
  Navigation,
  MapPin,
  Radio,
  AlertTriangle,
  MessageSquare,
  Bell,
  FileText,
  User,
  Settings,
  HelpCircle,
  Volume2,
  VolumeX,
  LogOut,
  Plus,
  Play,
  Square,
  Wrench,
  Menu,
  X,
} from 'lucide-react';
import { apiFetch, getActiveBearerToken } from '../../lib/api.ts';
import type {
  DataMode,
  DriverHazard,
  DriverNotification,
  GpsSnapshot,
  GuardianDirection,
  GuardianIntentionStatus,
  GuardianUrgency,
  GuardianWarning,
  RouteOptionSummary,
  TrafficDensitySummary,
  TurnIntention,
  UserProfile,
} from '../../types.ts';
import { DriverMapCanvas } from './DriverMapCanvas.tsx';
import { PlaceSearchInput } from './PlaceSearchInput.tsx';
import { PermissionCentre } from './PermissionCentre.tsx';
import { AssistantPanel } from './AssistantPanel.tsx';
import {
  AlertCooldownTracker,
  buildRoadAheadWarnings,
  type ElevationSample,
  type NearbyPlaceItem,
} from '../../lib/road-ahead-engine.ts';

type DriverPage =
  | 'home'
  | 'navigation'
  | 'gps'
  | 'guardian'
  | 'protocol'
  | 'assistant'
  | 'notifications'
  | 'reports'
  | 'profile'
  | 'settings'
  | 'help';

interface DriverShellProps {
  user: UserProfile;
  mode: DataMode;
  onModeChange: (mode: DataMode) => void;
  onLogout: () => void;
  onUserUpdated?: (user: UserProfile) => void;
  onSwitchToEngineering?: () => void;
}

function getGreeting(name: string): string {
  const hour = new Date().getHours();
  const timeWord = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
  return `${timeWord}, ${name}`;
}

function formatDistance(meters: number | null | undefined): string {
  if (meters === null || meters === undefined) return 'Distance unknown';
  if (meters < 1000) return `${Math.round(meters)} m`;
  return `${(meters / 1000).toFixed(1)} km`;
}

function formatDuration(ms: number): string {
  const totalMin = Math.max(1, Math.round(ms / 60000));
  if (totalMin < 60) return `${totalMin} min`;
  const hrs = Math.floor(totalMin / 60);
  const mins = totalMin % 60;
  return `${hrs} hr ${mins} min`;
}

function mapGoogleManeuver(raw: string | undefined): TurnIntention {
  if (!raw) return 'UNKNOWN';
  const s = raw.toUpperCase();
  if (s.includes('U_TURN') || s.includes('UTURN')) return 'U_TURN';
  if (s.includes('RIGHT')) return 'RIGHT';
  if (s.includes('LEFT')) return 'LEFT';
  if (s.includes('STRAIGHT') || s.includes('CONTINUE') || s.includes('DEPART')) return 'STRAIGHT';
  return 'UNKNOWN';
}

function extractNextManoeuvreAndRouteSlice(
  activeRoute: RouteOptionSummary | null,
  gps: GpsSnapshot | null,
): { routePoints?: Array<{ lat: number; lng: number }>; nextManoeuvre: TurnIntention } {
  if (!activeRoute || activeRoute.path.length < 2) {
    return { nextManoeuvre: 'UNKNOWN' };
  }
  const path = activeRoute.path;
  let startIdx = 0;
  if (gps) {
    let bestDistSq = Infinity;
    for (let i = 0; i < path.length; i++) {
      const dLat = path[i].lat - gps.lat;
      const dLng = path[i].lng - gps.lng;
      const dSq = dLat * dLat + dLng * dLng;
      if (dSq < bestDistSq) {
        bestDistSq = dSq;
        startIdx = i;
      }
    }
  }
  const slice = path.slice(startIdx, startIdx + 25);
  const firstStep = activeRoute.steps.find((s) => mapGoogleManeuver(s.maneuver) !== 'UNKNOWN');
  const nextManoeuvre = mapGoogleManeuver(firstStep?.maneuver);
  return {
    routePoints: slice.length >= 2 ? slice : undefined,
    nextManoeuvre,
  };
}

function intentionStatusLabel(status: GuardianIntentionStatus): string {
  switch (status) {
    case 'CONFIRMED_MOVEMENT':
      return 'Confirmed Movement';
    case 'PLANNED_ROUTE':
      return 'Planned Route (Not Guaranteed)';
    case 'DEVIATING':
      return 'Deviating from Plan';
    default:
      return 'Direction Unknown';
  }
}

function urgencyStyles(u: GuardianUrgency): { card: string; badge: string; text: string } {
  switch (u) {
    case 'CRITICAL':
      return {
        card: 'bg-[#361111] border-[#DC2626]',
        badge: 'bg-[#DC2626] text-white',
        text: 'text-[#FEE2E2]',
      };
    case 'HIGH':
      return {
        card: 'bg-[#2A1515] border-[#B45309]',
        badge: 'bg-[#F59E0B] text-[#0B0C0E]',
        text: 'text-[#FECACA]',
      };
    case 'CAUTION':
      return {
        card: 'bg-[#1F1B0E] border-[#A16207]',
        badge: 'bg-[#FACC15] text-[#0B0C0E]',
        text: 'text-[#FDE68A]',
      };
    default:
      return {
        card: 'bg-[#141A22] border-[#334155]',
        badge: 'bg-[#38BDF8] text-[#0B0C0E]',
        text: 'text-[#BAE6FD]',
      };
  }
}

const DirectionArrow: React.FC<{ direction: GuardianDirection }> = ({ direction }) => {
  const rotation =
    direction === 'RIGHT'
      ? 90
      : direction === 'LEFT'
        ? -90
        : direction === 'OPPOSITE' || direction === 'BEHIND'
          ? 180
          : 0;
  if (direction === 'INTERSECTION') {
    return (
      <svg viewBox="0 0 24 24" className="w-6 h-6 text-[#FACC15] shrink-0" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true">
        <path d="M12 3v18M3 12h18" strokeLinecap="round" />
        <circle cx="12" cy="12" r="3" className="fill-[#FACC15]/25" />
      </svg>
    );
  }
  return (
    <svg
      viewBox="0 0 24 24"
      className="w-6 h-6 text-[#FACC15] shrink-0"
      style={{ transform: `rotate(${rotation}deg)` }}
      fill="none"
      stroke="currentColor"
      strokeWidth="2.4"
      aria-hidden="true"
    >
      <path d="M12 19V5M6 11l6-6 6 6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
};

export const DriverShell: React.FC<DriverShellProps> = ({
  user,
  mode,
  onModeChange,
  onLogout,
  onUserUpdated,
  onSwitchToEngineering,
}) => {
  const [page, setPage] = useState<DriverPage>('home');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // GPS state
  const [gpsStatus, setGpsStatus] = useState<'idle' | 'active' | 'paused' | 'denied' | 'error'>('idle');
  const [gps, setGps] = useState<GpsSnapshot | null>(null);
  const [currentRoad, setCurrentRoad] = useState<string | null>(null);
  const watchIdRef = useRef<number | null>(null);
  const lastGeocodeRef = useRef<string>('');

  // Voice alerts preference (non-sensitive UI setting only; never stores tokens)
  const [voiceEnabled, setVoiceEnabled] = useState<boolean>(() => {
    try {
      return localStorage.getItem('rs_voice_enabled') === 'true';
    } catch {
      return false;
    }
  });
  const lastSpokenRef = useRef<string>('');
  const [profileName, setProfileName] = useState(user.displayName);
  const [profileStatus, setProfileStatus] = useState<string | null>(null);
  const [profileSaving, setProfileSaving] = useState(false);
  const [notifError, setNotifError] = useState<string | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem('rs_voice_enabled', String(voiceEnabled));
    } catch {
      // Storage unavailable
    }
  }, [voiceEnabled]);

  useEffect(() => {
    setProfileName(user.displayName);
  }, [user.displayName]);

  // Journey planning
  const [useGpsOrigin, setUseGpsOrigin] = useState(true);
  const [originText, setOriginText] = useState('');
  const [manualOrigin, setManualOrigin] = useState<{ lat: number; lng: number; label: string } | null>(null);
  const [destText, setDestText] = useState('');
  const [destination, setDestination] = useState<{ lat: number; lng: number; label: string } | null>(null);
  const [waypointText, setWaypointText] = useState('');
  const [waypoints, setWaypoints] = useState<Array<{ lat: number; lng: number; label: string }>>([]);
  const [showWaypointInput, setShowWaypointInput] = useState(false);
  const [routes, setRoutes] = useState<RouteOptionSummary[]>([]);
  const [selectedRouteId, setSelectedRouteId] = useState<string | null>(null);
  const [routeError, setRouteError] = useState<string | null>(null);
  const [navigating, setNavigating] = useState(false);

  // Road-ahead awareness
  const [hazards, setHazards] = useState<DriverHazard[]>([]);
  const [hazardNotice, setHazardNotice] = useState<string | null>(null);
  const [nearbyPlaces, setNearbyPlaces] = useState<NearbyPlaceItem[]>([]);
  const [elevationSamples, setElevationSamples] = useState<ElevationSample[]>([]);
  const roadAheadCooldownRef = useRef(new AlertCooldownTracker(45_000));
  const [notifications, setNotifications] = useState<DriverNotification[]>([]);

  // Guardian Network WebSocket state
  const wsRef = useRef<WebSocket | null>(null);
  const seqRef = useRef(0);
  const [guardianConnected, setGuardianConnected] = useState(false);
  const [guardianConsented, setGuardianConsented] = useState(false);
  const [guardianWarnings, setGuardianWarnings] = useState<GuardianWarning[]>([]);
  const [trafficDensity, setTrafficDensity] = useState<TrafficDensitySummary | null>(null);
  const [guardianError, setGuardianError] = useState<string | null>(null);
  const [intendedManoeuvre, setIntendedManoeuvre] = useState<'STRAIGHT' | 'LEFT' | 'RIGHT' | 'UNKNOWN'>('UNKNOWN');
  const [wsReconnectTick, setWsReconnectTick] = useState(0);

  const activeOrigin = useMemo(() => {
    if (useGpsOrigin && gps) return { lat: gps.lat, lng: gps.lng, label: currentRoad || 'Current location' };
    return manualOrigin;
  }, [useGpsOrigin, gps, currentRoad, manualOrigin]);

  const activeRoute = useMemo(() => {
    if (routes.length === 0) return null;
    return routes.find((r) => r.id === selectedRouteId) || routes[0];
  }, [routes, selectedRouteId]);

  useEffect(() => {
    if (!activeRoute) setElevationSamples([]);
  }, [activeRoute]);

  const roadAheadWarnings = useMemo(() => {
    return buildRoadAheadWarnings({
      gps,
      routePath: activeRoute?.path ?? null,
      hazards,
      nearbyPlaces,
      elevationSamples,
      cooldownTracker: roadAheadCooldownRef.current,
    });
  }, [gps, activeRoute, hazards, nearbyPlaces, elevationSamples]);

  const speakAlert = useCallback(
    (text: string) => {
      if (!voiceEnabled || typeof window === 'undefined' || !('speechSynthesis' in window)) return;
      if (lastSpokenRef.current === text) return;
      lastSpokenRef.current = text;
      const u = new SpeechSynthesisUtterance(text);
      u.rate = 1.0;
      window.speechSynthesis.cancel();
      window.speechSynthesis.speak(u);
    },
    [voiceEnabled],
  );
  const speakAlertRef = useRef(speakAlert);
  useEffect(() => {
    speakAlertRef.current = speakAlert;
  }, [speakAlert]);

  // Announce highest-priority road-ahead warning (cooldown-gated; yields to active Guardian alerts)
  useEffect(() => {
    if (guardianWarnings.length > 0) return;
    const speakable = roadAheadWarnings.find(
      (w) => w.voiceShouldSpeak && (w.severity === 'HIGH' || w.severity === 'MEDIUM'),
    );
    if (speakable) {
      speakAlertRef.current(speakable.message);
    }
  }, [roadAheadWarnings, guardianWarnings.length]);

  // Start / pause / stop real browser GPS
  const stopGps = useCallback(() => {
    if (watchIdRef.current !== null && navigator.geolocation) {
      navigator.geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }
    setGpsStatus('idle');
    setGps(null);
  }, []);

  const pauseGps = useCallback(() => {
    if (watchIdRef.current !== null && navigator.geolocation) {
      navigator.geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }
    setGpsStatus('paused');
  }, []);

  const startGps = useCallback(() => {
    if (!navigator.geolocation) {
      setGpsStatus('error');
      return;
    }
    if (watchIdRef.current !== null) {
      navigator.geolocation.clearWatch(watchIdRef.current);
    }
    watchIdRef.current = navigator.geolocation.watchPosition(
      (pos) => {
        setGpsStatus('active');
        const snap: GpsSnapshot = {
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          speedMps: pos.coords.speed,
          headingDeg: pos.coords.heading,
          accuracyMeters: pos.coords.accuracy,
          timestampMs: pos.timestamp || Date.now(),
        };
        setGps(snap);

        // Reverse geocode sparingly via server proxy (avoids CORS CF1)
        const geoKey = `${snap.lat.toFixed(3)},${snap.lng.toFixed(3)}`;
        if (lastGeocodeRef.current !== geoKey) {
          lastGeocodeRef.current = geoKey;
          apiFetch<{ roadName: string | null; formattedAddress: string | null }>(
            `/api/driver/geocode?lat=${snap.lat}&lng=${snap.lng}`,
          )
            .then((res) => {
              if (res.roadName || res.formattedAddress) {
                setCurrentRoad(res.roadName || res.formattedAddress);
              }
            })
            .catch(() => {});
        }
      },
      (err) => {
        if (err.code === err.PERMISSION_DENIED) {
          setGpsStatus('denied');
        } else {
          setGpsStatus('error');
        }
      },
      { enableHighAccuracy: true, maximumAge: 3000, timeout: 12000 },
    );
  }, []);

  useEffect(() => {
    // Respect prior browser permission decision — never re-prompt after denial
    if (mode === 'LIVE' && navigator.geolocation) {
      if (navigator.permissions) {
        navigator.permissions
          .query({ name: 'geolocation' })
          .then((res) => {
            if (res.state === 'granted') {
              startGps();
            } else if (res.state === 'denied') {
              setGpsStatus('denied');
            }
          })
          .catch(() => {
            // Leave idle until user clicks Enable Live GPS
          });
      }
    }
    return () => {
      if (watchIdRef.current !== null && navigator.geolocation) {
        navigator.geolocation.clearWatch(watchIdRef.current);
      }
    };
  }, [mode, startGps]);

  // Fetch road-ahead hazards (strictly separated LIVE vs DEMO)
  useEffect(() => {
    const params = new URLSearchParams({ mode, radiusM: mode === 'DEMO' ? '25000' : '8000' });
    if (gps && mode === 'LIVE') {
      params.set('lat', String(gps.lat));
      params.set('lng', String(gps.lng));
    }
    apiFetch<{ hazards: DriverHazard[]; notice: string | null }>(
      `/api/driver/nearby-hazards?${params.toString()}`,
    )
      .then((res) => {
        setHazards(res.hazards ?? []);
        setHazardNotice(res.notice);
      })
      .catch(() => {
        setHazards([]);
        setHazardNotice('Road safety information unavailable — stay alert.');
      });
  }, [mode, gps?.lat ? gps.lat.toFixed(3) : '', gps?.lng ? gps.lng.toFixed(3) : '']);

  // Fetch notifications
  const loadNotifications = useCallback(() => {
    apiFetch<{ notifications: DriverNotification[] }>('/api/driver/notifications')
      .then((res) => setNotifications(res.notifications ?? []))
      .catch(() => {});
  }, []);

  useEffect(() => {
    loadNotifications();
  }, [loadNotifications]);

  // Connect to Guardian Network WebSocket with automatic reconnect backoff
  useEffect(() => {
    let cancelled = false;
    let socket: WebSocket | null = null;
    let reconnectTimer: number | null = null;

    getActiveBearerToken().then((token) => {
      if (cancelled || !token) return;
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const url = `${protocol}//${window.location.host}/ws/guardian?token=${encodeURIComponent(token)}&mode=${mode}`;
      socket = new WebSocket(url);
      wsRef.current = socket;

      socket.onopen = () => {
        setGuardianConnected(true);
        setGuardianError(null);
      };

      socket.onmessage = (event) => {
        try {
          const data = JSON.parse(event.data) as {
            type: string;
            warnings?: GuardianWarning[];
            trafficDensity?: TrafficDensitySummary;
            consented?: boolean;
            message?: string;
          };
          if (data.type === 'guardian:update' || data.type === 'guardian:consent_ack' || data.type === 'guardian:stopped') {
            const list = data.warnings ?? [];
            setGuardianWarnings(list);
            if (data.trafficDensity) {
              setTrafficDensity(data.trafficDensity);
            }
            if (typeof data.consented === 'boolean') {
              setGuardianConsented(data.consented);
            }
            // Server-enforced deduplication/cooldown prevents TTS spam
            const speakable = list.find((w) => w.voiceShouldSpeak);
            if (speakable) {
              speakAlertRef.current(speakable.message);
            }
          } else if (data.type === 'guardian:error' && data.message) {
            setGuardianError(data.message);
          }
        } catch {
          // Ignore malformed packets
        }
      };

      socket.onclose = (ev) => {
        setGuardianConnected(false);
        setGuardianWarnings([]);
        if (!cancelled && ev.code !== 4001 && ev.code !== 4002) {
          setGuardianError('Connection lost — reconnecting to Guardian Network...');
          reconnectTimer = window.setTimeout(() => {
            setWsReconnectTick((t) => t + 1);
          }, 3000);
        }
      };

      socket.onerror = () => {
        setGuardianConnected(false);
        setGuardianError('Guardian Network temporarily unavailable.');
      };
    });

    return () => {
      cancelled = true;
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
      socket?.close();
      wsRef.current = null;
      setGuardianConnected(false);
      setGuardianConsented(false);
      setGuardianWarnings([]);
      setTrafficDensity(null);
    };
  }, [mode, wsReconnectTick]);

  // Transmit live GPS telemetry + active route slice & upcoming manoeuvre ONLY when explicitly opted in
  useEffect(() => {
    if (!guardianConsented || !wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) return;
    if (mode === 'LIVE' && !gps) return;

    const coords = gps || {
      lat: 11.0245,
      lng: 76.9632,
      speedMps: 8,
      headingDeg: 0,
      accuracyMeters: 5,
      timestampMs: Date.now(),
    };
    const { routePoints, nextManoeuvre } = extractNextManoeuvreAndRouteSlice(activeRoute, gps);
    const effectiveIntent =
      intendedManoeuvre !== 'UNKNOWN' ? intendedManoeuvre : nextManoeuvre !== 'UNKNOWN' ? nextManoeuvre : 'UNKNOWN';

    seqRef.current += 1;
    wsRef.current.send(
      JSON.stringify({
        type: 'guardian:telemetry',
        lat: coords.lat,
        lng: coords.lng,
        speedMps: coords.speedMps ?? 0,
        headingDeg: coords.headingDeg ?? 0,
        accuracyMeters: coords.accuracyMeters,
        currentRoad: currentRoad || undefined,
        intendedManoeuvre: effectiveIntent,
        nextManoeuvre: nextManoeuvre !== 'UNKNOWN' ? nextManoeuvre : undefined,
        routePoints,
        timestampMs: Date.now(),
        seq: seqRef.current,
      }),
    );
  }, [guardianConsented, gps, intendedManoeuvre, activeRoute, currentRoad, mode]);

  const toggleGuardianConsent = (enable: boolean) => {
    setGuardianError(null);
    if (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) {
      setGuardianError('Guardian Network is reconnecting. Please try again in a moment.');
      return;
    }
    setGuardianConsented(enable);
    wsRef.current.send(
      JSON.stringify({
        type: enable ? 'guardian:set_consent' : 'guardian:stop_sharing',
        consented: enable,
        mode,
      }),
    );
  };

  // DEMO-ONLY conflict scenario injector (strictly blocked on backend in LIVE mode)
  const triggerDemoGuardianScenario = (
    scenario:
      | 'straight_vs_right_a'
      | 'straight_vs_right_b'
      | 'three_vehicle'
      | 'four_vehicle'
      | 'sudden_brake'
      | 'unknown'
      | 'deviation'
      | 'clear',
  ) => {
    if (mode !== 'DEMO' || !wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) return;
    if (scenario === 'clear') {
      wsRef.current.send(JSON.stringify({ type: 'guardian:demo_peer_update', peers: [] }));
      return;
    }
    if (!guardianConsented) {
      toggleGuardianConsent(true);
    }
    const baseLat = gps?.lat ?? 11.0245;
    const baseLng = gps?.lng ?? 76.9632;
    const now = Date.now();

    const sendEgo = (headingDeg: number, intent: TurnIntention, speedMps = 9) => {
      seqRef.current += 1;
      wsRef.current?.send(
        JSON.stringify({
          type: 'guardian:telemetry',
          lat: baseLat,
          lng: baseLng,
          speedMps,
          headingDeg,
          accuracyMeters: 4,
          intendedManoeuvre: intent,
          timestampMs: Date.now(),
          seq: seqRef.current,
        }),
      );
    };

    if (scenario === 'straight_vs_right_a') {
      // Driver A going straight north; Driver B approaching from RIGHT heading west planning RIGHT turn across path
      sendEgo(0, 'STRAIGHT');
      wsRef.current.send(
        JSON.stringify({
          type: 'guardian:demo_peer_update',
          peers: [
            {
              lat: baseLat + 0.0005,
              lng: baseLng + 0.00055,
              speedMps: 9,
              headingDeg: 270,
              intendedManoeuvre: 'RIGHT',
              accuracyMeters: 4,
              routePoints: [
                { lat: baseLat + 0.0005, lng: baseLng + 0.00055 },
                { lat: baseLat + 0.0005, lng: baseLng },
                { lat: baseLat + 0.001, lng: baseLng },
              ],
            },
          ],
        }),
      );
    } else if (scenario === 'straight_vs_right_b') {
      // Driver B perspective: turning RIGHT; peer approaching from LEFT continuing STRAIGHT
      sendEgo(270, 'RIGHT');
      wsRef.current.send(
        JSON.stringify({
          type: 'guardian:demo_peer_update',
          peers: [
            {
              lat: baseLat - 0.0005,
              lng: baseLng - 0.00055,
              speedMps: 9,
              headingDeg: 0,
              intendedManoeuvre: 'STRAIGHT',
              accuracyMeters: 4,
              routePoints: [
                { lat: baseLat - 0.0005, lng: baseLng - 0.00055 },
                { lat: baseLat + 0.0008, lng: baseLng - 0.00055 },
              ],
            },
          ],
        }),
      );
    } else if (scenario === 'three_vehicle') {
      sendEgo(0, 'STRAIGHT');
      wsRef.current.send(
        JSON.stringify({
          type: 'guardian:demo_peer_update',
          peers: [
            { lat: baseLat + 0.0005, lng: baseLng + 0.00055, speedMps: 9, headingDeg: 270, intendedManoeuvre: 'RIGHT', accuracyMeters: 4 },
            { lat: baseLat + 0.00052, lng: baseLng - 0.0006, speedMps: 8, headingDeg: 90, intendedManoeuvre: 'STRAIGHT', accuracyMeters: 5 },
          ],
        }),
      );
    } else if (scenario === 'four_vehicle') {
      sendEgo(0, 'STRAIGHT', 4);
      wsRef.current.send(
        JSON.stringify({
          type: 'guardian:demo_peer_update',
          peers: [
            { lat: baseLat + 0.00045, lng: baseLng + 0.0005, speedMps: 3.5, headingDeg: 270, intendedManoeuvre: 'RIGHT', accuracyMeters: 4 },
            { lat: baseLat + 0.0005, lng: baseLng - 0.00055, speedMps: 1.0, headingDeg: 90, intendedManoeuvre: 'STRAIGHT', accuracyMeters: 4 },
            { lat: baseLat + 0.0009, lng: baseLng, speedMps: 1.0, headingDeg: 180, intendedManoeuvre: 'LEFT', accuracyMeters: 5 },
            { lat: baseLat + 0.0003, lng: baseLng + 0.0002, speedMps: 3.0, headingDeg: 330, intendedManoeuvre: 'STRAIGHT', accuracyMeters: 5 },
          ],
        }),
      );
    } else if (scenario === 'sudden_brake') {
      sendEgo(0, 'STRAIGHT', 12);
      wsRef.current.send(
        JSON.stringify({
          type: 'guardian:demo_peer_update',
          peers: [
            {
              lat: baseLat + 0.00055,
              lng: baseLng,
              speedMps: 2,
              headingDeg: 0,
              intendedManoeuvre: 'STRAIGHT',
              accuracyMeters: 4,
              history: [
                { lat: baseLat + 0.0004, lng: baseLng, headingDeg: 0, speedMps: 12, timestampMs: now - 2000 },
                { lat: baseLat + 0.00055, lng: baseLng, headingDeg: 0, speedMps: 2, timestampMs: now },
              ],
            },
          ],
        }),
      );
    } else if (scenario === 'deviation') {
      sendEgo(0, 'STRAIGHT');
      wsRef.current.send(
        JSON.stringify({
          type: 'guardian:demo_peer_update',
          peers: [
            {
              lat: baseLat + 0.0005,
              lng: baseLng + 0.00055,
              speedMps: 8,
              headingDeg: 230,
              intendedManoeuvre: 'RIGHT',
              accuracyMeters: 4,
              history: [
                { lat: baseLat + 0.0005, lng: baseLng + 0.00075, headingDeg: 270, speedMps: 8, timestampMs: now - 2000 },
                { lat: baseLat + 0.0005, lng: baseLng + 0.00055, headingDeg: 230, speedMps: 8, timestampMs: now },
              ],
            },
          ],
        }),
      );
    } else {
      sendEgo(0, 'STRAIGHT');
      wsRef.current.send(
        JSON.stringify({
          type: 'guardian:demo_peer_update',
          peers: [
            {
              lat: baseLat + 0.0005,
              lng: baseLng + 0.0005,
              speedMps: 8,
              headingDeg: 265,
              intendedManoeuvre: 'UNKNOWN',
              accuracyMeters: 45,
            },
          ],
        }),
      );
    }
  };

  const navItems: Array<{ id: DriverPage; label: string; icon: React.ReactNode }> = [
    { id: 'home', label: 'Home', icon: <Home className="w-4 h-4" /> },
    { id: 'navigation', label: 'Navigation', icon: <Navigation className="w-4 h-4" /> },
    { id: 'gps', label: 'Live GPS', icon: <MapPin className="w-4 h-4" /> },
    { id: 'guardian', label: 'Guardian Network', icon: <Radio className="w-4 h-4" /> },
    { id: 'protocol', label: 'Safety Protocol', icon: <AlertTriangle className="w-4 h-4" /> },
    { id: 'assistant', label: 'AI Assistant', icon: <MessageSquare className="w-4 h-4" /> },
    { id: 'notifications', label: 'Notifications', icon: <Bell className="w-4 h-4" /> },
    { id: 'reports', label: 'Reports', icon: <FileText className="w-4 h-4" /> },
    { id: 'profile', label: 'Profile', icon: <User className="w-4 h-4" /> },
    { id: 'settings', label: 'Settings', icon: <Settings className="w-4 h-4" /> },
    { id: 'help', label: 'Help', icon: <HelpCircle className="w-4 h-4" /> },
  ];

  const unreadCount = notifications.filter((n) => !n.isRead).length;

  return (
    <div className="min-h-screen bg-[#0B0C0E] text-[#F4F4F5] flex flex-col lg:flex-row">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:flex-col w-60 shrink-0 border-r border-[#262A31] bg-[#0B0C0E]">
        <div className="h-16 px-5 border-b border-[#262A31] flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-[#FACC15] flex items-center justify-center text-[#0B0C0E]">
            <Shield className="w-5 h-5" strokeWidth={2.5} />
          </div>
          <span className="font-display text-lg font-bold text-white whitespace-nowrap">
            RoadShield AI
          </span>
        </div>

        <nav className="flex-1 overflow-y-auto py-3 px-3 space-y-0.5">
          {navItems.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setPage(item.id)}
              className={`w-full flex items-center justify-between px-3 py-2.5 rounded-lg text-sm transition-colors ${
                page === item.id
                  ? 'bg-[#1C1F24] text-[#FACC15] font-medium'
                  : 'text-[#A1A1AA] hover:text-white hover:bg-[#141619]'
              }`}
            >
              <span className="flex items-center gap-2.5 truncate">
                {item.icon}
                <span className="truncate">{item.label}</span>
              </span>
              {item.id === 'notifications' && unreadCount > 0 && (
                <span className="text-[11px] font-mono tabular-nums text-[#FACC15]">
                  {unreadCount}
                </span>
              )}
            </button>
          ))}
        </nav>

        <div className="p-3 border-t border-[#262A31] space-y-2">
          {onSwitchToEngineering && (
            <button
              type="button"
              onClick={onSwitchToEngineering}
              className="w-full py-2.5 px-3 rounded-lg bg-[#1A1A0E] border border-[#524E14] text-[#FFE600] text-xs font-semibold flex items-center justify-center gap-2 hover:bg-[#242412] transition-colors"
            >
              <Wrench className="w-3.5 h-3.5" />
              Engineering Platform
            </button>
          )}
          <button
            type="button"
            onClick={onLogout}
            className="w-full py-2 px-3 rounded-lg text-xs text-[#A1A1AA] hover:text-white hover:bg-[#141619] flex items-center gap-2"
          >
            <LogOut className="w-3.5 h-3.5" />
            Sign Out
          </button>
        </div>
      </aside>

      {/* Mobile Header */}
      <header className="lg:hidden h-14 px-4 border-b border-[#262A31] bg-[#0B0C0E] flex items-center justify-between sticky top-0 z-30">
        <div className="flex items-center gap-2">
          <div className="w-7 h-7 rounded-md bg-[#FACC15] flex items-center justify-center text-[#0B0C0E]">
            <Shield className="w-4 h-4" strokeWidth={2.5} />
          </div>
          <span className="font-display font-bold text-white text-base">RoadShield AI</span>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setVoiceEnabled((v) => !v)}
            className="p-2 rounded-lg text-[#D4D4D8] hover:bg-[#1C1F24]"
            aria-label="Toggle voice alerts"
          >
            {voiceEnabled ? <Volume2 className="w-4 h-4 text-[#FACC15]" /> : <VolumeX className="w-4 h-4" />}
          </button>
          <button
            type="button"
            onClick={() => setMobileMenuOpen((o) => !o)}
            className="p-2 rounded-lg text-white hover:bg-[#1C1F24]"
            aria-label="Toggle navigation menu"
          >
            {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>
        </div>
      </header>

      {/* Mobile Slide Menu */}
      {mobileMenuOpen && (
        <div className="lg:hidden fixed inset-0 top-14 z-40 bg-[#0B0C0E] overflow-y-auto p-4 space-y-1">
          {navItems.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setPage(item.id);
                setMobileMenuOpen(false);
              }}
              className={`w-full flex items-center gap-3 px-4 py-3 rounded-lg text-sm ${
                page === item.id ? 'bg-[#1C1F24] text-[#FACC15] font-medium' : 'text-[#D4D4D8]'
              }`}
            >
              {item.icon}
              <span>{item.label}</span>
            </button>
          ))}
          {onSwitchToEngineering && (
            <button
              type="button"
              onClick={() => {
                setMobileMenuOpen(false);
                onSwitchToEngineering();
              }}
              className="w-full mt-3 py-3 px-4 rounded-lg bg-[#1A1A0E] border border-[#524E14] text-[#FFE600] text-sm font-semibold flex items-center gap-2"
            >
              <Wrench className="w-4 h-4" />
              Engineering Platform
            </button>
          )}
          <button
            type="button"
            onClick={onLogout}
            className="w-full mt-2 py-3 px-4 rounded-lg text-[#FCA5A5] text-sm flex items-center gap-2"
          >
            <LogOut className="w-4 h-4" />
            Sign Out
          </button>
        </div>
      )}

      {/* Main Content */}
      <main className="flex-1 min-w-0 flex flex-col">
        {/* Top Utility Strip */}
        <div className="px-4 md:px-8 py-3 border-b border-[#262A31] bg-[#0B0C0E] flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs text-[#A1A1AA] flex items-center gap-2 flex-wrap">
            <span className={mode === 'DEMO' ? 'text-[#FACC15] font-semibold' : 'text-white font-medium'}>
              {mode === 'DEMO' ? 'DEMO MODE' : 'LIVE MODE'}
            </span>
            <span aria-hidden="true">·</span>
            <span>
              {gpsStatus === 'active'
                ? currentRoad || 'GPS Active'
                : gpsStatus === 'denied'
                  ? 'GPS Denied'
                  : gpsStatus === 'paused'
                    ? 'GPS Paused'
                    : 'Waiting for GPS'}
            </span>
            <span aria-hidden="true">·</span>
            <span>Guardian: {guardianConsented ? 'Active' : 'Off'}</span>
          </div>

          <div className="flex items-center gap-2">
            {/* Clean Mode Switch */}
            <div className="flex items-center p-0.5 rounded-lg bg-[#141619] border border-[#262A31]">
              <button
                type="button"
                onClick={() => onModeChange('LIVE')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                  mode === 'LIVE' ? 'bg-[#FACC15] text-[#0B0C0E]' : 'text-[#A1A1AA] hover:text-white'
                }`}
              >
                Live Mode
              </button>
              <button
                type="button"
                onClick={() => onModeChange('DEMO')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                  mode === 'DEMO' ? 'bg-[#FACC15] text-[#0B0C0E]' : 'text-[#A1A1AA] hover:text-white'
                }`}
              >
                Demo Mode
              </button>
            </div>
            <button
              type="button"
              onClick={() => setVoiceEnabled((v) => !v)}
              className={`hidden md:flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-medium ${
                voiceEnabled
                  ? 'bg-[#1D1A0E] border-[#524315] text-[#FACC15]'
                  : 'bg-[#141619] border-[#262A31] text-[#D4D4D8]'
              }`}
            >
              {voiceEnabled ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
              <span>{voiceEnabled ? 'Voice On' : 'Voice Off'}</span>
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-4 md:p-8 max-w-[1440px] w-full mx-auto">
          {/* Active Guardian Conflict Warning Banner (visible on EVERY driver view when triggered) */}
          {guardianWarnings.length > 0 && (() => {
            const top = guardianWarnings[0];
            const st = urgencyStyles(top.urgency);
            return (
              <div className={`mb-5 p-4 rounded-xl border flex items-start justify-between gap-4 ${st.card}`} role="alert" aria-live="assertive">
                <div className="flex items-start gap-3">
                  <div className="flex flex-col items-center gap-1 pt-0.5 shrink-0">
                    <DirectionArrow direction={top.direction} />
                    <span className={`px-1.5 py-0.5 rounded text-[10px] font-bold tracking-wide ${st.badge}`}>
                      {top.urgency}
                    </span>
                  </div>
                  <div>
                    <p className="text-xs font-semibold text-[#FACC15]">
                      Guardian Network
                      {top.isSimulated ? ' · DEMO SIMULATION' : ''} · {top.direction} ·{' '}
                      {formatDistance(top.distanceMeters)} · ~{top.etaSeconds}s · {intentionStatusLabel(top.intentionStatus)}
                    </p>
                    <h3 className="text-base font-bold text-white mt-0.5">{top.title}</h3>
                    <p className={`text-sm mt-1 ${st.text}`}>{top.message}</p>
                    <p className="text-xs text-[#D4D4D8] mt-1">{top.reason}</p>
                    {guardianWarnings.length > 1 && (
                      <p className="text-[11px] text-[#FACC15] mt-1">
                        +{guardianWarnings.length - 1} more approaching conflict{guardianWarnings.length > 2 ? 's' : ''} prioritized in Guardian Network.
                      </p>
                    )}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => toggleGuardianConsent(false)}
                  className="px-3 py-1.5 rounded-lg bg-[#141619] border border-[#5C2424] text-xs text-white whitespace-nowrap shrink-0"
                >
                  Stop Sharing
                </button>
              </div>
            );
          })()}

          {/* HOME PAGE — Complete driving companion on one screen */}
          {page === 'home' && (
            <div className="space-y-6">
              {/* Personalized Greeting */}
              <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
                <div>
                  <p className="text-xs font-medium text-[#FACC15]">
                    Navigate Smart. Drive Safe.
                  </p>
                  <h1 className="font-display text-3xl md:text-4xl font-bold text-white mt-1 tracking-tight">
                    {getGreeting(user.displayName)}
                  </h1>
                  <p className="text-sm text-[#A1A1AA] mt-1.5">
                    Every Road. Every Turn. Every Life Matters. — Your intelligent road safety companion.
                  </p>
                </div>
                <div className="flex items-center gap-2.5">
                  {navigating ? (
                    <button
                      type="button"
                      onClick={() => setNavigating(false)}
                      className="h-11 px-5 rounded-lg bg-[#D94848] hover:bg-[#B93838] text-white font-semibold text-sm flex items-center gap-2"
                    >
                      <Square className="w-4 h-4" />
                      End Navigation
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        if (activeRoute) {
                          setNavigating(true);
                          speakAlert(
                            `Starting navigation to ${destination?.label || 'destination'}. ${formatDistance(activeRoute.distanceMeters)}.`,
                          );
                        } else if (gpsStatus !== 'active') {
                          startGps();
                        }
                      }}
                      className="h-11 px-5 rounded-lg bg-[#FACC15] hover:bg-[#EAB308] text-[#0B0C0E] font-semibold text-sm flex items-center gap-2"
                    >
                      <Play className="w-4 h-4" />
                      {activeRoute ? 'Start Navigation' : gpsStatus === 'active' ? 'Live Awareness Active' : 'Enable Live GPS'}
                    </button>
                  )}
                </div>
              </div>

              {mode === 'DEMO' && (
                <div className="px-4 py-2.5 rounded-lg bg-[#1D1A0E] border border-[#524315] text-xs text-[#FDE047]">
                  DEMO MODE is active — sample road hazards and simulated Guardian vehicles are
                  shown strictly for evaluation and never mixed into LIVE MODE warnings.
                </div>
              )}

              {/* Split Main Map + Journey Planner & Safety Feed */}
              <div className="grid lg:grid-cols-12 gap-5 items-stretch">
                {/* Left Column: Search + Route + Warnings */}
                <div className="lg:col-span-4 flex flex-col gap-4">
                  {/* Prominent Destination & Start Search */}
                  <div className="p-4 rounded-xl bg-[#141619] border border-[#262A31] space-y-3">
                    <div className="flex items-center justify-between">
                      <h2 className="font-display text-sm font-semibold text-white">
                        Plan Your Journey
                      </h2>
                      <button
                        type="button"
                        onClick={() => setShowWaypointInput((s) => !s)}
                        className="text-xs text-[#FACC15] hover:underline flex items-center gap-1"
                      >
                        <Plus className="w-3.5 h-3.5" /> Add stop
                      </button>
                    </div>

                    <div className="space-y-2">
                      <div className="flex items-center justify-between text-xs text-[#A1A1AA]">
                        <span>Starting point</span>
                        <button
                          type="button"
                          onClick={() => setUseGpsOrigin((v) => !v)}
                          className="text-[#FACC15] hover:underline"
                        >
                          {useGpsOrigin ? 'Enter manually' : 'Use current GPS'}
                        </button>
                      </div>
                      {useGpsOrigin ? (
                        <div className="h-11 px-3 rounded-lg bg-[#1C1F24] border border-[#2C3038] flex items-center gap-2 text-sm text-[#D4D4D8]">
                          <MapPin className="w-4 h-4 text-[#FACC15] shrink-0" />
                          <span className="truncate">
                            {gps ? currentRoad || 'Current GPS location' : 'Waiting for GPS location...'}
                          </span>
                        </div>
                      ) : (
                        <PlaceSearchInput
                          placeholder="Search starting point..."
                          value={originText}
                          onChange={setOriginText}
                          biasCenter={gps ? { lat: gps.lat, lng: gps.lng } : null}
                          onSelect={(p) => setManualOrigin(p)}
                        />
                      )}
                    </div>

                    <PlaceSearchInput
                      placeholder="Where are you heading? (city, road, landmark)"
                      value={destText}
                      onChange={setDestText}
                      biasCenter={gps ? { lat: gps.lat, lng: gps.lng } : null}
                      onSelect={(p) => {
                        setDestination(p);
                        setSelectedRouteId(null);
                      }}
                    />

                    {showWaypointInput && (
                      <PlaceSearchInput
                        placeholder="Add optional stop..."
                        value={waypointText}
                        onChange={setWaypointText}
                        biasCenter={gps ? { lat: gps.lat, lng: gps.lng } : null}
                        onSelect={(p) => {
                          setWaypoints((prev) => [...prev, p]);
                          setWaypointText('');
                          setShowWaypointInput(false);
                        }}
                      />
                    )}

                    {waypoints.length > 0 && (
                      <div className="flex flex-wrap gap-2">
                        {waypoints.map((w, i) => (
                          <button
                            key={`${w.label}-${i}`}
                            type="button"
                            onClick={() => setWaypoints((prev) => prev.filter((_, idx) => idx !== i))}
                            className="text-xs px-2.5 py-1 rounded bg-[#1C1F24] border border-[#2C3038] text-[#D4D4D8] hover:text-white"
                          >
                            Stop: {w.label} ×
                          </button>
                        ))}
                      </div>
                    )}

                    {routeError && (
                      <p className="text-xs text-[#FCA5A5]">{routeError}</p>
                    )}

                    {routes.length > 0 && (
                      <div className="pt-2 border-t border-[#262A31] space-y-2">
                        {routes.map((r) => {
                          const isSelected = (selectedRouteId || routes[0].id) === r.id;
                          return (
                            <button
                              key={r.id}
                              type="button"
                              onClick={() => setSelectedRouteId(r.id)}
                              className={`w-full text-left px-3 py-2.5 rounded-lg border transition-colors ${
                                isSelected
                                  ? 'bg-[#1D1A0E] border-[#FACC15] text-white'
                                  : 'bg-[#1C1F24] border-[#2C3038] text-[#D4D4D8]'
                              }`}
                            >
                              <div className="flex items-center justify-between text-xs font-semibold">
                                <span>{r.label}</span>
                                <span className="font-mono tabular-nums text-[#FACC15]">
                                  {formatDuration(r.durationMillis)}
                                </span>
                              </div>
                              <p className="text-xs text-[#A1A1AA] mt-0.5 font-mono tabular-nums">
                                {formatDistance(r.distanceMeters)}
                              </p>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {/* Road-Ahead Safety Warnings (works with or without destination) */}
                  <div className="p-4 rounded-xl bg-[#141619] border border-[#262A31] flex-1 flex flex-col gap-3">
                    <div className="flex items-center justify-between">
                      <h2 className="font-display text-sm font-semibold text-white">
                        Road-Ahead Safety Awareness
                      </h2>
                      <button
                        type="button"
                        onClick={() => setPage('protocol')}
                        className="text-xs text-[#FACC15] hover:underline"
                      >
                        View all
                      </button>
                    </div>

                    {trafficDensity && trafficDensity.source === 'GUARDIAN_OBSERVATIONS' && (
                      <div className="p-2.5 rounded-lg bg-[#1C1F24] border border-[#2C3038] space-y-1">
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="font-semibold text-white">Participant Traffic Density</span>
                          <span className="text-[11px] font-bold text-[#FACC15]">
                            {trafficDensity.level}
                          </span>
                        </div>
                        <p className="text-[11px] text-[#D4D4D8]">{trafficDensity.message}</p>
                        <p className="text-[10px] text-[#71717A]">
                          Guardian participants only ({trafficDensity.participantCountNearJunction} nearby) · toggle map Traffic for Google road flow.
                        </p>
                      </div>
                    )}

                    {nearbyPlaces.length > 0 && (
                      <div className="space-y-2 pb-3 border-b border-[#262A31]">
                        <p className="text-[11px] font-medium text-[#A1A1AA]">
                          Map-based places nearby (not confirmed accident hotspots)
                        </p>
                        {nearbyPlaces.slice(0, 3).map((p, i) => (
                          <div
                            key={`${p.name}-${i}`}
                            className="text-xs text-[#D4D4D8] flex items-center justify-between gap-2"
                          >
                            <span className="truncate">{p.name}</span>
                            <span className="text-[#FACC15] whitespace-nowrap">{p.type}</span>
                          </div>
                        ))}
                      </div>
                    )}

                    <div className="space-y-2.5 overflow-y-auto max-h-[290px]">
                      {roadAheadWarnings.slice(0, 6).map((w) => {
                        const badgeClass =
                          w.classification === 'VERIFIED_HAZARD'
                            ? 'bg-[#7F1D1D] text-[#FECACA]'
                            : w.classification === 'HISTORICAL_RECORD'
                              ? 'bg-[#451A03] text-[#FCD34D]'
                              : w.classification === 'UNVERIFIED_REPORT'
                                ? 'bg-[#3F3F46] text-[#E4E4E7]'
                                : 'bg-[#0C4A6E] text-[#BAE6FD]';
                        const badgeText =
                          w.classification === 'VERIFIED_HAZARD'
                            ? 'Verified'
                            : w.classification === 'HISTORICAL_RECORD'
                              ? 'Historical'
                              : w.classification === 'UNVERIFIED_REPORT'
                                ? 'Unverified'
                                : 'Map-derived';
                        return (
                          <div
                            key={w.warningId}
                            className="p-3 rounded-lg bg-[#1C1F24] border border-[#2C3038] space-y-1"
                          >
                            <div className="flex items-start justify-between gap-2 text-xs">
                              <div className="min-w-0">
                                <span className={`inline-block px-1.5 py-0.5 rounded text-[10px] font-semibold mr-1.5 ${badgeClass}`}>
                                  {badgeText}
                                </span>
                                <span className="font-semibold text-white">{w.title}</span>
                              </div>
                              <span className="font-mono tabular-nums text-[#FACC15] whitespace-nowrap">
                                {formatDistance(w.distanceMeters)}
                              </span>
                            </div>
                            <p className="text-[11px] text-[#D4D4D8]">{w.message}</p>
                            <p className="text-[10px] text-[#A1A1AA]">
                              {w.direction} · {w.source} · {w.lastUpdated} · Confidence: {w.confidence}
                              {w.isDemoData ? ' · DEMO' : ''}
                            </p>
                          </div>
                        );
                      })}
                      {roadAheadWarnings.length === 0 && (
                        <p className="text-xs text-[#A1A1AA] leading-relaxed">
                          {hazardNotice || 'No verified road-ahead warnings within current coverage — stay alert.'}
                        </p>
                      )}
                    </div>
                  </div>
                </div>

                {/* Right Column: Large Interactive Google Map */}
                <div className="lg:col-span-8 min-h-[500px] lg:min-h-[600px]">
                  <DriverMapCanvas
                    gps={gps}
                    mode={mode}
                    origin={activeOrigin}
                    destination={destination}
                    waypoints={waypoints}
                    selectedRouteId={selectedRouteId}
                    onRoutesComputed={setRoutes}
                    onRouteError={setRouteError}
                    onNearbyPlacesFound={setNearbyPlaces}
                    onElevationSamples={setElevationSamples}
                    roadAheadWarnings={roadAheadWarnings}
                    hazards={hazards}
                    navigating={navigating}
                  />
                </div>
              </div>
            </div>
          )}

          {/* NAVIGATION PAGE */}
          {page === 'navigation' && (
            <div className="space-y-6">
              <div>
                <h1 className="font-display text-2xl font-bold text-white">Navigation & Route Guidance</h1>
                <p className="text-sm text-[#A1A1AA] mt-1">
                  Review alternative routes, turn-by-turn steps, and safety precautions along your
                  selected path.
                </p>
              </div>
              {!activeRoute ? (
                <div className="p-8 rounded-xl bg-[#141619] border border-[#262A31] text-center space-y-3">
                  <Navigation className="w-8 h-8 text-[#FACC15] mx-auto" />
                  <p className="text-sm text-[#D4D4D8]">
                    Select a destination on the Home map to compute live routes and turn-by-turn
                    directions.
                  </p>
                  <button
                    type="button"
                    onClick={() => setPage('home')}
                    className="px-4 py-2 rounded-lg bg-[#FACC15] text-[#0B0C0E] text-sm font-semibold"
                  >
                    Go to Home Map
                  </button>
                </div>
              ) : (
                <div className="grid lg:grid-cols-12 gap-5">
                  <div className="lg:col-span-5 space-y-3">
                    {routes.map((r) => {
                      const active = r.id === activeRoute.id;
                      return (
                        <button
                          key={r.id}
                          type="button"
                          onClick={() => setSelectedRouteId(r.id)}
                          className={`w-full text-left p-4 rounded-xl border ${
                            active
                              ? 'bg-[#1D1A0E] border-[#FACC15]'
                              : 'bg-[#141619] border-[#262A31]'
                          }`}
                        >
                          <div className="flex justify-between font-semibold text-white">
                            <span>{r.label}</span>
                            <span className="font-mono tabular-nums text-[#FACC15]">
                              {formatDuration(r.durationMillis)}
                            </span>
                          </div>
                          <p className="text-xs text-[#A1A1AA] mt-1 font-mono tabular-nums">
                            {formatDistance(r.distanceMeters)}
                          </p>
                        </button>
                      );
                    })}
                    <div className="p-4 rounded-xl bg-[#141619] border border-[#262A31]">
                      <h3 className="text-sm font-semibold text-white mb-2">
                        Active Controls
                      </h3>
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() => setNavigating(true)}
                          className="flex-1 py-2.5 rounded-lg bg-[#FACC15] text-[#0B0C0E] text-sm font-semibold"
                        >
                          {navigating ? 'Navigating' : 'Start Navigation'}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setNavigating(false);
                            setDestination(null);
                            setDestText('');
                          }}
                          className="px-4 py-2.5 rounded-lg bg-[#1C1F24] border border-[#2C3038] text-white text-sm"
                        >
                          End
                        </button>
                      </div>
                    </div>
                  </div>
                  <div className="lg:col-span-7 p-5 rounded-xl bg-[#141619] border border-[#262A31]">
                    <h3 className="font-display text-base font-semibold text-white mb-4">
                      Turn-by-Turn Instructions
                    </h3>
                    <ol className="space-y-3 max-h-[480px] overflow-y-auto">
                      {activeRoute.steps.length === 0 ? (
                        <li className="text-sm text-[#A1A1AA]">
                          Follow the highlighted route polyline on the map.
                        </li>
                      ) : (
                        activeRoute.steps.map((s, idx) => (
                          <li
                            key={idx}
                            className="flex items-start justify-between gap-4 pb-3 border-b border-[#262A31] last:border-b-0 text-sm"
                          >
                            <span className="text-[#F4F4F5]">
                              {idx + 1}. {s.instruction}
                            </span>
                            <span className="font-mono tabular-nums text-xs text-[#FACC15] whitespace-nowrap">
                              {formatDistance(s.distanceMeters)}
                            </span>
                          </li>
                        ))
                      )}
                    </ol>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* LIVE GPS PAGE */}
          {page === 'gps' && (
            <div className="space-y-6 max-w-3xl">
              <div>
                <h1 className="font-display text-2xl font-bold text-white">Live GPS Status</h1>
                <p className="text-sm text-[#A1A1AA] mt-1">
                  RoadShield AI uses your device&apos;s real foreground location. No simulated
                  coordinates are used in Live Mode.
                </p>
              </div>
              <div className="p-6 rounded-xl bg-[#141619] border border-[#262A31] space-y-5">
                <div className="grid sm:grid-cols-2 gap-4">
                  <div>
                    <p className="text-xs text-[#A1A1AA]">GPS Status</p>
                    <p className="text-lg font-semibold text-white capitalize mt-1">{gpsStatus}</p>
                  </div>
                  <div>
                    <p className="text-xs text-[#A1A1AA]">Current Road</p>
                    <p className="text-lg font-semibold text-white mt-1">
                      {currentRoad || 'Not yet identified'}
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-[#A1A1AA]">Accuracy</p>
                    <p className="text-lg font-mono tabular-nums font-semibold text-[#FACC15] mt-1">
                      {gps ? `±${Math.round(gps.accuracyMeters)} m` : '—'}
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-[#A1A1AA]">Speed</p>
                    <p className="text-lg font-mono tabular-nums font-semibold text-white mt-1">
                      {gps && gps.speedMps !== null
                        ? `${Math.round(gps.speedMps * 3.6)} km/h`
                        : '—'}
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap gap-3 pt-4 border-t border-[#262A31]">
                  <button
                    type="button"
                    onClick={startGps}
                    className="px-4 py-2 rounded-lg bg-[#FACC15] text-[#0B0C0E] text-sm font-semibold"
                  >
                    Start / Resume GPS
                  </button>
                  <button
                    type="button"
                    onClick={pauseGps}
                    className="px-4 py-2 rounded-lg bg-[#1C1F24] border border-[#2C3038] text-white text-sm"
                  >
                    Pause
                  </button>
                  <button
                    type="button"
                    onClick={stopGps}
                    className="px-4 py-2 rounded-lg bg-[#1C1F24] border border-[#2C3038] text-[#FCA5A5] text-sm"
                  >
                    Stop GPS
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* GUARDIAN NETWORK PAGE */}
          {page === 'guardian' && (
            <div className="space-y-6 max-w-4xl">
              <div>
                <h1 className="font-display text-2xl font-bold text-white">Guardian Network</h1>
                <p className="text-sm text-[#A1A1AA] mt-1">
                  Consent-based multi-vehicle intersection conflict awareness. Other drivers&apos;
                  identities, registration numbers, and exact positions are never shared or plotted
                  on a public map.
                </p>
              </div>

              <div className="p-6 rounded-xl bg-[#141619] border border-[#262A31] space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div>
                    <p className="text-sm font-semibold text-white">
                      Status:{' '}
                      <span className={guardianConsented ? 'text-[#6EE7B7]' : 'text-[#A1A1AA]'}>
                        {guardianConsented
                          ? 'Participating (anonymous temporary ID)'
                          : 'Not sharing location'}
                      </span>
                    </p>
                    <p className="text-xs text-[#A1A1AA] mt-1">
                      Connection: {guardianConnected ? 'Ready' : 'Reconnecting'} · Mode: {mode} ·
                      Stale locations expire automatically.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => toggleGuardianConsent(!guardianConsented)}
                    className={`px-5 py-2.5 rounded-lg text-sm font-semibold ${
                      guardianConsented
                        ? 'bg-[#2A1515] border border-[#5C2424] text-[#FCA5A5]'
                        : 'bg-[#FACC15] text-[#0B0C0E]'
                    }`}
                  >
                    {guardianConsented ? 'Stop Sharing Immediately' : 'I Consent & Join Guardian'}
                  </button>
                </div>

                {guardianError && (
                  <p className="text-xs text-[#FCA5A5]">{guardianError}</p>
                )}

                <div className="pt-4 border-t border-[#262A31]">
                  <label className="block text-xs text-[#A1A1AA] mb-2">
                    Your intended manoeuvre at next junction (optional — validated against movement)
                  </label>
                  <div className="flex flex-wrap gap-2">
                    {(['UNKNOWN', 'STRAIGHT', 'LEFT', 'RIGHT'] as const).map((dir) => (
                      <button
                        key={dir}
                        type="button"
                        onClick={() => setIntendedManoeuvre(dir)}
                        className={`px-3.5 py-2 rounded-lg text-xs font-medium border ${
                          intendedManoeuvre === dir
                            ? 'bg-[#FACC15] text-[#0B0C0E] border-[#FACC15]'
                            : 'bg-[#1C1F24] text-[#D4D4D8] border-[#2C3038]'
                        }`}
                      >
                        {dir === 'UNKNOWN' ? 'Not specified' : dir.charAt(0) + dir.slice(1).toLowerCase()}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Separate Traffic Density Awareness (Participant Data vs Google Traffic Layer) */}
                {trafficDensity && (
                  <div className="p-4 rounded-lg bg-[#1C1F24] border border-[#2C3038] space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-white">
                        Traffic Density (Guardian Participants Only)
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded text-[11px] font-bold ${
                          trafficDensity.level === 'CONGESTED'
                            ? 'bg-[#DC2626] text-white'
                            : trafficDensity.level === 'HEAVY'
                              ? 'bg-[#F59E0B] text-[#0B0C0E]'
                              : trafficDensity.level === 'MODERATE'
                                ? 'bg-[#FACC15] text-[#0B0C0E]'
                                : 'bg-[#2C3038] text-[#D4D4D8]'
                        }`}
                      >
                        {trafficDensity.level}
                      </span>
                    </div>
                    <p className="text-xs text-[#D4D4D8]">{trafficDensity.message}</p>
                    <p className="text-[11px] text-[#A1A1AA]">
                      Nearby participating vehicles: {trafficDensity.participantCountNearJunction} · Slow:{' '}
                      {trafficDensity.slowMovingCount} · Merging: {trafficDensity.mergingCount}
                      {trafficDensity.queueDetected ? ' · Queue pattern detected' : ''}
                    </p>
                    <p className="text-[11px] text-[#71717A]">{trafficDensity.disclaimer}</p>
                  </div>
                )}

                {/* Active Conflict Warnings */}
                <div className="pt-4 border-t border-[#262A31] space-y-3">
                  <h3 className="text-sm font-semibold text-white">Active Conflict Alerts</h3>
                  {guardianWarnings.length === 0 ? (
                    <p className="text-xs text-[#A1A1AA]">
                      {guardianConsented
                        ? 'No conflicting participating vehicles detected within range right now.'
                        : 'Join Guardian Network above to receive advance intersection warnings.'}
                    </p>
                  ) : (
                    guardianWarnings.map((w) => {
                      const st = urgencyStyles(w.urgency);
                      return (
                        <div
                          key={w.warningId}
                          className={`p-4 rounded-lg border flex items-start gap-3 ${st.card}`}
                        >
                          <div className="flex flex-col items-center gap-1 pt-0.5 shrink-0">
                            <DirectionArrow direction={w.direction} />
                            <span className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${st.badge}`}>
                              {w.urgency}
                            </span>
                          </div>
                          <div className="space-y-1 min-w-0">
                            <p className="text-xs font-semibold text-[#FACC15]">
                              {w.scenario.replace(/_/g, ' ')} · {formatDistance(w.distanceMeters)} · ~
                              {w.etaSeconds}s · Confidence: {w.confidence} · {intentionStatusLabel(w.intentionStatus)}
                              {w.hasPathIntersection ? ' · Paths Intersect' : ''}
                              {w.isSimulated ? ' · DEMO SIMULATION' : ''}
                            </p>
                            <h4 className="text-sm font-bold text-white">{w.title}</h4>
                            <p className={`text-xs ${st.text}`}>{w.message}</p>
                            <p className="text-[11px] text-[#D4D4D8]">{w.reason}</p>
                            <p className="text-xs text-[#FACC15] pt-0.5">{w.precaution}</p>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>

                {/* DEMO-ONLY Scenario Triggers — strictly hidden in LIVE MODE */}
                {mode === 'DEMO' && (
                  <div className="pt-4 border-t border-[#524315] space-y-3">
                    <p className="text-xs font-semibold text-[#FDE047]">
                      DEMO MODE Test Scenarios (Isolated from LIVE MODE — Never Mixed)
                    </p>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => triggerDemoGuardianScenario('straight_vs_right_a')}
                        className="px-3 py-2 rounded-lg bg-[#1D1A0E] border border-[#524315] text-xs text-[#FACC15] hover:bg-[#2A2512]"
                      >
                        Straight vs Right Turn (Driver A)
                      </button>
                      <button
                        type="button"
                        onClick={() => triggerDemoGuardianScenario('straight_vs_right_b')}
                        className="px-3 py-2 rounded-lg bg-[#1D1A0E] border border-[#524315] text-xs text-[#FACC15] hover:bg-[#2A2512]"
                      >
                        Straight vs Right Turn (Driver B)
                      </button>
                      <button
                        type="button"
                        onClick={() => triggerDemoGuardianScenario('three_vehicle')}
                        className="px-3 py-2 rounded-lg bg-[#1D1A0E] border border-[#524315] text-xs text-[#FACC15] hover:bg-[#2A2512]"
                      >
                        3-Vehicle Junction
                      </button>
                      <button
                        type="button"
                        onClick={() => triggerDemoGuardianScenario('four_vehicle')}
                        className="px-3 py-2 rounded-lg bg-[#1D1A0E] border border-[#524315] text-xs text-[#FACC15] hover:bg-[#2A2512]"
                      >
                        4-Vehicle Intersection
                      </button>
                      <button
                        type="button"
                        onClick={() => triggerDemoGuardianScenario('sudden_brake')}
                        className="px-3 py-2 rounded-lg bg-[#1D1A0E] border border-[#524315] text-xs text-[#FACC15] hover:bg-[#2A2512]"
                      >
                        Sudden Braking Ahead
                      </button>
                      <button
                        type="button"
                        onClick={() => triggerDemoGuardianScenario('deviation')}
                        className="px-3 py-2 rounded-lg bg-[#1D1A0E] border border-[#524315] text-xs text-[#FACC15] hover:bg-[#2A2512]"
                      >
                        Route Deviation
                      </button>
                      <button
                        type="button"
                        onClick={() => triggerDemoGuardianScenario('unknown')}
                        className="px-3 py-2 rounded-lg bg-[#1D1A0E] border border-[#524315] text-xs text-[#FACC15] hover:bg-[#2A2512]"
                      >
                        Unknown / Poor GPS
                      </button>
                      <button
                        type="button"
                        onClick={() => triggerDemoGuardianScenario('clear')}
                        className="px-3 py-2 rounded-lg bg-[#1C1F24] border border-[#3F3F46] text-xs text-[#D4D4D8] hover:text-white"
                      >
                        Clear Scenarios
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* SAFETY PROTOCOL PAGE */}
          {page === 'protocol' && (
            <div className="space-y-6">
              <div>
                <h1 className="font-display text-2xl font-bold text-white">Safety Protocol</h1>
                <p className="text-sm text-[#A1A1AA] mt-1">
                  Plain-language overview of known hazards, precautions, sources, and verification
                  status ({mode} mode).
                </p>
              </div>
              {hazardNotice && (
                <div className="p-3.5 rounded-lg bg-[#1D1A0E] border border-[#524315] text-xs text-[#FDE047]">
                  {hazardNotice}
                </div>
              )}
              <div className="grid md:grid-cols-2 gap-4">
                {hazards.map((h, i) => (
                  <div
                    key={`${h.title}-${i}`}
                    className="p-5 rounded-xl bg-[#141619] border border-[#262A31] space-y-2"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <h3 className="text-base font-semibold text-white">{h.title}</h3>
                      <span
                        className={`text-xs font-semibold whitespace-nowrap ${
                          h.severity === 'HIGH'
                            ? 'text-[#FCA5A5]'
                            : h.severity === 'MEDIUM'
                              ? 'text-[#FACC15]'
                              : 'text-[#A1A1AA]'
                        }`}
                      >
                        {h.severity}
                      </span>
                    </div>
                    <p className="text-xs text-[#A1A1AA]">
                      {h.roadName} · {formatDistance(h.distanceMeters)}
                    </p>
                    <p className="text-sm text-[#D4D4D8]">{h.reason}</p>
                    <p className="text-sm font-medium text-[#FACC15]">{h.precaution}</p>
                    <p className="text-[11px] text-[#71717A] pt-2 border-t border-[#262A31]">
                      {h.verificationLabel} · Source: {h.source} · Date: {h.observationDate}
                      {h.isDemoData ? ' · DEMO DATA' : ''}
                    </p>
                    {h.historicalBanner && (
                      <p className="text-[11px] text-[#FCD34D]">{h.historicalBanner}</p>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* AI ASSISTANT PAGE */}
          {page === 'assistant' && (
            <AssistantPanel
              mode={mode}
              role={user.role}
              context={{
                currentRoad,
                routeSummary: activeRoute
                  ? {
                      distanceText: formatDistance(activeRoute.distanceMeters),
                      etaText: formatDuration(activeRoute.durationMillis),
                      destination: destination?.label,
                    }
                  : null,
                guardianStatus: {
                  connected: guardianConnected,
                  consented: guardianConsented,
                  activeWarningCount: guardianWarnings.length,
                },
                activeAlerts: hazards.slice(0, 5).map((h) => ({
                  title: h.title,
                  message: h.precaution,
                  distanceMeters: h.distanceMeters ?? undefined,
                  source: h.verificationLabel,
                })),
              }}
            />
          )}

          {/* NOTIFICATIONS PAGE */}
          {page === 'notifications' && (
            <div className="space-y-5 max-w-3xl">
              <h1 className="font-display text-2xl font-bold text-white">Notifications</h1>
              {notifError && (
                <p className="text-xs text-[#FCA5A5]">{notifError}</p>
              )}
              {notifications.length === 0 ? (
                <div className="p-8 rounded-xl bg-[#141619] border border-[#262A31] text-sm text-[#A1A1AA] text-center">
                  No saved safety notifications yet.
                </div>
              ) : (
                <div className="space-y-3">
                  {notifications.map((n) => (
                    <div
                      key={n.id}
                      className="p-4 rounded-xl bg-[#141619] border border-[#262A31] flex items-start justify-between gap-4"
                    >
                      <div>
                        <p className="text-xs text-[#FACC15]">
                          {n.dataMode} · {n.sourceLabel}
                        </p>
                        <h3 className="text-sm font-semibold text-white mt-0.5">{n.title}</h3>
                        <p className="text-xs text-[#D4D4D8] mt-1">{n.message}</p>
                      </div>
                      {!n.isRead && (
                        <button
                          type="button"
                          onClick={async () => {
                            setNotifError(null);
                            try {
                              await apiFetch(`/api/driver/notifications/${n.id}/read`, {
                                method: 'POST',
                              });
                              loadNotifications();
                            } catch (err) {
                              setNotifError(
                                err instanceof Error ? err.message : 'Unable to mark notification as read.',
                              );
                            }
                          }}
                          className="text-xs text-[#FACC15] hover:underline whitespace-nowrap"
                        >
                          Mark read
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* REPORTS PAGE (Driver-Safe Summary) */}
          {page === 'reports' && (
            <div className="space-y-5 max-w-3xl">
              <h1 className="font-display text-2xl font-bold text-white">My Safety Summary</h1>
              <div className="p-6 rounded-xl bg-[#141619] border border-[#262A31] grid sm:grid-cols-3 gap-6">
                <div>
                  <p className="text-xs text-[#A1A1AA]">Active Mode</p>
                  <p className="text-xl font-bold text-white mt-1">{mode}</p>
                </div>
                <div>
                  <p className="text-xs text-[#A1A1AA]">Records in View</p>
                  <p className="text-xl font-mono tabular-nums font-bold text-[#FACC15] mt-1">
                    {hazards.length}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-[#A1A1AA]">Saved Alerts</p>
                  <p className="text-xl font-mono tabular-nums font-bold text-white mt-1">
                    {notifications.length}
                  </p>
                </div>
              </div>
              <p className="text-xs text-[#71717A]">
                Detailed engineering calculations, BOQ sheets, and audit exports are restricted to
                authorized Engineering and Administrator accounts.
              </p>
            </div>
          )}

          {/* PROFILE PAGE */}
          {page === 'profile' && (
            <div className="space-y-5 max-w-2xl">
              <h1 className="font-display text-2xl font-bold text-white">Profile</h1>
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  setProfileStatus(null);
                  setProfileSaving(true);
                  try {
                    const res = await apiFetch<{ user: UserProfile }>('/api/driver/profile', {
                      method: 'PATCH',
                      body: JSON.stringify({ displayName: profileName }),
                    });
                    onUserUpdated?.(res.user);
                    setProfileStatus('Display name updated.');
                  } catch (err) {
                    setProfileStatus(
                      err instanceof Error ? err.message : 'Unable to update profile.',
                    );
                  } finally {
                    setProfileSaving(false);
                  }
                }}
                className="p-6 rounded-xl bg-[#141619] border border-[#262A31] space-y-4"
              >
                <div>
                  <label className="block text-xs text-[#A1A1AA] mb-1.5">Display Name</label>
                  <div className="flex flex-wrap gap-2">
                    <input
                      type="text"
                      required
                      minLength={2}
                      maxLength={80}
                      value={profileName}
                      onChange={(e) => setProfileName(e.target.value)}
                      className="flex-1 min-w-[200px] h-10 px-3 rounded-lg bg-[#1C1F24] border border-[#2C3038] text-sm text-white focus:outline-none focus:border-[#FACC15]"
                    />
                    <button
                      type="submit"
                      disabled={profileSaving || profileName.trim().length < 2}
                      className="h-10 px-4 rounded-lg bg-[#FACC15] text-[#0B0C0E] text-xs font-semibold disabled:opacity-60"
                    >
                      {profileSaving ? 'Saving...' : 'Save Name'}
                    </button>
                  </div>
                  {profileStatus && (
                    <p className="text-xs text-[#FACC15] mt-1.5">{profileStatus}</p>
                  )}
                </div>
                <div>
                  <p className="text-xs text-[#A1A1AA]">Email</p>
                  <p className="text-base text-[#D4D4D8]">{user.email}</p>
                </div>
                <div>
                  <p className="text-xs text-[#A1A1AA]">Account Role</p>
                  <p className="text-base text-[#FACC15] font-medium">{user.role}</p>
                  <p className="text-[11px] text-[#71717A] mt-0.5">
                    Account roles can only be changed by an authorized Super Admin.
                  </p>
                </div>
                <div className="pt-4 border-t border-[#262A31]">
                  <button
                    type="button"
                    onClick={onLogout}
                    className="px-4 py-2 rounded-lg bg-[#2A1515] border border-[#5C2424] text-[#FCA5A5] text-sm font-medium"
                  >
                    Sign Out
                  </button>
                </div>
              </form>
            </div>
          )}

          {/* SETTINGS PAGE */}
          {page === 'settings' && (
            <PermissionCentre
              gpsStatus={gpsStatus}
              onStartGps={startGps}
              onPauseGps={pauseGps}
              onStopGps={stopGps}
              guardianConsented={guardianConsented}
              voiceEnabled={voiceEnabled}
              onToggleVoice={setVoiceEnabled}
            />
          )}

          {/* HELP PAGE */}
          {page === 'help' && (
            <div className="space-y-5 max-w-3xl">
              <h1 className="font-display text-2xl font-bold text-white">Help & Safety Guide</h1>
              <div className="p-6 rounded-xl bg-[#141619] border border-[#262A31] space-y-4 text-sm text-[#D4D4D8] leading-relaxed">
                <p>
                  <strong className="text-white">Immediate Awareness:</strong> Open the Home page
                  and allow foreground location access to view your live position, nearby places,
                  and verified road-ahead safety warnings without entering a destination.
                </p>
                <p>
                  <strong className="text-white">GPS Accuracy Limits:</strong> Device GPS can be
                  inaccurate near tall buildings, trees, tunnels, flyovers, or indoors. When
                  accuracy drops, RoadShield AI reduces confidence and avoids claiming an exact
                  left or right side.
                </p>
                <p>
                  <strong className="text-white">Network Interruptions:</strong> Poor mobile data
                  or internet drops can delay or suspend Guardian Network alerts. Stale vehicle
                  data automatically expires rather than showing outdated positions.
                </p>
                <p>
                  <strong className="text-white">Browser Background Restrictions:</strong> Web
                  browsers can pause or stop GPS tracking when the screen locks, the tab is
                  minimized, or battery saver is active. Keep RoadShield AI visible in the
                  foreground during active awareness.
                </p>
                <p>
                  <strong className="text-white">Guardian Network Participation:</strong> Sharing
                  your temporary anonymous location is always opt-in and stops immediately when you
                  tap Stop Sharing or sign out. Cooperative conflict warnings can only detect other
                  vehicles that are actively participating in Guardian Network.
                </p>
                <p>
                  <strong className="text-white">Unknown Vehicle Intentions:</strong> A planned
                  navigation route is an intention, not guaranteed movement, and vehicles without
                  shared routes have unknown intentions. Alerts never predict driver behaviour with
                  certainty.
                </p>
                <p>
                  <strong className="text-white">Historical & Unverified Records:</strong> Records
                  marked HISTORICAL reflect past observations and are not confirmed live road
                  conditions. Unverified reports should always be confirmed visually.
                </p>
                <p>
                  <strong className="text-white">3D & Street View:</strong> 3D building coverage
                  varies by region and does not detect potholes, road damage, or vehicle classes
                  automatically.
                </p>
                <p className="text-[#FDE047]">
                  <strong className="text-[#FACC15]">Advisory Only:</strong> All RoadShield AI
                  alerts assist driver awareness and do not guarantee collision prevention. Always
                  keep your eyes on the road and obey posted signs, signals, and right-of-way rules.
                </p>
              </div>
            </div>
          )}
        </div>
      </main>
    </div>
  );
};
