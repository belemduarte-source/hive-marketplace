// Confere as fichas fora de Portugal já gravadas (mundo-inseridas.jsonl), sem logo: estado e campos na BD, canais, pinos a ≥ 5 m
// de qualquer empresa aprovada e, numa amostra, a mesma ficha na API pública do site (https://hivex.pt/api/companies/:id).
// node mundo-verificar.js [fonte] [amostra=8]
const dados = require('./dados');   // ficheiros de dados fora do repositório (IMPIC_DADOS)
const fs = require('fs');
const path = require('path');
const { q } = require('./db');
const { km } = require('./geocode');
const D = f => dados(f);
const [fonte, nA] = process.argv.slice(2);
(async () => {
  if (!fs.existsSync(D('mundo-inseridas.jsonl'))) { console.log('nada gravado ainda (sem mundo-inseridas.jsonl)'); return; }
  const L = fs.readFileSync(D('mundo-inseridas.jsonl'), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)).filter(x => !fonte || x.fonte === fonte);
  if (!L.length) { console.log('nada gravado ainda'); return; }
  const ids = L.map(x => x.id);
  const r = await q(`SELECT id::int id, name, status, sector, sectors, nif, city, lower(country) country, (coalesce(email,'')<>'') em, (coalesce(phone,'')<>'') tel,
      (coalesce(website,'')<>'') web, coalesce(alvara,'') alvara, lat::float8 lat, lng::float8 lng, created_by::int cb, tags FROM companies WHERE id = ANY($1) ORDER BY id`, [ids]);
  const m = new Map(r.map(x => [x.id, x]));
  const prob = [];
  for (const x of L) {
    const y = m.get(x.id);
    if (!y) { prob.push(`${x.id} não está na BD`); continue; }
    if (y.status !== 'approved') prob.push(`${x.id} estado ${y.status}`);
    if (y.nif !== x.idRegisto) prob.push(`${x.id} nif ${y.nif} ≠ ${x.idRegisto}`);
    if (y.alvara) prob.push(`${x.id} tem alvara (não devia)`);
    if (y.cb !== 7) prob.push(`${x.id} created_by ${y.cb}`);
    if (1 + (+y.tel) + (+y.em) + (+y.web) < 2) prob.push(`${x.id} menos de 2 canais`);
  }
  // pinos a < 5 m de outra aprovada: em blocos de 300 fichas (uma pergunta com milhares de caixas seria grande demais), com pausa
  let perto = 0;
  for (let i = 0; i < r.length; i += 300) {
    const parte = r.slice(i, i + 300);
    const caixas = parte.map(x => `(lat BETWEEN ${x.lat - 0.0002} AND ${x.lat + 0.0002} AND lng BETWEEN ${x.lng - 0.0003} AND ${x.lng + 0.0003})`).join(' OR ');
    const viz = await q(`SELECT id::int id, lat::float8 lat, lng::float8 lng FROM companies WHERE status = 'approved' AND (${caixas})`);
    for (const a of parte) for (const b of viz) if (b.id !== a.id && km(a.lat, a.lng, b.lat, b.lng) * 1000 < 5) { perto++; prob.push(`${a.id} a ${(km(a.lat, a.lng, b.lat, b.lng) * 1000).toFixed(1)} m de ${b.id}`); }
    await new Promise(s => setTimeout(s, 500));
  }
  const pais = {}; for (const y of r) pais[y.country] = (pais[y.country] || 0) + 1;
  console.log(`[verificar${fonte ? ' ' + fonte : ''}] no log ${L.length} | na BD ${r.length} | aprovadas ${r.filter(y => y.status === 'approved').length} | com site ${r.filter(y => y.web).length} | com email ${r.filter(y => y.em).length} | pares < 5 m ${perto} | por país ${JSON.stringify(pais)}`);
  // amostra na API pública
  const amostra = [...r].sort(() => Math.random() - 0.5).slice(0, +(nA || 8));
  let okApi = 0;
  for (const y of amostra) {
    try {
      const resp = await fetch('https://hivex.pt/api/companies/' + y.id, { headers: { 'User-Agent': 'hivex-verificacao/1.0', accept: 'application/json' }, signal: AbortSignal.timeout(30000) });
      const j = await resp.json(); const c = j.company || j;
      const igual = resp.status === 200 && c.id == y.id && c.name === y.name && c.sector === y.sector && c.city === y.city && c.nif === y.nif && c.status === 'approved';
      if (igual) okApi++; else prob.push(`${y.id} na API: HTTP ${resp.status} ${c.name || ''} ${c.sector || ''} ${c.city || ''}`);
      console.log(`  API ${y.id} ${resp.status} | ${c.name} | ${c.sector} | ${c.city} | ${(c.tags || []).join('/')} | ${igual ? 'igual à BD' : 'DIFERE'}`);
    } catch (e) { prob.push(`${y.id} API erro ${e.message.slice(0, 60)}`); }
    await new Promise(s => setTimeout(s, 400));
  }
  console.log(`API: ${okApi}/${amostra.length} iguais à BD | problemas ${prob.length}`);
  for (const p of prob) console.log('  PROBLEMA:', p);
})().catch(e => { console.error('ERRO', e.message.slice(0, 300)); process.exit(1); });
