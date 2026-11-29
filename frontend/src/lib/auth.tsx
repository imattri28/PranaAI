import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { api, csrfHeader, onSessionExpired, onSessionRefreshed, post, refreshSession, setAccessToken } from './api';
import type { Role, Session, User } from './types';
import { FullPageSpinner } from '@/components/ui/Spinner';

interface AuthState {
  user: User | null;
  mfaVerified: boolean;
  ready: boolean;
  applySession: (s: Session) => void;
  reloadUser: () => Promise<void>;
  logout: (everywhere?: boolean) => Promise<void>;
  hasRole: (...roles: Role[]) => boolean;
  hospitalIds: string[];
}

const AuthContext = createContext<AuthState | null>(null);

export const PORTAL_HOME: Record<Role, string> = {
  PATIENT: '/care',
  HOSPITAL_ADMIN: '/hospital',
  HOSPITAL_STAFF: '/hospital',
  DISTRICT_AUTHORITY: '/command',
  STATE_AUTHORITY: '/command',
  PLATFORM_ADMIN: '/admin',
};

/** Hospital & authority sign-in (public). */
export const ORG_SIGN_IN = '/sign-in';
/** Platform operators only; deliberately not linked from any public page. */
export const PLATFORM_SIGN_IN = '/platform-admin/login';

export function signInPathFor(user: User | null): string {
  return user?.roles.some((r) => r.role === 'PLATFORM_ADMIN') ? PLATFORM_SIGN_IN : ORG_SIGN_IN;
}

export function homeFor(user: User | null): string {
  if (!user || user.roles.length === 0) return '/';
  const order: Role[] = ['PLATFORM_ADMIN', 'STATE_AUTHORITY', 'DISTRICT_AUTHORITY', 'HOSPITAL_ADMIN', 'HOSPITAL_STAFF', 'PATIENT'];
  const top = order.find((r) => user.roles.some((a) => a.role === r))!;
  return PORTAL_HOME[top];
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [mfaVerified, setMfaVerified] = useState(false);
  const [ready, setReady] = useState(false);

  const applySession = useCallback((s: Session) => {
    setAccessToken(s.access_token);
    setUser(s.user);
    setMfaVerified(s.mfa_verified);
  }, []);

  const reloadUser = useCallback(async () => {
    setUser(await api<User>('/me'));
  }, []);

  useEffect(() => {
    const off = onSessionRefreshed((s) => applySession(s as Session));
    onSessionExpired(() => { setAccessToken(null); setUser(null); });
    // Restore the session from the HttpOnly refresh cookie on first load.
    refreshSession().finally(() => setReady(true));
    return () => { off(); };
  }, [applySession]);

  const logout = useCallback(async (everywhere = false) => {
    try {
      await api(`/auth/logout${everywhere ? '?everywhere=true' : ''}`, { method: 'POST', headers: csrfHeader() });
    } catch { /* sign out locally regardless */ }
    setAccessToken(null);
    setUser(null);
  }, []);

  const value = useMemo<AuthState>(() => ({
    user, mfaVerified, ready, applySession, reloadUser, logout,
    hasRole: (...roles) => !!user?.roles.some((r) => roles.includes(r.role)),
    hospitalIds: [...new Set((user?.roles ?? []).filter((r) => r.hospital_id).map((r) => r.hospital_id!))],
  }), [user, mfaVerified, ready, applySession, reloadUser, logout]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}

/** Guard a route by role. The backend enforces permissions; this only routes the user sensibly. */
export function RequireRole({ roles, loginPath, children }: { roles: Role[]; loginPath: string; children: ReactNode }) {
  const { user, ready, hasRole } = useAuth();
  const location = useLocation();
  if (!ready) return <FullPageSpinner label="Restoring your session" />;
  if (!user) return <Navigate to={loginPath} replace state={{ from: location.pathname + location.search }} />;
  if (!hasRole(...roles)) return <Navigate to={homeFor(user)} replace />;
  return <>{children}</>;
}

export async function requestOtp(phone: string) {
  return post<OtpRequestResult>('/auth/otp/request', { phone }, { auth: false });
}

export interface OtpRequestResult {
  /** True only when a real SMS gateway accepted the message. */
  sent: boolean;
  delivery: 'sms' | 'email' | 'development_log';
  expires_in: number;
  resend_after: number;
  /** Development only (OTP_DEV_ECHO): the code itself, because no SMS was sent. */
  dev_code?: string;
}
