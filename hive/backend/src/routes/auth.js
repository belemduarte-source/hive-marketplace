const express = require('express');
const router = express.Router();
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const { OAuth2Client } = require('google-auth-library');
const pool = require('../db');
const { requireAuth, esquecerConta } = require('../middleware/auth');
const { adiar } = require('../adiar');
const { nomePessoa } = require('../limpa');
const { sendPasswordResetEmail, sendBrandedEmail, sendWelcomeEmail, esc } = require('../email');

const COOKIE_OPTS = {
  httpOnly: true,
  sameSite: 'lax',
  secure: process.env.NODE_ENV === 'production',
  path: '/',
  maxAge: 7 * 24 * 60 * 60 * 1000, // 7 days
};
// clearCookie only removes the cookie when the attributes match the ones it was
// set with (path/sameSite/secure) — otherwise some browsers keep it. Reuse the
// same flags minus maxAge.
const CLEAR_COOKIE_OPTS = { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', path: '/' };

// Lazy-init Google client so missing GOOGLE_CLIENT_ID only breaks /auth/google,
// not the whole server.
let _googleClient = null;
function googleClient() {
  if (!process.env.GOOGLE_CLIENT_ID) return null;
  if (!_googleClient) _googleClient = new OAuth2Client(process.env.GOOGLE_CLIENT_ID);
  return _googleClient;
}

function signToken(user) {
  return jwt.sign(
    // ep: emitido com o email já provado (o middleware verifica a sessão com uma
    // resposta guardada 60 s: ver sessaoRevogada em middleware/auth.js).
    { id: user.id, email: user.email, name: user.name, is_admin: user.is_admin, ep: !!user.email_proven_at },
    process.env.JWT_SECRET,
    { expiresIn: process.env.JWT_EXPIRES_IN || '7d' }
  );
}

// The native app sends `X-Hivex-Native: 1` (and runs from a capacitor:// origin).
// It can't use the httpOnly cookie cross-origin, so for those clients we ALSO
// return the JWT in the body to store as a bearer token. The web app never sets
// this header, so its token stays cookie-only (not exposed to page JS).
function isNativeReq(req) {
  const h = req.headers || {};
  return h['x-hivex-native'] === '1' ||
    /^(capacitor|ionic):/i.test(h['origin'] || '') ||
    /\b(capacitor|ionic)\b/i.test(h['user-agent'] || '');
}
function authBody(req, user, token) {
  const body = { user: safeUser(user) };
  if (isNativeReq(req)) body.token = token;
  return body;
}

// First-admin bootstrap: any user whose email is listed in the ADMIN_USERS
// env var (comma-separated) — or in the built-in owner list below — is
// promoted to is_admin=true on next login. Lets you grant admin without
// manual SQL. Returns the user (possibly with the flag flipped) so the
// caller can sign a token reflecting the new state.
const BUILTIN_ADMINS = ['geral.hivex@gmail.com'];
async function maybeBootstrapAdmin(user) {
  if (!user || user.is_admin) return user;
  // Só com o email provado: o registo com palavra-passe aceita qualquer endereço
  if (!user.email_proven_at) return user;
  const list = (process.env.ADMIN_USERS || '')
    .split(',')
    .concat(BUILTIN_ADMINS)
    .map(s => s.trim().toLowerCase())
    .filter(Boolean);
  if (!list.includes(String(user.email || '').toLowerCase())) return user;
  try {
    const { rows } = await pool.query(
      'UPDATE users SET is_admin = TRUE WHERE id = $1 RETURNING *',
      [user.id]
    );
    esquecerConta(user.id);
    console.log('[auth] promoted to admin via ADMIN_USERS:', user.email);
    return rows[0] || user;
  } catch (e) {
    console.error('[auth] admin bootstrap failed for', user.email, e.message);
    return user;
  }
}

function safeUser(user) {
  return {
    id: user.id, name: user.name, email: user.email,
    is_admin: user.is_admin,
    picture: user.picture || null,
    email_verified: !!user.email_verified,
    email_proven: !!user.email_proven_at,
  };
}

// ── Email verification ────────────────────────────────────────────────────────
// New accounts must confirm their address with a 6-digit code before they can
// register a company (user feedback). Google sign-ins skip it — Google already
// guarantees email_verified on the ID token.
function genCode() {
  return String(crypto.randomInt(100000, 1000000)); // 6 digits, no leading-zero loss
}

async function sendUserVerifyCode(user) {
  const code = genCode();
  await pool.query(
    `UPDATE users SET verify_code = $1, verify_expires = NOW() + interval '30 minutes' WHERE id = $2`,
    [code, user.id]
  );
  await sendBrandedEmail({
    to: user.email,
    subject: `${code} é o seu código Hivex`,
    title: 'Confirme o seu email',
    bodyHtml: `
      <p>Olá ${esc(user.name || '')},</p>
      <p>Use este código para confirmar o seu email na Hivex:</p>
      <p style="font-size:32px;font-weight:800;letter-spacing:8px;text-align:center;margin:18px 0">${code}</p>
      <p style="color:#6b7280;font-size:13px">O código expira em 30 minutos. Se não criou uma conta na Hivex, ignore este email.</p>`,
  });
}

// ── Prova do email ao entrar (código, Google, claim sem conta) ────────────────
// O registo com palavra-passe não confirma o email (decisão do dono, 2026-07), por
// isso alguém pode criar a conta com o email de outra pessoa antes dela. Na
// primeira prova, a palavra-passe pode ser de outra pessoa: deixa de funcionar e as
// sessões abertas até aqui terminam (decisão do dono, 2026-11-02). Quem usa a sua
// própria palavra-passe volta com o código por email ou define outra em
// "Esqueceu a palavra-passe?", e fica avisado por email.
// Quando as outras sessões de uma conta terminam, os avisos no telemóvel que elas
// ativaram também: senão quem lá estava continuava a receber o que chega à conta.
async function _semAvisos(id) {
  esquecerConta(id);
  await pool.query('DELETE FROM push_subscriptions WHERE user_id = $1', [id]).catch(() => {});
  await pool.query('DELETE FROM device_tokens WHERE user_id = $1', [id]).catch(() => {});
}
async function provarEmail(user) {
  if (user.email_verified && user.email_proven_at) return user;
  const perdeSenha = !user.email_proven_at && !!user.password_hash;
  const { rows } = await pool.query(
    `UPDATE users SET email_verified = TRUE, verify_code = NULL, verify_expires = NULL,
                      email_proven_at = COALESCE(email_proven_at, NOW()),
                      password_hash = CASE WHEN email_proven_at IS NULL THEN NULL ELSE password_hash END,
                      sessions_valid_from = CASE WHEN email_proven_at IS NULL THEN NOW() ELSE sessions_valid_from END
      WHERE id = $1 RETURNING *`, [user.id]);
  const provado = rows[0] || user;
  if (!user.email_proven_at) await _semAvisos(user.id);
  if (perdeSenha) {
    try {
      await sendBrandedEmail({
        to: provado.email,
        subject: '[Hivex] A palavra-passe da sua conta foi desativada',
        title: 'Hivex — Palavra-passe desativada',
        bodyHtml: `
      <p style="margin-top:0">Acabou de confirmar este email na Hivex. A conta tinha uma palavra-passe criada sem o email estar confirmado, por isso, por segurança, <strong>essa palavra-passe deixou de funcionar</strong> e as sessões abertas noutros dispositivos terminaram. Se outra pessoa tiver criado a conta com o seu email, já não consegue entrar.</p>
      <p><strong>Para entrar</strong>, use o código por email em <a href="https://www.hivex.pt" style="color:#f97316">hivex.pt</a>. Se preferir continuar com palavra-passe, escolha «Prefiro entrar com palavra-passe» e depois «Esqueceu a palavra-passe?» para definir outra.</p>
      <p style="color:#9ca3af;font-size:12px;margin-bottom:0">For security, the password on your Hivex account no longer works because this email was just confirmed. Sign in with an email code, or set a new password with “Forgot your password?”.</p>`,
      });
    } catch (e) {
      console.error('[auth] aviso de palavra-passe desativada falhou:', e.message);
    }
  }
  return provado;
}

// A conta deste email depois de o dono o provar: criada se ainda não existir.
async function contaDoEmailProvado(email, nome) {
  const procurar = async () => (await pool.query('SELECT * FROM users WHERE email = $1', [email])).rows[0];
  let user = await procurar();
  if (!user) {
    const { rows: created } = await pool.query(
      `INSERT INTO users (name, email, email_verified, email_proven_at) VALUES ($1, $2, TRUE, NOW())
       ON CONFLICT (email) DO NOTHING RETURNING *`, [nome, email]);
    if (created[0]) return { user: created[0], isNew: true };
    user = await procurar();   // registada entretanto
  }
  return { user: await provarEmail(user), isNew: false };
}

// Practical email-format check — not RFC-perfect, but rejects the obvious
// garbage at the door (no @, no dot, embedded whitespace).
const _EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
function normalizeEmail(input) {
  return String(input || '').trim().toLowerCase();
}
function isValidEmail(input) {
  const e = normalizeEmail(input);
  return e.length >= 5 && e.length <= 254 && _EMAIL_RE.test(e);
}

// Very-common-password floor. The 8-character minimum still admits '12345678'
// and similar trivials — block the worst offenders explicitly.
const _COMMON_PASSWORDS = new Set([
  '12345678','123456789','1234567890','qwerty123','password','password1',
  'password123','abc12345','iloveyou','letmein1','welcome1','admin123',
  'princess','football','monkey123','11111111','00000000','qwertyuiop',
  'baseball','master123','batman123','sunshine','pokemon1','starwars',
  'computer','superman','passw0rd','trustno1','dragon123','michael1',
]);
function passwordTooWeak(p) {
  return _COMMON_PASSWORDS.has(String(p).toLowerCase());
}

// Cloudflare Turnstile verification — no-op when TURNSTILE_SECRET_KEY isn't
// set, so the feature stays dormant until you configure it in Vercel.
// Strip BOM/zero-width and surrounding whitespace from the secret — pasted
// values often pick up a U+FEFF and Cloudflare returns success:false silently.
async function verifyTurnstile(token, ip) {
  const cleanEnv = (v) => (v == null ? '' : String(v)).replace(/^[﻿​\s]+|[﻿​\s]+$/g, '');
  const secret = cleanEnv(process.env.TURNSTILE_SECRET_KEY);
  if (!secret) return true;
  if (!token) return false;
  try {
    const params = new URLSearchParams({
      secret,
      response: String(token),
    });
    // remoteip intentionally omitted: on serverless/proxied requests (Vercel) the
    // observed IP often differs from the one that solved the challenge, which makes
    // Cloudflare return success:false with "remoteip-mismatch".
    const r = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body: params });
    const j = await r.json();
    if (!j.success) console.error('[turnstile] not verified, error-codes:', JSON.stringify(j['error-codes'] || j));
    return !!j.success;
  } catch (e) {
    console.error('[turnstile] verify failed:', e.message);
    return false;
  }
}

