// Fora de Portugal: grava mundo-final-<fonte>.json. Por omissão SÓ ENSAIO; grava com --gravar.
// Só INSERT. A fila vai em blocos de BLOCO (200) e cada bloco faz duas leituras leves (sem logo): duplicados na BD em QUALQUER
// estado (registo, email, telefone do país, domínio do site, marca do nome no mesmo país) e pontos a < 5 m de outra empresa
// aprovada (caixa que cobre ±0,6 km). Dentro da própria corrida também: o mesmo registo/email/telefone/domínio ou a mesma marca
// numa ficha já aceite fica de fora, e os pinos aceites contam para os blocos seguintes.
// Nome parecido só bloqueia se não estiver em mundo-revistos.json. Log: mundo-inseridas.jsonl. Lotes de 25, com pausa.
// Pára no primeiro erro da BD (402 da quota incluído). Listas completas em mundo-gravar-<fonte>.json.
const dados = require('./dados');   // ficheiros de dados fora do repositório (IMPIC_DADOS)
const fs = require('fs');
const path = require('path');
const { q } = require('./db');
const F = require('./ficha');
const M = require('./mundo-lib');
const { km } = require('./geocode');
const D = f => dados(f);
const GRAVAR = process.argv.includes('--gravar');
const fonte = process.argv[2];
const BLOCO = +(process.env.BLOCO || 200);
const L = JSON.parse(fs.readFileSync(D(`mundo-final-${fonte}.json`), 'utf8'));
const LOG = D('mundo-inseridas.jsonl');
const FEITOS = new Set(fs.existsSync(LOG) ? fs.readFileSync(LOG, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l).idRegisto) : []);
const REVISTOS = new Set(fs.existsSync(D('mundo-revistos.json')) ? JSON.parse(fs.readFileSync(D('mundo-revistos.json'), 'utf8')) : []);
const COLS = ['name', 'sector', 'sectors', 'nif', 'alvara', 'address', 'postal_code', 'city', 'country', 'email', 'phone', 'website', 'tags', 'description', 'lat', 'lng', 'emoji', 'color', 'confidence', 'created_by', 'status', 'is_new', 'verified'];
const dorme = ms => new Promise(r => setTimeout(r, ms));
// ordinais que a capitalização estragou: "8Th Ave" → "8th Ave" (EUA), "2E Rue" / "1Re Avenue" → "2e Rue" / "1re Avenue" (Québec, França)
const ordinais = (s, pais) => String(s || '').replace(pais === 'us' ? /(\d)(St|Nd|Rd|Th)\b/g : /(\d)(Er|Re|E|Eme|Ème)\b/g, (m, d, x) => /^(us|ca|fr)$/.test(pais) ? d + x.toLowerCase() : m);
// "Mcallen", "Mcminnville" → "McAllen", "McMinnville" (EUA e Canadá)
const ruaUs = (s, pais) => pais !== 'us' ? s : String(s || '').replace(/\b(Ne|Nw|Se|Sw)\b/g, m => m.toUpperCase()).replace(/\b(DR|RD|LN|CT|ST|AVE|BLVD|PKWY|PL|CIR|TRL|HWY|TER)\b/g, m => m[0] + m.slice(1).toLowerCase());
const mc = (s, pais) => /^(us|ca)$/.test(pais) ? String(s || '').replace(/\bMc([a-z])/g, (m, l) => 'Mc' + l.toUpperCase()) : s;
// domínio próprio (site ou email). Não servem para casar nem contam como próprios: portais, ordens e certificadores, operadoras de
// correio (orange.fr, videotron.ca) e domínios de rede (o mesmo domínio em 3 ou mais empresas do registo, ex. a franquia avenir-renovations.fr)
const REDE = (() => { const n = new Map();
  for (const c of JSON.parse(fs.readFileSync(D(`mundo-cand-${fonte}.json`), 'utf8')))
    for (const d of new Set([c.site && M.dominioDe(c.site), c.email && c.email.split('@')[1]].filter(Boolean).map(s => s.toLowerCase()))) { if (!n.has(d)) n.set(d, new Set()); n.get(d).add(c.id); }
  return new Set([...n].filter(([, s]) => s.size >= 3).map(([d]) => d)); })();
