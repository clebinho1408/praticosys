import test from 'node:test';
import assert from 'node:assert/strict';
import { UserRole, type Instructor } from '../artifacts/praticosys/src/types';
import {
  UNACCREDITED_VEHICLE_WARNING,
  canUseManualPlateInCnh,
  checkSelectedVehicleAccreditation,
  extractCategoryValue,
  isManualPlateEntry,
  stripUiOnlyRequestFlags,
} from '../artifacts/praticosys/src/lib/cnhVehicleRules';

const sampleInstructors: Instructor[] = [
  {
    id: 'inst-1',
    name: 'JOAO INSTRUTOR',
    cpf: '11111111111',
    phone: '47999999999',
    category: 'AB',
    plate: 'LEG0001',
    vehicles: [
      {
        id: 'veh-car-acc',
        instructorId: 'inst-1',
        type: 'CAR',
        brand: 'FIAT',
        model: 'MOBI',
        plate: 'ACC1B23',
        active: true,
        procuracao: true,
        anoFabricacao: '2022',
      },
      {
        id: 'veh-car-unacc',
        instructorId: 'inst-1',
        type: 'CAR',
        brand: 'VW',
        model: 'GOL',
        plate: 'UNA9C88',
        active: true,
        procuracao: false,
        anoFabricacao: '2022',
      },
      {
        id: 'veh-moto-unacc',
        instructorId: 'inst-1',
        type: 'MOTO',
        brand: 'HONDA',
        model: 'CG 160',
        plate: 'MOT1A11',
        active: true,
        procuracao: false,
        anoFabricacao: '2022',
      },
    ],
  },
];

test('canUseManualPlateInCnh allows only ADMIN and SUPERVISOR', () => {
  assert.equal(canUseManualPlateInCnh(UserRole.ADMIN), true);
  assert.equal(canUseManualPlateInCnh(UserRole.SUPERVISOR), true);
  assert.equal(canUseManualPlateInCnh(UserRole.OPERATOR), false);
  assert.equal(canUseManualPlateInCnh(UserRole.INSTRUCTOR), false);
  assert.equal(canUseManualPlateInCnh(UserRole.CONSULTANT), false);
  assert.equal(canUseManualPlateInCnh(UserRole.SCHOOL), false);
  assert.equal(canUseManualPlateInCnh(undefined), false);
});

test('checkSelectedVehicleAccreditation warns when selected plate does not have Veículo Credenciado checked', () => {
  const accredited = checkSelectedVehicleAccreditation({
    instructorName: 'JOAO INSTRUTOR',
    plate: 'ACC1B23',
    category: 'B',
    instructors: sampleInstructors,
  });
  assert.deepEqual(accredited, { isAccredited: true, warningMessage: null });

  const unaccreditedCar = checkSelectedVehicleAccreditation({
    instructorName: 'JOAO INSTRUTOR',
    plate: 'UNA9C88',
    category: 'B',
    instructors: sampleInstructors,
  });
  assert.deepEqual(unaccreditedCar, {
    isAccredited: false,
    warningMessage: UNACCREDITED_VEHICLE_WARNING,
  });

  const unaccreditedMoto = checkSelectedVehicleAccreditation({
    instructorName: 'JOAO INSTRUTOR',
    plate: 'MOT1A11',
    category: 'A',
    instructors: sampleInstructors,
  });
  assert.deepEqual(unaccreditedMoto, {
    isAccredited: false,
    warningMessage: UNACCREDITED_VEHICLE_WARNING,
  });

  const legacyFallbackPlate = checkSelectedVehicleAccreditation({
    instructorName: 'JOAO INSTRUTOR',
    plate: 'LEG0001',
    category: 'B',
    instructors: sampleInstructors,
  });
  assert.deepEqual(legacyFallbackPlate, {
    isAccredited: false,
    warningMessage: UNACCREDITED_VEHICLE_WARNING,
  });
});

test('checkSelectedVehicleAccreditation skips check for manual plate, A DEFINIR, or special PCD/Reabilitacao options', () => {
  assert.equal(
    checkSelectedVehicleAccreditation({
      instructorName: 'JOAO INSTRUTOR',
      plate: 'MAN1234',
      category: 'B',
      instructors: sampleInstructors,
      isManualPlate: true,
    }).isAccredited,
    true,
  );
  assert.equal(
    checkSelectedVehicleAccreditation({
      instructorName: 'JOAO INSTRUTOR',
      plate: 'A DEFINIR',
      category: 'B',
      instructors: sampleInstructors,
    }).isAccredited,
    true,
  );
  assert.equal(
    checkSelectedVehicleAccreditation({
      instructorName: 'PROVA DE DIRECAO PCD',
      plate: '',
      category: 'B',
      instructors: sampleInstructors,
    }).isAccredited,
    true,
  );
});

test('isManualPlateEntry detects plates typed manually when reopening a saved candidate', () => {
  // Placa digitada manualmente (não existe na lista de veículos do instrutor).
  assert.equal(
    isManualPlateEntry({
      instructorName: 'JOAO INSTRUTOR',
      plate: 'MAN1234',
      category: 'B',
      instructors: sampleInstructors,
    }),
    true,
  );
  // Placa cadastrada no instrutor (selecionada na lista) não é manual.
  assert.equal(
    isManualPlateEntry({
      instructorName: 'JOAO INSTRUTOR',
      plate: 'UNA9C88',
      category: 'B',
      instructors: sampleInstructors,
    }),
    false,
  );
  // Veículo de outra categoria não conta como placa do instrutor.
  assert.equal(
    isManualPlateEntry({
      instructorName: 'JOAO INSTRUTOR',
      plate: 'MOT1A11',
      category: 'B',
      instructors: sampleInstructors,
    }),
    true,
  );
  assert.equal(
    isManualPlateEntry({
      instructorName: 'JOAO INSTRUTOR',
      plate: 'MOT1A11',
      category: 'A',
      instructors: sampleInstructors,
    }),
    false,
  );
  // Sem placa, sem instrutor ou opções especiais não é entrada manual.
  assert.equal(
    isManualPlateEntry({
      instructorName: 'JOAO INSTRUTOR',
      plate: 'A DEFINIR',
      category: 'B',
      instructors: sampleInstructors,
    }),
    false,
  );
  assert.equal(
    isManualPlateEntry({
      instructorName: 'PROVA DE DIRECAO PCD',
      plate: 'MAN1234',
      category: 'B',
      instructors: sampleInstructors,
    }),
    false,
  );
});

test('extractCategoryValue handles single and AB combined instructor/plate strings', () => {
  assert.equal(extractCategoryValue('JOAO / CARLOS', 'B', 'B'), 'JOAO / CARLOS');
  assert.equal(extractCategoryValue('Moto: JOAO / Carro: MARIA', 'AB', 'A'), 'JOAO');
  assert.equal(extractCategoryValue('Moto: JOAO / Carro: MARIA', 'AB', 'B'), 'MARIA');
  assert.equal(extractCategoryValue('Moto: MOT1A11 / Carro: ACC1B23', 'AB', 'B'), 'ACC1B23');
});

test('stripUiOnlyRequestFlags removes doCandidatoMoto and doCandidatoCarro before persistence', () => {
  const cleaned = stripUiOnlyRequestFlags({
    studentName: 'CANDIDATO TESTE',
    doCandidatoMoto: true,
    doCandidatoCarro: false,
    vehiclePlate: 'ABC1D23',
  });
  assert.equal('doCandidatoMoto' in cleaned, false);
  assert.equal('doCandidatoCarro' in cleaned, false);
  assert.equal(cleaned.vehiclePlate, 'ABC1D23');
});
