// Session restore is read-only; it never extends the eight-hour lifetime.
import { getDb, json, error } from '../_db.js';
import { sql } from 'drizzle-orm';
import { users } from '../../db/schema.js';
import { readSessionUser } from '../_session-user.js';
import { buildClearSessionCookieHeader, extractSessionAuth, isHttpsRequest, isSafeMutationFromBrowser } from '../_session-cookie.js';

export const onRequestGet: PagesFunction<{ DATABASE_URL: string }> = async ({ request, env }) => {
  const headers = { 'Cache-Control': 'no-store', Vary: 'Cookie, Authorization' };
  const isHttps = isHttpsRequest(request.headers, request.url);
  try {
    const { token } = extractSessionAuth(request.headers);
    const user = await readSessionUser(getDb(env as any), users, token);
    const response = user ? json(user) : error('Sessão expirada ou inválida. Faça login novamente.', 401);
    for (const [key, value] of Object.entries(headers)) response.headers.set(key, value);
    if (!user) response.headers.set('Set-Cookie', buildClearSessionCookieHeader(isHttps));
    return response;
  } catch {
    const response = error('Não foi possível verificar sua sessão. Tente novamente.', 503);
    for (const [key, value] of Object.entries(headers)) response.headers.set(key, value);
    return response;
  }
};

export const onRequestDelete: PagesFunction<{ DATABASE_URL: string }> = async ({ request, env }) => {
  const isHttps = isHttpsRequest(request.headers, request.url);
  try {
    const { token, viaCookie } = extractSessionAuth(request.headers);
    if (viaCookie && !isSafeMutationFromBrowser(request.headers, request.method)) {
      return error('Origem da requisição não autorizada.', 403);
    }
    const db = getDb(env as any);
    if (token) {
      await db.execute(sql`DELETE FROM sessoes WHERE id = ${token}`);
    }
    const response = json({ success: true });
    response.headers.set('Set-Cookie', buildClearSessionCookieHeader(isHttps));
    return response;
  } catch {
    return error('Não foi possível encerrar a sessão no servidor.', 503);
  }
};
