import test from 'node:test';
import assert from 'node:assert/strict';
import * as schema from '../db/schema.js';
import { accessPolicy, AccessDenied, sanitizeMutation } from '../functions/_access-policy.js';
import {
  extractExaminerInstructorName,
  findMatchingCnhBancaForConfirmedSlot,
  getCnhCandidatesForScheduleAndCategory,
  groupExaminerCandidatesByInstructor,
  isCandidateExaminerCompleted,
  maskCpfDisplay,
  summarizeExaminerCategoryCounts,
} from '../functions/_examiner-cnh-list.js';

function createFakeDb(fixtures: Record<string, any[]>) {
  return {
    select() {
      return {
        from(table: any) {
          if (table === schema.examSchedules) return Promise.resolve(fixtures.schedules ?? []);
          if (table === schema.instructors) return Promise.resolve(fixtures.instructors ?? []);
          if (table === schema.drivingSchools) return Promise.resolve(fixtures.schools ?? []);
          if (table === schema.examiners) return Promise.resolve(fixtures.examiners ?? []);
          if (table === schema.cnhbrasilRequests) return Promise.resolve(fixtures.cnh ?? []);
          if (table === schema.cfcRequests) return Promise.resolve(fixtures.cfc ?? []);
          if (table === schema.pcdRequests) return Promise.resolve(fixtures.pcd ?? []);
          if (table === schema.cfcScheduleSlots) return Promise.resolve(fixtures.cfcSlots ?? []);
          if (table === schema.pcdScheduleSlots) return Promise.resolve(fixtures.pcdSlots ?? []);
          if (table === schema.bancaResults) return Promise.resolve(fixtures.bancaResults ?? []);
          if (table === schema.cities) return Promise.resolve(fixtures.cities ?? []);
          return Promise.resolve([]);
        },
      };
    },
  };
}

test('maskCpfDisplay formats full CPF as ***.123.456-** and preserves pre-masked strings', () => {
  assert.equal(maskCpfDisplay('12345678901'), '***.456.789-**');
  assert.equal(maskCpfDisplay('123.456.789-01'), '***.456.789-**');
  assert.equal(maskCpfDisplay('***.456.789-**'), '***.456.789-**');
  assert.equal(maskCpfDisplay('enc:v1:abc'), '***.***.***-**');
  assert.equal(maskCpfDisplay(''), '-');
});

test('findMatchingCnhBancaForConfirmedSlot matches only schools with cnhBrasilProfile enabled', () => {
  const schedules = [
    { id: 'b-pcd', type: 'PCD', status: 'OPEN', date: '2026-12-15', time: '08:00', examinerIds: ['ex-1'] },
    { id: 'b-cancelled', type: 'COMMON', status: 'CANCELLED', date: '2026-12-15', time: '08:00', examinerIds: ['ex-1'] },
    { id: 'b-cnh-1', code: 'B1010', type: 'COMMON', status: 'CLOSED', date: '2026-12-15', time: '08:00', examinerIds: ['ex-1'] },
    { id: 'b-cnh-2', code: 'B2020', type: 'COMMON', status: 'OPEN', date: '2026-12-16', time: '14:00', examinerIds: ['ex-2'] },
  ];
  const slot = {
    schoolId: 'sch-1',
    scheduledDate: '2026-12-15',
    scheduledTime: '08:00',
    examinerId: 'ex-1',
  };

  assert.equal(
    findMatchingCnhBancaForConfirmedSlot(slot, { id: 'sch-1', cnhBrasilProfile: false }, schedules),
    null,
  );
  assert.equal(
    findMatchingCnhBancaForConfirmedSlot(slot, { id: 'sch-1', cnhBrasilProfile: true }, schedules)?.id,
    'b-cnh-1',
  );
  assert.equal(
    findMatchingCnhBancaForConfirmedSlot(
      { schoolId: 'sch-1', scheduledDate: '2026-12-16', scheduledTime: '14:00', examinerId: 'ex-1' },
      {
        id: 'sch-1',
        cnhBrasilProfile: true,
        mainSchedule: {
          autoCnhBancaLinks: [{ scheduleId: 'b-cnh-2', date: '2026-12-16', time: '14:00' }],
        },
      },
      schedules,
    )?.id,
    'b-cnh-2',
  );
});

