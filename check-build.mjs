import fs from 'node:fs';
import path from 'node:path';

const dist = path.resolve('artifacts/praticosys/dist/public');
const idx = path.join(dist, 'index.html');
const src = path.resolve('artifacts/praticosys/src/pages/Settings.tsx');
console.log('index.html mtime :', new Date(fs.statSync(idx).mtimeMs).toISOString());
console.log('Settings.tsx mtime:', new Date(fs.statSync(src).mtimeMs).toISOString());
console.log('build mais novo? ', fs.statSync(idx).mtimeMs > fs.statSync(src).mtimeMs);

const assetsDir = path.join(dist, 'assets');
for (const f of fs.readdirSync(assetsDir).filter(f => f.startsWith('Configuracoes-') && f.endsWith('.js'))) {
  const c = fs.readFileSync(path.join(assetsDir, f), 'utf8');
  const count = (s) => c.split(s).length - 1;
  console.log(f, '| ocorrências de America/Sao_Paulo:', count('America/Sao_Paulo'),
    '| ocorrências de "Autoescola" com rótulo:', count('"Autoescola"') + count("'Autoescola'"),
    '| to_char/ISO Z:', c.includes('to_char'));
}
