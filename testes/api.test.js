// Cenários da API: o que dá dinheiro e o que não pode falhar. Correm por ordem, na mesma base.
const { test, before, after } = require('node:test'), assert = require('node:assert/strict');
const fs = require('fs'), os = require('os'), path = require('path'), { execFileSync } = require('child_process');
const { ambiente, ate, CONTAS, HIVE, BACK } = require('./ambiente');
let a, p, sql;
before(async () => { a = await ambiente(); ({ pede: p, sql } = a); });
after(async () => { if (a) await a.fecha(); });
const ok = (r, s = 200) => { assert.equal(r.status, s, `esperava ${s}: ${r.texto.slice(0, 300)}`); return r.corpo; };
const PEDIDO = { name: 'Rita', email: 'rita@cliente.example', sector: 'eletricistas', description: 'Trocar o quadro elétrico de uma moradia', city: 'Lisboa', country: 'pt', lat: 38.72, lng: -9.14 };
const pedido = (x) => p(null, 'POST', '/quote-requests', { ...PEDIDO, ...x });

test('1. tabelas criadas sem falhas, e repetir não estraga dados', async () => {
  assert.match(a.primeiroArranque, /Schema migrations: \d+ OK, 0 failed/);
  // a conta da plataforma fica reservada e a numeração não repete a de uma base anterior
  assert.deepEqual(a.baseNova, { plataforma: 'plataforma@hivex.invalid', contas: 100000, empresas: 100000 });
  const conta = () => sql(`SELECT (SELECT COUNT(*) FROM users)::int AS u, (SELECT string_agg(c::text, '|' ORDER BY id) FROM companies c) AS c`);
  const [antes] = await conta();
  await sql('UPDATE schema_version SET version = 1');
  assert.match(await a.reinicia(), /Schema migrations: \d+ OK, 0 failed/);
  assert.deepEqual((await conta())[0], antes);
  assert.doesNotMatch(await a.reinicia(), /Schema migrations/, 'com a versão certa não volta a correr');
});

test('2. contas: registo, entrada e confirmação do email', async () => {
  const nova = { name: 'Nova Pessoa', email: 'nova@cliente.example', password: 'Palavra7segura' };
  ok(await p(null, 'POST', '/auth/register', { ...nova, password: 'curta' }), 400);
  ok(await p(null, 'POST', '/auth/register', nova), 201);
  ok(await p(null, 'POST', '/auth/register', nova), 409);
  ok(await p(null, 'POST', '/auth/login', { ...nova, password: 'errada12345' }), 401);
  const r = await p(null, 'POST', '/auth/login', nova); ok(r);
  const s = { cookie: r.cab.get('set-cookie').split(';')[0] };
  assert.equal(ok(await p(null, 'GET', '/auth/me', undefined, s)).user.email_proven, false);
  ok(await p(null, 'POST', '/auth/send-verify', {}, s));
  const [{ verify_code }] = await sql(`SELECT verify_code FROM users WHERE email = $1`, [nova.email]);
  ok(await p(null, 'POST', '/auth/verify-email', { code: verify_code === '111111' ? '222222' : '111111' }, s), 400);
  assert.equal(ok(await p(null, 'POST', '/auth/verify-email', { code: verify_code }, s)).user.email_proven, true);
  ok(await p(null, 'GET', '/auth/me'), 401);
});

test('3. reclamar uma ficha: código, aprovação e edição', async () => {
  ok(await p('cliente2', 'PUT', '/companies/104', { phone: '911111111' }), 403);
  ok(await p('cliente2', 'POST', '/claims/104', {}));
  const [{ code }] = await sql(`SELECT code FROM claims WHERE company_id = 104`);
  ok(await p('cliente', 'POST', '/claims/verify', { companyId: 104, code }), 400);
  ok(await p('cliente2', 'POST', '/claims/verify', { companyId: 104, code }));
  ok(await p('cliente2', 'PUT', '/companies/104', { phone: '911111111' }), 403);
  const [{ id }] = await sql(`SELECT id FROM claims WHERE company_id = 104`);
  ok(await p('cliente2', 'POST', `/admin/claims/${id}/aprovar`, {}), 403);
  ok(await p('admin', 'POST', `/admin/claims/${id}/aprovar`, {}));
  ok(await p('cliente2', 'PUT', '/companies/104', { phone: '911111111' }));
  const [f] = await sql(`SELECT phone, name, lat, created_by FROM companies WHERE id = 104`);
  assert.deepEqual([f.phone, f.name, f.lat, Number(f.created_by)], ['911111111', 'Canalizações do Norte, Lda', 41.15, CONTAS.cliente2]);
  ok(await p('cliente', 'POST', '/claims/104', {}), 409);
});

