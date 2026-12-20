// Peças comuns das fontes fora de Portugal: telefones por país, nomes (palavras distintivas em várias línguas),
// site da própria empresa (regra estrita), lacunas a ≤ 10 km pela grelha agregada e forma de escrever os nomes.
const dados = require('./dados');   // ficheiros de dados fora do repositório (IMPIC_DADOS)
const fs = require('fs');
const path = require('path');
const F = require('./ficha');
const { km } = require('./geocode');
const D = f => dados(f);

// ── telefones ─────────────────────────────────────────────────────────
// número nacional significativo por país (sem indicativo nem 0 inicial) e quantos dígitos usar para comparar
// n = algarismos do número nacional; min = mais curto aceite (Estónia: fixos de 7, móveis de 8); k = quantos algarismos do fim
// servem para casar telefones na BD (por omissão n)
const TEL = { fr: { cc: '33', n: 9 }, es: { cc: '34', n: 9 }, us: { cc: '1', n: 10 }, ca: { cc: '1', n: 10 }, no: { cc: '47', n: 8 }, lv: { cc: '371', n: 8 }, ee: { cc: '372', n: 8, min: 7, k: 7 } };
function telNacional(pais, s) {
  const t = TEL[pais]; let d = String(s || '').replace(/\D/g, '');
  if (!t || !d) return '';
  if (d.startsWith('00' + t.cc)) d = d.slice(2 + t.cc.length); else if (d.length > t.n && d.startsWith(t.cc)) d = d.slice(t.cc.length);
  if (d.length === t.n + 1 && d.startsWith('0')) d = d.slice(1);
  return d.length >= (t.min || t.n) && d.length <= t.n ? d : '';
}
const telChave = (pais, s) => { const d = telNacional(pais, s), t = TEL[pais]; return d ? d.slice(-(t.k || t.n)) : ''; };   // para casar na BD
function telFormatar(pais, s) {
  const d = telNacional(pais, s); if (!d) return '';
  if (pais === 'fr') return `+33 ${d[0]} ${d.slice(1, 3)} ${d.slice(3, 5)} ${d.slice(5, 7)} ${d.slice(7)}`;
  if (pais === 'es') return `+34 ${d.slice(0, 3)} ${d.slice(3, 5)} ${d.slice(5, 7)} ${d.slice(7)}`;
  if (pais === 'us' || pais === 'ca') return `+1 ${d.slice(0, 3)}-${d.slice(3, 6)}-${d.slice(6)}`;
  if (pais === 'no') return `+47 ${d.slice(0, 2)} ${d.slice(2, 4)} ${d.slice(4, 6)} ${d.slice(6)}`;
  if (pais === 'lv' && /^[26]/.test(d)) return `+371 ${d.slice(0, 2)} ${d.slice(2, 5)} ${d.slice(5)}`;   // Letónia: 2xxxxxxx móvel, 6xxxxxxx fixo
  if (pais === 'ee') return d.length === 7 ? `+372 ${d.slice(0, 3)} ${d.slice(3)}` : `+372 ${d.slice(0, 4)} ${d.slice(4)}`;   // Estónia: fixo 7, móvel 7–8
  return '';
}

