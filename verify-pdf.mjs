// Verificação real do PDF: descompacta os streams de conteúdo e confere em
// quantas páginas o cabeçalho institucional aparece.
// Uso: node --import tsx verify-pdf.mjs B1099
import zlib from "node:zlib";
import pg from "pg";
import { buildBancaPdf } from "./functions/_banca-email.ts";
import { decryptRequestPiiSafe, decryptInstructorPiiSafe } from "./db/pii-crypto.ts";

const code = process.argv[2] ?? "B1099";
const pool = new pg.Pool({ connectionString: process.env.DATA_BASE_NEON });
const q = async (sql, params) => (await pool.query(sql, params)).rows;

const [s] = await q("select * from bancas where codigo = $1", [code]);
const raw = await q(
  `select nome_candidato as "studentName", nome_social as "socialName", cpf,
          instrutor as instructor, placa_veiculo as "vehiclePlate",
          categoria_agendada as "scheduledCategory", categoria_pretendida as "intendedCategory",
          sem_duplo_comando as "semDuploComando"
     from solicitacoes_cnhbrasil where banca_id = $1 and status <> $2`,
  [s.id, "CANCELLED"],
);
const candidates = await Promise.all(raw.map((c) => decryptRequestPiiSafe(c, process.env)));

const ids = Array.isArray(s.examinadores_ids) ? s.examinadores_ids.filter(Boolean) : [];
const examiners = (ids.length ? await q("select * from examinadores where id = any($1)", [ids]) : [])
  .filter((e) => e.email && String(e.email).includes("@"))
  .map((e) => ({ name: e.nome, email: e.email, registrationNumber: e.matricula ?? null }));

const [settings] = await q("select * from configuracoes limit 1");
const instructorRows = await q("select * from instrutores");
const vehicleRows = await q("select * from veiculos");
const instructors = await Promise.all(
  instructorRows.map(async (i) => {
    const d = await decryptInstructorPiiSafe(i, process.env);
    return { name: d?.nome ?? i.nome, plate: d?.placa ?? i.placa, vehicles: vehicleRows.filter((v) => v.instrutor_id === i.id) };
  }),
);

const pdf = await buildBancaPdf(
  { code: s.codigo, date: s.data, time: s.hora, agencyName: settings?.nome_orgao ?? null, logoUrl: settings?.url_logo ?? null, cityName: null },
  examiners,
  candidates,
  instructors,
);

// Cada página de conteúdo é um stream comprimido que contém "BT".
const streams = [];
const re = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
let m;
while ((m = re.exec(pdf.toString("latin1")))) {
  const buf = Buffer.from(m[1], "latin1");
  try {
    const inflated = zlib.inflateSync(buf).toString("latin1");
    if (inflated.includes("BT")) streams.push(inflated);
  } catch {
    /* stream não comprimido / não é conteúdo de página */
  }
}

const headerTitle = "LISTA DE CANDIDATOS";
const agencia = "AG";
const pagesWithHeader = streams.filter((t) => t.includes(headerTitle) || /AG[^)]*NCIA REGIONAL/.test(t)).length;
const namesFound = candidates.filter((c) =>
  streams.some((t) => t.includes(String(c.studentName ?? c.socialName ?? "").slice(0, 10).toUpperCase())),
).length;

console.log("PDF", pdf.length, "bytes |", candidates.length, "candidatos");
console.log("PAGINAS_CONTEUDO", streams.length);
console.log("PAGINAS_COM_CABECALHO", pagesWithHeader, "(esperado: 1)");
console.log("NOMES_ENCONTRADOS", namesFound, "de", candidates.length);
await pool.end();
