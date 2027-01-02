// Percursos no site, no Google Chrome instalado. Sem internet: só o site e a API locais respondem.
const { test, before, after } = require('node:test'), assert = require('node:assert/strict');
const { chromium } = require('playwright-core');
const fs = require('fs'), path = require('path');
const { ambiente, ate, FRONT } = require('./ambiente');
let a, b;
before(async () => { a = await ambiente(); b = await chromium.launch({ channel: 'chrome', headless: true, args: ['--enable-unsafe-swiftshader'] }); });   // a intro 3D sem placa gráfica, no CI
after(async () => { if (b) await b.close(); if (a) await a.fecha(); });

// Cada percurso num separador limpo; um erro de JavaScript na página faz o teste falhar
async function visita(f, { largura = 390, conta, pessoa, onde, sw } = {}) {
  const movel = largura <= 1024;
  const c = await b.newContext({ viewport: { width: largura, height: 844 }, isMobile: movel, hasTouch: movel, locale: 'pt-PT', serviceWorkers: sw ? 'allow' : 'block' });
  await c.route(u => u.origin !== a.web, r => r.abort());
  await c.addInitScript(() => { localStorage.setItem('hive_cookie_consent', 'rejected'); });
  // `onde`: o sítio dito numa visita anterior
  if (onde) await c.addInitScript(o => { if (!sessionStorage.getItem('posto')) { sessionStorage.setItem('posto', '1'); localStorage.setItem('hivex_sm_onde', JSON.stringify(o)); } }, onde);
  // `pessoa`: esconde que é um teste (a intro 3D não aparece a browsers automáticos)
  if (pessoa) await c.addInitScript(() => Object.defineProperty(Navigator.prototype, 'webdriver', { get: () => false }));
  const p = await c.newPage(), erros = [];
  p.setDefaultTimeout(8000);
  p.on('pageerror', e => erros.push(e.message));
  if (conta) assert.ok((await c.request.post(a.web + '/api/auth/login', { data: { email: conta + '@teste.example', password: a.SENHA } })).ok());
  try { await f(p, c); assert.deepEqual(erros, []); } finally { await c.close(); }
}
const PORTO = { label: 'Porto', lat: 41.15, lng: -8.61, fonte: 'local' }, PAIS = { pais: 'pt' };
// Sem placa gráfica, a intro 3D demora a arrancar e segura o `load` da página: espera-se só por ela, até 30 s
async function abreIntro(p) {
  await p.goto(a.web + '/?intro=1', { waitUntil: 'commit' });
  await p.locator('#introCasa.pronta').waitFor({ timeout: 30000 });
}
// No computador abre-se nos filtros: as empresas vêm no botão "Ver N empresas"
const verEmpresas = async p => { await p.waitForFunction(() => /\d/.test(fiVer.textContent)); await p.click('#fiVer'); await p.locator('#nearbyList .hxc').first().waitFor(); };
// O mapa não existe nos testes (sem internet): um de faz de conta, sem tamanho, chega para mudar de vista
const abreMapa = p => p.evaluate(() => {
  map = new Proxy({ getSize: () => ({ x: 0, y: 0 }), getZoom: () => 13, getCenter: () => ({ lat: 38.72, lng: -9.14 }) }, { get: (o, k) => o[k] || (() => {}) });
  window._mapEverShown = true; _nearbyViewBounds = () => null;
  return _vistaMuda(false);
});
const falhaApi = r => r.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"Erro interno do servidor"}' });

test('1. procurar por local e abrir uma ficha', () => visita(async p => {
  await p.goto(a.web);
  await p.fill('#smLocal', 'Porto'); await p.press('#smLocal', 'Enter');
  await p.waitForFunction(() => /Porto/.test(document.getElementById('smOndeAtual').textContent) && /\b2\b/.test(document.getElementById('smVer').textContent));
  await p.click('#smVer');
  const nomes = p.locator('#smLista .slc-name');
  await nomes.first().waitFor();
  assert.deepEqual((await nomes.allTextContents()).map(x => x.trim()).sort(), ['Canalizações do Norte, Lda', 'Pinturas do Porto, Lda']);
  await nomes.filter({ hasText: 'Canalizações' }).click();
  await p.locator('#detailPanel.open').getByText('Canalizações do Norte, Lda').first().waitFor();
}));

test('2. a API falha: aviso com botão, e tentar de novo resolve', () => visita(async (p, c) => {
  await c.route('**/api/companies/**', falhaApi);
  await p.goto(a.web);
  await p.locator('#erroCarga button').waitFor({ timeout: 20000 });
  await c.unroute('**/api/companies/**');
  await p.click('#erroCarga button');
  await p.waitForFunction(() => /\b2\b/.test(document.getElementById('smVer').textContent));
  await p.locator('#erroCarga').waitFor({ state: 'hidden' });
}, { onde: PORTO }));

test('3. o nome de uma empresa procura-se no servidor, sem descarregar o catálogo', () => visita(async p => {
  const pedidos = [];
  p.on('request', r => { const u = new URL(r.url()); if (u.pathname.startsWith('/api/companies')) pedidos.push(u.pathname + u.search); });
  await p.goto(a.web);
  await p.fill('#smLocal', 'canalizacoes do norte'); await p.press('#smLocal', 'Enter');
  await p.waitForFunction(() => /\b1\b/.test(document.getElementById('smVer').textContent));
  await p.click('#smVer');
  assert.deepEqual((await p.locator('#smLista .slc-name').allTextContents()).map(x => x.trim()), ['Canalizações do Norte, Lda']);
  assert.ok(pedidos.some(u => u.includes('/pesquisa?') && u.includes('q=canalizacoes')), 'a pesquisa foi ao servidor');
  assert.deepEqual(pedidos.filter(u => /^\/api\/companies(\?|$)/.test(u)), [], 'nunca pede o catálogo');
}));

test('3b. no telemóvel: área, serviço e, na lista, a distância', () => visita(async p => {
  await p.goto(a.web);
  await p.fill('#smServico', 'pintor'); await p.click('.sm-titulo');   // sem Enter: sair do campo também conta
  await p.waitForFunction(() => document.getElementById('smServico').value === 'Pintores' && /\b1\b/.test(document.getElementById('smVer').textContent));
  await p.click('#smXoque');
  await p.click('.ar-area[data-g="instalacoes"]');
  await p.click('.ar-serv[data-k="picheleiros"]');
  await p.fill('#smLocal', 'Lisboa'); await p.press('#smLocal', 'Enter');
  await p.waitForFunction(() => smVer.textContent === 'Ver 1 empresa mais longe');   // a 25 km de Lisboa não há: o botão passa a ser a saída
  assert.equal(await p.textContent('#smNota'), 'Até 25 km não há nenhuma.');
  await p.click('#smVer');
  await p.locator('#smLista .slc-name', { hasText: 'Canalizações do Norte, Lda' }).waitFor();
  await p.click('.sm-pil');
  assert.deepEqual(await p.evaluate(() => [smServico.value, smLocal.value]), ['Picheleiros / Canalizadores', 'Lisboa']);
  // sem sítio, a distância não quer dizer nada e não se mostra
  await p.click('#smXonde'); await p.click('.sm-titulo');
  await p.locator('#smDistancia').waitFor({ state: 'hidden' });
  await p.waitForFunction(() => smVer.textContent === 'Ver 1 empresa');
  await p.click('#smVer');
  await p.locator('#smLista .hxc').waitFor();
  assert.equal(await p.locator('#smLista .hxc-km').count(), 0, 'sem sítio não há km nos cartões');
}, { onde: PORTO }));

// No computador a lista segue o mapa, que nos testes não existe (sem internet): vê-se o que vai ao servidor
test('3c. no computador: os dois campos, as áreas e o × de cada um', () => visita(async p => {
  let ultimo = null;
  p.on('request', r => { const u = new URL(r.url()); if (u.pathname.endsWith('/companies/pesquisa') && !u.searchParams.has('dest')) ultimo = Object.fromEntries(u.searchParams); });
  const campos = () => p.evaluate(() => [searchUnified.value, searchOnde.value, document.documentElement.classList.contains('hx-pesq')]);
  await p.goto(a.web);
  await p.locator('#sectorFilters .ar-area').first().waitFor();
  await p.fill('#fiOque', 'pintor'); await p.fill('#fiOnde', 'Porto'); await p.press('#fiOnde', 'Enter');
  await ate(async () => ultimo && ultimo.areas === 'pintores' && Math.abs(ultimo.clat - 41.15) < 0.1, 'o serviço e o lugar chegarem ao servidor');
  await p.waitForFunction(() => _verLista);
  assert.deepEqual(await campos(), ['Pintores', 'Porto', true]);
  await p.fill('#searchOnde', 'Lisboa'); await p.click('#btnSearch');
  await ate(async () => ultimo.areas === 'pintores' && Math.abs(ultimo.clat - 38.72) < 0.1, 'mudar só o lugar, com o mesmo serviço');
  await p.click('#pqXoque');
  assert.deepEqual(await campos(), ['', 'Lisboa', true]);   // tirar um filtro não sai das empresas
  await p.click('#colVolta');
  await p.click('#sectorFilters [data-g="instalacoes"]');
  await p.click('#sectorFilters [data-k="picheleiros"]');
  await ate(async () => ultimo.areas === 'picheleiros', 'escolher o serviço na lista das áreas');
  assert.deepEqual(await campos(), ['Picheleiros / Canalizadores', 'Lisboa', false]);   // continua-se nos filtros
  await p.click('#fiVer');
  assert.deepEqual(await campos(), ['Picheleiros / Canalizadores', 'Lisboa', true]);
  await p.fill('#searchUnified', 'pinturas do porto'); await p.press('#searchUnified', 'Enter');
  await ate(async () => ultimo.q === 'pinturas do porto' && !ultimo.areas, 'procurar pelo nome, em todas as áreas');
  await p.waitForFunction(() => searchOnde.value === '');   // um nome procura-se em todo o país
  await p.click('#pqXoque');
  assert.deepEqual(await campos(), ['', 'Lisboa', true]);   // o sítio já dito volta
  assert.deepEqual(await p.evaluate(() => [_keywordFilter, activeSectors.size]), ['', 0]);
}, { largura: 1440 }));

test('3r. no telemóvel: cada área ocupa a largura toda, e escolher a última mostra o painel desde o princípio', () => visita(async p => {
  await p.goto(a.web);
  await p.locator('#smAreas .ar-area').first().waitFor();
  const m = await p.evaluate(() => [...document.querySelectorAll('#smAreas .ar-area')].map(x => { const r = x.getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height)]; }));
  assert.equal(m.length, 8);
  for (const [l, h] of m) assert.ok(l >= 350 && h >= 170, 'área com ' + l + ' × ' + h);
  const ultima = p.locator('#smAreas .ar-area').last();
  await ultima.click();
  // à vista: por baixo do cabeçalho e por cima do botão "Ver N empresas"
  const aVista = s => p.evaluate(s => { const r = document.querySelector(s).getBoundingClientRect(); return r.top >= smApp.getBoundingClientRect().top && r.bottom <= document.querySelector('#smFiltros .sm-rodape').getBoundingClientRect().top + 1; }, s);
  assert.ok(await aVista('#smAreas [data-volta]')); assert.ok(await aVista('#smAreas .ar-cab'));
  await p.click('#smAreas [data-volta]');
  await ultima.waitFor();
  assert.ok(await aVista('#smAreas .ar-area:last-child'), 'ao voltar, a área de onde se saiu está à vista');
}));

// Contraste (1 a 21) entre a letra e o fundo, entre o cartão e a página, e dos contornos do que se carrega
const contrastes = p => p.evaluate(() => {
  const cor = s => { const m = s.match(/[\d.]+/g).map(Number); return m.length < 4 ? [...m, 1] : m; };
  const fundo = e => { for (; e; e = e.parentElement) { const c = cor(getComputedStyle(e).backgroundColor); if (c[3] === 1) return c; } return [255, 255, 255]; };
  const luz = c => c.slice(0, 3).map(v => (v /= 255) <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4).reduce((s, v, i) => s + v * [.2126, .7152, .0722][i], 0);
  const k = (a, b) => { const [x, y] = [luz(a), luz(b)].sort((m, n) => n - m); return (x + .05) / (y + .05); };
  const q = s => document.querySelector('#smResultados ' + s), letra = s => k(cor(getComputedStyle(q(s)).color), fundo(q(s))), linha = s => k(cor(getComputedStyle(q(s)).borderTopColor), fundo(q(s).parentElement));
  return { nome: letra('.hxc-nome'), faz: letra('.hxc-serv'), terra: letra('.hxc-loc'), orcamento: letra('.cc-orc'), ordem: letra('.sm-ordenar small'),
    botao: k(fundo(q('.cc-orc')), fundo(q('.hxc'))), cartao: k(fundo(q('.hxc')), fundo(q('.hxc').parentElement)), contorno: linha('.hxc'), ligar: linha('.cc-ligar'), filtro: linha('.sm-filtros button.sm-chip') };
});
test('3s. no telemóvel: a lista lê-se bem, no tema claro e no escuro', () => visita(async p => {
  await p.goto(a.web);
  await p.waitForFunction(() => /\b2\b/.test(smVer.textContent));
  await p.click('#smVer');
  await p.locator('#smLista .cc-ligar').first().waitFor();
  const minimo = { nome: 12, faz: 7, terra: 7, orcamento: 4.5, ordem: 7, botao: 2.5, cartao: 1.25, contorno: 1.9, ligar: 3, filtro: 3 };
  for (const tema of ['claro', 'escuro']) {
    if (tema === 'escuro') await p.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'));
    await p.waitForTimeout(300);   // as cores mudam com uma transição
    const c = await contrastes(p);
    for (const k in minimo) assert.ok(c[k] >= minimo[k], `tema ${tema}, ${k}: ${c[k].toFixed(2)} (mínimo ${minimo[k]})`);
  }
}, { onde: PORTO }));

