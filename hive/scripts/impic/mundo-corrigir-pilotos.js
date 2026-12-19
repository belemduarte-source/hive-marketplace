// Duas correções nas fichas de piloto fora de PT, aprovadas pelo dono nesta sessão (19/12/2026, "yes"):
//  1) os 15 pilotos do gás de Espanha (75518–75532) ficaram com a descrição-placeholder (ofícios em português) → texto da licença do RII;
//  2) a ficha 75408 (Gouaud Renovations 78) mostra o email de uma rede de franquias (contact@avenir-renovations.fr, ~40 empresas) → apagado.
// Por omissão SÓ ENSAIO; grava com --gravar. Só mexe se o valor na BD ainda for exatamente o antigo. Antes: mundo-correcoes-antes.json.
const dados = require('./dados');   // ficheiros de dados fora do repositório (IMPIC_DADOS)
const fs = require('fs');
const path = require('path');
const { q } = require('./db');
const D = f => dados(f);
const GRAVAR = process.argv.includes('--gravar');
const EMAIL_REDE = 'contact@avenir-renovations.fr', ID_REDE = 75408;
(async () => {
  const C = JSON.parse(fs.readFileSync(D('correcao-descricoes-es-gas.json'), 'utf8'));   // [{ id, nif, name, antes, depois }]
  const ids = [...C.map(x => x.id), ID_REDE];
  const ler = () => q(`SELECT id::int id, nif, name, status, description, email, website, confidence::int confidence FROM companies WHERE id = ANY($1) ORDER BY id`, [ids]);
  const r = await ler(), m = new Map(r.map(x => [x.id, x]));
  const desc = C.filter(x => { const y = m.get(x.id); return y && y.nif === x.nif && y.description === x.antes; });
  const y = m.get(ID_REDE), email = y && (y.email || '').trim().toLowerCase() === EMAIL_REDE;
  console.log(`descrições: ${C.length} pedidas | ${desc.length} ainda com o texto antigo | email de rede em ${ID_REDE}: ${email ? 'sim' : 'não'} (site: ${y && y.website ? y.website : 'nenhum'}, confiança ${y && y.confidence})`);
  for (const x of C.filter(x => !desc.includes(x))) { const z = m.get(x.id); console.log('  SALTA', x.id, x.name, z ? `(na BD: ${z.nif} | ${String(z.description).slice(0, 60)})` : '(não está na BD)'); }
  if (!fs.existsSync(D('mundo-correcoes-antes.json'))) fs.writeFileSync(D('mundo-correcoes-antes.json'), JSON.stringify({ t: new Date().toISOString(), linhas: r }, null, 1));
  if (!GRAVAR) { console.log('(ensaio: nada gravado)'); return; }
  const a = desc.length ? await q(`UPDATE companies c SET description = v.d FROM unnest($1::int[], $2::text[], $3::text[]) AS v(id, d, antes)
      WHERE c.id = v.id AND c.description = v.antes RETURNING c.id::int id`, [desc.map(x => x.id), desc.map(x => x.depois), desc.map(x => x.antes)]) : [];
  const b = email ? await q(`UPDATE companies SET email = '' WHERE id = $1 AND lower(btrim(email)) = $2 RETURNING id::int id`, [ID_REDE, EMAIL_REDE]) : [];
  console.log(`GRAVADO: descrições ${a.length} (${a.map(x => x.id).join(', ')}) | email apagado ${b.length ? ID_REDE : 'nenhum'}`);
  const r2 = await ler(), m2 = new Map(r2.map(x => [x.id, x]));
  const ok = C.filter(x => (m2.get(x.id) || {}).description === x.depois).length;
  console.log(`releitura: ${ok}/${C.length} descrições novas | email de ${ID_REDE}: "${(m2.get(ID_REDE) || {}).email}" | todas aprovadas: ${r2.every(x => x.status === 'approved')}`);
})().catch(e => { console.error('ERRO', /402|quota/i.test(e.message) ? 'Neon 402 (quota): PARADO' : '', e.message.slice(0, 300)); process.exit(1); });
