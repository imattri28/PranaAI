import React, { useState, useEffect } from 'react';
import { 
  Users, UserPlus, UserMinus, Heart, MapPin, Phone, Bell, 
  AlertTriangle, Shield, X, Settings, Save, Loader2, CheckCircle
} from 'lucide-react';
import { API, fetchJSON, authHeaders } from '../api';

export default function FamilyCircle({ onToast, userPhone = '9876543210' }) {
  const [circle, setCircle] = useState(null);
  const [loading, setLoading] = useState(true);
  const [sosLoading, setSosLoading] = useState(false);
  const [showSOSConfirm, setShowSOSConfirm] = useState(false);
  const [sosDetails, setSosDetails] = useState({ text: '', age: '', vitals: {} });
  const [editing, setEditing] = useState(false);
  const [editData, setEditData] = useState({ name: '', phone: '', relation: '' });
  const [activeTab, setActiveTab] = useState('members');

  useEffect(() => {
    loadCircle();
  }, []);

  const loadCircle = async () => {
    try {
      const res = await fetchJSON(`${API}/api/circle/by-phone/${userPhone}`);
      setCircle(res);
    } catch (err) {
      if (err.status === 404) {
        // No circle exists yet - will show create option
        setCircle(null);
      } else {
        onToast?.('Failed to load family circle: ' + err.message, 'err');
      }
    } finally {
      setLoading(false);
    }
  };

  const createCircle = async () => {
    try {
      const res = await fetchJSON(`${API}/api/circle/create`, {
        method: 'POST',
        body: JSON.stringify({ owner_phone: userPhone, name: 'Me', relation: 'Self' })
      });
      setCircle(res);
      onToast?.('Family circle created! Add emergency contacts.', 'ok');
    } catch (err) {
      onToast?.('Failed to create circle: ' + err.message, 'err');
    }
  };

  const addMember = async (e) => {
    e.preventDefault();
    if (!circle || !editData.name || !editData.phone) return;
    
    try {
      const res = await fetchJSON(`${API}/api/circle/${circle.circle_id}/member`, {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify(editData)
      });
      setCircle(res);
      setEditData({ name: '', phone: '', relation: '' });
      setEditing(false);
      onToast?.(`${editData.name} added to emergency circle`, 'ok');
    } catch (err) {
      onToast?.('Failed to add member: ' + err.message, 'err');
    }
  };

  const removeMember = async (phone) => {
    if (!circle) return;
    if (!confirm('Remove this contact from your emergency circle?')) return;
    
    try {
      const res = await fetchJSON(`${API}/api/circle/${circle.circle_id}/member/${phone}`, {
        method: 'DELETE',
        headers: authHeaders()
      });
      setCircle(res);
      onToast?.('Contact removed from emergency circle', 'ok');
    } catch (err) {
      onToast?.('Failed to remove member: ' + err.message, 'err');
    }
  };

  const triggerSOS = async () => {
    if (!circle) return;
    setSosLoading(true);
    
    try {
      // Get current location
      const position = await new Promise((resolve, reject) => {
        navigator.geolocation.getCurrentPosition(resolve, reject, { timeout: 5000 });
      });
      const location = { lat: position.coords.latitude, lon: position.coords.longitude };
      
      const res = await fetchJSON(`${API}/api/circle/sos`, {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({
          circle_id: circle.circle_id,
          triggered_by: userPhone,
          location,
          triage_text: sosDetails.text,
          age: sosDetails.age ? parseInt(sosDetails.age) : undefined,
          vitals: sosDetails.vitals
        })
      });
      
      setShowSOSConfirm(false);
      onToast?.(`ðŸš¨ SOS triggered! ${res.notified_members?.length || 0} contacts notified.`, 'ok');
      
      // If triage was included, show results
      if (res.triage_result) {
        onToast?.(`Triage: ESI ${res.triage_result.esi_level} (${res.triage_result.mode})`, 'info');
      }
    } catch (err) {
      onToast?.('SOS failed: ' + err.message, 'err');
    } finally {
      setSosLoading(false);
    }
  };

  const getToken = async () => {
    if (!circle) return;
    try {
      const res = await fetchJSON(`${API}/api/circle/${circle.circle_id}/token`, {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({ phone: userPhone })
      });
      navigator.clipboard.writeText(res.token);
      onToast?.('Circle token copied! Share with family to join.', 'ok');
    } catch (err) {
      onToast?.('Failed to get token: ' + err.message, 'err');
    }
  };

  if (loading) {
    return (
      <div className="p-8 text-center text-[var(--text-muted)]">
        <Loader2 className="w-8 h-8 animate-spin mx-auto text-emerald-400 mb-2" />
        <p>Loading family circle...</p>
      </div>
    );
  }

  if (!circle) {
    return (
      <div className="text-center py-12 px-6 bg-[var(--bg-card)] border border-[var(--border)] rounded-2xl">
        <div className="p-3 rounded-xl bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 mx-auto mb-4 w-fit">
          <Users className="w-8 h-8" />
        </div>
        <h3 className="font-bold text-lg text-[var(--text-main)] mb-2">No Family Circle Yet</h3>
        <p className="text-sm text-[var(--text-muted)] mb-6 max-w-sm mx-auto">
          Create an emergency circle to share your location and health info with trusted contacts during emergencies.
        </p>
        <button 
          onClick={createCircle}
          className="px-6 py-3 rounded-xl bg-emerald-500 hover:bg-emerald-600 text-slate-950 font-bold flex items-center justify-center gap-2 mx-auto"
        >
          <UserPlus className="w-5 h-5" />
          Create My Emergency Circle
        </button>
      </div>
    );
  }

  const owner = circle.members.find(m => m.phone === circle.owner_phone);
  const otherMembers = circle.members.filter(m => m.phone !== circle.owner_phone);

  return (
    <div className="space-y-6">
      {/* Circle Header */}
      <div className="bg-[var(--bg-card)] border border-[var(--border)] rounded-2xl p-5">
        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-xl bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
              <Users className="w-6 h-6" />
            </div>
            <div>
              <h3 className="font-bold text-lg text-[var(--text-main)]">Family Emergency Circle</h3>
              <p className="text-xs text-[var(--text-muted)]">{circle.members.length} member{circle.members.length !== 1 ? 's' : ''} â€¢ Circle ID: {circle.circle_id}</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button onClick={getToken} className="px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-[var(--text-muted)] text-xs font-medium border border-[var(--border)] transition-colors flex items-center gap-1.5">
              <Settings className="w-3.5 h-3.5" />
              Share Token
            </button>
          </div>
        </div>

        {/* SOS Button - Always Visible */}
        <button
          onClick={() => setShowSOSConfirm(true)}
          disabled={sosLoading}
          className="w-full py-4 rounded-xl bg-gradient-to-r from-rose-600 to-rose-700 hover:from-rose-500 hover:to-rose-600 text-white font-extrabold text-lg flex items-center justify-center gap-3 shadow-lg shadow-rose-600/30 transition-all active:scale-[0.98] disabled:opacity-50"
        >
          <AlertTriangle className="w-6 h-6 animate-pulse" />
          <span>{sosLoading ? 'Sending SOS...' : 'ðŸš¨ EMERGENCY SOS â€” ONE TAP'}</span>
          <Phone className="w-5 h-5" />
        </button>
      </div>

      {/* Tabs */}
      <div className="flex gap-1 bg-slate-900/60 rounded-xl p-1 border border-[var(--border)]">
        {['members', 'health', 'sos-history'].map(tab => (
          <button
            key={tab}
            onClick={() => setActiveTab(tab)}
            className={`flex-1 py-2 px-3 rounded-lg text-xs font-bold transition-colors ${
              activeTab === tab
                ? 'bg-emerald-500 text-slate-950 shadow-sm'
                : 'text-[var(--text-muted)] hover:text-[var(--text-main)]'
            }`}
          >
            {tab === 'members' && <><Users className="w-4 h-4 inline mr-1" />Contacts</>}
            {tab === 'health' && <><Heart className="w-4 h-4 inline mr-1" />Health Profile</>}
            {tab === 'sos-history' && <><Shield className="w-4 h-4 inline mr-1" />SOS History</>}
          </button>
        ))}
      </div>

      {/* Tab Content */}
      <div className="bg-[var(--bg-card)] border border-[var(--border)] rounded-2xl p-5">
        {activeTab === 'members' && (
          <div className="space-y-4">
            {/* Owner */}
            <div className="p-4 rounded-xl bg-slate-800/50 border border-[var(--border)]/50 flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-full bg-emerald-500/20 flex items-center justify-center text-emerald-400 font-bold">
                  {owner?.name?.[0] || 'M'}
                </div>
                <div>
                  <div className="font-semibold text-[var(--text-main)]">{owner?.name || 'Me'}</div>
                  <div className="text-xs text-[var(--text-muted)] flex items-center gap-2">
                    <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-emerald-500/20 text-emerald-300">Owner</span>
                    <Phone className="w-3 h-3" /> {owner?.phone}
                  </div>
                </div>
              </div>
              <span className="px-2 py-1 rounded-full text-[10px] font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">YOU</span>
            </div>

            {/* Other Members */}
            {otherMembers.length === 0 ? (
              <div className="text-center py-8 text-[var(--text-muted)]">
                <UserPlus className="w-10 h-10 mx-auto text-slate-600 mb-2" />
                <p className="text-sm">No emergency contacts added yet</p>
                <p className="text-xs mt-1">Add family members who should be notified during emergencies</p>
              </div>
            ) : (
              <div className="space-y-2">
                {otherMembers.map((member) => (
                  <div key={member.phone} className="p-3 rounded-xl bg-slate-800/50 border border-[var(--border)]/50 flex items-center justify-between">
                    <div className="flex items-center gap-3">
                      <div className="w-10 h-10 rounded-full bg-rose-500/20 flex items-center justify-center text-rose-400 font-bold">
                        {member.name[0]}
                      </div>
                      <div>
                        <div className="font-semibold text-[var(--text-main)]">{member.name}</div>
                        <div className="text-xs text-[var(--text-muted)] flex items-center gap-2">
                          <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-rose-500/20 text-rose-300">{member.relation}</span>
                          <Phone className="w-3 h-3" /> {member.phone}
                          {member.notify_sos && <Bell className="w-3 h-3 text-emerald-400" title="Receives SOS alerts" />}
                        </div>
                      </div>
                    </div>
                    <button
                      onClick={() => removeMember(member.phone)}
                      className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-rose-300 hover:bg-rose-500/10 transition-colors"
                      title="Remove contact"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                ))}
              </div>
            )}

            {/* Add Member Form */}
            {!editing && otherMembers.length < 5 && (
              <button
                onClick={() => setEditing(true)}
                className="w-full py-2 px-3 rounded-xl border-2 border-dashed border-[var(--border)] text-[var(--text-muted)] hover:border-emerald-500 hover:text-emerald-400 transition-colors flex items-center justify-center gap-2"
              >
                <UserPlus className="w-5 h-5" />
                <span>Add Emergency Contact</span>
              </button>
            )}

            {editing && (
              <form onSubmit={addMember} className="space-y-3 p-4 bg-slate-800/50 rounded-xl border border-[var(--border)]">
                <h4 className="font-semibold text-[var(--text-main)]">Add Emergency Contact</h4>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <input
                    value={editData.name}
                    onChange={e => setEditData({...editData, name: e.target.value})}
                    placeholder="Full Name"
                    className="bg-slate-50 border border-[var(--border)] dark:bg-slate-950 dark:border-[var(--border)] rounded-xl px-3 py-2 text-sm text-[var(--text-main)] focus:outline-none focus:border-emerald-500"
                    required
                  />
                  <input
                    type="tel"
                    value={editData.phone}
                    onChange={e => setEditData({...editData, phone: e.target.value})}
                    placeholder="Phone (10 digits)"
                    className="bg-slate-50 border border-[var(--border)] dark:bg-slate-950 dark:border-[var(--border)] rounded-xl px-3 py-2 text-sm text-[var(--text-main)] focus:outline-none focus:border-emerald-500"
                    maxLength={10}
                    required
                  />
                  <select
                    value={editData.relation}
                    onChange={e => setEditData({...editData, relation: e.target.value})}
                    className="bg-slate-50 border border-[var(--border)] dark:bg-slate-950 dark:border-[var(--border)] rounded-xl px-3 py-2 text-sm text-[var(--text-main)] focus:outline-none focus:border-emerald-500"
                  >
                    <option value="Spouse">Spouse</option>
                    <option value="Parent">Parent</option>
                    <option value="Child">Child</option>
                    <option value="Sibling">Sibling</option>
                    <option value="Relative">Relative</option>
                    <option value="Friend">Friend</option>
                    <option value="Caregiver">Caregiver</option>
                  </select>
                </div>
                <div className="flex gap-2 justify-end">
                  <button
                    type="button"
                    onClick={() => setEditing(false)}
                    className="px-4 py-2 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-[var(--text-muted)] text-sm font-medium border border-[var(--border)]"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="px-4 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-600 text-slate-950 text-sm font-bold"
                  >
                    Add Contact
                  </button>
                </div>
              </form>
            )}
          </div>
        )}

        {activeTab === 'health' && (
          <div className="space-y-4">
            <h4 className="font-semibold text-[var(--text-main)] flex items-center gap-2">
              <Heart className="w-5 h-5 text-rose-400" />
              Health Profile (Shared during SOS)
            </h4>
            <p className="text-xs text-[var(--text-muted)]">This information is automatically sent to emergency contacts and hospitals during an SOS.</p>
            
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-[var(--text-muted)] mb-1">Conditions</label>
                <textarea
                  value={circle.health_profile?.conditions?.join(', ') || ''}
                  onChange={e => setCircle(c => c ? {...c, health_profile: {...c.health_profile, conditions: e.target.value.split(',').map(s => s.trim()).filter(Boolean)}} : c)}
                  rows={3}
                  className="w-full bg-slate-50 border border-[var(--border)] dark:bg-slate-950 dark:border-[var(--border)] rounded-xl px-3 py-2 text-sm text-[var(--text-main)] placeholder-slate-500 focus:outline-none focus:border-emerald-500"
                  placeholder="Hypertension, Diabetes, Asthma..."
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[var(--text-muted)] mb-1">Allergies</label>
                <textarea
                  value={circle.health_profile?.allergies?.join(', ') || ''}
                  onChange={e => setCircle(c => c ? {...c, health_profile: {...c.health_profile, allergies: e.target.value.split(',').map(s => s.trim()).filter(Boolean)}} : c)}
                  rows={3}
                  className="w-full bg-slate-50 border border-[var(--border)] dark:bg-slate-950 dark:border-[var(--border)] rounded-xl px-3 py-2 text-sm text-[var(--text-main)] placeholder-slate-500 focus:outline-none focus:border-emerald-500"
                  placeholder="Penicillin, Sulfa drugs, Latex..."
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[var(--text-muted)] mb-1">Medications</label>
                <textarea
                  value={circle.health_profile?.medications?.join(', ') || ''}
                  onChange={e => setCircle(c => c ? {...c, health_profile: {...c.health_profile, medications: e.target.value.split(',').map(s => s.trim()).filter(Boolean)}} : c)}
                  rows={3}
                  className="w-full bg-slate-50 border border-[var(--border)] dark:bg-slate-950 dark:border-[var(--border)] rounded-xl px-3 py-2 text-sm text-[var(--text-main)] placeholder-slate-500 focus:outline-none focus:border-emerald-500"
                  placeholder="Amlodipine 5mg, Metformin 500mg..."
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[var(--text-muted)] mb-1">Blood Group</label>
                <input
                  value={circle.health_profile?.blood_group || ''}
                  onChange={e => setCircle(c => c ? {...c, health_profile: {...c.health_profile, blood_group: e.target.value.toUpperCase()}} : c)}
                  className="w-full bg-slate-50 border border-[var(--border)] dark:bg-slate-950 dark:border-[var(--border)] rounded-xl px-3 py-2 text-sm text-[var(--text-main)] placeholder-slate-500 focus:outline-none focus:border-emerald-500"
                  placeholder="O+, A-, B+, AB+..."
                  maxLength={3}
                />
              </div>
            </div>
            <div>
              <label className="block text-xs font-semibold text-[var(--text-muted)] mb-1">Emergency Notes</label>
              <textarea
                value={circle.health_profile?.emergency_notes || ''}
                onChange={e => setCircle(c => c ? {...c, health_profile: {...c.health_profile, emergency_notes: e.target.value}} : c)}
                rows={2}
                className="w-full bg-slate-50 border border-[var(--border)] dark:bg-slate-950 dark:border-[var(--border)] rounded-xl px-3 py-2 text-sm text-[var(--text-main)] placeholder-slate-500 focus:outline-none focus:border-emerald-500"
                placeholder="Pacemaker, previous stent, on blood thinners, etc."
              />
            </div>
          </div>
        )}

        {activeTab === 'sos-history' && (
          <div className="space-y-3">
            <h4 className="font-semibold text-[var(--text-main)] flex items-center gap-2">
              <Shield className="w-5 h-5 text-emerald-400" />
              SOS Event History
            </h4>
            <p className="text-xs text-[var(--text-muted)]">Past emergency activations for this circle</p>
            <div className="max-h-64 overflow-y-auto space-y-2">
              {/* Would load from /api/circle/{circle_id}/sos */}
              <div className="text-center py-8 text-[var(--text-muted)] text-sm">
                No SOS events yet
              </div>
            </div>
          </div>
        )}
      </div>

      {/* SOS Confirmation Modal */}
      {showSOSConfirm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-sm">
          <div className="w-full max-w-md bg-[var(--bg-card)] border border-[var(--border)] rounded-2xl p-6 text-[var(--text-main)] animate-in slide-in-from-bottom-4">
            <div className="flex items-center gap-3 mb-4">
              <div className="p-2.5 rounded-xl bg-rose-500/10 text-rose-400 border border-rose-500/20">
                <AlertTriangle className="w-6 h-6 animate-pulse" />
              </div>
              <div>
                <h3 className="text-lg font-bold">Confirm Emergency SOS</h3>
                <p className="text-xs text-[var(--text-muted)]">This will notify all {circle.members.length} circle members and share your location</p>
              </div>
            </div>

            <div className="space-y-3 mb-4">
              <div>
                <label className="block text-xs font-semibold text-[var(--text-muted)] mb-1">What's happening? (optional)</label>
                <textarea
                  value={sosDetails.text}
                  onChange={e => setSosDetails({...sosDetails, text: e.target.value})}
                  rows={3}
                  className="w-full bg-slate-50 border border-[var(--border)] dark:bg-slate-950 dark:border-[var(--border)] rounded-xl px-3 py-2 text-sm text-[var(--text-main)] placeholder-slate-500 focus:outline-none focus:border-rose-500"
                  placeholder="Chest pain, difficulty breathing, accident, etc."
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <input
                  type="number"
                  value={sosDetails.age}
                  onChange={e => setSosDetails({...sosDetails, age: e.target.value})}
                  placeholder="Age"
                  className="bg-slate-50 border border-[var(--border)] dark:bg-slate-950 dark:border-[var(--border)] rounded-xl px-3 py-2 text-sm text-[var(--text-main)] focus:outline-none focus:border-rose-500"
                />
                <input
                  type="text"
                  value={sosDetails.vitals?.spo2 ? `SpO2: ${sosDetails.vitals.spo2}%` : ''}
                  onChange={e => setSosDetails({...sosDetails, vitals: {...sosDetails.vitals, spo2: parseInt(e.target.value) || undefined}})}
                  placeholder="SpO2 %"
                  className="bg-slate-50 border border-[var(--border)] dark:bg-slate-950 dark:border-[var(--border)] rounded-xl px-3 py-2 text-sm text-[var(--text-main)] focus:outline-none focus:border-rose-500"
                />
              </div>
            </div>

            <div className="flex gap-3">
              <button
                onClick={() => setShowSOSConfirm(false)}
                className="flex-1 py-3 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-[var(--text-main)] font-semibold border border-[var(--border)]"
              >
                Cancel
              </button>
              <button
                onClick={triggerSOS}
                disabled={sosLoading}
                className="flex-1 py-3 rounded-xl bg-rose-600 hover:bg-rose-500 text-white font-extrabold disabled:opacity-50 flex items-center justify-center gap-2"
              >
                {sosLoading ? <Loader2 className="w-5 h-5 animate-spin" /> : <><AlertTriangle className="w-5 h-5" /> SEND SOS</>}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

