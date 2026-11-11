import React from 'react';
import { Activity, Moon, Sun, Camera, Radio, Menu, ShieldAlert, UserCheck } from 'lucide-react';

export default function Header({
  role,
  onToggleRole,
  theme,
  onToggleTheme,
  activeTab,
  onChangeTab,
  onOpenVision,
  onOpenLowBandwidth,
  onOpenMenu,
  staffToken,
  onOpenLogin,
  onSignOut
}) {
  return (
    <div className="sticky top-0 z-40 bg-slate-900 border-b border-slate-800 shadow-md transition-colors">
      {/* Critical Emergency Banner */}
      <div id="safety" className="bg-gradient-to-r from-rose-800 via-rose-700 to-rose-800 text-white py-2 px-4 text-xs font-bold uppercase tracking-wider text-center flex items-center justify-center gap-2">
        <span className="w-2 h-2 rounded-full bg-white animate-ping inline-block" />
        <span>In a medical emergency, call <strong className="underline text-white font-black">112 / 108</strong> immediately. Mountain response network active.</span>
      </div>

      <header className="max-w-7xl mx-auto px-4 py-2.5 flex items-center justify-between gap-4">
        {/* Brand */}
        <div
          className="flex items-center gap-3 cursor-pointer select-none"
          onClick={() => {
            onToggleRole && onToggleRole('patient');
            onChangeTab && onChangeTab('triage');
          }}
        >
          <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-emerald-500 to-emerald-700 flex items-center justify-center text-slate-950 shadow-md shadow-emerald-500/20 font-bold">
            <Activity className="w-5 h-5 stroke-[2.5]" />
          </div>
          <div>
            <div className="flex items-center gap-1.5 leading-none">
              <span className="font-extrabold text-lg font-['Plus_Jakarta_Sans'] text-white">Prana</span>
              <span className="text-[10px] bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 px-1.5 py-0.5 rounded-full font-bold">AI</span>
            </div>
            <p className="text-[10px] text-slate-400 font-medium">Mountain Health Grid</p>
          </div>
        </div>

        {/* Desktop Tab Navigation */}
        <nav className="hidden md:flex items-center gap-1 bg-slate-950/60 p-1 rounded-xl border border-slate-800">
          {role === 'patient' ? (
            <>
              <button
                type="button"
                onClick={() => onChangeTab?.('triage')}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
                  activeTab === 'triage'
                    ? 'bg-emerald-500 text-slate-950 shadow-sm'
                    : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/60'
                }`}
              >
                Emergency Triage
              </button>
              <button
                type="button"
                onClick={() => onChangeTab?.('opd')}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
                  activeTab === 'opd'
                    ? 'bg-emerald-500 text-slate-950 shadow-sm'
                    : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/60'
                }`}
              >
                Book OPD Token
              </button>
              <button
                type="button"
                onClick={() => onChangeTab?.('records')}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
                  activeTab === 'records'
                    ? 'bg-emerald-500 text-slate-950 shadow-sm'
                    : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/60'
                }`}
              >
                Health Locker
              </button>
              <button
                type="button"
                onClick={() => onChangeTab?.('chat')}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
                  activeTab === 'chat'
                    ? 'bg-emerald-500 text-slate-950 shadow-sm'
                    : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/60'
                }`}
              >
                AI Chat
              </button>
              <button
                type="button"
                onClick={() => onChangeTab?.('circle')}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
                  activeTab === 'circle'
                    ? 'bg-emerald-500 text-slate-950 shadow-sm'
                    : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/60'
                }`}
              >
                Family Circle
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={() => onChangeTab?.('er')}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
                  activeTab === 'er'
                    ? 'bg-rose-500 text-white shadow-sm'
                    : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/60'
                }`}
              >
                ER Trauma &amp; Bed Grid
              </button>
              <button
                type="button"
                onClick={() => onChangeTab?.('clinic')}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
                  activeTab === 'clinic'
                    ? 'bg-emerald-500 text-slate-950 shadow-sm'
                    : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/60'
                }`}
              >
                Clinic Reception
              </button>
              <button
                type="button"
                onClick={() => onChangeTab?.('triage')}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
                  activeTab === 'triage'
                    ? 'bg-slate-800 text-slate-100 border border-slate-700'
                    : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/60'
                }`}
              >
                Walk-In Triage
              </button>
              <button
                type="button"
                onClick={() => onChangeTab?.('records')}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
                  activeTab === 'records'
                    ? 'bg-slate-800 text-slate-100 border border-slate-700'
                    : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/60'
                }`}
              >
                Patient Registry
              </button>
              <button
                type="button"
                onClick={() => onChangeTab?.('ambulance')}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
                  activeTab === 'ambulance'
                    ? 'bg-rose-500 text-white shadow-sm'
                    : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/60'
                }`}
              >
                Ambulance Fleet
              </button>
            </>
          )}
        </nav>

        {/* Action Controls */}
        <div className="flex items-center gap-2 sm:gap-2.5">
          {/* Segmented Dual Role Switcher: Patient vs ER Staff */}
          <div className="flex items-center bg-slate-950 p-1 rounded-xl border border-slate-800 shadow-inner">
            <button
              type="button"
              onClick={() => onToggleRole('patient')}
              className={`px-2.5 sm:px-3 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer ${
                role === 'patient'
                  ? 'bg-emerald-500 text-slate-950 shadow-md shadow-emerald-500/20'
                  : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/60'
              }`}
              title="Switch to Patient Emergency Portal"
            >
              <UserCheck className="w-3.5 h-3.5" />
              <span>Patient</span>
            </button>

            <button
              type="button"
              onClick={() => onToggleRole('hospital')}
              className={`px-2.5 sm:px-3 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer ${
                role === 'hospital'
                  ? 'bg-rose-500 text-white shadow-md shadow-rose-500/20'
                  : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/60'
              }`}
              title="Switch to ER Trauma & Clinical Staff Terminal"
            >
              <ShieldAlert className="w-3.5 h-3.5" />
              <span>ER Staff</span>
            </button>
          </div>

          {/* Theme Toggle */}
          <button
            type="button"
            onClick={onToggleTheme}
            className="p-2 rounded-xl border border-slate-700/80 bg-slate-800 text-slate-300 hover:text-white hover:bg-slate-700 transition-colors"
            title="Toggle Light / Dark Mode"
          >
            {theme === 'dark' ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4" />}
          </button>

          {/* Crowd Vision Button */}
          <button
            type="button"
            onClick={onOpenVision}
            className="p-2 rounded-xl border border-slate-700/80 bg-slate-800 text-slate-300 hover:text-white hover:bg-slate-700 transition-colors"
            title="ER Waiting Room Vision (YOLO)"
          >
            <Camera className="w-4 h-4 text-emerald-400" />
          </button>

          {/* Low Bandwidth Button */}
          <button
            type="button"
            onClick={onOpenLowBandwidth}
            className="p-2 rounded-xl border border-slate-700/80 bg-slate-800 text-slate-300 hover:text-white hover:bg-slate-700 transition-colors"
            title="2G Offline SMS Mode"
          >
            <Radio className="w-4 h-4 text-amber-400" />
          </button>

          {/* 3 Dashes Navigation Drawer Trigger */}
          <button
            type="button"
            onClick={onOpenMenu}
            className="p-2 rounded-xl border border-slate-700/80 bg-slate-800 text-slate-200 hover:text-white hover:bg-slate-700 transition-colors"
            title="Open Main Menu"
            aria-label="Open Navigation Menu"
          >
            <Menu className="w-4 h-4 stroke-[2.5]" />
          </button>
        </div>
      </header>
    </div>
  );
}
