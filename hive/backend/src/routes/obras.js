// Marketplace (anúncios de trabalhos) — montado em /api, tudo em /api/obras...
// (o nome "marketplace" já é de routes/marketplace.js).
//
// Quem precisa de uma obra publica um anúncio: fica logo visível a todos (sem
// conta) com o título, a descrição, a área e as atividades, o concelho, as
// fotos, o orçamento indicativo, o início desejado e o prazo. As empresas
// respondem com uma proposta FECHADA.
//
// Regras decididas pelo dono (2026-12):
//  - só enviam proposta as contas com uma ficha RECLAMADA (companies.created_by
//    = a conta, nunca a PLATAFORMA) e aprovada, que trabalhe na mesma ÁREA do
//    anúncio, e com o email da conta provado (users.email_proven_at, lido da BD);
//  - as propostas são fechadas: só o dono do anúncio (e a Hivex) vê preços e
//    conteúdo; as outras empresas veem só quantas há (e a sua);
//  - público: o anúncio sem a morada exata, sem os documentos do projeto e sem
//    os contactos do cliente — isso só para quem pode enviar proposta, o dono e
//    a Hivex;
//  - publica-se logo, no máximo 3 anúncios por conta em 24 h, com o email
//    provado; a Hivex pode retirar anúncios.
// Fotos e documentos vivem no Vercel Blob PRIVADO (../blob-privado.js) com o
// prefixo obras/; as fotos públicas passam por /api/obras/fotos/:id (redireção
// para um link assinado), os documentos por /api/obras/ficheiros/:id.
const express = require('express');
const router = express.Router();
const crypto = require('crypto');
const pool = require('../db');
const { requireAuth, optionalAuth, ensureAdminFlag } = require('../middleware/auth');
const { sendBrandedEmail, esc } = require('../email');
const { pushToUser } = require('../push');
const { nomeLegivel } = require('../texto-legivel');
const blob = require('../blob-privado');
const limpa = require('../limpa');
const { adiar } = require('../adiar');
const { AREAS, areasDaEmpresa } = require('../areas');
const { DISTRITOS, normalizar, SQL_NORM, MAPA } = require('../distritos');
const tenders = require('./tenders');
const {
  TIPOS, _confereConteudo, _nomeSeguro, _ext, _nomeVisivel, _dataOk, _dataLonga, _euros, _taxaIva, _ivaTxt, _erro, _resp,
} = tenders._interno;
const _paraLixo = tenders._paraLixo;

const BASE = 'https://www.hivex.pt';
const PLATAFORMA = 7;   // created_by das fichas importadas, ainda não reclamadas
const MB = 1024 * 1024;
const LIMITES = {
  fotos: 10, docs: 10, ficheirosProposta: 5,
  bytesFoto: 10 * MB, bytesDoc: 25 * MB,
  porDia: 3,                       // anúncios publicados por conta em 24 h
  dias: [7, 14, 30, 60],           // tempo online ao publicar
  prolongar: [7, 14, 30],
  vidaMaxDias: 90,                 // desde a publicação, com prolongamentos
  porPagina: 24,
  avisoRaioKm: 100, avisoEmpresas: 40, avisosPorConta: 3,
};
const RETENCAO = { anexosDias: 90, anuncioDias: 365 };
const FOTOS = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };
const INICIO = ['urgente', '1mes', '3meses', 'flexivel'];
const INICIO_TXT = { urgente: 'o mais depressa possível', '1mes': 'dentro de 1 mês', '3meses': 'dentro de 3 meses', flexivel: 'flexível' };
const UNIDADES = ['dias', 'semanas', 'meses'];

// ── Utilitários ───────────────────────────────────────────────────────────────
// Marcas HTML saem inteiras (o limpa.texto só tira os < e >)
const _semMarcas = (v) => (v == null ? '' : String(v)).replace(/<\/?[a-z][^<>]*>/gi, '');
const _linha = (v, max) => String(limpa.texto(_semMarcas(v), max * 2) || '').replace(/\s+/g, ' ').trim().slice(0, max);
const _bloco = (v, max) => String(limpa.texto(_semMarcas(v), max) || '');
const _int = (v) => (/^\d{1,15}$/.test(String(v)) ? String(v) : null);
const _uid = (req) => (req.user ? String(req.user.id) : null);
const _link = (id) => `${BASE}/marketplace?p=${id}`;
const _url = (id) => `/marketplace?p=${id}`;

// Concelho (qualquer grafia conhecida) → [nome oficial, distrito]
const _CONCELHOS = new Map();
MAPA[0].forEach((k, i) => { if (!_CONCELHOS.has(k)) _CONCELHOS.set(k, [MAPA[1][i], MAPA[2][i]]); });
const _concelho = (v) => _CONCELHOS.get(normalizar(v)) || null;
const _DISTRITOS = new Map(Object.keys(DISTRITOS).map(d => [normalizar(d), d]));
// Todas as chaves (oficial + outras grafias) de um concelho, para o SQL
const _chavesConcelho = (nome) => MAPA[0].filter((k, i) => MAPA[1][i] === nome);

function _estado(p) {
  if (p.status === 'removed') return 'removed';
  if (p.status === 'awarded') return 'awarded';
  if (p.status === 'closed') return 'closed';
  return new Date(p.expires_at).getTime() > Date.now() ? 'open' : 'expired';
}

function _excerto(s, n) {
  const t = String(s || '').replace(/\s+/g, ' ').trim();
  if (t.length <= n) return t;
  const corte = t.slice(0, n);
  const i = corte.lastIndexOf(' ');
  return (i > n * 0.6 ? corte.slice(0, i) : corte).replace(/[\s.,;:!?-]+$/, '') + '…';
}

const _fotoUrl = (id) => `/api/obras/fotos/${id}`;
const _ficheiroUrl = (id) => `/api/obras/ficheiros/${id}`;
const _ficheiroPub = (f) => ({
  id: Number(f.id), kind: f.kind, filename: f.filename, name: f.filename, size: Number(f.size_bytes), mime: f.mime,
  status: f.status, url: f.kind === 'photo' && f.proposal_id == null ? _fotoUrl(f.id) : _ficheiroUrl(f.id),
});

// Colunas públicas de um anúncio (a lista, o detalhe, os "meus")
const SQL_CARTAO = `
  p.id, p.owner_user_id, p.title, p.description, p.area, p.activities, p.concelho, p.distrito, p.country,
  p.lat_pub, p.lng_pub, p.budget, p.start_wish, p.days, p.expires_at, p.published_at, p.status, p.closed_at,
  (SELECT COUNT(*) FROM obra_proposals x WHERE x.post_id = p.id AND x.status <> 'withdrawn')::int AS n_propostas,
  (SELECT COUNT(*) FROM obra_files f WHERE f.post_id = p.id AND f.proposal_id IS NULL AND f.kind = 'photo' AND f.status = 'ready')::int AS n_fotos,
  (SELECT f.id FROM obra_files f WHERE f.post_id = p.id AND f.proposal_id IS NULL AND f.kind = 'photo' AND f.status = 'ready'
    ORDER BY f.id LIMIT 1) AS foto_id`;

function _cartao(r) {
  const o = {
    id: Number(r.id), title: r.title, descExcerpt: _excerto(r.description, 220), area: r.area,
    activities: r.activities || [], concelho: r.concelho, distrito: r.distrito || null,
    lat_pub: r.lat_pub != null ? Number(r.lat_pub) : null, lng_pub: r.lng_pub != null ? Number(r.lng_pub) : null,
    budget: r.budget || null, start_wish: r.start_wish || null, expires_at: r.expires_at, published_at: r.published_at,
    estado: _estado(r), propostas: Number(r.n_propostas || 0),
    foto: r.foto_id != null ? _fotoUrl(r.foto_id) : null, fotos: Number(r.n_fotos || 0),
  };
  if (r.km != null) o.km = Math.round(Number(r.km));
  return o;
}

// Anúncio do utilizador (ou qualquer um, para administradores)
async function _meuAnuncio(req, id) {
  if (!_int(id)) return null;
  const { rows } = await pool.query(`SELECT * FROM obra_posts WHERE id = $1`, [id]);
  const p = rows[0];
  if (!p) return null;
  if (String(p.owner_user_id) === _uid(req)) return p;
  await ensureAdminFlag(req);
  return req.user.is_admin ? p : null;
}
// Só o autor: editar, prolongar, fechar, juntar ficheiros e decidir propostas
// (a Hivex vê e pode retirar o anúncio, mas não age em nome do cliente)
async function _anuncioDoAutor(req, id) {
  if (!_int(id)) return null;
  const { rows } = await pool.query(`SELECT * FROM obra_posts WHERE id = $1 AND owner_user_id = $2`, [id, req.user.id]);
  return rows[0] || null;
}

async function _eAdmin(req) {
  if (!req.user) return false;
  await ensureAdminFlag(req);
  return !!req.user.is_admin;
}

// Fichas reclamadas e aprovadas da conta (podem responder a anúncios)
async function _empresasDe(userId) {
  const { rows } = await pool.query(
    `SELECT c.id, c.name, c.country, c.sector, c.sectors, c.city, c.lat, c.lng
       FROM companies c
      WHERE c.created_by = $1 AND c.created_by <> ${PLATAFORMA} AND c.status = 'approved'
      ORDER BY c.name, c.id`, [userId]);
  return rows;
}
async function _emailProvado(userId) {
  const { rows } = await pool.query(`SELECT email_proven_at FROM users WHERE id = $1`, [userId]);
  return !!(rows[0] && rows[0].email_proven_at);
}

// Quem pode ver os dados privados deste anúncio (acesso) e enviar proposta (pode).
// motivo: 'login' | 'dono' | 'sem_ficha' | 'area' | 'email' | 'fechado' | null
async function _elegibilidade(req, p) {
  const nada = (motivo) => ({ pode: false, acesso: false, motivo, empresas: [], todas: [] });
  if (!req.user) return nada('login');
  if (String(p.owner_user_id) === _uid(req)) return nada('dono');
  const [todas, provado] = await Promise.all([_empresasDe(req.user.id), _emailProvado(req.user.id)]);
  const r = nada(null);
  r.todas = todas;
  if (!todas.length) return { ...r, motivo: 'sem_ficha' };
  const eleg = todas.filter(c => areasDaEmpresa(c).includes(p.area));
  if (!eleg.length) return { ...r, motivo: 'area' };
  if (!provado) return { ...r, motivo: 'email' };
  const empresas = eleg.map(c => ({ id: Number(c.id), name: nomeLegivel(c.name, c.country) }));
  // Depois de fechado (prazo, escolha, fecho pelo cliente) os dados privados só
  // ficam à vista de quem chegou a enviar proposta — não de quem muda as áreas
  // da ficha e percorre os anúncios antigos.
  if (_estado(p) !== 'open') {
    let enviou = false;
    if (p.id != null) {
      const { rows } = await pool.query(
        `SELECT 1 FROM obra_proposals WHERE post_id = $1 AND status <> 'withdrawn'
            AND (company_id = ANY($2::bigint[]) OR user_id = $3) LIMIT 1`,
        [p.id, empresas.map(c => String(c.id)), req.user.id]);
      enviou = !!rows[0];
    }
    return { ...r, acesso: enviou, motivo: 'fechado', empresas };
  }
  return { ...r, pode: true, acesso: true, motivo: null, empresas };
}

