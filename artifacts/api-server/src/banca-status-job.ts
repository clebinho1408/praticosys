// artifacts/api-server/src/banca-status-job.ts
// Mantém o status das bancas atualizado sem depender de alguém abrir a tela,
// e dispara o e-mail da lista de candidatos quando a banca fecha.
import { and, eq, inArray, ne } from "drizzle-orm";
import {
  db,
  cnhbrasilRequests,
  cfcRequests,
  pcdRequests,
  examSchedules,
  examiners,
  instructors,
  vehicles,
  systemSettings,
  examLocations,
  cities,
} from "@workspace/db";
import { decryptInstructorPiiSafe } from "../../../db/pii-crypto.js";
// @ts-ignore Shared banca status rule.
import { calculateBancaStatus, bancaCloseInstant } from "../../../functions/_banca-status.js";
// @ts-ignore Shared banca-close email helper (pdfkit via import dinâmico).
import { sendBancaClosedEmail } from "../../../functions/_banca-email.js";

/** Bancas já notificadas/em envio nesta execução — evita reenvio concorrente. */
const emailedSchedules = new Set<string>();

/** Envia a lista de candidatos da banca CNH para os examinadores escalados quando a banca fecha. */
export async function maybeEmailBancaListOnClose(s: any, now: Date = new Date()): Promise<void> {
  try {
    if (!s?.id || s.type !== "COMMON") return;
    if (s.emailStatus === "SENT" || emailedSchedules.has(s.id)) return;

    // Envio somente a partir das 18:30 (horário de São Paulo) do dia útil anterior.
    const closeAt = bancaCloseInstant(s.date, s.time);
    if (!closeAt || now.getTime() < closeAt.getTime()) return;

    const candidates = await db
      .select()
      .from(cnhbrasilRequests)
      .where(and(eq(cnhbrasilRequests.scheduleId, s.id), ne(cnhbrasilRequests.status, "CANCELLED")));
    if (candidates.length === 0) return;

    const ids = Array.isArray(s.examinerIds) ? s.examinerIds.filter(Boolean) : [];
    const examinerRows = ids.length > 0
      ? await db.select().from(examiners).where(inArray(examiners.id, ids))
      : [];
    const withEmail = (examinerRows as any[])
      .filter((e) => e.email && String(e.email).includes("@"))
      .map((e) => ({
        name: e.name,
        email: String(e.email).trim(),
        registrationNumber: e.registrationNumber ?? null,
      }));
    if (withEmail.length === 0) return;

    const [settings] = await db.select().from(systemSettings).where(eq(systemSettings.id, 1)).limit(1);
    let address: string | null = (settings as any)?.defaultExamAddress ?? null;
    let cityName: string | null = null;
    if (s.locationId) {
      const [loc] = await db.select().from(examLocations).where(eq(examLocations.id, s.locationId)).limit(1);
      if (loc?.address) address = loc.address;
      if (loc?.cityId) {
        const [city] = await db.select().from(cities).where(eq(cities.id, loc.cityId)).limit(1);
        if (city?.name) cityName = city.name;
      }
    }

    const [allInstructors, allVehicles] = await Promise.all([
      db.select().from(instructors),
      db.select().from(vehicles),
    ]);
    const instructorList = await Promise.all(
      (allInstructors as any[]).map(async (inst) => {
        const dec = await decryptInstructorPiiSafe(inst, process.env as any);
        return {
          name: dec?.name ?? inst.name,
          plate: dec?.plate ?? inst.plate,
          vehicles: (allVehicles as any[]).filter((v) => v.instructorId === inst.id),
        };
      }),
    );

    emailedSchedules.add(s.id);
    const result = await sendBancaClosedEmail(
      process.env.RESEND_API_KEY ?? "",
      process.env.RESEND_FROM_EMAIL ?? "no-reply@praticosys.com.br",
      {
        code: s.code ?? null,
        date: s.date,
        time: s.time,
        agencyName: (settings as any)?.agencyName ?? null,
        logoUrl: (settings as any)?.logoUrl ?? null,
        cityName,
        address,
      },
      withEmail,
      candidates,
      instructorList,
    );

    if (!result.ok) {
      emailedSchedules.delete(s.id);
      await db
        .update(examSchedules)
        .set({ emailStatus: "ERROR", emailError: result.message })
        .where(eq(examSchedules.id, s.id));
      s.emailStatus = "ERROR";
      s.emailError = result.message;
      console.error("[banca-email] Envio falhou:", result.message);
    } else {
      const sentAt = new Date();
      await db
        .update(examSchedules)
        .set({ emailStatus: "SENT", emailError: null, emailSentAt: sentAt })
        .where(eq(examSchedules.id, s.id));
      s.emailStatus = "SENT";
      s.emailError = null;
      s.emailSentAt = sentAt;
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
    if (next !== s.status) {
      if (next === "CONCLUDED" && s.status !== "CONCLUDED") {
        for (const t of [cnhbrasilRequests, cfcRequests, pcdRequests] as any[]) {
          await db
            .update(t)
            .set({ status: "WAITING_RESULT", updatedAt: new Date() })
            .where(and(eq(t.scheduleId, s.id), eq(t.status, "SCHEDULED")));
        }
      }
      await db.update(examSchedules).set({ status: next }).where(eq(examSchedules.id, s.id));
      s.status = next;
      changed += 1;
    }
    // Envio (e nova tentativa, quando falhou) da lista ao examinador: só a partir
    // das 18:30 de São Paulo; a própria função ignora bancas já enviadas.
    if (s.status === "CLOSED" && s.emailStatus !== "SENT") {
      await maybeEmailBancaListOnClose(s, now);
    }
  }
  return changed;
}

let timer: NodeJS.Timeout | null = null;

/** Verifica o status das bancas a cada `intervalMs` (padrão: 1 minuto, para o
 *  e-mail sair às 18:30 em ponto, sem esperar o ciclo de 5 minutos). */
export function startBancaStatusJob(intervalMs = 60 * 1000): void {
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
