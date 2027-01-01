const express = require('express');
const { encolherLogo } = require('../logo');
const router = express.Router();
const pool = require('../db');
const { requireAuth, requireAdmin, optionalAuth, ensureAdminFlag } = require('../middleware/auth');
const reviewsRouter = require('./reviews');
const { OG_COVER, LOGO_DATA_URI, desenhaOgEmpresa } = require('../og-empresa');
const limpa = require('../limpa');
const { verSite } = require('../site-dentro');
// Item de portfólio aceitável: URL http(s) curto OU imagem inline até ~300KB
const _pfOk = u => limpa.urlHttp(u) || limpa.imagemInline(u, 400000);
// Portfólio → Vercel Blob quando BLOB_READ_WRITE_TOKEN existe: as fotos saem
// da BD (base64) para object storage com URL público. Sem token, mantém-se o
// base64 inline — o renderer do frontend aceita ambos os formatos.
async function _portfolioToBlob(list) {
  if (!process.env.BLOB_READ_WRITE_TOKEN || !Array.isArray(list) || !list.length) return list;
  let put;
  try { ({ put } = require('@vercel/blob')); } catch (_) { return list; }
  const out = [];
  for (const u of list) {
    if (typeof u !== 'string' || !u.startsWith('data:image/')) { out.push(u); continue; }
    try {
      const m = /^data:(image\/[a-z+]+);base64,(.+)$/i.exec(u);
      if (!m) { out.push(u); continue; }
      const buf = Buffer.from(m[2], 'base64');
      const ext = m[1].includes('png') ? 'png' : m[1].includes('webp') ? 'webp' : 'jpg';
      const nome = 'portfolio/' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8) + '.' + ext;
      // Token explícito: com um store privado ligado (concursos, OIDC +
      // BLOB_STORE_ID) o SDK preferia o privado e o portfólio deixava de ser público.
      const blob = await put(nome, buf, { access: 'public', contentType: m[1], token: process.env.BLOB_READ_WRITE_TOKEN });
      out.push(blob.url);
    } catch (e) { console.warn('[blob] upload falhou, mantém inline:', e.message); out.push(u); }
  }
  return out;
}
const { sendRegistrationNotification, sendCompanyApprovalEmail, sendCompanyRejectionEmail, sendContactEmail, sendBrandedEmail, esc } = require('../email');
const { pushToUser } = require('../push');

// ── Defer slow email sends off the response path ──────────────────────────────
// SMTP round-trips (often 1-3 s on Gmail) used to block the user's "submit" /
// "contact" response. Here we send the email AFTER the response is flushed:
//   • On Vercel, register the promise with the platform's request context so the
//     function instance stays alive to finish the send (this is exactly what
//     @vercel/functions' waitUntil does under the hood — we read the injected
//     symbol directly to avoid adding a dependency that could break the build).
//   • Locally (or on any runtime without that context) we just fire-and-forget.
// Either way the user no longer waits on SMTP, and a failed send only logs.
function deferEmail(makePromise, label) {
  const task = Promise.resolve()
    .then(makePromise)
    .then(() => console.log(`[email] ${label} sent`))
    .catch(err => console.error(`[email] ${label} failed:`, err && (err.stack || err.message || err)));

  try {
    const ctxStore = globalThis[Symbol.for('@vercel/request-context')];
    const ctx = ctxStore && typeof ctxStore.get === 'function' ? ctxStore.get() : null;
    if (ctx && typeof ctx.waitUntil === 'function') ctx.waitUntil(task);
  } catch (_) { /* no platform context — fire-and-forget is fine */ }

  return task;
}

// Portuguese NIF (Número de Identificação Fiscal): 9 digits with a checksum.
// First digit identifies the entity type — only valid prefixes are accepted.
// The checksum follows the modulo-11 algorithm published by the AT.
function isValidPortugueseNIF(input) {
  if (input == null) return false;
  const nif = String(input).replace(/\s+/g, '');
  if (!/^\d{9}$/.test(nif)) return false;
  // Valid leading digits per AT (1,2,3 = singular; 5 = collective; 6 = public;
  // 8 = empresário em nome individual; 9 = condomínios/heranças/IRC)
  if (!'123568945'.includes(nif[0])) return false;
  let sum = 0;
  for (let i = 0; i < 8; i++) sum += parseInt(nif[i], 10) * (9 - i);
  const remainder = sum % 11;
  const check = remainder < 2 ? 0 : 11 - remainder;
  return check === parseInt(nif[8], 10);
}

// GET /api/companies — public, returns all approved companies
// Supports: ?country=pt  ?q=search_text  ?sector=Construção
//   ?lat=&lng=&radius=km  → only companies within ~radius km (map viewport)
//   ?limit=&offset=        → pagination (limit capped at 500). All optional;
//   omitting them preserves the original "return everything" behaviour.
// Columns needed to draw pins, popups, run search/filters and dedup. Heavy
// detail-only fields (description, portfolio_images, business_hours,
// founded_year) are intentionally excluded — the detail panel fetches the
// full record via GET /api/companies/:id on demand.
// O logo (base64, ~32KB/empresa) tornava a lista ~3,7MB; aqui projeta-se
// como URL para GET /:id/logo (cache imutável no browser; ?v= muda quando o
// logo muda). O frontend usa c.logo igual para data-URIs e URLs.
// descricao_curta: resumo (240 car.) só das empresas com destaque, para os
// cartões da coluna do mapa (~10 linhas); nas outras é NULL e o compactRow
// tira-o. A descrição completa continua só na ficha (GET /:id).
const LIST_COLS = `
  id, name, sectors, sector, nif, cae, alvara, alvara_declarado,
  address, postal_code, city, country, zone,
  email, phone, website, facebook, instagram, linkedin, tags,
  lat, lng, rating, reviews, top_rated, verified, is_new, featured,
  emoji, color, pin_type,
  CASE WHEN logo IS NOT NULL
       THEN '/api/companies/' || id || '/logo?v=' || extract(epoch from updated_at)::bigint
       ELSE NULL END AS logo,
  status, created_by, created_at,
  CASE WHEN featured AND description IS NOT NULL AND description <> ''
       THEN left(description, 240) ELSE NULL END AS descricao_curta
`.trim();

