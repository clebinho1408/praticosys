export const SESSION_COOKIE_NAME = 'praticosys_session';
export const SESSION_TTL_SECONDS = 8 * 60 * 60;

export function parseCookieHeader(cookieHeader: string | null | undefined): Record<string, string> {
  if (!cookieHeader) return {};
  const out: Record<string, string> = {};
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (!key) continue;
    try {
      out[key] = decodeURIComponent(val);
    } catch {
      out[key] = val;
    }
  }
  return out;
}

export function extractSessionAuth(requestOrHeaders: {
  get(name: string): string | null | undefined;
}): { token: string | null; viaCookie: boolean } {
  const cookieMap = parseCookieHeader(requestOrHeaders.get('cookie'));
  const cookieToken = cookieMap[SESSION_COOKIE_NAME]?.trim();
  const authHeader = requestOrHeaders.get('authorization');
  const bearerToken = authHeader?.replace(/^Bearer\s+/i, '').trim() || null;

  if (cookieToken) {
    return { token: cookieToken, viaCookie: true };
  }
  if (bearerToken) {
    return { token: bearerToken, viaCookie: false };
  }
  return { token: null, viaCookie: false };
}

export function isHttpsRequest(headers: { get(name: string): string | null | undefined }, url?: string): boolean {
  const proto = headers.get('x-forwarded-proto')?.split(',')[0]?.trim().toLowerCase();
  if (proto) return proto === 'https';
  if (url) {
    try {
      return new URL(url).protocol === 'https:';
    } catch {}
  }
  return false;
}

export function buildSessionCookieHeader(token: string, isHttps: boolean, maxAgeSeconds = SESSION_TTL_SECONDS): string {
  const encoded = encodeURIComponent(token);
  const parts = [
    `${SESSION_COOKIE_NAME}=${encoded}`,
    'Path=/',
    'HttpOnly',
    `Max-Age=${Math.max(0, Math.floor(maxAgeSeconds))}`,
  ];
  if (isHttps) {
    // O frontend chama a API no mesmo host (/api) e o app não é embutido em
    // iframe: não há necessidade de SameSite=None. Manter Lax reduz de forma
    // estrutural a superfície de CSRF (o cookie não acompanha POST cross-site).
    parts.push('Secure', 'SameSite=Lax');
  } else {
    parts.push('SameSite=Lax');
  }
  return parts.join('; ');
}

export function buildClearSessionCookieHeader(isHttps: boolean): string {
  return buildSessionCookieHeader('', isHttps, 0);
}

export function isSafeMutationFromBrowser(
  headers: { get(name: string): string | null | undefined },
  method: string,
): boolean {
  if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(method.toUpperCase())) return true;

  const origin = headers.get('origin')?.trim();
  const host = (headers.get('x-forwarded-host') || headers.get('host'))?.split(',')[0]?.trim().toLowerCase();

  // Com Origin presente ele é a fonte de verdade: um X-Requested-With qualquer
  // NÃO pode dispensar a comparação com o host (evita bypass de CSRF caso o
  // CORS fique permissivo no futuro).
  if (origin) {
    if (!host) return false;
    try {
      return new URL(origin).host.toLowerCase() === host;
    } catch {
      return false;
    }
  }

  // Sem Origin (clientes não-navegador, ex.: scripts com Bearer token):
  // exige o marcador explícito que o cliente oficial envia.
  return Boolean(headers.get('x-requested-with')?.trim());
}
