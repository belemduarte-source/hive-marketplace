// Pesquisa no servidor: o site pede só o que mostra (uma página de resultados, os
// pontos ou grupos do mapa, as contagens), em vez de descarregar o catálogo todo.
// A normalização (sem acentos nem pontuação) é a função SQL hivex_norm, criada em
// MIGRATIONS (app.js), e tem de dar o mesmo que norm() aqui e _pesqNorm no site.
const pool = require('./db');
const { AREA_DE } = require('./areas');

const norm = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

const HAY = 'hivex_procura(name, cae, tags)';
const NOME = 'hivex_norm(name)';
const CIDADE = 'hivex_norm(city)';
const CIDADE_CURTA = "hivex_norm(split_part(city, '(', 1))";   // "Alcabideche (Cascais)" também é "Alcabideche"
// O mesmo critério do site (_ccTemLicenca): alvará de obra pública em Portugal ou licença estrangeira
const LICENCA = `((COALESCE(alvara, '') <> '' AND NOT alvara_declarado AND country = 'pt'
    AND NOT (alvara ~* '\\mPAR\\M' AND alvara !~* '\\mPUB\\M'))
  OR EXISTS (SELECT 1 FROM unnest(tags) x WHERE btrim(x) ~* '^(licença (l&i|ccb|dcwp|cslb)|registo rbq)$'))`;

const num = (v, min, max) => { const n = Number(v); return v !== '' && v != null && Number.isFinite(n) && n >= min && n <= max ? n : null; };
const lista = (v, max, tam) => String(v || '').split(',').map(s => s.trim()).filter(s => s && s.length <= tam).slice(0, max);

// Distância em km (haversine) até ao ponto ($a, $b)
const kmAte = (a, b) => `6371 * 2 * asin(least(1, sqrt(
    power(sin(radians(lat::float8 - ${a}) / 2), 2) +
    cos(radians(${a})) * cos(radians(lat::float8)) * power(sin(radians(lng::float8 - ${b}) / 2), 2))))`;

// Parâmetros do pedido → condições SQL. `p(v)` junta um parâmetro e devolve $n.
function filtros(q) {
  const params = [];
  const p = (v) => { params.push(v); return '$' + params.length; };
  const onde = [`status = 'approved'`];

  const pais = String(q.pais || '').toLowerCase();
  if (/^[a-z]{2}$/.test(pais)) onde.push(`country = ${p(pais)}`);
  const areas = lista(q.areas, 120, 60);
  if (areas.length) { const a = p(areas); onde.push(`(sector = ANY(${a}::text[]) OR sectors && ${a}::text[])`); }
  if (q.tag) onde.push(`${p(String(q.tag).slice(0, 60))} = ANY(tags)`);
  const faixa = /^([0-5](?:\.\d)?)-([0-5](?:\.\d)?)$/.exec(String(q.aval || ''));
  if (faixa) onde.push(`COALESCE(rating, 0) BETWEEN ${p(+faixa[1])} AND ${p(+faixa[2])}`);
  if (q.top === '1') onde.push('top_rated');
  if (q.ver === '1') onde.push('verified IS TRUE');
  if (q.novo === '1') onde.push('is_new IS TRUE');
  if (q.alvara === '1') onde.push(LICENCA);
  if (q.comalvara === '1') onde.push(`COALESCE(alvara, '') <> '' AND NOT alvara_declarado`);
  if (q.tel === '1') onde.push(`COALESCE(phone, '') <> ''`);
  if (q.email === '1') onde.push(`COALESCE(email, '') <> ''`);
  if (q.site === '1') onde.push(`COALESCE(website, '') <> ''`);
  if (q.gerida === '1') onde.push('created_by IS NOT NULL AND created_by <> 7');
  if (q.dest === '1') onde.push('featured IS TRUE');
  if (q.semdest === '1') onde.push('featured IS NOT TRUE');
  if (q.ordem === 'nota') onde.push('rating >= 4');
  if (q.ordem === 'avaliacoes') onde.push('reviews >= 100');

  // Ponto de referência e raio. Sem raio, o ponto só serve para ordenar.
  const lat = num(q.lat, -90, 90), lng = num(q.lng, -180, 180), km = num(q.km, 0.1, 20000);
  let dist = null;
  if (lat != null && lng != null) {
    const a = p(lat), b = p(lng);
    dist = kmAte(a, b);
    // a contagem não usa a distância, e o Postgres recusa parâmetros que ninguém lê
    onde.push(`${a}::float8 IS NOT NULL AND ${b}::float8 IS NOT NULL`);
    if (km != null) {
      const dLat = km / 110.5, dLng = km / (110.5 * Math.max(0.05, Math.cos((Math.abs(lat) + dLat) * Math.PI / 180)));
      onde.push(`lat BETWEEN ${p(lat - dLat)} AND ${p(lat + dLat)}`);
      if (lng - dLng > -180 && lng + dLng < 180) onde.push(`lng BETWEEN ${p(lng - dLng)} AND ${p(lng + dLng)}`);
      onde.push(`${dist} <= ${p(km)}`);
    }
  }
  // clat,clng: o ponto de onde se ordena, quando não é o centro do raio
  // (a lista "Próximas" ordena pelo centro da vista, dentro do raio pesquisado)
  const clat = num(q.clat, -90, 90), clng = num(q.clng, -180, 180);
  if (clat != null && clng != null) {
    const a = p(clat), b = p(clng);
    dist = kmAte(a, b);
    onde.push(`${a}::float8 IS NOT NULL AND ${b}::float8 IS NOT NULL`);
  }
  // Zona visível do mapa: oeste,sul,este,norte
  const bb = String(q.bbox || '').split(',').map(Number);
  if (bb.length === 4 && bb.every(Number.isFinite)) {
    const [o, s, e, n] = bb;
    onde.push(`lat BETWEEN ${p(s)} AND ${p(n)}`);
    onde.push(o <= e ? `lng BETWEEN ${p(o)} AND ${p(e)}` : `(lng >= ${p(o)} OR lng <= ${p(e)})`);   // antimeridiano
  }
  return { onde, params, p, dist };
}

