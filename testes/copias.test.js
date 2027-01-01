// Listas que existem em dois sítios e têm de mudar juntas (ver CLAUDE.md), e as 5 línguas.
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('fs'), path = require('path'), vm = require('vm');
const { HIVE, FRONT, BACK } = require('./ambiente');
const html = fs.readFileSync(path.join(FRONT, 'index.html'), 'utf8');
const app = fs.readFileSync(path.join(FRONT, html.match(/app\.v\d+\.js/)[0]), 'utf8');
const app_js = fs.readFileSync(path.join(BACK, 'src', 'app.js'), 'utf8');
// Uma declaração de topo, da primeira linha até à linha que a fecha
function pedaco(texto, inicio, fim) {
  const i = texto.indexOf('\n' + inicio), j = texto.indexOf(fim, i);
  assert.ok(i >= 0 && j > i, 'não encontrei ' + inicio);
  return texto.slice(i, j + fim.length);
}
const corre = (codigo, devolve) => vm.runInNewContext(codigo + '\n;(' + devolve + ')');
const NOMES = ['Construções Águia & Filhos, Lda.', 'Straße Øst Œuvre', '  --  ', 'JOSÉ DA SILVA UNIPESSOAL LDA', 'A'.repeat(120), null];

test('áreas e atividades iguais no site, na API e no IMPIC', () => {
  const site = corre(pedaco(app, 'const SECTOR_HIERARCHY = {', '\n};'), 'SECTOR_HIERARCHY');
  const { AREAS } = require(path.join(BACK, 'src', 'areas.js'));
  const impic = JSON.parse(fs.readFileSync(path.join(HIVE, 'scripts', 'impic', 'hierarquia.json'), 'utf8'));
  const chaves = (o, f) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, f(v).sort()]));
  const doSite = chaves(site, a => Object.values(a.categories).flatMap(c => Object.keys(c.subcategories)));
  assert.deepEqual(doSite, chaves(AREAS, a => [...a]));
  assert.deepEqual(chaves(impic, a => Object.keys(a.subs)), doSite);
});

test('endereço da ficha igual no site e na API', () => {
  const site = corre(pedaco(app, 'function _companySlug(', '\n}'), '_companySlug');
  const api = corre(pedaco(app_js, 'const hivexSlugify =', "|| 'empresa';"), 'hivexSlugify');
  for (const n of NOMES) assert.equal(site(n), api(n));
});

test('os textos existem nas 5 línguas', () => {
  const t = corre(pedaco(app, 'const translations = {', '\n};'), 'translations');
  const extra = corre(pedaco(app, '  const extra = {', '\n  };'), 'extra');   // o segundo bloco completa o primeiro
  for (const l of Object.keys(t)) Object.assign(t[l], extra[l]);
  const pt = Object.keys(t.pt);
  assert.deepEqual(Object.keys(t).sort(), ['de', 'en', 'es', 'fr', 'pt']);
  for (const l of ['en', 'fr', 'es', 'de']) {
    assert.deepEqual(pt.filter(k => !(k in t[l])), [], 'faltam em ' + l);
  }
});

test('os ficheiros com número de versão são os mesmos em todo o lado', () => {
  const v = [...new Set(html.match(/app\.v\d+/g))];
  assert.equal(v.length, 1);
  for (const x of ['.js', '.css']) assert.ok(fs.existsSync(path.join(FRONT, v[0] + x)));
  assert.equal(fs.readdirSync(FRONT).filter(f => /^app\.v\d+\.(js|css)$/.test(f)).length, 2, 'ficou uma versão antiga na pasta');
});

test('cada área tem o seu retrato', () => {
  const v = app.match(/const AREAS_IMG = (\d+)/)[1], site = corre(pedaco(app, 'const SECTOR_HIERARCHY = {', '\n};'), 'SECTOR_HIERARCHY');
  for (const g of Object.keys(site)) assert.ok(fs.existsSync(path.join(FRONT, 'areas', `${g}.v${v}.webp`)), g);
});

test('a intro 3D só usa ficheiros, atividades e textos que existem', () => {
  const fich = [...html.match(/_introPedir=function[^\n]*/)[0].matchAll(/'([\w.-]+\.v\d+\.js)'/g)].map(m => m[1]);
  assert.equal(fich.length, 2);
  for (const f of fich) assert.ok(fs.existsSync(path.join(FRONT, f)), f);
  const fases = corre(pedaco(fs.readFileSync(path.join(FRONT, fich[1]), 'utf8'), 'const INTRO_FASES = [', '\n];'), 'INTRO_FASES');
  const site = corre(pedaco(app, 'const SECTOR_HIERARCHY = {', '\n};'), 'SECTOR_HIERARCHY');
  const subs = Object.values(site).flatMap(a => Object.values(a.categories).flatMap(c => Object.keys(c.subcategories)));
  const pt = corre(pedaco(app, 'const translations = {', '\n};'), 'translations').pt;
  for (const f of fases) {
    assert.ok(pt[f.nome], f.nome);
    assert.deepEqual(Object.keys(f.prof).filter(k => !subs.includes(k)), [], f.nome);
  }
});

test('o banner segue os tempos e as atividades da intro 3D', () => {
  const le = (nome, abre) => corre(pedaco('\n' + fs.readFileSync(path.join(FRONT, html.match(new RegExp(nome + '\\.v\\d+\\.js'))[0]), 'utf8'), 'const ' + abre + ' = [', '\n];'), abre);
  const intro = le('intro-casa', 'INTRO_FASES').map(f => [f.nome, f.dur, Object.entries(f.prof).map(([k, p]) => [k, p[3]])]);
  assert.equal(JSON.stringify(le('banner-casa', 'BANNER_FASES')), JSON.stringify(intro.map((f, i) => i === intro.length - 1 ? [f[0], f[1], []] : f)));
  // os vídeos (banner-casa.vN.js) e as imagens paradas (CSS) de cada tema existem e são da mesma versão
  const js = fs.readFileSync(path.join(FRONT, html.match(/banner-casa\.v\d+\.js/)[0]), 'utf8'), css = fs.readFileSync(path.join(FRONT, html.match(/app\.v\d+\.css/)[0]), 'utf8');
  const de = (txt, ext) => [...txt.matchAll(new RegExp('/(intro-banner[\\w-]*\\.v\\d+)\\.' + ext, 'g'))].map(m => m[1]).sort();
  assert.equal(de(js, 'mp4').length, 2);
  assert.deepEqual(de(css, 'webp'), de(js, 'mp4'));
  for (const f of de(js, 'mp4')) for (const ext of ['mp4', 'webp']) assert.ok(fs.existsSync(path.join(FRONT, f + '.' + ext)), f + '.' + ext);
});
