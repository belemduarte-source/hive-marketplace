// Volta a buscar ao IMPIC os detalhes (habilitações) que faltam em cache/det. Um só cliente, ritmo de IMPIC_GAP_MS.
// Sem argumentos: as fichas PUB da importação que estão no mapa e têm ≤ 6 linhas (as do passo das licenças).
// Com um ficheiro: node det-refazer.js chaves.json  (lista de chaves "17-<nº>" / "18-<nº>"); REFAZER=1 renova as que não são de hoje.
// Licença que já não aparece, ou com outro NIF, fica em det-sem.jsonl (essa ficha não recebe atividades pela licença).
const dados = require('./dados');   // ficheiros de dados fora do repositório (IMPIC_DADOS)
const fs = require('fs');
const path = require('path');
const { post } = require('./impic-lib');
const F = require('./ficha');
const D = f => dados(f);
const ler = f => fs.readFileSync(D(f), 'utf8').split('\n').filter(Boolean).map(l => { try { return JSON.parse(l); } catch (_) { return null; } }).filter(Boolean);

function chavesLicencas() {
  const ret = new Set(ler('corrigidas.jsonl').filter(x => x.acao === 'retirada').map(x => +x.id));
  const nh = new Map(); for (const r of ler('processadas.jsonl')) if (r.det) nh.set(r.key, r.det.nHabs);
  return ler('inseridas.jsonl').filter(x => !ret.has(+x.id) && /PUB/.test(x.alvara) && nh.get(x.key) > 0 && nh.get(x.key) <= 6).map(x => ({ key: x.key, nif: x.nif }));
}

(async () => {
  const arg = process.argv[2];
  const lista = arg ? JSON.parse(fs.readFileSync(D(arg), 'utf8')).map(k => typeof k === 'string' ? { key: k } : k) : chavesLicencas();
  const sem = new Set(fs.existsSync(D('det-sem.jsonl')) ? ler('det-sem.jsonl').map(x => x.key) : []);
  // REFAZER=1: volta a pedir mesmo o que está em cache, se o ficheiro não for de hoje (confirmar antes de gravar)
  const hoje = new Date().toISOString().slice(0, 10);
  const velho = f => !fs.existsSync(f) || (process.env.REFAZER && fs.statSync(f).mtime.toISOString().slice(0, 10) !== hoje);
  const falta = lista.filter(x => velho(D('cache/det/' + x.key + '.json')) && !sem.has(x.key));
  console.log(`${new Date().toISOString()} chaves ${lista.length} | já em cache ${lista.length - falta.length - lista.filter(x => sem.has(x.key)).length} | sem detalhe antes ${lista.filter(x => sem.has(x.key)).length} | a buscar ${falta.length}`);
  let ok = 0, semDet = 0, falhas = 0;
  for (const [i, x] of falta.entries()) {
    const [obj, nl] = x.key.split('-');
    try {
      const d = F.parseDetalhe(await post({ id_type: 8, id_object: +obj, informacao: 'true', info: 'NUMERO_LICENCA', value: nl, nl }));
      if (d.alvara && d.nome && (!x.nif || d.nif === x.nif)) { fs.writeFileSync(D('cache/det/' + x.key + '.json'), JSON.stringify(d)); ok++; }
      else { fs.appendFileSync(D('det-sem.jsonl'), JSON.stringify({ t: new Date().toISOString(), key: x.key, motivo: !d.alvara ? 'sem licença' : 'outro NIF ' + d.nif }) + '\n'); semDet++; }
    } catch (e) { falhas++; console.log('falhou', x.key, e.message.slice(0, 120)); }
    if ((i + 1) % 100 === 0) console.log(`${new Date().toISOString()} ${i + 1}/${falta.length} | ok ${ok} | sem detalhe ${semDet} | falhas ${falhas}`);
  }
  console.log(`${new Date().toISOString()} FIM | ok ${ok} | sem detalhe ${semDet} | falhas ${falhas}`);
})().catch(e => { console.error(e.message.slice(0, 300)); process.exit(1); });