// Texto: todas as palavras no nome, CAE ou etiquetas. Só quando isso não existe em
// empresa nenhuma é que se toleram gralhas ("eletrecista").
async function condicaoTexto(texto, p) {
  const palavras = norm(texto).split(' ').filter(Boolean).slice(0, 8);
  if (!palavras.length) return null;
  const exata = palavras.map((_, i) => `${HAY} LIKE $${i + 1}`).join(' AND ');
  const { rows } = await pool.query(
    `SELECT EXISTS (SELECT 1 FROM companies WHERE status = 'approved' AND ${exata}) AS ha`,
    palavras.map(w => `%${w}%`));
  if (rows[0].ha) return palavras.map(w => `${HAY} LIKE ${p(`%${w}%`)}`).join(' AND ');
  return palavras.map(w => w.length <= 3 ? `${HAY} LIKE ${p(`%${w}%`)}` : `word_similarity(${p(w)}, ${HAY}) >= 0.45`).join(' AND ');
}

async function montarOnde(q) {
  const f = filtros(q);
  if (q.q) {
    const t = await condicaoTexto(String(q.q).slice(0, 120), f.p);
    if (t) f.onde.push(t);
  }
  return f;
}

// Sabendo de onde se procura, uma destacada só passa à frente até esta distância:
// mais longe, não serve a quem procura (pedido do dono, 01/01/2027). A coluna do
// mapa faz o mesmo no browser (_DEST_KM).
const DEST_KM = 25;
function ordenar(q, dist) {
  const dest = q.destprimeiro === '0' ? '' : dist ? `COALESCE(featured AND ${dist} <= ${DEST_KM}, FALSE) DESC, ` : 'featured DESC NULLS LAST, ';
  const fim = 'created_at DESC, id DESC';
  // `por` manda na ordem sem mexer nos filtros (o "Ordenar" da página)
  // Sem a zona do mapa a limitar, as empresas até 300 km vêm primeiro: por nome,
  // quem está em Portugal via à cabeça empresas de outros países
  const zona = dist && !q.bbox ? `(${dist} <= 300) DESC NULLS LAST, ` : '';
  if (q.por === 'nota') return `${dest}${zona}rating DESC NULLS LAST, ${dist ? dist + ', ' : ''}id`;
  if (q.por === 'ficha') return `${dest}${zona}${FICHA} DESC, ${dist ? dist + ', ' : ''}id`;
  if (q.por === 'nome') return `${dest}${zona}lower(name), id`;
  if (q.por === 'perto' && dist) return `${dest}${dist} ASC NULLS LAST, id`;
  // as três melhores da página inicial: a nota pesada pelo número de avaliações
  if (q.ordem === 'geral') return `${dest}COALESCE(rating, 0) * log(COALESCE(reviews, 0) + 10) DESC, ${fim}`;
  if (q.ordem === 'nota') return `${dest}rating DESC NULLS LAST, ${fim}`;
  if (q.ordem === 'avaliacoes') return `${dest}reviews DESC NULLS LAST, ${fim}`;
  if (q.ordem === 'nome') return `${dest}lower(name), id`;
  return dist ? `${dest}${dist} ASC NULLS LAST, id` : `${dest}rating DESC NULLS LAST, ${fim}`;
}

