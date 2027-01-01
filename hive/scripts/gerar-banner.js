#!/usr/bin/env node
/*
 * gerar-banner.js — grava a intro 3D (a casa a ser construída) no vídeo que corre
 * em ciclo no banner do cabeçalho: um .mp4 e um .webp (a imagem parada) por tema.
 *   claro   intro-banner-claro.vN: de dia e em fundo branco; o CSS multiplica-o pelo azul do céu
 *   escuro  intro-banner.vN: ao anoitecer, em azul-escuro, para quem usa o modo escuro
 * O vídeo vai à velocidade 1 e não tem letras: os nomes das fases são HTML,
 * traduzidos, no banner-casa.vN.js.
 *
 * Correr para os dois temas quando o intro-casa.vN.js mudar. Os ficheiros têm cache de 1 ano no
 * browser: subir a versão em TEMAS e o número no banner-casa.vN.js (vídeo) e no app.vN.css (.bn-foto).
 *
 * Uso:  node hive/frontend/serve.js            (noutro terminal: o site local)
 *       node hive/scripts/gerar-banner.js claro|escuro [endereço do site] [--provas pasta]   (cerca de 2 minutos)
 * Precisa do Chrome, do `npm install` feito em testes/ e de internet (ffmpeg, por npm).
 * --provas: só 12 instantes em PNG, para ver o enquadramento sem gravar tudo.
 */
const { execFileSync, spawn } = require('child_process');
const fs = require('fs'), os = require('os'), path = require('path');
const { createRequire } = require('module');
const { chromium } = createRequire(path.resolve(__dirname, '..', '..', 'testes', 'package.json'))('playwright-core');

const FFMPEG = '5.3.0';
// A proporção do banner num ecrã de 1920 (930 × 198), ao dobro para ecrãs de alta densidade.
// Nos outros ecrãs o CSS encolhe-o ou encosta-o à direita (.bn-cena): a casa nunca é cortada.
const W = 1860, H = 396;
// A câmara da intro é para um ecrã quase quadrado. Aqui fica mais baixa (a casa ocupa mais largura
// e menos altura), nunca se aproxima tanto que corte o terreno, e deixa a esquerda livre para o texto.
const CAMARA = `((v) => [v[0], v[1] * 0.64, v[2], Math.max(v[3] * 0.8, 13.4), v[4], v[5] + 0.25, v[6]])`, CASA = { x: 0.36, w: 0.62 };
// `troca`: o que muda na cena em cada tema (texto do intro-casa.vN.js → o que fica)
const TEMAS = {
  escuro: { ficheiro: 'intro-banner.v2', fundo: '#16213a', crf: 30, troca: [] },   // o fundo é o do .bn no CSS: as margens do vídeo não se notam
  claro: { ficheiro: 'intro-banner-claro.v1', fundo: '#ffffff', crf: 29, troca: [
    // de dia, com as luzes de dentro acesas
    ['const noite = entre(t, em(X, 0.62), em(FIM, 0.45));', 'const noite = 0.2 * entre(t, em(X, 0.62), em(FIM, 0.45));'],
    ['comum.uLuz.value = noite * 2.1;', 'comum.uLuz.value = noite * 7;'],
    ['l.intensity = l.forca * noite;', 'l.intensity = l.forca * noite * 3.2;'],
    ['r.toneMappingExposure = 1.05;', 'r.toneMappingExposure = 1.42;'],
    ['opacity: 0.38, depthWrite: false })); chao', 'opacity: 0.2, depthWrite: false })); chao'],
    // o desenho e o que ainda está por construir: traço azul em papel claro, em vez de branco em azul
    ['mix(vec3(.012, .03, .085), vec3(.62, .76, 1.), traco)', 'mix(vec3(.66, .78, .98), vec3(.05, .17, .62), traco)'],
    ['outgoingLight = vec3(.62, .76, 1.);', 'outgoingLight = vec3(.05, .17, .62);'],
    ['mix(mix(vec3(.8, .88, 1.), vec3(1., .62, .25), zn), vec3(1.), n)', 'mix(mix(vec3(.15, .39, .92), vec3(.92, .35, .05), zn), vec3(.06, .18, .55), n)'],
    ["c3.fillStyle = '#cfdcfb';", "c3.fillStyle = '#1d4ed8';"],
    ['gl_FragColor = vec4(.56, .7, 1.,', 'gl_FragColor = vec4(.3, .5, .95,'],
  ] },
};
const FPS = 30, FICA = 6, FUNDE = 0.8;   // segundos com a casa pronta (as pessoas andam) e a passar ao início
const JANELAS = 4;                // páginas a gravar ao mesmo tempo

