const jwt = require('jsonwebtoken');
const pool = require('../db');

// Pull the JWT from the httpOnly cookie (web) or, failing that, an
// `Authorization: Bearer <jwt>` header (the native app, where cross-origin
// cookies don't flow). Cookie-first keeps the web path byte-for-byte unchanged.
function extractToken(req) {
  if (req.cookies && req.cookies.hive_token) return req.cookies.hive_token;
  const auth = req.headers && req.headers.authorization;
  if (auth && auth.startsWith('Bearer ')) return auth.slice(7).trim();
  return null;
}

// As sessões de antes da primeira prova do email deixam de valer (provarEmail,
// routes/auth.js): podem ser de quem registou o email de outra pessoa. Um JWT não
// se revoga sozinho, por isso consulta-se a BD, mas só para tokens emitidos com o
// email por provar (sem `ep`): com o email provado não há nada a revogar e o
// pedido não paga esta consulta. Uma falha da BD não termina a sessão.
//
// Desde 2026-12-20 também os tokens com `ep` são verificados, com a resposta
// guardada 60 s por instância: mudar a palavra-passe termina as outras sessões, e
// tirar a alguém os poderes de administrador (ou apagar a conta) vale em um minuto,
// não quando o token expira.
const _contas = new Map();   // id → { em, conta }
const CONTA_MS = 60 * 1000;
async function _conta(id, fresca) {
  const k = String(id), g = _contas.get(k);
  if (!fresca && g && Date.now() - g.em < CONTA_MS) return g.conta;
  const { rows } = await pool.query('SELECT sessions_valid_from, is_admin, email_proven_at FROM users WHERE id = $1', [id]);
  if (_contas.size > 5000) _contas.clear();
  _contas.set(k, { em: Date.now(), conta: rows[0] || null });
  return rows[0] || null;
}
function esquecerConta(id) { _contas.delete(String(id)); }

// fresca: sem a resposta guardada. As rotas /api/auth/ emitem tokens novos: com a
// cópia de outra instância, um token revogado há segundos ainda ganhava um novo.
async function sessaoRevogada(payload, fresca) {
  try {
    const conta = await _conta(payload.id, fresca || !payload.ep);
    if (!conta) return true;   // conta apagada
    if (payload.is_admin && conta.is_admin !== true) payload.is_admin = false;
    const desde = conta.sessions_valid_from;
    return !!desde && payload.iat < Math.floor(new Date(desde).getTime() / 1000);
  } catch (e) {
    console.error('[auth] verificação da sessão falhou:', e.message);
    return false;
  }
}

async function requireAuth(req, res, next) {
  const token = extractToken(req);
  if (!token) return res.status(401).json({ error: 'Não autenticado' });

  let payload;
  try {
    payload = jwt.verify(token, process.env.JWT_SECRET);
  } catch {
    return res.status(401).json({ error: 'Token inválido ou expirado' });
  }
  if (await sessaoRevogada(payload, String(req.originalUrl || '').startsWith('/api/auth/'))) return res.status(401).json({ error: 'Token inválido ou expirado' });
  req.user = payload;
  next();
}

function requireAdmin(req, res, next) {
  requireAuth(req, res, async () => {
    if (req.user.is_admin) return next();
    // The admin flag lives in the JWT, so a token signed BEFORE a promotion
    // says false for up to 7 days. Before rejecting, check the DB — the flag
    // there is the source of truth. Costs one indexed query and only on the
    // would-be-rejected path, so regular admin traffic never pays it.
    try {
      const { rows } = await pool.query('SELECT is_admin FROM users WHERE id = $1', [req.user.id]);
      if (rows[0] && rows[0].is_admin === true) {
        req.user.is_admin = true;
        return next();
      }
    } catch (_) { /* DB hiccup → fall through to the 403 */ }
    return res.status(403).json({ error: 'Acesso restrito a administradores' });
  });
}

// Like requireAuth, but never blocks the request — populates req.user when a
// valid token is present, leaves it undefined otherwise. Useful for endpoints
// whose response shape depends on whether the caller is the resource owner.
async function optionalAuth(req, res, next) {
  const token = extractToken(req);
  if (token) {
    try {
      const payload = jwt.verify(token, process.env.JWT_SECRET);
      if (!(await sessaoRevogada(payload))) req.user = payload;
    } catch { /* ignore */ }
  }
  next();
}

// Backfill req.user.is_admin from the DB when the JWT says false. The flag
// lives in the 7-day token, so a session signed before a promotion keeps the
// old value — route handlers that mix owner/admin logic (PUT/DELETE company,
// review replies) call this before trusting req.user.is_admin. One indexed
// query, and only on the paths that would otherwise be rejected.
async function ensureAdminFlag(req) {
  if (!req.user || req.user.is_admin) return;
  try {
    const { rows } = await pool.query('SELECT is_admin FROM users WHERE id = $1', [req.user.id]);
    if (rows[0] && rows[0].is_admin === true) req.user.is_admin = true;
  } catch (_) { /* DB hiccup → keep the token's value */ }
}

// O que é mostrado só por ter sido escrito para o email da conta (conversas,
// pedidos feitos sem entrar) exige que a conta tenha provado esse email: o registo
// com palavra-passe não o confirma, e dava para ler as conversas de outra pessoa.
async function emailProvado(userId) {
  const { rows } = await pool.query('SELECT 1 FROM users WHERE id = $1 AND email_proven_at IS NOT NULL', [userId]);
  return rows.length > 0;
}
async function requireEmailProvado(req, res, next) {
  try {
    if (await emailProvado(req.user.id)) return next();
    res.status(403).json({ error: 'Confirme o seu email para ver as suas mensagens.', code: 'EMAIL_NOT_PROVEN' });
  } catch (e) { next(e); }
}

module.exports = { requireAuth, requireAdmin, optionalAuth, extractToken, ensureAdminFlag, emailProvado, requireEmailProvado, esquecerConta };
