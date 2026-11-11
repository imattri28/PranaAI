import React, { useState, useEffect, useRef } from 'react';
import {
  Ambulance, MapPin, Clock, Activity, RefreshCw, Wifi, WifiOff,
  Navigation, AlertTriangle, CheckCircle2, Phone, User
} from 'lucide-react';
import { API, WS_BASE, fetchJSON, authHeaders, KATRA } from '../api';

export default function AmbulanceTracker({ hospitalId = 'ALL', staffToken, onToast }) {
  const [units, setUnits] = useState([]);
  const [missions, setMissions] = useState([]);
  const [wsConnected, setWsConnected] = useState(false);
  const [loading, setLoading] = useState(false);
  const [selectedUnit, setSelectedUnit] = useState(null);
  const mapRef = useRef(null);
  const mapInstanceRef = useRef(null);
  const markersRef = useRef({});
  const wsRef = useRef(null);

  // Load initial ambulance state
  const loadData = async () => {
    setLoading(true);
    try {
      const hid = hospitalId === 'ALL' ? null : hospitalId;
      const [unitsRes, missionsRes] = await Promise.all([
        fetchJSON(`${API}/api/ambulance${hid ? `?hospital_id=${encodeURIComponent(hid)}` : ''}`),
        fetchJSON(`${API}/api/ambulance/missions${hid ? `?hospital_id=${encodeURIComponent(hid)}` : ''}`)
      ]);
      setUnits(Array.isArray(unitsRes) ? unitsRes : []);
      setMissions(Array.isArray(missionsRes) ? missionsRes : []);
    } catch (err) {
      onToast?.('Failed to load ambulances: ' + err.message, 'err');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, [hospitalId]);

  // WebSocket for live updates
  useEffect(() => {
    if (typeof window.L === 'undefined') return;
    const token = staffToken || (typeof window !== 'undefined' ? localStorage.getItem('prana_token') : null);
    const wsUrl = `${WS_BASE}/ws/ambulance/${hospitalId}${token ? `?token=${encodeURIComponent(token)}` : ''}`;
    let isMounted = true;

    try {
      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;

      ws.onopen = () => { if (isMounted) setWsConnected(true); };

      ws.onmessage = (e) => {
        if (!isMounted) return;
        try {
          const payload = JSON.parse(e.data);
          if (payload.event === 'CONNECTED') {
            if (payload.units) setUnits(payload.units);
            if (payload.active_missions) setMissions(payload.active_missions);
          } else if (payload.event === 'AMBULANCE_LOCATION') {
            setUnits(prev => prev.map(u => u.unit_id === payload.data.unit_id
              ? { ...u, lat: payload.data.lat, lon: payload.data.lon, heading: payload.data.heading, speed_kmh: payload.data.speed_kmh, status: payload.data.status }
              : u));
          } else if (payload.event === 'AMBULANCE_DISPATCHED') {
            loadData();
          } else if (payload.event === 'AMBULANCE_GEOFENCE') {
            onToast?.(`Ambulance ${payload.data.unit_id} entered ${payload.data.zone} zone`, 'info');
          } else if (payload.event === 'AMBULANCE_ARRIVED') {
            onToast?.(`Ambulance ${payload.data.unit_id} arrived at hospital`, 'ok');
            loadData();
          } else if (payload.event === 'AMBULANCE_MISSION_COMPLETE' || payload.event === 'AMBULANCE_MISSION_CANCELLED') {
            loadData();
          }
        } catch {
          // non-json frame
        }
      };

      ws.onclose = () => { if (isMounted) setWsConnected(false); };
      ws.onerror = () => { if (isMounted) setWsConnected(false); };
    } catch {
      setWsConnected(false);
    }

    return () => {
      isMounted = false;
      if (wsRef.current) wsRef.current.close();
    };
  }, [hospitalId, staffToken]);

  // Render/update map
  useEffect(() => {
    if (!mapRef.current || typeof window.L === 'undefined') return;
    try {
      if (!mapInstanceRef.current) {
        if (mapRef.current._leaflet_id) delete mapRef.current._leaflet_id;
        const map = window.L.map(mapRef.current, { zoomControl: true, scrollWheelZoom: false })
          .setView(KATRA, 9);
        window.L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
          attribution: '&copy; OpenStreetMap contributors', maxZoom: 18
        }).addTo(map);
        mapInstanceRef.current = map;
        setTimeout(() => map.invalidateSize(), 250);
      }

      const map = mapInstanceRef.current;
      const activeIds = new Set();

      units.forEach((unit) => {
        if (!unit.lat && !unit.lon) return;
        const active = unit.active_mission_id != null || ['DISPATCHED', 'EN_ROUTE', 'TRANSPORTING'].includes(unit.status);
        const color = active ? '#DC2626' : '#10B981';
        const id = unit.unit_id;
        activeIds.add(id);

        if (markersRef.current[id]) {
          markersRef.current[id].setLatLng([unit.lat, unit.lon]);
          markersRef.current[id].setStyle({ fillColor: color });
        } else {
          const marker = window.L.circleMarker([unit.lat, unit.lon], {
            radius: 9, color: '#FFFFFF', fillColor: color, fillOpacity: 1, weight: 2
          }).addTo(map);
          marker.bindPopup(`<b>${unit.call_sign}</b><br>Type: ${unit.type}<br>Status: ${unit.status}<br>Speed: ${Math.round(unit.speed_kmh)} km/h`);
          markersRef.current[id] = marker;
        }
      });

      Object.keys(markersRef.current).forEach((id) => {
        if (!activeIds.has(id)) {
          markersRef.current[id].remove();
          delete markersRef.current[id];
        }
      });
    } catch {
      // map render failed
    }
  }, [units]);

  const statusColor = (status) => {
    switch (status) {
      case 'EN_ROUTE': return 'text-rose-400 bg-rose-500/10 border-rose-500/30';
      case 'DISPATCHED': return 'text-amber-400 bg-amber-500/10 border-amber-500/30';
      case 'TRANSPORTING': return 'text-rose-400 bg-rose-500/10 border-rose-500/30';
      case 'AT_HOSPITAL': return 'text-emerald-400 bg-emerald-500/10 border-emerald-500/30';
      default: return 'text-[var(--text-muted)] bg-slate-100 dark:bg-slate-800 border-[var(--border)]';
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="bg-[var(--bg-card)] border border-[var(--border)] rounded-2xl p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="p-2.5 rounded-xl bg-rose-500/10 text-rose-400 border border-rose-500/20">
            <Ambulance className="w-6 h-6" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-xl font-bold text-[var(--text-main)]">Live Ambulance Tracking</h2>
              <span className="flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium border text-[var(--text-muted)]">
                {wsConnected ? (
                  <><span className="w-2 h-2 rounded-full bg-emerald-400 animate-ping" /><Wifi className="w-3.5 h-3.5 text-emerald-400" /><span className="text-emerald-400">Live GPS</span></>
                ) : (
                  <><WifiOff className="w-3.5 h-3.5 text-slate-500" /><span className="text-slate-500">Reconnecting</span></>
                )}
              </span>
            </div>
            <p className="text-xs text-[var(--text-muted)] mt-0.5">Real-time 108 fleet positions, mission ETAs and geofence alerts.</p>
          </div>
        </div>
        <button
          onClick={loadData}
          className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-[var(--text-main)] text-sm font-medium border border-[var(--border)] transition-colors"
        >
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          Refresh Fleet
        </button>
      </div>

      {/* Map */}
      <div className="bg-[var(--bg-card)] border border-[var(--border)] rounded-2xl overflow-hidden shadow-xl">
        <div className="p-4 border-b border-[var(--border)] flex items-center justify-between">
          <div className="flex items-center gap-2">
            <MapPin className="w-4 h-4 text-emerald-400" />
            <h4 className="font-bold text-sm text-[var(--text-main)]">Ambulance Fleet Live Map</h4>
          </div>
          <div className="flex items-center gap-3 text-xs">
            <span className="flex items-center gap-1.5 text-rose-400"><span className="w-2.5 h-2.5 rounded-full bg-rose-500" />En route</span>
            <span className="flex items-center gap-1.5 text-emerald-400"><span className="w-2.5 h-2.5 rounded-full bg-emerald-500" />Available</span>
          </div>
        </div>
        <div id="ambulanceMap" ref={mapRef} className="h-80 w-full" />
      </div>

      {/* Active Missions */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="space-y-3">
          <div className="flex items-center gap-2">
            <Navigation className="w-5 h-5 text-rose-400" />
            <h3 className="font-semibold text-[var(--text-main)]">Active Missions</h3>
            <span className="px-2 py-0.5 rounded-full bg-rose-500/20 text-rose-300 text-xs font-bold">{missions.length}</span>
          </div>
          {missions.length === 0 ? (
            <div className="p-8 rounded-2xl bg-slate-900/40 border border-dashed border-[var(--border)] text-center">
              <CheckCircle2 className="w-8 h-8 text-emerald-400 mx-auto opacity-70 mb-2" />
              <div className="text-sm font-medium text-[var(--text-muted)]">No Active Missions</div>
              <p className="text-xs text-[var(--text-muted)] mt-1">Dispatch an ambulance from a triage dispatch to track it here.</p>
            </div>
          ) : (
            missions.map((m) => (
              <div key={m.mission_id} className="p-4 rounded-xl bg-slate-900/90 border border-[var(--border)]/80 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-mono text-sm font-bold text-[var(--text-main)]">{m.mission_id}</span>
                  <span className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase border ${statusColor(m.status)}`}>{m.status}</span>
                </div>
                <div className="grid grid-cols-2 gap-2 text-xs text-[var(--text-muted)]">
                  <div><span className="text-[var(--text-muted)]">Unit: </span>{m.unit_id}</div>
                  <div className="flex items-center gap-1"><Clock className="w-3.5 h-3.5 text-amber-400" />ETA: {m.eta_min ? Math.round(m.eta_min) : 'â€”'} min</div>
                  <div><span className="text-[var(--text-muted)]">Patient: </span>{m.patient_info?.name || 'Emergency'}</div>
                  <div><span className="text-[var(--text-muted)]">Dest: </span>{m.hospital_id}</div>
                </div>
                {m.geofence_triggered?.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {m.geofence_triggered.map((z, i) => (
                      <span key={i} className="px-2 py-0.5 rounded bg-emerald-500/10 text-emerald-300 text-[10px] font-bold border border-emerald-500/30">
                        âœ“ {z} zone
                      </span>
                    ))}
                  </div>
                )}
              </div>
            ))
          )}
        </div>

        {/* Fleet */}
        <div className="space-y-3">
          <div className="flex items-center gap-2">
            <Ambulance className="w-5 h-5 text-emerald-400" />
            <h3 className="font-semibold text-[var(--text-main)]">Fleet Units</h3>
            <span className="px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-[var(--text-muted)] text-xs font-bold">{units.length}</span>
          </div>
          {units.length === 0 ? (
            <div className="p-8 rounded-2xl bg-slate-900/40 border border-dashed border-[var(--border)] text-center text-[var(--text-muted)] text-xs">
              No ambulance units registered.
            </div>
          ) : (
            units.map((u) => (
              <button
                key={u.unit_id}
                onClick={() => setSelectedUnit(selectedUnit?.unit_id === u.unit_id ? null : u)}
                className={`w-full p-3 rounded-xl border text-left transition-colors ${
                  selectedUnit?.unit_id === u.unit_id
                    ? 'bg-emerald-500/10 border-emerald-500/40'
                    : 'bg-slate-900/90 border-[var(--border)]/80 hover:border-slate-600'
                }`}
              >
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span className={`w-2.5 h-2.5 rounded-full ${['DISPATCHED', 'EN_ROUTE', 'TRANSPORTING'].includes(u.status) ? 'bg-rose-500 animate-pulse' : 'bg-emerald-500'}`} />
                    <span className="font-mono text-sm font-bold text-[var(--text-main)]">{u.call_sign}</span>
                    <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-slate-100 dark:bg-slate-800 text-[var(--text-muted)] border border-[var(--border)]">{u.type}</span>
                  </div>
                  <span className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase border ${statusColor(u.status)}`}>{u.status}</span>
                </div>
                <div className="flex items-center gap-3 mt-1.5 text-[11px] text-[var(--text-muted)]">
                  <span className="flex items-center gap-1"><Activity className="w-3 h-3" />{Math.round(u.speed_kmh)} km/h</span>
                  <span className="flex items-center gap-1"><MapPin className="w-3 h-3" />{u.lat?.toFixed(3)}, {u.lon?.toFixed(3)}</span>
                  {u.hospital_id && <span className="text-slate-500">Base: {u.hospital_id}</span>}
                </div>
              </button>
            ))
          )}
        </div>
      </div>

      {/* Simulator helper - allows demo of live tracking */}
      <div className="p-4 rounded-xl bg-slate-900/40 border border-[var(--border)] text-xs text-[var(--text-muted)] flex items-start gap-2">
        <AlertTriangle className="w-4 h-4 text-amber-400 flex-shrink-0 mt-0.5" />
        <span>
          Ambulance positions update live via WebSocket. In production, 108 fleet MDTs push GPS pings to
          <span className="font-mono text-[var(--text-muted)]"> POST /api/ambulance/&#123;unit_id&#125;/location</span>. Geofence alerts fire at 5km, 2km and arrival.
        </span>
      </div>
    </div>
  );
}