test('3t. no telemóvel: os filtros abrem numa folha, na lista e no mapa, e a lista ordena-se por perto, por área ou por nome', () => visita(async p => {
  const pedidos = [];
  p.on('request', r => { const u = new URL(r.url()); if (/\/companies\/(pesquisa|grupos)$/.test(u.pathname)) pedidos.push(u); });
  const aberta = () => p.evaluate(() => !!document.querySelector('#smFolha.open')), fechou = () => p.waitForFunction(() => !document.querySelector('#smFolha.open') && !(history.state || {}).smFolha);
  await p.goto(a.web);
  await p.waitForFunction(() => /\b2\b/.test(smVer.textContent));
  await p.click('#smVer');
  await p.locator('#smLista .hxc').first().waitFor();
  assert.deepEqual(await p.evaluate(() => [smFiltrar.textContent, smOrdemTxt.textContent, [...document.querySelectorAll('.sm-fila [data-x]')].map(b => b.textContent)]),
    ['Filtros1', 'Mais perto', ['Com telefone', 'Com email', 'Com site', 'Gerida pela empresa']]);
  // por área: o nome da área, quantas há e as empresas dela
  await p.click('#smOrdenar');
  const ordens = await p.locator('.so-op b').allTextContents();
  for (const x of ['Mais perto', 'Área de atividade', 'Mais completas', 'Nome A–Z']) assert.ok(ordens.includes(x), x);
  await p.click('[data-o="area"]');
  await p.waitForFunction(() => document.querySelectorAll('.sm-grupo').length === 2);
  await fechou();
  assert.deepEqual(await p.evaluate(() => [...document.querySelectorAll('.sm-grupo')].map(g => [g.dataset.g, g.querySelector('small').textContent, g.querySelectorAll('.hxc').length])), [['instalacoes', '1 empresa', 1], ['acabamentos', '1 empresa', 1]]);
  assert.equal(await p.textContent('#smOrdemTxt'), 'Por área');
  // por nome: a ordem vai ao servidor
  await p.click('#smOrdenar'); await p.click('[data-o="nome"]');
  await p.waitForFunction(() => !document.querySelector('.sm-grupo') && document.querySelectorAll('#smLista .hxc').length === 2);
  assert.equal(pedidos.filter(u => u.pathname.endsWith('pesquisa')).at(-1).searchParams.get('por'), 'nome');
  await fechou();
  // o "voltar" do telemóvel fecha a folha e fica-se na lista
  await p.click('#smFiltrar'); assert.ok(await aberta());
  await p.goBack(); await fechou();
  assert.equal(await p.evaluate(() => _smTela), 'resultados');
  // vários filtros de uma vez, com o número de empresas sempre à vista
  await p.click('#smFiltrar');
  await p.click('#smFolha [data-x="tel"]');
  await p.click('#smFolha [data-g="instalacoes"]'); await p.click('#smFolha [data-k="picheleiros"]'); await p.click('#smFolha [data-k="eletricistas"]');
  await p.waitForFunction(() => /\b1\b/.test(sfVer.textContent));
  await p.click('#sfVer'); await fechou();
  await p.waitForFunction(() => document.querySelectorAll('#smLista .hxc').length === 1 && smFiltrosN.textContent === '3');
  assert.equal(await p.evaluate(() => document.querySelector('.sm-fila [data-x="tel"]').getAttribute('aria-pressed')), 'true');
  // no mapa é a mesma folha; "Limpar tudo" larga-os todos e o sítio fica
  await mapaFalso(p);
  await p.click('#smTroca');
  await p.waitForFunction(() => document.querySelectorAll('#smMapaTela .hx-mk').length === 1);
  await p.click('#smFiltrar'); await p.click('#sfLimpa');
  await p.waitForFunction(() => smFiltrosN.hidden && sfLimpa.hidden && /\b7\b/.test(sfVer.textContent));
  await p.click('#sfVer'); await fechou();
  await p.waitForFunction(() => document.querySelectorAll('#smMapaTela .hx-mk').length === 2);   // as da zona que o mapa de faz de conta mostra
  assert.deepEqual(await p.evaluate(() => [_smNoMapa, _smOnde.label, document.querySelectorAll('#smAreas').length, !!document.querySelector('#smFiltros #smAreas')]), [true, 'Porto', 1, true]);
}, { onde: PORTO }));

test('3u. no telemóvel: "Limpar tudo", junto das áreas, tira todos os filtros de uma vez', () => visita(async p => {
  const quantas = n => p.waitForFunction(n => new RegExp('\\b' + n + '\\b').test(smVer.textContent), n), botao = p.locator('#smFiltros .ar-tudo');
  await p.goto(a.web);
  await quantas(7);
  assert.equal(await botao.isVisible(), false, 'sem nada escolhido não aparece');
  await p.fill('#smLocal', 'Porto'); await p.press('#smLocal', 'Enter');
  await quantas(2);
  await p.click('#smFiltros [data-x="tel"]');
  await p.click('.ar-area[data-g="acabamentos"]'); await p.click('.ar-serv[data-k="pintores"]');
  await quantas(1);
  await botao.click();
  await quantas(7);
  assert.deepEqual(await p.evaluate(() => [smServico.value, smLocal.value, _smOnde, activeSectors.size, Object.values(_smExtra).some(Boolean), _areaAberta, localStorage.getItem('hivex_sm_onde'), document.querySelectorAll('#smFiltros .on').length, smApp.scrollTop]),
    ['', '', null, 0, false, '', null, 0, 0]);
  assert.equal(await botao.isVisible(), false);
}));

// O MapLibre vem da internet: um de faz de conta com o que o site lhe pede (os pins são mesmo os do site)
const mapaFalso = p => p.evaluate(() => {
  const nada = { get: (o, k) => k in o ? o[k] : () => {} };
  class Marker {
    constructor(o) { this.el = o.element; }
    setLngLat() { return this; } setOffset() { return this; } getElement() { return this.el; } remove() { this.el.remove(); return this; }
    addTo(m) { m.getContainer().appendChild(this.el); return this; }
  }
  class Mapa {
    constructor(o) {
      const el = document.getElementById(o.container), ev = {}, fonte = { dados: { features: [] }, setData(d) { this.dados = d; } };
      const eu = new Proxy({
        getContainer: () => el, getZoom: () => 10, isMoving: () => false, loaded: () => true, getStyle: () => ({ layers: [] }), getLayer: () => true, getSource: () => fonte,
        on: (e, f) => { (ev[e] = ev[e] || []).push(f); }, project: () => ({ x: 200, y: 200 }), querySourceFeatures: () => fonte.dados.features,
        getBounds: () => ({ getWest: () => -9, getEast: () => -8, getSouth: () => 41, getNorth: () => 41.5 }),
        fitBounds: b => { window.enquadrou = (window.enquadrou || 0) + 1; }, dragRotate: new Proxy({}, nada), touchZoomRotate: new Proxy({}, nada), touchPitch: new Proxy({}, nada),
      }, nada);
      return eu;
    }
  }
  window.maplibregl = { Map: Mapa, Marker, AttributionControl: class {}, NavigationControl: class {}, setRTLTextPlugin() {} };
});
test('3q. no telemóvel: o mapa é a pedido, e do pin vai-se ao cartão e à ficha', () => visita(async p => {
  let pedidos = 0;
  p.on('request', r => { if (/maplibre|openfreemap/.test(r.url())) pedidos++; });
  const onde = () => p.evaluate(() => [_smTela, _smNoMapa, !!map, document.getElementById('smTroca').textContent]);
  await p.goto(a.web);
  await p.waitForFunction(() => /\b2\b/.test(smVer.textContent));
  assert.equal(pedidos, 0, 'o mapa não vem com a página');
  // sem ligação ao mapa: diz-se, e fica-se na lista
  await p.click('#smVerMapa');
  await ate(async () => JSON.stringify(await onde()) === JSON.stringify(['resultados', false, false, 'Mapa']), 'ficar na lista');
  assert.ok(pedidos > 0); assert.match(await p.textContent('#toast'), /Mapa indisponível/);
  assert.equal(await p.locator('#smLista .hxc').count(), 2);
  await mapaFalso(p);
  await p.click('#smTroca');
  await p.waitForFunction(() => document.querySelectorAll('#smMapaTela .hx-mk').length === 2);
  assert.deepEqual(await onde(), ['resultados', true, true, 'Lista']);
  assert.equal(await p.textContent('#smPilL'), 'Porto · 2 empresas');
  assert.equal(await p.locator('#smLista').isVisible(), false);
  // o pin abre um cartão em baixo, e o cartão a ficha; voltar atrás deixa tudo como estava
  await p.evaluate(() => markerMap[104]._m.getElement().click());
  const cartao = p.locator('#smMapaBaixo .hxc');
  assert.match(await cartao.textContent(), /Canalizações do Norte/);
  assert.equal(await p.locator('#detailPanel.open').count(), 0);
  // Direções abre o Google Maps com a empresa como destino, e o mapa fica como estava
  const [maps] = await Promise.all([p.context().waitForEvent('page'), cartao.getByText('Direções').click()]);
  const destino = await p.evaluate(() => { const c = companies.find(x => x.id === 104); return c.lat + ',' + c.lng; });
  assert.equal(await cartao.locator('.cc-rota').getAttribute('href'), 'https://www.google.com/maps/dir/?api=1&destination=' + destino + '&travelmode=driving');
  await maps.close();
  assert.deepEqual([await p.locator('#detailPanel.open').count(), await cartao.count()], [0, 1]);
  await cartao.locator('.hxc-nome').click();
  await p.locator('#detailPanel.open').getByText('Canalizações do Norte, Lda').first().waitFor();
  await p.goBack();
  await p.waitForFunction(() => !detailPanel.classList.contains('open'));
  assert.deepEqual([await onde(), await cartao.count()], [['resultados', true, true, 'Lista'], 1]);
  await p.click('.sm-mapa-x');
  assert.equal(await cartao.count(), 0);
  // um filtro no mapa: menos empresas, e o mapa não foge de onde se estava a ver
  const antes = await p.evaluate(() => enquadrou);
  await a.sql(`UPDATE companies SET website = 'https://x.example' WHERE id = 105`); await a.sql(`UPDATE companies SET website = NULL WHERE id = 104`);
  await p.click('.sm-filtros [data-x="site"]');
  await p.waitForFunction(() => document.querySelectorAll('#smMapaTela .hx-mk').length === 1 && /1 empresa/.test(smPilL.textContent));
  assert.equal(await p.evaluate(() => enquadrou), antes);
  // a lista tem a mesma pesquisa; daí, o "voltar" do telemóvel vai aos filtros
  await p.click('#smTroca');
  await p.waitForFunction(() => !map && document.querySelectorAll('#smLista .hxc').length === 1);
  assert.deepEqual(await onde(), ['resultados', false, false, 'Mapa']);
  await ate(async () => { if ((await onde())[0] === 'resultados') await p.goBack(); return (await onde())[0] === 'filtros'; }, 'voltar aos filtros');
}, { onde: PORTO }));

