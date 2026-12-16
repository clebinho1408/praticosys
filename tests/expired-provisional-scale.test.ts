// Regressão: Escala Provisória VENCIDA não pode reativar/zerar a escala da autoescola.
//
// Bug corrigido: uma autoescola com Escala Provisória cujo `activateFrom` já passou e
// cujas `specificDates` estão todas no passado ficava alternando provisória ↔ principal
// a cada carregamento da tela (o `activateFrom` vencido continuava salvo). Na ida
// (provisória ativa) a sincronização via a data sem vagas e APAGAVA as provas
// confirmadas futuras da autoescola (vagas_cfc) — o card "Provas Confirmadas" perdia
// a autoescola segundos depois de gerar as Escalas Automáticas.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  drivingSchools,
  examiners,
  examSchedules,
  cfcScheduleSlots,
  cfcRequests,
  cnhbrasilRequests,
  blockedDates,
  systemSettings,
  cities,
  examLocations,
} from '../db/schema.js';
import { normalizeExpiredProvisionalActivation } from '../functions/_school-schedule.js';
import { syncDerivedSchedulesOnSchoolUpdate } from '../functions/_school-sync-propagation.js';

function createMemoryDb(seed: Record<string, any[]>) {
  const store = new Map<any, any[]>([
    [drivingSchools, [...(seed.drivingSchools ?? [])]],
    [examiners, [...(seed.examiners ?? [])]],
    [examSchedules, [...(seed.examSchedules ?? [])]],
    [cfcScheduleSlots, [...(seed.cfcScheduleSlots ?? [])]],
    [cfcRequests, [...(seed.cfcRequests ?? [])]],
    [cnhbrasilRequests, [...(seed.cnhbrasilRequests ?? [])]],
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
      if ((colDef as any)?.name === colName) return row[propKey] === expected;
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
          return Promise.resolve(rows);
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

const TABLES = {
  drivingSchools,
  examiners,
  examSchedules,
  cfcScheduleSlots,
  cfcRequests,
  cnhbrasilRequests,
  blockedDates,
  systemSettings,
};

// Cenário real da autoescola CAMBORIU CENTRO (escala principal QUA 14:30).
const expiredProvisional = {
  active: false,
  frequency: '1_WEEK',
  days: [],
  slots: [],
  activateFrom: '2026-11-02',
  specificDates: [
    { id: 'd1', date: '2026-11-04', time: '08:00', examiner: 'ex-a' },
    { id: 'd2', date: '2026-11-11', time: '08:00', examiner: 'ex-a' },
  ],
};

const mainSchedule = {
  active: true,
  frequency: '1_WEEK',
  days: ['QUA'],
  slots: [{ day: '', time: '14:30', examiner: 'ex-b' }],
  pausedDates: ['2027-01-06'],
};

test('provisória vencida perde o activateFrom e não é reativada', () => {
  const result = normalizeExpiredProvisionalActivation(
    { mainSchedule, provisionalSchedule: expiredProvisional },
    '2026-12-15',
  );
  assert.equal(result.changed, true);
  assert.equal(result.provisionalSchedule!.active, false);
  assert.equal((result.provisionalSchedule as any).activateFrom, undefined);
  assert.equal(result.mainChanged, false);
  assert.equal(result.mainSchedule!.active, true);

  // Idempotente: rodar de novo não muda mais nada.
  const again = normalizeExpiredProvisionalActivation(
    { mainSchedule: result.mainSchedule, provisionalSchedule: result.provisionalSchedule },
    '2026-12-15',
  );
  assert.equal(again.changed, false);
});

test('provisória vencida mas ainda ativa devolve a Escala Principal', () => {
  const result = normalizeExpiredProvisionalActivation(
    {
      mainSchedule: { ...mainSchedule, active: false },
      provisionalSchedule: { ...expiredProvisional, active: true },
    },
    '2026-12-15',
  );
  assert.equal(result.changed, true);
  assert.equal(result.provisionalSchedule!.active, false);
  assert.equal(result.mainChanged, true);
  assert.equal(result.mainSchedule!.active, true);
});

test('provisória com data futura continua válida e intocada', () => {
  const future = {
    ...expiredProvisional,
    activateFrom: '2026-12-16',
    specificDates: [{ id: 'd3', date: '2026-12-16', time: '08:00', examiner: 'ex-a' }],
  };
  const result = normalizeExpiredProvisionalActivation(
    { mainSchedule, provisionalSchedule: future },
    '2026-12-15',
  );
  assert.equal(result.changed, false);
  assert.equal(result.provisionalSchedule!.activateFrom, '2026-12-16');
});

test('ativar provisória vencida NÃO apaga as provas confirmadas futuras da autoescola', async () => {
  const currentSchool = {
    id: 'school-cc',
    name: 'CAMBORIU CENTRO',
    examRotation: false,
    mainSchedule,
    provisionalSchedule: expiredProvisional,
  };
  // Estado que a tela gravava ao "auto-ativar" a provisória vencida.
  const updatedSchool = {
    ...currentSchool,
    mainSchedule: { ...mainSchedule, active: false },
    provisionalSchedule: { ...expiredProvisional, active: true },
  };

  const mem = createMemoryDb({
    drivingSchools: [updatedSchool],
    examiners: [{ id: 'ex-b', name: 'EXAMINADOR BETA', blockedPeriods: [] }],
    cfcScheduleSlots: [
      {
        id: 'auto-fixed:school-cc:2026-12-16:0:0',
        schoolId: 'school-cc',
        examType: 'COMMON',
        requestType: 'FIXA',
        intendedCategory: 'A,B',
        scheduledDate: '2026-12-16',
        scheduledTime: '14:30',
        examinerId: 'ex-b',
        status: 'SCHEDULED',
        attendanceConfirmed: true,
      },
    ],
    cfcRequests: [],
  });

  const result = await syncDerivedSchedulesOnSchoolUpdate(mem, TABLES as any, {
    currentSchool,
    updatedSchool,
    today: '2026-12-15',
  });

  assert.deepEqual(result.deletedSlotIds, []);
  assert.equal(mem.store.get(cfcScheduleSlots)!.length, 1);
  assert.equal(mem.store.get(cfcScheduleSlots)![0].scheduledTime, '14:30');
});