// Lista compacta (?compact=1, pedida pelo catálogo do frontend): sem os campos
// que só a ficha usa e sem valores vazios/por omissão — dbRowToCompany repõe
// exatamente os mesmos defaults. O JSON por descomprimir passa de ~5MB para
// ~2,9MB (PT): download e parse bem mais leves em telemóveis.
const SO_FICHA = new Set(['facebook', 'instagram', 'linkedin', 'postal_code', 'zone', 'status', 'created_at']);
// Os mesmos campos nem chegam a sair da base (conta para a quota de transferência).
const COLS_COMPACTAS = [...SO_FICHA].reduce((sql, k) => sql.replace(new RegExp('\\b' + k + ',\\s*'), ''), LIST_COLS);
function compactRow(r) {
  const o = {};
  for (const k of Object.keys(r)) {
    const v = r[k];
    if (SO_FICHA.has(k) || v === null || v === undefined || v === '' || (Array.isArray(v) && !v.length)) continue;
    if (v === false && k !== 'is_new') continue;
    if ((k === 'is_new' && v === true) || (k === 'pin_type' && v === 'std') ||
        (k === 'reviews' && Number(v) === 0) || (k === 'rating' && Number(v) === 0)) continue;
    if (k === 'sector' && Array.isArray(r.sectors) && r.sectors[0] === v) continue;
    o[k] = v;
  }
  return o;
}

// ── Catálogo por país ──
// É o pedido mais pesado do site. Cada país sai da base no máximo uma vez por
// MEMO_MS em cada instância e fica 6 h na CDN, igual para toda a gente; com a base
// em baixo, serve-se a última resposta boa. Uma alteração chega à lista dos outros
// em até 6 h; a própria empresa vê-a logo (ficha e /companies/mine).
const CACHE_CATALOGO = 'public, max-age=0, s-maxage=21600, stale-while-revalidate=86400, stale-if-error=604800';
const MEMO_MS = 10 * 60e3;
const _memo = new Map(); // país → { corpo, t, aLer }
async function _catalogoPais(cc) {
  const m = _memo.get(cc) || {};
  _memo.set(cc, m);
  if (m.corpo && Date.now() - m.t < MEMO_MS) return m.corpo;
  // pedidos ao mesmo tempo esperam pela mesma leitura
  m.aLer = m.aLer || pool.query(
    `SELECT ${COLS_COMPACTAS} FROM companies
      WHERE status = 'approved' AND country = $1 ORDER BY created_at DESC, id DESC`, [cc])
    .then(({ rows }) => { m.corpo = JSON.stringify(rows.map(compactRow)); m.t = Date.now(); })
    .finally(() => { m.aLer = null; });
  try { await m.aLer; } catch (e) { if (!m.corpo) throw e; }
  return m.corpo;
}
// Só endereços conhecidos chegam à base: um parâmetro inventado fazia um endereço
// novo, que a CDN não conhece, e com ele uma leitura completa.
const PARAMS_LISTA = new Set(['country', 'compact', 'q', 'sector', 'lat', 'lng', 'radius', 'limit', 'offset']);

// GET /api/companies/totals — números públicos do cartão de boas-vindas: total
// real de empresas aprovadas e de países (em cache na CDN 1h). O cartão
// mostrava quantas o browser tinha CARREGADO (só Portugal): descia de 44 611
// para 6 842 ao abrir, a dizer na mesma "31 países".
router.get('/totals', async (req, res, next) => {
  try {
    // paises: { pt: [quantas, sul, oeste, norte, este] }. A zona deixa de fora 1% de
    // cada lado, para uma morada mal localizada não esticar o país.
    const { rows } = await pool.query(
      `SELECT lower(country) AS cc, COUNT(*)::int AS n,
              percentile_cont(ARRAY[0.01, 0.99]) WITHIN GROUP (ORDER BY lat::float8) AS lat,
              percentile_cont(ARRAY[0.01, 0.99]) WITHIN GROUP (ORDER BY lng::float8) AS lng
         FROM companies WHERE status = 'approved' GROUP BY 1`);
    const paises = {};
    let total = 0, countries = 0;
    for (const r of rows) {
      total += r.n;
      if (!r.cc) continue;
      countries++;
      if (r.lat && r.lat[0] != null && r.lng && r.lng[0] != null) {
        paises[r.cc] = [r.n, r.lat[0], r.lng[0], r.lat[1], r.lng[1]].map(v => Math.round(v * 100) / 100);
      }
    }
    res.set('Cache-Control', CACHE_CATALOGO);
    res.json({ total, countries, paises });
  } catch (e) { next(e); }
});

// Pesquisa, mapa, contagens e terras: o site pede só o que mostra (ver ../pesquisa.js)
require('../pesquisa').montar(router, { COLS: COLS_COMPACTAS, compactRow });

// GET /api/companies/search?q= — sugestões de nomes (sem acentos, com gralhas).
// Tem de estar ANTES de GET /:id (sem regex), senão "search" era lido como id.
router.get('/search', async (req, res, next) => {
  try {
    const q = require('../pesquisa').norm(String(req.query.q || '').slice(0, 80));
    if (q.length < 2) return res.json([]);
    const { rows } = await pool.query(
      `SELECT id, name, city, country, sector
         FROM companies
        WHERE status = 'approved' AND (hivex_norm(name) LIKE '%' || $1 || '%' OR name % $1)
        ORDER BY (hivex_norm(name) LIKE $1 || '%') DESC, similarity(name, $1) DESC, rating DESC NULLS LAST
        LIMIT 10`, [q]);
    res.set('Cache-Control', 'public, max-age=0, s-maxage=300, stale-while-revalidate=600');
    res.json(rows);
  } catch (e) { next(e); }
});

// ?w= (64–512): versão reduzida em WebP (mantém transparência) para cartões e
// pins. Há logótipos guardados no tamanho original (até 2048px, ~190KB) que
// aparecem a 44px — no telemóvel eram dos maiores pedidos do arranque. A
// versão reduzida fica em cache imutável na CDN (o ?v= versiona). Sem sharp
// disponível (ou imagem estranha) serve o original, como antes.
let _sharp;
function _getSharp() {
  if (_sharp === undefined) { try { _sharp = require('sharp'); } catch (_) { _sharp = null; } }
  return _sharp;
}
// Imagem de partilha das páginas /e/ e /c/ (ver og-empresa.js), em cache imutável
// na CDN: o ?v= versiona. O logo só sai da BD com o ?v= atual, e qualquer outro
// segue para esse, por isso um ?v= inventado não gasta BD nem CPU a desenhar.
// Sem imagem própria segue para a og-cover, com cache curta: nunca fica sem imagem.
router.get('/:id(\\d+)/og.png', async (req, res, next) => {
  try {
    const { rows } = await pool.query(
      `SELECT extract(epoch from updated_at)::bigint::text AS v,
              CASE WHEN extract(epoch from updated_at)::bigint::text = $2 THEN logo END AS logo
         FROM companies WHERE id = $1 AND status = 'approved'`, [req.params.id, String(req.query.v || '')]);
    const c = rows[0];
    res.set('Cache-Control', 'public, max-age=3600');
    if (c && c.v && c.v !== req.query.v) return res.redirect(302, `/api/companies/${req.params.id}/og.png?v=${c.v}`);
    const png = c && await desenhaOgEmpresa(_getSharp(), c.logo);
    if (!png) return res.redirect(302, OG_COVER);
    res.set('Content-Type', 'image/png');
    res.set('Cache-Control', 'public, max-age=31536000, s-maxage=31536000, immutable');
    res.send(png);
  } catch (e) { next(e); }
});

