/* ══ INTRO 3D — a casa a ser construída, da planta às chaves ══════════════════
   Aparece sempre que se abre a página inicial (decide-se no <head> do
   index.html) e a quem a pede no menu (openIntro, no app.vNNN.js). Precisa do three-intro.v1.js, que se gera
   com hive/scripts/gerar-three.js.

   Não há modelos nem imagens: a casa são peças (caixas e copas de árvore) com
   hora de entrada, e o que se vê é sempre função do tempo `t`. Por isso andar
   para trás, saltar de fase ou parar é só mudar o `t`. Cada peça nasce em linhas
   brancas sobre azul, como na planta, e depois ganha o material.

   Medidas em metros: x para a direita, z para a frente, y para cima; o chão do
   jardim é y=0. Este ficheiro tem cache de 1 ano: ao mudá-lo, mudar o número no
   nome e nas referências (index.html). */

// Fases: duração em segundos e, por profissional, o ponto da casa que ele indica.
// As chaves são as atividades de SECTOR_HIERARCHY (testes/copias.test.js confirma).
const INTRO_FASES = [
  { nome: 'introProjeto', dur: 2.3, prof: { engenharia_civil: [-1.5, 0.1, -5.5], arquitetura_projetos: [-7, 0.1, 0.9], topografia: [-13, 0.1, 9] } },
  { nome: 'introFundacoes', dur: 1.6, prof: { betao_cimento: [-7.1, 0.1, -2.5], escavacao: [-7.6, -0.8, 5.6] } },
  { nome: 'introEstrutura', dur: 2.1, prof: { cofragem: [-1.5, 6.4, -5.2], alvenaria: [-1.5, 4.6, -3.6], pedreiros: [-7.1, 1.4, -3] } },
  { nome: 'introCobertura', dur: 1.3, prof: { telhados_coberturas: [-1.4, 6.8, -2], impermeabilizacao: [-5.6, 3.5, -2.2] } },
  { nome: 'introInstalacoes', dur: 1.7, prof: { energias_renovaveis: [0.2, 7.05, -1.2], climatizacao_avac: [-6, 4, -4.4], eletricistas: [-6.4, 1.2, 0.5], picheleiros: [-8.6, 0.1, 5.6] } },
  { nome: 'introJanelas', dur: 1.3, prof: { serralharia: [-6.4, 4.65, 1.05], caixilharia: [-6.6, 2.5, 1.05], vidraceiros: [-5.8, 1.1, 1.02] } },
  { nome: 'introAcabamentos', dur: 1.7, prof: { carpinteiros: [4.1, 5.9, 2.45], pintores: [-1.5, 5, 1.2], moveis_medida: [-3.4, 1.05, -3.1], pavimentos: [-4.6, 0.16, 0.5] } },
  { nome: 'introExterior', dur: 1.7, prof: { paisagismo_jardins: [-11.4, 2.6, -4.6], vedacoes_muros: [-12.9, 0.5, 1.5], piscinas: [-8.4, -0.1, 6] } },
  { nome: 'introFim', dur: 2.2, prof: { chave_na_mao_moradia: [-7, 0.6, 1.1] } },
];

