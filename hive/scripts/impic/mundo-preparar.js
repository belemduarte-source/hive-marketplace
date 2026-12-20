// Piloto fora de Portugal: prepara as escolhidas (mundo-escolha-<fonte>.json) para gravar. Sem BD.
// - forma jurídica e atividade no registo oficial (França: SIRENE; fora: empresário em nome individual e sociedades unipessoais, como em PT);
// - site da própria empresa pela regra estrita (do campo site ou do domínio próprio do email);
// - posição pela morada num geocodificador oficial (França: BAN; EUA: Census) ou no Photon, e só se cair na cidade certa;
// - descrição curta e factual na língua do país, com a licença/certificado e o número de registo.
// node mundo-preparar.js <fonte>  → mundo-final-<fonte>.json
const dados = require('./dados');   // ficheiros de dados fora do repositório (IMPIC_DADOS)
const fs = require('fs');
const path = require('path');
const F = require('./ficha');
const M = require('./mundo-lib');
const { km } = require('./geocode');
const D = f => dados(f);
const dorme = ms => new Promise(r => setTimeout(r, ms));
const fonte = process.argv[2];
const L = JSON.parse(fs.readFileSync(D(`mundo-escolha-${fonte}.json`), 'utf8'));
const H = JSON.parse(fs.readFileSync(D('hierarquia.json'), 'utf8')); const nomeAtiv = {}; for (const v of Object.values(H)) Object.assign(nomeAtiv, v.subs);
const getJ = async (u, h = {}) => { for (let i = 0; i < 3; i++) { try { const r = await fetch(u, { headers: { 'User-Agent': 'hivex-fontes/1.0', accept: 'application/json', ...h }, signal: AbortSignal.timeout(30000) }); if (r.status === 429) { await dorme(3000 * (i + 1)); continue; } if (r.ok) return await r.json(); return null; } catch (_) { await dorme(2000); } } return null; };
const igual = (a, b) => { const x = F.N(a).toLowerCase().replace(/\b(st|saint)\b/g, 'saint').replace(/\bste\b/g, 'sainte'), y = F.N(b).toLowerCase().replace(/\b(st|saint)\b/g, 'saint').replace(/\bste\b/g, 'sainte'); return x && y && (x === y || x.startsWith(y + ' ') || y.startsWith(x + ' ')); };

// França: SIRENE (recherche-entreprises.api.gouv.fr, sem chave)
const FORA_NJ = { '1000': 'entrepreneur individuel', '5498': 'EURL (unipersonnelle)', '5720': 'SASU (associé unique)' };
async function sirene(siren) {
  const j = await getJ('https://recherche-entreprises.api.gouv.fr/search?q=' + siren + '&page=1&per_page=1');
  const r = j && (j.results || []).find(x => x.siren === siren);
  if (!r) return { ok: false, motivo: 'não está na SIRENE' };
  if (r.etat_administratif !== 'A') return { ok: false, motivo: 'empresa cessada' };
  if (FORA_NJ[r.nature_juridique]) return { ok: false, motivo: FORA_NJ[r.nature_juridique] };
  if (r.complements && r.complements.est_entrepreneur_individuel) return { ok: false, motivo: 'entrepreneur individuel' };
  return { ok: true, nj: r.nature_juridique, naf: r.activite_principale, efetivo: r.tranche_effectif_salarie, criada: r.date_creation, nome: r.nom_complet };
}
// França: BAN (api-adresse.data.gouv.fr)
async function ban(c) {
  const j = await getJ('https://api-adresse.data.gouv.fr/search/?limit=1&q=' + encodeURIComponent(`${c.morada} ${c.cp} ${c.cidade}`) + (c.cp ? '&postcode=' + c.cp : ''));
  const f = j && j.features && j.features[0]; if (!f) return null;
  const p = f.properties; if (p.score < 0.5 || !/housenumber|street/.test(p.type)) return null;
  return { lat: f.geometry.coordinates[1], lng: f.geometry.coordinates[0], fonte: 'ban-' + p.type, cidade: p.city };
}
// Espanha: a morada do RASIC vem como "Carrer VENTALLO núm. 48, pis Baix": número depois de "núm." e sem andar/porta/local
// (o registo nacional abrevia: "CL SIGFRIDO Nº 46", "AV AVDA. ESPERANZA DE TRIANA, 51 BAJO LOCAL", "CR./ RECALDE 36")
const ABR_ES = [[/^\s*(CL|C\/|CALLE|C\.)\s*\.?\/?\s*/i, 'Calle '], [/^\s*(AV|AVDA|AVENIDA)\s*\.?\s*(AVDA\.?\s*)?/i, 'Avenida '], [/^\s*(CR|CTRA|CRTA|CARRETERA)\s*\.?\/?\s*/i, 'Carretera '],
  [/^\s*(PZ|PZA|PL|PLAZA)\s*\.?\s*/i, 'Plaza '], [/^\s*(PS|PSO|PASEO)\s*\.?\s*/i, 'Paseo '], [/^\s*(RD|RDA|RONDA)\s*\.?\s*/i, 'Ronda ']];
