import { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiRequestError, PRATICOSYS_SYNC_CHANNEL } from './api';
import { clearLegacyAuthStorage, EMPTY_AUTH, authenticatedState } from './authStorage';
import type { User } from '../types';

function broadcastAuthChange() {
  try {
    if (typeof BroadcastChannel !== 'undefined') {
      const ch = new BroadcastChannel(PRATICOSYS_SYNC_CHANNEL);
      ch.postMessage({ type: 'auth-changed' });
      ch.close();
    }
  } catch {}
}

export function useAuthSession() {
  const [auth, setAuth] = useState(EMPTY_AUTH);
  const [status, setStatus] = useState<'checking' | 'ready' | 'unavailable'>('checking');
  const [attempt, setAttempt] = useState(0);
  const generation = useRef(0);
  const retry = useCallback(() => setAttempt(value => value + 1), []);

  useEffect(() => {
    clearLegacyAuthStorage();
    const current = ++generation.current;
    const controller = new AbortController();
    let timeout: ReturnType<typeof setTimeout> | undefined;
    setStatus('checking');
    setAuth(EMPTY_AUTH);
    const restore = async () => {
      try {
        timeout = setTimeout(() => controller.abort(), 12_000);
        const user = await api.getSession(controller.signal);
        if (current !== generation.current || controller.signal.aborted) return;
        setAuth(authenticatedState(user));
        setStatus('ready');
      } catch (error) {
        if (current !== generation.current) return;
        if (error instanceof ApiRequestError && error.status === 401) {
          setAuth(EMPTY_AUTH);
          setStatus('ready');
        } else {
          setStatus('unavailable');
        }
      } finally {
        clearTimeout(timeout);
      }
    };
    void restore();
    return () => {
      ++generation.current;
      clearTimeout(timeout);
      controller.abort();
    };
  }, [attempt]);

  useEffect(() => {
    const expired = () => {
      ++generation.current;
      clearLegacyAuthStorage();
      setAuth(EMPTY_AUTH);
      setStatus('ready');
    };
    const online = () => {
      if (status === 'unavailable') retry();
    };
    let ch: BroadcastChannel | null = null;
    try {
      if (typeof BroadcastChannel !== 'undefined') {
        ch = new BroadcastChannel(PRATICOSYS_SYNC_CHANNEL);
        ch.onmessage = (event) => {
          if (event.data?.type === 'auth-changed') retry();
        };
      }
    } catch {}
    window.addEventListener('praticosys:session-expired', expired);
    window.addEventListener('online', online);
    return () => {
      window.removeEventListener('praticosys:session-expired', expired);
      window.removeEventListener('online', online);
      try { ch?.close(); } catch {}
    };
  }, [retry, status]);

  const handleLogin = (userWithOptionalToken: User & { sessionToken?: string }) => {
    const { sessionToken: _ignored, ...user } = userWithOptionalToken;
    clearLegacyAuthStorage();
    ++generation.current;
    setAuth(authenticatedState(user));
    setStatus('ready');
    broadcastAuthChange();
  };

  const handleLogout = () => {
    const pending = api.logout();
    clearLegacyAuthStorage();
    ++generation.current;
    setAuth(EMPTY_AUTH);
    setStatus('ready');
    broadcastAuthChange();
    void pending.catch(() => {
      window.alert('Você saiu deste aparelho, mas não foi possível confirmar o encerramento no servidor. A sessão continuará sujeita à expiração normal.');
    });
  };

  return { auth, status, retry, handleLogin, handleLogout };
}
