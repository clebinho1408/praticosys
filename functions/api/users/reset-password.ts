// functions/api/users/reset-password.ts
// Somente administradores podem resetar senhas temporárias de usuários.
// Envia automaticamente a nova senha para o e-mail cadastrado em Contato & Segurança.
import { getDb, json, error, parseBody } from '../../_db.js';
import { users } from '../../../db/schema.js';
import { eq } from 'drizzle-orm';
import { hashPassword } from '../../_password.js';
import { validPassword } from '../../_auth-security.js';
import { credentialChange } from '../../_security-transactions.js';
import { sendTemporaryPasswordEmail } from '../../_resend.js';

export const onRequestPost: PagesFunction<{ DATABASE_URL: string; RESEND_API_KEY?: string; RESEND_FROM_EMAIL?: string }> = async (context) => {
  const { request, env, data } = context as any;

  const role = data?.sessionUserRole;
  if (role !== 'ADMIN') return error('Acesso negado — apenas administradores', 403);

  try {
    const db = getDb(env as any);
    const body = await parseBody<{ id: string; password?: string }>(request);
    const { id } = body;
    if (!id) return error('ID obrigatório', 400);

    const [existing] = await db.select().from(users).where(eq(users.id, id)).limit(1);
    if (!existing) return error('Usuário não encontrado.', 404);

    const rawPassword = body.password || crypto.randomUUID();
    if (!validPassword(rawPassword)) return error('Senha temporária inválida.', 400);

    const hashedPassword = await hashPassword(rawPassword);
    const updated = await credentialChange(db, users, id, { password: hashedPassword, forcePasswordChange: true });
    if (!updated.length) return error('Usuário não encontrado.', 404);

    const { password: _p, ...safe } = updated[0] as any;

    let emailDelivery: { ok: boolean; message?: string } | null = null;
    if (safe.email) {
      const resendApiKey = env.RESEND_API_KEY;
      const resendFromEmail = env.RESEND_FROM_EMAIL || 'onboarding@resend.dev';
      if (resendApiKey) {
        emailDelivery = await sendTemporaryPasswordEmail(
          resendApiKey,
          safe.email,
          safe.name || safe.login,
          safe.login,
          rawPassword,
          'PráticoSys',
          resendFromEmail,
        );
      } else {
        emailDelivery = { ok: false, message: 'RESEND_API_KEY não configurada no servidor.' };
      }
    }

    return json({
      success: true,
      user: safe,
      temporaryPassword: rawPassword,
      emailSent: emailDelivery?.ok ?? false,
      emailTarget: safe.email || null,
      emailMessage: emailDelivery?.ok ? undefined : emailDelivery?.message,
    });
  } catch (err: any) {
    return error(err.message || 'Erro ao redefinir senha', 500);
  }
};