// GET /api/companies/:id/site — o site da empresa deixa-se mostrar ao lado da ficha?
// A resposta é a mesma para toda a gente: fica 6 h na CDN (10 min se o site não respondeu).
router.get('/:id(\\d+)/site', async (req, res, next) => {
  try {
    const { rows } = await pool.query(`SELECT website FROM companies WHERE id = $1 AND status = 'approved'`, [req.params.id]);
    if (!rows[0] || !rows[0].website) return res.status(404).json({ error: 'Sem site' });
    const r = await verSite(rows[0].website);
    res.set('Cache-Control', r.motivo === 'falha' ? 'public, max-age=0, s-maxage=600' : 'public, max-age=0, s-maxage=21600, stale-while-revalidate=86400');
    res.json(r);
  } catch (e) { next(e); }
});

router.get('/:id(\\d+)/logo', async (req, res, next) => {
  try {
    const { rows } = await pool.query('SELECT logo FROM companies WHERE id = $1', [req.params.id]);
    const logo = rows[0] && rows[0].logo;
    const m = logo && LOGO_DATA_URI.exec(logo);
    if (!m) return res.status(404).end();
    let tipo = m[1].toLowerCase();
    let buf = Buffer.from(m[2], 'base64');
    // Só imagens a sério: um SVG é um documento (pode trazer scripts) e, aberto
    // neste endereço, corria como página do site. Sai convertido em PNG.
    if (!/^image\/(?:png|jpe?g|webp|gif|avif|bmp|x-icon|vnd\.microsoft\.icon)$/.test(tipo)) {
      const s = _getSharp();
      if (!s) return res.status(404).end();
      try {
        buf = await s(buf, { failOn: 'none' }).resize({ width: 512, height: 512, fit: 'inside', withoutEnlargement: true }).png().toBuffer();
        tipo = 'image/png';
      } catch (_) { return res.status(404).end(); }
    }
    const w = Math.min(512, Math.max(64, parseInt(req.query.w, 10) || 0));
    const sharp = req.query.w && !/svg|icon|gif/i.test(tipo) ? _getSharp() : null;
    if (sharp) {
      try {
        const out = await sharp(buf, { failOn: 'none' }).rotate()
          .resize({ width: w, height: w, fit: 'inside', withoutEnlargement: true })
          .webp({ quality: 86, alphaQuality: 100 }).toBuffer();
        if (out.length < buf.length) { buf = out; tipo = 'image/webp'; }
      } catch (_) { /* segue o original */ }
    }
    res.set('Content-Type', tipo);
    res.set('Cache-Control', 'public, max-age=31536000, s-maxage=31536000, immutable');
    res.send(buf);
  } catch (e) { next(e); }
});

router.get('/', async (req, res, next) => {
  try {
    const { country, q, sector, lat, lng, radius, limit, offset } = req.query;
    const chaves = Object.keys(req.query);
    const pag = offset == null ? 0 : Number(offset);
    if (chaves.some(k => !PARAMS_LISTA.has(k) || typeof req.query[k] !== 'string') ||
        !Number.isInteger(pag) || pag < 0 || pag % 1000) {
      return res.status(400).json({ error: 'Pedido inválido' });
    }
    // O pedido do site: um país inteiro, compacto
    if (chaves.length === 2 && req.query.compact === '1' && /^[a-z]{2}$/.test(country || '')) {
      const corpo = await _catalogoPais(country);
      res.set('Cache-Control', CACHE_CATALOGO);
      return res.type('json').send(corpo);
    }
    const params = [];
    const conditions = [`status = 'approved'`];

    if (country) {
      params.push(country);
      conditions.push(`country = $${params.length}`);
    }
    if (sector) {
      params.push(sector);
      conditions.push(`($${params.length} = ANY(sectors) OR sector = $${params.length})`);
    }

    // Search term (kept out of `conditions` so we can swap the clause/order for
    // a legacy fallback if the search_doc column or similarity() aren't available
    // yet — see runList below). Both modes reference the same param, so `params`
    // is identical either way.
    let qIdx = null;
    if (q && q.trim()) {
      params.push(q.trim().slice(0, 80));
      qIdx = params.length;
    }

    // Optional geo filter: a bounding box around (lat,lng) sized to `radius` km.
    // Uses idx_companies_lat_lng. Lets the map fetch only what's near the user as
    // the catalogue grows, instead of the whole country on every load. Omitted →
    // unchanged behaviour (returns all matching companies).
    const la = parseFloat(lat), lo = parseFloat(lng), r = parseFloat(radius);
    if (Number.isFinite(la) && Number.isFinite(lo) && Number.isFinite(r) && r > 0) {
      const dLat = r / 111.0;
      const dLng = r / (111.0 * Math.max(0.1, Math.cos(la * Math.PI / 180)));
      params.push(la - dLat, la + dLat, lo - dLng, lo + dLng);
      const [a, b, c, d] = [params.length - 3, params.length - 2, params.length - 1, params.length];
      conditions.push(`lat BETWEEN $${a} AND $${b} AND lng BETWEEN $${c} AND $${d}`);
    }

    const baseWhere = 'WHERE ' + conditions.join(' AND ');

    // Nunca a tabela inteira numa resposta: páginas de 1000 para percorrer o catálogo,
    // 100 nas pesquisas (texto, área ou zona).
    const pesquisa = chaves.some(k => k === 'q' || k === 'sector' || k === 'lat');
    params.push(pesquisa ? Math.min(Math.max(parseInt(limit, 10) || 100, 1), 100) : 1000, pag);
    const pageClause = ` LIMIT $${params.length - 1} OFFSET $${params.length}`;

    // Build the search clause + ordering per mode:
    //   modern → indexed search_doc + pg_trgm fuzzy match, ranked by relevance
    //   legacy → original inline to_tsvector + ILIKE, newest first
    const p = qIdx ? `$${qIdx}` : null;
    const searchClause = (mode) => {
      if (!qIdx) return '';
      if (mode === 'legacy') {
        return ` AND (to_tsvector('portuguese', name || ' ' || COALESCE(description,'') || ' ' || array_to_string(tags,' ') || ' ' || COALESCE(cae,'') || ' ' || COALESCE(city,''))
                 @@ plainto_tsquery('portuguese', ${p}) OR name ILIKE '%' || ${p} || '%')`;
      }
      return ` AND (search_doc @@ plainto_tsquery('portuguese', ${p})
               OR name ILIKE '%' || ${p} || '%'
               OR similarity(name, ${p}) > 0.3)`;
    };
    const orderClause = (mode) =>
      (qIdx && mode === 'modern')
        ? `ORDER BY ts_rank(search_doc, plainto_tsquery('portuguese', ${p})) DESC, rating DESC, created_at DESC`
        : `ORDER BY created_at DESC, id DESC`;   // as importações gravam lotes com a mesma data
    const buildSql = (mode) =>
      `SELECT ${LIST_COLS} FROM companies ${baseWhere}${searchClause(mode)} ${orderClause(mode)}${pageClause}`;

    let rows;
    try {
      ({ rows } = await pool.query(buildSql('modern'), params));
    } catch (err) {
      // search_doc column / similarity() not present yet (e.g. a brand-new DB
      // whose migration is still settling). Fall back to the legacy full-text
      // query so search never hard-fails for the user.
      if (qIdx && (err.code === '42703' || err.code === '42883')) {
        console.warn('[companies] search using legacy fallback:', err.code);
        ({ rows } = await pool.query(buildSql('legacy'), params));
      } else {
        throw err;
      }
    }

    // O código da certidão permanente é privado (abre o registo comercial todo):
    // não sai em nenhuma lista, só na ficha e só para quem a gere ou administra.
    // O número do alvará é público (pesquisável em impic.pt).
    res.set('Cache-Control', pesquisa ? 'public, max-age=0, s-maxage=300, stale-while-revalidate=3600' : CACHE_CATALOGO);
    res.json(req.query.compact === '1' ? rows.map(compactRow) : rows);
  } catch (e) {
    next(e);
  }
});

