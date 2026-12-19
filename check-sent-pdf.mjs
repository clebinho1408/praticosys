// Baixa o PDF do último e-mail enviado para o destino informado e confere
// quantas páginas têm o cabeçalho institucional e se os nomes aparecem.
// Uso: node check-sent-pdf.mjs simesistema@gmail.com
import zlib from "node:zlib";

const to = process.argv[2] ?? "simesistema@gmail.com";
const key = process.env.RESEND_API_KEY;

const list = await (await fetch("https://api.resend.com/emails?limit=20", {
  headers: { Authorization: `Bearer ${key}` },
})).json();
const email = list.data.find((e) => e.to.includes(to) && e.subject.includes("Lista de Candidatos"));
if (!email) {
  console.log("EMAIL_NAO_ENCONTRADO");
  process.exit(1);
}
console.log("EMAIL", email.created_at, "|", email.subject);

const atts = await (await fetch(`https://api.resend.com/emails/${email.id}/attachments`, {
  headers: { Authorization: `Bearer ${key}` },
})).json();
const att = atts.data[0];
if (!att) {
  console.log("SEM_ANEXO");
  process.exit(1);
}
const buf = Buffer.from(await (await fetch(att.download_url)).arrayBuffer());
console.log("ANEXO", att.filename, att.size, "bytes");

// Extrai o texto de cada stream de conteúdo (FlateDecode) do PDF.
const text = buf.toString("latin1");
const streams = [];
const re = /stream\r?\n([\s\S]*?)endstream/g;
let m;
while ((m = re.exec(text))) {
  const chunk = Buffer.from(m[1], "latin1");
  for (const inflate of [
    () => zlib.inflateSync(chunk),
    () => zlib.inflateSync(chunk, { finishFlush: zlib.constants.Z_SYNC_FLUSH }),
  ]) {
    try {
      const s = inflate().toString("latin1");
      if (s.includes("BT")) {
        streams.push(s);
        break;
      }
    } catch {
      /* tenta o próximo modo */
    }
  }
}

const pageCount = (text.match(/\/Type \/Page[^s]/g) ?? []).length;
const headerPages = streams.filter((s) => /LISTA DE CANDIDATOS DO EXAME/.test(s)).length;
const agencyPages = streams.filter((s) => /NCIA REGIONAL DO DETRAN/.test(s)).length;
console.log("PAGINAS", pageCount, "| STREAMS_TEXTO", streams.length);
console.log("CABECALHO_TITULO_EM", headerPages, "pagina(s) | CABECALHO_ORGAO_EM", agencyPages, "pagina(s)");
console.log("NOME_1A_PAGINA", /CARLOS IRALDO/.test(streams[0] ?? "") ? "OK" : "NAO_ENCONTRADO");
