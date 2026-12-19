// Amostra ao acaso de mundo-final-<fonte>.json para rever à mão antes de gravar (sem BD): nome, ofícios, morada, pino, contactos, descrição.
// node mundo-amostra.js <fonte> [n=6]
const dados = require('./dados');   // ficheiros de dados fora do repositório (IMPIC_DADOS)
const fs = require('fs');
const path = require('path');
const D = f => dados(f);
const [fonte, nA] = process.argv.slice(2);
const L = JSON.parse(fs.readFileSync(D(`mundo-final-${fonte}.json`), 'utf8'));
let s = 12345; const acaso = () => (s = (s * 1103515245 + 12345) % 2147483648) / 2147483648;   // semente fixa: a mesma amostra se repetir
const A = [...L].sort(() => acaso() - 0.5).slice(0, +(nA || 6));
const porGeo = {}; for (const x of L) porGeo[x.geo] = (porGeo[x.geo] || 0) + 1;
const porSetor = {}; for (const x of L) porSetor[x.sector] = (porSetor[x.sector] || 0) + 1;
console.log(`[${fonte}] ${L.length} prontas | pinos ${JSON.stringify(porGeo)} | com email ${L.filter(x => x.email).length} | com site ${L.filter(x => x.website).length}`);
console.log('  ofícios:', Object.entries(porSetor).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join(', '));
for (const x of A) console.log(`  · ${x.name} | ${x.sectors.join(',')} | ${x.address}, ${x.postal_code} ${x.city} | ${x.lat.toFixed(5)},${x.lng.toFixed(5)} (${x.geo}) | ${x.phone} ${x.email} ${x.website}\n    ${x.description.slice(0, 230)}`);
