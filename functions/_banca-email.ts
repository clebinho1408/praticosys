// functions/_banca-email.ts
// Envio automático, via Resend, da lista de candidatos da banca para os
// examinadores escalados quando a banca fecha (status CLOSED).
//
// O PDF segue o modelo institucional "LISTA DE CANDIDATOS DO EXAME PRÁTICO":
//  - A4 retrato, margens ~10 mm, fundo branco, fonte sem serifa, somente preto.
//  - Cabeçalho: logomarca à esquerda + 2 linhas (15 pt / 18 pt, negrito, caixa alta)
//    e linha horizontal de 2 pt.
//  - Faixa BANCA / DATA / HORA / EXAMINADORES (10,5 pt, rótulos em negrito) + linha.
//  - Tabelas por categoria (# 4%, CPF 15%, NOME 40%, FALT. 7,5%, APTO 7,5%,
//    INAP. 7,5%, OBS. 18,5%), bordas pretas contínuas, sem zebrado.
//  - Quadradinhos 2,5 × 2,5 mm para marcação manual; OBS. vazia.
//  - Assinatura do examinador (linha de 100 mm) após 25 mm da última tabela.
//  - Rodapé fixo com linha de 2 pt e IMPRESSÃO em America/Sao_Paulo.
//  - Cabeçalho institucional e cabeçalho de tabela repetidos nas páginas extras.
import { decryptFieldSafe } from "../db/pii-crypto.js";

export interface BancaCloseScheduleInfo {
  code?: string | null;
  date: string;
  time: string;
  agencyName?: string | null;
  logoUrl?: string | null;
  cityName?: string | null;
  address?: string | null;
}

export interface BancaCloseExaminer {
  name: string;
  email: string;
  registrationNumber?: string | null;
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

const MM = 72 / 25.4; // 1 mm em pontos

const BLACK = "#000000";
const CATEGORY_COLOR = "#253140";
const SUBTITLE_GRAY = "#404040";

const fmtDate = (dateStr: string): string => {
  const [y, m, d] = String(dateStr).split("T")[0].split("-");
  return y && m && d ? `${d}/${m}/${y}` : String(dateStr);
};

const weekdayLabel = (dateStr: string): string => {
  const clean = String(dateStr ?? "").split("T")[0];
  if (!/^\d{4}-\d{2}-\d{2}$/.test(clean)) return "";
  const date = new Date(`${clean}T12:00:00`);
  if (Number.isNaN(date.getTime())) return "";
  try {
    return new Intl.DateTimeFormat("pt-BR", { weekday: "long" }).format(date);
  } catch {
    return "";
  }
};

/** Data/hora da emissão no fuso de São Paulo: DD/MM/AAAA, HH:MM:SS */
const printStamp = (): string => {
  try {
    return new Intl.DateTimeFormat("pt-BR", {
      timeZone: "America/Sao_Paulo",
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
    }).format(new Date());
  } catch {
    return new Date().toLocaleString("pt-BR");
  }
};

/** CPF com 11 dígitos, sem pontuação, preservando zeros à esquerda. */
const cpfDigits = (value: unknown): string => {
  const digits = String(value ?? "").replace(/\D/g, "");
  return digits ? digits.padStart(11, "0") : "-";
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

/** Nome do instrutor | Placa: XXX (linha secundária da célula de nome). */
const instructorLine = (c: BancaCloseCandidate): string => {
  const parts: string[] = [];
  if (c.instructor) parts.push(String(c.instructor).toUpperCase());
  if (c.vehiclePlate) parts.push(`PLACA: ${String(c.vehiclePlate).toUpperCase()}`);
  let line = parts.join(" | ");
  if (c.semDuploComando && (c.scheduledCategory || c.intendedCategory || "").toUpperCase().includes("B")) {
    line = line ? `${line} | SDC` : "SDC";
  }
  return line;
};

async function loadPdfkit(): Promise<any> {
  // @ts-ignore pdfkit não publica tipos; import dinâmico de módulo CJS.
  const mod: any = await import("pdfkit");
  return mod.default ?? mod;
}

async function fetchLogo(logoUrl?: string | null): Promise<Buffer | null> {
  if (!logoUrl) return null;
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);
    const resp = await fetch(logoUrl, { signal: controller.signal });
    clearTimeout(timeout);
    if (!resp.ok) return null;
    return Buffer.from(await resp.arrayBuffer());
  } catch {
    return null;
  }
}