// POST /api/auth/register
router.post('/register', async (req, res, next) => {
  try {
    const { password, turnstileToken } = req.body;
    const name = nomePessoa(req.body && req.body.name);
    const email = normalizeEmail(req.body && req.body.email);
    if (!name || !email || !password) return res.status(400).json({ error: 'name, email e password são obrigatórios' });
    if (!isValidEmail(email)) return res.status(400).json({ error: 'Email inválido' });
    if (typeof password !== 'string' || password.length < 8 || !/[a-zA-Z]/.test(password) || !/[0-9]/.test(password)) return res.status(400).json({ error: 'A palavra-passe deve ter pelo menos 8 caracteres, incluindo letras e números' });
    if (passwordTooWeak(password)) return res.status(400).json({ error: 'Esta palavra-passe é demasiado comum. Escolha outra.' });

    if (!(await verifyTurnstile(turnstileToken, req.ip))) {
      return res.status(400).json({ error: 'Verificação de segurança falhou. Tente novamente.' });
    }

    const existing = await pool.query('SELECT id FROM users WHERE email = $1', [email.toLowerCase()]);
    // Don't leak whether the email is already registered — keep the response
    // shape generic so this endpoint can't be used to probe accounts.
    if (existing.rows.length > 0) {
      return res.status(409).json({ error: 'Não foi possível concluir o registo. Se já tem conta, faça login.' });
    }

    const passwordHash = await bcrypt.hash(password, 10);
    // Sem verificação obrigatória (decisão do dono, 2026-07): a conta nasce
    // ATIVA — clicar num link/código de email era fricção e os emails nem
    // sempre chegavam. Em vez disso segue um email de boas-vindas best-effort.
    const { rows } = await pool.query(
      `INSERT INTO users (name, email, password_hash, email_verified) VALUES ($1, $2, $3, TRUE) RETURNING *`,
      [name, email.toLowerCase(), passwordHash]
    );
    const user = rows[0];

    adiar(() => sendWelcomeEmail(user), 'email de boas-vindas');

    const token = signToken(user);
    res.cookie('hive_token', token, COOKIE_OPTS);
    res.status(201).json(authBody(req, user, token));
  } catch (e) {
    // Concurrent duplicate email that slipped past the existence check → the
    // UNIQUE constraint fires. Return the same generic 409 (no enumeration).
    if (e && e.code === '23505') {
      return res.status(409).json({ error: 'Não foi possível concluir o registo. Se já tem conta, faça login.' });
    }
    next(e);
  }
});