// ── nomes ─────────────────────────────────────────────────────────────
// palavras que não distinguem uma empresa: formas jurídicas, ofícios e palavras de ligação em PT/FR/EN/ES/NO
const GEN = new Set(('LDA LIMITADA SA SAS SASU SARL EURL SNC SCI ETS ETABLISSEMENTS ENTREPRISE ENTREPRISES SOCIETE STE GROUPE BATIMENT BATIMENTS ' +
  'RENOVATION RENOVATIONS CONSTRUCTION CONSTRUCTIONS TRAVAUX SERVICES SERVICE ISOLATION CHAUFFAGE PLOMBERIE ELECTRICITE ELEC MENUISERIE ' +
  'COUVERTURE CHARPENTE ENERGIE ENERGIES HABITAT CONFORT SOLUTIONS SOLUTION FRANCE THERMIQUE CLIMATISATION FENETRES MAISON ' +
  'LLC INC CORP CORPORATION CO COMPANY LTD LIMITED LLP LP CONTRACTING CONTRACTOR CONTRACTORS HOME HOMES BUILDERS BUILDING ROOFING PLUMBING ' +
  'ELECTRIC ELECTRICAL HEATING COOLING AIR HVAC PAINTING LANDSCAPING REMODELING GENERAL NORTHWEST PACIFIC WASHINGTON THE AND OF ' +
  'SL SLU SOCIEDAD LIMITADA INSTALACIONES INSTALACION CONSTRUCCIONES SERVICIOS GRUPO REFORMAS ELECTRICIDAD FONTANERIA CLIMATIZACION ' +
  'LTEE LIMITEE INC ENR CANADA QUEBEC AS ASA ENK BYGG ELEKTRO ROR VVS OG MALER TOMRER ' +
  'RENOV RENO BAT ENERGY SOLAR SOLAIRE CLIM FROID GAZ ARCHITECTE ARCHITECTES ARCHITECTURE ARCHI BUREAU ETUDES ETUDE AGENCE INGENIERIE STORE STORES ' +
  'TOITURE TOITURES MENUISERIES ISOLATIONS SUD NORD OUEST EST CENTRE AZUR COTE PROVENCE ALPES ATLANTIQUE INTER EXPERT EXPERTS PRO PLUS ' +
  'FLOORING FLOORS FLOOR GARAGE DOORS DOOR TILE TILES STONE CONCRETE DRYWALL PAINTERS LANDSCAPE LANDSCAPES GARDENER GARDENERS CABINETRY CABINETS ' +
  'CUSTOM MASTER RESIDENTIAL RESD SERV GLASS WINDOWS SIDING MECHANICAL SYSTEMS SYS QUALITY PREMIER ELITE ALLIANCE EVERGREEN CASCADE SOUND PUGET ' +
  'RAINIER VALLEY CONSTRUCTION REMODEL BUILD SONS BROTHERS FAMILY CLIMA CALOR TERMO OUTLET COMFORT HOME INDUSTRIAL INDUSTRIES INDUSTRIE INDUSTRIEL ' +
  'EXCAVATION MACONNERIE PAYSAGISTE PAYSAGE AMENAGEMENT PAVAGE SECURITE PORTES GYPSE JOINTS PLANCHER COUVREUR ARTISANS FILS FRERES ' +
  'DE DES DU LA LE LES ET EN Y DEL EL LOS LAS DA DO DOS DAS E').split(' '));
const distintivas = nome => F.N(nome).split(' ').filter(p => p.length >= 4 && !GEN.has(p));
const marca = nome => { const p = distintivas(nome)[0]; return p && p.length >= 5 ? p : null; };
const MAIUS = new Set(['SA', 'SAS', 'SASU', 'SARL', 'EURL', 'SNC', 'SCI', 'LLC', 'INC', 'LLP', 'LP', 'SL', 'SLU', 'AS', 'ASA', 'HVAC', 'RGE', 'II', 'III', 'USA']);
const MINUS = new Set(['de', 'des', 'du', 'la', 'le', 'les', 'et', 'and', 'of', 'the', 'y', 'del', 'el', 'og', 'à', 'au', 'aux', 'en']);
function nomeBonito(s) {
  const t = String(s || '').trim().replace(/(\s*-)+\s*$/, '').replace(/\s+/g, ' ');   // sem hífenes soltos no fim ("Pujol Clima SL - -")
  if (t !== t.toUpperCase()) return t;   // já vem com maiúsculas e minúsculas: respeitar
  return t.toLowerCase().split(' ').map((w, i) => {
    const u = w.toUpperCase().replace(/[.,]/g, '');
    if (MAIUS.has(u)) return w.toUpperCase();
    if (i > 0 && MINUS.has(w)) return w;
    return w.replace(/(^|[^\p{L}])(\p{L})/gu, (m, a, b) => a + b.toUpperCase());   // depois de qualquer sinal: iniciais (E.G.), hífen, apóstrofo
  }).join(' ');
}