test('4. pedido de orçamento chega às empresas certas e não se repete', async () => {
  const [r1, r2, r3] = await Promise.all([pedido(), pedido(), pedido({ email: 'RITA@cliente.example' })]);
  assert.deepEqual([r1.status, r2.status, r3.status].sort(), [200, 200, 201]);
  assert.deepEqual(r1.corpo.empresas, r2.corpo.empresas);
  assert.deepEqual(r1.corpo.empresas.map(e => e.id).sort(), [101, 102, 103]);
  assert.equal((await sql(`SELECT 1 FROM quote_requests WHERE lower(client_email) = 'rita@cliente.example'`)).length, 1);
  await ate(async () => (await sql(`SELECT 1 FROM quote_request_recipients WHERE status = 'sent'`)).length === 3, 'os 3 emails saírem');
  for (const id of [101, 102, 103]) assert.equal(a.correio.para(`empresa${id}@teste.example`).length, 1);
  ok(await pedido({ lat: null }), 422);
  assert.equal(ok(await pedido({ sector: 'piscinas' }), 201).notified, 0);
  // a quem já se escreveu diretamente não chega outra vez; sem prazo nem orçamento, o email não fala neles
  assert.deepEqual(ok(await pedido({ email: 'menos@cliente.example', menos: 101 }), 201).empresas.map(e => e.id).sort(), [102, 103]);
  await ate(async () => [102, 103].every(id => a.correio.para(`empresa${id}@teste.example`).length === 2), 'os 2 emails saírem');
  const txt = JSON.stringify(a.correio.para('empresa102@teste.example'));
  assert.match(txt, /Trocar o quadro/); assert.doesNotMatch(txt, /a definir|Prazo desejado/);
});

test('5. emails de orçamento que falham são reenviados no dia seguinte, até 3 tentativas', async () => {
  a.correio.ligado = false;
  ok(await pedido({ email: 'falha@cliente.example' }), 201);
  const est = async () => (await sql(`SELECT r.status, r.attempts, r.company_id::int AS id FROM quote_request_recipients r JOIN quote_requests q ON q.id = r.request_id WHERE q.client_email = 'falha@cliente.example' ORDER BY 3`));
  await ate(async () => (await est()).every(x => x.status === 'failed'), 'os emails falharem');
  const reenvia = async () => ok(await a.cron('/messages/purge')).orcamentosReenviados;
  assert.equal((await reenvia()).tentados, 0, 'só passados 10 minutos');
  await sql(`UPDATE quote_request_recipients SET created_at = NOW() - INTERVAL '1 hour' WHERE status = 'failed'`);
  await sql(`INSERT INTO email_optouts (email) VALUES ('empresa103@teste.example')`);
  assert.deepEqual(await reenvia(), { tentados: 2, enviados: 0 });
  assert.equal(ok(await p('admin', 'GET', '/admin/marketplace-health?days=30')).canais.orcamentos.falhados, 3);
  a.correio.ligado = true;
  assert.deepEqual(await reenvia(), { tentados: 2, enviados: 2 });
  assert.deepEqual((await est()).map(x => [x.id, x.status, x.attempts]), [[101, 'sent', 3], [102, 'sent', 3], [103, 'failed', 1]]);
  await sql(`DELETE FROM email_optouts`);
  await sql(`UPDATE quote_request_recipients SET attempts = 3 WHERE status = 'failed'`);
  assert.equal((await reenvia()).tentados, 0, 'à terceira para');
});

const ANUNCIO = { title: 'Instalação elétrica nova', description: 'Moradia T3 para refazer toda a instalação elétrica.', area: 'instalacoes', activities: ['eletricistas'], concelho: 'Lisboa', start_wish: 'flexivel', days: 30, phone: '912345678', address: 'Rua Secreta 9' };
const PROPOSTA = { price: 1000, vat: 'acresce', vat_rate: 23, included: 'Quadro, disjuntores e mão de obra', duration_value: 2, duration_unit: 'dias' };
test('6. Marketplace: publicar, propor às cegas e escolher', async () => {
  const cfg = ok(await p(null, 'GET', '/obras/config'));
  const corpo = { ...ANUNCIO, start_wish: (cfg.inicio || cfg.start || [ANUNCIO.start_wish])[0] };
  ok(await p(null, 'POST', '/obras', corpo), 401);
  assert.equal(ok(await p('porProvar', 'POST', '/obras', corpo), 403).code, 'EMAIL_NOT_PROVEN');
  const { id } = ok(await p('cliente', 'POST', '/obras', corpo), 201);
  const publico = await p(null, 'GET', '/obras/' + id); ok(publico);
  for (const segredo of ['Rua Secreta', '912345678', 'cliente@teste.example']) assert.ok(!publico.texto.includes(segredo), 'mostra ' + segredo + ' a quem não tem sessão');
  ok(await p('porProvar', 'PUT', `/obras/${id}/proposta`, PROPOSTA), 403);
  ok(await p('empresaA', 'PUT', `/obras/${id}/proposta`, { ...PROPOSTA, vat_rate: 99 }), 400);
  ok(await p('empresaA', 'PUT', `/obras/${id}/proposta`, PROPOSTA));
  ok(await p('empresaB', 'PUT', `/obras/${id}/proposta`, { ...PROPOSTA, price: 1100, vat: 'incluido', vat_rate: 23 }));
  assert.ok(!(await p('empresaB', 'GET', '/obras/' + id)).texto.includes('100000'), 'a empresa B vê o preço da A');
  const linhas = await sql(`SELECT id, company_id::int AS e, vat_rate::float AS taxa FROM obra_proposals WHERE post_id = $1 ORDER BY 2`, [id]);
  assert.deepEqual(linhas.map(l => [l.e, l.taxa]), [[101, 23], [102, null]]);
  ok(await p('cliente2', 'POST', `/obras/${id}/proposals/${linhas[0].id}/decision`, { decision: 'accepted' }), 404);
  ok(await p('cliente', 'POST', `/obras/${id}/proposals/${linhas[1].id}/decision`, { decision: 'accepted' }));
  ok(await p('cliente', 'POST', `/obras/${id}/proposals/${linhas[0].id}/decision`, { decision: 'accepted' }), 409);
  assert.deepEqual((await sql(`SELECT status FROM obra_proposals WHERE post_id = $1 ORDER BY company_id`, [id])).map(x => x.status), ['declined', 'accepted']);
});