// POST /api/auth/send-verify — (re)send the account-confirmation code.
router.post('/send-verify', requireAuth, async (req, res, next) => {
  try {
    const { rows } = await pool.query('SELECT * FROM users WHERE id = $1', [req.user.id]);
    const user = rows[0];
    if (!user) return res.status(401).json({ error: 'Utilizador não encontrado' });
    // email_verified é TRUE para todas as contas; a prova é email_proven_at
    if (user.email_proven_at) return res.json({ ok: true, already: true });
    // No máximo 1 código por minuto e 5 por hora (cada um é um email para esse endereço)
    const { rows: lim } = await pool.query(
      `UPDATE users SET verify_sent_at = NOW(),
              verify_sends = CASE WHEN verify_window > NOW() - INTERVAL '1 hour' THEN verify_sends + 1 ELSE 1 END,
              verify_window = CASE WHEN verify_window > NOW() - INTERVAL '1 hour' THEN verify_window ELSE NOW() END
        WHERE id = $1 AND (verify_sent_at IS NULL OR verify_sent_at < NOW() - INTERVAL '60 seconds')
          AND NOT (verify_window > NOW() - INTERVAL '1 hour' AND verify_sends >= 5)
        RETURNING id`, [user.id]);
    if (!lim.length) return res.status(429).json({ error: 'Já enviámos um código há pouco. Use esse ou peça outro mais tarde.' });
    await sendUserVerifyCode(user);
    res.json({ ok: true });
  } catch (e) { next(e); }
});

