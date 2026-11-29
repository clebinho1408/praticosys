import { type AuthState, type User } from '../types';

export const AUTH_STORAGE_KEY = 'praticosys_auth';
export const EMPTY_AUTH: AuthState = { user: null, token: null, isAuthenticated: false };

export function clearLegacyAuthStorage(): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(AUTH_STORAGE_KEY);
    }
  } catch {}
}

export function authenticatedState(user: User): AuthState {
  const { password: _password, ...safe } = user;
  return { user: safe, token: null, isAuthenticated: true };
}
