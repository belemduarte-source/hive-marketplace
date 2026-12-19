// Fora de Portugal: contagem de empresas aprovadas por quadrícula de ~1 km × atividade (UMA query agregada, sem logo).
// Serve para saber, offline, se uma candidata é a primeira da sua atividade a ≤ 10 km. Escreve mundo-grelha.json.
const dados = require('./dados');   // ficheiros de dados fora do repositório (IMPIC_DADOS)
const fs = require('fs');
const path = require('path');
const { q } = require('./db');
const D = f => dados(f);
const SAIDA = D(process.argv[2] || 'mundo-grelha.json');
(async () => {
  const t0 = Date.now();
  const rows = await q(`
    SELECT lower(c.country) AS country, round(c.lat::numeric, 2)::float8 AS gy, round(c.lng::numeric, 2)::float8 AS gx, u.s, count(DISTINCT c.id)::int AS n
      FROM companies c
     CROSS JOIN LATERAL (SELECT DISTINCT v AS s FROM unnest(array_append(coalesce(c.sectors, '{}'::text[]), c.sector)) AS v WHERE v IS NOT NULL AND v <> '') u
     WHERE c.status = 'approved' AND lower(coalesce(c.country, '')) NOT IN ('pt', '') AND c.lat IS NOT NULL
     GROUP BY 1, 2, 3, 4`);
  fs.writeFileSync(SAIDA, JSON.stringify(rows));
  console.log(`[mundo-grelha] ${rows.length} linhas em ${Date.now() - t0} ms → ${path.basename(SAIDA)}`);
})().catch(e => { console.error('[mundo-grelha] ERRO', e.message.slice(0, 400)); process.exit(1); });