async function _registarVistas(postId, empresaIds, userId) {
  if (!empresaIds.length) return;
  try {
    await pool.query(
      `INSERT INTO obra_views (post_id, company_id, user_id)
       SELECT $1, unnest($2::bigint[]), $3 ON CONFLICT DO NOTHING`, [postId, empresaIds, userId]);
  } catch (e) { console.error('[obras] vista não registada:', e.message); }
}

function _proposta(pr, ficheiros) {
  return {
    id: Number(pr.id), post_id: Number(pr.post_id), company_id: pr.company_id != null ? Number(pr.company_id) : null,
    company_name: pr.company_name, price_cents: Number(pr.price_cents), price: Number(pr.price_cents) / 100,
    vat: pr.vat, vat_rate: pr.vat_rate != null ? Number(pr.vat_rate) : null, included: pr.included, duration_value: Number(pr.duration_value), duration_unit: pr.duration_unit,
    start_date: pr.start_date ? String(pr.start_date instanceof Date ? pr.start_date.toISOString() : pr.start_date).slice(0, 10) : null,
    validity_days: pr.validity_days != null ? Number(pr.validity_days) : null, notes: pr.notes || null,
    status: pr.status, submitted_at: pr.submitted_at, updated_at: pr.updated_at, decided_at: pr.decided_at || null,
    files: (ficheiros || []).filter(f => String(f.proposal_id) === String(pr.id)).map(_ficheiroPub),
  };
}

async function _ficheirosDasPropostas(ids) {
  if (!ids.length) return [];
  const { rows } = await pool.query(
    `SELECT * FROM obra_files WHERE proposal_id = ANY($1::bigint[]) AND status <> 'deleted' ORDER BY id`, [ids]);
  return rows;
}

// Detalhe de um anúncio, conforme quem pede. Público: o cartão, a descrição e
// as fotos. Privado (dono, Hivex, empresas que podem responder): morada,
// contactos do cliente e documentos. Propostas: o dono e a Hivex veem todas;
// cada empresa vê só as suas.
async function _detalhe(req, id) {
  const { rows } = await pool.query(`SELECT ${SQL_CARTAO}, p.address, p.owner_name, p.owner_email, p.owner_phone,
       p.removed_reason, p.removed_at, p.awarded_proposal_id
       FROM obra_posts p WHERE p.id = $1`, [id]);
  const p = rows[0];
  if (!p) return null;
  const dono = !!req.user && String(p.owner_user_id) === _uid(req);
  const admin = await _eAdmin(req);
  if (p.status === 'removed' && !dono && !admin) return null;
  const { rows: fs } = await pool.query(
    `SELECT * FROM obra_files WHERE post_id = $1 AND proposal_id IS NULL AND status <> 'deleted' ORDER BY id`, [p.id]);
  const out = {
    ..._cartao(p),
    description: p.description,
    days: Number(p.days),
    nPropostas: Number(p.n_propostas || 0),   // para o dono e a Hivex, 'propostas' passa a ser a lista completa
    fotos: fs.filter(f => f.kind === 'photo' && f.status === 'ready').map(f => ({ id: Number(f.id), url: _fotoUrl(f.id) })),
    podeLicitar: false,
  };
  const el = await _elegibilidade(req, p);
  if (req.user) {
    out.elegibilidade = { pode: el.pode, motivo: el.motivo, empresas: el.empresas };
    out.podeLicitar = el.pode;
  }
  if (dono || admin || el.acesso) {
    out.privado = {
      address: p.address || null, owner_name: p.owner_name, owner_email: p.owner_email, owner_phone: p.owner_phone || null,
      docs: fs.filter(f => f.kind === 'doc' && f.status === 'ready').map(f => ({ id: Number(f.id), filename: f.filename, size: Number(f.size_bytes), url: _ficheiroUrl(f.id) })),
    };
  }
  // As propostas das empresas da conta (as suas, mesmo que já não possa responder)
  if (req.user && !dono) {
    const ids = el.todas.map(c => String(c.id));
    const { rows: minhas } = await pool.query(
      `SELECT * FROM obra_proposals WHERE post_id = $1 AND (company_id = ANY($2::bigint[]) OR user_id = $3) ORDER BY id`,
      [p.id, ids, req.user.id]);
    const fps = await _ficheirosDasPropostas(minhas.map(x => x.id));
    out.minhasPropostas = minhas.map(x => _proposta(x, fps));
    out.minhaProposta = out.minhasPropostas[0] || null;
    if (el.acesso && !admin) await _registarVistas(p.id, el.empresas.map(c => c.id), req.user.id);
  }
  if (dono || admin) {
    out.souDono = dono;
    out.admin = admin;
    const { rows: ps } = await pool.query(
      `SELECT * FROM obra_proposals WHERE post_id = $1
        ORDER BY (status = 'withdrawn'), price_cents ASC, id`, [p.id]);
    const fps = await _ficheirosDasPropostas(ps.map(x => x.id));
    out.propostas = ps.map(x => _proposta(x, fps.filter(f => f.status === 'ready')));
    const { rows: v } = await pool.query(`SELECT COUNT(*)::int AS n FROM obra_views WHERE post_id = $1`, [p.id]);
    out.vistas = v[0].n;
    out.ficheiros = fs.map(_ficheiroPub);   // inclui os envios por confirmar
    out.awarded_proposal_id = p.awarded_proposal_id != null ? Number(p.awarded_proposal_id) : null;
    if (p.status === 'removed') { out.removed_reason = p.removed_reason || null; out.removed_at = p.removed_at; }
  }
  return out;
}

// ── Configuração pública ──────────────────────────────────────────────────────
router.get('/obras/config', (req, res) => {
  res.set('Cache-Control', 'public, max-age=0, s-maxage=300');
  res.json({
    anexos: blob.configurado(),
    limites: {
      fotos: LIMITES.fotos, docs: LIMITES.docs, mbFoto: LIMITES.bytesFoto / MB, mbDoc: LIMITES.bytesDoc / MB,
      porDia: LIMITES.porDia, dias: LIMITES.dias, prolongar: LIMITES.prolongar, vidaMaxDias: LIMITES.vidaMaxDias,
      ficheirosProposta: LIMITES.ficheirosProposta,
    },
    extensoes: Object.keys(TIPOS),
    extensoesFotos: Object.keys(FOTOS),
  });
});

// ── Lista pública ─────────────────────────────────────────────────────────────
router.get('/obras', async (req, res, next) => {
  try {
    const q = req.query || {};
    const where = [`p.status <> 'removed'`];
    const params = [];
    const par = (v) => { params.push(v); return '$' + params.length; };
    if (q.estado === 'todos') {
      where.push(`((p.status = 'open' AND p.expires_at > NOW())
                   OR COALESCE(p.closed_at, p.expires_at) > NOW() - INTERVAL '30 days')`);
    } else {
      where.push(`p.status = 'open' AND p.expires_at > NOW()`);
    }
    // uma área ou várias separadas por vírgulas (as áreas das empresas da conta)
    const areas = [...new Set(String(q.area || '').split(',').map(x => x.trim()).filter(Boolean))];
    if (areas.length) {
      if (areas.length > 8 || areas.some(a => !AREAS[a])) return res.status(400).json({ error: 'Área desconhecida.' });
      where.push(areas.length === 1 ? `p.area = ${par(areas[0])}` : `p.area = ANY(${par(areas)}::text[])`);
    }
    const atividade = String(q.activity || '');
    if (atividade) {
      if (!/^[a-z_]{2,40}$/.test(atividade)) return res.status(400).json({ error: 'Atividade desconhecida.' });
      where.push(`${par(atividade)} = ANY(p.activities)`);
    }
    if (q.distrito) {
      const d = _DISTRITOS.get(normalizar(q.distrito));
      if (!d) return res.status(400).json({ error: 'Distrito desconhecido.' });
      where.push(`p.distrito = ${par(d)}`);
    }
    const texto = _linha(q.q, 80);
    if (texto.length >= 2) {
      const like = '%' + texto.replace(/[\\%_]/g, '\\$&') + '%';
      const k = par(like);
      where.push(`(p.title ILIKE ${k} OR p.description ILIKE ${k} OR p.concelho ILIKE ${k})`);
    }
    const lat = Number(q.lat), lng = Number(q.lng);
    const temPonto = q.lat != null && q.lng != null && q.lat !== '' && q.lng !== '' &&
      Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;
    const nFiltros = params.length;   // a contagem não leva o ponto
    let kmSql = '';
    if (temPonto) {
      const a = par(lat), b = par(lng);
      kmSql = `, (2 * 6371 * asin(sqrt(
                  power(sin(radians(p.lat_pub - ${a}) / 2), 2) +
                  cos(radians(${a})) * cos(radians(p.lat_pub)) * power(sin(radians(p.lng_pub - ${b}) / 2), 2)))) AS km`;
    }
    let ordem = 'p.published_at DESC, p.id DESC';
    if (q.sort === 'prazo') ordem = `(p.status = 'open' AND p.expires_at > NOW()) DESC, p.expires_at ASC, p.id DESC`;
    else if (q.sort === 'perto' && temPonto) ordem = 'km ASC NULLS LAST, p.id DESC';
    const pagina = Math.max(1, Math.min(200, parseInt(q.page, 10) || 1));
    const w = where.join(' AND ');
    const [{ rows }, { rows: tot }] = await Promise.all([
      pool.query(`SELECT * FROM (SELECT ${SQL_CARTAO}${kmSql} FROM obra_posts p WHERE ${w}) x
                   ORDER BY ${ordem.replace(/p\./g, 'x.')} LIMIT ${LIMITES.porPagina} OFFSET ${(pagina - 1) * LIMITES.porPagina}`, params),
      pool.query(`SELECT COUNT(*)::int AS n FROM obra_posts p WHERE ${w}`, params.slice(0, nFiltros)),
    ]);
    res.set('Cache-Control', 'public, max-age=0, s-maxage=30');
    res.json({ total: tot[0].n, page: pagina, porPagina: LIMITES.porPagina, posts: rows.map(_cartao) });
  } catch (e) { _resp(res, next, e); }
});

