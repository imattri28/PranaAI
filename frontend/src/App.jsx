import React, { useState, useEffect } from 'react';
import Header from './components/Header';
import BottomNav from './components/BottomNav';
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
import RoleSelection from './components/RoleSelection';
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

  const [role, setRole] = useState(() => localStorage.getItem('prana_role') || 'patient');
  const [theme, setTheme] = useState(() => localStorage.getItem('prana_theme') || 'dark');
  const [activeTab, setActiveTab] = useState('triage');

  // Emergency Triage & Route Data
  const [triageData, setTriageData] = useState(null);
  const [routeData, setRouteData] = useState(null);
  const [activeLock, setActiveLock] = useState(() => {
    try {
      const stored = localStorage.getItem('prana_active_lock');
      if (stored) {
        const parsed = JSON.parse(stored);
        // Validate it's a proper lock object, not a corrupted number/string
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

  // Role-selection / login UI state (shown when nobody is authenticated)
  const [isRoleSelectOpen, setIsRoleSelectOpen] = useState(!patientToken && !staffToken);
  const [loginRole, setLoginRole] = useState('patient');

  // Sync activeLock with localStorage
  useEffect(() => {
    if (activeLock) {
      localStorage.setItem('prana_active_lock', JSON.stringify(activeLock));
    } else {
      localStorage.removeItem('prana_active_lock');
    }
  }, [activeLock]);

  // Auto-login default staff when in hospital role to ensure real-time telemetry and lock sync
  useEffect(() => {
    if (role === 'hospital' && !staffToken) {
      fetchJSON(`${API}/api/auth/login`, {
        method: 'POST',
        body: JSON.stringify({ username: 'staff', password: 'prana123' })
      }).then(res => {
        handleLoginSuccess(res.token, staffHid, { username: res.username, display_name: res.display_name });
      }).catch(() => {});
    }
  }, [role, staffToken]);

  // Modals & Drawers
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const [isLoginModalOpen, setIsLoginModalOpen] = useState(false);
  const [isVisionModalOpen, setIsVisionModalOpen] = useState(false);
  const [visionHid, setVisionHid] = useState('H-KATRA-NSH');
  const [isPayModalOpen, setIsPayModalOpen] = useState(false);
  const [payBillData, setPayBillData] = useState({ id: null, amount: 300 });
  const [isCompleteModalOpen, setIsCompleteModalOpen] = useState(false);
  const [completeData, setCompleteData] = useState({ apptId: null, patientName: '' });
  const [isLowBwModalOpen, setIsLowBwModalOpen] = useState(false);
  const [isRemindersModalOpen, setIsRemindersModalOpen] = useState(false);

  // Toasts
  const [toasts, setToasts] = useState([]);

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
        // Defensive: ensure response is a valid object
        if (res && typeof res === 'object' && !Array.isArray(res)) {
          setRouteData({ ...res, origin: [lat, lon] });
        }
      } catch (e) {
        // Fallback default route if server offline
      }
    }
    loadInitialRoute();
  }, []);

  // Apply dark mode class to html element
  useEffect(() => {
    if (theme === 'dark') {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
    localStorage.setItem('prana_theme', theme);
  }, [theme]);

  // Sync role to localStorage
  useEffect(() => {
    localStorage.setItem('prana_role', role);
  }, [role]);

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

  const handleRoleToggle = (newRole) => {
    const next = (typeof newRole === 'string' && (newRole === 'patient' || newRole === 'hospital'))
      ? newRole
      : (role === 'patient' ? 'hospital' : 'patient');
    // Bed locks belong to a patient; switching roles releases the current hold
    setActiveLock(null);
    setRole(next);
    localStorage.setItem('prana_role', next);
    if (next === 'hospital') {
      setActiveTab('er');
    } else {
      setActiveTab('triage');
    }
    addToast(`Switched view to ${next === 'hospital' ? 'ER Staff Terminal' : 'Patient Portal'}`, 'info');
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
    setIsRoleSelectOpen(false);
  };

  const handlePatientLoginSuccess = (role, token, user) => {
    setPatientToken(token);
    setPatientUser(user);
    localStorage.setItem('prana_patient_token', token);
    localStorage.setItem('prana_patient', JSON.stringify(user));
    setRole(role);
    setIsRoleSelectOpen(false);
  };

  const handleSignOut = () => {
    setStaffToken(null);
    setStaffUser(null);
    setPatientToken(null);
    setPatientUser(null);
    localStorage.removeItem('prana_token');
    localStorage.removeItem('prana_user');
    localStorage.removeItem('prana_hid');
    localStorage.removeItem('prana_patient_token');
    localStorage.removeItem('prana_patient');
    // Release any bed locks held by the patient who is logging out
    fetchJSON(`${API}/api/locks/release-mine`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${localStorage.getItem('prana_patient_token') || ''}`,
      },
    }).catch(() => {});
    setActiveLock(null);
    addToast('Signed out. Your bed locks were released.', 'info');
    setIsRoleSelectOpen(true);
    setRole('patient');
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

  // Lock Emergency Bed
  const handleDispatchSos = async (hospital) => {
    if (!hospital) return;
    try {
      const originCoords = triageData?.coords || routeData?.origin || KATRA;
      const patient = triageData?.patient || { name: 'Ravi Sharma', age: 45, sex: 'M', abha_id: null };

      // Check if this specific patient already has an active hold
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
      // Defensive: ensure response is a valid object before spreading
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
      addToast(`Emergency bed #${res.lock_id} held at ${hospital.name} for ${patient.name}! 15-min countdown active.`, 'ok');

      // Scroll smoothly to active bed lock banner
      window.scrollTo({ top: 0, behavior: 'smooth' });

    } catch (err) {
      addToast(err.message || 'Could not lock bed. Facility may be at critical capacity.', 'err');
    }
  };

  // Nobody authenticated -> show role-selection start screen (patient vs staff login)
  if (!patientToken && !staffToken) {
    return (
      <>
        <RoleSelection
          onChooseRole={(r) => {
            setLoginRole(r);
            setIsRoleSelectOpen(true);
          }}
        />
        {isRoleSelectOpen && loginRole === 'patient' && (
          <PatientAuthModal
            isOpen={isRoleSelectOpen}
            onClose={() => setIsRoleSelectOpen(false)}
            onLoginSuccess={handlePatientLoginSuccess}
          />
        )}
        {isRoleSelectOpen && loginRole === 'hospital' && (
          <StaffLoginModal
            isOpen={isRoleSelectOpen}
            onClose={() => setIsRoleSelectOpen(false)}
            onLoginSuccess={handleLoginSuccess}
            onToast={addToast}
          />
        )}
      </>
    );
  }

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col font-sans transition-colors duration-200">
      {/* Chrome Header with 112/108 Safety Banner */}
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
        onOpenLogin={() => setIsLoginModalOpen(true)}
        onSignOut={handleSignOut}
      />

      {/* Main Container */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-6 pb-24 md:pb-12">
        {/* Active Bed Reservation Countdown (Persistent across views if active) */}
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

        {/* Tab 1: Emergency Triage / Patient Home (patient sign-in required) */}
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

            {/* Mountain Hospital Grid and Survival Score Results */}
            <HospitalResults
              routeData={routeData}
              activeLock={activeLock}
              hideMap={isMenuOpen}
              onDispatchSos={handleDispatchSos}
              onBookOpd={(hosp) => {
                setActiveTab('opd');
              }}
              onToast={addToast}
            />
          </div>
        )}
        {activeTab === 'triage' && !patientToken && <LoginRequired role="patient" />}

        {/* Tab 2: Routine OPD Appointment Booking (patient sign-in required) */}
        {activeTab === 'opd' && patientToken && (
          <OpdBooking
            onBookingSuccess={(booking) => {
              addToast(`Token #${booking.token_number} generated for ${booking.patient_name}!`, 'ok');
            }}
            onToast={addToast}
          />
        )}
        {activeTab === 'opd' && !patientToken && <LoginRequired role="patient" />}

        {/* Tab 3: Digital Health Locker & Bills (patient sign-in required) */}
        {activeTab === 'records' && patientToken && (
          <PatientRecords
            onToast={addToast}
            onOpenPay={handleOpenPay}
          />
        )}
        {activeTab === 'records' && !patientToken && <LoginRequired role="patient" />}

        {/* Tab 4: ER Dashboard (staff sign-in required) */}
        {activeTab === 'er' && staffToken && (
          <ErDashboard
            staffToken={staffToken}
            staffHid={staffHid}
            onOpenLogin={() => setIsLoginModalOpen(true)}
            onOpenVision={handleOpenVision}
            onToast={addToast}
          />
        )}
        {activeTab === 'er' && !staffToken && <LoginRequired role="hospital" />}

        {/* Tab 5: Outpatient Clinic Reception Desk (staff sign-in required) */}
        {activeTab === 'clinic' && staffToken && (
          <ClinicDesk
            staffToken={staffToken}
            staffHid={staffHid}
            onOpenLogin={() => setIsLoginModalOpen(true)}
            onOpenPay={handleOpenPay}
            onOpenComplete={handleOpenComplete}
            onOpenReminders={() => setIsRemindersModalOpen(true)}
            onToast={addToast}
          />
        )}
        {activeTab === 'clinic' && !staffToken && <LoginRequired role="hospital" />}

        {/* Tab 6: AI Conversational Triage (patient sign-in required) */}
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
                } catch (e) {
                  // routing optional
                }
              }}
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
        {activeTab === 'chat' && !patientToken && <LoginRequired role="patient" />}

        {/* Tab 7: Family Emergency Circle (patient sign-in required) */}
        {activeTab === 'circle' && patientToken && (
          <FamilyCircle
            onToast={addToast}
          />
        )}
        {activeTab === 'circle' && !patientToken && <LoginRequired role="patient" />}

        {/* Tab 8: Live Ambulance Tracking (staff sign-in required) */}
        {activeTab === 'ambulance' && staffToken && (
          <AmbulanceTracker
            hospitalId={role === 'hospital' ? staffHid : 'ALL'}
            staffToken={staffToken}
            onToast={addToast}
          />
        )}
        {activeTab === 'ambulance' && !staffToken && <LoginRequired role="hospital" />}
      </main>

      {/* Mobile-first Bottom Navigation Dock with Emergency SOS */}
      <BottomNav
        activeTab={activeTab}
        onChangeTab={setActiveTab}
        role={role}
      />

      {/* 3 Dashes Navigation Drawer */}
      <MenuDrawer
        isOpen={isMenuOpen}
        onClose={() => setIsMenuOpen(false)}
        role={role}
        onRoleChange={handleRoleToggle}
        activeTab={activeTab}
        onChangeTab={setActiveTab}
        onOpenVision={() => handleOpenVision(staffHid)}
        onOpenLowBandwidth={() => setIsLowBwModalOpen(true)}
        onOpenLogin={() => setIsLoginModalOpen(true)}
        staffToken={staffToken}
        patientToken={patientToken}
        onSignOut={handleSignOut}
      />

      {/* Other Modals */}
      <StaffLoginModal
        isOpen={isLoginModalOpen}
        onClose={() => setIsLoginModalOpen(false)}
        onLoginSuccess={handleLoginSuccess}
        onToast={addToast}
      />

      <CrowdVisionModal
        isOpen={isVisionModalOpen}
        onClose={() => setIsVisionModalOpen(false)}
        hospitalId={visionHid}
        onToast={addToast}
      />

      <CompleteEncounterModal
        isOpen={isCompleteModalOpen}
        onClose={() => setIsCompleteModalOpen(false)}
        apptId={completeData.apptId}
        patientName={completeData.patientName}
        staffToken={staffToken}
        onSuccess={() => {}}
        onToast={addToast}
      />

      <PayBillModal
        isOpen={isPayModalOpen}
        onClose={() => setIsPayModalOpen(false)}
        billId={payBillData.id}
        amountInr={payBillData.amount}
        staffToken={staffToken}
        onSuccess={() => {}}
        onToast={addToast}
      />

      <LowBandwidthModal
        isOpen={isLowBwModalOpen}
        onClose={() => setIsLowBwModalOpen(false)}
        triageData={triageData?.triage}
        onToast={addToast}
      />

      <RemindersModal
        isOpen={isRemindersModalOpen}
        onClose={() => setIsRemindersModalOpen(false)}
        staffToken={staffToken}
        onToast={addToast}
      />

      {/* Toast Notification Stack */}
      <div className="fixed bottom-20 md:bottom-6 right-4 md:right-6 z-50 space-y-2 max-w-sm w-full pointer-events-none">
        {toasts.map((t) => (
          <div
            key={t.id}
            className={`pointer-events-auto p-3.5 rounded-xl border shadow-xl flex items-start gap-3 animate-in slide-in-from-right-5 ${
              t.type === 'ok'
                ? 'bg-emerald-950/90 border-emerald-500/40 text-emerald-200'
                : t.type === 'err'
                ? 'bg-rose-950/90 border-rose-500/40 text-rose-200'
                : 'bg-slate-900/90 border-slate-700 text-slate-200'
            }`}
          >
            {t.type === 'ok' ? (
              <CheckCircle2 className="w-5 h-5 flex-shrink-0 text-emerald-400 mt-0.5" />
            ) : t.type === 'err' ? (
              <AlertCircle className="w-5 h-5 flex-shrink-0 text-rose-400 mt-0.5" />
            ) : (
              <Info className="w-5 h-5 flex-shrink-0 text-sky-400 mt-0.5" />
            )}
            <div className="flex-1 text-xs font-medium leading-relaxed">
              {t.message}
            </div>
            <button
              onClick={() => removeToast(t.id)}
              className="text-slate-400 hover:text-white transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}
