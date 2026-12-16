import test from 'node:test';
import assert from 'node:assert/strict';
import {
  drivingSchools,
  examiners,
  examSchedules,
  cfcScheduleSlots,
  cfcRequests,
  cnhbrasilRequests,
  pcdRequests,
  blockedDates,
  systemSettings,
  cities,
  examLocations,
} from '../db/schema.js';
import {
  findLinkedBancaConflictOnSchoolUpdate,
  planRotationSyncOnCnhBancaUpdate,
  syncAllRotationSchedulesOnDb,
  syncDerivedSchedulesOnSchoolUpdate,
  syncRotationOnCnhBancaUpdate,
} from '../functions/_school-sync-propagation.js';
import { planCnhRotationBancas } from '../functions/_cnh-auto-bancas.js';
import { validateUserRequiredFields } from '../functions/_input-validation.js';

function createMemoryDb(seed: {
  drivingSchools?: any[];
  examiners?: any[];
  examSchedules?: any[];
  cfcScheduleSlots?: any[];
  cfcRequests?: any[];
  cnhbrasilRequests?: any[];
  pcdRequests?: any[];
  blockedDates?: any[];
  systemSettings?: any[];
  cities?: any[];
  examLocations?: any[];
}) {
  const store = new Map<any, any[]>([
    [drivingSchools, [...(seed.drivingSchools ?? [])]],
    [examiners, [...(seed.examiners ?? [])]],
    [examSchedules, [...(seed.examSchedules ?? [])]],
    [cfcScheduleSlots, [...(seed.cfcScheduleSlots ?? [])]],
    [cfcRequests, [...(seed.cfcRequests ?? [])]],
    [cnhbrasilRequests, [...(seed.cnhbrasilRequests ?? [])]],
    [pcdRequests, [...(seed.pcdRequests ?? [])]],
    [blockedDates, [...(seed.blockedDates ?? [])]],
    [systemSettings, [...(seed.systemSettings ?? [])]],
    [cities, [...(seed.cities ?? [])]],
    [examLocations, [...(seed.examLocations ?? [])]],
  ]);

  const matchEq = (table: any, row: any, whereClause: any): boolean => {
    if (!whereClause) return true;
    const chunks = whereClause?.queryChunks;
    if (!Array.isArray(chunks)) return true;
    let colName: string | null = null;
    let expected: any = undefined;
    for (const chunk of chunks) {
      if (chunk && typeof chunk === 'object' && 'name' in chunk && 'table' in chunk) {
        colName = chunk.name;
      } else if (chunk && typeof chunk === 'object' && 'encoder' in chunk && 'value' in chunk) {
        expected = chunk.value;
      }
    }
    if (!colName) return true;
    for (const [propKey, colDef] of Object.entries(table)) {
      if ((colDef as any)?.name === colName) {
        return row[propKey] === expected;
      }
    }
    return row[colName] === expected;
  };

  return {
    store,
    select() {
      return {
        from(table: any) {
          const getRows = () => [...(store.get(table) ?? [])];
          return {
            then(resolve: any, reject: any) {
              return Promise.resolve(getRows()).then(resolve, reject);
            },
            where(whereClause: any) {
              const filtered = getRows().filter(r => matchEq(table, r, whereClause));
              return {
                then(resolve: any, reject: any) {
                  return Promise.resolve(filtered).then(resolve, reject);
                },
                limit(n: number) {
                  return Promise.resolve(filtered.slice(0, n));
                },
              };
            },
            limit(n: number) {
              return Promise.resolve(getRows().slice(0, n));
            },
          };
        },
      };
    },
    insert(table: any) {
      return {
        values(rowOrRows: any) {
          const rows = Array.isArray(rowOrRows) ? rowOrRows : [rowOrRows];
          const target = store.get(table) ?? [];
          for (const r of rows) target.push({ ...r });
          store.set(table, target);
          return {
            then(resolve: any, reject: any) {
              return Promise.resolve(rows).then(resolve, reject);
            },
            returning() {
              return Promise.resolve(rows);
            },
          };
        },
      };
    },
    update(table: any) {
      return {
        set(updates: any) {
          return {
            where(whereClause: any) {
              const target = store.get(table) ?? [];
              const updated: any[] = [];
              const next = target.map(row => {
                if (matchEq(table, row, whereClause)) {
                  const merged = { ...row, ...updates };
                  updated.push(merged);
                  return merged;
                }
                return row;
              });
              store.set(table, next);
              return Promise.resolve(updated);
            },
          };
        },
      };
    },
    delete(table: any) {
      return {
        where(whereClause: any) {
          const target = store.get(table) ?? [];
          store.set(table, target.filter(row => !matchEq(table, row, whereClause)));
          return Promise.resolve();
        },
      };
    },
  };
}

