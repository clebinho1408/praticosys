import { drizzle } from 'drizzle-orm/neon-http';
import * as schema from '../db/schema.js';
import { D1_VERSION, d1Checksum } from '../db/d1-schema.js';
import { CPF_D1_VERSION, cpfD1Checksum } from '../db/cpf-migration.js';
import { CADASTRO_TABS_D1_VERSION, cadastroTabsD1Checksum } from '../db/cadastro-tabs-migration.js';
import { CNH_MODALITY_VERSION, cnhModalityChecksum } from '../db/cnh-exam-modality-migration.js';
import { YARDS_INTEREST_VERSION, yardsInterestChecksum } from '../db/school-yards-interest-migration.js';
import { translateD1Sql, decodeD1Row } from './_d1-sql.js';
import { AUTH_SECURITY_VERSION, authSecurityChecksum } from '../db/auth-security-migration.js';
import { CLEANUP_V2_VERSION, cleanupV2Checksum } from '../db/cleanup-v2-migration.js';
import { PII_V3_VERSION, piiV3Checksum } from '../db/pii-v3-migration.js';
import { NON_ROTATION_V4_VERSION, nonRotationV4Checksum } from '../db/non-rotation-capacity-v4-migration.js';
import { EXAMINER_COMPLETED_V5_VERSION, examinerCompletedV5Checksum } from '../db/examiner-completed-v5-migration.js';
import type { D1Database, D1Result } from '../db/d1-types.js';

export const isD1 = (db: any): boolean => !!db.$d1;
export const d1Binding = (db: any): D1Database => {
  if (!db.$d1) throw new Error('Operação requer D1.');
  return db.$d1;
};

const verifiedBindings = new WeakSet<object>();
const OPTIONAL_COLUMNS_BY_TABLE: Record<string, readonly string[]> = {
  solicitacoes_cnhbrasil: ['cpf_hmac', 'examinador_realizado'],
  solicitacoes_pcd: ['cpf_hmac'],
  instrutores: ['cpf_hmac'],
};
const OPTIONAL_COLUMN_TABLES = Object.keys(OPTIONAL_COLUMNS_BY_TABLE);
const missingOptionalColsCache = new WeakMap<object, { missingByTable: Map<string, Set<string>>; hasMissing: boolean; checkedAt: number }>();

async function loadMissingOptionalColumns(binding: D1Database): Promise<Map<string, Set<string>>> {
  const cached = missingOptionalColsCache.get(binding as unknown as object);
  if (cached && (!cached.hasMissing || Date.now() - cached.checkedAt < 30_000)) {
    return cached.missingByTable;
  }
  try {
    const results = await binding.batch(
      OPTIONAL_COLUMN_TABLES.map(t => binding.prepare(`PRAGMA table_info("${t}")`)),
    );
    const missingByTable = new Map<string, Set<string>>();
    let hasMissing = false;
    OPTIONAL_COLUMN_TABLES.forEach((t, idx) => {
      const cols = (results[idx]?.results ?? []) as Array<{ name?: string }>;
      const missingCols = new Set<string>();
      for (const expectedCol of OPTIONAL_COLUMNS_BY_TABLE[t]) {
        if (!cols.some(c => c.name === expectedCol)) {
          missingCols.add(expectedCol);
          hasMissing = true;
        }
      }
      if (missingCols.size > 0) missingByTable.set(t, missingCols);
    });
    missingOptionalColsCache.set(binding as unknown as object, { missingByTable, hasMissing, checkedAt: Date.now() });
    return missingByTable;
  } catch {
    const fallback = new Map<string, Set<string>>();
    for (const [t, cols] of Object.entries(OPTIONAL_COLUMNS_BY_TABLE)) {
      fallback.set(t, new Set(cols));
    }
    return fallback;
  }
}

export async function hasD1Column(db: any, table: string, column: string): Promise<boolean> {
  if (!isD1(db)) return true;
  const missing = await loadMissingOptionalColumns(d1Binding(db));
  return !(missing.get(table)?.has(column) ?? false);
}

export async function hasD1CpfHmac(db: any, table: string): Promise<boolean> {
  return hasD1Column(db, table, 'cpf_hmac');
}

