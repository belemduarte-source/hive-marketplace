const express = require('express');
const router = express.Router();
const pool = require('../db');
const { requireAdmin } = require('../middleware/auth');
const { pushToUser } = require('../push');
const { saudeMarketplace } = require('../saude-marketplace');
const { sendBrandedEmail, sendCompanyApprovalEmail, sendCompanyRejectionEmail, esc } = require('../email');
const { deferEmail } = require('./marketplace');
const { nomeLegivel } = require('../texto-legivel');

// All admin routes require admin auth
router.use(requireAdmin);

// GET /api/admin/stats — platform overview
router.get('/stats', async (req, res, next) => {
  try {
    const { rows } = await pool.query(`
      SELECT
        (SELECT COUNT(*) FROM companies WHERE status = 'approved')::int  AS approved,
        (SELECT COUNT(*) FROM companies WHERE status = 'pending')::int   AS pending,
        (SELECT COUNT(*) FROM companies WHERE status = 'rejected')::int  AS rejected,
        (SELECT COUNT(*) FROM companies)::int                            AS total_companies,
        (SELECT COUNT(*) FROM users)::int                                AS total_users,
        (SELECT COUNT(*) FROM reviews)::int                              AS total_reviews,
        (SELECT COUNT(*) FROM events WHERE created_at > NOW() - INTERVAL '7 days')::int AS events_7d,
        (SELECT COUNT(*) FROM companies WHERE created_at > NOW() - INTERVAL '7 days')::int AS new_7d
    `);
    res.json(rows[0]);
  } catch (e) {
    next(e);
  }
});

// GET /api/admin/site-events?days=30 — funil de utilização (contadores
// diários sem cookies gravados por POST /api/ev)
router.get('/site-events', async (req, res, next) => {
  try {
    const days = Math.min(365, Math.max(1, parseInt(req.query.days, 10) || 30));
    const { rows } = await pool.query(
      `SELECT to_char(day, 'YYYY-MM-DD') AS day, event, n FROM site_events
        WHERE day > (now() AT TIME ZONE 'Europe/Lisbon')::date - $1::int
        ORDER BY day DESC, event`, [days]);
    res.json(rows);
  } catch (e) {
    next(e);
  }
});

// GET /api/admin/marketplace-health?days=7|30|90 — saúde do marketplace: os
// pedidos dos clientes são respondidos e onde faltam empresas (só contagens;
// definições em saude-marketplace.js)
router.get('/marketplace-health', async (req, res, next) => {
  try {
    res.set('Cache-Control', 'private, no-store');
    const dias = [7, 30, 90].includes(Number(req.query.days)) ? Number(req.query.days) : 30;
    res.json(await saudeMarketplace(dias));
  } catch (e) {
    next(e);
  }
});

// GET /api/admin/companies?status=pending&q=name — list all companies
router.get('/companies', async (req, res, next) => {
  try {
    const { status, q } = req.query;
    const params = [];
    const conditions = [];

    if (status) {
      params.push(status);
      conditions.push(`c.status = $${params.length}`);
    }
    if (q) {
      params.push(`%${q}%`);
      conditions.push(`(c.name ILIKE $${params.length} OR c.email ILIKE $${params.length})`);
    }

    const where = conditions.length ? 'WHERE ' + conditions.join(' AND ') : '';

    const { rows } = await pool.query(
      `SELECT c.id, c.name, c.sector, c.sectors, c.email, c.city, c.country,
              c.status, c.featured, c.verified, c.rating, c.reviews,
              c.created_at, c.updated_at,
              u.name AS owner_name, u.email AS owner_email
         FROM companies c
         LEFT JOIN users u ON u.id = c.created_by
         ${where}
         ORDER BY c.created_at DESC
         LIMIT 200`,
      params
    );
    res.json(rows);
  } catch (e) {
    next(e);
  }
});