test('3e. no computador: ordenar e filtrar chegam ao servidor, e o telefone abre no cartão', () => visita(async p => {
  let ultimo = null; const kms = [];
  p.on('request', r => { const u = new URL(r.url()); if (u.pathname.endsWith('/companies/pesquisa') && !u.searchParams.has('dest')) { ultimo = Object.fromEntries(u.searchParams); kms.push(ultimo.km); } });
  await p.goto(a.web);
  await p.locator('#sectorFilters .ar-area img').first().waitFor();
  await p.fill('#fiOque', 'pintor'); await p.press('#fiOque', 'Enter');   // já se sabe onde: mostra logo as empresas
  await ate(async () => ultimo && ultimo.areas === 'pintores', 'o serviço chegar ao servidor');
  await p.locator('#searchPane.vista-lista .hxc').first().waitFor();
  await p.click('#ccChipOrdem');
  await p.click('#ccMenu [data-v="nome"]');
  assert.equal(await p.evaluate(() => document.activeElement.id), 'ccChipOrdem', 'o foco volta ao campo');
  await ate(async () => ultimo.por === 'nome', 'a ordem chegar ao servidor');
  await p.click('#ccChips [data-f="tel"]');
  await ate(async () => ultimo.tel === '1' && ultimo.por === 'nome' && ultimo.areas === 'pintores', 'o filtro juntar-se ao que já estava pedido');
  await p.click('#ccChips [data-f="email"]');
  await ate(async () => ultimo.email === '1' && ultimo.tel === '1', 'só as que têm email');
  await p.click('#ccChips [data-f="email"]');
  assert.equal(await p.getAttribute('#ccChips [data-f="tel"]', 'aria-pressed'), 'true');
  await p.locator('#searchPane.vista-lista .hxc .cc-ligar').first().click();
  assert.match(await p.locator('.cc-tel:not([hidden]) .cc-tel-num').first().textContent(), /\d{3}/);
  await p.click('#ccChips [data-f="tel"]');
  await ate(async () => await p.evaluate(() => !searchPane.classList.contains('a-trocar') && !_ccFiltros.tel && document.querySelector('#ccChips [data-f="tel"]').getAttribute('aria-pressed') === 'false'), 'tirar o filtro');   // sem pedido novo: a resposta já cá estava
  // a distância é uma barra, sempre à vista: anda também com o teclado, e o × tira-a
  await p.fill('#searchOnde', 'Lisboa'); await p.press('#searchOnde', 'Enter');
  await p.waitForFunction(() => _ccLugar && _ccLugar.nome === 'Lisboa');
  await p.focus('#ccRaioBarra');
  await p.keyboard.press('End'); for (let i = 0; i < 4; i++) await p.keyboard.press('ArrowLeft');
  await ate(async () => kms.includes('100'), 'a distância chegar ao servidor');   // sem nenhuma até 100 km, segue-se logo o pedido que procura a saída
  const barra = () => p.evaluate(() => [ccRaioVal.textContent, ccRaioBarra.getAttribute('aria-valuetext'), document.querySelector('#ccRaio .cc-x').hidden, document.getElementById('ccMenu').hidden]);
  assert.deepEqual(await barra(), ['100 km', '100 km', false, true]);
  assert.equal(await p.evaluate(() => document.activeElement.id), 'ccRaioBarra', 'o foco fica na barra');
  await p.click('#ccRaio .cc-x');
  await ate(async () => (await barra())[0] === 'Qualquer' && (await barra())[2], 'o × tirar a distância');
}, { largura: 1440, onde: PAIS }));

// Pedido do dono (2027-01-02): ajustar o raio em direto, junto das empresas, também sem sítio dito
test('3v. no computador: a distância ajusta-se a arrastar, e as empresas mudam logo; sem sítio, pergunta-se de onde', () => visita(async p => {
  const kms = []; p.on('request', r => { const u = new URL(r.url()); if (u.pathname.endsWith('/companies/pesquisa')) kms.push(u.searchParams.get('km')); });
  await p.goto(a.web); await verEmpresas(p);
  await p.locator('#searchPane.vista-lista .hxc').first().waitFor();
  const ponto = async k => { const r = await p.locator('#ccRaioBarra').boundingBox(); return [r.x + 14 + (r.width - 28) * k / 14, r.y + r.height / 2]; };
  const arrasta = async (de, ate) => { await p.mouse.move(...await ponto(de)); await p.mouse.down(); await p.mouse.move(...await ponto(ate), { steps: 6 }); };
  const estado = () => p.evaluate(() => [ccRaioVal.textContent, ccMenu_.hidden, +colSub.textContent.replace(/\D/g, '')]);
  await p.evaluate(() => { window.ccMenu_ = document.getElementById('ccMenu'); });
  // sem sítio: ao largar, pergunta-se de onde; a distância conta assim que se diz a terra
  const todas = (await estado())[2];
  await arrasta(14, 4); assert.deepEqual((await estado()).slice(0, 2), ['25 km', true], 'a pergunta só aparece ao largar');
  await p.mouse.up();
  await p.locator('#ccMenu [data-v="terra"]').waitFor();
  assert.match(await p.textContent('#ccMenu p'), /25 km.*onde/);
  await p.click('#ccMenu [data-v="terra"]');
  await p.keyboard.type('Porto'); await p.keyboard.press('Enter');
  await ate(async () => kms.includes('25') && (await estado())[0] === '25 km' && (await estado())[2] < todas, 'a distância contar a partir do Porto');
  // com sítio: as empresas mudam enquanto se arrasta, sem cartões vazios; e o "voltar" desfaz o arrasto de uma vez
  await p.waitForFunction(() => !/a-(trocar|pesquisar)/.test(searchPane.className));
  const antes = (await estado())[2], passos = await p.evaluate(() => { window.vazia = 0; new MutationObserver(() => { if (searchPane.classList.contains('a-trocar')) vazia++; }).observe(searchPane, { attributes: true, attributeFilter: ['class'] }); return history.length; });
  await arrasta(4, 0);
  await ate(async () => kms.includes('5'), 'o pedido sair antes de largar');
  await p.mouse.move(...await ponto(11), { steps: 6 });
  await p.waitForFunction(n => ccRaioVal.textContent === '150 km' && +colSub.textContent.replace(/\D/g, '') > n, antes);   // ainda sem largar
  await p.mouse.up(); await p.waitForFunction(() => !/a-pesquisar/.test(searchPane.className));
  assert.deepEqual(await p.evaluate(n => [vazia, history.length - n], passos), [0, 1]);
  await p.goBack();
  await ate(async () => (await estado())[0] === '25 km' && (await estado())[2] === antes, 'o "voltar" repor a distância de antes');
}, { largura: 1440, onde: PAIS }));

// Pedido do dono (2027-01-02): o texto e os botões dos filtros, maiores; crescem com a janela
test('3w. no computador: nos filtros a letra e os botões são grandes, e crescem com a janela', async () => {
  const mede = async (largura, mapa) => { let m; await visita(async p => {
    await p.setViewportSize({ width: largura, height: largura / 2 }); await p.goto(a.web); await p.locator('#sectorFilters .ar-serv').first().waitFor();
    if (mapa) await abreMapa(p);
    m = await p.evaluate(() => {
      const um = s => { const e = [...document.querySelectorAll(s)].find(e => e.offsetWidth); return [Math.round(parseFloat(getComputedStyle(e).fontSize)), e.offsetHeight]; };
      const cortado = [...document.querySelectorAll('#searchPane :is(.fi-op,.ar-area,.ar-serv,.fi-ver,.fi-campo)')].filter(e => e.offsetWidth && e.scrollWidth > e.clientWidth + 1).map(e => e.textContent.trim().slice(0, 30));
      return { op: um('.fi-op'), serv: um('.ar-serv'), ver: um('#fiVer'), campo: um('#fiOque')[0], area: um('.ar-area')[0], cortado };
    });
  }, { largura, onde: PAIS }); return m; };
  for (const mapa of [false, true]) {
    const a1 = await mede(1440, mapa), a2 = await mede(2560, mapa), e = JSON.stringify([mapa, a1, a2]);
    assert.ok(a1.op[0] >= 20 && a1.op[1] >= 66 && a1.serv[0] >= 20 && a1.serv[1] >= 52 && a1.ver[0] >= 23 && a1.ver[1] >= 56 && a1.campo >= 22 && a1.area >= 19, e);
    assert.ok(a2.op[0] > a1.op[0] && a2.serv[0] > a1.serv[0] && a2.ver[1] > a1.ver[1], e);
    assert.deepEqual([a1.cortado, a2.cortado], [[], []]);
  }
});

test('3f. no computador: enquanto uma pesquisa nova não chega, não ficam à vista os números da anterior', () => visita(async (p, c) => {
  const estado = () => p.evaluate(() => [searchPane.classList.contains('a-trocar'), colSub.textContent]);
  const pinta = () => p.waitForFunction(() => !searchPane.classList.contains('a-trocar'));
  await p.goto(a.web); await pinta();
  let solta; const preso = new Promise(r => { solta = r; });
  await c.route('**/api/companies/pesquisa**', async r => { await preso; await r.continue(); });
  await p.fill('#fiOque', 'pintores'); await p.press('#fiOque', 'Enter');
  await p.waitForFunction(() => searchPane.classList.contains('a-trocar'));
  assert.match((await estado())[1], /carregar/i);
  solta(); await pinta();
  // se falhar, há aviso com botão, e tentar de novo resolve
  await c.unroute('**/api/companies/pesquisa**');
  await c.route('**/api/companies/pesquisa**', falhaApi);
  await p.click('#ccChips [data-f="tel"]');
  await p.locator('#erroCarga button').waitFor();
  assert.equal((await estado())[0], true);
  await c.unroute('**/api/companies/pesquisa**');
  await p.click('#erroCarga button');
  await pinta();
  await p.locator('#erroCarga').waitFor({ state: 'hidden' });
}, { largura: 1440, onde: PAIS }));

// O mapa não existe nos testes (sem internet): um de faz de conta regista para onde o levam
test('3g. no computador: filtros numa fila, nomes curtos nos pins e o mapa abre quando há poucas à vista', () => visita(async p => {
  await p.goto(a.web);
  await p.locator('#sectorFilters .ar-area').first().waitFor();
  const filtros = () => p.evaluate(() => [...document.querySelectorAll('#ccChips .cc-cel:not(#ccChipOrdem), #ccChips .cc-tipo')].filter(e => e.offsetWidth).map(e => [e.querySelector('span').textContent, Math.round(e.offsetTop)]));
  await p.fill('#fiOque', 'pintor'); await p.fill('#fiOnde', 'Porto'); await p.press('#fiOnde', 'Enter');
  await p.waitForFunction(() => document.querySelector('#ccChipServ span').textContent === 'Pintores');
  await p.waitForFunction(() => _verLista && _ccLugar && _ccLugar.nome === 'Porto' && !/a-(trocar|pesquisar)/.test(searchPane.className));
  const fila = await filtros();   // desligado, lê-se o nome do filtro
  assert.deepEqual(fila.map(x => x[0]), ['Pintores', 'Telefone', 'Email', 'Site']);
  assert.equal(new Set(fila.map(x => x[1])).size, 1);
  assert.ok(await p.evaluate(() => Math.abs(document.getElementById('ccRaio').offsetTop - document.getElementById('ccChipServ').offsetTop) < 4 && ccRaioBarra.offsetWidth > 120), 'a barra da distância fica na mesma fila');
  assert.deepEqual(await p.evaluate(() => ['Sanipintos Comércio e Montagem de Instalações Sanitárias LDA', 'Farcimar - Soluções em Pré-Fabricados de Betão, S.A.', 'Hexagen, SA', 'Scaledrop - Unipessoal, Lda.'].map(name => _hxNomeCurto({ name, country: 'pt' }))),
    ['Sanipintos Comércio…', 'Farcimar', 'Hexagen', 'Scaledrop']);
  const voos = await p.evaluate(async () => {
    const v = [], real = map; let zoom = 13;
    let largo = 860;
    map = { getSize: () => ({ x: largo, y: largo && 640 }), getZoom: () => zoom, flyTo: (c, z) => v.push(Math.round(z)) };
    _ccDefLugar('Braga', 41.5454, -8.4265);
    const perto = { w: -8.5, e: -8.3, s: 41.5, n: 41.6 };
    const base = { areas: 'picheleiros', clat: 41.545, clng: -8.427 };
    const abriu = [await _vistaAbre(base, perto)];          // a mais perto está no Porto
    zoom = 8; abriu.push(await _vistaAbre(base, perto));    // já se vê tudo
    zoom = 13; abriu.push(await _vistaAbre(base, { w: -8, e: -7.9, s: 37, n: 37.1 }));   // o mapa está noutro sítio
    largo = 0; abriu.push(await _vistaAbre(base, perto));   // mapa escondido: não há zoom que sirva
    map = real; return { v, abriu };
  });
  assert.deepEqual(voos.abriu, [true, false, false, false]);
  assert.ok(voos.v.length === 1 && voos.v[0] >= 8 && voos.v[0] <= 11, JSON.stringify(voos));
  // "Como chegar": no ponto de partida ficam os km da estrada, não os da linha reta; a meio, metade
  assert.deepEqual(await p.evaluate(() => {
    let anda; navigator.geolocation.watchPosition = f => { anda = (latitude, longitude) => f({ coords: { latitude, longitude } }); return 1; };
    _routeDest = { lat: 41.35, lng: -8.6 }; _routeTotal = { km: 30, mins: 20, de: [41.15, -8.6] };
    routeInfoDist.textContent = '30 km'; routeInfoTime.textContent = '20 min';
    _startGpsFollow();
    const le = () => routeInfoDist.textContent + ' ' + routeInfoTime.textContent, v = [];
    anda(41.15, -8.6); v.push(le()); anda(41.25, -8.6); v.push(le());
    clearRoute(); return v;
  }), ['30 km 20 min', '15 km 10 min']);
}, { largura: 1440, onde: PAIS }));

