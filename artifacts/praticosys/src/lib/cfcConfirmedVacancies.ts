import { ExamType, RequestType, type Examiner, type ExamRequest } from '../types';

/** Fixed appointments show the current examiner's capacity, not the request's old quantities. */
export function confirmedVacancies(
  request: Pick<ExamRequest, 'requestType' | 'examinerId' | 'categoryQuantities' | 'examType' | 'intendedCategory' | 'schoolId'>,
  examiners: Examiner[],
): [string, number][] {
  if (request.categoryQuantities && Object.keys(request.categoryQuantities).length > 0) {
    // Se houver categoryQuantities, filtra chaves válidas (A, B, C, D, E, PCD) com quantidade > 0 ou definidos
    const entries = Object.entries(request.categoryQuantities).filter(([_, qty]) => qty != null && !isNaN(Number(qty)));
    if (entries.length > 0) return entries as [string, number][];
  }
  const examiner = examiners.find(item => item.id === request.examinerId);
  if (!examiner) return [];
  const categories = (request.intendedCategory || 'A,B').split(',').map(c => c.trim()).filter(Boolean);
  const result: [string, number][] = [];
  for (const cat of categories) {
    let val: number | null | undefined = null;
    if (cat === 'A') val = examiner.defaultMaxSlotsA;
    else if (cat === 'B') val = examiner.defaultMaxSlotsB;
    else if (['C', 'D', 'E'].includes(cat)) val = examiner.defaultMaxSlotsMudanca;
    if (val != null) {
      result.push([cat, Number(val)]);
    }
  }
  return result;
}