const sampleExaminers = [
  {
    id: 'ex-1',
    name: 'EXAMINADOR UM',
    examRotation: true,
    canExamCommon: true,
    defaultMaxSlotsA: 8,
    defaultMaxSlotsB: 10,
    blockedPeriods: [],
    rotationAvailability: {
      schoolIds: ['sch-1'],
      availableDates: [
        { id: 'av-1', date: '2026-12-01', time: '08:30', createdAt: '2026-11-20T10:00:00Z' },
        { id: 'av-2', date: '2026-12-04', time: '14:00', createdAt: '2026-11-20T10:00:00Z' },
      ],
    },
  },
  {
    id: 'ex-2',
    name: 'EXAMINADOR DOIS',
    examRotation: true,
    canExamCommon: true,
    defaultMaxSlotsA: 12,
    defaultMaxSlotsB: 14,
    blockedPeriods: [],
    rotationAvailability: {
      schoolIds: ['sch-1'],
      availableDates: [
        { id: 'av-3', date: '2026-12-04', time: '14:00', createdAt: '2026-11-20T10:00:00Z' },
        { id: 'av-4', date: '2026-12-08', time: '09:30', createdAt: '2026-11-20T10:00:00Z' },
      ],
    },
  },
];

test('Cronograma -> Banca: editing date, time, and examiner on linked row updates OPEN/CLOSED banca, autoCnhBancaLinks, and scheduled candidates', async () => {
  const currentSchool = {
    id: 'sch-1',
    name: 'AUTOESCOLA TESTE',
    city: 'ITAPEMA',
    examRotation: true,
    cnhBrasilProfile: true,
    mainSchedule: {
      active: true,
      days: ['TER'],
      slots: [],
      rotationConfig: { days: ['TER'], startTime: '08:00', endTime: '17:00' },
      rotationEntries: [
        { id: 'entry-open', date: '2026-12-01', time: '08:30', examiner: 'ex-1' },
        { id: 'entry-closed', date: '2026-12-08', time: '08:30', examiner: 'ex-1' },
      ],
      autoCnhBancaLinks: [
        { scheduleId: 'banca-open', date: '2026-12-01', time: '08:30', entryId: 'entry-open' },
        { scheduleId: 'banca-closed', date: '2026-12-08', time: '08:30', entryId: 'entry-closed' },
      ],
    },
    provisionalSchedule: { active: false },
  };

  const updatedSchool = {
    ...currentSchool,
    mainSchedule: {
      ...currentSchool.mainSchedule,
      rotationEntries: [
        { id: 'entry-open', date: '2026-12-04', time: '14:00', examiner: 'ex-2', manual: true },
        { id: 'entry-closed', date: '2026-12-10', time: '15:30', examiner: 'ex-2', manual: true },
      ],
    },
  };

  const mem = createMemoryDb({
    drivingSchools: [updatedSchool],
    examiners: sampleExaminers,
    examSchedules: [
      { id: 'banca-open', code: 'B1001', date: '2026-12-01', time: '08:30', examinerIds: ['ex-1'], type: 'COMMON', status: 'OPEN', maxSlotsA: 8, maxSlotsB: 10 },
      { id: 'banca-closed', code: 'B1002', date: '2026-12-08', time: '08:30', examinerIds: ['ex-1'], type: 'COMMON', status: 'CLOSED', maxSlotsA: 8, maxSlotsB: 10 },
    ],
    cnhbrasilRequests: [
      { id: 'cand-1', scheduleId: 'banca-open', status: 'SCHEDULED', scheduledDate: '2026-12-01', scheduledTime: '08:30' },
    ],
    cfcRequests: [
      { id: 'cfc-1', scheduleId: 'banca-closed', status: 'SCHEDULED', scheduledDate: '2026-12-08', scheduledTime: '08:30' },
    ],
    pcdRequests: [
      { id: 'pcd-1', scheduleId: 'banca-open', status: 'SCHEDULED', scheduledDate: '2026-12-01', scheduledTime: '08:30' },
    ],
  });

  const result = await syncDerivedSchedulesOnSchoolUpdate(
    mem,
    {
      drivingSchools,
      examiners,
      examSchedules,
      cfcScheduleSlots,
      cfcRequests,
      cnhbrasilRequests,
      pcdRequests,
      blockedDates,
      systemSettings,
    },
    { currentSchool, updatedSchool, today: '2026-11-24', now: new Date('2026-11-24T09:00:00Z') },
  );

  assert.deepEqual(result.updatedBancaIds.sort(), ['banca-closed', 'banca-open']);

  const bancas = mem.store.get(examSchedules)!;
  const openBanca = bancas.find(b => b.id === 'banca-open');
  const closedBanca = bancas.find(b => b.id === 'banca-closed');

  assert.equal(openBanca.date, '2026-12-04');
  assert.equal(openBanca.time, '14:00');
  assert.deepEqual(openBanca.examinerIds, ['ex-2']);
  // Has active candidate -> preserves existing maxSlots
  assert.equal(openBanca.maxSlotsA, 8);
  assert.equal(openBanca.maxSlotsB, 10);

  assert.equal(closedBanca.date, '2026-12-10');
  assert.equal(closedBanca.time, '15:30');
  assert.deepEqual(closedBanca.examinerIds, ['ex-2']);
  assert.equal(closedBanca.status, 'OPEN');
  // No active candidate + examiner changed -> updates maxSlots from new examiner
  assert.equal(closedBanca.maxSlotsA, 12);
  assert.equal(closedBanca.maxSlotsB, 14);

  assert.equal(mem.store.get(cnhbrasilRequests)![0].scheduledDate, '2026-12-04');
  assert.equal(mem.store.get(cnhbrasilRequests)![0].scheduledTime, '14:00');
  assert.equal(mem.store.get(cfcRequests)![0].scheduledDate, '2026-12-10');
  assert.equal(mem.store.get(cfcRequests)![0].scheduledTime, '15:30');
  assert.equal(mem.store.get(pcdRequests)![0].scheduledDate, '2026-12-04');
  assert.equal(mem.store.get(pcdRequests)![0].scheduledTime, '14:00');

  const savedLinks = mem.store.get(drivingSchools)![0].mainSchedule.autoCnhBancaLinks;
  assert.deepEqual(savedLinks, [
    { scheduleId: 'banca-open', date: '2026-12-04', time: '14:00', entryId: 'entry-open' },
    { scheduleId: 'banca-closed', date: '2026-12-10', time: '15:30', entryId: 'entry-closed' },
  ]);
});

