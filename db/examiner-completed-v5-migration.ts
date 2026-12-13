import type { D1Database } from './d1-types.js';

export const EXAMINER_COMPLETED_V5_VERSION = 'd1_examiner_completed_v5';

export const EXAMINER_COMPLETED_V5_STATEMENTS: string[] = [
  'ALTER TABLE "solicitacoes_cnhbrasil" ADD COLUMN "examinador_realizado" INTEGER DEFAULT 0 CHECK ("examinador_realizado" IS NULL OR "examinador_realizado" IN (0, 1))',
];

export async function examinerCompletedV5Checksum(): Promise<string> {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(EXAMINER_COMPLETED_V5_STATEMENTS.join(';\n')),
  );
  return Array.from(new Uint8Array(digest), x => x.toString(16).padStart(2, '0')).join('');
}

export async function migrateExaminerCompletedV5D1(binding: D1Database): Promise<void> {
  const checksum = await examinerCompletedV5Checksum();
  const applied = await binding.prepare('SELECT checksum FROM migracoes_d1 WHERE versao = ?')
    .bind(EXAMINER_COMPLETED_V5_VERSION).first<{ checksum: string }>();
  if (applied) {
    if (applied.checksum !== checksum) {
      throw new Error('Migração D1 de realização do examinador (v5) modificada após aplicada.');
    }
    return;
  }

  const cols = await binding.prepare('PRAGMA table_info("solicitacoes_cnhbrasil")').all<{ name: string }>();
  const statements: string[] = [];
  if (!cols.results.some(c => c.name === 'examinador_realizado')) {
    statements.push(EXAMINER_COMPLETED_V5_STATEMENTS[0]);
  }

  await binding.batch([
    ...statements.map(s => binding.prepare(s)),
    binding.prepare('INSERT INTO migracoes_d1 (versao, checksum, aplicado_em) VALUES (?, ?, ?)')
      .bind(EXAMINER_COMPLETED_V5_VERSION, checksum, new Date().toISOString()),
  ]);
}
