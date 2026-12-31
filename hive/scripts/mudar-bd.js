#!/usr/bin/env node
/*
 * Muda a base de dados para outro Postgres (Neon → Supabase). Precisa de Docker
 * (usa o pg_dump e o pg_restore de uma imagem oficial) e de `npm install` em hive/.
 *
 *   ORIGEM_URL=…  node hive/scripts/mudar-bd.js copiar PASTA
 *       guarda uma cópia completa da base em PASTA (fora do repositório)
 *   DESTINO_URL=… node hive/scripts/mudar-bd.js restaurar PASTA/hivex-….dump
 *       carrega a cópia numa base ainda vazia, fecha a API pública do Supabase
 *       e confere o número de linhas de cada tabela
 *
 * ORIGEM_URL: ligação direta do Neon (o endereço SEM "-pooler").
 * DESTINO_URL: Supabase, "Session pooler" (porta 5432). Na aplicação usa-se
 * depois o "Transaction pooler" (porta 6543).
 * A cópia tem dados pessoais: guardar em sítio seguro, nunca no repositório.
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { Client } = require('pg');
const { opcoes } = require('./ligacao');

const RAIZ = path.resolve(__dirname, '..', '..');

async function ligar(url) { const c = new Client(opcoes(url)); await c.connect(); return c; }
const linhas = async (c, q) => (await c.query(q)).rows;

async function contar(c) {
  const out = {};
  for (const { t } of await linhas(c, `SELECT tablename AS t FROM pg_tables WHERE schemaname = 'public' ORDER BY 1`)) {
    out[t] = (await linhas(c, `SELECT COUNT(*)::int AS n FROM public."${t}"`))[0].n;
  }
  return out;
}

// Corre um comando das ferramentas do Postgres num contentor. A palavra-passe
// passa pelo ambiente; `localhost` passa a ser a máquina de fora do contentor.
function ferramenta(versao, pasta, url, comando, saida) {
  const dentro = opcoes(url).connectionString.replace(/@(localhost|127\.0\.0\.1)([:/])/, '@host.docker.internal$2');
  return execFileSync('docker', ['run', '--rm', '--add-host=host.docker.internal:host-gateway', '-e', 'PGURL', '-v', `${pasta}:/copia`,
    `postgres:${versao}-alpine`, 'sh', '-c', comando], { env: { ...process.env, PGURL: dentro }, stdio: ['ignore', saida || 'pipe', 'inherit'], maxBuffer: 16 * 1024 * 1024 });
}
const versaoDe = async (c) => Math.max(17, Math.floor(Number((await linhas(c, 'SHOW server_version_num'))[0].server_version_num) / 10000));

async function copiar(url, destino) {
  const pasta = path.resolve(destino);
  if (pasta === RAIZ || pasta.startsWith(RAIZ + path.sep)) throw new Error('A pasta da cópia tem de ficar fora do repositório.');
  fs.mkdirSync(pasta, { recursive: true });
  const c = await ligar(url);
  const [versao, contagens] = [await versaoDe(c), await contar(c)];
  const [{ tamanho }] = await linhas(c, 'SELECT pg_size_pretty(pg_database_size(current_database())) AS tamanho');
  await c.end();
  const nome = `hivex-${new Date().toISOString().replace(/[:.]/g, '-')}`;
  console.log(`Base de origem: Postgres ${versao}, ${tamanho}, ${contagens.companies} empresas. A copiar…`);
  ferramenta(versao, pasta, url, `pg_dump -Fc -n public --no-owner --no-privileges -d "$PGURL" -f /copia/${nome}.dump`);
  fs.writeFileSync(path.join(pasta, nome + '.json'), JSON.stringify({ versao, contagens }, null, 1));
  console.log(`Cópia em ${path.join(pasta, nome + '.dump')}`);
}

// No Supabase o esquema public é servido por uma API aberta com a chave pública.
// A Hivex não a usa (liga-se diretamente, como dona das tabelas): fecha-se toda.
const FECHAR = `
DO $$
DECLARE t record;
BEGIN
  FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t.tablename);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon, authenticated;
    REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon, authenticated;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM anon, authenticated;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM anon, authenticated;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON FUNCTIONS FROM anon, authenticated;
  END IF;
END $$`;

async function restaurar(url, ficheiro) {
  const dump = path.resolve(ficheiro), pasta = path.dirname(dump), nome = path.basename(dump);
  if (!/^[\w.-]+\.dump$/.test(nome)) throw new Error('Indicar o ficheiro .dump criado por "copiar".');
  const origem = JSON.parse(fs.readFileSync(dump.replace(/\.dump$/, '.json'), 'utf8'));
  const c = await ligar(url);
  try {
    const [{ ha }] = await linhas(c, `SELECT COUNT(*)::int AS ha FROM pg_tables WHERE schemaname = 'public'`);
    if (ha) throw new Error(`A base de destino já tem ${ha} tabelas em public: só se carrega numa base vazia.`);
    // o pg_dump de um esquema não leva as extensões; os índices precisam desta, em public
    await c.query('CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA public');
    await c.query('ALTER EXTENSION pg_trgm SET SCHEMA public');
    const versao = Math.max(origem.versao, await versaoDe(c));
    // o esquema public já existe no destino: tira-se da lista do que se repõe
    ferramenta(versao, pasta, url, `pg_restore -l /copia/${nome} | grep -v -E "(SCHEMA - public|COMMENT - SCHEMA public)" > /tmp/lista && pg_restore -L /tmp/lista --no-owner --no-privileges --single-transaction --exit-on-error -d "$PGURL" /copia/${nome}`);
    await c.query(FECHAR);
    await c.query('ANALYZE');
    const agora = await contar(c);
    const diferentes = Object.keys(origem.contagens).filter(t => origem.contagens[t] !== agora[t]);
    const [{ tamanho }] = await linhas(c, 'SELECT pg_size_pretty(pg_database_size(current_database())) AS tamanho');
    console.log(`Carregada: ${Object.keys(agora).length} tabelas, ${agora.companies} empresas, ${tamanho}.`);
    if (diferentes.length) {
      console.log('Tabelas com um número de linhas diferente do da origem (cópia → agora):');
      for (const t of diferentes) console.log(`  ${t}: ${origem.contagens[t]} → ${agora[t]}`);
      process.exitCode = 2;
    } else console.log('O número de linhas de todas as tabelas confere.');
  } finally { await c.end(); }
}

(async () => {
  const [acao, alvo] = process.argv.slice(2);
  if (acao === 'copiar' && alvo && process.env.ORIGEM_URL) return copiar(process.env.ORIGEM_URL, alvo);
  if (acao === 'restaurar' && alvo && process.env.DESTINO_URL) return restaurar(process.env.DESTINO_URL, alvo);
  throw new Error('Uso: ORIGEM_URL=… node hive/scripts/mudar-bd.js copiar PASTA\n     DESTINO_URL=… node hive/scripts/mudar-bd.js restaurar FICHEIRO.dump');
})().catch(e => { console.error(e.message); process.exit(1); });
