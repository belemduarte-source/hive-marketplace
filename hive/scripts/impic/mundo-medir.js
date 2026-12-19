// Fotografia por país (Europa e América do Norte): UMA query agregada, só leitura, sem logo.
// Contagens por país (com canais e origem), por país × atividade e por país × cidade. Escreve mundo-bruto.json.
const dados = require('./dados');   // ficheiros de dados fora do repositório (IMPIC_DADOS)
const fs = require('fs');
const path = require('path');
const { q } = require('./db');
const D = f => dados(f);
const SAIDA = D(process.argv[2] || 'mundo-bruto.json');
const SQL = `
  WITH base AS (
    SELECT c.id, lower(coalesce(c.country, '')) AS country, lower(trim(c.city)) AS city, u.s,
           (coalesce(c.website, '') <> '') AS site, (coalesce(c.email, '') <> '') AS email, (coalesce(c.phone, '') <> '') AS tel,
           (coalesce(c.alvara, '') <> '' OR coalesce(c.nif, '') <> '') AS registo, (c.lat IS NOT NULL) AS pos,
           (c.created_by IS NOT NULL AND c.created_by <> 7) AS gerida, coalesce(c.tags[1], '') AS tag
      FROM companies c
     CROSS JOIN LATERAL (SELECT DISTINCT v AS s FROM unnest(array_append(coalesce(c.sectors, '{}'::text[]), c.sector)) AS v WHERE v IS NOT NULL AND v <> '') u
     WHERE c.status = 'approved')
  SELECT GROUPING(s)::int AS g_s, GROUPING(city)::int AS g_city, GROUPING(tag)::int AS g_tag, country, s, city, tag,
         count(DISTINCT id)::int AS n,
         count(DISTINCT id) FILTER (WHERE site)::int AS n_site, count(DISTINCT id) FILTER (WHERE email)::int AS n_email,
         count(DISTINCT id) FILTER (WHERE tel)::int AS n_tel, count(DISTINCT id) FILTER (WHERE registo)::int AS n_registo,
         count(DISTINCT id) FILTER (WHERE pos)::int AS n_pos, count(DISTINCT id) FILTER (WHERE gerida)::int AS n_gerida
    FROM base
   GROUP BY GROUPING SETS ((country), (country, s), (country, city), (country, tag))`;
(async () => {
  const t0 = Date.now();
  const rows = await q(SQL);
  fs.writeFileSync(SAIDA, JSON.stringify(rows));
  console.log(`[mundo] ${rows.length} linhas agregadas em ${Date.now() - t0} ms → ${path.basename(SAIDA)}`);
})().catch(e => { console.error('[mundo] ERRO', e.message.slice(0, 400)); process.exit(1); });
