// Antes de gravar: confere cada escolhida de alvo-impic.json com o detalhe do IMPIC pedido hoje (det-refazer.js, REFAZER=1).
// Fora: licença que já não aparece, outro NIF ou detalhe que não é de hoje. A rever: nome, telefone, email ou código postal
// diferentes do que foi processado em outubro (a ficha grava-se com os dados de outubro, por isso uma mudança tem de ser vista).
// Escreve alvo-impic.json só com as que passam (cópia da anterior em alvo-impic-todas.json).
const dados = require('./dados');   // ficheiros de dados fora do repositório (IMPIC_DADOS)
const fs = require('fs');
const path = require('path');
const F = require('./ficha');
const D = f => dados(f);
const ler = f => fs.readFileSync(D(f), 'utf8').split('\n').filter(Boolean).map(l => { try { return JSON.parse(l); } catch (_) { return null; } }).filter(Boolean);
const hoje = new Date().toISOString().slice(0, 10);
const todas = JSON.parse(fs.readFileSync(D(fs.existsSync(D('alvo-impic-todas.json')) ? 'alvo-impic-todas.json' : 'alvo-impic.json'), 'utf8'));
if (!fs.existsSync(D('alvo-impic-todas.json'))) fs.writeFileSync(D('alvo-impic-todas.json'), JSON.stringify(todas));
const sem = new Map(fs.existsSync(D('det-sem.jsonl')) ? ler('det-sem.jsonl').map(x => [x.key, x.motivo]) : []);
const dig = s => String(s || '').replace(/\D/g, '').replace(/^351(?=\d{9}$)/, '');
const ok = [], fora = [], rever = [];
for (const x of todas) {
  const f = D('cache/det/' + x.key + '.json');
  if (sem.has(x.key)) { fora.push(`${x.key} ${x.name}: ${sem.get(x.key)}`); continue; }
  if (!fs.existsSync(f) || fs.statSync(f).mtime.toISOString().slice(0, 10) !== hoje) { fora.push(`${x.key} ${x.name}: detalhe não é de hoje`); continue; }
  const d = JSON.parse(fs.readFileSync(f, 'utf8'));
  if (d.nif !== x.nif) { fora.push(`${x.key} ${x.name}: NIF ${x.nif} → ${d.nif}`); continue; }
  const mud = [];
  if (F.N(d.nome) !== F.N(x.name)) mud.push(`nome "${d.nome}"`);
  const tels = (String(d.telefone || '').match(/\d[\d ]{7,}\d/g) || []).map(dig);
  if (x.phone && !tels.includes(dig(x.phone))) mud.push(`telefone ${d.telefone || '—'}`);
  const em = String(d.email || '').toLowerCase().trim();
  if (x.email && em && em !== x.email.toLowerCase()) mud.push(`email ${em}`);
  const cp = (d.morada.join(' ').match(/\d{4}-\d{3}/) || [])[0];
  if (cp && x.postal_code && cp !== x.postal_code) mud.push(`código postal ${cp}`);
  if (mud.length) rever.push({ key: x.key, name: x.name, mud });
  ok.push(x);
}
console.log(`escolhidas ${todas.length} | confirmadas hoje ${ok.length} | fora ${fora.length} | com mudanças a rever ${rever.length}`);
for (const s of fora) console.log('  FORA:', s);
for (const r of rever) console.log('  MUDOU:', r.key, r.name.slice(0, 40), '|', r.mud.join(' ; ').slice(0, 200));
fs.writeFileSync(D('alvo-impic.json'), JSON.stringify(ok));
