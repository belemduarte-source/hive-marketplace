// Cidades de uma região com população e coordenadas, do Wikidata (UMA query SPARQL por região), para medir lacunas
// cidade × atividade fora de Portugal como se fez com os concelhos: centro da cidade, raio de 10 km.
// node mundo-cidades.js fr|ca-qc|us-wa|es-cat|es-ara|no   → mundo-cidades-<região>.json
const dados = require('./dados');   // ficheiros de dados fora do repositório (IMPIC_DADOS)
const fs = require('fs');
const path = require('path');
const D = f => dados(f);
// tipo de município no Wikidata (P31/P279*) e, quando é preciso, a região onde está (P131*)
const REG = {
  fr: { tipo: 'Q484170', min: 20000 },                                   // commune de France
  'ca-qc': { tipo: 'Q3327873', dentro: 'Q176', min: 10000 },             // municipalité du Québec
  'us-wa': { tipo: 'Q1093829', dentro: 'Q1223', min: 10000 },            // city of the United States, no estado de Washington
  'es-cat': { tipo: 'Q2074737', dentro: 'Q5705', min: 10000 },           // municipio de España, na Catalunha
  'es-ara': { tipo: 'Q2074737', dentro: 'Q4040', min: 5000 },            // municipio de España, em Aragão
  no: { tipo: 'Q755707', min: 10000 },                                   // kommune da Noruega
};
(async () => {
  const r = process.argv[2], c = REG[r]; if (!c) { console.log('região?', Object.keys(REG).join(' ')); process.exit(1); }
  const sparql = `SELECT ?m ?nome ?pop ?coord WHERE {
    ?m wdt:P31/wdt:P279* wd:${c.tipo} ; wdt:P1082 ?pop ; wdt:P625 ?coord .
    ${c.dentro ? `?m wdt:P131* wd:${c.dentro} .` : ''}
    FILTER(?pop >= ${c.min})
    ?m rdfs:label ?nome . FILTER(LANG(?nome) = "${r.startsWith('es') ? 'es' : r === 'no' ? 'nb' : r === 'us-wa' ? 'en' : 'fr'}")
  }`;
  const u = 'https://query.wikidata.org/sparql?format=json&query=' + encodeURIComponent(sparql);
  const resp = await fetch(u, { headers: { 'User-Agent': 'hivex-lacunas/1.0 (análise de cobertura)', accept: 'application/sparql-results+json' }, signal: AbortSignal.timeout(120000) });
  if (!resp.ok) throw new Error('Wikidata ' + resp.status + ' ' + (await resp.text()).slice(0, 200));
  const j = await resp.json();
  const porId = new Map();
  for (const b of j.results.bindings) {
    const m = b.coord.value.match(/Point\(([-\d.]+) ([-\d.]+)\)/); if (!m) continue;
    const id = b.m.value.split('/').pop(), pop = Math.round(+b.pop.value);
    const o = porId.get(id); if (o && o.pop >= pop) continue;   // várias populações (anos): fica a maior
    porId.set(id, { id, nome: b.nome.value, pop, lat: +m[2], lng: +m[1] });
  }
  const L = [...porId.values()].sort((a, b) => b.pop - a.pop);
  fs.writeFileSync(D(`mundo-cidades-${r}.json`), JSON.stringify(L));
  console.log(`[cidades ${r}] ${L.length} com ≥ ${c.min} hab.: ${L.slice(0, 8).map(x => `${x.nome} ${x.pop}`).join(', ')}`);
})().catch(e => { console.error('[cidades] ERRO', e.message.slice(0, 300)); process.exit(1); });
