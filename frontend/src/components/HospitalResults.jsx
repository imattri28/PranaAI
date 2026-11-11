import React, { useEffect, useRef, useState } from 'react';
import {
  ShieldCheck, MapPin, Navigation, Clock, Bed, Sparkles,
  AlertTriangle, PhoneCall, CheckCircle2, ChevronRight, Lock, Check
} from 'lucide-react';
import { KATRA } from '../api';

export default function HospitalResults({
  routeData,
  activeLock,
  onDispatchSos,
  onBookOpd,
  onToast,
  hideMap = false,
}) {
  const mapContainerRef = useRef(null);
  const mapInstanceRef = useRef(null);
  const [mapError, setMapError] = useState(false);

  useEffect(() => {
    if (!mapContainerRef.current) return;
    if (typeof window.L === 'undefined') {
      setMapError(true);
      return;
    }

    try {
      // 1. Cleanly tear down existing map instance
      if (mapInstanceRef.current) {
        mapInstanceRef.current.remove();
        mapInstanceRef.current = null;
      }
      if (mapContainerRef.current._leaflet_id) {
        delete mapContainerRef.current._leaflet_id;
      }

      const patientOrigin = routeData?.origin || KATRA;

      // 2. Initialize new map
      const map = window.L.map(mapContainerRef.current, {
        zoomControl: true,
        scrollWheelZoom: false
      }).setView(patientOrigin, 9);
      mapInstanceRef.current = map;

      // 3. Tile layer
      window.L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: '&copy; OpenStreetMap contributors',
        maxZoom: 18
      }).on('tileerror', () => {
        // If tile network fails, continue gracefully
      }).addTo(map);

      const markers = window.L.layerGroup().addTo(map);

      // 4. Patient Origin Marker (Red Pulsing Pin)
      window.L.circleMarker(patientOrigin, {
        radius: 10,
        color: '#FFFFFF',
        fillColor: '#E11D48',
        fillOpacity: 1,
        weight: 3
      }).bindPopup('<div style="font-family:sans-serif;font-size:12px;"><strong>Patient Incident Location</strong><br>GPS Mountain Corridor</div>').addTo(markers);

      // 5. Hospital Markers
      const recs = routeData?.recommendations || [];
      const lockedHid = activeLock?.hospital_id;
      const allCoords = [patientOrigin];

      recs.forEach((rec) => {
        const isLocked = lockedHid === rec.hospital_id;
        const isBest = rec.rank === 1 && !lockedHid;
        const coords = rec.route_polyline?.[1] || [rec.lat || 34.0836, rec.lon || 74.7973];
        allCoords.push(coords);

        const pinColor = isLocked ? '#10B981' : isBest ? '#059669' : '#0284C7';
        const pinRadius = isLocked ? 14 : isBest ? 11 : 8;

        window.L.circleMarker(coords, {
          radius: pinRadius,
          color: '#FFFFFF',
          fillColor: pinColor,
          fillOpacity: 1,
          weight: 3
        }).bindPopup(`
          <div style="font-family:sans-serif;font-size:12px;min-width:180px;">
            <div style="font-weight:bold;font-size:13px;color:${pinColor};">#${rec.rank} ${rec.name}</div>
            <div style="margin-top:4px;">Survival Index: <b>${rec.survival_score}/100</b></div>
            <div>Ambulance ETA: <b>${rec.travel_time_min} mins</b> (${rec.distance_km} km)</div>
            ${rec.predicted_free_icu_60m != null ? `<div>Predicted Free ICU (60m): <b>${rec.predicted_free_icu_60m} beds</b></div>` : ''}
            ${isLocked ? '<div style="margin-top:6px;padding:3px 6px;background:#d1fae5;color:#065f46;border-radius:4px;font-weight:bold;text-align:center;">★ BED CURRENTLY HELD FOR YOU</div>' : ''}
          </div>
        `).addTo(markers);

        // Draw Route Line to locked or top hospital
        if (rec.route_polyline && (isLocked || (!lockedHid && isBest))) {
          window.L.polyline(rec.route_polyline, {
            color: isLocked ? '#10B981' : '#059669',
            weight: isLocked ? 5 : 4,
            dashArray: isLocked ? undefined : '6, 8',
            opacity: 0.95
          }).addTo(markers);
        }
      });

      // Fit map viewport to show both patient and all hospital facilities
      if (allCoords.length > 1) {
        const bounds = window.L.latLngBounds(allCoords);
        map.fitBounds(bounds, { padding: [50, 50], maxZoom: 12 });
      }

      // Invalidate size to ensure container rendered cleanly
      setTimeout(() => {
        if (mapInstanceRef.current) {
          mapInstanceRef.current.invalidateSize();
        }
      }, 250);

    } catch (e) {
      setMapError(true);
    }

    return () => {
      if (mapInstanceRef.current) {
        mapInstanceRef.current.remove();
        mapInstanceRef.current = null;
      }
    };
  }, [routeData, activeLock]);

  const renderBar = (label, value) => {
    const pct = Math.round(Math.max(0, Math.min(1, value ?? 0.8)) * 100);
    return (
      <div className="space-y-1">
        <div className="flex justify-between text-[11px] font-bold uppercase text-slate-400">
          <span>{label}</span>
          <span>{pct}%</span>
        </div>
        <div className="h-1.5 w-full bg-slate-800 rounded-full overflow-hidden">
          <div
            className="h-full bg-emerald-500 rounded-full transition-all duration-500"
            style={{ width: `${pct}%` }}
          />
        </div>
      </div>
    );
  };

  const recommendations = routeData?.recommendations || [];
  const lockedHid = activeLock?.hospital_id;

  return (
    <div id="routeSection" className="space-y-6 pt-2">
      {/* Map Card */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden shadow-xl">
        <div className="p-4 border-b border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Navigation className="w-4 h-4 text-emerald-400" />
            <h4 className="font-bold text-sm text-slate-100 font-['Plus_Jakarta_Sans']">
              Mountain Corridor Route &amp; Travel Gradient Grid
            </h4>
          </div>
          <span className="text-xs font-bold text-emerald-400 bg-emerald-500/10 border border-emerald-500/20 px-2.5 py-1 rounded-full">
            {recommendations.length} Hospital Facilities Analyzed
          </span>
        </div>

        {/* Leaflet Map or Fallback SVG Grid */}
        {!hideMap && !mapError ? (
          <div id="map" ref={mapContainerRef} className="h-80 sm:h-96 w-full z-10" />
        ) : hideMap ? (
          <div className="h-80 sm:h-96 bg-slate-950 flex flex-col items-center justify-center p-6 text-center text-slate-600">
            <div className="w-8 h-8 text-slate-700 mb-2 opacity-50">
              <MapPin className="w-8 h-8" />
            </div>
            <div className="text-sm font-medium text-slate-400">Map hidden while menu is open</div>
          </div>
        ) : (
          <div className="h-80 bg-slate-950 flex flex-col items-center justify-center p-6 text-center text-slate-400">
            <MapPin className="w-8 h-8 text-rose-500 mb-2 animate-bounce" />
            <div className="text-sm font-bold text-slate-200">Mountain Transit Corridor Active</div>
            <p className="text-xs text-slate-500 mt-1 max-w-md">
              Top facility: {recommendations[0]?.name || 'SMHS Hospital Srinagar'} &bull; {recommendations[0]?.travel_time_min || 20} mins ambulance transit.
            </p>
          </div>
        )}
      </div>

      {/* Recommendations Header */}
      <div className="flex items-center justify-between">
        <div>
          <h3 className="text-lg font-bold text-slate-100">
            Hospital Survival Ranking &amp; Real-Time Capacity
          </h3>
          <p className="text-xs text-slate-400">
            Ranked by terrain travel time, current ICU beds, specialty equipment, and 60-min Poisson surge forecast.
          </p>
        </div>
      </div>

      {/* Recommendations List */}
      {recommendations.length === 0 ? (
        <div className="p-8 rounded-2xl bg-slate-900/60 border border-dashed border-slate-800 text-center text-slate-400 text-xs">
          Loading hospital routing recommendations...
        </div>
      ) : (
        <div id="hospitalList" className="space-y-4">
          {recommendations.map((rec) => {
            const isLocked = lockedHid === rec.hospital_id;
            const isBest = rec.rank === 1 && !lockedHid;

            return (
              <div
                key={rec.hospital_id}
                className={`p-6 rounded-2xl border transition-all relative overflow-hidden ${
                  isLocked
                    ? 'bg-slate-900 border-2 border-emerald-500 shadow-2xl ring-2 ring-emerald-500/40'
                    : isBest
                    ? 'bg-slate-900 border-emerald-500/60 shadow-xl ring-1 ring-emerald-500/30'
                    : 'bg-slate-900/90 border-slate-800 shadow-md'
                }`}
              >
                {isLocked ? (
                  <div className="absolute top-0 right-0 bg-emerald-500 text-slate-950 text-[10px] font-black uppercase tracking-wider px-3 py-1 rounded-bl-xl font-mono flex items-center gap-1">
                    <Check className="w-3 h-3 stroke-[3]" />
                    <span>Bed Currently Reserved For You</span>
                  </div>
                ) : isBest ? (
                  <div className="absolute top-0 right-0 bg-emerald-500/20 text-emerald-300 text-[10px] font-bold uppercase tracking-wider px-3 py-1 rounded-bl-xl font-mono border-l border-b border-emerald-500/30">
                    #1 Highest Survival Score
                  </div>
                ) : null}

                <div className="flex items-start justify-between flex-wrap gap-4 mb-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className={`text-xs font-black px-2.5 py-0.5 rounded-full ${
                        isLocked
                          ? 'bg-emerald-500 text-slate-950 font-bold'
                          : isBest
                          ? 'bg-emerald-600 text-white'
                          : 'bg-slate-800 text-slate-300'
                      }`}>
                        #{rec.rank}
                      </span>
                      <h4 className="text-lg font-extrabold text-slate-100 font-['Plus_Jakarta_Sans']">
                        {rec.name}
                      </h4>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 mt-2 text-xs font-medium text-slate-400">
                      <span className="px-2 py-0.5 rounded-full bg-slate-800 text-slate-300 font-semibold">{rec.type}</span>
                      <span>&bull;</span>
                      <span className="flex items-center gap-1">
                        <MapPin className="w-3.5 h-3.5 text-slate-400" />
                        {rec.distance_km || 18} km
                      </span>
                      <span>&bull;</span>
                      <span className="flex items-center gap-1 text-slate-200 font-semibold">
                        <Clock className="w-3.5 h-3.5 text-amber-400" />
                        {rec.travel_time_min || 22} mins ambulance ETA
                      </span>
                      {rec.predicted_free_icu_60m != null && (
                        <>
                          <span>&bull;</span>
                          <span className="text-emerald-400 font-bold flex items-center gap-1">
                            <Bed className="w-3.5 h-3.5 text-emerald-400" />
                            {rec.predicted_free_icu_60m} ICU beds in 60m
                          </span>
                        </>
                      )}
                    </div>
                  </div>

                  <div className="text-right">
                    <div className="text-3xl font-extrabold text-emerald-400 font-['Plus_Jakarta_Sans'] leading-none">
                      {rec.survival_score || 88}
                      <span className="text-xs text-slate-400 font-normal">/100</span>
                    </div>
                    <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Survival Index</span>
                  </div>
                </div>

                {/* 4 Score Breakdown Bars */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 my-4 p-3.5 bg-slate-950/70 rounded-xl border border-slate-800">
                  {renderBar('Travel Time', rec.score_breakdown?.travel)}
                  {renderBar('Bed Capacity', rec.score_breakdown?.beds ?? rec.score_breakdown?.queue)}
                  {renderBar('Equipment', rec.score_breakdown?.equipment)}
                  {renderBar('ER Low Wait', rec.score_breakdown?.er_wait ?? rec.score_breakdown?.queue)}
                </div>

                {/* Warnings if any */}
                {(rec.warnings || []).map((w, idx) => (
                  <div key={idx} className="mb-3 px-3 py-1.5 rounded-lg bg-amber-500/10 border border-amber-500/20 text-amber-300 text-xs font-semibold">
                    ⚠️ {w}
                  </div>
                ))}

                {/* Action Buttons */}
                <div className="flex flex-wrap gap-3 pt-3 border-t border-slate-800">
                  {isLocked ? (
                    <div className="flex-1 py-2.5 px-4 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-400 text-xs font-bold flex items-center gap-2">
                      <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                      <span>Bed Reservation Active — Receiving ER alerted via telemetry channel</span>
                    </div>
                  ) : activeLock ? (
                    <button
                      type="button"
                      disabled
                      className="flex-1 py-2.5 px-4 rounded-xl bg-slate-800/40 text-slate-500 text-xs font-semibold border border-slate-800 cursor-not-allowed flex items-center justify-center gap-2"
                    >
                      <Lock className="w-3.5 h-3.5" />
                      <span>Bed Already Reserved Elsewhere (Release current hold to switch)</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => onDispatchSos(rec)}
                      className="flex-1 sm:flex-none bg-gradient-to-r from-rose-600 to-rose-700 hover:from-rose-500 hover:to-rose-600 text-white font-extrabold py-2.5 px-5 rounded-xl shadow-lg shadow-rose-600/30 text-xs sm:text-sm flex items-center justify-center gap-2 active:scale-95 transition-all"
                    >
                      <ShieldCheck className="w-4 h-4 text-white" />
                      <span>Lock ICU Bed (15m Hold)</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => onBookOpd(rec)}
                    className="flex-1 sm:flex-none bg-slate-800 hover:bg-slate-700 text-slate-200 font-semibold py-2.5 px-4 rounded-xl border border-slate-700 text-xs sm:text-sm flex items-center justify-center gap-2 transition-colors"
                  >
                    <Sparkles className="w-4 h-4 text-emerald-400" />
                    <span>Book Routine OPD Token</span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Excluded Hospitals */}
      {(routeData?.excluded || []).length > 0 && (
        <div id="excludedList" className="bg-slate-900 border border-slate-800 rounded-2xl p-5">
          <h5 className="text-xs font-bold uppercase tracking-wider text-slate-400 mb-2.5">
            Facilities Excluded by Critical Infrastructure Filters
          </h5>
          <div className="flex flex-wrap gap-2">
            {routeData.excluded.map((x, idx) => (
              <span
                key={idx}
                className="text-xs font-semibold px-3 py-1 rounded-full bg-slate-800 text-slate-400 border border-slate-700"
              >
                <s>{x.name}</s> &bull; <span className="text-rose-400 font-bold">{x.reason}</span>
              </span>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
