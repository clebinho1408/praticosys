// Gera o PDF com os dados REAIS da B1094 (com logo) e informa o tamanho. Não envia nada.
import { buildBancaPdf } from "./functions/_banca-email.js";
import { decryptFieldSafe } from "./db/pii-crypto.js";
import pg from "pg";

const { Pool } = pg;
const pool = new Pool({ connectionString: process.env.DATA_BASE_NEON });

const [sched] = (await pool.query(
  "select id, codigo, data, hora, examinadores_ids, local_id from bancas where codigo = $1",
  ["B1094"],
)).rows;

const candidates = (await pool.query(
  `select nome_candidato as "studentName", nome_social as "socialName", cpf, cidade as city,
          instrutor, placa_veiculo as "vehiclePlate", categoria_agendada as "scheduledCategory",
          categoria_pretendida as "intendedCategory", sem_duplo_comando as "semDuploComando"
   from solicitacoes_cnhbrasil where banca_id = $1 and status <> 'CANCELLED'`,
  [sched.id],
)).rows;
for (const c of candidates) c.cpf = await decryptFieldSafe(c.cpf, process.env);

const examiners = (await pool.query(
  `select nome as name, matricula as "registrationNumber" from examinadores where id = any($1)`,
  [sched.examinadores_ids],
)).rows;

const [settings] = (await pool.query(
  'select nome_orgao as "agencyName", url_logo as "logoUrl" from configuracoes limit 1',
)).rows ?? [];
console.log("logoUrl:", settings?.logoUrl ?? "(vazio)");
console.log("agencyName:", settings?.agencyName ?? "(vazio)");

let cityName = null;
if (sched.local_id) {
  const [loc] = (await pool.query("select cidade_id from locais_exame where id = $1", [sched.local_id])).rows ?? [];
  if (loc) {
    const [city] = (await pool.query("select nome from cidades where id = $1", [loc.cidade_id])).rows ?? [];
    cityName = city?.nome ?? null;
  }
}

try {
  const pdf = await buildBancaPdf(
    { code: sched.codigo, date: sched.data, time: sched.hora, agencyName: settings?.agencyName ?? null, logoUrl: settings?.logoUrl ?? null, cityName },
    examiners,
    candidates,
  );
  console.log("PDF gerado:", pdf.length, "bytes | header:", pdf.slice(0, 5).toString(), "| base64:", Math.round(pdf.toString("base64").length / 1024), "KB");
} catch (e) {
  console.log("ERRO ao gerar PDF:", e?.message);
}
await pool.end();