// GET /api/companies/status?email= — check registration status (public)
router.get('/status', async (req, res, next) => {
  try {
    const { email } = req.query;
    if (!email) return res.status(400).json({ error: 'email é obrigatório' });

    const { rows } = await pool.query(
      `SELECT id, name, status, created_at FROM companies WHERE email = $1 ORDER BY created_at DESC LIMIT 5`,
      [email.toLowerCase().trim()]
    );
    res.json(rows);
  } catch (e) {
    next(e);
  }
});

// GET /api/companies/:id/approve?token=ADMIN_TOKEN — one-click approval from email
// ── Moderation links (approve / reject) ───────────────────────────────────────
// The links in the admin notification email are GETs, and email clients /
// security scanners prefetch GET links — which used to approve or reject a
// company without anyone clicking. The GET now only renders a confirmation
// page; the actual state change happens on the POST behind the button, which
// a prefetch can never trigger.
function _checkAdminToken(req, res) {
  const adminToken = process.env.ADMIN_TOKEN;
  if (!adminToken || req.query.token !== adminToken) {
    res.status(403).send(htmlPage('❌ Acesso negado', 'Token de administrador inválido.', '#dc2626'));
    return false;
  }
  return true;
}

function moderationConfirmPage(req, company, kind) {
  const isApprove = kind === 'approve';
  const color = isApprove ? '#16a34a' : '#dc2626';
  const action = `${req.baseUrl}/${company.id}/${kind}?token=${encodeURIComponent(req.query.token)}`;
  return htmlPage(
    isApprove ? 'Aprovar empresa?' : 'Rejeitar empresa?',
    `Confirma que pretende <strong>${isApprove ? 'aprovar' : 'rejeitar'}</strong> a empresa <strong>${escHtml(company.name)}</strong>?
     <form method="post" action="${action}" style="margin:22px 0 0">
       <button type="submit" style="background:${color};color:#fff;border:none;border-radius:8px;padding:14px 34px;font-size:16px;font-weight:700;cursor:pointer;font-family:inherit">
         ${isApprove ? '✅ Sim, aprovar' : '🚫 Sim, rejeitar'}
       </button>
     </form>`,
    color
  );
}

router.get('/:id/approve', async (req, res, next) => {
  try {
    if (!_checkAdminToken(req, res)) return;
    const { rows } = await pool.query(`SELECT id, name, status FROM companies WHERE id = $1`, [req.params.id]);
    if (!rows[0]) {
      return res.status(404).send(htmlPage('❌ Não encontrada', 'Empresa não encontrada na base de dados.', '#dc2626'));
    }
    if (rows[0].status === 'approved') {
      return res.send(htmlPage('✅ Já aprovada', `<strong>${escHtml(rows[0].name)}</strong> já está aprovada e visível na plataforma.`, '#16a34a'));
    }
    res.send(moderationConfirmPage(req, rows[0], 'approve'));
  } catch (e) {
    next(e);
  }
});

router.post('/:id/approve', async (req, res, next) => {
  try {
    if (!_checkAdminToken(req, res)) return;

    const { rows } = await pool.query(
      `UPDATE companies SET status = 'approved', updated_at = NOW() WHERE id = $1 RETURNING *`,
      [req.params.id]
    );

    if (!rows[0]) {
      return res.status(404).send(htmlPage('❌ Não encontrada', 'Empresa não encontrada na base de dados.', '#dc2626'));
    }

    // Notify the company AFTER rendering the admin's confirmation page.
    deferEmail(() => sendCompanyApprovalEmail(rows[0]), `approval email (company ${rows[0].id})`);
    // Native push to the owner (best-effort, dormant unless FCM is set up).
    pushToUser(
      rows[0].created_by,
      'Empresa aprovada na Hivex',
      `${rows[0].name} já está visível na plataforma.`,
      { companyId: rows[0].id }
    ).catch(() => {});

    res.send(htmlPage(
      '✅ Empresa aprovada!',
      `<strong>${escHtml(rows[0].name)}</strong> foi aprovada e já está visível na plataforma Hivex.<br><br>Foi enviado um email de confirmação para <strong>${escHtml(rows[0].email || '(sem email)')}</strong>.`,
      '#16a34a'
    ));
  } catch (e) {
    next(e);
  }
});

// GET renders the confirmation page; POST performs the rejection.
router.get('/:id/reject', async (req, res, next) => {
  try {
    if (!_checkAdminToken(req, res)) return;
    const { rows } = await pool.query(`SELECT id, name, status FROM companies WHERE id = $1`, [req.params.id]);
    if (!rows[0]) {
      return res.status(404).send(htmlPage('❌ Não encontrada', 'Empresa não encontrada na base de dados.', '#dc2626'));
    }
    if (rows[0].status === 'rejected') {
      return res.send(htmlPage('🚫 Já rejeitada', `O registo de <strong>${escHtml(rows[0].name)}</strong> já tinha sido rejeitado.`, '#f97316'));
    }
    res.send(moderationConfirmPage(req, rows[0], 'reject'));
  } catch (e) {
    next(e);
  }
});

