import React, { useEffect, useRef, useState } from 'react';
import {
  Map as GoogleMap,
  AdvancedMarker,
  useMap,
  useMapsLibrary,
} from '@vis.gl/react-google-maps';
import { Eye, Layers, Navigation, X, Compass } from 'lucide-react';
import type { DriverHazard, GpsSnapshot, RouteOptionSummary } from '../../types.ts';
import type { ElevationSample, NearbyPlaceItem, RoadAheadWarning } from '../../lib/road-ahead-engine.ts';

interface DriverMapCanvasProps {
  gps: GpsSnapshot | null;
  mode: 'LIVE' | 'DEMO';
  origin: { lat: number; lng: number; label?: string } | null;
  destination: { lat: number; lng: number; label?: string } | null;
  waypoints?: Array<{ lat: number; lng: number; label?: string }>;
  selectedRouteId: string | null;
  onRoutesComputed: (routes: RouteOptionSummary[]) => void;
  onRouteError: (msg: string | null) => void;
  onNearbyPlacesFound?: (places: NearbyPlaceItem[]) => void;
  onElevationSamples?: (samples: ElevationSample[]) => void;
  roadAheadWarnings?: RoadAheadWarning[];
  hazards: DriverHazard[];
  navigating: boolean;
}

const DEFAULT_FALLBACK_CENTER = { lat: 11.0168, lng: 76.9558 };

function serializePoint(pt: { lat: number; lng: number } | null | undefined): string {
  if (!pt) return '';
  return `${pt.lat.toFixed(5)},${pt.lng.toFixed(5)}`;
}