// POST /api/auth/verify-email — { code } → marks the account email as confirmed.
router.post('/verify-email', requireAuth, async (req, res, next) => {
  try {
    const code = String(req.body && req.body.code || '').trim();
    if (!/^\d{6}$/.test(code)) return res.status(400).json({ error: 'Código inválido.' });
    const { rows } = await pool.query('SELECT * FROM users WHERE id = $1', [req.user.id]);
    const user = rows[0];
    if (!user) return res.status(401).json({ error: 'Utilizador não encontrado' });
    if (user.email_proven_at) return res.json({ ok: true, user: safeUser(user) });
    // 10 códigos errados em 24 h fecham a confirmação até ao dia seguinte
    if (user.verify_fails >= 10 && user.verify_window && Date.now() - new Date(user.verify_window).getTime() < 24 * 3600e3) {
      return res.status(429).json({ error: 'Demasiadas tentativas. Tente novamente amanhã.' });
    }
    if (!user.verify_code || user.verify_code !== code ||
        !user.verify_expires || new Date(user.verify_expires).getTime() < Date.now()) {
      // cada tentativa errada tira 6 dos 30 minutos: cinco, e é preciso outro código
      await pool.query(
        `UPDATE users SET verify_expires = verify_expires - INTERVAL '6 minutes',
                verify_fails = CASE WHEN verify_window > NOW() - INTERVAL '24 hours' THEN verify_fails + 1 ELSE 1 END,
                verify_window = CASE WHEN verify_window > NOW() - INTERVAL '24 hours' THEN verify_window ELSE NOW() END
          WHERE id = $1`, [user.id]);
      return res.status(400).json({ error: 'Código errado ou expirado. Peça um novo código.' });
    }
    const { rows: upd } = await pool.query(
      `UPDATE users SET email_verified = TRUE, email_proven_at = COALESCE(email_proven_at, NOW()),
                        verify_code = NULL, verify_expires = NULL
        WHERE id = $1 RETURNING *`, [user.id]);
    res.json({ ok: true, ...(await issueSession(req, res, upd[0])) });
  } catch (e) { next(e); }
});

// POST /api/auth/login
router.post('/login', async (req, res, next) => {
  try {
    const { password } = req.body;
    const email = normalizeEmail(req.body && req.body.email);
    if (!email || !password) return res.status(400).json({ error: 'email e password são obrigatórios' });

    const { rows } = await pool.query('SELECT * FROM users WHERE email = $1', [email]);
    // Conta sem palavra-passe (entra com código ou Google, ou perdeu-a ao provar o
    // email) responde como uma errada, para não revelar que o email tem conta. O
    // texto do frontend (toastBadCredentials) indica como voltar a entrar.
    if (!rows[0] || !rows[0].password_hash) return res.status(401).json({ error: 'Email ou palavra-passe incorretos' });

    const match = await bcrypt.compare(password, rows[0].password_hash);
    if (!match) return res.status(401).json({ error: 'Email ou palavra-passe incorretos' });

    const user = await maybeBootstrapAdmin(rows[0]);
    const token = signToken(user);
    res.cookie('hive_token', token, COOKIE_OPTS);
    res.json(authBody(req, user, token));
  } catch (e) {
    next(e);
  }
});

// ── Entrar com código por email (uma só porta, sem palavra-passe) ─────────────
// Serve para entrar E para criar conta: pede-se o email, chega um código de 6
// dígitos (10 min, 5 tentativas, guardado só como hash); ao confirmar entra-se
// na conta desse email — criada na hora se não existir. A prova é o controlo
// da caixa de correio, a mesma do "esqueci-me da palavra-passe". A resposta
// ao pedido é sempre igual (não revela se o email já tem conta).
const CODE_MAX_TRIES = 5, CODE_MIN_GAP_S = 45, CODE_MAX_PER_HOUR = 5;
function _codeHash(email, code) {
  return crypto.createHmac('sha256', String(process.env.JWT_SECRET || 'hivex-login-code'))
    .update(email + ':' + code).digest('hex');
}
function _nameFromEmail(email) {
  const local = String(email).split('@')[0].replace(/\d+/g, ' ').replace(/[._+-]+/g, ' ').trim();
  const n = local.split(/\s+/).filter(Boolean)
    .map(w => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()).join(' ');
  return (n || 'Utilizador').slice(0, 80);
}
// Sessão (cookie + corpo p/ a app nativa) — partilhada com o claim sem conta.
async function issueSession(req, res, user) {
  user = await maybeBootstrapAdmin(user);
  const token = signToken(user);
  res.cookie('hive_token', token, COOKIE_OPTS);
  return authBody(req, user, token);
}