router.post('/:id/reject', async (req, res, next) => {
  try {
    if (!_checkAdminToken(req, res)) return;

    const { rows } = await pool.query(
      `UPDATE companies SET status = 'rejected', updated_at = NOW() WHERE id = $1 RETURNING *`,
      [req.params.id]
    );

    if (!rows[0]) {
      return res.status(404).send(htmlPage('❌ Não encontrada', 'Empresa não encontrada na base de dados.', '#dc2626'));
    }

    // Notify the company AFTER rendering the admin's confirmation page.
    deferEmail(() => sendCompanyRejectionEmail(rows[0]), `rejection email (company ${rows[0].id})`);

    res.send(htmlPage(
      '🚫 Empresa rejeitada',
      `O registo de <strong>${escHtml(rows[0].name)}</strong> foi rejeitado e não será publicado na plataforma.`,
      '#f97316'
    ));
  } catch (e) {
    next(e);
  }
});

// GET /api/companies/check-nif?nif=XXXXXXXXX — real-time duplicate check used by
// the registration form so the user is warned before filling the whole form.
// Must be declared BEFORE '/:id' or Express would treat "check-nif" as an id.
router.get('/check-nif', requireAuth, async (req, res, next) => {
  try {
    const nif = String(req.query.nif || '').replace(/\s+/g, '');
    if (!/^\d{9}$/.test(nif)) return res.json({ exists: false });
    const { rows } = await pool.query('SELECT 1 FROM companies WHERE nif = $1 LIMIT 1', [nif]);
    res.json({ exists: rows.length > 0 });
  } catch (e) {
    next(e);
  }
});

// GET /api/companies/mine — as fichas da conta com sessão, em qualquer estado e país
router.get('/mine', requireAuth, async (req, res, next) => {
  try {
    const { rows } = await pool.query(
      `SELECT ${LIST_COLS} FROM companies WHERE created_by = $1 AND status <> 'removed'
        ORDER BY updated_at DESC LIMIT 50`, [req.user.id]);
    res.set('Cache-Control', 'private, no-store');
    res.json(rows);
  } catch (e) { next(e); }
});

// GET /api/companies/:id — public, only approved.
// Certidão permanente is redacted for anonymous visitors (the code unlocks the
// company's registry record); the alvará number is public IMPIC information.
router.get('/:id', optionalAuth, async (req, res, next) => {
  try {
    // Id não-numérico (bots a pedir /companies/qualquer-coisa) rebentava no
    // cast do Postgres → 500; é simplesmente "não existe".
    if (!/^\d+$/.test(String(req.params.id))) return res.status(404).json({ error: 'Empresa não encontrada' });
    const { rows } = await pool.query(
      `SELECT * FROM companies WHERE id = $1`,
      [req.params.id]
    );
    if (!rows[0]) return res.status(404).json({ error: 'Empresa não encontrada' });
    const company = rows[0];
    // Non-public listings (pending/rejected/removed) are visible only to the
    // owner and admins — everyone else gets the same 404 as a missing id, so
    // the response doesn't leak that the listing exists.
    if (company.status !== 'approved') {
      if (!req.user) return res.status(404).json({ error: 'Empresa não encontrada' });
      if (company.created_by !== req.user.id) await ensureAdminFlag(req);
      if (!req.user.is_admin && company.created_by !== req.user.id) {
        return res.status(404).json({ error: 'Empresa não encontrada' });
      }
    }
    // Só quem gere a ficha ou a administra vê o código da certidão; os outros
    // nem sabem se existe (é o que a política de privacidade promete).
    if (company.certidao_permanente) {
      let pode = false;
      if (req.user) {
        pode = String(company.created_by) === String(req.user.id);
        if (!pode) { await ensureAdminFlag(req); pode = req.user.is_admin === true; }
      }
      if (!pode) delete company.certidao_permanente;
    }
    // Sinal de capacidade de resposta: mediana (min) entre a mensagem de um
    // cliente e a resposta seguinte da empresa nos últimos 90 dias. Só é
    // exposto com ≥3 amostras para não rotular empresas por um caso isolado.
    try {
      const { rows: rt } = await pool.query(
        `WITH pares AS (
           SELECT EXTRACT(EPOCH FROM (r.created_at - m.created_at)) / 60 AS mins
             FROM messages m
             JOIN LATERAL (
               SELECT created_at FROM messages r
                WHERE r.company_id = m.company_id
                  AND lower(r.client_email) = lower(m.client_email)
                  AND r.sender = 'company' AND r.created_at > m.created_at
                ORDER BY r.created_at ASC LIMIT 1
             ) r ON TRUE
            WHERE m.company_id = $1 AND m.sender = 'client'
              AND m.created_at > NOW() - INTERVAL '90 days'
         )
         SELECT (percentile_cont(0.5) WITHIN GROUP (ORDER BY mins))::int AS med,
                COUNT(*)::int AS n
           FROM pares`,
        [req.params.id]);
      if (rt[0] && rt[0].n >= 3 && rt[0].med != null) company.response_minutes = rt[0].med;
    } catch (_) { /* sinal opcional — nunca bloqueia o detalhe */ }
    res.json(company);
  } catch (e) {
    next(e);
  }
});

// POST /api/companies — authenticated users submit a company; status starts as
// 'pending' so an admin must approve it (via the email Approve link or the
// Pending tab) before it goes live. The auth gate keeps anonymous bots out
// (we still also rate-limit at the app level).
// POST /api/companies/send-email-code — sends a 6-digit confirmation code to
// the COMPANY's contact email before registration (it can differ from the
// account email, so it's proven separately — user feedback). DB-backed
// throttle: max 5 codes per address per hour (serverless-safe).
router.post('/send-email-code', requireAuth, async (req, res, next) => {
  try {
    const email = String(req.body && req.body.email || '').trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return res.status(400).json({ error: 'Email inválido.' });
    }
    const recent = await pool.query(
      `SELECT COUNT(*)::int AS n FROM email_codes
        WHERE lower(email) = $1 AND created_at > NOW() - interval '1 hour'`, [email]);
    if (recent.rows[0].n >= 5) {
      return res.status(429).json({ error: 'Demasiados códigos pedidos para este email. Tente mais tarde.' });
    }
    const code = String(require('crypto').randomInt(100000, 1000000));
    await pool.query(
      `INSERT INTO email_codes (email, code, purpose, expires_at)
       VALUES ($1, $2, 'company_email', NOW() + interval '30 minutes')`, [email, code]);
    await sendBrandedEmail({
      to: email,
      subject: `${code} é o seu código Hivex`,
      title: 'Confirme o email da empresa',
      bodyHtml: `
        <p>Este endereço foi indicado como contacto de uma empresa em registo na Hivex.</p>
        <p>Código de confirmação:</p>
        <p style="font-size:32px;font-weight:800;letter-spacing:8px;text-align:center;margin:18px 0">${code}</p>
        <p style="color:#6b7280;font-size:13px">O código expira em 30 minutos. Se não estiver a registar uma empresa na Hivex, ignore este email.</p>`,
    });
    res.json({ ok: true });
  } catch (e) { next(e); }
});