// Uma página de resultados e quantos são ao todo
async function resultados(q, COLS) {
  const ids = lista(q.ids, 60, 18).filter(s => /^\d+$/.test(s));
  if (q.ids != null || q.nif != null) {
    const nif = String(q.nif || '').replace(/\D/g, '');
    const { rows } = nif.length === 9
      ? await pool.query(`SELECT ${COLS} FROM companies WHERE status = 'approved' AND nif = $1 LIMIT 6`, [nif])
      : await pool.query(`SELECT ${COLS} FROM companies WHERE status = 'approved' AND id = ANY($1::bigint[])`, [ids]);
    return { total: rows.length, rows };
  }
  const f = await montarOnde(q);
  const n = Math.round(num(q.n, 0, 100) ?? 10), de = Math.round(num(q.de, 0, 100000) ?? 0);
  const onde = f.onde.join(' AND ');
  const buscar = (mais, params) => pool.query(
    `SELECT ${COLS}${f.dist ? `, round((${f.dist})::numeric, 2)::float8 AS km` : ''}
       FROM companies WHERE ${mais}${onde} ORDER BY ${ordenar(q, f.dist)} LIMIT ${n} OFFSET ${de}`, params);
  // Com texto, a procura é a parte cara (nomes parecidos): faz-se uma só vez, a
  // contar, e com poucos resultados a lista vai buscar só esses, pelo id
  if (q.q && n) {
    const MAX = 500;
    const { rows: [c] } = await pool.query(`SELECT COUNT(*)::int AS n, (array_agg(id))[1:${MAX}] AS ids FROM companies WHERE ${onde}`, f.params);
    if (!c.n) return { total: 0, rows: [] };
    const r = c.n <= MAX ? await buscar(`id = ANY($${f.params.length + 1}::bigint[]) AND `, [...f.params, c.ids]) : await buscar('', f.params);
    return { total: c.n, rows: r.rows };
  }
  const [t, r] = await Promise.all([
    pool.query(`SELECT COUNT(*)::int AS n FROM companies WHERE ${onde}`, f.params),
    n ? buscar('', f.params) : { rows: [] },
  ]);
  return { total: t.rows[0].n, rows: r.rows };
}