const proprio = d => !!d && !M.correioGeral(d) && !M.ehPortal(d) && !REDE.has(d);
const domDe = x => { const d = x.website ? M.dominioDe(x.website) : (x.email ? x.email.split('@')[1].toLowerCase() : ''); return proprio(d) ? d : ''; };
(async () => {
  for (const x of L) { x.name = mc(ordinais(x.name, x.pais), x.pais); x.address = ruaUs(mc(ordinais(x.address, x.pais), x.pais), x.pais); x.city = mc(x.city, x.pais);
    x.confidence = (x.website || proprio(x.email ? x.email.split('@')[1].toLowerCase() : '')) ? 3 : 2; }   // 3 = site validado ou email de domínio próprio
  const { ehTeste } = require('./mundo-teste');   // fichas de teste que o dono não quis no site: nunca se gravam
  const teste = L.filter(x => ehTeste({ id: x.idRegisto, pais: x.pais, tel: x.phone, email: x.email, nome: x.name }));
  if (teste.length) console.log(`[${fonte}] fichas de teste fora da fila: ${teste.length}`);
  const fila = L.filter(x => !FEITOS.has(x.idRegisto) && !teste.includes(x));
  if (!fila.length) { console.log('nada por gravar'); return; }
  const pais = fila[0].pais, k = M.TEL[pais].k || M.TEL[pais].n;   // algarismos do fim do telefone com que se casa na BD
  // nome parecido só pesa perto (≤ 30 km, ou a mesma cidade se a ficha da BD não tiver pino): "Empire Concrete" em Washington não é
  // a "Empire Construction" do Connecticut; os duplicados verdadeiros apanham-se pelo registo, email, telefone ou domínio, em qualquer sítio
  const perto = (r, x) => (r.lat != null && r.lng != null) ? km(r.lat, r.lng, x.lat, x.lng) <= 30 : (!!r.city && F.N(r.city) === F.N(x.city));
  const toks = s => new Set(F.N(s).toLowerCase().split(' ').filter(t => t.length >= 3 && !/^(sarl|sas|sasu|eurl|llc|inc|ltd|corp|lda|ltee|limitee|sia|construction|services?|renovation|batiment)$/.test(t)));
  const jac = (a, b) => { const A = toks(a), B = toks(b); const i = [...A].filter(t => B.has(t)).length; return i / Math.max(1, new Set([...A, ...B]).size); };
  const chaves = x => { const t = M.telNacional(pais, x.phone), d = domDe(x), e = (x.email || '').trim().toLowerCase();
    return ['nif:' + x.nif, e && 'e:' + e, t && 't:' + t, d && 'd:' + d].filter(Boolean); };
  const vistos = new Map(), aceites = [], ocupRun = [];   // o que esta corrida já aceitou
  const duros = [], nomes = [], semPonto = []; let leituras = 0, linhas = 0, n = 0; const novos = [];
  for (let b = 0; b < fila.length; b += BLOCO) {
    const parte = fila.slice(b, b + BLOCO);
    const ids = parte.map(x => x.nif), emails = parte.map(x => (x.email || '').trim().toLowerCase()).filter(Boolean), tels = parte.map(x => M.telChave(pais, x.phone)).filter(Boolean);
    const doms = parte.map(domDe).filter(Boolean).map(d => '%' + d + '%');
    const marcas = [...new Set(parte.map(x => M.marca(x.name)).filter(Boolean))].map(m => '%' + m.toLowerCase() + '%');
    const hits = await q(`SELECT id::int id, name, status, city, lower(country) country, nif, lat::float8 lat, lng::float8 lng, lower(btrim(email)) e, right(regexp_replace(coalesce(phone,''),'[^0-9]','','g'), ${k}) t,
        lower(coalesce(website,'')) w, translate(lower(name), 'áàâãäéèêëíìîïóòôõöúùûüçñāēīūšžčļņģķ', 'aaaaaeeeeiiiiooooouuuucnaeiuszclngk') n
      FROM companies
      WHERE nif = ANY($1) OR lower(btrim(email)) = ANY($2) OR (lower(country) = $6 AND right(regexp_replace(coalesce(phone,''),'[^0-9]','','g'), ${k}) = ANY($3))
         OR lower(coalesce(website,'')) LIKE ANY($4) OR (lower(country) = $6 AND translate(lower(name), 'áàâãäéèêëíìîïóòôõöúùûüçñāēīūšžčļņģķ', 'aaaaaeeeeiiiiooooouuuucnaeiuszclngk') LIKE ANY($5))`,
      [ids, emails, tels, doms, marcas, pais]);
    const caixas = parte.map(x => `(lat BETWEEN ${x.lat - 0.0065} AND ${x.lat + 0.0065} AND lng BETWEEN ${x.lng - 0.0085} AND ${x.lng + 0.0085})`).join(' OR ');
    const viz = await q(`SELECT lat::float8 lat, lng::float8 lng FROM companies WHERE status = 'approved' AND lat IS NOT NULL AND (${caixas})`);
    leituras += 2; linhas += hits.length + viz.length;
    const ocup = viz.map(r => [r.lat, r.lng]);
    const ocupado = (a, c) => ocup.some(([u, v]) => km(a, c, u, v) * 1000 < 5) || ocupRun.some(([u, v]) => Math.abs(u - a) < 0.001 && km(a, c, u, v) * 1000 < 5);
    const ok = [];
    for (const x of parte) {
      const d = domDe(x), t = M.telChave(pais, x.phone), e = (x.email || '').trim().toLowerCase();
      const h = hits.filter(r => r.nif === x.nif || (e && r.e === e) || (t && r.country === pais && r.t === t) || (d && r.w.includes(d)));
      if (h.length) { duros.push(`${x.name} ← ${h.map(r => `${r.id} ${r.name} [${r.status}, ${r.city}]`).join(' ; ').slice(0, 170)}`); continue; }
      const ja = chaves(x).map(c => vistos.get(c)).find(Boolean);
      if (ja) { duros.push(`${x.name} ← ${ja} (desta corrida)`); continue; }
      const m = M.marca(x.name), pat = m ? new RegExp('(^|[^a-z])' + m.toLowerCase() + '($|[^a-z])') : null;
      if (pat && !REVISTOS.has(x.idRegisto)) {
        const hn = hits.filter(r => r.country === pais && pat.test(r.n) && jac(r.n, x.name) >= 0.5 && perto(r, x));
        const hr = aceites.filter(o => o.m === m && jac(o.name, x.name) >= 0.5 && km(o.lat, o.lng, x.lat, x.lng) <= 30);
        if (hn.length || hr.length) { nomes.push(`${x.idRegisto} ${x.name} ← ${[...hn.slice(0, 3).map(r => `${r.id} ${r.name} [${r.status}, ${r.city}]`), ...hr.slice(0, 2).map(o => `${o.name} (desta corrida)`)].join(' ; ').slice(0, 190)}`); continue; }
      }
      if (ocupado(x.lat, x.lng)) { semPonto.push(x.name); continue; }
      ocup.push([x.lat, x.lng]); ocupRun.push([x.lat, x.lng]);
      for (const c of chaves(x)) vistos.set(c, x.name);
      if (m) aceites.push({ m, name: x.name, lat: x.lat, lng: x.lng });
      ok.push(x);
    }
    if (GRAVAR) {
      for (let i = 0; i < ok.length; i += 25) {
        const lote = ok.slice(i, i + 25), vals = [], ph = [];
        for (const f of lote) {
          const v = [f.name, f.sector, f.sectors, f.nif, '', f.address, f.postal_code, f.city, f.country, f.email || '', f.phone || '', f.website || '', f.tags, f.description, f.lat, f.lng,
            F.EMOJI[f.sector] || '🏗️', F.COR(f.sector), f.confidence, 7, 'approved', true, false];
          ph.push('(' + v.map((_, j) => '$' + (vals.length + j + 1)).join(',') + ')'); vals.push(...v);
        }
        const r = await q(`INSERT INTO companies (${COLS.join(',')}) VALUES ${ph.join(',')} ON CONFLICT (nif) WHERE nif IS NOT NULL AND nif <> '' DO NOTHING RETURNING id, nif`, vals);
        const idDe = new Map(r.map(o => [o.nif, +o.id]));
        for (const f of lote) {
          const id = idDe.get(f.nif); if (!id) { console.log('  não entrou:', f.name); continue; }
          novos.push(id); n++;
          fs.appendFileSync(LOG, JSON.stringify({ t: new Date().toISOString(), id, fonte: f.fonte, idRegisto: f.idRegisto, name: f.name, sector: f.sector, sectors: f.sectors, city: f.city, country: f.country,
            lat: f.lat, lng: f.lng, geo: f.geo, website: f.website, confidence: f.confidence, fecha: f.fecha }) + '\n');
        }
        await dorme(1000);
      }
    } else n += ok.length;
    console.log(`[${fonte}] bloco ${Math.min(b + BLOCO, fila.length)}/${fila.length} | ${GRAVAR ? 'gravadas' : 'a gravar'} ${n} | duplicados ${duros.length} | nome a rever ${nomes.length} | sem ponto livre ${semPonto.length}`);
    await dorme(1000);
  }
  fs.writeFileSync(D(`mundo-gravar-${fonte}.json`), JSON.stringify({ t: new Date().toISOString(), gravar: GRAVAR, fila: fila.length, n, novos, duros, nomes, semPonto }, null, 1));
  console.log(`[${fonte}] fila ${fila.length} | ${GRAVAR ? 'GRAVADAS' : 'a gravar'} ${n} | duplicados ${duros.length} | nome a rever ${nomes.length} | sem ponto livre ${semPonto.length} | leituras ${leituras} (${linhas} linhas)`);
  for (const s of duros.slice(0, 25)) console.log('  DUPLICADO:', s);
  for (const s of nomes.slice(0, 25)) console.log('  NOME?:', s);
  if (duros.length > 25 || nomes.length > 25) console.log(`  (listas completas em mundo-gravar-${fonte}.json)`);
  if (semPonto.length) console.log('  SEM PONTO:', semPonto.slice(0, 30).join(' | '));
  if (GRAVAR && novos.length) console.log(`[${fonte}] GRAVADAS ${n}: ids ${Math.min(...novos)}–${Math.max(...novos)}`);
  if (!GRAVAR) console.log('(ensaio: nada gravado)');
})().catch(e => { console.error('[mundo] ERRO', /402|quota/i.test(e.message) ? 'Neon 402 (quota): PARADO' : '', e.message.slice(0, 400)); process.exit(1); });