function moradaEs(m) {
  let s = String(m || '').replace(/,?\s*\b(pis|planta|plta|porta|puerta|pta|local|lonja|lonj|bajos?|bj|baix|esc\.?|escala|escalera|nave|naus?|dcha|izq|izqda|derecha|izquierda)\b.*$/i, '');
  const num = (s.match(/n[úu]m\.?\s*(\d+)|n[º°o]\.?\s*(\d+)/i) || []).slice(1).find(Boolean) || (s.replace(/\bkm\.?\s*[\d,.]+/i, '').match(/\b(\d+)\b/) || [])[1];
  s = s.replace(/\s*(n[úu]m\.?|n[º°]\.?)\s*/gi, ' ').replace(/\b\d+º\s*[A-Z]?\b/g, '');
  for (const [re, t] of ABR_ES) if (re.test(s)) { s = s.replace(re, t); break; }
  s = s.replace(/,\s*$/, '').replace(/\s+/g, ' ').trim();
  const semNum = s.replace(new RegExp('[,\\s]*\\b' + (num || 'x') + '\\b.*$'), '').trim();   // a rua sem o número (e sem o que vem depois)
  return { rua: M.nomeBonito(s), ruaSemNum: M.nomeBonito(semNum || s), num };
}
// Catalunha: geocodificador do ICGC (Institut Cartogràfic i Geològic de Catalunya, sem chave), com o número de portal exato
async function icgc(c) {
  const { rua, num } = moradaEs(c.morada);
  const j = await getJ('https://eines.icgc.cat/geocodificador/cerca?size=3&text=' + encodeURIComponent(`${rua}, ${c.cidade}`));
  for (const f of (j && j.features) || []) {
    const p = f.properties || {};
    if (p.layer !== 'address' || !igual(p.municipi || '', c.cidade)) continue;
    if (num && String(p.portal) !== num) continue;
    return { lat: f.geometry.coordinates[1], lng: f.geometry.coordinates[0], fonte: 'icgc-portal', cidade: p.municipi, etiqueta: p.etiqueta };
  }
  return null;
}
// Espanha: CartoCiudad (geocodificador oficial, sem chave); só portal com o mesmo número e o município certo
async function cartociudad(c) {
  const { ruaSemNum, num } = moradaEs(c.morada);
  // sem o código postal: com ele, o CartoCiudad baralha os números e devolve outro portal da mesma rua
  const j = await getJ('https://www.cartociudad.es/geocoder/api/geocoder/find?q=' + encodeURIComponent(num ? `${ruaSemNum}, ${num}, ${c.cidade}` : `${ruaSemNum}, ${c.cidade}`));
  if (!j || j.lat == null || !igual(j.muni || '', c.cidade)) return null;
  if (j.type !== 'portal' || (num && String(j.portalNumber) !== num)) return null;
  return { lat: j.lat, lng: j.lng, fonte: 'cartociudad-portal', cidade: j.muni };
}
// Noruega: Geonorge (Kartverket, sem chave), pela primeira linha da morada e o código postal
async function geonorge(c) {
  const j = await getJ('https://ws.geonorge.no/adresser/v1/sok?treffPerSide=1&sok=' + encodeURIComponent(String(c.morada).split(',')[0]) + '&postnummer=' + c.cp);
  const a = j && (j.adresser || [])[0]; if (!a || !a.representasjonspunkt) return null;
  return { lat: a.representasjonspunkt.lat, lng: a.representasjonspunkt.lon, fonte: 'geonorge-adresse', cidade: a.kommunenavn };
}
// EUA: Census geocoder (público, sem chave)
async function census(c) {
  const u = `https://geocoding.geo.census.gov/geocoder/locations/address?street=${encodeURIComponent(c.morada)}&city=${encodeURIComponent(c.cidade)}&state=${c.estado || 'WA'}&zip=${c.cp}&benchmark=Public_AR_Current&format=json`;
  const j = await getJ(u); const m = j && j.result && j.result.addressMatches && j.result.addressMatches[0]; if (!m) return null;
  return { lat: m.coordinates.y, lng: m.coordinates.x, fonte: 'census-rua', cidade: (m.addressComponents || {}).city || '' };
}
// Photon (Québec e o resto): só casa/rua no país e na cidade certos. É só recurso: se falhar 3 vezes seguidas (serviço em baixo),
// deixa de se usar nesta corrida e essas moradas ficam sem pino (de fora), em vez de esperar 90 s por cada uma
let photonFalhas = 0;
async function photon(c, pais, estado) {
  if (photonFalhas >= 3) return null;
  let j = null;
  try { const r = await fetch('https://photon.komoot.io/api/?limit=3&q=' + encodeURIComponent(c.adrCompleta || `${c.morada}, ${c.cidade}`), { headers: { 'User-Agent': 'hivex-fontes/1.0' }, signal: AbortSignal.timeout(12000) });
    if (r.ok) { j = await r.json(); photonFalhas = 0; } else if (r.status >= 500) photonFalhas++; }
  catch (_) { if (++photonFalhas === 3) console.log(`[${fonte}] Photon em baixo: sem recurso a ele nesta corrida`); }
  for (const f of (j && j.features) || []) {
    const p = f.properties; if ((p.countrycode || '').toLowerCase() !== pais || !/house|street/.test(p.type)) continue;
    if (estado && !estado.test(p.state || '')) continue;
    if (!igual(p.city || p.locality || p.district || '', c.cidade) && !(c.cp && p.postcode && p.postcode.replace(/\s/g, '') === c.cp.replace(/\s/g, ''))) continue;
    return { lat: f.geometry.coordinates[1], lng: f.geometry.coordinates[0], fonte: 'photon-' + p.type, cidade: p.city || '' };
  }
  return null;
}
// Estónia: In-ADS (Maa-amet, serviço oficial de moradas, sem chave): o ponto do edifício. Só se bater o número da porta (ou o nome da
// casa, no campo) e a terra ou o código postal
async function inads(c) {
  const j = await getJ('https://inaadress.maaamet.ee/inaadress/gazetteer?results=5&appartment=0&address=' + encodeURIComponent(c.adrCompleta || `${c.morada}, ${c.cidade}`));
  const num = (String(c.morada).match(/\s(\d+[a-z]?(?:\/\d+[a-z]?)*)$/i) || [])[1];
  for (const a of (j && j.addresses) || []) {
    const lat = +a.viitepunkt_b, lng = +a.viitepunkt_l; if (!lat || !lng || !/HOONE|KATASTRI/.test(a.liikVal || '')) continue;
    if (num ? String(a.aadress_nr || '').toLowerCase() !== num.toLowerCase() : !igual(a.nimi || a.vaikekoht || '', c.morada)) continue;
    if (String(a.sihtnumber || '') !== c.cp && ![a.omavalitsus, a.asustusyksus].some(t => igual(String(t || '').replace(/\s+(linn|alevik|alev|küla|vald)$/, ''), c.cidade))) continue;
    return { lat, lng, fonte: /HOONE/.test(a.liikVal) ? 'inads-edificio' : 'inads-terreno', cidade: c.cidade };
  }
  return null;
}
// Nominatim (OpenStreetMap): recurso quando o Photon não responde. Um pedido de cada vez, com 1,2 s entre eles (regras do serviço)
let filaNominatim = Promise.resolve();
function nominatim(c, pais) {
  const pedido = filaNominatim.then(async () => { await dorme(1200);
    const j = await getJ('https://nominatim.openstreetmap.org/search?format=jsonv2&addressdetails=1&limit=3&countrycodes=' + pais + '&street=' + encodeURIComponent(c.morada) + '&city=' + encodeURIComponent(c.cidade) + (c.estado ? '&state=' + c.estado : ''), { 'User-Agent': 'hivex-fontes/1.0 (https://hivex.pt)' });
    const num = (String(c.morada).match(/(?:^|\s)(\d+[a-z]?)\b/i) || [])[1];
    for (const f of Array.isArray(j) ? j : []) { const a = f.address || {}, casa = !!a.house_number, rua = !!a.road;
      if (!casa && f.addresstype !== 'road') continue;
      if (casa && num && String(a.house_number).toLowerCase() !== num.toLowerCase()) continue;
      if (![a.city, a.town, a.village, a.municipality, a.suburb].some(t => igual(String(t || ''), c.cidade)) && String(a.postcode || '').replace(/\s/g, '') !== String(c.cp || '').replace(/\s/g, '')) continue;
      if (rua || casa) return { lat: +f.lat, lng: +f.lon, fonte: 'nominatim-' + (casa ? 'house' : 'street'), cidade: c.cidade }; }
    return null; });
  filaNominatim = pedido.catch(() => null); return pedido;
}
// Canadá: a morada da RBQ traz a cidade no fim ("8322 RUE DE L'AUNIS MONTRÉAL"); tira-se para guardar e para geocodificar
function ruaSemCidade(c) {
  const p = String(c.morada || '').trim().split(/\s+/), k = F.N(c.cidade).split(' ').filter(Boolean);
  if (k.length && F.N(p.slice(-k.length).join(' ')) === k.join(' ')) return p.slice(0, -k.length).join(' ');
  return c.morada;
}
// Canadá: geolocalização oficial do NRCan (geogratis.gc.ca, sem chave); só se o título repetir o número da porta e a cidade
async function nrcan(c) {
  const rua = ruaSemCidade(c), num = (rua.match(/^\s*(\d+)/) || [])[1];
  const j = await getJ('https://geogratis.gc.ca/services/geolocation/en/locate?q=' + encodeURIComponent(`${rua}, ${c.cidade}, ${c.estado || 'QC'}`));
  for (const f of (Array.isArray(j) ? j : [])) {
    if (!/Street|Address/.test(f.type || '')) continue;
    const t = F.N(f.title || '');
    if (num && !t.startsWith(num + ' ')) continue;
    if (!t.includes(F.N(c.cidade))) continue;
    return { lat: f.geometry.coordinates[1], lng: f.geometry.coordinates[0], fonte: 'nrcan-' + (f.qualifier || '').toLowerCase().replace(/_position/, ''), cidade: c.cidade };
  }
  return null;
}
function descricao(c, ex) {
  const at = c.ativs.map(s => nomeAtiv[s] || s).join(', ');
  if (c.pais === 'fr') return `Entreprise certifiée RGE (Reconnu Garant de l'Environnement) : ${c.prova}. SIREN ${c.siret.slice(0, 9)}. Source : liste officielle des entreprises RGE (ADEME). Siège à ${c.cidade}.`;
  if (c.fonte === 'ca-rbq') return `Entrepreneur titulaire de la licence RBQ ${c.licenca}, en vigueur (sous-catégories ${c.prova.replace(/^Licence RBQ \S+ \(|\)$/g, '')}). NEQ ${c.ids[1]}. Source : registre des licences de la Régie du bâtiment du Québec. Établi à ${c.cidade}.`;
  if (c.fonte === 'ca-on-pocos') return `${c.prova}. Source: Ontario Data Catalogue (Open Government Licence – Ontario). Based in ${c.cidade}, ON.`;
  if (c.fonte === 'us-wa') return `${c.prova}. UBI ${c.ids[1]}. Source: Washington State Department of Labor & Industries contractor register. Based in ${c.cidade}, WA.`;
  if (c.fonte === 'us-or') return `${c.prova}. Source: Oregon Construction Contractors Board. Based in ${c.cidade}, OR.`;
  if (c.fonte === 'us-nyc') return `${c.prova}. Source: NYC Open Data, Issued Licenses. Based in ${c.cidade}, NY.`;
  if (c.fonte === 'us-nycdob') return `${c.prova}. Source: NYC Open Data, Department of Buildings License Info. Based in ${c.cidade}, NY.`;
  if (c.fonte === 'us-ca') return `${c.prova}. Source: California Contractors State License Board (CSLB) license master list. Based in ${c.cidade}, CA.`;
  if (c.fonte === 'us-tx') return `${c.prova}. Source: Texas Department of Licensing and Regulation (TDLR) licence file. Based in ${c.cidade}, TX.`;
  if (c.fonte === 'us-mn') return `${c.prova}. Source: Minnesota Department of Labor and Industry licence export. Based in ${c.cidade}, MN.`;
  if (c.fonte === 'es-cat') return `${c.prova}. CIF ${c.ids[0]}. Fuente: Registre d'Agents de la Seguretat Industrial de Catalunya (RASIC), Generalitat de Catalunya. Sede en ${c.cidade}.`;
  if (c.fonte === 'no-brreg') return `${c.prova}. Kilde: Enhetsregisteret (Brønnøysundregistrene). Forretningsadresse i ${c.cidade}.`;
  if (c.fonte === 'lv-bis') return `${c.prova}. Uzņēmuma reģ. Nr. ${c.ids[0]}. Avots: Būvkomersantu reģistrs (Būvniecības informācijas sistēma), data.gov.lv. Adrese: ${c.cidade}.`;
  if (c.fonte === 'ee-rik') return `${c.prova}. Allikas: e-äriregister (RIK avaandmed). Aadress: ${c.cidade}.`;
  if (c.fonte === 'es-gas') return `${c.prova}. CIF ${c.ids[0]}. Fuente: Registro Integrado Industrial, Ministerio de Industria y Turismo (empresas instaladoras de gas). Sede en ${c.cidade}.`;
  if (c.fonte === 'es-aragon') return `${c.prova}. CIF ${c.ids[0]}. Fuente: Gobierno de Aragón, Registro de Empresas Instaladoras y Mantenedoras (Aragón Open Data). Sede en ${c.cidade}.`;
  throw new Error('sem descrição para a fonte ' + c.fonte + ' (' + at + ')');   // nunca a lista de ofícios em português no lugar da licença
}
const TAG = { 'fr-rge': 'registo RGE', 'ca-rbq': 'registo RBQ', 'us-wa': 'licença L&I', 'us-or': 'licença CCB', 'us-nyc': 'licença DCWP', 'us-ca': 'licença CSLB', 'us-tx': 'licença TDLR', 'us-mn': 'licença DLI Minnesota', 'us-nycdob': 'licença DOB NYC', 'ca-on-pocos': 'licença poços Ontário', 'lv-bis': 'registo BIS Letónia', 'ee-rik': 'registo RIK Estónia', 'es-gas': 'registo RII gás', 'es-cat': 'registo RASIC', 'es-aragon': 'registo instaladores Aragão', 'no-brreg': 'registo Brønnøysund' };
// email/site de grande grupo → fora (generalista); email do certificador ou da ordem → não é canal da empresa
const GRUPO_DOM = /(^|\.|@)(vinci|vinci-construction|eiffage|bouygues|bouygues-construction|spie|engie|dalkia|bureauveritas|veritas|socotec|apave|dekra|edf|idex|fayat|colas|eurovia)\./;
const EMAIL_CERT = /@(qualifelec|qualit-?enr|qualibat|opqibi|cnoa|certibat|cerqual|afnor)\./;
const FORA_MAO = new Set(fs.existsSync(D('mundo-fora.json')) ? JSON.parse(fs.readFileSync(D('mundo-fora.json'), 'utf8')).map(x => x.id) : []);   // revisão à mão
// o que já foi preparado para esta fonte (mundo-prep-<fonte>.json e a última mundo-final): a mesma ficha com os mesmos contactos
// não volta aos geocodificadores; só o ofício e as lacunas vêm da escolha nova
const CACHE = new Map();
if (fs.existsSync(D(`mundo-prep-${fonte}.json`))) for (const [id, r] of Object.entries(JSON.parse(fs.readFileSync(D(`mundo-prep-${fonte}.json`), 'utf8')))) CACHE.set(id, r);
if (fs.existsSync(D(`mundo-final-${fonte}.json`))) for (const r of JSON.parse(fs.readFileSync(D(`mundo-final-${fonte}.json`), 'utf8'))) if (!CACHE.has(r.idRegisto)) CACHE.set(r.idRegisto, { row: r });
// ANTES=<escolha da passagem anterior>: o que lá estava e não chegou à mundo-final já foi tentado e ficou de fora (o motivo está no log dessa passagem)
if (process.env.ANTES && fs.existsSync(D(process.env.ANTES))) for (const c of JSON.parse(fs.readFileSync(D(process.env.ANTES), 'utf8')))
  if (!CACHE.has(c.id)) CACHE.set(c.id, { fora: `${c.nome}: já tentada, ficou de fora na passagem anterior`, k: 'fora na passagem anterior', contactos: `${c.tel}|${c.email || ''}`, chave: `${c.nome}|${c.cidade}|${c.cp || ''}` });
