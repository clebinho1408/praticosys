import pg from "pg";
const { Pool } = pg;
const p = new Pool({ connectionString: process.env.DATA_BASE_NEON });
const r = await p.query(
  `select nome_candidato, instrutor, placa_veiculo, categoria_agendada
   from solicitacoes_cnhbrasil
   where banca_id = (select id from bancas where codigo='B1094') and status <> 'CANCELLED'
   limit 8`,
);
console.log(JSON.stringify(r.rows, null, 1));
await p.end();