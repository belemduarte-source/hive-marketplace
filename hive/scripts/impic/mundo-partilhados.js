// Contactos de terceiros: no registo oficial, um telefone ou email que aparece em 3 ou mais empresas diferentes (ou em 2 de terras
// diferentes) é de um gestor, associação ou serviço de licenças, não da empresa (ex.: um telefone do Maresme em 220 instaladores do
// RASIC). Esse contacto não conta como canal e não se publica. Fica o contacto partilhado só por empresas da mesma marca (o grupo
// Arno, com o seu próprio domínio) ou por duas da mesma terra (o mesmo dono); a verificação de duplicados só deixa entrar uma delas.
const dados = require('./dados');   // ficheiros de dados fora do repositório (IMPIC_DADOS)
const F = require('./ficha');
const M = require('./mundo-lib');
const terra = c => F.N(c.cidade || '').toLowerCase() || String(c.cp || '').replace(/\s/g, '').slice(0, 5);   // a cidade (o código postal muda de rua para rua)
function alheios(C) {
  const porT = new Map(), porE = new Map();
  // palavras distintivas do nome: sem ofícios nem palavras genéricas (LOCKSMITH não distingue: 5 serralheiros de Washington com o mesmo
  // telefone de Los Angeles são uma rede de chamadas); empresas numeradas (10401544 Canada inc.) ficam fora da conta (null)
  const GENERICA = /^(LOCKSMITH|LOCKS?|KEYS?|GARAGE|HANDYMAN|CONTRACTORS?|CONTRACTING|SERVICES?|REPAIRS?|PROS?|EXPERTS?|MASTERS?|QUALITY|PREMIER|ELITE|BEST|TOP|FAST|RAPID|EMERGENCY|ALL|DAY|AM|PM|SOLUTIONS?|GROUP|GROUPE|HOME|HOMES|PLUS|ONE|FIRST|AMERICAN|NATIONAL|GENERAL|TOTAL|EXPRESS|CITY|LOCAL|NEAR|YOU|THE|AND|INC|LLC|LTD|LTEE|CORP|CORPORATION|COMPANY|ENTREPRISES?|ENTREPRENEURS?|COENTREPRISE|SENC|SARL|SAS|EURL|SOCIETE|ETS|ENTREPRISE|SL|SA|SLU|AS|ASA|ENTREPRENOR|OG|ET|DE|DU|DES|LA|LE|LES|DEL|LOS|Y|I|EL|NORTH|SOUTH|EAST|WEST|NORD|SUD|EST|OUEST|NW|NE|SW|SE|PACIFIC|NORTHWEST|ENVIRONMENTAL|ENVIRONNEMENTAUX|MILJO|NETWORK|PROFESSIONALS?)$/;
  const ehOficio = w => Object.values(M.OFICIO_NOME).some(re => re.test(w));
  const palavras = c => { const n = F.N(c.nome); if (/^\d[\d -]{4,}/.test(n)) return null;
    return new Set(n.split(' ').filter(w => w.length >= 3 && !/^\d+$/.test(w) && !GENERICA.test(w) && !ehOficio(w))); };
  const junta = (m, k, c) => { if (!k) return; if (!m.has(k)) m.set(k, new Map()); m.get(k).set(c.id, { t: terra(c), w: palavras(c) }); };
  for (const c of C) { junta(porT, c.tel && M.telNacional(c.pais, c.tel), c); junta(porE, (c.email || '').trim().toLowerCase(), c); }
  // grupo: uma palavra distintiva comum a pelo menos 2/3 das empresas (sem as numeradas): Arno Électrique, Construction Arno,
  // Arno Télécommunications e uma coentreprise; Maçonnerie Profex, Construction Profex e uma numerada
  const grupo = v => { const w = v.filter(x => x.w !== null); if (!w.length) return true; const n = {};
    for (const x of w) for (const p of x.w) n[p] = (n[p] || 0) + 1;
    return Object.keys(n).length > 0 && Math.max(...Object.values(n)) >= Math.max(2, w.length * 2 / 3); };
  const alheio = m => { const v = [...m.values()]; if (grupo(v)) return false;
    return m.size >= 3 || (m.size === 2 && new Set(v.map(x => x.t)).size === 2); };
  return { tel: new Set([...porT].filter(([, m]) => alheio(m)).map(([k]) => k)), email: new Set([...porE].filter(([, m]) => alheio(m)).map(([k]) => k)) };
}
// Sedes virtuais e agentes de registo: 8 ou mais empresas diferentes do ramo no mesmo número de porta (Rävala pst 8 em Tallinn, com
// centenas; 5900 Balcones Dr em Austin). O pino mostraria um escritório de serviços, não a empresa. Junta as salas e apartamentos.
const ABREV = { STREET: 'ST', DRIVE: 'DR', AVENUE: 'AVE', ROAD: 'RD', BOULEVARD: 'BLVD', LANE: 'LN', PARKWAY: 'PKWY', FREEWAY: 'FWY', HIGHWAY: 'HWY', COURT: 'CT', CIRCLE: 'CIR' };
const chaveMorada = c => { const a = F.N(c.morada || '').replace(/\b(STE|SUITE|UNIT|APT|FL|FLOOR|BLDG|BUILDING|RM|ROOM|PMB)\b.*$/, '').trim();
  const rua = /^\d/.test(a) ? a.split(' ').map(w => ABREV[w] || w).join(' ') : (a.match(/^.*?\b\d+[A-Z]?\b/) || [a])[0];   // EUA: número primeiro; Europa: até ao número da porta
  return rua && /\d/.test(rua) ? rua + '|' + String(c.cp || '').replace(/\D/g, '').slice(0, 5) : ''; };
