#!/usr/bin/env node
/*
 * gerar-globo.js — as imagens do princípio da intro 3D: o globo, que se aproxima
 * pelas nuvens até ao sítio de quem está a ver. Saem em hive/frontend/globo/:
 *   terra      a Terra inteira, sem nuvens          (-g: computador; sem -g: telemóvel)
 *   iberia     a Península de perto                 (idem)
 *   nuvens     as nuvens de um dia, em cinzento     (idem)
 *   ceu        nuvens vistas de cima, que se repetem dos quatro lados: vermelho =
 *              quanto tapam, verde = quanto sol apanham
 *
 * Fotografias de satélite da NASA (domínio público): Blue Marble e VIIRS, pelo
 * serviço Global Imagery Browse Services (GIBS), do programa ESDIS. As do "ceu"
 * são calculadas aqui, no Chrome.
 *
 * Só é preciso correr para mudar as imagens. Têm cache de 1 ano no browser: subir
 * VERSAO aqui e no _introPedir, no <head> do index.html.
 *
 * Uso:  node hive/scripts/gerar-globo.js   (precisa de internet, do Chrome e do
 *       `npm install` feito em testes/ e em hive/)
 */
const fs = require('fs'), path = require('path');
const { createRequire } = require('module');
const { chromium } = createRequire(path.resolve(__dirname, '..', '..', 'testes', 'package.json'))('playwright-core');
const sharp = createRequire(path.resolve(__dirname, '..', 'package.json'))('sharp');

const VERSAO = 1, DIA = '2026-09-20';            // um dia com nuvens bonitas e a Europa à vista
const IBERIA = [35, -12, 45, 4];                 // sul, oeste, norte, este: os mesmos números estão no intro-casa.vN.js
const sai = path.resolve(__dirname, '..', 'frontend', 'globo');

async function gibs(camada, [s, o, n, e], w, h, dia) {
  const u = 'https://gibs.earthdata.nasa.gov/wms/epsg4326/best/wms.cgi?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetMap&CRS=EPSG:4326&FORMAT=image/jpeg&STYLES='
    + `&LAYERS=${camada}&BBOX=${s},${o},${n},${e}&WIDTH=${w}&HEIGHT=${h}${dia ? '&TIME=' + dia : ''}`;
  const r = await fetch(u, { signal: AbortSignal.timeout(90000) });
  if (!r.ok || !/image/.test(r.headers.get('content-type'))) throw new Error(camada + ': ' + r.status);
  return Buffer.from(await r.arrayBuffer());
}
async function grava(nome, img, w, q, o = {}) {
  const f = path.join(sai, `${nome}.v${VERSAO}.webp`);
  await img.clone().resize(w).webp({ quality: q, effort: 6, ...o }).toFile(f);
  console.log(`✔ ${path.basename(f)}: ${Math.round(fs.statSync(f).size / 1024)} KB`);
}

// Nuvens do dia: o que é claro na fotografia e não o é na Terra sem nuvens (deserto, neve)
async function nuvensDoDia(dia, terra) {
  const W = 2048, H = 1024, le = (b) => sharp(b).resize(W, H).removeAlpha().raw().toBuffer();
  const [a, t] = await Promise.all([le(dia), le(terra)]), m = Buffer.alloc(W * H);
  for (let i = 0; i < W * H; i++) {
    const claro = Math.min(a[i * 3], a[i * 3 + 1], a[i * 3 + 2]) / 255, chao = Math.min(t[i * 3], t[i * 3 + 1], t[i * 3 + 2]) / 255;
    const lat = Math.abs(90 - 180 * (i / W | 0) / H), v = Math.max(0, Math.min(1, (claro - 0.22 - 0.55 * chao) / (0.78 - 0.4 * chao)));
    m[i] = 255 * v * v * (3 - 2 * v) * Math.max(0, Math.min(1, (74 - lat) / 14));   // perto dos polos a fotografia tem falhas
  }
  return sharp(await sharp(m, { raw: { width: W, height: H, channels: 1 } }).png().toBuffer());
}

