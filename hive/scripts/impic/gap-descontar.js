// Tira de uma fotografia agregada (gap-bruto) as mudanças registadas num log, para separar efeitos sem voltar a medir:
// node gap-descontar.js bruto.json saida.json licencas-alteradas.jsonl [gas-dgeg-alteradas.jsonl] [alvo-inseridas.jsonl ...]
// Logs de atividades (acrescentadas) descontam só essas atividades; logs de fichas novas (sem "acrescentadas") descontam
// todas as atividades da ficha. Lê da BD, por ids e sem logo, a cidade e a quadrícula arredondadas como na gap-query.
const dados = require('./dados');   // ficheiros de dados fora do repositório (IMPIC_DADOS)
const fs = require('fs');
const path = require('path');
const { q } = require('./db');
const D = f => dados(f);
const [entrada, saida, ...logs] = process.argv.slice(2);
(async () => {
  const R = JSON.parse(fs.readFileSync(D(entrada), 'utf8'));
  const mud = new Map();   // id → atividades a descontar (null = todas)
  for (const f of logs) for (const l of fs.readFileSync(D(f), 'utf8').split('\n').filter(Boolean)) {
    const x = JSON.parse(l); if (!x.id) continue;
    if (x.acrescentadas) mud.set(x.id, [...new Set([...(mud.get(x.id) || []), ...x.acrescentadas])]); else mud.set(x.id, null);
  }
  const ids = [...mud.keys()];
  const vivos = await q(`SELECT id::int id, lower(trim(city)) city, round(lat::numeric, 2)::float8 gy, round(lng::numeric, 2)::float8 gx,
      (coalesce(alvara, '') <> '') tem_alvara, (coalesce(website, '') <> '') tem_site, status, lower(country) country,
      array(SELECT DISTINCT v FROM unnest(array_append(coalesce(sectors, '{}'::text[]), sector)) v WHERE v IS NOT NULL AND v <> '') ativ
    FROM companies WHERE id = ANY($1)`, [ids]);
  const idx = new Map();
  const chave = (r) => r.g_city === 0 && r.g_grid === 1 ? `c|${r.city}|${r.s}` : r.g_grid === 0 && r.g_city === 1 ? `g|${r.gy}|${r.gx}|${r.s}` : r.g_alv === 0 && r.g_cae === 1 ? `a|${r.s}|${r.tem_alvara}|${r.tem_site}` : null;
  for (const r of R) { const k = chave(r); if (k) idx.set(k, r); }
  let feitas = 0, falta = 0;
  const tira = k => { const r = idx.get(k); if (r && r.n > 0) { r.n--; feitas++; } else falta++; };
  for (const v of vivos) {
    if (v.status !== 'approved' || v.country !== 'pt') continue;   // já não conta na fotografia
    for (const s of mud.get(v.id) || v.ativ) {
      if (!v.ativ.includes(s)) continue;
      tira(`c|${v.city}|${s}`); if (v.gy != null) tira(`g|${v.gy}|${v.gx}|${s}`); tira(`a|${s}|${v.tem_alvara}|${v.tem_site}`);
    }
  }
  fs.writeFileSync(D(saida), JSON.stringify(R.filter(r => r.n > 0)));
  console.log(`fichas nos logs ${ids.length} | lidas ${vivos.length} | contagens descontadas ${feitas} | sem linha correspondente ${falta}`);
})().catch(e => { console.error(e.message.slice(0, 300)); process.exit(1); });
