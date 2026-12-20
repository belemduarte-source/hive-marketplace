// Fichas de teste (pilotos) que o dono não quis no site: mundo-nao-gravar.json, [{ fonte, id, name, phone, email, country }].
// Ficam de fora na seleção e na gravação, e também qualquer outra ficha da mesma empresa (o mesmo registo, telefone, email ou nome
// no mesmo país: uma empresa pode ter várias licenças). Se o dono as quiser, apaga-se o ficheiro.
const dados = require('./dados');   // ficheiros de dados fora do repositório (IMPIC_DADOS)
const fs = require('fs');
const path = require('path');
const F = require('./ficha');
const M = require('./mundo-lib');
const D = f => dados(f);
const L = fs.existsSync(D('mundo-nao-gravar.json')) ? JSON.parse(fs.readFileSync(D('mundo-nao-gravar.json'), 'utf8')) : [];
const mail = s => String(s || '').trim().toLowerCase();
const ids = new Set(L.map(x => x.id)), emails = new Set(L.map(x => mail(x.email)).filter(Boolean));
const tels = new Set(L.map(x => x.country + M.telNacional(x.country, x.phone))), nomes = new Set(L.map(x => x.country + F.N(x.name)));
const ehTeste = ({ id, pais, tel, email, nome }) => { const t = M.telNacional(pais, tel);
  return ids.has(id) || (!!t && tels.has(pais + t)) || (!!mail(email) && emails.has(mail(email))) || nomes.has(pais + F.N(nome)); };
module.exports = { ehTeste, total: L.length };
