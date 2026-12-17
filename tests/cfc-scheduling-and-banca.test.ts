import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyExaminerSlotsToCategoryQuantities,
  applyExaminerSlotsToFormStrings,
  buildRepositionSlotPayload,
  buildSoftCancelPedidoPatch,
  validateCnhScheduleLocation,
} from '../artifacts/praticosys/src/lib/cfcSchedulingHelpers';
import { ExamStatus, ExamType, RequestType } from '../artifacts/praticosys/src/types';
import { accessPolicy, sanitizeMutation } from '../functions/_access-policy';
import * as schema from '../db/schema';

test('applyExaminerSlotsToCategoryQuantities pulls A, B, and C/D/E from examiner defaults', () => {
  const examiner = {
    defaultMaxSlotsA: 6,
    defaultMaxSlotsB: 12,
    defaultMaxSlotsMudanca: 4,
  };
  const settings = {
    defaultMaxSlotsA: 10,
    defaultMaxSlotsB: 10,
    defaultMaxSlotsMudanca: 10,
  };

  assert.deepEqual(
    applyExaminerSlotsToCategoryQuantities('A,B', examiner, settings, { A: 2, B: 3 }),
    { A: 6, B: 12 },
  );
  assert.deepEqual(
    applyExaminerSlotsToCategoryQuantities('C,D,E', examiner, settings, {}),
    { C: 4, D: 4, E: 4 },
  );
  assert.deepEqual(
    applyExaminerSlotsToCategoryQuantities('A,C,PCD', examiner, settings, {}),
    { A: 6, C: 4 },
  );
});

test('applyExaminerSlotsToFormStrings updates string quantities when examiner changes', () => {
  const examiner = {
    defaultMaxSlotsA: 7,
    defaultMaxSlotsB: 9,
    defaultMaxSlotsMudanca: 3,
  };
  const settings = {
    defaultMaxSlotsA: 10,
    defaultMaxSlotsB: 10,
    defaultMaxSlotsMudanca: 10,
  };

  const result = applyExaminerSlotsToFormStrings(examiner, settings, {
    A: '10',
    B: '10',
    C: '10',
    D: '10',
    E: '10',
    PCD: '10',
  });

  assert.deepEqual(result, {
    A: '7',
    B: '9',
    C: '3',
    D: '3',
    E: '3',
    PCD: '10',
  });
});

test('applyExaminerSlotsToFormStrings falls back to settings only when examiner value is null', () => {
  const result = applyExaminerSlotsToFormStrings(
    { defaultMaxSlotsA: 5, defaultMaxSlotsB: null, defaultMaxSlotsMudanca: null },
    { defaultMaxSlotsA: 10, defaultMaxSlotsB: 14, defaultMaxSlotsMudanca: 8 },
    { A: '1', B: '2', C: '3', D: '4', E: '5' },
  );
  assert.deepEqual(result, { A: '5', B: '14', C: '8', D: '8', E: '8' });
});

test('buildSoftCancelPedidoPatch clears scheduling details and returns item to WAITING_SCHEDULING', () => {
  assert.deepEqual(buildSoftCancelPedidoPatch(), {
    status: ExamStatus.WAITING_SCHEDULING,
    scheduleId: null,
    examinerId: null,
    scheduledDate: null,
    scheduledTime: null,
    attendanceConfirmed: false,
  });
});

test('buildRepositionSlotPayload creates WAITING_SCHEDULING REPOSICAO slot preserving categoryQuantities', () => {
  const payload = buildRepositionSlotPayload({
    schoolId: 'school-1',
    examType: ExamType.COMMON,
    intendedCategory: 'A,B',
    categoryQuantities: { A: 5, B: 8 },
  });

  assert.deepEqual(payload, {
    schoolId: 'school-1',
    examType: ExamType.COMMON,
    requestType: RequestType.REPOSICAO,
    intendedCategory: 'A,B',
    categoryQuantities: { A: 5, B: 8 },
    status: ExamStatus.WAITING_SCHEDULING,
    attendanceConfirmed: false,
    observation: 'Reposição por cancelamento',
  });
});

test('validateCnhScheduleLocation enforces mandatory Local Padrão for CNH do Brasil schedules', () => {
  assert.equal(validateCnhScheduleLocation(ExamType.COMMON, null), 'O campo Local Padrão é obrigatório.');
  assert.equal(validateCnhScheduleLocation(ExamType.COMMON, ''), 'O campo Local Padrão é obrigatório.');
  assert.equal(validateCnhScheduleLocation(ExamType.COMMON, 'loc-1'), null);
  assert.equal(validateCnhScheduleLocation(ExamType.PCD, null), null);
});

test('SCHOOL role can soft-cancel or delete unconfirmed CFC request from Aguardando Confirmação', async () => {
  const fixtures = {
    drivingSchools: [{ id: 'school-1', name: 'Autoescola A' }],
    examiners: [{ id: 'ex-1', name: 'Examinador 1' }],
    cfcRequests: [{
      id: 'req-cfc-1',
      schoolId: 'school-1',
      modulo: 'CFC',
      examType: 'COMMON',
      status: 'SCHEDULED',
      attendanceConfirmed: false,
      scheduledDate: '2026-12-20',
      scheduledTime: '08:00',
      examinerId: 'ex-1',
    }],
  };
  const fakeDb = {
    select() {
      return {
        from(table: any) {
          if (table === schema.drivingSchools) return Promise.resolve(fixtures.drivingSchools);
          if (table === schema.examiners) return Promise.resolve(fixtures.examiners);
          if (table === schema.cfcRequests) return Promise.resolve(fixtures.cfcRequests);
          return Promise.resolve([]);
        },
      };
    },
  };
  const policy = await accessPolicy(fakeDb, schema, {
    id: 'u-school',
    role: 'SCHOOL',
    schoolId: 'school-1',
  });

  await policy.authorize('requests', 'PUT', {
    id: 'req-cfc-1',
    ...buildSoftCancelPedidoPatch(),
  }, {});

  await policy.authorize('requests', 'DELETE', {}, { id: 'req-cfc-1' });

  const sanitized = sanitizeMutation('schedule-slots', buildRepositionSlotPayload({
    schoolId: 'school-1',
    examType: ExamType.COMMON,
    intendedCategory: 'A,B',
    categoryQuantities: { A: 4, B: 6 },
  }), schema);
  assert.deepEqual(sanitized.categoryQuantities, { A: 4, B: 6 });
});
