// Candidatas normalizadas de uma fonte oficial fora de Portugal → mundo-cand-<fonte>.json (sem BD).
// Formato comum: { fonte, pais, regiao, id (vai para nif, com prefixo do país), ids (para procurar no site), nome, forma, morada, cp,
//   cidade, lat, lng, tel, email, site, ativs, primario, prova, provaUrl, servePart }
// node mundo-candidatas.js fr-rge | ca-rbq | us-wa | no-brreg
const dados = require('./dados');   // ficheiros de dados fora do repositório (IMPIC_DADOS)
const fs = require('fs');
const path = require('path');
const M = require('./mundo-lib');
const D = f => dados(f);
const dorme = ms => new Promise(r => setTimeout(r, ms));
const getJ = async (u, t = 60000) => { for (let i = 0; i < 4; i++) { try { const r = await fetch(u, { headers: { 'User-Agent': 'hivex-fontes/1.0', accept: 'application/json' }, signal: AbortSignal.timeout(t) }); if (r.ok) return await r.json(); } catch (_) {} await dorme(4000 * (i + 1)); } throw new Error('falhou ' + u.slice(0, 120)); };
const conta = (a) => { const c = {}; for (const x of a) c[x] = (c[x] || 0) + 1; return Object.entries(c).sort((p, q) => q[1] - p[1]).map(([k]) => k); };

// ── França: RGE (ADEME) ─────────────────────────────────────────────
function frRge() {
  const L = JSON.parse(fs.readFileSync(D('mundo-fr-rge.json'), 'utf8'));
  const ORG = { qualibat: 'Qualibat', qualitenr: "Qualit'EnR", qualifelec: 'Qualifelec', opqibi: 'OPQIBI', cnoa: 'Ordre des architectes', cerqual: 'Cerqual (CertiRénov)',
    certibat: 'Certibat', afnor: 'AFNOR', lne: 'LNE', opqtecc: 'OPQTECC', qualiclimafroid: 'Qualiclimafroid' };
  return L.map(f => {
    const ativs = conta(f.quals.map(q => q.ativ).filter(Boolean));
    // prova: primeiro as qualificações do ofício principal, depois as outras
    const quals = [...new Map(f.quals.filter(q => q.ativ).map(q => [q.org + ' ' + q.code, { ...q, org: ORG[q.org] || q.org }])).values()]
      .sort((a, b) => ativs.indexOf(a.ativ) - ativs.indexOf(b.ativ));
    return { fonte: 'fr-rge', pais: 'fr', regiao: 'fr', id: 'FR' + f.siret.slice(0, 9), ids: [f.siret.slice(0, 9), f.siret], siret: f.siret,
      nome: M.nomeBonito(f.nome), morada: f.adresse || '', cp: f.cp || '', cidade: M.nomeBonito(f.commune || ''), lat: f.lat, lng: f.lng,
      tel: M.telFormatar('fr', f.telephone), email: String(f.email || '').trim().toLowerCase(), site: f.site || '', ativs, primario: ativs[0] || null,
      prova: quals.slice(0, 4).map(q => `${q.org} ${q.code} (${q.dom}, ${q.fim})`).join('; '), provaUrl: (quals[0] || {}).url || '', servePart: f.particulier };
  }).filter(c => c.ativs.length);
}

// ── Québec: licences RBQ (Données Québec, datastore) ───────────────
// subcategorias com sinal de ofício (as "connexas" que quase todas as licenças têm não contam)
const RBQ = { '1.1.1': 'construcao_geral', '1.1.2': 'construcao_geral', '1.2': 'construcao_geral', '1.3': 'construcao_geral', '2.1': 'pocos_agua', '2.2': 'pocos_agua',
  '2.4': 'canalizacao_saneamento', '3.1': 'betao_cimento', '4.1': 'pedreiros', '5.1': 'estruturas_metalicas', '6.1': 'carpinteiros', '10': 'climatizacao_avac',
  '13.2': 'seguranca_alarmes', '13.3': 'seguranca_alarmes', '13.4': 'seguranca_alarmes', '15.1': 'climatizacao_avac', '15.2': 'gas', '15.3': 'climatizacao_avac',
  '15.4': 'climatizacao_avac', '15.5': 'picheleiros', '15.6': 'gas', '15.7': 'climatizacao_avac', '15.8': 'climatizacao_avac', '15.9': 'climatizacao_avac',
  '15.10': 'climatizacao_avac', '16': 'eletricistas' };
