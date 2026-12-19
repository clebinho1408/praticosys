// functions/_banca-email.ts
// Envio automático, via Resend, da lista de candidatos da banca para os
// examinadores escalados quando a banca fecha (status CLOSED).
//
// O PDF segue o modelo institucional "LISTA DE CANDIDATOS DO EXAME PRÁTICO":
//  - A4 retrato, margens ~10 mm, fundo branco, fonte sem serifa, somente preto.
//  - Cabeçalho: logomarca à esquerda + 2 linhas (15 pt / 18 pt, negrito, caixa alta)
//    e linha horizontal de 2 pt.
//  - Faixa BANCA / DATA / HORA / EXAMINADORES (10,5 pt, rótulos em negrito) + linha.
//  - Tabelas por categoria (# 4,5%, CPF 12%, NOME 39,5%, PLACA 10,5%, APTO 7%,
//    INAP. 7%, OBS. 19,5%), bordas pretas contínuas, sem zebrado.
//  - Quadradinhos 2,4 × 2,4 mm para marcação manual (APTO/INAP.); OBS. vazia.
//  - Assinatura do examinador (linha de 100 mm) após 25 mm da última tabela.
//  - Rodapé fixo com linha de 2 pt e IMPRESSÃO em America/Sao_Paulo.
//  - Cabeçalho institucional e cabeçalho de tabela repetidos nas páginas extras.
import { decryptRequestPiiSafe } from "../db/pii-crypto.js";
import {
  formatBancaCandidateName,
  getBancaCandidatePlate,
  groupBancaCandidatesByInstructor,
  type BancaListInstructor,
} from "./_banca-list.js";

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
const DETRAN_RED = "#dc2626";

const fmtDateShort = (dateStr: string): string => {
  const [y, m, d] = String(dateStr).split("T")[0].split("-");
  return y && m && d ? `${d}/${m}` : String(dateStr);
};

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
    return new Intl.DateTimeFormat("pt-BR", { weekday: "long" }).format(date).toUpperCase();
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

/** CPF formatado (000.000.000-00), idêntico à exibição na impressão da banca. */
const formatCpfPrint = (value: unknown): string => {
  const raw = String(value ?? "").trim();
  if (!raw) return "-";
  const digits = raw.replace(/\D/g, "");
  if (digits.length === 11) {
    return `${digits.slice(0, 3)}.${digits.slice(3, 6)}.${digits.slice(6, 9)}-${digits.slice(9, 11)}`;
  }
  return raw;
};

const escHtml = (s: unknown): string =>
  String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