test('7. concurso: rascunho, convites, proposta e decisão', async () => {
  const prazo = new Date(Date.now() + 10 * 864e5).toISOString().slice(0, 10);
  const { tender: { id } } = ok(await p('cliente', 'POST', '/tenders', { title: 'Pintura de prédio', description: 'Pintar a fachada de um prédio de quatro andares.', city: 'Lisboa', country: 'pt', lat: 38.72, lng: -9.14, deadline: prazo, criteria: { sectors: ['eletricistas'], radius: 50 } }), 201);
  ok(await p('cliente2', 'GET', '/tenders/' + id), 404);
  ok(await p('cliente2', 'POST', `/tenders/${id}/publish`, { companyIds: [101] }), 404);
  assert.equal(ok(await p('cliente', 'POST', `/tenders/${id}/publish`, { companyIds: [101, 102] })).invited, 2);
  await ate(async () => (await sql(`SELECT 1 FROM tender_invites WHERE tender_id = $1 AND status = 'sent'`, [id])).length === 2, 'os convites saírem');
  const convites = await sql(`SELECT id FROM tender_invites WHERE tender_id = $1 ORDER BY company_id`, [id]);
  const ref = 'i' + convites[0].id;   // a empresa com sessão entra pelo número do convite
  const prop = { price: 1000, vat: 'acresce', vat_rate: '6', duration: '3 semanas', contact_name: 'Ana', contact_email: 'ana@alfa.example' };
  ok(await p('cliente2', 'PUT', `/tender-invites/${ref}/proposal`, prop), 404);
  ok(await p('empresaA', 'PUT', `/tender-invites/${ref}/proposal`, prop));
  const visto = ok(await p('cliente', 'GET', '/tenders/' + id));
  assert.match(JSON.stringify(visto), /"vat_rate":6\b/);
  const [{ id: pid }] = await sql(`SELECT id FROM tender_proposals WHERE tender_id = $1`, [id]);
  ok(await p('cliente', 'POST', `/tenders/${id}/proposals/${pid}/decision`, { decision: 'accepted' }));
  ok(await p('cliente', 'POST', `/tenders/${id}/proposals/${pid}/decision`, { decision: 'declined' }), 409);
  ok(await p('empresaA', 'PUT', `/tender-invites/${ref}/proposal`, prop), 409);
});

test('8. mensagens: só o dono da ficha lê, e só responde a quem lhe escreveu', async () => {
  ok(await p(null, 'POST', '/companies/101/contact', { name: 'Zé', email: 'ze@cliente.example', message: 'Boa tarde, preciso de um orçamento.' }));
  await ate(async () => (await sql(`SELECT 1 FROM messages WHERE client_email = 'ze@cliente.example'`)).length, 'a mensagem ficar gravada');
  assert.match((await p('empresaA', 'GET', '/messages/company/101')).texto, /preciso de um orçamento/);
  ok(await p('empresaB', 'GET', '/messages/company/101'), 403);
  const responde = (quem, email) => p(quem, 'POST', '/messages/company/101/reply', { clientEmail: email, body: 'Bom dia, claro que sim.' });
  ok(await responde('empresaB', 'ze@cliente.example'), 403);
  ok(await responde('empresaA', 'desconhecido@cliente.example'), 403);
  for (let i = 0; i < 3; i++) ok(await responde('empresaA', 'ze@cliente.example'), 201);
  ok(await responde('empresaA', 'ze@cliente.example'), 429);
  await ate(() => a.correio.para('ze@cliente.example').length >= 3, 'os emails ao cliente');
});

test('9. avaliações: uma por pessoa e a média certa', async () => {
  ok(await p(null, 'POST', '/companies/102/reviews', { score: 5 }), 401);
  ok(await p('cliente', 'POST', '/companies/102/reviews', {}), 400);
  for (const [quem, score] of [['cliente', 2], ['cliente', 5], ['cliente2', 4]]) assert.ok((await p(quem, 'POST', '/companies/102/reviews', { score, comment: 'Bom trabalho' })).status < 300);
  const [c] = await sql(`SELECT rating::float AS r, reviews AS n FROM companies WHERE id = 102`);
  assert.deepEqual(c, { r: 4.5, n: 2 });
});