// ── site da própria empresa (regra estrita, como site-valida.js) ─────
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36';
// portais, redes e organismos de certificação/ordens: nunca são o site da empresa (a lista RGE às vezes traz o site do certificador)
const PORTAIS = /(^|\.)(facebook|instagram|linkedin|google|pagesjaunes|yelp|houzz|bbb|angi|homeadvisor|thumbtack|wix|wixsite|jimdo|business\.site|sites\.google|travaux|habitatpresto|quotatis|paginasamarillas|gulesider|1881|proff|yellowpages|canpages|411|mapquest|qualibat|qualit-enr|qualitenr|qualifelec|opqibi|architectes|cnoa|ordre-architectes|france-renov|faire\.gouv|ademe|certibat|cerqual|afnor|rbq\.gouv|cmeq|cmmtq|lni\.wa|ppf)\./;
const dominioDe = u => { const s = String(u || '').trim().replace(/^(https?:\/\/)+(https?:\/\/)/i, '$2'); try { return new URL(/^https?:/i.test(s) ? s : 'http://' + s).hostname.replace(/^www\./, '').toLowerCase(); } catch (_) { return ''; } };
async function siteDaEmpresa(url, nome, ids = []) {
  const dom = dominioDe(url); if (!dom) return { ok: false, motivo: 'sem-dominio' };
  if (PORTAIS.test(dom)) return { ok: false, motivo: 'portal-ou-rede-social' };
  const pal = distintivas(nome), rot = F.N(dom.split('.')[0]).replace(/\s/g, '');
  for (const u of ['https://www.' + dom, 'https://' + dom, 'http://' + dom]) {
    try {
      const r = await fetch(u, { redirect: 'follow', signal: AbortSignal.timeout(15000), headers: { 'User-Agent': UA, accept: 'text/html' } });
      if (!r.ok || !/html/i.test(r.headers.get('content-type') || '')) continue;
      const h = (await r.text()).slice(0, 500000), txt = F.N(h.replace(/<[^>]+>/g, ' '));
      if (/domain is for sale|domaine (est )?a vendre|parked|this domain|coming soon|en construction|under construction/i.test(h.slice(0, 20000)) && txt.length < 3000) return { ok: false, motivo: 'estacionado-ou-em-construcao' };
      if (txt.length < 80 && (h.match(/<script/gi) || []).length < 4) return { ok: false, motivo: 'sem-conteudo' };   // "Click here", página em branco
      const viu = ids.filter(Boolean).some(id => String(id).replace(/\s/g, '').length >= 6 && h.replace(/\s/g, '').includes(String(id).replace(/\s/g, '')));
      const palavra = pal.some(p => (' ' + txt + ' ').includes(' ' + p + ' '));   // palavra inteira: "INTER" não pode casar com "INTERVENTION"
      // o domínio é o próprio nome (também quando o nome só tem palavras genéricas: storeazur.fr ← "Store Azur")
      const colado = F.N(nome).split(' ').filter(p => !MAIUS.has(p)).join('');
      const noDominio = pal.some(p => p.length >= 5 && rot.includes(p)) || (colado.length >= 6 && (rot === colado || rot.includes(colado)));
      if (viu || palavra || noDominio) return { ok: true, url: u + '/', como: viu ? 'registo' : palavra ? 'nome' : 'dominio' };
      return { ok: false, motivo: 'sem-nome-nem-registo' };
    } catch (_) { /* tenta a próxima forma */ }
  }
  return { ok: false, motivo: 'sem-resposta' };
}