test('3h. no computador: a ficha abre no lugar dos resultados, e volta-se a eles ou pesquisa-se de novo', () => visita(async p => {
  await p.goto(a.web);
  await p.locator('#sectorFilters .ar-area').first().waitFor();
  const estado = () => p.evaluate(() => {
    const c = document.querySelector('#searchPane > .filter-sidebar'), x = c.getBoundingClientRect(), f = detailPanel.getBoundingClientRect();
    return { aberta: detailPanel.classList.contains('open'), inerte: c.inert, encaixa: Math.abs(x.left - f.left) < 1 && Math.abs(x.right - f.right) < 1, volta: getComputedStyle(document.querySelector('.dp-volta')).display, fecha: getComputedStyle(document.querySelector('.dp-close')).display };
  });
  assert.equal(await abreMapa(p), true);
  const abre = async () => { await p.evaluate(() => suggestPickRemote(104)); await p.locator('#detailPanel.open').getByText('Canalizações do Norte, Lda').first().waitFor(); };
  await abre();
  await ate(async () => (await estado()).encaixa, 'a ficha ocupar o lugar da coluna');
  assert.deepEqual(await estado(), { aberta: true, inerte: true, encaixa: true, volta: 'flex', fecha: 'none' });
  assert.equal((await p.textContent('.dp-volta')).trim(), 'Voltar');   // ainda se estava nos filtros
  await p.click('.dp-volta');
  assert.deepEqual([(await estado()).aberta, (await estado()).inerte], [false, false]);
  await p.click('#fiVer');
  await p.locator('#searchUnified').waitFor();
  await abre();
  await p.fill('#searchUnified', 'pintor'); await p.press('#searchUnified', 'Enter');
  await ate(async () => !(await estado()).aberta && !(await estado()).inerte, 'uma pesquisa nova mostrar os resultados');
  await abre();
  assert.equal((await p.textContent('.dp-volta')).trim(), 'Voltar aos resultados');
  await p.click('#btnViewList');
  assert.equal((await estado()).aberta, false);
  // destaques: até 25 km do lugar pesquisado (sem mapa, conta só a distância)
  assert.deepEqual(await p.evaluate(() => { _ccDefLugar('Porto', 41.15, -8.61); const z = _destNaZona(null); return [[41.2, -8.6], [41.35, -8.6], [40.93, -8.24]].map(([lat, lng]) => z({ lat, lng })); }), [true, true, false]);
}, { largura: 1440 }));

test('3i. no computador: Comparar só no cartão em que se está, e os logótipos de modelo dão lugar às iniciais', () => visita(async p => {
  await p.goto(a.web);
  await p.locator('#sectorFilters .ar-area').first().waitFor();
  await p.evaluate(async () => {
    await _garantirIds([104, 105]);
    const d = document.createElement('div'); d.id = 'prova'; d.style.cssText = 'position:fixed;left:20px;top:240px;width:520px;z-index:900;background:#fff';
    [104, 105].forEach(i => d.appendChild(_cartaoEl(companies.find(c => Number(c.id) === i), {})));
    document.body.appendChild(d);
  });
  // letra grande no cartão (pedido do dono)
  assert.deepEqual(await p.evaluate(() => ['.hxc-nome', '.hxc-serv', '.hxc-meta', '.hxc-bts .bt'].map(s => parseFloat(getComputedStyle(document.querySelector('#prova ' + s)).fontSize) >= (s === '.hxc-nome' ? 22 : 17))), [true, true, true, true]);
  const ve = async () => (await p.evaluate(() => [...document.querySelectorAll('#prova .cc-cmp')].map(e => Number(getComputedStyle(e).opacity)))).join();
  await ate(async () => await ve() === '0,0', 'começar escondido');
  await p.locator('#prova .hxc').first().hover();
  await ate(async () => await ve() === '1,0', 'aparecer só no cartão com o rato');
  await p.locator('#prova .cc-cmp input').first().check();
  await p.mouse.move(1200, 20);
  await ate(async () => await ve() === '1,1', 'ficar em todos enquanto se escolhe');
  const le = await p.evaluate(async () => {
    const tela = f => new Promise(ok => { const k = document.createElement('canvas'); k.width = k.height = 48; f(k.getContext('2d')); const im = new Image(); im.onload = () => ok(_logoLe(im)); im.src = k.toDataURL(); });
    const marca = m => x => { for (let i = 0; i < 36; i++) { x.fillStyle = 'rgb(' + [0, 1, 2].map(n => parseInt(m[i * 3 + n], 16) * 17) + ')'; x.fillRect((i % 6) * 8, Math.floor(i / 6) * 8, 8, 8); } };
    const r = [await tela(() => {}), await tela(x => { x.fillStyle = '#fff'; x.fillRect(14, 14, 20, 20); }), await tela(x => { x.fillStyle = '#c2410c'; x.fillRect(4, 4, 40, 30); })];
    for (const m of _LOGOS_MODELO) r.push(await tela(marca(m)));
    return r;
  });
  assert.deepEqual(le, ['mau', 'claro', '', 'mau', 'mau', 'mau']);   // em branco, branco sem fundo, verdadeiro, os três de modelo
}, { largura: 1440 }));

test('3j. no computador: várias atividades em cada área, um × em cada filtro, e voltar atrás pelo site ou pelo browser', () => visita(async p => {
  await p.goto(a.web);
  await p.locator('#sectorFilters .ar-area').first().waitFor();
  const estado = () => p.evaluate(() => [[...activeSectors].join(), _ccFiltros.tel, _areaAberta, _servAberto(), document.documentElement.classList.contains('hx-pesq')]);
  const fica = async (e, diz) => { await ate(async () => JSON.stringify(await estado()) === JSON.stringify(e) && await p.evaluate(() => _pqChave(_pqHist) === _pqChave(_pqFoto())), diz + ': ' + JSON.stringify(e)); await p.evaluate(() => { _pqHistQ = 0; }); };   // o que se pede em menos de 1 s conta como uma só escolha
  const vistos = s => p.evaluate(s => [...document.querySelectorAll(s)].filter(e => e.offsetWidth).length, s);
  const cab = () => p.evaluate(() => [...document.querySelectorAll('.ar-cab h2, .ar-cab p')].map(e => e.textContent));
  // as 8 áreas ficam à vista e o painel diz em qual se está: muda-se de área sem voltar atrás
  await p.click('#sectorFilters [data-g="instalacoes"]');
  assert.equal(await vistos('#sectorFilters .ar-area'), 8);
  assert.deepEqual(await cab(), ['Instalações', 'Escolha uma ou mais atividades']);
  await p.click('#sectorFilters [data-g="acabamentos"]');
  // escolhem-se várias seguidas, sem o painel fechar, e o botão diz quantas empresas há
  await p.click('#sectorFilters [data-k="pintores"]');
  await fica(['pintores', false, 'acabamentos', false, false], 'a área fica aberta');
  await p.waitForFunction(() => /\b3\b/.test(fiVer.textContent));
  await p.click('#sectorFilters [data-g="instalacoes"]');
  await p.click('#sectorFilters [data-k="picheleiros"]'); await p.click('#sectorFilters [data-k="eletricistas"]');
  await fica(['pintores,picheleiros,eletricistas', false, 'instalacoes', false, false], 'juntar de outra área');
  assert.deepEqual(await cab(), ['Instalações', '2 atividades escolhidas']);
  assert.equal(await p.textContent('#sectorFilters [data-g="acabamentos"] em'), '1');
  assert.equal(await p.textContent('.ar-fora button'), 'Pintores');
  assert.equal(await p.isVisible('#colVarias'), false, 'enquanto se escolhe, não há barra por baixo');
  await p.click('#fiVer');
  await fica(['pintores,picheleiros,eletricistas', false, '', false, true], 'ver as empresas');
  // "Pedir orçamentos a várias empresas" está fixo no fundo da coluna, não entre os cartões
  await p.locator('#colVarias').waitFor();
  assert.equal(await p.evaluate(() => { const c = document.querySelector('#searchPane > .filter-sidebar').getBoundingClientRect(), b = document.getElementById('colVarias').getBoundingClientRect(); return Math.abs(c.bottom - b.bottom) < 2 && !document.querySelector('#nearbyList #colVarias'); }), true);
  // no filtro é o mesmo painel: tira-se e junta-se, e só fecha quando se quer
  await p.click('#ccChipServ');
  await fica(['pintores,picheleiros,eletricistas', false, 'instalacoes', true, true], 'o painel abrir na área que tem mais');
  assert.equal(await p.isVisible('#colVarias'), false, 'o painel aberto fica sem a barra por baixo');
  await p.click('#sectorFilters .ar-fora [data-k="pintores"]'); await p.click('#sectorFilters [data-k="picheleiros"]');
  await fica(['eletricistas', false, 'instalacoes', true, true], 'tirar uma de outra área e outra desta');
  await p.click('.ar-ver');
  await fica(['eletricistas', false, '', false, true], 'fechar o painel');
  assert.equal(await p.evaluate(() => document.activeElement.id), 'ccChipServ');
  await p.click('#ccChips [data-f="tel"]');
  await fica(['eletricistas', true, '', false, true], 'ligar o telefone');
  assert.equal(await p.isVisible('#colLimpa'), true);
  // o "voltar" do browser desfaz uma escolha de cada vez; as atividades escolhidas seguidas são uma só
  await p.goBack(); await fica(['eletricistas', false, '', false, true], 'voltar tira o telefone');
  await p.goBack(); await fica(['pintores,picheleiros,eletricistas', false, '', false, true], 'voltar repõe as atividades');
  await p.goForward(); await fica(['eletricistas', false, '', false, true], 'avançar');
  // "Mudar a pesquisa" volta aos filtros, com tudo o que se escolheu e a área aberta
  await p.click('#colVolta');
  await fica(['eletricistas', false, 'instalacoes', false, false], 'voltar aos filtros');
  assert.equal(await p.evaluate(() => document.activeElement.dataset.g), 'instalacoes');
  await p.click('#sectorFilters [data-k="*"]'); await p.click('#sectorFilters .ar-limpa');
  await fica(['', false, 'instalacoes', false, false], 'escolher a área toda e limpar');
  await p.click('#sectorFilters [data-k="eletricistas"]'); await p.click('#fiVer'); await p.click('#ccChipServ + .cc-x');
  await fica(['', false, '', false, true], 'o × tirar o serviço, sem sair das empresas');
  assert.equal(await p.isVisible('#colLimpa'), false, 'com um só filtro (o país) basta o ×');
  await p.click('#ccChips [data-f="tel"]'); await p.click('#colLimpa');
  await fica(['', false, '', false, false], 'limpar tudo');
  assert.deepEqual(await p.evaluate(() => [window._countryFilter, localStorage.hivex_sm_onde || null, fiOnde.value]), [null, null, ''], 'limpar tudo também tira o sítio');
}, { largura: 1440, onde: PAIS }));