test('10. pagamento do destaque: assinatura, uma só vez, e fim do prazo', async () => {
  await sql(`INSERT INTO feature_orders (company_id, user_id, stripe_session, status, months, amount_cents) VALUES (101, $1, 'cs_teste', 'pending', 3, 5700)`, [CONTAS.empresaA]);
  const corpo = JSON.stringify({ id: 'evt_1', object: 'event', type: 'checkout.session.completed', data: { object: { id: 'cs_teste', metadata: { companyId: '101', months: '3' } } } });
  const envia = (segredo) => p(null, 'POST', '/billing/webhook', corpo, { 'stripe-signature': a.stripe('sk_test_x').webhooks.generateTestHeaderString({ payload: corpo, secret: segredo }) });
  const ate_ = async () => (await sql(`SELECT featured, round(extract(epoch FROM featured_until - NOW()) / 86400)::int AS dias FROM companies WHERE id = 101`))[0];
  ok(await envia('whsec_falso'), 400);
  assert.equal((await ate_()).featured, false);
  ok(await envia(a.WH));
  const uma = await ate_();
  assert.ok(uma.featured && uma.dias >= 89 && uma.dias <= 92, JSON.stringify(uma));
  assert.equal(ok(await envia(a.WH)).repetido, true);
  assert.deepEqual(await ate_(), uma);
  await sql(`UPDATE companies SET featured_until = NOW() - INTERVAL '1 day' WHERE id = 101`);
  ok(await a.cron('/billing/expire-features'));
  assert.equal((await ate_()).featured, false);
});

test('11. quem não pode, não entra', async () => {
  const [{ id: obra }] = await sql(`SELECT id FROM obra_posts LIMIT 1`), [{ id: conc }] = await sql(`SELECT id FROM tenders LIMIT 1`);
  const rotas = [
    // método, caminho, sem sessão, conta sem direitos
    ['GET', '/admin/stats', 401, 403], ['GET', '/admin/companies', 401, 403], ['GET', '/admin/claims', 401, 403],
    ['GET', '/admin/marketplace-health', 401, 403], ['PUT', '/admin/companies/101/status', 401, 403],
    ['PUT', '/admin/companies/101/featured', 401, 403], ['GET', '/obras/admin', 401, 403], ['POST', `/obras/${obra}/remove`, 401, 403],
    ['PUT', '/companies/101', 401, 403], ['DELETE', '/companies/101', 401, 403], ['GET', '/companies/101/analytics', 401, 403],
    ['GET', '/messages/company/101', 401, 403], ['GET', '/messages/mine', 401, 403], ['POST', '/billing/feature-checkout', 401, 403],
    ['PATCH', `/obras/${obra}`, 401, 404], ['POST', `/obras/${obra}/close`, 401, 404],
    ['GET', `/tenders/${conc}`, 401, 404], ['DELETE', `/tenders/${conc}`, 401, 404], ['POST', `/tenders/${conc}/close`, 401, 404],
    ['GET', '/favourites', 401, 200], ['GET', '/quote-requests/mine', 401, 200], ['GET', '/requests/received', 401, 200],
    ['GET', '/messages/purge', 401, 401], ['GET', '/billing/expire-features', 401, 401], ['GET', '/saved-searches/digest', 401, 401],
  ];
  const erradas = [];
  for (const [m, c, semSessao, semDireitos] of rotas) {
    const corpo = m === 'GET' || m === 'DELETE' ? undefined : { companyId: 101, status: 'approved', featured: true };
    const x = (await p(null, m, c, corpo)).status, y = (await p('porProvar', m, c, corpo)).status;
    if (x !== semSessao || y !== semDireitos) erradas.push(`${m} ${c}: sem sessão ${x} (esperava ${semSessao}), outra conta ${y} (esperava ${semDireitos})`);
  }
  assert.deepEqual(erradas, []);
});

test('12. limite de pedidos de orçamento por dia', async () => {
  const st = [];
  for (let i = 0; i < 9; i++) st.push((await pedido({ email: 'muitos@cliente.example', description: PEDIDO.description + ' número ' + i })).status);
  assert.deepEqual(st, [201, 201, 201, 201, 201, 201, 201, 201, 429]);
});

test('13. favoritos', async () => {
  ok(await p('cliente', 'POST', '/favourites/101', {}));
  ok(await p('cliente', 'POST', '/favourites/101', {}));
  ok(await p('cliente', 'POST', '/favourites/bulk', { ids: [101, 105, 999999] }));
  ok(await p('cliente', 'POST', '/favourites/999999', {}), 404);
  assert.deepEqual(ok(await p('cliente', 'GET', '/favourites')).sort(), [101, 105]);
  ok(await p('cliente', 'DELETE', '/favourites/101'));
  assert.deepEqual(ok(await p('cliente', 'GET', '/favourites')), [105]);
  assert.deepEqual(ok(await p('cliente2', 'GET', '/favourites')), []);
});