export async function verifyD1Schema(db: any) {
  if (!isD1(db)) return;
  if (db.$d1Verified) return;
  const binding = d1Binding(db);
  if (verifiedBindings.has(binding as unknown as object)) {
    db.$d1Verified = true;
    return;
  }
  const rows = await binding.prepare('SELECT versao, checksum FROM migracoes_d1')
    .all<{ versao: string; checksum: string }>();
  const map = new Map((rows.results ?? []).map(r => [r.versao, r.checksum]));
  const [cBase, cCpf, cTabs, cModality, cYards, cAuth, cCleanup, cPiiV3, cNonRotV4, cExaminerV5] = await Promise.all([
    d1Checksum(),
    cpfD1Checksum(),
    cadastroTabsD1Checksum(),
    cnhModalityChecksum(),
    yardsInterestChecksum(),
    authSecurityChecksum(),
    cleanupV2Checksum(),
    piiV3Checksum(),
    nonRotationV4Checksum(),
    examinerCompletedV5Checksum(),
  ]);
  if (map.get(D1_VERSION) !== cBase) throw new Error('Migrações D1 ausentes ou incompatíveis. Execute a manutenção de schema antes de usar o ambiente.');
  if (map.get(CPF_D1_VERSION) !== cCpf) throw new Error('Migração D1 de autopreenchimento ausente ou incompatível. Execute a manutenção de schema.');
  if (map.get(CADASTRO_TABS_D1_VERSION) !== cTabs) throw new Error('Migração D1 de abas de cadastro ausente ou incompatível. Execute a manutenção de schema.');
  if (map.get(CNH_MODALITY_VERSION) !== cModality) throw new Error('Migração D1 de modalidades CNH ausente ou incompatível. Execute a manutenção de schema.');
  if (map.get(YARDS_INTEREST_VERSION) !== cYards) throw new Error('Migração D1 de pátios/interesse ausente ou incompatível. Execute a manutenção de schema.');
  if (map.get(AUTH_SECURITY_VERSION) !== cAuth) throw new Error('Migração D1 de segurança ausente. Execute a manutenção local de schema.');
  if (map.has(CLEANUP_V2_VERSION) && map.get(CLEANUP_V2_VERSION) !== cCleanup) {
    throw new Error('Migração D1 de reorganização (v2) incompatível. Execute a manutenção de schema.');
  }
  if (map.has(PII_V3_VERSION) && map.get(PII_V3_VERSION) !== cPiiV3) {
    throw new Error('Migração D1 de segurança CPF (v3) incompatível. Execute a manutenção de schema.');
  }
  if (map.has(NON_ROTATION_V4_VERSION) && map.get(NON_ROTATION_V4_VERSION) !== cNonRotV4) {
    throw new Error('Migração D1 de capacidade sem rodízio (v4) incompatível. Execute a manutenção de schema.');
  }
  if (map.has(EXAMINER_COMPLETED_V5_VERSION) && map.get(EXAMINER_COMPLETED_V5_VERSION) !== cExaminerV5) {
    throw new Error('Migração D1 de realização do examinador (v5) incompatível. Execute a manutenção de schema.');
  }
  await loadMissingOptionalColumns(binding);
  verifiedBindings.add(binding as unknown as object);
  db.$d1Verified = true;
}

export function createD1Db(binding: D1Database) {
  type Descriptor = { sql: string; params: unknown[]; options: { arrayMode?: boolean } };
  const prepared = (q: Descriptor, missingColumnsByTable?: ReadonlyMap<string, ReadonlySet<string>>) => {
    const translated = translateD1Sql(q.sql, q.params, { missingColumnsByTable });
    return binding.prepare(translated.sql).bind(...translated.params as any[]);
  };
  const result = (r: D1Result, q: Descriptor) => ({
    rows: (r.results ?? []).map(row => decodeD1Row(row as Record<string, unknown>, q.options.arrayMode)),
    rowCount: r.meta.changes, command: q.sql.trim().split(/\s/)[0].toUpperCase(),
  });
  const client: any = (sql: string, params: unknown[] = [], options: Descriptor['options'] = {}) => {
    const descriptor = { sql, params, options };
    // Queries must remain lazy: Drizzle builds them before calling .batch().
    let execution: Promise<unknown> | undefined;
    const run = async () => {
      const alter = /^\s*ALTER TABLE (?:public\.)?(\w+) ADD COLUMN IF NOT EXISTS (\w+)/i.exec(sql);
      if (alter) {
        const info = await binding.prepare(`PRAGMA table_info("${alter[1]}")`).all<{ name: string }>();
        if (!info.results.some(c => c.name === alter[2])) throw new Error('Coluna D1 ausente; aplique uma migração versionada.');
        return { rows: [], rowCount: 0 };
      }
      const missingColumnsByTable = await loadMissingOptionalColumns(binding);
      return result(await prepared(descriptor, missingColumnsByTable).all(), descriptor);
    };
    return Object.assign(descriptor, {
      then(resolve: any, reject: any) { execution ??= run(); return execution.then(resolve, reject); },
    });
  };
  client.transaction = async (queries: Descriptor[]) => {
    if (queries.length > 40) throw new Error('Lote D1 excede o limite seguro de 40 consultas; nenhuma gravação foi executada.');
    const missingColumnsByTable = await loadMissingOptionalColumns(binding);
    const results = await binding.batch(queries.map(q => prepared(q, missingColumnsByTable)));
    return results.map((r, i) => result(r, queries[i]));
  };
  const db = drizzle(client, { schema });
  Object.assign(db, { $d1: binding });
  return db;
}
