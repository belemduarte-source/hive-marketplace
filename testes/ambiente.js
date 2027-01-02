// Ambiente descartável de um ficheiro de testes: base de dados nova, API, emails falsos e site.
const http = require('http'), net = require('net'), fs = require('fs'), path = require('path');
const { spawn } = require('child_process');
const HIVE = path.join(__dirname, '..', 'hive'), BACK = path.join(HIVE, 'backend'), FRONT = path.join(HIVE, 'frontend');
const doBack = require('module').createRequire(path.join(BACK, 'package.json'));
const { Pool } = doBack('pg'), bcrypt = doBack('bcryptjs');

const ADMIN_URL = process.env.TEST_DATABASE_URL || 'postgresql://postgres:hivex@localhost:5432/postgres';
if (!['localhost', '127.0.0.1', '[::1]'].includes(new URL(ADMIN_URL).hostname)) {
  throw new Error('Os testes criam e apagam bases de dados: só correm contra localhost.');
}
const SENHA = 'Ensaio2026seguro', CRON = 'cron-dos-testes', WH = 'whsec_testes';
const pausa = (ms) => new Promise(r => setTimeout(r, ms));
// Espera que `f` dê um valor verdadeiro (o trabalho depois da resposta não avisa quando acaba)
async function ate(f, oque, ms = 8000) {
  const fim = Date.now() + ms;
  for (;;) {
    const v = await f();
    if (v) return v;
    if (Date.now() > fim) throw new Error('Não aconteceu a tempo: ' + oque);
    await pausa(50);
  }
}
const ouvir = (s, porta = 0) => new Promise((r, x) => { s.once('error', x); s.listen(porta, '127.0.0.1', () => r(s.address().port)); });

// Servidor de email falso: guarda destinatário e assunto. `ligado = false` recusa tudo.
function correio() {
  const c = { emails: [], ligado: true };
  c.para = (email) => c.emails.filter(e => e.para === email);
  c.servidor = net.createServer(s => {
    if (!c.ligado) return s.destroy();
    let dados = false, buf = '', para = '', cab = '';
    s.on('error', () => {});
    s.write('220 teste\r\n');
    s.on('data', d => {
      buf += d.toString('latin1');
      for (let i; (i = buf.indexOf('\r\n')) >= 0;) {
        const l = buf.slice(0, i); buf = buf.slice(i + 2);
        if (dados) {
          if (l !== '.') { cab += l + '\n'; continue; }
          dados = false;
          c.emails.push({ para, texto: cab });
          s.write('250 ok\r\n');
        } else if (/^(EHLO|HELO)/i.test(l)) s.write('250-teste\r\n250 AUTH PLAIN LOGIN\r\n');
        else if (/^AUTH/i.test(l)) s.write('235 ok\r\n');
        else if (/^RCPT/i.test(l)) { para = l.replace(/.*<|>.*/g, '').toLowerCase(); s.write('250 ok\r\n'); }
        else if (/^DATA/i.test(l)) { dados = true; cab = ''; s.write('354 ok\r\n'); }
        else if (/^QUIT/i.test(l)) { s.write('221 ok\r\n'); s.end(); }
        else s.write('250 ok\r\n');
      }
    });
  });
  return c;
}