// ── Conta: o que posso fazer no Marketplace ───────────────────────────────────
router.get('/obras/me', requireAuth, async (req, res, next) => {
  try {
    const [todas, provado] = await Promise.all([_empresasDe(req.user.id), _emailProvado(req.user.id)]);
    const empresas = todas.map(c => ({
      id: Number(c.id), name: nomeLegivel(c.name, c.country), sector: c.sector || null, sectors: c.sectors || [],
      areas: areasDaEmpresa(c), city: c.city || null,
      lat: c.lat != null ? Number(c.lat) : null, lng: c.lng != null ? Number(c.lng) : null,
    }));
    res.set('Cache-Control', 'private, no-store');
    res.json({ email_proven: provado, empresas, podeLicitar: provado && empresas.some(c => c.areas.length > 0) });
  } catch (e) { _resp(res, next, e); }
});

// ── Os meus anúncios ──────────────────────────────────────────────────────────
router.get('/obras/mine', requireAuth, async (req, res, next) => {
  try {
    const { rows } = await pool.query(
      `SELECT ${SQL_CARTAO}, p.removed_reason, p.awarded_proposal_id,
              (SELECT COUNT(*) FROM obra_proposals x WHERE x.post_id = p.id AND x.status = 'submitted')::int AS n_novas,
              (SELECT COUNT(*) FROM obra_views v WHERE v.post_id = p.id)::int AS n_vistas
         FROM obra_posts p WHERE p.owner_user_id = $1
        ORDER BY p.published_at DESC, p.id DESC LIMIT 100`, [req.user.id]);
    res.set('Cache-Control', 'private, no-store');
    res.json({
      posts: rows.map(r => ({
        ..._cartao(r), novas: r.n_novas, vistas: r.n_vistas,
        removed_reason: r.status === 'removed' ? (r.removed_reason || null) : undefined,
      })),
    });
  } catch (e) { _resp(res, next, e); }
});

// ── As minhas propostas (empresas) ────────────────────────────────────────────
router.get('/obras/propostas/minhas', requireAuth, async (req, res, next) => {
  try {
    const { rows } = await pool.query(
      `SELECT pr.id AS pr_id, pr.post_id AS pr_post_id, pr.company_id AS pr_company_id, pr.company_name AS pr_company_name,
              pr.price_cents AS pr_price_cents, pr.vat AS pr_vat, pr.vat_rate AS pr_vat_rate, pr.included AS pr_included,
              pr.duration_value AS pr_duration_value, pr.duration_unit AS pr_duration_unit, pr.start_date AS pr_start_date,
              pr.validity_days AS pr_validity_days, pr.notes AS pr_notes, pr.status AS pr_status,
              pr.submitted_at AS pr_submitted_at, pr.updated_at AS pr_updated_at, pr.decided_at AS pr_decided_at,
              ${SQL_CARTAO}
         FROM obra_proposals pr
         JOIN obra_posts p ON p.id = pr.post_id
         LEFT JOIN companies c ON c.id = pr.company_id
        WHERE (c.created_by = $1 OR (pr.company_id IS NULL AND pr.user_id = $1))
          AND p.status <> 'removed'
        ORDER BY pr.updated_at DESC LIMIT 200`, [req.user.id]);
    res.set('Cache-Control', 'private, no-store');
    res.json({
      propostas: rows.map(r => {
        const pr = {};
        for (const k of Object.keys(r)) if (k.startsWith('pr_')) pr[k.slice(3)] = r[k];
        return { ..._proposta(pr, []), post: _cartao(r) };
      }),
    });
  } catch (e) { _resp(res, next, e); }
});

// ── Administração ─────────────────────────────────────────────────────────────
router.get('/obras/admin', requireAuth, async (req, res, next) => {
  try {
    if (!(await _eAdmin(req))) throw _erro(403, 'Acesso restrito a administradores');
    const estado = String(req.query.estado || 'todos');
    const filtros = {
      abertos: `p.status = 'open' AND p.expires_at > NOW()`,
      fechados: `p.status IN ('closed','awarded') OR (p.status = 'open' AND p.expires_at <= NOW())`,
      removidos: `p.status = 'removed'`,
      todos: 'TRUE',
    };
    if (!filtros[estado]) throw _erro(400, 'Estado inválido.');
    const { rows } = await pool.query(
      `SELECT ${SQL_CARTAO}, p.owner_email, p.owner_name, p.removed_reason, p.removed_at,
              (SELECT COUNT(*) FROM obra_views v WHERE v.post_id = p.id)::int AS n_vistas
         FROM obra_posts p WHERE ${filtros[estado]}
        ORDER BY p.published_at DESC, p.id DESC LIMIT 300`);
    res.set('Cache-Control', 'private, no-store');
    res.json({
      posts: rows.map(r => ({
        ..._cartao(r), owner_user_id: Number(r.owner_user_id), owner_email: r.owner_email, owner_name: r.owner_name,
        vistas: r.n_vistas, removed_reason: r.removed_reason || null, removed_at: r.removed_at || null,
      })),
    });
  } catch (e) { _resp(res, next, e); }
});

router.post('/obras/:id(\\d{1,15})/remove', requireAuth, async (req, res, next) => {
  try {
    if (!(await _eAdmin(req))) throw _erro(403, 'Acesso restrito a administradores');
    const motivo = _bloco(req.body && req.body.reason, 300);
    if (motivo.length < 3) throw _erro(400, 'Indique o motivo (pelo menos 3 caracteres).');
    const { rows } = await pool.query(
      `UPDATE obra_posts SET status = 'removed', removed_at = NOW(), removed_reason = $2, updated_at = NOW()
        WHERE id = $1 AND status <> 'removed' RETURNING *`, [req.params.id, motivo]);
    const p = rows[0];
    if (!p) {
      const { rows: ex } = await pool.query(`SELECT 1 FROM obra_posts WHERE id = $1`, [req.params.id]);
      throw ex[0] ? _erro(409, 'O anúncio já foi retirado.') : _erro(404, 'Anúncio não encontrado');
    }
    // Fotos e documentos (também os das propostas) vão já para o lixo do Blob
    const { rows: fs } = await pool.query(`SELECT pathname FROM obra_files WHERE post_id = $1 AND status <> 'deleted'`, [p.id]);
    await _paraLixo(fs.map(f => f.pathname));
    await pool.query(`UPDATE obra_files SET status = 'deleted' WHERE post_id = $1`, [p.id]);
    adiar(() => sendBrandedEmail({
      to: p.owner_email,
      subject: `[Hivex] O seu anúncio foi retirado: ${_linha(p.title, 100)}`,
      title: 'Hivex — Anúncio retirado',
      bodyHtml: `
        <p style="margin-top:0">Olá ${esc(p.owner_name)},</p>
        <p>O seu anúncio <strong>${esc(p.title)}</strong> foi retirado do Marketplace da Hivex.</p>
        <div style="background:#f9fafb;border:1px solid #e5e7eb;border-radius:8px;padding:12px 16px;margin:14px 0"><p style="margin:0;white-space:pre-wrap"><strong>Motivo:</strong> ${esc(motivo)}</p></div>
        <p style="color:#6b7280;font-size:13px;margin-bottom:0">Se achar que foi um engano, responda a este email.</p>`,
    }), `obras ${p.id}: retirado`);
    res.json({ ok: true, id: Number(p.id), estado: 'removed' });
  } catch (e) { _resp(res, next, e); }
});

// ── Fotos públicas: redireção para um link assinado (1 h) ─────────────────────
router.get('/obras/fotos/:fileId(\\d{1,15})', async (req, res, next) => {
  try {
    const { rows } = await pool.query(
      `SELECT f.pathname FROM obra_files f JOIN obra_posts p ON p.id = f.post_id
        WHERE f.id = $1 AND f.kind = 'photo' AND f.status = 'ready' AND f.proposal_id IS NULL
          AND p.status <> 'removed' AND p.purged_at IS NULL`, [req.params.fileId]);
    if (!rows[0]) {
      res.set('Cache-Control', 'public, max-age=60');
      return res.status(404).type('text/plain').send('Foto indisponível');
    }
    const url = await blob.urlDeDownload(rows[0].pathname, { descarregar: false, validadeMs: 60 * 60 * 1000 });
    res.set('Cache-Control', 'public, max-age=1800');
    res.redirect(302, url);
  } catch (e) { _resp(res, next, e); }
});

// ── Documentos: dono, Hivex, empresas que podem responder; anexos de propostas
//    só o dono, a Hivex e a empresa que os enviou ────────────────────────────
router.get('/obras/ficheiros/:fileId(\\d{1,15})', optionalAuth, async (req, res, next) => {
  try {
    const naoHa = () => res.status(404).set('Cache-Control', 'private, no-store').type('html').send(
      '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
      '<div style="font-family:Arial,sans-serif;max-width:520px;margin:60px auto;padding:0 20px;color:#374151;line-height:1.6">' +
      '<h2>Ficheiro indisponível</h2><p>O ficheiro não existe, já foi apagado ou não tem acesso a ele. Os documentos de um anúncio só se abrem com a conta do cliente ou de uma empresa que pode enviar proposta.</p>' +
      '<p><a href="https://www.hivex.pt/marketplace" style="color:#2563eb">Voltar ao Marketplace</a></p></div>');
    const { rows } = await pool.query(
      `SELECT f.*, p.owner_user_id, p.area, p.status AS p_status, p.expires_at
         FROM obra_files f JOIN obra_posts p ON p.id = f.post_id
        WHERE f.id = $1 AND f.status = 'ready'`, [req.params.fileId]);
    const f = rows[0];
    if (!f || !req.user) return naoHa();
    const post = { id: f.post_id, owner_user_id: f.owner_user_id, area: f.area, status: f.p_status, expires_at: f.expires_at };
    let ok = String(f.owner_user_id) === _uid(req);
    let vistas = [];
    if (!ok && f.proposal_id != null) {
      const { rows: pr } = await pool.query(
        `SELECT pr.user_id, pr.company_id, c.created_by FROM obra_proposals pr LEFT JOIN companies c ON c.id = pr.company_id
          WHERE pr.id = $1`, [f.proposal_id]);
      const x = pr[0];
      ok = !!x && (x.created_by != null ? String(x.created_by) === _uid(req) && Number(x.created_by) !== PLATAFORMA
        : String(x.user_id) === _uid(req));
    } else if (!ok && post.status !== 'removed') {
      const el = await _elegibilidade(req, post);
      ok = el.acesso;
      vistas = el.empresas.map(c => c.id);
    }
    if (!ok) ok = await _eAdmin(req);
    if (!ok) return naoHa();
    if (vistas.length) await _registarVistas(f.post_id, vistas, req.user.id);
    const url = await blob.urlDeDownload(f.pathname, { descarregar: !/^(application\/pdf|image\/(jpeg|png|webp))$/.test(f.mime) });
    res.set('Cache-Control', 'private, no-store');
    res.redirect(302, url);
  } catch (e) { _resp(res, next, e); }
});