test('3m. no início só os filtros, todos opcionais; as empresas vêm depois, conforme o que se preencheu', async () => {
  const conta = p => { const v = []; p.on('request', r => { const u = new URL(r.url()); if (u.pathname.endsWith('/companies/pesquisa') && !u.searchParams.has('dest') && u.searchParams.get('ordem') !== 'geral') v.push(Object.fromEntries(u.searchParams)); }); return v; };
  await visita(async p => {
    const pedidos = conta(p), ultimo = () => pedidos[pedidos.length - 1];
    const estado = () => p.evaluate(() => [colFiltros, document.querySelector('#sectorFilters .ar-sub'), colTopo].map(e => !!e && !!e.offsetWidth).concat([...document.querySelectorAll('#searchPane .hxc')].some(e => e.offsetWidth)));
    const FILTROS = [true, true, false, false], EMPRESAS = [false, false, true, true];
    let pediuAreas = 0; p.on('request', r => { if (/facetas\?.*so=areas/.test(r.url())) pediuAreas++; });
    await p.addInitScript(() => { window.gps = 0; for (const k of ['getCurrentPosition', 'watchPosition']) navigator.geolocation[k] = () => { window.gps++; }; });
    await p.goto(a.web);
    await p.waitForFunction(() => /\d/.test(fiVer.textContent));
    await p.waitForTimeout(700);
    assert.deepEqual(await estado(), FILTROS);
    assert.deepEqual([await p.isVisible('.pq-tit h1'), await p.isVisible('#searchUnified'), await p.isVisible('#btnSearch')], [true, false, false], 'uma só pesquisa: a dos filtros');
    assert.ok(pedidos.every(x => x.n === '0' && x.pais === 'pt'), 'nos filtros só se pede quantas há, em Portugal: ' + JSON.stringify(pedidos));
    assert.ok(pediuAreas > 0 && await p.evaluate(() => [...document.querySelectorAll('.ar-serv')].every(b => /^\d+$/.test(b.querySelector('small').textContent))), 'quantas empresas há em cada atividade');
    assert.equal(await p.evaluate(() => window.gps), 0, 'a localização só se pede a quem carrega no botão');
    // nada é obrigatório: sem preencher, vêem-se todas
    await verEmpresas(p);
    assert.deepEqual(await estado(), EMPRESAS);
    assert.equal(await p.evaluate(() => document.activeElement.id), 'colVolta');
    await p.click('#colVolta');
    assert.deepEqual(await estado(), FILTROS);
    // a distância só conta com um sítio: sem ele, leva ao campo; a terra conta ao sair do campo, sem Enter
    await p.click('#fiRaios [data-v="50"]');
    assert.equal(await p.evaluate(() => document.activeElement.id), 'fiOnde');
    const passos = await p.evaluate(() => history.length);
    await p.fill('#fiOnde', 'Porto');
    await p.click('#fiRaios [data-v="50"]');
    await ate(async () => ultimo().km === '50' && Math.abs(ultimo().clat - 41.15) < .1, 'a terra e a distância chegarem ao servidor');
    assert.equal(await p.inputValue('#searchOnde'), 'Porto', 'o "Onde?" do cabeçalho é o mesmo');
    await p.click('#colFiltros [data-f="email"]'); await p.click('#colFiltros [data-f="tel"]');
    await p.click('#sectorFilters [data-k="picheleiros"]');   // um dos trabalhos mais comuns, sem abrir nenhuma área
    await p.waitForFunction(() => /\b1\b/.test(fiVer.textContent));
    { const u = pedidos.filter(x => x.n === '0').pop(); assert.deepEqual([u.areas, u.email, u.tel, u.km], ['picheleiros', '1', '1', '50']); }   // a página das empresas pode já vir adiantada
    assert.deepEqual(await estado(), FILTROS);
    assert.equal(await p.evaluate(() => history.length), passos, 'preencher os filtros não enche o histórico');
    await verEmpresas(p);
    assert.deepEqual(await p.locator('#nearbyList .cc-nome').allTextContents(), ['Canalizações do Norte, Lda']);
    // o "voltar" do browser e recarregar não perdem nada
    const tudo = () => p.evaluate(() => [[...activeSectors].join(), fiOnde.value, getRadiusKm(), _ccFiltros, _verLista]);
    const cheio = v => ['picheleiros', 'Porto', 50, { tel: true, email: true, site: false }, v];
    await p.goBack();
    await ate(async () => JSON.stringify(await tudo()) === JSON.stringify(cheio(false)), 'voltar aos filtros, preenchidos');
    await p.goForward();
    await p.locator('#nearbyList .hxc').first().waitFor();
    await p.reload();
    await p.locator('#nearbyList .hxc').first().waitFor();
    assert.deepEqual(await tudo(), cheio(true));
    // limpar tudo deixa os filtros vazios
    await p.click('#colLimpa');
    await ate(async () => JSON.stringify(await tudo()) === JSON.stringify(['', '', 99999, { tel: false, email: false, site: false }, false]), 'limpar tudo');
    assert.deepEqual(await estado(), FILTROS);
    // só o nome de uma empresa mostra-a logo
    await p.fill('#fiOque', 'pinturas do porto'); await p.press('#fiOque', 'Enter');
    await p.locator('#searchPane .hxc').filter({ visible: true }).first().waitFor();
    assert.deepEqual(await estado(), EMPRESAS);
  }, { largura: 1440 });
  // o sítio fica para a próxima visita
  await visita(async p => { await p.goto(a.web); await p.waitForFunction(() => /\d/.test(fiVer.textContent)); assert.equal(await p.inputValue('#fiOnde'), 'Porto'); }, { largura: 1440, onde: PORTO });
  await visita(async p => {
    const pedidos = conta(p), ultimo = () => pedidos[pedidos.length - 1];
    await p.goto(a.web);
    await p.waitForFunction(() => /\d/.test(smVer.textContent));
    assert.match(await p.textContent('#smVer'), new RegExp('\\b' + await p.evaluate(async () => (await (await fetch('/api/companies/pesquisa?pais=pt&n=0')).json()).total) + '\\b'));   // em Portugal, como no computador
    assert.equal(await p.isVisible('#smDistancia'), false);
    await p.click('#smVer');
    await p.locator('#smLista .slc-name').first().waitFor();
    await p.click('.sm-pil');
    await p.fill('#smLocal', 'Porto'); await p.press('#smLocal', 'Enter');
    await p.locator('#smDistancia').waitFor();
    await p.selectOption('#smDistancia', '50'); await p.click('#smFiltros [data-x="email"]');
    await ate(async () => ultimo().km === '50' && ultimo().email === '1', 'a distância e o contacto chegarem ao servidor');
    await p.click('#smVer');
    assert.deepEqual(await p.evaluate(() => [document.querySelector('#smRaios select').value, document.querySelector('#smResultados [data-x="email"]').getAttribute('aria-pressed')]), ['50', 'true']);
  });
});

test('3o. escrever os dois campos mais depressa do que a rede não perde nenhum', async () => {
  const devagar = c => c.route('**/api/companies/**', async r => { await new Promise(ok => setTimeout(ok, 250)); await r.continue().catch(() => {}); });
  await visita(async (p, c) => {
    await p.goto(a.web); await p.waitForFunction(() => /\d/.test(smVer.textContent)); await devagar(c);
    await p.fill('#smServico', 'pintor'); await p.fill('#smLocal', 'Porto'); await p.press('#smLocal', 'Enter');
    assert.equal(await p.textContent('#smVer'), 'Ver empresas', 'enquanto não se sabe, não fica à vista o número de antes');
    await p.waitForFunction(() => smVer.textContent === 'Ver 1 empresa');
    assert.deepEqual(await p.evaluate(() => [smServico.value, smLocal.value, [...activeSectors].join()]), ['Pintores', 'Porto', 'pintores']);
  });
  await visita(async (p, c) => {
    await p.goto(a.web); await p.waitForFunction(() => /\d/.test(fiVer.textContent)); await devagar(c);
    // um problema contado por palavras; o Enter passa ao "Onde?", e daí às empresas
    await p.fill('#fiOque', 'tenho uma fuga de água'); await p.press('#fiOque', 'Enter');
    await p.waitForFunction(() => document.activeElement.id === 'fiOnde');
    await p.fill('#fiOnde', 'Porto'); await p.press('#fiOnde', 'Enter');
    await p.locator('#nearbyList .hxc').first().waitFor();
    assert.deepEqual(await p.evaluate(() => [[...activeSectors].join(), _ccLugar.nome, getRadiusKm(), searchOnde.value]), ['picheleiros,canalizacao_saneamento', 'Porto', 25, 'Porto']);
    assert.deepEqual(await p.locator('#nearbyList .cc-nome').allTextContents(), ['Canalizações do Norte, Lda']);
  }, { largura: 1440 });
});

test('3p. nunca acabar em zero: o botão passa a ser a saída mais curta que dá empresas', () => visita(async p => {
  const diz = () => p.evaluate(() => [fiVer.textContent.trim(), fiNota.textContent]);
  await p.goto(a.web);
  await p.waitForFunction(() => /\d/.test(fiVer.textContent));
  await p.click('#fiRaios [data-v="0"]');
  await p.click('#sectorFilters [data-k="pintores"]');
  // as pinturas mais perto de Lisboa estão em Faro, a mais de 100 km
  await ate(async () => JSON.stringify(await diz()) === JSON.stringify(['Ver 3 empresas mais longe', 'Até 5 km não há nenhuma.']), 'a saída pela distância');
  await ate(async () => await p.textContent('#sectorFilters [data-k="pintores"] small') === '0', 'o número da atividade acompanhar a distância');
  assert.match(await p.getAttribute('#sectorFilters [data-k="pintores"]', 'class'), /zero/);
  await p.click('#fiVer');
  await p.locator('#nearbyList .hxc').first().waitFor();
  assert.deepEqual(await p.evaluate(() => [_res.total, getRadiusKm()]), [3, 99999]);
  // junto das empresas é a mesma saída
  await p.evaluate(() => _expandRadiusTo(0));
  await p.click('#colVazia button:has-text("Ver 3 empresas mais longe")');
  await p.locator('#nearbyList .hxc').first().waitFor();
  // um contacto que nenhuma tem: larga-se esse filtro, e só esse
  await a.sql(`UPDATE companies SET website = NULL WHERE sector = 'pintores'`);
  await p.click('#ccChips [data-f="site"]');
  await p.click('#colVazia button:has-text("sem esse filtro")');
  await p.locator('#nearbyList .hxc').first().waitFor();
  assert.deepEqual(await p.evaluate(() => [_ccFiltros.site, [...activeSectors].join(), _ccLugar.nome]), [false, 'pintores', 'Lisboa']);
  // um texto que não se percebe: diz-se, e fica-se nos filtros
  await p.click('#colLimpa');
  await p.route(/photon|nominatim/, x => x.fulfill({ json: { features: [] } }));
  await p.fill('#fiOque', 'xptozz qqq'); await p.click('.pq-tit h1');
  await ate(async () => /xptozz qqq/.test((await diz())[1]), 'dizer que não se encontrou');
  assert.deepEqual(await p.evaluate(() => [_verLista, document.getElementById('toast').classList.contains('show')]), [false, false]);
}, { largura: 1440, onde: { label: 'Lisboa', lat: 38.72, lng: -9.14, fonte: 'local' } }));

test('5b. pedir orçamento: um só formulário, com o serviço e o sítio já preenchidos', async () => {
  const escreve = async p => { await p.fill('#rfqDesc', 'Pintar a sala e dois quartos, cerca de 60 m2'); await p.fill('#rfqName', 'Rita'); await p.fill('#rfqEmail', 'rita.orc@cliente.example'); };
  const erros = p => p.evaluate(() => [...document.querySelectorAll('#rfqForm .orc-erro')].filter(e => !e.hidden).map(e => e.id));
  await a.sql(`DELETE FROM email_optouts`);
  // a várias empresas, no computador
  await visita(async p => {
    await p.goto(a.web);
    await p.click('#sectorFilters [data-k="pintores"]');
    await verEmpresas(p);
    await p.evaluate(() => openRfqModal('pintores'));
    assert.deepEqual(await p.evaluate(() => [rfqCity.value, rfqServTxt.textContent, rfqMaisL.hidden, rfqSectorL.hidden]), ['Porto', 'Pintores', true, true]);
    await p.click('#rfqEnvia');
    assert.deepEqual([await erros(p), await p.evaluate(() => document.activeElement.id)], [['rfqDescErro', 'rfqNameErro', 'rfqEmailErro'], 'rfqDesc'], 'o que falta, junto de cada campo');
    // o cursor vai para a descrição, mas não sai de um campo onde a pessoa já carregou
    const cursor = id => p.evaluate(async i => { closeRfqModal(); openRfqModal('pintores'); if (i) document.getElementById(i).focus(); await new Promise(f => setTimeout(f, 300)); return document.activeElement.id; }, id);
    assert.deepEqual([await cursor(''), await cursor('rfqName')], ['rfqDesc', 'rfqName']);
    await escreve(p); await p.click('#rfqEnvia');
    await p.locator('#rfqOk').waitFor();
    assert.match(await p.textContent('#rfqOk'), /Pinturas do Porto/);
    const [q] = await a.sql(`SELECT city, lat::float, sector FROM quote_requests WHERE client_email = 'rita.orc@cliente.example'`);
    assert.deepEqual([q.city, Math.round(q.lat * 100) / 100, q.sector], ['Porto', 41.15, 'pintores']);
    await p.keyboard.press('Escape');
    assert.equal(await p.evaluate(() => rfqOverlay.classList.contains('open')), false);
  }, { largura: 1440, onde: PORTO });
  // a uma empresa, no telemóvel; as outras só se a pessoa quiser, e a primeira não recebe duas vezes
  await visita(async p => {
    await p.goto(a.web + '/?company=105');
    await p.locator('#detailPanel.open #btnRequestQuote').click();
    assert.deepEqual(await p.evaluate(() => [rfqCity.value, rfqMais.checked, rfqMaisL.hidden, [...document.querySelectorAll('#dpAtalhos button')].filter(b => b.offsetWidth).map(b => b.textContent.trim()).join()]), ['Porto', false, false, 'Guardar,Partilhar,Comparar']);
    await escreve(p); await p.fill('#rfqEmail', 'rita.uma@cliente.example'); await p.check('#rfqMais');
    await p.click('#rfqEnvia');
    await p.locator('#rfqOk').waitFor();
    assert.match(await p.textContent('#rfqOk'), /Enviámos o seu pedido a Pinturas do Porto, Lda/);
    const [m] = await a.sql(`SELECT company_id::int AS c, body FROM messages WHERE client_email = 'rita.uma@cliente.example'`);
    assert.equal(m.c, 105); assert.match(m.body, /Serviço: Pintores\nLocal da obra: Porto\n\nPintar a sala/);
    assert.deepEqual((await a.sql(`SELECT r.company_id::int AS c FROM quote_request_recipients r JOIN quote_requests q ON q.id = r.request_id WHERE q.client_email = 'rita.uma@cliente.example'`)).map(x => x.c), [106]);
  }, { onde: PORTO });
});