// POST /api/auth/code/request — { email, turnstileToken }
router.post('/code/request', async (req, res, next) => {
  try {
    const email = normalizeEmail(req.body && req.body.email);
    if (!isValidEmail(email)) return res.status(400).json({ error: 'Indique um email válido.' });
    const { rows } = await pool.query('SELECT * FROM login_codes WHERE email = $1', [email]);
    const prev = rows[0];
    const agora = Date.now();
    const naJanela = !!prev && (agora - new Date(prev.window_start).getTime() < 3600e3);
    if (prev && agora - new Date(prev.last_sent_at).getTime() < CODE_MIN_GAP_S * 1000) {
      return res.status(429).json({ error: 'Acabámos de enviar um código — aguarde um minuto antes de pedir outro.' });
    }
    if (naJanela && prev.window_count >= CODE_MAX_PER_HOUR) {
      return res.status(429).json({ error: 'Pediu demasiados códigos para este email. Tente de novo dentro de uma hora.' });
    }
    // Anti-robô só no 1.º pedido da hora; os reenvios já estão limitados acima.
    if (!naJanela && !(await verifyTurnstile(req.body && req.body.turnstileToken, req.ip))) {
      return res.status(400).json({ error: 'Verificação de segurança falhou. Tente novamente.' });
    }
    const code = genCode();
    await pool.query(
      `INSERT INTO login_codes (email, code_hash, expires_at, attempts, last_sent_at, window_start, window_count)
       VALUES ($1, $2, NOW() + INTERVAL '10 minutes', 0, NOW(), NOW(), 1)
       ON CONFLICT (email) DO UPDATE SET
         code_hash = EXCLUDED.code_hash, expires_at = EXCLUDED.expires_at, attempts = 0, last_sent_at = NOW(),
         window_start = CASE WHEN login_codes.window_start > NOW() - INTERVAL '1 hour' THEN login_codes.window_start ELSE NOW() END,
         window_count = CASE WHEN login_codes.window_start > NOW() - INTERVAL '1 hour' THEN login_codes.window_count + 1 ELSE 1 END`,
      [email, _codeHash(email, code)]);
    try {
      await sendBrandedEmail({
        to: email,
        subject: `${code} é o seu código Hivex`,
        title: 'O seu código de acesso',
        bodyHtml: `
      <p style="margin-top:0">Use este código para entrar na Hivex:</p>
      <p style="font-size:34px;font-weight:800;letter-spacing:8px;text-align:center;margin:18px 0">${code}</p>
      <p style="color:#6b7280;font-size:13px">O código expira em 10 minutos. Se não foi você que o pediu, ignore este email — ninguém entra sem este código.</p>
      <p style="color:#9ca3af;font-size:12px;margin-bottom:0">Your Hivex sign-in code is ${code} (valid for 10 minutes).</p>`,
      });
    } catch (e) {
      console.error('[auth] envio do código de acesso falhou:', e.message);
      return res.status(502).json({ error: 'Não foi possível enviar o email agora. Tente de novo dentro de momentos.' });
    }
    res.json({ ok: true });
  } catch (e) { next(e); }
});

// POST /api/auth/code/verify — { email, code } → sessão (+ isNew)
router.post('/code/verify', async (req, res, next) => {
  try {
    const email = normalizeEmail(req.body && req.body.email);
    const code = String((req.body && req.body.code) || '').replace(/\D/g, '');
    if (!isValidEmail(email) || code.length !== 6) {
      return res.status(400).json({ error: 'Introduza o código de 6 dígitos.' });
    }
    const antes = (await pool.query('SELECT expires_at FROM login_codes WHERE email = $1', [email])).rows[0];
    if (!antes || new Date(antes.expires_at).getTime() < Date.now()) {
      return res.status(400).json({ error: 'O código expirou. Peça um novo.' });
    }
    // gasta a tentativa ANTES de comparar, num só passo: pedidos em paralelo não passam do limite
    const row = (await pool.query('UPDATE login_codes SET attempts = attempts + 1 WHERE email = $1 AND attempts < $2 RETURNING *', [email, CODE_MAX_TRIES])).rows[0];
    if (!row) {
      return res.status(429).json({ error: 'Demasiadas tentativas. Peça um novo código.' });
    }
    const a = Buffer.from(String(row.code_hash), 'hex');
    const b = Buffer.from(_codeHash(email, code), 'hex');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      const restam = CODE_MAX_TRIES - row.attempts;
      return res.status(400).json({ error: restam > 0
        ? `Código errado. ${restam === 1 ? 'Resta 1 tentativa' : 'Restam ' + restam + ' tentativas'}.`
        : 'Código errado. Peça um novo código.' });
    }
    // Código gasto (mantém os contadores de envio da janela).
    await pool.query(`UPDATE login_codes SET expires_at = NOW() - INTERVAL '1 second', attempts = $2 WHERE email = $1`,
      [email, CODE_MAX_TRIES]);

    // O código chegou a este email: fica provado (selo «contacto verificado»).
    const { user, isNew } = await contaDoEmailProvado(email, _nameFromEmail(email));
    if (isNew) adiar(() => sendWelcomeEmail(user), 'email de boas-vindas');
    res.json({ ...(await issueSession(req, res, user)), isNew });
  } catch (e) { next(e); }
});