// PUT /api/admin/companies/:id/status — approve/reject/pending/removed.
// 'rejected' = declined to publish at submit time.
// 'removed'  = taken down after the listing was already public.
router.put('/companies/:id/status', async (req, res, next) => {
  try {
    const { status } = req.body;
    const { rows: antes } = await pool.query('SELECT status FROM companies WHERE id = $1', [req.params.id]);
    if (!['approved', 'pending', 'rejected', 'removed'].includes(status)) {
      return res.status(400).json({ error: 'status inválido' });
    }
    // Set removed_at when transitioning to 'removed'; clear it when the
    // listing is restored to any other status.
    const removedAt = status === 'removed' ? 'NOW()' : 'NULL';
    const { rows } = await pool.query(
      `UPDATE companies SET status = $1, removed_at = ${removedAt}, updated_at = NOW()
       WHERE id = $2 RETURNING *`,
      [status, req.params.id]
    );
    if (!rows[0]) return res.status(404).json({ error: 'Empresa não encontrada' });
    // Notify the owner when their listing goes live (best-effort, dormant
    // unless FCM is configured).
    if (status === 'approved') {
      pushToUser(
        rows[0].created_by,
        'Empresa aprovada na Hivex',
        `${rows[0].name} já está visível na plataforma.`,
        { companyId: rows[0].id }
      ).catch(() => {});
    }
    // O ecrã do registo promete um email com a decisão: só quando ela muda mesmo,
    // e só para fichas registadas por uma empresa (as importadas não pediram nada).
    const deEmpresa = rows[0].created_by != null && String(rows[0].created_by) !== '7';
    if (deEmpresa && antes[0] && antes[0].status === 'pending' && (status === 'approved' || status === 'rejected')) {
      deferEmail(() => (status === 'approved' ? sendCompanyApprovalEmail : sendCompanyRejectionEmail)(rows[0]),
        `${status} email (company ${rows[0].id})`);
    }
    res.json(rows[0]);
  } catch (e) {
    next(e);
  }
});

// PUT /api/admin/companies/:id/featured — toggle featured
router.put('/companies/:id/featured', async (req, res, next) => {
  try {
    const { featured } = req.body;
    const { rows } = await pool.query(
      `UPDATE companies SET featured = $1, updated_at = NOW() WHERE id = $2 RETURNING id, name, featured`,
      [!!featured, req.params.id]
    );
    if (!rows[0]) return res.status(404).json({ error: 'Empresa não encontrada' });
    res.json(rows[0]);
  } catch (e) {
    next(e);
  }
});

// PUT /api/admin/companies/:id/verified — toggle verified badge
router.put('/companies/:id/verified', async (req, res, next) => {
  try {
    const { verified } = req.body;
    const { rows } = await pool.query(
      `UPDATE companies SET verified = $1, updated_at = NOW() WHERE id = $2 RETURNING id, name, verified`,
      [!!verified, req.params.id]
    );
    if (!rows[0]) return res.status(404).json({ error: 'Empresa não encontrada' });
    res.json(rows[0]);
  } catch (e) {
    next(e);
  }
});

// GET /api/admin/reports?status=pending — list user-flagged listings
router.get('/reports', async (req, res, next) => {
  try {
    const { status } = req.query;
    const params = [];
    const where = [];
    if (status && ['pending', 'reviewed', 'dismissed'].includes(String(status))) {
      params.push(status);
      where.push(`r.status = $${params.length}`);
    }
    const sql = `
      SELECT r.id, r.company_id, r.reason, r.details, r.status, r.created_at,
             r.reviewed_at, c.name AS company_name, c.email AS company_email,
             c.status AS company_status,
             u.name AS reporter_name, u.email AS reporter_email
        FROM reports r
        JOIN companies c ON c.id = r.company_id
        LEFT JOIN users u ON u.id = r.user_id
        ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
        ORDER BY r.created_at DESC
        LIMIT 200`;
    const { rows } = await pool.query(sql, params);
    res.json(rows);
  } catch (e) {
    next(e);
  }
});

// PUT /api/admin/reports/:id/status — mark a report as reviewed or dismissed
router.put('/reports/:id/status', async (req, res, next) => {
  try {
    const { status } = req.body;
    if (!['reviewed', 'dismissed', 'pending'].includes(String(status))) {
      return res.status(400).json({ error: 'status inválido' });
    }
    const { rows } = await pool.query(
      `UPDATE reports SET status = $1, reviewed_at = NOW(), reviewed_by = $2 WHERE id = $3 RETURNING *`,
      [status, req.user.id, req.params.id]
    );
    if (!rows[0]) return res.status(404).json({ error: 'Reporte não encontrado' });
    res.json(rows[0]);
  } catch (e) {
    next(e);
  }
});