test('Cronograma -> Banca: legacy link without entryId matches via prevEntries id when date changes, and conflict helper detects CNH banca collision', async () => {
  const currentSchool = {
    id: 'sch-1',
    name: 'AUTOESCOLA LEGADA',
    examRotation: true,
    cnhBrasilProfile: true,
    mainSchedule: {
      active: true,
      days: ['TER'],
      slots: [],
      rotationConfig: { days: ['TER'], startTime: '08:00', endTime: '17:00' },
      rotationEntries: [
        { id: 'rot-legacy-1', date: '2026-12-01', time: '08:30', examiner: 'ex-1' },
      ],
      autoCnhBancaLinks: [
        { scheduleId: 'banca-legacy', date: '2026-12-01', time: '08:30' },
      ],
    },
    provisionalSchedule: { active: false },
  };

  const updatedWithoutConflict = {
    ...currentSchool,
    mainSchedule: {
      ...currentSchool.mainSchedule,
      rotationEntries: [
        { id: 'rot-legacy-1', date: '2026-12-02', time: '10:00', examiner: 'ex-1', manual: true },
      ],
    },
  };

  const updatedWithConflict = {
    ...currentSchool,
    mainSchedule: {
      ...currentSchool.mainSchedule,
      rotationEntries: [
        { id: 'rot-legacy-1', date: '2026-12-05', time: '09:00', examiner: 'ex-1', manual: true },
      ],
    },
  };

  const schedules = [
    { id: 'banca-legacy', code: 'B1001', date: '2026-12-01', time: '08:30', examinerIds: ['ex-1'], type: 'COMMON', status: 'OPEN' },
    { id: 'banca-other', code: 'B1002', date: '2026-12-05', time: '09:00', examinerIds: ['ex-2'], type: 'COMMON', status: 'OPEN' },
  ];

  const conflictMsg = findLinkedBancaConflictOnSchoolUpdate({
    currentSchool,
    updatedSchool: updatedWithConflict,
    schedules,
    today: '2026-11-24',
    now: new Date('2026-11-24T09:00:00Z'),
  });
  assert.ok(conflictMsg, 'Expected conflict when moving linked row onto existing banca date/time');

  assert.equal(
    findLinkedBancaConflictOnSchoolUpdate({
      currentSchool,
      updatedSchool: updatedWithoutConflict,
      schedules,
      today: '2026-11-24',
      now: new Date('2026-11-24T09:00:00Z'),
    }),
    null,
  );

  const mem = createMemoryDb({
    drivingSchools: [updatedWithoutConflict],
    examiners: sampleExaminers,
    examSchedules: schedules,
  });

  const syncRes = await syncDerivedSchedulesOnSchoolUpdate(
    mem,
    { drivingSchools, examiners, examSchedules, cfcScheduleSlots, cfcRequests, cnhbrasilRequests, blockedDates, systemSettings },
    { currentSchool, updatedSchool: updatedWithoutConflict, today: '2026-11-24', now: new Date('2026-11-24T09:00:00Z') },
  );
  assert.deepEqual(syncRes.updatedBancaIds, ['banca-legacy']);
  const updatedBanca = mem.store.get(examSchedules)!.find(b => b.id === 'banca-legacy');
  assert.equal(updatedBanca.date, '2026-12-02');
  assert.equal(updatedBanca.time, '10:00');
});

