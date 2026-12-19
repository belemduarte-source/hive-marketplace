// Estónia: lê o JSON do e-Business Register (RIK, avaandmed; ~4,6 GB dentro do zip, descarregado com o sim do dono) em streaming
// pelo stdin (unzip -p ... | node mundo-ee-stream.js) e separa os objetos do array do topo sem carregar o ficheiro inteiro.
// node mundo-ee-stream.js --estrutura   → mostra a estrutura do primeiro registo (tipos no lugar dos valores)
// node mundo-ee-stream.js               → grava ee-construcao.jsonl: só registos com atividade EMTAK de construção/arquitetura
const dados = require('./dados');   // ficheiros de dados fora do repositório (IMPIC_DADOS)
const fs = require('fs');
const path = require('path');
const ESTRUTURA = process.argv.includes('--estrutura');
const FILTRO = /"emtak_kood"\s*:\s*"(41|42|43|711)/;   // 41–43 construção, 7111 arquitetura (só estes passam a JSON.parse)
const saida = ESTRUTURA ? null : fs.createWriteStream(dados('ee-construcao.jsonl'));
let prof = 0, str = false, esc = false, buf = [], n = 0, guardados = 0, feito = false;
const forma = v => Array.isArray(v) ? (v.length ? [forma(v[0])] : []) : (v && typeof v === 'object') ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, forma(x)])) : typeof v;
process.stdin.setEncoding('utf8');
process.stdin.on('data', bloco => {
  if (feito) return;
  for (let i = 0; i < bloco.length; i++) {
    const c = bloco[i];
    if (prof > 0) buf.push(c);
    if (str) { if (esc) esc = false; else if (c === '\\') esc = true; else if (c === '"') str = false; continue; }
    if (c === '"') { str = true; continue; }
    if (c === '{') { if (prof === 0) buf = ['{']; prof++; }
    else if (c === '}') {
      prof--;
      if (prof === 0) {
        const t = buf.join(''); buf = []; n++;
        if (ESTRUTURA) { console.log(JSON.stringify(forma(JSON.parse(t)), null, 1).slice(0, 4000)); feito = true; process.stdin.destroy(); return; }
        if (FILTRO.test(t)) { saida.write(t.replace(/\n/g, ' ') + '\n'); guardados++; }
        if (n % 50000 === 0) process.stderr.write(`[ee] ${n} registos lidos | ${guardados} de construção\n`);
      }
    }
  }
});
process.stdin.on('end', () => { if (saida) saida.end(); if (!ESTRUTURA) console.log(`[ee] fim: ${n} registos lidos | ${guardados} com atividade de construção/arquitetura → ee-construcao.jsonl`); });
process.stdin.on('error', () => {});
