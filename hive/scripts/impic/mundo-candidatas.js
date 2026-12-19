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
  const L = f === 'fr-rge' ? frRge() : f === 'ca-rbq' ? await caRbq() : f === 'us-wa' ? await usWa() : f === 'us-or' ? await usOr() : f === 'us-nyc' ? await usNyc() : f === 'us-ca' ? usCa() : f === 'es-gas' ? esGas() : f === 'es-cat' ? await esCat() : f === 'no-brreg' ? await noBrreg() : null;
  if (!L) { console.log('fonte? fr-rge | ca-rbq | us-wa | us-or | es-cat | no-brreg'); process.exit(1); }
  fs.writeFileSync(D(`mundo-cand-${f}.json`), JSON.stringify(L));
  const c = {}; for (const x of L) c[x.primario] = (c[x.primario] || 0) + 1;
  console.log(`[${f}] candidatas ${L.length} | com telefone ${L.filter(x => x.tel).length} | com email ${L.filter(x => x.email).length} | com site ${L.filter(x => x.site).length}`);
  console.log('  principal:', Object.entries(c).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} ${n}`).join(', '));
})().catch(e => { console.error('ERRO', e.message.slice(0, 300)); process.exit(1); });