// Nuvens vistas de cima: um raio por ponto atravessa um volume de ruído que se repete
const CEU = `#version 300 es
precision highp float; precision highp int; out vec4 cor; uniform float lado;
uint mistura(uvec3 v) { v = v * 1664525u + 1013904223u; v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y; v ^= v >> 16u; v.x += v.y * v.z; return v.x + v.y * 31u + v.z * 17u; }
vec3 h3(ivec3 c, int n) { uvec3 q = uvec3((c % n + n) % n); uint a = mistura(q + uint(n) * 7u), b = a * 1597334677u + 77u, d = b * 3812015801u + 13u; b ^= b >> 15u; d ^= d >> 13u; return vec3(a & 0xffffu, b & 0xffffu, d & 0xffffu) / 65535.; }
float celulas(vec3 p, int n) { p *= float(n); ivec3 c = ivec3(floor(p)); vec3 f = fract(p); float m = 1.;
  for (int x = -1; x < 2; x++) for (int y = -1; y < 2; y++) for (int z = -1; z < 2; z++) { vec3 o = vec3(x, y, z), d = o + h3(c + ivec3(x, y, z), n) - f; m = min(m, dot(d, d)); }
  return 1. - sqrt(m); }
float ondas(vec3 p, int n) { p *= float(n); ivec3 c = ivec3(floor(p)); vec3 f = fract(p), u = f * f * f * (f * (f * 6. - 15.) + 10.); float s = 0.;
  for (int i = 0; i < 8; i++) { ivec3 o = ivec3(i & 1, (i >> 1) & 1, i >> 2); vec3 w = mix(1. - u, u, vec3(o)); s += w.x * w.y * w.z * dot(h3(c + o, n) * 2. - 1., f - vec3(o)); }
  return s; }
float dens(vec3 p) {
  float h = p.z / .2, base = ondas(p, 4) + .5 * ondas(p, 8), monte = .55 * celulas(p, 9) + .45 * celulas(p, 5);
  float forma = smoothstep(0., .1, h) * (1. - smoothstep(.2 + .6 * smoothstep(-.1, .5, base), 1.05, h));
  float d = (base * 1.1 + monte * .95 - .5) * forma; if (d <= 0.) return 0.;
  float roer = .5 * (1. - celulas(p, 18)) + .3 * (1. - celulas(p, 36)) + .2 * (1. - celulas(p, 72));   // rói as beiras: é o que lhes dá o recorte
  return max(0., d - roer * .26 * (1. - smoothstep(.1, .5, d))) * 120.;
}
void main() {
  vec2 q = gl_FragCoord.xy / lado; vec3 sol = normalize(vec3(-.62, .58, .5)); float T = 1., L = 0.; const float e = .2 / 72.;
  for (int i = 0; i < 72; i++) { vec3 p = vec3(q, .2 - (float(i) + .5) * e); float d = dens(p); if (d <= 0.) continue;
    float s = 0., x = .004; for (int k = 0; k < 7; k++) { s += dens(p + sol * x) * .004 * pow(1.45, float(k)); x += .004 * pow(1.45, float(k)); }
    float luz = .86 * exp(-s * .62) + .2 * (.3 + .7 * p.z / .2), a = 1. - exp(-d * e * 1.9); L += T * a * luz; T *= 1. - a; if (T < .01) break; }
  float A = 1. - T; cor = vec4(A, A > .002 ? min(1., L / A) : 1., 0., 1.);
}`;
async function ceu(lado) {
  const b = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const p = await b.newPage();
    const url = await p.evaluate(([frag, lado]) => {
      const c = document.createElement('canvas'); c.width = c.height = lado; const g = c.getContext('webgl2', { preserveDrawingBuffer: true }), pr = g.createProgram();
      for (const [t, s] of [[g.VERTEX_SHADER, '#version 300 es\nvoid main(){vec2 p=vec2(gl_VertexID==1?3.:-1.,gl_VertexID==2?3.:-1.);gl_Position=vec4(p,0.,1.);}'], [g.FRAGMENT_SHADER, frag]]) { const s1 = g.createShader(t); g.shaderSource(s1, s); g.compileShader(s1); if (!g.getShaderParameter(s1, g.COMPILE_STATUS)) throw new Error(g.getShaderInfoLog(s1)); g.attachShader(pr, s1); }
      g.linkProgram(pr); g.useProgram(pr); g.uniform1f(g.getUniformLocation(pr, 'lado'), lado); g.enable(g.SCISSOR_TEST);
      // às faixas, para a placa gráfica não desistir a meio
      for (let y = 0; y < lado; y += 32) { g.scissor(0, y, lado, 32); g.drawArrays(g.TRIANGLES, 0, 3); g.finish(); }
      return c.toDataURL('image/png');
    }, [CEU, lado]);
    return sharp(Buffer.from(url.split(',')[1], 'base64')).removeAlpha();
  } finally { await b.close(); }
}

(async () => {
  fs.mkdirSync(sai, { recursive: true });
  const tudo = [-90, -180, 90, 180], cores = 'BlueMarble_ShadedRelief_Bathymetry';
  const [terra, iberia, dia, alto] = await Promise.all([gibs(cores, tudo, 4096, 2048), gibs(cores, IBERIA, 2048, 1280), gibs('VIIRS_NOAA20_CorrectedReflectance_TrueColor', tudo, 2048, 1024, DIA), ceu(1024)]);
  const nuvens = await nuvensDoDia(dia, terra);
  await grava('terra-g', sharp(terra), 3072, 62); await grava('terra', sharp(terra), 2048, 62);
  await grava('iberia-g', sharp(iberia), 1536, 62); await grava('iberia', sharp(iberia), 1024, 62);
  await grava('nuvens-g', nuvens, 1536, 40); await grava('nuvens', nuvens, 1024, 40);
  await grava('ceu', alto, 1024, 78, { smartSubsample: true });
})().catch(e => { console.error(e.message); process.exit(1); });