// DELETE /api/admin/reviews/:id — remove abusive review
router.delete('/reviews/:id', async (req, res, next) => {
  try {
    const { rows } = await pool.query(
      `DELETE FROM reviews WHERE id = $1 RETURNING company_id`,
      [req.params.id]
    );
    if (!rows[0]) return res.status(404).json({ error: 'Avaliação não encontrada' });

    // Recalculate company rating
    await pool.query(
      `UPDATE companies SET
         rating  = COALESCE((SELECT ROUND(AVG(score)::numeric,1) FROM reviews WHERE company_id=$1), 0),
         reviews = (SELECT COUNT(*) FROM reviews WHERE company_id=$1),
         updated_at = NOW()
       WHERE id = $1`,
      [rows[0].company_id]
    );
    res.json({ ok: true });
  } catch (e) {
    next(e);
  }
});

// GET /api/admin/visits?period=day|week|month — site visit stats + time series.
// The series is grouped by day (last 30d), week (last 12w) or month (last 12m).
router.get('/visits', async (req, res, next) => {
  try {
    // Whitelist period → no SQL injection (values come from this fixed map).
    const CFG = {
      day:   { trunc: 'day',   interval: '30 days',   fmt: 'YYYY-MM-DD' },
      week:  { trunc: 'week',  interval: '12 weeks',  fmt: 'YYYY-MM-DD' },
      month: { trunc: 'month', interval: '12 months', fmt: 'YYYY-MM' },
    };
    const period = CFG[req.query.period] ? req.query.period : 'day';
    const cfg = CFG[period];

    const [agg, series] = await Promise.all([
      pool.query(`
        SELECT
          (SELECT COUNT(*) FROM site_visits WHERE created_at >= date_trunc('day', now()))::int          AS today,
          (SELECT COUNT(*) FROM site_visits WHERE created_at > now() - interval '7 days')::int           AS last7,
          (SELECT COUNT(*) FROM site_visits WHERE created_at > now() - interval '30 days')::int          AS last30,
          (SELECT COUNT(*) FROM site_visits)::int                                                        AS total
      `),
      pool.query(`
        SELECT to_char(date_trunc('${cfg.trunc}', created_at), '${cfg.fmt}') AS label, COUNT(*)::int AS visits
          FROM site_visits
         WHERE created_at > now() - interval '${cfg.interval}'
         GROUP BY 1 ORDER BY 1
      `),
    ]);
    res.json({ ...agg.rows[0], period, series: series.rows });
  } catch (e) {
    next(e);
  }
});

// ── Telemetria: erros de aplicação (web + api) ───────────────────────────────
router.get('/client-errors', async (req, res, next) => {
  try {
    const { rows } = await pool.query(
      `SELECT id, source, message, url, count, first_at, last_at
         FROM client_errors ORDER BY last_at DESC LIMIT 100`);
    res.json(rows);
  } catch (e) { next(e); }
});
router.delete('/client-errors/:id', async (req, res, next) => {
  try {
    await pool.query('DELETE FROM client_errors WHERE id = $1', [req.params.id]);
    res.json({ ok: true });
  } catch (e) { next(e); }
});

// ── Pedidos de gestão de fichas ──────────────────────────────────────────────
// Decisão do dono (2026-12): cada pedido para gerir uma ficha (código ao email
// público confirmado, ou pedido sem prova com mensagem) espera aqui pela
// aprovação do administrador — no site, não por email. Quem pediu é avisado
// do resultado no site (GET /api/claims/mine) e por email.

// Igual a hivexSlugify (app.js): o /c/ redireciona (301) se o slug não bater.
const _slug = s => String(s == null ? '' : s)
  .replace(/ß/g, 'ss').replace(/[æÆ]/g, 'ae').replace(/[øØ]/g, 'o').replace(/[œŒ]/g, 'oe').replace(/[łŁ]/g, 'l')
  .normalize('NFD').replace(/[̀-ͯ]/g, '')
  .toLowerCase()
  .replace(/[^a-z0-9]+/g, '-')
  .replace(/^-+|-+$/g, '')
  .slice(0, 80) || 'empresa';
