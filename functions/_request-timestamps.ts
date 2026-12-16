/**
 * Converte timestamps opcionais recebidos via JSON (string ISO, number, Date, null)
 * em Date | null para colunas timestamp do Drizzle ORM sem lançar TypeError/RangeError.
 */
/**
 * Normaliza um timestamp vindo do banco para ISO 8601 em UTC.
 * Colunas `timestamp` (sem fuso) chegam como "2026-12-15 02:16:24.937216";
 * sem o sufixo Z o navegador interpretaria como hora local (3h adiantado em Brasília).
 */
export function toIsoUtc<T>(value: T): T | string {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'number') return new Date(value).toISOString();
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  if (!trimmed) return value;
  if (/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(\.\d+)?$/.test(trimmed)) {
    const parsed = new Date(`${trimmed.replace(' ', 'T')}Z`);
    return Number.isNaN(parsed.getTime()) ? value : parsed.toISOString();
  }
  return value;
}

export function coerceOptionalTimestamp(value: unknown): Date | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value;
  }
  if (typeof value === 'string' || typeof value === 'number') {
    const normalized = typeof value === 'string' ? value.trim() : value;
    if (normalized === '') return null;
    const parsed = new Date(normalized);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }
  return null;
}
