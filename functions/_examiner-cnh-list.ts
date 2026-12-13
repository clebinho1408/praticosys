// functions/_examiner-cnh-list.ts
// Regras puras para o modal do Examinador (lista de candidatos CNH do Brasil
// agrupada por categoria Moto/Carro e por Instrutor, com controle "Realizado").

export type ExaminerCategoryKey = 'A' | 'B';

export interface ExaminerCnhCandidateLike {
  id: string;
  studentName?: string | null;
  socialName?: string | null;
  cpf?: string | null;
  instructor?: string | null;
  scheduleId?: string | null;
  scheduledDate?: string | null;
  scheduledTime?: string | null;
  scheduledCategory?: string | null;
  intendedCategory?: string | null;
  source?: string | null;
  schoolId?: string | null;
  modulo?: string | null;
  status?: string | null;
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

const dateOnly = (value?: string | null): string => String(value ?? '').split('T')[0].trim();

const timeHHmm = (value?: string | null): string => {
  const raw = String(value ?? '').trim();
  const match = /^(\d{1,2}):(\d{2})/.exec(raw);
  if (!match) return raw;
  return `${match[1].padStart(2, '0')}:${match[2]}`;
};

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

export function isCandidateExaminerCompleted(candidate: Pick<ExaminerCnhCandidateLike, 'examinerCompleted'>): boolean {
  return Boolean(candidate?.examinerCompleted);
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
    if (!r || r.scheduleId !== scheduleId) return false;
    if (r.status === 'CANCELLED') return false;
    if (r.modulo && r.modulo !== 'CNH_BRASIL') return false;
    if (r.schoolId && r.schoolId !== 'CNH_BRASIL') return false;
    if (r.source && r.source !== 'STUDENT_DIRECT') return false;
    const cat = String(r.scheduledCategory || r.intendedCategory || '').trim().toUpperCase();
    return cat === category;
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
    const completed = items.filter(isCandidateExaminerCompleted).length;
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
    const completed = sortedCandidates.filter(isCandidateExaminerCompleted).length;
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
