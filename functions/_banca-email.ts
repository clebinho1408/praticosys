// functions/_banca-email.ts
// Envio automático, via Resend, da lista de candidatos da banca para os
// examinadores escalados quando a banca fecha (status CLOSED).
// Consumido pelo servidor Express (artifacts/api-server/src/routes/praticosys.ts).
// O PDF é gerado com pdfkit via import dinâmico: se a dependência faltar,
// apenas este recurso falha (log de erro), sem quebrar o boot do servidor.

export interface BancaCloseScheduleInfo {
  code?: string | null;
  date: string;
  time: string;
}

export interface BancaCloseExaminer {
  name: string;
  email: string;
}

export interface BancaCloseCandidate {
  studentName?: string | null;
  socialName?: string | null;
  cpf?: string | null;
  city?: string | null;
  instructor?: string | null;
  vehiclePlate?: string | null;
  scheduledCategory?: string | null;
  intendedCategory?: string | null;
  semDuploComando?: boolean | null;
}

export type BancaEmailResult =
  | { ok: true; sentTo: string[] }
  | { ok: false; message: string };

const fmtDate = (dateStr: string): string => {
  const [y, m, d] = String(dateStr).split("T")[0].split("-");
  return y && m && d ? `${d}/${m}/${y}` : String(dateStr);
};

const escHtml = (s: unknown): string =>
  String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

const candidateCategory = (c: BancaCloseCandidate): string =>
  (c.scheduledCategory || c.intendedCategory || "OUTROS").toUpperCase();

const sortedCandidates = (candidates: BancaCloseCandidate[]) =>
  [...candidates].sort((a, b) => {
    const nameA = (a.socialName || a.studentName || "").toUpperCase();
    const nameB = (b.socialName || b.studentName || "").toUpperCase();
    return nameA.localeCompare(nameB, "pt-BR");
  });

async function loadPdfkit(): Promise<any> {
  // @ts-ignore pdfkit não publica tipos; import dinâmico de módulo CJS.
  const mod: any = await import("pdfkit");
  return mod.default ?? mod;
}

async function buildBancaPdf(
  schedule: BancaCloseScheduleInfo,
  examiners: BancaCloseExaminer[],
  candidates: BancaCloseCandidate[],
): Promise<Buffer> {
  const PDFDocument = await loadPdfkit();
  const doc = new PDFDocument({
    size: "A4",
    margins: { top: 40, bottom: 40, left: 40, right: 40 },
    bufferPages: true,
    info: { Title: `Lista de candidatos — Banca ${schedule.code ?? ""}` },
  });
  const chunks: Buffer[] = [];
  doc.on("data", (c: Buffer) => chunks.push(c));
  const finished = new Promise<Buffer>((resolve, reject) => {
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
  });

  const title = schedule.code ? `Banca ${schedule.code}` : "Banca";
  doc.font("Helvetica-Bold").fontSize(15).text("PRÁTICOSYS — LISTA DE CANDIDATOS", { align: "center" });
  doc.moveDown(0.6);
  doc.font("Helvetica-Bold").fontSize(11).text(`${title} — ${fmtDate(schedule.date)} às ${schedule.time}`);
  doc.font("Helvetica").fontSize(10)
    .text(`Examinadores: ${examiners.map(e => e.name).join(", ") || "-"}`)
    .text(`Total de candidatos: ${candidates.length}`);
  doc.moveDown(0.8);

  const sorted = sortedCandidates(candidates);
  const cats = [...new Set(sorted.map(candidateCategory))].sort((a, b) => {
    const order = ["A", "B", "C", "D", "E"];
    const ia = order.indexOf(a);
    const ib = order.indexOf(b);
    return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
  });
  for (const cat of cats) {
    const list = sorted.filter(c => candidateCategory(c) === cat);
    doc.font("Helvetica-Bold").fontSize(11).text(`Categoria ${cat} — ${list.length} candidato(s)`);
    doc.moveDown(0.2);
    list.forEach((c, idx) => {
      const name = (c.socialName || c.studentName || "-").toUpperCase();
      const detail = [
        c.cpf ? `CPF: ${c.cpf}` : null,
        c.city ? `Cidade: ${c.city}` : null,
        c.instructor ? `Instrutor: ${c.instructor}` : null,
        c.vehiclePlate ? `Veículo: ${c.vehiclePlate}` : null,
        c.semDuploComando ? "SDC" : null,
      ].filter(Boolean).join(" · ");
      doc.font("Helvetica").fontSize(9.5).text(`${idx + 1}. ${name}${detail ? ` — ${detail}` : ""}`, { lineGap: 2 });
    });
    doc.moveDown(0.6);
  }

  doc.end();
  return finished;
}

