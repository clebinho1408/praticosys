import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatBancaCandidateName,
  formatBancaInstructorHeader,
  getBancaCandidateDisplayParts,
  groupBancaCandidatesByInstructor,
  type BancaListInstructor,
} from '../functions/_banca-list';
import { buildBancaPdf } from '../functions/_banca-email';

const sampleInstructors: BancaListInstructor[] = [
  {
    name: 'JOAO INSTRUTOR',
    vehicles: [
      { type: 'MOTO', plate: 'MOT1A11', active: true },
      { type: 'CAR', plate: 'AAA1A11', active: true },
    ],
  },
  {
    name: 'CARLOS INSTRUTOR',
    vehicles: [
      { type: 'CAR', plate: 'XYZ9K88', active: true },
    ],
  },
];

test('formatBancaInstructorHeader prefixes INSTRUTOR:, keeps registered plate, and omits unregistered plate from header', () => {
  assert.equal(
    formatBancaInstructorHeader('joao da silva', 'abc1d23', 'B'),
    'INSTRUTOR: JOAO DA SILVA | ABC1D23',
  );
  assert.equal(
    formatBancaInstructorHeader('Moto: CARLOS MOTO / Carro: MARIA CARRO', 'Moto: MOT1A11 / Carro: CAR2B22', 'B'),
    'INSTRUTOR: MARIA CARRO | CAR2B22',
  );
  assert.equal(
    formatBancaInstructorHeader('Moto: CARLOS MOTO / Carro: MARIA CARRO', 'Moto: MOT1A11 / Carro: CAR2B22', 'A'),
    'INSTRUTOR: CARLOS MOTO | MOT1A11',
  );
  assert.equal(
    formatBancaInstructorHeader('JOAO INSTRUTOR', 'AAA1A11', 'B', sampleInstructors),
    'INSTRUTOR: JOAO INSTRUTOR | AAA1A11',
  );
  assert.equal(
    formatBancaInstructorHeader('JOAO INSTRUTOR', 'AVU9Z99', 'B', sampleInstructors),
    'INSTRUTOR: JOAO INSTRUTOR',
  );
  assert.equal(
    formatBancaInstructorHeader(null, null, 'B'),
    'SEM INSTRUTOR DEFINIDO',
  );
});

test('getBancaCandidateDisplayParts & formatBancaCandidateName format SDC and unregistered plates by category', () => {
  assert.equal(
    formatBancaCandidateName({
      studentName: 'Ana Clara',
      instructor: 'JOAO INSTRUTOR',
      vehiclePlate: 'AAA1A11',
      scheduledCategory: 'B',
      semDuploComando: false,
    }, 'B', sampleInstructors),
    'ANA CLARA',
  );

  // Registered plate + SDC in Category B
  assert.deepEqual(
    getBancaCandidateDisplayParts({
      studentName: 'Bruno Souza',
      socialName: 'Bruno S.',
      instructor: 'JOAO INSTRUTOR',
      vehiclePlate: 'AAA1A11',
      scheduledCategory: 'B',
      semDuploComando: true,
    }, 'B', sampleInstructors),
    { name: 'BRUNO S.', suffix: '| SDC', smallNormal: false },
  );

  // Unregistered plate in Category A -> PLACA: ... (never SDC)
  assert.deepEqual(
    getBancaCandidateDisplayParts({
      studentName: 'Carlos Moto',
      instructor: 'JOAO INSTRUTOR',
      vehiclePlate: 'MOT9Z99',
      scheduledCategory: 'A',
      semDuploComando: true,
    }, 'A', sampleInstructors),
    { name: 'CARLOS MOTO', suffix: 'PLACA: MOT9Z99', smallNormal: true },
  );

  // Unregistered plate in Category B with SDC = false -> PLACA: ... (no SDC)
  assert.deepEqual(
    getBancaCandidateDisplayParts({
      studentName: 'Daniela Carro',
      instructor: 'JOAO INSTRUTOR',
      vehiclePlate: 'ZZZ8Y88',
      scheduledCategory: 'B',
      semDuploComando: false,
    }, 'B', sampleInstructors),
    { name: 'DANIELA CARRO', suffix: 'PLACA: ZZZ8Y88', smallNormal: true },
  );

  // Unregistered plate in Category B with SDC = true -> SDC - PLACA: ...
  assert.deepEqual(
    getBancaCandidateDisplayParts({
      studentName: 'Eduardo Carro',
      instructor: 'JOAO INSTRUTOR',
      vehiclePlate: 'ZZZ8Y88',
      scheduledCategory: 'B',
      semDuploComando: true,
    }, 'B', sampleInstructors),
    { name: 'EDUARDO CARRO', suffix: 'SDC - PLACA: ZZZ8Y88', smallNormal: true },
  );
});

