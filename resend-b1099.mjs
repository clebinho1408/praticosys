// Reenvia a lista de candidatos de uma banca COM o PDF anexado.
// Uso: node --import tsx resend-b1099.mjs [CODIGO_BANCA] [EMAIL_DESTINO_TESTE]
//   node --import tsx resend-b1099.mjs B1099                       -> envia aos examinadores escalados
//   node --import tsx resend-b1099.mjs B1099 simesistema@gmail.com -> envio de TESTE só para esse e-mail
import pg from "pg";
import { sendBancaClosedEmail } from "./functions/_banca-email.ts";
import { decryptInstructorPiiSafe } from "./db/pii-crypto.ts";

const code = process.argv[2] ?? "B1099";
const testTo = process.argv[3] ?? null;
const isTest = Boolean(testTo);

const pool = new pg.Pool({ connectionString: process.env.DATA_BASE_NEON });
const q = async (sql, params) => (await pool.query(sql, params)).rows;

const [s] = await q("select * from bancas where codigo = $1", [code]);
if (!s) {
  console.log("BANCA_NAO_ENCONTRADA", code);
  await pool.end();
  process.exit(1);
}

// IMPORTANTE: o gerador do PDF usa os nomes camelCase (studentName, instructor,
// vehiclePlate...). Sem os aliases, o PDF sai só com o CPF.
const candidates = await q(
  `select nome_candidato as "studentName",
          nome_social as "socialName",
          cpf,
          instrutor as instructor,
          placa_veiculo as "vehiclePlate",
          categoria_agendada as "scheduledCategory",
          categoria_pretendida as "intendedCategory",
          sem_duplo_comando as "semDuploComando"
     from solicitacoes_cnhbrasil
    where banca_id = $1 and status <> $2`,
  [s.id, "CANCELLED"],
);

const ids = Array.isArray(s.examinadores_ids) ? s.examinadores_ids.filter(Boolean) : [];
const examinerRows = ids.length ? await q("select * from examinadores where id = any($1)", [ids]) : [];
const examiners = examinerRows
  .filter((e) => e.email && String(e.email).includes("@"))
  .map((e) => ({ name: e.nome, email: String(e.email).trim(), registrationNumber: e.matricula ?? null }));

const [settings] = await q("select * from configuracoes limit 1");
let address = settings?.endereco_exame_padrao ?? null;
let cityName = null;
if (s.local_id) {
  const [loc] = await q("select * from locais_exame where id = $1", [s.local_id]);
  if (loc?.endereco) address = loc.endereco;
  if (loc?.cidade_id) {
    const [city] = await q("select nome from cidades where id = $1", [loc.cidade_id]);
    if (city?.nome) cityName = city.nome;
  }
}

const instructorRows = await q("select * from instrutores");
const vehicleRows = await q("select * from veiculos");
const instructors = await Promise.all(
  instructorRows.map(async (inst) => {
    const dec = await decryptInstructorPiiSafe(inst, process.env);
    return {
      name: dec?.nome ?? inst.nome,
      plate: dec?.placa ?? inst.placa,
      vehicles: vehicleRows.filter((v) => v.instrutor_id === inst.id),
    };
  }),
);

// Em modo teste o e-mail vai só para o destino informado (não altera o status da banca).
const targets = isTest
  ? [{ name: "TESTE", email: testTo, registrationNumber: null }]
  : examiners;

console.log(
  "ENVIANDO",
  code,
  isTest ? `(TESTE -> ${testTo})` : "",
  "| candidatos:",
  candidates.length,
  "| destino:",
  targets.map((e) => e.email).join(", "),
);
console.log("AMOSTRA:", JSON.stringify(candidates[0] ?? null).slice(0, 220));

const result = await sendBancaClosedEmail(
  process.env.RESEND_API_KEY ?? "",
  process.env.RESEND_FROM_EMAIL ?? "no-reply@praticosys.com.br",
  {
    code: s.codigo,
    date: s.data,
    time: s.hora,
    agencyName: settings?.nome_orgao ?? null,
    logoUrl: settings?.url_logo ?? null,
    cityName,
    address,
  },
  targets,
  candidates,
  instructors,
);

if (!result.ok) {
  console.log("ENVIO_FALHOU", result.message);
  await pool.end();
  process.exit(1);
}

if (!isTest) {
  await pool.query(
    "update bancas set email_status = $1, email_erro = null, email_enviado_em = now() where id = $2",
    ["SENT", s.id],
  );
}
console.log("ENVIO_OK para:", result.sentTo.join(", "), "| com PDF anexado");
await pool.end();