// PATCH /api/auth/me — { name } (o login por código cria a conta com um nome
// provisório tirado do email; o utilizador corrige-o num passo).
router.patch('/me', requireAuth, async (req, res, next) => {
  try {
    const name = nomePessoa(req.body && req.body.name);
    if (name.length < 2 || name.length > 80) {
      return res.status(400).json({ error: 'Indique um nome com 2 a 80 caracteres.' });
    }
    const { rows } = await pool.query('UPDATE users SET name = $1 WHERE id = $2 RETURNING *', [name, req.user.id]);
    if (!rows[0]) return res.status(401).json({ error: 'Utilizador não encontrado' });
    // O nome vai no token (usado como remetente das mensagens) — reemitir.
    res.json(await issueSession(req, res, rows[0]));
  } catch (e) { next(e); }
});

// POST /api/auth/logout
router.post('/logout', (req, res) => {
  res.clearCookie('hive_token', CLEAR_COOKIE_OPTS);
  res.json({ ok: true });
});

// GET /api/auth/me — returns current user (fresh from the DB).
// Self-heal: requireAdmin trusts the JWT payload, so a token signed BEFORE an
// admin promotion (or demotion) keeps the old flag until re-login — the admin
// panel would open (this endpoint says is_admin) while every /api/admin call
// 403s (the cookie says otherwise). When the DB flag differs from the token,
// re-sign and refresh the cookie so the session catches up on next page load.
router.get('/me', requireAuth, async (req, res, next) => {
  try {
    const { rows } = await pool.query('SELECT * FROM users WHERE id = $1', [req.user.id]);
    if (!rows[0]) return res.status(401).json({ error: 'Utilizador não encontrado' });
    const user = rows[0];
    let token = null;
    // Com o email provado, o token novo leva `ep` e o middleware deixa de consultar
    // a BD em cada pedido desta sessão (só uma vez por minuto).
    const adminMudou = !!user.is_admin !== !!req.user.is_admin;
    if (adminMudou || (user.email_proven_at && !req.user.ep)) {
      token = signToken(user);
      res.cookie('hive_token', token, COOKIE_OPTS);
      if (adminMudou) console.log('[auth] refreshed session token (is_admin changed) for', user.email);
    }
    res.json(token ? authBody(req, user, token) : { user: safeUser(user) });
  } catch (e) {
    next(e);
  }
});

// GET /api/auth/config — public; surfaces the public keys the frontend needs
// to render Google sign-in and the Turnstile CAPTCHA. Empty strings mean the
// corresponding feature is disabled on the client (button/widget stays hidden).
router.get('/config', (req, res) => {
  res.json({
    googleClientId:    process.env.GOOGLE_CLIENT_ID || '',
    turnstileSiteKey:  process.env.TURNSTILE_SITE_KEY || '',
    assistantEnabled:  !!(process.env.AI_GATEWAY_API_KEY || process.env.VERCEL_OIDC_TOKEN),
  });
});