// ── lacunas pela grelha agregada (mundo-grelha.json) ─────────────────
let G = null;
function grelha() {
  if (G) return G;
  G = new Map();
  for (const r of JSON.parse(fs.readFileSync(D('mundo-grelha.json'), 'utf8'))) { const k = r.s; if (!G.has(k)) G.set(k, []); G.get(k).push(r); }
  return G;
}
// atividades da lista sem nenhuma empresa aprovada a ≤ raio km do ponto (e quantas há, para as outras)
function vazias(lat, lng, ativs, raio = 10) {
  const g = grelha(), out = [];
  const dLat = raio / 100, dLng = raio / (111 * Math.cos(lat * Math.PI / 180)) * 1.1;   // caixa larga o bastante também no Norte
  for (const s of ativs) {
    let n = 0;
    for (const c of g.get(s) || []) { if (Math.abs(c.gy - lat) > dLat || Math.abs(c.gx - lng) > dLng) continue; if (km(lat, lng, c.gy, c.gx) <= raio) { n += c.n; if (n) break; } }
    if (!n) out.push(s);
  }
  return out;
}
// palavras do ofício no nome (EN/FR/ES/NO), para dar prioridade a quem o nome confirma. Em Oregon e Nova Iorque o ofício vem SÓ
// do nome, por isso as palavras curtas vão com fronteira: PENINSULA não é INSUL, ENVIRONMENTAL não é IRON, RESTORATION não é STORE,
// MURPHY não é MUR, AGGREGATE e GOLDEN/IRON GATE não são portões, HAGEN/HAGELBERGER são apelidos, POOLE não é POOL, LAWN SPRINKLERS
// é rega e não incêndio, BULLETPROOF não é ROOF, DOUGLASS/HOURGLASS/FIBERGLASS não são vidro, IRON RIDGE/IRON BULL são marcas (só
// IRONWORKS é serralharia), STEELHEAD é um peixe, SANITATION são sanitários portáteis, CERAMIC COATINGS é pintura de carros
const OFICIO_NOME = {
  eletricistas: /ELECTRIC|ELECTRICITE|\bELEC\b|ELEKTRO|ELECTRICIDAD|ELEKTR/, picheleiros: /PLUMB|PLOMB|FONTANER|\bROR\b|\bVVS\b|SANTEHN|\bTORU\b/,
  climatizacao_avac: /HVAC|HEATING|COOLING|\bAIR\b|MECHANICAL|CLIMA|CHAUFFAGE|THERM|FROID|VARME|VENTILAC|KLIMAT|VENTILATS|KLIIMA|\bKUTE|KAMIN|POTTSEPP|SOOJUS|\bAHI\b|\bAHJU/, pintores: /PAINT|PEINTURE|PEINTRE|PINTUR|MALER|MAALR/,
  pavimentos: /FLOOR|PLANCHER|PAVIMENT|GULV|PARKETT|PORAND/, paisagismo_jardins: /LANDSCAP|GARDEN(?! HOME)|JARDIN|PAYSAG|\bHAGE\b|\bHAGE(SERVICE|ANLEGG|PLEIE|ARKITEKT|DESIGN|GARTNER|TJENEST|SPESIALIST)|\bLAWN|IRRIGAT/,
  jardineiros: /LANDSCAP|GARDEN(?! HOME)|JARDIN|PAYSAG/,
  telhados_coberturas: /(?<!P)ROOF|TOITURE|COUVERT|COUVREUR|TEJAD|\bTAK\b|\bKATUS/, betao_cimento: /CONCRETE|BETON|HORMIGON/, gesso_cartonado: /DRYWALL|GYPSE|PLACO|PLADUR/,
  vidraceiros: /(?<!DOUG|HOUR|FIBER)GLASS|\bGLAZ|VITR|VIDRI/, azulejos: /\bTILE|CERAMI(?!C COATING)|CARREL|AZULEJ|\bFLIS/, isolamento: /\bINSUL|ISOLATION|AISLAM|ISOLASJON/,
  caixilharia: /WINDOW|FENETRE|MENUISERIE|VENTAN|\bSTORES?\b|\bAKEN|\bAKNA/, energias_renovaveis: /SOLAR|SOLAIRE|PHOTOVOLT|RENOUV|\bPV\b/,
  construcao_geral: /CONSTRUCT|BUILD|BATIMENT|CONSTRUC|BYGG|HOMES|REMODEL|RENOV|\bBUVE\b|BUVNIEC|CELTNIEC|EHITUS/, carpinteiros: /CARPENT|CABINET|MILLWORK|MENUIS|CHARPENT|TOMRER|CARPINTER/,
  pedreiros: /MASONRY|MACONN|ALBANIL|\bMUR(S?\b|ER|MEST|SERVICE|ING|ARBEID|PUSS|ENTREPREN|BYGG|FORRETNING|SPESIALIST|FIRMA|TEKNIKK)/,
  portoes_vedacoes: /GARAGE DOOR|(?<!GOLDEN |IRON )\bGATES?\b|(?<!AGGRE|DELE|NAVI|INVESTI)GATES\b|PORTAIL|(?<!NEXT )\bDOOR/,
  seguranca_alarmes: /ALARM|SECURI|FIRE PROTECT|FIRE SPRINKLER|INCEND|EXTINCT/,
  canalizacao_saneamento: /SEWER|SEPTIC|\bSANIT(?!ATION)|DRAIN|ASSAINISS/, arquitetura_projetos: /ARCHI|ARHITEKT/, certificacao_energetica: /AUDIT|DIAGNOS|ENERG|THERM|ETUDE/,
  chave_na_mao_remodelacao: /RENOV|REMODEL|REHABILIT/, gas: /\bGAZ\b|\bGAS\b|PROPANE|\bGAZES?\b/, fachadas: /SIDING|FACADE|BARDAGE|RAVALEMENT|FASSAAD/,
  escavacao: /EXCAVAT|TERRASS|EARTHWORK/, piscinas: /POOLS?\b|\bPOOL(?!E)|PISCINE|PISCINA/, estruturas_metalicas: /\bSTEEL(?!HEAD|E\b)|METAL|ACIER/,
  serralharia: /METAL|WELD(?!ON)|\bIRON\b|IRON ?WORK|WROUGHT IRON|ORNAMENTAL IRON|\bFER\b/ };