test('summarizeExaminerCategoryCounts and groupExaminerCandidatesByInstructor separate Moto/Carro, track independent A/B checkoffs, and count pending vs completed', () => {
  const requests = [
    // Candidato AB em Moto (realizado) e Carro (aguardando) com instrutores diferentes
    {
      id: 'cand-ab-moto',
      studentName: 'CARLOS SILVA',
      cpf: '***.111.222-**',
      modulo: 'CNH_BRASIL',
      source: 'STUDENT_DIRECT',
      scheduleId: 'banca-1',
      scheduledCategory: 'A',
      instructor: 'Moto: INSTRUTOR MOTO 1 / Carro: INSTRUTOR CARRO 1',
      status: 'SCHEDULED',
      examinerCompleted: true,
    },
    {
      id: 'cand-ab-carro',
      studentName: 'CARLOS SILVA',
      cpf: '***.111.222-**',
      modulo: 'CNH_BRASIL',
      source: 'STUDENT_DIRECT',
      scheduleId: 'banca-1',
      scheduledCategory: 'B',
      instructor: 'Moto: INSTRUTOR MOTO 1 / Carro: INSTRUTOR CARRO 1',
      status: 'SCHEDULED',
      examinerCompleted: false,
    },
    {
      id: 'cand-a-2',
      studentName: 'ANA SOUZA',
      cpf: '***.333.444-**',
      modulo: 'CNH_BRASIL',
      source: 'STUDENT_DIRECT',
      scheduleId: 'banca-1',
      scheduledCategory: 'A',
      instructor: 'INSTRUTOR MOTO 1',
      status: 'WAITING_RESULT',
      examinerCompleted: false,
    },
    {
      id: 'cand-cancelled',
      studentName: 'IGNORADO CANCELADO',
      cpf: '***.999.999-**',
      modulo: 'CNH_BRASIL',
      source: 'STUDENT_DIRECT',
      scheduleId: 'banca-1',
      scheduledCategory: 'A',
      instructor: 'INSTRUTOR MOTO 1',
      status: 'CANCELLED',
      examinerCompleted: false,
    },
    {
      id: 'cand-other-banca',
      studentName: 'OUTRA BANCA',
      modulo: 'CNH_BRASIL',
      source: 'STUDENT_DIRECT',
      scheduleId: 'banca-2',
      scheduledCategory: 'B',
      instructor: 'INSTRUTOR CARRO 2',
      status: 'SCHEDULED',
      examinerCompleted: false,
    },
  ];

  assert.equal(isCandidateExaminerCompleted(requests[0]), true);
  assert.equal(isCandidateExaminerCompleted(requests[1]), false);
  assert.equal(extractExaminerInstructorName(requests[0].instructor, 'A'), 'INSTRUTOR MOTO 1');
  assert.equal(extractExaminerInstructorName(requests[0].instructor, 'B'), 'INSTRUTOR CARRO 1');

  const counts = summarizeExaminerCategoryCounts(requests, 'banca-1');
  assert.deepEqual(counts, {
    A: { total: 2, pending: 1, completed: 1 },
    B: { total: 1, pending: 1, completed: 0 },
  });

  const motoGroups = groupExaminerCandidatesByInstructor(
    getCnhCandidatesForScheduleAndCategory(requests, 'banca-1', 'A'),
    'A',
  );
  assert.equal(motoGroups.length, 1);
  assert.equal(motoGroups[0].instructorLabel, 'INSTRUTOR MOTO 1');
  assert.equal(motoGroups[0].total, 2);
  assert.equal(motoGroups[0].pending, 1);
  assert.equal(motoGroups[0].completed, 1);
  assert.deepEqual(motoGroups[0].candidates.map(c => c.studentName), ['ANA SOUZA', 'CARLOS SILVA']);

  const carroGroups = groupExaminerCandidatesByInstructor(
    getCnhCandidatesForScheduleAndCategory(requests, 'banca-1', 'B'),
    'B',
  );
  assert.equal(carroGroups.length, 1);
  assert.equal(carroGroups[0].instructorLabel, 'INSTRUTOR CARRO 1');
  assert.equal(carroGroups[0].pending, 1);
  assert.equal(carroGroups[0].completed, 0);
});