test('groupBancaCandidatesByInstructor groups unregistered-plate candidates under INSTRUTOR: NOME and keeps # sequential', () => {
  const groups = groupBancaCandidatesByInstructor(
    [
      { studentName: 'ZECA', instructor: 'CARLOS INSTRUTOR', vehiclePlate: 'XYZ9K88', scheduledCategory: 'B' },
      { studentName: 'BRUNO', instructor: 'JOAO INSTRUTOR', vehiclePlate: 'AAA1A11', scheduledCategory: 'B' },
      { studentName: 'ANA', instructor: 'JOAO INSTRUTOR', vehiclePlate: 'AAA1A11', scheduledCategory: 'B' },
      { studentName: 'DANIEL', instructor: 'JOAO INSTRUTOR', vehiclePlate: 'AVU1B22', scheduledCategory: 'B', semDuploComando: true },
    ],
    'B',
    sampleInstructors,
  );

  assert.equal(groups.length, 3);
  assert.equal(groups[0].header, 'INSTRUTOR: CARLOS INSTRUTOR | XYZ9K88');
  assert.deepEqual(
    groups[0].items.map(i => [i.index + 1, i.candidate.studentName]),
    [[1, 'ZECA']],
  );
  assert.equal(groups[1].header, 'INSTRUTOR: JOAO INSTRUTOR');
  assert.deepEqual(
    groups[1].items.map(i => [i.index + 1, i.candidate.studentName]),
    [[2, 'DANIEL']],
  );
  assert.equal(groups[2].header, 'INSTRUTOR: JOAO INSTRUTOR | AAA1A11');
  assert.deepEqual(
    groups[2].items.map(i => [i.index + 1, i.candidate.studentName]),
    [[3, 'ANA'], [4, 'BRUNO']],
  );
});

test('buildBancaPdf generates valid PDF buffer with INSTRUTOR: headers and unregistered plates next to names', async () => {
  const pdf = await buildBancaPdf(
    {
      code: 'B1001',
      date: '2026-12-15',
      time: '08:00',
      agencyName: 'DETRAN TESTE',
      cityName: 'JOINVILLE',
    },
    [{ name: 'EXAMINADOR UM', email: 'exam@example.com', registrationNumber: '123' }],
    [
      {
        studentName: 'LUCAS MOTO',
        cpf: '11122233344',
        instructor: 'JOAO INSTRUTOR',
        vehiclePlate: 'MOT9Z99',
        scheduledCategory: 'A',
        semDuploComando: false,
      },
      {
        studentName: 'MARIA ALUNA',
        cpf: '12345678901',
        instructor: 'JOAO INSTRUTOR',
        vehiclePlate: 'AVU1B22',
        scheduledCategory: 'B',
        semDuploComando: true,
      },
      {
        studentName: 'PEDRO ALUNO',
        cpf: '98765432100',
        instructor: 'CARLOS INSTRUTOR',
        vehiclePlate: 'XYZ9K88',
        scheduledCategory: 'B',
        semDuploComando: false,
      },
    ],
    sampleInstructors,
  );

  assert.ok(Buffer.isBuffer(pdf));
  assert.ok(pdf.length > 500);
  assert.equal(pdf.subarray(0, 5).toString('utf8'), '%PDF-');
});