test('14. catálogo: por país, com limites e sem dados privados', async () => {
  const pt = await p(null, 'GET', '/companies?country=pt&compact=1');
  assert.equal(ok(pt).length, 7);
  assert.match(pt.cab.get('cache-control'), /s-maxage=\d+/);
  assert.equal(ok(await p(null, 'GET', '/companies?country=de&compact=1')).length, 1);
  for (const c of ['/companies?country=pt&compact=1', '/companies', '/companies/101']) assert.ok(!(await p(null, 'GET', c)).texto.includes('1234-5678-9012'), 'certidão à vista em ' + c);
  for (const mau of ['?x=1', '?offset=5', '?offset=-1000', '?country=pt&country=es']) ok(await p(null, 'GET', '/companies' + mau), 400);
  await sql(`UPDATE companies SET status = 'removed' WHERE id = 107`);
  ok(await p(null, 'GET', '/companies/107'), 404);
});

test('15. registar uma empresa: NIF, certidão e aprovação', async () => {
  const ficha = { name: 'Obra Nova, Lda', sectors: ['pintores'], nif: '501442600', certidao_permanente: '1234-5678-9012', address: 'Rua Nova 1', postal_code: '4700-001', city: 'Braga', country: 'pt', email: 'empresab@teste.example', phone: '253000000', lat: 41.55, lng: -8.42 };
  ok(await p(null, 'POST', '/companies', ficha), 401);
  ok(await p('empresaB', 'POST', '/companies', { ...ficha, nif: '123456780' }), 400);
  ok(await p('empresaB', 'POST', '/companies', { ...ficha, certidao_permanente: '' }), 400);
  assert.equal(ok(await p('empresaB', 'POST', '/companies', { ...ficha, email: 'outra@empresa.example' }), 403).code, 'COMPANY_EMAIL_NOT_VERIFIED');
  const nova = ok(await p('empresaB', 'POST', '/companies', ficha), 201);
  assert.equal(nova.status, 'pending');
  ok(await p(null, 'GET', '/companies/' + nova.id), 404);
  assert.equal(ok(await p('empresaB', 'POST', '/companies', ficha), 409).code, 'NIF_EXISTS');
  ok(await p('admin', 'PUT', `/admin/companies/${nova.id}/status`, { status: 'approved' }));
  assert.equal(ok(await p(null, 'GET', '/companies/' + nova.id)).name, 'Obra Nova, Lda');
});

