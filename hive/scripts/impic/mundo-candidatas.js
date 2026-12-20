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

// ── Ontário: empreiteiros de poços licenciados (MECP, Ontario Data Catalogue, Open Government Licence – Ontario) ──
// A morada vem numa só linha ("RUA , CIDADE , ON A1A 1A1"). Sem forma jurídica no registo: só nomes com sufixo de sociedade.
// Só quem tem licença de poços de água (classes 1, 2 ou 3): a classe 4 (furos de sondagem e rebaixamento) e a 5 (geotermia) são
// sobretudo firmas de ambiente/geotecnia, que não fazem o poço de uma casa; fora também consultoras e laboratórios pelo nome.
async function caOnPocos() {
  const j = await getJ('https://data.ontario.ca/api/3/action/datastore_search?resource_id=c1f2604e-b5f2-406c-9e2b-a8096d6a88a5&limit=5000', 120000);
  const out = [];
  for (const x of (j && j.result && j.result.records) || []) {
    const nome = String(x['Well Contractor'] || '').trim(), nN = require('./ficha').N(nome), classe = String(x['License Class'] || '').trim();
    const classes = new Set((classe.toUpperCase().replace(/EXEMPT[- ]*CLASS\s*\d/g, '').match(/\d/g) || []));
    if (!/\b(LTD|LIMITED|INC|INCORPORATED|CORP|CORPORATION|LTEE|CO)\b/.test(nN) || !['1', '2', '3'].some(k => classes.has(k))) continue;
    if (/ENVIRONMENT|GEOTECH|ENGINEER|TESTING|INVESTIGAT|CONSULT|LABORATOR|INSPECTION|\bGEO\b|\bSOIL|PAVING|\b(WSP|EXP|PARSONS|GOLDER|STANTEC|AECOM|TETRA TECH|PINCHIN|TERRAPEX|THURBER|SLR|ARCADIS|JACOBS)\b/.test(nN)) continue;
    // nas cidades a lista é sobretudo de sondagens ("X Drilling" é muitas vezes geotecnia, "Groundwater" é rebaixamento de obra):
    // fica só quem diz o ofício da casa no nome (poço, bomba, água)
    if (!/\bWELLS?\b|PUMP|WATER|AQUA/.test(nN) || /GROUNDWATER|DEWATER/.test(nN)) continue;
    const p = String(x['Address'] || '').split(',').map(s => s.trim()).filter(Boolean), cp = (String(x['Address'] || '').match(/([A-Z]\d[A-Z])\s?(\d[A-Z]\d)\s*$/i) || []).slice(1).join(' ').toUpperCase();
    if (p.length < 3 || !cp || /^P\.?\s*O\.?\s*BOX|^BOX\b|^RR\s*\d/i.test(p[0])) continue;
    const tel = M.telFormatar('ca', String(x['Phone Number'] || '').replace(/\D/g, '').slice(-10)); if (!tel) continue;
    const lic = String(x['Licence Number'] || '').trim(), oa = nome.split(/\s+O\/A\s+/i);   // "1734935 Ontario Inc. O/A All Halton Water": mostra-se o nome de operação
    out.push({ fonte: 'ca-on-pocos', pais: 'ca', regiao: 'ca-on', estado: 'ON', id: 'CAON' + lic.replace(/\W/g, ''), ids: [lic], licenca: lic, nome: M.nomeBonito(oa[oa.length - 1]), forma: 'empresa',
      morada: p[0], cp, cidade: M.nomeBonito(p[p.length - 2]), lat: null, lng: null, tel, email: '', site: '', ativs: ['pocos_agua'], primario: 'pocos_agua',
      prova: `Ontario licensed well contractor, licence ${lic} (${classe.replace(/\s+/g, ' ').toLowerCase()}), Ministry of the Environment, Conservation and Parks`,
      provaUrl: 'https://data.ontario.ca/dataset/well-contractors', servePart: true });
  }
  console.log(`[ca-on-pocos] empreiteiros ${(j && j.result && j.result.records || []).length} | candidatas ${out.length}`);
  return out;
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

// ── Oregon: licenças ativas do Construction Contractors Board (data.oregon.gov) ──
// Sem campo de forma jurídica: só nomes com sufixo de sociedade (fora empresários em nome individual). Só licenças residenciais
// (geral RGC / especialidade RSC); a especialidade vem do nome. Caixas postais não dão pino: ficam de fora.
const EMPRESA_US = /\b(LLC|L L C|INC|INCORPORATED|CORP|CORPORATION|CO|COMPANY|LTD|LLP|LP|PLLC|PC)\b/;
async function usOr() {
  const out = []; let off = 0;
  const onde = encodeURIComponent("license_type in ('RGC','RSC')");
  for (;;) {
    const L = await getJ(`https://data.oregon.gov/resource/g77e-6bhs.json?$where=${onde}&$limit=20000&$offset=${off}&$order=license_number`, 120000);
    for (const x of L) {
      const nN = require('./ficha').N(x.full_name || '');
      if (!EMPRESA_US.test(nN) || /^P ?O BOX|^PO BX|^BOX\b/.test(require('./ficha').N(x.address || ''))) continue;
      // só moradas no Oregon: ~8% das licenças da CCB são de fora (WA, ID, CA, TX…) e o nome da cidade casava com uma do Oregon (Dallas, TX ≠ Dallas, OR)
      if (String(x.state || '').toUpperCase() !== 'OR') continue;
      let ativs = [];
      for (const [s, re] of Object.entries(M.OFICIO_SO_NOME)) if (re.test(nN) && !['certificacao_energetica', 'arquitetura_projetos', 'chave_na_mao_remodelacao', 'jardineiros'].includes(s)) ativs.push(s);
      if (x.license_type === 'RGC') ativs = [...new Set([...ativs.filter(s => s !== 'construcao_geral'), 'construcao_geral'])];
      else ativs = ativs.filter(s => s !== 'construcao_geral');
      if (!ativs.length) continue;
      const desde = (x.orig_regis_date || '').replace(/^(\d\d)\/(\d\d)\/(\d{4})$/, '$3-$1-$2');
      out.push({ fonte: 'us-or', pais: 'us', regiao: 'us-or', estado: 'OR', id: 'USOR' + x.license_number, ids: [x.license_number], licenca: x.license_number,
        nome: M.nomeBonito(x.full_name || ''), forma: 'empresa', morada: x.address || '', cp: String(x.zip_code || '').slice(0, 5), cidade: M.nomeBonito(x.city || ''),
        lat: null, lng: null, tel: M.telFormatar('us', x.phone_number), email: '', site: '', ativs, primario: ativs[0], desde,
        prova: `Oregon CCB ${x.license_type === 'RGC' ? 'Residential General Contractor' : 'Residential Specialty Contractor'} license ${x.license_number}, licensed since ${desde.slice(0, 4)}, bonded and insured, valid until ${String(x.lic_exp_date || '')}`,
        provaUrl: 'https://search.ccb.state.or.us/search/', servePart: true });
    }
    console.log(`[us-or] ${off + L.length} licenças lidas | candidatas ${out.length}`); if (L.length < 20000) break; off += 20000; await dorme(2000);
  }
  return out.filter(c => c.tel && c.estadoOk !== false);
}

// ── Nova Iorque (cidade): licenças de Home Improvement Contractor do DCWP (data.cityofnewyork.us, "Issued Licenses") ──
// Licença válida (Active ou Ready for Renewal, ainda dentro do prazo), só sociedades, com telefone; o ofício vem do nome
// (por omissão construção geral); o pino é o do próprio registo da cidade (BIN do edifício).
async function usNyc() {
  const hoje = new Date().toISOString().slice(0, 10), out = []; let off = 0;
  const onde = encodeURIComponent(`business_category='Home Improvement Contractor' AND license_status in ('Active','Ready for Renewal') AND lic_expir_dd >= '${hoje}'`);
  for (;;) {
    const L = await getJ(`https://data.cityofnewyork.us/resource/w7w3-xahh.json?$where=${onde}&$limit=20000&$offset=${off}&$order=license_nbr`, 120000);
    for (const x of L) {
      const nN = require('./ficha').N(x.business_name || ''), nD = require('./ficha').N(x.dba_trade_name || '');
      if (!EMPRESA_US.test(nN) || x.address_state !== 'NY' || !x.latitude || /OUTSIDE/i.test(x.address_borough || '')) continue;
      let ativs = [];
      for (const [s, re] of Object.entries(M.OFICIO_SO_NOME)) if (re.test(nN + ' ' + nD) && !['certificacao_energetica', 'arquitetura_projetos', 'jardineiros'].includes(s)) ativs.push(s);
      ativs = [...new Set([...ativs.filter(s => s !== 'construcao_geral'), 'construcao_geral'])];
      const desde = String(x.license_creation_date || '').slice(0, 10), ate = String(x.lic_expir_dd || '').slice(0, 10);
      out.push({ fonte: 'us-nyc', pais: 'us', regiao: 'us-nyc', estado: 'NY', id: 'USNYC' + String(x.license_nbr || '').replace(/\D/g, ''), ids: [x.license_nbr], licenca: x.license_nbr,
        nome: M.nomeBonito(x.dba_trade_name || x.business_name || ''), forma: 'empresa', morada: `${x.address_building || ''} ${x.address_street_name || ''}`.trim(), cp: String(x.address_zip || '').slice(0, 5),
        cidade: M.nomeBonito(x.address_city || x.address_borough || ''), lat: +x.latitude, lng: +x.longitude, tel: M.telFormatar('us', x.contact_phone), email: '', site: '', ativs, primario: ativs[0], desde,
        prova: `New York City Home Improvement Contractor license ${x.license_nbr} (Department of Consumer and Worker Protection), licensed since ${desde.slice(0, 4)}, valid until ${ate}`,
        provaUrl: 'https://data.cityofnewyork.us/d/w7w3-xahh', servePart: true });
    }
    console.log(`[us-nyc] ${off + L.length} licenças lidas | candidatas ${out.length}`); if (L.length < 20000) break; off += 20000; await dorme(2000);
  }
  return out.filter(c => c.tel);
}

// ── Nova Iorque (cidade): licenças do Department of Buildings (data.cityofnewyork.us t8hj-ruu2, "License Info") ──
// Só ACTIVE e só tipos de empresa com dados comerciais (a ELECTRICAL CONTRACTOR individual não os traz); sociedades pelo sufixo do nome;
// o pino é o do próprio registo (BIN do edifício), por isso só moradas na cidade. Telefone e email comerciais do registo.
const DOB_NYC = { 'GENERAL CONTRACTOR': 'construcao_geral', 'MASTER PLUMBER': 'picheleiros', 'ELECTRICAL FIRM': 'eletricistas',
  'FIRE SUPPRESSION CONTRACTOR': 'seguranca_alarmes', 'OIL BURNER INSTALLER': 'climatizacao_avac' };
// o campo da cidade vem às vezes cortado ("NE", "ST"): aí fica o bairro (borough) mais perto do pino do registo
const BAIRROS_NYC = [['Brooklyn', 40.6501, -73.9496], ['Queens', 40.7282, -73.7949], ['New York', 40.7831, -73.9712], ['Bronx', 40.8448, -73.8648], ['Staten Island', 40.5795, -74.1502]];
const cidadeNyc = x => { const c = String(x.license_business_city || '').trim(); if (c.length > 3) return M.nomeBonito(c);
  return BAIRROS_NYC.map(([n, a, b]) => [n, (a - x.lat) ** 2 + ((b - x.long) * 0.76) ** 2]).sort((p, q) => p[1] - q[1])[0][0]; };
async function usNycDob() {
  const out = []; const tipos = Object.keys(DOB_NYC).map(t => `'${t}'`).join(',');
  const onde = encodeURIComponent(`license_status='ACTIVE' AND license_type in (${tipos})`);
  for (let off = 0; ; off += 20000) {
    const L = await getJ(`https://data.cityofnewyork.us/resource/t8hj-ruu2.json?$where=${onde}&$limit=20000&$offset=${off}&$order=license_sl_no`, 120000);
    for (const x of L) {
      const nN = require('./ficha').N(x.business_name || '');
      if (!EMPRESA_US.test(nN) || x.business_state !== 'NY' || !x.lat || !x.long) continue;
      const base = DOB_NYC[x.license_type]; let ativs = [base];
      // empreiteiro geral: o nome pode dizer o ofício (tabela estrita, como no DCWP); os outros já têm o ofício na licença
      if (base === 'construcao_geral') for (const [s, re] of Object.entries(M.OFICIO_SO_NOME)) if (re.test(nN) && !['certificacao_energetica', 'arquitetura_projetos', 'jardineiros'].includes(s) && !ativs.includes(s)) ativs.unshift(s);
      const tipo = x.license_type.toLowerCase().replace(/\b\w/g, l => l.toUpperCase());
      out.push({ fonte: 'us-nycdob', pais: 'us', regiao: 'us-nyc', estado: 'NY', id: 'USNYCDOB' + String(x.license_number || '').replace(/\W/g, ''), ids: [x.license_number], licenca: x.license_number,
        nome: M.nomeBonito(x.business_name || ''), forma: 'empresa', morada: `${x.business_house_number || ''} ${x.business_street_name || ''}`.trim(), cp: String(x.business_zip_code || '').slice(0, 5),
        cidade: cidadeNyc(x), lat: +x.lat, lng: +x.long, tel: M.telFormatar('us', x.business_phone_number), email: String(x.business_email || '').trim().toLowerCase(), site: '',
        ativs, primario: ativs[0], prova: `New York City Department of Buildings ${tipo} license ${x.license_number}, status active`,
        provaUrl: 'https://data.cityofnewyork.us/d/t8hj-ruu2', servePart: true });
    }
    console.log(`[us-nycdob] ${off + L.length} licenças lidas | candidatas ${out.length}`); if (L.length < 20000) break; await dorme(2000);
  }
  return out.filter(c => c.tel);
}

// ── Califórnia: "License Master" do CSLB (ficheiro descarregado com autorização do dono para ../downloads/ca-cslb, lido só como dados) ──
// Só licenças CLEAR e no prazo, de sociedades (fora "Sole Owner"), com telefone e morada que não seja caixa postal.
// Classificação CSLB → atividade; o nome manda quando diz um dos ofícios; empreiteiro geral (B) com muitas especialidades fica só geral.
const CSLB = { B: 'construcao_geral', B2: 'chave_na_mao_remodelacao', C2: 'isolamento', C4: 'climatizacao_avac', C5: 'carpinteiros', C6: 'carpinteiros', C7: 'domotica_automacao',
  C8: 'betao_cimento', C9: 'gesso_cartonado', C10: 'eletricistas', C12: 'escavacao', C13: 'vedacoes_muros', C15: 'pavimentos', C16: 'seguranca_alarmes', C17: 'vidraceiros',
  C20: 'climatizacao_avac', C21: 'demolicao', C23: 'serralharia', C27: 'paisagismo_jardins', C28: 'seguranca_alarmes', C29: 'pedreiros', C33: 'pintores', C35: 'estucadores',
  C36: 'picheleiros', C38: 'climatizacao_avac', C39: 'telhados_coberturas', C42: 'canalizacao_saneamento', C43: 'serralharia', C46: 'energias_renovaveis', C51: 'estruturas_metalicas',
  C53: 'piscinas', C54: 'azulejos', C55: 'picheleiros', C57: 'pocos_agua', C60: 'serralharia', D28: 'portoes_vedacoes', D49: 'jardineiros' };
function usCa() {
  const t = fs.readFileSync(dados('../downloads/ca-cslb/MasterLicenseData.csv'), 'utf8');
  const linha = s => { const o = []; let c = '', q = false; for (let i = 0; i < s.length; i++) { const ch = s[i]; if (q) { if (ch === '"') { if (s[i + 1] === '"') { c += '"'; i++; } else q = false; } else c += ch; } else if (ch === '"') q = true; else if (ch === ',') { o.push(c); c = ''; } else c += ch; } o.push(c); return o; };
  const L = t.split(/\r?\n/).filter(Boolean), H = linha(L[0]), ix = n => H.indexOf(n);
  const hoje = new Date().toISOString().slice(0, 10), out = [];
  const iso = d => { const m = String(d || '').match(/^(\d\d)\/(\d\d)\/(\d{4})$/); return m ? `${m[3]}-${m[1]}-${m[2]}` : ''; };
  for (const r of L.slice(1).map(linha)) {
    // sociedades (fora "Sole Owner" e as joint ventures de grandes empreiteiros para obras públicas)
    if (r[ix('State')] !== 'CA' || r[ix('PrimaryStatus')] !== 'CLEAR' || !/Corporation|Limited Liability|Partnership/.test(r[ix('BusinessType')] || '')) continue;
    if (iso(r[ix('ExpirationDate')]) < hoje || /^\s*P\.?\s*O\.?\s*BOX|^\s*BOX\b/i.test(r[ix('MailingAddress')] || '')) continue;
    const tel = M.telFormatar('us', r[ix('BusinessPhone')]); if (!tel) continue;
    const cls = String(r[ix('Classifications(s)')] || '').split('|').map(s => s.trim().toUpperCase().replace('-', '')).filter(Boolean);
    let ativs = [...new Set(cls.map(c => CSLB[c]).filter(Boolean))];
    if (!ativs.length) continue;
    const nN = require('./ficha').N(r[ix('BusinessName')] || '');
    const esp = ativs.filter(s => s !== 'construcao_geral');
    if (ativs.includes('construcao_geral') && esp.length > 2) ativs = ['construcao_geral'];   // generalista: só o geral
    const bate = ativs.find(s => (M.OFICIO_NOME[s] || /^$/).test(nN));
    if (bate) ativs = [bate, ...ativs.filter(s => s !== bate)]; else ativs = [...esp.filter(s => ativs.includes(s)), ...(ativs.includes('construcao_geral') ? ['construcao_geral'] : [])];
    const desde = iso(r[ix('IssueDate')]), ate = iso(r[ix('ExpirationDate')]);
    out.push({ fonte: 'us-ca', pais: 'us', regiao: 'us-ca', estado: 'CA', id: 'USCA' + r[ix('LicenseNo')], ids: [r[ix('LicenseNo')]], licenca: r[ix('LicenseNo')],
      nome: M.nomeBonito(r[ix('BusinessName')] || ''), forma: r[ix('BusinessType')], morada: r[ix('MailingAddress')] || '', cp: String(r[ix('ZIPCode')] || '').slice(0, 5),
      cidade: M.nomeBonito(r[ix('City')] || ''), lat: null, lng: null, tel, email: '', site: '', ativs, primario: ativs[0], desde,
      prova: `California CSLB contractor license ${r[ix('LicenseNo')]} (classifications ${cls.join(', ')}), status clear, licensed since ${desde.slice(0, 4)}, valid until ${ate}`,
      provaUrl: 'https://www.cslb.ca.gov/OnlineServices/CheckLicenseII/CheckLicense.aspx', servePart: true });
  }
  console.log(`[us-ca] linhas ${L.length - 1} | candidatas ${out.length}`);
  return out;
}

// ── Catalunha: RASIC, empresas instaladoras habilitadas (analisi.transparenciacatalunya.cat) ──
// Só pessoas coletivas (CIF com letra de sociedade; fora associações, entes públicos e pessoas singulares) e não unipessoais (SLU/SAU).
const CIF_SOC = /^[ABCDFJUV]\d{7}[0-9A-J]$/;
const RASIC = [['bt_installacions', 'eletricistas'], ['gas', 'gas'], ['ite_installacions_term', 'climatizacao_avac'], ['ite_calefaccio_acs', 'climatizacao_avac'],
  ['ite_climatitzacio', 'climatizacao_avac'], ['ite_installacions_termiques', 'climatizacao_avac'], ['pci_sist_deteccio_alarma', 'seguranca_alarmes']];
async function esCat() {
  const out = []; let off = 0;
  for (;;) {
    const L = await getJ(`https://analisi.transparenciacatalunya.cat/resource/qcrr-stew.json?$where=${encodeURIComponent("estat_registre='Alta'")}&$limit=20000&$offset=${off}&$order=n_mero_de_rasic`, 120000);
    for (const x of L) {
      const cif = String(x.document || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
      if (!CIF_SOC.test(cif)) continue;
      const nN = require('./ficha').N(x.titular || '');
      if (/\b(SLU|S L U|SAU|S A U|UNIPERSONAL)\b/.test(nN)) continue;
      const ativs = [...new Set(RASIC.filter(([k]) => /^s/i.test(String(x[k] || ''))).map(([, s]) => s))];
      if (!ativs.length) continue;
      const tel = M.telFormatar('es', x.telefon_fix || x.telefon_mobil);
      const areas = RASIC.filter(([k]) => /^s/i.test(String(x[k] || ''))).map(([k]) => ({ bt_installacions: 'instalaciones eléctricas de baja tensión', gas: 'gas' + (x.gas_categoria ? ' (' + x.gas_categoria.toLowerCase() + ')' : ''),
        ite_installacions_term: 'instalaciones térmicas', ite_calefaccio_acs: 'calefacción y ACS', ite_climatitzacio: 'climatización', ite_installacions_termiques: 'instalaciones térmicas',
        pci_sist_deteccio_alarma: 'sistemas de detección y alarma de incendios' }[k]));
      out.push({ fonte: 'es-cat', pais: 'es', regiao: 'es-cat', id: 'ES' + cif, ids: [cif, x.n_mero_de_rasic], licenca: x.n_mero_de_rasic, nome: M.nomeBonito(x.titular || ''), forma: cif[0],
        morada: x.adreca_agrupada || '', cp: x.codi_postal || '', cidade: x.municipi || '', lat: null, lng: null, tel, email: '', site: '', ativs, primario: ativs[0],
        prova: `Empresa habilitada inscrita en el RASIC (${x.n_mero_de_rasic}): ${[...new Set(areas)].join(', ')}`, provaUrl: 'https://analisi.transparenciacatalunya.cat/d/qcrr-stew', servePart: true });
    }
    console.log(`[es-cat] ${off + L.length} lidas | candidatas ${out.length}`); if (L.length < 20000) break; off += 20000; await dorme(2000);
  }
  return out.filter(c => c.tel);
}

// ── Espanha: empresas instaladoras de gás do Registro Integrado Industrial (Ministério da Indústria; ficheiro xlsx descarregado
// com autorização do dono para ../downloads/es-gas e lido só como dados). A folha usa o prefixo "x:" e valores em linha.
function esGas() {
  const xml = fs.readFileSync(dados('../downloads/es-gas/x/xl/worksheets/sheet1.xml'), 'utf8');
  const dec = s => String(s || '').replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCharCode(parseInt(h, 16))).replace(/&#(\d+);/g, (_, d) => String.fromCharCode(+d))
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/\s+/g, ' ').trim();
  const linhas = [];
  for (const m of xml.matchAll(/<x:row\b[^>]*>([\s\S]*?)<\/x:row>/g)) {
    const l = {};
    for (const c of m[1].matchAll(/<x:c r="([A-Z]+)\d+"[^>]*>(?:<x:v>([\s\S]*?)<\/x:v>|<x:is><x:t>([\s\S]*?)<\/x:t><\/x:is>)?<\/x:c>/g)) l[c[1]] = dec(c[2] || c[3]);
    linhas.push(l);
  }
  const out = [];
  for (const x of linhas.slice(1)) {
    const cif = String(x.B || '').toUpperCase().replace(/^NIF:/, '').replace(/[^A-Z0-9]/g, '');
    if (!CIF_SOC.test(cif)) continue;
    const nN = require('./ficha').N(x.A || '');
    if (/\b(SLU|S L U|SAU|S A U|UNIPERSONAL)\b/.test(nN)) continue;
    const ativs = ['gas'];
    for (const [re, s] of [[/CLIMA|CALEFACC|CALOR|TERM/, 'climatizacao_avac'], [/FONTANER|PLUMB/, 'picheleiros'], [/ELECTRIC|ELECTRO/, 'eletricistas']]) if (re.test(nN)) ativs.push(s);
    const cat = String(x.C || '').replace(/^Categor[ií]a\s*/i, '');
    if (out.some(o => o.id === 'ES' + cif)) continue;   // a mesma empresa em várias categorias: fica a primeira
    // vários números no mesmo campo ("948302662 / 600000000"): fica o primeiro número espanhol válido
    const t1 = (String(x.D || '').replace(/[.\-()]/g, ' ').match(/(?:\+?34\s*)?([6-9]\d{2}\s?\d{3}\s?\d{3})/) || [])[1];
    const email1 = (String(x.E || '').toLowerCase().match(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/) || [''])[0];
    out.push({ fonte: 'es-gas', pais: 'es', regiao: 'es', ccaa: x.F, id: 'ES' + cif, ids: [cif], nome: M.nomeBonito(x.A || ''), forma: cif[0], morada: x.H || '', cp: String(x.G || '').padStart(5, '0'),
      cidade: M.nomeBonito(x.I || ''), provincia: x.J, lat: null, lng: null, tel: M.telFormatar('es', t1), email: email1, site: '', ativs, primario: 'gas',
      prova: `Empresa instaladora de gas inscrita en el Registro Integrado Industrial (Ministerio de Industria), categoría ${cat}`, provaUrl: 'https://industria.gob.es/registros-industriales/RII/', servePart: true });
  }
  console.log(`[es-gas] linhas ${linhas.length - 1} | sociedades não unipessoais ${out.length}`);
  return out.filter(c => c.tel || c.email);
}

// ── Aragão: Registro de Empresas Instaladoras y Mantenedoras (Gobierno de Aragón, Aragón Open Data, recurso 328) ──
// Uma linha por especialidade/categoria; junta-se por CIF. Só sociedades (CIF de pessoa coletiva, fora SLU/SAU), com telefone.
// O ficheiro completo (JSON, descarregado com o sim do dono para ../downloads/es-aragon) chega cortado: o servidor fecha a ligação
// a meio (~3 min). Lê-se até ao último registo completo; a especialidade que ficou a meio (proteção contra incêndios) vem à parte,
// por província, pela pré-visualização do portal (até 1000 linhas por pedido: em Saragoça fica no limite).
const ESP_ARAGON = [[/EL[EÉ]CTRICAS DE BAJA/i, 'eletricistas'], [/T[EÉ]RMICAS/i, 'climatizacao_avac'], [/FRIGOR/i, 'climatizacao_avac'], [/\bGAS\b|GASES COMBUSTIBLES/i, 'gas'],
  [/INCENDIOS/i, 'seguranca_alarmes'], [/FONTANER|AGUA/i, 'picheleiros'], [/TELECOMUNICAC/i, 'domotica_automacao']];
function esAragon() {
  const d = dados('../downloads/es-aragon');
  const lerAteOndeDer = f => { const s = fs.readFileSync(f, 'utf8'); try { return JSON.parse(s); } catch (_) { return JSON.parse(s.slice(0, s.lastIndexOf('},{') + 1) + ']'); } };
  const completo = path.join(d, 'empresas-instaladoras.json'), fich = fs.existsSync(completo) ? 'empresas-instaladoras.json (+ incêndios por província)' : 'preview-328.json';
  const L = fs.existsSync(completo) ? lerAteOndeDer(completo).filter(x => !/INCENDIOS/i.test(x.denominacion || '')) : lerAteOndeDer(path.join(d, 'preview-328.json'));
  if (fs.existsSync(completo)) for (const p of ['ZARAGOZA', 'HUESCA', 'TERUEL']) { const f = path.join(d, `pci-${p}.json`); if (fs.existsSync(f)) L.push(...lerAteOndeDer(f)); }
  const porCif = new Map();
  for (const x of L) {
    const cif = String(x.empresa_cif || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!CIF_SOC.test(cif)) continue;
    const nN = require('./ficha').N(x.empresa_razon_social || '');
    if (/\b(SLU|S L U|SAU|S A U|UNIPERSONAL)\b/.test(nN)) continue;
    const esp = String(x.denominacion || '').trim(), ativ = (ESP_ARAGON.find(([re]) => re.test(esp)) || [])[1];
    if (!porCif.has(cif)) porCif.set(cif, { x, esps: new Set(), ativs: [] });
    const o = porCif.get(cif); o.esps.add(esp + (x.denom_categoria ? ` (${String(x.denom_categoria).trim()})` : '')); if (ativ && !o.ativs.includes(ativ)) o.ativs.push(ativ);
  }
  const out = [];
  for (const [cif, { x, esps, ativs }] of porCif) {
    if (!ativs.length) continue;
    const t1 = (String(x.telefono || '').replace(/[.\-()]/g, ' ').match(/(?:\+?34\s*)?([6-9]\d{2}\s?\d{3}\s?\d{3})/) || [])[1];
    const web = String(x.web || '').trim().replace(/^(?!https?:\/\/)/i, 'https://');
    out.push({ fonte: 'es-aragon', pais: 'es', regiao: 'es', ccaa: 'ARAGÓN', id: 'ES' + cif, ids: [cif], nome: M.nomeBonito(x.empresa_razon_social || ''), forma: cif[0],
      morada: x.domicilio_social || '', cp: String(x.cp || '').padStart(5, '0'), cidade: M.nomeBonito(x.municipio || x.poblacion || ''), provincia: x.provincia, lat: null, lng: null,
      tel: M.telFormatar('es', t1), email: '', site: /^https:\/\/[^\s/]+\.[a-z]{2,}/i.test(web) ? web : '', ativs, primario: ativs[0],
      prova: `Empresa instaladora habilitada en el Registro de Empresas Instaladoras y Mantenedoras de Aragón: ${[...esps].slice(0, 4).join('; ')}`,
      provaUrl: 'https://opendata.aragon.es/GA_OD_Core/preview?resource_id=328', servePart: true });
  }
  console.log(`[es-aragon] ficheiro ${fich} | linhas ${L.length} | sociedades não unipessoais com especialidade útil ${out.length}`);
  return out.filter(c => c.tel);
}

// ── Texas: licenças do TDLR (ficheiro ltlicfile.csv, descarregado com autorização do dono para ../downloads/tx-tdlr, lido só como dados) ──
// Só "Electrical Contractor" (as de A/C não trazem morada nem telefone no ficheiro público; os instaladores de eletrodomésticos têm
// licença estreita demais para "eletricistas"). Sem campo de forma jurídica: só nomes comerciais com sufixo de sociedade.
// Licença no prazo, morada comercial no Texas que não seja caixa postal, telefone comercial.
async function txTdlr() {
  const readline = require('readline'), hoje = new Date().toISOString().slice(0, 10), out = [];
  const linha = s => { const o = []; let c = '', q = false; for (let i = 0; i < s.length; i++) { const ch = s[i]; if (q) { if (ch === '"') { if (s[i + 1] === '"') { c += '"'; i++; } else q = false; } else c += ch; } else if (ch === '"') q = true; else if (ch === ',') { o.push(c); c = ''; } else c += ch; } o.push(c); return o; };
  const rl = readline.createInterface({ input: fs.createReadStream(dados('../downloads/tx-tdlr/ltlicfile.csv'), 'utf8'), crlfDelay: Infinity });
  let H = null, n = 0;
  for await (const l of rl) {
    if (!H) { H = linha(l); continue; }
    const r = linha(l); if (r[0] !== 'Electrical Contractor') continue; n++;
    const m = String(r[2] || '').trim().match(/^(\d\d)\/(\d\d)\/(\d{4})$/), ate = m ? `${m[3]}-${m[1]}-${m[2]}` : '';
    const nome = String(r[9] || '').trim(), nN = require('./ficha').N(nome), morada = [r[10], r[11]].map(s => String(s || '').trim()).filter(Boolean).join(', ');
    const cid = String(r[12] || '').trim().match(/^(.*?)\s+([A-Z]{2})\s+(\d{5})(?:-\d{4})?$/);
    const dba = nome.split(/\s+D\.?B\.?A\.?:?\s+/i);   // "X LLC DBA Y": mostra-se Y; "Fulano DBA Y" é empresário em nome individual
    if (dba.length > 1 && !EMPRESA_US.test(require('./ficha').N(dba[0]))) continue;
    if (!ate || ate < hoje || !EMPRESA_US.test(nN) || !cid || cid[2] !== 'TX' || !morada || /^P ?O BOX|^PO BX|^BOX\b/.test(require('./ficha').N(morada))) continue;
    const tel = M.telFormatar('us', String(r[16] || '').replace(/\D/g, '').slice(-10)); if (!tel) continue;
    out.push({ fonte: 'us-tx', pais: 'us', regiao: 'us-tx', estado: 'TX', id: 'USTX' + String(r[1]).trim(), ids: [String(r[1]).trim()], licenca: String(r[1]).trim(),
      nome: M.nomeBonito(dba[dba.length - 1].replace(/\bSERVIC$/i, 'SERVICES')), forma: 'empresa', morada, cp: cid[3], cidade: M.nomeBonito(cid[1]), lat: null, lng: null, tel, email: '', site: '', ativs: ['eletricistas'], primario: 'eletricistas',
      prova: `Texas TDLR Electrical Contractor license ${String(r[1]).trim()}, valid until ${ate}`, provaUrl: 'https://www.tdlr.texas.gov/LicenseSearch/', servePart: true });
  }
  console.log(`[us-tx] licenças de Electrical Contractor ${n} | candidatas ${out.length}`);
  return out;
}

// ── Minnesota: licenças do Department of Labor and Industry (exportações CSV descarregadas com o sim do dono para ../downloads/us-mn) ──
// Só licenças de empresa (Bus_Pers = Business) emitidas e no prazo, com sufixo de sociedade no nome (fora empresários em nome
// individual), morada no Minnesota que não seja caixa postal, telefone. Uma empresa com várias licenças fica uma ficha com vários ofícios.
const MN_TIPOS = { 'Residential Building Contractor': 'construcao_geral', 'Residential Remodeler Contractor': 'chave_na_mao_remodelacao', 'Residential Roofer Contractor': 'telhados_coberturas',
  'Class A Electrical Contractor': 'eletricistas', 'Plumbing Contractor': 'picheleiros', 'Restricted Plumbing Contractor': 'picheleiros', 'Mechanical Contractor Bond': 'climatizacao_avac' };
function usMn() {
  const linha = s => { const o = []; let c = '', q = false; for (let i = 0; i < s.length; i++) { const ch = s[i]; if (q) { if (ch === '"') { if (s[i + 1] === '"') { c += '"'; i++; } else q = false; } else c += ch; } else if (ch === '"') q = true; else if (ch === ',') { o.push(c); c = ''; } else c += ch; } o.push(c); return o; };
  const hoje = new Date().toISOString().slice(0, 10), porEmp = new Map(), dir = dados('../downloads/us-mn');
  for (const f of ['Residential_Contractors', 'Electrical', 'Plumbing', 'Mechanical_Contractor_Bond']) {
    const L = fs.readFileSync(path.join(dir, `MNDLILicRegCertExport_${f}.csv`), 'utf8').split(/\r?\n/).filter(Boolean), H = linha(L[0]), ix = k => H.indexOf(k);
    for (const l of L.slice(1)) {
      const r = linha(l), sub = r[ix('License_Subtype')], ativ = MN_TIPOS[sub];
      if (!ativ || r[ix('Bus_Pers')] !== 'Business' || !/^(Issued|LICENSED)$/i.test(r[ix('Status')]) || r[ix('St')] !== 'MN') continue;
      const m = String(r[ix('Exp_Date')] || '').match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/), ate = m ? `${m[3]}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}` : '';
      if (ate && ate < hoje) continue;
      const nome = String(r[ix('Name')] || '').trim(), nN = require('./ficha').N(nome), morada = [r[ix('Addr1')], r[ix('Addr2')]].map(s => String(s || '').trim()).filter(Boolean).join(', ');
      if (!EMPRESA_US.test(nN) || !morada || /^P ?O BOX|^PO BX|^BOX\b/.test(require('./ficha').N(morada))) continue;
      const tel = M.telFormatar('us', String(r[ix('Phone_No')] || '').replace(/\D/g, '').slice(-10)); if (!tel) continue;
      const k = M.telNacional('us', tel) + '|' + nN;
      if (!porEmp.has(k)) porEmp.set(k, { nome, dba: String(r[ix('DBA_Name')] || '').split(/,(?!\s*(?:LLC|INC|CO|CORP|LTD|LLP|LP|PLLC|PA|PC)\b)|;|\s\/\s/i)[0].trim(), morada, cp: String(r[ix('Zip')] || '').slice(0, 5), cidade: M.nomeBonito(String(r[ix('City')] || '').toUpperCase()), tel, lic: [], ativs: [] });
      const o = porEmp.get(k); o.lic.push(`${sub} ${r[ix('Lic_Number')]}${ate ? ` (valid until ${ate})` : ''}`); if (!o.ativs.includes(ativ)) o.ativs.push(ativ);
    }
  }
  const out = [];
  for (const o of porEmp.values()) {
    const id = String(o.lic[0]).match(/(\S+)(?: \(valid|$)/)[1];
    // a licença geral de construção junta-se aos ofícios: o principal é o especializado, se houver
    const ativs = [...o.ativs.filter(s => s !== 'construcao_geral'), ...(o.ativs.includes('construcao_geral') ? ['construcao_geral'] : [])];
    out.push({ fonte: 'us-mn', pais: 'us', regiao: 'us-mn', estado: 'MN', id: 'USMN' + id.replace(/\W/g, ''), ids: o.lic, licenca: id, nome: M.nomeBonito(o.dba || o.nome), forma: 'empresa',
      morada: o.morada, cp: o.cp, cidade: o.cidade, lat: null, lng: null, tel: o.tel, email: '', site: '', ativs, primario: ativs[0],
      prova: `Minnesota Department of Labor and Industry license${o.lic.length > 1 ? 's' : ''}: ${o.lic.slice(0, 3).join('; ')}`,
      provaUrl: 'https://secure.doli.state.mn.us/lookup/licensing.aspx', servePart: true });
  }
  console.log(`[us-mn] empresas com licença ativa ${out.length}`);
  return out;
}

// ── Letónia: Būvkomersantu reģistrs (registo dos empreiteiros de construção, Sistema de Informação da Construção — BIS),
// publicado em data.gov.lv (CC0), lido pela API do CKAN. Só ativos, com sede na Letónia, sociedades (fora "Individuālais komersants",
// estrangeiros e sucursais). O ofício vem das esferas de atividade do registo (onde a empresa tem especialistas certificados);
// esferas só de projeto, estradas, drenagem agrícola e telecomunicações ficam de fora.
const ESFERA_LV = [[/^Ēku būvdarbu/i, 'construcao_geral'], [/^Elektroietaišu izbūves/i, 'eletricistas'], [/^Siltumapgādes, ventilācijas/i, 'climatizacao_avac'],
  [/^Ūdensapgādes un kanalizācijas/i, 'picheleiros'], [/gāzapgādes/i, 'gas'], [/^Restaurācijas būvdarbu/i, 'fachadas'], [/^Arhitekta prakse/i, 'arquitetura_projetos']];
// PS/KS (Pilnsabiedrība, Komandītsabiedrība) são quase sempre consórcios para uma obra pública: ficam de fora
const FORMA_LV = /^(Sabiedrība ar ierobežotu atbildību|Akciju sabiedrība)$/;
// nome à maneira letã: forma abreviada à frente e a marca entre aspas — "Sabiedrība ar ierobežotu atbildību "X"", "SIA X", ""X" SIA" → SIA "X"
const nomeLv = s => {
  let t = String(s || '').trim().replace(/\s+/g, ' ').replace(/[“”„]/g, '"')
    .replace(/^Sabiedrība ar ierobežotu atbildību\b\s*/i, 'SIA ').replace(/^Akciju sabiedrība\b\s*/i, 'AS ').replace(/^Pilnsabiedrība\b\s*/i, 'PS ').replace(/^Komandītsabiedrība\b\s*/i, 'KS ');
  let forma = (t.match(/^(SIA|AS|PS|KS)\b/) || t.match(/\b(SIA|AS|PS|KS)$/) || [])[1] || '';
  let marca = t.replace(/^(SIA|AS|PS|KS)\b\s*/, '').replace(/\s*\b(SIA|AS|PS|KS)$/, '').replace(/"/g, '').replace(/[\s,]+$/, '').trim();
  if (marca === marca.toUpperCase() && marca.length > 3) marca = marca.split(' ').map(w => w.length <= 3 ? w : w.charAt(0) + w.slice(1).toLowerCase()).join(' ');   // siglas curtas (RBS) ficam
  return forma ? `${forma} "${marca}"` : marca;
};
async function lvBis() {
  const R = '528504c4-7391-4d92-9824-b94f38a7fc9c', out = [], porEmp = new Map();
  const filtro = encodeURIComponent(JSON.stringify({ Aktualais_statuss: 'Aktīvs' }));
  // o registo traz uma linha por cada ano em que a empresa foi classificada (10 ou mais por empresa): fica só a mais recente
  for (let off = 0, lidas = 0; ; off += 10000) {
    const j = await getJ(`https://data.gov.lv/dati/api/3/action/datastore_search?resource_id=${R}&limit=10000&offset=${off}&sort=_id&filters=${filtro}`, 180000);
    const L = (j && j.result && j.result.records) || []; lidas += L.length;
    for (const x of L) { const nr = String(x.Registracijas_numurs_mitnes_valsti || '').replace(/\D/g, ''), dt = String(x.Aktualas_kvalifikacijas_klases_pieskirsanas_datums || '').slice(0, 10);
      if (nr && (!porEmp.has(nr) || dt > porEmp.get(nr).dt)) porEmp.set(nr, { x, dt }); }
    console.log(`[lv-bis] ${lidas} linhas ativas lidas | ${porEmp.size} empresas`);
    if (L.length < 10000) break; await dorme(2000);
  }
  // a classe é anual: mostra-se se for deste ano ou do anterior; quem já foi classificado mas não o é há mais de 2 anos pode estar parado
  // (continua "Aktīvs" no registo) e fica de fora; sem classe nenhuma são sobretudo ateliês e empresas novas
  const ano = new Date().getFullYear(), recente = (ano - 1) + '-01-01', parada = (ano - 2) + '-01-01';
  for (const [regNr, { x, dt }] of porEmp) {
      if (dt && dt < parada) continue;
      if (x.Mitnes_valsts !== 'LV' || !FORMA_LV.test(String(x.Komersanta_veids || '').trim())) continue;
      const nN = require('./ficha').N(x.Nosaukums || '');
      // empresas municipais e distribuidoras (Jūrmalas ūdens é a empresa das águas de Jūrmala, não um canalizador)
      if (/\b(UDENS|SILTUMS|SILTUMTIKLI|NAMSAIMNIEKS|NAMU PARVALDE|NAMU APSAIMNIEKO\w*|KOMUNAL\w*|DZIVOKLU|LABIEKARTO\w*|AUTOTRANSPORT\w*|LATVENERGO|SADALES TIKLS|LATVIJAS GAZE|GASO|CONEXUS|PASVALDIBAS)\b|S ENERGIJA$|MINING/.test(nN.replace(/ (SIA|AS)$/, ''))) continue;
      const esferas = [...new Set(String(x.Darbibas_sferas || '').split(';').map(s => s.trim()).filter(Boolean))];
      const deObra = e => /(būvdarbu|izbūves darbu) vadīšana|^Arhitekta prakse/i.test(e);   // "projektēšana" é projeto, "ekspertīze" peritagem, só "būvuzraudzība" fiscalização
      esferas.sort((a, b) => deObra(b) - deObra(a));
      let ativs = [...new Set(esferas.filter(deObra).map(e => (ESFERA_LV.find(([re]) => re.test(e)) || [])[1]).filter(Boolean))];
      // quem também constrói estradas ou drenagem agrícola é empreiteiro de obra pública: faz redes de água e esgoto e obra geral,
      // não é o eletricista nem o canalizador de uma casa
      if (esferas.some(e => /^Ceļu būvdarbu|^Meliorācijas/i.test(e))) ativs = [...new Set(ativs.map(s => s === 'picheleiros' ? 'canalizacao_saneamento' : s))].filter(s => ['construcao_geral', 'canalizacao_saneamento', 'arquitetura_projetos'].includes(s));
      // a esfera é "direção e fiscalização de obra": um gabinete de projeto/engenharia/fiscalização ou um ateliê de arquitetura não é
      // quem faz a obra; fica só como arquiteto, se tiver essa esfera
      if (/PROJEKT|BIROJ|UZRAUDZ|EKSPERT|KONSULT|CONSULT|INZENIER|ENGINEER|PROJECT|DESIGN|SUPERVIS|ARHITEKT|ARCHITECT|STUDIJ/.test(nN)) ativs = ativs.filter(s => s === 'arquitetura_projetos');
      if (!ativs.length) continue;
      // construtora com arquiteto na equipa: o ofício principal é a obra, não o projeto
      if (ativs.length > 1 && ativs[0] === 'arquitetura_projetos') ativs = [...ativs.slice(1), 'arquitetura_projetos'];
      const adr = String(x.Kontaktu_adrese || x.Juridiska_adrese || '').split(',').map(s => s.trim()).filter(Boolean);
      const cpM = (adr[adr.length - 1] || '').match(/^LV-?(\d{4})$/i); if (!cpM || adr.length < 3) continue;
      const meio = adr.slice(1, -1), cidade = meio.find(s => !/(nov\.|novads|pag\.|pagasts)$/i.test(s)) || meio[0];
      const t1 = (String(x.Kontaktu_talrunis || '').match(/(?:\+?371\s*)?([26]\d(?:\s?\d){6})/) || [])[1];
      const email = (String(x.Kontaktu_e_pasta_adrese || '').toLowerCase().match(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/) || [''])[0];
      const web = String(x.Majas_lapa || '').trim().split(/[\s,;]+/)[0].replace(/^(?!https?:\/\/)/i, 'https://');
      out.push({ fonte: 'lv-bis', pais: 'lv', regiao: 'lv', id: 'LV' + regNr, ids: [regNr, x.Registra_numurs], licenca: x.Registra_numurs, nome: nomeLv(x.Nosaukums),
        forma: x.Komersanta_veids, morada: adr[0].replace(/(\d+[A-Za-zĀ-ž]?)\s*-\s*\d+[A-Za-z]?$/, '$1'), cp: 'LV-' + cpM[1], cidade, lat: null, lng: null, tel: M.telFormatar('lv', t1), email, site: /^https:\/\/[^\s/]+\.[a-z]{2,}/i.test(web) ? web : '',
        ativs, primario: ativs[0], esferas,
        prova: `Reģistrēts Būvkomersantu reģistrā, reģ. Nr. ${x.Registra_numurs}${x.Aktuala_kvalifikacijas_klase && dt >= recente ? `, ${String(x.Aktuala_kvalifikacijas_klase).replace(/\s*klase\s*$/i, '')} kvalifikācijas klase (${dt.slice(0, 4)})` : ''}. Darbības sfēras: ${esferas.slice(0, 3).join('; ').toLowerCase()}`,
        provaUrl: 'https://data.gov.lv/dati/lv/dataset/916d8750-8ad8-4245-bf1a-82c1f4f5b44f', classeEm: dt, servePart: true });
  }
  return out.filter(c => c.tel || c.email);
}

// ── Estónia: e-äriregister (RIK, avaandmed, CC BY 4.0; ficheiro descarregado com o sim do dono, filtrado por mundo-ee-stream.js
// para ee-construcao.jsonl). Só registadas (staatus R), sociedades (OÜ, AS, TÜ, UÜ; fora FIE = empresário em nome individual,
// sucursais e associações), e a atividade PRINCIPAL declarada tem de ser um ofício de construção ou arquitetura.
// O EMTAK vem em duas versões (2 = 2008, 3 = 2025, a da NACE 2.1): 4391 é telhados em 2008 e alvenaria em 2025.
function ofEmtak(a) {
  const v = +a.emtak_versioon, k4 = String(a.emtak_kood || '').slice(0, 4), t = String(a.emtak_tekstina || '');
  if (k4 === '4100' || k4 === '4120') return ['construcao_geral'];
  const k5 = String(a.emtak_kood || '');
  if (k4 === '4321') return /^4321[23]/.test(k5) ? [] : ['eletricistas'];   // 43212 alarmes e 43213 antenas/telecomunicações não são o eletricista da casa
  if (k5.startsWith('43223')) return ['climatizacao_avac'];                  // fogões, fornos e lareiras
  if (k4 === '4322') return k5.startsWith('43221') ? ['climatizacao_avac'] : k5.startsWith('43222') ? ['picheleiros'] : ['picheleiros', 'climatizacao_avac'];
  if (k4 === '4323' && v >= 3) return ['isolamento'];
  if (k4 === '4331') return ['estucadores']; if (k4 === '4332') return ['carpinteiros']; if (k4 === '4333') return ['pavimentos']; if (k4 === '4334') return ['pintores'];
  if (k4 === '4341' && v >= 3) return ['telhados_coberturas']; if (k4 === '4391') return [v >= 3 ? 'pedreiros' : 'telhados_coberturas'];
  if (k4 === '4311') return ['demolicao']; if (k4 === '4312') return ['escavacao'];
  if (k4 === '7111') return ['arquitetura_projetos'];
  return [];
}
// o nome diz um ofício (em estónio) que a empresa não declara: contradição, fica de fora — "Saarte Katused" (telhados) declara alvenaria,
// porque o 43911 mudou de telhados (2008) para alvenaria (2025) e muitos telhadores ficaram com o número antigo
const NOME_EE = [[/KATUS|\bKATE\b|ROOF/, ['telhados_coberturas']], [/MUURIS|MUURI\b|MUURITOO/, ['pedreiros']], [/ELEKT/, ['eletricistas']], [/\bTORU\b|TORUTOO|TORUMEE/, ['picheleiros', 'climatizacao_avac']],
  [/PORAND|PARKETT|PLAAT|PLAADI|FLOOR/, ['pavimentos']], [/MAALR|MAALER|VARVI/, ['pintores']], [/KROHV/, ['estucadores']], [/ARHITEKT/, ['arquitetura_projetos']], [/KAEVE/, ['escavacao']], [/LAMMUT/, ['demolicao']],
  [/KAMIN|\bAHI\b|AHJU|POTTSEP/, ['climatizacao_avac']], [/WOOD|PUIT|PUIDU/, ['carpinteiros', 'construcao_geral']], [/TRANSPORT|\bVEOD\b/, ['escavacao']], [/HALJASTUS|\bAED\b|AIAND|\bILU\b|INVEST|TOOJOU|PERSONAL/, []]];
const contradizEe = (nN, ativs) => NOME_EE.some(([re, s]) => re.test(nN) && !s.some(x => ativs.includes(x)));
// nome à maneira estónia: marca e forma no fim — "osaühing KRIHAN VIIMISTLUS", "OÜ Ideaalkaminad", "aktsiaselts Electrum" → "Krihan Viimistlus OÜ", "Ideaalkaminad OÜ", "Electrum AS"
const FORMAS_EE = [[/^osaühing(?=\s)/i, 'OÜ'], [/^aktsiaselts(?=\s)/i, 'AS'], [/^usaldusühing(?=\s)/i, 'UÜ'], [/^täisühing(?=\s)/i, 'TÜ'], [/^(OÜ|AS|UÜ|TÜ)(?=\s)/, null]];   // \b não vê o "Ü" como letra
const nomeEe = s => {
  let t = String(s || '').trim().replace(/\s+/g, ' ').replace(/[“”„]/g, '"'), forma = (t.match(/\s(OÜ|AS|UÜ|TÜ)$/) || [])[1] || '';
  t = t.replace(/\sosaühing$/i, ' OÜ').replace(/\saktsiaselts$/i, ' AS'); forma = forma || (t.match(/\s(OÜ|AS)$/) || [])[1] || '';
  for (const [re, f] of FORMAS_EE) if (re.test(t)) { forma = f || t.match(re)[1]; t = t.replace(re, '').trim(); break; }
  t = t.replace(/\s(OÜ|AS|UÜ|TÜ)$/, '').replace(/^"(.*)"$/, '$1').trim();
  if (t === t.toUpperCase() && t.length > 3) t = t.split(' ').map(w => w.length <= 3 ? w : w.charAt(0) + w.slice(1).toLowerCase()).join(' ');
  return forma ? `${t} ${forma}` : t;
};
function eeRik() {
  const out = []; let contradiz = 0;
  for (const l of fs.readFileSync(dados('ee-construcao.jsonl'), 'utf8').split('\n')) {
    if (!l.trim()) continue; let r; try { r = JSON.parse(l); } catch (_) { continue; }
    const y = r.yldandmed || {};
    if (y.staatus !== 'R' || !/^(OÜ|AS|TÜ|UÜ)$/.test(y.oiguslik_vorm || '')) continue;
    const ativas = (y.teatatud_tegevusalad || []).filter(a => !a.lopp_kpv), pr = ativas.find(a => a.on_pohitegevusala);
    const ativs0 = pr ? ofEmtak(pr) : []; if (!ativs0.length) continue;   // a atividade principal manda
    const ativs = [...new Set([...ativs0, ...ativas.filter(a => a !== pr).flatMap(ofEmtak)])];
    const nEe = require('./ficha').N(r.nimi || '');
    if (contradizEe(nEe, ativs)) { contradiz++; continue; }
    // 43911 de 2025 (alvenaria) como principal: entre eles há telhadores que ficaram com o número de 2008; só conta se o nome disser alvenaria
    if (+pr.emtak_versioon >= 3 && /^43911/.test(String(pr.emtak_kood)) && !/MUUR|\bKIVI|BETOON/.test(nEe)) { contradiz++; continue; }
    const ctt = (y.sidevahendid || []).filter(s => !s.lopp_kpv), um = liik => (ctt.find(s => s.liik === liik) || {}).sisu || '';
    const tel = M.telFormatar('ee', um('TEL') || um('MOB')), email = (String(um('EMAIL')).toLowerCase().match(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/) || [''])[0];
    const web = String(um('WWW')).trim().split(/[\s,;]+/)[0].replace(/^(?!https?:\/\/)/i, 'https://');
    const ad = (y.aadressid || []).find(a => !a.lopp_kpv) || {}, partes = String(ad.aadress_ads__ads_normaliseeritud_taisaadress || '').split(',').map(s => s.trim()).filter(Boolean);
    if (partes.length < 3 || !ad.postiindeks) continue;
    const mun = partes[1], cidade = /\bvald$/.test(mun) ? partes[2].replace(/\s+(alevik|alev|küla|linn)$/, '') : mun.replace(/\s+linn$/, '');
    out.push({ fonte: 'ee-rik', pais: 'ee', regiao: 'ee', id: 'EE' + r.ariregistri_kood, ids: [String(r.ariregistri_kood)], nome: nomeEe(r.nimi), forma: y.oiguslik_vorm,
      adrCompleta: partes.join(', ').replace(/(\d+[A-Za-z]?)-\d+$/, '$1'), morada: partes[partes.length - 1].replace(/(\d+[A-Za-z]?)-\d+$/, '$1'), cp: String(ad.postiindeks), cidade, lat: null, lng: null, tel, email, site: /^https:\/\/[^\s/]+\.[a-z]{2,}/i.test(web) ? web : '',   // "Rahu tn 46-64" = casa 46, apartamento 64
      ativs, primario: ativs[0],
      prova: `Registreeritud äriregistris (registrikood ${r.ariregistri_kood}), põhitegevusala EMTAK ${pr.emtak_kood} ${String(pr.emtak_tekstina || '').trim()}`,
      provaUrl: 'https://ariregister.rik.ee/est/company/' + r.ariregistri_kood, servePart: true });
  }
  console.log(`[ee-rik] sociedades registadas com atividade principal de construção ${out.length} | fora porque o nome contradiz o ofício ${contradiz}`);
  return out.filter(c => c.tel || c.email);
}

// ── Noruega: Enhetsregisteret (Brønnøysund), por código de atividade NACE ──
// Só AS/ASA (fora ENK = empresário em nome individual), sem falência nem liquidação, e com pelo menos um contacto publicado.
// códigos SN2025 (NACE 2.1), os que o registo usa desde 2025: 43.910 é alvenaria e o telhado passou a 43.410
const NACE_NO = { '43.210': 'eletricistas', '43.221': 'picheleiros', '43.222': 'climatizacao_avac', '43.230': 'isolamento', '43.310': 'estucadores', '43.320': 'carpinteiros',
  '43.330': 'pavimentos', '43.340': 'pintores', '43.410': 'telhados_coberturas', '43.910': 'pedreiros', '43.120': 'escavacao', '43.110': 'demolicao', '41.000': 'construcao_geral',
  '81.300': 'paisagismo_jardins', '71.110': 'arquitetura_projetos', '43.990': 'betao_cimento' };
async function noBrreg() {
  const out = [];
  for (const [kode, ativ] of Object.entries(NACE_NO)) {
    for (let side = 0; side < 50; side++) {
      const j = await getJ(`https://data.brreg.no/enhetsregisteret/api/enheter?naeringskode=${kode}&organisasjonsform=AS,ASA&konkurs=false&underAvvikling=false&underTvangsavviklingEllerTvangsopplosning=false&size=500&page=${side}`, 60000);
      const E = (j._embedded || {}).enheter || [];
      for (const e of E) {
        const tel = M.telFormatar('no', e.telefon || e.mobil), email = String(e.epostadresse || '').trim().toLowerCase(), site = e.hjemmeside || '';
        if (!tel && !email && !site) continue;
        // 43.990 (outra construção especializada) é um saco de tudo: só conta se o nome disser betão
        if (kode === '43.990' && !/BETONG/.test(require('./ficha').N(e.navn || ''))) continue;
        // pintura e vidro partilham o código: o nome decide quem é vidraceiro
        const at = kode === '43.340' && /\bGLASS/.test(require('./ficha').N(e.navn || '')) ? 'vidraceiros' : ativ;
        const a = e.forretningsadresse || e.postadresse || {};
        if (!a.postnummer || !(a.adresse || []).length) continue;
        out.push({ fonte: 'no-brreg', pais: 'no', regiao: 'no', id: 'NO' + e.organisasjonsnummer, ids: [e.organisasjonsnummer], nome: M.nomeBonito(e.navn || ''), forma: e.organisasjonsform.kode,
          morada: (a.adresse || []).join(', '), cp: a.postnummer, cidade: M.nomeBonito(a.kommune || a.poststed || ''), poststed: a.poststed, lat: null, lng: null, tel, email, site,
          ativs: [at], primario: at, nace: `${kode} ${(e.naeringskode1 || {}).beskrivelse || ''}`, ansatte: e.antallAnsatte || 0, stiftet: e.stiftelsesdato || '',
          prova: `Registrert i Enhetsregisteret, org.nr. ${e.organisasjonsnummer}, næringskode ${kode} (${(e.naeringskode1 || {}).beskrivelse || ''})`, provaUrl: 'https://w2.brreg.no/enhet/sok/detalj.jsp?orgnr=' + e.organisasjonsnummer, servePart: true });
      }
      if (E.length < 500 || (j.page && side + 1 >= j.page.totalPages) || (side + 2) * 500 > 10000) break;   // a API só serve os primeiros 10 000
      await dorme(500);
    }
    console.log(`[no-brreg] ${kode} ${ativ} | candidatas ${out.length}`);
  }
  // a mesma empresa em dois códigos: junta as atividades
  const por = new Map(); for (const c of out) { const o = por.get(c.id); if (o) { o.ativs = [...new Set([...o.ativs, ...c.ativs])]; } else por.set(c.id, c); }
  return [...por.values()];
}

(async () => {
  const f = process.argv[2];
  const L = f === 'fr-rge' ? frRge() : f === 'ca-rbq' ? await caRbq() : f === 'ca-on-pocos' ? await caOnPocos() : f === 'us-wa' ? await usWa() : f === 'us-or' ? await usOr() : f === 'us-nyc' ? await usNyc() : f === 'us-nycdob' ? await usNycDob() : f === 'us-ca' ? usCa() : f === 'es-gas' ? esGas() : f === 'es-cat' ? await esCat() : f === 'es-aragon' ? esAragon() : f === 'us-tx' ? await txTdlr() : f === 'us-mn' ? usMn() : f === 'lv-bis' ? await lvBis() : f === 'ee-rik' ? eeRik() : f === 'no-brreg' ? await noBrreg() : null;
  if (!L) { console.log('fonte? fr-rge | ca-rbq | us-wa | us-or | es-cat | no-brreg'); process.exit(1); }
  fs.writeFileSync(D(`mundo-cand-${f}.json`), JSON.stringify(L));
  const c = {}; for (const x of L) c[x.primario] = (c[x.primario] || 0) + 1;
  console.log(`[${f}] candidatas ${L.length} | com telefone ${L.filter(x => x.tel).length} | com email ${L.filter(x => x.email).length} | com site ${L.filter(x => x.site).length}`);
  console.log('  principal:', Object.entries(c).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} ${n}`).join(', '));
})().catch(e => { console.error('ERRO', e.message.slice(0, 300)); process.exit(1); });