test('3n. os botões Lista e Mapa são grandes e não tapam nada, em qualquer largura', async () => {
  for (const largura of [1100, 1440, 1920]) await visita(async p => {
    await p.goto(a.web);
    await p.waitForFunction(() => /\d/.test(fiVer.textContent));
    for (const passo of ['início', 'resultados', 'mapa']) {
      if (passo === 'resultados') { await p.fill('#fiOque', 'pintor'); await p.press('#fiOque', 'Enter'); await p.waitForFunction(() => document.documentElement.classList.contains('hx-pesq')); }
      if (passo === 'mapa') await abreMapa(p);
      const r = await p.evaluate(() => {
        const z = parseFloat(getComputedStyle(document.body).zoom) || 1, q = e => e.getBoundingClientRect(), v = q(document.getElementById('viewToggleBar'));
        return { botoes: [btnViewList, btnViewMap].map(e => [q(e).width / z, q(e).height / z].map(Math.round)), dentro: v.right <= innerWidth && v.top >= 0,
          junto: [...document.querySelectorAll('.fi-campo, #fiPerto')].every(e => !e.offsetWidth || q(e).right < v.left),
          tapa: [...document.querySelectorAll('#colFiltros button, #colFiltros .fi-t, .col-cab h2, .col-cab p, #ccChips button, #colVolta, #colLimpa')].filter(e => e.offsetWidth).filter(e => { const g = document.createRange(); g.selectNodeContents(e); const x = g.getBoundingClientRect(); return x.right > v.left && x.left < v.right && x.bottom > v.top && x.top < v.bottom; }).map(e => e.id || e.textContent) };
      });
      assert.ok(r.botoes.every(([w, h]) => w >= 182 && h >= 70), largura + ' ' + passo + JSON.stringify(r));   // o dobro dos 91 × 35 de antes
      assert.deepEqual([r.dentro, r.tapa, passo === 'mapa' || r.junto], [true, [], true], largura + ' ' + passo);
    }
  }, { largura, onde: PAIS });
});

test('3k. no computador: abre na Lista, e o mapa só se descarrega quando alguém o pede', () => visita(async p => {
  let mapa = 0;
  p.on('request', r => { if (/maplibre|openfreemap/.test(r.url())) mapa++; });
  const estado = () => p.evaluate(() => [_naLista(), btnViewList.getAttribute('aria-pressed'), btnViewMap.getAttribute('aria-pressed')]);
  await p.goto(a.web);
  await verEmpresas(p);
  assert.deepEqual(await estado(), [true, 'true', 'false']);
  assert.equal(mapa, 0, 'o mapa não vem com a página');
  // estão lá todas, e a contagem é a do servidor
  assert.match(await p.textContent('#colSub'), new RegExp('\\b' + await p.evaluate(() => _res.total) + '\\b'));
  assert.equal(await p.locator('#ccChips [data-f="alvara"]').count(), 0, 'nem todas as empresas têm de ter alvará: não se filtra por ele');
  // sem ligação ao mapa: diz-se, e fica-se na Lista
  await p.click('#btnViewMap');
  await p.waitForFunction(() => document.getElementById('toast').textContent === t('toastMapUnavailable'));
  assert.ok(mapa > 0); assert.deepEqual(await estado(), [true, 'true', 'false']);
  assert.equal(await abreMapa(p), true);
  assert.deepEqual(await estado(), [false, 'false', 'true']);
  await p.click('#btnViewList');
  assert.deepEqual(await estado(), [true, 'true', 'false']);
  assert.ok(await p.locator('#nearbyList .hxc').count() > 1);
}, { largura: 1440, onde: PAIS }));

test('3l. o site da empresa abre ao lado da ficha; se não se deixa mostrar, há um botão', async () => {
  const SITE = 'https://canalizacoes-norte.example/';
  await a.sql('UPDATE companies SET website = $1 WHERE id = 104', [SITE]);
  let resposta = { abre: true, url: SITE }, pedidos = 0;
  const prepara = async c => {
    await c.route(SITE + '**', r => r.fulfill({ contentType: 'text/html', body: '<h1>Site do Norte</h1>' }));
    await c.route('**/api/companies/104/site', r => { pedidos++; return r.fulfill({ contentType: 'application/json', body: JSON.stringify(resposta) }); });
  };
  await visita(async (p, c) => {
    await prepara(c);
    await p.goto(a.web);
    await verEmpresas(p);
    const nome = p.locator('#nearbyList .hxc[data-company-id="104"] .cc-nome'), estado = () => p.evaluate(() => [detailPanel.classList.contains('open'), !dpSite.hidden, !!document.querySelector('#dsCorpo iframe'), _ccSide().inert]);
    await nome.click();
    await p.frameLocator('#dsCorpo iframe').getByText('Site do Norte').waitFor();
    assert.deepEqual(await estado(), [true, true, true, true]);
    await p.waitForFunction(() => dpSite.getBoundingClientRect().left === 0 && Math.abs(dpSite.getBoundingClientRect().right - detailPanel.getBoundingClientRect().left) < 2);   // as duas deslizam ao entrar
    const d = await p.evaluate(() => { const s = dpSite.getBoundingClientRect(); return { metade: s.width / innerWidth, fecha: document.querySelector('#dsCorpo iframe').getAttribute('sandbox') }; });
    assert.ok(d.metade > .5 && d.metade < .6, JSON.stringify(d));
    assert.doesNotMatch(d.fecha, /top-navigation/);   // o site não pode mudar a página da Hivex
    await p.click('.ds-volta');
    assert.deepEqual(await estado(), [false, false, false, false]);
    assert.ok(await nome.evaluate(e => e === document.activeElement), 'o foco volta ao cartão');
    resposta = { abre: false, motivo: 'recusa' };
    await nome.click();
    const fora = p.locator('.ds-nao a');
    await fora.waitFor();
    assert.deepEqual([await fora.getAttribute('href'), await fora.getAttribute('target')], [SITE, '_blank']);
    await p.fill('#searchUnified', 'pintor'); await p.press('#searchUnified', 'Enter');
    await ate(async () => JSON.stringify(await estado()) === '[false,false,false,false]', 'uma pesquisa nova mostrar os resultados');
    // no Mapa, o site fica por cima do mapa e fecha-se sem fechar a ficha
    await abreMapa(p);
    await p.evaluate(() => suggestPickRemote(104));
    await p.click('.ds-mapa');
    assert.deepEqual(await estado(), [true, false, false, true]);
  }, { largura: 1440, onde: PAIS });
  const antes = pedidos;
  await visita(async (p, c) => {   // no telemóvel não há meio ecrã: fica a ligação na ficha
    await prepara(c);
    await p.goto(a.web);
    await p.evaluate(() => suggestPickRemote(104));
    await p.locator('#detailPanel.open').getByText('canalizacoes-norte.example').first().waitFor();
    assert.equal(await p.isVisible('#dpSite'), false);
  });
  assert.equal(pedidos, antes);
});

test('3d. o banner mostra a casa inteira, sem tapar nada; no telemóvel não se descarrega', async () => {
  await visita(async p => {
    await p.goto(a.web);
    // em qualquer largura a casa cabe inteira no banner (nunca é cortada) e enche-o pelo menos a meio;
    // no cabeçalho nada se tapa nem sai da altura dele, mesmo com uma letra mais larga do que a Inter (aqui não
    // há Inter: vem de fora), em que o menu passa para baixo do logótipo
    for (const width of [1280, 1440, 1600, 1920, 2560]) {
      await p.setViewportSize({ width, height: 900 });
      await p.waitForFunction(() => +getComputedStyle(document.documentElement).getPropertyValue('--z') === __zoomFor(innerWidth, devicePixelRatio));   // o zoom da página acerta-se um instante depois
      const [nav, marca, menu, pesq, frase, conta] = await p.evaluate(() => ['nav.nav-map-grid', '.hx-brand', '.px-menu', '#pqBarra', '#bnTxt strong', '.nav-right'].map(q => document.querySelector(q).getBoundingClientRect().toJSON()));
      assert.ok((menu.left >= marca.right || menu.top >= marca.bottom) && menu.bottom <= pesq.top && marca.top >= nav.top && pesq.bottom <= nav.bottom && pesq.right < frase.left && frase.right <= conta.left, width + ' px: ' + JSON.stringify({ nav, marca, menu, pesq, frase, conta }));
      const [cabe, parte, imagem] = await p.evaluate(() => { const c = document.querySelector('.bn-casa'), v = c.getBoundingClientRect(), q = document.getElementById('bannerCasa').getBoundingClientRect(); return [v.top >= q.top - 1 && v.bottom <= q.bottom + 1 && v.left >= q.left && v.right <= q.right + 1, v.height / q.height, /\/banner-casa\.v\d+\.webp/.test(getComputedStyle(c).backgroundImage)]; });
      assert.ok(cabe && parte > 0.6 && imagem, width + ' px: ' + parte);
      // uma linha bem visível separa o cabeçalho dos filtros e do mapa (pedido do dono)
      const [linha, cor, encosta] = await p.evaluate(() => { const n = document.querySelector('nav.nav-map-grid'), e = getComputedStyle(n); return [parseFloat(e.borderBottomWidth), e.borderBottomColor, Math.abs(n.getBoundingClientRect().bottom - searchPane.getBoundingClientRect().top)]; });
      assert.ok(linha >= 2 && cor === 'rgb(30, 58, 138)' && encosta < 2, width + ' px: ' + [linha, cor, encosta]);
    }
  }, { largura: 1440 });
  await visita(async p => {
    const pedidos = [];
    p.on('request', r => pedidos.push(new URL(r.url()).pathname));
    await p.goto(a.web);
    await p.waitForTimeout(1500);
    assert.deepEqual(pedidos.filter(u => /banner/.test(u)), []);
  });
});

// O aparelho responde por alto (a 4 km) e, um segundo depois, com precisão; sem `certa`, nunca melhora
const aparelho = (estado, porAlto, certa) => `(() => {
  const P = a => ({ coords: { latitude: a[0], longitude: a[1], accuracy: a[2] }, timestamp: Date.now() }), vivas = {}; let n = 0;
  Object.defineProperty(navigator, 'geolocation', { value: {
    getCurrentPosition(ok) { setTimeout(() => ok(P(${JSON.stringify(porAlto)})), 100); },
    watchPosition(ok, nao, o) { const i = ++n; vivas[i] = 1; const diz = (a, ms) => a && setTimeout(() => vivas[i] && ok(P(a)), ms); diz(${JSON.stringify(porAlto)}, 100); if (o && o.enableHighAccuracy) diz(${JSON.stringify(certa || null)}, 1000); return i; },
    clearWatch(i) { delete vivas[i]; },
  } });
  const q = navigator.permissions.query.bind(navigator.permissions);
  navigator.permissions.query = d => d.name === 'geolocation' ? Promise.resolve({ state: '${estado}' }) : q(d);
})()`;
const BRAGA = [41.5454, -8.4265, 20], AO_LADO = [41.57, -8.39, 3400], LONGE = [38.7223, -9.1393, 60000];

