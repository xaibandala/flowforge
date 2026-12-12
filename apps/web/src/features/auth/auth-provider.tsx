import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { type AuthResponse, type MeResponse } from '@flowforge/shared-types';
import { api, ApiRequestError, refreshAccessToken, setAccessToken } from '@/lib/api';

interface AuthState {
  session: MeResponse | null;
  loading: boolean;
  error: string;
  reload: () => Promise<void>;
  signIn: (kind: 'login' | 'register', input: unknown) => Promise<void>;
  signOut: (allDevices?: boolean) => Promise<void>;
}
const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [session, setSession] = useState<MeResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  async function reload() {
    setSession((await api<{ data: MeResponse }>('/auth/me')).data);
  }

  useEffect(() => {
    let cancelled = false;
    refreshAccessToken()
      .then(() => api<{ data: MeResponse }>('/auth/me'))
      .then(({ data }) => {
        if (!cancelled) setSession(data);
      })
      .catch((reason: unknown) => {
        if (!cancelled && !(reason instanceof ApiRequestError && reason.status === 401)) {
          setError('Unable to reach FlowForge. Please reload to try again.');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  async function signIn(kind: 'login' | 'register', input: unknown) {
    const result = await api<{ data: AuthResponse }>('/auth/' + kind, {
      public: true,
      method: 'POST',
      body: input,
    });
    queryClient.clear();
    setAccessToken(result.data.accessToken);
    setError('');
    await reload();
  }

  async function signOut(allDevices = false) {
    await api<void>('/auth/logout', { public: true, method: 'POST', body: { allDevices } });
    setAccessToken(undefined);
    setSession(null);
    queryClient.clear();
  }

  return (
    <AuthContext value={{ session, loading, error, reload, signIn, signOut }}>
      {children}
    </AuthContext>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error('AuthProvider is missing');
  return context;
}