test('16. pesquisa no servidor: filtros, texto sem acentos, mapa, contagens e terras', async () => {
  const pede = async (caminho) => {
    const r = await a.pede(null, 'GET', '/companies/' + caminho);
    assert.equal(r.status, 200, caminho + ' ' + r.texto);
    return r.corpo;
  };
  const ids = (r) => r.itens.map(x => Number(x.id)).sort((x, y) => x - y);
  const todas = await pede('pesquisa?n=100');
  assert.equal(todas.total, todas.itens.length);
  assert.ok(todas.itens.every(x => !('certidao_permanente' in x)), 'o código da certidão não sai');
  // áreas, raio e país
  assert.deepEqual(ids(await pede('pesquisa?areas=pintores&lat=41.15&lng=-8.62&km=25')), [105]);
  assert.deepEqual(ids(await pede('pesquisa?pais=de')), [108]);
  // a mais perto primeiro, com a distância
  const perto = await pede('pesquisa?areas=pintores&clat=41.55&clng=-8.42&n=2');
  assert.ok(perto.total >= 3);
  assert.equal(Number(perto.itens[0].id), 106);
  assert.ok(perto.itens[0].km < 1 && perto.itens[1].km >= perto.itens[0].km);
  // páginas
  assert.deepEqual((await pede('pesquisa?ordem=nome&n=2&de=2')).itens.length, 2);
  // texto sem acentos; gralhas só quando o exato não encontra nada
  assert.deepEqual(ids(await pede('pesquisa?q=canalizacoes')), [104]);
  // por texto: o total, a ordem e as páginas são os mesmos, venham de onde vierem
  const doPorto = await pede('pesquisa?q=pintura&por=perto&clat=41.15&clng=-8.61&n=50');
  assert.equal(doPorto.itens.length, doPorto.total);
  assert.deepEqual(doPorto.itens.map(x => x.km), doPorto.itens.map(x => x.km).sort((x, y) => x - y));
  assert.deepEqual(ids(await pede('pesquisa?q=pintura&por=perto&clat=41.15&clng=-8.61&n=1&de=1')), ids({ itens: doPorto.itens.slice(1, 2) }));
  // uma destacada só passa à frente até 25 km de quem procura; sem se saber de onde, passa sempre
  await a.db.query('UPDATE companies SET featured = TRUE WHERE id IN (106, 107)');
  const primeira = async (q) => Number((await pede('pesquisa?areas=pintores&n=1&' + q)).itens[0].id);
  for (const q of ['', '&por=perto', '&por=nome']) {
    assert.ok(![106, 107].includes(await primeira('clat=41.16&clng=-8.62' + q)), 'no Porto, as de Braga e de Faro não passam à frente' + q);
    assert.equal(await primeira('clat=41.5&clng=-8.4' + q), 106, 'em Braga, a de Braga passa' + q);
  }
  assert.ok([106, 107].includes(await primeira('ordem=geral')));
  await a.db.query('UPDATE companies SET featured = FALSE');
  const nada = await pede('pesquisa?q=zzzzqqqq&por=perto&clat=41.15&clng=-8.61&n=10');
  assert.deepEqual([nada.total, nada.itens], [0, []]);
  assert.ok((await pede('pesquisa?q=eletrecidade')).total >= 3);
  // por id e por NIF
  assert.deepEqual(ids(await pede('pesquisa?ids=101,104')), [101, 104]);
  assert.deepEqual(ids(await pede('pesquisa?nif=500000131')), [104]);
  // mapa: poucas empresas vão todas
  const mapa = await pede('mapa?bbox=-10,36.9,-6,42.2&z=7');
  assert.equal(mapa.total, mapa.itens.length);
  assert.deepEqual(mapa.grupos, []);
  // contagens
  const f = await pede('facetas');
  assert.equal(f.total, todas.total);
  assert.equal(f.setores.pintores, 3);
  assert.equal(f.paises.de, 1);
  // só por atividade, contadas como o filtro as escolhe
  const fa = await pede('facetas?so=areas&pais=pt');
  assert.deepEqual(Object.keys(fa), ['setores']);
  for (const k of ['pintores', 'eletricistas']) assert.equal(fa.setores[k], (await pede('pesquisa?pais=pt&n=0&areas=' + k)).total, k);
  // arrumadas por área ou por atividade: o total e as primeiras de cada grupo são os da pesquisa
  const { AREAS } = require('../hive/backend/src/areas');
  for (const q of ['pais=pt&por=ficha', 'clat=41.15&clng=-8.61&por=perto&lat=41.15&lng=-8.61&km=400', 'pais=pt&por=nome&tel=1']) {
    for (const g of ['area', 'atividade']) {
      const gs = await pede('grupos?n=2&g=' + g + '&' + q);
      assert.ok(gs.length >= 2, g + ' ' + q);
      for (const x of gs) {
        const so = await pede('pesquisa?n=2&areas=' + (g === 'area' ? AREAS[x.g].join(',') : x.g) + '&' + q);
        assert.deepEqual([x.total, x.itens.map(i => i.id), x.itens.map(i => i.km)], [so.total, so.itens.map(i => i.id), so.itens.map(i => i.km)], x.g + ' ' + q);
      }
    }
  }
  assert.deepEqual((await pede('grupos?g=atividade&pais=pt&areas=pintores')).map(x => [x.g, x.total]), [['pintores', (await pede('pesquisa?pais=pt&n=0&areas=pintores')).total]]);
  assert.equal((await a.pede(null, 'GET', '/companies/grupos?g=x')).status, 400);
  // o que o catálogo sabe do texto
  const i = await pede('interpretar?q=' + encodeURIComponent('canalizações do norte') + '&t=porto|norte');
  assert.equal(i.terras.porto.pt.n, 2);
  assert.deepEqual(i.nome, { tudo: true, seguido: true, palavras: true });
  assert.equal((await pede('terras?p=por&areas=pintores'))[0].k, 'porto');
  assert.equal((await pede('terras?lat=41.151&lng=-8.611'))[0].cidade, 'Porto');
  const top = await pede('recomendar?areas=eletricistas&lat=38.72&lng=-9.14&km=25');
  assert.equal(top[0].total, 3);
  assert.equal(top[0].itens.length, 3);
  // "por" ordena sem tirar empresas; as três melhores pesam a nota pelo número de avaliações
  await a.sql('UPDATE companies SET rating = 5, reviews = 1 WHERE id = 106');
  await a.sql('UPDATE companies SET rating = 4.9, reviews = 300 WHERE id = 105');
  const porNota = await pede('pesquisa?areas=pintores&clat=41.16&clng=-8.62&por=nota');
  assert.equal(Number(porNota.itens[0].id), 106);
  assert.ok(porNota.total >= 3);
  assert.equal(Number((await pede('pesquisa?areas=pintores&ordem=geral&destprimeiro=0&n=1')).itens[0].id), 105);
  await a.sql('UPDATE companies SET rating = 0, reviews = 0 WHERE id IN (106, 105)');
  assert.ok('verificadas' in f);
  // os filtros e a ordem da coluna de resultados: com telefone, com site, por nome e pela ficha mais completa
  const [{ phone }] = await a.sql('SELECT phone FROM companies WHERE id = 106');
  await a.sql("UPDATE companies SET phone = '' WHERE id = 106");
  await a.sql("UPDATE companies SET website = 'https://exemplo.pt' WHERE id = 105");
  assert.deepEqual(ids(await pede('pesquisa?tel=1&n=100')), ids(todas).filter(x => x !== 106));
  assert.deepEqual(ids(await pede('pesquisa?site=1&n=100')), [105]);
  const [{ email }] = await a.sql('SELECT email FROM companies WHERE id = 106');
  await a.sql("UPDATE companies SET email = '' WHERE id = 106");
  assert.deepEqual(ids(await pede('pesquisa?email=1&n=100')), ids(todas).filter(x => x !== 106));
  await a.sql('UPDATE companies SET email = $1 WHERE id = 106', [email]);
  const porNome = (await pede('pesquisa?por=nome&destprimeiro=0&n=100')).itens.map(x => Number(x.id));
  assert.deepEqual(porNome, (await a.sql('SELECT id FROM companies WHERE id = ANY($1::bigint[]) ORDER BY lower(name), id', [porNome])).map(x => Number(x.id)));
  // com um lugar, as de perto vêm antes das de outro país (a 108 está na Alemanha), e nenhuma sai
  const nomePerto = await pede('pesquisa?por=nome&destprimeiro=0&n=100&clat=41.16&clng=-8.62');
  assert.equal(nomePerto.total, todas.total);
  const longe = nomePerto.itens.map(x => x.km == null || x.km > 300);
  assert.ok(longe.includes(true) && !longe.slice(longe.indexOf(true)).includes(false), 'as de perto todas primeiro');
  const porFicha = await pede('pesquisa?por=ficha&destprimeiro=0&n=100');
  assert.equal(porFicha.total, todas.total, 'ordenar não tira empresas');
  const lugar = (id) => porFicha.itens.findIndex(x => Number(x.id) === id);
  assert.ok(lugar(105) < lugar(106), 'a ficha com site e telefone vem antes da que não tem nenhum');
  await a.sql('UPDATE companies SET phone = $1 WHERE id = 106', [phone]);
  await a.sql('UPDATE companies SET website = NULL WHERE id = 105');
  // sem uma zona válida o mapa não responde
  assert.equal((await a.pede(null, 'GET', '/companies/mapa?bbox=x')).status, 400);
  // parâmetros desconhecidos não chegam à base; texto com aspas não parte nada
  assert.equal((await a.pede(null, 'GET', '/companies/pesquisa?inventado=1')).status, 400);
  assert.equal((await pede("pesquisa?q=" + encodeURIComponent("'; DROP TABLE companies; --"))).total, 0);
  // no Vercel cada pedido chega com o `path` da regra de publicação junto
  for (const rota of ['pesquisa?n=5', 'facetas?pais=pt', 'mapa?bbox=-9.6,36.9,-6.1,42.2&z=7', 'terras?p=brag', '?compact=1&country=pt']) {
    await pede(rota + '&path=companies');
  }
});

