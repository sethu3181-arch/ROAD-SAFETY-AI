import React, { useEffect, useRef, useState } from 'react';
import {
  MapPin,
  Bell,
  Mic,
  Camera,
  Volume2,
  Bluetooth,
  ShieldCheck,
  AlertCircle,
} from 'lucide-react';

interface PermissionCentreProps {
  gpsStatus: 'idle' | 'active' | 'paused' | 'denied' | 'error';
  onStartGps: () => void;
  onPauseGps: () => void;
  onStopGps: () => void;
  guardianConsented: boolean;
  voiceEnabled: boolean;
  onToggleVoice: (enabled: boolean) => void;
}

export const PermissionCentre: React.FC<PermissionCentreProps> = ({
  gpsStatus,
  onStartGps,
  onPauseGps,
  onStopGps,
  guardianConsented,
  voiceEnabled,
  onToggleVoice,
}) => {
  const [notifState, setNotifState] = useState<string>(
    typeof Notification !== 'undefined' ? Notification.permission : 'unsupported',
  );
  const [micState, setMicState] = useState<string>('prompt');
  const [cameraState, setCameraState] = useState<string>('prompt');
  const [recording, setRecording] = useState(false);
  const [voiceFeedback, setVoiceFeedback] = useState<string | null>(null);
  const [capturedName, setCapturedName] = useState<string | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const micTimerRef = useRef<number | null>(null);

  const releaseMic = () => {
    if (micTimerRef.current !== null) {
      window.clearTimeout(micTimerRef.current);
      micTimerRef.current = null;
    }
    if (micStreamRef.current) {
      micStreamRef.current.getTracks().forEach((t) => t.stop());
      micStreamRef.current = null;
    }
    setRecording(false);
  };

  useEffect(() => {
    if (navigator.permissions) {
      navigator.permissions
        .query({ name: 'microphone' as PermissionName })
        .then((res) => setMicState(res.state))
        .catch(() => {});
      navigator.permissions
        .query({ name: 'camera' as PermissionName })
        .then((res) => setCameraState(res.state))
        .catch(() => {});
    }
    return () => {
      releaseMic();
    };
  }, []);

  const requestNotifications = async () => {
    if (typeof Notification === 'undefined') {
      setNotifState('unsupported');
      return;
    }
    if (Notification.permission === 'denied') return;
    const res = await Notification.requestPermission();
    setNotifState(res);
  };

  const testVoiceCommand = async () => {
    if (recording) {
      releaseMic();
      setVoiceFeedback('Microphone stopped and released immediately.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      micStreamRef.current = stream;
      setMicState('granted');
      setRecording(true);
      setVoiceFeedback('Microphone active for voice command test. Release automatically in 3 seconds.');
      micTimerRef.current = window.setTimeout(() => {
        releaseMic();
        setVoiceFeedback('Microphone released. Text commands are always available as an alternative.');
      }, 3000);
    } catch {
      releaseMic();
      setMicState('denied');
      setVoiceFeedback('Microphone permission denied or unavailable. Use text input instead.');
    }
  };

  const testAudioPlayback = () => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      setVoiceFeedback('Spoken navigation is not supported in this browser.');
      return;
    }
    const utterance = new SpeechSynthesisUtterance(
      'RoadShield AI audio alerts are active. Navigate Smart. Drive Safe.',
    );
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(utterance);
    setVoiceFeedback('Audio playback tested without requiring microphone permission.');
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="font-display text-xl font-semibold text-white">Permission Centre</h2>
        <p className="text-sm text-[#A1A1AA] mt-1">
          Manage real device permissions clearly. Device GPS permission is separate from Guardian
          Network vehicle-sharing consent.
        </p>
      </div>

      <div className="grid md:grid-cols-2 gap-4">
        {/* Location */}
        <div className="p-5 rounded-xl bg-[#141619] border border-[#262A31] flex flex-col justify-between gap-4">
          <div>
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5 text-white font-medium text-sm">
                <MapPin className="w-4 h-4 text-[#FACC15]" />
                <span>Foreground Location (GPS)</span>
              </div>
              <span className="text-xs text-[#A1A1AA] capitalize">{gpsStatus}</span>
            </div>
            <p className="text-xs text-[#A1A1AA] mt-2 leading-relaxed">
              Used for your position on the map, road-ahead awareness, and routing. Guardian
              Network sharing: <strong className="text-white">{guardianConsented ? 'Opted In' : 'Off'}</strong>.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {gpsStatus !== 'active' && gpsStatus !== 'denied' && (
              <button
                type="button"
                onClick={onStartGps}
                className="px-3.5 py-2 rounded-lg bg-[#FACC15] text-[#0B0C0E] text-xs font-semibold"
              >
                {gpsStatus === 'paused' ? 'Resume GPS' : 'Enable GPS'}
              </button>
            )}
            {gpsStatus === 'active' && (
              <button
                type="button"
                onClick={onPauseGps}
                className="px-3.5 py-2 rounded-lg bg-[#1C1F24] border border-[#2C3038] text-white text-xs font-medium"
              >
                Pause
              </button>
            )}
            {(gpsStatus === 'active' || gpsStatus === 'paused') && (
              <button
                type="button"
                onClick={onStopGps}
                className="px-3.5 py-2 rounded-lg bg-[#1C1F24] border border-[#2C3038] text-[#FCA5A5] text-xs font-medium"
              >
                Stop GPS
              </button>
            )}
            {gpsStatus === 'denied' && (
              <span className="text-xs text-[#FCA5A5]">
                Blocked in browser settings. Re-enable location permission manually in your browser.
              </span>
            )}
          </div>
        </div>

        {/* Notifications */}
        <div className="p-5 rounded-xl bg-[#141619] border border-[#262A31] flex flex-col justify-between gap-4">
          <div>
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5 text-white font-medium text-sm">
                <Bell className="w-4 h-4 text-[#FACC15]" />
                <span>Safety Notifications</span>
              </div>
              <span className="text-xs text-[#A1A1AA] capitalize">{notifState}</span>
            </div>
            <p className="text-xs text-[#A1A1AA] mt-2 leading-relaxed">
              Navigation cues, road-ahead hazards, and Guardian Network conflict warnings.
            </p>
          </div>
          <div>
            {notifState === 'default' && (
              <button
                type="button"
                onClick={() => void requestNotifications()}
                className="px-3.5 py-2 rounded-lg bg-[#1C1F24] hover:bg-[#262A31] border border-[#2C3038] text-white text-xs font-medium"
              >
                Allow Notifications
              </button>
            )}
            {notifState === 'denied' && (
              <span className="text-xs text-[#FCA5A5]">
                Denied in browser settings. RoadShield will not re-prompt automatically.
              </span>
            )}
            {notifState === 'granted' && (
              <span className="text-xs text-[#6EE7B7]">Notifications enabled.</span>
            )}
          </div>
        </div>

        {/* Audio Playback */}
        <div className="p-5 rounded-xl bg-[#141619] border border-[#262A31] flex flex-col justify-between gap-4">
          <div>
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5 text-white font-medium text-sm">
                <Volume2 className="w-4 h-4 text-[#FACC15]" />
                <span>Spoken Audio Alerts</span>
              </div>
              <span className="text-xs text-[#A1A1AA]">{voiceEnabled ? 'On' : 'Muted'}</span>
            </div>
            <p className="text-xs text-[#A1A1AA] mt-2 leading-relaxed">
              Plays spoken navigation and hazard warnings. Does not require microphone permission.
            </p>
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => onToggleVoice(!voiceEnabled)}
              className={`px-3.5 py-2 rounded-lg text-xs font-semibold ${
                voiceEnabled
                  ? 'bg-[#FACC15] text-[#0B0C0E]'
                  : 'bg-[#1C1F24] border border-[#2C3038] text-white'
              }`}
            >
              {voiceEnabled ? 'Mute Voice' : 'Enable Voice'}
            </button>
            <button
              type="button"
              onClick={testAudioPlayback}
              className="px-3.5 py-2 rounded-lg bg-[#1C1F24] border border-[#2C3038] text-white text-xs font-medium"
            >
              Test Audio
            </button>
          </div>
        </div>

        {/* Microphone */}
        <div className="p-5 rounded-xl bg-[#141619] border border-[#262A31] flex flex-col justify-between gap-4">
          <div>
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5 text-white font-medium text-sm">
                <Mic className="w-4 h-4 text-[#FACC15]" />
                <span>Microphone (Voice Commands)</span>
              </div>
              <span className="text-xs text-[#A1A1AA] capitalize">
                {recording ? 'Recording' : micState}
              </span>
            </div>
            <p className="text-xs text-[#A1A1AA] mt-2 leading-relaxed">
              Activated only when you start a voice command. Text input is always available.
            </p>
          </div>
          <div>
            <button
              type="button"
              disabled={micState === 'denied'}
              onClick={() => void testVoiceCommand()}
              className="px-3.5 py-2 rounded-lg bg-[#1C1F24] border border-[#2C3038] text-white text-xs font-medium disabled:opacity-50"
            >
              {recording ? 'Stop Recording' : 'Test Voice Command'}
            </button>
          </div>
        </div>

        {/* Camera */}
        <div className="p-5 rounded-xl bg-[#141619] border border-[#262A31] flex flex-col justify-between gap-4">
          <div>
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5 text-white font-medium text-sm">
                <Camera className="w-4 h-4 text-[#FACC15]" />
                <span>Camera (Hazard Photos)</span>
              </div>
              <span className="text-xs text-[#A1A1AA] capitalize">{cameraState}</span>
            </div>
            <p className="text-xs text-[#A1A1AA] mt-2 leading-relaxed">
              Used only for user-initiated hazard or field verification photographs. No continuous
              video recording occurs.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <label className="px-3.5 py-2 rounded-lg bg-[#1C1F24] border border-[#2C3038] text-white text-xs font-medium cursor-pointer hover:bg-[#262A31]">
              Select / Capture Photo
              <input
                type="file"
                accept="image/*"
                capture="environment"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) {
                    setCapturedName(`Selected: ${file.name}`);
                    setCameraState('ready');
                  }
                }}
              />
            </label>
            {capturedName && <span className="text-xs text-[#A1A1AA]">{capturedName}</span>}
          </div>
        </div>

        {/* Bluetooth & Background Location */}
        <div className="p-5 rounded-xl bg-[#141619] border border-[#262A31] flex flex-col justify-between gap-4">
          <div>
            <div className="flex items-center gap-2.5 text-white font-medium text-sm">
              <Bluetooth className="w-4 h-4 text-[#A1A1AA]" />
              <span>Optional Accessories & Background Limits</span>
            </div>
            <p className="text-xs text-[#A1A1AA] mt-2 leading-relaxed">
              Guardian Network connects phones securely over the internet and does not require
              Bluetooth. Web browsers cannot maintain continuous background GPS tracking when the
              tab is closed or suspended.
            </p>
          </div>
          <div className="flex items-center gap-2 text-xs text-[#D4D4D8]">
            <ShieldCheck className="w-4 h-4 text-[#FACC15]" />
            <span>No continuous background tracking claimed.</span>
          </div>
        </div>
      </div>

      {voiceFeedback && (
        <div className="p-3.5 rounded-lg bg-[#1C1F24] border border-[#2C3038] text-xs text-[#D4D4D8] flex items-center gap-2">
          <AlertCircle className="w-4 h-4 text-[#FACC15] shrink-0" />
          <span>{voiceFeedback}</span>
        </div>
      )}
    </div>
  );
};
