// Coerência de mundo-final-<fonte>.json antes de gravar (sem BD): cada ficha tem de bater certo consigo própria.
// node mundo-coerencia.js <fonte> [fonte…]  → lista o que falha; com --limpar tira da mundo-final as fichas que falham (guarda o motivo)
const dados = require('./dados');   // ficheiros de dados fora do repositório (IMPIC_DADOS)
const fs = require('fs');
const path = require('path');
const F = require('./ficha');
const M = require('./mundo-lib');
const { km } = require('./geocode');
const { ehTeste } = require('./mundo-teste');
const { chaveMorada, moradasCheias } = require('./mundo-partilhados');
const D = f => dados(f);
const LIMPAR = process.argv.includes('--limpar'), hoje = new Date().toISOString().slice(0, 10);
// caixas (lat mín, lat máx, lng mín, lng máx) do país ou estado
const CAIXA = { 'lv-bis': [55.6, 58.1, 20.9, 28.3], 'ee-rik': [57.4, 59.8, 21.7, 28.3], 'us-mn': [43.45, 49.4, -97.3, -89.4], 'us-tx': [25.8, 36.6, -106.7, -93.5] };
const REGIAO = { 'lv-bis': 'lv', 'ee-rik': 'ee', 'us-mn': 'us-mn', 'us-tx': 'us-tx' };
const n1 = s => F.N(s || '').toLowerCase().replace(/\bst\b/g, 'saint');
for (const fonte of process.argv.slice(2).filter(a => !a.startsWith('--'))) {
  const L = JSON.parse(fs.readFileSync(D(`mundo-final-${fonte}.json`), 'utf8')), C = JSON.parse(fs.readFileSync(D(`mundo-cand-${fonte}.json`), 'utf8'));
  const cid = new Map(JSON.parse(fs.readFileSync(D(`mundo-cidades-${REGIAO[fonte]}.json`), 'utf8')).map(c => [n1(c.nome), c])), cheias = moradasCheias(C), cand = new Map(C.map(c => [c.id, c]));
  const b = CAIXA[fonte], vistos = new Set(), mal = [];
  for (const r of L) {
    const p = [], c = cand.get(r.idRegisto), cc = cid.get(n1(r.city));
    if (!c) p.push('não está nas candidatas de hoje');
    if (vistos.has(r.idRegisto)) p.push('registo repetido'); vistos.add(r.idRegisto);
    if (ehTeste({ id: r.idRegisto, pais: r.pais, tel: r.phone, email: r.email, nome: r.name })) p.push('ficha de teste');
    if (!(r.lat >= b[0] && r.lat <= b[1] && r.lng >= b[2] && r.lng <= b[3])) p.push('pino fora da região');
    if (cc && km(cc.lat, cc.lng, r.lat, r.lng) > 25) p.push(`pino a ${km(cc.lat, cc.lng, r.lat, r.lng).toFixed(0)} km de ${r.city}`);
    if (!r.description.includes(r.city)) p.push('a descrição não tem a cidade');
    if (!M.telNacional(r.pais, r.phone)) p.push('telefone inválido');
    for (const m of r.description.matchAll(/valid until (\d{4}-\d\d-\d\d)/g)) if (m[1] < hoje) p.push('licença fora de prazo ' + m[1]);
    if (c && cheias.has(chaveMorada(c))) p.push('sede virtual');
    if (!r.sectors.length || !r.sectors.includes(r.sector)) p.push('ofícios incoerentes');
    if (/undefined|null|NaN|\[object/.test(JSON.stringify([r.name, r.address, r.city, r.postal_code, r.description]))) p.push('campo estragado');
    if (p.length) mal.push({ r, p });
  }
  const g = {}; for (const r of L) g[r.geo] = (g[r.geo] || 0) + 1;
  console.log(`[${fonte}] fichas ${L.length} | pinos ${JSON.stringify(g)} | com email ${L.filter(x => x.email).length} | site validado ${L.filter(x => x.website).length} | com problema ${mal.length}`);
  for (const { r, p } of mal) console.log('   ', r.name, '(' + r.city + '):', p.join('; '));
  if (LIMPAR && mal.length) { fs.writeFileSync(D(`mundo-incoerentes-${fonte}.json`), JSON.stringify(mal.map(({ r, p }) => ({ id: r.idRegisto, name: r.name, city: r.city, motivos: p })), null, 1));
    const fora = new Set(mal.map(x => x.r)); fs.writeFileSync(D(`mundo-final-${fonte}.json`), JSON.stringify(L.filter(r => !fora.has(r)), null, 1)); console.log(`    tiradas ${mal.length} → ficam ${L.length - mal.length}`); }
}