const _urlFicha = (c) => `/c/${c.id}-${_slug(nomeLegivel(c.name, c.country))}`;
const _donoReal = (createdBy) => createdBy != null && String(createdBy) !== '7';
const _erro = (status, msg, code) => Object.assign(new Error(msg), { status, code });

// GET /api/admin/claims?estado=pendente|aprovado|recusado|todos (pendente por omissão)
router.get('/claims', async (req, res, next) => {
  try {
    res.set('Cache-Control', 'private, no-store');
    const estado = ['pendente', 'aprovado', 'recusado', 'todos'].includes(req.query.estado) ? req.query.estado : 'pendente';
    const { rows } = await pool.query(
      `SELECT cl.id, cl.company_id, c.name AS company_name, c.country AS company_country, c.email AS company_email,
              c.created_by AS company_created_by, cl.user_id,
              COALESCE(cl.nome, u.name) AS nome, COALESCE(cl.email, u.email) AS email,
              (cl.user_id IS NOT NULL AND u.email_proven_at IS NOT NULL
                AND (cl.email IS NULL OR LOWER(cl.email) = LOWER(u.email))) AS email_provado,
              cl.telefone, cl.cargo, cl.mensagem, cl.sem_prova, cl.status,
              cl.created_at, cl.verified_at, cl.revisto_em, cl.motivo
         FROM claims cl
         JOIN companies c ON c.id = cl.company_id
         LEFT JOIN users u ON u.id = cl.user_id
        WHERE ${estado === 'todos' ? `cl.status <> 'codigo'` : 'cl.status = $1'}
        ORDER BY ${estado === 'pendente' ? 'cl.created_at ASC' : 'COALESCE(cl.revisto_em, cl.created_at) DESC'}
        LIMIT 300`, estado === 'todos' ? [] : [estado]);
    res.json(rows.map(r => ({
      id: r.id, company_id: r.company_id, company_name: r.company_name,
      company_slug_url: _urlFicha({ id: r.company_id, name: r.company_name, country: r.company_country }),
      company_email_mascarado: r.company_email ? String(r.company_email).replace(/^(.).*(@.*)$/, '$1***$2') : null,
      company_dono_real: _donoReal(r.company_created_by),
      // email_provado: a conta provou o email de contacto (código/link). Falso
      // nos pedidos sem sessão e nas contas registadas só com palavra-passe.
      user_id: r.user_id, nome: r.nome, email: r.email, email_provado: !!r.email_provado, telefone: r.telefone, cargo: r.cargo,
      mensagem: r.mensagem, sem_prova: r.sem_prova, status: r.status,
      created_at: r.created_at, verified_at: r.verified_at, revisto_em: r.revisto_em, motivo: r.motivo,
    })));
  } catch (e) { next(e); }
});

// GET /api/admin/claims/count — o número no separador
router.get('/claims/count', async (req, res, next) => {
  try {
    res.set('Cache-Control', 'private, no-store');
    const { rows } = await pool.query(`SELECT COUNT(*)::int AS n FROM claims WHERE status = 'pendente'`);
    res.json({ pendentes: rows[0].n });
  } catch (e) { next(e); }
});

