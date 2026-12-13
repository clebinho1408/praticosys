import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatBancaCandidateName,
  formatBancaInstructorHeader,
  groupBancaCandidatesByInstructor,
} from '../functions/_banca-list';
import { buildBancaPdf } from '../functions/_banca-email';

test('formatBancaInstructorHeader formats INSTRUCTOR | PLATE and extracts AB category pairs', () => {
  assert.equal(
    formatBancaInstructorHeader('joao da silva', 'abc1d23', 'B'),
    'JOAO DA SILVA | ABC1D23',
  );
  assert.equal(
    formatBancaInstructorHeader('Moto: CARLOS MOTO / Carro: MARIA CARRO', 'Moto: MOT1A11 / Carro: CAR2B22', 'B'),
    'MARIA CARRO | CAR2B22',
  );
  assert.equal(
    formatBancaInstructorHeader('Moto: CARLOS MOTO / Carro: MARIA CARRO', 'Moto: MOT1A11 / Carro: CAR2B22', 'A'),
    'CARLOS MOTO | MOT1A11',
  );
  assert.equal(
    formatBancaInstructorHeader(null, null, 'B'),
    'SEM INSTRUTOR DEFINIDO',
  );
});

test('formatBancaCandidateName shows candidate name only and appends | SDC for Category B when semDuploComando is true', () => {
  assert.equal(
    formatBancaCandidateName({
      studentName: 'Ana Clara',
      instructor: 'JOAO INSTRUTOR',
      vehiclePlate: 'ABC1D23',
      scheduledCategory: 'B',
      semDuploComando: false,
    }, 'B'),
    'ANA CLARA',
  );
  assert.equal(
    formatBancaCandidateName({
      studentName: 'Bruno Souza',
      socialName: 'Bruno S.',
      instructor: 'JOAO INSTRUTOR',
      vehiclePlate: 'ABC1D23',
      scheduledCategory: 'B',
      semDuploComando: true,
    }, 'B'),
    'BRUNO S. | SDC',
  );
  assert.equal(
    formatBancaCandidateName({
      studentName: 'Carlos Moto',
      scheduledCategory: 'A',
      semDuploComando: true,
    }, 'A'),
    'CARLOS MOTO',
  );
});

test('groupBancaCandidatesByInstructor groups by instructor | plate and keeps # sequential within category', () => {
  const groups = groupBancaCandidatesByInstructor(
    [
      { studentName: 'ZECA', instructor: 'INSTRUTOR BETA', vehiclePlate: 'BBB2B22', scheduledCategory: 'B' },
      { studentName: 'BRUNO', instructor: 'INSTRUTOR ALPHA', vehiclePlate: 'AAA1A11', scheduledCategory: 'B' },
      { studentName: 'ANA', instructor: 'INSTRUTOR ALPHA', vehiclePlate: 'AAA1A11', scheduledCategory: 'B' },
      { studentName: 'DANIEL', instructor: '', vehiclePlate: '', scheduledCategory: 'B' },
    ],
    'B',
  );

  assert.equal(groups.length, 3);
  assert.equal(groups[0].header, 'INSTRUTOR ALPHA | AAA1A11');
  assert.deepEqual(
    groups[0].items.map(i => [i.index + 1, i.candidate.studentName]),
    [[1, 'ANA'], [2, 'BRUNO']],
  );
  assert.equal(groups[1].header, 'INSTRUTOR BETA | BBB2B22');
  assert.deepEqual(
    groups[1].items.map(i => [i.index + 1, i.candidate.studentName]),
    [[3, 'ZECA']],
  );
  assert.equal(groups[2].header, 'SEM INSTRUTOR DEFINIDO');
  assert.deepEqual(
    groups[2].items.map(i => [i.index + 1, i.candidate.studentName]),
    [[4, 'DANIEL']],
  );
});

test('buildBancaPdf generates valid PDF buffer with grouped instructor subheaders and SDC candidates', async () => {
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
        studentName: 'MARIA ALUNA',
        cpf: '12345678901',
        instructor: 'JOAO INSTRUTOR',
        vehiclePlate: 'ABC1D23',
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
  );

  assert.ok(Buffer.isBuffer(pdf));
  assert.ok(pdf.length > 500);
  assert.equal(pdf.subarray(0, 5).toString('utf8'), '%PDF-');
});