// Helper child component handling Routes API (New) and Nearby Places awareness
const RouteAndPlacesController: React.FC<{
  origin: { lat: number; lng: number } | null;
  destination: { lat: number; lng: number } | null;
  waypoints: Array<{ lat: number; lng: number }>;
  selectedRouteId: string | null;
  gps: GpsSnapshot | null;
  onRoutesComputed: (routes: RouteOptionSummary[]) => void;
  onRouteError: (msg: string | null) => void;
  onNearbyPlacesFound?: (places: NearbyPlaceItem[]) => void;
  onElevationSamples?: (samples: ElevationSample[]) => void;
}> = ({
  origin,
  destination,
  waypoints,
  selectedRouteId,
  gps,
  onRoutesComputed,
  onRouteError,
  onNearbyPlacesFound,
  onElevationSamples,
}) => {
  const map = useMap();
  const routesLib = useMapsLibrary('routes');
  const placesLib = useMapsLibrary('places');

  const polylinesRef = useRef<google.maps.Polyline[]>([]);
  const computedRoutesRef = useRef<RouteOptionSummary[]>([]);
  const lastRouteKeyRef = useRef<string | null>(null);
  const lastPlacesKeyRef = useRef<string | null>(null);
  const onRoutesComputedRef = useRef(onRoutesComputed);
  const onRouteErrorRef = useRef(onRouteError);
  const onNearbyPlacesRef = useRef(onNearbyPlacesFound);
  const onElevationRef = useRef(onElevationSamples);
  const elevationLib = useMapsLibrary('elevation');
  const lastElevKeyRef = useRef<string | null>(null);

  useEffect(() => {
    onRoutesComputedRef.current = onRoutesComputed;
    onRouteErrorRef.current = onRouteError;
    onNearbyPlacesRef.current = onNearbyPlacesFound;
    onElevationRef.current = onElevationSamples;
  });

  const originKey = serializePoint(origin);
  const destKey = serializePoint(destination);
  const wpKey = waypoints.map(serializePoint).filter(Boolean).join('|');
  const gpsBucketKey = gps ? `${gps.lat.toFixed(2)},${gps.lng.toFixed(2)}` : '';

  // Compute routes via modern Route.computeRoutes()
  useEffect(() => {
    if (!originKey || !destKey) {
      polylinesRef.current.forEach((p) => p.setMap(null));
      polylinesRef.current = [];
      computedRoutesRef.current = [];
      lastRouteKeyRef.current = null;
      onRoutesComputedRef.current([]);
      onRouteErrorRef.current(null);
      return;
    }
    if (!routesLib || !map || !origin || !destination) return;

    const reqKey = `${originKey}->${wpKey}->${destKey}`;
    if (lastRouteKeyRef.current === reqKey) return;

    let cancelled = false;
    lastRouteKeyRef.current = reqKey;

    const request: google.maps.routes.ComputeRoutesRequest = {
      origin: { lat: origin.lat, lng: origin.lng },
      destination: { lat: destination.lat, lng: destination.lng },
      ...(waypoints.length > 0
        ? { intermediates: waypoints.map((w) => ({ location: { lat: w.lat, lng: w.lng } })) }
        : {}),
      travelMode: 'DRIVING' as google.maps.TravelMode,
      computeAlternativeRoutes: true,
      fields: ['path', 'distanceMeters', 'durationMillis', 'viewport', 'legs'],
    };

    onRouteErrorRef.current(null);

    routesLib.Route.computeRoutes(request)
      .then(({ routes }) => {
        if (cancelled) return;
        if (!routes || routes.length === 0) {
          onRoutesComputedRef.current([]);
          onRouteErrorRef.current('No driving route found between these locations.');
          return;
        }

        const summaries: RouteOptionSummary[] = routes.map((r, idx) => {
          const steps: Array<{ instruction: string; distanceMeters: number }> = [];
          const legs = r.legs ?? [];
          for (const leg of legs) {
            for (const step of leg.steps ?? []) {
              const rawStep = step as unknown as {
                maneuver?: string;
                navigationInstruction?: { instructions?: string; maneuver?: string };
              };
              const txt =
                step.instructions ||
                rawStep.navigationInstruction?.instructions ||
                'Continue along the route';
              const maneuver = rawStep.maneuver || rawStep.navigationInstruction?.maneuver;
              steps.push({
                instruction: txt,
                distanceMeters: step.distanceMeters ?? 0,
                ...(maneuver ? { maneuver } : {}),
              });
            }
          }
          const pathPts: Array<{ lat: number; lng: number }> = (r.path ?? []).map((p) => {
            const raw = p as unknown as {
              lat: number | (() => number);
              lng: number | (() => number);
            };
            return {
              lat: typeof raw.lat === 'function' ? raw.lat() : raw.lat,
              lng: typeof raw.lng === 'function' ? raw.lng() : raw.lng,
            };
          });
          return {
            id: `route-${idx}`,
            label: idx === 0 ? 'Recommended Route' : `Alternative ${idx}`,
            distanceMeters: r.distanceMeters ?? 0,
            durationMillis: r.durationMillis ?? 0,
            steps,
            path: pathPts,
            rawRoute: r,
          };
        });

        computedRoutesRef.current = summaries;
        onRoutesComputedRef.current(summaries);

        // Optional real Google Elevation sampling along primary route (max 24 pts, never fabricated)
        if (elevationLib && summaries[0].path.length >= 3 && onElevationRef.current && lastElevKeyRef.current !== reqKey) {
          lastElevKeyRef.current = reqKey;
          const full = summaries[0].path;
          const step = Math.max(1, Math.floor((full.length - 1) / 20));
          const sampledPath = full.filter((_, i) => i % step === 0 || i === full.length - 1).slice(0, 24);
          try {
            const elevSvc = new elevationLib.ElevationService();
            elevSvc.getElevationAlongPath(
              { path: sampledPath, samples: Math.min(24, Math.max(6, sampledPath.length)) },
              (results, status) => {
                if (cancelled) return;
                if (status === 'OK' && Array.isArray(results) && results.length >= 3) {
                  const mapped: ElevationSample[] = results
                    .filter((item) => item.location)
                    .map((item) => ({
                      lat: item.location!.lat(),
                      lng: item.location!.lng(),
                      elevationM: item.elevation,
                    }));
                  onElevationRef.current?.(mapped);
                } else {
                  onElevationRef.current?.([]);
                }
              },
            );
          } catch {
            onElevationRef.current?.([]);
          }
        }

        const primary = routes[0];
        if (primary.viewport) {
          map.fitBounds(primary.viewport, 60);
        }
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        const msg = err instanceof Error ? err.message : String(err);
        if (msg.includes('RESOURCE_EXHAUSTED') || msg.includes('429') || msg.includes('OVER_QUERY_LIMIT')) {
          window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
        }
        onRoutesComputedRef.current([]);
        onRouteErrorRef.current(
          'Unable to calculate route right now. Please check your locations or try again.',
        );
      });

    return () => {
      cancelled = true;
    };
  }, [routesLib, map, originKey, destKey, wpKey]);

  // Draw active and alternative route polylines
  useEffect(() => {
    if (!map) return;
    polylinesRef.current.forEach((p) => p.setMap(null));
    polylinesRef.current = [];

    const list = computedRoutesRef.current;
    if (list.length === 0) return;

    const activeId = selectedRouteId || list[0].id;
    const drawn: google.maps.Polyline[] = [];

    list.forEach((item) => {
      const isSelected = item.id === activeId;
      if (item.rawRoute && typeof item.rawRoute.createPolylines === 'function') {
        const lines = item.rawRoute.createPolylines();
        lines.forEach((line) => {
          line.setOptions({
            strokeColor: isSelected ? '#FACC15' : '#64748B',
            strokeOpacity: isSelected ? 0.95 : 0.45,
            strokeWeight: isSelected ? 6 : 4,
            zIndex: isSelected ? 20 : 5,
          });
          line.setMap(map);
          drawn.push(line);
        });
      }
    });

    polylinesRef.current = drawn;
  }, [map, selectedRouteId, originKey, destKey, onRoutesComputed]);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      polylinesRef.current.forEach((p) => p.setMap(null));
      polylinesRef.current = [];
    };
  }, []);

  // Search nearby schools & hospitals via modern Places API (New) searchNearby
  useEffect(() => {
    if (!placesLib || !gps || !gpsBucketKey || !onNearbyPlacesRef.current) return;
    if (lastPlacesKeyRef.current === gpsBucketKey) return;
    lastPlacesKeyRef.current = gpsBucketKey;

    placesLib.Place.searchNearby({
      fields: ['displayName', 'location', 'primaryType'],
      locationRestriction: {
        center: { lat: gps.lat, lng: gps.lng },
        radius: 1500,
      },
      includedPrimaryTypes: ['school', 'hospital'],
      maxResultCount: 8,
    })
      .then((res) => {
        const found = (res.places ?? [])
          .filter((p) => p.location)
          .map((p) => ({
            name: p.displayName || 'Nearby location',
            type: p.primaryType === 'school' ? 'School nearby' : 'Hospital nearby',
            rawType: p.primaryType || undefined,
            lat: p.location!.lat(),
            lng: p.location!.lng(),
          }));
        onNearbyPlacesRef.current?.(found);
      })
      .catch(() => {
        // Silently skip if Places Nearby quota is limited; never fabricate places
      });
  }, [placesLib, gpsBucketKey]);

  return null;
};