test('13. a minha localização: fica a mais certa, no computador e no telemóvel', async () => {
  // já autorizada: ao abrir, conta-se logo daqui; no computador o mapa vai até lá
  await visita(async (p, c) => {
    await c.addInitScript(aparelho('granted', AO_LADO, BRAGA));
    await p.goto(a.web);
    await p.waitForFunction(([la, lo]) => { const r = currentMapCenter; return Math.abs(r[0] - la) < .001 && Math.abs(r[1] - lo) < .001; }, BRAGA);
    // sem internet não há mapa: um de faz de conta regista o voo; não se leva quem já lhe mexeu
    const voos = await p.evaluate(async () => {
      const v = [], real = map; map = { flyTo: x => v.push(x.join()), setView: x => v.push(x.join()) };   // na Lista o mapa está escondido: põe-se, não voa
      _geoVoou = false; await _askLocationOnMapOpen(); await _askLocationOnMapOpen();
      _geoVoou = false; _geoMexeu = true; await _askLocationOnMapOpen();
      map = real; return v;
    });
    assert.deepEqual(voos, [BRAGA.slice(0, 2).join()]);
  }, { largura: 1440 });
  // quem disse um sítio continua nele, mesmo com a localização autorizada, até pedir a sua
  await visita(async (p, c) => {
    await c.addInitScript(aparelho('granted', AO_LADO, BRAGA));
    await p.goto(a.web);
    await p.waitForFunction(() => _geoPos && _geoPos.erro === 20);
    const diz = () => p.evaluate(() => [searchOnde.value, _ccRef().map(n => n.toFixed(2)).join(), JSON.parse(localStorage.hivex_sm_onde).fonte]);
    assert.deepEqual(await diz(), ['Porto', '41.15,-8.61', 'local']);
    await p.click('#fiPerto');
    await ate(async () => JSON.stringify(await diz()) === JSON.stringify(['', '41.55,-8.43', 'gps']), 'passar a contar da localização');
  }, { largura: 1440, onde: PORTO });
  await visita(async (p, c) => {
    await c.addInitScript(aparelho('prompt', AO_LADO, BRAGA));
    await p.goto(a.web);
    await p.click('#smPerto');
    await p.waitForFunction(([la, lo]) => _smOnde && _smOnde.fonte === 'gps' && _smOnde.lat === la && _smOnde.lng === lo, BRAGA);
  });
});

test('13b. uma estimativa a dezenas de quilómetros não passa por localização', { timeout: 40000 }, () => visita(async (p, c) => {
  await c.addInitScript(aparelho('prompt', LONGE));
  await p.goto(a.web);
  const antes = await p.evaluate(() => currentMapCenter.join());
  await p.click('#fiPerto');
  await p.waitForFunction(() => document.getElementById('toast').classList.contains('show') && document.getElementById('toast').textContent === t('toastLocVaga'), null, { timeout: 15000 });
  assert.deepEqual(await p.evaluate(() => [currentMapCenter.join(), _ccTemGps(), document.activeElement.id]), [antes, false, 'fiOnde']);
}, { largura: 1440 }));

test('4. mudar só o telefone de uma ficha não muda mais nada', () => visita(async p => {
  const ficha = async () => (await a.sql(`SELECT name, city, country, address, postal_code, lat, lng, nif, email, sectors, phone FROM companies WHERE id = 101`))[0];
  const antes = await ficha();
  await p.goto(a.web);
  await p.waitForFunction(() => localStorage.getItem('hive_user') && companies.length > 0);
  await p.evaluate(() => profileEditCompany(101));
  await p.waitForFunction(() => document.getElementById('regCity').value === 'Lisboa');
  assert.equal(await p.locator('#regCidades option').count(), 308);
  await p.evaluate(() => { document.getElementById('regPhone').value = '213334444'; return submitRegister(); });
  await ate(async () => (await ficha()).phone === '213334444', 'o telefone ficar gravado');
  assert.deepEqual(await ficha(), { ...antes, phone: '213334444' });
}, { conta: 'empresaa' }));

test('6. registar uma empresa nova pelo formulário', () => visita(async p => {
  await p.goto(a.web);
  await p.waitForFunction(() => localStorage.getItem('hive_user') && typeof openRegister === 'function');
  await p.evaluate(() => openRegister());
  await p.evaluate(() => {
    const poe = (id, v) => { document.getElementById(id).value = v; };
    poe('regName', 'Registada no Browser, Lda'); poe('regNif', '501442600'); poe('regCertidao', '1234-5678-9012');
    poe('regCountry', 'pt'); poe('regCity', 'Braga'); poe('regPostalCode', '4700-001'); poe('regAddress', 'Rua Nova 1');
    poe('regEmail', 'empresab@teste.example'); poe('regPhone', '253000000');
    _regSelectedSectors.splice(0, _regSelectedSectors.length, 'pintores');
    return submitRegister();
  });
  await ate(async () => (await a.sql(`SELECT 1 FROM companies WHERE name = 'Registada no Browser, Lda' AND status = 'pending'`)).length, 'a ficha ficar gravada');
}, { conta: 'empresab' }));

test('7. entrar na conta sem recarregar mostra a própria empresa no perfil', () => visita(async p => {
  await p.goto(a.web);
  await p.waitForFunction(() => typeof doLogin === 'function' && typeof openProfilePanel === 'function');
  await p.evaluate((senha) => {
    openLogin();
    document.getElementById('loginEmail').value = 'empresab@teste.example';
    document.getElementById('loginPass').value = senha;
    return doLogin();
  }, a.SENHA);
  await p.waitForFunction(() => companies.some(c => c.id === 102));
  await p.evaluate(() => openProfilePanel());
  await p.getByText('Eletricidade Beta, Lda').filter({ visible: true }).first().waitFor();
}));

test('5. abrir o Marketplace e comparar propostas pelo total com IVA', () => visita(async p => {
  const [{ id }] = await a.sql(
    `INSERT INTO obra_posts (owner_user_id, owner_name, owner_email, title, description, area, activities, concelho, distrito, country, lat, lng, lat_pub, lng_pub, start_wish, days, expires_at)
     VALUES (2, 'Cliente', 'cliente@teste.example', 'Quadro elétrico novo', 'Trocar o quadro elétrico de uma moradia.', 'instalacoes', ARRAY['eletricistas'], 'Lisboa', 'Lisboa', 'pt', 38.7, -9.1, 38.7, -9.1, 'flexivel', 30, NOW() + INTERVAL '30 days') RETURNING id`);
  for (const [e, u, preco, iva, taxa] of [[101, 4, 100000, 'acresce', 23], [102, 5, 110000, 'incluido', null]]) {
    await a.sql(`INSERT INTO obra_proposals (post_id, company_id, company_name, user_id, price_cents, vat, vat_rate, included, duration_value, duration_unit) VALUES ($1, $2, $7, $3, $4, $5, $6, 'Material e mão de obra', 2, 'dias')`, [id, e, u, preco, iva, taxa, 'Empresa ' + e]);
  }
  await p.goto(a.web + '/marketplace');
  await p.getByText('Quadro elétrico novo').first().click();
  const props = p.locator('.mk-props .tn-prop');
  await props.first().waitFor();
  const textos = await props.allTextContents();
  assert.equal(textos.length, 2);
  assert.match(textos[0], /Empresa 102.*Mais baixa/s);
  assert.match(textos[1], /Empresa 101.*1\s?230,00/s);
  assert.doesNotMatch(textos[1], /Mais baixa/);
  // "Mensagem" na proposta: o contacto abre para essa empresa, mesmo sem ela ter vindo em nenhuma lista
  await p.evaluate(() => _mkMensagem(102));
  await p.waitForFunction(() => Number(selectedId) === 102);
}, { largura: 1440, conta: 'cliente' }));

const naIntro = () => document.documentElement.classList.contains('hx-intro');
test('8. a intro 3D aparece sempre que se abre a página inicial, e salta-se', () => visita(async (p, c) => {
  await p.goto(a.web + '/?company=101');
  assert.equal(await p.evaluate(naIntro), false, 'link direto: sem intro');
  await p.evaluate(() => { localStorage.clear(); });
  await p.goto(a.web, { timeout: 30000 });
  assert.equal(await p.evaluate(naIntro), true, '1.ª visita: com intro');
  await p.click('#introSaltar');
  await p.locator('#introCasa').waitFor({ state: 'hidden' });
  await p.locator('#smLocal').waitFor();
  await p.goto(a.web, { timeout: 30000 });
  assert.equal(await p.evaluate(naIntro), true, '2.ª visita: com intro');
  await p.click('#introSaltar');
  await p.evaluate(() => sessionStorage.setItem('hivex_sem_intro', '1'));
  await p.reload();
  assert.equal(await p.evaluate(naIntro), false, 'o site recarregou-se sozinho: sem intro');
  await p.reload();
  assert.equal(await p.evaluate(naIntro), true, 'a exceção só vale uma vez');
}, { pessoa: true }));

// A intro começa no globo, desce ao sítio de quem está a ver e, por baixo das nuvens, já está o terreno da casa.
// A localização nunca se pede aqui: usa-se o que já se sabe e, sem nada, desce-se a Portugal.
const noGlobo = (p, v) => p.evaluate(v => { const r = hxIntro.agora.globo(v), q = document.querySelector('.intro-sitio').getBoundingClientRect(); return { nome: r.nome, lat: r.lat, lng: r.lng, x: q.x / innerWidth, y: q.y / innerHeight, ve: +document.querySelector('.intro-sitio').style.opacity }; }, v);
const espiaGps = p => p.addInitScript(() => { window.pedidos = 0; for (const k of ['watchPosition', 'getCurrentPosition']) { const f = Geolocation.prototype[k]; Geolocation.prototype[k] = function (...a) { window.pedidos++; return f.apply(this, a); }; } });
test('8c. a intro começa no globo, desce ao sítio de quem está a ver e segue para a casa', { timeout: 90000 }, () => visita(async p => {
  await espiaGps(p); await abreIntro(p);
  const ini = await p.evaluate(() => ({ globo: introCasa.classList.contains('no-globo'), voo: hxIntro.agora.estado.voo < hxIntro.agora.voo.casa, tempo: hxIntro.agora.estado.tempo, lista: getComputedStyle(document.querySelector('.intro-painel')).visibility, saltar: introSaltar.getBoundingClientRect().width > 0 }));
  assert.deepEqual(ini, { globo: true, voo: true, tempo: 0, lista: 'hidden', saltar: true });
  await p.waitForFunction(() => hxIntro.agora.estado.tempo > 0 && !introCasa.classList.contains('no-globo'), null, { timeout: 30000 });
  await p.waitForFunction(() => document.querySelector('.intro-sitio').hidden, null, { timeout: 30000 });
  assert.equal(await p.evaluate(() => getComputedStyle(document.querySelector('.intro-painel')).visibility), 'visible');
  // sem nada sabido, Portugal; antes das nuvens o sítio está ao meio do ecrã
  const q = await noGlobo(p, 2);
  assert.deepEqual([q.nome, q.ve], ['Portugal', 1]);
  assert.ok(Math.abs(q.x - 0.5) < 0.02 && Math.abs(q.y - 0.5) < 0.02, JSON.stringify(q));
  await p.evaluate(() => setLanguage('de'));
  assert.equal(await p.evaluate(() => window.pedidos), 0, 'pediu a localização');
}));
test('8d. o globo desce à terra dita noutra visita ou, já autorizada, à localização do aparelho', { timeout: 90000 }, () => visita(async (p, c) => {
  await espiaGps(p); await abreIntro(p);
  let q = await noGlobo(p, 2);
  assert.deepEqual([q.nome, q.lat], ['Porto', 41.15]);
  assert.equal(await p.evaluate(() => window.pedidos), 0, 'pediu a localização');
  await c.grantPermissions(['geolocation'], { origin: a.web });
  for (const [latitude, longitude, nome] of [[41.16, -8.62, 'Porto'], [32.65, -16.91, 'A sua localização']]) {
    await c.setGeolocation({ latitude, longitude, accuracy: 20 });
    await abreIntro(p);
    // no CI, sem placa gráfica, a localização pode chegar já com a descida a meio: aí fica o que se sabia
    const r = await p.waitForFunction(() => { const e = hxIntro.agora.estado; return (window.pedidos && e.alvo.lat !== 41.15 || e.voo > 1.2) && e.alvo; }, null, { timeout: 30000 }).then(h => h.jsonValue());
    if (r.lat !== 41.15) assert.deepEqual([r.lat, await p.textContent('.intro-sitio b')], [latitude, nome]);
    assert.ok(await p.evaluate(() => window.pedidos) > 0);
  }
}, { onde: PORTO }));
test('8e. sem as imagens do globo, a intro começa logo na casa', { timeout: 60000 }, () => visita(async p => {
  await p.route('**/globo/**', r => r.abort());
  await abreIntro(p);
  assert.deepEqual(await p.evaluate(() => [introCasa.classList.contains('no-globo'), getComputedStyle(document.querySelector('.intro-painel')).visibility]), [false, 'visible']);
  await p.waitForFunction(() => hxIntro.agora.estado.tempo > 0);
}));