// Email e aviso no telemóvel a quem pediu, depois da decisão.
function _avisarDecisao(cl, aprovado) {
  // Abre a ficha NA APP (a /c/ é a página SEO, sem o estado do pedido).
  const url = 'https://www.hivex.pt/?company=' + Number(cl.company_id);
  const nome = nomeLegivel(cl.company_name, cl.company_country);
  if (cl.email_aviso) {
    deferEmail(() => sendBrandedEmail({
      to: cl.email_aviso,
      subject: aprovado ? `[Hivex] Já gere a ficha de ${nome}` : `[Hivex] Pedido para gerir a ficha de ${nome}`,
      title: aprovado ? 'Hivex — Pedido aprovado' : 'Hivex — Pedido recusado',
      bodyHtml: aprovado ? `
        <p>A Hivex aprovou o seu pedido: <strong>já gere a ficha de ${esc(nome)}</strong>.</p>
        <p>Pode editar os dados, responder a avaliações e ver as estatísticas de visitas e contactos.</p>
        ${cl.por_codigo ? `<p>Para entrar, use <strong>este email</strong> em hivex.pt e escolha receber um código por email — não precisa de palavra-passe.</p>` : ''}
        <p style="text-align:center;margin:24px 0"><a href="${url}" style="display:inline-block;background:#f97316;color:#fff;text-decoration:none;border-radius:8px;padding:12px 22px;font-weight:700">Abrir a ficha</a></p>` : `
        <p>A Hivex analisou o seu pedido para gerir a ficha de <strong>${esc(nome)}</strong> e não o pôde aprovar.</p>
        <p><strong>Motivo:</strong> ${esc(cl.motivo || '')}</p>
        <p>Se a empresa é sua, pode fazer um novo pedido na página da ficha com mais informação.</p>
        <p style="text-align:center;margin:24px 0"><a href="${url}" style="display:inline-block;background:#f97316;color:#fff;text-decoration:none;border-radius:8px;padding:12px 22px;font-weight:700">Abrir a ficha</a></p>`,
    }), `claim ${aprovado ? 'aprovado' : 'recusado'} (claim ${cl.id})`);
  }
  if (cl.user_id) {
    pushToUser(cl.user_id,
      aprovado ? 'Pedido aprovado' : 'Pedido recusado',
      aprovado ? `Já gere a ficha de ${nome} na Hivex.` : `O pedido para gerir ${nome} foi recusado.`,
      { companyId: cl.company_id }).catch(() => {});
  }
}

// POST /api/admin/claims/:id/aprovar — a ficha passa para quem pediu (numa só
// transação: os outros pedidos da mesma ficha ficam recusados).
router.post('/claims/:id/aprovar', async (req, res, next) => {
  if (!/^\d+$/.test(String(req.params.id))) return res.status(404).json({ error: 'Pedido não encontrado' });
  let cl;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT 1 FROM companies WHERE id = (SELECT company_id FROM claims WHERE id = $1) FOR UPDATE', [req.params.id]);
    const { rows } = await client.query(
      `SELECT cl.*, u.email AS user_email FROM claims cl LEFT JOIN users u ON u.id = cl.user_id
        WHERE cl.id = $1 FOR UPDATE OF cl`, [req.params.id]);
    cl = rows[0];
    if (!cl) throw _erro(404, 'Pedido não encontrado');
    if (cl.status !== 'pendente') throw _erro(409, 'Este pedido já não está à espera de decisão.', 'NAO_PENDENTE');
    const { rows: cos } = await client.query(
      `SELECT id, name, country, created_by FROM companies WHERE id = $1 FOR UPDATE`, [cl.company_id]);
    const co = cos[0];
    if (!co) throw _erro(404, 'Empresa não encontrada');
    if (_donoReal(co.created_by) && String(co.created_by) !== String(cl.user_id || '')) {
      throw _erro(409, 'Esta ficha já tem outro gestor. Recuse este pedido ou retire primeiro o gestor atual.', 'JA_TEM_DONO');
    }
    let userId = cl.user_id, contaNova = false, porCodigo = false;
    if (!userId) {
      // Pedido sem prova feito sem sessão: a conta do email indicado só nasce
      // agora. O email NÃO fica provado (ninguém o confirmou): a pessoa entra
      // com um código por email, que o prova.
      const email = String(cl.email || '').trim().toLowerCase();
      if (!email) throw _erro(422, 'O pedido não tem email de contacto.');
      const { rows: criada } = await client.query(
        `INSERT INTO users (name, email, email_verified) VALUES ($1, $2, TRUE)
         ON CONFLICT (email) DO NOTHING RETURNING id`,
        [String(cl.nome || co.name || 'Empresa').slice(0, 80), email]);
      if (criada[0]) { userId = criada[0].id; contaNova = true; porCodigo = true; }
      else userId = (await client.query(`SELECT id FROM users WHERE email = $1`, [email])).rows[0].id;
      if (_donoReal(co.created_by) && String(co.created_by) !== String(userId)) {
        throw _erro(409, 'Esta ficha já tem outro gestor.', 'JA_TEM_DONO');
      }
    }
    if (cl.sem_prova) {
      // Sem prova, nada liga a conta ao email: o registo com palavra-passe não
      // prova o email (email_proven_at fica NULL) — quem registou o email da
      // empresa ficaria com a ficha. Conta por provar → perde a palavra-passe
      // e as sessões (como no provarEmail, mas sem dar o email por provado):
      // só entra quem receber o código no email.
      const { rows: us } = await client.query(
        `SELECT id, email_proven_at FROM users WHERE id = $1 FOR UPDATE`, [userId]);
      if (us[0] && !us[0].email_proven_at) {
        await client.query(
          `UPDATE users SET password_hash = NULL, sessions_valid_from = NOW() WHERE id = $1 AND email_proven_at IS NULL`, [userId]);
        await client.query('DELETE FROM push_subscriptions WHERE user_id = $1', [userId]);
        await client.query('DELETE FROM device_tokens WHERE user_id = $1', [userId]);
        porCodigo = true;
      }
    }
    await client.query(`UPDATE companies SET created_by = $1, updated_at = NOW() WHERE id = $2`, [userId, co.id]);
    await client.query(
      `UPDATE claims SET status = 'aprovado', user_id = $2, revisto_em = NOW(), revisto_por = $3, motivo = NULL WHERE id = $1`,
      [cl.id, userId, req.user.id]);
    // Os códigos por confirmar apagam-se (nunca chegaram a ser pedidos: não
    // podem aparecer a ninguém como "recusado"); os outros pendentes recusam-se.
    await client.query(`DELETE FROM claims WHERE company_id = $1 AND id <> $2 AND status = 'codigo'`, [co.id, cl.id]);
    const { rows: outros } = await client.query(
      `UPDATE claims SET status = 'recusado', motivo = 'Outro pedido foi aprovado', revisto_em = NOW(), revisto_por = $3
        WHERE company_id = $1 AND id <> $2 AND status = 'pendente'
        RETURNING id, status`, [co.id, cl.id, req.user.id]);
    await client.query('COMMIT');
    _avisarDecisao({ ...cl, user_id: userId, company_name: co.name, company_country: co.country,
      email_aviso: cl.email || cl.user_email, por_codigo: porCodigo }, true);
    res.json({ ok: true, status: 'aprovado', user_id: userId, conta_nova: contaNova, outros_recusados: outros.length });
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    if (e.status) return res.status(e.status).json({ error: e.message, ...(e.code ? { code: e.code } : {}) });
    next(e);
  } finally {
    client.release();
  }
});