// Recenter / 3D camera controller
const CameraController: React.FC<{
  target: { lat: number; lng: number } | null;
  tilt: number;
  heading: number;
  followTrigger: number;
}> = ({ target, tilt, heading, followTrigger }) => {
  const map = useMap();

  useEffect(() => {
    if (!map) return;
    try {
      map.setTilt(tilt);
      map.setHeading(heading);
    } catch {
      // 3D tilt may not be supported in all regions / raster fallbacks
    }
  }, [map, tilt, heading]);

  useEffect(() => {
    if (!map || !target || followTrigger === 0) return;
    map.panTo(target);
    map.setZoom(16);
  }, [map, followTrigger]);

  return null;
};

// Optional Google Maps Live Traffic Layer (separate from Guardian Network participant data)
const TrafficLayerController: React.FC<{ visible: boolean }> = ({ visible }) => {
  const map = useMap();
  const layerRef = useRef<google.maps.TrafficLayer | null>(null);

  useEffect(() => {
    if (!map) return;
    if (visible) {
      if (!layerRef.current) {
        layerRef.current = new google.maps.TrafficLayer();
      }
      layerRef.current.setMap(map);
    } else if (layerRef.current) {
      layerRef.current.setMap(null);
    }
    return () => {
      layerRef.current?.setMap(null);
    };
  }, [map, visible]);

  return null;
};