// ── Detalhe ───────────────────────────────────────────────────────────────────
router.get('/obras/:id(\\d{1,15})', optionalAuth, async (req, res, next) => {
  try {
    const d = await _detalhe(req, req.params.id);
    res.set('Cache-Control', 'private, no-store');
    if (!d) return res.status(404).json({ error: 'Anúncio não encontrado' });
    res.json(d);
  } catch (e) { _resp(res, next, e); }
});

// ── Publicar ──────────────────────────────────────────────────────────────────
function _telefone(v) {
  const t = _linha(v, 40);
  if (!t) return null;
  if (!/^[0-9+() .\/-]{6,40}$/.test(t) || (t.match(/\d/g) || []).length < 6) throw _erro(400, 'O telefone não parece válido.');
  return t;
}
function _orcamento(v) { return _linha(v, 60) || null; }

// Ponto da obra: o que o browser mandou, se cair em Portugal; senão a mediana
// das fichas aprovadas desse concelho.
const _emPortugal = (lat, lng) => (lat >= 36.8 && lat <= 42.2 && lng >= -9.6 && lng <= -6.1)   // continente
  || (lat >= 32.3 && lat <= 33.2 && lng >= -17.4 && lng <= -16.2)                               // Madeira
  || (lat >= 36.8 && lat <= 39.8 && lng >= -31.4 && lng <= -24.9);                              // Açores
async function _ponto(b, concelho) {
  const lat = Number(b.lat), lng = Number(b.lng);
  if (b.lat != null && b.lng != null && b.lat !== '' && b.lng !== '' && Number.isFinite(lat) && Number.isFinite(lng) && _emPortugal(lat, lng)) {
    return [lat, lng];
  }
  const { rows } = await pool.query(
    `SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY lat) AS lat,
            percentile_cont(0.5) WITHIN GROUP (ORDER BY lng) AS lng, COUNT(*)::int AS n
       FROM companies
      WHERE status = 'approved' AND lat IS NOT NULL AND lng IS NOT NULL AND lower(coalesce(country, 'pt')) = 'pt'
        AND ${SQL_NORM('city')} = ANY($1::text[])`, [_chavesConcelho(concelho)]);
  if (!rows[0] || !rows[0].n || rows[0].lat == null) return null;
  return [Number(rows[0].lat), Number(rows[0].lng)];
}

router.post('/obras', requireAuth, async (req, res, next) => {
  try {
    const { rows: us } = await pool.query(
      `SELECT id, name, email, phone, is_admin, email_proven_at FROM users WHERE id = $1`, [req.user.id]);
    const u = us[0];
    if (!u) throw _erro(401, 'Sessão inválida. Entre de novo.');
    if (!u.email_proven_at) throw _erro(403, 'Confirme o seu email para publicar.', { code: 'EMAIL_NOT_PROVEN' });
    const b = req.body || {};
    const titulo = _linha(b.title, 140);
    if (titulo.length < 5) throw _erro(400, 'Dê um título ao trabalho (pelo menos 5 caracteres).', { campo: 'title' });
    const descricao = _bloco(b.description, 8000);
    if (descricao.length < 30) throw _erro(400, 'Descreva o trabalho com mais detalhe (pelo menos 30 caracteres).', { campo: 'description' });
    const area = String(b.area || '');
    if (!AREAS[area]) throw _erro(400, 'Escolha a área do trabalho.', { campo: 'area' });
    const atividades = [...new Set((Array.isArray(b.activities) ? b.activities : []).map(String))];
    if (!atividades.length) throw _erro(400, 'Escolha pelo menos uma atividade.', { campo: 'activities' });
    if (atividades.length > 8) throw _erro(400, 'Escolha no máximo 8 atividades.', { campo: 'activities' });
    if (atividades.some(a => !AREAS[area].includes(a))) throw _erro(400, 'Há atividades que não são desta área.', { campo: 'activities' });
    const cc = _concelho(b.concelho);
    if (!cc) throw _erro(400, 'Escolha o concelho da obra (em Portugal).', { campo: 'concelho' });
    const [concelho, distrito] = cc;
    const inicio = String(b.start_wish || '');
    if (!INICIO.includes(inicio)) throw _erro(400, 'Escolha quando quer começar.', { campo: 'start_wish' });
    const dias = Number(b.days);
    if (!LIMITES.dias.includes(dias)) throw _erro(400, 'Escolha quanto tempo o anúncio fica online.', { campo: 'days' });
    const morada = _linha(b.address, 200) || null;
    // só o telefone escrito no anúncio: o da conta nunca é partilhado sem o cliente o pôr aqui
    const telefone = _telefone(b.phone);
    const orcamento = _orcamento(b.budget);
    const ponto = await _ponto(b, concelho);
    if (!ponto) throw _erro(422, 'Não conseguimos localizar este concelho. Escolha outro próximo.', { code: 'LOCAL_DESCONHECIDO' });
    const [lat, lng] = ponto;
    const admin = !!u.is_admin;

    // Transação: o bloqueio por conta serializa publicações em paralelo (teto diário).
    let id;
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(`SELECT pg_advisory_xact_lock(hashtext('obras'), $1::int)`, [Number(u.id) % 2147483647]);
      if (!admin) {
        const { rows: dia } = await client.query(
          `SELECT COUNT(*)::int AS n FROM obra_posts WHERE owner_user_id = $1 AND published_at > NOW() - INTERVAL '24 hours'`, [u.id]);
        if (dia[0].n >= LIMITES.porDia) {
          throw _erro(429, `Pode publicar no máximo ${LIMITES.porDia} anúncios por dia. Tente de novo amanhã.`, { code: 'LIMITE_DIARIO' });
        }
      }
      const { rows } = await client.query(
        `INSERT INTO obra_posts (owner_user_id, owner_name, owner_email, owner_phone, title, description, area, activities,
                                 concelho, distrito, country, address, lat, lng, lat_pub, lng_pub, budget, start_wish, days,
                                 expires_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8::text[], $9, $10, 'pt', $11, $12, $13, $14, $15, $16, $17, $18,
                 NOW() + make_interval(days => $18::int))
         RETURNING id`,
        [u.id, limpa.nomePessoa(u.name) || 'Cliente', String(u.email).toLowerCase(), telefone, titulo, descricao, area,
          atividades, concelho, distrito, morada, lat, lng, Math.round(lat * 100) / 100, Math.round(lng * 100) / 100,
          orcamento, inicio, dias]);
      id = rows[0].id;
      await client.query('COMMIT');
    } catch (e) {
      try { await client.query('ROLLBACK'); } catch (_) {}
      throw e;
    } finally {
      client.release();
    }
    adiar(() => _avisarEmpresas(id), `obras ${id}: avisos às empresas`);
    res.status(201).json({ id: Number(id) });
  } catch (e) { _resp(res, next, e); }
});

// "Novo trabalho na sua área": fichas reclamadas e aprovadas da mesma área, com
// o email da conta provado, até 100 km (as 40 mais próximas). Uma mensagem por
// conta e no máximo 3 por conta em 24 h (obra_notices). Quem está em
// email_optouts só recebe o aviso no telemóvel.
// ── Deixar de receber os avisos de trabalhos novos ───────────────────────────
// Link pessoal sem sessão: o código é um HMAC do id da conta (não expira, não
// dá acesso a mais nada). GET mostra a confirmação (os filtros de email abrem
// links sozinhos); POST regista — botão da página e cancelamento num clique
// (RFC 8058). Referrer-Policy strict-origin: ver optoutConvite em tenders.js.
function _codigoAvisos(uid) {
  return crypto.createHmac('sha256', String(process.env.JWT_SECRET || ''))
    .update('obras-avisos:' + String(uid)).digest('base64url').slice(0, 32);
}
function _linkAvisos(uid) { return `${BASE}/api/obras/avisos/${uid}/${_codigoAvisos(uid)}`; }
async function avisosPagina(req, res) {
  const pagina = (corpo, status = 200) => res.status(status).set({
    'Content-Type': 'text/html; charset=utf-8', 'Referrer-Policy': 'strict-origin', 'Cache-Control': 'no-store',
  }).send(
    `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">` +
    `<div style="font-family:Arial,sans-serif;max-width:520px;margin:60px auto;padding:0 20px;color:#374151;line-height:1.6">${corpo}` +
    `<p><a href="https://www.hivex.pt/marketplace" style="color:#2563eb">Ir para o Marketplace</a></p></div>`);
  const botao = (acao, txt, cor) => `<form method="post"><input type="hidden" name="acao" value="${acao}"><button type="submit" style="background:${cor};color:#fff;border:0;border-radius:8px;padding:12px 22px;font-size:15px;font-weight:700;cursor:pointer">${txt}</button></form>`;
  const uid = String(req.params.uid || '');
  const cod = String(req.params.cod || '');
  const certo = _codigoAvisos(uid);
  const valido = /^\d{1,15}$/.test(uid) && cod.length === certo.length &&
    crypto.timingSafeEqual(Buffer.from(cod), Buffer.from(certo));
  let u = null;
  if (valido) {
    const { rows } = await pool.query(`SELECT id, email, obras_avisos_off FROM users WHERE id = $1`, [uid]);
    u = rows[0] || null;
  }
  if (!u) return pagina(`<h2>Link inválido</h2><p>Este link não é válido. Responda a qualquer email da Hivex e tratamos do pedido.</p>`, 404);
  if (req.method === 'POST') {
    // O cancelamento num clique (RFC 8058) chega sem "acao": conta como desligar
    const ligar = String((req.body && req.body.acao) || '') === 'ligar';
    try {
      await pool.query(`UPDATE users SET obras_avisos_off = ${ligar ? 'NULL' : 'COALESCE(obras_avisos_off, NOW())'} WHERE id = $1`, [u.id]);
    } catch (e) {
      console.error('[obras] avisos on/off falhou:', e.message);
      return pagina('<h2>Erro</h2><p>Não foi possível registar o pedido. Tente de novo.</p>', 500);
    }
    return ligar
      ? pagina(`<h2>Avisos ligados</h2><p>Volta a receber em <strong>${esc(u.email)}</strong> os avisos de trabalhos novos na área da sua empresa.</p>`)
      : pagina(`<h2>Pedido registado</h2><p>Deixa de receber em <strong>${esc(u.email)}</strong> os avisos de trabalhos novos do Marketplace. Continua a poder ver os trabalhos e a enviar propostas em hivex.pt/marketplace.</p>` + botao('ligar', 'Afinal quero receber', '#6b7280'));
  }
  return u.obras_avisos_off
    ? pagina(`<h2>Avisos desligados</h2><p>O endereço <strong>${esc(u.email)}</strong> já não recebe os avisos de trabalhos novos do Marketplace.</p>` + botao('ligar', 'Voltar a receber', '#2563eb'))
    : pagina(`<h2>Deixar de receber avisos</h2><p>Confirme que <strong>${esc(u.email)}</strong> não quer receber os avisos de trabalhos novos do Marketplace (emails e notificações no telemóvel). As respostas às suas propostas continuam a chegar.</p>` + botao('desligar', 'Confirmar', '#2563eb'));
}
router.get('/obras/avisos/:uid/:cod', avisosPagina);
router.post('/obras/avisos/:uid/:cod', express.urlencoded({ extended: false, limit: '2kb' }), avisosPagina);