test('17. pesquisa no servidor: com muitas empresas o mapa devolve grupos', async () => {
  await a.sql(`INSERT INTO companies (id, name, created_by, sector, sectors, city, country, lat, lng, status)
    SELECT 2000 + i, 'Grupo ' || i, 7, 'pintores', ARRAY['pintores'], 'Sintra', 'pt', 38.8 + (i % 30) * 0.001, -9.38 + (i % 25) * 0.001, 'approved'
    FROM generate_series(1, 700) i`);
  try {
    const r = await a.pede(null, 'GET', '/companies/mapa?bbox=-10,36.9,-6,42.2&z=7');
    const { total, grupos, itens } = r.corpo;
    assert.ok(total > 700);
    assert.equal(grupos.reduce((n, g) => n + g[2], 0) + itens.length, total);
    assert.ok(itens.length < 20 && grupos.length >= 1, 'as juntas vão em grupo');
    // o mundo todo com o zoom máximo não devolve as empresas uma a uma
    const mundo = (await a.pede(null, 'GET', '/companies/mapa?bbox=-180,-90,180,90&z=20')).corpo;
    assert.ok(mundo.itens.length < 20 && mundo.total > 700);
    const pagina = (await a.pede(null, 'GET', '/companies/pesquisa?n=100')).corpo;
    assert.equal(pagina.itens.length, 100);
    assert.ok(pagina.total > 700);
    assert.equal((await a.pede(null, 'GET', '/companies/pesquisa?n=5000')).corpo.itens.length, 10, 'nunca a tabela inteira');
  } finally { await a.sql(`DELETE FROM companies WHERE id > 2000 AND id <= 2700`); }
});

