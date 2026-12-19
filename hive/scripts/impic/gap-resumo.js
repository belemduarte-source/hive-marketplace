// Números de cabeçalho das lacunas (pares concelho × atividade sem empresa a ≤ 10 km do centro), para comparar matrizes.
// node gap-resumo.js gap-matriz-antes.json gap-matriz.json
const dados = require('./dados');   // ficheiros de dados fora do repositório (IMPIC_DADOS)
const fs = require('fs');
const path = require('path');
const D = f => dados(f);
const NUCLEO = ['construcao_geral', 'pedreiros', 'eletricistas', 'picheleiros', 'climatizacao_avac', 'gas', 'energias_renovaveis', 'seguranca_alarmes',
  'pintores', 'estucadores', 'pavimentos', 'azulejos', 'isolamento', 'impermeabilizacao', 'carpinteiros', 'serralharia', 'aluminios_pvc', 'vidraceiros',
  'telhados_coberturas', 'jardineiros', 'piscinas', 'arquitetura_projetos', 'engenharia_civil', 'materiais_construcao'];
const resumo = f => {
  const M = JSON.parse(fs.readFileSync(D(f), 'utf8'));
  const vazios = (ms, ativs) => ms.reduce((t, m) => t + (ativs || Object.keys(m.a)).filter(s => m.a[s].r10 === 0).length, 0);
  const g20 = M.filter(m => m.pop >= 20000);
  return { f, todas: vazios(M), todas20: vazios(g20), nucleo20: vazios(g20, NUCLEO), gas: M.filter(m => m.a.gas.r10 === 0).length, gas20: g20.filter(m => m.a.gas.r10 === 0).length };
};
const R = process.argv.slice(2).map(resumo);
console.log('matriz'.padEnd(26), 'todas (308×53)', ' ≥20 mil', ' ofícios ≥20 mil', ' gás', ' gás ≥20 mil');
for (const r of R) console.log(r.f.padEnd(26), String(r.todas).padStart(14), String(r.todas20).padStart(8), String(r.nucleo20).padStart(16), String(r.gas).padStart(4), String(r.gas20).padStart(12));
if (R.length === 2) {
  const [a, b] = process.argv.slice(2).map(f => JSON.parse(fs.readFileSync(D(f), 'utf8')));
  const ib = new Map(b.map(m => [m.nome, m])); const fech = {};
  for (const m of a) { const n = ib.get(m.nome); if (!n) continue; for (const s of Object.keys(m.a)) if (m.a[s].r10 === 0 && n.a[s].r10 > 0) fech[s] = (fech[s] || 0) + 1; }
  console.log('fechadas por atividade:', Object.entries(fech).sort((x, y) => y[1] - x[1]).map(([s, n]) => `${s} ${n}`).join(', '));
}
