// O que está mesmo nos sites das fichas? Só leitura (visita cada site, não toca na BD). Separa os que não são da empresa e compara o que a
// página diz com o ofício publicado.
//   node mundo-sites-auditar.js                     → todas as fichas gravadas (mundo-inseridas.jsonl) → sites-auditoria.json
//   node mundo-sites-auditar.js 84024 84658         → só estes ids
//   node mundo-sites-auditar.js lv-bis ee-rik [--limpar]  → antes de gravar (mundo-final-<fonte>.json); --limpar tira os sites maus e troca os endereços
const dados = require('./dados');   // ficheiros de dados fora do repositório (IMPIC_DADOS)
const fs = require('fs'), path = require('path'), M = require('./mundo-lib'), P = require('./mundo-pagina'), F = require('./ficha');
const D = f => dados(f); const args = process.argv.slice(2).filter(a => !a.startsWith('--')), LIMPAR = process.argv.includes('--limpar');
const fontes = args.filter(a => /[a-z]/i.test(a)), ids = args.filter(a => /^\d+$/.test(a)).map(Number);
const host = u => { try { return new URL(u).hostname.replace(/^www\./, '').split('.').slice(-2).join('.'); } catch (_) { return ''; } };
// melhor endereço para guardar: o atual se abre (mesmo que reencaminhe); senão o que respondeu ou, se foi dar a outro sítio por https, esse
const melhor = (v, atual) => (v.url === atual ? atual : v.fim && /^https:/.test(v.fim) && host(v.fim) !== host(v.url) ? new URL(v.fim).origin + '/' : v.url);
(async () => {
  const lotes = fontes.length ? fontes.map(f => ({ f, L: JSON.parse(fs.readFileSync(D(`mundo-final-${f}.json`), 'utf8')) })) : [{ f: '', L: fs.readFileSync(D('mundo-inseridas.jsonl'), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)).filter(x => !ids.length || (x.id >= ids[0] && x.id <= (ids[1] || ids[0]))) }];
  const out = []; for (const { f, L } of lotes) {
    const S = L.filter(x => x.website); let i = 0; const r = [];
    await Promise.all(Array.from({ length: 10 }, async () => { for (;;) { const x = S[i++]; if (!x) return; const v = await P.visitar(x.website), p = v.p || { titulo: '', meta: '', texto: '', html: '' };
      const N = ' ' + F.N([p.titulo, p.meta, p.texto].join(' ')) + ' ', temNome = M.distintivas(x.name).some(w => !/^\d+$/.test(w) && (N.includes(' ' + w + ' ') || (w.length >= 5 && N.includes(w))));
      const c = v.estado ? null : P.comparar(p, x.sectors || [x.sector]);
      r.push({ id: x.id || 0, idRegisto: x.idRegisto, fonte: x.fonte || f, name: x.name, city: x.city, sectors: x.sectors, website: x.website, estado: v.estado, erro: v.erro, novo: v.estado ? '' : melhor(v, x.website), fim: v.fim, temNome, titulo: p.titulo.slice(0, 140), meta: p.meta.slice(0, 260), texto: p.texto.slice(0, 400), letras: p.texto.length, ...(c ? { oficios: c.sim, principal: c.principal, sinais: c.sinais } : {}) });
      if (LIMPAR && f) { if (v.estado && v.estado !== 'nao-abre') { x.website = ''; x.siteMotivo = v.estado; } else if (!v.estado) x.website = melhor(v, x.website); } } }));
    if (LIMPAR && f) fs.writeFileSync(D(`mundo-final-${f}.json`), JSON.stringify(L, null, 1)); out.push(...r);
  }
  out.sort((a, b) => a.id - b.id || String(a.name).localeCompare(b.name)); fs.writeFileSync(D('sites-auditoria.json'), JSON.stringify(out, null, 1));
  const n = k => out.filter(k).length; console.log(`sites ${out.length} | não são da empresa: estacionado ${n(x => x.estado === 'parado')}, ocupado por outros ${n(x => x.estado === 'ocupado')}, "em breve" ${n(x => x.estado === 'provisorio')}, vazio ${n(x => x.estado === 'vazio')} | não abre ${n(x => x.estado === 'nao-abre')}`);
  console.log(`abrem bem ${n(x => !x.estado)} | com outro endereço ${n(x => !x.estado && x.novo !== x.website)} | sem o nome da empresa ${n(x => !x.estado && !x.temNome)} | página não fala de nenhum dos ofícios ${n(x => !x.estado && x.letras >= 250 && !x.oficios.length)} | com sinais de outra coisa ${n(x => !x.estado && x.sinais.length)}`);
})();
