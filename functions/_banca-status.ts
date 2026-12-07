// functions/_banca-status.ts
// Regra única de status da banca (compartilhada entre Express e Pages Functions).
//
// Fechamento: 17:30 (horário de São Paulo) do dia útil anterior à prova.
// Se a prova for na segunda-feira, fecha na sexta-feira anterior às 17:30.
// O container roda em UTC, por isso todos os instantes são montados com o
// offset fixo de São Paulo (-03:00, sem horário de verão desde 2019).

const MS_PER_HOUR = 60 * 60 * 1000;
const SAO_PAULO_OFFSET = '-03:00';

/** Horário de fechamento automático da banca (dia útil anterior à prova). */
export const BANCA_CLOSE_TIME = '17:30';

/** Horas após o início da prova em que a banca passa a "Concluída". */
export const BANCA_CONCLUDE_AFTER_HOURS = 4;

export type BancaStatus = 'OPEN' | 'CLOSED' | 'CONCLUDED' | 'CANCELLED';

function cleanDateOnly(dateStr: string): string {
  return String(dateStr ?? '').split('T')[0];
}

function cleanTime(timeStr: string): string {
  const raw = String(timeStr ?? '').trim();
  const match = /^(\d{1,2}):(\d{2})/.exec(raw);
  if (!match) return '00:00';
  return `${match[1].padStart(2, '0')}:${match[2]}`;
}

/** Instante real (UTC) do início da prova, interpretando data/hora em São Paulo. */
export function bancaExamInstant(dateStr: string, timeStr: string): Date | null {
  const date = cleanDateOnly(dateStr);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const instant = new Date(`${date}T${cleanTime(timeStr)}:00${SAO_PAULO_OFFSET}`);
  return Number.isNaN(instant.getTime()) ? null : instant;
}

/** Dia útil imediatamente anterior (pula sábado e domingo). */
export function previousBusinessDate(dateStr: string): string {
  const [year, month, day] = cleanDateOnly(dateStr).split('-').map(Number);
  const cursor = new Date(Date.UTC(year, month - 1, day));
  do {
    cursor.setUTCDate(cursor.getUTCDate() - 1);
  } while (cursor.getUTCDay() === 0 || cursor.getUTCDay() === 6);
  return cursor.toISOString().slice(0, 10);
}

/** Instante real (UTC) do fechamento automático da banca. */
export function bancaCloseInstant(dateStr: string, timeStr: string): Date | null {
  const exam = bancaExamInstant(dateStr, timeStr);
  if (!exam) return null;
  const closeDate = previousBusinessDate(cleanDateOnly(dateStr));
  const instant = new Date(`${closeDate}T${BANCA_CLOSE_TIME}:00${SAO_PAULO_OFFSET}`);
  return Number.isNaN(instant.getTime()) ? null : instant;
}

/**
 * Status calculado da banca.
 * - CANCELLED permanece cancelada.
 * - Após 4h do início da prova: CONCLUDED.
 * - A partir de 17:30 do dia útil anterior: CLOSED.
 * - Caso contrário: OPEN.
 */
export function calculateBancaStatus(
  dateStr: string,
  timeStr: string,
  currentStatus: string = 'OPEN',
  now: Date = new Date(),
): BancaStatus {
  if (currentStatus === 'CANCELLED') return 'CANCELLED';
  const exam = bancaExamInstant(dateStr, timeStr);
  const close = bancaCloseInstant(dateStr, timeStr);
  if (!exam || !close) return (currentStatus as BancaStatus) || 'OPEN';
  if (now.getTime() > exam.getTime() + BANCA_CONCLUDE_AFTER_HOURS * MS_PER_HOUR) return 'CONCLUDED';
  if (now.getTime() >= close.getTime()) return 'CLOSED';
  return 'OPEN';
}

/** Rótulo legível do fechamento, usado em mensagens ao usuário. */
export function describeBancaClose(dateStr: string, timeStr: string): string {
  const close = bancaCloseInstant(dateStr, timeStr);
  if (!close) return '';
  return new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(close);
}
