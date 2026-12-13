// functions/_examiner-cnh-list.ts
// Regras puras para o modal do Examinador (lista de candidatos CNH do Brasil
// agrupada por categoria Moto/Carro e por Instrutor, com placa e lançamento de resultado).

export type ExaminerCategoryKey = 'A' | 'B';
export type ExaminerLaunchableResult = 'APTO' | 'INAPTO' | 'FALTOU' | 'CANCELADO';

export const EXAMINER_LAUNCHABLE_RESULTS: readonly ExaminerLaunchableResult[] = [
  'APTO',
  'INAPTO',
  'FALTOU',
  'CANCELADO',
];

export interface ExaminerExamHistoryEntryLike {
  id?: string;
  date?: string | null;
  time?: string | null;
  result?: string | null;
  category?: string | null;
  examiners?: string | null;
  observation?: string | null;
  scheduleCode?: string | null;
  scheduleId?: string | null;
}

export interface ExaminerCnhCandidateLike {
  id: string;
  studentName?: string | null;
  socialName?: string | null;
  cpf?: string | null;
  instructor?: string | null;
  vehiclePlate?: string | null;
  scheduleId?: string | null;
  scheduledDate?: string | null;
  scheduledTime?: string | null;
  scheduledCategory?: string | null;
  intendedCategory?: string | null;
  source?: string | null;
  schoolId?: string | null;
  modulo?: string | null;
  status?: string | null;
  result?: string | null;
  observation?: string | null;
  examHistory?: ExaminerExamHistoryEntryLike[] | null;
  examinerCompleted?: boolean | null;
}

export interface ExaminerCnhScheduleLike {
  id: string;
  code?: string | null;
  date?: string | null;
  time?: string | null;
  type?: string | null;
  status?: string | null;
  examinerIds?: string[] | null;
}

export interface ExaminerCnhSchoolLike {
  id: string;
  name?: string | null;
  cnhBrasilProfile?: boolean | null;
  mainSchedule?: {
    autoCnhBancaLinks?: Array<{
      scheduleId?: string | null;
      date?: string | null;
      time?: string | null;
    }> | null;
  } | null;
}

export interface ExaminerCnhSlotLike {
  schoolId?: string | null;
  scheduleId?: string | null;
  scheduledDate?: string | null;
  scheduledTime?: string | null;
  examinerId?: string | null;
}

export interface ExaminerCategoryCountSummary {
  total: number;
  pending: number;
  completed: number;
}

export interface ExaminerInstructorCandidateGroup<T extends ExaminerCnhCandidateLike> {
  instructorKey: string;
  instructorLabel: string;
  candidates: T[];
  total: number;
  pending: number;
  completed: number;
}

export interface ExaminerCandidateResultResolution {
  launched: boolean;
  result: ExaminerLaunchableResult | null;
  reason: string;
  legacyCompleted: boolean;
}

const dateOnly = (value?: string | null): string => String(value ?? '').split('T')[0].trim();

const timeHHmm = (value?: string | null): string => {
  const raw = String(value ?? '').trim();
  const match = /^(\d{1,2}):(\d{2})/.exec(raw);
  if (!match) return raw;
  return `${match[1].padStart(2, '0')}:${match[2]}`;
};

const normalizeCategory = (value?: string | null): string =>
  String(value ?? '').trim().toUpperCase();

export function isExaminerLaunchableResult(value: unknown): value is ExaminerLaunchableResult {
  return typeof value === 'string' && (EXAMINER_LAUNCHABLE_RESULTS as readonly string[]).includes(value);
}

export function formatExaminerResultLabel(result: ExaminerLaunchableResult): string {
  switch (result) {
    case 'APTO':
      return 'Apto';
    case 'INAPTO':
      return 'Inapto';
    case 'FALTOU':
      return 'Faltou';
    case 'CANCELADO':
      return 'Cancelado';
  }
}

export function maskCpfDisplay(value?: string | null): string {
  const raw = String(value ?? '').trim();
  if (!raw) return '-';
  if (raw.startsWith('enc:v1:')) return '***.***.***-**';
  if (raw.includes('*')) return raw;
  const digits = raw.replace(/\D/g, '');
  if (digits.length === 11) {
    return `***.${digits.slice(3, 6)}.${digits.slice(6, 9)}-**`;
  }
  if (digits.length >= 4) {
    return `***.***.*${digits.slice(-2)}`;
  }
  return '***';
}

export function extractExaminerInstructorName(
  rawInstructor: string | null | undefined,
  category: ExaminerCategoryKey,
): string {
  const value = String(rawInstructor ?? '').trim();
  if (!value) return '';
  if (/Moto:\s*.*\/\s*Carro:/i.test(value)) {
    const parts = value.split(' / ');
    const part = parts[category === 'A' ? 0 : 1] ?? '';
    return part.replace(category === 'A' ? /^Moto:\s*/i : /^Carro:\s*/i, '').trim();
  }
  return value.replace(category === 'A' ? /^Moto:\s*/i : /^Carro:\s*/i, '').trim();
}

