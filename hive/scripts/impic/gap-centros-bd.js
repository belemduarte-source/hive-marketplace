// Centro de cada concelho = mediana das fichas PT aprovadas com esse nome de cidade, numa só query agregada (sem logo),
// em vez de ler a tabela inteira como fazia gap-centros.js. Com menos de 5 fichas fica o centro do GeoAPI.
// Guarda a agregação em centros-bd.json e reutiliza-a: o "antes" e o "depois" medem-se com os mesmos centros.
const dados = require('./dados');   // ficheiros de dados fora do repositório (IMPIC_DADOS)
const fs = require('fs');
const path = require('path');
const { norm } = require('./geo-pt');
const D = f => dados(f);
const km = (a, b, c, d) => { const r = x => x * Math.PI / 180, R = 6371; const h = Math.sin(r(c - a) / 2) ** 2 + Math.cos(r(a)) * Math.cos(r(c)) * Math.sin(r(d - b) / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(h)); };
(async () => {
  let C;
  if (fs.existsSync(D('centros-bd.json'))) C = JSON.parse(fs.readFileSync(D('centros-bd.json'), 'utf8'));
  else {
    const { q } = require('./db');
    const t = Date.now();
    C = await q(`SELECT city, count(*)::int n, percentile_disc(0.5) WITHIN GROUP (ORDER BY lat::float8) la, percentile_disc(0.5) WITHIN GROUP (ORDER BY lng::float8) lo
      FROM companies WHERE country = 'pt' AND status = 'approved' AND lat IS NOT NULL AND lng IS NOT NULL AND coalesce(city, '') <> '' GROUP BY city`);
    fs.writeFileSync(D('centros-bd.json'), JSON.stringify(C));
    console.log('query', C.length, 'cidades em', ((Date.now() - t) / 1000).toFixed(1), 's');
  }
  // várias grafias da mesma cidade: junta pelo nome normalizado e fica com a mediana da grafia com mais fichas
  const porNome = new Map();
  for (const c of C) { const k = norm(c.city); const a = porNome.get(k); if (!a) porNome.set(k, { n: c.n, la: c.la, lo: c.lo, max: c.n }); else { a.n += c.n; if (c.n > a.max) Object.assign(a, { la: c.la, lo: c.lo, max: c.n }); } }
  const M = JSON.parse(fs.readFileSync(D('municipios.json'), 'utf8'));
  let troca = 0; const longe = [];
  for (const m of Object.values(M)) {
    if (m.lat0 == null) { m.lat0 = m.lat; m.lng0 = m.lng; }
    const p = porNome.get(norm(m.nome)) || porNome.get(norm(m.nome.replace(/\s*\(.*\)$/, '')));
    m.nFichas = p ? p.n : 0;
    if (p && p.n >= 5) { const d = km(m.lat0, m.lng0, p.la, p.lo); if (d > 8) longe.push(`${m.nome} ${d.toFixed(0)} km`); m.lat = p.la; m.lng = p.lo; troca++; }
    else { m.lat = m.lat0; m.lng = m.lng0; }
  }
  fs.writeFileSync(D('municipios.json'), JSON.stringify(M));
  console.log('centro pela mediana das fichas:', troca, '/', Object.keys(M).length, '| poucas fichas:', Object.values(M).filter(m => m.nFichas < 5).map(m => m.nome).slice(0, 20).join(', '));
  console.log('mudaram mais de 8 km:', longe.join(', '));
})().catch(e => { console.error(e.message.slice(0, 300)); process.exit(1); });
