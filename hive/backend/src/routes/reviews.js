const express = require('express');
const router = express.Router({ mergeParams: true }); // mergeParams gives access to :id from parent
const crypto = require('crypto');
const pool = require('../db');
const { requireAuth, ensureAdminFlag } = require('../middleware/auth');
const { pushToUser } = require('../push');
const { sendBrandedEmail, esc } = require('../email');

// GET /api/companies/:id/reviews — public
router.get('/', async (req, res, next) => {
  try {
    const { rows } = await pool.query(
      `SELECT r.id, r.score, r.score_quality, r.score_speed, r.score_communication, r.score_value,
              r.comment, r.reply, r.reply_at, r.created_at, r.verified_contact,
              u.name AS author_name
         FROM reviews r
         JOIN users u ON u.id = r.user_id
        WHERE r.company_id = $1
        ORDER BY r.created_at DESC
        LIMIT 50`,
      [req.params.id]
    );
    res.json(rows);
  } catch (e) {
    next(e);
  }
});

// POST /api/companies/:id/reviews/:reviewId/reply — only the company owner
// (or an admin) may reply to a review on their company.
router.post('/:reviewId/reply', requireAuth, async (req, res, next) => {
  try {
    const reply = (req.body?.reply || '').trim();
    if (!reply) return res.status(400).json({ error: 'A resposta não pode estar vazia' });
    if (reply.length > 1000) return res.status(400).json({ error: 'Resposta demasiado longa (máximo 1000 caracteres)' });

    // Confirm the review belongs to a company owned by the caller
    const { rows: r } = await pool.query(
      `SELECT r.id, r.user_id, c.created_by, c.name AS company_name
         FROM reviews r
         JOIN companies c ON c.id = r.company_id
        WHERE r.id = $1 AND r.company_id = $2`,
      [req.params.reviewId, req.params.id]
    );
    if (!r[0]) return res.status(404).json({ error: 'Avaliação não encontrada' });
    if (r[0].created_by !== req.user.id) await ensureAdminFlag(req);
    if (!req.user.is_admin && r[0].created_by !== req.user.id) {
      return res.status(403).json({ error: 'Apenas o dono da empresa pode responder' });
    }

    const { rows } = await pool.query(
      `UPDATE reviews SET reply = $1, reply_at = NOW() WHERE id = $2 RETURNING *`,
      [reply, req.params.reviewId]
    );

    // Notify the reviewer that the company replied (best-effort, dormant unless
    // FCM is configured). Don't notify yourself if you reviewed your own page.
    if (r[0].user_id && r[0].user_id !== req.user.id) {
      pushToUser(
        r[0].user_id,
        'Resposta à sua avaliação',
        `${r[0].company_name} respondeu à sua avaliação.`,
        { companyId: req.params.id }
      ).catch(() => {});
    }

    res.json(rows[0]);
  } catch (e) {
    next(e);
  }
});