// Mapa: com poucas empresas na zona vão todas; com muitas, agrupadas numa grelha
// de cerca de 60 píxeis ao zoom pedido.
const MAX_PONTOS = 600, MAX_PONTOS_PERTO = 1500;
async function mapa(q, COLS) {
  const f = await montarOnde(q);
  const bb = String(q.bbox || '').split(',').map(Number);
  if (bb.length !== 4 || !bb.every(Number.isFinite)) return null;
  const z = Math.min(20, Math.max(1, num(q.z, 0, 24) ?? 7));
  // a célula nunca é menor que 1/96 da zona pedida: um endereço com o mundo todo
  // e o zoom máximo devolvia quase o catálogo inteiro
  const largura = bb[2] >= bb[0] ? bb[2] - bb[0] : 360 - (bb[0] - bb[2]);
  const lado = Math.max(360 * 60 / (256 * Math.pow(2, Math.floor(z))), Math.min(360, largura) / 96, Math.min(180, Math.abs(bb[3] - bb[1])) / 96);
  const onde = f.onde.concat('lat IS NOT NULL AND lng IS NOT NULL').join(' AND ');
  const n = f.params.length;
  const { rows: celulas } = await pool.query(
    `SELECT COUNT(*)::int AS n, AVG(lat)::float8 AS lat, AVG(lng)::float8 AS lng, MIN(id) AS id
       FROM companies WHERE ${onde}
      GROUP BY floor(lng::float8 / $${n + 1}), floor(lat::float8 / $${n + 2})`,
    [...f.params, lado, lado * 0.75]);
  const total = celulas.reduce((s, c) => s + c.n, 0);
  if (total <= (z >= 14 && largura < 1 ? MAX_PONTOS_PERTO : MAX_PONTOS)) {
    const { rows } = await pool.query(`SELECT ${COLS} FROM companies WHERE ${onde}`, f.params);
    return { total, grupos: [], rows };
  }
  const sos = celulas.filter(c => c.n === 1).slice(0, MAX_PONTOS_PERTO).map(c => c.id);
  const inteiras = new Set(sos);
  const { rows } = sos.length
    ? await pool.query(`SELECT ${COLS} FROM companies WHERE id = ANY($1::bigint[])`, [sos])
    : { rows: [] };
  const r5 = (v) => Math.round(v * 1e5) / 1e5;
  return { total, grupos: celulas.filter(c => !inteiras.has(c.id) || c.n > 1).map(c => [r5(c.lat), r5(c.lng), c.n]), rows };
}

// Contagens por área, etiqueta e país para os filtros
async function facetas(q) {
  const f = await montarOnde(q);
  const onde = f.onde.join(' AND ');
  // so=areas: só quantas há em cada atividade, contadas como o filtro as escolhe
  if (q.so === 'areas') {
    const { rows } = await pool.query(`SELECT x.s AS k, COUNT(*)::int AS n FROM companies,
        LATERAL (SELECT DISTINCT unnest(array_append(COALESCE(sectors, '{}'), sector)) AS s) x
       WHERE ${onde} GROUP BY 1`, f.params);
    return { setores: Object.fromEntries(rows.filter(r => r.k).map(r => [r.k, r.n])) };
  }
  const [setores, principais, tags, paises, extra] = await Promise.all([
    pool.query(`SELECT s AS k, COUNT(*)::int AS n FROM companies,
        LATERAL unnest(CASE WHEN cardinality(sectors) > 0 THEN sectors ELSE ARRAY[sector] END) s
       WHERE ${onde} GROUP BY 1`, f.params),
    pool.query(`SELECT sector AS k, COUNT(*)::int AS n FROM companies WHERE ${onde} GROUP BY 1`, f.params),
    pool.query(`SELECT tg AS k, COUNT(*)::int AS n FROM companies, LATERAL unnest(tags) tg
       WHERE ${onde} GROUP BY 1 ORDER BY 2 DESC, 1 LIMIT 300`, f.params),
    pool.query(`SELECT lower(country) AS k, COUNT(*)::int AS n FROM companies WHERE ${onde} GROUP BY 1`, f.params),
    pool.query(`SELECT COUNT(*)::int AS total, COALESCE(bool_or(reviews > 0), FALSE) AS avaliacoes,
        COUNT(*) FILTER (WHERE verified)::int AS verificadas FROM companies WHERE ${onde}`, f.params),
  ]);
  const obj = (r) => Object.fromEntries(r.rows.filter(x => x.k).map(x => [x.k, x.n]));
  return { total: extra.rows[0].total, avaliacoes: extra.rows[0].avaliacoes, verificadas: extra.rows[0].verificadas,
    setores: obj(setores), principais: obj(principais), tags: obj(tags), paises: obj(paises) };
}