// O email da empresa recebe os pedidos dos clientes (com nome e telefone), por isso
// tem de estar provado: ou é o da conta e a conta já o provou, ou vem o código
// enviado para ele. Vale no registo e ao mudar o email numa edição.
async function _emailEmpresaConfirmado(conta, emailEmpresa, codigo) {
  if (conta.email_proven_at && emailEmpresa === String(conta.email || '').toLowerCase()) return true;
  const c = String(codigo || '').trim();
  if (!/^\d{6}$/.test(c)) return false;
  const { rows } = await pool.query(
    `SELECT id FROM email_codes
      WHERE lower(email) = $1 AND code = $2 AND purpose = 'company_email' AND expires_at > NOW() AND attempts < 5`, [emailEmpresa, c]);
  if (!rows.length) {
    // 6 dígitos não podem ser adivinhados às tentativas: cinco erros gastam o código
    await pool.query(`UPDATE email_codes SET attempts = attempts + 1 WHERE lower(email) = $1 AND purpose = 'company_email'`, [emailEmpresa]);
    return false;
  }
  await pool.query(`DELETE FROM email_codes WHERE lower(email) = $1`, [emailEmpresa]);   // serve uma só vez
  return true;
}

router.post('/', requireAuth, async (req, res, next) => {
  try {
    const {
      name, sectors, sector, nif, cae, alvara, certidao_permanente,
      address, postal_code, city, country,
      zone, email, phone, website, facebook, instagram, linkedin, tags, description, lat, lng,
      emoji, color, pin_type, logo,
      founded_year, business_hours, portfolio_images,
      email_code,
    } = limpa.ficha(req.body);

    if (!name || lat == null || lng == null || isNaN(Number(lat)) || isNaN(Number(lng))) {
      return res.status(400).json({ error: 'name, lat e lng são obrigatórios' });
    }

    // The account email must be confirmed before registering a company, and the
    // company's own contact email needs a one-time code when it differs from
    // the (already confirmed) account email. Admins skip both.
    const { rows: meRows } = await pool.query(
      'SELECT email, email_verified, email_proven_at, is_admin FROM users WHERE id = $1', [req.user.id]);
    const me = meRows[0] || {};
    if (!me.is_admin) {
      if (!me.email_verified) {
        return res.status(403).json({
          error: 'Confirme o email da sua conta antes de registar uma empresa.',
          code: 'EMAIL_NOT_VERIFIED',
        });
      }
      const companyEmail = String(email || '').trim().toLowerCase();
      if (companyEmail && !(await _emailEmpresaConfirmado(me, companyEmail, email_code))) {
        return res.status(403).json({
          error: 'Confirme o email de contacto da empresa com o código enviado.',
          code: 'COMPANY_EMAIL_NOT_VERIFIED',
        });
      }
    }
    // NIF (Portuguese tax ID) is mandatory for PT companies and is checksum-
    // validated. Foreign companies (country != 'pt') skip this check.
    const cc = (country || 'pt').toLowerCase();
    const nifClean = nif != null ? String(nif).replace(/\s+/g, '') : '';
    if (cc === 'pt') {
      if (!nifClean) return res.status(400).json({ error: 'NIF é obrigatório.' });
      if (!isValidPortugueseNIF(nifClean)) {
        return res.status(400).json({ error: 'NIF inválido. Verifique os 9 dígitos.' });
      }
    }
    // One company per NIF — give a clean 409 instead of letting the unique
    // index throw a raw constraint error (also catches double-submits).
    if (nifClean) {
      const dupe = await pool.query('SELECT id, status FROM companies WHERE nif = $1', [nifClean]);
      if (dupe.rows.length > 0) {
        // A empresa já existe (muitas vieram de registos públicos): devolve a
        // ficha para o browser oferecer "reclamar" em vez de um beco sem saída.
        const d = dupe.rows[0];
        return res.status(409).json({
          error: 'Esta empresa já está na Hivex — pode reclamar a ficha existente.',
          code: 'NIF_EXISTS',
          ...(d.status === 'approved' ? { companyId: Number(d.id) } : {}),
        });
      }
    }
    // Certidão Permanente is mandatory at registration to prove the company is
    // a real, registered Portuguese commercial entity.
    const certidao = certidao_permanente && String(certidao_permanente).trim();
    if (!certidao || certidao.replace(/[\s-]/g, '').length < 8) {
      return res.status(400).json({ error: 'Código da certidão permanente é obrigatório (mínimo 8 caracteres).' });
    }

    // Sanitise founded_year — keep only sensible 4-digit values
    const yr = founded_year != null ? parseInt(founded_year, 10) : null;
    const foundedSafe = (yr && yr >= 1800 && yr <= new Date().getFullYear()) ? yr : null;
    // Company logo — accept only a reasonably-sized inline image data URL.
    const logoSafe = limpa.imagemInline(logo, 400000) ? await encolherLogo(logo) : null;

    const { rows } = await pool.query(
      `INSERT INTO companies
        (name, sectors, sector, nif, cae, alvara, certidao_permanente,
         address, postal_code, city, country, zone,
         email, phone, website, facebook, instagram, linkedin, tags, description,
         founded_year, business_hours, portfolio_images,
         lat, lng, emoji, color, pin_type, logo,
         status, created_by, alvara_declarado)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28,$29,'pending',$30,$6::text IS NOT NULL)
       RETURNING *`,
      [
        name,
        sectors || (sector ? [sector] : []),
        sector || (sectors && sectors[0]) || null,
        nifClean || null,
        cae || null,
        alvara || null,
        certidao,
        address || null,
        postal_code || null,
        city || null,
        cc,
        zone || null,
        email || '',
        phone || '',
        website || null,
        facebook || null,
        instagram || null,
        linkedin || null,
        tags || [],
        description || null,
        foundedSafe,
        business_hours || null,
        await _portfolioToBlob(Array.isArray(portfolio_images) ? portfolio_images.filter(_pfOk).slice(0, 6) : []),
        lat,
        lng,
        emoji || '🏢',
        color || '#f97316',
        pin_type || 'std',
        logoSafe,
        req.user.id,   // requireAuth guarantees req.user
      ]
    );

    // Send the admin notification AFTER responding (see deferEmail) so the
    // applicant gets an instant confirmation instead of waiting on SMTP.
    deferEmail(() => sendRegistrationNotification(rows[0]), `registration notification (company ${rows[0].id})`);

    res.status(201).json(rows[0]);
  } catch (e) {
    // Unique-violation (concurrent double-submit of the same NIF that slipped past
    // the pre-check SELECT) → clean 409 instead of a generic 500.
    if (e && e.code === '23505') {
      return res.status(409).json({ error: 'Esta empresa já está registada (NIF duplicado).' });
    }
    next(e);
  }
});