const args = process.argv.slice(2), iP = args.indexOf('--provas'), provas = iP >= 0 ? args[iP + 1] : null;
const tema = TEMAS[args[0]];
if (!tema) { console.error('Diga o tema: claro ou escuro.'); process.exit(1); }
const url = args.find(a => /^http/.test(a)) || 'http://localhost:9091';
if (!/^http:\/\/(localhost|127\.0\.0\.1)[:/]/.test(url + '/')) { console.error('Só se grava a partir do site local.'); process.exit(1); }
// o guião da câmara e o sítio da casa mudam-se no próprio ficheiro da intro, à passagem
const PECA = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'index.html'), 'utf8').match(/intro-casa\.v\d+\.js/)[0];
let codigo = fs.readFileSync(path.join(__dirname, '..', 'frontend', PECA), 'utf8');
for (const [a, b] of [...tema.troca, ['= vista(t), tx =', `= ${CAMARA}(vista(t)), tx =`], ['L = medida.livre, aperto', `L = { x: medida.w * ${CASA.x}, y: 0, w: medida.w * ${CASA.w}, h: medida.h }, aperto`]]) {
  if (codigo.split(a).length !== 2) { console.error('O ' + PECA + ' mudou: não encontrei "' + a + '"'); process.exit(1); }
  codigo = codigo.replace(a, b);
}
const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'hivex-banner-')), site = path.resolve(__dirname, '..', 'frontend');

async function abre(browser) {
  // a página é maior do que o vídeo: reduzir no fim deixa as arestas limpas
  const ctx = await browser.newContext({ viewport: { width: W * 0.75, height: H * 0.75 }, deviceScaleFactor: 2, serviceWorkers: 'block' });
  await ctx.addInitScript(() => localStorage.setItem('hive_cookie_consent', 'rejected'));
  const p = await ctx.newPage();
  await p.route('**/' + PECA + '*', r => r.fulfill({ contentType: 'text/javascript', body: codigo }));
  await p.goto(url + '/?intro=1', { waitUntil: 'commit' });
  await p.locator('#introCasa.pronta').waitFor({ timeout: 60000 });
  await p.addStyleTag({ content: `body>*:not(#introCasa){display:none!important} body{zoom:1!important}
    #introCasa::before,#introCasa::after,.intro-marca,.intro-acoes,.intro-barra,.intro-etiqueta,.intro-linhas,.intro-noite{display:none!important}
    #introCasa{background:${tema.fundo}!important}
    .intro-painel{visibility:hidden!important} .intro-tela{transition:none!important}` });
  await p.evaluate(() => window.dispatchEvent(new Event('resize')));
  await p.waitForTimeout(600);
  return p;
}
const poe = (p, s, mais) => p.evaluate(([s, mais]) => new Promise(r => { window.hxIntro.agora.ver(s, mais); requestAnimationFrame(() => r()); }), [s, mais]);

