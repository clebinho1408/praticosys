// functions/api/vehicle-lookup.ts  →  GET /api/vehicle-lookup?plate=ABC1234
import { getDb, error } from '../_db.js';
import { consumeRateLimit, writeSecurityEvent } from '../_auth-security.js';
import { normalizeAndValidatePlate } from '../_input-validation.js';

export const onRequestGet: PagesFunction<{ DATABASE_URL?: string; DB_PROVIDER?: string; DB?: unknown }> = async ({ request, env, data }) => {
  try {
    const db = getDb(env as any);
    const network = request.headers.get('CF-Connecting-IP') ?? 'unknown';
    const userId = String((data as any)?.sessionUserId ?? 'anon');
    const allowed = await consumeRateLimit(db, [
      { key: `vehicle-lookup:user:${userId}`, maxAttempts: 30 },
      { key: `vehicle-lookup:network:${network}`, maxAttempts: 60 },
    ]);
    if (!allowed) {
      await writeSecurityEvent(db, {
        action: 'VEHICLE_LOOKUP_RATE_LIMIT',
        route: 'vehicle-lookup',
        status: 429,
        actorId: userId,
        network,
      });
      return error('Muitas consultas de placa. Aguarde alguns minutos.', 429);
    }

    const { searchParams } = new URL(request.url);
    const check = normalizeAndValidatePlate(searchParams.get('plate'));
    if (!check.ok) {
      return error(check.error, 400);
    }

    const resp = await fetch(`https://apicarros.com/v1/consulta/${check.plate}/json`, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(9000),
    });

    if (resp.status === 404) {
      return error('Placa não encontrada', 404);
    }
    if (!resp.ok) {
      return error('Serviço de consulta de veículos indisponível', 503);
    }

    const body = await resp.json();
    return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
  } catch {
    return error('Serviço de consulta de veículos indisponível', 503);
  }
};
