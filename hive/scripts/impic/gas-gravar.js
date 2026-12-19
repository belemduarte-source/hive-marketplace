// Acrescenta a atividade 'gas' (Instalações de Gás) às fichas de gas-final.json: especialistas que estão na lista oficial
// da DGEG de entidades instaladoras e já estão no catálogo (gas-casar.js + revisão à mão). Por omissão SÓ ENSAIO; grava com --gravar.
// Só acrescenta a `sectors` (nunca altera `sector`), só em fichas importadas e não reclamadas (created_by = 7, aprovadas),
// em lotes pequenos, sobre o valor atual da BD. Log: gas-dgeg-alteradas.jsonl. Desfazer: --reverter --gravar.
const dados = require('./dados');   // ficheiros de dados fora do repositório (IMPIC_DADOS)
const fs = require('fs');
const path = require('path');
const { q } = require('./db');
const D = f => dados(f);
const GRAVAR = process.argv.includes('--gravar'), REVERTER = process.argv.includes('--reverter');
const LOG = D('gas-dgeg-alteradas.jsonl'), LOTE = 50;
if (fs.existsSync(D('gas-lote-em-curso.json'))) { console.error('[gas] há um lote interrompido (gas-lote-em-curso.json): conferir essas fichas na BD e apagar o ficheiro antes de continuar'); process.exit(1); }
const dorme = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  if (REVERTER) {
    const L = fs.readFileSync(LOG, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l));
    console.log('a reverter:', L.length, GRAVAR ? '' : '(ensaio: usar também --gravar)');
    if (!GRAVAR) return;
    for (let i = 0; i < L.length; i += LOTE) {
      // volta ao valor de antes se ninguém mexeu depois; se mexeu, só tira o 'gas'
      const lote = L.slice(i, i + LOTE).map(x => ({ id: x.id, antes: x.antes, depois: x.depois }));
      await q(`UPDATE companies c SET sectors = CASE WHEN c.sectors = ARRAY(SELECT jsonb_array_elements_text(v.depois)) AND v.antes IS NOT NULL AND jsonb_typeof(v.antes) = 'array'
                   THEN ARRAY(SELECT jsonb_array_elements_text(v.antes)) ELSE array_remove(c.sectors, 'gas') END, updated_at = NOW()
                 FROM jsonb_to_recordset($1::jsonb) AS v(id bigint, antes jsonb, depois jsonb) WHERE c.id = v.id AND c.created_by = 7`, [JSON.stringify(lote)]);
      await dorme(800);
    }
    console.log('revertido'); return;
  }
  const fim = JSON.parse(fs.readFileSync(D('gas-final.json'), 'utf8'));
  const feitos = fs.existsSync(LOG) ? new Set(fs.readFileSync(LOG, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l).id)) : new Set();
  const alvo = fim.filter(f => !feitos.has(f.id)).slice(0, +process.env.LIMITE || undefined);   // LIMITE: teste com poucas fichas
  const vivos = await q(`SELECT id::int id, sector, sectors, status, created_by::int created_by FROM companies WHERE id = ANY($1)`, [alvo.map(f => f.id)]);
  const porId = new Map(vivos.map(r => [r.id, r]));
  const fora = { naoAprovada: 0, geridaPelaEmpresa: 0, jaTemGas: 0 };
  const lista = [];
  for (const f of alvo) {
    const r = porId.get(f.id);
    if (!r || r.status !== 'approved') { fora.naoAprovada++; continue; }
    if (r.created_by !== 7) { fora.geridaPelaEmpresa++; continue; }
    if (r.sector === 'gas' || (r.sectors || []).includes('gas')) { fora.jaTemGas++; continue; }
    lista.push({ f, r });
  }
  console.log(`alvo ${alvo.length} | a alterar ${lista.length} | fora ${JSON.stringify(fora)}`);
  for (const x of lista.slice(0, 6)) console.log(' ', x.f.id, x.f.name.slice(0, 38), '|', (x.r.sectors || []).join(','), '+ gas');
  if (!GRAVAR) { console.log('(ensaio: nada gravado)'); return; }
  let feitosN = 0;
  for (let i = 0; i < lista.length; i += LOTE) {
    const lote = lista.slice(i, i + LOTE);
    // se a ligação cair a meio, este ficheiro diz que fichas estavam no lote (conferir na BD antes de repetir)
    fs.writeFileSync(D('gas-lote-em-curso.json'), JSON.stringify(lote.map(x => ({ id: x.f.id, antes: x.r.sectors }))));
    // sectors vazio: fica [sector, gas], para a lista continuar a incluir o ofício principal
    const r = await q(`UPDATE companies c SET sectors = CASE WHEN coalesce(array_length(c.sectors, 1), 0) = 0 THEN array_remove(ARRAY[c.sector, 'gas'], NULL) ELSE c.sectors || ARRAY['gas'] END, updated_at = NOW()
        FROM jsonb_to_recordset($1::jsonb) AS v(id bigint) WHERE c.id = v.id AND c.created_by = 7 AND c.status = 'approved'
         AND c.sector IS DISTINCT FROM 'gas' AND NOT ('gas' = ANY(coalesce(c.sectors, '{}'))) RETURNING c.id::int id, c.sectors`,
      [JSON.stringify(lote.map(x => ({ id: x.f.id })))]);
    const depois = new Map(r.map(o => [o.id, o.sectors]));
    for (const x of lote) { if (!depois.has(x.f.id)) continue; fs.appendFileSync(LOG, JSON.stringify({ t: new Date().toISOString(), id: x.f.id, name: x.f.name, sector: x.r.sector, antes: x.r.sectors, acrescentadas: ['gas'], depois: depois.get(x.f.id), porque: x.f.porque }) + '\n'); feitosN++; }
    fs.unlinkSync(D('gas-lote-em-curso.json'));
    console.log(`[gas] ${Math.min(i + LOTE, lista.length)}/${lista.length}`);
    await dorme(1000);
  }
  console.log(`[gas] GRAVADAS ${feitosN} fichas`);
})().catch(e => { console.error('[gas] ERRO', /402|quota/i.test(e.message) ? 'Neon 402 (quota): PARADO' : '', e.message.slice(0, 400)); process.exit(1); });