// POST /api/auth/google — exchange a Google ID token for a Hivex session cookie
// Body: { idToken: string }
//
// Behaviour:
//   - Verifies the ID token against GOOGLE_CLIENT_ID
//   - If a user exists with that google_id → log them in
//   - Else if a user exists with that email → link google_id to it, log them in
//   - Else → create a new user and log them in
router.post('/google', async (req, res, next) => {
  try {
    const client = googleClient();
    if (!client) {
      return res.status(503).json({ error: 'Google sign-in não está configurado' });
    }

    const { idToken } = req.body;
    if (!idToken) return res.status(400).json({ error: 'idToken é obrigatório' });

    let payload;
    try {
      const ticket = await client.verifyIdToken({
        idToken,
        audience: process.env.GOOGLE_CLIENT_ID,
      });
      payload = ticket.getPayload();
    } catch (e) {
      return res.status(401).json({ error: 'Token Google inválido' });
    }

    if (!payload || !payload.email_verified) {
      return res.status(401).json({ error: 'Email Google não verificado' });
    }

    const googleId = payload.sub;
    const email    = String(payload.email).toLowerCase();
    const name     = nomePessoa(payload.name || payload.given_name) || email.split('@')[0];
    const picture  = payload.picture || null;

    // 1. Try google_id
    let { rows } = await pool.query('SELECT * FROM users WHERE google_id = $1', [googleId]);
    let user = rows[0];

    // 2. Else try email — link this Google account to it
    if (!user) {
      ({ rows } = await pool.query('SELECT * FROM users WHERE email = $1', [email]));
      if (rows[0]) {
        const { rows: updated } = await pool.query(
          `UPDATE users SET google_id = $1, picture = COALESCE(picture, $2) WHERE id = $3 RETURNING *`,
          [googleId, picture, rows[0].id]
        );
        user = updated[0];
      }
    }

    // 3. Else create a new user.
    if (!user) {
      const { rows: created } = await pool.query(
        `INSERT INTO users (name, email, google_id, picture, company, phone, email_verified, email_proven_at)
         VALUES ($1, $2, $3, $4, '', '', TRUE, NOW())
         RETURNING *`,
        [name, email, googleId, picture]
      );
      user = created[0];
    }

    // Google guarantees email_verified on the ID token (checked above) — treat
    // any Google sign-in as a confirmed address. O email da conta só fica
    // provado (selo «contacto verificado») se for o do Google: a conta achada
    // pelo google_id guarda o email antigo se o da conta Google mudou.
    if (String(user.email || '').toLowerCase() === email) {
      user = await provarEmail(user);
    } else if (!user.email_verified) {
      const { rows: verified } = await pool.query(
        `UPDATE users SET email_verified = TRUE, verify_code = NULL, verify_expires = NULL
          WHERE id = $1 RETURNING *`, [user.id]);
      user = verified[0] || user;
    }

    user = await maybeBootstrapAdmin(user);
    const token = signToken(user);
    res.cookie('hive_token', token, COOKIE_OPTS);
    res.json(authBody(req, user, token));
  } catch (e) {
    next(e);
  }
});

// ── Password reset ────────────────────────────────────────────────────────
// POST /api/auth/forgot-password — body: { email }
// Always returns 200 to prevent account enumeration. If the email matches a
// real user, a reset token is generated and emailed.
router.post('/forgot-password', async (req, res, next) => {
  try {
    const email = normalizeEmail(req.body && req.body.email);
    if (!email) return res.status(400).json({ error: 'email é obrigatório' });
    if (!isValidEmail(email)) return res.status(400).json({ error: 'Email inválido' });

    // Don't leak whether the address is registered
    const generic = { ok: true, message: 'Se o email estiver registado, receberá em breve um link de recuperação.' };

    const { rows } = await pool.query('SELECT id, name, email FROM users WHERE email = $1', [email]);
    const user = rows[0];
    if (!user) return res.json(generic);

    const token = crypto.randomBytes(32).toString('hex');
    const expires = new Date(Date.now() + 60 * 60 * 1000); // 60 minutes
    await pool.query(
      'UPDATE users SET password_reset_token = $1, password_reset_expires_at = $2 WHERE id = $3',
      [token, expires, user.id]
    );

    const appUrl = (process.env.APP_URL || '').replace(/\/$/, '');
    const resetUrl = `${appUrl}/#reset-password/${token}`;
    adiar(() => sendPasswordResetEmail(user, resetUrl), 'email de recuperação da palavra-passe');

    res.json(generic);
  } catch (e) {
    next(e);
  }
});

// POST /api/auth/reset-password — body: { token, password }
router.post('/reset-password', async (req, res, next) => {
  try {
    const { token, password } = req.body || {};
    if (!token || !password) return res.status(400).json({ error: 'token e password são obrigatórios' });
    if (password.length < 8 || !/[a-zA-Z]/.test(password) || !/[0-9]/.test(password)) return res.status(400).json({ error: 'A palavra-passe deve ter pelo menos 8 caracteres, incluindo letras e números' });

    const { rows } = await pool.query(
      'SELECT id FROM users WHERE password_reset_token = $1 AND password_reset_expires_at > NOW()',
      [token]
    );
    if (!rows[0]) return res.status(400).json({ error: 'Hiperligação inválida ou expirada. Peça uma nova.' });

    // O link chegou ao email da conta: fica provado (selo «contacto verificado»).
    // As sessões abertas até aqui terminam: quem recupera a palavra-passe pode estar
    // a tirar outra pessoa da conta.
    const passwordHash = await bcrypt.hash(password, 10);
    await pool.query(
      `UPDATE users SET password_hash = $1, password_reset_token = NULL, password_reset_expires_at = NULL,
                        sessions_valid_from = NOW(),
                        email_proven_at = COALESCE(email_proven_at, NOW())
        WHERE id = $2`,
      [passwordHash, rows[0].id]
    );
    await _semAvisos(rows[0].id);
    res.json({ ok: true });
  } catch (e) {
    next(e);
  }
});