/** Reduz o tamanho da fonte até o texto caber em UMA linha (nunca quebra). */
function fitSize(doc: any, text: string, font: string, preferred: number, min: number, maxWidth: number): number {
  let size = preferred;
  while (size > min) {
    doc.font(font).fontSize(size);
    if (doc.widthOfString(text) <= maxWidth) return size;
    size -= 0.5;
  }
  return min;
}

/** Corta o texto com reticências para caber na largura disponível. */
function fit(doc: any, text: string, font: string, size: number, maxWidth: number): string {
  doc.font(font).fontSize(size);
  if (doc.widthOfString(text) <= maxWidth) return text;
  let out = text;
  while (out.length > 1 && doc.widthOfString(`${out}…`) > maxWidth) out = out.slice(0, -1);
  return `${out}…`;
}

// ─────────────────────────── PDF institucional ───────────────────────────

export async function buildBancaPdf(
  schedule: BancaCloseScheduleInfo,
  examiners: BancaCloseExaminer[],
  candidates: BancaCloseCandidate[],
): Promise<Buffer> {
  const PDFDocument = await loadPdfkit();
  const doc = new PDFDocument({
    size: "A4",
    margins: { top: 0, bottom: 0, left: 0, right: 0 },
    bufferPages: true,
    info: {
      Title: "LISTA DE CANDIDATOS DO EXAME PRÁTICO",
      Author: "PráticoSys",
      Subject: `Banca ${schedule.code ?? ""}`.trim(),
    },
  });

  const chunks: Buffer[] = [];
  doc.on("data", (c: Buffer) => chunks.push(c));
  const finished = new Promise<Buffer>((resolve, reject) => {
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
  });

  const PW = doc.page.width;
  const PH = doc.page.height;
  const M = 10 * MM; // margem lateral ~10 mm
  const CW = PW - 2 * M; // largura útil

  const FOOTER_LINE_Y = PH - 42;
  const BODY_BOTTOM = FOOTER_LINE_Y - 6;

  const title1 = schedule.cityName
    ? `AGÊNCIA REGIONAL DO DETRAN DE ${String(schedule.cityName).toUpperCase()} - CNH`
    : (schedule.agencyName ? String(schedule.agencyName).toUpperCase() : "AGÊNCIA REGIONAL DO DETRAN - CNH");
  const title2 = "LISTA DE CANDIDATOS DO EXAME PRÁTICO";
  const wd = weekdayLabel(schedule.date);

  // Logo carregada uma única vez (mantém proporções e qualidade).
  const logoBuffer = await fetchLogo(schedule.logoUrl);
  let logoImg: any = null;
  if (logoBuffer) {
    try { logoImg = doc.openImage(logoBuffer); } catch { logoImg = null; }
  }

  const drawFooter = (): void => {
    doc.save();
    doc.lineWidth(2).strokeColor(BLACK).moveTo(M, FOOTER_LINE_Y).lineTo(PW - M, FOOTER_LINE_Y).stroke();
    doc.font("Helvetica-Bold").fontSize(7.5).fillColor(BLACK);
    doc.text("SISTEMA DE GESTÃO DE EXAME PRÁTICO - PRÁTICOSYS", M, FOOTER_LINE_Y + 5, {
      lineBreak: false,
    });
    doc.text(`IMPRESSÃO: ${printStamp()}`, M, FOOTER_LINE_Y + 5, {
      width: CW,
      align: "right",
      lineBreak: false,
    });
    doc.restore();
  };

  /** Cabeçalho institucional; retorna o y logo abaixo da linha de 2 pt. */
  const drawHeader = (): number => {
    const topY = M;
    const logoH = 38;
    let logoW = 0;

    if (logoImg) {
      const naturalW = (logoImg.width / logoImg.height) * logoH;
      const maxW = 130;
      if (naturalW > maxW) {
        logoW = maxW;
        doc.image(logoImg, M, topY + 4, { width: logoW });
      } else {
        logoW = naturalW;
        doc.image(logoImg, M, topY + 4, { height: logoH });
      }
    }

    const tx = M + (logoW > 0 ? logoW + 12 : 0);
    const tw = PW - M - tx;
    // Títulos sempre em UMA única linha: reduz a fonte até caber (nunca quebra "CNH").
    const size1 = fitSize(doc, title1, "Helvetica-Bold", 15, 8, tw);
    doc.font("Helvetica-Bold").fontSize(size1).fillColor(BLACK)
      .text(title1, tx, topY + 5, { width: tw, align: "left", lineBreak: false });

    const size2 = fitSize(doc, title2, "Helvetica-Bold", 18, 11, tw);
    doc.font("Helvetica-Bold").fontSize(size2).fillColor(BLACK)
      .text(title2, tx, topY + 24, { width: tw, align: "left", lineBreak: false });

    const lineY = topY + 50;
    doc.lineWidth(2).strokeColor(BLACK).moveTo(M, lineY).lineTo(PW - M, lineY).stroke();
    return lineY + 2;
  };

  /** Faixa BANCA / DATA / HORA / EXAMINADORES + linha de fechamento. */
  const drawBancaInfo = (y: number): number => {
    const size = 10.5;
    const fields = [
      { label: "BANCA: ", value: schedule.code ?? "-", w: CW * 0.16 },
      { label: "DATA: ", value: `${fmtDate(schedule.date)}${wd ? ` (${wd})` : ""}`, w: CW * 0.30 },
      { label: "HORA: ", value: schedule.time, w: CW * 0.14 },
      { label: "EXAMINADORES: ", value: examiners.map(e => e.name).join(", ") || "-", w: CW * 0.40 },
    ];

    const ty = y + 4;
    let x = M;
    for (const f of fields) {
      doc.font("Helvetica-Bold").fontSize(size).fillColor(BLACK)
        .text(f.label, x, ty, { lineBreak: false });
      const labelW = doc.widthOfString(f.label);
      doc.font("Helvetica").fontSize(size).fillColor(BLACK)
        .text(f.value, x + labelW, ty, { width: Math.max(10, f.w - labelW), lineBreak: false });
      x += f.w;
    }

    const lineY = ty + 15;
    doc.lineWidth(2).strokeColor(BLACK).moveTo(M, lineY).lineTo(PW - M, lineY).stroke();
    return lineY + 2;
  };

  const drawCategoryTitle = (y: number, label: string): number => {
    doc.font("Helvetica-Bold").fontSize(10.5).fillColor(CATEGORY_COLOR)
      .text(label, M, y + 6, { lineBreak: false });
    const lineY = y + 20;
    doc.lineWidth(1).strokeColor(BLACK).moveTo(M, lineY).lineTo(PW - M, lineY).stroke();
    doc.fillColor(BLACK);
    return lineY + 3;
  };

  // Larguras conforme especificação (somam 100% da largura útil).
  const widths = [0.04, 0.15, 0.40, 0.075, 0.075, 0.075, 0.185].map(p => CW * p);
  const labels = ["#", "CPF", "NOME DO CANDIDATO", "FALT.", "APTO", "INAP.", "OBS."];
  const centers = [true, false, false, true, true, true, false];

  const drawTableHeader = (y: number): number => {
    const h = 14;
    let x = M;
    doc.lineWidth(1).strokeColor(BLACK);
    for (let i = 0; i < widths.length; i++) {
      doc.rect(x, y, widths[i], h).stroke();
      doc.font("Helvetica-Bold").fontSize(6.5).fillColor(BLACK)
        .text(labels[i], x + 2, y + 4.5, {
          width: widths[i] - 4,
          align: centers[i] ? "center" : "left",
          lineBreak: false,
        });
      x += widths[i];
    }
    return y + h;
  };

  const ROW_H = 7 * MM; // ~7 mm
  const BOX = 2.5 * MM; // ~2,5 mm

  const drawRow = (y: number, c: BancaCloseCandidate, index: number): void => {
    const x0 = M;
    doc.lineWidth(1).strokeColor(BLACK);

    // Bordas de todas as células
    let x = x0;
    for (const w of widths) {
      doc.rect(x, y, w, ROW_H).stroke();
      x += w;
    }

    // #
    doc.font("Helvetica-Bold").fontSize(7.5).fillColor(BLACK)
      .text(String(index + 1), x0, y + (ROW_H - 8) / 2, {
        width: widths[0], align: "center", lineBreak: false,
      });

    // CPF
    const cpfX = x0 + widths[0];
    doc.font("Helvetica-Bold").fontSize(7.5)
      .text(cpfDigits(c.cpf), cpfX + 2, y + (ROW_H - 8) / 2, {
        width: widths[1] - 4, lineBreak: false,
      });

    // Nome (2 linhas) + instrutor | placa
    const nameX = cpfX + widths[1];
    const nameW = widths[2] - 4;
    const nameText = fit(
      doc,
      (c.socialName || c.studentName || "-").toUpperCase(),
      "Helvetica-Bold",
      8,
      nameW,
    );
    doc.font("Helvetica-Bold").fontSize(8).fillColor(BLACK)
      .text(nameText, nameX + 2, y + 3, { width: nameW, lineBreak: false });

    const detail = instructorLine(c);
    if (detail) {
      // Nome completo do instrutor + " | PLACA: XXX" — reduz a fonte até caber
      // inteiro (só trunca em último caso), garantindo o nome completo na linha.
      const detailSize = fitSize(doc, detail, "Helvetica", 6.5, 4.5, nameW);
      const detailText = fit(doc, detail, "Helvetica", detailSize, nameW);
      doc.font("Helvetica").fontSize(detailSize).fillColor(SUBTITLE_GRAY)
        .text(detailText, nameX + 2, y + 12, { width: nameW, lineBreak: false });
      doc.fillColor(BLACK);
    }

    // Quadradinhos de marcação (FALT. / APTO / INAP.)
    for (let i = 3; i <= 5; i++) {
      const cellX = x0 + widths.slice(0, i).reduce((a, b) => a + b, 0);
      const cx = cellX + (widths[i] - BOX) / 2;
      const cy = y + (ROW_H - BOX) / 2;
      doc.save();
      doc.lineWidth(0.8).strokeColor(BLACK);
      doc.roundedRect(cx, cy, BOX, BOX, 1).stroke();
      doc.restore();
    }

    // OBS. permanece vazia para anotação manual.
  };

  // ── Montagem do documento ──
  let y = M;
  y = drawHeader();
  drawFooter();
  y = drawBancaInfo(y);

  const sorted = sortedCandidates(candidates);
  const order = ["A", "B", "C", "D", "E"];
  const categories = [...new Set(sorted.map(candidateCategory))].sort((a, b) => {
    const ia = order.indexOf(a);
    const ib = order.indexOf(b);
    return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
  });

  const newPage = (): number => {
    doc.addPage();
    const top = drawHeader();
    drawFooter();
    return drawBancaInfo(top);
  };

  for (const category of categories) {
    const list = sorted.filter(c => candidateCategory(c) === category);
    // Evita título isolado no fim da página (título + cabeçalho + 2 linhas).
    if (y + 23 + 14 + 2 * ROW_H > BODY_BOTTOM) y = newPage();

    y = drawCategoryTitle(y, `Categoria ${category} — ${list.length} candidato(s)`);
    y = drawTableHeader(y);

    for (let i = 0; i < list.length; i++) {
      if (y + ROW_H > BODY_BOTTOM) {
        y = newPage();
        y = drawTableHeader(y); // repete o cabeçalho da tabela
      }
      drawRow(y, list[i], i);
      y += ROW_H;
    }
    y += 10;
  }

  // ── Assinatura(s) do examinador: 25 mm após a última tabela ──
  const signGap = 25 * MM;
  const perSignature = 46;
  const needed = signGap + perSignature * Math.max(1, examiners.length);
  if (y + needed > BODY_BOTTOM) y = newPage();
  y += signGap;

  const signW = 100 * MM; // 100 mm
  const signX = M + (CW - signW) / 2;
  const signers = examiners.length > 0 ? examiners : [];
  signers.forEach((ex, idx) => {
    const ly = y + idx * perSignature;
    doc.lineWidth(2).strokeColor(BLACK).moveTo(signX, ly).lineTo(signX + signW, ly).stroke();
    const label = (ex.registrationNumber ? `${ex.registrationNumber} - ${ex.name}` : ex.name).toUpperCase();
    doc.font("Helvetica-Bold").fontSize(9).fillColor(BLACK)
      .text(label, signX, ly + 5, { width: signW, align: "center", lineBreak: false });
    doc.font("Helvetica-Bold").fontSize(6)
      .text("ASSINATURA DO EXAMINADOR", signX, ly + 18, {
        width: signW,
        align: "center",
        characterSpacing: 0.8,
        lineBreak: false,
      });
  });

  doc.end();
  return finished;
}

