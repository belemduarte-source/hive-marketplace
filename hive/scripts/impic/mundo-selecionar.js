// Piloto fora de Portugal: escolhe, de mundo-cand-<fonte>.json, só empresas que fecham uma lacuna medida (centro de uma cidade
// da região sem nenhuma empresa dessa atividade a ≤ 10 km), até K por lacuna e 2 por cidade, as melhores primeiro.
// node mundo-selecionar.js <fonte> [N=30] [K=1]  → mundo-escolha-<fonte>.json (para rever à mão; não grava nada)
const dados = require('./dados');   // ficheiros de dados fora do repositório (IMPIC_DADOS)
const fs = require('fs');
const path = require('path');
const F = require('./ficha');
const M = require('./mundo-lib');
const { km } = require('./geocode');
const D = f => dados(f);
const [fonte, nArg, kArg] = process.argv.slice(2);
const N = +(nArg || 30), K = +(kArg || 1);
const C = JSON.parse(fs.readFileSync(D(`mundo-cand-${fonte}.json`), 'utf8'));
const regiao = C[0].regiao;
const CID = JSON.parse(fs.readFileSync(D(`mundo-cidades-${regiao}.json`), 'utf8'));
const H = JSON.parse(fs.readFileSync(D('hierarquia.json'), 'utf8')); const nomeAtiv = {}; for (const v of Object.values(H)) Object.assign(nomeAtiv, v.subs);
const JA_GRAVADAS = new Set(fs.existsSync(D('mundo-inseridas.jsonl')) ? fs.readFileSync(D('mundo-inseridas.jsonl'), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l).idRegisto) : []);
const FORA_MAO = new Set(fs.existsSync(D('mundo-fora.json')) ? JSON.parse(fs.readFileSync(D('mundo-fora.json'), 'utf8')).map(x => x.id) : []);   // revisão à mão
const ALHEIOS = require('./mundo-partilhados').alheios(C);   // telefones/emails do registo que são de um gestor ou associação, não da empresa
const { chaveMorada, moradasCheias } = require('./mundo-partilhados'), CHEIAS = moradasCheias(C);   // sedes virtuais: 8+ empresas na mesma porta
const ehTeste = require('./mundo-teste').ehTeste;   // fichas de teste que o dono não quis no site: não entram, nem outra ficha da mesma empresa
// entidades que não são empresas de obras para o público (e as joint ventures/coentreprises de grandes empreiteiros, para obras públicas)
const FORA = /\b(GRAVSTELL|GRAVSTEIN|BEGRAVELS|VILLE|MUNICIPALITE|COMMUNE|CITY OF|COUNTY|SCHOOL|UNIVERSIT|HOPITAL|HOSPITAL|SYNDICAT|ASSOCIATION|CENTRE DE SERVICES|GOUVERNEMENT|MINISTERE|COMMISSION|DISTRICT|AUTHORITY|STATE OF|FONDATION|EGLISE|CHURCH|HOLDING|IMMOBILI|REAL ESTATE|PROPERTY MANAGEMENT|INVEST|JOINT VENTURE|COENTREPRISE)\b|\bJV( LLC| INC)?$/;
// grandes grupos e organismos de inspeção: generalistas que não são o que um particular procura (como a Mota-Engil no gás)
const GRANDES = /\b(NATURGY|GAS NATURAL|REPSOL|ENDESA|IBERDROLA|CEPSA|NEDGIA|NORTEGAS|REDEXIS|MADRILENA RED DE GAS|GALP|EDP|NCC|ASSEMBLIN|BRAVIDA|CAVERION|PEAB|HENT|BACKE|OBOS|COOR|ISS|HEXAOM|MAISONS FRANCE CONFORT|EIFFAGE|VINCI|DUMEZ|BOUYGUES|RABOT DUTILLEUL|SPIE|ENGIE|DALKIA|VERITAS|SOCOTEC|APAVE|DEKRA|EDF|IDEX|COFELY|AXIMA|FAYAT|COLAS|EUROVIA|LEON GROSSE|DEMATHIEU|CBRE|JLL|SKANSKA|TURNER|KIEWIT|BECHTEL|PCL|EBC INC|POMERLEAU|VEIDEKKE|AF GRUPPEN|ACCIONA|FERROVIAL|SACYR|DRAGADOS|NORTHWEST NATURAL|NW NATURAL|CASCADE NATURAL GAS|PUGET SOUND ENERGY|AVISTA|PACIFIC GAS AND ELECTRIC|SOUTHERN CALIFORNIA GAS|SOUTHERN CALIFORNIA EDISON|SAN DIEGO GAS|CON EDISON|CONSOLIDATED EDISON|NATIONAL GRID|PACIFICORP|PORTLAND GENERAL ELECTRIC|LNK INDUSTRIES|SKONTO BUVE|RBSSKALS|RBS SKALS|VELVE|RE RE|TECTA AMERICA|RERE|UPB|MERKO|YIT|NORDECON|BINDERS)\b/;   // e as distribuidoras de gás/eletricidade dos EUA e os maiores empreiteiros da Letónia
const { OFICIO_NOME } = M;   // palavras do ofício no nome (EN/FR/ES/NO), em mundo-lib.js
const CIDADE_MAX = +(process.env.CIDADE_MAX || 2);   // no piloto, no máximo 2 por cidade
const MAXP = +(process.env.MAXP || Math.max(3, Math.ceil(N / 6)));   // no piloto, no máximo MAXP por ofício principal (variedade)
const normal = s =>F.N(s).toLowerCase().replace(/\b(saint|sainte)\b/g, s => s === 'saint' ? 'st' : 'ste').replace(/\s+/g, ' ').trim();
const ativsFonte = [...new Set(C.flatMap(c => c.ativs))];

