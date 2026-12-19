import pg from 'pg';
import { buildBancaPdf } from './functions/_banca-email.ts';
import { decryptFieldSafe } from './db/pii-crypto.ts';
const pool = new pg.Pool({ connectionString: process.env.DATA_BASE_NEON });
const q = async (s, p) => (await pool.query(s, p)).rows;
const [s] = await q("select id,codigo,data,hora,examinadores_ids,local_id from bancas where codigo='B1099'");
const cands = await q("select nome_candidato as \"studentName\", nome_social as \"socialName\", cpf, instrutor, placa_veiculo as \"vehiclePlate\", categoria_agendada as \"scheduledCategory\", categoria_pretendida as \"intendedCategory\", sem_duplo_comando as \"semDuploComando\" from solicitacoes_cnhbrasil where banca_id=$1 and status <> 'CANCELLED'", [s.id]);
let decFail = 0;
for (const c of cands) { try { c.cpf = await decryptFieldSafe(c.cpf, process.env); } catch (e) { decFail++; } }
const exs = await q('select nome as name, matricula as \"registrationNumber\", email from examinadores where id = any($1)', [s.examinadores_ids]);
const [st] = await q('select nome_orgao as \"agencyName\", url_logo as \"logoUrl\" from configuracoes limit 1');
let cityName = null;
if (s.local_id) { const [loc] = await q('select cidade_id from locais_exame where id=$1', [s.local_id]); if (loc) { const [cy] = await q('select nome from cidades where id=$1', [loc.cidade_id]); cityName = cy?.nome ?? null; } }
console.log('CANDIDATOS', cands.length, '| decrypt_falhas', decFail);
console.log('LOGO_URL', st?.logoUrl ?? '(vazio)');
if (st?.logoUrl) { try { const r = await fetch(st.logoUrl); console.log('LOGO_FETCH', r.status, r.headers.get('content-type'), (await r.arrayBuffer()).byteLength, 'bytes'); } catch (e) { console.log('LOGO_FETCH_ERRO', e?.message); } }
const t0 = Date.now();
try {
  const pdf = await buildBancaPdf({ code: s.codigo, date: s.data, time: s.hora, agencyName: st?.agencyName ?? null, logoUrl: st?.logoUrl ?? null, cityName }, exs, cands, []);
  console.log('PDF_OK', pdf.length, 'bytes |', Date.now() - t0, 'ms');
} catch (e) {
  console.log('PDF_ERRO', e?.message, '|', Date.now() - t0, 'ms');
  console.log(String(e?.stack || '').split('\n').slice(0, 6).join('\n'));
}
await pool.end();
