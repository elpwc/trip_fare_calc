'use client';

import { createContext, useContext, useEffect, useMemo, useState } from 'react';
import * as auth from './auth';
import type { AuthUser } from './auth';
import { startOnboarding } from '@/src/utils/onboarding/storage';

type AuthContextType = {
  user: AuthUser | null;
  token: string | null;
  loading: boolean;
  error?: string;
  login: (email: string, password: string) => Promise<void>;
  register: (email: string, name: string, password: string, code: string) => Promise<void>;
  logout: () => void;
  refreshUser: () => Promise<void>;
  changePassword: (oldPassword: string, newPassword: string) => Promise<void>;
  updateName: (name: string) => Promise<void>;
  updateEmail: (email: string, oldPassword: string, code: string) => Promise<void>;
  registerEmail: (email: string, changeEmail?: boolean) => Promise<void>;
};

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [token, setToken] = useState<string | null>(() => auth.getToken());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | undefined>(undefined);

  useEffect(() => {
    function onStorage(event: StorageEvent) {
      if (!event.key || event.key === 'tripFareCalc_token') window.location.reload();
    }
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  useEffect(() => {
    let active = true;
    async function loadProfile() {
      if (!token) {
        setUser(null);
        setLoading(false);
        return;
      }

      try {
        const profile = await auth.fetchProfile();
        if (active) setUser(profile);
      } catch {
        if (active) setError('NETWORK_ERROR');
      } finally {
        setLoading(false);
      }
    }

    loadProfile();
    return () => { active = false; };
  }, [token]);

  const login = async (email: string, password: string) => {
    setLoading(true);
    setError(undefined);

    try {
      const result = await auth.login(email, password);
      setToken(result.token);
      setUser(result.user);
    } catch (err) {
      throw err;
    } finally {
      setLoading(false);
    }
  };

  const register = async (email: string, name: string, password: string, code: string) => {
    setLoading(true);
    setError(undefined);

    try {
      const result = await auth.register(email, name, password, code);
      setToken(result.token);
      setUser(result.user);
      startOnboarding(result.user.id);
    } catch (err) {
      throw err;
    } finally {
      setLoading(false);
    }
  };

  const logout = () => {
    auth.logout();
    setToken(null);
    setUser(null);
  };

  const refreshUser = async () => {
    setLoading(true);
    try {
      const profile = await auth.fetchProfile();
      setUser(profile);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  const changePassword = async (oldPassword: string, newPassword: string) => {
    await auth.changePassword(oldPassword, newPassword);
    setToken(auth.getToken());
  };

  const updateName = async (name: string) => {
    const result = await auth.updateName(name);
    setUser(result.user);
  };

  const updateEmail = async (email: string, oldPassword: string, code: string) => {
    const result = await auth.updateEmail(email, oldPassword, code);
    setToken(auth.getToken());
    setUser(result.user);
  };

  const registerEmail = async (email: string, changeEmail?: boolean) => {
    await auth.registerEmail(email, changeEmail);
  };

  const contextValue = useMemo(
    () => ({
      user,
      token,
      loading,
      error,
      login,
      register,
      logout,
      refreshUser,
      changePassword,
      updateName,
      updateEmail,
      registerEmail,
    }),
    [user, token, loading, error]
  );

  return <AuthContext.Provider value={contextValue}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within AuthProvider');
  }
  return context;
}
