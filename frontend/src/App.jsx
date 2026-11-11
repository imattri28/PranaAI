import React, { useState, useEffect } from 'react';
import Header from './components/Header';
import BottomNav from './components/BottomNav';
import LandingPage from './components/LandingPage';
import RoleSelection from './components/RoleSelection';
import TriageWizard from './components/TriageWizard';
import HospitalResults from './components/HospitalResults';
import ActiveBedLock from './components/ActiveBedLock';
import OpdBooking from './components/OpdBooking';
import PatientRecords from './components/PatientRecords';
import ErDashboard from './components/ErDashboard';
import ClinicDesk from './components/ClinicDesk';
import StaffLoginModal from './components/StaffLoginModal';
import CrowdVisionModal from './components/CrowdVisionModal';
import CompleteEncounterModal from './components/CompleteEncounterModal';
import PayBillModal from './components/PayBillModal';
import LowBandwidthModal from './components/LowBandwidthModal';
import RemindersModal from './components/RemindersModal';
import MenuDrawer from './components/MenuDrawer';
import TriageChat from './components/TriageChat';
import FamilyCircle from './components/FamilyCircle';
import AmbulanceTracker from './components/AmbulanceTracker';
import PatientAuthModal from './components/PatientAuthModal';
import LoginRequired from './components/LoginRequired';
import { CheckCircle2, AlertCircle, Info, X } from 'lucide-react';
import { API, KATRA, fetchJSON, getUserPos } from './api';