const candidateCategory = (c: BancaCloseCandidate): string =>
  (c.scheduledCategory || c.intendedCategory || "OUTROS").toUpperCase();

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
  instructors: BancaListInstructor[] = [],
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
    const logoH = 44;
    let logoW = 0;

    if (logoImg) {
      const naturalW = (logoImg.width / logoImg.height) * logoH;
      const maxW = 130;
      if (naturalW > maxW) {
        logoW = maxW;
        doc.image(logoImg, M, topY + 2, { width: logoW });
      } else {
        logoW = naturalW;
        doc.image(logoImg, M, topY + 2, { height: logoH });
      }
    } else {
      logoW = 44;
      doc.save();
      doc.rect(M, topY + 2, logoW, logoW).fill(DETRAN_RED);
      doc.font("Helvetica-Bold").fontSize(8).fillColor(BLACK)
        .text("DETRAN", M, topY + 2 + (logoW - 8) / 2, {
          width: logoW,
          align: "center",
          lineBreak: false,
        });
      doc.restore();
    }

    const tx = M + logoW + 14;
    const tw = PW - M - tx;
    // Títulos sempre em UMA única linha: reduz a fonte até caber (nunca quebra "CNH").
    const size1 = fitSize(doc, title1, "Helvetica-Bold", 15, 8, tw);
    doc.font("Helvetica-Bold").fontSize(size1).fillColor(BLACK)
      .text(title1, tx, topY + 5, { width: tw, align: "left", lineBreak: false });

    const size2 = fitSize(doc, title2, "Helvetica-Bold", 18, 11, tw);
    doc.font("Helvetica-Bold").fontSize(size2).fillColor(BLACK)
      .text(title2, tx, topY + 24, { width: tw, align: "left", lineBreak: false });

    const lineY = topY + 52;
    doc.lineWidth(2).strokeColor(BLACK).moveTo(M, lineY).lineTo(PW - M, lineY).stroke();
    return lineY + 2;
  };

  /** Faixa BANCA / DATA / HORA (esquerda) + EXAMINADORES (direita) + linha de fechamento. */
  const drawBancaInfo = (y: number): number => {
    const leftItems: Array<{ label: string; value: string }> = [];
    if (schedule.code) {
      leftItems.push({ label: "BANCA:", value: String(schedule.code).toUpperCase() });
    }
    leftItems.push({
      label: "DATA:",
      value: `${fmtDateShort(schedule.date)}${wd ? ` (${wd})` : ""}`,
    });
    leftItems.push({ label: "HORA:", value: String(schedule.time ?? "").toUpperCase() });

    const rightItem = {
      label: "EXAMINADORES:",
      value: examiners.map(e => e.name.toUpperCase()).join(", "),
    };

    const measureItem = (item: { label: string; value: string }, fontSize: number): number => {
      doc.font("Helvetica-Bold").fontSize(fontSize);
      const lw = doc.widthOfString(item.label) * 1.12 + 4;
      doc.font("Helvetica").fontSize(fontSize);
      const vw = item.value ? doc.widthOfString(item.value) * 1.08 : 0;
      return lw + vw;
    };

    let size = 10.5;
    const gap = 14;
    while (size > 7) {
      const leftW = leftItems.reduce((acc, it) => acc + measureItem(it, size), 0)
        + Math.max(0, leftItems.length - 1) * gap;
      const rightW = measureItem(rightItem, size);
      if (leftW + rightW + 12 <= CW) break;
      size -= 0.5;
    }

    const ty = y + 4;
    let x = M;
    for (const item of leftItems) {
      doc.font("Helvetica-Bold").fontSize(size).fillColor(BLACK)
        .text(item.label, x, ty, { lineBreak: false });
      const lw = doc.widthOfString(item.label) * 1.12 + 4;
      if (item.value) {
        doc.font("Helvetica").fontSize(size).fillColor(BLACK)
          .text(item.value, x + lw, ty, { lineBreak: false });
        x += lw + doc.widthOfString(item.value) * 1.08 + gap;
      } else {
        x += lw + gap;
      }
    }

    const minRightX = x - gap + 10;
    const maxRightW = Math.max(60, PW - M - minRightX);
    doc.font("Helvetica-Bold").fontSize(size);
    const exLabelW = doc.widthOfString(rightItem.label) * 1.12 + 4;
    const exValMaxW = Math.max(10, (maxRightW - exLabelW) / 1.08);
    const fittedExValue = rightItem.value
      ? fit(doc, rightItem.value, "Helvetica", size, exValMaxW)
      : "";
    doc.font("Helvetica").fontSize(size);
    const exValW = fittedExValue ? doc.widthOfString(fittedExValue) * 1.08 : 0;
    const rightStartX = Math.max(minRightX, PW - M - (exLabelW + exValW));

    doc.font("Helvetica-Bold").fontSize(size).fillColor(BLACK)
      .text(rightItem.label, rightStartX, ty, { lineBreak: false });
    if (fittedExValue) {
      doc.font("Helvetica").fontSize(size).fillColor(BLACK)
        .text(fittedExValue, rightStartX + exLabelW, ty, { lineBreak: false });
    }

    const lineY = ty + 15;
    doc.lineWidth(2).strokeColor(BLACK).moveTo(M, lineY).lineTo(PW - M, lineY).stroke();
    return lineY + 4;
  };

  const drawCategoryTitle = (y: number, label: string): number => {
    doc.font("Helvetica-Bold").fontSize(10.5).fillColor(BLACK)
      .text(label, M, y + 4, { lineBreak: false });
    const lineY = y + 18;
    doc.lineWidth(1).strokeColor(BLACK).moveTo(M, lineY).lineTo(PW - M, lineY).stroke();
    return lineY + 5;
  };

  // Proporções idênticas à tabela de impressão da banca (somam 100% da largura útil).
  const widths = [0.045, 0.12, 0.395, 0.105, 0.07, 0.07, 0.195].map(p => CW * p);
  const labels = ["#", "CPF", "NOME DO CANDIDATO", "PLACA", "APTO", "INAP.", "OBS."];
  const centers = [true, false, false, true, true, true, true];
  const headerSizes = [7.5, 7.5, 7.5, 7.5, 7, 7, 7.5];

  const drawTableHeader = (y: number): number => {
    const h = 13.5;
    let x = M;
    doc.save();
    doc.lineWidth(1).strokeColor(BLACK);
    for (let i = 0; i < widths.length; i++) {
      doc.rect(x, y, widths[i], h).stroke();
      const fs = headerSizes[i];
      doc.font("Helvetica-Bold").fontSize(fs).fillColor(BLACK)
        .text(labels[i], x + 2, y + (h - fs) / 2 + 0.5, {
          width: widths[i] - 4,
          align: centers[i] ? "center" : "left",
          lineBreak: false,
        });
      x += widths[i];
    }
    // Borda externa reforçada (equivalente a border-2 border-black)
    doc.lineWidth(1.5).strokeColor(BLACK).rect(M, y, CW, h).stroke();
    doc.restore();
    return y + h;
  };

  const ROW_H = 5.8 * MM; // ~5,8 mm (linha espaçosa e confortável)
  const SUBHEADER_H = 14.0; // ~4,9 mm (faixa do instrutor)
  const BOX = 2.8 * MM; // ~2,8 mm (quadradinho proporcional)

  const drawInstructorHeader = (y: number, header: string): number => {
    doc.save();
    doc.lineWidth(1).strokeColor(BLACK);
    doc.rect(M, y, CW, SUBHEADER_H).fillAndStroke("#f3f4f6", BLACK);
    // Reforça laterais para acompanhar o border-2 do tbody
    doc.lineWidth(1.5).strokeColor(BLACK)
      .moveTo(M, y).lineTo(M, y + SUBHEADER_H)
      .moveTo(M + CW, y).lineTo(M + CW, y + SUBHEADER_H)
      .stroke();
    const labelSize = fitSize(doc, header, "Helvetica-Bold", 7.5, 5.5, CW - 8);
    doc.font("Helvetica-Bold").fontSize(labelSize).fillColor(BLACK)
      .text(fit(doc, header, "Helvetica-Bold", labelSize, CW - 8), M + 4, y + (SUBHEADER_H - labelSize) / 2 + 0.5, {
        width: CW - 8,
        lineBreak: false,
      });
    doc.restore();
    return y + SUBHEADER_H;
  };

  const drawRow = (y: number, c: BancaCloseCandidate, index: number, category: string, isLastInSection = false): void => {
    const x0 = M;
    doc.save();
    doc.lineWidth(1).strokeColor(BLACK);

    // Bordas de todas as células
    let x = x0;
    for (const w of widths) {
      doc.rect(x, y, w, ROW_H).stroke();
      x += w;
    }

    // #
    doc.font("Helvetica-Bold").fontSize(7.5).fillColor(BLACK)
      .text(String(index + 1), x0, y + (ROW_H - 7.5) / 2 + 0.5, {
        width: widths[0], align: "center", lineBreak: false,
      });

    // CPF
    const cpfX = x0 + widths[0];
    const cpfText = formatCpfPrint(c.cpf);
    const cpfSize = fitSize(doc, cpfText, "Helvetica-Bold", 7.5, 6, widths[1] - 6);
    doc.font("Helvetica-Bold").fontSize(cpfSize).fillColor(BLACK)
      .text(fit(doc, cpfText, "Helvetica-Bold", cpfSize, widths[1] - 6), cpfX + 3, y + (ROW_H - cpfSize) / 2 + 0.5, {
        width: widths[1] - 6, lineBreak: false,
      });

    // Nome do candidato em linha única (apenas nome + '| SDC' quando aplicável)
    const nameX = cpfX + widths[1];
    const nameW = widths[2] - 6;
    const candidateLabel = formatBancaCandidateName(c, category, instructors);
    const nameSize = fitSize(doc, candidateLabel, "Helvetica-Bold", 8, 6, nameW);
    const nameText = fit(doc, candidateLabel, "Helvetica-Bold", nameSize, nameW);
    doc.font("Helvetica-Bold").fontSize(nameSize).fillColor(BLACK)
      .text(nameText, nameX + 3, y + (ROW_H - nameSize) / 2 + 0.5, { width: nameW, lineBreak: false });

    // PLACA vinculada ao candidato
    const plateX = nameX + widths[2];
    const plateW = widths[3] - 4;
    const plateValue = getBancaCandidatePlate(c, category);
    const plateSize = fitSize(doc, plateValue, "Helvetica-Bold", 7.5, 5.5, plateW);
    const plateText = fit(doc, plateValue, "Helvetica-Bold", plateSize, plateW);
    doc.font("Helvetica-Bold").fontSize(plateSize).fillColor(BLACK)
      .text(plateText, plateX + 2, y + (ROW_H - plateSize) / 2 + 0.5, {
        width: plateW,
        align: "center",
        lineBreak: false,
      });

    // Quadradinhos de marcação (APTO / INAP.)
    for (let i = 4; i <= 5; i++) {
      const cellX = x0 + widths.slice(0, i).reduce((a, b) => a + b, 0);
      const cx = cellX + (widths[i] - BOX) / 2;
      const cy = y + (ROW_H - BOX) / 2;
      doc.lineWidth(1.1).strokeColor(BLACK);
      doc.roundedRect(cx, cy, BOX, BOX, 0.8).stroke();
    }

    // Reforça laterais (e base na última linha) para acompanhar o border-2 do tbody
    doc.lineWidth(1.5).strokeColor(BLACK)
      .moveTo(x0, y).lineTo(x0, y + ROW_H)
      .moveTo(x0 + CW, y).lineTo(x0 + CW, y + ROW_H);
    if (isLastInSection) {
      doc.moveTo(x0, y + ROW_H).lineTo(x0 + CW, y + ROW_H);
    }
    doc.stroke();
    doc.restore();
    // OBS. permanece vazia para anotação manual.
  };

  // ── Montagem do documento ──
  let y = M;
  y = drawHeader();
  drawFooter();
  y = drawBancaInfo(y);

  const order = ["A", "B", "C", "D", "E"];
  const categories = [...new Set(candidates.map(candidateCategory))].sort((a, b) => {
    const ia = order.indexOf(a);
    const ib = order.indexOf(b);
    return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
  });

  // Páginas extras: apenas o rodapé. O cabeçalho institucional (logo + títulos)
  // aparece somente na primeira página.
  const newPage = (): number => {
    doc.addPage();
    drawFooter();
    return M;
  };

  for (const category of categories) {
    const list = candidates.filter(c => candidateCategory(c) === category);
    const groups = groupBancaCandidatesByInstructor(list, category, instructors);
    // Evita título isolado no fim da página (título + cabeçalho + subgrupo + 1 linha).
    if (y + 23 + 14 + SUBHEADER_H + ROW_H > BODY_BOTTOM) y = newPage();

    y = drawCategoryTitle(y, `Categoria ${category}`);
    y = drawTableHeader(y);

    const totalInCategory = list.length;
    for (const group of groups) {
      if (y + SUBHEADER_H + ROW_H > BODY_BOTTOM) {
        y = newPage();
        y = drawTableHeader(y);
      }
      y = drawInstructorHeader(y, group.header);

      for (const { candidate, index } of group.items) {
        if (y + ROW_H > BODY_BOTTOM) {
          y = newPage();
          y = drawTableHeader(y); // repete o cabeçalho da tabela
          y = drawInstructorHeader(y, group.header); // repete o instrutor atual
        }
        drawRow(y, candidate, index, category, index === totalInCategory - 1);
        y += ROW_H;
      }
    }
    y += 10;
  }

  // ── Assinatura(s) do examinador: 25 mm após a última tabela ──
  const signGap = 25 * MM;
  const perSignature = 46;
  const signers: Array<BancaCloseExaminer | null> = examiners.length > 0 ? examiners : [null];
  const needed = signGap + perSignature * signers.length;
  if (y + needed > BODY_BOTTOM) y = newPage();
  y += signGap;

  const signW = 100 * MM; // 100 mm (equivalente a w-96)
  const signX = M + (CW - signW) / 2;
  signers.forEach((ex, idx) => {
    const ly = y + idx * perSignature;
    doc.lineWidth(1.5).strokeColor(BLACK).moveTo(signX, ly).lineTo(signX + signW, ly).stroke();
    let nextLabelY = ly + 4;
    if (ex) {
      const label = (ex.registrationNumber ? `${ex.registrationNumber} - ${ex.name}` : ex.name).toUpperCase();
      doc.font("Helvetica-Bold").fontSize(9).fillColor(BLACK)
        .text(label, signX, nextLabelY, { width: signW, align: "center", lineBreak: false });
      nextLabelY += 13;
    }
    doc.font("Helvetica-Bold").fontSize(6).fillColor(BLACK)
      .text("ASSINATURA DO EXAMINADOR", signX, nextLabelY, {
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
  instructors: BancaListInstructor[] = [],
): Promise<BancaEmailResult> {
  if (!apiKey) return { ok: false, message: "RESEND_API_KEY não configurada." };
  const uniqueTo = [...new Set(examiners.map(e => e.email.trim()).filter(Boolean))];
  if (uniqueTo.length === 0) return { ok: true, sentTo: [] };

  const subject = (() => {
    const [, subMonth, subDay] = String(schedule.date).split("T")[0].split("-");
    const dateLabel = subDay && subMonth ? `${subDay}-${subMonth}` : "-";
    return `[PráticoSys] Lista de Candidatos — ${dateLabel}`;
  })();

  // Os dados sensíveis estão criptografados no banco (enc:v1:...); descriptografa antes do PDF/HTML.
  let plainCandidates: BancaCloseCandidate[];
  try {
    plainCandidates = await Promise.all(
      candidates.map((c) => decryptRequestPiiSafe(c as any, process.env as any)),
    );
  } catch {
    plainCandidates = candidates;
  }

  let pdf: Buffer | null = null;
  let pdfError: string | null = null;
  for (let attempt = 1; attempt <= 2 && !pdf; attempt += 1) {
    try {
      pdf = await buildBancaPdf(schedule, examiners, plainCandidates, instructors);
    } catch (cause) {
      pdfError = cause instanceof Error ? cause.message : String(cause);
      console.error("[banca-email] Falha ao gerar PDF", {
        attempt,
        banca: schedule.code ?? null,
        error: pdfError,
        stack: cause instanceof Error ? cause.stack : undefined,
      });
    }
  }

  // Sem o PDF não existe lista para o examinador: falha explicitamente para a banca
  // ficar com emailStatus=ERROR e o job tentar de novo, em vez de enviar o e-mail
  // sem anexo e marcá-lo como enviado.
  if (!pdf) {
    return {
      ok: false,
      message: `Falha ao gerar o PDF da lista de candidatos${pdfError ? `: ${pdfError}` : "."}`,
    };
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