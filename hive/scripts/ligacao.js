// Ligação à base para os scripts: DATABASE_URL do ambiente ou do .env.diag na raiz.
// No Supabase, usar o endereço do pooler (porta 6543). No máximo 4 ligações.
const fs = require('fs');
const path = require('path');
const { Pool } = require('pg');

function dbUrl() {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  const m = fs.readFileSync(path.resolve(__dirname, '..', '..', '.env.diag'), 'utf8').match(/DATABASE_URL=(.+)/);
  return m[1].trim().replace(/^"|"$/g, '');
}

// Opções para o `pg`. O certificado do pooler do Supabase não é de uma autoridade
// pública: cifra-se sem o validar, e um `sslmode` no endereço mandaria mais do que isto.
function opcoes(url) {
  const local = /@(localhost|127\.0\.0\.1|host\.docker\.internal)[:/]/.test(url);
  return {
    connectionString: url.replace(/([?&])sslmode=[^&]*(&|$)/, (m, antes, depois) => depois ? antes : ''),
    ssl: local ? false : { rejectUnauthorized: false },
  };
}

let _pool;
function pool() {
  return _pool || (_pool = new Pool({ ...opcoes(dbUrl()), max: 4, idleTimeoutMillis: 2000, allowExitOnIdle: true }));
}

// q(texto, parâmetros) e sql`... ${valor} ...` devolvem as linhas
const q = async (texto, params = []) => (await pool().query(texto, params)).rows;
const sql = (partes, ...valores) => q(partes.reduce((t, p, i) => t + '$' + i + p), valores);

module.exports = { q, sql, dbUrl, opcoes };