// O que há no catálogo sobre o texto escrito: que terras são as candidatas `t` e
// se o texto é o nome de uma empresa. O site decide o resto (_pesqDecide).
const SUFIXOS = / (?:lda|limitada|unipessoal|uni|unip|sociedade|s a|sa|sl|slu|sarl|sas|gmbh|ltd|e filhos)(?= )/g;
async function interpretar(q) {
  const texto = norm(String(q.q || '').slice(0, 120));
  const termos = [...new Set(String(q.t || '').split('|').map(norm).filter(s => s.length > 1 && s.length <= 60))].slice(0, 150);
  const out = { terras: {}, nome: { tudo: false, seguido: false, palavras: false } };
  const tarefas = [];
  if (termos.length) tarefas.push(pool.query(
    `SELECT CASE WHEN ${CIDADE} = ANY($1::text[]) THEN ${CIDADE} ELSE ${CIDADE_CURTA} END AS k,
            lower(country) AS cc, COUNT(*)::int AS n,
            percentile_disc(0.5) WITHIN GROUP (ORDER BY lat) AS lat,
            percentile_disc(0.5) WITHIN GROUP (ORDER BY lng) AS lng,
            mode() WITHIN GROUP (ORDER BY btrim(city)) AS nome
       FROM companies
      WHERE status = 'approved' AND lat IS NOT NULL AND lng IS NOT NULL
        AND (${CIDADE} = ANY($1::text[]) OR ${CIDADE_CURTA} = ANY($1::text[]))
      GROUP BY 1, 2`, [termos]).then(({ rows }) => {
    for (const r of rows) (out.terras[r.k] = out.terras[r.k] || {})[r.cc || 'pt'] = { n: r.n, lat: +r.lat, lng: +r.lng, nome: r.nome };
  }));
  if (texto.length >= 2) {
    // começa o nome e o resto são só "Lda", "Unipessoal"...
    tarefas.push(pool.query(
      `SELECT ${NOME} AS n FROM companies WHERE status = 'approved' AND (${NOME} = $1 OR ${NOME} LIKE $2) LIMIT 50`,
      [texto, texto + ' %']).then(({ rows }) => {
      out.nome.tudo = rows.some(r => (' ' + r.n + ' ').slice(texto.length + 1).replace(SUFIXOS, '').trim() === '');
    }));
    tarefas.push(pool.query(
      `SELECT EXISTS (SELECT 1 FROM companies WHERE status = 'approved' AND (${NOME} LIKE $1 OR ${NOME} LIKE $2)) AS ha`,
      [texto + '%', '% ' + texto + '%']).then(({ rows }) => { out.nome.seguido = rows[0].ha; }));
    const palavras = texto.split(' ').filter(w => w.length > 2 || /^\d+$/.test(w)).slice(0, 8);
    if (palavras.length > 1) {
      const conds = palavras.map((_, i) => `${NOME} LIKE $${i * 2 + 1} AND (' ' || ${NOME} || ' ') LIKE $${i * 2 + 2}`);
      tarefas.push(pool.query(
        `SELECT EXISTS (SELECT 1 FROM companies WHERE status = 'approved' AND country = 'pt' AND ${conds.join(' AND ')}) AS ha`,
        palavras.flatMap(w => [`%${w}%`, `% ${w} %`])).then(({ rows }) => { out.nome.palavras = rows[0].ha; }));
    }
  }
  await Promise.all(tarefas);
  return out;
}

