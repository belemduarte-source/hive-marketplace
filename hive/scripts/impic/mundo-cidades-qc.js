// Québec: municípios com ≥ 10 000 hab. do Répertoire des municipalités (Données Québec) e o centro de cada um pelo Photon
// (o Wikidata não tem um tipo único para os municípios do Québec). Escreve mundo-cidades-ca-qc.json.
const dados = require('./dados');   // ficheiros de dados fora do repositório (IMPIC_DADOS)
const fs = require('fs');
const path = require('path');
const D = f => dados(f);
const dorme = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const j = await (await fetch('https://www.donneesquebec.ca/recherche/api/3/action/datastore_search?resource_id=19385b4e-5503-4330-9e59-f998f5918363&limit=2000', { headers: { 'User-Agent': 'hivex-lacunas/1.0' } })).json();
  const M = j.result.records.filter(r => +r.mpopul >= 10000).sort((a, b) => b.mpopul - a.mpopul);
  const out = [];
  for (const r of M) {
    const u = 'https://photon.komoot.io/api/?limit=3&osm_tag=place&q=' + encodeURIComponent(`${r.munnom}, Québec, Canada`);
    try {
      const f = (await (await fetch(u, { headers: { 'User-Agent': 'hivex-lacunas/1.0' }, signal: AbortSignal.timeout(20000) })).json()).features || [];
      const b = f.find(x => x.properties.countrycode === 'CA' && /Qu[ée]bec/i.test(x.properties.state || ''));
      if (b) out.push({ id: r.mcode, nome: r.munnom, pop: +r.mpopul, lat: b.geometry.coordinates[1], lng: b.geometry.coordinates[0], tipo: b.properties.osm_value });
      else console.log('sem centro:', r.munnom);
    } catch (e) { console.log('falhou:', r.munnom, e.message.slice(0, 60)); }
    await dorme(700);
  }
  fs.writeFileSync(D('mundo-cidades-ca-qc.json'), JSON.stringify(out));
  console.log(`[cidades ca-qc] ${out.length}/${M.length} municípios ≥ 10 mil: ${out.slice(0, 6).map(x => x.nome + ' ' + x.pop).join(', ')}`);
})().catch(e => { console.error('ERRO', e.message.slice(0, 200)); process.exit(1); });