// POST /api/admin/claims/:id/recusar — { motivo } (obrigatório, ≤300)
router.post('/claims/:id/recusar', async (req, res, next) => {
  try {
    if (!/^\d+$/.test(String(req.params.id))) return res.status(404).json({ error: 'Pedido não encontrado' });
    const motivo = String((req.body && req.body.motivo) || '').replace(/\s+/g, ' ').trim();
    if (motivo.length < 3 || motivo.length > 300) {
      return res.status(400).json({ error: 'Indique o motivo (até 300 caracteres) — vai no email a quem pediu.' });
    }
    const { rows } = await pool.query(
      `UPDATE claims SET status = 'recusado', motivo = $2, revisto_em = NOW(), revisto_por = $3
        WHERE id = $1 AND status = 'pendente' RETURNING *`, [req.params.id, motivo, req.user.id]);
    if (!rows[0]) {
      const { rows: ex } = await pool.query(`SELECT 1 FROM claims WHERE id = $1`, [req.params.id]);
      return ex[0] ? res.status(409).json({ error: 'Este pedido já não está à espera de decisão.', code: 'NAO_PENDENTE' })
        : res.status(404).json({ error: 'Pedido não encontrado' });
    }
    const cl = rows[0];
    const { rows: info } = await pool.query(
      `SELECT c.name, c.country, u.email FROM companies c LEFT JOIN users u ON u.id = $2 WHERE c.id = $1`,
      [cl.company_id, cl.user_id]);
    const i = info[0] || {};
    _avisarDecisao({ ...cl, company_name: i.name, company_country: i.country, email_aviso: cl.email || i.email }, false);
    res.json({ ok: true, status: 'recusado' });
  } catch (e) { next(e); }
});

module.exports = router;