// ─────────────────────────── Corpo do e-mail ───────────────────────────

function buildHtmlBody(
  schedule: BancaCloseScheduleInfo,
  examiners: BancaCloseExaminer[],
  candidates: BancaCloseCandidate[],
): string {
  const bancaLabel = schedule.code ? `Banca ${schedule.code}` : "Banca";
  const examinersText = examiners.map(e => e.name).join(", ") || "-";
  const city = schedule.cityName || "-";
  const address = schedule.address || "-";
  const total = candidates.length;

  const infoRow = (label: string, value: string) => `
        <tr>
          <td style="padding:7px 0;vertical-align:top;width:130px;font-size:13px;color:#6b7280;">${escHtml(label)}</td>
          <td style="padding:7px 0;vertical-align:top;font-size:13px;color:#111827;font-weight:600;">${escHtml(value)}</td>
        </tr>`;

  return `<!doctype html>
<html lang="pt-BR"><body style="margin:0;padding:0;background:#f3f4f6;font-family:Arial,Helvetica,sans-serif;">
  <div style="max-width:620px;margin:0 auto;padding:24px 16px;">
    <div style="background:#1e3a5f;border-radius:10px 10px 0 0;padding:22px 26px;">
      <div style="font-size:11px;letter-spacing:1.4px;color:#bfdbfe;text-transform:uppercase;margin-bottom:6px;">PráticoSys</div>
      <div style="font-size:19px;font-weight:bold;color:#ffffff;line-height:1.25;">LISTA DE CANDIDATOS DO EXAME PRÁTICO</div>
    </div>

    <div style="background:#ffffff;padding:24px 26px;border-left:1px solid #e5e7eb;border-right:1px solid #e5e7eb;">
      <div style="font-size:16px;font-weight:bold;color:#111827;margin-bottom:16px;">
        ${escHtml(bancaLabel)} — ${escHtml(fmtDate(schedule.date))} às ${escHtml(schedule.time)}
      </div>

      <table style="width:100%;border-collapse:collapse;border-top:1px solid #e5e7eb;">
        ${infoRow("Cidade", city)}
        ${infoRow("Endereço", address)}
        ${infoRow("Examinadores", examinersText)}
        ${infoRow("Total de candidatos", String(total))}
      </table>

      <div style="margin-top:22px;padding:14px 16px;background:#eff6ff;border-left:4px solid #2563eb;border-radius:4px;">
        <div style="font-size:13px;color:#1e3a8a;line-height:1.45;">
          A lista completa dos candidatos, com os campos de avaliação (Falt. / Apto / Inap. / OBS.),
          está no <strong>PDF em anexo</strong>.
        </div>
      </div>
    </div>

    <div style="background:#f9fafb;border:1px solid #e5e7eb;border-top:none;border-radius:0 0 10px 10px;padding:16px 26px;">
      <div style="font-size:11px;color:#9ca3af;line-height:1.5;">
        Enviado automaticamente pelo PráticoSys ao fechar a banca.<br />
        Sistema de Gestão de Exame Prático
      </div>
    </div>
  </div>
</body></html>`;
}