async function _avisarEmpresas(postId) {
  const { rows: ps } = await pool.query(`SELECT * FROM obra_posts WHERE id = $1`, [postId]);
  const p = ps[0];
  if (!p || _estado(p) !== 'open' || p.lat == null) return 0;
  const lat = Number(p.lat), lng = Number(p.lng);
  const dLat = LIMITES.avisoRaioKm / 111;
  const dLng = LIMITES.avisoRaioKm / (111 * Math.max(0.1, Math.cos(lat * Math.PI / 180)));
  const { rows } = await pool.query(
    `SELECT * FROM (
       SELECT c.id, c.name, c.country, c.created_by AS user_id, u.email AS user_email, u.name AS user_name,
              EXISTS (SELECT 1 FROM email_optouts o WHERE o.email = lower(trim(u.email))) AS recusou,
              (2 * 6371 * asin(sqrt(
                 power(sin(radians(c.lat - $1) / 2), 2) +
                 cos(radians($1)) * cos(radians(c.lat)) * power(sin(radians(c.lng - $2) / 2), 2)))) AS km
         FROM companies c JOIN users u ON u.id = c.created_by
        WHERE c.status = 'approved' AND c.created_by <> ${PLATAFORMA} AND u.email_proven_at IS NOT NULL
          AND u.obras_avisos_off IS NULL
          AND c.created_by <> $3 AND lower(coalesce(c.country, 'pt')) = $4
          AND (c.sector = ANY($5::text[]) OR c.sectors && $5::text[])
          AND c.lat BETWEEN $1 - $6::float8 AND $1 + $6::float8
          AND c.lng BETWEEN $2 - $7::float8 AND $2 + $7::float8
     ) x WHERE km <= $8 ORDER BY km ASC LIMIT $9`,
    [lat, lng, p.owner_user_id, String(p.country || 'pt').toLowerCase(), AREAS[p.area] || [], dLat, dLng,
      LIMITES.avisoRaioKm, LIMITES.avisoEmpresas]);
  const porConta = new Map();
  for (const c of rows) if (!porConta.has(String(c.user_id))) porConta.set(String(c.user_id), c);
  let enviados = 0;
  for (const c of porConta.values()) {
    try {
      const { rows: ok } = await pool.query(
        `INSERT INTO obra_notices (user_id, post_id)
         SELECT $1, $2 WHERE (SELECT COUNT(*) FROM obra_notices
                               WHERE user_id = $1 AND created_at > NOW() - INTERVAL '24 hours') < $3
         ON CONFLICT DO NOTHING RETURNING user_id`, [c.user_id, p.id, LIMITES.avisosPorConta]);
      if (!ok[0]) continue;
      const empresa = nomeLegivel(c.name, c.country);
      pushToUser(c.user_id, 'Novo trabalho na sua área', `${p.title} em ${p.concelho}`, { url: _url(p.id) }).catch(() => {});
      if (!c.recusou) {
        const sair = _linkAvisos(c.user_id);
        await sendBrandedEmail({
          to: c.user_email,
          headers: { 'List-Unsubscribe': `<${sair}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' },
          subject: `Novo trabalho na sua área: ${_linha(p.title, 100)} em ${p.concelho}`,
          title: 'Hivex — Novo trabalho na sua área',
          bodyHtml: `
            <p style="margin-top:0">Olá, equipa da <strong>${esc(empresa)}</strong>,</p>
            <p>Foi publicado no Marketplace da Hivex um trabalho na vossa área, a cerca de ${Math.max(1, Math.round(Number(c.km)))} km:</p>
            <div style="background:#f9fafb;border:1px solid #e5e7eb;border-radius:8px;padding:14px 18px;margin:14px 0">
              <p style="margin:0 0 6px"><strong>${esc(p.title)}</strong></p>
              <p style="margin:0 0 6px;color:#4b5563">${esc(p.concelho)}${p.distrito && p.distrito !== p.concelho ? ' · ' + esc(p.distrito) : ''}${p.budget ? ' · Orçamento indicativo: ' + esc(p.budget) : ''}</p>
              <p style="margin:0;white-space:pre-wrap">${esc(_excerto(p.description, 400))}</p>
            </div>
            <p>Propostas até <strong>${esc(_dataLonga(p.expires_at))}</strong>.</p>
            <p style="text-align:center;margin:24px 0"><a href="${_link(p.id)}" style="display:inline-block;background:#2563eb;color:#fff;padding:13px 30px;border-radius:8px;text-decoration:none;font-weight:700">Ver o trabalho e enviar proposta</a></p>
            <p style="color:#9ca3af;font-size:12px;margin-bottom:0">Recebe este aviso porque gere a ficha da ${esc(empresa)} na Hivex e ela trabalha nesta área. Enviamos no máximo ${LIMITES.avisosPorConta} avisos por dia. <a href="${sair}" style="color:#9ca3af">Não quero receber avisos de trabalhos novos</a>.</p>`,
        });
      }
      enviados++;
    } catch (e) { console.error('[obras] aviso falhou:', p.id, c.user_id, e.message); }
  }
  return enviados;
}

// ── Editar / prolongar / fechar (dono) ────────────────────────────────────────
router.patch('/obras/:id(\\d{1,15})', requireAuth, async (req, res, next) => {
  try {
    const p = await _anuncioDoAutor(req, req.params.id);
    if (!p) throw _erro(404, 'Anúncio não encontrado');
    if (p.status !== 'open') {
      throw _erro(409, p.status === 'awarded' ? 'Já escolheu uma proposta: o anúncio já não pode ser alterado.'
        : p.status === 'removed' ? 'O anúncio foi retirado.' : 'O anúncio está fechado.');
    }
    const b = req.body || {};
    const sets = [];
    const params = [p.id];
    const set = (col, v) => { params.push(v); sets.push(`${col} = $${params.length}`); };
    if ('description' in b) {
      const d = _bloco(b.description, 8000);
      if (d.length < 30) throw _erro(400, 'Descreva o trabalho com mais detalhe (pelo menos 30 caracteres).', { campo: 'description' });
      set('description', d);
    }
    if ('address' in b) set('address', _linha(b.address, 200) || null);
    if ('phone' in b) set('owner_phone', _telefone(b.phone));
    if ('budget' in b) set('budget', _orcamento(b.budget));
    if (b.extendDays != null && b.extendDays !== '') {
      const n = Number(b.extendDays);
      if (!LIMITES.prolongar.includes(n)) throw _erro(400, 'Prolongamento inválido.');
      const { rows: c } = await pool.query(
        `SELECT GREATEST(expires_at, NOW()) + make_interval(days => $2::int) <= published_at + make_interval(days => $3::int) AS cabe
           FROM obra_posts WHERE id = $1`, [p.id, n, LIMITES.vidaMaxDias]);
      if (!c[0] || !c[0].cabe) throw _erro(400, `Um anúncio pode ficar no máximo ${LIMITES.vidaMaxDias} dias online.`, { code: 'VIDA_MAX' });
      params.push(n);
      sets.push(`expires_at = GREATEST(expires_at, NOW()) + make_interval(days => $${params.length}::int)`, 'expiry_notified_at = NULL');
    }
    if (!sets.length) throw _erro(400, 'Nada para alterar.');
    await pool.query(`UPDATE obra_posts SET ${sets.join(', ')}, updated_at = NOW() WHERE id = $1`, params);
    res.set('Cache-Control', 'private, no-store');
    res.json(await _detalhe(req, p.id));
  } catch (e) { _resp(res, next, e); }
});

router.post('/obras/:id(\\d{1,15})/close', requireAuth, async (req, res, next) => {
  try {
    const p = await _anuncioDoAutor(req, req.params.id);
    if (!p) throw _erro(404, 'Anúncio não encontrado');
    if (p.status === 'removed') throw _erro(409, 'O anúncio foi retirado.');
    if (p.status === 'open') {
      await pool.query(`UPDATE obra_posts SET status = 'closed', closed_at = NOW(), updated_at = NOW() WHERE id = $1 AND status = 'open'`, [p.id]);
    }
    res.set('Cache-Control', 'private, no-store');
    res.json(await _detalhe(req, p.id));
  } catch (e) { _resp(res, next, e); }
});

// ── Fotos e documentos do anúncio (dono) ──────────────────────────────────────
// 1) pedir URL de envio → 2) o browser envia direto para o Blob → 3) confirmar.
async function _pedirEnvio({ post, proposalId, kind, nome, tamanho }) {
  if (!blob.configurado()) throw _erro(503, 'Os anexos ainda não estão disponíveis.');
  const ext = _ext(nome);
  let mime, max, maxN;
  if (kind === 'photo') {
    mime = FOTOS[ext];
    if (!mime) throw _erro(400, 'As fotos têm de ser JPG, PNG ou WEBP.');
    max = LIMITES.bytesFoto;
    maxN = LIMITES.fotos;
  } else {
    if (!TIPOS[ext]) throw _erro(400, 'Tipo de ficheiro não aceite. Aceites: PDF, imagens, DWG, DXF, IFC, DOCX, XLSX, ODT, ODS, TXT e CSV.');
    mime = TIPOS[ext][0];
    max = LIMITES.bytesDoc;
    maxN = proposalId ? LIMITES.ficheirosProposta : LIMITES.docs;
  }
  const size = Number(tamanho);
  if (!Number.isFinite(size) || size <= 0) throw _erro(400, 'Ficheiro vazio.');
  if (size > max) throw _erro(400, `O ficheiro passa de ${max / MB} MB.`);
  const { rows: cnt } = await pool.query(
    `SELECT COUNT(*)::int AS n FROM obra_files
      WHERE post_id = $1 AND proposal_id IS NOT DISTINCT FROM $2 AND kind = $3 AND status <> 'deleted'`,
    [post.id, proposalId || null, kind]);
  if (cnt[0].n >= maxN) throw _erro(400, kind === 'photo' ? `Máximo de ${maxN} fotos.` : `Máximo de ${maxN} ficheiros.`);
  const pasta = proposalId ? `p${proposalId}/` : '';
  const pathname = `obras/${post.id}/${pasta}${crypto.randomBytes(8).toString('hex')}/${_nomeSeguro(nome, ext)}`;
  const { rows } = await pool.query(
    `INSERT INTO obra_files (post_id, proposal_id, kind, pathname, filename, mime, size_bytes)
     VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
    [post.id, proposalId || null, kind, pathname, _nomeVisivel(nome), mime, size]);
  let upload;
  try {
    upload = await blob.urlDeEnvio({ pathname, mime, maxBytes: max });
  } catch (e) {
    await pool.query(`DELETE FROM obra_files WHERE id = $1`, [rows[0].id]);
    console.error('[obras] URL de envio falhou:', e.message);
    throw _erro(503, 'Não foi possível preparar o envio. Tente de novo dentro de momentos.');
  }
  return { file: _ficheiroPub(rows[0]), upload };
}

// Metadados com localização: as fotos de telemóvel trazem o GPS no EXIF (ou no
// XMP), o que revelaria a morada que o anúncio esconde. O site volta a codificar
// as fotos (canvas → JPEG, sem metadados); uma foto enviada por outro meio com
// EXIF, ou com XMP que fale de GPS, é recusada. Lê-se a foto inteira (≤ 10 MB) e
// percorrem-se os segmentos/blocos: o EXIF pode vir depois de um perfil ICC grande.
const _XMP_NS = 'http://ns.adobe.com/xap/1.0/';
const _xmpComGps = (buf) => { const a = buf.toString('latin1'); return a.includes('<x:xmpmeta') || a.includes(_XMP_NS) ? /GPS/i.test(a) : false; };
function _temExif(tipo, b) {
  if (!b || !b.length) return false;
  if (tipo === 'jpeg') {
    // cadeia de marcadores: FFD8, depois FFxx + comprimento (2 bytes) até ao SOS (FFDA)
    let i = 2;
    while (i + 4 <= b.length) {
      if (b[i] !== 0xFF) break;                                   // cadeia estragada: recorre-se à procura simples
      const m = b[i + 1];
      if (m === 0xFF) { i++; continue; }                          // bytes de enchimento
      if (m === 0xD8 || m === 0x01 || (m >= 0xD0 && m <= 0xD7)) { i += 2; continue; }
      if (m === 0xDA || m === 0xD9) return false;                 // começa a imagem: já não há metadados
      const len = b.readUInt16BE(i + 2);
      if (len < 2) break;
      const seg = b.subarray(i + 4, Math.min(b.length, i + 2 + len));
      if (m === 0xE1) {
        if (seg.subarray(0, 5).toString('latin1') === 'Exif\0') return true;
        if (_xmpComGps(seg)) return true;
      }
      i += 2 + len;
    }
    const sig = Buffer.from('Exif\0\0', 'latin1');
    for (let k = 2; k + 10 <= b.length; k++) {
      if (b[k] === 0xFF && b[k + 1] === 0xE1 && b.subarray(k + 4, k + 10).equals(sig)) return true;
    }
    return false;
  }
  if (tipo === 'png') {
    // blocos: comprimento (4) + tipo (4) + dados + CRC (4)
    let i = 8;
    while (i + 8 <= b.length) {
      const len = b.readUInt32BE(i);
      const t = b.subarray(i + 4, i + 8).toString('latin1');
      if (t === 'eXIf') return true;
      if ((t === 'iTXt' || t === 'tEXt' || t === 'zTXt') && _xmpComGps(b.subarray(i + 8, Math.min(b.length, i + 8 + len)))) return true;
      if (t === 'IEND') return false;
      i += 12 + len;
    }
    return false;
  }
  if (tipo === 'webp') {
    // RIFF: 'RIFF' + tamanho + 'WEBP', depois blocos FourCC + tamanho (LE) + dados (pares)
    let i = 12;
    while (i + 8 <= b.length) {
      const t = b.subarray(i, i + 4).toString('latin1');
      const len = b.readUInt32LE(i + 4);
      if (t === 'EXIF') return true;
      if (t === 'XMP ' && _xmpComGps(b.subarray(i + 8, Math.min(b.length, i + 8 + len)))) return true;
      i += 8 + len + (len & 1);
    }
    return false;
  }
  return false;
}

async function _confirmarEnvio(f) {
  if (f.status === 'ready') return _ficheiroPub(f);
  // as fotos leem-se inteiras (metadados podem vir depois dos primeiros 4 KB)
  const v = await blob.verificar(f.pathname, f.kind === 'photo' ? { bytes: LIMITES.bytesFoto } : undefined);
  if (!v) throw _erro(409, 'O envio ainda não terminou. Tente de novo.');
  const ext = _ext(f.pathname);
  const tipo = TIPOS[ext];
  const max = f.kind === 'photo' ? LIMITES.bytesFoto : LIMITES.bytesDoc;
  const recusa = async (msg, code) => {
    await _paraLixo([f.pathname]);
    await pool.query(`DELETE FROM obra_files WHERE id = $1`, [f.id]);
    throw _erro(400, msg, code ? { code } : undefined);
  };
  if (v.size <= 0 || v.size > max) await recusa('O ficheiro está vazio ou é demasiado grande.');
  if (!tipo || !_confereConteudo(tipo[1], v.amostra)) {
    await recusa(`O conteúdo de «${f.filename}» não corresponde a um ficheiro .${ext}.`);
  }
  if (f.kind === 'photo' && _temExif(tipo[1], v.amostra)) {
    await recusa('A foto traz dados da câmara (EXIF, que podem incluir a localização). Envie-a pelo site, que os retira.', 'FOTO_EXIF');
  }
  const { rows } = await pool.query(
    `UPDATE obra_files SET status = 'ready', size_bytes = $2 WHERE id = $1 RETURNING *`, [f.id, v.size]);
  return _ficheiroPub(rows[0]);
}

async function _apagarFicheiro(f) {
  await _paraLixo([f.pathname]);
  await pool.query(`DELETE FROM obra_files WHERE id = $1`, [f.id]);
}

router.post('/obras/:id(\\d{1,15})/files', requireAuth, async (req, res, next) => {
  try {
    const p = await _anuncioDoAutor(req, req.params.id);
    if (!p) throw _erro(404, 'Anúncio não encontrado');
    if (_estado(p) !== 'open') throw _erro(409, 'O anúncio já não aceita fotos nem documentos.');
    const b = req.body || {};
    const kind = b.kind === 'photo' ? 'photo' : b.kind === 'doc' ? 'doc' : null;
    if (!kind) throw _erro(400, 'Indique se é uma foto ou um documento.');
    res.status(201).json(await _pedirEnvio({ post: p, kind, nome: b.filename || b.name, tamanho: b.size }));
  } catch (e) { _resp(res, next, e); }
});

router.post('/obras/:id(\\d{1,15})/files/:fileId(\\d{1,15})/done', requireAuth, async (req, res, next) => {
  try {
    const p = await _anuncioDoAutor(req, req.params.id);
    if (!p) throw _erro(404, 'Anúncio não encontrado');
    const { rows } = await pool.query(
      `SELECT * FROM obra_files WHERE id = $1 AND post_id = $2 AND proposal_id IS NULL AND status <> 'deleted'`,
      [req.params.fileId, p.id]);
    if (!rows[0]) throw _erro(404, 'Ficheiro não encontrado');
    res.json({ file: await _confirmarEnvio(rows[0]) });
  } catch (e) { _resp(res, next, e); }
});

router.delete('/obras/:id(\\d{1,15})/files/:fileId(\\d{1,15})', requireAuth, async (req, res, next) => {
  try {
    const p = await _meuAnuncio(req, req.params.id);
    if (!p) throw _erro(404, 'Anúncio não encontrado');
    if (p.status === 'removed') throw _erro(409, 'O anúncio foi retirado.');
    const { rows } = await pool.query(
      `SELECT * FROM obra_files WHERE id = $1 AND post_id = $2 AND proposal_id IS NULL AND status <> 'deleted'`,
      [req.params.fileId, p.id]);
    if (!rows[0]) throw _erro(404, 'Ficheiro não encontrado');
    await _apagarFicheiro(rows[0]);
    res.json({ ok: true });
  } catch (e) { _resp(res, next, e); }
});

// ── Propostas (empresas) ──────────────────────────────────────────────────────
async function _anuncio(id) {
  if (!_int(id)) return null;
  const { rows } = await pool.query(`SELECT * FROM obra_posts WHERE id = $1`, [id]);
  return rows[0] || null;
}

// Conta e email para avisar a empresa de uma proposta: quem gere a ficha (se
// ainda for reclamada), senão quem enviou a proposta; o email da ficha em último caso.
async function _contactoEmpresa(pr) {
  const { rows } = await pool.query(
    `SELECT u.id, u.email, c.email AS c_email
       FROM obra_proposals pr
       LEFT JOIN companies c ON c.id = pr.company_id
       LEFT JOIN users u ON u.id = CASE WHEN c.created_by IS NOT NULL AND c.created_by <> ${PLATAFORMA}
                                        THEN c.created_by ELSE pr.user_id END
      WHERE pr.id = $1`, [pr.id]);
  const r = rows[0] || {};
  return { userId: r.id || null, email: r.email || (r.c_email ? String(r.c_email).trim() : null) };
}

// Proposta de uma das empresas da conta
async function _minhaProposta(req, postId, pid) {
  if (!_int(pid)) return null;
  const { rows } = await pool.query(
    `SELECT pr.*, c.created_by FROM obra_proposals pr LEFT JOIN companies c ON c.id = pr.company_id
      WHERE pr.id = $1 AND pr.post_id = $2`, [pid, postId]);
  const x = rows[0];
  if (!x) return null;
  const minha = x.created_by != null
    ? String(x.created_by) === _uid(req) && Number(x.created_by) !== PLATAFORMA
    : String(x.user_id) === _uid(req);
  return minha ? x : null;
}

router.put('/obras/:id(\\d{1,15})/proposta', requireAuth, async (req, res, next) => {
  try {
    const p = await _anuncio(req.params.id);
    if (!p || p.status === 'removed') throw _erro(404, 'Anúncio não encontrado');
    if (String(p.owner_user_id) === _uid(req)) throw _erro(403, 'Não pode enviar proposta ao seu próprio anúncio.', { code: 'DONO' });
    const el = await _elegibilidade(req, p);
    if (!el.pode && el.motivo !== 'fechado') {
      if (el.motivo === 'email') throw _erro(403, 'Confirme o seu email para enviar propostas.', { code: 'EMAIL_NOT_PROVEN' });
      if (el.motivo === 'sem_ficha') throw _erro(403, 'Só empresas com a ficha reclamada na Hivex podem enviar propostas.', { code: 'SEM_FICHA' });
      throw _erro(403, 'A sua empresa não trabalha nesta área.', { code: 'AREA' });
    }
    if (!el.pode) throw _erro(409, _estado(p) === 'expired' ? 'O prazo para propostas terminou.' : 'Este anúncio já não aceita propostas.');
    const b = req.body || {};
    let empresa = null;
    if (b.company_id != null && b.company_id !== '') empresa = el.empresas.find(c => String(c.id) === String(b.company_id));
    else if (el.empresas.length === 1) empresa = el.empresas[0];
    if (!empresa) throw _erro(400, 'Escolha a empresa que envia a proposta.', { campo: 'company_id' });
    const preco = Number(String(b.price == null ? '' : b.price).replace(/\s/g, '').replace(',', '.'));
    if (!Number.isFinite(preco) || preco <= 0 || preco > 1e8) throw _erro(400, 'Indique o preço da proposta.', { campo: 'price' });
    const cents = Math.round(preco * 100);
    if (cents <= 0) throw _erro(400, 'Indique o preço da proposta.', { campo: 'price' });
    const iva = ['incluido', 'acresce', 'isento'].includes(b.vat) ? b.vat : null;
    if (!iva) throw _erro(400, 'Indique se o preço inclui IVA.', { campo: 'vat' });
    const taxa = _taxaIva(b.vat_rate, iva);
    const inclui = _bloco(b.included, 4000);
    if (inclui.length < 10) throw _erro(400, 'Diga o que o preço inclui (pelo menos 10 caracteres).', { campo: 'included' });
    const dur = Number(b.duration_value);
    if (!Number.isInteger(dur) || dur < 1 || dur > 999) throw _erro(400, 'Indique o prazo de execução.', { campo: 'duration_value' });
    const unidade = String(b.duration_unit || '');
    if (!UNIDADES.includes(unidade)) throw _erro(400, 'Indique o prazo de execução em dias, semanas ou meses.', { campo: 'duration_unit' });
    let inicio = null;
    if (b.start_date != null && b.start_date !== '') {
      if (!_dataOk(b.start_date)) throw _erro(400, 'Data de início inválida.', { campo: 'start_date' });
      inicio = String(b.start_date);
    }
    let validade = 30;
    if (b.validity_days != null && b.validity_days !== '') {
      validade = Number(b.validity_days);
      if (!Number.isInteger(validade) || validade < 1 || validade > 365) throw _erro(400, 'A validade tem de ser entre 1 e 365 dias.', { campo: 'validity_days' });
    }
    const notas = _bloco(b.notes, 2000) || null;

    const { rows: atual } = await pool.query(
      `SELECT id, status FROM obra_proposals WHERE post_id = $1 AND company_id = $2`, [p.id, empresa.id]);
    if (atual[0] && ['accepted', 'declined'].includes(atual[0].status)) {
      throw _erro(409, 'A proposta já foi analisada pelo cliente e não pode ser alterada.');
    }
    const nova = !atual[0] || atual[0].status === 'withdrawn';
    // O email ao cliente só vai na 1.ª vez que esta empresa responde ao anúncio:
    // retirar e voltar a enviar não lhe enche a caixa (o aviso no telemóvel vai sempre)
    const primeira = !atual[0];
    // O WHERE do DO UPDATE impede que uma alteração em paralelo apague uma
    // decisão do cliente tomada entre a verificação acima e esta escrita.
    const { rows } = await pool.query(
      `INSERT INTO obra_proposals (post_id, company_id, company_name, user_id, price_cents, vat, included,
                                   duration_value, duration_unit, start_date, validity_days, notes, vat_rate)
       SELECT a.id, $2::bigint, $3::text, $4::bigint, $5::bigint, $6::text, $7::text, $8::int, $9::text, $10::date, $11::int, $12::text, $13::numeric
         FROM (SELECT id FROM obra_posts WHERE id = $1 AND status = 'open' AND expires_at > NOW() FOR SHARE) a
       ON CONFLICT (post_id, company_id) DO UPDATE SET
         company_name = EXCLUDED.company_name, user_id = EXCLUDED.user_id, price_cents = EXCLUDED.price_cents,
         vat = EXCLUDED.vat, vat_rate = EXCLUDED.vat_rate, included = EXCLUDED.included, duration_value = EXCLUDED.duration_value,
         duration_unit = EXCLUDED.duration_unit, start_date = EXCLUDED.start_date,
         validity_days = EXCLUDED.validity_days, notes = EXCLUDED.notes,
         status = 'submitted', updated_at = NOW(),
         submitted_at = CASE WHEN obra_proposals.status = 'withdrawn' THEN NOW() ELSE obra_proposals.submitted_at END
       WHERE obra_proposals.status NOT IN ('accepted', 'declined')
       RETURNING *`,
      [p.id, empresa.id, empresa.name, req.user.id, cents, iva, inclui, dur, unidade, inicio, validade, notas, taxa]);
    const pr = rows[0];
    if (!pr) throw _erro(409, 'Este anúncio já não aceita propostas.');
    if (primeira) {
      adiar(() => sendBrandedEmail({
        to: p.owner_email,
        subject: `[Hivex] Nova proposta de ${_linha(empresa.name, 80)}: ${_linha(p.title, 100)}`,
        title: 'Hivex — Nova proposta',
        bodyHtml: `
          <p style="margin-top:0">Olá ${esc(p.owner_name)},</p>
          <p><strong>${esc(empresa.name)}</strong> enviou uma proposta para o seu anúncio <strong>${esc(p.title)}</strong>:</p>
          <table style="width:100%;border-collapse:collapse;margin:14px 0">
            <tr style="background:#f9fafb"><td style="padding:9px 13px;font-weight:700;border:1px solid #e5e7eb;width:38%">Preço</td><td style="padding:9px 13px;border:1px solid #e5e7eb">${esc(_euros(cents))} (${esc(_ivaTxt(iva, taxa, cents))})</td></tr>
            <tr><td style="padding:9px 13px;font-weight:700;border:1px solid #e5e7eb">Prazo de execução</td><td style="padding:9px 13px;border:1px solid #e5e7eb">${dur} ${esc(unidade)}</td></tr>
          </table>
          <p style="text-align:center;margin:24px 0"><a href="${_link(p.id)}" style="display:inline-block;background:#2563eb;color:#fff;padding:13px 30px;border-radius:8px;text-decoration:none;font-weight:700">Ver e comparar as propostas</a></p>
          <p style="color:#6b7280;font-size:13px;margin-bottom:0">Só a sua conta (e a equipa da Hivex) vê os preços das propostas.</p>`,
      }), `obras ${p.id}: nova proposta ${pr.id}`);
    }
    adiar(() => pushToUser(p.owner_user_id, nova ? 'Nova proposta' : 'Proposta atualizada',
      `${empresa.name} · ${_euros(cents)}: ${p.title}`, { url: _url(p.id) }), `obras ${p.id}: push da proposta ${pr.id}`);
    const fps = await _ficheirosDasPropostas([pr.id]);
    res.set('Cache-Control', 'private, no-store');
    res.json({ proposta: _proposta(pr, fps), nova });
  } catch (e) { _resp(res, next, e); }
});

router.post('/obras/:id(\\d{1,15})/proposta/:pid(\\d{1,15})/withdraw', requireAuth, async (req, res, next) => {
  try {
    const p = await _anuncio(req.params.id);
    if (!p || p.status === 'removed') throw _erro(404, 'Anúncio não encontrado');
    const pr = await _minhaProposta(req, p.id, req.params.pid);
    if (!pr) throw _erro(404, 'Proposta não encontrada');
    const { rows } = await pool.query(
      `UPDATE obra_proposals SET status = 'withdrawn', updated_at = NOW() WHERE id = $1 AND status = 'submitted' RETURNING *`, [pr.id]);
    if (!rows[0]) {
      throw _erro(409, pr.status === 'withdrawn' ? 'A proposta já foi retirada.' : 'A proposta já foi analisada pelo cliente.');
    }
    const fps = await _ficheirosDasPropostas([pr.id]);
    res.set('Cache-Control', 'private, no-store');
    res.json({ proposta: _proposta(rows[0], fps) });
  } catch (e) { _resp(res, next, e); }
});

// Anexos de uma proposta (até 5): só enquanto o anúncio aceita propostas e a
// proposta não foi decidida. Vê-os o dono do anúncio, a Hivex e a empresa.
async function _propostaParaAnexos(req) {
  const p = await _anuncio(req.params.id);
  if (!p || p.status === 'removed') throw _erro(404, 'Anúncio não encontrado');
  const pr = await _minhaProposta(req, p.id, req.params.pid);
  if (!pr) throw _erro(404, 'Proposta não encontrada');
  return { p, pr, aberta: _estado(p) === 'open' && pr.status === 'submitted' };
}

router.post('/obras/:id(\\d{1,15})/proposta/:pid(\\d{1,15})/files', requireAuth, async (req, res, next) => {
  try {
    const { p, pr, aberta } = await _propostaParaAnexos(req);
    if (!aberta) throw _erro(409, 'A proposta já não pode ser alterada.');
    const b = req.body || {};
    res.status(201).json(await _pedirEnvio({ post: p, proposalId: pr.id, kind: 'doc', nome: b.filename || b.name, tamanho: b.size }));
  } catch (e) { _resp(res, next, e); }
});

router.post('/obras/:id(\\d{1,15})/proposta/:pid(\\d{1,15})/files/:fileId(\\d{1,15})/done', requireAuth, async (req, res, next) => {
  try {
    const { pr, aberta } = await _propostaParaAnexos(req);
    const { rows } = await pool.query(
      `SELECT * FROM obra_files WHERE id = $1 AND proposal_id = $2 AND status <> 'deleted'`, [req.params.fileId, pr.id]);
    const f = rows[0];
    if (!f) throw _erro(404, 'Ficheiro não encontrado');
    // Um envio que termina depois do fecho ou da decisão não chega a contar
    if (!aberta && f.status !== 'ready') {
      await _apagarFicheiro(f);
      throw _erro(409, 'A proposta já não pode ser alterada.');
    }
    res.json({ file: await _confirmarEnvio(f) });
  } catch (e) { _resp(res, next, e); }
});

router.delete('/obras/:id(\\d{1,15})/proposta/:pid(\\d{1,15})/files/:fileId(\\d{1,15})', requireAuth, async (req, res, next) => {
  try {
    const { pr, aberta } = await _propostaParaAnexos(req);
    const { rows } = await pool.query(
      `SELECT * FROM obra_files WHERE id = $1 AND proposal_id = $2 AND status <> 'deleted'`, [req.params.fileId, pr.id]);
    if (!rows[0]) throw _erro(404, 'Ficheiro não encontrado');
    if (rows[0].status === 'ready' && !aberta) throw _erro(409, 'A proposta já não pode ser alterada.');
    await _apagarFicheiro(rows[0]);
    res.json({ ok: true });
  } catch (e) { _resp(res, next, e); }
});

// ── Decidir (dono) ────────────────────────────────────────────────────────────
// Aceitar uma proposta adjudica o anúncio: as outras por decidir ficam recusadas
// na mesma transação. Cada empresa recebe um email; a escolhida, os contactos.
router.post('/obras/:id(\\d{1,15})/proposals/:pid(\\d{1,15})/decision', requireAuth, async (req, res, next) => {
  try {
    const p0 = await _anuncioDoAutor(req, req.params.id);
    if (!p0) throw _erro(404, 'Anúncio não encontrado');
    const decisao = String((req.body && req.body.decision) || '');
    if (!['accepted', 'declined'].includes(decisao)) throw _erro(400, 'Decisão inválida.');
    const { rows: prs } = await pool.query(
      `SELECT * FROM obra_proposals WHERE id = $1 AND post_id = $2`, [req.params.pid, p0.id]);
    const pr0 = prs[0];
    if (!pr0) throw _erro(404, 'Proposta não encontrada');
    if (pr0.status === 'withdrawn') throw _erro(409, 'A empresa retirou esta proposta.');
    if (pr0.status === decisao) {
      res.set('Cache-Control', 'private, no-store');
      return res.json(await _detalhe(req, p0.id));
    }
    let aceite = null;
    let recusadas = [];
    let p;
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const { rows: ps } = await client.query(`SELECT * FROM obra_posts WHERE id = $1 FOR UPDATE`, [p0.id]);
      p = ps[0];
      if (!p || p.status === 'removed') throw _erro(404, 'Anúncio não encontrado');
      if (p.status === 'awarded') throw _erro(409, 'Já escolheu uma proposta para este anúncio.');
      // Atómico: duas decisões em paralelo não enviam dois emails
      const { rows: up } = await client.query(
        `UPDATE obra_proposals SET status = $3, decided_at = NOW(), updated_at = NOW()
          WHERE id = $1 AND post_id = $2 AND status = 'submitted' RETURNING *`, [pr0.id, p.id, decisao]);
      if (!up[0]) throw _erro(409, 'Esta proposta já foi decidida.');
      if (decisao === 'accepted') {
        aceite = up[0];
        const { rows: outras } = await client.query(
          `UPDATE obra_proposals SET status = 'declined', decided_at = NOW(), updated_at = NOW()
            WHERE post_id = $1 AND id <> $2 AND status = 'submitted' RETURNING *`, [p.id, pr0.id]);
        recusadas = outras;
        await client.query(
          `UPDATE obra_posts SET status = 'awarded', awarded_proposal_id = $2, closed_at = COALESCE(closed_at, NOW()),
                  updated_at = NOW() WHERE id = $1`, [p.id, pr0.id]);
      } else {
        recusadas = up;
      }
      await client.query('COMMIT');
    } catch (e) {
      try { await client.query('ROLLBACK'); } catch (_) {}
      throw e;
    } finally {
      client.release();
    }
    if (aceite) {
      const ct = await _contactoEmpresa(aceite);
      if (ct.email) {
        adiar(() => sendBrandedEmail({
          to: ct.email,
          replyTo: p.owner_email,
          subject: `A sua proposta foi aceite: ${_linha(p.title, 100)}`,
          title: 'Hivex — Proposta aceite',
          bodyHtml: `
            <p style="margin-top:0">Olá, equipa da <strong>${esc(aceite.company_name)}</strong>,</p>
            <p><strong>${esc(p.owner_name)}</strong> aceitou a vossa proposta para <strong>${esc(p.title)}</strong> (${esc(_euros(aceite.price_cents))}${aceite.vat ? ', ' + esc(_ivaTxt(aceite.vat, aceite.vat_rate, aceite.price_cents)) : ''}).</p>
            <p>Para combinar os próximos passos, contacte o cliente diretamente:</p>
            <ul style="padding-left:18px">
              <li>Email: <a href="mailto:${esc(p.owner_email)}">${esc(p.owner_email)}</a></li>
              ${p.owner_phone ? `<li>Telefone: ${esc(p.owner_phone)}</li>` : ''}
              <li>Local: ${esc(p.address ? p.address + ', ' : '')}${esc(p.concelho)}</li>
            </ul>
            <p>Pode também responder a este email.</p>
            <p style="text-align:center;margin:24px 0"><a href="${_link(p.id)}" style="display:inline-block;background:#2563eb;color:#fff;padding:13px 30px;border-radius:8px;text-decoration:none;font-weight:700">Ver o anúncio</a></p>
            <p style="color:#6b7280;font-size:13px;margin-bottom:0">A Hivex não é parte do contrato entre a empresa e o cliente.</p>`,
        }), `obras ${p.id}: proposta ${aceite.id} aceite`);
      }
      if (ct.userId) pushToUser(ct.userId, 'Proposta aceite', `${p.owner_name} escolheu a vossa proposta: ${p.title}`, { url: _url(p.id) }).catch(() => {});
    }
    for (const r of recusadas) {
      const ct = await _contactoEmpresa(r);
      if (!ct.email) continue;
      adiar(() => sendBrandedEmail({
        to: ct.email,
        subject: `Resultado do anúncio: ${_linha(p.title, 100)}`,
        title: 'Hivex — A proposta não foi selecionada',
        bodyHtml: `
          <p style="margin-top:0">Olá, equipa da <strong>${esc(r.company_name)}</strong>,</p>
          <p>Obrigado pela proposta para <strong>${esc(p.title)}</strong>. Desta vez a vossa proposta não foi selecionada pelo cliente.</p>
          <p style="text-align:center;margin:24px 0"><a href="${BASE}/marketplace" style="display:inline-block;background:#2563eb;color:#fff;padding:13px 30px;border-radius:8px;text-decoration:none;font-weight:700">Ver outros trabalhos</a></p>
          <p style="color:#6b7280;font-size:13px;margin-bottom:0">Continuará a receber avisos de trabalhos na vossa área.</p>`,
      }), `obras ${p.id}: proposta ${r.id} recusada`);
    }
    res.set('Cache-Control', 'private, no-store');
    res.json(await _detalhe(req, p.id));
  } catch (e) { _resp(res, next, e); }
});

// ── Manutenção diária (chamada pelo cron de /api/messages/purge) ──────────────
async function manutencaoObras() {
  const out = { resumos: 0, anexosPurgados: 0, anunciosApagados: 0, orfaos: 0 };
  // 1) Aviso ao dono quando o prazo termina (uma vez: expiry_notified_at)
  const { rows: fim } = await pool.query(
    `SELECT p.*, (SELECT COUNT(*) FROM obra_proposals x WHERE x.post_id = p.id AND x.status <> 'withdrawn')::int AS np
       FROM obra_posts p
      WHERE p.status = 'open' AND p.expires_at < NOW() AND p.expiry_notified_at IS NULL
      ORDER BY p.expires_at LIMIT 50`);
  for (const p of fim) {
    const { rowCount } = await pool.query(
      `UPDATE obra_posts SET expiry_notified_at = NOW() WHERE id = $1 AND expiry_notified_at IS NULL`, [p.id]);
    if (!rowCount) continue;
    try {
      await sendBrandedEmail({
        to: p.owner_email,
        subject: `[Hivex] Terminou o prazo do seu anúncio: ${_linha(p.title, 100)}`,
        title: 'Hivex — Prazo terminado',
        bodyHtml: `
          <p style="margin-top:0">Olá ${esc(p.owner_name)},</p>
          <p>Terminou o prazo para propostas do seu anúncio <strong>${esc(p.title)}</strong>. Recebeu <strong>${p.np} proposta${p.np === 1 ? '' : 's'}</strong>.</p>
          <p style="text-align:center;margin:24px 0"><a href="${_link(p.id)}" style="display:inline-block;background:#2563eb;color:#fff;padding:13px 30px;border-radius:8px;text-decoration:none;font-weight:700">${p.np ? 'Comparar as propostas' : 'Ver o anúncio'}</a></p>
          <p style="color:#6b7280;font-size:13px;margin-bottom:0">${p.np ? 'Ainda pode aceitar uma das propostas.' : 'Pode prolongar o prazo no anúncio.'} As fotos e os documentos ficam guardados durante ${RETENCAO.anexosDias} dias.</p>`,
      });
      out.resumos++;
    } catch (e) { console.error('[obras] aviso de prazo falhou:', p.id, e.message); }
  }
  // 2) Fotos e documentos: 90 dias depois do fecho, da retirada ou do fim do prazo
  const { rows: velhos } = await pool.query(
    `SELECT id FROM obra_posts
      WHERE purged_at IS NULL AND COALESCE(closed_at, removed_at, expires_at) < NOW() - make_interval(days => $1)
      LIMIT 50`, [RETENCAO.anexosDias]);
  for (const p of velhos) {
    try {
      const { rows: fs } = await pool.query(`SELECT pathname FROM obra_files WHERE post_id = $1 AND status <> 'deleted'`, [p.id]);
      await _paraLixo(fs.map(f => f.pathname));   // o lixo garante o del() mesmo que agora falhe
      await pool.query(`UPDATE obra_files SET status = 'deleted' WHERE post_id = $1`, [p.id]);
      await pool.query(`UPDATE obra_posts SET purged_at = NOW() WHERE id = $1`, [p.id]);
      out.anexosPurgados += fs.length;
    } catch (e) { console.error('[obras] retenção falhou:', p.id, e.message); }
  }
  // 3) Anúncios 12 meses depois do fecho (propostas, ficheiros e vistas saem em cascata)
  const { rows: apagar } = await pool.query(
    `SELECT id FROM obra_posts WHERE COALESCE(closed_at, removed_at, expires_at) < NOW() - make_interval(days => $1) LIMIT 50`,
    [RETENCAO.anuncioDias]);
  for (const p of apagar) {
    try {
      const { rows: fs } = await pool.query(`SELECT pathname FROM obra_files WHERE post_id = $1 AND status <> 'deleted'`, [p.id]);
      await _paraLixo(fs.map(f => f.pathname));
      await pool.query(`DELETE FROM obra_posts WHERE id = $1`, [p.id]);
      out.anunciosApagados++;
    } catch (e) { console.error('[obras] apagar anúncio falhou:', p.id, e.message); }
  }
  // 4) Envios que nunca foram confirmados
  const { rows: orfaos } = await pool.query(
    `SELECT id, pathname FROM obra_files WHERE status = 'pending' AND created_at < NOW() - INTERVAL '1 day' LIMIT 200`);
  if (orfaos.length) {
    await _paraLixo(orfaos.map(f => f.pathname));
    await pool.query(`DELETE FROM obra_files WHERE id = ANY($1::bigint[])`, [orfaos.map(f => f.id)]);
    out.orfaos = orfaos.length;
  }
  // 5) Avisos "novo trabalho" já não contam para o teto depois de 24 h
  await pool.query(`DELETE FROM obra_notices WHERE created_at < NOW() - INTERVAL '7 days'`);
  // O lixo do Blob (tender_blob_trash) é esvaziado por manutencaoConcursos().
  return out;
}

module.exports = router;
module.exports.manutencaoObras = manutencaoObras;
module.exports._interno = { _temExif, _avisarEmpresas, _estado, LIMITES, _linkAvisos };