// lacunas: cidade × atividade (das que esta fonte pode dar) sem nenhuma empresa a ≤ 10 km do centro
const abertas = new Map();   // chave cidade|ativ → cidade
for (const c of CID) for (const s of M.vazias(c.lat, c.lng, ativsFonte)) abertas.set(c.nome + '|' + s, c);
console.log(`[${fonte}] cidades ${CID.length} | lacunas abertas (atividades desta fonte) ${abertas.size} | em cidades ≥ 20 mil ${[...abertas.values()].filter(c => c.pop >= 20000).length}`);
// RESERVAR_PILOTO=1: o lugar das fichas de teste fica vazio — as lacunas que elas fechavam não se preenchem com outra empresa
if (process.env.RESERVAR_PILOTO) {
  const chaveAtiv = new Map(Object.entries(nomeAtiv).map(([k, v]) => [v, k])); let tirou = 0;
  const tira = k => { if (abertas.delete(k)) tirou++; };
  const P = JSON.parse(fs.readFileSync(D(`mundo-final-${fonte}-piloto.json`), 'utf8'));
  for (const p of P) {
    for (const f of p.fecha) { const i = f.indexOf(': '), s = f.slice(i + 2); tira(f.slice(0, i) + '|' + (chaveAtiv.get(s) || s)); }
    for (const c of CID) if (km(c.lat, c.lng, p.lat, p.lng) <= 10) for (const s of p.sectors) tira(c.nome + '|' + s);
  }
  console.log(`[${fonte}] lugares das ${P.length} fichas de teste, que ficam vazios: ${tirou} lacunas | por preencher ${abertas.size}`);
}