const TIPOS = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2' };
// O site como no Vercel: ficheiros estáticos, /api encaminhado e o resto devolve o index.html
// `troca`: caminho → função que muda o ficheiro servido (uma versão nova do site, sem mexer nos ficheiros)
function site(portaApi, troca) {
  return http.createServer((req, res) => {
    const p = decodeURIComponent(req.url.split('?')[0]);
    if (p.startsWith('/api/')) {
      const r = http.request({ host: '127.0.0.1', port: portaApi, path: req.url, method: req.method, headers: req.headers }, x => { res.writeHead(x.statusCode, x.headers); x.pipe(res); });
      r.on('error', () => { res.writeHead(502); res.end(); });
      return void req.pipe(r);
    }
    if (troca[p]) { res.writeHead(200, { 'Content-Type': TIPOS[path.extname(p) || '.html'], 'Cache-Control': 'no-store' }); return void res.end(troca[p]()); }
    const f = path.join(FRONT, path.normalize(p));
    const existe = f.startsWith(FRONT) && path.extname(f) && fs.existsSync(f);
    if (!existe && path.extname(p)) { res.writeHead(404); return void res.end(); }
    res.writeHead(200, { 'Content-Type': TIPOS[existe ? path.extname(f) : '.html'] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    fs.createReadStream(existe ? f : path.join(FRONT, 'index.html')).pipe(res);
  });
}

async function arrancaApi(url, porta, portaSmtp, portaSite) {
  // Ambiente feito de raiz e pasta sem .env: nenhuma chave verdadeira chega aqui
  const api = spawn(process.execPath, [path.join(BACK, 'src', 'index.js')], {
    cwd: __dirname,
    env: {
      PATH: process.env.PATH, HOME: process.env.HOME, NODE_ENV: 'development', PORT: String(porta), DATABASE_URL: url,
      CORS_ORIGIN: `http://localhost:${portaSite}`, JWT_SECRET: 'segredo-so-dos-testes-0123456789abcdef', CRON_SECRET: CRON,
      SMTP_HOST: '127.0.0.1', SMTP_PORT: String(portaSmtp), SMTP_USER: 'hivex@teste.example', SMTP_PASS: 'x',
      STRIPE_SECRET_KEY: 'sk_test_so_dos_testes', STRIPE_WEBHOOK_SECRET: WH,
    },
  });
  let log = '';
  api.stdout.on('data', d => { log += d; }); api.stderr.on('data', d => { log += d; });
  api.registo = () => log;
  let morreu = false;
  api.once('exit', () => { morreu = true; });
  await ate(async () => {
    if (morreu) throw new Error('A API não arrancou:\n' + log);
    const r = await fetch(`http://127.0.0.1:${porta}/api/health`).then(x => x.json()).catch(() => null);
    return r && r.ok && r.migrated;
  }, 'a API responder', 30000).catch(e => { api.kill(); throw new Error(e.message + '\n' + log); });
  return api;
}
const para = (api) => new Promise(r => { if (api.exitCode != null) return r(); api.once('exit', r); api.kill(); });

const CONTAS = { admin: 1, cliente: 2, cliente2: 3, empresaA: 4, empresaB: 5, porProvar: 6, plataforma: 7 };
const EMPRESAS = [
  // id, nome, dono, setor, cidade, país, lat, lng, nif
  [101, 'Eletricidade Alfa, Lda', 4, 'eletricistas', 'Lisboa', 'pt', 38.72, -9.14, '500000107'],
  [102, 'Eletricidade Beta, Lda', 5, 'eletricistas', 'Lisboa', 'pt', 38.74, -9.15, '500000115'],
  [103, 'Eletricidade Livre, Lda', 7, 'eletricistas', 'Almada', 'pt', 38.68, -9.16, '500000123'],
  [104, 'Canalizações do Norte, Lda', 7, 'picheleiros', 'Porto', 'pt', 41.15, -8.61, '500000131'],
  [105, 'Pinturas do Porto, Lda', 7, 'pintores', 'Porto', 'pt', 41.16, -8.62, '500000140'],
  [106, 'Pinturas de Braga, Lda', 7, 'pintores', 'Braga', 'pt', 41.55, -8.42, '500000158'],
  [107, 'Pinturas de Faro, Lda', 7, 'pintores', 'Faro', 'pt', 37.02, -7.93, '500000166'],
  [108, 'Elektro Berlin GmbH', 7, 'eletricistas', 'Berlin', 'de', 52.53, 13.38, null],
];

async function ambiente() {
  const nome = `hivex_teste_${process.pid}_${Date.now()}`, adm = new Pool({ connectionString: ADMIN_URL, max: 1 });
  await adm.query(`CREATE DATABASE ${nome}`).catch(e => { throw new Error(`Sem Postgres para os testes (${e.message || e.code}). Ver testes/LEIA-ME.md.`); });
  const u = new URL(ADMIN_URL); u.pathname = '/' + nome;
  const url = u.toString(), db = new Pool({ connectionString: url, max: 3 });
  const c = correio(), portaSmtp = await ouvir(c.servidor);
  const livre = net.createServer(), portaApi = await ouvir(livre); await new Promise(r => livre.close(r));
  const troca = {}, web = site(portaApi, troca), portaSite = await ouvir(web);
  const a = { db, url, troca, correio: c, CRON, WH, SENHA, stripe: doBack('stripe'), web: `http://localhost:${portaSite}`, api: `http://127.0.0.1:${portaApi}/api` };
  a.sql = async (q, p) => (await db.query(q, p)).rows;
  a.fecha = async () => {
    if (a.proc) await para(a.proc);
    web.closeAllConnections(); web.close(); c.servidor.close();
    await db.end();
    // Sem FORCE, que cortaria ligações ainda a fechar: o Postgres espera até 5 s por elas
    await adm.query(`DROP DATABASE ${nome}`); await adm.end();
  };
  a.reinicia = async () => { if (a.proc) await para(a.proc); a.proc = await arrancaApi(url, portaApi, portaSmtp, portaSite); return a.proc.registo(); };
  try {
    a.primeiroArranque = await a.reinicia();
    // o que uma base criada de raiz traz, antes de os testes lhe meterem dados
    a.baseNova = (await db.query(`SELECT (SELECT email FROM users WHERE id = 7) AS plataforma,
      (SELECT last_value::int FROM users_id_seq) AS contas, (SELECT last_value::int FROM companies_id_seq) AS empresas`)).rows[0];
    const hash = await bcrypt.hash(SENHA, 4);
    for (const [k, id] of Object.entries(CONTAS)) {
      await db.query(`INSERT INTO users (id, name, email, password_hash, email_verified, is_admin, email_proven_at) VALUES ($1, $2, $3, $4, TRUE, $5, $6)
        ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, email = EXCLUDED.email, password_hash = EXCLUDED.password_hash, email_proven_at = EXCLUDED.email_proven_at`,
        [id, 'Conta ' + k, k.toLowerCase() + '@teste.example', hash, k === 'admin', k === 'porProvar' ? null : new Date()]);
    }
    for (const [id, nomeE, dono, setor, cidade, pais, lat, lng, nif] of EMPRESAS) {
      await db.query(
        `INSERT INTO companies (id, name, created_by, sector, sectors, city, country, lat, lng, nif, email, phone, address, postal_code, certidao_permanente, status)
         VALUES ($1, $2, $3, $4, ARRAY[$4::text], $5, $6, $7, $8, $9, $10, '210000000', 'Rua Direita 1', '1000-001', '1234-5678-9012', 'approved')`,
        [id, nomeE, dono, setor, cidade, pais, lat, lng, nif, `empresa${id}@teste.example`]);
    }
    await db.query(`SELECT setval('users_id_seq', 1000), setval('companies_id_seq', 1000)`);
  } catch (e) { await a.fecha().catch(() => {}); throw e; }

  // Pedido à API: `quem` é o nome de uma conta de CONTAS, ou null sem sessão
  const sessoes = {};
  a.pede = async (quem, metodo, caminho, corpo, cab = {}) => {
    if (quem && !sessoes[quem]) {
      const r = await fetch(a.api + '/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: quem.toLowerCase() + '@teste.example', password: SENHA }) });
      if (!r.ok) throw new Error(`login de ${quem}: ${r.status}`);
      sessoes[quem] = r.headers.get('set-cookie').split(';')[0];
    }
    const r = await fetch(a.api + caminho, {
      method: metodo,
      headers: { ...(corpo === undefined ? {} : { 'content-type': 'application/json' }), ...(quem ? { cookie: sessoes[quem] } : {}), ...cab },
      body: corpo === undefined ? undefined : typeof corpo === 'string' ? corpo : JSON.stringify(corpo),
    });
    const texto = await r.text();
    let j = null; try { j = JSON.parse(texto); } catch (_) {}
    return { status: r.status, corpo: j, texto, cab: r.headers };
  };
  a.cron = (caminho) => a.pede(null, 'GET', caminho, undefined, { authorization: 'Bearer ' + CRON });
  return a;
}
module.exports = { ambiente, ate, pausa, CONTAS, HIVE, FRONT, BACK };