test('Banca -> Cronograma: editing linked COMMON banca date, time, and examiners updates rotationEntries (manual=true) and prevents duplicate auto bancas', async () => {
  const school = {
    id: 'sch-1',
    name: 'AUTOESCOLA TESTE',
    city: 'ITAPEMA',
    examRotation: true,
    cnhBrasilProfile: true,
    mainSchedule: {
      active: true,
      days: ['TER'],
      slots: [],
      rotationConfig: { days: ['TER'], startTime: '08:00', endTime: '17:00' },
      suppressedRotationDates: ['2026-12-04'],
      rotationEntries: [
        { id: 'entry-1', date: '2026-12-01', time: '08:30', examiner: 'ex-1', manual: false },
        { id: 'entry-auto-clash', date: '2026-12-04', time: '14:00', examiner: 'ex-2', manual: false },
      ],
      autoCnhBancaLinks: [
        { scheduleId: 'banca-1', date: '2026-12-01', time: '08:30', entryId: 'entry-1' },
      ],
    },
    provisionalSchedule: { active: false },
  };

  // Scenario A: Adding a second examiner keeps ex-1 in Cronograma if still included
  const keepOriginalExPlan = planRotationSyncOnCnhBancaUpdate({
    schools: [school],
    previousBanca: { id: 'banca-1', type: 'COMMON', status: 'OPEN', date: '2026-12-01', time: '08:30', examinerIds: ['ex-1'] },
    updatedBanca: { id: 'banca-1', type: 'COMMON', status: 'OPEN', date: '2026-12-01', time: '09:00', examinerIds: ['ex-2', 'ex-1'] },
  });
  assert.equal(keepOriginalExPlan.schoolUpdates.length, 1);
  assert.equal(keepOriginalExPlan.schoolUpdates[0].mainSchedule.rotationEntries[0].examiner, 'ex-1');
  assert.equal(keepOriginalExPlan.schoolUpdates[0].mainSchedule.rotationEntries[0].time, '09:00');
  assert.equal(keepOriginalExPlan.schoolUpdates[0].mainSchedule.rotationEntries[0].manual, true);

  // Scenario B: Changing date, time, and replacing examiner updates entry, removes unlinked colliding auto entry, unsuppresses target date
  const previousBanca = { id: 'banca-1', type: 'COMMON', status: 'OPEN', date: '2026-12-01', time: '08:30', examinerIds: ['ex-1'] };
  const updatedBanca = { id: 'banca-1', type: 'COMMON', status: 'CLOSED', date: '2026-12-04', time: '14:00', examinerIds: ['ex-2'] };

  const mem = createMemoryDb({
    cities: [{ id: 'c1', name: 'ITAPEMA' }],
    examLocations: [{ id: 'loc-1', cityId: 'c1', address: 'RUA TESTE, 100' }],
    drivingSchools: [school],
    examiners: sampleExaminers,
    examSchedules: [updatedBanca],
  });

  const res = await syncRotationOnCnhBancaUpdate(
    mem,
    {
      drivingSchools,
      examiners,
      examSchedules,
      cfcScheduleSlots,
      cfcRequests,
      cnhbrasilRequests,
      pcdRequests,
      blockedDates,
      systemSettings,
    },
    { previousBanca, updatedBanca, today: '2026-11-24', now: new Date('2026-11-24T09:00:00Z') },
  );

  assert.deepEqual(res.updatedSchoolIds, ['sch-1']);
  const updatedSchool = mem.store.get(drivingSchools)![0];
  const entries = updatedSchool.mainSchedule.rotationEntries;
  assert.equal(entries.length, 1);
  assert.deepEqual(entries[0], {
    id: 'entry-1',
    date: '2026-12-04',
    time: '14:00',
    examiner: 'ex-2',
    manual: true,
  });
  assert.deepEqual(updatedSchool.mainSchedule.suppressedRotationDates, []);
  assert.deepEqual(updatedSchool.mainSchedule.autoCnhBancaLinks, [
    { scheduleId: 'banca-1', date: '2026-12-04', time: '14:00', entryId: 'entry-1' },
  ]);

  // Running syncAllRotationSchedulesOnDb and planCnhRotationBancas afterwards preserves manual entry and creates no duplicate banca on 2026-12-04
  await syncAllRotationSchedulesOnDb(
    mem,
    {
      drivingSchools,
      examiners,
      cities,
      blockedDates,
      systemSettings,
      examSchedules,
      cfcScheduleSlots,
      cfcRequests,
      cnhbrasilRequests,
      examLocations,
    },
    { today: '2026-11-24', now: new Date('2026-11-24T09:00:00Z') },
  );

  const afterSyncSchool = mem.store.get(drivingSchools)![0];
  assert.ok(
    afterSyncSchool.mainSchedule.rotationEntries.some(
      (e: any) => e.id === 'entry-1' && e.date === '2026-12-04' && e.time === '14:00' && e.examiner === 'ex-2' && e.manual === true,
    ),
  );

  const followUpPlan = planCnhRotationBancas({
    schools: mem.store.get(drivingSchools)!,
    schedules: mem.store.get(examSchedules)!,
    examiners: sampleExaminers,
    cities: [{ id: 'c1', name: 'ITAPEMA' }],
    examLocations: [{ id: 'loc-1', cityId: 'c1' }],
    today: '2026-11-24',
    now: new Date('2026-11-24T09:00:00Z'),
  });
  assert.equal(
    followUpPlan.newBancas.some(b => b.date === '2026-12-04' && b.time === '14:00'),
    false,
    'Must not create duplicate banca on synced manual date/time',
  );
});

