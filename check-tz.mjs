import pg from 'pg';
const { Pool } = pg;
const pool = new Pool({ connectionString: process.env.DATA_BASE_NEON, ssl: true });
try {
  console.log('TZ do processo:', process.env.TZ ?? '(não definido)', '| offset local:', new Date().getTimezoneOffset());
  const raw = await pool.query(`select now() as agora_servidor, current_setting('TimeZone') as tz_sessao,
    (select criado_em from sessoes order by criado_em desc limit 1) as criado_em_bruto,
    (select expira_em from sessoes order by criado_em desc limit 1) as expira_em_bruto`);
  const r = raw.rows[0];
  console.log('agora_servidor:', r.agora_servidor, typeof r.agora_servidor);
  console.log('tz_sessao:', r.tz_sessao);
  console.log('criado_em:', r.criado_em_bruto, 'tipo:', Object.prototype.toString.call(r.criado_em_bruto));
  console.log('criado_em JSON:', JSON.stringify(r.criado_em_bruto));
  console.log('expira_em:', r.expira_em_bruto, 'tipo:', Object.prototype.toString.call(r.expira_em_bruto));
  const cols = await pool.query(`select column_name, data_type from information_schema.columns where table_name='sessoes' order by ordinal_position`);
  console.log('colunas:', JSON.stringify(cols.rows));
  const tot = await pool.query(`select count(*)::int as n from sessoes where criado_em >= now() - interval '30 days'`);
  console.log('ultimos 30 dias:', tot.rows[0].n);
} catch (e) {
  console.error('ERRO:', e.message);
} finally {
  await pool.end();
}