test('accessPolicy exposes cnhBrasilProfile to EXAMINER on schools and scopes EXAMINER checkoff mutations strictly', async () => {
  const examiners = [{ id: 'ex-1', name: 'EXAMINADOR 1', categories: ['A', 'B'] }];
  const schools = [
    { id: 'sch-cnh', name: 'CFC CNH', city: 'TIJUCAS', cnhBrasilProfile: true },
    { id: 'sch-std', name: 'CFC PADRAO', city: 'TIJUCAS', cnhBrasilProfile: false },
  ];
  const schedules = [
    { id: 'banca-ex1', type: 'COMMON', status: 'CLOSED', date: '2026-12-15', time: '08:00', examinerIds: ['ex-1'] },
    { id: 'banca-other', type: 'COMMON', status: 'CLOSED', date: '2026-12-15', time: '14:00', examinerIds: ['ex-2'] },
  ];
  const cnh = [
    { id: 'cnh-ok', modulo: 'CNH_BRASIL', examType: 'COMMON', scheduleId: 'banca-ex1', status: 'SCHEDULED', examinerCompleted: false },
    { id: 'cnh-cancelled', modulo: 'CNH_BRASIL', examType: 'COMMON', scheduleId: 'banca-ex1', status: 'CANCELLED', examinerCompleted: false },
    { id: 'cnh-other', modulo: 'CNH_BRASIL', examType: 'COMMON', scheduleId: 'banca-other', status: 'SCHEDULED', examinerCompleted: false },
  ];
  const cfcSlots = [
    { id: 'slot-1', modulo: 'CFC', examType: 'COMMON', schoolId: 'sch-cnh', examinerId: 'ex-1', status: 'SCHEDULED', attendanceConfirmed: true },
    { id: 'slot-2', modulo: 'CFC', examType: 'COMMON', schoolId: 'sch-std', examinerId: 'ex-1', status: 'SCHEDULED', attendanceConfirmed: true },
  ];
  const cfc = [
    { id: 'cfc-req-1', modulo: 'CFC', examType: 'COMMON', schoolId: 'sch-cnh', examinerId: 'ex-1', status: 'SCHEDULED', attendanceConfirmed: true },
  ];

  const db = createFakeDb({ examiners, schools, schedules, cnh, cfc, cfcSlots });
  const policy = await accessPolicy(db, schema, { id: 'u-ex1', role: 'EXAMINER', examinerId: 'ex-1' });

  const visibleSchools = await policy.project(schools, 'schools');
  assert.equal(visibleSchools.find((s: any) => s.id === 'sch-cnh')?.cnhBrasilProfile, true);
  assert.equal(visibleSchools.find((s: any) => s.id === 'sch-std')?.cnhBrasilProfile, false);

  // Permitted: marking assigned non-cancelled CNH_BRASIL candidate as completed
  await policy.authorize('requests', 'PUT', { id: 'cnh-ok', examinerCompleted: true }, {});
  const cleaned = sanitizeMutation('requests', { id: 'cnh-ok', examinerCompleted: true }, schema);
  assert.deepEqual(cleaned, { id: 'cnh-ok', examinerCompleted: true });

  // Rejected: undo (examinerCompleted: false)
  await assert.rejects(
    () => policy.authorize('requests', 'PUT', { id: 'cnh-ok', examinerCompleted: false }, {}),
    AccessDenied,
  );
  // Rejected: extra fields
  await assert.rejects(
    () => policy.authorize('requests', 'PUT', { id: 'cnh-ok', examinerCompleted: true, result: 'APTO' }, {}),
    AccessDenied,
  );
  // Rejected: unassigned banca
  await assert.rejects(
    () => policy.authorize('requests', 'PUT', { id: 'cnh-other', examinerCompleted: true }, {}),
    AccessDenied,
  );
  // Rejected: cancelled candidate
  await assert.rejects(
    () => policy.authorize('requests', 'PUT', { id: 'cnh-cancelled', examinerCompleted: true }, {}),
    AccessDenied,
  );
  // Rejected: non-CNH module
  await assert.rejects(
    () => policy.authorize('requests', 'PUT', { id: 'cfc-req-1', examinerCompleted: true }, {}),
    AccessDenied,
  );
});
