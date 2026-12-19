// Piloto fora de Portugal: grava mundo-final-<fonte>.json, revisto à mão. Por omissão SÓ ENSAIO; grava com --gravar.
// Só INSERT. Antes de gravar, duas leituras leves (sem logo): duplicados na BD em QUALQUER estado (registo, email, telefone
// do país, domínio do site, marca do nome na mesma cidade) e pontos a < 5 m de outra empresa aprovada (caixa que cobre ±0,6 km).
// Nome parecido só bloqueia se não estiver em mundo-revistos.json. Log: mundo-inseridas.jsonl. Lotes de 25, com pausa.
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
const L = JSON.parse(fs.readFileSync(D(`mundo-final-${fonte}.json`), 'utf8'));
const LOG = D('mundo-inseridas.jsonl');
const FEITOS = new Set(fs.existsSync(LOG) ? fs.readFileSync(LOG, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l).idRegisto) : []);
const REVISTOS = new Set(fs.existsSync(D('mundo-revistos.json')) ? JSON.parse(fs.readFileSync(D('mundo-revistos.json'), 'utf8')) : []);
const COLS = ['name', 'sector', 'sectors', 'nif', 'alvara', 'address', 'postal_code', 'city', 'country', 'email', 'phone', 'website', 'tags', 'description', 'lat', 'lng', 'emoji', 'color', 'confidence', 'created_by', 'status', 'is_new', 'verified'];
const dorme = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const fila = L.filter(x => !FEITOS.has(x.idRegisto));
  if (!fila.length) { console.log('nada por gravar'); return; }
  const pais = fila[0].pais, k = M.TEL[pais].n;
  const ids = fila.map(x => x.nif), emails = fila.map(x => x.email).filter(Boolean), tels = fila.map(x => M.telNacional(pais, x.phone)).filter(Boolean);
  // domínio próprio (site ou email); portais, ordens e certificadores são partilhados por muitas empresas e não servem para casar
  const domDe = x => { const d = x.website ? M.dominioDe(x.website) : (x.email && !F.FREEMAIL.has(x.email.split('@')[1]) ? x.email.split('@')[1] : ''); return d && !M.ehPortal(d) ? d : ''; };
  const doms = fila.map(domDe).filter(Boolean).map(d => '%' + d + '%');
  const marcas = [...new Set(fila.map(x => M.marca(x.name)).filter(Boolean))].map(m => '%' + m.toLowerCase() + '%');
  const hits = await q(`SELECT id::int id, name, status, city, lower(country) country, nif, lower(btrim(email)) e, right(regexp_replace(coalesce(phone,''),'[^0-9]','','g'), ${k}) t,
      lower(coalesce(website,'')) w, translate(lower(name), 'áàâãäéèêëíìîïóòôõöúùûüçñ', 'aaaaaeeeeiiiiooooouuuucn') n
    FROM companies
    WHERE nif = ANY($1) OR lower(btrim(email)) = ANY($2) OR (lower(country) = $6 AND right(regexp_replace(coalesce(phone,''),'[^0-9]','','g'), ${k}) = ANY($3))
       OR lower(coalesce(website,'')) LIKE ANY($4) OR (lower(country) = $6 AND translate(lower(name), 'áàâãäéèêëíìîïóòôõöúùûüçñ', 'aaaaaeeeeiiiiooooouuuucn') LIKE ANY($5))`,
    [ids, emails, tels, doms, marcas, pais]);
  const caixas = fila.map(x => `(lat BETWEEN ${x.lat - 0.0065} AND ${x.lat + 0.0065} AND lng BETWEEN ${x.lng - 0.0085} AND ${x.lng + 0.0085})`).join(' OR ');
  const viz = await q(`SELECT lat::float8 lat, lng::float8 lng FROM companies WHERE status = 'approved' AND lat IS NOT NULL AND (${caixas})`);
  const ocup = viz.map(r => [r.lat, r.lng]);
  const ocupado = (a, b) => ocup.some(([u, v]) => km(a, b, u, v) * 1000 < 5);
  const toks = s => new Set(F.N(s).toLowerCase().split(' ').filter(t => t.length >= 3 && !/^(sarl|sas|sasu|eurl|llc|inc|ltd|corp|lda|ltee|limitee|construction|services?|renovation|batiment)$/.test(t)));
  const jac = (a, b) => { const A = toks(a), B = toks(b); const i = [...A].filter(t => B.has(t)).length; return i / Math.max(1, new Set([...A, ...B]).size); };
  const ok = [], duros = [], nomes = [], semPonto = [];
  for (const x of fila) {
    const d = domDe(x);
    const t = M.telNacional(pais, x.phone);
    const h = hits.filter(r => r.nif === x.nif || (x.email && r.e === x.email) || (t && r.country === pais && r.t === t) || (d && r.w.includes(d)));
    if (h.length) { duros.push(`${x.name} ← ${h.map(r => `${r.id} ${r.name} [${r.status}, ${r.city}]`).join(' ; ').slice(0, 170)}`); continue; }
    const m = M.marca(x.name), pat = m ? new RegExp('(^|[^a-z])' + m.toLowerCase() + '($|[^a-z])') : null;
    const hn = pat ? hits.filter(r => r.country === pais && pat.test(r.n) && jac(r.n, x.name) >= 0.5) : [];
    if (hn.length && !REVISTOS.has(x.idRegisto)) { nomes.push(`${x.idRegisto} ${x.name} ← ${hn.slice(0, 3).map(r => `${r.id} ${r.name} [${r.status}, ${r.city}]`).join(' ; ').slice(0, 190)}`); continue; }
    if (ocupado(x.lat, x.lng)) { semPonto.push(x.name); continue; }
    ocup.push([x.lat, x.lng]); ok.push(x);
  }
  console.log(`[${fonte}] fila ${fila.length} | a gravar ${ok.length} | duplicados ${duros.length} | nome a rever ${nomes.length} | sem ponto livre ${semPonto.length} | leituras 2 (${hits.length} + ${viz.length} linhas)`);
  for (const s of duros) console.log('  DUPLICADO:', s);
  for (const s of nomes) console.log('  NOME?:', s);
  if (semPonto.length) console.log('  SEM PONTO:', semPonto.join(' | '));
  if (!GRAVAR) { console.log('(ensaio: nada gravado)'); return; }
  let n = 0; const novos = [];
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
    console.log(`[${fonte}] ${Math.min(i + 25, ok.length)}/${ok.length}`);
    await dorme(1000);
  }
  console.log(`[${fonte}] GRAVADAS ${n}: ids ${Math.min(...novos)}–${Math.max(...novos)}`);
})().catch(e => { console.error('[mundo] ERRO', /402|quota/i.test(e.message) ? 'Neon 402 (quota): PARADO' : '', e.message.slice(0, 400)); process.exit(1); });