// palavras do nome para os ofícios que a RBQ não separa (cobertura, pintura, pavimentos…)
const RBQ_NOME = [[/\b(TOITURE|TOITURES|COUVREUR|COUVREURS|COUVERTURE)\b/, 'telhados_coberturas'], [/\bPEINTURE|PEINTRE\b/, 'pintores'], [/\b(PLANCHER|PLANCHERS|COUVRE PLANCHERS)\b/, 'pavimentos'],
  [/\b(CERAMIQUE|CARRELAGE)\b/, 'azulejos'], [/\bISOLATION\b/, 'isolamento'], [/\b(FENETRES|PORTES ET FENETRES)\b/, 'caixilharia'], [/\b(PAYSAG|AMENAGEMENT PAYSAGER)/, 'paisagismo_jardins'],
  [/\bPISCINE/, 'piscinas'], [/\b(EXCAVATION|TERRASSEMENT)\b/, 'escavacao'], [/\bMACONNERIE\b/, 'pedreiros'], [/\bGYPSE\b/, 'gesso_cartonado']];
const RBQ_ORDEM = ['eletricistas', 'picheleiros', 'gas', 'climatizacao_avac', 'seguranca_alarmes', 'telhados_coberturas', 'pintores', 'pavimentos', 'azulejos', 'isolamento',
  'caixilharia', 'gesso_cartonado', 'piscinas', 'paisagismo_jardins', 'pedreiros', 'betao_cimento', 'estruturas_metalicas', 'carpinteiros', 'escavacao',
  'canalizacao_saneamento', 'pocos_agua'];
async function caRbq() {
  const R = '32f6ec46-85fd-45e9-945b-965d9235840a';
  const sql = s => getJ('https://www.donneesquebec.ca/recherche/api/3/action/datastore_search_sql?sql=' + encodeURIComponent(s), 120000).then(j => j.result.records);
  const out = []; let off = 0;
  for (;;) {
    const L = await sql(`SELECT "Numero de licence" lic, max("Nom de l'intervenant") nome, max("Statut juridique") forma, max("Adresse") adr, max("Municipalite") mun,
        max("NEQ") neq, max("Courriel") email, max("Numero de telephone") tel, max("Region administrative") reg, max("Date de delivrance") desde,
        string_agg(DISTINCT "Sous-categories", ',') sc
      FROM "${R}" WHERE "Type de licence" = 'Entrepreneur' AND "Statut de la licence" = 'Active' GROUP BY 1 ORDER BY 1 LIMIT 5000 OFFSET ${off}`);
    for (const x of L) {
      const sc = String(x.sc || '').split(','), ativs = [...new Set(sc.map(s => RBQ[s]).filter(Boolean))];
      const nN = require('./ficha').N(x.nome || '');
      for (const [re, s] of RBQ_NOME) if (re.test(nN) && !ativs.includes(s)) ativs.push(s);
      const geral = ativs.includes('construcao_geral');
      const esp = ativs.filter(s => s !== 'construcao_geral').sort((a, b) => RBQ_ORDEM.indexOf(a) - RBQ_ORDEM.indexOf(b));   // o ofício mais específico primeiro
      const ord = geral && esp.length > 2 ? ['construcao_geral'] : [...esp, ...(geral ? ['construcao_geral'] : [])];   // generalista: só o geral
      const cp = (String(x.adr || '').match(/\b([A-Z]\d[A-Z]) ?(\d[A-Z]\d)\b/) || []).slice(1).join(' ');
      out.push({ fonte: 'ca-rbq', pais: 'ca', regiao: 'ca-qc', id: 'CAQC' + String(x.neq || '').replace(/\D/g, ''), ids: [x.lic, x.neq], licenca: x.lic, nome: M.nomeBonito(x.nome || ''), forma: x.forma,
        morada: String(x.adr || '').replace(/\s+QC CANADA.*$/i, '').trim(), adrCompleta: x.adr, cp, cidade: x.mun || '', lat: null, lng: null, tel: M.telFormatar('ca', x.tel),
        email: String(x.email || '').trim().toLowerCase(), site: '', ativs: ord, primario: ord[0] || null, desde: x.desde,
        prova: `Licence RBQ ${x.lic} (${(sc.filter(s => RBQ[s]).join(', ') || 'générale')})`, provaUrl: 'https://www.pes.rbq.gouv.qc.ca/RegistreLicences/Recherche?mode=Entreprise', servePart: true });
    }
    console.log(`[ca-rbq] ${off + L.length} licenças`); if (L.length < 5000) break; off += 5000; await dorme(2000);
  }
  return out.filter(c => c.ativs.length);
}

