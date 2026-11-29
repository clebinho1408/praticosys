import { sql } from 'drizzle-orm';
import { AUTH_SECURITY_DDL } from '../db/auth-security-migration.js';

async function sha256Hex(input: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
  return Array.from(new Uint8Array(buf), b => b.toString(16).padStart(2, '0')).join('');
}

export function timingSafeEqualStr(a: unknown, b: unknown): boolean {
  if (typeof a !== 'string' || typeof b !== 'string' || !a.length || !b.length) return false;
  const enc = new TextEncoder();
  const ba = enc.encode(a);
  const bb = enc.encode(b);
  const maxLen = Math.max(ba.length, bb.length);
  let diff = ba.length ^ bb.length;
  for (let i = 0; i < maxLen; i++) {
    diff |= (i < ba.length ? ba[i] : 0) ^ (i < bb.length ? bb[i] : 0);
  }
  return diff === 0;
}

export async function consumeRateLimit(
  db: any,
  buckets: Array<{ key: string; maxAttempts: number }>,
  windowMs = 600_000,
): Promise<boolean> {
  const window = Math.floor(Date.now() / windowMs);
  if (!db.$d1) await db.execute(sql.raw(AUTH_SECURITY_DDL));
  for (const { key, maxAttempts } of buckets) {
    const id = await sha256Hex(key);
    const result = await db.execute(sql`
      INSERT INTO limites_autenticacao (id, janela, tentativas) VALUES (${id}, ${window}, 1)
      ON CONFLICT (id) DO UPDATE SET
        tentativas = CASE WHEN limites_autenticacao.janela = ${window} THEN limites_autenticacao.tentativas + 1 ELSE 1 END,
        janela = ${window}
      RETURNING tentativas
    `);
    const rows = result.rows ?? result;
    if (Number(rows[0]?.tentativas) > maxAttempts) return false;
  }
  await db.execute(sql`DELETE FROM limites_autenticacao WHERE janela < ${window - 2}`);
  return true;
}

/** Fixed windows stored in the database, not in a Worker/process. No account-wide
 * lock: an attacker on another network cannot lock the victim's account. */
export async function consumeAuthAttempt(db: any, network: string, login: unknown, purpose = 'password') {
  return consumeRateLimit(db, [
    { key: `${purpose}:network:${network}`, maxAttempts: 100 },
    { key: `${purpose}:pair:${network}:${String(login).toLowerCase()}`, maxAttempts: 10 },
  ]);
}

let _secAuditTableReady = false;

export async function writeSecurityEvent(
  db: any,
  event: {
    action: string;
    route: string;
    status: number;
    actorId?: string | null;
    actorRole?: string | null;
    network?: string | null;
    detail?: string | null;
  },
): Promise<void> {
  try {
    if (!db.$d1 && !_secAuditTableReady) {
      await db.execute(sql`
        CREATE TABLE IF NOT EXISTS logs_auditoria (
          id text PRIMARY KEY,
          usuario_id text,
          nome_usuario text,
          perfil_usuario text,
          acao text NOT NULL,
          entidade text NOT NULL,
          entidade_id text,
          detalhes jsonb,
          criado_em timestamp DEFAULT now()
        )
      `);
      _secAuditTableReady = true;
    }
    const id = crypto.randomUUID();
    const ipHash = event.network ? (await sha256Hex(`ip:${event.network}`)).slice(0, 16) : null;
    const detailsJson = JSON.stringify({
      route: event.route,
      status: event.status,
      ipHash,
      detail: event.detail ? String(event.detail).slice(0, 200) : null,
    });
    await db.execute(sql`
      INSERT INTO logs_auditoria (id, usuario_id, nome_usuario, perfil_usuario, acao, entidade, entidade_id, detalhes, criado_em)
      VALUES (
        ${id},
        ${event.actorId ?? null},
        ${null},
        ${event.actorRole ?? null},
        ${event.action},
        ${'SECURITY_EVENT'},
        ${event.route},
        ${detailsJson}::jsonb,
        now()
      )
    `);
  } catch {
    // Logging de segurança não pode derrubar a resposta de erro ao cliente.
  }
}

export const invalidCredentials = 'Login ou senha inválidos.';
export function validPassword(value: unknown): value is string {
  // bcrypt uses at most 72 bytes. Reject rather than silently truncating.
  return typeof value === 'string' && value.trim().length >= 6 &&
    new TextEncoder().encode(value).length <= 72 && !/^\$2[aby]\$/.test(value);
}