// Street View modal viewer with capture date
const StreetViewOverlay: React.FC<{
  location: { lat: number; lng: number };
  onClose: () => void;
}> = ({ location, onClose }) => {
  const streetLib = useMapsLibrary('streetView');
  const containerRef = useRef<HTMLDivElement>(null);
  const [statusMsg, setStatusMsg] = useState<string>('Checking Street View coverage...');
  const [imageDate, setImageDate] = useState<string | null>(null);
  const [unavailable, setUnavailable] = useState(false);

  useEffect(() => {
    if (!streetLib || !containerRef.current) return;
    const svService = new streetLib.StreetViewService();
    svService.getPanorama(
      { location, radius: 150 },
      (data, status) => {
        if (status === 'OK' && data?.location?.latLng && containerRef.current) {
          setUnavailable(false);
          setImageDate(data.imageDate || 'Capture date unavailable');
          setStatusMsg('Historical Street View imagery — current road condition not confirmed.');
          new streetLib.StreetViewPanorama(containerRef.current, {
            pano: data.location.pano,
            pov: { heading: 0, pitch: 0 },
            zoom: 1,
            addressControl: false,
          });
        } else {
          setUnavailable(true);
          setStatusMsg('Street View imagery is unavailable at this exact location.');
        }
      },
    );
  }, [streetLib, location.lat, location.lng]);

  return (
    <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-4xl bg-[#141619] border border-[#262A31] rounded-xl overflow-hidden flex flex-col max-h-[85vh]">
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-[#262A31]">
          <div>
            <h3 className="font-display text-base font-semibold text-white">
              Street View Inspection
            </h3>
            <p className="text-xs text-[#A1A1AA] mt-0.5">
              {statusMsg}
              {imageDate && (
                <span className="text-[#FACC15] ml-2">Imagery date: {imageDate}</span>
              )}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-lg text-[#A1A1AA] hover:text-white hover:bg-[#22262D]"
            aria-label="Close Street View"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
        <div className="relative h-[460px] w-full bg-[#0B0C0E]">
          {unavailable ? (
            <div className="h-full flex items-center justify-center text-sm text-[#A1A1AA] px-6 text-center">
              Street View coverage is not available for these coordinates. Use the 2D or Satellite
              view for road context.
            </div>
          ) : (
            <div ref={containerRef} className="w-full h-full" />
          )}
        </div>
      </div>
    </div>
  );
};

export const DriverMapCanvas: React.FC<DriverMapCanvasProps> = ({
  gps,
  mode,
  origin,
  destination,
  waypoints = [],
  selectedRouteId,
  onRoutesComputed,
  onRouteError,
  onNearbyPlacesFound,
  onElevationSamples,
  roadAheadWarnings = [],
  hazards,
  navigating,
}) => {
  const [mapTypeId, setMapTypeId] = useState<'roadmap' | 'hybrid'>('roadmap');
  const [is3D, setIs3D] = useState(false);
  const [showTraffic, setShowTraffic] = useState(false);
  const [followTrigger, setFollowTrigger] = useState(0);
  const [streetViewTarget, setStreetViewTarget] = useState<{ lat: number; lng: number } | null>(
    null,
  );
  const [selectedHazard, setSelectedHazard] = useState<DriverHazard | null>(null);
  const [selectedRoadFeature, setSelectedRoadFeature] = useState<RoadAheadWarning | null>(null);

  const activeCenter = gps
    ? { lat: gps.lat, lng: gps.lng }
    : mode === 'DEMO'
      ? DEFAULT_FALLBACK_CENTER
      : origin || DEFAULT_FALLBACK_CENTER;

  const hasMapsKey = Boolean((import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined) || '');
  if (!hasMapsKey) {
    return (
      <div className="relative w-full h-full min-h-[380px] rounded-xl overflow-hidden border border-[#262A31] bg-[#141619] flex flex-col items-center justify-center p-6 text-center gap-2">
        <Compass className="w-8 h-8 text-[#FACC15]" />
        <h3 className="font-display text-base font-semibold text-white">
          Interactive Map Unavailable
        </h3>
        <p className="text-xs text-[#A1A1AA] max-w-sm leading-relaxed">
          Google Maps is not configured for this environment. No simulated map tiles or fabricated
          routes are shown.
        </p>
      </div>
    );
  }

  return (
    <div className="relative w-full h-full min-h-[380px] rounded-xl overflow-hidden border border-[#262A31] bg-[#141619]">
      <GoogleMap
        defaultCenter={activeCenter}
        defaultZoom={gps ? 15 : mode === 'DEMO' ? 13 : 5}
        mapId="DEMO_MAP_ID"
        mapTypeId={mapTypeId}
        gestureHandling="greedy"
        disableDefaultUI
        internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
        style={{ width: '100%', height: '100%' }}
      >
        <CameraController
          target={gps ? { lat: gps.lat, lng: gps.lng } : null}
          tilt={is3D ? 55 : 0}
          heading={navigating && gps?.headingDeg ? gps.headingDeg : 0}
          followTrigger={followTrigger}
        />

        <TrafficLayerController visible={showTraffic} />

        <RouteAndPlacesController
          origin={origin}
          destination={destination}
          waypoints={waypoints}
          selectedRouteId={selectedRouteId}
          gps={gps}
          onRoutesComputed={onRoutesComputed}
          onRouteError={onRouteError}
          onNearbyPlacesFound={onNearbyPlacesFound}
          onElevationSamples={onElevationSamples}
        />

        {/* Current GPS Position Marker */}
        {gps && (
          <AdvancedMarker position={{ lat: gps.lat, lng: gps.lng }} title="Your live location">
            <div className="flex items-center justify-center w-9 h-9 rounded-full bg-[#FACC15] text-[#0B0C0E] shadow-lg border-2 border-[#0B0C0E]">
              <Navigation
                className="w-4 h-4"
                style={{ transform: `rotate(${gps.headingDeg ?? 0}deg)` }}
                strokeWidth={2.5}
              />
            </div>
          </AdvancedMarker>
        )}

        {/* Origin / Destination Markers */}
        {origin && !gps && (
          <AdvancedMarker position={{ lat: origin.lat, lng: origin.lng }} title="Start">
            <div className="w-4 h-4 rounded-full bg-white border-2 border-[#0B0C0E] shadow" />
          </AdvancedMarker>
        )}
        {destination && (
          <AdvancedMarker
            position={{ lat: destination.lat, lng: destination.lng }}
            title={destination.label || 'Destination'}
          >
            <div className="px-2 py-1 rounded-md bg-[#FACC15] text-[#0B0C0E] text-xs font-bold shadow border border-[#0B0C0E]">
              Dest
            </div>
          </AdvancedMarker>
        )}

        {/* Verified or Historical Hazard Markers */}
        {hazards.map((h, i) => (
          <AdvancedMarker
            key={`${h.title}-${i}`}
            position={{ lat: h.lat, lng: h.lng }}
            title={h.title}
            onClick={() => {
              setSelectedRoadFeature(null);
              setSelectedHazard(h);
            }}
          >
            <div
              className={`w-6 h-6 rounded-full border-2 border-[#0B0C0E] shadow-md flex items-center justify-center text-[10px] font-bold cursor-pointer ${
                h.historicalBanner
                  ? 'bg-[#D97706] text-white'
                  : h.severity === 'HIGH'
                    ? 'bg-[#D94848] text-white'
                    : h.severity === 'MEDIUM'
                      ? 'bg-[#FACC15] text-[#0B0C0E]'
                      : 'bg-[#71717A] text-white'
              }`}
            >
              {h.historicalBanner ? '~' : '!'}
            </div>
          </AdvancedMarker>
        ))}

        {/* Map-Derived Road-Ahead Features (curves, hairpins, steep grades, schools/hospitals nearby) */}
        {roadAheadWarnings
          .filter((w) => w.classification === 'MAP_DERIVED_FEATURE')
          .slice(0, 6)
          .map((w) => {
            const symbol =
              w.category === 'SCHOOL_POI'
                ? 'S'
                : w.category === 'HOSPITAL'
                  ? 'H'
                  : w.category === 'HAIRPIN_BEND'
                    ? 'U'
                    : w.category === 'STEEP_DOWNHILL' || w.category === 'STEEP_UPHILL' || w.category === 'MOUNTAIN_ROAD'
                      ? 'M'
                      : w.direction === 'LEFT'
                        ? '↰'
                        : w.direction === 'RIGHT'
                          ? '↱'
                          : '▲';
            return (
              <AdvancedMarker
                key={w.warningId}
                position={{ lat: w.lat, lng: w.lng }}
                title={w.title}
                onClick={() => {
                  setSelectedHazard(null);
                  setSelectedRoadFeature(w);
                }}
              >
                <div className="w-6 h-6 rounded-md bg-[#0EA5E9] text-[#0B0C0E] border-2 border-[#0B0C0E] shadow-md flex items-center justify-center text-[11px] font-bold cursor-pointer">
                  {symbol}
                </div>
              </AdvancedMarker>
            );
          })}
      </GoogleMap>

      {/* Compact Map Controls */}
      <div className="absolute top-3 right-3 flex flex-col gap-2 z-10">
        <button
          type="button"
          onClick={() => setMapTypeId((prev) => (prev === 'roadmap' ? 'hybrid' : 'roadmap'))}
          className="h-9 px-3 rounded-lg bg-[#0B0C0E]/90 hover:bg-[#1C1F24] border border-[#2C3038] text-white text-xs font-medium flex items-center gap-1.5 backdrop-blur-sm"
          title="Toggle Map / Satellite"
        >
          <Layers className="w-3.5 h-3.5 text-[#FACC15]" />
          <span>{mapTypeId === 'roadmap' ? 'Satellite' : 'Map'}</span>
        </button>
        <button
          type="button"
          onClick={() => {
            setIs3D((prev) => !prev);
            if (!is3D) setMapTypeId('hybrid');
          }}
          className={`h-9 px-3 rounded-lg border text-xs font-medium flex items-center gap-1.5 backdrop-blur-sm ${
            is3D
              ? 'bg-[#FACC15] text-[#0B0C0E] border-[#FACC15]'
              : 'bg-[#0B0C0E]/90 hover:bg-[#1C1F24] border-[#2C3038] text-white'
          }`}
          title="Toggle 3D perspective (coverage varies)"
        >
          <Compass className="w-3.5 h-3.5" />
          <span>{is3D ? '3D On' : '2D'}</span>
        </button>
        <button
          type="button"
          onClick={() => setShowTraffic((prev) => !prev)}
          className={`h-9 px-3 rounded-lg border text-xs font-medium flex items-center gap-1.5 backdrop-blur-sm ${
            showTraffic
              ? 'bg-[#FACC15] text-[#0B0C0E] border-[#FACC15]'
              : 'bg-[#0B0C0E]/90 hover:bg-[#1C1F24] border-[#2C3038] text-white'
          }`}
          title="Toggle Google Maps live traffic layer"
        >
          <span
            className={`w-2 h-2 rounded-full ${showTraffic ? 'bg-[#0B0C0E]' : 'bg-[#22C55E]'}`}
            aria-hidden="true"
          />
          <span>Traffic</span>
        </button>
        <button
          type="button"
          onClick={() => setStreetViewTarget(gps ? { lat: gps.lat, lng: gps.lng } : activeCenter)}
          className="h-9 px-3 rounded-lg bg-[#0B0C0E]/90 hover:bg-[#1C1F24] border border-[#2C3038] text-white text-xs font-medium flex items-center gap-1.5 backdrop-blur-sm"
          title="Open Street View"
        >
          <Eye className="w-3.5 h-3.5 text-[#FACC15]" />
          <span>Street View</span>
        </button>
        {gps && (
          <button
            type="button"
            onClick={() => setFollowTrigger((c) => c + 1)}
            className="h-9 px-3 rounded-lg bg-[#0B0C0E]/90 hover:bg-[#1C1F24] border border-[#2C3038] text-white text-xs font-medium flex items-center gap-1.5 backdrop-blur-sm"
            title="Center on my location"
          >
            <Navigation className="w-3.5 h-3.5 text-[#FACC15]" />
            <span>Recenter</span>
          </button>
        )}
      </div>

      {/* Mode / Traffic / 3D Honesty Caption */}
      <div className="absolute bottom-3 left-3 max-w-xs px-3 py-1.5 rounded-lg bg-[#0B0C0E]/88 border border-[#2C3038] text-[11px] text-[#D4D4D8] backdrop-blur-sm">
        {showTraffic
          ? 'Google traffic layer active — road coverage varies; separate from Guardian participant data.'
          : is3D
            ? '3D tilt view — building coverage varies; does not detect live potholes.'
            : mode === 'DEMO'
              ? 'DEMO MODE — sample safety records shown for illustration.'
              : gps
                ? 'LIVE GPS active — verified records shown where available.'
                : 'Waiting for location permission or destination search.'}
      </div>

      {/* Selected Hazard Callout */}
      {selectedHazard && (
        <div className="absolute bottom-3 right-3 w-80 max-w-[calc(100%-24px)] p-4 rounded-xl bg-[#0B0C0E]/95 border border-[#2C3038] shadow-xl z-20">
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="text-xs font-semibold text-[#FACC15]">
                {selectedHazard.verificationLabel}
                {selectedHazard.isDemoData ? ' · DEMO' : ''}
              </p>
              <h4 className="text-sm font-semibold text-white mt-0.5">{selectedHazard.title}</h4>
            </div>
            <button
              type="button"
              onClick={() => setSelectedHazard(null)}
              className="text-[#A1A1AA] hover:text-white p-1"
              aria-label="Close hazard details"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <p className="text-xs text-[#D4D4D8] mt-2">{selectedHazard.reason}</p>
          <p className="text-xs text-[#FACC15] mt-1.5 font-medium">{selectedHazard.precaution}</p>
          {selectedHazard.historicalBanner && (
            <p className="text-[11px] text-[#FCD34D] mt-2 pt-2 border-t border-[#262A31]">
              {selectedHazard.historicalBanner} Observed: {selectedHazard.observationDate}.
            </p>
          )}
        </div>
      )}

      {/* Selected Map-Derived Road Feature Callout */}
      {selectedRoadFeature && (
        <div className="absolute bottom-3 right-3 w-80 max-w-[calc(100%-24px)] p-4 rounded-xl bg-[#0B0C0E]/95 border border-[#0284C7] shadow-xl z-20">
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="text-[11px] font-semibold text-[#38BDF8]">
                MAP-DERIVED FEATURE · {selectedRoadFeature.direction} · {selectedRoadFeature.distanceMeters} m
              </p>
              <h4 className="text-sm font-semibold text-white mt-0.5">{selectedRoadFeature.title}</h4>
            </div>
            <button
              type="button"
              onClick={() => setSelectedRoadFeature(null)}
              className="text-[#A1A1AA] hover:text-white p-1"
              aria-label="Close road feature details"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <p className="text-xs text-[#D4D4D8] mt-2">{selectedRoadFeature.message}</p>
          <p className="text-xs text-[#FACC15] mt-1.5 font-medium">{selectedRoadFeature.precaution}</p>
          <p className="text-[11px] text-[#A1A1AA] mt-2 pt-2 border-t border-[#262A31]">
            {selectedRoadFeature.verificationStatus} · Source: {selectedRoadFeature.source} · {selectedRoadFeature.lastUpdated} · Confidence: {selectedRoadFeature.confidence}
          </p>
        </div>
      )}

      {streetViewTarget && (
        <StreetViewOverlay
          location={streetViewTarget}
          onClose={() => setStreetViewTarget(null)}
        />
      )}
    </div>
  );
};