// PUT /api/companies/:id — admin or company owner
router.put('/:id', requireAuth, async (req, res, next) => {
  try {
    const { rows: existing } = await pool.query('SELECT * FROM companies WHERE id = $1', [req.params.id]);
    if (!existing[0]) return res.status(404).json({ error: 'Empresa não encontrada' });

    // Non-owner: the JWT's admin flag may predate a promotion — confirm in the DB
    if (existing[0].created_by !== req.user.id) await ensureAdminFlag(req);
    if (!req.user.is_admin && existing[0].created_by !== req.user.id) {
      return res.status(403).json({ error: 'Sem permissão para editar esta empresa' });
    }

    const {
      name, sectors, sector, cae, alvara, certidao_permanente,
      address, postal_code, city, country,
      zone, email, phone, website, facebook, instagram, linkedin, tags, description, lat, lng,
      emoji, color, pin_type, logo,
      founded_year, business_hours, portfolio_images, email_code,
    } = limpa.ficha(req.body);
    // O estado da ficha só o administrador o muda (aprovar, recusar, retirar).
    await ensureAdminFlag(req);
    const admin = req.user.is_admin === true;
    const status = admin && ['approved', 'pending', 'rejected', 'removed'].includes(req.body.status) ? req.body.status : null;
    if (name === '') return res.status(400).json({ error: 'Indique o nome da empresa.' });
    if ((lat != null && !Number.isFinite(Number(lat))) || (lng != null && !Number.isFinite(Number(lng)))) {
      return res.status(400).json({ error: 'Localização inválida.' });
    }
    const emailNovo = email == null ? null : String(email).trim().toLowerCase();
    if (!admin && emailNovo && emailNovo !== String(existing[0].email || '').trim().toLowerCase()) {
      const { rows: eu } = await pool.query('SELECT email, email_proven_at FROM users WHERE id = $1', [req.user.id]);
      if (!(await _emailEmpresaConfirmado(eu[0] || {}, emailNovo, email_code))) {
        return res.status(403).json({
          error: 'Confirme o novo email da empresa com o código enviado.',
          code: 'COMPANY_EMAIL_NOT_VERIFIED',
        });
      }
    }

    const yr = founded_year != null ? parseInt(founded_year, 10) : null;
    const foundedSafe = (yr && yr >= 1800 && yr <= new Date().getFullYear()) ? yr
                      : (founded_year === null ? null : undefined);
    const photosSafe = Array.isArray(portfolio_images) ? await _portfolioToBlob(portfolio_images.filter(_pfOk).slice(0, 6)) : undefined;
    // Logo semantics: valid data URL → replace; '' → remove; null/absent/invalid → keep.
    // (This was missing entirely — editing a company silently dropped the
    // uploaded logo, so pre-existing companies could never gain one.)
    const logoSafe = logo === '' ? '' : limpa.imagemInline(logo, 400000) ? await encolherLogo(logo) : null;

    const { rows } = await pool.query(
      `UPDATE companies SET
        name = COALESCE($1, name),
        sectors = COALESCE($2, sectors),
        sector = COALESCE($3, sector),
        cae = COALESCE($4, cae),
        alvara = COALESCE($5, alvara),
        alvara_declarado = CASE WHEN $31::boolean OR $5::text IS NULL OR trim($5::text) = trim(coalesce(alvara, ''))
                                THEN alvara_declarado ELSE TRUE END,
        certidao_permanente = COALESCE($6, certidao_permanente),
        address = COALESCE($7, address),
        postal_code = COALESCE($8, postal_code),
        city = COALESCE($9, city),
        country = COALESCE($10, country),
        zone = COALESCE($11, zone),
        email = COALESCE($12, email),
        phone = COALESCE($13, phone),
        website = COALESCE($14, website),
        tags = COALESCE($15, tags),
        description = COALESCE($16, description),
        lat = COALESCE($17, lat),
        lng = COALESCE($18, lng),
        emoji = COALESCE($19, emoji),
        color = COALESCE($20, color),
        pin_type = COALESCE($21, pin_type),
        status = COALESCE($22, status),
        founded_year = COALESCE($23, founded_year),
        business_hours = COALESCE($24, business_hours),
        portfolio_images = COALESCE($25, portfolio_images),
        facebook = COALESCE($26, facebook),
        instagram = COALESCE($27, instagram),
        linkedin = COALESCE($28, linkedin),
        logo = CASE WHEN $29::text IS NULL THEN logo WHEN $29 = '' THEN NULL ELSE $29 END,
        updated_at = NOW()
       WHERE id = $30
       RETURNING *`,
      [name, sectors, sector, cae, alvara, certidao_permanente,
       address, postal_code, city, country,
       zone, email, phone, website, tags, description, lat, lng,
       emoji, color, pin_type, status,
       foundedSafe, business_hours, photosSafe,
       facebook, instagram, linkedin,
       logoSafe,
       req.params.id, admin]
    );
    res.json(rows[0]);
  } catch (e) {
    next(e);
  }
});

