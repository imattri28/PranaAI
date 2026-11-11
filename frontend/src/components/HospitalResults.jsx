import React, { useEffect, useRef, useState } from 'react';
import { ShieldCheck, MapPin, Navigation, Clock, Bed, Sparkles, CheckCircle2, Lock, Check, AlertTriangle } from 'lucide-react';
import { KATRA } from '../api';

export default function HospitalResults({ routeData, activeLock, onDispatchSos, onBookOpd, onToast, hideMap = false }) {
  const mapContainerRef = useRef(null);
  const mapInstanceRef = useRef(null);
  const [mapError, setMapError] = useState(false);

  useEffect(() => {
    if (!mapContainerRef.current) return;
    if (typeof window.L === 'undefined') { setMapError(true); return; }
    try {
      if (mapInstanceRef.current) { mapInstanceRef.current.remove(); mapInstanceRef.current = null; }
      if (mapContainerRef.current._leaflet_id) delete mapContainerRef.current._leaflet_id;
      const patientOrigin = routeData?.origin || KATRA;
      const map = window.L.map(mapContainerRef.current, { zoomControl: true, scrollWheelZoom: false }).setView(patientOrigin, 9);
      mapInstanceRef.current = map;
      window.L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { attribution: '&copy; OpenStreetMap contributors', maxZoom: 18 }).on('tileerror', () => {}).addTo(map);
      const markers = window.L.layerGroup().addTo(map);
      window.L.circleMarker(patientOrigin, { radius: 9, color: '#fff', fillColor: '#e11d48', fillOpacity: 1, weight: 3 }).bindPopup('<b>Patient origin</b><br/>Reported location').addTo(markers);

      const recs = routeData?.recommendations || [];
      const lockedHid = activeLock?.hospital_id;
      const allCoords = [patientOrigin];
      recs.forEach((rec) => {
        const isLocked = lockedHid === rec.hospital_id;
        const isBest = rec.rank === 1 && !lockedHid;
        const coords = rec.route_polyline?.[1] || [rec.lat || 34.0836, rec.lon || 74.7973];
        allCoords.push(coords);
        const pinColor = isLocked ? '#0f766e' : isBest ? '#0d9488' : '#0284c7';
        const pinRadius = isLocked ? 12 : isBest ? 10 : 8;
        window.L.circleMarker(coords, { radius: pinRadius, color: '#fff', fillColor: pinColor, fillOpacity: 1, weight: 3 }).bindPopup(`
          <div style="font-family:system-ui;font-size:12px;min-width:180px">
            <div style="font-weight:700;color:${pinColor}">#${rec.rank} ${rec.name}</div>
            <div style="margin-top:4px">Score: <b>${rec.survival_score}/100</b></div>
            <div>ETA: <b>${rec.travel_time_min} min</b> (${rec.distance_km} km)</div>
            ${rec.predicted_free_icu_60m != null ? `<div>Predicted free ICU (60m): <b>${rec.predicted_free_icu_60m}</b></div>` : ''}
            ${isLocked ? '<div style="margin-top:6px;padding:3px 6px;background:#ccfbf1;color:#134e4a;border-radius:4px;font-weight:700;text-align:center">Bed hold active</div>' : ''}
          </div>`).addTo(markers);
        if (rec.route_polyline && (isLocked || (!lockedHid && isBest))) {
          window.L.polyline(rec.route_polyline, { color: isLocked ? '#0f766e' : '#0d9488', weight: isLocked ? 5 : 4, dashArray: isLocked ? undefined : '6,8', opacity: 0.9 }).addTo(markers);
        }
      });
      if (allCoords.length > 1) map.fitBounds(window.L.latLngBounds(allCoords), { padding: [40, 40], maxZoom: 12 });
      setTimeout(() => { if (mapInstanceRef.current) mapInstanceRef.current.invalidateSize(); }, 250);
    } catch (e) { setMapError(true); }
    return () => { if (mapInstanceRef.current) { mapInstanceRef.current.remove(); mapInstanceRef.current = null; } };
  }, [routeData, activeLock]);

  const renderBar = (label, value) => {
    const pct = Math.round(Math.max(0, Math.min(1, value ?? 0.8)) * 100);
    return (
      <div className="space-y-1">
        <div className="flex justify-between text-[11px] font-semibold uppercase tracking-wide text-[var(--text-muted)]"><span>{label}</span><span>{pct}%</span></div>
        <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-700"><div className="h-full rounded-full bg-teal-600 transition-all duration-500" style={{ width: `${pct}%` }} /></div>
      </div>
    );
  };

  const recommendations = routeData?.recommendations || [];
  const lockedHid = activeLock?.hospital_id;

  return (
    <div id="routeSection" className="space-y-6 pt-2">
      <div className="overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--bg-card)] shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border)] p-4">
          <div className="flex items-center gap-2">
            <Navigation className="h-4 w-4 text-teal-700 dark:text-teal-400" aria-hidden="true" />
            <h3 className="text-sm font-bold text-[var(--text-main)]">Route and facility map</h3>
          </div>
          <span className="rounded-full border border-teal-200 bg-teal-50 px-2.5 py-1 text-xs font-semibold text-teal-800 dark:border-teal-800 dark:bg-teal-950/40 dark:text-teal-200">
            {recommendations.length} facilities analyzed
          </span>
        </div>
        {!hideMap && !mapError ? (
          <div id="map" ref={mapContainerRef} className="h-80 w-full sm:h-96" />
        ) : hideMap ? (
          <div className="flex h-80 items-center justify-center bg-slate-50 p-6 text-center text-sm text-[var(--text-muted)] dark:bg-slate-900/40">Map hidden while menu is open.</div>
        ) : (
          <div className="flex h-80 flex-col items-center justify-center bg-slate-50 p-6 text-center dark:bg-slate-900/40">
            <MapPin className="mb-2 h-8 w-8 text-amber-600" aria-hidden="true" />
            <p className="text-sm font-semibold text-[var(--text-main)]">Map unavailable in this environment</p>
            <p className="mt-1 max-w-md text-xs text-[var(--text-muted)]">Facility recommendations are still listed below. Top option: {recommendations[0]?.name || 'Available in results'}.</p>
          </div>
        )}
      </div>

      <div>
        <h3 className="text-lg font-bold text-[var(--text-main)]">Facility recommendations</h3>
        <p className="text-sm text-[var(--text-muted)]">Ranked using travel, capacity, equipment, and wait indicators from available data.</p>
      </div>

      {recommendations.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-[var(--border)] bg-[var(--bg-card)] p-8 text-center text-sm text-[var(--text-muted)]">Run triage to load facility recommendations.</div>
      ) : (
        <div id="hospitalList" className="space-y-4">
          {recommendations.map((rec) => {
            const isLocked = lockedHid === rec.hospital_id;
            const isBest = rec.rank === 1 && !lockedHid;
            return (
              <article key={rec.hospital_id} className={`relative overflow-hidden rounded-2xl border bg-[var(--bg-card)] p-5 shadow-sm transition sm:p-6 ${isLocked ? 'border-teal-500 ring-1 ring-teal-500/30' : isBest ? 'border-teal-300' : 'border-[var(--border)]'}`}>
                {isLocked ? (
                  <div className="absolute right-0 top-0 flex items-center gap-1 rounded-bl-xl bg-teal-700 px-3 py-1 text-[10px] font-bold uppercase tracking-wide text-white"><Check className="h-3 w-3" /> Bed hold active</div>
                ) : isBest ? (
                  <div className="absolute right-0 top-0 rounded-bl-xl border-b border-l border-teal-200 bg-teal-50 px-3 py-1 text-[10px] font-bold uppercase tracking-wide text-teal-800 dark:border-teal-800 dark:bg-teal-950/40 dark:text-teal-200">Top ranked</div>
                ) : null}

                <div className="mb-3 flex flex-wrap items-start justify-between gap-4">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${isLocked ? 'bg-teal-700 text-white' : isBest ? 'bg-teal-100 text-teal-800 dark:bg-teal-950/50 dark:text-teal-200' : 'bg-slate-100 text-slate-700 dark:bg-slate-100 dark:bg-slate-800 dark:text-[var(--text-main)]'}`}>#{rec.rank}</span>
                      <h4 className="text-lg font-bold text-[var(--text-main)]">{rec.name}</h4>
                    </div>
                    <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[var(--text-muted)]">
                      <span className="rounded-full bg-slate-100 px-2 py-0.5 font-medium text-slate-700 dark:bg-slate-100 dark:bg-slate-800 dark:text-[var(--text-muted)]">{rec.type}</span>
                      <span className="inline-flex items-center gap-1"><MapPin className="h-3.5 w-3.5" />{rec.distance_km || '-'} km</span>
                      <span className="inline-flex items-center gap-1 font-medium text-slate-800 dark:text-[var(--text-main)]"><Clock className="h-3.5 w-3.5 text-amber-600" />{rec.travel_time_min || '-'} min ETA</span>
                      {rec.predicted_free_icu_60m != null && <span className="inline-flex items-center gap-1 font-medium text-teal-700 dark:text-teal-300"><Bed className="h-3.5 w-3.5" />{rec.predicted_free_icu_60m} ICU beds (60m forecast)</span>}
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="text-3xl font-extrabold leading-none text-teal-700 dark:text-teal-400">{rec.survival_score || '-'}<span className="text-xs font-medium text-[var(--text-muted)]">/100</span></div>
                    <span className="text-[10px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">Composite score</span>
                  </div>
                </div>

                <div className="my-4 grid grid-cols-2 gap-3 rounded-xl border border-[var(--border)] bg-slate-50 p-3.5 sm:grid-cols-4 dark:bg-slate-900/40">
                  {renderBar('Travel', rec.score_breakdown?.travel)}
                  {renderBar('Capacity', rec.score_breakdown?.beds ?? rec.score_breakdown?.queue)}
                  {renderBar('Equipment', rec.score_breakdown?.equipment)}
                  {renderBar('ER wait', rec.score_breakdown?.er_wait ?? rec.score_breakdown?.queue)}
                </div>

                {(rec.warnings || []).map((w, idx) => (
                  <div key={idx} className="mb-3 flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-200">
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 flex-shrink-0" /> <span>{w}</span>
                  </div>
                ))}

                <div className="flex flex-wrap gap-3 border-t border-[var(--border)] pt-3">
                  {isLocked ? (
                    <div className="flex flex-1 items-center gap-2 rounded-xl border border-teal-200 bg-teal-50 px-4 py-2.5 text-xs font-semibold text-teal-800 dark:border-teal-800 dark:bg-teal-950/30 dark:text-teal-200">
                      <CheckCircle2 className="h-4 w-4" /> Bed hold active. Receiving facility notified via existing channel.
                    </div>
                  ) : activeLock ? (
                    <button type="button" disabled className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl border border-[var(--border)] bg-slate-100 px-4 py-2.5 text-xs font-semibold text-slate-500 dark:bg-slate-100 dark:bg-slate-800 dark:text-[var(--text-muted)] cursor-not-allowed">
                      <Lock className="h-3.5 w-3.5" /> Another bed hold is active
                    </button>
                  ) : (
                    <button type="button" onClick={() => onDispatchSos(rec)} className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl bg-rose-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-rose-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500 sm:flex-none">
                      <ShieldCheck className="h-4 w-4" /> Hold emergency bed (15 min)
                    </button>
                  )}
                  <button type="button" onClick={() => onBookOpd(rec)} className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl border border-[var(--border)] bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-100 dark:bg-slate-800 sm:flex-none">
                    <Sparkles className="h-4 w-4 text-teal-700 dark:text-teal-400" /> Book OPD token
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {(routeData?.excluded || []).length > 0 && (
        <div id="excludedList" className="rounded-2xl border border-[var(--border)] bg-[var(--bg-card)] p-5">
          <h5 className="mb-2.5 text-xs font-bold uppercase tracking-wide text-[var(--text-muted)]">Excluded by required capabilities</h5>
          <div className="flex flex-wrap gap-2">
            {routeData.excluded.map((x, idx) => (
              <span key={idx} className="rounded-full border border-[var(--border)] bg-slate-50 px-3 py-1 text-xs text-slate-600 dark:bg-slate-900 dark:text-[var(--text-muted)]"><s>{x.name}</s> · <span className="font-semibold text-rose-700 dark:text-rose-300">{x.reason}</span></span>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

