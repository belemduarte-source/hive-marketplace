// Aplica correções revistas a fichas já publicadas (sites que não são da empresa, ofícios errados, fichas a retirar).
//   node mundo-corrigir.js <plano.json>            → ensaio: lê as fichas e diz o que mudaria (nada gravado)
//   node mundo-corrigir.js <plano.json> --gravar   → grava, SÓ com o sim do dono para este plano; para no primeiro erro (402 = quota)
// Plano: [{ id, campo: 'website'|'email'|'sectors'|'status', antes, depois, motivo }]. Só muda se o valor na BD ainda for exatamente o
// "antes" (outra sessão ou o dono podem ter mexido). Guarda as linhas antes de mexer em <plano>-antes.json; reverter = gravar os "antes".
const fs = require('fs'), path = require('path'), { q } = require('./db');
const [plano] = process.argv.slice(2).filter(a => !a.startsWith('--')), GRAVAR = process.argv.includes('--gravar'); if (!plano) { console.log('uso: node mundo-corrigir.js <plano.json> [--gravar]'); process.exit(1); }
const P = JSON.parse(fs.readFileSync(plano, 'utf8')), CAMPOS = new Set(['website', 'email', 'sectors', 'status']);
const espera = ms => new Promise(r => setTimeout(r, ms)), igual = (a, b) => JSON.stringify(a ?? '') === JSON.stringify(b ?? '');
(async () => {
  if (P.some(x => !CAMPOS.has(x.campo) || !Number.isInteger(x.id))) throw new Error('plano com campo ou id inválido');
  const ids = [...new Set(P.map(x => x.id))], ler = () => q(`SELECT id::int id, name, status, website, email, sector, sectors FROM companies WHERE id = ANY($1)`, [ids]);
  const m = new Map((await ler()).map(r => [r.id, r])), ok = [], salta = [];
  for (const x of P) { const r = m.get(x.id); if (!r) salta.push([x, 'não existe']); else if (!igual(r[x.campo], x.antes)) salta.push([x, `na BD está ${JSON.stringify(r[x.campo])}`]); else ok.push(x); }
  const c = {}; for (const x of ok) { const k = x.campo + (x.campo === 'website' ? (x.depois ? ' trocado' : ' apagado') : ''); c[k] = (c[k] || 0) + 1; }
  console.log(`plano ${P.length} | a aplicar ${ok.length} ${JSON.stringify(c)} | salta ${salta.length}`); for (const [x, why] of salta) console.log('  SALTA', x.id, x.campo, why);
  const antes = path.join(path.dirname(path.resolve(plano)), path.basename(plano, '.json') + '-antes.json');
  if (!fs.existsSync(antes)) fs.writeFileSync(antes, JSON.stringify({ t: new Date().toISOString(), linhas: [...m.values()] }, null, 1));
  if (!GRAVAR) { console.log('(ensaio: nada gravado)'); return; }
  let feitas = 0; for (let i = 0; i < ok.length; i += 25) {
    for (const x of ok.slice(i, i + 25)) {
      const r = x.campo === 'sectors'
        ? await q(`UPDATE companies SET sectors = $2::text[], sector = $3, updated_at = now() WHERE id = $1 AND sectors = $4::text[] RETURNING id`, [x.id, x.depois, x.depois[0], x.antes])
        : await q(`UPDATE companies SET ${x.campo} = $2, updated_at = now() WHERE id = $1 AND coalesce(${x.campo}, '') = $3 RETURNING id`, [x.id, x.depois, x.antes ?? '']);
      if (r.length) feitas++; else console.log('  não mudou (alterada entretanto):', x.id, x.campo);
    }
    await espera(1000);
  }
  const depois = new Map((await ler()).map(r => [r.id, r])), certas = ok.filter(x => igual(depois.get(x.id)[x.campo], x.depois)).length;
  console.log(`GRAVADO: ${feitas} | releitura: ${certas}/${ok.length} com o valor novo`);
})().catch(e => { console.error('ERRO', /402|quota/i.test(e.message) ? 'Neon 402 (quota): PARADO' : '', e.message.slice(0, 300)); process.exit(1); });
