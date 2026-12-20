// Trabalho depois da resposta (emails, avisos) sem que a função do Vercel pare a
// meio: a promessa fica registada no pedido (o mesmo que o waitUntil de
// @vercel/functions faz por dentro). Fora do Vercel corre solta.
function adiar(makePromise, label) {
  const task = Promise.resolve()
    .then(makePromise)
    .catch(err => console.error(`[adiado] ${label} falhou:`, err && (err.stack || err.message || err)));
  try {
    const ctxStore = globalThis[Symbol.for('@vercel/request-context')];
    const ctx = ctxStore && typeof ctxStore.get === 'function' ? ctxStore.get() : null;
    if (ctx && typeof ctx.waitUntil === 'function') ctx.waitUntil(task);
  } catch (_) {}
  return task;
}

// Rotas chamadas pelo cron do Vercel. Com CRON_SECRET definido, o Vercel envia-o
// sozinho e só ele serve; o cabeçalho x-vercel-cron (que qualquer um pode
// escrever) só conta enquanto a variável não existir, para os crons não pararem.
function eCron(req) {
  const secret = process.env.CRON_SECRET;
  if (secret) return req.headers.authorization === `Bearer ${secret}`;
  return !!req.headers['x-vercel-cron'];
}
module.exports = { adiar, eCron };