// POST /api/companies/:id/contact — relay a message to the company (auth required)
// Guests may contact companies too (login was the biggest drop-off point in
// the contact funnel). Logged-in users keep the old flow; guests must supply
// a name + valid email. A honeypot field ("website") and a tight per-IP rate
// limit (see app.js) keep the spam surface small.
router.post('/:id/contact', optionalAuth, async (req, res, next) => {
  try {
    const { message, name, email, website } = req.body;
    // Honeypot: humans never see this field; bots autofill it. Pretend success.
    if (website && String(website).trim() !== '') return res.json({ ok: true });
    if (!message || message.trim().length < 10) {
      return res.status(400).json({ error: 'Mensagem demasiado curta (mínimo 10 caracteres)' });
    }

    let sender;
    if (req.user) {
      sender = { name: req.user.name, email: req.user.email };
    } else {
      const gName = (name || '').trim().slice(0, 120);
      const gEmail = (email || '').trim().slice(0, 254);
      if (!gName) return res.status(400).json({ error: 'Indique o seu nome' });
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(gEmail)) {
        return res.status(400).json({ error: 'Indique um email válido para a empresa lhe responder' });
      }
      sender = { name: gName, email: gEmail };
    }

    const { rows } = await pool.query(
      `SELECT id, name, email, created_by FROM companies WHERE id = $1 AND status = 'approved'`,
      [req.params.id]
    );
    if (!rows[0]) return res.status(404).json({ error: 'Empresa não encontrada' });
    if (!rows[0].email) return res.status(422).json({ error: 'Esta empresa não tem email configurado' });

    // Relay the message AFTER responding so the sender isn't blocked on SMTP.
    deferEmail(() => sendContactEmail(rows[0], sender, message.trim()), `contact relay (company ${rows[0].id})`);

    // Also persist to the in-app inbox so the owner sees the thread on-site.
    pool.query(
      `INSERT INTO messages (company_id, sender, client_user_id, client_name, client_email, body)
       VALUES ($1, 'client', $2, $3, $4, $5)`,
      [rows[0].id, req.user ? req.user.id : null, sender.name, sender.email, message.trim().slice(0, 4000)]
    ).catch(() => {});

    // Native push to the company owner (best-effort, dormant unless FCM is set up).
    pushToUser(
      rows[0].created_by,
      'Nova mensagem na Hivex',
      `${sender.name} contactou ${rows[0].name}`,
      { companyId: rows[0].id }
    ).catch(() => {});

    // Track as contact event
    pool.query(
      `INSERT INTO events (company_id, event_type) VALUES ($1, 'contact')`,
      [req.params.id]
    ).catch(() => {});

    res.json({ ok: true });
  } catch (e) {
    next(e);
  }
});

// POST /api/companies/:id/report — flag a listing for review. Auth required so
// admins can follow up with the reporter, and to make spam-flagging traceable.
router.post('/:id/report', requireAuth, async (req, res, next) => {
  try {
    const { reason, details } = req.body;
    const allowed = ['inappropriate', 'fake', 'duplicate', 'wrong_info', 'spam', 'other'];
    if (!reason || !allowed.includes(String(reason))) {
      return res.status(400).json({ error: 'Motivo inválido.' });
    }
    const detailsTrim = (details || '').trim().slice(0, 500);
    const { rows: co } = await pool.query('SELECT id FROM companies WHERE id = $1', [req.params.id]);
    if (!co[0]) return res.status(404).json({ error: 'Empresa não encontrada' });

    await pool.query(
      `INSERT INTO reports (company_id, user_id, reason, details) VALUES ($1, $2, $3, $4)`,
      [req.params.id, req.user.id, reason, detailsTrim || null]
    );
    res.status(201).json({ ok: true });
  } catch (e) {
    next(e);
  }
});

// POST /api/companies/:id/event — track analytics event (fire-and-forget, no auth required)
router.post('/:id/event', async (req, res) => {
  const { type } = req.body;
  const allowed = ['view', 'contact', 'website_click', 'whatsapp', 'streetview'];
  if (!allowed.includes(type)) return res.status(400).json({ error: 'type inválido' });
  if (!/^\d+$/.test(String(req.params.id))) return res.status(400).json({ error: 'id inválido' });
  try {
    await pool.query(
      `INSERT INTO events (company_id, event_type) VALUES ($1, $2)`,
      [req.params.id, type]
    );
  } catch (e) {
    // Contador anónimo fire-and-forget: um soluço transitório do Neon (visto
    // em produção logo a seguir à rajada de 48 fetches do catálogo) perdia 1
    // evento E sujava a consola de todos os visitantes com um 500. Perder o
    // evento é aceitável; o 500, não.
    console.error('[events] insert falhou:', e.message);
  }
  res.json({ ok: true });
});

// GET /api/companies/:id/analytics — owner or admin only
router.get('/:id/analytics', requireAuth, async (req, res, next) => {
  try {
    const { rows: co } = await pool.query('SELECT * FROM companies WHERE id = $1', [req.params.id]);
    if (!co[0]) return res.status(404).json({ error: 'Empresa não encontrada' });
    if (co[0].created_by !== req.user.id) await ensureAdminFlag(req);
    if (!req.user.is_admin && co[0].created_by !== req.user.id) {
      return res.status(403).json({ error: 'Sem permissão' });
    }

    const { rows } = await pool.query(
      `SELECT
         event_type,
         COUNT(*) FILTER (WHERE created_at > NOW() - INTERVAL '7 days')::int  AS last_7d,
         COUNT(*) FILTER (WHERE created_at > NOW() - INTERVAL '30 days')::int AS last_30d,
         COUNT(*)::int AS total
       FROM events
       WHERE company_id = $1
       GROUP BY event_type`,
      [req.params.id]
    );

    // Pivot into a friendly object
    const stats = { view: {}, contact: {}, website_click: {}, whatsapp: {} };
    rows.forEach(r => { stats[r.event_type] = { last_7d: r.last_7d, last_30d: r.last_30d, total: r.total }; });
    res.json(stats);
  } catch (e) {
    next(e);
  }
});

// DELETE /api/companies/:id — admin only (soft delete after publication).
// Distinct from 'rejected' which means "we declined to publish at submit time".
router.delete('/:id', requireAdmin, async (req, res, next) => {
  try {
    await pool.query(
      `UPDATE companies SET status = 'removed', removed_at = NOW(), updated_at = NOW() WHERE id = $1`,
      [req.params.id]
    );
    res.json({ ok: true });
  } catch (e) {
    next(e);
  }
});

// Mount reviews sub-router
router.use('/:id/reviews', reviewsRouter);

// ── Helpers ───────────────────────────────────────────────────────────────────
function escHtml(str) {
  return String(str == null ? '' : str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function htmlPage(title, body, color = '#f97316') {
  return `<!DOCTYPE html><html lang="pt"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title} — Hivex</title>
<style>
  body{font-family:Arial,sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;background:#f9fafb}
  .card{background:#fff;border-radius:12px;padding:48px 40px;max-width:520px;text-align:center;box-shadow:0 4px 24px rgba(0,0,0,.1)}
  h1{color:${color};font-size:28px;margin:0 0 16px}
  p{color:#374151;font-size:16px;line-height:1.6;margin:0 0 24px}
  a{display:inline-block;background:${color};color:#fff;padding:12px 28px;border-radius:8px;text-decoration:none;font-weight:700}
</style></head>
<body><div class="card">
  <h1>${title}</h1>
  <p>${body}</p>
  <a href="/">Voltar ao Hivex</a>
</div></body></html>`;
}

module.exports = router;
