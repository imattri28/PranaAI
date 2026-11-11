import React, { useState, useEffect } from 'react';
import { Calendar, Clock, User, Phone, CheckCircle, Ticket, Sparkles } from 'lucide-react';
import { fetchJSON, API } from '../api';

export default function OpdBooking({ onToast }) {
  const [hospitals, setHospitals] = useState([]);
  const [selectedHosp, setSelectedHosp] = useState('');
  const [departments, setDepartments] = useState([]);
  const [selectedDept, setSelectedDept] = useState('');
  const [date, setDate] = useState(() => new Date().toLocaleDateString('en-CA'));
  const [slots, setSlots] = useState({});
  const [selectedSlot, setSelectedSlot] = useState('');
  
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [age, setAge] = useState('');
  const [sex, setSex] = useState('');
  const [abha, setAbha] = useState('');
  const [reason, setReason] = useState('');

  const [loading, setLoading] = useState(false);
  const [confirmedAppt, setConfirmedAppt] = useState(null);

  // Load facilities and departments on mount
  useEffect(() => {
    async function loadMeta() {
      try {
        const hs = await fetchJSON(`${API}/api/hospitals`);
        setHospitals(hs);
        if (hs.length) setSelectedHosp(hs[0].hospital_id);

        const meta = await fetchJSON(`${API}/api/clinic/meta`);
        setDepartments(meta.departments || []);
      } catch (err) {
        onToast('Failed to load clinic options: ' + err.message, 'err');
      }
    }
    loadMeta();
  }, []);

  // Load slot availability when hosp/dept/date changes
  useEffect(() => {
    if (!selectedHosp || !selectedDept || !date) return;
    async function checkAvailability() {
      try {
        const res = await fetchJSON(
          `${API}/api/clinic/availability?hospital_id=${selectedHosp}&department=${encodeURIComponent(selectedDept)}&date=${date}`
        );
        setSlots(res.free || {});
      } catch (err) {
        setSlots({});
      }
    }
    checkAvailability();
  }, [selectedHosp, selectedDept, date]);

  const handleBooking = async (e) => {
    e.preventDefault();
    if (!name.trim() || !/^\d{10}$/.test(phone.trim()) || !selectedDept || !selectedSlot) {
      onToast('Please enter your full name, 10-digit mobile, specialty department, and time slot.', 'err');
      return;
    }
    setLoading(true);
    try {
      const payload = {
        name: name.trim(),
        phone: phone.trim(),
        hospital_id: selectedHosp,
        department: selectedDept,
        date,
        slot: selectedSlot,
        reason: reason.trim()
      };
      if (age) payload.age = parseInt(age, 10);
      if (sex) payload.sex = sex;
      if (abha.trim()) payload.abha_id = abha.trim();

      const res = await fetchJSON(`${API}/api/clinic/appointments`, {
        method: 'POST',
        body: JSON.stringify(payload)
      });
      setConfirmedAppt(res.appointment);
      onToast('Appointment confirmed: ' + res.appointment.appt_id, 'ok');
    } catch (err) {
      onToast('Booking failed: ' + err.message, 'err');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="bg-white dark:bg-[#131D31] border border-slate-200 dark:border-[var(--border)] rounded-2xl p-6 shadow-sm">
        <div className="flex items-center gap-3 mb-6">
          <div className="p-2.5 bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-300 rounded-xl">
            <Calendar className="w-5 h-5" />
          </div>
          <div>
            <h3 className="font-extrabold text-lg text-slate-900 dark:text-white font-['Plus_Jakarta_Sans']">
              Schedule Outpatient Consultation (OPD)
            </h3>
            <p className="text-xs text-slate-500 dark:text-[var(--text-muted)]">
              Guaranteed token, transparent consultation fee, zero physical queue standing.
            </p>
          </div>
        </div>

        <form onSubmit={handleBooking} className="space-y-4">
          <div>
            <label className="block text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-[var(--text-muted)] mb-1.5">
              Select Medical Facility
            </label>
            <select
              value={selectedHosp}
              onChange={(e) => setSelectedHosp(e.target.value)}
              className="w-full bg-slate-50/50 dark:bg-slate-900/50 border border-slate-200 dark:border-[var(--border)] rounded-xl p-3 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-500"
            >
              {hospitals.map((h) => (
                <option key={h.hospital_id} value={h.hospital_id}>
                  {h.name} ({h.type})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-[var(--text-muted)] mb-2">
              Select Specialty &amp; Consulting Doctor
            </label>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              {departments.map((dept) => {
                const isSelected = selectedDept === dept.name;
                return (
                  <button
                    key={dept.name}
                    type="button"
                    onClick={() => {
                      setSelectedDept(dept.name);
                      setSelectedSlot('');
                    }}
                    className={`p-3 rounded-xl border text-left transition-all ${
                      isSelected
                        ? 'bg-emerald-600 text-white border-emerald-600 shadow-md ring-2 ring-emerald-500/30'
                        : 'bg-slate-50 dark:bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-[var(--text-main)] border-slate-200 dark:border-[var(--border)] hover:border-slate-300'
                    }`}
                  >
                    <div className="font-bold text-xs">{dept.name}</div>
                    <div className="text-[11px] opacity-80 mt-0.5">{dept.doctor}</div>
                    <div className="text-[11px] font-extrabold mt-1">â‚¹{dept.consult_fee_inr}</div>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-[var(--text-muted)] mb-1.5">
                Appointment Date
              </label>
              <input
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="w-full bg-slate-50/50 dark:bg-slate-900/50 border border-slate-200 dark:border-[var(--border)] rounded-xl p-3 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
            </div>

            <div>
              <label className="block text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-[var(--text-muted)] mb-1.5">
                Available Time Slots
              </label>
              <div className="flex flex-wrap gap-2">
                {!selectedDept ? (
                  <span className="text-xs text-[var(--text-muted)]">Select department first</span>
                ) : (
                  Object.entries(slots).map(([slot, count]) => {
                    const isFull = count === 0;
                    const isSelected = selectedSlot === slot;
                    return (
                      <button
                        key={slot}
                        type="button"
                        disabled={isFull}
                        onClick={() => setSelectedSlot(slot)}
                        className={`text-xs font-bold px-3 py-1.5 rounded-lg border transition-all ${
                          isFull
                            ? 'opacity-40 bg-slate-100 dark:bg-slate-100 dark:bg-slate-800 border-slate-200 dark:border-[var(--border)] cursor-not-allowed'
                            : isSelected
                            ? 'bg-emerald-600 text-white border-emerald-600 shadow-sm'
                            : 'bg-slate-50 dark:bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-[var(--text-muted)] border-slate-200 dark:border-[var(--border)] hover:border-emerald-300'
                        }`}
                      >
                        {slot} {isFull ? '(Full)' : `(${count} left)`}
                      </button>
                    );
                  })
                )}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2">
            <div>
              <label className="block text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-[var(--text-muted)] mb-1">
                Patient Full Name
              </label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Full legal name"
                className="w-full bg-slate-50/50 dark:bg-slate-900/50 border border-slate-200 dark:border-[var(--border)] rounded-xl p-3 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
            </div>

            <div>
              <label className="block text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-[var(--text-muted)] mb-1">
                Mobile Number (10 Digits)
              </label>
              <input
                type="tel"
                maxLength={10}
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="9876543210"
                className="w-full bg-slate-50/50 dark:bg-slate-900/50 border border-slate-200 dark:border-[var(--border)] rounded-xl p-3 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-[var(--text-muted)] mb-1">
                Age
              </label>
              <input
                type="number"
                min="0"
                max="120"
                value={age}
                onChange={(e) => setAge(e.target.value)}
                placeholder="35"
                className="w-full bg-slate-50/50 dark:bg-slate-900/50 border border-slate-200 dark:border-[var(--border)] rounded-xl p-2.5 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
            </div>

            <div>
              <label className="block text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-[var(--text-muted)] mb-1">
                Gender
              </label>
              <select
                value={sex}
                onChange={(e) => setSex(e.target.value)}
                className="w-full bg-slate-50/50 dark:bg-slate-900/50 border border-slate-200 dark:border-[var(--border)] rounded-xl p-2.5 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-500"
              >
                <option value="">Select</option>
                <option value="M">Male</option>
                <option value="F">Female</option>
                <option value="Other">Other</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-[var(--text-muted)] mb-1">
                ABHA ID (Optional)
              </label>
              <input
                type="text"
                value={abha}
                onChange={(e) => setAbha(e.target.value)}
                placeholder="91-1234-5678-9012"
                className="w-full bg-slate-50/50 dark:bg-slate-900/50 border border-slate-200 dark:border-[var(--border)] rounded-xl p-2.5 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-[var(--text-muted)] mb-1">
              Reason for Consultation
            </label>
            <input
              type="text"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="e.g. Hypertension review, knee pain, routine checkup"
              className="w-full bg-slate-50/50 dark:bg-slate-900/50 border border-slate-200 dark:border-[var(--border)] rounded-xl p-3 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-500"
            />
          </div>

          <button
            type="submit"
            disabled={loading}
            className="w-full bg-gradient-to-r from-emerald-600 to-emerald-700 hover:from-emerald-700 hover:to-emerald-800 text-white font-extrabold py-3.5 px-6 rounded-xl shadow-md flex items-center justify-center gap-2 text-base transition-all active:scale-[0.99] disabled:opacity-50 mt-4"
          >
            {loading ? 'Confirming with Reception Gateway...' : 'Confirm Appointment & Generate Digital Pass'}
          </button>
        </form>
      </div>

      {/* Confirmed Ticket Boarding Pass */}
      {confirmedAppt && (
        <div id="bkTicket" className="p-8 rounded-2xl bg-white dark:bg-[#131D31] border-2 border-dashed border-emerald-500 shadow-md text-center space-y-3">
          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 text-xs font-extrabold border border-emerald-200 dark:border-emerald-900">
            <CheckCircle className="w-3.5 h-3.5" />
            <span>Digital Appointment Token Issued</span>
          </div>

          <div className="text-4xl font-extrabold font-['JetBrains_Mono'] text-emerald-600 dark:text-emerald-400 tracking-wider">
            {confirmedAppt.appt_id}
          </div>

          <h4 className="text-xl font-extrabold text-slate-900 dark:text-white font-['Plus_Jakarta_Sans']">
            {confirmedAppt.doctor} &bull; {confirmedAppt.department}
          </h4>

          <p className="text-sm text-slate-600 dark:text-[var(--text-muted)]">
            Scheduled for <strong>{confirmedAppt.date} at {confirmedAppt.slot}</strong>
          </p>

          <p className="text-xs text-[var(--text-muted)] max-w-md mx-auto pt-2">
            Please show this digital token at the reception desk for fast-track check-in.
          </p>
        </div>
      )}
    </div>
  );
}