export function extractExaminerVehiclePlate(
  rawPlate: string | null | undefined,
  category: ExaminerCategoryKey,
): string {
  const value = String(rawPlate ?? '').trim();
  if (!value) return '';
  let extracted = value;
  if (/Moto:\s*.*\/\s*Carro:/i.test(value) || value.includes(' / ')) {
    const parts = value.split(' / ');
    const targetPrefix = category === 'A' ? /^Moto:\s*/i : /^Carro:\s*/i;
    const matchedPart = parts.find((p) => targetPrefix.test(p.trim())) ?? parts[category === 'A' ? 0 : 1] ?? '';
    extracted = matchedPart.replace(targetPrefix, '').trim();
  } else {
    extracted = value.replace(category === 'A' ? /^Moto:\s*/i : /^Carro:\s*/i, '').trim();
  }
  const upper = extracted.toUpperCase();
  if (!upper || upper === 'A DEFINIR' || upper === '-') return '';
  return upper;
}

export function getExaminerCandidateResultForSchedule(
  candidate: ExaminerCnhCandidateLike | null | undefined,
  scheduleId?: string | null,
): ExaminerCandidateResultResolution {
  if (!candidate) {
    return { launched: false, result: null, reason: '', legacyCompleted: false };
  }

  if (scheduleId && Array.isArray(candidate.examHistory)) {
    for (let i = candidate.examHistory.length - 1; i >= 0; i -= 1) {
      const entry = candidate.examHistory[i];
      if (entry && entry.scheduleId === scheduleId && isExaminerLaunchableResult(entry.result)) {
        return {
          launched: true,
          result: entry.result,
          reason: String(entry.observation ?? '').trim(),
          legacyCompleted: false,
        };
      }
    }
  }

  const sameSchedule = !scheduleId || candidate.scheduleId === scheduleId;
  const status = String(candidate.status ?? '').trim().toUpperCase();
  if (
    sameSchedule &&
    status !== 'SCHEDULED' &&
    status !== 'WAITING_RESULT' &&
    status !== 'CANCELLED' &&
    isExaminerLaunchableResult(candidate.result)
  ) {
    return {
      launched: true,
      result: candidate.result,
      reason: String(candidate.observation ?? '').trim(),
      legacyCompleted: false,
    };
  }

  if (sameSchedule && Boolean(candidate.examinerCompleted)) {
    return { launched: true, result: null, reason: '', legacyCompleted: true };
  }

  return { launched: false, result: null, reason: '', legacyCompleted: false };
}

export function isCandidateExaminerCompleted(
  candidate: ExaminerCnhCandidateLike | null | undefined,
  scheduleId?: string | null,
): boolean {
  return getExaminerCandidateResultForSchedule(candidate, scheduleId).launched;
}

export function findMatchingCnhBancaForConfirmedSlot<T extends ExaminerCnhScheduleLike>(
  slot: ExaminerCnhSlotLike | null | undefined,
  school: ExaminerCnhSchoolLike | null | undefined,
  schedules: T[],
): T | null {
  if (!slot || !school?.cnhBrasilProfile) return null;

  const activeCommon = schedules.filter(
    (s) => s && s.type === 'COMMON' && s.status !== 'CANCELLED',
  );

  if (slot.scheduleId) {
    const direct = activeCommon.find((s) => s.id === slot.scheduleId);
    if (direct) return direct;
  }

  const slotDate = dateOnly(slot.scheduledDate);
  const slotTime = timeHHmm(slot.scheduledTime);
  if (!slotDate || !slotTime) return null;

  const links = Array.isArray(school.mainSchedule?.autoCnhBancaLinks)
    ? school.mainSchedule.autoCnhBancaLinks
    : [];
  for (const link of links) {
    if (!link?.scheduleId) continue;
    if (dateOnly(link.date) === slotDate && timeHHmm(link.time) === slotTime) {
      const linked = activeCommon.find((s) => s.id === link.scheduleId);
      if (linked) return linked;
    }
  }

  const byDateTimeExaminer = activeCommon.find((s) => {
    if (dateOnly(s.date) !== slotDate || timeHHmm(s.time) !== slotTime) return false;
    if (slot.examinerId && Array.isArray(s.examinerIds) && s.examinerIds.length > 0) {
      return s.examinerIds.includes(slot.examinerId);
    }
    return true;
  });
  return byDateTimeExaminer ?? null;
}

export function getCnhCandidatesForScheduleAndCategory<T extends ExaminerCnhCandidateLike>(
  requests: T[],
  scheduleId: string | null | undefined,
  category: ExaminerCategoryKey,
): T[] {
  if (!scheduleId) return [];
  return requests.filter((r) => {
    if (!r) return false;
    if (r.modulo && r.modulo !== 'CNH_BRASIL') return false;
    if (r.schoolId && r.schoolId !== 'CNH_BRASIL') return false;
    if (r.source && r.source !== 'STUDENT_DIRECT') return false;

    if (r.scheduleId === scheduleId) {
      if (r.status === 'CANCELLED') return false;
      const cat = normalizeCategory(r.scheduledCategory || r.intendedCategory);
      return cat === category;
    }

    if (Array.isArray(r.examHistory)) {
      return r.examHistory.some((h) => {
        if (!h || h.scheduleId !== scheduleId) return false;
        const histCat = normalizeCategory(h.category || r.scheduledCategory || r.intendedCategory);
        return histCat === category;
      });
    }

    return false;
  });
}

