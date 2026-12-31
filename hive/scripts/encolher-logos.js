#!/usr/bin/env node
/*
 * Reduz os logótipos já guardados na base (WebP, até 256 px).
 *
 * Antes, uma vez:  cd hive && npm install && npm install --no-save @neondatabase/serverless
 *
 *   node hive/scripts/encolher-logos.js                      ensaio: mede numa amostra, não grava
 *   node hive/scripts/encolher-logos.js --gravar --copia=PASTA   grava, guardando antes os originais
 *   node hive/scripts/encolher-logos.js --repor=FICHEIRO     volta a pôr os originais da cópia
 *
 * A PASTA da cópia tem de ficar fora do repositório. DATABASE_URL do ambiente ou
 * do .env.diag. Corre uma ligação de cada vez; correr fora das horas de tráfego.
 * O espaço libertado é reutilizado pelos logótipos seguintes: a tabela deixa de
 * crescer, mas o tamanho no painel não desce (só com VACUUM FULL, que precisa de
 * espaço livre para uma cópia da tabela; este script não o faz).
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { encolherLogo, temSharp } = require('../backend/src/logo');

const LOTE = 50;
const RAIZ = path.resolve(__dirname, '..', '..');
const opcao = (nome) => { const a = process.argv.find(x => x === '--' + nome || x.startsWith(`--${nome}=`)); return a == null ? null : a.slice(nome.length + 3); };
const md5 = (s) => crypto.createHash('md5').update(s).digest('hex');
const mb = (n) => (n / 1048576).toFixed(1) + ' MB';

function ligar() {
  let url = process.env.DATABASE_URL;
  if (!url) {
    const m = fs.readFileSync(path.join(RAIZ, '.env.diag'), 'utf8').match(/DATABASE_URL=(.+)/);
    url = m[1].trim().replace(/^"|"$/g, '');
  }
  // Base local: ligação normal. Neon: por HTTP (a porta 5432 pode estar bloqueada).
  if (/@(localhost|127\.0\.0\.1)[:/]/.test(url)) {
    const { Pool } = require('pg');
    const pool = new Pool({ connectionString: url, max: 1 });
    return { q: async (t, p) => (await pool.query(t, p)).rows, fim: () => pool.end() };
  }
  let neon;
  try { ({ neon } = require('@neondatabase/serverless')); }
  catch (_) { throw new Error('Falta o driver do Neon: correr `cd hive && npm install --no-save @neondatabase/serverless`.'); }
  const sql = neon(url);
  return { q: (t, p = []) => sql.query(t, p), fim: async () => {} };
}

const GRAVA = `UPDATE companies c SET logo = v.novo
  FROM unnest($1::bigint[], $2::text[], $3::text[]) AS v(id, novo, antes)
 WHERE c.id = v.id AND md5(c.logo) = v.antes
 RETURNING c.id`;

async function repor(db, ficheiro) {
  const linhas = fs.readFileSync(ficheiro, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l));
  let n = 0;
  for (let i = 0; i < linhas.length; i += LOTE) {
    const l = linhas.slice(i, i + LOTE);
    // só repõe onde ainda está o que este script gravou (não pisa um logótipo novo do dono)
    n += (await db.q(GRAVA, [l.map(x => x.id), l.map(x => x.logo), l.map(x => x.ficou)])).length;
  }
  console.log(`Repostos ${n} de ${linhas.length} logótipos.`);
}

async function main() {
  if (!temSharp()) throw new Error('Falta o sharp: correr `npm install` em hive/.');
  const gravar = opcao('gravar') !== null, ficheiro = opcao('repor');
  const db = ligar();
  try {
    if (ficheiro) return await repor(db, path.resolve(ficheiro));

    const [t] = await db.q(`SELECT count(*)::int AS n, COALESCE(sum(octet_length(logo)), 0)::bigint AS b FROM companies WHERE logo LIKE 'data:image%'`);
    console.log(`Logótipos guardados: ${t.n} (${mb(Number(t.b))}).`);

    if (!gravar) {
      const amostra = await db.q(`SELECT id, logo FROM companies WHERE logo LIKE 'data:image%' ORDER BY random() LIMIT ${Math.max(1, parseInt(opcao('amostra'), 10) || 200)}`);
      let antes = 0, depois = 0, mudam = 0;
      for (const c of amostra) {
        const novo = await encolherLogo(c.logo);
        antes += c.logo.length; depois += novo.length; if (novo !== c.logo) mudam++;
      }
      if (!antes) return console.log('Nada a fazer.');
      console.log(`Ensaio em ${amostra.length}: ${mudam} ficam menores; ${mb(antes)} passam a ${mb(depois)}.`);
      console.log(`Estimativa para todos: ${mb(Number(t.b))} passam a ${mb(Number(t.b) * depois / antes)}. Nada foi gravado.`);
      return;
    }

    const pasta = path.resolve(opcao('copia') || '');
    if (!opcao('copia')) throw new Error('Para gravar é preciso --copia=PASTA (fora do repositório), onde ficam os originais.');
    if (pasta === RAIZ || pasta.startsWith(RAIZ + path.sep)) throw new Error('A pasta da cópia tem de ficar fora do repositório.');
    fs.mkdirSync(pasta, { recursive: true });
    const copia = path.join(pasta, `logos-originais-${new Date().toISOString().replace(/[:.]/g, '-')}.jsonl`);

    let ultimo = 0, vistos = 0, gravados = 0, antes = 0, depois = 0, lotes = 0;
    for (;;) {
      const linhas = await db.q(`SELECT id, logo FROM companies WHERE id > $1 AND logo LIKE 'data:image%' ORDER BY id LIMIT ${LOTE}`, [ultimo]);
      if (!linhas.length) break;
      ultimo = Number(linhas[linhas.length - 1].id);
      vistos += linhas.length;
      const mudam = [];
      for (const c of linhas) {
        const novo = await encolherLogo(c.logo);
        if (novo !== c.logo) { mudam.push({ id: Number(c.id), logo: c.logo, novo }); antes += c.logo.length; depois += novo.length; }
      }
      if (mudam.length) {
        // a cópia vai para o disco ANTES de gravar
        const fd = fs.openSync(copia, 'a');
        fs.writeSync(fd, mudam.map(x => JSON.stringify({ id: x.id, logo: x.logo, ficou: md5(x.novo) })).join('\n') + '\n');
        fs.fsyncSync(fd); fs.closeSync(fd);
        gravados += (await db.q(GRAVA, [mudam.map(x => x.id), mudam.map(x => x.novo), mudam.map(x => md5(x.logo))])).length;
      }
      // Deixa o espaço dos antigos para os seguintes o usarem: a base está quase cheia
      if (++lotes % 4 === 0) await db.q('VACUUM companies').catch(e => console.warn('VACUUM falhou:', e.message));
      process.stdout.write(`\r${vistos} de ${t.n}…`);
    }
    await db.q('VACUUM companies').catch(e => console.warn('VACUUM falhou:', e.message));
    console.log(`\nGravados ${gravados}: ${mb(antes)} passaram a ${mb(depois)}.${gravados ? ' Originais em ' + copia : ''}`);
  } finally { await db.fim(); }
}

main().catch(e => { console.error('\n' + e.message); process.exit(1); });
