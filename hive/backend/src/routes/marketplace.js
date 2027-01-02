// Marketplace v2 routes: claim a listing, structured quote requests (RFQ),
// in-app inbox threads, and feature-me requests. Mounted at /api.
const express = require('express');
const router = express.Router();
const crypto = require('crypto');
const pool = require('../db');
const { requireAuth, optionalAuth, ensureAdminFlag, emailProvado, requireEmailProvado } = require('../middleware/auth');
const { eCron } = require('../adiar');
const { sendBrandedEmail, esc, companyReplyCtaHtml } = require('../email');
const { pushToUser, getVapid } = require('../push');
const { nomeLegivel } = require('../texto-legivel');
const { nomePessoa } = require('../limpa');

// Same "respond first, email after" pattern used by the contact relay.
function deferEmail(makePromise, label) {
  const task = Promise.resolve()
    .then(makePromise)
    .then(() => console.log(`[email] ${label} sent`))
    .catch(err => console.error(`[email] ${label} failed:`, err && (err.message || err)));
  try {
    const ctxStore = globalThis[Symbol.for('@vercel/request-context')];
    const ctx = ctxStore && typeof ctxStore.get === 'function' ? ctxStore.get() : null;
    if (ctx && typeof ctx.waitUntil === 'function') ctx.waitUntil(task);
  } catch (_) {}
  return task;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

// ── CHAT: anexos + retenção ───────────────────────────────────────────────────
// Documentos aceites no chat (máx. 3 por mensagem, 2 MB cada, base64 inline).
const CHAT_FILE_MIMES = new Set([
  'application/pdf', 'image/png', 'image/jpeg', 'image/webp', 'text/plain',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
]);
const CHAT_MAX_FILES = 3;
const CHAT_MAX_BYTES = 2 * 1024 * 1024;               // 2 MB por ficheiro
const CHAT_MAX_B64 = Math.ceil(CHAT_MAX_BYTES * 4 / 3) + 8;

// Valida e normaliza os anexos do corpo do pedido; devolve [] ou lança 400.
function validateChatFiles(files) {
  if (!files) return [];
  if (!Array.isArray(files) || files.length > CHAT_MAX_FILES) {
    const err = new Error(`Máximo ${CHAT_MAX_FILES} documentos por mensagem.`);
    err.status = 400; throw err;
  }
  return files.map(f => {
    const name = String(f && f.name || '').replace(/[\\/<>:"|?*\x00-\x1f]/g, '').trim().slice(0, 120);
    const mime = String(f && f.mime || '').toLowerCase();
    const data = String(f && f.data || '');
    if (!name || !CHAT_FILE_MIMES.has(mime) || !data || data.length > CHAT_MAX_B64 ||
        !/^[A-Za-z0-9+/=]+$/.test(data)) {
      const err = new Error('Documento inválido (tipos aceites: PDF, imagem, Word, Excel, TXT · máx. 2 MB).');
      err.status = 400; throw err;
    }
    return { name, mime, size: Math.floor(data.length * 3 / 4), data };
  });
}

async function saveChatFiles(messageId, files) {
  for (const f of files) {
    await pool.query(
      `INSERT INTO message_files (message_id, filename, mime, size_bytes, data)
       VALUES ($1, $2, $3, $4, $5)`,
      [messageId, f.name, f.mime, f.size, f.data]
    );
  }
}

// Retenção: conversas e documentos são guardados 90 dias. Corre de forma
// oportunista nas leituras (fire-and-forget) e via cron diário — assim a
// promessa mantém-se mesmo que o cron não esteja configurado.
function purgeExpiredMessages() {
  return pool.query(`DELETE FROM messages WHERE created_at < NOW() - interval '90 days'`)
    .then(r => { if (r.rowCount) console.log(`[chat] retenção: ${r.rowCount} mensagens purgadas (90 dias)`); })
    .catch(err => console.error('[chat] purga falhou:', err.message));
}

// Junta a metainformação dos anexos (sem os bytes) a uma lista de mensagens.
async function attachFileMeta(rows) {
  if (!rows.length) return rows;
  const ids = rows.map(r => r.id);
  const { rows: files } = await pool.query(
    `SELECT id, message_id, filename, mime, size_bytes
       FROM message_files WHERE message_id = ANY($1)`, [ids]);
  const byMsg = new Map();
  files.forEach(f => {
    if (!byMsg.has(f.message_id)) byMsg.set(f.message_id, []);
    byMsg.get(f.message_id).push({ id: f.id, name: f.filename, mime: f.mime, size: f.size_bytes });
  });
  rows.forEach(r => { r.files = byMsg.get(r.id) || []; });
  return rows;
}

// ── CLAIM A LISTING ───────────────────────────────────────────────────────────
// Decisão do dono (2026-12): o código enviado ao email PÚBLICO da empresa
// continua a ser a prova de controlo, mas já não transfere a ficha — o pedido
// fica 'pendente' e é o administrador que aprova ou recusa no separador
// "Pedidos de gestão" (routes/admin.js). Estados de claims.status:
//   'codigo'   código enviado, ainda por confirmar
//   'pendente' prova feita (ou pedido sem prova enviado), à espera da Hivex
//   'aprovado' / 'recusado' decisão do administrador
// Nenhum email vai para o administrador: os pedidos veem-se no site.
const _ownerPlataforma = (co) => co.created_by == null || String(co.created_by) === '7';

// Mensagem, cargo e telefone opcionais que acompanham o pedido.
function _extrasDoPedido(b) {
  const limpa = (v, n) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, n) || null;
  return {
    mensagem: String((b && b.mensagem) || '').trim().slice(0, 1000) || null,
    cargo: limpa(b && b.cargo, 80),
    telefone: limpa(b && b.telefone, 40),
  };
}

// POST /api/claims/:companyId — logged-in user asks for a 6-digit code, sent
// to the company's PUBLIC email (proof of control). 30-minute validity.
router.post('/claims/:companyId', requireAuth, async (req, res, next) => {
  // '/claims/verify' (declarada mais abaixo) também casa com este padrão — sem
  // isto o "verify" chegava aqui como id e a consulta rebentava (500): o claim
  // com sessão nunca chegava a confirmar.
  if (!/^\d+$/.test(String(req.params.companyId))) return next('route');
  try {
    const { rows } = await pool.query(
      `SELECT id, name, email, created_by FROM companies WHERE id = $1 AND status = 'approved'`,
      [req.params.companyId]
    );
    const co = rows[0];
    if (!co) return res.status(404).json({ error: 'Empresa não encontrada' });
    if (!co.email) return res.status(422).json({ error: 'Esta ficha não tem email público — envie um pedido à Hivex.', code: 'SEM_EMAIL' });
    // Listings already claimed by a real (non-platform) owner can't be re-claimed.
    await ensureAdminFlag(req);
    const platformOwned = _ownerPlataforma(co);
    if (!platformOwned && String(co.created_by) !== String(req.user.id) && !req.user.is_admin) {
      return res.status(409).json({ error: 'Esta ficha já foi reclamada pelo proprietário. Se é um erro, contacte o suporte.' });
    }
    const { rows: pend } = await pool.query(
      `SELECT 1 FROM claims WHERE company_id = $1 AND user_id = $2 AND status = 'pendente' LIMIT 1`, [co.id, req.user.id]);
    if (pend[0]) return res.status(409).json({ error: 'Já tem um pedido em análise para esta ficha.', code: 'PEDIDO_PENDENTE' });

    const x = _extrasDoPedido(req.body);
    const code = String(crypto.randomInt(100000, 1000000));
    await pool.query(`DELETE FROM claims WHERE company_id = $1 AND user_id = $2 AND status = 'codigo'`, [co.id, req.user.id]);
    await pool.query(
      `INSERT INTO claims (company_id, user_id, code, expires_at, status, mensagem, cargo, telefone)
       VALUES ($1, $2, $3, NOW() + INTERVAL '30 minutes', 'codigo', $4, $5, $6)`,
      [co.id, req.user.id, code, x.mensagem, x.cargo, x.telefone]
    );

    deferEmail(() => sendBrandedEmail({
      to: co.email,
      subject: `[Hivex] Código para reclamar a ficha de ${co.name}`,
      title: 'Hivex — Reclamar ficha de empresa',
      bodyHtml: `
        <p>Alguém (<strong>${esc(req.user.name || '')}</strong>, ${esc(req.user.email || '')}) pediu para reclamar a gestão da ficha de <strong>${esc(co.name)}</strong> no Hivex Marketplace.</p>
        <p>Se foi você, introduza este código na página da empresa (válido 30 minutos). Depois a Hivex confirma o pedido e avisa-o por email:</p>
        <div style="text-align:center;margin:26px 0"><span style="display:inline-block;background:#fff7ed;border:2px dashed #f97316;border-radius:10px;padding:14px 34px;font-size:30px;font-weight:800;letter-spacing:6px;color:#9a3412">${code}</span></div>
        <p style="color:#6b7280;font-size:13px">Se não reconhece este pedido, ignore este email — nada será alterado. Reclamar a ficha dá acesso a: editar os dados, responder a avaliações e ver estatísticas de visitas e contactos.</p>`,
    }), `claim code (company ${co.id})`);

    const masked = co.email.replace(/^(.).*(@.*)$/, '$1***$2');
    res.json({ ok: true, sentTo: masked });
  } catch (e) { next(e); }
});

// POST /api/claims/verify — { companyId, code } → o pedido fica 'pendente'
// (a ficha só muda de mãos quando a Hivex aprovar).
router.post('/claims/verify', requireAuth, async (req, res, next) => {
  try {
    const { companyId, code } = req.body || {};
    if (!/^\d+$/.test(String(companyId || ''))) return res.status(400).json({ error: 'Código inválido ou expirado. Peça um novo código.' });
    const { rows } = await pool.query(
      `SELECT id FROM claims
        WHERE company_id = $1 AND user_id = $2 AND code = $3 AND status = 'codigo'
          AND verified_at IS NULL AND expires_at > NOW()
        ORDER BY created_at DESC LIMIT 1`,
      [companyId, req.user.id, String(code || '').trim()]
    );
    if (!rows[0]) return res.status(400).json({ error: 'Código inválido ou expirado. Peça um novo código.' });
    await pool.query(`UPDATE claims SET verified_at = NOW(), status = 'pendente' WHERE id = $1`, [rows[0].id]);
    res.json({ ok: true, estado: 'pendente' });
  } catch (e) { next(e); }
});

// ── RECLAMAR SEM CONTA ────────────────────────────────────────────────────────
// O código enviado ao email PÚBLICO da empresa é a prova de controlo — a mesma
// do fluxo com sessão. Para quem ainda não tem conta, essa prova serve também
// de entrada: ao confirmar, entra na conta desse email (criada se não existir)
// e o pedido fica à espera da Hivex — sem registo nem palavra-passe. Só para
// fichas ainda sem dono (importadas pela plataforma).
router.post('/claims/:companyId/guest', async (req, res, next) => {
  try {
    if (!/^\d+$/.test(String(req.params.companyId))) return res.status(404).json({ error: 'Empresa não encontrada' });
    const { rows } = await pool.query(
      `SELECT id, name, email, created_by FROM companies WHERE id = $1 AND status = 'approved'`,
      [req.params.companyId]);
    const co = rows[0];
    if (!co) return res.status(404).json({ error: 'Empresa não encontrada' });
    if (!co.email) return res.status(422).json({ error: 'Esta ficha não tem email público — envie um pedido à Hivex.', code: 'SEM_EMAIL' });
    if (!_ownerPlataforma(co)) {
      return res.status(409).json({ error: 'Esta ficha já tem gestor. Se é o proprietário, entre na sua conta.', code: 'ALREADY_CLAIMED' });
    }
    // 1 código por minuto por empresa (protege a caixa da empresa de rajadas)
    const { rows: rec } = await pool.query(
      `SELECT 1 FROM claims WHERE company_id = $1 AND user_id IS NULL AND status = 'codigo'
          AND created_at > NOW() - INTERVAL '60 seconds' LIMIT 1`, [co.id]);
    if (rec[0]) return res.status(429).json({ error: 'Acabámos de enviar um código — aguarde um minuto.' });

    const x = _extrasDoPedido(req.body);
    const code = String(crypto.randomInt(100000, 1000000));
    await pool.query(`DELETE FROM claims WHERE company_id = $1 AND user_id IS NULL AND status = 'codigo'`, [co.id]);
    await pool.query(
      `INSERT INTO claims (company_id, user_id, code, expires_at, status, mensagem, cargo, telefone)
       VALUES ($1, NULL, $2, NOW() + INTERVAL '30 minutes', 'codigo', $3, $4, $5)`,
      [co.id, code, x.mensagem, x.cargo, x.telefone]);
    deferEmail(() => sendBrandedEmail({
      to: co.email,
      subject: `[Hivex] Código para gerir a ficha de ${co.name}`,
      title: 'Hivex — Gerir a ficha da sua empresa',
      bodyHtml: `
        <p>Pediram para gerir a ficha de <strong>${esc(co.name)}</strong> na Hivex.</p>
        <p>Se foi você, introduza este código na página da empresa (válido 30 minutos). Ao confirmar, entra automaticamente na Hivex com este email — não precisa de criar conta nem palavra-passe. Depois a Hivex confirma o pedido e avisa-o por email.</p>
        <div style="text-align:center;margin:26px 0"><span style="display:inline-block;background:#fff7ed;border:2px dashed #f97316;border-radius:10px;padding:14px 34px;font-size:30px;font-weight:800;letter-spacing:6px;color:#9a3412">${code}</span></div>
        <p style="color:#6b7280;font-size:13px">Se não reconhece este pedido, ignore este email — nada será alterado. Gerir a ficha permite editar os dados, responder a avaliações e ver estatísticas.</p>`,
    }), `guest claim code (company ${co.id})`);
    const masked = co.email.replace(/^(.).*(@.*)$/, '$1***$2');
    res.json({ ok: true, sentTo: masked });
  } catch (e) { next(e); }
});

router.post('/claims/:companyId/guest/verify', async (req, res, next) => {
  try {
    const companyId = Number(req.params.companyId);
    const code = String((req.body && req.body.code) || '').replace(/\D/g, '');
    if (!Number.isFinite(companyId) || code.length !== 6) {
      return res.status(400).json({ error: 'Introduza o código de 6 dígitos.' });
    }
    const { rows } = await pool.query(
      `SELECT id FROM claims
        WHERE company_id = $1 AND user_id IS NULL AND status = 'codigo' AND verified_at IS NULL AND expires_at > NOW()
        ORDER BY created_at DESC LIMIT 1`, [companyId]);
    if (!rows[0]) return res.status(400).json({ error: 'O código expirou. Peça um novo.' });
    // gasta a tentativa ANTES de comparar, num só passo: pedidos em paralelo não passam do limite
    const cl = (await pool.query(
      `UPDATE claims SET attempts = attempts + 1 WHERE id = $1 AND attempts < 5 RETURNING id, code`, [rows[0].id])).rows[0];
    if (!cl) {
      await pool.query(`DELETE FROM claims WHERE id = $1`, [rows[0].id]);
      return res.status(429).json({ error: 'Demasiadas tentativas. Peça um novo código.' });
    }
    const certo = String(cl.code).length === code.length &&
      crypto.timingSafeEqual(Buffer.from(String(cl.code)), Buffer.from(code));
    if (!certo) {
      return res.status(400).json({ error: 'Código errado. Confirme o código no email da empresa.' });
    }
    const { rows: cos } = await pool.query(
      `SELECT id, name, email, created_by FROM companies WHERE id = $1 AND status = 'approved'`, [companyId]);
    const co = cos[0];
    if (!co || !co.email) return res.status(404).json({ error: 'Empresa não encontrada' });
    if (!_ownerPlataforma(co)) {
      return res.status(409).json({ error: 'Esta ficha já tem gestor.', code: 'ALREADY_CLAIMED' });
    }
    // O código chegou a este email: a conta fica com o email provado (entra já),
    // mas a ficha só passa para esta conta quando a Hivex aprovar o pedido.
    const { issueSession, contaDoEmailProvado } = require('./auth');
    const email = String(co.email).trim().toLowerCase();
    const { user } = await contaDoEmailProvado(email, String(co.name || 'Empresa').slice(0, 80));
    const { rows: pend } = await pool.query(
      `SELECT id FROM claims WHERE company_id = $1 AND user_id = $2 AND status = 'pendente' LIMIT 1`, [companyId, user.id]);
    if (pend[0]) {
      // Já havia um pedido desta conta à espera: não se duplica na lista da Hivex.
      await pool.query(`DELETE FROM claims WHERE id = $1`, [cl.id]);
    } else {
      await pool.query(
        `UPDATE claims SET verified_at = NOW(), user_id = $2, status = 'pendente', email = $3 WHERE id = $1`,
        [cl.id, user.id, email]);
    }
    res.json({ ok: true, estado: 'pendente', ...(await issueSession(req, res, user)) });
  } catch (e) { next(e); }
});

// ── PEDIDO SEM PROVA ──────────────────────────────────────────────────────────
// POST /api/claims/:companyId/pedido — para fichas sem email público, ou quando
// quem pede não tem acesso a esse email: nome, email, telefone e uma mensagem
// que a Hivex lê no separador "Pedidos de gestão" antes de decidir. Com sessão,
// o nome e o email são os da conta. Sem sessão, a conta do email indicado só é
// criada se a Hivex aprovar (routes/admin.js). Em nenhum dos casos o email é
// prova: o painel diz se a conta o provou (email_provado) e, ao aprovar, uma
// conta por provar perde a palavra-passe — só entra quem receber o código.
router.post('/claims/:companyId/pedido', optionalAuth, async (req, res, next) => {
  try {
    if (!/^\d+$/.test(String(req.params.companyId))) return res.status(404).json({ error: 'Empresa não encontrada' });
    const b = req.body || {};
    if (b.website) return res.json({ ok: true, estado: 'pendente' }); // honeypot
    const x = _extrasDoPedido(b);
    const nome = String(req.user ? (req.user.name || b.nome || '') : (b.nome || '')).replace(/\s+/g, ' ').trim().slice(0, 120);
    const email = String(req.user ? (req.user.email || '') : (b.email || '')).trim().toLowerCase().slice(0, 254);
    if (!req.user && nome.length < 2) return res.status(400).json({ error: 'Indique o seu nome.' });
    if (!EMAIL_RE.test(email)) return res.status(400).json({ error: 'Indique um email válido.' });
    if (!x.telefone || x.telefone.replace(/\D/g, '').length < 9) return res.status(400).json({ error: 'Indique um telefone para a Hivex o contactar.' });
    const msg = String(b.mensagem || '').trim();
    if (msg.length < 10 || msg.length > 1000) {
      return res.status(400).json({ error: 'Explique em 10 a 1000 caracteres a sua ligação à empresa.' });
    }
    const { rows } = await pool.query(
      `SELECT id, name, created_by FROM companies WHERE id = $1 AND status = 'approved'`, [req.params.companyId]);
    const co = rows[0];
    if (!co) return res.status(404).json({ error: 'Empresa não encontrada' });
    if (!_ownerPlataforma(co)) {
      return res.status(409).json({ error: 'Esta ficha já tem gestor. Se é o proprietário, entre na sua conta.', code: 'ALREADY_CLAIMED' });
    }
    const userId = req.user ? req.user.id : null;
    // No máximo um pedido em análise por empresa e pessoa (conta ou email).
    const { rows: pend } = await pool.query(
      `SELECT 1 FROM claims WHERE company_id = $1 AND status = 'pendente'
          AND (user_id = $2 OR LOWER(email) = $3) LIMIT 1`, [co.id, userId, email]);
    if (pend[0]) return res.status(409).json({ error: 'Já tem um pedido em análise para esta ficha.', code: 'PEDIDO_PENDENTE' });
    const { rows: ins } = await pool.query(
      `INSERT INTO claims (company_id, user_id, code, expires_at, status, sem_prova, mensagem, cargo, telefone, nome, email)
       VALUES ($1, $2, '', NOW(), 'pendente', TRUE, $3, $4, $5, $6, $7) RETURNING id`,
      [co.id, userId, msg, x.cargo, x.telefone, nome || null, email]);
    res.status(201).json({ ok: true, estado: 'pendente', id: ins[0].id });
  } catch (e) { next(e); }
});

// GET /api/claims/mine — o estado dos pedidos de gestão da conta (a ficha
// mostra "Pedido em análise", "Pedido recusado" ou "Aprovado"). Inclui os
// pedidos sem prova feitos sem sessão com o email desta conta — só se a conta
// provou esse email (registar o email de outra pessoa não dá a ver os pedidos
// dela; vê-se na BD, o "ep" do token pode estar desatualizado).
router.get('/claims/mine', requireAuth, async (req, res, next) => {
  try {
    res.set('Cache-Control', 'private, no-store');
    const { rows } = await pool.query(
      `SELECT cl.id, cl.company_id, c.name AS company_name, cl.status, cl.sem_prova, cl.motivo,
              cl.created_at, cl.revisto_em
         FROM claims cl JOIN companies c ON c.id = cl.company_id
        WHERE cl.status <> 'codigo'
          AND (cl.user_id = $1 OR (cl.user_id IS NULL AND cl.sem_prova AND LOWER(cl.email) = LOWER($2)
               AND EXISTS (SELECT 1 FROM users u WHERE u.id = $1 AND u.email_proven_at IS NOT NULL)))
        ORDER BY cl.created_at DESC LIMIT 100`,
      [req.user.id, String(req.user.email || '')]);
    res.json(rows);
  } catch (e) { next(e); }
});

// Áreas que são o mesmo ofício com dois nomes no catálogo: um pedido vai às duas
// (é também o que a pesquisa faz com "canalizador").
const AREAS_IRMAS = [['picheleiros', 'canalizacao_saneamento']];

// ── QUOTE REQUESTS (RFQ) ──────────────────────────────────────────────────────
// Envia o pedido a uma empresa (linha de quote_request_recipients). Serve o envio
// logo a seguir ao pedido e o reenvio diário; cada tentativa fica contada antes de
// começar, para um envio que pare a meio também contar.
const RFQ_TENTATIVAS = 3;
async function _enviarPedido(id) {
  const { rows } = await pool.query(
    `UPDATE quote_request_recipients r SET attempts = r.attempts + 1
       FROM quote_requests q, companies c
      WHERE r.id = $1 AND r.status <> 'sent' AND r.attempts < $2 AND q.id = r.request_id AND c.id = r.company_id
      RETURNING r.id, r.email, r.company_id, q.client_name, q.client_email, q.client_phone, q.description, q.city,
                q.timeline, q.budget_range, c.name AS company_name, c.created_by`, [id, RFQ_TENTATIVAS]);
  const r = rows[0];
  if (!r) return false;
  const reclamada = r.created_by != null && Number(r.created_by) !== 7;
  const optout = `https://www.hivex.pt/api/quote-requests/optout?e=${encodeURIComponent(r.email)}&t=${_optoutToken(r.email)}`;
  try {
    const envio = await sendBrandedEmail({
      to: r.email,
      replyTo: r.client_email,
      subject: `[Hivex] Novo pedido de orçamento${r.city ? ' em ' + r.city : ''} — ${r.client_name}`,
      title: 'Hivex — Novo pedido de orçamento',
      headers: {
        'List-Unsubscribe': `<${optout}>`,
        'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
      },
      bodyHtml: `
        <p>A empresa <strong>${esc(r.company_name)}</strong> recebeu um novo pedido de orçamento através do Hivex Marketplace:</p>
        <table style="width:100%;border-collapse:collapse;margin:14px 0">
          <tr style="background:#f9fafb"><td style="padding:9px 13px;font-weight:700;border:1px solid #e5e7eb;width:32%">Cliente</td><td style="padding:9px 13px;border:1px solid #e5e7eb">${esc(r.client_name)}${r.client_phone ? ' · ' + esc(r.client_phone) : ''}</td></tr>
          <tr><td style="padding:9px 13px;font-weight:700;border:1px solid #e5e7eb">Local</td><td style="padding:9px 13px;border:1px solid #e5e7eb">${esc(r.city || '—')}</td></tr>
${[['Prazo desejado', r.timeline], ['Orçamento indicativo', r.budget_range]].filter(x => x[1]).map(x => `
          <tr><td style="padding:9px 13px;font-weight:700;border:1px solid #e5e7eb">${x[0]}</td><td style="padding:9px 13px;border:1px solid #e5e7eb">${esc(x[1])}</td></tr>`).join('')}
        </table>
        <div style="background:#f9fafb;border:1px solid #e5e7eb;border-radius:8px;padding:14px 18px;margin-bottom:18px"><p style="margin:0;white-space:pre-wrap">${esc(r.description)}</p></div>
        ${reclamada ? `
        <p style="text-align:center;margin:24px 0"><a href="https://www.hivex.pt/?pedidos=recebidos" style="display:inline-block;background:#2563eb;color:#fff;padding:13px 30px;border-radius:8px;text-decoration:none;font-weight:700">Ver e responder na Hivex</a></p>
        <p>Também pode <strong>responder diretamente a este email</strong>: a resposta vai para o cliente (${esc(r.client_email)}).</p>` : `
        <p><strong>Responda diretamente a este email</strong> para enviar a sua proposta ao cliente (${esc(r.client_email)}).</p>
        ${companyReplyCtaHtml({ id: r.company_id, name: r.company_name, created_by: r.created_by })}`}
        <p style="color:#9ca3af;font-size:12px;margin-bottom:0">Recebeu este pedido porque a ${esc(r.company_name)} está na Hivex na área pedida por este cliente. É um pedido do cliente, não publicidade. <a href="${optout}" style="color:#9ca3af">Não quero receber pedidos de orçamento por email</a>.</p>`,
    });
    if (envio === null) throw new Error('nenhum fornecedor de email configurado');
  } catch (e) {
    await pool.query(`UPDATE quote_request_recipients SET status = 'failed' WHERE id = $1`, [r.id]).catch(() => {});
    throw e;
  }
  await pool.query(`UPDATE quote_request_recipients SET status = 'sent', sent_at = NOW() WHERE id = $1`, [r.id]);
  return true;
}
// `empresas` vem da mais próxima para a mais distante
function _respostaPedido(empresas) {
  const km = (c) => Math.max(1, Math.round(c.km));
  return {
    ok: true, notified: empresas.length, maxKm: empresas.length ? km(empresas[empresas.length - 1]) : null,
    empresas: empresas.map(c => ({ id: Number(c.id), name: nomeLegivel(c.name, c.country), city: c.city || null, km: km(c) })),
  };
}
// Reenvio diário dos pedidos que falharam ou ficaram a meio, só dos últimos 2 dias e
// só às mesmas empresas; quem entretanto recusou emails já não recebe.
async function reenviarPedidos() {
  const { rows } = await pool.query(
    `SELECT r.id FROM quote_request_recipients r JOIN companies c ON c.id = r.company_id
      WHERE r.status IN ('failed', 'pending') AND r.attempts < $1
        AND r.created_at BETWEEN NOW() - INTERVAL '48 hours' AND NOW() - INTERVAL '10 minutes'
        AND c.status = 'approved'
        AND NOT EXISTS (SELECT 1 FROM email_optouts o WHERE o.email = lower(trim(r.email)))
      ORDER BY r.id LIMIT 30`, [RFQ_TENTATIVAS]);
  // No máximo 40 s: o mesmo cron ainda tem as outras tarefas do dia
  const fim = Date.now() + 40000;
  let enviados = 0;
  for (const r of rows) {
    if (Date.now() > fim) break;
    try { if (await _enviarPedido(r.id)) enviados++; }
    catch (e) { console.error(`[rfq] reenvio ${r.id}:`, e.message); }
  }
  return { tentados: rows.length, enviados };
}

// POST /api/quote-requests — guest-friendly (name+email) or logged in.
// Broadcasts to the nearest matching companies (same sector, ≤10 companies).
router.post('/quote-requests', optionalAuth, async (req, res, next) => {
  let db = null; // ligação da transação, enquanto estiver aberta
  try {
    const b = req.body || {};
    if (b.website) return res.json({ ok: true, notified: 0 }); // honeypot
    const name  = nomePessoa(req.user ? req.user.name : b.name);
    const email = String((req.user ? req.user.email : b.email) || '').trim().slice(0, 254);
    const phone = String(b.phone || '').trim().slice(0, 40) || null;
    const sector = String(b.sector || '').slice(0, 60);
    const description = (b.description || '').trim().slice(0, 2000);
    const city = (b.city || '').trim().slice(0, 120) || null;
    const lat = b.lat == null ? NaN : Number(b.lat), lng = b.lng == null ? NaN : Number(b.lng);
    let pais = /^[a-z]{2}$/i.test(String(b.country || '')) ? String(b.country).toLowerCase() : null;
    if (pais === 'gb') pais = 'uk';
    const timeline = (b.timeline || '').slice(0, 40) || null;
    const budget = (b.budget_range || '').slice(0, 40) || null;
    // a empresa a quem a pessoa já escreveu não recebe o mesmo pedido outra vez
    const menos = /^\d{1,18}$/.test(String(b.menos || '')) ? String(b.menos) : null;

    if (!name) return res.status(400).json({ error: 'Indique o seu nome' });
    if (!EMAIL_RE.test(email)) return res.status(400).json({ error: 'Indique um email válido' });
    if (!sector) return res.status(400).json({ error: 'Escolha a área de atividade' });
    if (description.length < 20) return res.status(400).json({ error: 'Descreva o trabalho com mais detalhe (mínimo 20 caracteres)' });
    // Sem saber onde é a obra não há "empresas da zona": antes o pedido seguia para
    // as fichas mais antigas, de qualquer sítio. Pede-se a localidade outra vez.
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
      return res.status(422).json({ error: 'Não reconhecemos a localidade. Escreva a cidade, vila ou freguesia.', code: 'LOCAL_DESCONHECIDO' });
    }
    const provada = req.user ? await emailProvado(req.user.id) : false;

    // Pedido e destinatários entram juntos ou não entra nada. Os pedidos do mesmo
    // email passam um de cada vez, para o segundo já ver o primeiro.
    db = await pool.connect();
    await db.query('BEGIN');
    await db.query(`SELECT pg_advisory_xact_lock(hashtext('rfq'), hashtext(lower($1)))`, [email]);
    const recusa = async (codigo, error) => { await db.query('ROLLBACK'); return res.status(codigo).json({ error }); };

    // O mesmo pedido outra vez em 10 minutos (rede lenta, segundo toque): a resposta
    // é a do primeiro e as empresas não recebem outro email.
    const { rows: iguais } = await db.query(
      `SELECT id FROM quote_requests
        WHERE lower(client_email) = lower($1) AND sector = $2 AND description = $3 AND city IS NOT DISTINCT FROM $4
          AND created_at > NOW() - INTERVAL '10 minutes' ORDER BY id DESC LIMIT 1`, [email, sector, description, city]);
    if (iguais[0]) {
      const { rows: ja } = await db.query(
        `SELECT c.id, c.name, c.city, c.country,
                6371 * acos(least(1, greatest(-1, sin(radians($2::float8)) * sin(radians(c.lat::float8))
                  + cos(radians($2::float8)) * cos(radians(c.lat::float8)) * cos(radians(c.lng::float8 - $3::float8))))) AS km
           FROM quote_request_recipients r JOIN companies c ON c.id = r.company_id
          WHERE r.request_id = $1 ORDER BY km, c.id`, [iguais[0].id, lat, lng]);
      await db.query('COMMIT');
      return res.status(200).json({ ..._respostaPedido(ja), repetido: true });
    }

    // Limites na BD (os de IP contam-se em cada instância): cada pedido envia até 11 emails
    const { rows: hoje } = await db.query(
      `SELECT COUNT(*) FILTER (WHERE lower(client_email) = lower($1))::int AS meus,
              COUNT(*) FILTER (WHERE client_user_id IS NULL OR client_user_id NOT IN (SELECT id FROM users WHERE email_proven_at IS NOT NULL))::int AS todos
         FROM quote_requests WHERE created_at > NOW() - INTERVAL '24 hours' AND notified_count > 0`, [email]);
    if (hoje[0].meus >= 8) return await recusa(429, 'Já fez vários pedidos hoje. Tente novamente amanhã.');
    if (!provada && hoje[0].todos >= 300) return await recusa(429, 'Estamos a receber demasiados pedidos. Tente novamente mais tarde.');

    const { rows: reqRows } = await db.query(
      `INSERT INTO quote_requests (client_user_id, client_name, client_email, client_phone, sector, description, city, lat, lng, timeline, budget_range)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
      [req.user ? req.user.id : null, name, email, phone, sector, description, city,
       lat, lng, timeline, budget]
    );
    const requestId = reqRows[0].id;

    // Destinatários: a mesma regra dos convites dos concursos (decisão do dono,
    // 2026-10-30) — fichas geridas pela própria empresa ou empresas PT com NIF
    // de pessoa coletiva, nunca quem recusou emails (email_optouts). As 10 mais
    // próximas; um só email por endereço.
    // Distância (2026-12-20): até 50 km e no mesmo país; se houver menos de 3, até
    // 100 km. Nas ilhas fica nos 50 km (mais do que isso é outra ilha). Antes não
    // havia limite e o pedido podia ir para empresas a centenas de km.
    const { SQL_CONVIDAVEL } = require('./tenders');
    const areas = AREAS_IRMAS.find(g => g.includes(sector)) || [sector];
    const ilhas = lng < -15 && lng > -32 && lat > 32 && lat < 40.5;
    const { rows: matches } = await db.query(
      `SELECT * FROM (
        SELECT c.id, c.name, c.city, c.country, lower(trim(c.email)) AS email, c.created_by,
               6371 * acos(least(1, greatest(-1, sin(radians($2::float8)) * sin(radians(c.lat::float8))
                 + cos(radians($2::float8)) * cos(radians(c.lat::float8)) * cos(radians(c.lng::float8 - $3::float8))))) AS km
         FROM companies c
        WHERE c.status = 'approved' AND coalesce(trim(c.email), '') <> ''
          AND c.lat BETWEEN $2::float8 - 1 AND $2::float8 + 1 AND c.lng IS NOT NULL
          AND ($4::text IS NULL OR lower(coalesce(c.country, 'pt')) = $4)
          AND (c.sector = ANY($1::text[]) OR c.sectors && $1::text[])
          AND ($6::bigint IS NULL OR lower(trim(c.email)) IS DISTINCT FROM (SELECT lower(trim(e.email)) FROM companies e WHERE e.id = $6))
          AND NOT EXISTS (SELECT 1 FROM email_optouts o WHERE o.email = lower(trim(c.email)))
          AND ${SQL_CONVIDAVEL}
        ) p WHERE p.km <= $5 ORDER BY p.km, p.id LIMIT 40`,
      [areas, lat, lng, pais, ilhas ? 50 : 100, menos]
    );
    const vistos = new Set();
    const picked = [];
    for (const c of matches) {
      if (!EMAIL_RE.test(c.email) || vistos.has(c.email)) continue;
      vistos.add(c.email);
      if (c.km > 50 && picked.length >= 3) break;
      picked.push(c);
      if (picked.length >= 10) break;
    }
    const resposta = _respostaPedido(picked), maxKm = resposta.maxKm;
    if (picked.length) {
      const { rows: envios } = await db.query(
        `INSERT INTO quote_request_recipients (request_id, company_id, email)
         SELECT $1, unnest($2::bigint[]), unnest($3::text[]) RETURNING id, company_id`,
        [requestId, picked.map(c => c.id), picked.map(c => c.email)]);
      for (const c of picked) c.envio = envios.find(e => String(e.company_id) === String(c.id)).id;
    }
    await db.query(`UPDATE quote_requests SET notified_count = $1 WHERE id = $2`, [picked.length, requestId]);
    await db.query('COMMIT');
    db.release(); db = null;

    for (const co of picked) {
      const reclamada = co.created_by != null && Number(co.created_by) !== 7;
      deferEmail(() => _enviarPedido(co.envio), `RFQ ${requestId} → company ${co.id}`);
      // Aviso no telemóvel de quem gere a ficha (Web Push; FCM na app nativa
      // quando estiver configurado) — quem responde primeiro costuma ganhar
      if (reclamada) {
        deferEmail(() => pushToUser(co.created_by, 'Novo pedido de orçamento',
          `${name}${city ? ' · ' + city : ''}: ${description.slice(0, 90)}`, { url: '/?pedidos=recebidos' }),
        `push RFQ ${requestId} → company ${co.id}`);
      }
    }

    // Confirmation to the client (sem empresas para avisar, o ecrã já o diz).
    if (picked.length) {
      deferEmail(() => sendBrandedEmail({
        to: email,
        subject: '[Hivex] O seu pedido de orçamento foi enviado',
        title: 'Hivex — Pedido de orçamento enviado',
        bodyHtml: `
          <p>Olá ${esc(name)},</p>
          <p>O seu pedido de orçamento foi enviado a <strong>${picked.length} empresa${picked.length === 1 ? '' : 's'}</strong> até ${maxKm} km ${city ? 'de ' + esc(city) : 'do local indicado'}. As empresas respondem para o seu email ou por mensagem na Hivex (em «As minhas mensagens», se tiver conta com este email).</p>
          <div style="background:#f9fafb;border:1px solid #e5e7eb;border-radius:8px;padding:14px 18px"><p style="margin:0;white-space:pre-wrap">${esc(description)}</p></div>
          <p style="text-align:center;margin:24px 0 8px"><a href="https://www.hivex.pt/?pedidos=orcamentos" style="display:inline-block;background:#2563eb;color:#fff;padding:12px 26px;border-radius:8px;text-decoration:none;font-weight:700">Ver a que empresas foi e quem já respondeu</a></p>
          <p style="color:#6b7280;font-size:13px;margin:0;text-align:center">Entre na Hivex com este email; o pedido aparece em «Os meus orçamentos».</p>`,
      }), `RFQ ${requestId} confirmation`);
    }

    res.status(201).json(resposta);
  } catch (e) {
    if (db) await db.query('ROLLBACK').catch(() => {});
    next(e);
  } finally { if (db) db.release(); }
});

// GET /api/quote-requests/mine — "Os meus orçamentos": os pedidos do cliente
// com sessão (pela conta ou pelo email da conta, para os feitos antes de
// entrar), a que empresas foram e quais já responderam pela Hivex (registado
// no pedido quando a empresa responde pelo chat; antes disso, uma mensagem da
// empresa para este email depois do pedido). Os pedidos de antes de
// 2026-10-30 não têm destinatários guardados: só o número. `no_chat`: o
// pedido foi feito com o email da conta, por isso as respostas estão em
// «As minhas mensagens» (com outro email, só por email).
router.get('/quote-requests/mine', requireAuth, async (req, res, next) => {
  try {
    res.set('Cache-Control', 'private, no-store');
    const { rows: me } = await pool.query(`SELECT email, email_proven_at IS NOT NULL AS provado FROM users WHERE id = $1`, [req.user.id]);
    if (!me[0]) return res.status(401).json({ error: 'Sessão inválida' });
    const { rows: pedidos } = await pool.query(
      `SELECT id, sector, description, city, timeline, budget_range, notified_count, created_at,
              lower(client_email) = lower($2) AS no_chat
         FROM quote_requests
        WHERE (client_user_id = $1 OR ($3 AND lower(client_email) = lower($2)))
          AND created_at > NOW() - INTERVAL '12 months'
        ORDER BY created_at DESC LIMIT 50`, [req.user.id, me[0].email, me[0].provado]);
    if (!pedidos.length) return res.json([]);
    const { rows: dest } = await pool.query(
      `SELECT r.request_id, r.company_id, c.name, c.city, c.country,
              COALESCE(r.replied_at, (SELECT MIN(m.created_at) FROM messages m
                WHERE m.company_id = r.company_id AND m.sender = 'company'
                  AND lower(m.client_email) = lower(q.client_email)
                  AND m.created_at >= r.created_at)) AS respondeu_em
         FROM quote_request_recipients r
         JOIN quote_requests q ON q.id = r.request_id
         JOIN companies c ON c.id = r.company_id
        WHERE r.request_id = ANY($1::bigint[])`, [pedidos.map(p => p.id)]);
    const porPedido = new Map();
    for (const d of dest) {
      const k = String(d.request_id);
      if (!porPedido.has(k)) porPedido.set(k, []);
      porPedido.get(k).push({
        id: Number(d.company_id), name: nomeLegivel(d.name, d.country), city: d.city || null,
        respondeu_em: d.respondeu_em || null,
      });
    }
    res.json(pedidos.map(p => {
      const empresas = (porPedido.get(String(p.id)) || [])
        .sort((a, b) => (!!b.respondeu_em - !!a.respondeu_em) || a.name.localeCompare(b.name, 'pt'));
      return {
        id: Number(p.id), sector: p.sector, description: p.description, city: p.city,
        timeline: p.timeline, budget: p.budget_range, created_at: p.created_at,
        notified: Number(p.notified_count) || empresas.length, no_chat: !!p.no_chat, empresas,
      };
    }));
  } catch (e) { next(e); }
});

// ── CHAT (empresa ↔ cliente, com documentos; retenção 90 dias) ────────────────
// GET /api/messages/company/:companyId — owner/admin reads the company inbox.
router.get('/messages/company/:companyId', requireAuth, async (req, res, next) => {
  try {
    purgeExpiredMessages();
    const { rows: co } = await pool.query(`SELECT id, created_by FROM companies WHERE id = $1`, [req.params.companyId]);
    if (!co[0]) return res.status(404).json({ error: 'Empresa não encontrada' });
    if (co[0].created_by !== req.user.id) await ensureAdminFlag(req);
    if (!req.user.is_admin && co[0].created_by !== req.user.id) {
      return res.status(403).json({ error: 'Sem permissão' });
    }
    const { rows } = await pool.query(
      `SELECT id, sender, client_name, client_email, body, read_at, created_at
         FROM messages WHERE company_id = $1 ORDER BY created_at DESC LIMIT 200`,
      [req.params.companyId]
    );
    await attachFileMeta(rows);
    // Mark client messages as read once the owner opens the inbox. Com
    // ?marcar=0 o frontend marca só a conversa que abre (POST .../read): os
    // "Pedidos de clientes" contam as novas por cliente.
    if (req.query.marcar !== '0') {
      pool.query(`UPDATE messages SET read_at = NOW() WHERE company_id = $1 AND sender = 'client' AND read_at IS NULL`, [req.params.companyId]).catch(() => {});
    }
    res.json(rows);
  } catch (e) { next(e); }
});

// POST /api/messages/company/:companyId/read — o dono abriu a conversa com UM
// cliente: só as mensagens desse cliente ficam lidas.
router.post('/messages/company/:companyId(\\d+)/read', requireAuth, async (req, res, next) => {
  try {
    const email = String((req.body && req.body.clientEmail) || '').trim().toLowerCase();
    if (!EMAIL_RE.test(email)) return res.status(400).json({ error: 'Cliente inválido' });
    const { rows: co } = await pool.query(`SELECT id, created_by FROM companies WHERE id = $1`, [req.params.companyId]);
    if (!co[0]) return res.status(404).json({ error: 'Empresa não encontrada' });
    if (co[0].created_by !== req.user.id) await ensureAdminFlag(req);
    if (!req.user.is_admin && co[0].created_by !== req.user.id) {
      return res.status(403).json({ error: 'Sem permissão' });
    }
    const { rowCount } = await pool.query(
      `UPDATE messages SET read_at = NOW()
        WHERE company_id = $1 AND sender = 'client' AND read_at IS NULL AND lower(client_email) = $2`,
      [co[0].id, email]);
    res.json({ ok: true, lidas: rowCount });
  } catch (e) { next(e); }
});

// POST /api/messages/company/:companyId/reply — owner replies to a client
// (stored in the thread + optional documents + relayed by email).
router.post('/messages/company/:companyId/reply', requireAuth, async (req, res, next) => {
  try {
    const { clientEmail, body, clientName } = req.body || {};
    const files = validateChatFiles(req.body && req.body.files);
    const text = (body || '').trim();
    // Nome do cliente na conversa (resposta a um pedido de orçamento: ainda
    // não há mensagens dele de onde o tirar)
    const nome = String(clientName || '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, 120) || null;
    if (!EMAIL_RE.test(clientEmail || '')) return res.status(400).json({ error: 'Cliente inválido' });
    if (text.length < 2 && !files.length) return res.status(400).json({ error: 'Mensagem vazia' });
    const { rows: co } = await pool.query(`SELECT id, name, email, created_by, status FROM companies WHERE id = $1`, [req.params.companyId]);
    if (!co[0]) return res.status(404).json({ error: 'Empresa não encontrada' });
    if (co[0].created_by !== req.user.id) await ensureAdminFlag(req);
    if (!req.user.is_admin && co[0].created_by !== req.user.id) {
      return res.status(403).json({ error: 'Sem permissão' });
    }
    if (co[0].status !== 'approved') return res.status(403).json({ error: 'A ficha ainda não está publicada.' });
    // Só se responde a quem falou primeiro com esta empresa (mensagem ou pedido de
    // orçamento): senão isto enviava emails em nome da Hivex para qualquer endereço.
    const { rows: conhece } = await pool.query(
      `SELECT EXISTS (SELECT 1 FROM messages WHERE company_id = $1 AND sender = 'client' AND lower(client_email) = lower($2))
           OR EXISTS (SELECT 1 FROM quote_request_recipients r JOIN quote_requests q ON q.id = r.request_id
                       WHERE r.company_id = $1 AND lower(q.client_email) = lower($2)) AS sim,
              (SELECT COUNT(*) FROM messages WHERE company_id = $1 AND sender = 'company'
                  AND created_at > NOW() - INTERVAL '24 hours')::int AS hoje,
              (SELECT COUNT(DISTINCT lower(client_email)) FROM messages WHERE company_id = $1 AND sender = 'company'
                  AND created_at > NOW() - INTERVAL '24 hours' AND lower(client_email) <> lower($2))::int AS pessoas,
              EXISTS (SELECT 1 FROM users WHERE lower(email) = lower($2) AND email_proven_at IS NOT NULL) AS provado,
              (SELECT COUNT(*) FROM messages m WHERE m.company_id = $1 AND m.sender = 'company' AND lower(m.client_email) = lower($2)
                  AND m.created_at > coalesce((SELECT max(created_at) FROM messages WHERE company_id = $1 AND sender = 'client'
                                                AND lower(client_email) = lower($2)), 'epoch'))::int AS seguidas`, [co[0].id, clientEmail]);
    if (!conhece[0].sim) return res.status(403).json({ error: 'Só pode responder a clientes que contactaram esta empresa pela Hivex.' });
    if (conhece[0].hoje >= 200) return res.status(429).json({ error: 'Limite diário de mensagens atingido.' });
    // Um "cliente" pode ser a própria empresa a escrever-se com o email de outra
    // pessoa: sem email provado, as respostas esperam que o cliente volte a escrever.
    if (!conhece[0].provado && conhece[0].seguidas >= 3) {
      return res.status(429).json({ error: 'Já enviou 3 mensagens seguidas. Aguarde a resposta do cliente.' });
    }
    if (conhece[0].pessoas >= 30 && !conhece[0].seguidas) {
      const { rows: ja } = await pool.query(
        `SELECT 1 FROM messages WHERE company_id = $1 AND sender = 'company' AND lower(client_email) = lower($2)
            AND created_at > NOW() - INTERVAL '24 hours' LIMIT 1`, [co[0].id, clientEmail]);
      if (!ja.length) return res.status(429).json({ error: 'Limite diário de clientes atingido.' });
    }
    const { rows: ins } = await pool.query(
      `INSERT INTO messages (company_id, sender, client_email, client_name, body) VALUES ($1, 'company', $2, $3, $4) RETURNING id`,
      [co[0].id, clientEmail, nome, text.slice(0, 4000)]
    );
    await saveChatFiles(ins[0].id, files);
    // "Os meus orçamentos": a resposta fica registada nos pedidos deste cliente
    // a esta empresa (as mensagens apagam-se aos 90 dias, os pedidos aos 12 meses)
    await pool.query(
      `UPDATE quote_request_recipients r SET replied_at = NOW()
         FROM quote_requests q
        WHERE q.id = r.request_id AND r.company_id = $1 AND r.replied_at IS NULL
          AND lower(q.client_email) = lower($2)`,
      [co[0].id, clientEmail]).catch(e => console.error('[rfq] resposta:', e.message));
    // push web/nativo para o cliente (se tiver conta e subscrições)
    pool.query(`SELECT id FROM users WHERE lower(email) = lower($1) AND email_proven_at IS NOT NULL`, [clientEmail])
      .then(r => { if (r.rows[0]) pushToUser(r.rows[0].id, co[0].name, text.slice(0, 120) || '📎 Documento', { url: '/' }); })
      .catch(() => {});
    deferEmail(() => sendBrandedEmail({
      to: clientEmail,
      replyTo: co[0].email || undefined,
      subject: `[Hivex] Resposta de ${co[0].name}`,
      title: `Hivex — ${co[0].name} respondeu`,
      bodyHtml: `<div style="background:#f9fafb;border:1px solid #e5e7eb;border-radius:8px;padding:14px 18px"><p style="margin:0;white-space:pre-wrap">${esc(text)}</p></div>
        ${files.length ? `<p style="margin-top:12px;color:#374151">📎 ${files.length} documento(s) anexado(s) — abra a conversa em hivex.pt para transferir.</p>` : ''}
        <p style="margin-top:16px">Pode responder diretamente a este email ou na sua área de mensagens em hivex.pt.</p>`,
    }), `inbox reply (company ${co[0].id})`);
    res.status(201).json({ ok: true, id: ins[0].id });
  } catch (e) { next(e); }
});

// POST /api/messages/company/:companyId/client — logged-in CLIENT writes to a
// company thread (identity = the session's email; documents optional).
router.post('/messages/company/:companyId/client', requireAuth, async (req, res, next) => {
  try {
    const files = validateChatFiles(req.body && req.body.files);
    const text = String(req.body && req.body.body || '').trim();
    if (text.length < 2 && !files.length) return res.status(400).json({ error: 'Mensagem vazia' });
    const { rows: me } = await pool.query(`SELECT id, name, email FROM users WHERE id = $1`, [req.user.id]);
    if (!me[0]) return res.status(401).json({ error: 'Sessão inválida' });
    const { rows: co } = await pool.query(
      `SELECT id, name, email, created_by FROM companies WHERE id = $1 AND status = 'approved'`, [req.params.companyId]);
    if (!co[0]) return res.status(404).json({ error: 'Empresa não encontrada' });
    // Throttle leve, resistente a serverless: máx. 60 mensagens/dia por conta.
    const { rows: cnt } = await pool.query(
      `SELECT COUNT(*)::int AS n FROM messages
        WHERE sender = 'client' AND lower(client_email) = lower($1)
          AND created_at > NOW() - interval '24 hours'`, [me[0].email]);
    if (cnt[0].n >= 60) return res.status(429).json({ error: 'Limite diário de mensagens atingido.' });
    const { rows: ins } = await pool.query(
      `INSERT INTO messages (company_id, sender, client_user_id, client_name, client_email, body)
       VALUES ($1, 'client', $2, $3, $4, $5) RETURNING id`,
      [co[0].id, me[0].id, me[0].name || null, me[0].email, text.slice(0, 4000)]
    );
    await saveChatFiles(ins[0].id, files);
    if (co[0].created_by) {
      pushToUser(co[0].created_by, (me[0].name || 'Cliente') + ' → ' + co[0].name,
        text.slice(0, 120) || '📎 Documento', { url: '/' });
    }
    if (co[0].email) {
      deferEmail(() => sendBrandedEmail({
        to: co[0].email,
        replyTo: me[0].email,
        subject: `[Hivex] Nova mensagem de ${me[0].name || me[0].email}`,
        title: `Hivex — nova mensagem para ${co[0].name}`,
        bodyHtml: `<div style="background:#f9fafb;border:1px solid #e5e7eb;border-radius:8px;padding:14px 18px"><p style="margin:0;white-space:pre-wrap">${esc(text)}</p></div>
          ${files.length ? `<p style="margin-top:12px;color:#374151">📎 ${files.length} documento(s) anexado(s) — abra a conversa em hivex.pt para transferir.</p>` : ''}
          ${companyReplyCtaHtml(co[0])}
          <p style="margin-top:8px;color:#6b7280;font-size:13px">Também pode responder diretamente a este email.</p>`,
      }), `chat client msg (company ${co[0].id})`);
    }
    res.status(201).json({ ok: true, id: ins[0].id });
  } catch (e) { next(e); }
});

// GET /api/messages/mine — conversas do CLIENTE com sessão iniciada.
router.get('/messages/mine', requireAuth, requireEmailProvado, async (req, res, next) => {
  try {
    purgeExpiredMessages();
    const { rows: me } = await pool.query(`SELECT email FROM users WHERE id = $1`, [req.user.id]);
    if (!me[0]) return res.status(401).json({ error: 'Sessão inválida' });
    const { rows } = await pool.query(
      `SELECT m.company_id,
              MAX(c.name)  AS company_name,
              MAX(c.emoji) AS company_emoji,
              MAX(m.created_at) AS last_at,
              (ARRAY_AGG(m.body ORDER BY m.created_at DESC))[1] AS last_body,
              COUNT(*) FILTER (WHERE m.sender = 'company' AND m.read_at IS NULL)::int AS unread
         FROM messages m JOIN companies c ON c.id = m.company_id
        WHERE lower(m.client_email) = lower($1)
        GROUP BY m.company_id
        ORDER BY MAX(m.created_at) DESC
        LIMIT 100`, [me[0].email]);
    res.json(rows);
  } catch (e) { next(e); }
});

// GET /api/messages/thread/:companyId — a conversa do cliente com uma empresa.
router.get('/messages/thread/:companyId', requireAuth, requireEmailProvado, async (req, res, next) => {
  try {
    purgeExpiredMessages();
    const { rows: me } = await pool.query(`SELECT email FROM users WHERE id = $1`, [req.user.id]);
    if (!me[0]) return res.status(401).json({ error: 'Sessão inválida' });
    const { rows } = await pool.query(
      `SELECT id, sender, client_name, body, read_at, created_at
         FROM messages
        WHERE company_id = $1 AND lower(client_email) = lower($2)
        ORDER BY created_at ASC LIMIT 200`,
      [req.params.companyId, me[0].email]);
    await attachFileMeta(rows);
    pool.query(
      `UPDATE messages SET read_at = NOW()
        WHERE company_id = $1 AND lower(client_email) = lower($2)
          AND sender = 'company' AND read_at IS NULL`,
      [req.params.companyId, me[0].email]).catch(() => {});
    res.json(rows);
  } catch (e) { next(e); }
});

// GET /api/messages/file/:fileId — download de um documento (só participantes).
router.get('/messages/file/:fileId', requireAuth, async (req, res, next) => {
  try {
    const { rows } = await pool.query(
      `SELECT mf.filename, mf.mime, mf.data, m.client_email, c.created_by
         FROM message_files mf
         JOIN messages m ON m.id = mf.message_id
         JOIN companies c ON c.id = m.company_id
        WHERE mf.id = $1`, [req.params.fileId]);
    const f = rows[0];
    if (!f) return res.status(404).json({ error: 'Documento não encontrado (a retenção é de 90 dias).' });
    const { rows: me } = await pool.query(`SELECT email, is_admin, email_proven_at FROM users WHERE id = $1`, [req.user.id]);
    const isClient = me[0] && me[0].email_proven_at && me[0].email && f.client_email &&
      me[0].email.toLowerCase() === f.client_email.toLowerCase();
    const isOwner = String(f.created_by) === String(req.user.id);
    if (!isClient && !isOwner && !(me[0] && me[0].is_admin)) {
      return res.status(403).json({ error: 'Sem permissão' });
    }
    res.json({ filename: f.filename, mime: f.mime, data: f.data });
  } catch (e) { next(e); }
});

// GET /api/messages/purge — alvo do cron diário do Vercel (retenção 90 dias).
// Aceita apenas invocações do próprio cron (header) ou com o CRON_SECRET.
router.get('/messages/purge', async (req, res) => {
  if (!eCron(req)) return res.status(401).json({ error: 'unauthorized' });
  await purgeExpiredMessages();
  // O mesmo cron diário envia os pedidos de avaliação (sem um cron novo no
  // vercel.json — não mexe no limite de crons do plano).
  let pedidos = null;
  try { pedidos = await sendReviewRequests(); } catch (e) { console.error('[review-requests]', e.message); }
  // Pedidos de orçamento cujo email a uma empresa falhou
  let orcamentosReenviados = null;
  try { orcamentosReenviados = await reenviarPedidos(); } catch (e) { console.error('[rfq] reenvio:', e.message); }
  // Concursos: resumos de prazo, convites por enviar e retenção dos anexos.
  let concursos = null;
  try { concursos = await require('./tenders').manutencaoConcursos(); } catch (e) { console.error('[concursos] manutenção:', e.message); }
  // Marketplace (anúncios de trabalhos): aviso de fim de prazo, retenção das fotos e documentos.
  let obras = null;
  try { obras = await require('./obras').manutencaoObras(); } catch (e) { console.error('[obras] manutenção:', e.message); }
  // Retenção: pedidos de orçamento apagados 12 meses depois (os destinatários e
  // as respostas antigas saem em cascata) — política de privacidade, 5.3
  let orcamentosApagados = null;
  try { orcamentosApagados = await purgeQuoteRequests(); } catch (e) { console.error('[rfq] retenção:', e.message); }
  // Retenção: códigos de acesso. O código vale 10 minutos e os contadores de
  // envio 1 hora; depois disso a linha só guardava o email de quem o pediu.
  let codigosApagados = null;
  try { codigosApagados = await purgeLoginCodes(); } catch (e) { console.error('[auth] retenção dos códigos:', e.message); }
  res.json({ ok: true, pedidosAvaliacao: pedidos, orcamentosReenviados, concursos, obras, orcamentosApagados, codigosApagados });
});
async function purgeQuoteRequests() {
  const r = await pool.query(`DELETE FROM quote_requests WHERE created_at < NOW() - INTERVAL '12 months'`);
  if (r.rowCount) console.log(`[rfq] retenção: ${r.rowCount} pedidos de orçamento apagados (12 meses)`);
  return r.rowCount || 0;
}
async function purgeLoginCodes() {
  const r = await pool.query(`DELETE FROM login_codes WHERE last_sent_at < NOW() - INTERVAL '1 day'`);
  if (r.rowCount) console.log(`[auth] retenção: ${r.rowCount} códigos de acesso apagados (1 dia)`);
  return r.rowCount || 0;
}

// ── PEDIDOS DE AVALIAÇÃO ──────────────────────────────────────────────────────
// Depois de uma interação real pela Hivex, o cliente recebe UM email a
// convidá-lo a avaliar a empresa. Três origens, por esta ordem de prioridade
// (com o teto, as interações mais fortes passam à frente):
//  - concurso: quem lançou o concurso aceitou a proposta da empresa
//    (tender_proposals.status = 'accepted') — ~3 semanas depois da decisão,
//    para tenders.owner_email; concursos de teste nunca;
//  - orçamento: a empresa respondeu pela Hivex (mensagem da empresa para o
//    email do cliente) a um pedido de orçamento que lhe chegou
//    (quote_request_recipients) — ~10 dias depois da resposta;
//  - contacto: o cliente escreveu à empresa com sessão numa conta com o email já
//    provado — ~7 dias depois. O formulário sem sessão aceita qualquer email, e a
//    Hivex não envia pedidos a um endereço que alguém escreveu e ninguém provou
//    (decisão do dono, 2026-11-02).
// Regras: um só pedido por (empresa, email), seja qual for a origem; cada
// origem tem uma janela de 7 dias (nunca "acorda" interações antigas de uma
// vez; o que o teto deixar para trás segue no dia seguinte); enquanto uma
// proposta aceite não fizer 3 semanas, as mensagens com essa empresa não
// antecipam o pedido (a obra mal começou); nada se já avaliou essa empresa,
// se recusou estes emails (opt-out) ou se o email é da própria empresa; teto
// por corrida porque o SMTP (Gmail, ~500 destinatários/dia) é partilhado com
// os emails essenciais (recuperação de palavra-passe, mensagens).
const REVIEW_REQ_CAP = 60;
function _optoutToken(email) {
  return crypto.createHmac('sha256', String(process.env.JWT_SECRET || 'hivex-optout'))
    .update('optout:' + String(email).toLowerCase()).digest('hex').slice(0, 32);
}
// Token do link "Avaliar" (?prova=): só quem recebeu o email o tem. A
// avaliação feita com sessão nesse email leva-o e o servidor dá o email como
// provado (routes/reviews.js). O link não leva o email: a página tem
// publicidade, e o index.html tira o token do endereço logo ao abrir.
function _provaEmailToken(email) {
  return crypto.createHmac('sha256', String(process.env.JWT_SECRET || 'hivex-prova'))
    .update('prova-email:' + String(email).toLowerCase().trim()).digest('hex').slice(0, 32);
}
// Texto de cada origem (co já escapado): português + uma linha em inglês.
function _textoPedidoAvaliacao(r, co, link) {
  if (r.origem === 'concurso') {
    return {
      assunto: `Como está a correr com ${r.company_name}?`,
      titulo: 'Como está a correr?',
      abertura: `Há cerca de três semanas aceitou, num concurso na Hivex, a proposta da <strong>${co}</strong>${r.referencia ? ` para «${esc(r.referencia)}»` : ''}. Como está a correr?`,
      porque: 'Como aceitou a proposta da empresa num concurso na Hivex',
      nota: '<p>Se o trabalho ainda não terminou, pode avaliar mais tarde com este mesmo botão.</p>',
      ingles: `About three weeks ago you accepted ${co}’s proposal in a Hivex tender — <a href="${link}" style="color:#f97316">tell us how it’s going</a>.`,
    };
  }
  if (r.origem === 'orcamento') {
    return {
      assunto: `Como correu com ${r.company_name}?`,
      titulo: 'Como correu?',
      abertura: `Há cerca de 10 dias, a <strong>${co}</strong> respondeu pela Hivex ao seu pedido de orçamento. Como correu?`,
      porque: 'Como a empresa lhe respondeu pela Hivex',
      nota: '',
      ingles: `About 10 days ago ${co} answered your quote request on Hivex — <a href="${link}" style="color:#f97316">tell us how it went</a>.`,
    };
  }
  return {
    assunto: `Como correu com ${r.company_name}?`,
    titulo: 'Como correu?',
    abertura: `Há cerca de uma semana contactou a <strong>${co}</strong> através da Hivex. Como correu?`,
    porque: 'Como contactou a empresa pela Hivex',
    nota: '',
    ingles: `About a week ago you contacted ${co} through Hivex — <a href="${link}" style="color:#f97316">tell us how it went</a>.`,
  };
}
async function sendReviewRequests() {
  const { rows } = await pool.query(`
    WITH cand AS (
      SELECT 1 AS prio, 'concurso' AS origem, i.company_id, lower(trim(t.owner_email)) AS email,
             t.owner_name AS client_name, t.title AS referencia, p.decided_at AS quando
        FROM tender_proposals p
        JOIN tenders t ON t.id = p.tender_id AND NOT t.is_test
        JOIN tender_invites i ON i.id = p.invite_id
       WHERE p.status = 'accepted'
         AND p.decided_at BETWEEN NOW() - INTERVAL '28 days' AND NOW() - INTERVAL '21 days'
      UNION ALL
      -- respondido = a empresa escreveu a este cliente pela Hivex depois do
      -- pedido (o mesmo critério da lista "Pedidos de clientes")
      SELECT 2, 'orcamento', r.company_id, lower(trim(q.client_email)), q.client_name, NULL, m.created_at
        FROM quote_request_recipients r
        JOIN quote_requests q ON q.id = r.request_id
        JOIN messages m ON m.company_id = r.company_id AND m.sender = 'company'
                       AND lower(m.client_email) = lower(q.client_email)
                       AND m.created_at >= r.created_at
       WHERE m.created_at BETWEEN NOW() - INTERVAL '17 days' AND NOW() - INTERVAL '10 days'
      UNION ALL
      SELECT 3, 'contacto', m.company_id, lower(trim(m.client_email)), m.client_name, NULL, m.created_at
        FROM messages m
        JOIN users u ON u.id = m.client_user_id
                    AND lower(trim(u.email)) = lower(trim(m.client_email))
                    AND u.email_proven_at <= m.created_at
       WHERE m.sender = 'client'
         AND m.created_at BETWEEN NOW() - INTERVAL '14 days' AND NOW() - INTERVAL '7 days'
    )
    SELECT * FROM (
      SELECT DISTINCT ON (k.company_id, k.email) k.*, c.name AS company_name
        FROM cand k
        JOIN companies c ON c.id = k.company_id AND c.status = 'approved'
       WHERE k.email <> '' AND k.email IS DISTINCT FROM lower(trim(c.email))
         AND NOT EXISTS (SELECT 1 FROM users u WHERE u.id = c.created_by AND lower(u.email) = k.email)
         AND NOT EXISTS (SELECT 1 FROM review_requests rr WHERE rr.company_id = k.company_id AND rr.email = k.email)
         AND NOT EXISTS (SELECT 1 FROM email_optouts o WHERE o.email = k.email)
         AND NOT EXISTS (SELECT 1 FROM reviews rv JOIN users u ON u.id = rv.user_id
                          WHERE rv.company_id = k.company_id AND lower(u.email) = k.email)
         AND (k.origem = 'concurso' OR NOT EXISTS (
               SELECT 1 FROM tender_proposals p
                 JOIN tenders t ON t.id = p.tender_id AND NOT t.is_test
                 JOIN tender_invites i ON i.id = p.invite_id
                WHERE i.company_id = k.company_id AND lower(trim(t.owner_email)) = k.email
                  AND p.status = 'accepted' AND p.decided_at > NOW() - INTERVAL '21 days'))
       ORDER BY k.company_id, k.email, k.prio, k.quando
    ) x
    ORDER BY prio, quando
    LIMIT $1`, [REVIEW_REQ_CAP]);
  let enviados = 0;
  const porOrigem = { concurso: 0, orcamento: 0, contacto: 0 };
  for (const r of rows) {
    // Reserva antes de enviar: se o envio falhar não se repete amanhã
    // (um pedido a menos é melhor do que dois iguais).
    const ins = await pool.query(
      `INSERT INTO review_requests (company_id, email) VALUES ($1, $2)
       ON CONFLICT DO NOTHING RETURNING 1`, [r.company_id, r.email]);
    if (!ins.rows[0]) continue;
    const link = `https://www.hivex.pt/?company=${r.company_id}&review=1&prova=${_provaEmailToken(r.email)}`;
    const optout = `https://www.hivex.pt/api/reviews/optout?e=${encodeURIComponent(r.email)}&t=${_optoutToken(r.email)}`;
    const co = esc(r.company_name || '');
    const txt = _textoPedidoAvaliacao(r, co, link);
    try {
      await sendBrandedEmail({
        to: r.email,
        subject: txt.assunto,
        title: txt.titulo,
        headers: {
          'List-Unsubscribe': `<${optout}>`,
          'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
        },
        bodyHtml: `
    <p style="margin-top:0">Olá${r.client_name ? ' ' + esc(r.client_name) : ''},</p>
    <p>${txt.abertura}</p>
    <p>A sua avaliação ajuda outras pessoas a escolher bem. ${txt.porque}, a avaliação que fizer com este email fica marcada como <strong>contacto verificado</strong>.</p>
    ${txt.nota}
    <p style="text-align:center;margin:26px 0">
      <a href="${link}" style="display:inline-block;background:#f97316;color:#fff;padding:14px 34px;border-radius:8px;text-decoration:none;font-weight:700;font-size:15px">Avaliar ${co} →</a>
    </p>
    <p style="color:#6b7280;font-size:13px">${txt.ingles}</p>
    <p style="color:#9ca3af;font-size:12px;margin-bottom:0">Este é o único pedido de avaliação que enviamos sobre esta empresa. <a href="${optout}" style="color:#9ca3af">Não quero receber pedidos de avaliação</a>.</p>`,
      });
      enviados++;
      porOrigem[r.origem]++;
    } catch (e) {
      console.error('[review-requests] envio falhou (empresa ' + r.company_id + '):', e.message);
    }
  }
  if (rows.length) console.log('[review-requests]', JSON.stringify({ candidatos: rows.length, enviados, porOrigem }));
  return { candidatos: rows.length, enviados, porOrigem };
}

// GET /api/reviews/request-digest — corrida manual (mesma proteção do cron).
router.get('/reviews/request-digest', async (req, res) => {
  if (!eCron(req)) return res.status(401).json({ error: 'unauthorized' });
  try { res.json({ ok: true, ...(await sendReviewRequests()) }); }
  catch (e) { res.status(500).json({ error: e.message }); }
});

// Página dos links "não quero receber" (o mesmo aspeto em todas). O helmet põe
// Referrer-Policy no-referrer e, com ela, o browser envia o POST do botão com
// "Origin: null", que o CORS recusa (500, nada registado); strict-origin faz o
// POST levar a origem www.hivex.pt e nunca põe o email/token no Referer.
function _paginaOptout(res, status, corpo) {
  res.status(status).set({ 'Content-Type': 'text/html; charset=utf-8', 'Referrer-Policy': 'strict-origin' }).send(
    `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">` +
    `<div style="font-family:Arial,sans-serif;max-width:520px;margin:60px auto;padding:0 20px;color:#374151;line-height:1.6">${corpo}` +
    `<p><a href="https://www.hivex.pt" style="color:#f97316">Voltar à Hivex</a></p></div>`);
}
const _BOTAO_CONFIRMAR = `<form method="post"><button type="submit" style="background:#2563eb;color:#fff;border:0;border-radius:8px;padding:12px 22px;font-size:15px;font-weight:700;cursor:pointer">Confirmar</button></form>`;

// /api/reviews/optout — link "não quero receber" dos emails.
//   ?e=&t=  pedidos de avaliação (HMAC do email com JWT_SECRET)
//   ?i=     convites da campanha "reclame a sua ficha" (token aleatório
//           guardado em claim_invites — o script corre fora do Vercel e não
//           partilha o JWT_SECRET de produção)
// Os dois alimentam a mesma email_optouts: quem recusa um tipo de email não
// essencial deixa de receber todos. GET (e HEAD, que o Express entrega ao
// mesmo handler) só mostra a confirmação: os filtros de email abrem os links
// sozinhos e não podem recusar por engano. POST regista: botão da página e
// cancelamento num clique (RFC 8058, cabeçalho List-Unsubscribe-Post), que o
// Gmail/Yahoo fazem no mesmo URL.
async function optout(req, res) {
  const invite = String(req.query.i || '');
  let email = '', ok = false;
  try {
    if (invite) {
      if (/^[a-f0-9]{32}$/.test(invite)) {
        const { rows } = await pool.query(`SELECT email FROM claim_invites WHERE token = $1`, [invite]);
        email = rows[0] ? String(rows[0].email).toLowerCase().trim() : '';
        ok = !!email;
      }
    } else {
      email = String(req.query.e || '').toLowerCase().trim();
      const tok = String(req.query.t || '');
      const esperado = _optoutToken(email);
      ok = !!email && tok.length === esperado.length &&
        crypto.timingSafeEqual(Buffer.from(tok), Buffer.from(esperado));
    }
  } catch (_) { ok = false; }
  const registar = req.method === 'POST';
  if (!ok) {
    return _paginaOptout(res, registar ? 400 : 200,
      `<h2>Link inválido</h2><p>Este link não é válido ou expirou. Responda a qualquer email da Hivex e tratamos do pedido manualmente.</p>`);
  }
  // As fichas da campanha também recebem pedidos de orçamento de clientes (que
  // respeitam a email_optouts): a página di-lo antes de a empresa confirmar.
  const que = invite ? 'convites, pedidos de orçamento de clientes' : 'pedidos de avaliação';
  if (!registar) {
    return _paginaOptout(res, 200,
      `<h2>${invite ? 'Deixar de receber emails da Hivex' : 'Deixar de receber pedidos de avaliação'}</h2>` +
      `<p>Confirme que o endereço <strong>${esc(email)}</strong> não quer receber ${que} nem outros emails não essenciais da Hivex.` +
      (invite ? ' As mensagens que um cliente escrever diretamente à sua empresa continuam a chegar.' : '') + `</p>` +
      _BOTAO_CONFIRMAR);
  }
  try {
    await pool.query(`INSERT INTO email_optouts (email) VALUES ($1) ON CONFLICT DO NOTHING`, [email]);
  } catch (e) {
    console.error('[optout] falhou:', e.message);
    return _paginaOptout(res, 500, '<h2>Erro</h2><p>Não foi possível registar o pedido. Tente de novo.</p>');
  }
  return _paginaOptout(res, 200,
    `<h2>Pedido registado</h2><p>Não voltará a receber ${que} nem outros emails não essenciais da Hivex em ${esc(email)}.</p>` +
    (invite ? `<p>Se também quiser que a ficha da sua empresa seja corrigida ou removida, escreva para <a href="mailto:geral.hivex@gmail.com" style="color:#f97316">geral.hivex@gmail.com</a>.</p>` : ''));
}
router.get('/reviews/optout', optout);
router.post('/reviews/optout', optout);

// "Não quero receber pedidos de orçamento por email" (?e=&t=, HMAC como acima).
// Como no /reviews/optout: GET (e HEAD) só mostra a confirmação, POST regista
// (botão da página e cancelamento num clique, RFC 8058). Alimenta a mesma
// email_optouts.
async function optoutPedidos(req, res) {
  const email = String(req.query.e || '').toLowerCase().trim();
  const tok = String(req.query.t || '');
  let ok = false;
  try {
    const esperado = _optoutToken(email);
    ok = !!email && tok.length === esperado.length && crypto.timingSafeEqual(Buffer.from(tok), Buffer.from(esperado));
  } catch (_) { ok = false; }
  if (!ok) return _paginaOptout(res, 400, `<h2>Link inválido</h2><p>Este link não é válido. Responda a qualquer email da Hivex e tratamos do pedido.</p>`);
  if (req.method !== 'POST') {
    return _paginaOptout(res, 200,
      `<h2>Deixar de receber pedidos de orçamento</h2><p>Confirme que o endereço <strong>${esc(email)}</strong> não quer receber pedidos de orçamento de clientes nem outros emails não essenciais da Hivex. As mensagens que um cliente escrever diretamente à sua empresa continuam a chegar.</p>` +
      _BOTAO_CONFIRMAR);
  }
  try {
    await pool.query(`INSERT INTO email_optouts (email) VALUES ($1) ON CONFLICT DO NOTHING`, [email]);
  } catch (e) {
    console.error('[rfq] opt-out falhou:', e.message);
    return _paginaOptout(res, 500, '<h2>Erro</h2><p>Não foi possível registar o pedido. Tente de novo.</p>');
  }
  return _paginaOptout(res, 200, `<h2>Pedido registado</h2><p>Não voltará a receber pedidos de orçamento nem outros emails não essenciais da Hivex em ${esc(email)}.</p>`);
}
router.get('/quote-requests/optout', optoutPedidos);
router.post('/quote-requests/optout', optoutPedidos);

// GET /api/messages/unread-count?companyId= — badge for the owner UI.
router.get('/messages/unread-count', requireAuth, async (req, res, next) => {
  try {
    const { rows: co } = await pool.query(`SELECT id, created_by FROM companies WHERE id = $1`, [req.query.companyId]);
    if (!co[0]) return res.json({ count: 0 });
    if (co[0].created_by !== req.user.id) await ensureAdminFlag(req);
    if (!req.user.is_admin && co[0].created_by !== req.user.id) return res.json({ count: 0 });
    const { rows } = await pool.query(
      `SELECT COUNT(*)::int AS n FROM messages WHERE company_id = $1 AND sender = 'client' AND read_at IS NULL`,
      [req.query.companyId]
    );
    res.json({ count: rows[0].n });
  } catch (e) { next(e); }
});

// GET /api/messages/unread-total — badge global do nav: soma as conversas do
// utilizador como CLIENTE + o inbox de todas as empresas de que é DONO.
router.get('/messages/unread-total', requireAuth, async (req, res, next) => {
  try {
    const { rows: me } = await pool.query(`SELECT email FROM users WHERE id = $1 AND email_proven_at IS NOT NULL`, [req.user.id]);
    const email = me[0] ? me[0].email : '';
    const { rows } = await pool.query(
      `SELECT
         (SELECT COUNT(*) FROM messages m
           WHERE lower(m.client_email) = lower($1) AND m.sender = 'company' AND m.read_at IS NULL)::int
       + (SELECT COUNT(*) FROM messages m JOIN companies c ON c.id = m.company_id
           WHERE c.created_by = $2 AND m.sender = 'client' AND m.read_at IS NULL)::int AS n`,
      [email, req.user.id]);
    res.json({ n: rows[0].n });
  } catch (e) { next(e); }
});

// ── FEATURE REQUESTS ──────────────────────────────────────────────────────────
// POST /api/feature-requests — owner asks the admin to feature their listing.
router.post('/feature-requests', requireAuth, async (req, res, next) => {
  try {
    const { companyId } = req.body || {};
    const { rows: co } = await pool.query(`SELECT id, name, featured, created_by FROM companies WHERE id = $1`, [companyId]);
    if (!co[0]) return res.status(404).json({ error: 'Empresa não encontrada' });
    if (co[0].created_by !== req.user.id) await ensureAdminFlag(req);
    if (!req.user.is_admin && co[0].created_by !== req.user.id) {
      return res.status(403).json({ error: 'Apenas o dono da ficha pode pedir destaque' });
    }
    if (co[0].featured) return res.status(409).json({ error: 'Esta empresa já está em destaque' });
    const dup = await pool.query(`SELECT 1 FROM feature_requests WHERE company_id = $1 AND status = 'pending'`, [companyId]);
    if (dup.rows[0]) return res.status(409).json({ error: 'Já existe um pedido de destaque pendente' });
    await pool.query(`INSERT INTO feature_requests (company_id, user_id) VALUES ($1, $2)`, [companyId, req.user.id]);
    const adminEmail = process.env.ADMIN_EMAIL || process.env.SMTP_USER;
    if (adminEmail) {
      deferEmail(() => sendBrandedEmail({
        to: adminEmail,
        subject: `[Hivex] Pedido de destaque: ${co[0].name}`,
        title: 'Hivex — Pedido de destaque',
        bodyHtml: `<p><strong>${esc(co[0].name)}</strong> (pedido por ${esc(req.user.name || '')}, ${esc(req.user.email || '')}) pediu para ficar em destaque.</p>
          <p>Aprove no Painel de Administração → Todas → "Destacar".</p>`,
      }), `feature request (company ${companyId})`);
    }
    res.status(201).json({ ok: true });
  } catch (e) { next(e); }
});

// ── WEB PUSH: subscrição do browser ───────────────────────────────────────────
router.get('/push/pubkey', async (req, res, next) => {
  try { const v = await getVapid(); res.json({ key: v.publicKey }); } catch (e) { next(e); }
});
router.post('/push/subscribe', requireAuth, async (req, res, next) => {
  try {
    const b = req.body || {};
    if (!b.endpoint || !b.keys) return res.status(400).json({ error: 'Subscrição inválida' });
    await pool.query(
      `INSERT INTO push_subscriptions (user_id, endpoint, keys) VALUES ($1, $2, $3)
       ON CONFLICT (endpoint) DO UPDATE SET user_id = EXCLUDED.user_id, keys = EXCLUDED.keys`,
      [req.user.id, String(b.endpoint).slice(0, 600), JSON.stringify(b.keys)]);
    res.status(201).json({ ok: true });
  } catch (e) { next(e); }
});

// ── ALERTAS DE PESQUISA (digest semanal por email) ───────────────────────────
router.get('/saved-searches', requireAuth, async (req, res, next) => {
  try {
    const { rows } = await pool.query(
      `SELECT id, sector, sectors, city, label, country, radius_km, created_at
         FROM saved_searches WHERE user_id = $1 ORDER BY id DESC`,
      [req.user.id]);
    // radius_km só conta nos alertas novos (com sectors); os antigos têm 50 por omissão
    res.json(rows.map(r => ({ ...r, radius_km: r.sectors ? r.radius_km : null })));
  } catch (e) { next(e); }
});
router.post('/saved-searches', requireAuth, async (req, res, next) => {
  try {
    const b = req.body || {};
    const limpa = (s) => String(s || '').toLowerCase().replace(/[^a-z_]/g, '').slice(0, 50);
    const sector = limpa(b.sector);
    // "Guardar pesquisa" da pesquisa por filtros (telemóveis e tablets): várias
    // atividades (nenhuma = todas, mas só com um raio), o raio à volta de um
    // ponto ARREDONDADO a ~1 km (a localização exata nunca fica guardada —
    // política de privacidade) e o nome do local. Sem raio = todo o país, e
    // então nem o ponto nem o local se guardam.
    const sectors = Array.isArray(b.sectors) ? [...new Set(b.sectors.map(limpa).filter(Boolean))].slice(0, 60) : null;
    const lat = Number(b.lat), lng = Number(b.lng);
    const raio = Number.isInteger(Number(b.radius_km)) && Number(b.radius_km) >= 1 && Number(b.radius_km) <= 600 ? Number(b.radius_km) : null;
    const temPonto = raio != null && b.lat != null && b.lng != null && Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;
    if (sectors) {
      if (!sectors.length && !temPonto) return res.status(400).json({ error: 'Escolha uma área de atividade ou um raio à volta de um local' });
    } else if (!sector) return res.status(400).json({ error: 'Escolha uma área de atividade' });
    const { rows: me } = await pool.query(`SELECT email FROM users WHERE id = $1`, [req.user.id]);
    if (!me[0]) return res.status(401).json({ error: 'Sessão inválida' });
    const pais = b.country ? String(b.country).toLowerCase().replace(/[^a-z]/g, '').slice(0, 2) || null : null;
    const la = temPonto ? Math.round(lat * 100) / 100 : null;
    const lo = temPonto ? Math.round(lng * 100) / 100 : null;
    if (sectors) {
      // a mesma pesquisa outra vez não cria um segundo alerta
      const { rows: ja } = await pool.query(
        `SELECT id FROM saved_searches
          WHERE user_id = $1 AND sectors IS NOT NULL AND sectors @> $2::text[] AND sectors <@ $2::text[]
            AND lat IS NOT DISTINCT FROM $3::float8 AND lng IS NOT DISTINCT FROM $4::float8
            AND radius_km IS NOT DISTINCT FROM $5::int`,
        [req.user.id, sectors, la, lo, temPonto ? raio : null]);
      if (ja[0]) return res.json({ ok: true, id: ja[0].id, existente: true });
    }
    const { rows: cnt } = await pool.query(
      `SELECT COUNT(*)::int AS n FROM saved_searches WHERE user_id = $1`, [req.user.id]);
    if (cnt[0].n >= 5) return res.status(409).json({ error: 'Máximo de 5 alertas guardados' });
    const { rows } = sectors
      ? await pool.query(
        `INSERT INTO saved_searches (user_id, email, sector, sectors, city, label, country, lat, lng, radius_km)
         VALUES ($1, $2, NULL, $3, NULL, $4, $5, $6, $7, $8) RETURNING id`,
        [req.user.id, me[0].email, sectors, temPonto && b.label ? String(b.label).replace(/[\u0000-\u001f]/g, '').trim().slice(0, 60) || null : null,
         pais, la, lo, temPonto ? raio : null])
      : await pool.query(
        `INSERT INTO saved_searches (user_id, email, sector, city, country)
         VALUES ($1, $2, $3, $4, $5) RETURNING id`,
        [req.user.id, me[0].email, sector,
         b.city ? String(b.city).slice(0, 60) : null, pais]);
    res.status(201).json({ ok: true, id: rows[0].id });
  } catch (e) { next(e); }
});
router.delete('/saved-searches/:id(\\d+)', requireAuth, async (req, res, next) => {
  try {
    await pool.query(`DELETE FROM saved_searches WHERE id = $1 AND user_id = $2`,
      [req.params.id, req.user.id]);
    res.json({ ok: true });
  } catch (e) { next(e); }
});
// Cron semanal (segunda 08:00 UTC) — envia só quando há empresas novas.
router.get('/saved-searches/digest', async (req, res) => {
  if (!eCron(req)) return res.status(401).json({ error: 'unauthorized' });
  const { rows: searches } = await pool.query(`SELECT * FROM saved_searches ORDER BY id LIMIT 500`);
  let sent = 0;
  for (const s of searches) {
    try {
      // Alertas da pesquisa por filtros (sectors): qualquer das atividades
      // (nenhuma = todas), dentro do raio do ponto guardado (sem raio = todo o
      // país). Os antigos: uma área + localidade por texto, como sempre.
      const { rows: novas } = s.sectors
        ? await pool.query(
          `SELECT id, name, city FROM companies
            WHERE status = 'approved' AND created_at > $1
              AND (cardinality($2::text[]) = 0 OR sector = ANY($2::text[]) OR sectors && $2::text[])
              AND ($3::float8 IS NULL OR $5::int IS NULL OR (lat IS NOT NULL AND lng IS NOT NULL AND
                   2 * 6371 * asin(sqrt(power(sin(radians(lat - $3) / 2), 2) +
                     cos(radians($3)) * cos(radians(lat)) * power(sin(radians(lng - $4) / 2), 2))) <= $5))
              AND ($6::text IS NULL OR $5::int IS NOT NULL OR country = $6)
            ORDER BY created_at DESC LIMIT 6`,
          [s.last_sent, s.sectors, s.lat, s.lng, s.radius_km, s.country || null])
        : await pool.query(
          `SELECT id, name, city FROM companies
            WHERE status = 'approved' AND sector = $1
              AND ($2::text IS NULL OR country = $2)
              AND ($3::text IS NULL OR city ILIKE '%' || $3 || '%')
              AND created_at > $4
            ORDER BY created_at DESC LIMIT 6`,
          [s.sector, s.country || null, s.city || null, s.last_sent]);
      if (!novas.length) continue;
      const lista = novas.map(n =>
        `<li><a href="https://www.hivex.pt/e/${n.id}"><strong>${esc(n.name)}</strong></a>${n.city ? ' — ' + esc(n.city) : ''}</li>`).join('');
      if (s.sectors) {
        const onde = s.radius_km && s.lat != null
          ? `até ${s.radius_km} km${s.label ? ' de ' + s.label : ''}` : 'em todo o país';
        await sendBrandedEmail({
          to: s.email,
          subject: `[Hivex] ${novas.length === 1 ? '1 empresa nova' : novas.length + ' empresas novas'} na sua pesquisa (${onde})`,
          title: 'Hivex — novas empresas na sua pesquisa',
          bodyHtml: `<p>Apareceram empresas novas na pesquisa que guardou (${esc(onde)}):</p><ul>${lista}</ul>
            <p><a href="https://www.hivex.pt/">Ver todas na Hivex →</a></p>
            <p style="color:#6b7280;font-size:12px">Recebe este email porque guardou esta pesquisa na Hivex. Pode apagá-la no seu perfil, em «Os meus alertas».</p>`,
        });
        await pool.query(`UPDATE saved_searches SET last_sent = NOW() WHERE id = $1`, [s.id]);
        sent++;
        continue;
      }
      await sendBrandedEmail({
        to: s.email,
        subject: `[Hivex] ${novas.length} nova(s) empresa(s) de ${s.sector.replace(/_/g, ' ')}${s.city ? ' em ' + s.city : ''}`,
        title: 'Hivex — novas empresas no seu alerta',
        bodyHtml: `<p>Há novidades na área que está a acompanhar:</p><ul>${lista}</ul>
          <p><a href="https://www.hivex.pt/?sector=${encodeURIComponent(s.sector)}${s.city ? '&city=' + encodeURIComponent(s.city) : ''}">Ver no mapa →</a></p>
          <p style="color:#6b7280;font-size:12px">Recebe este email porque criou um alerta na Hivex. Pode removê-lo no seu perfil.</p>`,
      });
      await pool.query(`UPDATE saved_searches SET last_sent = NOW() WHERE id = $1`, [s.id]);
      sent++;
    } catch (e) { console.error('[digest]', s.id, e.message); }
  }
  res.json({ ok: true, sent });
});

module.exports = router;
module.exports._provaEmailToken = _provaEmailToken;
module.exports.deferEmail = deferEmail;