const porNome = new Map(CID.map(c => [normal(c.nome), c]));
const mot = {}; const m = k => mot[k] = (mot[k] || 0) + 1;
const cands = [];
for (const c of C) {
  if (!c.servePart) { m('não trabalha para particulares'); continue; }
  if (/personne physique|individual/i.test(c.forma || '')) { m('pessoa singular'); continue; }
  if (FORA.test(F.N(c.nome))) { m('entidade pública ou não-obras'); continue; }
  if (GRANDES.test(F.N(c.nome))) { m('grande grupo'); continue; }
  if (FORA_MAO.has(c.id)) { m('revisão à mão'); continue; }
  if (JA_GRAVADAS.has(c.id)) { m('já gravada'); continue; }
  if (ehTeste({ id: c.id, pais: c.pais, tel: c.tel, email: c.email, nome: c.nome })) { m('ficha de teste'); continue; }
  if (CHEIAS.has(chaveMorada(c))) { m('sede virtual (8+ empresas na mesma porta)'); continue; }
  if (c.tel && ALHEIOS.tel.has(M.telNacional(c.pais, c.tel))) { m('telefone de terceiros'); continue; }
  if (c.email && ALHEIOS.email.has(c.email.trim().toLowerCase())) c.email = '';   // não se publica; o resto da ficha pode ficar
  if (!c.tel) { m('sem telefone'); continue; }
  const nN = F.N(c.nome);
  // empresa numerada (9066-3006 Québec inc., 10545996 Canada Inc.): sem nome comercial para mostrar
  if (/^\d[\d -]{4,}\s*(QUEBEC|CANADA|ONTARIO|WASHINGTON)?\s*(INC|LTEE|LTD|LLC|CORP)?$/.test(nN)) { m('empresa numerada'); continue; }
  // o nome manda no ofício principal quando diz um dos ofícios da licença; muitos ofícios e o nome sem nenhum → pouco claro
  const bate = c.ativs.find(s => (OFICIO_NOME[s] || /^$/).test(nN));
  if (!bate && c.ativs.length >= 4) { m('muitos ofícios, o nome não diz nenhum'); continue; }
  if (bate && bate !== c.primario) { c.primario = bate; c.ativs = [bate, ...c.ativs.filter(s => s !== bate)]; }
  const canais = 1 + (c.tel ? 1 : 0) + (c.email ? 1 : 0) + (c.site ? 1 : 0);   // registo/licença + contactos
  if (canais < 2) { m('menos de 2 canais'); continue; }
  // cidades servidas: pela posição (≤ 10 km do centro) ou, sem posição, pelo nome do município
  let perto = [];
  if (c.lat != null) perto = CID.filter(x => Math.abs(x.lat - c.lat) < 0.1 && Math.abs(x.lng - c.lng) < 0.2 && km(x.lat, x.lng, c.lat, c.lng) <= 10);
  else { const x = porNome.get(normal(c.cidade)); if (x) perto = [x]; }
  if (!perto.length) { m('fora das cidades medidas'); continue; }
  const fecha = [];
  for (const x of perto) for (const s of c.ativs) if (abertas.has(x.nome + '|' + s)) fecha.push(x.nome + '|' + s);
  if (!fecha.length) { m('não fecha lacuna'); continue; }
  // o nome diz o ofício principal (como a regra do nome em Portugal): sinal de que a licença corresponde ao negócio
  const nomeBate = !!bate;
  const qual = (c.site ? 2 : 0) + (c.email && !F.FREEMAIL.has(c.email.split('@')[1]) ? 2 : c.email ? 1 : 0) + (c.tel ? 1 : 0) + (nomeBate ? 2 : 0);
  cands.push({ c, fecha, qual });
}
console.log(`[${fonte}] candidatas que fecham alguma lacuna ${cands.length} | fora: ${JSON.stringify(mot)}`);
// gulosa: valor = população das cidades × (1 se a atividade é a principal, 0,5 se secundária) × qualidade
const usos = new Map(), porCidade = new Map(), porOficio = new Map(), esc = [];
const valor = o => { let v = 0; const l = [];
  for (const k of o.fecha) { if ((usos.get(k) || 0) >= K) continue; const [cid, s] = k.split('|'); if ((porCidade.get(cid) || 0) >= CIDADE_MAX) continue;
    v += abertas.get(k).pop * (s === o.c.primario ? 1 : 0.5); l.push(k); }
  return { v: v * (0.6 + o.qual * 0.1) * (1 + o.desempate), l }; };
// desempate estável (não alfabético): pequeno valor tirado do número de registo
for (const o of cands) { let h = 0; for (const ch of String(o.c.id)) h = (h * 31 + ch.charCodeAt(0)) % 100003; o.desempate = h / 100003 * 0.01; }
while (esc.length < N) {
  let best = null, bv = 0, bl = null;
  for (const o of cands) { if (o.usada || (porOficio.get(o.c.primario) || 0) >= MAXP) continue; const { v, l } = valor(o); if (v > bv) { bv = v; best = o; bl = l; } }
  if (!best) break;
  best.usada = true; best.fecha = bl; for (const k of bl) usos.set(k, (usos.get(k) || 0) + 1);
  porOficio.set(best.c.primario, (porOficio.get(best.c.primario) || 0) + 1);
  for (const cid of new Set(bl.map(k => k.split('|')[0]))) porCidade.set(cid, (porCidade.get(cid) || 0) + 1);
  esc.push(best);
}
fs.writeFileSync(D(process.env.SAIDA || `mundo-escolha-${fonte}.json`), JSON.stringify(esc.map(o => ({ ...o.c, fecha: o.fecha.map(k => { const [cid, s] = k.split('|'); return `${cid}: ${nomeAtiv[s] || s}`; }) })), null, 1));
console.log(`[${fonte}] escolhidas ${esc.length} | fecham ${esc.reduce((t, o) => t + o.fecha.length, 0)} lacunas`);
esc.forEach((o, i) => console.log(String(i + 1).padStart(2), o.c.nome.slice(0, 40).padEnd(40), '|', o.c.primario.padEnd(18), '|', (o.c.cidade || '').slice(0, 18).padEnd(18), '|',
  (o.c.site ? 'site ' : '') + (o.c.email ? 'email ' : '') + 'tel', '|', o.fecha.map(k => k.replace('|', ': ')).join('; ').slice(0, 90)));