// Oregon e Nova Iorque (o ofício vem SÓ do nome, sem licença de especialidade): fora as palavras que lá são sobretudo marcas ou
// apelidos (IRON RIDGE, IRON BULL, HAGE ELECTRIC); com licença (Califórnia, Washington, Noruega…) contam, porque só ordenam ofícios licenciados
const OFICIO_SO_NOME = { ...OFICIO_NOME, paisagismo_jardins: /LANDSCAP|GARDEN(?! HOME)|JARDIN|PAYSAG|\bLAWN|IRRIGAT/, serralharia: /METAL|WELD(?!ON)|IRON ?WORK|WROUGHT IRON|ORNAMENTAL IRON/ };
const ehPortal = dom => PORTAIS.test(String(dom || '').toLowerCase());
// correio de operadoras e gratuito fora de PT (o FREEMAIL da ficha.js é o português): orange.fr ou videotron.ca não são o domínio da empresa
const CORREIO_GERAL = /^(orange|wanadoo|free|sfr|neuf|club-internet|bbox|numericable|aliceadsl|cegetel|noos|voila|laposte|outlook|live|hotmail|msn|yahoo|gmail|icloud)\.(fr|net|ca|es|no|co\.uk)$|^(videotron|bellnet|sympatico|cgocable|globetrotter|cooptel\.qc|bell|telus|shaw|rogers|cogeco|ebox|derytele|tlb\.sympatico)\.(ca|net)$|^(telefonica|terra|euskalnet|arrakis|ono|movistar|jazztel|ya|wanadoo|teleline|eresmas|mixmail|telecable|orange)\.(es|net|com)$|^(comcast|att|verizon|sbcglobal|frontier|charter|cox|earthlink|centurylink|bellsouth|q|embarqmail|windstream|ymail|rocketmail|optonline|juno|netzero|mac|me|aol|proton|protonmail|hushmail|mail|gmx|zoho|yandex)\.(net|com|me)$|^(online|getmail|broadpark|frisurf|start|c2i|altibox|lyse|hotmail|live|outlook|yahoo|gmail)\.no$/;
const correioGeral = d => { d = String(d || '').toLowerCase(); return require('./ficha').FREEMAIL.has(d) || CORREIO_GERAL.test(d); };
module.exports = { correioGeral, OFICIO_NOME, OFICIO_SO_NOME, TEL, telNacional, telChave, telFormatar, distintivas, marca, nomeBonito, siteDaEmpresa, dominioDe, ehPortal, vazias, UA };