// Terras para as sugestões (por início de palavra) ou a mais próxima de um ponto
async function terras(q) {
  const lat = num(q.lat, -90, 90), lng = num(q.lng, -180, 180);
  if (lat != null && lng != null) {
    const { rows } = await pool.query(
      `SELECT btrim(city) AS cidade, lower(country) AS cc FROM companies
        WHERE status = 'approved' AND COALESCE(city, '') <> ''
          AND lat BETWEEN $3 AND $4 AND lng BETWEEN $5 AND $6 AND ${kmAte('$1', '$2')} <= 8
        ORDER BY ${kmAte('$1', '$2')} LIMIT 1`,
      [lat, lng, lat - 0.08, lat + 0.08, lng - 0.15, lng + 0.15]);
    return rows;
  }
  const pre = [...new Set(lista(q.p, 2, 60).map(norm).filter(s => s.length >= 2))];
  if (!pre.length) return [];
  const f = filtros({ areas: q.areas });
  const conds = pre.map(x => `${CIDADE} LIKE ${f.p(x + '%')} OR ${CIDADE} LIKE ${f.p('% ' + x + '%')}`);
  const { rows } = await pool.query(
    `SELECT ${CIDADE} AS k, lower(country) AS cc, COUNT(*)::int AS n, mode() WITHIN GROUP (ORDER BY btrim(city)) AS cidade,
            percentile_disc(0.5) WITHIN GROUP (ORDER BY lat) AS lat, percentile_disc(0.5) WITHIN GROUP (ORDER BY lng) AS lng
       FROM companies WHERE ${f.onde.join(' AND ')} AND (${conds.join(' OR ')})
      GROUP BY 1, 2 ORDER BY (lower(country) = 'pt') DESC, COUNT(*) DESC LIMIT 40`, f.params);
  return rows.map(r => ({ ...r, lat: r.lat == null ? null : +r.lat, lng: r.lng == null ? null : +r.lng }));
}

// "Top 3 por área": proximidade 40%, ficha completa 30%, avaliações 30%
// (a mesma fórmula de _recsFicha e _recsAval no site)
const FICHA = `least(1, (
    2 * (COALESCE(website, '') <> '')::int + 1.5 * (COALESCE(email, '') <> '')::int + 1.5 * (COALESCE(phone, '') <> '')::int +
    2 * (COALESCE(alvara, '') <> '' AND NOT alvara_declarado)::int + (logo IS NOT NULL)::int +
    (featured IS TRUE AND COALESCE(description, '') <> '')::int + (verified IS TRUE)::int) / 10.0)`;
const AVAL = `((COALESCE(rating, 0) * COALESCE(reviews, 0) + 3.5 * 5) / (COALESCE(reviews, 0) + 5)) / 5.0`;
async function recomendar(q, COLS) {
  const areas = lista(q.areas, 12, 60);
  const km = num(q.km, 1, 500);
  if (!areas.length || km == null || num(q.lat, -90, 90) == null || num(q.lng, -180, 180) == null) return null;
  return Promise.all(areas.map(async (area) => {
    const f = filtros({ areas: area, lat: q.lat, lng: q.lng, km: String(km) });
    const onde = f.onde.join(' AND ');
    const raio = f.p(km);
    const prox = `greatest(0, 1 - (${f.dist}) / ${raio}::float8)`;
    const [t, r] = await Promise.all([
      pool.query(`SELECT COUNT(*)::int AS n FROM companies WHERE ${onde}`, f.params.slice(0, -1)),
      pool.query(
        `SELECT ${COLS}, (${f.dist})::float8 AS km, (${prox})::float8 AS r_prox, (${FICHA})::float8 AS r_ficha, (${AVAL})::float8 AS r_aval
           FROM companies WHERE ${onde}
          ORDER BY 0.4 * ${prox} + 0.3 * ${FICHA} + 0.3 * ${AVAL} DESC, ${f.dist} LIMIT 3`, f.params),
    ]);
    return { area, total: t.rows[0].n, rows: r.rows };
  }));
}

// A lista arrumada por área (g=area) ou por atividade (g=atividade): quantas empresas há em
// cada uma e as primeiras de cada, pela mesma ordem da pesquisa. Uma empresa que trabalha em
// duas áreas aparece nas duas, como no filtro. Com atividades escolhidas, só contam essas.
async function grupos(q, COLS) {
  if (q.g !== 'area' && q.g !== 'atividade') return null;
  const f = await montarOnde(q);
  const so = lista(q.areas, 120, 60), pares = Object.entries(AREA_DE).filter(([s]) => !so.length || so.includes(s));
  const s = f.p(pares.map(x => x[0])), g = f.p(pares.map(x => x[q.g === 'area' ? 1 : 0]));
  const n = f.p(Math.round(num(q.n, 1, 12) ?? 3));
  // primeiro só os ids: as colunas da empresa (o logótipo é grande) vão-se buscar às poucas que se mostram
  const { rows } = await pool.query(
    `WITH r AS MATERIALIZED (
       SELECT * FROM (
         SELECT id, x.g, COUNT(*) OVER (PARTITION BY x.g)::int AS total,
                row_number() OVER (PARTITION BY x.g ORDER BY ${ordenar(q, f.dist)}) AS lugar
           FROM companies, LATERAL (SELECT DISTINCT m.g FROM unnest(array_append(COALESCE(sectors, '{}'), sector)) u(s)
             JOIN unnest(${s}::text[], ${g}::text[]) m(s, g) USING (s)) x
          WHERE ${f.onde.join(' AND ')}) t
        WHERE lugar <= ${n}::int)
     SELECT r.g, r.total, e.* FROM r, LATERAL (SELECT ${COLS}${f.dist ? `, round((${f.dist})::numeric, 2)::float8 AS km` : ''} FROM companies WHERE companies.id = r.id) e
      ORDER BY r.g, r.lugar`, f.params);
  const out = new Map();
  for (const { g, total, ...e } of rows) { if (!out.has(g)) out.set(g, { g, total, rows: [] }); out.get(g).rows.push(e); }
  return [...out.values()];
}