test('18. logótipos: entram reduzidos, e o script dos antigos ensaia, grava e repõe', async (t) => {
  const sharp = require(require.resolve('sharp', { paths: [BACK] }));
  // um PNG grande, como os que foram importados
  const png = await sharp({ create: { width: 600, height: 600, channels: 4, background: '#f97316' } }).png({ compressionLevel: 0 }).toBuffer();
  const grande = 'data:image/png;base64,' + png.toString('base64');
  const logo = async (id) => (await a.sql('SELECT logo FROM companies WHERE id = $1', [id]))[0].logo;

  const pequeno = await sharp(png).resize(120).png({ compressionLevel: 0 }).toBuffer();
  const r = await a.pede('empresaA', 'PUT', '/companies/101', { logo: 'data:image/png;base64,' + pequeno.toString('base64') });
  assert.equal(r.status, 200, r.texto);
  assert.match(await logo(101), /^data:image\/webp;base64,/);

  await a.sql('UPDATE companies SET logo = $1 WHERE id = 104', [grande]);
  const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'hivex-logos-'));
  t.after(() => fs.rmSync(pasta, { recursive: true, force: true }));
  const corre = (...args) => execFileSync(process.execPath, [path.join(HIVE, 'scripts', 'encolher-logos.js'), ...args], { env: { ...process.env, DATABASE_URL: a.url }, encoding: 'utf8' });

  assert.match(corre(), /Nada foi gravado/);
  assert.equal(await logo(104), grande);
  assert.throws(() => corre('--gravar'), /--copia/);

  corre('--gravar', '--copia=' + pasta);
  const novo = await logo(104);
  assert.match(novo, /^data:image\/webp;base64,/);
  const meta = await sharp(Buffer.from(novo.split(',')[1], 'base64')).metadata();
  assert.equal(meta.width, 256);
  assert.ok(novo.length < grande.length / 10);

  corre('--repor=' + path.join(pasta, fs.readdirSync(pasta)[0]));
  assert.equal(await logo(104), grande);
});

test('19. o site da empresa ao lado da ficha: só sites públicos que se deixam mostrar', async (t) => {
  const { verSite, deixa, endereco, ipPublico } = require(path.join(BACK, 'src', 'site-dentro.js'));
  for (const [cab, sim] of [
    [{}, true], [{ 'x-frame-options': 'SAMEORIGIN' }, false], [{ 'x-frame-options': 'deny' }, false],
    [{ 'content-security-policy': "default-src 'self'; frame-ancestors 'self'" }, false],
    [{ 'content-security-policy': 'frame-ancestors https://www.hivex.pt', 'x-frame-options': 'DENY' }, true],   // com os dois, manda o frame-ancestors
    [{ 'content-security-policy': "default-src 'self'" }, true],
  ]) assert.equal(deixa(cab), sim, JSON.stringify(cab));
  for (const ip of ['127.0.0.1', '10.1.2.3', '172.20.0.1', '192.168.1.1', '169.254.1.1', '100.64.0.1', '0.0.0.0', '::1', 'fd00::1', '::ffff:127.0.0.1', '64:ff9b::7f00:1']) assert.equal(ipPublico(ip), false, ip);
  for (const ip of ['93.184.216.34', '2606:4700::1111']) assert.equal(ipPublico(ip), true, ip);
  for (const u of ['http://127.0.0.1/', 'localhost', 'https://www.hivex.pt/', 'https://exemplo.pt:8443/', 'https://a:b@exemplo.pt/', 'ftp://exemplo.pt/', 'https://[::1]/', '']) assert.equal(endereco(u), null, u);
  assert.equal(endereco('www.exemplo.pt').href, 'https://www.exemplo.pt/');
  // segue os redirecionamentos, e cada um volta a ser visto
  const sitio = (m) => verSite('exemplo.pt', { pedir: async u => { const r = m[u.href]; if (!r) throw new Error('sem resposta'); return { estado: r[0], cab: r[1] || {} }; } });
  assert.deepEqual(await sitio({ 'https://exemplo.pt/': [301, { location: 'https://www.exemplo.pt/pt' }], 'https://www.exemplo.pt/pt': [200] }), { abre: true, url: 'https://www.exemplo.pt/pt' });
  assert.deepEqual(await sitio({ 'https://exemplo.pt/': [302, { location: 'http://192.168.1.1/' }] }), { abre: false, motivo: 'recusa' });
  assert.deepEqual(await sitio({ 'https://exemplo.pt/': [302, { location: 'http://exemplo.pt/' }], 'http://exemplo.pt/': [200] }), { abre: false, motivo: 'recusa' });
  assert.deepEqual(await sitio({ 'http://exemplo.pt/': [200] }), { abre: false, motivo: 'recusa' });   // só existe em http
  assert.deepEqual(await sitio({}), { abre: false, motivo: 'falha' });
  // pela API: um endereço desta máquina nunca chega a ser pedido
  let bateu = 0;
  const srv = require('http').createServer((q, r) => { bateu++; r.end('ola'); }).listen(0, '127.0.0.1');
  t.after(() => srv.close());
  await new Promise(r => srv.once('listening', r));
  await sql('UPDATE companies SET website = $1 WHERE id = 104', ['http://127.0.0.1:' + srv.address().port + '/']);
  assert.deepEqual(ok(await p(null, 'GET', '/companies/104/site')), { abre: false, motivo: 'recusa' });
  assert.equal(bateu, 0);
  await sql('UPDATE companies SET website = NULL WHERE id = 104');
  ok(await p(null, 'GET', '/companies/104/site'), 404);
  ok(await p(null, 'GET', '/companies/999999/site'), 404);
  // em produção, a página tem de poder mostrar molduras de qualquer site seguro
  const csp = fs.readFileSync(path.join(HIVE, 'vercel.json'), 'utf8').match(/frame-src ([^;]*);/)[1];
  assert.deepEqual(csp.split(' ').sort(), ["'self'", 'https:']);
});