test('validateUserRequiredFields enforces Nome Completo, Login, Funcao, Email, Modulos Permitidos, and Locais de Acesso CNH', () => {
  const validOperator = {
    name: 'Maria Silva',
    login: 'maria.silva',
    role: 'OPERATOR',
    email: 'maria@detran.sc.gov.br',
    allowedModules: ['cnh'],
    allowedLocationIds: ['loc-1'],
  };

  assert.equal(
    validateUserRequiredFields({ mode: 'create', payload: validOperator, examLocationsCount: 2 }),
    null,
  );

  assert.match(
    validateUserRequiredFields({ mode: 'create', payload: { ...validOperator, name: '   ' }, examLocationsCount: 2 }) ?? '',
    /Nome Completo/i,
  );
  assert.match(
    validateUserRequiredFields({ mode: 'create', payload: { ...validOperator, login: '' }, examLocationsCount: 2 }) ?? '',
    /Login/i,
  );
  assert.match(
    validateUserRequiredFields({ mode: 'create', payload: { ...validOperator, role: '' }, examLocationsCount: 2 }) ?? '',
    /Fun/i,
  );
  assert.match(
    validateUserRequiredFields({ mode: 'create', payload: { ...validOperator, email: '' }, examLocationsCount: 2 }) ?? '',
    /E-mail/i,
  );
  assert.match(
    validateUserRequiredFields({ mode: 'create', payload: { ...validOperator, email: 'invalido' }, examLocationsCount: 2 }) ?? '',
    /E-mail/i,
  );
  assert.match(
    validateUserRequiredFields({ mode: 'create', payload: { ...validOperator, allowedModules: [] }, examLocationsCount: 2 }) ?? '',
    /Módulos Permitidos/i,
  );
  assert.match(
    validateUserRequiredFields({
      mode: 'create',
      payload: { ...validOperator, role: 'SUPERVISOR', allowedLocationIds: [] },
      examLocationsCount: 2,
    }) ?? '',
    /Locais de Acesso/i,
  );

  // CFC-only operator does not require CNH exam locations
  assert.equal(
    validateUserRequiredFields({
      mode: 'create',
      payload: { ...validOperator, allowedModules: ['cfc'], allowedLocationIds: [] },
      examLocationsCount: 2,
    }),
    null,
  );

  // Auto-created SCHOOL user without email field passes, while explicit empty email fails
  assert.equal(
    validateUserRequiredFields({
      mode: 'create',
      payload: { name: 'CFC MODELO', login: 'cfc.modelo', role: 'SCHOOL', schoolId: 'sch-1' },
      examLocationsCount: 2,
    }),
    null,
  );
  assert.match(
    validateUserRequiredFields({
      mode: 'create',
      payload: { name: 'CFC MODELO', login: 'cfc.modelo', role: 'SCHOOL', email: '' },
      examLocationsCount: 2,
    }) ?? '',
    /E-mail/i,
  );

  // Password-only update payload bypasses profile checks
  assert.equal(
    validateUserRequiredFields({
      mode: 'update',
      payload: { id: 'u-1', password: 'NewSecret#123', forcePasswordChange: true },
      existingUser: validOperator,
      examLocationsCount: 2,
    }),
    null,
  );
});
