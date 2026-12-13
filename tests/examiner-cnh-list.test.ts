import test from 'node:test';
import assert from 'node:assert/strict';
import * as schema from '../db/schema.js';
import { accessPolicy, AccessDenied, sanitizeMutation } from '../functions/_access-policy.js';
import {
  buildExaminerResultLaunchUpdate,
  extractExaminerInstructorName,
  extractExaminerVehiclePlate,
  findMatchingCnhBancaForConfirmedSlot,
  formatExaminerResultLabel,
  getCnhCandidatesForScheduleAndCategory,
  getExaminerCandidateResultForSchedule,
  groupExaminerCandidatesByInstructor,
  isCandidateExaminerCompleted,
  maskCpfDisplay,
  summarizeExaminerCategoryCounts,
} from '../functions/_examiner-cnh-list.js';
import { confirmedVacancies } from '../artifacts/praticosys/src/lib/cfcConfirmedVacancies';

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

test('extractExaminerVehiclePlate extracts single and AB Moto/Carro plates cleanly', () => {
  assert.equal(extractExaminerVehiclePlate('ABC1D23', 'A'), 'ABC1D23');
  assert.equal(extractExaminerVehiclePlate('Moto: MOT1234 / Carro: CAR5678', 'A'), 'MOT1234');
  assert.equal(extractExaminerVehiclePlate('Moto: MOT1234 / Carro: CAR5678', 'B'), 'CAR5678');
  assert.equal(extractExaminerVehiclePlate('Carro: XYZ9A00', 'B'), 'XYZ9A00');
  assert.equal(extractExaminerVehiclePlate('A DEFINIR', 'A'), '');
  assert.equal(extractExaminerVehiclePlate('', 'B'), '');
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

test('summarizeExaminerCategoryCounts and groupExaminerCandidatesByInstructor track results per schedule including history and A/B independence', () => {
  const requests = [
    {
      id: 'cand-ab-moto',
      studentName: 'CARLOS SILVA',
      cpf: '***.111.222-**',
      modulo: 'CNH_BRASIL',
      source: 'STUDENT_DIRECT',
      scheduleId: 'banca-1',
      scheduledCategory: 'A',
      instructor: 'Moto: INSTRUTOR MOTO 1 / Carro: INSTRUTOR CARRO 1',
      vehiclePlate: 'MOT1111',
      status: 'DONE',
      result: 'APTO',
      examinerCompleted: true,
      examHistory: [{ id: 'h1', scheduleId: 'banca-1', category: 'A', result: 'APTO' }],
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
      vehiclePlate: 'CAR2222',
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
      id: 'cand-reagendado-depois',
      studentName: 'PEDRO CANCELADO',
      cpf: '***.777.888-**',
      modulo: 'CNH_BRASIL',
      source: 'STUDENT_DIRECT',
      scheduleId: 'banca-2', // Já foi reagendado para banca-2 depois de CANCELADO em banca-1
      scheduledCategory: 'B',
      instructor: 'INSTRUTOR CARRO 1',
      status: 'SCHEDULED',
      result: 'CANCELADO',
      examinerCompleted: false,
      examHistory: [
        { id: 'h2', scheduleId: 'banca-1', category: 'B', result: 'CANCELADO', observation: 'Chuva forte' },
      ],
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
  ];

  assert.equal(isCandidateExaminerCompleted(requests[0], 'banca-1'), true);
  assert.equal(isCandidateExaminerCompleted(requests[1], 'banca-1'), false);
  // Em banca-1, Pedro Cancelado aparece como CANCELADO; em banca-2 (atual) volta a ficar Aguardando!
  assert.deepEqual(getExaminerCandidateResultForSchedule(requests[3], 'banca-1'), {
    launched: true,
    result: 'CANCELADO',
    reason: 'Chuva forte',
    legacyCompleted: false,
  });
  assert.deepEqual(getExaminerCandidateResultForSchedule(requests[3], 'banca-2'), {
    launched: false,
    result: null,
    reason: '',
    legacyCompleted: false,
  });
  assert.equal(formatExaminerResultLabel('CANCELADO'), 'Cancelado');
  assert.equal(extractExaminerInstructorName(requests[0].instructor, 'A'), 'INSTRUTOR MOTO 1');
  assert.equal(extractExaminerInstructorName(requests[0].instructor, 'B'), 'INSTRUTOR CARRO 1');

  const counts = summarizeExaminerCategoryCounts(requests, 'banca-1');
  assert.deepEqual(counts, {
    A: { total: 2, pending: 1, completed: 1 },
    B: { total: 2, pending: 1, completed: 1 },
  });

  const motoGroups = groupExaminerCandidatesByInstructor(
    getCnhCandidatesForScheduleAndCategory(requests, 'banca-1', 'A'),
    'A',
    'banca-1',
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
    'banca-1',
  );
  assert.equal(carroGroups.length, 1);
  assert.equal(carroGroups[0].pending, 1);
  assert.equal(carroGroups[0].completed, 1);
});

test('buildExaminerResultLaunchUpdate transitions APTO to DONE and INAPTO/FALTOU/CANCELADO to WAITING_SCHEDULING with history & reason', () => {
  const candidate = {
    id: 'cand-1',
    studentName: 'MARIA',
    scheduleId: 'b-1',
    scheduledCategory: 'B',
    scheduledDate: '2026-12-15',
    scheduledTime: '08:00',
    examHistory: [],
  };
  const schedule = { id: 'b-1', code: 'B1010', date: '2026-12-15', time: '08:00' };

  const aptoUpdate = buildExaminerResultLaunchUpdate({
    candidate,
    schedule,
    result: 'APTO',
    examinerNames: 'EXAMINADOR 1',
    now: new Date('2026-12-15T08:30:00Z'),
  });
  assert.equal(aptoUpdate.status, 'DONE');
  assert.equal(aptoUpdate.result, 'APTO');
  assert.equal(aptoUpdate.examinerCompleted, true);
  assert.equal(aptoUpdate.attendanceConfirmed, false);
  assert.equal(aptoUpdate.examHistory.length, 1);
  assert.equal(aptoUpdate.examHistory[0].scheduleId, 'b-1');

  assert.throws(
    () =>
      buildExaminerResultLaunchUpdate({
        candidate,
        schedule,
        result: 'CANCELADO',
        reason: '   ',
        examinerNames: 'EXAMINADOR 1',
      }),
    /motivo/i,
  );

  const cancelUpdate = buildExaminerResultLaunchUpdate({
    candidate,
    schedule,
    result: 'CANCELADO',
    reason: 'Veículo sem documentação',
    examinerNames: 'EXAMINADOR 1',
    now: new Date('2026-12-15T08:30:00Z'),
  });
  assert.equal(cancelUpdate.status, 'WAITING_SCHEDULING');
  assert.equal(cancelUpdate.result, 'CANCELADO');
  assert.equal(cancelUpdate.observation, 'Veículo sem documentação');
  assert.equal(cancelUpdate.examHistory[0].observation, 'Veículo sem documentação');
});

test('accessPolicy enforces CNH_BRASIL result launch rules for EXAMINER and prevents re-launch/undo', async () => {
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
    { id: 'cnh-ok', modulo: 'CNH_BRASIL', examType: 'COMMON', scheduleId: 'banca-ex1', status: 'SCHEDULED', examinerCompleted: false, examHistory: [] },
    { id: 'cnh-wait-res', modulo: 'CNH_BRASIL', examType: 'COMMON', scheduleId: 'banca-ex1', status: 'WAITING_RESULT', examinerCompleted: false, examHistory: [] },
    {
      id: 'cnh-already-done',
      modulo: 'CNH_BRASIL',
      examType: 'COMMON',
      scheduleId: 'banca-ex1',
      status: 'DONE',
      result: 'APTO',
      examinerCompleted: true,
      examHistory: [{ id: 'h1', scheduleId: 'banca-ex1', result: 'APTO' }],
    },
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

  // Permitted: launching APTO during exam (SCHEDULED -> DONE)
  const aptoPayload = {
    id: 'cnh-ok',
    status: 'DONE',
    result: 'APTO',
    observation: '',
    attendanceConfirmed: false,
    examinerCompleted: true,
    examHistory: [{ id: 'h-new', scheduleId: 'banca-ex1', result: 'APTO' }],
  };
  await policy.authorize('requests', 'PUT', aptoPayload, {});
  const cleaned = sanitizeMutation('requests', aptoPayload, schema);
  assert.equal(cleaned.result, 'APTO');

  // Permitted: launching CANCELADO from WAITING_RESULT -> WAITING_SCHEDULING with reason
  await policy.authorize(
    'requests',
    'PUT',
    {
      id: 'cnh-wait-res',
      status: 'WAITING_SCHEDULING',
      result: 'CANCELADO',
      observation: 'Pane mecânica no veículo',
      attendanceConfirmed: false,
      examinerCompleted: true,
      examHistory: [{ id: 'h-cancel', scheduleId: 'banca-ex1', result: 'CANCELADO', observation: 'Pane mecânica no veículo' }],
    },
    {},
  );

  // Rejected: CANCELADO without reason
  await assert.rejects(
    () =>
      policy.authorize(
        'requests',
        'PUT',
        {
          id: 'cnh-ok',
          status: 'WAITING_SCHEDULING',
          result: 'CANCELADO',
          observation: '   ',
          attendanceConfirmed: false,
          examinerCompleted: true,
          examHistory: [{ id: 'h-cancel', scheduleId: 'banca-ex1', result: 'CANCELADO' }],
        },
        {},
      ),
    AccessDenied,
  );

  // Rejected: re-launching result on already finalized candidate
  await assert.rejects(
    () =>
      policy.authorize(
        'requests',
        'PUT',
        {
          id: 'cnh-already-done',
          status: 'WAITING_SCHEDULING',
          result: 'INAPTO',
          observation: '',
          attendanceConfirmed: false,
          examinerCompleted: true,
          examHistory: [{ id: 'h1', scheduleId: 'banca-ex1', result: 'APTO' }, { id: 'h2', scheduleId: 'banca-ex1', result: 'INAPTO' }],
        },
        {},
      ),
    AccessDenied,
  );

  // Rejected: unassigned banca
  await assert.rejects(
    () =>
      policy.authorize(
        'requests',
        'PUT',
        {
          id: 'cnh-other',
          status: 'DONE',
          result: 'APTO',
          observation: '',
          attendanceConfirmed: false,
          examinerCompleted: true,
          examHistory: [{ id: 'h-x', scheduleId: 'banca-other', result: 'APTO' }],
        },
        {},
      ),
    AccessDenied,
  );

  // Rejected: cancelled candidate
  await assert.rejects(
    () =>
      policy.authorize(
        'requests',
        'PUT',
        {
          id: 'cnh-cancelled',
          status: 'DONE',
          result: 'APTO',
          observation: '',
          attendanceConfirmed: false,
          examinerCompleted: true,
          examHistory: [{ id: 'h-y', scheduleId: 'banca-ex1', result: 'APTO' }],
        },
        {},
      ),
    AccessDenied,
  );

  // Projection keeps CNH_BRASIL candidate fields (studentName, scheduleId, examHistory, result)
  // after launching INAPTO/FALTOU/CANCELADO (which returns status to WAITING_SCHEDULING)
  const projectedAfterInapto = await policy.project(
    [
      {
        id: 'cnh-inapto',
        modulo: 'CNH_BRASIL',
        examType: 'COMMON',
        source: 'STUDENT_DIRECT',
        schoolId: 'CNH_BRASIL',
        studentName: 'Lucas Ferreira',
        cpf: '12345678901',
        instructor: 'JOAO MOTO',
        vehiclePlate: 'MOT9B88',
        scheduleId: 'banca-ex1',
        status: 'WAITING_SCHEDULING',
        result: 'INAPTO',
        examinerCompleted: true,
        examHistory: [{ id: 'h-inapto', scheduleId: 'banca-ex1', result: 'INAPTO' }],
      },
    ],
    'requests',
  );
  assert.equal(projectedAfterInapto.length, 1);
  assert.equal(projectedAfterInapto[0].studentName, 'Lucas Ferreira');
  assert.equal(projectedAfterInapto[0].scheduleId, 'banca-ex1');
  assert.equal(projectedAfterInapto[0].result, 'INAPTO');
  assert.equal(projectedAfterInapto[0].cpf, '***.456.789-**');
  assert.equal(projectedAfterInapto[0].examHistory?.length, 1);
});

test('accessPolicy keeps examiner defaultMaxSlotsA/B/Mudanca for EXAMINER and SCHOOL so confirmedVacancies matches Admin', async () => {
  const examiners = [
    {
      id: 'ex-1',
      name: 'Carlos Examinador',
      registrationNumber: 'EX-999',
      email: 'carlos@example.com',
      phone: '11999999999',
      categories: ['A', 'B', 'C', 'D', 'E'],
      canExamCommon: true,
      canExamPCD: false,
      defaultMaxSlotsA: 10,
      defaultMaxSlotsB: 12,
      defaultMaxSlotsMudanca: 6,
      examRotation: true,
    },
  ];
  const schools = [{ id: 'sch-1', name: 'Autoescola Modelo', cnhBrasilProfile: true }];
  const db = createFakeDb({ examiners, schools });

  const exPolicy = await accessPolicy(db, schema, { id: 'u-ex1', role: 'EXAMINER', examinerId: 'ex-1' });
  const schoolPolicy = await accessPolicy(db, schema, { id: 'u-sch1', role: 'SCHOOL', schoolId: 'sch-1' });

  const exProjected = await exPolicy.project(examiners, 'examiners');
  const schoolProjected = await schoolPolicy.project(examiners, 'examiners');

  assert.equal(exProjected[0].defaultMaxSlotsA, 10);
  assert.equal(exProjected[0].defaultMaxSlotsB, 12);
  assert.equal(exProjected[0].defaultMaxSlotsMudanca, 6);
  assert.equal(exProjected[0].registrationNumber, undefined);
  assert.equal(exProjected[0].email, undefined);

  assert.equal(schoolProjected[0].defaultMaxSlotsA, 10);
  assert.equal(schoolProjected[0].defaultMaxSlotsB, 12);
  assert.equal(schoolProjected[0].defaultMaxSlotsMudanca, 6);

  const sampleConfirmedFixa = {
    requestType: 'FIXA' as any,
    examinerId: 'ex-1',
    categoryQuantities: null,
    examType: 'COMMON' as any,
    intendedCategory: 'A,B',
    schoolId: 'sch-1',
  };
  assert.deepEqual(confirmedVacancies(sampleConfirmedFixa, exProjected), [
    ['A', 10],
    ['B', 12],
  ]);
});