export default function App() {
  // Clear corrupted localStorage values on startup
  (() => {
    try {
      const lock = localStorage.getItem('prana_active_lock');
      if (lock) {
        const parsed = JSON.parse(lock);
        if (!parsed || typeof parsed !== 'object' || parsed === null || !parsed.expires_at) {
          localStorage.removeItem('prana_active_lock');
        }
      }
    } catch {
      localStorage.removeItem('prana_active_lock');
    }
  })();

  const params = new URLSearchParams(window.location.search);
  const requestedView = params.get('view');
  const requestedRole = params.get('role');
  const initialRole = requestedRole === 'hospital' ? 'hospital' : (localStorage.getItem('prana_role') || 'patient');

  const [view, setView] = useState(requestedView === 'app' ? 'app' : requestedView === 'signin' ? 'signin' : 'landing');
  const [role, setRole] = useState(initialRole);
  const [theme, setTheme] = useState(() => localStorage.getItem('prana_theme') || (window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'));
  const [activeTab, setActiveTab] = useState(initialRole === 'hospital' ? 'er' : 'triage');

  // Emergency Triage & Route Data
  const [triageData, setTriageData] = useState(null);
  const [routeData, setRouteData] = useState(null);
  const [activeLock, setActiveLock] = useState(() => {
    try {
      const stored = localStorage.getItem('prana_active_lock');
      if (stored) {
        const parsed = JSON.parse(stored);
        if (parsed && typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed) && typeof parsed !== 'number' && parsed.expires_at) {
          if (new Date(parsed.expires_at).getTime() > Date.now()) {
            return parsed;
          }
        }
      }
    } catch {}
    return null;
  });

  // Staff Authentication State
  const [staffToken, setStaffToken] = useState(() => localStorage.getItem('prana_token') || null);
  const [staffHid, setStaffHid] = useState(() => localStorage.getItem('prana_hid') || 'H-KATRA-NSH');
  const [staffUser, setStaffUser] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem('prana_user')) || null;
    } catch {
      return null;
    }
  });

  // Patient Authentication State (email + password)
  const [patientToken, setPatientToken] = useState(() => localStorage.getItem('prana_patient_token') || null);
  const [patientUser, setPatientUser] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem('prana_patient')) || null;
    } catch {
      return null;
    }
  });

  const [isPatientAuthOpen, setIsPatientAuthOpen] = useState(false);
  const [isStaffLoginOpen, setIsStaffLoginOpen] = useState(false);

  // Sync activeLock with localStorage
  useEffect(() => {
    if (activeLock) {
      localStorage.setItem('prana_active_lock', JSON.stringify(activeLock));
    } else {
      localStorage.removeItem('prana_active_lock');
    }
  }, [activeLock]);

  // Load initial mountain corridor route on mount so map & hospitals are immediately visible
  useEffect(() => {
    async function loadInitialRoute() {
      try {
        const [lat, lon] = await getUserPos();
        const res = await fetchJSON(`${API}/api/route`, {
          method: 'POST',
          body: JSON.stringify({
            lat,
            lon,
            mode: 'RED',
            esi_level: 2,
            required_infrastructure: ['ICU'],
            max_results: 4
          })
        });
        if (res && typeof res === 'object' && !Array.isArray(res)) {
          setRouteData({ ...res, origin: [lat, lon] });
        }
      } catch (e) {
        // Fallback default route if server offline
      }
    }
    loadInitialRoute();
  }, []);

  // Hydrate patient profile from session (ponytail: one fetch, keeps UI in sync with DB)
  useEffect(() => {
    if (!patientToken) return;
    fetchJSON(`${API}/api/patient/me`, { headers: { Authorization: `Bearer ${patientToken}` } })
      .then((me) => {
        const profile = { patient_id: me.patient_id, email: me.email, name: me.name, phone: me.phone, age: me.age, gender: me.gender };
        setPatientUser(profile);
        localStorage.setItem('prana_patient', JSON.stringify(profile));
      })
      .catch(() => {});
  }, [patientToken]);

  // Apply theme
  useEffect(() => {
    if (theme === 'dark') {
      document.documentElement.classList.add('dark');
      document.documentElement.setAttribute('data-theme', 'dark');
    } else {
      document.documentElement.classList.remove('dark');
      document.documentElement.setAttribute('data-theme', 'light');
    }
    localStorage.setItem('prana_theme', theme);
  }, [theme]);

  useEffect(() => {
    localStorage.setItem('prana_role', role);
  }, [role]);

  // Modals & Drawers
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const [isVisionModalOpen, setIsVisionModalOpen] = useState(false);
  const [visionHid, setVisionHid] = useState('H-KATRA-NSH');
  const [isPayModalOpen, setIsPayModalOpen] = useState(false);
  const [payBillData, setPayBillData] = useState({ id: null, amount: 300 });
  const [isCompleteModalOpen, setIsCompleteModalOpen] = useState(false);
  const [completeData, setCompleteData] = useState({ apptId: null, patientName: '' });
  const [isLowBwModalOpen, setIsLowBwModalOpen] = useState(false);
  const [isRemindersModalOpen, setIsRemindersModalOpen] = useState(false);
  const [toasts, setToasts] = useState([]);

  const addToast = (message, type = 'info') => {
    if (!message) return;
    const id = Date.now() + Math.random().toString(36).substring(2, 6);
    setToasts(prev => [...prev, { id, message, type }]);
    setTimeout(() => {
      setToasts(prev => prev.filter(t => t.id !== id));
    }, 4500);
  };

  const removeToast = (id) => {
    setToasts(prev => prev.filter(t => t.id !== id));
  };

  const navigateApp = (nextRole = role, nextTab = null) => {
    setView('app');
    setRole(nextRole);
    const tab = nextTab || (nextRole === 'hospital' ? 'er' : 'triage');
    setActiveTab(tab);
    const url = new URL(window.location.href);
    url.searchParams.set('view', 'app');
    url.searchParams.set('role', nextRole);
    window.history.replaceState({}, '', url);
  };

  const handleRoleToggle = (newRole) => {
    const next = (typeof newRole === 'string' && (newRole === 'patient' || newRole === 'hospital'))
      ? newRole
      : (role === 'patient' ? 'hospital' : 'patient');
    setActiveLock(null);
    navigateApp(next);
    addToast(`Switched view to ${next === 'hospital' ? 'ER Staff workspace' : 'Patient workspace'}`, 'info');
  };

  const handleThemeToggle = () => {
    setTheme(prev => (prev === 'dark' ? 'light' : 'dark'));
  };

  const handleLoginSuccess = (token, hid, user) => {
    setStaffToken(token);
    setStaffHid(hid);
    setStaffUser(user);
    localStorage.setItem('prana_token', token);
    localStorage.setItem('prana_hid', hid);
    localStorage.setItem('prana_user', JSON.stringify(user));
    setIsStaffLoginOpen(false);
    navigateApp('hospital', 'er');
    addToast(`Signed in as ${user?.display_name || user?.username || 'staff'}.`, 'ok');
  };

  const handlePatientLoginSuccess = (nextRole, token, user) => {
    setPatientToken(token);
    const profile = { patient_id: user?.patient_id, email: user?.email, name: user?.name, phone: user?.phone, age: user?.age, gender: user?.gender };
    setPatientUser(profile);
    localStorage.setItem('prana_patient_token', token);
    localStorage.setItem('prana_patient', JSON.stringify(profile));
    setIsPatientAuthOpen(false);
    navigateApp('patient', 'triage');
    addToast(`Signed in as ${profile.name || profile.email || 'patient'}.`, 'ok');
  };

  const handleSignOut = () => {
    const patientTok = localStorage.getItem('prana_patient_token') || '';
    setStaffToken(null);
    setStaffUser(null);
    setPatientToken(null);
    setPatientUser(null);
    localStorage.removeItem('prana_token');
    localStorage.removeItem('prana_user');
    localStorage.removeItem('prana_hid');
    localStorage.removeItem('prana_patient_token');
    localStorage.removeItem('prana_patient');
    if (patientTok) {
      fetchJSON(`${API}/api/locks/release-mine`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${patientTok}` },
      }).catch(() => {});
    }
    setActiveLock(null);
    addToast('Signed out. Any active patient bed holds were released.', 'info');
    setView('landing');
    const url = new URL(window.location.href);
    url.searchParams.delete('view');
    url.searchParams.delete('role');
    window.history.replaceState({}, '', url);
  };

  const handleOpenPay = (billId, amountInr) => {
    setPayBillData({ id: billId, amount: amountInr });
    setIsPayModalOpen(true);
  };

  const handleOpenComplete = (apptId, patientName) => {
    setCompleteData({ apptId, patientName });
    setIsCompleteModalOpen(true);
  };

  const handleOpenVision = (hid) => {
    setVisionHid(hid || staffHid || 'H-KATRA-NSH');
    setIsVisionModalOpen(true);
  };

  const handleDispatchSos = async (hospital) => {
    if (!hospital) return;
    try {
      const originCoords = triageData?.coords || routeData?.origin || KATRA;
      const patient = triageData?.patient || { name: 'Demo Patient', age: 45, sex: 'M', abha_id: null };
      if (activeLock && activeLock.patient_name === patient.name) {
        addToast(`Bed is already held at ${activeLock.hospital_name} for ${patient.name}. Release it first to change hospitals.`, 'err');
        return;
      }
      const triage = triageData?.triage || {
        esi_level: 2,
        category: 'CRITICAL_SURGE',
        matched_symptoms: ['Acute emergency distress'],
        required_infrastructure: ['ICU']
      };
      const payload = {
        hospital_id: hospital.hospital_id,
        patient: {
          name: patientUser?.name || patient.name || 'Demo Patient',
          age: patientUser?.age ?? patient.age,
          sex: patient.sex,
          abha_id: patient.abha_id,
          email: patientUser?.email || patient.email,
        },
        triage: {
          esi_level: triage.esi_level,
          category: triage.category || 'EMERGENT',
          matched_symptoms: triage.matched_symptoms || ['Emergency condition'],
          required_infrastructure: triage.required_infrastructure || ['ICU']
        },
        origin: { lat: originCoords[0], lon: originCoords[1] },
        eta_min: Math.round(hospital.travel_time_min || 15),
        patient_email: patientUser?.email || undefined,
      };
      const res = await fetchJSON(`${API}/api/sos/dispatch`, {
        method: 'POST',
        body: JSON.stringify(payload)
      });
      if (!res || typeof res !== 'object' || Array.isArray(res) || typeof res === 'number') {
        throw new Error('Invalid server response for bed lock');
      }
      const lockObj = {
        ...res,
        hospital_name: hospital.name,
        patient_name: patient.name,
        patient_age: patient.age,
        expires_at: res.expires_at || new Date(Date.now() + 15 * 60 * 1000).toISOString(),
        travel_time_min: hospital.travel_time_min
      };
      setActiveLock(lockObj);
      addToast(`Emergency bed #${res.lock_id} held at ${hospital.name} for ${patient.name}. 15-minute hold active.`, 'ok');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err) {
      addToast(err.message || 'Could not lock bed. Facility may be at critical capacity.', 'err');
    }
  };

  if (view === 'signin') {
    return (
      <>
        <RoleSelection
          onChooseRole={(r) => {
            setRole(r);
            if (r === 'hospital') setIsStaffLoginOpen(true);
            else setIsPatientAuthOpen(true);
          }}
          theme={theme}
          onToggleTheme={handleThemeToggle}
        />
        <PatientAuthModal
          isOpen={isPatientAuthOpen}
          onClose={() => setIsPatientAuthOpen(false)}
          onLoginSuccess={handlePatientLoginSuccess}
        />
        <StaffLoginModal
          isOpen={isStaffLoginOpen}
          onClose={() => setIsStaffLoginOpen(false)}
          onLoginSuccess={handleLoginSuccess}
          onToast={addToast}
        />
      </>
    );
  }

  if (view === 'landing') {
    return (
      <>
        <LandingPage
          onPatientSignIn={() => setIsPatientAuthOpen(true)}
          onStaffSignIn={() => setIsStaffLoginOpen(true)}
          onExplore={() => navigateApp('patient', 'triage')}
          theme={theme}
          onToggleTheme={handleThemeToggle}
        />
        <PatientAuthModal
          isOpen={isPatientAuthOpen}
          onClose={() => setIsPatientAuthOpen(false)}
          onLoginSuccess={handlePatientLoginSuccess}
        />
        <StaffLoginModal
          isOpen={isStaffLoginOpen}
          onClose={() => setIsStaffLoginOpen(false)}
          onLoginSuccess={handleLoginSuccess}
          onToast={addToast}
        />
      </>
    );
  }

  return (
    <div className="min-h-screen bg-[var(--bg-page)] text-[var(--text-main)] flex flex-col font-sans transition-colors duration-200">
      <Header
        role={role}
        onToggleRole={handleRoleToggle}
        theme={theme}
        onToggleTheme={handleThemeToggle}
        activeTab={activeTab}
        onChangeTab={setActiveTab}
        onOpenVision={() => handleOpenVision(staffHid)}
        onOpenLowBandwidth={() => setIsLowBwModalOpen(true)}
        onOpenMenu={() => setIsMenuOpen(true)}
        staffToken={staffToken}
        patientToken={patientToken}
        onOpenLogin={() => {
          if (role === 'hospital') setIsStaffLoginOpen(true);
          else setIsPatientAuthOpen(true);
        }}
        onSignOut={handleSignOut}
        onGoHome={() => {
          setView('landing');
          const url = new URL(window.location.href);
          url.searchParams.delete('view');
          url.searchParams.delete('role');
          window.history.replaceState({}, '', url);
        }}
      />

      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-6 pb-28 md:pb-12">
        {activeLock && (
          <div className="mb-6">
            <ActiveBedLock
              lock={activeLock}
              onExpired={() => {
                setActiveLock(null);
                addToast('Emergency bed lock has expired.', 'err');
              }}
              onRelease={() => {
                setActiveLock(null);
                addToast('Emergency bed lock released.', 'info');
              }}
            />
          </div>
        )}

        {activeTab === 'triage' && patientToken && (
          <div className="space-y-8">
            <TriageWizard
              onTriageComplete={(result) => {
                setTriageData(result);
                if (result.route) {
                  setRouteData({ ...result.route, origin: result.coords });
                }
              }}
              onOpenLowBandwidth={() => setIsLowBwModalOpen(true)}
              onToast={addToast}
            />
            <HospitalResults
              routeData={routeData}
              activeLock={activeLock}
              hideMap={isMenuOpen}
              onDispatchSos={handleDispatchSos}
              onBookOpd={() => setActiveTab('opd')}
              onToast={addToast}
            />
          </div>
        )}
        {activeTab === 'triage' && !patientToken && role === 'patient' && (
          <LoginRequired role="patient" onSignIn={() => setIsPatientAuthOpen(true)} />
        )}
        {activeTab === 'triage' && role === 'hospital' && staffToken && (
          <TriageWizard
            onTriageComplete={(result) => {
              setTriageData(result);
              if (result.route) setRouteData({ ...result.route, origin: result.coords });
            }}
            onOpenLowBandwidth={() => setIsLowBwModalOpen(true)}
            onToast={addToast}
          />
        )}
        {activeTab === 'triage' && role === 'hospital' && !staffToken && (
          <LoginRequired role="hospital" onSignIn={() => setIsStaffLoginOpen(true)} />
        )}

        {activeTab === 'opd' && patientToken && (
          <OpdBooking onBookingSuccess={(booking) => addToast(`Token #${booking.token_number} generated for ${booking.patient_name}.`, 'ok')} onToast={addToast} />
        )}
        {activeTab === 'opd' && !patientToken && <LoginRequired role="patient" onSignIn={() => setIsPatientAuthOpen(true)} />}

        {activeTab === 'records' && patientToken && (
          <PatientRecords onToast={addToast} onOpenPay={handleOpenPay} />
        )}
        {activeTab === 'records' && !patientToken && role === 'patient' && (
          <LoginRequired role="patient" onSignIn={() => setIsPatientAuthOpen(true)} />
        )}
        {activeTab === 'records' && role === 'hospital' && staffToken && (
          <PatientRecords onToast={addToast} onOpenPay={handleOpenPay} />
        )}
        {activeTab === 'records' && role === 'hospital' && !staffToken && (
          <LoginRequired role="hospital" onSignIn={() => setIsStaffLoginOpen(true)} />
        )}

        {activeTab === 'er' && staffToken && (
          <ErDashboard staffToken={staffToken} staffHid={staffHid} onOpenLogin={() => setIsStaffLoginOpen(true)} onOpenVision={handleOpenVision} onToast={addToast} />
        )}
        {activeTab === 'er' && !staffToken && <LoginRequired role="hospital" onSignIn={() => setIsStaffLoginOpen(true)} />}

        {activeTab === 'clinic' && staffToken && (
          <ClinicDesk staffToken={staffToken} staffHid={staffHid} onOpenLogin={() => setIsStaffLoginOpen(true)} onOpenPay={handleOpenPay} onOpenComplete={handleOpenComplete} onOpenReminders={() => setIsRemindersModalOpen(true)} onToast={addToast} />
        )}
        {activeTab === 'clinic' && !staffToken && <LoginRequired role="hospital" onSignIn={() => setIsStaffLoginOpen(true)} />}

        {activeTab === 'chat' && patientToken && (
          <div className="space-y-6">
            <TriageChat
              onTriageComplete={async (triageResult) => {
                setTriageData({ triage: triageResult });
                try {
                  const [lat, lon] = await getUserPos();
                  const res = await fetchJSON(`${API}/api/route`, {
                    method: 'POST',
                    body: JSON.stringify({
                      lat, lon,
                      mode: triageResult.mode || 'RED',
                      esi_level: triageResult.esi_level || 2,
                      required_infrastructure: triageResult.required_infrastructure || [],
                      max_results: 4
                    })
                  });
                  setRouteData({ ...res, origin: [lat, lon] });
                  addToast(`Triage complete: ESI ${triageResult.esi_level} — ${res.recommendations?.length || 0} hospitals mapped.`, 'ok');
                } catch (e) {}
              }}
              onToast={addToast}
            />
            <HospitalResults routeData={routeData} activeLock={activeLock} hideMap={isMenuOpen} onDispatchSos={handleDispatchSos} onBookOpd={() => setActiveTab('opd')} onToast={addToast} />
          </div>
        )}
        {activeTab === 'chat' && !patientToken && <LoginRequired role="patient" onSignIn={() => setIsPatientAuthOpen(true)} />}

        {activeTab === 'circle' && patientToken && <FamilyCircle onToast={addToast} />}
        {activeTab === 'circle' && !patientToken && <LoginRequired role="patient" onSignIn={() => setIsPatientAuthOpen(true)} />}

        {activeTab === 'ambulance' && staffToken && (
          <AmbulanceTracker hospitalId={role === 'hospital' ? staffHid : 'ALL'} staffToken={staffToken} onToast={addToast} />
        )}
        {activeTab === 'ambulance' && !staffToken && <LoginRequired role="hospital" onSignIn={() => setIsStaffLoginOpen(true)} />}
      </main>

      <BottomNav activeTab={activeTab} onChangeTab={setActiveTab} role={role} />

      <MenuDrawer
        isOpen={isMenuOpen}
        onClose={() => setIsMenuOpen(false)}
        role={role}
        onRoleChange={handleRoleToggle}
        activeTab={activeTab}
        onChangeTab={setActiveTab}
        onOpenVision={() => handleOpenVision(staffHid)}
        onOpenLowBandwidth={() => setIsLowBwModalOpen(true)}
        onOpenLogin={() => role === 'hospital' ? setIsStaffLoginOpen(true) : setIsPatientAuthOpen(true)}
        staffToken={staffToken}
        patientToken={patientToken}
        onSignOut={handleSignOut}
        onGoHome={() => {
          setIsMenuOpen(false);
          setView('landing');
          const url = new URL(window.location.href);
          url.searchParams.delete('view');
          url.searchParams.delete('role');
          window.history.replaceState({}, '', url);
        }}
      />

      <PatientAuthModal isOpen={isPatientAuthOpen} onClose={() => setIsPatientAuthOpen(false)} onLoginSuccess={handlePatientLoginSuccess} />
      <StaffLoginModal isOpen={isStaffLoginOpen} onClose={() => setIsStaffLoginOpen(false)} onLoginSuccess={handleLoginSuccess} onToast={addToast} />
      <CrowdVisionModal isOpen={isVisionModalOpen} onClose={() => setIsVisionModalOpen(false)} hospitalId={visionHid} onToast={addToast} />
      <CompleteEncounterModal isOpen={isCompleteModalOpen} onClose={() => setIsCompleteModalOpen(false)} apptId={completeData.apptId} patientName={completeData.patientName} staffToken={staffToken} onSuccess={() => {}} onToast={addToast} />
      <PayBillModal isOpen={isPayModalOpen} onClose={() => setIsPayModalOpen(false)} billId={payBillData.id} amountInr={payBillData.amount} staffToken={staffToken} onSuccess={() => {}} onToast={addToast} />
      <LowBandwidthModal isOpen={isLowBwModalOpen} onClose={() => setIsLowBwModalOpen(false)} triageData={triageData?.triage} onToast={addToast} />
      <RemindersModal isOpen={isRemindersModalOpen} onClose={() => setIsRemindersModalOpen(false)} staffToken={staffToken} onToast={addToast} />

      <div className="fixed bottom-24 md:bottom-6 right-4 md:right-6 z-50 space-y-2 max-w-sm w-full pointer-events-none">
        {toasts.map((t) => (
          <div
            key={t.id}
            className={`pointer-events-auto p-3.5 rounded-xl border shadow-lg flex items-start gap-3 ${
              t.type === 'ok'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-900 dark:bg-emerald-950/90 dark:border-emerald-700/50 dark:text-emerald-100'
                : t.type === 'err'
                ? 'bg-rose-50 border-rose-200 text-rose-900 dark:bg-rose-950/90 dark:border-rose-700/50 dark:text-rose-100'
                : 'bg-white border-slate-200 text-slate-800 dark:bg-slate-900/95 dark:border-slate-700 dark:text-slate-100'
            }`}
          >
            {t.type === 'ok' ? <CheckCircle2 className="w-5 h-5 flex-shrink-0 text-emerald-600 dark:text-emerald-400 mt-0.5" /> : t.type === 'err' ? <AlertCircle className="w-5 h-5 flex-shrink-0 text-rose-600 dark:text-rose-400 mt-0.5" /> : <Info className="w-5 h-5 flex-shrink-0 text-teal-600 dark:text-teal-400 mt-0.5" />}
            <div className="flex-1 text-xs font-medium leading-relaxed">{t.message}</div>
            <button onClick={() => removeToast(t.id)} className="text-slate-400 hover:text-slate-700 dark:hover:text-white transition-colors" aria-label="Dismiss notification">
              <X className="w-4 h-4" />
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}
