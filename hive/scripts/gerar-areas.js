#!/usr/bin/env node
/*
 * gerar-areas.js — tira os retratos das 8 áreas ("Estrutura", "Instalações"…) à
 * casa da intro 3D: cada área é a mesma casa na fase certa da obra, com a câmara
 * perto. Saem em hive/frontend/areas/<área>.vN.webp e, para os cartões grandes do
 * telemóvel, em <área>-g.vN.webp. O que já existe não é refeito: sobe-se a VERSAO.
 *
 * Correr quando o intro-casa.vN.js mudar muito. As imagens têm cache de 1 ano no
 * browser: subir VERSAO aqui e em AREAS_IMG, no app.vNNN.js.
 *
 * Uso:  node hive/frontend/serve.js            (noutro terminal: o site local)
 *       node hive/scripts/gerar-areas.js [endereço do site]
 * Precisa do Chrome e do `npm install` feito em testes/ e em hive/.
 */
const fs = require('fs'), path = require('path');
const { createRequire } = require('module');
const { chromium } = createRequire(path.resolve(__dirname, '..', '..', 'testes', 'package.json'))('playwright-core');
const sharp = createRequire(path.resolve(__dirname, '..', 'package.json'))('sharp');

const VERSAO = 1, TAMANHOS = [['', 400, 200], ['-g', 1000, 500]];
// área: [segundo da intro, câmara: rotação, altura, largura e altura que cabem, e o ponto para onde olha (x, y, z)]
const VISTAS = {
  estrutura_fundacao: [6.9, 35, 16, 12, 6, -4.5, 2.2, 1],
  instalacoes: [16.9, 40, 24, 9, 4.5, 4.2, 5.9, -0.6],
  acabamentos: [20.9, 30, 10, 7.6, 3.8, 5.3, 4.5, 2.4],
  carpintaria: [23.1, 12, 10, 8, 4, -3.4, 1, -2],
  serralharia_metal: [17, 20, 10, 8, 4, -3.4, 1.4, 1],
  exterior_jardim: [25.4, -15, 20, 13, 6.5, -6, -0.1, 5],
  projeto_gestao: [1.5, 35, 30, 16, 8, -4, -0.4, 1],
  chave_na_mao: [30, 35, 14, 22, 11, 0, 2.3, 0],
};

const url = process.argv.slice(2).find(a => /^http/.test(a)) || 'http://localhost:9091';
if (!/^http:\/\/(localhost|127\.0\.0\.1)[:/]/.test(url + '/')) { console.error('Só se fotografa a partir do site local.'); process.exit(1); }
const site = path.resolve(__dirname, '..', 'frontend'), sai = path.join(site, 'areas');
const cena = fs.readFileSync(path.join(site, 'index.html'), 'utf8').match(/intro-casa\.v\d+\.js/)[0];
// a câmara da intro segue um guião: aqui passa a obedecer a window.__cam
let codigo = fs.readFileSync(path.join(site, cena), 'utf8');
for (const [a, b] of [['= vista(t), tx =', '= window.__cam || vista(t), tx ='], ['L = medida.livre, aperto', 'L = window.__cam ? { x: 0, y: 0, w: medida.w, h: medida.h } : medida.livre, aperto']]) {
  if (codigo.split(a).length !== 2) { console.error('O ' + cena + ' mudou: não encontrei "' + a + '"'); process.exit(1); }
  codigo = codigo.replace(a, b);
}

(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=' + (process.platform === 'darwin' ? 'metal' : 'default'), '--enable-gpu'] });
  try {
    const ctx = await browser.newContext({ viewport: { width: 1200, height: 600 }, deviceScaleFactor: 1.5, serviceWorkers: 'block' });
    await ctx.addInitScript(() => localStorage.setItem('hive_cookie_consent', 'rejected'));
    const p = await ctx.newPage();
    await p.route('**/' + cena + '*', r => r.fulfill({ contentType: 'text/javascript', body: codigo }));
    await p.goto(url + '/?intro=1', { waitUntil: 'commit' });
    await p.locator('#introCasa.pronta').waitFor({ timeout: 60000 });
    await p.addStyleTag({ content: `body>*:not(#introCasa){display:none!important} body{zoom:1!important}
      #introCasa::before,#introCasa::after,.intro-marca,.intro-acoes,.intro-barra,.intro-etiqueta,.intro-linhas{display:none!important}
      .intro-painel{visibility:hidden!important} .intro-tela{transition:none!important}` });
    await p.evaluate(() => window.dispatchEvent(new Event('resize')));
    await p.waitForTimeout(600);
    fs.mkdirSync(sai, { recursive: true });
    for (const [area, [t, ...cam]] of Object.entries(VISTAS)) {
      await p.evaluate(([t, cam]) => new Promise(r => {
        window.__cam = cam;
        const fim = window.hxIntro.agora.total;
        window.hxIntro.agora.ver(Math.min(t, fim), Math.max(0, t - fim));
        requestAnimationFrame(() => r());
      }), [t, cam]);
      const foto = await p.screenshot();
      for (const [sufixo, w, h] of TAMANHOS) {
        const f = path.join(sai, `${area}${sufixo}.v${VERSAO}.webp`);
        if (fs.existsSync(f)) continue;
        await sharp(foto).resize(w, h).webp({ quality: 74, effort: 6 }).toFile(f);
        console.log(`✔ areas/${path.basename(f)}: ${(fs.statSync(f).size / 1024).toFixed(1)} KB`);
      }
    }
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exit(1); });