// POST /api/companies/:id/reviews — authenticated
router.post('/', requireAuth, async (req, res, next) => {
  try {
    const { score, comment, score_quality, score_speed, score_communication, score_value } = req.body;
    if (comment != null && (typeof comment !== 'string' || comment.length > 2000)) {
      return res.status(400).json({ error: 'Comentário demasiado longo (máximo 2000 caracteres)' });
    }

    // Normalise the per-criterion scores (each optional, but each must be 1-5 if sent).
    const norm = (v) => { const n = Number(v); return (Number.isFinite(n) && n >= 1 && n <= 5) ? Math.round(n) : null; };
    const sq = norm(score_quality), sp = norm(score_speed), scm = norm(score_communication), sv = norm(score_value);
    const crit = [sq, sp, scm, sv].filter(n => n != null);

    // Overall = average of the criteria provided; fall back to a plain `score`
    // for backward compatibility with older clients.
    let overall;
    if (crit.length) overall = Math.round(crit.reduce((a, b) => a + b, 0) / crit.length);
    else overall = norm(score);
    if (overall == null) {
      return res.status(400).json({ error: 'Indique pelo menos uma classificação (1 a 5).' });
    }

    // The upsert and the rating recompute must be atomic: otherwise a crash
    // between them, or two users reviewing the same company at once, can leave a
    // saved review with a stale star average. We run both in one transaction and
    // lock the company row (FOR UPDATE) so concurrent reviews recompute serially.
    const client = await pool.connect();
    try {
      await client.query('BEGIN');

      // Verify the company exists and is approved — and lock the row so any other
      // review landing on the same company waits here instead of racing the AVG.
      const { rows: co } = await client.query(
        `SELECT id FROM companies WHERE id = $1 AND status = 'approved' FOR UPDATE`,
        [req.params.id]
      );
      if (!co[0]) {
        await client.query('ROLLBACK');
        return res.status(404).json({ error: 'Empresa não encontrada' });
      }

      // Link "Avaliar" do pedido de avaliação (?prova=, HMAC do email; o
      // frontend guarda-o ao abrir o link): com sessão nesse email, a conta
      // fica com o email provado.
      const prova = String((req.body && req.body.prova) || '');
      if (/^[a-f0-9]{32}$/.test(prova)) {
        const { rows: eu } = await client.query(
          `SELECT email FROM users WHERE id = $1 AND email_proven_at IS NULL`, [req.user.id]);
        const esperado = eu[0] && require('./marketplace')._provaEmailToken(eu[0].email);
        if (esperado && crypto.timingSafeEqual(Buffer.from(prova), Buffer.from(esperado))) {
          await client.query(`UPDATE users SET email_proven_at = NOW() WHERE id = $1 AND email_proven_at IS NULL`, [req.user.id]);
        }
      }

      // "Contacto verificado": o autor tratou com a empresa pela plataforma —
      // escreveu-lhe (mensagem do cliente), a empresa respondeu a um pedido de
      // orçamento dele que lhe chegou (o "respondido" de pedidos.js), aceitou
      // uma proposta dessa empresa num concurso (os de teste não contam) ou
      // recebeu um pedido de avaliação sobre ela (o link dos emails; só existe
      // depois de uma dessas interações e sobrevive à retenção de 90 dias das
      // mensagens) — combate reviews de fachada. Uma mensagem da empresa, só
      // por si, não conta: a resposta do inbox aceita qualquer email, e a
      // empresa tornaria "verificada" a avaliação de quem quisesse.
      // Desde 2026-10-31 (decisão do dono) é preciso também que o autor tenha
      // provado o email (users.email_proven_at): o contacto sem sessão aceita
      // qualquer email e o registo com palavra-passe não o confirma, e a
      // empresa criaria assim contas-fantoche "verificadas". E nunca na
      // própria empresa: nem o dono da ficha nem o email público dela.
      const { rows: vc } = await client.query(
        `WITH eu AS (SELECT id, lower(trim(email)) AS email FROM users
                      WHERE id = $2 AND email_proven_at IS NOT NULL)
         SELECT 1 FROM eu
          WHERE NOT EXISTS (SELECT 1 FROM companies c
                             WHERE c.id = $1 AND (c.created_by = eu.id OR lower(trim(c.email)) = eu.email))
            AND (EXISTS (SELECT 1 FROM messages m
                          WHERE m.company_id = $1 AND m.sender = 'client'
                            AND (m.client_user_id = eu.id OR lower(m.client_email) = eu.email))
              OR EXISTS (SELECT 1 FROM quote_request_recipients r
                           JOIN quote_requests q ON q.id = r.request_id
                           JOIN messages m ON m.company_id = r.company_id AND m.sender = 'company'
                                          AND lower(m.client_email) = lower(q.client_email)
                                          AND m.created_at >= r.created_at
                          WHERE r.company_id = $1 AND lower(q.client_email) = eu.email)
              OR EXISTS (SELECT 1 FROM review_requests rr
                          WHERE rr.company_id = $1 AND rr.email = eu.email)
              OR EXISTS (SELECT 1 FROM tender_proposals p
                           JOIN tender_invites i ON i.id = p.invite_id
                           JOIN tenders t ON t.id = p.tender_id
                          WHERE i.company_id = $1 AND p.status = 'accepted' AND NOT t.is_test
                            AND (t.owner_user_id = eu.id OR lower(t.owner_email) = eu.email)))
          LIMIT 1`,
        [req.params.id, req.user.id]);
      const verified = !!vc[0];

      // Upsert: update if user already reviewed this company
      const { rows } = await client.query(
        `INSERT INTO reviews (company_id, user_id, score, score_quality, score_speed, score_communication, score_value, comment, verified_contact)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         ON CONFLICT (company_id, user_id)
         DO UPDATE SET score = EXCLUDED.score,
                       score_quality = EXCLUDED.score_quality,
                       score_speed = EXCLUDED.score_speed,
                       score_communication = EXCLUDED.score_communication,
                       score_value = EXCLUDED.score_value,
                       comment = EXCLUDED.comment, created_at = NOW(),
                       verified_contact = EXCLUDED.verified_contact
         RETURNING *`,
        [req.params.id, req.user.id, overall, sq, sp, scm, sv, comment || null, verified]
      );

      // Recalculate the company's aggregate rating in the same transaction.
      await client.query(
        `UPDATE companies SET
           rating  = (SELECT ROUND(AVG(score)::numeric, 1) FROM reviews WHERE company_id = $1),
           reviews = (SELECT COUNT(*) FROM reviews WHERE company_id = $1),
           updated_at = NOW()
         WHERE id = $1`,
        [req.params.id]
      );

      await client.query('COMMIT');

      // Notify the company by email (best-effort, after the response).
      // Ficha por reclamar (conta 7): a empresa não pediu nada. Só recebe aviso de um
      // autor com o email provado, e sem o nome nem o texto que ele escreveu.
      require('../adiar').adiar(() => pool.query(
        `SELECT c.name, c.email, c.created_by = 7 AS por_reclamar,
                (SELECT u.email_proven_at IS NOT NULL FROM users u WHERE u.id = $2) AS provado
           FROM companies c WHERE c.id = $1`, [req.params.id, req.user.id])
        .then(({ rows: co2 }) => {
          if (!co2[0] || !co2[0].email) return;
          const reservado = co2[0].por_reclamar;
          if (reservado && !co2[0].provado) return;
          const stars = '★'.repeat(overall) + '☆'.repeat(5 - overall);
          return sendBrandedEmail({
            to: co2[0].email,
            subject: `[Hivex] Nova avaliação ${stars} para ${co2[0].name}`,
            title: 'Hivex — Nova avaliação recebida',
            bodyHtml: `<p><strong>${esc((!reservado && req.user.name) || 'Um cliente')}</strong> avaliou <strong>${esc(co2[0].name)}</strong> com <strong>${stars} (${overall}/5)</strong>.</p>` +
              (comment && !reservado ? `<div style="background:#f9fafb;border:1px solid #e5e7eb;border-radius:8px;padding:14px 18px"><p style="margin:0;white-space:pre-wrap">${esc(comment)}</p></div>` : '') +
              `<p style="margin-top:16px">Pode responder à avaliação na sua página Hivex — as respostas do proprietário ficam visíveis para todos.</p>`,
          });
        }), 'aviso de avaliação nova');

      res.status(201).json(rows[0]);
    } catch (e) {
      await client.query('ROLLBACK').catch(() => {});
      throw e;
    } finally {
      client.release();
    }
  } catch (e) {
    next(e);
  }
});

module.exports = router;
