import { ExamStatus, ExamType, RequestType, type Examiner, type ExamRequest, type SystemSettings } from '../types';

export type ExaminerDefaults = Pick<
  Examiner,
  'defaultMaxSlotsA' | 'defaultMaxSlotsB' | 'defaultMaxSlotsMudanca'
>;

export type SettingsSlotDefaults = Pick<
  SystemSettings,
  'defaultMaxSlotsA' | 'defaultMaxSlotsB' | 'defaultMaxSlotsMudanca'
>;

export function getExaminerSlotValue(
  category: string,
  examiner: ExaminerDefaults | null | undefined,
  settings?: SettingsSlotDefaults | null,
): number | undefined {
  if (category === 'A') {
    return examiner?.defaultMaxSlotsA ?? settings?.defaultMaxSlotsA ?? undefined;
  }
  if (category === 'B') {
    return examiner?.defaultMaxSlotsB ?? settings?.defaultMaxSlotsB ?? undefined;
  }
  if (['C', 'D', 'E'].includes(category)) {
    return examiner?.defaultMaxSlotsMudanca ?? settings?.defaultMaxSlotsMudanca ?? undefined;
  }
  return undefined;
}

/**
 * Populates categoryQuantities from an examiner's configured slot limits
 * (Cadastros > Examinadores: Vagas Cat. A, B, and C/D/E) for all selected categories.
 */
export function applyExaminerSlotsToCategoryQuantities(
  intendedCategory: string | undefined,
  examiner: ExaminerDefaults | null | undefined,
  settings?: SettingsSlotDefaults | null,
  currentQuantities?: Record<string, number> | null,
): Record<string, number> {
  const cats = (intendedCategory || '')
    .split(',')
    .map(c => c.trim())
    .filter(c => c && c !== 'PCD');
  const next: Record<string, number> = { ...(currentQuantities ?? {}) };
  for (const cat of cats) {
    const val = getExaminerSlotValue(cat, examiner, settings);
    if (val != null) {
      next[cat] = val;
    }
  }
  return next;
}

/**
 * Updates string-backed category slot quantities in ConfirmedAppointmentModal when selecting/changing an examiner.
 */
export function applyExaminerSlotsToFormStrings(
  examiner: ExaminerDefaults | null | undefined,
  settings: SettingsSlotDefaults | null | undefined,
  currentQuantities: Record<string, string>,
): Record<string, string> {
  const next: Record<string, string> = { ...currentQuantities };
  for (const cat of ['A', 'B', 'C', 'D', 'E']) {
    const val = getExaminerSlotValue(cat, examiner, settings);
    if (val != null) {
      next[cat] = String(val);
    }
  }
  return next;
}

export function buildSoftCancelPedidoPatch() {
  return {
    status: ExamStatus.WAITING_SCHEDULING,
    scheduleId: null,
    examinerId: null,
    scheduledDate: null,
    scheduledTime: null,
    attendanceConfirmed: false,
  };
}

export function buildRepositionSlotPayload(
  cancelRequest: Pick<ExamRequest, 'schoolId' | 'examType' | 'intendedCategory' | 'categoryQuantities'>,
  observation = 'Reposição por cancelamento',
) {
  return {
    schoolId: cancelRequest.schoolId,
    examType: cancelRequest.examType,
    requestType: RequestType.REPOSICAO,
    intendedCategory: cancelRequest.intendedCategory,
    ...(cancelRequest.categoryQuantities && Object.keys(cancelRequest.categoryQuantities).length > 0
      ? { categoryQuantities: cancelRequest.categoryQuantities }
      : {}),
    status: ExamStatus.WAITING_SCHEDULING,
    attendanceConfirmed: false,
    observation,
  };
}

export function validateCnhScheduleLocation(
  examType: ExamType | string | undefined,
  locationId: string | null | undefined,
): string | null {
  if (examType === ExamType.COMMON && (!locationId || !String(locationId).trim())) {
    return 'O campo Local Padrão é obrigatório.';
  }
  return null;
}