(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=' + (process.platform === 'darwin' ? 'metal' : 'default'), '--enable-gpu'] });
  try {
    const p0 = await abre(browser), total = await p0.evaluate(() => window.hxIntro.agora.total);
    if (provas) {
      fs.mkdirSync(provas, { recursive: true });
      for (let i = 0; i < 12; i++) { const s = total * (i + 0.6) / 11.6; await poe(p0, Math.min(s, total), Math.max(0, s - total)); await p0.screenshot({ path: path.join(provas, String(i).padStart(2, '0') + '.png') }); }
      return console.log('✔ provas em ' + provas);
    }
    const nCasa = Math.round(total * FPS), n = Math.round((total + FICA) * FPS);
    // o fim (câmara a balançar) tem de ser todo da mesma página; o resto divide-se
    const corte = Math.round(nCasa * 0.93), partes = [];
    for (let i = 0; i < JANELAS - 1; i++) partes.push([Math.round(corte * i / (JANELAS - 1)), Math.round(corte * (i + 1) / (JANELAS - 1))]);
    partes.push([corte, n]);
    const t0 = Date.now(); let feitos = 0;
    await Promise.all(partes.map(async ([a, b], i) => {
      const p = i ? await abre(browser) : p0;
      for (let q = a; q < b; q++) {
        await poe(p, Math.min(q / FPS, total), Math.max(0, q / FPS - total));
        await p.screenshot({ path: path.join(pasta, 'f' + String(q).padStart(5, '0') + '.jpg'), type: 'jpeg', quality: 96 });
        if (++feitos % 200 === 0) console.log(`  ${feitos}/${n} (${Math.round((Date.now() - t0) / 1000)} s)`);
      }
    }));
    console.log(`✔ ${n} instantes em ${Math.round((Date.now() - t0) / 1000)} s`);
  } finally { await browser.close(); }

  let ff = process.env.FFMPEG;
  if (!ff) {
    fs.writeFileSync(path.join(pasta, 'package.json'), '{"private":true}');
    execFileSync('npm', ['install', '--silent', '--no-audit', '--no-fund', `ffmpeg-static@${FFMPEG}`], { cwd: pasta, stdio: 'inherit' });
    ff = path.join(pasta, 'node_modules', 'ffmpeg-static', 'ffmpeg');
  }
  const n = fs.readdirSync(pasta).filter(f => f.endsWith('.jpg')).length, dur = n / FPS;
  const sai = (ext) => path.join(site, `${tema.ficheiro}.${ext}`), ent = ['-framerate', String(FPS), '-i', path.join(pasta, 'f%05d.jpg')];
  // o último instante passa aos poucos ao primeiro: o ciclo não dá salto
  const filtro = `[0:v]scale=${W}:${H}:flags=lanczos,format=yuv420p,setsar=1[a];[1:v]scale=${W}:${H}:flags=lanczos,format=yuv420p,setsar=1[b];[a][b]xfade=transition=fade:duration=${FUNDE}:offset=${(dur - FUNDE).toFixed(3)},format=yuv420p[v]`;
  const par = [...ent, '-loop', '1', '-framerate', String(FPS), '-t', String(FUNDE), '-i', path.join(pasta, 'f00000.jpg'), '-filter_complex', filtro, '-map', '[v]', '-an'];
  const corre = (a) => new Promise((r, x) => spawn(ff, ['-y', '-loglevel', 'error', ...a], { stdio: 'inherit' }).on('exit', c => c ? x(new Error('ffmpeg ' + c)) : r()));
  await Promise.all([
    // H.264: corre em todos os browsers e aqui fica mais leve do que VP9 ou AV1
    corre([...par, '-c:v', 'libx264', '-crf', String(tema.crf), '-preset', 'veryslow', '-movflags', '+faststart', '-g', '240', sai('mp4')]),
    corre(['-i', path.join(pasta, 'f' + String(Math.round((dur - FICA + 0.5) * FPS)).padStart(5, '0') + '.jpg'), '-vf', `scale=${W}:${H}:flags=lanczos`, '-c:v', 'libwebp', '-quality', '78', sai('webp')]),
  ]);
  for (const e of ['mp4', 'webp']) console.log(`✔ ${path.basename(sai(e))}: ${Math.round(fs.statSync(sai(e)).size / 1024)} KB`);
  console.log(`  duração ${dur.toFixed(1)} s`);
})().then(() => fs.rmSync(pasta, { recursive: true, force: true }), e => { console.error(e); fs.rmSync(pasta, { recursive: true, force: true }); process.exit(1); });