// Por baixo das nuvens está um terreno, e é nele que se constrói (antes era a folha azul da planta)
test('8f. ao sair das nuvens vê-se o terreno, e a casa constrói-se nele', { timeout: 90000 }, () => visita(async p => {
  await abreIntro(p);
  // parte do ecrã que é erva, campo ou terra: opaca e com mais verde ou vermelho do que azul
  const terreno = (como, v) => p.evaluate(([como, v]) => {
    como === 'globo' ? hxIntro.agora.globo(v === 'casa' ? hxIntro.agora.voo.casa : v) : hxIntro.agora.ver(v);
    const t = document.querySelector('.intro-tela'), c = document.createElement('canvas'), g = c.getContext('2d'); c.width = 80; c.height = 50; g.drawImage(t, 0, 0, 80, 50);
    const d = g.getImageData(0, 0, 80, 50).data; let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 200 && Math.max(d[i], d[i + 1]) > d[i + 2] + 8) n++; return n / 4000;
  }, [como, v]);
  const chega = await terreno('globo', 'casa'), obra = await terreno('ver', 7), fim = await terreno('ver', 24);
  assert.ok(chega > 0.6, 'à saída das nuvens: ' + chega); assert.ok(obra > 0.5, 'durante a obra: ' + obra); assert.ok(fim > 0.5, 'no exterior: ' + fim);
}));

// Pedido do dono (2027-01-02): com o rato, ver a casa de vários ângulos
test('8g. na intro anda-se à volta da casa com o rato ou o teclado, e "Repor a vista" volta ao guião', { timeout: 150000 }, () => visita(async p => {
  await abreIntro(p); p.setDefaultTimeout(30000);   // sem placa gráfica (no CI), cada imagem demora um segundo ou mais
  const vista = () => p.evaluate(() => { const e = hxIntro.agora.estado; return { az: e.olhar[0], el: e.olhar[1], zoom: 1 + e.mao.f * (e.mao.zoom - 1), f: e.mao.f, tempo: e.tempo, dica: !document.querySelector('.intro-roda').hidden, repor: !document.querySelector('.intro-repor').hidden }; });
  // no globo ainda não há casa: arrastar não faz nada
  await p.evaluate(() => hxIntro.agora.globo(1));
  await p.mouse.move(900, 400); await p.mouse.down(); await p.mouse.move(700, 400, { steps: 3 }); await p.mouse.up();
  assert.equal((await vista()).f, 0);
  await p.evaluate(() => hxIntro.agora.ver(8));
  await ate(async () => (await vista()).dica, 'a dica aparecer', 25000); const a0 = await vista(); assert.equal(a0.repor, false);
  // arrastar: um lado e por cima
  await p.mouse.move(900, 400); await p.mouse.down(); await p.mouse.move(500, 500, { steps: 8 }); await p.mouse.up();
  await ate(async () => { const v = await vista(); return v.az - a0.az > 90 && v.el - a0.el > 12; }, 'a casa rodar', 25000);
  const a1 = await vista(); assert.deepEqual([a1.dica, a1.repor, a1.f], [false, true, 1]);
  assert.equal(await p.evaluate(() => document.querySelector('.intro-linhas').style.visibility), 'hidden', 'do outro lado da casa o traço não aponta para uma parede');
  // a roda aproxima, e afasta
  await p.mouse.wheel(0, -400); await ate(async () => (await vista()).zoom < 0.9, 'a roda aproximar', 25000);
  await p.mouse.wheel(0, 900); await p.mouse.wheel(0, 900); await ate(async () => (await vista()).zoom > 1.25, 'a roda afastar', 25000);
  // o teclado faz o mesmo
  const a2 = await vista(); await p.keyboard.press('ArrowLeft'); await p.keyboard.press('+');
  await ate(async () => { const v = await vista(); return v.az > a2.az + 10 && v.zoom < a2.zoom - 0.1; }, 'o teclado rodar e aproximar', 25000);
  // a obra não para por se estar a ver de outro lado, e os botões continuam a servir
  await p.click('.intro-pausa'); const t0 = (await vista()).tempo;
  await ate(async () => (await vista()).tempo > t0 + 0.1, 'a obra continuar', 25000); assert.equal((await vista()).f, 1);
  await p.click('.intro-pausa');
  await p.click('.intro-repor');
  await ate(async () => { const v = await vista(); return v.f === 0 && !v.repor; }, 'a vista voltar ao guião', 25000);
}, { largura: 1100, onde: PAIS }));

// O dono viu a intro parar e recomeçar sozinha: a página recarregava-se por causa de uma versão que já tinha
test('8b. uma versão nova do site não recomeça a página de quem a acabou de abrir, e espera pelo fim da intro', { timeout: 60000 }, () => visita(async p => {
  const le = f => fs.readFileSync(path.join(FRONT, f), 'utf8'), app = le('index.html').match(/app\.v\d+\.js/)[0];
  const versao = v => { a.troca['/sw.js'] = () => le('sw.js').replace(/hive-v\d+/, v); };
  const instalou = v => p.waitForFunction(async v => { const r = await navigator.serviceWorker.getRegistration(); return (await caches.keys()).join() === v && !r.installing && !r.waiting && r.active.state === 'activated'; }, v);
  const marcada = () => p.evaluate(() => window.marca === 1);
  try {
    await p.goto(a.web);
    await p.waitForFunction(() => navigator.serviceWorker.controller);
    // volta ao site depois de uma publicação: a página já vem nova, por isso não se recarrega
    versao('hive-nova1');
    await p.goto(a.web);
    await p.evaluate(() => { window.marca = 1; });
    await instalou('hive-nova1');
    await p.waitForTimeout(700);
    assert.ok(await marcada(), 'a página recarregou-se sozinha');
    // um separador aberto com a versão antiga recarrega-se, mas nunca a meio da intro
    await p.evaluate(() => document.documentElement.classList.add('hx-intro'));
    a.troca['/'] = a.troca['/index.html'] = () => le('index.html').replaceAll(app, 'app.v99999.js');
    a.troca['/app.v99999.js'] = () => le(app);
    versao('hive-nova2');
    await p.evaluate(async () => (await navigator.serviceWorker.getRegistration()).update());
    await instalou('hive-nova2');
    await p.waitForTimeout(700);
    assert.ok(await marcada(), 'recarregou-se a meio da intro');
    await p.evaluate(() => _introSair());
    await p.waitForFunction(() => window.marca !== 1 && document.querySelector('script[src="app.v99999.js"]') && window._introDepois);
    assert.equal(await p.evaluate(naIntro), false, 'e não volta a mostrar a intro');
  } finally { for (const k in a.troca) delete a.troca[k]; }
}, { sw: true }));
for (const largura of [360, 1440]) test(`12. na intro 3D escolhe-se a língua, e o site fica nela (${largura} px)`, { timeout: 90000 }, () => visita(async p => {
  await abreIntro(p);
  p.setDefaultTimeout(30000);   // sem placa gráfica (no CI), desenhar a cena prende a página vários segundos
  await p.evaluate(() => hxIntro.agora.ver(8));
  for (const l of ['de', 'en']) {
    await p.selectOption('#introLingua', l);
    const mal = await p.evaluate(l => {
      const tx = s => document.querySelector(s).textContent, q = [...document.querySelectorAll('.intro-marca svg, .intro-marca span, .intro-acoes > *')].map(e => e.getBoundingClientRect()).filter(r => r.width);
      const sobre = q.some((r, i) => q.some((o, k) => k > i && r.left < o.right - 1 && o.left < r.right - 1) || r.right > innerWidth || r.left < 0);
      return { lang: document.documentElement.lang !== l, saltar: tx('#introSaltar') !== translations[l].introSaltar, titulo: tx('.intro-titulo') !== t(INTRO_FASES[2].nome), fases: [...document.querySelectorAll('.intro-nome')].some((n, i) => n.textContent !== t(INTRO_FASES[i].nome)), sobre };
    }, l);
    assert.deepEqual(mal, { lang: false, saltar: false, titulo: false, fases: false, sobre: false }, l);
  }
  await p.click('#introSaltar');
  await p.locator('#introCasa').waitFor({ state: 'hidden' });
  assert.deepEqual(await p.evaluate(() => [currentLang, localStorage.getItem('hive_lang')]), ['en', 'en']);
}, { largura, pessoa: true }));

test('10. na intro 3D, cada atividade acende-se à sua vez, com a etiqueta na casa', { timeout: 60000 }, () => visita(async p => {
  await abreIntro(p);
  const mal = await p.evaluate(() => {
    const { ini, ver, total } = hxIntro.agora, r = [], e = document.querySelector('.intro-etiqueta');
    INTRO_FASES.slice(0, -1).forEach((f, i) => Object.entries(f.prof).forEach(([k, ponto]) => {
      ver(ini[i] + f.dur * ponto[3] + 0.3);
      const nome = (t('sectors') || {})[k] || t('sectorOptions')[k], acesos = [...document.querySelectorAll('.intro-prof.na-vez')].map(b => b.textContent);
      const q = e.getBoundingClientRect();
      if (acesos.join() !== nome || e.textContent !== nome || q.left < 0 || q.right > innerWidth || q.top < 0) r.push(k);
    }));
    ver(total);
    if (!e.hidden || document.querySelector('.na-vez')) r.push('no fim não há etiqueta');
    return r;
  });
  assert.deepEqual(mal, []);
}, { largura: 390 }));
test('10b. na intro 3D, no computador, um traço liga a atividade da lista ao sítio da casa', { timeout: 60000 }, () => visita(async p => {
  await abreIntro(p);
  const mal = await p.evaluate(() => {
    const { ini, ver, total } = hxIntro.agora, r = [], R = s => document.querySelector(s).getBoundingClientRect(), e = R('#introCasa').width / introCasa.clientWidth;
    INTRO_FASES.slice(0, -1).forEach((f, i) => Object.entries(f.prof).forEach(([k, ponto]) => {
      ver(ini[i] + f.dur * ponto[3] + 0.3);
      document.getAnimations().forEach(x => x.finish());   // a lista desliza uns pixéis ao entrar
      const b = R('.intro-prof.na-vez'), lista = R('.intro-painel'), barra = R('.intro-barra'), d = document.querySelector('.intro-linhas path').getAttribute('d').match(/-?[\d.]+/g).map(x => x * e), q = R('.intro-linhas g circle:last-child');
      const sai = Math.abs(d[0] - b.right) < 3 && Math.abs(d[1] - b.bottom) < 3, chega = Math.abs(d[3] - q.left - q.width / 2) < 2 && Math.abs(d[4] - q.top - q.height / 2) < 2;
      if (!sai || !chega || d[3] < lista.right + 16 || d[3] > innerWidth || d[4] < 0 || d[4] > barra.top || lista.bottom > barra.top + 1) r.push(k + ' ' + d.map(Math.round));
      if (!document.querySelector('.intro-etiqueta').hidden) r.push(k + ': o nome aparece duas vezes');
    }));
    if (parseFloat(getComputedStyle(document.querySelector('.intro-prof')).fontSize) < 28) r.push('letra pequena');   // pedido do dono
    ver(total);
    if (getComputedStyle(document.querySelector('.intro-linhas')).display !== 'none') r.push('no fim não há traço');
    return r;
  });
  assert.deepEqual(mal, []);
}, { largura: 1440 }));
for (const largura of [1100, 1440, 1920]) test(`11. na intro 3D, os nomes das fases são grandes e cabem (${largura} px)`, { timeout: 60000 }, () => visita(async p => {
  await abreIntro(p);
  const nomes = await p.evaluate(() => [...document.querySelectorAll('.intro-nome')].map(n => {
    const q = n.getBoundingClientRect();
    return { nome: n.textContent, letra: parseFloat(getComputedStyle(n).fontSize), cabe: q.left >= 0 && q.right <= innerWidth && q.bottom <= innerHeight && n.scrollWidth <= n.clientWidth + 1 };
  }));
  assert.equal(nomes.length, 8);
  assert.deepEqual(nomes.filter(n => n.letra < 32 || !n.cabe), []);
}, { largura }));
for (const largura of [390, 1440]) test(`9. na intro 3D, clicar num profissional abre a pesquisa dele (${largura} px)`, { timeout: 60000 }, () => visita(async p => {
  const pedidos = [];
  p.on('request', r => { const u = new URL(r.url()); if (u.pathname.endsWith('/companies/pesquisa')) pedidos.push(u.searchParams.get('areas')); });
  await abreIntro(p);
  await p.locator('#introCasa').getByRole('button', { name: 'Instalações', exact: true }).click();
  await p.locator('.intro-prof', { hasText: 'Eletricistas' }).click({ timeout: 30000 });
  await p.locator('#introCasa').waitFor({ state: 'hidden' });
  assert.deepEqual(await p.evaluate(() => [...activeSectors]), ['eletricistas']);
  await ate(async () => pedidos.includes('eletricistas'), 'a pesquisa dessa atividade chegar ao servidor');
  // no computador a lista segue o mapa, que nos testes não existe (sem internet)
  if (largura === 390) {
    await p.getByText('Eletricidade Alfa, Lda').filter({ visible: true }).first().waitFor();
    assert.equal(await p.getByText('Pinturas do Porto, Lda').filter({ visible: true }).count(), 0);
  }
  await p.waitForFunction(() => !document.querySelector('#introCasa canvas'));   // a cena sai da memória
}, { largura, onde: { label: 'Lisboa', lat: 38.72, lng: -9.14, fonte: 'local' } }));