// ── Rotas (montadas em routes/companies.js) ──
// Só parâmetros conhecidos chegam à base: um parâmetro inventado fazia um endereço
// novo, que a CDN não conhece, e com ele mais uma leitura.
const FILTRO = ['q', 'areas', 'tag', 'pais', 'aval', 'top', 'ver', 'novo', 'alvara', 'comalvara', 'tel', 'email', 'site', 'gerida', 'dest', 'semdest', 'ordem', 'lat', 'lng', 'km', 'bbox'];
const ACEITES = {
  pesquisa: new Set([...FILTRO, 'clat', 'clng', 'por', 'destprimeiro', 'n', 'de', 'ids', 'nif']),
  mapa: new Set([...FILTRO, 'z']),
  grupos: new Set([...FILTRO, 'clat', 'clng', 'por', 'destprimeiro', 'n', 'g']),
  facetas: new Set([...FILTRO, 'so']),
  interpretar: new Set(['q', 't']),
  terras: new Set(['p', 'areas', 'lat', 'lng']),
  recomendar: new Set(['areas', 'lat', 'lng', 'km']),
};
const CURTA = 'public, max-age=0, s-maxage=300, stale-while-revalidate=3600, stale-if-error=86400';
const LONGA = 'public, max-age=0, s-maxage=3600, stale-while-revalidate=86400, stale-if-error=604800';

function montar(router, { COLS, compactRow }) {
  const rota = (nome, cache, fn) => router.get('/' + nome, async (req, res, next) => {
    try {
      if (Object.entries(req.query).some(([k, v]) => !ACEITES[nome].has(k) || typeof v !== 'string')) {
        return res.status(400).json({ error: 'Pedido inválido' });
      }
      const out = await fn(req.query);
      if (out === null) return res.status(400).json({ error: 'Pedido inválido' });
      res.set('Cache-Control', cache);
      res.json(out);
    } catch (e) { next(e); }
  });
  const limpa = (r) => { const o = compactRow(r); if (r.km != null) o.km = r.km; return o; };

  rota('pesquisa', CURTA, async (q) => {
    const { total, rows } = await resultados(q, COLS);
    return { total, itens: rows.map(limpa) };
  });
  rota('mapa', CURTA, async (q) => {
    const m = await mapa(q, COLS);
    return m && { total: m.total, grupos: m.grupos, itens: m.rows.map(limpa) };
  });
  rota('grupos', CURTA, async (q) => {
    const r = await grupos(q, COLS);
    return r && r.map(({ g, total, rows }) => ({ g, total, itens: rows.map(limpa) }));
  });
  rota('facetas', LONGA, facetas);
  rota('interpretar', CURTA, interpretar);
  rota('terras', LONGA, terras);
  rota('recomendar', CURTA, async (q) => {
    const areas = await recomendar(q, COLS);
    return areas && areas.map(({ area, total, rows }) => ({ area, total,
      itens: rows.map(r => ({ ...compactRow(r), km: r.km, r_prox: r.r_prox, r_ficha: r.r_ficha, r_aval: r.r_aval })) }));
  });
}

module.exports = { montar, norm };
