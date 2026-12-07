// artifacts/api-server/src/banca-status-job.ts
// Mantém o status das bancas atualizado sem depender de alguém abrir a tela,
// e dispara o e-mail da lista de candidatos quando a banca fecha.
import { and, eq, inArray, ne } from "drizzle-orm";
import { db, cnhbrasilRequests, examSchedules, examiners } from "@workspace/db";
// @ts-ignore Shared banca status rule.
import { calculateBancaStatus } from "../../../functions/_banca-status.js";
// @ts-ignore Shared banca-close email helper (pdfkit via import dinâmico).
import { sendBancaClosedEmail } from "../../../functions/_banca-email.js";

/** Bancas já notificadas nesta execução — evita reenvio em checagens repetidas. */
const emailedSchedules = new Set<string>();

/** Envia a lista de candidatos da banca CNH para os examinadores escalados quando a banca fecha. */
export async function maybeEmailBancaListOnClose(s: any): Promise<void> {
  try {
    if (!s?.id || s.type !== "COMMON") return;
    if (emailedSchedules.has(s.id)) return;
    const candidates = await db.select().from(cnhbrasilRequests)
      .where(and(eq(cnhbrasilRequests.scheduleId, s.id), ne(cnhbrasilRequests.status, "CANCELLED")));
    if (candidates.length === 0) return;
    const ids = Array.isArray(s.examinerIds) ? s.examinerIds : [];
    const examinerRows = ids.length > 0
      ? await db.select().from(examiners).where(inArray(examiners.id, ids))
      : [];
    const withEmail = (examinerRows as any[])
      .filter((e) => e.email && String(e.email).includes("@"))
      .map((e) => ({ name: e.name, email: String(e.email) }));
    if (withEmail.length === 0) return;
    emailedSchedules.add(s.id);
    const result = await sendBancaClosedEmail(
      process.env.RESEND_API_KEY ?? "",
      process.env.RESEND_FROM_EMAIL ?? "no-reply@praticosys.com.br",
      s,
      withEmail,
      candidates,
    );
    if (!result.ok) {
      emailedSchedules.delete(s.id);
      console.error("[banca-email] Envio falhou:", result.message);
    } else {
      console.log(`[banca-email] Lista da banca ${s.code} enviada para: ${result.sentTo.join(", ")}`);
    }
  } catch (err) {
    console.error("[banca-email] Erro ao preparar/enviar lista:", err);
  }
}

/** Recalcula o status de todas as bancas e aplica as transições pendentes. */
export async function refreshBancaStatuses(now: Date = new Date()): Promise<number> {
  const schedules = await db.select().from(examSchedules);
  let changed = 0;
  for (const s of schedules) {
    const next = calculateBancaStatus(s.date, s.time, s.status, now);
    if (next === s.status) continue;
    if (next === "CONCLUDED" && s.status !== "CONCLUDED") {
      for (const t of [cnhbrasilRequests] as any[]) {
        await db.update(t)
          .set({ status: "WAITING_RESULT", updatedAt: new Date() })
          .where(and(eq(t.scheduleId, s.id), eq(t.status, "SCHEDULED")));
      }
    }
    await db.update(examSchedules).set({ status: next }).where(eq(examSchedules.id, s.id));
    s.status = next;
    changed += 1;
    if (next === "CLOSED") await maybeEmailBancaListOnClose(s);
  }
  return changed;
}

let timer: NodeJS.Timeout | null = null;

/** Verifica o status das bancas a cada `intervalMs` (padrão: 5 minutos). */
export function startBancaStatusJob(intervalMs = 5 * 60 * 1000): void {
  if (timer) return;
  const run = async () => {
    try {
      await refreshBancaStatuses();
    } catch (err) {
      console.error("[banca-status] Falha ao atualizar status das bancas:", err);
    }
  };
  void run();
  timer = setInterval(run, intervalMs);
  timer.unref?.();
  console.log(`[banca-status] Verificação automática ativa (a cada ${Math.round(intervalMs / 60000)} min).`);
}