export function summarizeExaminerCategoryCounts(
  requests: ExaminerCnhCandidateLike[],
  scheduleId: string | null | undefined,
): Record<ExaminerCategoryKey, ExaminerCategoryCountSummary> {
  const result: Record<ExaminerCategoryKey, ExaminerCategoryCountSummary> = {
    A: { total: 0, pending: 0, completed: 0 },
    B: { total: 0, pending: 0, completed: 0 },
  };
  for (const cat of ['A', 'B'] as const) {
    const items = getCnhCandidatesForScheduleAndCategory(requests, scheduleId, cat);
    const completed = items.filter((c) => isCandidateExaminerCompleted(c, scheduleId)).length;
    result[cat] = {
      total: items.length,
      completed,
      pending: items.length - completed,
    };
  }
  return result;
}

export function groupExaminerCandidatesByInstructor<T extends ExaminerCnhCandidateLike>(
  candidates: T[],
  category: ExaminerCategoryKey,
  scheduleId?: string | null,
): ExaminerInstructorCandidateGroup<T>[] {
  const buckets = new Map<string, T[]>();

  for (const candidate of candidates) {
    const extracted = extractExaminerInstructorName(candidate.instructor, category).toUpperCase();
    const key = extracted || 'SEM INSTRUTOR DEFINIDO';
    const existing = buckets.get(key);
    if (existing) existing.push(candidate);
    else buckets.set(key, [candidate]);
  }

  const sortedKeys = [...buckets.keys()].sort((a, b) => {
    const aEmpty = a === 'SEM INSTRUTOR DEFINIDO' || a === 'A DEFINIR';
    const bEmpty = b === 'SEM INSTRUTOR DEFINIDO' || b === 'A DEFINIR';
    if (aEmpty !== bEmpty) return aEmpty ? 1 : -1;
    return a.localeCompare(b, 'pt-BR');
  });

  return sortedKeys.map((key) => {
    const sortedCandidates = [...(buckets.get(key) ?? [])].sort((a, b) => {
      const nameA = String(a.socialName || a.studentName || '').trim().toUpperCase();
      const nameB = String(b.socialName || b.studentName || '').trim().toUpperCase();
      return nameA.localeCompare(nameB, 'pt-BR');
    });
    const completed = sortedCandidates.filter((c) => isCandidateExaminerCompleted(c, scheduleId)).length;
    return {
      instructorKey: key,
      instructorLabel: key,
      candidates: sortedCandidates,
      total: sortedCandidates.length,
      completed,
      pending: sortedCandidates.length - completed,
    };
  });
}

export function buildExaminerResultLaunchUpdate(params: {
  candidate: ExaminerCnhCandidateLike;
  schedule?: Pick<ExaminerCnhScheduleLike, 'id' | 'code' | 'date' | 'time'> | null;
  result: ExaminerLaunchableResult;
  reason?: string | null;
  examinerNames?: string | null;
  now?: Date;
}) {
  const { candidate, schedule, result, reason, examinerNames, now = new Date() } = params;
  const trimmedReason = String(reason ?? '').trim();
  if (result === 'CANCELADO' && !trimmedReason) {
    throw new Error('Informe o motivo do cancelamento.');
  }

  const effectiveScheduleId = schedule?.id ?? candidate.scheduleId ?? undefined;
  const entryDate =
    dateOnly(schedule?.date) ||
    dateOnly(candidate.scheduledDate) ||
    now.toISOString().split('T')[0];
  const entryTime =
    timeHHmm(schedule?.time) ||
    timeHHmm(candidate.scheduledTime) ||
    now.toISOString().slice(11, 16);

  const newHistoryEntry: ExaminerExamHistoryEntryLike = {
    id: `hist_${now.getTime()}`,
    date: entryDate,
    time: entryTime,
    result,
    category: candidate.scheduledCategory || candidate.intendedCategory || undefined,
    examiners: String(examinerNames ?? '').trim() || '',
    observation: result === 'CANCELADO' ? trimmedReason : '',
    scheduleCode: schedule?.code ?? undefined,
    scheduleId: effectiveScheduleId,
  };

  const nextStatus = result === 'APTO' ? 'DONE' : 'WAITING_SCHEDULING';
  const existingHistory = Array.isArray(candidate.examHistory) ? candidate.examHistory : [];

  return {
    status: nextStatus,
    result,
    observation: result === 'CANCELADO' ? trimmedReason : '',
    attendanceConfirmed: false,
    examinerCompleted: true,
    examHistory: [...existingHistory, newHistoryEntry],
  };
}