// ─────────────────────────── Envio ───────────────────────────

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

  const subject = `[PráticoSys] Lista de Candidatos — Banca ${schedule.code ?? "-"}`;

  // Os CPFs estão criptografados no banco (enc:v1:...); descriptografa antes do PDF/HTML.
  let plainCandidates: BancaCloseCandidate[];
  try {
    plainCandidates = await Promise.all(
      candidates.map(async (c) => ({
        ...c,
        cpf: await decryptFieldSafe(c.cpf, process.env as any),
      })),
    );
  } catch {
    plainCandidates = candidates;
  }

  let pdf: Buffer | null = null;
  try {
    pdf = await buildBancaPdf(schedule, examiners, plainCandidates);
  } catch (cause) {
    console.error("[banca-email] Falha ao gerar PDF; enviando e-mail sem anexo", {
      error: cause instanceof Error ? cause.message : "unknown",
    });
  }

  // Nome do arquivo: "Lista de Candidatos do Exame Prático DD-MM.pdf"
  const [yy, mm, dd] = String(schedule.date).split("T")[0].split("-");
  const filename = dd && mm
    ? `Lista de Candidatos do Exame Prático ${dd}-${mm}.pdf`
    : `Lista de Candidatos do Exame Prático.pdf`;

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
        html: buildHtmlBody(schedule, examiners, plainCandidates),
        attachments: pdf
          ? [{ filename, content: pdf.toString("base64") }]
          : undefined,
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