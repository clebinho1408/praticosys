import { UserRole, type Instructor } from '../types';

export const UNACCREDITED_VEHICLE_WARNING =
  'Não é possível prosseguir com o agendamento, pois o veículo não está credenciado junto ao Detran.';

export function canUseManualPlateInCnh(role?: UserRole | string | null): boolean {
  return role === UserRole.ADMIN || role === UserRole.SUPERVISOR;
}

export function extractCategoryValue(
  combinedValue: string | undefined,
  intendedCategory: string | undefined,
  category: 'A' | 'B',
): string {
  const raw = (combinedValue || '').trim();
  if (!raw) return '';
  if (intendedCategory !== 'AB') return raw;
  const parts = (combinedValue || '').split(' / ');
  const part = parts[category === 'A' ? 0 : 1] || '';
  return part.replace(category === 'A' ? /^Moto:\s*/ : /^Carro:\s*/, '').trim();
}

export interface VehicleAccreditationCheckInput {
  instructorName?: string | null;
  plate?: string | null;
  category: 'A' | 'B';
  instructors: Instructor[];
  isManualPlate?: boolean;
}

export interface VehicleAccreditationCheckResult {
  isAccredited: boolean;
  warningMessage: string | null;
}

export function checkSelectedVehicleAccreditation({
  instructorName,
  plate,
  category,
  instructors,
  isManualPlate = false,
}: VehicleAccreditationCheckInput): VehicleAccreditationCheckResult {
  if (isManualPlate) {
    return { isAccredited: true, warningMessage: null };
  }

  const trimmedPlate = (plate || '').trim();
  if (!trimmedPlate || trimmedPlate === 'A DEFINIR') {
    return { isAccredited: true, warningMessage: null };
  }

  const trimmedInstructor = (instructorName || '').trim();
  if (
    !trimmedInstructor ||
    trimmedInstructor === 'A DEFINIR' ||
    trimmedInstructor === 'PROVA DE DIRECAO PCD' ||
    trimmedInstructor === 'PROVA DE REABILITACAO'
  ) {
    return { isAccredited: true, warningMessage: null };
  }

  const instructor = instructors.find((item) => item.name === trimmedInstructor);
  if (!instructor) {
    return { isAccredited: true, warningMessage: null };
  }

  const expectedType = category === 'A' ? 'MOTO' : 'CAR';
  const normalizedTargetPlate = trimmedPlate.toUpperCase();
  const vehicle =
    instructor.vehicles?.find(
      (v) =>
        v.type === expectedType &&
        v.active &&
        (v.plate || '').trim().toUpperCase() === normalizedTargetPlate,
    ) ||
    instructor.vehicles?.find(
      (v) =>
        v.type === expectedType &&
        (v.plate || '').trim().toUpperCase() === normalizedTargetPlate,
    );

  if (vehicle?.procuracao === true) {
    return { isAccredited: true, warningMessage: null };
  }

  return {
    isAccredited: false,
    warningMessage: UNACCREDITED_VEHICLE_WARNING,
  };
}

/**
 * Detecta se a placa gravada foi digitada manualmente (checkbox "Inserir placa
 * manualmente"). A marcação do checkbox é apenas de UI e não é persistida, por
 * isso, ao reabrir um candidato para edição, consideramos manual a placa que não
 * corresponde a nenhum veículo do tipo da categoria cadastrado no instrutor.
 */
export function isManualPlateEntry({
  instructorName,
  plate,
  category,
  instructors,
}: VehicleAccreditationCheckInput): boolean {
  const trimmedPlate = (plate || '').trim();
  if (!trimmedPlate || trimmedPlate === 'A DEFINIR') return false;

  const trimmedInstructor = (instructorName || '').trim();
  if (
    !trimmedInstructor ||
    trimmedInstructor === 'A DEFINIR' ||
    trimmedInstructor === 'PROVA DE DIRECAO PCD' ||
    trimmedInstructor === 'PROVA DE REABILITACAO'
  ) {
    return false;
  }

  const instructor = instructors.find((item) => item.name === trimmedInstructor);
  if (!instructor) return false;

  const expectedType = category === 'A' ? 'MOTO' : 'CAR';
  const normalizedPlate = trimmedPlate.toUpperCase();
  const isListedVehicle = (instructor.vehicles ?? []).some(
    (v) =>
      v.type === expectedType &&
      (v.plate || '').trim().toUpperCase() === normalizedPlate,
  );

  return !isListedVehicle;
}

export function stripUiOnlyRequestFlags<T extends Record<string, any>>(
  payload: T,
): Omit<T, 'doCandidatoMoto' | 'doCandidatoCarro'> {
  const { doCandidatoMoto: _moto, doCandidatoCarro: _carro, ...rest } = payload;
  return rest;
}
