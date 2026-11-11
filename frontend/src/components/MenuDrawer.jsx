import React from 'react';
import {
  X, Activity, Stethoscope, FileText, Calendar, Radio,
  Camera, ShieldAlert, User, ChevronRight, BedDouble,
  MessageSquare, Users, Ambulance
} from 'lucide-react';

export default function MenuDrawer({
  isOpen,
  onClose,
  role,
  onRoleChange,
  activeTab,
  onChangeTab,
  onOpenVision,
  onOpenLowBandwidth,
  onOpenLogin,
  staffToken,
  patientToken,
  onSignOut
}) {
  if (!isOpen) return null;

  const handleNav = (tab, targetRole = 'patient') => {
    onRoleChange(targetRole);
    onChangeTab(tab);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-start sm:items-center justify-end p-0 sm:p-4 bg-slate-950/80 backdrop-blur-sm animate-in fade-in">
      <div
        className="w-full sm:max-w-md h-full sm:h-auto sm:max-h-[90vh] bg-slate-900 border-l sm:border border-slate-800 sm:rounded-2xl shadow-2xl p-6 text-slate-100 flex flex-col justify-between overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div>
          {/* Header */}
          <div className="flex items-center justify-between pb-4 border-b border-slate-800 mb-5">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-lg bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 flex items-center justify-center">
                <Activity className="w-4 h-4" />
              </div>
              <div>
                <h3 className="font-bold text-base text-slate-100">Prana AI Navigation</h3>
                <p className="text-[11px] text-slate-400">Mountain Healthcare Grid System</p>
              </div>
            </div>
            <button
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Role Switcher Section */}
          <div className="mb-6 p-3.5 rounded-xl bg-slate-800/60 border border-slate-700/60">
            <div className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider mb-2.5">
              Select Workspace Mode
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  onRoleChange('patient');
                  onChangeTab('triage');
                  onClose();
                }}
                className={`py-2 px-3 rounded-lg text-xs font-bold transition-all flex items-center justify-center gap-1.5 ${
                  role === 'patient'
                    ? 'bg-emerald-500 text-slate-950 shadow-md'
                    : 'bg-slate-800 text-slate-300 hover:bg-slate-700 border border-slate-700'
                }`}
              >
                <User className="w-3.5 h-3.5" />
                <span>Patient Portal</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  onRoleChange('hospital');
                  onChangeTab('er');
                  onClose();
                }}
                className={`py-2 px-3 rounded-lg text-xs font-bold transition-all flex items-center justify-center gap-1.5 ${
                  role === 'hospital'
                    ? 'bg-rose-500 text-white shadow-md'
                    : 'bg-slate-800 text-slate-300 hover:bg-slate-700 border border-slate-700'
                }`}
              >
                <ShieldAlert className="w-3.5 h-3.5" />
                <span>ER & Clinic Staff</span>
              </button>
            </div>
          </div>

          {/* Navigation Links */}
          <div className="space-y-1.5">
            <div className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider px-2 mb-1.5">
              Patient Services
            </div>

            <button
              onClick={() => handleNav('triage', 'patient')}
              className={`w-full p-3 rounded-xl text-left flex items-center justify-between transition-colors ${
                activeTab === 'triage' && role === 'patient'
                  ? 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/30'
                  : 'hover:bg-slate-800/60 text-slate-200'
              }`}
            >
              <div className="flex items-center gap-3">
                <Activity className="w-4 h-4 text-rose-400" />
                <div>
                  <div className="text-xs font-semibold">Emergency Triage & Bed Lock</div>
                  <div className="text-[11px] text-slate-400">Golden hour routing & ICU reservation</div>
                </div>
              </div>
              <ChevronRight className="w-4 h-4 text-slate-500" />
            </button>

            <button
              onClick={() => handleNav('opd', 'patient')}
              className={`w-full p-3 rounded-xl text-left flex items-center justify-between transition-colors ${
                activeTab === 'opd' && role === 'patient'
                  ? 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/30'
                  : 'hover:bg-slate-800/60 text-slate-200'
              }`}
            >
              <div className="flex items-center gap-3">
                <Calendar className="w-4 h-4 text-emerald-400" />
                <div>
                  <div className="text-xs font-semibold">Book OPD Consultation</div>
                  <div className="text-[11px] text-slate-400">Specialist token generation & slots</div>
                </div>
              </div>
              <ChevronRight className="w-4 h-4 text-slate-500" />
            </button>

            <button
              onClick={() => handleNav('records', 'patient')}
              className={`w-full p-3 rounded-xl text-left flex items-center justify-between transition-colors ${
                activeTab === 'records' && role === 'patient'
                  ? 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/30'
                  : 'hover:bg-slate-800/60 text-slate-200'
              }`}
            >
              <div className="flex items-center gap-3">
                <FileText className="w-4 h-4 text-sky-400" />
                <div>
                  <div className="text-xs font-semibold">Digital Health Locker & Bills</div>
                  <div className="text-[11px] text-slate-400">Past visits, diagnoses & GST invoices</div>
                </div>
              </div>
              <ChevronRight className="w-4 h-4 text-slate-500" />
            </button>

            <button
              onClick={() => handleNav('chat', 'patient')}
              className={`w-full p-3 rounded-xl text-left flex items-center justify-between transition-colors ${
                activeTab === 'chat' && role === 'patient'
                  ? 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/30'
                  : 'hover:bg-slate-800/60 text-slate-200'
              }`}
            >
              <div className="flex items-center gap-3">
                <MessageSquare className="w-4 h-4 text-violet-400" />
                <div>
                  <div className="text-xs font-semibold">AI Conversational Triage</div>
                  <div className="text-[11px] text-slate-400">Guided multi-turn symptom assessment</div>
                </div>
              </div>
              <ChevronRight className="w-4 h-4 text-slate-500" />
            </button>

            <button
              onClick={() => handleNav('circle', 'patient')}
              className={`w-full p-3 rounded-xl text-left flex items-center justify-between transition-colors ${
                activeTab === 'circle' && role === 'patient'
                  ? 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/30'
                  : 'hover:bg-slate-800/60 text-slate-200'
              }`}
            >
              <div className="flex items-center gap-3">
                <Users className="w-4 h-4 text-rose-400" />
                <div>
                  <div className="text-xs font-semibold">Family Emergency Circle</div>
                  <div className="text-[11px] text-slate-400">Contacts, health profile & one-tap SOS</div>
                </div>
              </div>
              <ChevronRight className="w-4 h-4 text-slate-500" />
            </button>

            <div className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider px-2 pt-4 mb-1.5">
              Hospital Terminal
            </div>

            <button
              onClick={() => handleNav('er', 'hospital')}
              className={`w-full p-3 rounded-xl text-left flex items-center justify-between transition-colors ${
                activeTab === 'er' && role === 'hospital'
                  ? 'bg-rose-500/10 text-rose-400 border border-rose-500/30'
                  : 'hover:bg-slate-800/60 text-slate-200'
              }`}
            >
              <div className="flex items-center gap-3">
                <BedDouble className="w-4 h-4 text-rose-400" />
                <div>
                  <div className="text-xs font-semibold">ER Trauma Dashboard & Bed Grid</div>
                  <div className="text-[11px] text-slate-400">Real-time locks, WebSocket stream & ICU gauges</div>
                </div>
              </div>
              <ChevronRight className="w-4 h-4 text-slate-500" />
            </button>

            <button
              onClick={() => handleNav('clinic', 'hospital')}
              className={`w-full p-3 rounded-xl text-left flex items-center justify-between transition-colors ${
                activeTab === 'clinic' && role === 'hospital'
                  ? 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/30'
                  : 'hover:bg-slate-800/60 text-slate-200'
              }`}
            >
              <div className="flex items-center gap-3">
                <Stethoscope className="w-4 h-4 text-emerald-400" />
                <div>
                  <div className="text-xs font-semibold">Clinic Reception & Day Sheet</div>
                  <div className="text-[11px] text-slate-400">Token check-ins, encounter notes & billing</div>
                </div>
              </div>
              <ChevronRight className="w-4 h-4 text-slate-500" />
            </button>

            <button
              onClick={() => handleNav('ambulance', 'hospital')}
              className={`w-full p-3 rounded-xl text-left flex items-center justify-between transition-colors ${
                activeTab === 'ambulance' && role === 'hospital'
                  ? 'bg-rose-500/10 text-rose-400 border border-rose-500/30'
                  : 'hover:bg-slate-800/60 text-slate-200'
              }`}
            >
              <div className="flex items-center gap-3">
                <Ambulance className="w-4 h-4 text-rose-400" />
                <div>
                  <div className="text-xs font-semibold">Live Ambulance Tracking</div>
                  <div className="text-[11px] text-slate-400">Fleet GPS, mission ETAs & geofence alerts</div>
                </div>
              </div>
              <ChevronRight className="w-4 h-4 text-slate-500" />
            </button>

            <div className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider px-2 pt-4 mb-1.5">
              Telemetry & Utility
            </div>

            <div className="grid grid-cols-2 gap-2">
              <button
                onClick={() => {
                  onClose();
                  onOpenLowBandwidth?.();
                }}
                className="p-3 rounded-xl bg-slate-800/40 hover:bg-slate-800 border border-slate-700/60 text-left transition-colors"
              >
                <Radio className="w-4 h-4 text-amber-400 mb-1" />
                <div className="text-xs font-semibold text-slate-200">2G SMS Mode</div>
                <div className="text-[10px] text-slate-400">160-char packet</div>
              </button>

              <button
                onClick={() => {
                  onClose();
                  onOpenVision?.();
                }}
                className="p-3 rounded-xl bg-slate-800/40 hover:bg-slate-800 border border-slate-700/60 text-left transition-colors"
              >
                <Camera className="w-4 h-4 text-emerald-400 mb-1" />
                <div className="text-xs font-semibold text-slate-200">Crowd Vision</div>
                <div className="text-[10px] text-slate-400">YOLO queue count</div>
              </button>
            </div>
          </div>
        </div>

        {/* Footer / Auth State */}
        <div className="pt-6 border-t border-slate-800 mt-6">
          {staffToken || patientToken ? (
            <div className="flex items-center justify-between">
              <span className="text-xs text-emerald-400 font-semibold flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-emerald-400" />
                {staffToken ? 'Clinical Duty Verified' : 'Patient Signed In'}
              </span>
              <button
                onClick={() => {
                  onSignOut();
                  onClose();
                }}
                className="text-xs text-rose-400 hover:text-rose-300 font-medium"
              >
                Sign Out
              </button>
            </div>
          ) : (
            <button
              onClick={() => {
                onClose();
                onOpenLogin?.();
              }}
              className="w-full py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-bold text-slate-200 transition-colors flex items-center justify-center gap-2"
            >
              <ShieldAlert className="w-4 h-4 text-rose-400" />
              <span>Staff Duty Sign-In</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