(function () {
  'use strict';
  let raiz = null;
  const [P, F, E, C, I, J, A, X, FIM] = INTRO_FASES.map((_, i) => i);
  const INI = INTRO_FASES.map((_, i) => INTRO_FASES.slice(0, i).reduce((s, f) => s + f.dur, 0));
  const TOTAL = INI[FIM] + INTRO_FASES[FIM].dur;
  const em = (fase, q) => INI[fase] + q * INTRO_FASES[fase].dur;   // instante: fração q de uma fase

  const lim = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
  const suave = (v) => { v = lim(v); return v * v * (3 - 2 * v); };
  const trava = (v) => 1 - Math.pow(1 - lim(v), 3);
  const entre = (t, a, b) => suave((t - a) / (b - a));
  const acaso = (n) => { const x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };

  const COR = {
    betao: 0xaeb2b8, tijolo: 0xbf6a45, reboco: 0xf1eee8, pedra: 0xa39a8c, madeira: 0x9a6538, soalho: 0xb98a58,
    deck: 0x8a6242, ferro: 0x2b3038, aco: 0x6d7682, terra: 0x6b5140, relva: 0x56793a, sebe: 0x3f6330, oliveira: 0x6f8660,
    cipreste: 0x35552f, tronco: 0x5d4836, isolante: 0x9fb8cf, tela: 0x3a3f47, godo: 0xc3c2bd, grua: 0xf0b323,
    solar: 0x14284f, agua: 0x2aa7c4, tecido: 0xd8d3c8, escuro: 0x3c4450, vidro: 0x9cc3dc, lajeta: 0xcfc9be,
  };
  const TEX = { liso: 0, madeira: 1, betao: 2, pedra: 3, relva: 4, agua: 5, terra: 6, solar: 7 };

  // ── PEÇAS ────────────────────────────────────────────────────────────────────
  // Cada peça: limites (x0,x1,y0,y1,z0,z1), cor, hora `t`, duração `d` e modo de
  // entrada. Opções: tex, brilho (luz interior ao anoitecer), sai (hora a que
  // desaparece), rx (entra na vista de raio X das instalações), rot, grupo.
  function pecas() {
    const opacas = [], vidros = [], folhas = [], arame = [], tubos = [], tracos = [];
    const cx = (lista) => (x0, x1, y0, y1, z0, z1, cor, t, d, modo, o) => {
      lista.push(Object.assign({ c: [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2], s: [x1 - x0, y1 - y0, z1 - z0], cor, t, d, modo, n: lista.length }, o));
    };
    const casa = cx(opacas), vidro = cx(vidros), fio = cx(arame), tubo = cx(tubos);
    const RX = { rx: 1 };

    // ── Planta: traços no chão, desenhados por ordem ──
    const traco = (x0, z0, x1, z1, t0, t1, esp = 0.05) => tracos.push([x0, z0, x1, z1, t0, t1, esp]);
    const quadro = (x0, x1, z0, z1, t0, t1, esp) => {
      const p = [[x0, z1], [x1, z1], [x1, z0], [x0, z0], [x0, z1]], tot = 2 * (x1 - x0 + z1 - z0);
      let feito = 0;
      for (let i = 0; i < 4; i++) {
        const l = Math.abs(p[i + 1][0] - p[i][0]) + Math.abs(p[i + 1][1] - p[i][1]);
        traco(...p[i], ...p[i + 1], t0 + (t1 - t0) * feito / tot, t0 + (t1 - t0) * (feito + l) / tot, esp);
        feito += l;
      }
    };
    const arco = (x, z, r, a0, a1, t0, t1, esp, n = 20) => {
      for (let i = 0; i < n; i++) {
        const a = a0 + (a1 - a0) * i / n, b = a0 + (a1 - a0) * (i + 1) / n;
        traco(x + r * Math.cos(a), z + r * Math.sin(a), x + r * Math.cos(b), z + r * Math.sin(b), t0 + (t1 - t0) * i / n, t0 + (t1 - t0) * (i + 1) / n, esp);
      }
    };
    const p = (q) => em(P, q);
    quadro(-7.15, 6.15, -6.15, 1.15, p(0), p(0.3), 0.08); quadro(-6.85, 5.85, -5.85, 0.85, p(0.03), p(0.33), 0.08);   // paredes do piso 0
    quadro(-1.5, 7.5, -5.5, 2.5, p(0.12), p(0.42), 0.05);                                                            // piso 1, em consola
    quadro(-13, 13, -9, 9, p(0.05), p(0.5), 0.05);                                                                   // terreno
    quadro(-9.5, -1.5, 4.2, 7.4, p(0.2), p(0.42), 0.07); quadro(-9.2, -1.8, 4.5, 7.1, p(0.24), p(0.45), 0.04);        // piscina
    traco(-0.4, 0.85, -0.4, -5.85, p(0.2), p(0.32), 0.07); traco(-0.2, 0.85, -0.2, -5.85, p(0.2), p(0.32), 0.07);
    traco(-0.2, -2.9, 5.85, -2.9, p(0.26), p(0.38), 0.07); traco(-0.2, -3.05, 5.85, -3.05, p(0.26), p(0.38), 0.07);
    for (const z of [0.93, 1.07]) traco(-6.6, z, -0.6, z, p(0.3), p(0.42), 0.03);
    traco(1.5, 1, 1.5, -0.3, p(0.34), p(0.4), 0.05); arco(1.5, 1, 1.3, -Math.PI / 2, 0, p(0.36), p(0.46), 0.03);        // porta
    for (let i = 0; i < 10; i++) traco(0.1 + i * 0.3, -5.75, 0.1 + i * 0.3, -4.5, p(0.34 + i * 0.008), p(0.4 + i * 0.008), 0.03);   // escada
    quadro(-5.9, -3.2, -2.6, -1.5, p(0.36), p(0.46), 0.03); quadro(-6.6, -1.2, -5.7, -5, p(0.36), p(0.48), 0.03);
    for (let i = 0; i < 13; i++) traco(-8, 1.35 + i * 0.2, 0.5, 1.35 + i * 0.2, p(0.36 + i * 0.006), p(0.44 + i * 0.006), 0.02);   // deck
    for (let i = 0; i < 8; i++) quadro(1.4, 2.9, 1.9 + i * 0.88, 2.5 + i * 0.88, p(0.4 + i * 0.012), p(0.46 + i * 0.012), 0.03);   // caminho
    for (const [x, z, r] of [[10.4, 4.6, 1.9], [-10.9, -5, 1.5], [9.4, -6.9, 0.8], [11.2, -6.9, 0.8]]) {
      arco(x, z, r, 0, Math.PI * 2, p(0.38), p(0.52), 0.04, 28);
      for (let i = 0; i < 6; i++) traco(x, z, x + r * Math.cos(i * 1.05), z + r * Math.sin(i * 1.05), p(0.44), p(0.54), 0.02);
    }
    // cotas
    traco(-7, -7.4, 6, -7.4, p(0.3), p(0.44), 0.03); traco(-8.3, -6, -8.3, 1, p(0.32), p(0.46), 0.03);
    for (const x of [-7, 6]) traco(x - 0.2, -7.2, x + 0.2, -7.6, p(0.42), p(0.45), 0.05);
    for (const z of [-6, 1]) traco(-8.5, z + 0.2, -8.1, z - 0.2, p(0.42), p(0.45), 0.05);

    // ── Volumes em linhas: o projeto sobe da planta, antes da obra ──
    const sobe = p(0.58);
    for (const [v, atraso] of [
      [[-7, 6, 0, 3.35, -6, 1], 0], [[-1.5, 7.5, 3.35, 6.95, -5.5, 2.5], 0.2], [[-7.6, -6.9, 0, 4.9, -3.4, -1.6], 0.15],
      [[-6.6, -0.6, 0.15, 2.75, 0.9, 1.1], 0.2], [[1.5, 2.8, 0.15, 2.75, 0.9, 1.1], 0.25], [[3.4, 5.6, 0.15, 2.75, 0.9, 1.1], 0.3],
      [[-1.1, 3.6, 3.35, 6, 1.4, 1.6], 0.45], [[4, 7.1, 3.45, 6.2, 2.3, 2.45], 0.5],
    ]) fio(...v, 0xffffff, sobe + atraso, 0.75, 'sobe');

    // ── Terreno: sobe da folha, abre-se para a casa e para a piscina ──
    const terra = { tex: TEX.terra, fd: 0.7 }, t0 = em(F, 0);
    for (const [x0, x1, z0, z1] of [[-13, 13, -9, -6.3], [-13, -7.3, -6.3, 1.3], [6.5, 13, -6.3, 1.3], [-13, 13, 1.3, 4.1], [-13, -9.6, 4.1, 7.5], [-1.4, 13, 4.1, 7.5], [-13, 13, 7.5, 9]]) {
      casa(x0, x1, -1.2, -0.06, z0, z1, COR.terra, t0, 0.55, 'sobe', terra);
    }
    const cava = (q0, q1) => (t) => 1 - 0.8 * entre(t, em(F, q0), em(F, q1));
    casa(-7.3, 6.5, -1.2, -0.06, -6.3, 1.3, COR.terra, t0, 0.55, 'sobe', { ...terra, altura: cava(0.28, 0.6) });
    casa(-9.6, -1.4, -1.2, -0.06, 4.1, 7.5, COR.terra, t0, 0.55, 'sobe', { ...terra, altura: cava(0.34, 0.68) });

    // ── Fundações: sapatas, armaduras, muretes e laje térrea ──
    const bet = { tex: TEX.betao };
    const pilares0 = []; for (const x of [-6.9, -2.6, 1.6, 5.9]) for (const z of [-5.9, -2.5, 0.9]) pilares0.push([x, z]);
    const pilares1 = []; for (const x of [-1.35, 3, 7.35]) for (const z of [-5.35, -2, 1.5]) pilares1.push([x, z]);
    pilares0.forEach(([x, z], i) => {
      const t = em(F, 0.5 + i * 0.012);
      casa(x - 0.55, x + 0.55, -0.95, -0.6, z - 0.55, z + 0.55, COR.betao, t, 0.3, 'sobe', bet);
      for (const dx of [-0.09, 0.09]) for (const dz of [-0.09, 0.09]) casa(x + dx - 0.015, x + dx + 0.015, -0.6, 1.3, z + dz - 0.015, z + dz + 0.015, COR.tijolo, t + 0.12, 0.3, 'sobe', { sai: em(E, 0.3) });
    });
    for (const [x0, x1, z0, z1] of [[-7.05, 6.05, 0.75, 1.05], [-7.05, 6.05, -6.05, -5.75], [-7.05, -6.75, -5.75, 0.75], [5.75, 6.05, -5.75, 0.75], [-2.75, -2.45, -5.75, 0.75], [1.45, 1.75, -5.75, 0.75]]) {
      casa(x0, x1, -0.95, -0.02, z0, z1, COR.betao, em(F, 0.6), 0.35, 'sobe', bet);
    }
    for (let i = 0; i < 6; i++) casa(-7.12 + i * 2.207, -7.12 + (i + 1) * 2.207, -0.1, 0.12, -6.12, 1.12, COR.betao, em(F, 0.74 + i * 0.03), 0.3, 'x+', bet);
    for (const [x0, x1, z0, z1] of [[-9.5, -1.5, 4.2, 4.4], [-9.5, -1.5, 7.2, 7.4], [-9.5, -9.3, 4.4, 7.2], [-1.7, -1.5, 4.4, 7.2]]) casa(x0, x1, -0.95, -0.03, z0, z1, COR.betao, em(F, 0.72), 0.35, 'sobe', bet);

    // ── Estrutura: pilares, lajes trazidas pela grua, paredes de tijolo ──
    const estr = { tex: TEX.betao, rx: 1 };
    pilares0.forEach(([x, z], i) => casa(x - 0.13, x + 0.13, 0.12, 3.05, z - 0.13, z + 0.13, COR.betao, em(E, 0.0 + i * 0.008), 0.35, 'sobe', estr));
    casa(-7.15, -1.5, 3.05, 3.35, -6.15, 1.15, COR.betao, em(E, 0.14), 0.45, 'cai', { ...estr, alto: 3.1 });
    casa(-1.5, 7.5, 3.05, 3.35, -6.15, 2.5, COR.betao, em(E, 0.26), 0.45, 'cai', { ...estr, alto: 3.1 });
    pilares1.forEach(([x, z], i) => casa(x - 0.13, x + 0.13, 3.35, 6.25, z - 0.13, z + 0.13, COR.betao, em(E, 0.42 + i * 0.008), 0.35, 'sobe', estr));
    casa(-1.5, 7.5, 6.25, 6.55, -5.5, 2.5, COR.betao, em(E, 0.58), 0.45, 'cai', { ...estr, alto: 3.1 });
    for (const x of [-1.5, 7.22]) casa(x, x + 0.28, 3.35, 6.25, 1.65, 2.5, COR.betao, em(E, 0.55), 0.4, 'sobe', estr);
    casa(5.85, 6.15, 0, 3.05, 1.15, 2.5, COR.betao, em(E, 0.1), 0.4, 'sobe', estr);
    // escada interior
    for (let i = 0; i < 11; i++) casa(0.1 + i * 0.3, 0.44 + i * 0.3, 0.12, 0.4 + i * 0.28, -5.7, -4.6, COR.betao, em(E, 0.3 + i * 0.01), 0.3, 'sobe', estr);

    // Retângulos de uma parede depois de tirar os vãos [a0,a1,y0,y1]
    const recorta = (a0, a1, y0, y1, vaos) => {
      const cortes = [...new Set([a0, a1, ...vaos.flatMap(v => [v[0], v[1]])])].sort((a, b) => a - b), r = [];
      for (let i = 0; i + 1 < cortes.length; i++) {
        const a = cortes[i], b = cortes[i + 1], m = (a + b) / 2;
        let y = y0;
        for (const v of vaos.filter(v => v[0] < m && v[1] > m).sort((a, b) => a[2] - b[2])) { if (v[2] - y > 0.02) r.push([a, b, y, v[2]]); y = v[3]; }
        if (y1 - y > 0.02) r.push([a, b, y, y1]);
      }
      return r;
    };
    // eixo 'x': parede ao longo de x, em z=c. O tijolo sobe fiada a fiada; o
    // acabamento corre depois ao longo da parede, e o tijolo tapado sai.
    const parede = (eixo, c, a0, a1, y0, y1, vaos, q, pedra) => {
      const poe = (a, b, ya, yb, e, ...resto) => (eixo === 'x' ? casa(a, b, ya, yb, c - e, c + e, ...resto) : casa(c - e, c + e, ya, yb, a, b, ...resto));
      for (const [a, b, ya, yb] of recorta(a0, a1, y0, y1, vaos)) {
        for (let y = ya, f = Math.round((ya - y0) / 0.3); y < yb - 0.03; y += 0.3, f++) {
          for (let u = a - (f % 2 ? 0.3 : 0); u < b - 0.03; u += 0.6) {
            const i = Math.max(a, u), fim = Math.min(b, u + 0.6); if (fim - i < 0.05) continue;
            poe(i + 0.008, fim - 0.008, y + 0.008, Math.min(yb, y + 0.3) - 0.008, 0.1, COR.tijolo,
              em(E, q) + 0.5 * (y - y0) / (y1 - y0) + 0.16 * (i - a0) / (a1 - a0) + 0.05 * acaso(opacas.length), 0.22, 'cai',
              { alto: 0.7, fd: 0.25, tom: 0.82 + 0.36 * acaso(opacas.length + 9), sai: em(A, 0.62), saiD: 0.01, rx: 1 });
          }
        }
        poe(a, b, ya, yb, 0.15, pedra ? COR.pedra : COR.reboco, em(A, pedra ? 0.0 : 0.06) + 0.35 * (a - a0) / (a1 - a0), 0.4, eixo + '+', { tex: pedra ? TEX.pedra : TEX.liso, fd: 0.3 });
      }
    };
    const SALA = [-6.6, -0.6, 0.12, 2.75], PORTA = [1.5, 2.8, 0.12, 2.75], COZ = [3.4, 5.6, 0.12, 2.75];
    const QUARTO = [-1.1, 3.6, 3.35, 6], SUITE = [4, 7.05, 3.35, 6];
    parede('x', 1, -7.15, 6.15, 0.12, 3.05, [SALA, PORTA, COZ], 0.3, true);
    parede('x', -6, -7.15, 6.15, 0.12, 3.05, [[-5, -3.4, 1.9, 2.7], [3, 4.6, 1.2, 2.7]], 0.28);
    parede('z', -7, -5.85, 0.85, 0.12, 3.05, [[-0.9, 0.1, 0.12, 2.75]], 0.32, true);
    parede('z', 6, -5.85, 0.85, 0.12, 3.05, [[-4, -2.6, 1.1, 2.7]], 0.34, true);
    parede('x', 1.5, -1.2, 7.2, 3.35, 6.25, [QUARTO, SUITE], 0.58);
    parede('x', -5.35, -1.5, 7.5, 3.35, 6.25, [[0.6, 2.2, 4.6, 5.8]], 0.56);
    parede('z', -1.35, -5.2, 1.65, 3.35, 6.25, [[-2.6, 0.6, 3.35, 6]], 0.6);
    parede('z', 7.35, -5.2, 1.65, 3.35, 6.25, [[-3, -2.2, 3.9, 6]], 0.6);

    // ── Cobertura: isolamento, tela, godo, platibandas, chaminé ──
    const telhado = (x0, x1, z0, z1, y, q) => {
      const nx = Math.round((x1 - x0) / 1.4), nz = Math.round((z1 - z0) / 1.4), lx = (x1 - x0) / nx, lz = (z1 - z0) / nz;
      for (let i = 0; i < nx; i++) for (let k = 0; k < nz; k++) casa(x0 + i * lx + 0.02, x0 + (i + 1) * lx - 0.02, y, y + 0.1, z0 + k * lz + 0.02, z0 + (k + 1) * lz - 0.02, COR.isolante, em(C, q + 0.012 * (i + k)), 0.25, 'cai', { alto: 1, fd: 0.25, rx: 1 });
      for (let k = 0; k < nz; k++) casa(x0, x1, y + 0.1, y + 0.13, z0 + k * lz, z0 + (k + 1) * lz + 0.01, COR.tela, em(C, q + 0.24 + 0.05 * k), 0.35, k % 2 ? 'x-' : 'x+', { fd: 0.2, rx: 1 });
      casa(x0, x1, y + 0.13, y + 0.18, z0, z1, COR.godo, em(C, q + 0.68), 0.3, 'z+', { tex: TEX.betao, fd: 0.3, rx: 1 });
    };
    telhado(-6.95, -1.55, -5.95, 0.95, 3.35, 0.0);
    telhado(-1.3, 7.3, -5.3, 2.3, 6.55, 0.08);
    const plat = (x0, x1, y0, y1, z0, z1, q, modo) => {
      casa(x0, x1, y0, y1, z0, z1, COR.betao, em(C, q), 0.3, 'sobe', { ...estr, sai: em(A, 0.62), saiD: 0.01 });
      casa(x0 - 0.03, x1 + 0.03, y0 - 0.32, y1 + 0.03, z0 - 0.03, z1 + 0.03, COR.reboco, em(A, 0.1), 0.5, modo, { fd: 0.3 });
    };
    plat(-1.5, 7.5, 6.55, 6.95, 2.3, 2.5, 0.4, 'x+'); plat(-1.5, 7.5, 6.55, 6.95, -5.5, -5.3, 0.4, 'x+');
    plat(-1.5, -1.3, 6.55, 6.95, -5.27, 2.27, 0.45, 'z+'); plat(7.3, 7.5, 6.55, 6.95, -5.27, 2.27, 0.45, 'z+');
    plat(-7.15, -1.55, 3.35, 3.62, 0.95, 1.15, 0.3, 'x+'); plat(-7.15, -6.95, 3.35, 3.62, -6.12, 0.92, 0.3, 'z+'); plat(-7.15, -1.55, 3.35, 3.62, -6.15, -5.95, 0.3, 'x+');
    casa(-1.53, 7.53, 3.03, 3.38, 2.44, 2.53, COR.reboco, em(A, 0.12), 0.5, 'x+', { fd: 0.3 });
    casa(-1.53, -1.47, 3.03, 3.38, 1.16, 2.5, COR.reboco, em(A, 0.12), 0.4, 'z+', { fd: 0.3 });
    casa(7.47, 7.53, 3.03, 3.38, -6.15, 2.5, COR.reboco, em(A, 0.12), 0.5, 'z+', { fd: 0.3 });
    for (const x of [-1.53, 7.19]) casa(x, x + 0.34, 3.35, 6.25, 1.62, 2.53, COR.reboco, em(A, 0.1), 0.45, 'sobe', { fd: 0.3 });
    casa(5.8, 6.2, 0, 3.04, 1.14, 2.55, COR.pedra, em(A, 0.05), 0.45, 'sobe', { tex: TEX.pedra, fd: 0.3 });
    casa(-7.6, -7.16, 0, 4.9, -3.4, -1.6, COR.tijolo, em(C, 0.1), 0.5, 'sobe', { rx: 1, sai: em(A, 0.62), saiD: 0.01 });
    casa(-7.66, -6.85, 0, 4.95, -3.46, -1.54, COR.pedra, em(A, 0.02), 0.5, 'sobe', { tex: TEX.pedra, fd: 0.3 });
    casa(-7.5, -7, 4.95, 5.1, -3.2, -1.8, COR.ferro, em(A, 0.4), 0.3, 'cai', { alto: 0.8 });

    // ── Instalações: redes em raio X, painéis solares, ar condicionado ──
    const rede = (cor, t, dur, pts, e = 0.045) => {
      const l = pts.slice(1).map((b, i) => Math.hypot(b[0] - pts[i][0], b[1] - pts[i][1], b[2] - pts[i][2])), tot = l.reduce((a, b) => a + b, 0);
      let feito = 0;
      pts.slice(1).forEach((b, i) => {
        const a = pts[i], eixo = [0, 1, 2].find(k => Math.abs(b[k] - a[k]) > 1e-4), mn = a.map((v, k) => Math.min(v, b[k]) - e), mx = a.map((v, k) => Math.max(v, b[k]) + e);
        tubo(mn[0], mx[0], mn[1], mx[1], mn[2], mx[2], cor, t + dur * feito / tot, Math.max(0.06, dur * l[i] / tot), 'xyz'[eixo] + (b[eixo] > a[eixo] ? '+' : '-'), { linear: 1 });
        feito += l[i];
      });
      const f = pts[pts.length - 1];
      tubo(f[0] - 0.13, f[0] + 0.13, f[1] - 0.13, f[1] + 0.13, f[2] - 0.13, f[2] + 0.13, cor, t + dur, 0.2, 'cresce');
    };
    const LUZ = 0xffc14d, AGUA = 0x58b4ff, AR = 0xa9f0dc, i0 = em(I, 0.02);
    for (const [pts, q] of [
      [[[12.6, 0.3, -4.2], [5.7, 0.3, -4.2], [5.7, 2.9, -4.2], [-3.4, 2.9, -4.2], [-3.4, 2.9, -2.4]], 0], [[[5.7, 2.9, -4.2], [5.7, 2.9, 0.4], [4.5, 2.9, 0.4], [4.5, 1.3, 0.4]], 0.3],
      [[[-3.4, 2.9, -4.2], [-6.4, 2.9, -4.2], [-6.4, 2.9, 0.5], [-6.4, 1.2, 0.5]], 0.45], [[[5.7, 2.9, -4.2], [5.7, 6.1, -4.2], [1.2, 6.1, -4.2], [1.2, 6.1, -0.8]], 0.35],
      [[[5.7, 6.1, -4.2], [5.7, 6.1, 0.2], [5.7, 4.5, 0.2]], 0.5],
    ]) rede(LUZ, i0 + q, 0.7, pts);
    for (const [pts, q] of [
      [[[12.6, 0.1, -5.2], [0.4, 0.1, -5.2], [0.4, 1.2, -5.2]], 0.1], [[[-1, 0.1, -5.2], [-1, 0.1, -4.9], [-5.6, 0.1, -4.9], [-5.6, 1, -4.9]], 0.4],
      [[[0.4, 1.2, -5.2], [0.4, 4.6, -5.2], [3.6, 4.6, -5.2]], 0.5], [[[-5.6, 0.1, -4.9], [-9, 0.1, -4.9], [-9, 0.1, 5.6], [-8.6, 0.1, 5.6]], 0.55],
    ]) rede(AGUA, i0 + q, 0.6, pts);
    rede(AR, i0 + 0.3, 0.6, [[-5.6, 3.9, -4.6], [-5.6, 2.75, -4.6], [-5.6, 2.75, -1], [-2, 2.75, -1]], 0.09);
    rede(AR, i0 + 0.5, 0.6, [[-5.6, 3.9, -4.6], [-5.6, 3.9, -3.4], [0.6, 3.9, -3.4], [0.6, 5.9, -3.4], [3.2, 5.9, -3.4]], 0.09);
    for (let i = 0; i < 10; i++) {
      const x = 0.2 + (i % 5) * 1.25, z = i < 5 ? -1.2 : -3.6;
      casa(x - 0.56, x + 0.56, 6.98, 7.03, z - 0.85, z + 0.85, COR.solar, em(I, 0.2 + i * 0.04), 0.35, 'cai', { alto: 1.4, tex: TEX.solar, rot: [0.24, 0, 0] });
      casa(x - 0.5, x + 0.5, 6.73, 7.1, z - 0.72, z - 0.68, COR.aco, em(I, 0.15 + i * 0.04), 0.25, 'sobe');
    }
    casa(-6.2, -5, 3.55, 4.4, -5, -4.2, 0xd9dde2, em(I, 0.1), 0.3, 'cai', { alto: 1.2 });
    casa(-5.95, -5.25, 3.65, 4.3, -4.2, -4.17, COR.ferro, em(I, 0.2), 0.3, 'surge');

    // ── Janelas e metal: caixilhos, vidro, guardas ──
    const janela = (eixo, c, [a0, a1, y0, y1], folhasN, q) => {
      const poe = (f, a, b, ya, yb, e, ...r) => (eixo === 'x' ? f(a, b, ya, yb, c - e, c + e, ...r) : f(c - e, c + e, ya, yb, a, b, ...r));
      const t = em(J, q), fe = { alto: 1.2, fd: 0.3 };
      poe(casa, a0, a1, y1 - 0.07, y1, 0.07, COR.ferro, t, 0.3, 'cai', fe); poe(casa, a0, a1, y0, y0 + 0.06, 0.07, COR.ferro, t, 0.3, eixo + '+', fe);
      for (let i = 0; i <= folhasN; i++) {
        const u = a0 + (a1 - a0 - 0.07) * i / folhasN;
        poe(casa, u, u + 0.07, y0 + 0.06, y1 - 0.07, 0.06, COR.ferro, t + 0.03 * i, 0.3, 'cai', fe);
        if (i < folhasN) poe(vidro, u + 0.07, u + (a1 - a0 - 0.07) / folhasN, y0 + 0.06, y1 - 0.07, 0.015, COR.vidro, t + 0.28 + 0.06 * i, 0.35, 'sobe', { fd: 0.35 });
      }
    };
    janela('x', 1, SALA, 4, 0); janela('x', 1, COZ, 2, 0.1); janela('x', 1.5, QUARTO, 3, 0.16); janela('x', 1.5, SUITE, 2, 0.2);
    janela('z', -7, [-0.9, 0.1, 0.12, 2.75], 1, 0.12); janela('z', -1.35, [-2.6, 0.6, 3.35, 6], 2, 0.2); janela('z', 7.35, [-3, -2.2, 3.9, 6], 1, 0.2); janela('z', 6, [-4, -2.6, 1.1, 2.7], 1, 0.2);
    const guarda = (eixo, c, a0, a1, y, n, q) => {
      for (let i = 0; i < n; i++) {
        const a = a0 + (a1 - a0) * i / n + 0.03, b = a0 + (a1 - a0) * (i + 1) / n - 0.03;
        if (eixo === 'x') vidro(a, b, y, y + 1, c - 0.012, c + 0.012, COR.vidro, em(J, q + 0.04 * i), 0.35, 'sobe', { fd: 0.35 });
        else vidro(c - 0.012, c + 0.012, y, y + 1, a, b, COR.vidro, em(J, q + 0.04 * i), 0.35, 'sobe', { fd: 0.35 });
      }
      if (eixo === 'x') casa(a0, a1, y + 1, y + 1.05, c - 0.03, c + 0.03, COR.ferro, em(J, q + 0.2), 0.35, 'x+', { fd: 0.3 });
      else casa(c - 0.03, c + 0.03, y + 1, y + 1.05, a0, a1, COR.ferro, em(J, q + 0.2), 0.35, 'z+', { fd: 0.3 });
    };
    guarda('x', 2.4, -1.2, 3.9, 3.38, 4, 0.42); guarda('x', 1.05, -7.05, -1.55, 3.65, 4, 0.46); guarda('z', -7.05, -5.95, 1.02, 3.65, 5, 0.46);
    vidro(-4.6, -2.8, 3.53, 3.7, -3.4, -2.2, COR.vidro, em(J, 0.3), 0.3, 'cai', { alto: 1, fd: 0.3 });

    // ── Acabamentos: soalho, tetos, ripado, porta, móveis, luz ──
    const mad = { tex: TEX.madeira, fd: 0.3 };
    for (let i = 0; i < 17; i++) casa(-6.85, -0.4, 0.12, 0.15, -5.85 + i * 0.394, -5.85 + (i + 1) * 0.394 - 0.01, COR.soalho, em(A, 0.05 + i * 0.012), 0.35, i % 2 ? 'x-' : 'x+', { ...mad, brilho: 0.1 });
    casa(-0.2, 5.85, 0.12, 0.15, -5.85, 0.85, COR.lajeta, em(A, 0.1), 0.4, 'x+', { tex: TEX.betao, fd: 0.3, brilho: 0.1 });
    casa(-1.2, 7.2, 3.35, 3.38, -5.2, 1.35, COR.soalho, em(A, 0.1), 0.4, 'x+', { ...mad, brilho: 0.12 });
    casa(-1.2, 7.2, 3.35, 3.39, 1.65, 2.35, COR.deck, em(A, 0.15), 0.4, 'x+', mad);
    casa(-6.85, 5.85, 2.98, 3.04, -5.85, 0.85, COR.reboco, em(A, 0.12), 0.4, 'x+', { brilho: 0.75, fd: 0.3 });
    casa(-1.2, 7.2, 6.18, 6.24, -5.2, 1.35, COR.reboco, em(A, 0.14), 0.4, 'x+', { brilho: 0.75, fd: 0.3 });
    casa(-0.4, -0.2, 0.15, 2.98, -5.85, 0.4, COR.reboco, em(A, 0.08), 0.4, 'z+', { brilho: 0.3, fd: 0.3 });
    casa(-0.2, 5.85, 0.15, 2.98, -3.05, -2.9, COR.reboco, em(A, 0.1), 0.4, 'x+', { brilho: 0.35, fd: 0.3 });
    casa(3.7, 3.85, 3.38, 6.18, -5.2, 1.3, COR.reboco, em(A, 0.12), 0.4, 'z+', { brilho: 0.35, fd: 0.3 });
    casa(-1.18, 3.7, 3.38, 6.18, -3.5, -3.4, COR.madeira, em(A, 0.2), 0.4, 'x+', { ...mad, brilho: 0.4 });
    for (let i = 0; i < 9; i++) casa(-1.45, 7.45, 2.99, 3.03, 1.17 + i * 0.145, 1.3 + i * 0.145, COR.madeira, em(A, 0.2 + i * 0.015), 0.35, 'x+', { ...mad, brilho: 0.12 });
    for (let i = 0; i < 22; i++) casa(4 + i * 0.145, 4.07 + i * 0.145, 3.39, 6.24, 2.3, 2.44, COR.madeira, em(A, 0.28 + i * 0.016), 0.35, 'cai', { ...mad, alto: 2.2, tom: 0.9 + 0.2 * acaso(i) });
    casa(1.53, 2.77, 0.14, 2.73, 0.95, 1.05, COR.madeira, em(A, 0.35), 0.4, 'sobe', mad);
    casa(2.55, 2.6, 0.7, 2.1, 1.05, 1.12, COR.ferro, em(A, 0.55), 0.25, 'cai', { alto: 0.6 });
    casa(-6.6, -1.2, 0.15, 2.6, -5.84, -5.25, COR.madeira, em(A, 0.34), 0.4, 'x+', { ...mad, brilho: 0.3 });                // armários à medida
    casa(-6.6, -1.2, 1.25, 1.75, -5.25, -5.22, COR.reboco, em(A, 0.5), 0.3, 'x+', { brilho: 1.6 });
    casa(-5.9, -3.1, 0.15, 1.08, -4, -3.1, COR.lajeta, em(A, 0.42), 0.35, 'sobe', { fd: 0.3, brilho: 0.15 });               // ilha
    casa(-6.3, -3.5, 0.15, 0.55, -1.7, -0.7, COR.tecido, em(A, 0.48), 0.3, 'cai', { alto: 0.8, brilho: 0.15 });              // sofá
    casa(-6.3, -3.5, 0.55, 0.95, -1.9, -1.6, COR.tecido, em(A, 0.5), 0.3, 'cai', { alto: 0.8, brilho: 0.15 });
    casa(-2.8, -1.1, 0.82, 0.88, -2.3, -0.3, COR.madeira, em(A, 0.5), 0.3, 'cai', { ...mad, alto: 0.8, brilho: 0.15 });      // mesa
    for (const z of [-2.1, -0.5]) casa(-2.1, -1.8, 0.15, 0.82, z - 0.05, z + 0.05, COR.ferro, em(A, 0.48), 0.3, 'sobe');
    for (const x of [-5.3, -4.5, -3.7]) { casa(x - 0.01, x + 0.01, 2.2, 2.98, -3.56, -3.54, COR.ferro, em(A, 0.55), 0.25, 'surge'); casa(x - 0.11, x + 0.11, 2, 2.2, -3.66, -3.44, 0xffe2b0, em(A, 0.58), 0.25, 'cai', { alto: 0.5, brilho: 3 }); }
    casa(-1.97, -1.93, 2, 2.98, -1.32, -1.28, COR.ferro, em(A, 0.55), 0.25, 'surge'); casa(-2.25, -1.65, 1.85, 2, -1.6, -1, 0xffe2b0, em(A, 0.58), 0.25, 'cai', { alto: 0.5, brilho: 2.4 });
    casa(0.1, 2.1, 3.38, 3.85, -3.2, -1.2, COR.tecido, em(A, 0.5), 0.3, 'cai', { alto: 0.8, brilho: 0.2 });                  // cama
    for (const x of [-0.3, 2.35]) casa(x, x + 0.22, 4, 4.25, -3.2, -2.98, 0xffe2b0, em(A, 0.6), 0.25, 'cai', { alto: 0.5, brilho: 3 });

    // ── Exterior: piscina, deck, relva, caminho, muros, árvores ──
    for (const [x0, x1, z0, z1, m] of [[-9.8, -1.2, 3.95, 4.3, 'x+'], [-9.8, -1.2, 7.3, 7.65, 'x-'], [-9.8, -9.4, 4.3, 7.3, 'z+'], [-1.6, -1.2, 4.3, 7.3, 'z-']]) casa(x0, x1, -0.06, 0.06, z0, z1, COR.lajeta, em(X, 0.02), 0.4, m, { tex: TEX.betao, fd: 0.3 });
    casa(-9.4, -1.6, -0.9, -0.1, 4.3, 7.3, COR.agua, em(X, 0.16), 0.7, 'sobe', { tex: TEX.agua, fd: 0.4 });
    for (let i = 0; i < 14; i++) casa(-8.2, 0.9, -0.06, 0.1, 1.18 + i * 0.197, 1.36 + i * 0.197, COR.deck, em(X, 0.02 + i * 0.02), 0.35, i % 2 ? 'x-' : 'x+', { ...mad, tom: 0.9 + 0.2 * acaso(i + 50) });
    for (let i = 0; i < 2; i++) for (let k = 0; k < 4; k++) casa(-1.15 + i * 1.02, -0.16 + i * 1.02, -0.05, 0.05, 4.3 + k * 0.84, 5.11 + k * 0.84, COR.lajeta, em(X, 0.15 + 0.03 * (i + k)), 0.3, 'cai', { alto: 0.6, tex: TEX.betao });
    for (const x of [-0.95, 0.05]) {
      casa(x, x + 0.66, 0.25, 0.33, 4.9, 6.6, COR.tecido, em(X, 0.5), 0.3, 'cai', { alto: 0.8 });
      casa(x, x + 0.66, 0.3, 0.38, 4.35, 5.05, COR.tecido, em(X, 0.52), 0.3, 'cai', { alto: 0.8, rot: [0.75, 0, 0], dy: 0.2 });
      casa(x + 0.05, x + 0.61, 0.05, 0.25, 5.1, 6.4, COR.madeira, em(X, 0.48), 0.3, 'sobe', mad);
    }
    for (let i = 0; i < 8; i++) casa(1.35, 2.95, -0.05, 0.07, 1.25 + i * 0.95, 2 + i * 0.95, COR.lajeta, em(X, 0.1 + i * 0.04), 0.3, 'cai', { alto: 0.6, tex: TEX.betao });
    const livre = (x, z) => !((x > -7.2 && x < 6.4 && z > -6.2 && z < 1.2) || (x > -9.7 && x < -1.3 && z > 4 && z < 7.6));
    for (let x = -13; x < 13; x += 1) for (let z = -9; z < 9; z += 1) {
      // mosaicos de 1 m, recortados à volta da casa e da piscina
      for (const [a, b, c, d] of corta([x, x + 1, z, z + 1])) {
        if (!livre((a + b) / 2, (c + d) / 2)) continue;
        casa(a, b, -0.06, 0, c, d, COR.relva, em(X, 0.12) + 0.05 * Math.hypot(a - 1, c - 1) * 0.9, 0.3, 'sobe', { tex: TEX.relva, fd: 0.35 });
      }
    }
    function corta([a, b, c, d]) {
      const cortaEixo = (i, f, pts) => { const r = [i]; for (const p of pts) if (p > i + 0.01 && p < f - 0.01) r.push(p); r.push(f); return r.sort((u, v) => u - v); };
      const xs = cortaEixo(a, b, [-7.3, 6.5, -9.6, -1.4]), zs = cortaEixo(c, d, [-6.3, 1.3, 4.1, 7.5]), r = [];
      for (let i = 0; i + 1 < xs.length; i++) for (let k = 0; k + 1 < zs.length; k++) r.push([xs[i], xs[i + 1], zs[k], zs[k + 1]]);
      return r;
    }
    const muro = (x0, x1, h, z0, z1, q, modo) => { casa(x0, x1, -0.06, h, z0, z1, COR.reboco, em(X, q), 0.5, modo, { fd: 0.3 }); casa(x0 - 0.03, x1 + 0.03, h, h + 0.05, z0 - 0.03, z1 + 0.03, COR.lajeta, em(X, q + 0.15), 0.5, modo, { fd: 0.3 }); };
    muro(-13, 13, 1.7, -9, -8.8, 0.05, 'x+'); muro(12.8, 13, 1.1, -8.8, 8.8, 0.12, 'z+'); muro(4.2, 13, 0.55, 8.8, 9, 0.2, 'x+'); muro(-13, -12.8, 0.45, -8.8, 9, 0.12, 'z+');
    casa(11.7, 12.6, 0, 1.5, -5.6, 3, COR.sebe, em(X, 0.4), 0.5, 'sobe', { tex: TEX.relva });
    casa(4.4, 12.6, 0, 0.75, 8, 8.6, COR.sebe, em(X, 0.45), 0.5, 'sobe', { tex: TEX.relva });
    const copa = (x, y, z, l, h, cor, q, atraso) => folhas.push({ c: [x, y, z], s: [l, h, l], cor, t: em(X, q) + atraso, d: 0.55, modo: 'cresce', tex: TEX.relva, n: folhas.length, rot: [0, x * 3 + z, 0], tom: 0.85 + 0.3 * acaso(folhas.length + 3) });
    const oliveira = (x, z, k, q) => {
      casa(x - 0.13 * k, x + 0.13 * k, -0.05, 1.7 * k, z - 0.13 * k, z + 0.13 * k, COR.tronco, em(X, q), 0.4, 'sobe', { rot: [0.06, 0.5, -0.1], tex: TEX.madeira });
      casa(x - 0.08 * k, x + 0.08 * k, 1 * k, 2.3 * k, z - 0.08 * k, z + 0.08 * k, COR.tronco, em(X, q), 0.4, 'sobe', { rot: [-0.35, 0, 0.5], tex: TEX.madeira });
      [[0, 2.75, 0, 2.1, 1.6], [0.85, 2.4, 0.3, 1.6, 1.25], [-0.8, 2.45, 0.25, 1.7, 1.3], [0.15, 2.35, -0.85, 1.6, 1.2], [0.1, 2.3, 0.85, 1.45, 1.1], [-0.35, 3.15, -0.2, 1.3, 1]].forEach(([dx, y, dz, l, h], i) => copa(x + dx * k, y * k, z + dz * k, l * k, h * k, COR.oliveira, q + 0.1, i * 0.05));
    };
    oliveira(10.4, 4.6, 1.15, 0.3); oliveira(-10.9, -5, 1, 0.25); oliveira(7.9, 6.3, 0.62, 0.42);
    for (const [x, h, q] of [[-8.6, 4.4, 0.25], [8.2, 5.4, 0.3], [9.7, 6.2, 0.34], [11.2, 5.6, 0.38]]) {
      casa(x - 0.08, x + 0.08, -0.05, 0.7, -8.08, -7.92, COR.tronco, em(X, q), 0.3, 'sobe');
      copa(x, 0.4 + h / 2, -8, 1.15, h, COR.cipreste, q, 0.05);
    }
    [[3.5, 1.9, 0.7], [4.3, 2, 0.9], [5.2, 1.95, 0.75], [3.6, 3.1, 0.5], [0.9, 7.9, 0.6], [3.5, 7.6, 0.55], [-10.9, 5, 0.8], [-11.1, 6.2, 1], [-10.9, 7.3, 0.7], [-12, -2, 0.9], [-12.1, -0.8, 0.7], [7.4, -1, 0.9], [7.5, 0.3, 0.7]].forEach(([x, z, l], i) => copa(x, l * 0.38, z, l, l * 0.85, i % 3 ? COR.sebe : COR.oliveira, 0.45, i * 0.03));

    // ── Obra: grua, escavadora e andaime, que saem quando acabam ──
    const g = { grupo: 'grua', sai: em(C, 0.55), saiD: 0.5, fd: 0.35 }, GX = 10.4, GZ = -7.3, tg = em(F, 0.45);
    for (let n = 0; n < 7; n++) {
      const y = n * 1.35, t = tg + n * 0.055, o = { sai: em(C, 0.6) + (6 - n) * 0.05, saiD: 0.3, fd: 0.35 };
      for (const a of [-0.35, 0.35]) {
        for (const b of [-0.35, 0.35]) casa(GX + a - 0.045, GX + a + 0.045, y, y + 1.35, GZ + b - 0.045, GZ + b + 0.045, COR.grua, t, 0.25, 'sobe', o);
        casa(GX - 0.35, GX + 0.35, y + 1.3, y + 1.35, GZ + a - 0.025, GZ + a + 0.025, COR.grua, t, 0.25, 'surge', o); casa(GX + a - 0.025, GX + a + 0.025, y + 1.3, y + 1.35, GZ - 0.35, GZ + 0.35, COR.grua, t, 0.25, 'surge', o);
        casa(GX - 0.74, GX + 0.74, y + 0.65, y + 0.69, GZ + a - 0.02, GZ + a + 0.02, COR.grua, t, 0.25, 'surge', { ...o, rot: [0, 0, (n % 2 ? 1 : -1) * 1.08] });
      }
    }
    // a lança aponta para +x no seu referencial e roda em torno do mastro
    casa(-0.5, 0.5, 9.45, 10.3, -0.5, 0.5, COR.grua, tg + 0.5, 0.3, 'sobe', g); casa(0.5, 1.2, 9.4, 10.3, -0.45, 0.45, COR.escuro, tg + 0.55, 0.3, 'surge', g);
    for (const z of [-0.3, 0.3]) casa(-4.6, 17, 10.3, 10.38, z - 0.04, z + 0.04, COR.grua, tg + 0.55, 0.45, 'x+', g);
    casa(-0.6, 16.4, 11.05, 11.13, -0.04, 0.04, COR.grua, tg + 0.6, 0.45, 'x+', g);
    for (let i = 0; i < 17; i++) casa(i - 0.62, i + 0.62, 10.68, 10.73, -0.02, 0.02, COR.grua, tg + 0.55 + i * 0.02, 0.25, 'surge', { ...g, rot: [0, 0, (i % 2 ? 1 : -1) * 0.66] });
    casa(-4.6, -3.2, 9.5, 10.3, -0.45, 0.45, COR.betao, tg + 0.7, 0.3, 'cai', { ...g, alto: 1 });
    casa(-0.25, 0.25, 10.15, 10.3, -0.3, 0.3, COR.escuro, tg + 0.7, 0.3, 'surge', { ...g, grupo: 'carro' });
    opacas.push({ c: [0, 0, 0], s: [0.05, 1, 0.05], cor: COR.ferro, t: tg + 0.7, d: 0.2, modo: 'surge', grupo: 'cabo', sai: em(C, 0.5), saiD: 0.2, n: opacas.length });

    const ex = (x0, x1, y0, y1, z0, z1, cor, o) => casa(x0, x1, y0, y1, z0, z1, cor, em(F, 0.14), 0.3, 'cai', Object.assign({ alto: 2, grupo: 'escavadora', sai: em(F, 0.86), saiD: 0.25, fd: 0.3 }, o));
    for (const z of [-0.95, 0.55]) ex(-1.3, 1.3, 0, 0.6, z, z + 0.4, COR.ferro);
    ex(-1.2, 1.1, 0.7, 1.5, -0.85, 0.85, COR.grua); ex(-0.1, 0.9, 1.5, 2.3, -0.8, 0.1, COR.escuro); ex(-1.5, -0.9, 0.7, 1.6, -0.8, 0.8, COR.escuro);
    ex(0.7, 3.3, 2, 2.3, 0.2, 0.5, COR.grua, { rot: [0, 0, 0.5] }); ex(2.5, 4.5, 1.5, 1.75, 0.22, 0.48, COR.grua, { rot: [0, 0, -1.05] }); ex(3.35, 4.05, 0.1, 0.75, -0.1, 0.8, COR.escuro);

    const an = (x0, x1, y0, y1, z0, z1, cor, q, modo) => casa(x0, x1, y0, y1, z0, z1, cor, em(E, q), 0.3, modo, { sai: em(A, 0.72) - 0.03 * y0, saiD: 0.25, fd: 0.3 });
    for (const x of [3.1, 5.3, 7.9]) for (const z of [2.75, 3.65]) an(x - 0.03, x + 0.03, 0, 6.9, z - 0.03, z + 0.03, COR.aco, 0.5, 'sobe');
    for (const y of [2.1, 4.2, 6.1]) { for (const z of [2.75, 3.65]) an(3.1, 7.9, y + 0.9, y + 0.95, z - 0.02, z + 0.02, COR.aco, 0.6, 'x+'); an(3.1, 7.9, y, y + 0.06, 2.78, 3.62, COR.soalho, 0.62, 'x+'); }

    return { opacas, vidros, folhas, arame, tubos, tracos, RX };
  }

  // ── MATERIAIS ────────────────────────────────────────────────────────────────
  // O material normal do Three.js com três acrescentos: textura por cálculo (sem
  // imagens), luz interior ao anoitecer e o estado "desenho" (linhas brancas).
  const comum = { uLuz: { value: 0 }, uRaioX: { value: 0 }, uTempo: { value: 0 } };
  function veste(mat, opacidade) {
    mat.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, comum);
      s.vertexShader = s.vertexShader
        .replace('#include <common>', `#include <common>
          attribute vec4 aFixo; attribute float aFant;
          varying vec3 vLoc, vMeia, vNl, vMun; varying vec4 vFixo; varying float vFant;`)
        .replace('#include <begin_vertex>', `#include <begin_vertex>
          vec3 esc = vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz));
          vLoc = position * esc; vMeia = esc * .5; vNl = abs(normal); vFixo = aFixo; vFant = aFant;
          vMun = (modelMatrix * instanceMatrix * vec4(position, 1.)).xyz;`);
      s.fragmentShader = s.fragmentShader
        .replace('#include <common>', `#include <common>
          uniform float uLuz, uRaioX, uTempo;
          varying vec3 vLoc, vMeia, vNl, vMun; varying vec4 vFixo; varying float vFant;
          float hx(vec3 p) { p = fract(p * vec3(.1031, .1030, .0973)); p += dot(p, p.yxz + 33.33); return fract((p.x + p.y) * p.z); }
          float ruido(vec3 p) {
            vec3 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
            return mix(mix(mix(hx(i), hx(i + vec3(1,0,0)), f.x), mix(hx(i + vec3(0,1,0)), hx(i + vec3(1,1,0)), f.x), f.y),
                       mix(mix(hx(i + vec3(0,0,1)), hx(i + vec3(1,0,1)), f.x), mix(hx(i + vec3(0,1,1)), hx(i + vec3(1,1,1)), f.x), f.y), f.z);
          }`)
        .replace('#include <color_fragment>', `#include <color_fragment>
          float tx = vFixo.x; vec3 agua = vec3(0.);
          vec2 uvM = vNl.x > .5 ? vMun.zy : vNl.y > .5 ? vMun.xz : vMun.xy;
          if (tx > .5 && tx < 1.5) {          // madeira: veio ao longo do lado maior
            vec3 e = vMeia.x > max(vMeia.y, vMeia.z) ? vec3(.5, 9., 9.) : vMeia.y > vMeia.z ? vec3(9., .5, 9.) : vec3(9., 9., .5);
            float v = ruido(vLoc * e + vFixo.z * 91.); diffuseColor.rgb *= .8 + .36 * v;
          } else if (tx > 1.5 && tx < 2.5) {  // betão
            diffuseColor.rgb *= .9 + .1 * ruido(vLoc * 1.3 + vFixo.z * 31.) + .07 * ruido(vLoc * 9.);
          } else if (tx > 2.5 && tx < 3.5) {  // pedra em fiadas
            float fi = floor(uvM.y / .24), de = hx(vec3(fi, 3., 1.)) * 5., lg = .55 + .5 * hx(vec3(fi, 1., 7.));
            vec2 q = vec2(fract(uvM.x / lg + de) * lg, fract(uvM.y / .24) * .24);
            float tom = hx(vec3(fi, floor(uvM.x / lg + de), 5.)), ju = min(min(q.x, lg - q.x), min(q.y, .24 - q.y));
            diffuseColor.rgb *= (.74 + .46 * tom) * mix(.55, 1., smoothstep(.0, .022, ju)) * (.92 + .16 * ruido(vMun * 7.));
          } else if (tx > 3.5 && tx < 4.5) {  // relva e folhagem
            diffuseColor.rgb *= .72 + .3 * ruido(vMun * 1.1) + .34 * ruido(vMun * vec3(13., 4., 13.));
          } else if (tx > 4.5 && tx < 5.5) {  // água da piscina
            vec2 w = vMun.xz * 3.1; float s = 0.;
            for (int i = 0; i < 3; i++) { w += vec2(sin(w.y * 1.7 + uTempo * .9 + float(i)), cos(w.x * 1.5 - uTempo * .7)) * .45; s += abs(sin(w.x + w.y)); }
            float ca = pow(1. - s / 3., 2.2);
            diffuseColor.rgb = mix(diffuseColor.rgb * .8, vec3(.55, .95, 1.), ca * .5);
            agua = vec3(.05, .5, .62) * (.18 + 1.1 * uLuz) * (.7 + 1.1 * ca);
          } else if (tx > 5.5 && tx < 6.5) {  // terra em camadas
            float c = vMun.y + .12 * ruido(vec3(vMun.xz * .7, 1.));
            diffuseColor.rgb *= .74 + .3 * ruido(vMun * 3.2) + .2 * ruido(vMun * 11.);
            if (vNl.y < .5) diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(1.35, 1.25, 1.12), smoothstep(-.42, -.5, c) * .8);
          } else if (tx > 6.5) {              // painel solar
            vec2 g = abs(fract(vLoc.xz / vec2(.28, .28)) - .5); diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.35, .42, .55), smoothstep(.46, .49, max(g.x, g.y)) * .55);
          }`)
        .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
          if (tx > 4.5 && tx < 5.5) roughnessFactor = .08; else if (tx > 6.5) roughnessFactor = .18;`)
        .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
          totalEmissiveRadiance += diffuseColor.rgb * vec3(1., .66, .34) * vFixo.y * uLuz + agua;`)
        .replace('#include <opaque_fragment>', `
          float fant = max(vFant, vFixo.w * uRaioX);
          vec3 fw = fwidth(vLoc), q3 = (vMeia - abs(vLoc)) + vNl * 1e3;
          vec3 l3 = 1. - smoothstep(fw * .6, fw * 1.7, q3); float traco = max(l3.x, max(l3.y, l3.z));
          outgoingLight = mix(outgoingLight, mix(vec3(.012, .03, .085), vec3(.62, .76, 1.), traco), fant);
          ${opacidade}
          #include <opaque_fragment>`);
    };
    return mat;
  }

  // Um lote = muitas peças numa só chamada à placa gráfica
  function lote(T, geo, mat, itens, sombra) {
    const n = itens.length, g = geo.clone(), fixo = new Float32Array(n * 4), fant = new T.InstancedBufferAttribute(new Float32Array(n), 1), cor = new T.Color();
    const m = new T.InstancedMesh(g, mat, n);
    itens.forEach((i, k) => {
      fixo.set([i.tex || 0, i.brilho || 0, acaso(i.n + 17), i.rx || 0], k * 4);
      m.setColorAt(k, cor.set(i.cor).multiplyScalar(i.tom || 1));
      i.antes = '';
    });
    g.setAttribute('aFixo', new T.InstancedBufferAttribute(fixo, 4)); g.setAttribute('aFant', fant.setUsage(T.DynamicDrawUsage));
    m.instanceMatrix.setUsage(T.DynamicDrawUsage);
    m.frustumCulled = false; m.castShadow = m.receiveShadow = !!sombra;
    const M = new T.Matrix4(), Q = new T.Quaternion(), Eu = new T.Euler(), V = new T.Vector3(), S = new T.Vector3();
    m.atualizar = (t, grupos) => {
      let mudou = false;
      for (let k = 0; k < n; k++) {
        const i = itens[k], bruto = (t - i.t) / i.d;
        let q = bruto <= 0 ? 0 : i.linear ? lim(bruto) : i.modo === 'cai' ? trava(bruto) : suave(bruto);
        const s = i.sai != null ? 1 - suave((t - i.sai) / (i.saiD || 0.4)) : 1;
        const f = i.fd === 0 ? 0 : 1 - suave((t - i.t - i.d * 0.65) / (i.fd || 0.45));
        const h = i.altura ? i.altura(t) : 1;
        const visto = q > 0 && s > 0;
        if (!i.grupo || !visto) { const agora = visto ? q + '|' + s + '|' + f + '|' + h : 'x'; if (agora === i.antes) continue; i.antes = agora; } else i.antes = '';
        mudou = true;
        if (!visto) { M.makeScale(1e-4, 1e-4, 1e-4).setPosition(0, -60, 0); m.setMatrixAt(k, M); continue; }
        let [x, y, z] = i.c, [sx, sy, sz] = i.s;
        const r = q * (i.modo === 'cai' || i.modo === 'surge' ? 1 : s);
        switch (i.modo) {
          case 'sobe': y += -sy / 2 + sy * r * h / 2; sy *= Math.max(1e-3, r * h); break;
          case 'cai': y += (1 - q) * (i.alto || 1.5) + (1 - s) * 0.4; if (s < 1) { sx *= s; sy *= s; sz *= s; } break;
          case 'x+': x += -sx / 2 + sx * r / 2; sx *= r; break;
          case 'x-': x += sx / 2 - sx * r / 2; sx *= r; break;
          case 'y+': y += -sy / 2 + sy * r / 2; sy *= r; break;
          case 'y-': y += sy / 2 - sy * r / 2; sy *= r; break;
          case 'z+': z += -sz / 2 + sz * r / 2; sz *= r; break;
          case 'z-': z += sz / 2 - sz * r / 2; sz *= r; break;
          case 'cresce': { const e = r * (1 + 0.35 * Math.sin(Math.PI * r) * (1 - r)); y += -sy / 2 + sy * e / 2; sx *= e; sy *= e; sz *= e; break; }
          case 'surge': if (s < 1) { sx *= s; sy *= s; sz *= s; } break;
        }
        y += i.dy || 0;
        if (i.grupo === 'cabo') M.copy(grupos.cabo);
        else {
          Q.setFromEuler(i.rot ? Eu.set(i.rot[0], i.rot[1], i.rot[2]) : Eu.set(0, 0, 0));
          M.compose(V.set(x, y, z), Q, S.set(sx, sy, sz));
          if (i.grupo) M.premultiply(grupos[i.grupo]);
        }
        m.setMatrixAt(k, M); fant.array[k] = f;
      }
      if (mudou) { m.instanceMatrix.needsUpdate = true; fant.needsUpdate = true; }
    };
    return m;
  }

  // ── CÂMARA: instante, azimute, elevação, largura e altura a mostrar, alvo ────
  const VISTAS = [
    [0, 0, 88.5, 30, 20, 0, -1, 0], [em(P, 0.5), -3, 84, 29, 20, 0, -1, 0], [em(P, 1), -36, 40, 29, 20, -0.5, 0.6, 0],
    [em(F, 0.9), -41, 32, 28, 18, -0.8, 1, 0.5], [em(E, 0.5), -36, 25, 28, 19, -0.5, 3.4, 0], [em(C, 0.1), -28, 28, 25, 17, -0.3, 3.4, 0],
    [em(C, 1), -20, 29, 21, 15, 0.2, 3, 0], [em(I, 0.9), -24, 20, 21, 14, 0, 2.8, 0], [em(J, 0.9), -32, 15, 20, 13, 0, 2.6, 0.4],
    [em(A, 0.9), -36, 15, 21, 14, 0, 2.5, 0.6], [em(X, 0.5), -42, 24, 30, 17, -1, 1.6, 0.6], [em(X, 1), -39, 19, 30, 16, -1, 1.9, 0.6],
    [TOTAL, -31, 12, 24, 12, -1.9, 2.7, 0],
  ];
  function vista(t) {
    const n = VISTAS.length; if (t >= VISTAS[n - 1][0]) return VISTAS[n - 1].slice(1);
    let i = 0; while (i < n - 2 && t >= VISTAS[i + 1][0]) i++;
    const a = VISTAS[i], b = VISTAS[i + 1], h = b[0] - a[0], u = lim((t - a[0]) / h), u2 = u * u, u3 = u2 * u;
    const incl = (k, c) => (k <= 0 || k >= n - 1 ? 0 : (VISTAS[k + 1][c] - VISTAS[k - 1][c]) / (VISTAS[k + 1][0] - VISTAS[k - 1][0]));
    return a.slice(1).map((_, c0) => { const c = c0 + 1; return (2 * u3 - 3 * u2 + 1) * a[c] + (u3 - 2 * u2 + u) * h * incl(i, c) + (-2 * u3 + 3 * u2) * b[c] + (u3 - u2) * h * incl(i + 1, c); });
  }

  // ── CENA ─────────────────────────────────────────────────────────────────────
  function criaCena(T, canvas, leve) {
    const r = new T.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
    r.setClearColor(0, 0); r.toneMapping = T.ACESFilmicToneMapping; r.toneMappingExposure = 1.05;
    r.shadowMap.enabled = true; r.shadowMap.type = T.PCFShadowMap;
    const cena = new T.Scene(), cam = new T.PerspectiveCamera(24, 1, 5, 260), pc = pecas();

    // reflexos do vidro e da água: um céu em degradê, sem imagem
    const cv = document.createElement('canvas'); cv.width = 64; cv.height = 32;
    const c2 = cv.getContext('2d'), gr = c2.createLinearGradient(0, 0, 0, 32);
    [[0, '#9fc0ea'], [0.42, '#e9eef6'], [0.5, '#f4dcc0'], [0.54, '#3a4358'], [1, '#1b2233']].forEach(([o, c]) => gr.addColorStop(o, c));
    c2.fillStyle = gr; c2.fillRect(0, 0, 64, 32);
    const ceu = new T.CanvasTexture(cv); ceu.mapping = T.EquirectangularReflectionMapping; ceu.colorSpace = T.SRGBColorSpace;
    const pm = new T.PMREMGenerator(r), amb = pm.fromEquirectangular(ceu).texture; pm.dispose(); ceu.dispose();
    cena.environment = amb;

    const hemi = new T.HemisphereLight(0xdde8ff, 0x6a5f55, 1.1), sol = new T.DirectionalLight(0xfff0da, 3.1);
    sol.position.set(13, 21, 17); sol.castShadow = true;
    const sc = sol.shadow; sc.mapSize.set(leve ? 1024 : 2048, leve ? 1024 : 2048); sc.camera.left = sc.camera.bottom = -19; sc.camera.right = sc.camera.top = 19; sc.camera.near = 4; sc.camera.far = 60; sc.bias = -0.0006; sc.normalBias = 0.035; sc.radius = 2.5;
    cena.add(hemi, sol, sol.target);
    const luzes = [[-3.6, 2.3, -0.6, 0xffb066, 60, 11], [1.2, 5.3, 0.4, 0xffb066, 46, 10], [-3.4, 1.9, 2.2, 0xffb878, 24, 8], [-5.5, 0.5, 5.8, 0x3fd0ea, 22, 8]].map(([x, y, z, c, f, d]) => { const l = new T.PointLight(c, 0, d, 2); l.position.set(x, y, z); l.forca = f; cena.add(l); return l; });

    const cubo = new T.BoxGeometry(1, 1, 1), copa = new T.IcosahedronGeometry(0.5, leve ? 2 : 3), v = new T.Vector3(), ps = copa.attributes.position;
    for (let i = 0; i < ps.count; i++) { v.fromBufferAttribute(ps, i); const k = 1 + 0.16 * (acaso(Math.round(v.x * 40) * 3 + Math.round(v.y * 40) * 7 + Math.round(v.z * 40) * 13) - 0.5); ps.setXYZ(i, v.x * k, v.y * k, v.z * k); }
    copa.computeVertexNormals();
    const opaco = veste(new T.MeshStandardMaterial({ roughness: 0.82, metalness: 0, envMapIntensity: 0.35 }), '');
    const mVidro = veste(new T.MeshStandardMaterial({ roughness: 0.04, metalness: 0.55, transparent: true, opacity: 0.3, depthWrite: false, envMapIntensity: 1.5 }), 'diffuseColor.a = mix(diffuseColor.a, .1 + .85 * traco, fant);');
    const mArame = veste(new T.MeshStandardMaterial({ transparent: true, depthWrite: false, side: T.DoubleSide }), 'diffuseColor.a = opacity * (.05 + .95 * traco); outgoingLight = vec3(.62, .76, 1.);');
    const mTubo = new T.MeshBasicMaterial({ transparent: true, depthTest: false, depthWrite: false, toneMapped: false });
    const lotes = [lote(T, cubo, opaco, pc.opacas, true), lote(T, copa, opaco, pc.folhas, true), lote(T, cubo, mVidro, pc.vidros), lote(T, cubo, mArame, pc.arame.map(i => ({ ...i, fd: 1e6 }))), lote(T, cubo, mTubo, pc.tubos)];
    lotes[2].renderOrder = 2; lotes[3].renderOrder = 3; lotes[4].renderOrder = 4;
    cena.add(...lotes);

    // a folha: quadrícula de desenho que se perde no fundo, e a sombra do terreno
    const folha = new T.Mesh(new T.PlaneGeometry(120, 120), new T.ShaderMaterial({
      transparent: true, depthWrite: false, uniforms: { uF: { value: 1 } },
      vertexShader: 'varying vec2 p; void main() { p = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
      fragmentShader: `varying vec2 p; uniform float uF;
        float g(vec2 q, float e) { vec2 a = abs(fract(q - .5) - .5) / fwidth(q); return 1. - min(min(a.x, a.y) / e, 1.); }
        void main() { float d = length(p * vec2(.9, 1.1)); float k = 1. - smoothstep(10., 44., d);
          gl_FragColor = vec4(.56, .7, 1., (max(g(p, 1.) * .1, g(p / 5., 1.3) * .22)) * k * uF); }`,
    }));
    folha.rotation.x = -Math.PI / 2; folha.position.y = -1.22;
    const chao = new T.Mesh(new T.PlaneGeometry(90, 90), new T.ShadowMaterial({ opacity: 0.38, depthWrite: false })); chao.rotation.x = -Math.PI / 2; chao.position.y = -1.21; chao.receiveShadow = true;
    cena.add(folha, chao);

    // a planta: cada traço é uma fita com a hora a que o lápis passa em cada ponta
    const pos = [], hora = [], idx = [];
    for (const [x0, z0, x1, z1, a, b, e] of pc.tracos) {
      const l = Math.hypot(x1 - x0, z1 - z0) || 1, nx = -(z1 - z0) / l * e / 2, nz = (x1 - x0) / l * e / 2, k = pos.length / 3;
      pos.push(x0 + nx, 0, z0 + nz, x0 - nx, 0, z0 - nz, x1 + nx, 0, z1 + nz, x1 - nx, 0, z1 - nz); hora.push(a, a, b, b); idx.push(k, k + 1, k + 2, k + 2, k + 1, k + 3);
    }
    const gp = new T.BufferGeometry(); gp.setAttribute('position', new T.Float32BufferAttribute(pos, 3)); gp.setAttribute('hora', new T.Float32BufferAttribute(hora, 1)); gp.setIndex(idx);
    const planta = new T.Mesh(gp, new T.ShaderMaterial({
      transparent: true, depthWrite: false, side: T.DoubleSide, uniforms: { uT: { value: 0 }, uA: { value: 1 } },
      vertexShader: 'attribute float hora; varying float h; void main() { h = hora; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
      fragmentShader: 'varying float h; uniform float uT, uA; void main() { if (h > uT) discard; float n = exp(-(uT - h) * 9.); gl_FragColor = vec4(mix(vec3(.8, .88, 1.), vec3(1.), n), uA * (.82 + .18 * n)); }',
    }));
    planta.frustumCulled = false; planta.renderOrder = 1;
    // cotas
    const ct = document.createElement('canvas'); ct.width = ct.height = 1024; const c3 = ct.getContext('2d');
    c3.fillStyle = '#cfdcfb'; c3.font = '600 27px Inter, sans-serif'; c3.textAlign = 'center';
    const px = (m) => 512 + m * 1024 / 30;
    c3.fillText('13,00', px(-0.5), px(-7.75)); c3.save(); c3.translate(px(-8.65), px(-2.5)); c3.rotate(-Math.PI / 2); c3.fillText('7,00', 0, 0); c3.restore();
    c3.fillText('8,00 × 3,20', px(-5.5), px(6)); c3.fillText('26,00', px(6), px(8.65));
    const tc = new T.CanvasTexture(ct); tc.colorSpace = T.SRGBColorSpace; tc.anisotropy = 4;
    const cotas = new T.Mesh(new T.PlaneGeometry(30, 30), new T.MeshBasicMaterial({ map: tc, transparent: true, depthWrite: false, toneMapped: false })); cotas.rotation.x = -Math.PI / 2; cotas.renderOrder = 1;
    cena.add(planta, cotas);

    // ── O instante t, por inteiro ──
    const grupos = { grua: new T.Matrix4(), carro: new T.Matrix4(), cabo: new T.Matrix4(), escavadora: new T.Matrix4() }, aux = new T.Matrix4(), alvo = new T.Vector3();
    const LAJES = [[-4.3, -2.5, 3.35, em(E, 0.14)], [3, -1.8, 3.35, em(E, 0.26)], [3, -1.5, 6.55, em(E, 0.58)]];
    const mira = LAJES.map(([x, z]) => [Math.atan2(-(z + 7.3), x - 10.4), Math.hypot(x - 10.4, z + 7.3)]);
    function estado(t, seg, desvio) {
      // a grua aponta para a laje que está a pousar
      const u1 = entre(t, LAJES[0][3] + 0.35, LAJES[1][3] + 0.15), u2 = entre(t, LAJES[1][3] + 0.5, LAJES[2][3]), u3 = entre(t, LAJES[2][3] + 0.5, LAJES[2][3] + 1.6), chega = entre(t, em(F, 0.7), LAJES[0][3]);
      let ang = mira[0][0] + (mira[1][0] - mira[0][0]) * u1 + (mira[2][0] - mira[1][0]) * u2; ang += (1 - chega) * 0.9 - u3 * 0.8;
      // +x da lança → direção ang (atan2 com z invertido)
      const raio = mira[0][1] + (mira[1][1] - mira[0][1]) * u1 + (mira[2][1] - mira[1][1]) * u2;
      grupos.grua.makeRotationY(ang).setPosition(10.4, 0, -7.3); grupos.carro.copy(grupos.grua).multiply(aux.makeTranslation(raio, 0, 0));
      let y = 8.6; LAJES.forEach(([, , base, h]) => { const q = trava((t - h) / 0.45), sobe = entre(t, h + 0.5, h + 0.9); if (t > h) y = (base + (1 - q) * 3.1) * (1 - sobe) + 8.6 * sobe; });
      const topo = 10.2; grupos.cabo.copy(grupos.carro).multiply(aux.makeTranslation(0, (topo + y) / 2, 0)).multiply(aux.makeScale(0.05, topo - y, 0.05));
      const q = (t - em(F, 0.14)) / INTRO_FASES[F].dur, vai = entre(t, em(F, 0.82), em(F, 1));
      grupos.escavadora.makeRotationY(Math.PI * 0.62 + 0.55 * Math.sin(q * 9)).setPosition(1.3 + vai * 9, 0, 3.4 + vai * 2);

      const noite = entre(t, em(X, 0.62), em(FIM, 0.45));
      comum.uLuz.value = noite * 2.1; comum.uTempo.value = seg;
      comum.uRaioX.value = 0.93 * entre(t, em(I, 0), em(I, 0.14)) * (1 - entre(t, em(I, 0.84), em(J, 0.12)));
      sol.intensity = 3.1 - 2.45 * noite; sol.color.setRGB(1 - 0.3 * noite, 0.94 - 0.14 * noite, 0.84 + 0.16 * noite); hemi.intensity = 1.1 - 0.5 * noite; hemi.color.setRGB(0.86 - 0.46 * noite, 0.91 - 0.33 * noite, 1);
      cena.environmentIntensity = 1 - 0.45 * noite; luzes.forEach(l => { l.intensity = l.forca * noite; });
      mArame.opacity = 0.85 * (1 - entre(t, em(E, 0.05), em(E, 0.5))); lotes[3].visible = mArame.opacity > 0.01;
      mTubo.opacity = 1 - entre(t, em(I, 0.88), em(J, 0.1)); lotes[4].visible = mTubo.opacity > 0.01 && t > em(I, 0);
      lotes.forEach(l => l.visible && l.atualizar(t, grupos));

      const risca = 1 - entre(t, em(F, 0.2), em(F, 0.62)), nivel = -1.2 + 1.16 * suave((t - em(F, 0)) / 0.55);
      planta.position.y = nivel + 0.03; cotas.position.y = nivel + 0.035; planta.visible = cotas.visible = risca > 0.01;
      planta.material.uniforms.uT.value = t; planta.material.uniforms.uA.value = risca; cotas.material.opacity = risca * entre(t, em(P, 0.34), em(P, 0.48)) * 0.95;
      folha.material.uniforms.uF.value = 1 - 0.45 * noite;

      // ── câmara: cabe na zona livre (fora do painel) e roda devagar no fim ──
      const [az, el, lg, al, tx0, ty, tz] = vista(t), tx = medida.alto ? tx0 * 0.2 : tx0, A0 = (az + desvio.az) * Math.PI / 180, E0 = (el + desvio.el) * Math.PI / 180;
      const k = medida.h / (2 * Math.tan(cam.fov * Math.PI / 360)), L = medida.livre, aperto = medida.alto ? 0.86 : 1;   // ao alto, o terreno pode sair dos lados; a casa não
      const d = Math.max(lg * aperto * k / L.w, al * k / L.h);
      alvo.set(tx, ty, tz); cam.position.set(tx + d * Math.sin(A0) * Math.cos(E0), ty + d * Math.sin(E0), tz + d * Math.cos(A0) * Math.cos(E0));
      cam.near = Math.max(1, d - 45); cam.far = d + 75;
      cam.setViewOffset(medida.w, medida.h, medida.w / 2 - (L.x + L.w / 2), medida.h / 2 - (L.y + L.h / 2), medida.w, medida.h);
      cam.lookAt(alvo); cam.updateMatrixWorld();
      return noite;
    }
    const medida = { w: 1, h: 1, alto: false, livre: { x: 0, y: 0, w: 1, h: 1 } };
    let densidade = Math.min(window.devicePixelRatio || 1, leve ? 1.6 : 2);
    return {
      estado,
      desenha: () => r.render(cena, cam),
      mede(w, h, alto, livre) { Object.assign(medida, { w, h, alto, livre }); cam.aspect = w / h; r.setPixelRatio(densidade); r.setSize(w, h, false); },
      alivia() { if (densidade <= 0.8) return false; densidade = Math.max(0.8, densidade * 0.72); r.setPixelRatio(densidade); r.setSize(medida.w, medida.h, false); return true; },
      // ponto da casa → píxeis do ecrã da intro
      projeta(p3) { const q = alvo.set(...p3).project(cam); return [(q.x * 0.5 + 0.5) * medida.w, (0.5 - q.y * 0.5) * medida.h]; },
      fecha() { lotes.forEach(l => { l.geometry.dispose(); l.dispose(); }); amb.dispose(); r.dispose(); r.forceContextLoss(); },
    };
  }

  // ── ECRÃ: painel dos profissionais, linhas de chamada, barra das fases ───────
  const SETA = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg>';
  const PAUSA = '<svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor" aria-hidden="true"><rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="5" width="4" height="14" rx="1"/></svg>';
  const TOCA = '<svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor" aria-hidden="true"><path d="M8 5.5v13a.8.8 0 0 0 1.2.7l10.3-6.5a.8.8 0 0 0 0-1.4L9.2 4.8A.8.8 0 0 0 8 5.5z"/></svg>';

  function abrir() {
    const T = window.THREE; raiz = document.getElementById('introCasa');
    if (!T || !raiz || raiz.querySelector('canvas')) return false;
    const nome = (k) => (t('sectors') || {})[k] || (t('sectorOptions') || {})[k] || k;
    const el = (tag, classe, html) => { const e = document.createElement(tag); e.className = classe; if (html) e.innerHTML = html; return e; };
    const canvas = el('canvas', 'intro-tela'), noite = el('div', 'intro-noite'), linhas = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), painel = el('div', 'intro-painel'), barra = el('div', 'intro-barra'), pausa = el('button', 'intro-pausa', PAUSA);
    canvas.setAttribute('aria-hidden', 'true'); linhas.setAttribute('class', 'intro-linhas'); linhas.setAttribute('aria-hidden', 'true'); pausa.type = 'button';
    barra.setAttribute('role', 'group'); barra.setAttribute('aria-label', t('introFases'));
    let cena;
    try { cena = criaCena(T, canvas, window.matchMedia('(pointer:coarse)').matches || window.innerWidth <= 1024); }
    catch (e) { console.warn('[intro]', e && e.message); window._introSair(); return false; }

    let tempo = 0, seg = 0, antes = 0, rodando = true, vivo = true, faseVista = -1, paraEm = null, salto = null, ponteiro = [0, 0], desvio = { az: 0, el: 0 }, botoes = [], lentos = 0, medidos = 0;
    const saltar = document.getElementById('introSaltar');
    INTRO_FASES.slice(0, FIM).forEach((f, i) => {
      const b = el('button', 'intro-fase', '<span class="intro-trilho"><i></i></span><span class="intro-nome"></span>'); b.type = 'button';
      b.lastChild.textContent = t(f.nome); b.setAttribute('aria-label', t(f.nome)); b.onclick = () => irFase(i); barra.append(b);
    });
    const enche = [...barra.querySelectorAll('i')];
    raiz.prepend(noite, canvas, linhas); raiz.append(painel, barra); saltar.before(pausa);

    function poePainel(i) {
      if (i === faseVista) return; faseVista = i;
      const f = INTRO_FASES[i], fim = i === FIM; botoes = []; linhas.innerHTML = ''; painel.innerHTML = '';
      raiz.classList.toggle('no-fim', fim);
      const h = el('h2', 'intro-titulo'); h.textContent = t(f.nome); painel.append(h);
      if (fim) {
        const s = el('p', 'intro-sub'), b = el('button', 'intro-cta'); s.textContent = t('introSub'); b.type = 'button'; b.textContent = t('introCta'); b.onclick = () => window._introSair(); painel.append(s, b);
      }
      Object.entries(f.prof).forEach(([k, ponto], n) => {
        const b = el('button', 'intro-prof', '<span></span>' + SETA); b.type = 'button'; b.firstChild.textContent = nome(k); b.style.animationDelay = n * 70 + 'ms';
        b.onclick = () => window._introSair(k); painel.append(b);
        const g = document.createElementNS('http://www.w3.org/2000/svg', 'g'); g.innerHTML = '<path/><circle r="4.5"/>'; g.style.animationDelay = 120 + n * 70 + 'ms'; linhas.append(g);
        botoes.push({ b, ponto, l: g.firstChild, c: g.lastChild });
      });
      [...barra.children].forEach((b, n) => { if (n === i) b.setAttribute('aria-current', 'step'); else b.removeAttribute('aria-current'); });
      medeBotoes();
    }
    // Onde acaba o sublinhado de cada profissional, em px da intro (o <body> pode ter zoom;
    // offsetTop não conta com a animação de entrada)
    function medeBotoes() {
      const r0 = raiz.getBoundingClientRect(), rp = painel.getBoundingClientRect(), z = r0.width / raiz.clientWidth || 1;
      botoes.forEach(({ b }, i) => { botoes[i].x = (rp.left - r0.left) / z + b.offsetLeft + b.offsetWidth; botoes[i].y = (rp.top - r0.top) / z + b.offsetTop + b.offsetHeight - 0.75; });
    }
    function mede() {
      const w = raiz.clientWidth, h = raiz.clientHeight, alto = w < h * 1.1; if (!w || !h) return;
      raiz.classList.toggle('ao-alto', alto);
      const topo = alto ? 64 : 40, base = alto ? 296 : 96, lado = alto ? 0 : Math.min(420, w * 0.34);
      cena.mede(w, h, alto, alto ? { x: 10, y: topo, w: w - 20, h: Math.max(150, h - topo - base) } : { x: lado, y: topo, w: w - lado - 30, h: h - topo - base });
      medeBotoes();
    }
    function mostraPausa() { pausa.innerHTML = rodando ? PAUSA : TOCA; pausa.setAttribute('aria-label', t(rodando ? 'introPausa' : 'introContinuar')); }
    // Uma fase escolhida na barra corre até ao fim e fica parada, para dar tempo de ler
    function irFase(i) { salto = { de: tempo, para: em(i, 0.02), q: 0 }; paraEm = em(i, 0.97); rodando = true; mostraPausa(); }
    pausa.onclick = () => { rodando = !rodando; if (rodando) paraEm = null; mostraPausa(); };

    const faseDe = (x) => { let i = FIM; while (i && x < INI[i]) i--; return i; };
    function quadro(agora) {
      if (!vivo) return;
      const dt = Math.min(0.05, (agora - antes) / 1000 || 0), bruto = agora - antes; antes = agora; seg += dt;
      // aparelho lento: baixa a resolução até a animação correr bem
      if (bruto > 0 && bruto < 400 && seg > 0.4) { medidos++; if (bruto > 30) lentos++; if (medidos >= 24) { if (lentos > 12) cena.alivia(); medidos = lentos = 0; } }
      if (salto) {
        salto.q = Math.min(1, salto.q + dt / 0.9); tempo = salto.de + (salto.para - salto.de) * suave(salto.q);
        poePainel(faseDe(salto.para)); if (salto.q === 1) salto = null;
      } else if (rodando) {
        const i = faseDe(tempo), preso = painel.querySelector('.intro-prof:hover, .intro-prof:focus-visible') && i !== FIM;
        tempo = Math.min(TOTAL, tempo + dt); if (preso) tempo = Math.min(tempo, em(i, 0.999));
        if (paraEm != null && tempo >= paraEm) { tempo = paraEm; rodando = false; mostraPausa(); }
        poePainel(faseDe(tempo));
      }
      desenhaInstante();
      requestAnimationFrame(quadro);
    }
    function desenhaInstante() {
      const fim = entre(tempo, em(FIM, 0.5), TOTAL);
      desvio.az += (ponteiro[0] * 5 + fim * 7 * Math.sin(seg * 0.22) - desvio.az) * 0.06; desvio.el += (ponteiro[1] * 2 - desvio.el) * 0.06;
      noite.style.opacity = cena.estado(tempo, seg, desvio).toFixed(3); cena.desenha();
      enche.forEach((e, i) => { e.style.transform = 'scaleX(' + lim((tempo - INI[i]) / INTRO_FASES[i].dur).toFixed(3) + ')'; });
      if (!raiz.classList.contains('ao-alto')) for (const x of botoes) {
        const [a, b] = cena.projeta(x.ponto), c = x.x + 28;
        x.l.setAttribute('d', `M${x.x} ${x.y.toFixed(1)}H${c}L${a.toFixed(1)} ${b.toFixed(1)}`); x.c.setAttribute('cx', a.toFixed(1)); x.c.setAttribute('cy', b.toFixed(1));
      }
    }
    const mexe = (e) => { if (e.pointerType === 'mouse') ponteiro = [e.clientX / window.innerWidth * 2 - 1, e.clientY / window.innerHeight * 2 - 1]; };
    const tecla = (e) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); window._introSair(); return; }
      if (e.key !== 'Tab') return;
      const b = [...raiz.querySelectorAll('button')].filter(x => x.offsetParent !== null), i = b.indexOf(document.activeElement);
      if (i < 0 || (e.shiftKey ? i === 0 : i === b.length - 1)) { e.preventDefault(); b[e.shiftKey ? b.length - 1 : 0].focus(); }
    };
    canvas.addEventListener('webglcontextlost', () => { if (vivo) window._introSair(); });
    window.addEventListener('pointermove', mexe); window.addEventListener('resize', mede); document.addEventListener('keydown', tecla, true);
    window.addEventListener('hx-intro-fim', () => {
      window.removeEventListener('pointermove', mexe); window.removeEventListener('resize', mede); document.removeEventListener('keydown', tecla, true);
      // espera pelo fim do esbatimento do ecrã (ver _introSair)
      setTimeout(() => { vivo = false; cena.fecha(); [canvas, noite, linhas, painel, barra, pausa].forEach(x => x.remove()); raiz.classList.remove('pronta', 'no-fim'); window.hxIntro.agora = null; }, 420);
    }, { once: true });

    saltar.textContent = t('introSaltar'); raiz.setAttribute('aria-label', t('introAria')); mostraPausa();
    mede(); poePainel(0); cena.estado(0, 0, desvio); cena.desenha();
    raiz.classList.add('pronta'); raiz.tabIndex = -1; raiz.focus({ preventScroll: true });
    requestAnimationFrame((x) => { antes = x; quadro(x); });
    // para os testes e para afinar: mostrar um instante exato, parado
    window.hxIntro.agora = { ver(s) { rodando = false; salto = null; tempo = lim(s, 0, TOTAL); mostraPausa(); poePainel(faseDe(tempo)); desenhaInstante(); }, total: TOTAL, ini: INI };
    return true;
  }
  window.hxIntro = { abrir, agora: null };
})();
