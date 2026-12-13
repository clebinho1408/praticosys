// functions/api/access-logs.ts  →  GET /api/access-logs
import { getDb, json, error } from '../_db.js';
import { sql } from 'drizzle-orm';

export const onRequest: PagesFunction<{ DATABASE_URL: string }> = async ({ request, env }) => {
  if (request.method !== 'GET') return error('Method Not Allowed', 405);
  try {
    const db = getDb(env as any);

    // Garante tabela de sessões/logs de acesso
    await db.execute(sql`
      CREATE TABLE IF NOT EXISTS sessoes (
        id text PRIMARY KEY,
        usuario_id text NOT NULL,
        expira_em timestamp NOT NULL,
        criado_em timestamp DEFAULT now()
      )
    `).catch(() => {});

    // Retorna sessões dos últimos 30 dias com dados do usuário (nome, login, perfil)
    const rows = await db.execute(sql`
      SELECT 
        s.id AS session_id,
        s.criado_em AS login_at,
        s.expira_em AS expires_at,
        u.id AS user_id,
        u.nome AS user_name,
        u.login AS user_login,
        u.perfil AS user_role,
        CASE 
          WHEN s.expira_em > NOW() THEN 'Conectado'
          ELSE 'Desconectado'
        END AS status
      FROM sessoes s
      JOIN usuarios u ON u.id = s.usuario_id
      WHERE s.criado_em >= NOW() - INTERVAL '30 days'
      ORDER BY s.criado_em DESC
      LIMIT 200
    `);

    const list = ((rows as any).rows ?? rows) as any[];
    return json(list);
  } catch (e: any) {
    return error(e.message ?? 'Erro interno', 500);
  }
};