// ── Washington: licenças L&I (data.wa.gov) ──────────────────────────
const WA = { 'GENERAL|CONSTRUCTION CONTRACTOR': 'construcao_geral', 'GENERAL|ELECTRICAL CONTRACTOR': 'eletricistas', 'RESIDENTIAL|ELECTRICAL CONTRACTOR': 'eletricistas',
  'HVAC/RFRG|ELECTRICAL CONTRACTOR': 'climatizacao_avac', 'JOURNEY LEVEL|PLUMBING CONTRACTOR': 'picheleiros', 'RESIDENTIAL|PLUMBING CONTRACTOR': 'picheleiros',
  'PAINTING/WALLCOVERING': 'pintores', 'Floor Covering and Counter Tops': 'pavimentos', 'LANDSCAPING': 'paisagismo_jardins', 'Tile, Ceramic, Mosaic, Natural and MFG Stone': 'azulejos',
  'Cabinets, Millwork and Finish Carpentry': 'carpinteiros', 'Heating/Vent/Air-Conditioning and Refrig (HVAC/R)': 'climatizacao_avac', 'CONCRETE': 'betao_cimento',
  'ROOFING': 'telhados_coberturas', 'DRY WALL': 'gesso_cartonado', 'Excavation, Grading and Land Clearing': 'escavacao', 'MASONRY': 'pedreiros',
  'Framing and Rough Carpentry': 'carpinteiros', 'GLAZING/GLASS': 'vidraceiros', 'FENCING': 'vedacoes_muros', 'Welding and Ornamental Metal': 'serralharia',
  'OVERHEAD/GARAGE DOORS': 'portoes_vedacoes', 'GUTTERS/DOWNSPOUTS': 'telhados_coberturas', 'Insulation and Acoustical': 'isolamento',
  'Locks, Security and Alarm Equipment': 'seguranca_alarmes', 'Steel Erectors': 'estruturas_metalicas', 'METAL FABRICATION': 'serralharia',
  'Sanitation System  / Side sewers': 'canalizacao_saneamento', 'FIRE PROTECT SYSTEM': 'seguranca_alarmes', 'Doors, Gates and Activating Devices': 'portoes_vedacoes',
  'Swimming Pools, Spas and Hot Tubs': 'piscinas', 'WELL DRILLING': 'pocos_agua', 'Lathing and Plastering': 'estucadores', 'Demolition and Salvage': 'demolicao',
  'Wood/Pellet and Gas Stoves ': 'climatizacao_avac', 'Siding': 'fachadas' };
async function usWa() {
  const out = []; let off = 0;
  const onde = encodeURIComponent("contractorlicensestatus='ACTIVE' AND businesstypecode != 'I'");
  for (;;) {
    const L = await getJ(`https://data.wa.gov/resource/m8qx-ubtq.json?$where=${onde}&$limit=20000&$offset=${off}&$order=contractorlicensenumber`, 120000);
    for (const x of L) {
      const k = (d, t) => WA[(d || '') + '|' + (t || '')] || WA[d || ''];
      const a = [k(x.specialtycode1desc, x.contractorlicensetypecodedesc), k(x.specialtycode2desc, x.contractorlicensetypecodedesc)].filter(Boolean);
      if (!a.length) continue;
      out.push({ fonte: 'us-wa', pais: 'us', regiao: 'us-wa', id: 'USWA' + String(x.ubi || '').replace(/\D/g, ''), ids: [x.contractorlicensenumber, x.ubi], licenca: x.contractorlicensenumber,
        nome: M.nomeBonito(x.businessname || ''), forma: x.businesstypecodedesc, morada: x.address1 || '', cp: String(x.zip || '').slice(0, 5), cidade: M.nomeBonito(x.city || ''), estado: x.state,
        lat: null, lng: null, tel: M.telFormatar('us', x.phonenumber), email: '', site: '', ativs: [...new Set(a)], primario: a[0], tipo: x.contractorlicensetypecodedesc,
        validade: String(x.licenseexpirationdate || '').slice(0, 10),
        prova: `Washington L&I ${x.contractorlicensetypecodedesc} license ${x.contractorlicensenumber} (${[x.specialtycode1desc, x.specialtycode2desc].filter(Boolean).join(', ')}), valid until ${String(x.licenseexpirationdate || '').slice(0, 10)}`,
        provaUrl: 'https://secure.lni.wa.gov/verify/', servePart: true });
    }
    console.log(`[us-wa] ${off + L.length} licenças lidas | candidatas ${out.length}`); if (L.length < 20000) break; off += 20000; await dorme(2000);
  }
  return out.filter(c => c.estado === 'WA');
}

(async () => {
  const f = process.argv[2];
  const L = f === 'fr-rge' ? frRge() : f === 'ca-rbq' ? await caRbq() : f === 'us-wa' ? await usWa() : null;
  if (!L) { console.log('fonte? fr-rge | ca-rbq | us-wa'); process.exit(1); }
  fs.writeFileSync(D(`mundo-cand-${f}.json`), JSON.stringify(L));
  const c = {}; for (const x of L) c[x.primario] = (c[x.primario] || 0) + 1;
  console.log(`[${f}] candidatas ${L.length} | com telefone ${L.filter(x => x.tel).length} | com email ${L.filter(x => x.email).length} | com site ${L.filter(x => x.site).length}`);
  console.log('  principal:', Object.entries(c).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} ${n}`).join(', '));
})().catch(e => { console.error('ERRO', e.message.slice(0, 300)); process.exit(1); });
