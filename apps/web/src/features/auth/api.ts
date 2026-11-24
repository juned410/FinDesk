import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, apiRequest, setCsrfToken } from '../../lib/apiClient';

export type AuthState = 'TOTP_SETUP_REQUIRED' | 'TOTP_REQUIRED' | 'AUTHENTICATED';

export interface AuthView {
  state: AuthState;
  user: { email: string; displayName: string };
  csrfToken: string;
  expiresAt: string;
}

export interface SessionInfo {
  id: string;
  current: boolean;
  verified: boolean;
  ip: string | null;
  userAgent: string | null;
  createdAt: string;
  lastSeenAt: string;
  expiresAt: string;
}

export const authKeys = {
  status: ['auth', 'status'] as const,
  me: ['auth', 'me'] as const,
  sessions: ['auth', 'sessions'] as const,
};

/** Current session, or null when signed out. */
export async function fetchMe(): Promise<AuthView | null> {
  try {
    const me = await apiRequest<AuthView>('/auth/me');
    setCsrfToken(me.csrfToken);
    return me;
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) {
      setCsrfToken(null);
      return null;
    }
    throw err;
  }
}

export const useAuthStatus = () =>
  useQuery({
    queryKey: authKeys.status,
    queryFn: () => apiRequest<{ setupRequired: boolean }>('/auth/status'),
    staleTime: Infinity,
  });

export const useMe = () => useQuery({ queryKey: authKeys.me, queryFn: fetchMe, staleTime: 60_000 });

/** Stores a session returned by setup / login / 2FA in the cache and the API client. */
export function useApplySession() {
  const qc = useQueryClient();
  return (view: AuthView | null) => {
    setCsrfToken(view?.csrfToken ?? null);
    qc.setQueryData(authKeys.me, view);
    if (view) qc.setQueryData(authKeys.status, { setupRequired: false });
  };
}

export const authApi = {
  setup: (body: { email: string; displayName: string; password: string }) =>
    apiRequest<AuthView>('/auth/setup', { method: 'POST', body }),
  login: (body: { email: string; password: string }) =>
    apiRequest<AuthView>('/auth/login', { method: 'POST', body }),
  verifyCode: (code: string) =>
    apiRequest<AuthView>('/auth/2fa/verify', { method: 'POST', body: { code } }),
  beginTotpSetup: () =>
    apiRequest<{ secret: string; otpauthUrl: string; qrDataUrl: string }>('/auth/2fa/setup', {
      method: 'POST',
    }),
  enableTotp: (code: string) =>
    apiRequest<AuthView>('/auth/2fa/enable', { method: 'POST', body: { code } }),
  logout: () => apiRequest<void>('/auth/logout', { method: 'POST' }),
  logoutAll: () => apiRequest<void>('/auth/logout-all', { method: 'POST' }),
  sessions: () => apiRequest<{ items: SessionInfo[] }>('/auth/sessions'),
  revokeSession: (id: string) =>
    apiRequest<void>(`/auth/sessions/${id}/revoke`, { method: 'POST' }),
  changePassword: (body: { currentPassword: string; newPassword: string; code: string }) =>
    apiRequest<void>('/auth/change-password', { method: 'POST', body }),
};

/** A friendly message for any error thrown by the API client. */
export function errorMessage(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.code === 'VALIDATION_ERROR' && Array.isArray(err.details) && err.details.length > 0) {
      return (err.details as { message: string }[]).map((d) => d.message).join('. ');
    }
    return err.message;
  }
  return 'Could not reach FinDesk. Is the server running?';
}