// o mesmo número de registo pode ter vários estabelecimentos (FR: vários SIRET por SIREN; WA: várias licenças por UBI): a cache só
// serve para a mesma ficha (nome, cidade e código postal), senão um pino de Toulouse ia parar a uma escolha de Nantes
const chaveDe = c => `${c.nome}|${c.cidade}|${c.cp || ''}`;
const daCache = c => {
  const a = CACHE.get(c.id); if (!a) return null;
  if (a.fora) return a.contactos === `${c.tel}|${c.email || ''}` && a.chave === chaveDe(c) && (!a.morada || a.morada === c.morada) ? a : null;   // morada corrigida: tenta outra vez
  const r = a.row, e = EMAIL_CERT.test(c.email || '') ? '' : (c.email || '');
  if (r.name !== c.nome || r.city !== c.cidade || (r.postal_code || '') !== (c.cp || '')) return null;
  if ((r.phone || '') !== (c.tel || '') || (r.email || '') !== e) return null;   // contactos mudaram (ex.: email de terceiros tirado): prepara de novo
  const sectors = c.ativs.slice(0, 3);
  return { row: { ...r, sector: c.primario, sectors: sectors.includes(c.primario) ? sectors : [c.primario, ...sectors.slice(0, 2)], fecha: c.fecha, description: descricao(c, r.legal), address: /^(es|ca)$/.test(c.pais) ? r.address : M.nomeBonito(c.morada) }, cache: true };   // em ES e CA a morada vem do geocodificador
};
// uma ficha: devolve { row } ou { fora: motivo }
async function preparar(c) {
    const ant = daCache(c); if (ant) return ant;
    const chave = chaveDe(c), contactos = `${c.tel}|${c.email || ''}`, morada = c.morada;   // antes de prepararNova, que pode mudar c (morada, email)
    const r = await prepararNova(c);
    if (r.fora) Object.assign(r, { contactos, chave, morada });
    return r;
}
async function prepararNova(c) {
    if (FORA_MAO.has(c.id)) return { fora: `${c.nome}: revisão à mão`, k: 'revisão à mão' };
    if (GRUPO_DOM.test(c.email || '') || GRUPO_DOM.test(M.dominioDe(c.site || ''))) return { fora: `${c.nome}: grande grupo (${(c.email || '').split('@')[1] || M.dominioDe(c.site)})`, k: 'grande grupo' };
    if (EMAIL_CERT.test(c.email || '')) c.email = '';
    let leg = { ok: true };
    if (c.pais === 'fr') { leg = await sirene(c.siret.slice(0, 9)); await dorme(350); }
    if (!leg.ok) return { fora: `${c.nome}: ${leg.motivo}`, k: leg.motivo };
    // site: o declarado ou o do domínio próprio do email
    let website = '', siteMotivo = '';
    const dom = c.site ? M.dominioDe(c.site) : (c.email && !F.FREEMAIL.has(c.email.split('@')[1]) ? c.email.split('@')[1] : '');
    if (dom) { const s = await M.siteDaEmpresa(dom, c.nome, c.ids, { cidade: c.cidade, tel: c.tel }); if (s.ok) website = s.url; else siteMotivo = s.motivo; }
    // posição
    let pos = null;
    if (c.pais === 'fr') { pos = await ban(c); if (pos && c.lat != null && km(pos.lat, pos.lng, c.lat, c.lng) > 3) pos = null; if (!pos && c.lat != null) pos = { lat: c.lat, lng: c.lng, fonte: 'ademe' }; }
    else if (c.pais === 'us' && (c.fonte === 'us-nyc' || c.fonte === 'us-nycdob')) pos = c.lat != null ? { lat: c.lat, lng: c.lng, fonte: 'nyc-registo' } : null;   // ponto do próprio registo da cidade (edifício)
    else if (c.pais === 'us') { pos = await census(c); if (!pos) pos = await photon(c, 'us', { WA: /Washington/, OR: /Oregon/, CA: /California/, TX: /Texas/, MN: /Minnesota/ }[c.estado || 'WA']); if (!pos && photonFalhas > 0) pos = await nominatim(c, 'us'); }
    else if (c.pais === 'es') { pos = (c.regiao === 'es-cat' || /CATALU/i.test(c.ccaa || '')) ? await icgc(c) : null; if (!pos) pos = await cartociudad(c); if (pos) c.morada = pos.etiqueta ? pos.etiqueta.replace(/,\s*[^,]+$/, '') : moradaEs(c.morada).rua; }
    else if (c.pais === 'no') pos = await geonorge(c);
    else if (c.pais === 'ee') pos = await inads(c);   // Estónia: serviço oficial de moradas (ponto do edifício)
    else if (c.pais === 'lv') { pos = await photon(c, 'lv', null); if (!pos && photonFalhas > 0) pos = await nominatim(c, 'lv'); }   // Letónia: Photon (ou Nominatim, se ele estiver em baixo), na cidade certa ou no mesmo código postal
    else if (c.pais === 'ca') { pos = await nrcan(c); if (!pos) pos = await photon(c, 'ca', c.estado === 'ON' ? /Ontario/ : /Qu[ée]bec/); if (pos) c.morada = ruaSemCidade(c); }
    await dorme(400);
    if (!pos) return { fora: `${c.nome}: morada sem posição fiável (${c.morada}, ${c.cidade})`, k: 'morada sem posição fiável' };
    const emailProprio = c.email && !F.FREEMAIL.has(c.email.split('@')[1]);
    const conf = (website || emailProprio) ? 3 : 2;
    const sectors = c.ativs.slice(0, 3);
    return { row: { fonte, pais: c.pais, idRegisto: c.id, name: c.nome, sector: c.primario, sectors: sectors.includes(c.primario) ? sectors : [c.primario, ...sectors.slice(0, 2)],
      nif: c.id, address: M.nomeBonito(c.morada), postal_code: c.cp, city: c.cidade, country: c.pais, email: c.email || '', phone: c.tel, website, siteMotivo,
      tags: [TAG[fonte]], description: descricao(c, leg), lat: pos.lat, lng: pos.lng, geo: pos.fonte, confidence: conf, fecha: c.fecha, legal: leg, provaUrl: c.provaUrl } };
}
// CONC fichas em paralelo (cada uma com as suas pausas); uma falha numa ficha não pára as outras
(async () => {
  const CONC = +(process.env.CONC || 1), res = new Array(L.length);
  let prox = 0, feitas = 0;
  const trabalhador = async () => { for (;;) { const i = prox++; if (i >= L.length) return;
    try { res[i] = await preparar(L[i]); } catch (e) { res[i] = { fora: `${L[i].nome}: erro ${e.message.slice(0, 60)}`, k: 'erro' }; }
    if (++feitas % 100 === 0) console.log(`[${fonte}] ${feitas}/${L.length} ${new Date().toISOString().slice(11, 19)}`); } };
  await Promise.all(Array.from({ length: CONC }, trabalhador));
  const out = res.filter(r => r && r.row).map(r => r.row), fora = res.filter(r => r && r.fora);
  fs.writeFileSync(D(`mundo-final-${fonte}.json`), JSON.stringify(out, null, 1));
  const prep = Object.fromEntries(CACHE); L.forEach((c, i) => { if (res[i]) prep[c.id] = res[i].row ? { row: res[i].row } : res[i]; });
  fs.writeFileSync(D(`mundo-prep-${fonte}.json`), JSON.stringify(prep));
  const porMotivo = {}; for (const f of fora) porMotivo[f.k] = (porMotivo[f.k] || 0) + 1;
  console.log(`[${fonte}] escolhidas ${L.length} | prontas ${out.length} (da cache ${res.filter(r => r && r.cache).length}) | com site validado ${out.filter(x => x.website).length} | fora ${fora.length} ${JSON.stringify(porMotivo)}`);
  if (L.length <= 60) {
    for (const f of fora) console.log('  FORA:', f.fora);
    for (const x of out) console.log('  ', x.name.slice(0, 36).padEnd(36), '|', x.sector.padEnd(18), '|', x.city.slice(0, 16).padEnd(16), '|', x.geo.padEnd(15), '|', x.website || '(' + (x.siteMotivo || 'sem domínio') + ')', '|', x.legal && x.legal.nj ? 'NJ ' + x.legal.nj + ' NAF ' + x.legal.naf : '');
  }
})().catch(e => { console.error('ERRO', e.message.slice(0, 300)); process.exit(1); });