// ── Account self-service ──────────────────────────────────────────────────
// POST /api/auth/change-password — body: { currentPassword, newPassword }
// Google-only users (no password_hash) can't use this — they'd need to set
// a password first via password reset.
router.post('/change-password', requireAuth, async (req, res, next) => {
  try {
    const { currentPassword, newPassword } = req.body || {};
    if (!newPassword || newPassword.length < 8) {
      return res.status(400).json({ error: 'A palavra-passe deve ter pelo menos 8 caracteres, incluindo letras e números' });
    }
    if (passwordTooWeak(newPassword)) {
      return res.status(400).json({ error: 'Esta palavra-passe é demasiado comum. Escolha outra.' });
    }

    const { rows } = await pool.query('SELECT id, password_hash FROM users WHERE id = $1', [req.user.id]);
    const user = rows[0];
    if (!user) return res.status(401).json({ error: 'Utilizador não encontrado' });
    if (!user.password_hash) {
      return res.status(400).json({ error: 'Esta conta não tem palavra-passe definida. Use a recuperação por email.' });
    }
    if (!currentPassword || !(await bcrypt.compare(currentPassword, user.password_hash))) {
      return res.status(401).json({ error: 'Palavra-passe atual incorreta' });
    }

    const hash = await bcrypt.hash(newPassword, 10);
    // As outras sessões terminam; esta continua, com um token novo. A hora é a
    // deste servidor, a mesma do token: a da BD podia ir um segundo à frente.
    const { rows: nova } = await pool.query(
      'UPDATE users SET password_hash = $1, sessions_valid_from = $3 WHERE id = $2 RETURNING *', [hash, user.id, new Date()]);
    await _semAvisos(user.id);
    res.json({ ok: true, ...(await issueSession(req, res, nova[0])) });
  } catch (e) {
    next(e);
  }
});

// DELETE /api/auth/me — permanently delete the caller's account.
// Body: { password } if the account has a password set (skipped for Google-only
// users, since the JWT cookie is itself proof of authentication). Companies
// created by the user are kept (created_by → NULL); reviews + favourites
// cascade-delete via the schema's foreign-key rules.
router.delete('/me', requireAuth, async (req, res, next) => {
  try {
    const { rows } = await pool.query('SELECT id, email, password_hash FROM users WHERE id = $1', [req.user.id]);
    const user = rows[0];
    if (!user) return res.status(401).json({ error: 'Utilizador não encontrado' });

    if (user.password_hash) {
      const pwd = req.body?.password;
      if (!pwd || !(await bcrypt.compare(pwd, user.password_hash))) {
        return res.status(401).json({ error: 'Palavra-passe incorreta' });
      }
    }

    // Os concursos da conta saem com ela (ON DELETE CASCADE); os anexos vivem
    // no Blob privado e vão para o "lixo" dos concursos, que os apaga mesmo
    // que o Blob falhe agora (routes/tenders.js, _paraLixo).
    try {
      const { rows: fs } = await pool.query(
        `SELECT f.pathname FROM tender_files f JOIN tenders t ON t.id = f.tender_id
          WHERE t.owner_user_id = $1 AND f.status <> 'deleted'`, [user.id]);
      if (fs.length) await require('./tenders')._paraLixo(fs.map(f => f.pathname));
    } catch (e) { console.error('[auth] anexos dos concursos por apagar:', e.message); }
    // O mesmo para as fotos e os documentos dos anúncios do Marketplace (e os
    // anexos das propostas que esses anúncios receberam), que também saem em cascata.
    try {
      const { rows: fs } = await pool.query(
        `SELECT f.pathname FROM obra_files f JOIN obra_posts p ON p.id = f.post_id
          WHERE p.owner_user_id = $1 AND f.status <> 'deleted'`, [user.id]);
      if (fs.length) await require('./tenders')._paraLixo(fs.map(f => f.pathname));
    } catch (e) { console.error('[auth] anexos do Marketplace por apagar:', e.message); }
    await pool.query('DELETE FROM users WHERE id = $1', [user.id]);
    esquecerConta(user.id);
    // O email sai também dos códigos de acesso: a política promete apagar os
    // dados da conta e um código ainda válido voltaria a criá-la. Se isto
    // falhar, a limpeza diária apanha a linha (routes/marketplace.js).
    await pool.query('DELETE FROM login_codes WHERE email = $1', [normalizeEmail(user.email)])
      .catch(e => console.error('[auth] código de acesso por apagar:', e.message));
    res.clearCookie('hive_token', CLEAR_COOKIE_OPTS);
    res.json({ ok: true });
  } catch (e) {
    next(e);
  }
});

module.exports = router;
// Partilhadas com o claim sem conta (routes/marketplace.js): mesma sessão/cookie e
// a mesma prova do email.
module.exports.issueSession = issueSession;
module.exports.contaDoEmailProvado = contaDoEmailProvado;
