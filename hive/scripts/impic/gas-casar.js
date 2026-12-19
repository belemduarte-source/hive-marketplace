// Fichas do catálogo que estão na lista oficial da DGEG de instaladoras de gás mas não têm a atividade 'gas'.
// UMA leitura (sem logo): aprovadas em PT com o mesmo telefone, email ou domínio próprio de uma entidade da lista.
// Classifica offline: especialista (gás no nome, ou ofício de instalações) vs generalista (construção geral, etc.).
// Só entram fichas importadas e não reclamadas (created_by = 7); as geridas pela empresa ficam de fora.
// Escreve gas-plano.json para rever à mão. Não grava nada.
const dados = require('./dados');   // ficheiros de dados fora do repositório (IMPIC_DADOS)
const fs = require('fs');
const path = require('path');
const { q } = require('./db');
const F = require('./ficha');
const { lerFolha } = require('./xlsx-ler');
const { distintivas } = require('./site-valida');
const D = f => dados(f);
const PLATAFORMA = 7;
const FORA = /PETROL|PRIO\b|RUBIS|REPSOL|CEPSA|DOUROGAS|OZ ENERGIA|ENERGIN|FLOENE|SETGAS|LUSITANIAGAS|PORTGAS|BEIRAGAS|TAGUSGAS|COMBUSTIVE|BONGAS|ELECTRODOMESTICOS|ELETRODOMESTICOS|MOVEIS|HOTELEIR/;
const GAS_NOME = /\bGAS(ES)?\b|GAS\b|\bGAZ\b|\bGPL\b|PROPANO/;
const OFICIO_GAS = new Set(['gas', 'picheleiros', 'canalizacao_saneamento', 'climatizacao_avac', 'energias_renovaveis', 'eletricistas']);

const L = lerFolha(dados('../fontes/dgeg2'), 1);
const cab = L.findIndex(r => r[0] === 'Tipo');
const ent = new Map();
for (const r of L.slice(cab + 1).filter(r => r[2])) {
  const aut = (r[1] || '').replace(/\s+/g, '') || r[2];
  if (ent.has(aut)) continue;
  const tels = (String(r[6] || '').replace(/[\s.()-]/g, '').match(/\d{9}/g) || []).map(t => t.replace(/^351/, ''));
  const emails = (String(r[7] || '').toLowerCase().match(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/g) || []);
  const doms = emails.map(e => e.split('@')[1]).filter(d => !F.FREEMAIL.has(d) && !/(^|\.)(sapo|netcabo|clix|telepac|novis|oninet|iol|netvisao|nos|meo|portugalmail)\./.test(d));
  ent.set(aut, { tipo: r[0], aut, nome: r[2], morada: r[3], loc: r[4], cp: r[5], obs: r[8] || '', tels, emails, doms });
}
const E = [...ent.values()];
const TEL = new Map(), EM = new Map(), DOM = new Map();
const pos = (m, k, e) => { if (!m.has(k)) m.set(k, []); m.get(k).push(e); };
for (const e of E) { e.tels.forEach(t => pos(TEL, t, e)); e.emails.forEach(x => pos(EM, x, e)); e.doms.forEach(d => pos(DOM, d, e)); }
// contacto partilhado por ≥ 3 entidades da lista (contabilista, grupo) não serve para casar
for (const m of [TEL, EM, DOM]) for (const [k, v] of m) if (v.length >= 3) m.delete(k);

(async () => {
  const t = Date.now();
  const rows = await q(`
    WITH c AS (
      SELECT id::int id, name, city, postal_code, phone, lower(trim(email)) email, website, sector, sectors, created_by::int created_by, nif,
             regexp_replace(regexp_replace(coalesce(phone, ''), '[^0-9]', '', 'g'), '^(00)?351', '') dig
        FROM companies WHERE status = 'approved' AND lower(coalesce(country, '')) = 'pt')
    SELECT id, name, city, postal_code, phone, email, website, sector, sectors, created_by, nif FROM c
     WHERE left(dig, 9) = ANY($1) OR right(dig, 9) = ANY($1) OR email = ANY($2) OR split_part(email, '@', 2) = ANY($3)
        OR regexp_replace(lower(coalesce(website, '')), '^(https?://)?(www\\.)?([^/:]+).*$', '\\3') = ANY($3)`,
    [[...TEL.keys()], [...EM.keys()], [...DOM.keys()]]);
  console.log('leitura:', rows.length, 'fichas em', ((Date.now() - t) / 1000).toFixed(1), 's');

  const plano = [];
  for (const r of rows) {
    const dig = String(r.phone || '').replace(/\D/g, '').replace(/^(00)?351/, '');
    const host = String(r.website || '').toLowerCase().replace(/^(https?:\/\/)?(www\.)?/, '').split(/[/:]/)[0];
    const hits = new Map();
    const marca = (lista, como) => (lista || []).forEach(e => { const h = hits.get(e.aut) || { e, como: [] }; if (!h.como.includes(como)) h.como.push(como); hits.set(e.aut, h); });
    marca(TEL.get(dig.slice(0, 9)), 'telefone'); marca(TEL.get(dig.slice(-9)), 'telefone');
    marca(EM.get(r.email), 'email'); marca(DOM.get(String(r.email || '').split('@')[1]), 'domínio'); marca(DOM.get(host), 'site');
    if (!hits.size) continue;
    const [h] = [...hits.values()].sort((a, b) => b.como.length - a.como.length);
    const pa = new Set(distintivas(r.name)), pb = distintivas(h.e.nome);
    const nomeOk = pb.some(p => pa.has(p));
    const temGas = r.sector === 'gas' || (r.sectors || []).includes('gas');
    const nN = F.N(r.name), nE = F.N(h.e.nome);
    const especialista = GAS_NOME.test(nN) || GAS_NOME.test(nE) || OFICIO_GAS.has(r.sector);
    let fora = null;
    if (temGas) fora = 'já tem gás';
    else if (r.created_by !== PLATAFORMA) fora = r.created_by == null ? 'sem dono (created_by vazio)' : 'gerida pela empresa';
    else if (FORA.test(nN) || FORA.test(nE)) fora = 'combustíveis / distribuidora / lojas';
    else if (/livre prestacao|condicionad/i.test(F.N(h.e.obs))) fora = 'autorização condicionada ou livre prestação';
    plano.push({ id: r.id, name: r.name, city: r.city, sector: r.sector, sectors: r.sectors, created_by: r.created_by, nif: r.nif || '', website: r.website || '',
      dgeg: { aut: h.e.aut, tipo: h.e.tipo, nome: h.e.nome, loc: h.e.loc }, como: h.como, nomeOk, especialista, fora });
  }
  fs.writeFileSync(D('gas-plano.json'), JSON.stringify(plano, null, 1));
  const c = {}; for (const p of plano) { const k = p.fora || (p.especialista ? (p.nomeOk ? 'ESPECIALISTA' : 'especialista, nome diferente') : (p.nomeOk ? 'generalista' : 'generalista, nome diferente')); c[k] = (c[k] || 0) + 1; }
  console.log('entidades na lista', E.length, '| fichas casadas', plano.length, '| entidades casadas', new Set(plano.map(p => p.dgeg.aut)).size);
  console.log(Object.entries(c).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${n} ${k}`).join('\n'));
})().catch(e => { console.error(e.message.slice(0, 400)); process.exit(1); });