function buildHtmlBody(
  schedule: BancaCloseScheduleInfo,
  examiners: BancaCloseExaminer[],
  candidates: BancaCloseCandidate[],
): string {
  const title = schedule.code ? `Banca ${schedule.code}` : "Banca";
  const rows = sortedCandidates(candidates).map((c, i) => `
      <tr>
        <td style="text-align:center;">${i + 1}</td>
        <td>${escHtml((c.socialName || c.studentName || "-").toUpperCase())}</td>
        <td>${escHtml(c.cpf || "-")}</td>
        <td style="text-align:center;">${escHtml(candidateCategory(c))}</td>
        <td>${escHtml(c.city || "-")}</td>
        <td>${escHtml(c.instructor || "-")}${c.vehiclePlate ? ` (${escHtml(c.vehiclePlate)})` : ""}${c.semDuploComando ? " · SDC" : ""}</td>
      </tr>`).join("");
  return `<!doctype html>
<html lang="pt-BR"><body style="font-family:sans-serif;max-width:720px;margin:0 auto;padding:24px;">
  <h2 style="color:#1e40af;margin-bottom:8px;">${escHtml(title)} — ${escHtml(fmtDate(schedule.date))} às ${escHtml(schedule.time)}</h2>
  <p style="color:#374151;margin:4px 0;"><strong>Examinadores:</strong> ${escHtml(examiners.map(e => e.name).join(", ") || "-")}</p>
  <p style="color:#374151;margin:4px 0;"><strong>Total de candidatos:</strong> ${candidates.length}</p>
  <p style="color:#6b7280;font-size:0.875rem;">A lista completa está no PDF em anexo.</p>
  <table style="width:100%;border-collapse:collapse;margin-top:16px;font-size:0.875rem;">
    <thead><tr style="background:#eff6ff;border-bottom:2px solid #bfdbfe;">
      <th style="padding:8px;">#</th><th style="padding:8px;">Nome</th><th style="padding:8px;">CPF</th>
      <th style="padding:8px;">Cat.</th><th style="padding:8px;">Cidade</th><th style="padding:8px;">Instrutor / Veículo</th>
    </tr></thead>
    <tbody>${rows}</tbody>
  </table>
  <hr style="margin:24px 0;border:none;border-top:1px solid #e5e7eb;" />
  <p style="color:#9ca3af;font-size:0.75rem;">Enviado automaticamente pelo PráticoSys ao fechar a banca.</p>
</body></html>`;
}

export async function sendBancaClosedEmail(
  apiKey: string,
  fromEmail: string,
  schedule: BancaCloseScheduleInfo,
  examiners: BancaCloseExaminer[],
  candidates: BancaCloseCandidate[],
): Promise<BancaEmailResult> {
  if (!apiKey) return { ok: false, message: "RESEND_API_KEY não configurada." };
  const uniqueTo = [...new Set(examiners.map(e => e.email.trim()).filter(Boolean))];
  if (uniqueTo.length === 0) return { ok: true, sentTo: [] };

  const subject = `[PráticoSys] Lista de candidatos — ${schedule.code ? `Banca ${schedule.code}` : "Banca"} — ${fmtDate(schedule.date)} ${schedule.time}`;

  let pdf: Buffer;
  try {
    pdf = await buildBancaPdf(schedule, examiners, candidates);
  } catch (cause) {
    console.error("[banca-email] Falha ao gerar PDF", { error: cause instanceof Error ? cause.message : "unknown" });
    return { ok: false, message: "Falha ao gerar o PDF da lista." };
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15_000);
  try {
    const resp = await fetch("https://api.resend.com/emails", {
      method: "POST",
      signal: controller.signal,
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: `PráticoSys <${fromEmail}>`,
        to: uniqueTo,
        subject,
        html: buildHtmlBody(schedule, examiners, candidates),
        attachments: [
          {
            filename: `lista-candidatos-banca-${String(schedule.code ?? "banca").replace(/[^A-Za-z0-9_-]/g, "")}.pdf`,
            content: pdf.toString("base64"),
          },
        ],
      }),
    });
    if (!resp.ok) {
      console.error("[banca-email] Resend recusou o envio", { status: resp.status });
      return { ok: false, message: `Resend recusou o envio (status ${resp.status}).` };
    }
    return { ok: true, sentTo: uniqueTo };
  } catch (cause) {
    const timedOut = controller.signal.aborted;
    console.error("[banca-email] Falha ao chamar o Resend", { reason: timedOut ? "timeout" : "network_error" });
    return {
      ok: false,
      message: timedOut ? "Timeout ao enviar o e-mail." : "Não foi possível conectar ao Resend.",
    };
  } finally {
    clearTimeout(timeout);
  }
}