function moradasCheias(C, min = 8) {
  const g = new Map(); for (const c of C) { const k = chaveMorada(c); if (!k) continue; if (!g.has(k)) g.set(k, new Set()); g.get(k).add(c.id); }
  return new Map([...g].filter(([, s]) => s.size >= min).map(([k, s]) => [k, s.size]));
}
module.exports = { alheios, chaveMorada, moradasCheias };

// node mundo-partilhados.js → confere as fichas já gravadas (mundo-inseridas.jsonl) contra os contactos de terceiros de cada fonte
if (require.main === module) {
  const fs = require('fs'); const path = require('path'); const D = f => dados(f);
  const log = fs.readFileSync(D('mundo-inseridas.jsonl'), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l));
  for (const fonte of [...new Set(log.map(x => x.fonte))]) {
    const A = alheios(JSON.parse(fs.readFileSync(D(`mundo-cand-${fonte}.json`), 'utf8')));
    const rows = new Map();
    for (const f of [`mundo-final-${fonte}-piloto.json`, `mundo-final-${fonte}.json`]) if (fs.existsSync(D(f))) for (const r of JSON.parse(fs.readFileSync(D(f), 'utf8'))) if (!rows.has(r.idRegisto)) rows.set(r.idRegisto, r);
    const meus = log.filter(x => x.fonte === fonte); let mau = 0;
    for (const x of meus) {
      const r = rows.get(x.idRegisto); if (!r) { console.log(`  ${x.id} ${x.name}: sem a linha preparada`); continue; }
      const t = r.phone && M.telNacional(r.pais, r.phone), e = (r.email || '').trim().toLowerCase();
      const tA = t && A.tel.has(t), eA = e && A.email.has(e);
      if (tA || eA) { mau++; const canais = 1 + (r.phone && !tA ? 1 : 0) + (r.email && !eA ? 1 : 0) + (r.website ? 1 : 0);
        console.log(`  ${x.id} ${fonte} ${x.name} | ${tA ? 'telefone ' + r.phone + ' de terceiros' : ''} ${eA ? 'email ' + r.email + ' de terceiros' : ''} | canais próprios ${canais}`); }
    }
    console.log(`[${fonte}] gravadas ${meus.length} | com contacto de terceiros ${mau} | telefones de terceiros na fonte ${A.tel.size}, emails ${A.email.size}`);
  }
}
