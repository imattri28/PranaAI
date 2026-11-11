import React, { useState, useEffect, useRef } from 'react';
import {
  Activity, Users, ShieldAlert, CheckCircle2, XCircle, Clock,
  Wifi, WifiOff, Camera, ArrowUpRight, BedDouble, AlertTriangle, RefreshCw, MapPin
} from 'lucide-react';
import { API, WS_BASE, KATRA, fetchJSON, authHeaders } from '../api';

export default function ErDashboard({
  staffToken,
  staffHid,
  onOpenLogin,
  onOpenVision,
  onToast
}) {
  const [selectedHid, setSelectedHid] = useState(staffHid || 'H-KATRA-NSH');
  const [hospitals, setHospitals] = useState([]);
  const [hospitalInfo, setHospitalInfo] = useState(null);
  const [bedLocks, setBedLocks] = useState([]);
  const [wsConnected, setWsConnected] = useState(false);
  const [events, setEvents] = useState([]);
  const [loading, setLoading] = useState(false);
  const wsRef = useRef(null);
  const mapRef = useRef(null);
  const mapInstanceRef = useRef(null);

  // Fetch hospital list
  useEffect(() => {
    fetchJSON(`${API}/api/hospitals`)
      .then(res => {
        setHospitals(res);
        const cur = res.find(h => h.hospital_id === selectedHid) || res[0];
        if (cur) {
          setHospitalInfo(cur);
          if (!selectedHid) setSelectedHid(cur.hospital_id);
        }
      })
      .catch(err => onToast?.(err.message, 'err'));
  }, []);

  // Fetch initial locks
  const loadHospitalData = async (hid) => {
    setLoading(true);
    try {
      const url = (!hid || hid === 'ALL')
        ? `${API}/api/locks`
        : `${API}/api/locks?hospital_id=${encodeURIComponent(hid)}`;

      const [hRes, locksRes] = await Promise.all([
        fetchJSON(`${API}/api/hospitals`),
        fetchJSON(url, {
          headers: authHeaders(staffToken)
        }).catch(() => [])
      ]);
      setHospitals(hRes);
      if (hid && hid !== 'ALL') {
        const found = hRes.find(h => h.hospital_id === hid);
        if (found) setHospitalInfo(found);
      } else if (hRes[0]) {
        setHospitalInfo(hRes[0]);
      }
      setBedLocks(Array.isArray(locksRes) ? locksRes : []);
    } catch (err) {
      onToast?.(err.message, 'err');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadHospitalData(selectedHid);
  }, [selectedHid]);

  // WebSocket connection for live telemetry & locks
  useEffect(() => {
    if (!selectedHid || selectedHid === 'ALL') return;
    const wsUrl = `${WS_BASE}/ws/hospital/${selectedHid}${staffToken ? `?token=${encodeURIComponent(staffToken)}` : ''}`;
    let isMounted = true;

    try {
      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;

      ws.onopen = () => {
        if (isMounted) setWsConnected(true);
      };

      ws.onmessage = (e) => {
        try {
          const payload = JSON.parse(e.data);
          if (isMounted) {
            setEvents(prev => [payload, ...prev.slice(0, 19)]);
            // If lock or bed state changed, reload
            if (payload.type === 'LOCK_CREATED' || payload.type === 'LOCK_RELEASED' || payload.type === 'BED_UPDATE') {
              loadHospitalData(selectedHid);
            }
          }
        } catch {
          // non-json frame
        }
      };

      ws.onclose = () => {
        if (isMounted) setWsConnected(false);
      };

      ws.onerror = () => {
        if (isMounted) setWsConnected(false);
      };
    } catch {
      setWsConnected(false);
    }

    return () => {
      isMounted = false;
      if (wsRef.current) wsRef.current.close();
    };
  }, [selectedHid]);

  // ER map: show the selected facility location + nearby network hospitals
  useEffect(() => {
    if (!mapRef.current || typeof window.L === 'undefined' || !hospitalInfo) return;
    try {
      if (mapInstanceRef.current) {
        mapInstanceRef.current.remove();
        mapInstanceRef.current = null;
      }
      if (mapRef.current._leaflet_id) delete mapRef.current._leaflet_id;

      const map = window.L.map(mapRef.current, { zoomControl: true, scrollWheelZoom: false })
        .setView([hospitalInfo.lat, hospitalInfo.lon], 13);
      mapInstanceRef.current = map;

      window.L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: '&copy; OpenStreetMap contributors',
        maxZoom: 18
      }).addTo(map);

      window.L.marker([hospitalInfo.lat, hospitalInfo.lon])
        .bindPopup(`<b>${hospitalInfo.name}</b><div>ICU free: ${hospitalInfo.free_icu}/${hospitalInfo.total_icu}</div>`)
        .addTo(map);

      window.L.circle([hospitalInfo.lat, hospitalInfo.lon], { radius: 3000, color: '#10B981', fillOpacity: 0.1 }).addTo(map);

      setTimeout(() => map.invalidateSize(), 250);
    } catch {
      // map init failed; grid still functions
    }
  }, [hospitalInfo]);

  // Confirm arrival
  const handleConfirmArrival = async (lockId) => {
    if (!staffToken) {
      onToast?.('Staff authentication required to admit.', 'err');
      onOpenLogin?.();
      return;
    }
    try {
      await fetchJSON(`${API}/api/locks/${lockId}/confirm`, {
        method: 'POST',
        headers: authHeaders(staffToken)
      });
      onToast?.(`Bed reservation #${lockId} confirmed and admitted.`, 'ok');
      loadHospitalData(selectedHid);
    } catch (err) {
      onToast?.(err.message, 'err');
    }
  };

  // Release bed
  const handleReleaseBed = async (lockId) => {
    if (!staffToken) {
      onToast?.('Staff authentication required.', 'err');
      onOpenLogin?.();
      return;
    }
    try {
      await fetchJSON(`${API}/api/locks/${lockId}/release`, {
        method: 'POST',
        headers: authHeaders(staffToken)
      });
      onToast?.(`Bed reservation #${lockId} released.`, 'ok');
      loadHospitalData(selectedHid);
    } catch (err) {
      onToast?.(err.message, 'err');
    }
  };

  // Bed stats calculation
  const totalIcu = hospitalInfo?.icu_total || 24;
  const availIcu = hospitalInfo?.icu_available || 6;
  const reservedCount = bedLocks.length;
  const occupiedIcu = Math.max(0, totalIcu - availIcu);
  const occupancyPercent = Math.min(100, Math.round(((totalIcu - availIcu) / totalIcu) * 100));

  return (
    <div className="space-y-6">
      {/* Top Bar with Hospital Picker and Auth status */}
      <div className="bg-[var(--bg-card)] border border-[var(--border)] rounded-2xl p-5 shadow-lg flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-xl bg-rose-500/10 text-rose-400 border border-rose-500/20">
              <Activity className="w-6 h-6 animate-pulse" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-xl font-bold text-[var(--text-main)]">ER Trauma & Bed Grid</h2>
                <span className="flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium border text-[var(--text-muted)]">
                  {wsConnected ? (
                    <>
                      <span className="w-2 h-2 rounded-full bg-emerald-400 animate-ping" />
                      <Wifi className="w-3.5 h-3.5 text-emerald-400" />
                      <span className="text-emerald-400">Live Grid WS</span>
                    </>
                  ) : (
                    <>
                      <WifiOff className="w-3.5 h-3.5 text-slate-500" />
                      <span className="text-slate-500">WS Reconnecting</span>
                    </>
                  )}
                </span>
              </div>
              <p className="text-xs text-[var(--text-muted)] mt-0.5">
                Real-time trauma telemetry, lock reservation desk, and 60-min ICU Poisson forecasting.
              </p>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <select
            value={selectedHid}
            onChange={(e) => setSelectedHid(e.target.value)}
            className="bg-slate-100 dark:bg-slate-800 border border-[var(--border)] text-[var(--text-main)] text-sm rounded-xl px-3.5 py-2 focus:outline-none focus:border-emerald-500 font-medium"
          >
            <option value="ALL">ðŸŒ All Mountain Network Facilities</option>
            {hospitals.map(h => (
              <option key={h.hospital_id} value={h.hospital_id}>
                {h.name} ({h.type})
              </option>
            ))}
          </select>

          <button
            onClick={() => onOpenVision?.(selectedHid)}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-[var(--text-main)] text-sm font-medium border border-[var(--border)] transition-colors"
          >
            <Camera className="w-4 h-4 text-emerald-400" />
            Crowd Vision
          </button>

          {!staffToken ? (
            <button
              onClick={onOpenLogin}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-rose-500 hover:bg-rose-600 text-white text-sm font-semibold shadow-md shadow-rose-500/20 transition-colors"
            >
              <ShieldAlert className="w-4 h-4" />
              Staff Sign In
            </button>
          ) : (
            <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-400 text-xs font-semibold">
              <CheckCircle2 className="w-4 h-4" />
              Verified Clinical Duty
            </span>
          )}
        </div>
      </div>

      {/* 5-Card Clinical Telemetry Stat Row */}
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3 md:gap-4">
        <div className="p-4 rounded-xl bg-[var(--bg-card)] border border-[var(--border)] shadow-sm">
          <div className="text-xs text-[var(--text-muted)] font-medium flex items-center justify-between">
            <span>Total ICU Beds</span>
            <BedDouble className="w-4 h-4 text-slate-500" />
          </div>
          <div className="text-2xl font-bold text-[var(--text-main)] mt-2 font-mono">
            {totalIcu}
          </div>
          <div className="text-[11px] text-[var(--text-muted)] mt-1">Certified critical capacity</div>
        </div>

        <div className="p-4 rounded-xl bg-[var(--bg-card)] border border-[var(--border)] shadow-sm">
          <div className="text-xs text-emerald-400 font-medium flex items-center justify-between">
            <span>Available Beds</span>
            <CheckCircle2 className="w-4 h-4 text-emerald-400" />
          </div>
          <div className="text-2xl font-bold text-emerald-400 mt-2 font-mono">
            {availIcu}
          </div>
          <div className="text-[11px] text-emerald-500/80 mt-1">Ready for immediate intake</div>
        </div>

        <div className="p-4 rounded-xl bg-[var(--bg-card)] border border-[var(--border)] shadow-sm">
          <div className="text-xs text-amber-400 font-medium flex items-center justify-between">
            <span>Locked En Route</span>
            <Clock className="w-4 h-4 text-amber-400" />
          </div>
          <div className="text-2xl font-bold text-amber-400 mt-2 font-mono">
            {reservedCount}
          </div>
          <div className="text-[11px] text-amber-400/80 mt-1">15-min emergency hold</div>
        </div>

        <div className="p-4 rounded-xl bg-[var(--bg-card)] border border-[var(--border)] shadow-sm">
          <div className="text-xs text-[var(--text-muted)] font-medium flex items-center justify-between">
            <span>60m Poisson Surge</span>
            <Activity className="w-4 h-4 text-rose-400" />
          </div>
          <div className="text-2xl font-bold text-rose-400 mt-2 font-mono">
            +{hospitalInfo?.predicted_surge || 3}
          </div>
          <div className="text-[11px] text-[var(--text-muted)] mt-1">Forecasted ER arrivals</div>
        </div>

        <div className="p-4 rounded-xl bg-[var(--bg-card)] border border-[var(--border)] shadow-sm col-span-2 md:col-span-1">
          <div className="text-xs text-[var(--text-muted)] font-medium flex items-center justify-between">
            <span>Occupancy Rate</span>
            <span className="font-mono text-[var(--text-muted)] font-semibold">{occupancyPercent}%</span>
          </div>
          <div className="w-full bg-slate-100 dark:bg-slate-800 rounded-full h-2.5 mt-3 overflow-hidden">
            <div
              className={`h-full rounded-full transition-all duration-500 ${
                occupancyPercent > 85 ? 'bg-rose-500' : occupancyPercent > 60 ? 'bg-amber-500' : 'bg-emerald-500'
              }`}
              style={{ width: `${occupancyPercent}%` }}
            />
          </div>
          <div className="text-[11px] text-[var(--text-muted)] mt-2">
            {occupancyPercent > 85 ? 'High strain warning' : 'Normal surge tolerance'}
          </div>
        </div>
      </div>

      {/* ER Facility Map */}
      <div className="bg-[var(--bg-card)] border border-[var(--border)] rounded-2xl overflow-hidden shadow-xl">
        <div className="p-4 border-b border-[var(--border)] flex items-center justify-between">
          <div className="flex items-center gap-2">
            <MapPin className="w-4 h-4 text-emerald-400" />
            <h4 className="font-bold text-sm text-[var(--text-main)] font-['Plus_Jakarta_Sans']">
              Facility Location â€” {hospitalInfo?.name || 'Select a facility'}
            </h4>
          </div>
          <span className="text-xs font-bold text-emerald-400 bg-emerald-500/10 border border-emerald-500/20 px-2.5 py-1 rounded-full">
            {wsConnected ? 'Live WS' : 'WS Reconnecting'}
          </span>
        </div>
        <div id="erMap" ref={mapRef} className="h-64 w-full" />
      </div>

      {/* Main Grid: Active Inbound Locks vs WS Audit Log */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Active Emergency Locks (2 cols) */}
        <div className="lg:col-span-2 space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <ShieldAlert className="w-5 h-5 text-rose-400" />
              <h3 className="font-semibold text-[var(--text-main)]">Active Inbound Bed Reservations</h3>
            </div>
            <button
              onClick={() => loadHospitalData(selectedHid)}
              className="p-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-[var(--text-muted)] hover:text-[var(--text-main)] transition-colors"
              title="Refresh locks"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>

          {bedLocks.length === 0 ? (
            <div className="p-8 rounded-2xl bg-slate-900/40 border border-dashed border-[var(--border)] text-center space-y-2">
              <CheckCircle2 className="w-8 h-8 text-emerald-400 mx-auto opacity-70" />
              <div className="text-sm font-medium text-[var(--text-muted)]">No Pending Emergency Holds</div>
              <p className="text-xs text-[var(--text-muted)] max-w-sm mx-auto">
                All currently reserved beds have arrived or expired. New locks initiated via patient triage will stream here instantly.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {bedLocks.map((lock) => (
                <div
                  key={lock.lock_id}
                  className="p-4 rounded-xl bg-slate-900/90 border border-[var(--border)]/80 shadow-md hover:border-slate-600 transition-all space-y-3"
                >
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      <span className="w-3 h-3 rounded-full bg-rose-500 animate-pulse" />
                      <span className="font-mono text-sm font-bold text-[var(--text-main)]">
                        Hold #{lock.lock_id}
                      </span>
                      <span className="px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                        {hospitals.find(h => h.hospital_id === lock.hospital_id)?.name || lock.hospital_id}
                      </span>
                      <span className="px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider bg-rose-500/20 text-rose-300 border border-rose-500/30">
                        {lock.esi_level || 'ESI-1 CRITICAL'}
                      </span>
                    </div>

                    <div className="flex items-center gap-2 text-xs font-mono text-amber-400">
                      <Clock className="w-3.5 h-3.5" />
                      <span>Expires: {new Date(lock.expires_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs bg-slate-800/40 p-2.5 rounded-lg border border-[var(--border)]">
                    <div>
                      <span className="text-[var(--text-muted)]">Patient: </span>
                      <strong className="text-[var(--text-main)]">{lock.patient_ref || lock.patient_name || 'Ravi Sharma (Emergency)'}</strong>
                    </div>
                    <div>
                      <span className="text-[var(--text-muted)]">ETA: </span>
                      <span className="text-[var(--text-main)] font-medium">{lock.eta_minutes || 14} mins</span>
                    </div>
                    <div>
                      <span className="text-[var(--text-muted)]">Dispatch: </span>
                      <span className="text-emerald-400 font-medium">108 Ambulance En Route</span>
                    </div>
                  </div>

                  <div className="flex items-center justify-end gap-2 pt-1">
                    <button
                      onClick={() => handleReleaseBed(lock.lock_id)}
                      className="px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-[var(--text-muted)] text-xs font-medium border border-[var(--border)] transition-colors"
                    >
                      Release Bed
                    </button>
                    <button
                      onClick={() => handleConfirmArrival(lock.lock_id)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-600 text-slate-950 text-xs font-bold shadow transition-colors"
                    >
                      <CheckCircle2 className="w-4 h-4" />
                      Confirm Arrival & Admit
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Live Grid Stream Log (1 col) */}
        <div className="space-y-4">
          <div className="flex items-center gap-2">
            <Activity className="w-4 h-4 text-emerald-400" />
            <h3 className="font-semibold text-[var(--text-main)]">Grid Stream Audit</h3>
          </div>

          <div className="bg-[var(--bg-card)] border border-[var(--border)] rounded-2xl p-4 h-[440px] overflow-y-auto space-y-2.5 font-mono text-xs">
            {events.length === 0 ? (
              <div className="text-[var(--text-muted)] text-center py-16">
                Listening for hospital telemetry frames on WebSocket...
              </div>
            ) : (
              events.map((ev, i) => (
                <div key={i} className="p-2.5 rounded-lg bg-slate-800/50 border border-[var(--border)]/50">
                  <div className="flex justify-between text-[11px] text-[var(--text-muted)]">
                    <span className="text-emerald-400 font-semibold">{ev.type || 'TELEMETRY'}</span>
                    <span>{new Date().toLocaleTimeString()}</span>
                  </div>
                  <div className="text-[var(--text-muted)] mt-1 break-words">
                    {ev.message || JSON.stringify(ev.data || ev)}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}


