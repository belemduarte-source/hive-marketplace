/* ══ INTRO 3D — a casa a ser construída, da planta às chaves ══════════════════
   Aparece sempre que se abre a página inicial (decide-se no <head> do
   index.html) e a quem a pede no menu (openIntro, no app.vNNN.js). Precisa do
   three-intro.v2.js, que se gera com hive/scripts/gerar-three.js.

   Não há modelos nem imagens: a casa são peças (caixas, almofadas, cilindros e
   copas de árvore) com hora de entrada, e o que se vê é sempre função do tempo
   `t`. Por isso andar para trás, saltar de fase ou parar é só mudar o `t`. Cada
   peça nasce em linhas brancas sobre azul, como na planta, e depois ganha o
   material.

   Antes da casa vem o globo: aproxima-se, passa pelas nuvens e chega ao sítio de
   quem está a ver (ver GLOBO). As imagens fazem-se com hive/scripts/gerar-globo.js.

   As pessoas (trabalhadores, família e cão) também são calculadas: cada uma tem
   um guião de passos [hora, sítio, para onde olha, o que faz] e o corpo dobra-se
   a partir de onde estão as mãos e os pés. Ver GENTE e GUIÃO.

   Medidas em metros: x para a direita, z para a frente, y para cima; o chão do
   jardim é y=0. Este ficheiro tem cache de 1 ano: ao mudá-lo, mudar o número no
   nome e nas referências (index.html). */

// Velocidade da obra: 1,5 = cada segundo no ecrã é segundo e meio das durações em baixo
// (pedido do dono, 2027-01-01). A família, a água e o fumo têm relógio próprio (`seg`), ao ritmo normal.
const INTRO_RITMO = 1.5;
// Fases: duração em segundos (a dividir por INTRO_RITMO) e, por profissional, [x, y, z, q]: o ponto da casa para onde
// aponta o traço e a fração da fase em que chega a vez dele. Enquanto é a vez dele, as
// peças que ele fez (ver `zona`) acendem-se. As chaves são as atividades de
// SECTOR_HIERARCHY (testes/copias.test.js confirma).
const INTRO_FASES = [
  { nome: 'introProjeto', dur: 2.4, prof: { topografia: [-5, 0, 9, 0], arquitetura_projetos: [-7, 0, 0.9, 0.3], engenharia_civil: [-1.5, 3.35, 2.5, 0.64] } },
  { nome: 'introFundacoes', dur: 2.4, prof: { escavacao: [-5.5, -0.6, 5.8, 0], betao_cimento: [-4.4, 0.12, -0.6, 0.55] } },
  { nome: 'introEstrutura', dur: 4, prof: { cofragem: [-1.5, 3.3, 1.5, 0], pedreiros: [-7.1, 1.3, -0.9, 0.34], alvenaria: [-1.45, 4.7, -2.7, 0.66] } },
  { nome: 'introCobertura', dur: 2.6, prof: { isolamento: [-4.6, 3.5, -1.6, 0], impermeabilizacao: [2.6, 6.7, 0.4, 0.3], telhados_coberturas: [-1.95, 7.9, -3.12, 0.64] } },
  { nome: 'introInstalacoes', dur: 4.4, prof: { eletricistas: [6.42, 1.5, 2.6, 0], picheleiros: [0.4, 3.4, -5.2, 0.27], climatizacao_avac: [9.6, 4.5, 1.32, 0.5], energias_renovaveis: [2.7, 7.1, -1.2, 0.77] } },
  { nome: 'introJanelas', dur: 3.4, prof: { caixilharia: [-3.6, 2.72, 1.05, 0], vidraceiros: [-3, 1.5, 1.02, 0.27], portoes_vedacoes: [9.3, 1.3, 2.4, 0.54], serralharia: [-4.4, 4.68, 1.05, 0.79] } },
  { nome: 'introAcabamentos', dur: 3.8, prof: { pintores: [0.6, 6.75, 2.52, 0], pavimentos: [-2.5, 0.17, -0.2, 0.24], carpinteiros: [5.6, 6, 2.45, 0.48], moveis_medida: [-3.4, 1.05, -3.1, 0.74] } },
  { nome: 'introExterior', dur: 3.6, prof: { vedacoes_muros: [-7.5, 1.5, -8.74, 0], piscinas: [-5.5, 0, 6.4, 0.24], calcetamento: [8.8, 0.05, 6, 0.49], paisagismo_jardins: [-10.9, 0.4, 6.4, 0.74] } },
  { nome: 'introFim', dur: 2.6, prof: { chave_na_mao_moradia: [-7, 0.6, 1.1, 0] } },
];
// Cada atividade tem um número: é assim que a placa gráfica sabe que peças acender
const INTRO_ZONA = Object.fromEntries(INTRO_FASES.flatMap((f) => Object.keys(f.prof)).map((k, i) => [k, i + 1]));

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
    branco: 0xf4f2ee, inox: 0xb9bec4, preto: 0x1b1e23, nogueira: 0x6b4429, azul: 0x3d5a80, barro: 0xb4593a, mostarda: 0xd6a23e, salva: 0x8a9a78, luz: 0xffe2b0, calcada: 0x9a958c,
  };
  const TEX = { liso: 0, madeira: 1, betao: 2, pedra: 3, relva: 4, agua: 5, terra: 6, solar: 7, calcada: 17, folha: 18, chama: 19, carga: 20, barro: 21, godo: 22, folhinha: 23, erva: 24, campo: 25, colete: 8, pintura: 9, vidroEscuro: 10, tijolo: 11, tecido: 12, fogo: 13, ecra: 14, cara: 15, lacado: 16 };
  const G = -0.06;   // chão do terreno antes da relva
  const H_LAJE = [0.09, 0.19, 0.29, 0.54].map(q => em(E, q));   // hora a que a grua pousa cada laje
  const ABRE = em(X, 0.8), CHEGA = em(X, 0.9);                   // o portão da garagem abre e o carro chega
  const LIGA = CHEGA + 2.1;                                      // o elétrico já estacionou: liga-se à wallbox
  const T_PORTA = em(A, 0.5), vidroT = (i) => em(J, 0.32 + 0.12 * i);   // a porta e os vidros da sala entram quando quem os traz lá chega

  // ── PEÇAS ────────────────────────────────────────────────────────────────────
  // Cada peça: limites (x0,x1,y0,y1,z0,z1), cor, hora `t`, duração `d` e modo de
  // entrada. Opções: tex, brilho (luz interior ao anoitecer), sai (hora a que
  // desaparece), rx (entra na vista de raio X das instalações), rot, grupo (anda
  // agarrada a uma máquina ou a uma pessoa), ar (atividade que a fez).
  function pecas(leve) {
    const ramos = [], ervas = [], opacas = [], macios = [], cils = [], vidros = [], folhas = [], arame = [], tubos = [], tracos = [], carros = [], fumos = [];
    const cx = (lista) => (x0, x1, y0, y1, z0, z1, cor, t, d, modo, o) => {
      lista.push(Object.assign({ c: [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2], s: [x1 - x0, y1 - y0, z1 - z0], cor, t, d, modo, n: lista.length }, o));
    };
    const casa = cx(opacas), mac = cx(macios), cil = cx(cils), vidro = cx(vidros), fio = cx(arame), tubo = cx(tubos);
    // cilindro deitado (eixo 'x' ou 'z') e de pé: centro, raio e comprimento
    const roda = (eixo, x, y, z, r, l, ...resto) => { const o = resto[4] || {}; cils.push(Object.assign({ c: [x, y, z], s: [r * 2, l, r * 2], cor: resto[0], t: resto[1], d: resto[2], modo: resto[3], n: cils.length, rot: eixo === 'x' ? [0, 0, Math.PI / 2] : eixo === 'z' ? [Math.PI / 2, 0, 0] : undefined }, o)); };

    // zona('pintores') diz que tudo o que se pôs desde a última chamada é obra dos pintores
    const LISTAS = [opacas, macios, cils, vidros, folhas, arame, tubos, ramos], marcas = LISTAS.map(() => 0);
    const zona = (k) => LISTAS.forEach((l, i) => { if (k) for (let n = marcas[i]; n < l.length; n++) l[n].ar = l[n].ar || k; marcas[i] = l.length; });

    // ── Planta: traços no chão, desenhados por ordem ──
    const traco = (x0, z0, x1, z1, t0, t1, esp = 0.05) => tracos.push([x0, z0, x1, z1, t0, t1, esp, INTRO_ZONA[deQuem]]);
    let deQuem = 'arquitetura_projetos';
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
    deQuem = 'topografia'; quadro(-13, 13, -9, 9, p(0), p(0.26), 0.07); deQuem = 'arquitetura_projetos';                                                                   // terreno
    quadro(-9.5, -1.5, 4.2, 7.4, p(0.2), p(0.42), 0.07); quadro(-9.2, -1.8, 4.5, 7.1, p(0.24), p(0.45), 0.04);        // piscina
    quadro(6, 11.4, -4.5, 2.5, p(0.1), p(0.36), 0.08); quadro(6.3, 11.1, -4.2, 2.2, p(0.14), p(0.38), 0.04);                // garagem
    quadro(8.45, 10.25, -3.2, 1.1, p(0.34), p(0.48), 0.03); quadro(6.62, 8.38, 3.1, 7.4, p(0.38), p(0.5), 0.03); quadro(-2.35, -1.4, -3.45, -2.85, p(0.34), p(0.46), 0.05); quadro(6.6, 11.1, 2.6, 9, p(0.36), p(0.5), 0.03);                   // carros, recuperador e acesso
    quadro(-12.6, -8.4, -3.5, 3.4, p(0.3), p(0.46), 0.04); quadro(-12.3, -9.3, -3.4, -2.6, p(0.36), p(0.48), 0.05); quadro(-11.8, -9.4, 0.7, 1.8, p(0.4), p(0.5), 0.03);   // churrasco
    traco(-0.4, 0.85, -0.4, -5.85, p(0.2), p(0.32), 0.07); traco(-0.2, 0.85, -0.2, -5.85, p(0.2), p(0.32), 0.07);
    traco(-0.2, -2.9, 5.85, -2.9, p(0.26), p(0.38), 0.07); traco(-0.2, -3.05, 5.85, -3.05, p(0.26), p(0.38), 0.07);
    for (const z of [0.93, 1.07]) traco(-6.6, z, -0.6, z, p(0.3), p(0.42), 0.03);
    traco(1.5, 1, 1.5, -0.3, p(0.34), p(0.4), 0.05); arco(1.5, 1, 1.3, -Math.PI / 2, 0, p(0.36), p(0.46), 0.03);        // porta
    for (let i = 0; i < 10; i++) traco(0.1 + i * 0.3, -5.75, 0.1 + i * 0.3, -4.5, p(0.34 + i * 0.008), p(0.4 + i * 0.008), 0.03);   // escada
    quadro(-5.4, -2.6, -3.9, -3.05, p(0.36), p(0.46), 0.03); quadro(-1.5, -0.5, -2.3, 0.3, p(0.38), p(0.48), 0.03); quadro(-6.6, -1.2, -5.7, -5, p(0.36), p(0.48), 0.03);
    for (let i = 0; i < 13; i++) traco(-8, 1.35 + i * 0.2, 0.5, 1.35 + i * 0.2, p(0.36 + i * 0.006), p(0.44 + i * 0.006), 0.02);   // deck
    for (let i = 0; i < 8; i++) quadro(1.4, 2.9, 1.9 + i * 0.88, 2.5 + i * 0.88, p(0.4 + i * 0.012), p(0.46 + i * 0.012), 0.03);   // caminho
    for (const [x, z, r] of [[-10.9, -5.6, 1.5], [9.4, -6.9, 0.8], [11.2, -6.9, 0.8]]) {
      arco(x, z, r, 0, Math.PI * 2, p(0.38), p(0.52), 0.04, 28);
      for (let i = 0; i < 6; i++) traco(x, z, x + r * Math.cos(i * 1.05), z + r * Math.sin(i * 1.05), p(0.44), p(0.54), 0.02);
    }
    // cotas
    deQuem = 'topografia'; traco(-7, -7.4, 11.4, -7.4, p(0.3), p(0.44), 0.03); traco(-8.3, -6, -8.3, 1, p(0.32), p(0.46), 0.03);
    for (const x of [-7, 11.4]) traco(x - 0.2, -7.2, x + 0.2, -7.6, p(0.42), p(0.45), 0.05);
    for (const z of [-6, 1]) traco(-8.5, z + 0.2, -8.1, z - 0.2, p(0.42), p(0.45), 0.05);

    // ── Volumes em linhas: o projeto sobe da planta, antes da obra ──
    const sobe = p(0.58);
    for (const [v, atraso] of [
      [[-7, 6, 0, 3.35, -6, 1], 0], [[-1.5, 7.5, 3.35, 6.95, -5.5, 2.5], 0.2], [[6, 11.4, 0, 3.35, -4.5, 2.5], 0.1], [[6.7, 10.9, 0.1, 2.55, 2.3, 2.5], 0.35], [[-2.33, -1.57, 0, 8, -3.5, -2.74], 0.3],
      [[-6.6, -0.6, 0.15, 2.75, 0.9, 1.1], 0.2], [[1.5, 2.8, 0.15, 2.75, 0.9, 1.1], 0.25], [[3.4, 5.6, 0.15, 2.75, 0.9, 1.1], 0.3],
      [[-1.1, 3.6, 3.35, 6, 1.4, 1.6], 0.45], [[4, 7.1, 3.45, 6.2, 2.3, 2.45], 0.5],
    ]) fio(...v, 0xffffff, sobe + atraso, 0.75, 'sobe');
    zona('engenharia_civil');

    // ── Terreno: já lá está desde o princípio, debaixo da erva do campo (ver TERRENO); abre-se para a casa e para a piscina ──
    const terra = { tex: TEX.terra, fd: 0 }, t0 = em(F, 0.02) - 0.6;
    for (const [x0, x1, z0, z1] of [[-13, 13, -9, -6.3], [-13, -7.3, -6.3, 1.3], [6.5, 13, -6.3, 1.3], [-13, 13, 1.3, 4.1], [-13, -9.6, 4.1, 7.5], [-1.4, 13, 4.1, 7.5], [-13, 13, 7.5, 9]]) {
      casa(x0, x1, -1.2, -0.06, z0, z1, COR.terra, t0, 0.55, 'sobe', terra);
    }
    zona();
    const cava = (q0, q1) => (t) => 1 - 0.8 * entre(t, em(F, q0), em(F, q1));
    casa(-7.3, 6.5, -1.2, -0.06, -6.3, 1.3, COR.terra, t0, 0.55, 'sobe', { ...terra, altura: cava(0.28, 0.6) });
    casa(-9.6, -1.4, -1.2, -0.06, 4.1, 7.5, COR.terra, t0, 0.55, 'sobe', { ...terra, altura: cava(0.34, 0.68) }); zona('escavacao');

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

    for (let i = 0; i < 4; i++) casa(6.02 + i * 1.36, 6.02 + (i + 1) * 1.36, -0.5, 0.08, -4.55, 2.55, COR.betao, em(F, 0.8 + i * 0.03), 0.3, 'x+', bet);   // laje da garagem
    zona('betao_cimento');

    // ── Estrutura: pilares, lajes trazidas pela grua, paredes de tijolo ──
    const estr = { tex: TEX.betao, rx: 1 };
    pilares0.forEach(([x, z], i) => casa(x - 0.13, x + 0.13, 0.12, 3.05, z - 0.13, z + 0.13, COR.betao, em(E, 0.0 + i * 0.006), 0.35, 'sobe', estr));
    for (const x of [8.6, 11.25]) for (const z of [-4.35, 2.35]) if (x > 9 || z < 0) casa(x - 0.13, x + 0.13, 0.08, 3.05, z - 0.13, z + 0.13, COR.betao, em(E, 0.06), 0.35, 'sobe', estr);
    casa(-7.15, -1.5, 3.05, 3.35, -6.15, 1.15, COR.betao, H_LAJE[0], 0.45, 'cai', { ...estr, alto: 3.1 });
    casa(-1.5, 7.5, 3.05, 3.35, -6.15, 2.5, COR.betao, H_LAJE[1], 0.45, 'cai', { ...estr, alto: 3.1 });
    casa(7.5, 11.4, 3.05, 3.35, -4.5, 2.5, COR.betao, H_LAJE[2], 0.45, 'cai', { ...estr, alto: 3.1 });
    pilares1.forEach(([x, z], i) => casa(x - 0.13, x + 0.13, 3.35, 6.25, z - 0.13, z + 0.13, COR.betao, em(E, 0.4 + i * 0.006), 0.35, 'sobe', estr));
    casa(-1.5, 7.5, 6.25, 6.55, -5.5, 2.5, COR.betao, H_LAJE[3], 0.45, 'cai', { ...estr, alto: 3.1 });
    for (const x of [-1.5, 7.22]) casa(x, x + 0.28, 3.35, 6.25, 1.65, 2.5, COR.betao, em(E, 0.55), 0.4, 'sobe', estr);
    casa(5.85, 6.15, 0, 3.05, 1.15, 2.5, COR.betao, em(E, 0.1), 0.4, 'sobe', estr);
    zona('cofragem');
    // escada interior
    for (let i = 0; i < 11; i++) casa(0.1 + i * 0.3, 0.44 + i * 0.3, 0.12, 0.4 + i * 0.28, -5.7, -4.6, COR.betao, em(E, 0.3 + i * 0.01), 0.3, 'sobe', estr);
    zona('cofragem');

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
              em(E, q) + 1.15 * (y - y0) / (y1 - y0) + 0.2 * (i - a0) / (a1 - a0) + 0.05 * acaso(opacas.length), 0.22, 'cai',
              { alto: 0.7, fd: 0.25, tex: TEX.barro, tom: 0.82 + 0.36 * acaso(opacas.length + 9), sai: em(A, 0.7), saiD: 0.01, rx: 1, ar: y0 < 3 ? 'pedreiros' : 'alvenaria' });
          }
        }
        poe(a, b, ya, yb, 0.15, pedra ? COR.pedra : COR.reboco, em(A, pedra ? 0.0 : 0.03) + 0.75 * (a - a0) / (a1 - a0), 0.35 + 0.1 * (b - a), eixo + '+', { tex: pedra ? TEX.pedra : TEX.liso, fd: 0.3, ar: pedra ? '' : 'pintores' });
      }
    };
    const SALA = [-6.6, -0.6, 0.12, 2.75], PORTA = [1.5, 2.8, 0.12, 2.75], COZ = [3.4, 5.6, 0.12, 2.75];
    const QUARTO = [-1.1, 3.6, 3.35, 6], SUITE = [4, 7.05, 3.35, 6];
    parede('x', 1, -7.15, 6.15, 0.12, 3.05, [SALA, PORTA, COZ], 0.3, true);
    parede('x', -6, -7.15, 6.15, 0.12, 3.05, [[-5, -3.4, 1.9, 2.7], [3, 4.6, 1.2, 2.7]], 0.3);
    parede('z', -7, -5.85, 0.85, 0.12, 3.05, [[-0.9, 0.1, 0.12, 2.75]], 0.32, true);
    parede('z', 6, -5.85, 0.85, 0.12, 3.05, [], 0.34);
    // garagem: a frente fiada a fiada; as outras duas paredes só se veem por dentro
    parede('x', 2.35, 6.15, 11.4, 0.08, 3.05, [[6.7, 10.9, 0.08, 2.55]], 0.36, true);
    for (const v of [[11.1, 11.4, 0.08, 3.05, -4.5, 2.2], [6.15, 11.1, 0.08, 3.05, -4.5, -4.2]]) {
      casa(...v, COR.tijolo, em(E, 0.36), 1.2, 'sobe', { tex: TEX.tijolo, rx: 1, sai: em(A, 0.7), saiD: 0.01, ar: 'pedreiros' });
      casa(v[0] - 0.02, v[1] + 0.02, v[2], v[3], v[4] - 0.02, v[5] + 0.02, COR.reboco, em(A, 0.05), 0.5, 'sobe', { fd: 0.3, brilho: 0.25 });
    }
    parede('x', 1.5, -1.2, 7.2, 3.35, 6.25, [QUARTO, SUITE], 0.62);
    parede('x', -5.35, -1.5, 7.5, 3.35, 6.25, [[0.6, 2.2, 4.6, 5.8]], 0.6);
    parede('z', -1.35, -5.2, 1.65, 3.35, 6.25, [[-2.6, 0.6, 3.35, 6]], 0.6);
    parede('z', 7.35, -5.2, 1.65, 3.35, 6.25, [[-3, -2.2, 3.9, 6]], 0.62);

    zona();

    // ── Cobertura: isolamento, tela, godo, platibandas, chaminé ──
    const telhado = (x0, x1, z0, z1, y, q) => {
      const nx = Math.round((x1 - x0) / 1.4), nz = Math.round((z1 - z0) / 1.4), lx = (x1 - x0) / nx, lz = (z1 - z0) / nz;
      for (let i = 0; i < nx; i++) for (let k = 0; k < nz; k++) casa(x0 + i * lx + 0.02, x0 + (i + 1) * lx - 0.02, y, y + 0.1, z0 + k * lz + 0.02, z0 + (k + 1) * lz - 0.02, COR.isolante, em(C, q + 0.012 * (i + k)), 0.25, 'cai', { alto: 1, fd: 0.25, rx: 1, ar: 'isolamento' });
      for (let k = 0; k < nz; k++) casa(x0, x1, y + 0.1, y + 0.13, z0 + k * lz, z0 + (k + 1) * lz + 0.01, COR.tela, em(C, q + 0.3 + 0.03 * k), 0.35, k % 2 ? 'x-' : 'x+', { fd: 0.2, rx: 1, ar: 'impermeabilizacao' });
      casa(x0, x1, y + 0.13, y + 0.18, z0, z1, COR.godo, em(C, q + 0.68), 0.3, 'z+', { tex: TEX.godo, fd: 0.3, rx: 1, ar: 'telhados_coberturas' });
    };
    telhado(-6.95, -1.55, -5.95, 0.95, 3.35, 0.0);
    telhado(-1.3, 7.3, -5.3, 2.3, 6.55, 0.08); telhado(7.55, 11.2, -4.3, 2.3, 3.35, 0.04);
    const plat = (x0, x1, y0, y1, z0, z1, q, modo) => {
      casa(x0, x1, y0, y1, z0, z1, COR.betao, em(C, q), 0.3, 'sobe', { ...estr, sai: em(A, 0.7), saiD: 0.01, ar: 'telhados_coberturas' });
      casa(x0 - 0.03, x1 + 0.03, y0 - 0.32, y1 + 0.03, z0 - 0.03, z1 + 0.03, COR.reboco, em(A, 0.1), 0.5, modo, { fd: 0.3 });
    };
    plat(-1.5, 7.5, 6.55, 6.95, 2.3, 2.5, 0.4, 'x+'); plat(-1.5, 7.5, 6.55, 6.95, -5.5, -5.3, 0.4, 'x+');
    plat(-1.5, -1.3, 6.55, 6.95, -5.27, 2.27, 0.45, 'z+'); plat(7.3, 7.5, 6.55, 6.95, -5.27, 2.27, 0.45, 'z+');
    plat(-7.15, -1.55, 3.35, 3.62, 0.95, 1.15, 0.3, 'x+'); plat(-7.15, -6.95, 3.35, 3.62, -6.12, 0.92, 0.3, 'z+'); plat(-7.15, -1.55, 3.35, 3.62, -6.15, -5.95, 0.3, 'x+');
    plat(7.56, 11.4, 3.35, 3.62, 2.3, 2.5, 0.34, 'x+'); plat(11.2, 11.4, 3.35, 3.62, -4.27, 2.27, 0.34, 'z+'); plat(7.56, 11.4, 3.35, 3.62, -4.5, -4.3, 0.34, 'x+');
    casa(-1.53, 7.53, 3.03, 3.38, 2.44, 2.53, COR.reboco, em(A, 0.12), 0.5, 'x+', { fd: 0.3 });
    casa(-1.53, -1.47, 3.03, 3.38, 1.16, 2.5, COR.reboco, em(A, 0.12), 0.4, 'z+', { fd: 0.3 });
    for (const x of [-1.53, 7.19]) casa(x, x + 0.34, 3.35, 6.25, 1.62, 2.53, COR.reboco, em(A, 0.1), 0.45, 'sobe', { fd: 0.3 });
    casa(5.8, 6.2, 0, 3.04, 1.14, 2.55, COR.pedra, em(A, 0.05), 0.45, 'sobe', { tex: TEX.pedra, fd: 0.3 });
    zona('pintores');
    // chaminé do recuperador: sobe ao lado do piso 1 e passa acima do telhado mais alto
    const CHX = -1.95, CHZ = -3.12;
    casa(CHX - 0.36, CHX + 0.36, 3.35, 7.9, CHZ - 0.36, CHZ + 0.36, COR.tijolo, em(C, 0.56), 0.7, 'sobe', { tex: TEX.tijolo, rx: 1, sai: em(A, 0.7), saiD: 0.01 });
    casa(CHX - 0.46, CHX + 0.46, 7.9, 8, CHZ - 0.46, CHZ + 0.46, COR.lajeta, em(C, 0.8), 0.3, 'cai', { alto: 0.8, fd: 0.3, rx: 1 });
    for (const a of [-0.3, 0.3]) for (const b of [-0.3, 0.3]) casa(CHX + a - 0.05, CHX + a + 0.05, 8, 8.26, CHZ + b - 0.05, CHZ + b + 0.05, COR.ferro, em(C, 0.84), 0.25, 'sobe', { fd: 0.3, rx: 1 });
    casa(CHX - 0.48, CHX + 0.48, 8.26, 8.33, CHZ - 0.48, CHZ + 0.48, COR.ferro, em(C, 0.88), 0.3, 'cai', { alto: 0.8, fd: 0.3, rx: 1 });
    roda('y', CHX, 8.07, CHZ, 0.17, 0.2, COR.inox, em(C, 0.82), 0.3, 'surge', { tex: TEX.lacado });
    zona('telhados_coberturas');
    casa(CHX - 0.4, CHX + 0.4, 3.35, 7.9, CHZ - 0.4, CHZ + 0.4, COR.pedra, em(A, 0.05), 0.5, 'sobe', { tex: TEX.pedra, fd: 0.3 });
    zona();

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
    const LUZ = 0xffc14d, AGUA = 0x58b4ff, AR = 0xff8f6b, i0 = em(I, 0.01), i1 = em(I, 0.27), i2 = em(I, 0.5), i3 = em(I, 0.76);
    for (const [pts, q] of [
      [[[12.6, 0.3, -4.2], [5.7, 0.3, -4.2], [5.7, 2.9, -4.2], [-3.4, 2.9, -4.2], [-3.4, 2.9, -2.4]], 0], [[[5.7, 2.9, -4.2], [5.7, 2.9, 0.4], [4.5, 2.9, 0.4], [4.5, 1.3, 0.4]], 0.2],
      [[[-3.4, 2.9, -4.2], [-6.4, 2.9, -4.2], [-6.4, 2.9, 0.5], [-6.4, 1.2, 0.5]], 0.3], [[[5.7, 2.9, -4.2], [5.7, 6.1, -4.2], [1.2, 6.1, -4.2], [1.2, 6.1, -0.8]], 0.25],
      [[[5.7, 6.1, -4.2], [5.7, 6.1, 0.2], [5.7, 4.5, 0.2]], 0.4], [[[5.7, 2.9, -1], [6.42, 2.9, -1], [6.42, 2.9, 2.46], [6.42, 1.7, 2.46]], 0.3], [[[-6.4, 2.9, 0.5], [-6.4, 0.1, 0.5], [-10.6, 0.1, 0.5], [-10.6, 2.4, 0.5]], 0.5],
    ]) rede(LUZ, i0 + q, 0.55, pts);
    zona('eletricistas');
    for (const [pts, q] of [
      [[[12.6, 0.1, -5.2], [0.4, 0.1, -5.2], [0.4, 1.2, -5.2]], 0], [[[10.75, 0.1, -5.2], [10.75, 0.1, -3.72], [10.75, 1.1, -3.72]], 0.1], [[[0.4, 0.1, -5.2], [-1, 0.1, -5.2], [-1, 0.1, -4.9], [-5.6, 0.1, -4.9], [-5.6, 1, -4.9]], 0.15],
      [[[0.4, 1.2, -5.2], [0.4, 4.6, -5.2], [3.6, 4.6, -5.2]], 0.2], [[[-5.6, 0.1, -4.9], [-9, 0.1, -4.9], [-9, 0.1, 5.6], [-8.6, 0.1, 5.6]], 0.25], [[[-9, 0.1, -3], [-9.7, 0.1, -3], [-9.7, 1.1, -3]], 0.35],
    ]) rede(AGUA, i1 + q, 0.5, pts);
    zona('picheleiros');
    // aquecimento: da bomba de calor ao depósito e ao chão radiante da sala; e o tubo do recuperador
    const chao = []; for (let k = 0; k < 7; k++) { const z = 0.5 - k * 0.5; chao.push([k % 2 ? -6.5 : -1, 0.14, z], [k % 2 ? -1 : -6.5, 0.14, z]); }
    rede(AR, i2, 0.9, [[9.2, 3.7, 1], [9.2, 2.8, 1], [9.2, 2.8, 0.5], [-1, 2.8, 0.5], ...chao], 0.035);
    rede(AR, i2 + 0.1, 0.5, [[9.5, 3.7, 1], [9.5, 2.7, 1], [10.75, 2.7, 1], [10.75, 2.7, -3.72], [10.75, 1.95, -3.72]], 0.045);
    rede(AR, i2 + 0.2, 0.7, [[CHX, 0.9, CHZ], [CHX, 8.1, CHZ]], 0.1);
    zona('climatizacao_avac');
    // wallbox: caixa, aro de luz, tubo na parede e a ficha pousada no suporte
    const wb = { alto: 0.7, fd: 0.25 };
    mac(6.2, 6.64, 1.08, 1.72, 2.48, 2.66, 0xf4f6f8, i0 + 0.15, 0.3, 'cai', { ...wb, tex: TEX.lacado }); mac(6.26, 6.58, 1.16, 1.64, 2.65, 2.675, 0x1a2029, i0 + 0.2, 0.3, 'cai', { ...wb, tex: TEX.vidroEscuro });
    zona('eletricistas');
    roda('z', 6.42, 1.46, 2.68, 0.1, 0.02, 0x2fe08a, i0 + 0.5, 0.25, 'surge', { tex: TEX.carga }); casa(6.3, 6.54, 1.22, 1.26, 2.675, 2.69, 0x2fe08a, i0 + 0.5, 0.25, 'surge', { tex: TEX.carga }); zona();
    // bomba de calor no telhado da garagem: duas ventoinhas que rodam, grelhas e pés
    const bc = (...a) => { const o = a[9] || {}; casa(...a.slice(0, 9), { fd: 0.25, ...o }); }, hb = i2 + 0.05;
    casa(8.8, 10.3, 3.53, 3.63, 0.65, 1.55, COR.lajeta, hb - 0.1, 0.3, 'cai', { alto: 0.8, fd: 0.25, tex: TEX.betao }); for (const x of [8.95, 10.05]) bc(x, x + 0.1, 3.63, 3.73, 0.75, 1.4, COR.ferro, hb, 0.3, 'cai', { alto: 1.2 });
    casa(8.85, 10.25, 3.72, 5.1, 0.8, 1.31, 0xeceef0, hb, 0.35, 'cai', { alto: 1.4, fd: 0.25, tex: TEX.lacado }); casa(8.82, 10.28, 5.1, 5.15, 0.77, 1.34, 0xd3d7dc, hb, 0.35, 'cai', { alto: 1.4, fd: 0.25, tex: TEX.lacado }); bc(9.72, 9.735, 3.8, 5.04, 1.31, 1.325, COR.aco, hb + 0.1, 0.3, 'surge'); bc(9.86, 10.14, 4.7, 4.84, 1.31, 1.33, COR.escuro, hb + 0.1, 0.3, 'surge');
    for (let k = 0; k < 2; k++) {
      const y = 4.1 + k * 0.63; roda('z', 9.28, y, 1.315, 0.29, 0.02, 0x20262f, hb + 0.1, 0.3, 'surge'); roda('z', 9.28, y, 1.35, 0.06, 0.03, COR.inox, hb + 0.15, 0.3, 'surge');
      for (let n = 0; n < 5; n++) { const a = n * Math.PI * 0.4; opacas.push({ c: [-0.15 * Math.sin(a), 0.15 * Math.cos(a), 0], s: [0.13, 0.22, 0.01], cor: 0x9aa4b0, t: hb + 0.15, d: 0.3, modo: 'surge', grupo: 'helice' + k, n: opacas.length, rot: [0, 0, a + 0.25] }); }
      for (const r of [-0.2, -0.1, 0, 0.1, 0.2]) bc(9.28 - Math.sqrt(0.0841 - r * r), 9.28 + Math.sqrt(0.0841 - r * r), y + r - 0.006, y + r + 0.006, 1.36, 1.37, 0xd5d9de, hb + 0.2, 0.3, 'surge');
    }
    for (const z of [0.95, 1.15]) bc(10.25, 10.42, 3.9 + z * 0.2, 3.98 + z * 0.2, z - 0.04, z + 0.04, COR.escuro, hb + 0.2, 0.3, 'x+'); bc(10.38, 10.46, 3.53, 4.22, 0.9, 1.2, COR.escuro, hb + 0.25, 0.3, 'sobe');
    // depósito de água quente, na garagem
    roda('y', 10.75, 1.06, -3.72, 0.29, 1.85, COR.branco, hb + 0.2, 0.35, 'cai', { alto: 1, tex: TEX.lacado, brilho: 0.25 }); roda('y', 10.75, 1.5, -3.72, 0.3, 0.05, AR, hb + 0.3, 0.3, 'surge', { brilho: 0.4 }); for (const x of [10.65, 10.85]) roda('y', x, 2.5, -3.72, 0.03, 1, 0xc57b45, hb + 0.3, 0.3, 'surge', { tex: TEX.lacado });
    zona('climatizacao_avac');
    for (let i = 0; i < 10; i++) {
      const x = 0.2 + (i % 5) * 1.25, z = i < 5 ? -1.2 : -3.6;
      casa(x - 0.56, x + 0.56, 6.98, 7.03, z - 0.85, z + 0.85, COR.solar, i3 + i * 0.05, 0.35, 'cai', { alto: 1.4, tex: TEX.solar, rot: [0.24, 0, 0] });
      casa(x - 0.5, x + 0.5, 6.73, 7.1, z - 0.72, z - 0.68, COR.aco, i3 - 0.15 + i * 0.05, 0.25, 'sobe');
    }
    zona('energias_renovaveis');

    // ── Janelas e metal: caixilhos, vidro, guardas ──
    const janela = (eixo, c, [a0, a1, y0, y1], folhasN, q, hora) => {
      const poe = (f, a, b, ya, yb, e, ...r) => (eixo === 'x' ? f(a, b, ya, yb, c - e, c + e, ...r) : f(c - e, c + e, ya, yb, a, b, ...r));
      const t = em(J, q), fe = { alto: 1.2, fd: 0.3 };
      const fe2 = { ...fe, ar: 'caixilharia' }; poe(casa, a0, a1, y1 - 0.07, y1, 0.07, COR.ferro, t, 0.3, 'cai', fe2); poe(casa, a0, a1, y0, y0 + 0.06, 0.07, COR.ferro, t, 0.3, eixo + '+', fe2);
      for (let i = 0; i <= folhasN; i++) {
        const u = a0 + (a1 - a0 - 0.07) * i / folhasN;
        poe(casa, u, u + 0.07, y0 + 0.06, y1 - 0.07, 0.06, COR.ferro, t + 0.03 * i, 0.3, 'cai', fe2);
        if (i < folhasN) poe(vidro, u + 0.07, u + (a1 - a0 - 0.07) / folhasN, y0 + 0.06, y1 - 0.07, 0.015, COR.vidro, hora ? hora(i) : t + 0.5 + 0.1 * i, hora ? 0.01 : 0.4, hora ? 'surge' : 'sobe', { ar: 'vidraceiros', ...(hora ? { fd: 0, ...(i === 0 ? { sai: ABRE, saiD: 0.01 } : {}) } : { fd: 0.35 }) });
      }
    };
    janela('x', 1, SALA, 4, 0, vidroT); janela('x', 1, COZ, 2, 0.1); janela('x', 1.5, QUARTO, 3, 0.16); janela('x', 1.5, SUITE, 2, 0.2);
    janela('z', -7, [-0.9, 0.1, 0.12, 2.75], 1, 0.12); janela('z', -1.35, [-2.6, 0.6, 3.35, 6], 2, 0.2); janela('z', 7.35, [-3, -2.2, 3.9, 6], 1, 0.2);
    // a primeira folha da sala corre para trás da segunda: é por aí que se passa para o deck
    vidro(0, 1.4, 0.18, 2.68, 0.93, 0.96, COR.vidro, ABRE, 0.01, 'surge', { fd: 0, grupo: 'correr' }); casa(1.4, 1.46, 0.18, 2.68, 0.92, 0.97, COR.ferro, ABRE, 0.01, 'surge', { fd: 0, grupo: 'correr' });
    zona();
    // portão da garagem: cinco painéis que sobem pela calha e deitam-se no teto
    for (let k = 0; k < 5; k++) {
      const o = { grupo: 'portao' + k, tex: TEX.madeira, fd: 0.3 };
      for (let n = 0; n < 3; n++) casa(-2.09, 2.09, -0.235 + n * 0.16, -0.085 + n * 0.16, -0.04, 0.03, COR.madeira, em(J, 0.56 + k * 0.05), 0.3, 'surge', { ...o, tom: 0.92 + 0.14 * acaso(k * 3 + n) });
    }
    for (const x of [6.66, 10.88]) casa(x, x + 0.06, 0.08, 2.55, 2.24, 2.34, COR.ferro, em(J, 0.5), 0.3, 'sobe', { fd: 0.3 });
    for (const x of [6.8, 10.76]) casa(x, x + 0.05, 2.62, 2.67, -0.3, 2.3, COR.aco, em(J, 0.52), 0.3, 'z-', { fd: 0.3 });
    zona('portoes_vedacoes');
    const guarda = (eixo, c, a0, a1, y, n, q) => {
      for (let i = 0; i < n; i++) {
        const a = a0 + (a1 - a0) * i / n + 0.03, b = a0 + (a1 - a0) * (i + 1) / n - 0.03;
        if (eixo === 'x') vidro(a, b, y, y + 1, c - 0.012, c + 0.012, COR.vidro, em(J, q + 0.04 * i), 0.35, 'sobe', { fd: 0.35 });
        else vidro(c - 0.012, c + 0.012, y, y + 1, a, b, COR.vidro, em(J, q + 0.04 * i), 0.35, 'sobe', { fd: 0.35 });
      }
      if (eixo === 'x') casa(a0, a1, y + 1, y + 1.05, c - 0.03, c + 0.03, COR.ferro, em(J, q + 0.12), 0.35, 'x+', { fd: 0.3 });
      else casa(c - 0.03, c + 0.03, y + 1, y + 1.05, a0, a1, COR.ferro, em(J, q + 0.12), 0.35, 'z+', { fd: 0.3 });
    };
    guarda('x', 2.4, -1.2, 3.9, 3.38, 4, 0.72); guarda('x', 1.05, -7.05, -1.55, 3.65, 4, 0.74); guarda('z', -7.05, -5.95, 1.02, 3.65, 5, 0.74); zona('serralharia');
    vidro(-4.6, -2.8, 3.53, 3.7, -3.4, -2.2, COR.vidro, em(J, 0.3), 0.3, 'cai', { alto: 1, fd: 0.3 });

    zona();

    // ── Acabamentos: soalho, tetos, ripado, porta, móveis, luz ──
    const mad = { tex: TEX.madeira, fd: 0.3 };
    for (let i = 0; i < 17; i++) casa(-6.85, -0.4, 0.12, 0.15, -5.85 + i * 0.394, -5.85 + (i + 1) * 0.394 - 0.01, COR.soalho, em(A, 0.2 + i * 0.012), 0.35, i % 2 ? 'x-' : 'x+', { ...mad, brilho: 0.1 });
    casa(-0.2, 5.85, 0.12, 0.15, -5.85, 0.85, COR.lajeta, em(A, 0.24), 0.4, 'x+', { tex: TEX.betao, fd: 0.3, brilho: 0.1 });
    casa(-1.2, 7.2, 3.35, 3.38, -5.2, 1.35, COR.soalho, em(A, 0.26), 0.4, 'x+', { ...mad, brilho: 0.12 });
    casa(-1.2, 7.2, 3.35, 3.39, 1.65, 2.35, COR.deck, em(A, 0.28), 0.4, 'x+', mad);
    zona('pavimentos');
    casa(-6.85, 5.85, 2.98, 3.04, -5.85, 0.85, COR.reboco, em(A, 0.12), 0.4, 'x+', { brilho: 0.75, fd: 0.3 });
    casa(-1.2, 7.2, 6.18, 6.24, -5.2, 1.35, COR.reboco, em(A, 0.14), 0.4, 'x+', { brilho: 0.75, fd: 0.3 });
    casa(-0.4, -0.2, 0.15, 2.98, -5.85, 0.4, COR.reboco, em(A, 0.08), 0.4, 'z+', { brilho: 0.3, fd: 0.3 });
    casa(-0.2, 5.85, 0.15, 2.98, -3.05, -2.9, COR.reboco, em(A, 0.1), 0.4, 'x+', { brilho: 0.35, fd: 0.3 });
    casa(3.7, 3.85, 3.38, 6.18, -5.2, 1.3, COR.reboco, em(A, 0.12), 0.4, 'z+', { brilho: 0.35, fd: 0.3 });
    casa(-1.18, 3.7, 3.38, 6.18, -3.5, -3.4, COR.madeira, em(A, 0.42), 0.4, 'x+', { ...mad, brilho: 0.4, ar: 'carpinteiros' });
    for (let i = 0; i < 9; i++) casa(-1.45, 7.45, 2.99, 3.03, 1.17 + i * 0.145, 1.3 + i * 0.145, COR.madeira, em(A, 0.4 + i * 0.012), 0.35, 'x+', { ...mad, brilho: 0.12, ar: 'carpinteiros' });
    for (let i = 0; i < 22; i++) casa(4 + i * 0.145, 4.07 + i * 0.145, 3.39, 6.24, 2.3, 2.44, COR.madeira, em(A, 0.46 + i * 0.012), 0.35, 'cai', { ...mad, ar: 'carpinteiros', alto: 2.2, tom: 0.9 + 0.2 * acaso(i) });
    casa(1.53, 2.77, 0.14, 2.73, 0.95, 1.05, COR.madeira, T_PORTA, 0.01, 'surge', { tex: TEX.madeira, fd: 0, ar: 'carpinteiros' });
    casa(2.55, 2.6, 0.7, 2.1, 1.05, 1.12, COR.inox, em(A, 0.62), 0.25, 'cai', { alto: 0.6 });
    for (const x of [1.25, 2.98]) casa(x, x + 0.1, 1.75, 2.15, 1.15, 1.27, COR.luz, em(A, 0.6), 0.25, 'cai', { alto: 0.5, brilho: 3 });

    // cada móvel cai um pouco depois do anterior, de trás para a frente
    let qm = 0.34; const mv = (o) => ({ alto: 0.8, fd: 0.25, brilho: 0.16, ...o }), hm = (passo = 0.006) => em(A, Math.min(0.84, qm += passo));
    const pe = (x, z, y0, y1, h, r = 0.022, cor = COR.ferro) => roda('y', x, (y0 + y1) / 2, z, r, y1 - y0, cor, h, 0.3, 'cai', mv());
    const almofada = (x, y, z, l, h, e, cor, hora, rot) => mac(x - l / 2, x + l / 2, y - h / 2, y + h / 2, z - e / 2, z + e / 2, cor, hora, 0.3, 'cai', mv({ tex: TEX.tecido, rot }));
    const candeeiro = (x, z, teto, y, r, h, brilho = 2.4) => { casa(x - 0.008, x + 0.008, y + h, teto, z - 0.008, z + 0.008, COR.ferro, em(A, 0.66), 0.25, 'surge'); roda('y', x, y + h / 2, z, r, h, COR.luz, em(A, 0.68), 0.25, 'cai', { alto: 0.5, brilho }); };
    const vaso = (x, y, z, k, cor, h) => { roda('y', x, y + 0.17 * k, z, 0.16 * k, 0.34 * k, cor, h, 0.3, 'cai', mv()); for (let i = 0; i < 5; i++) folhas.push({ c: [x + 0.16 * k * Math.cos(i * 1.3), y + (0.62 + 0.13 * i) * k, z + 0.16 * k * Math.sin(i * 1.3)], s: [0.34 * k, 0.42 * k, 0.34 * k], cor: i % 2 ? COR.sebe : 0x5d8a4a, t: h + 0.05 * i, d: 0.4, modo: 'cresce', tex: TEX.folha, brilho: 0.1, n: folhas.length, rot: [0.3, i, 0.2] }); };
    const cadeira = (x, z, ang, h, cor = COR.nogueira, y = 0.15) => {
      const c = Math.cos(ang), s2 = Math.sin(ang), em2 = (dx, dz) => [x + dx * c + dz * s2, z - dx * s2 + dz * c], o = (r) => mv({ tex: TEX.madeira, rot: [0, ang, 0], ...r });
      const poe = (dx, dz, yy, l, hh, e, k, r) => { const [a, b] = em2(dx, dz); opacas.push({ c: [a, y + yy, b], s: [l, hh, e], cor: k, t: h, d: 0.3, modo: 'cai', n: opacas.length, ...o(r) }); };
      poe(0, 0, 0.45, 0.44, 0.05, 0.44, cor); poe(0, -0.2, 0.72, 0.42, 0.36, 0.035, cor);
      for (const dx of [-0.19, 0.19]) for (const dz of [-0.19, 0.19]) { const [a, b] = em2(dx, dz); pe(a, b, y, y + 0.45, h, 0.018); }
    };

    zona();
    // cozinha: coluna do frigorífico e forno, bancada, móveis de cima, ilha com bancos
    let h = hm();
    casa(-6.75, -5.9, 0.15, 2.3, -5.84, -5.16, COR.inox, h, 0.3, 'cai', mv({ tex: TEX.lacado })); casa(-6.34, -6.32, 0.2, 2.25, -5.16, -5.14, COR.escuro, h, 0.3, 'cai', mv()); for (const x of [-6.4, -6.26]) casa(x - 0.012, x + 0.012, 0.9, 1.7, -5.14, -5.1, COR.ferro, h, 0.3, 'cai', mv());
    h = hm(); casa(-5.86, -5.2, 0.15, 2.3, -5.84, -5.2, COR.nogueira, h, 0.3, 'cai', mv({ tex: TEX.madeira })); casa(-5.8, -5.26, 1, 1.5, -5.2, -5.17, COR.preto, h, 0.3, 'cai', mv({ tex: TEX.vidroEscuro })); casa(-5.8, -5.26, 1.55, 1.9, -5.2, -5.17, COR.preto, h, 0.3, 'cai', mv({ tex: TEX.vidroEscuro }));
    for (let i = 0; i < 6; i++) { h = hm(0.004); const x = -5.16 + i * 0.66; casa(x, x + 0.65, 0.22, 0.98, -5.84, -5.24, COR.salva, h, 0.3, 'cai', mv({ tom: 0.96 + 0.06 * (i % 2) })); casa(x + 0.18, x + 0.46, 0.86, 0.885, -5.24, -5.215, COR.ferro, h, 0.3, 'cai', mv()); if (i !== 2) casa(x, x + 0.65, 1.62, 2.3, -5.84, -5.5, COR.nogueira, h, 0.3, 'cai', mv({ tex: TEX.madeira, tom: 0.96 + 0.06 * (i % 2) })); }
    casa(-5.18, -1.2, 0.98, 1.02, -5.84, -5.2, COR.branco, em(A, 0.42), 0.3, 'x+', mv()); casa(-5.18, -1.2, 1.02, 1.6, -5.85, -5.83, COR.lajeta, em(A, 0.44), 0.3, 'x+', mv({ tex: TEX.tijolo, tom: 1.1, brilho: 1.2 }));
    casa(-3.8, -3.2, 1.021, 1.028, -5.75, -5.3, COR.preto, hm(), 0.3, 'cai', mv({ tex: TEX.vidroEscuro })); casa(-3.78, -3.22, 1.7, 2.98, -5.84, -5.45, COR.inox, hm(), 0.3, 'cai', mv({ tex: TEX.lacado }));   // placa e exaustor
    roda('y', -3.35, 1.1, -5.5, 0.13, 0.15, COR.barro, hm(), 0.3, 'cai', mv()); casa(-2.3, -1.75, 1.021, 1.03, -5.7, -5.35, COR.inox, hm(), 0.3, 'cai', mv()); roda('y', -2, 1.18, -5.72, 0.015, 0.34, COR.ferro, h, 0.3, 'cai', mv()); casa(-2.015, -1.985, 1.33, 1.36, -5.72, -5.5, COR.ferro, h, 0.3, 'cai', mv());
    h = hm(); casa(-5.3, -2.7, 0.15, 1.02, -3.9, -3.2, COR.nogueira, h, 0.3, 'cai', mv({ tex: TEX.madeira })); casa(-5.42, -2.58, 1.02, 1.08, -4, -2.9, COR.branco, h + 0.1, 0.3, 'cai', mv()); for (const x of [-5.42, -2.64]) casa(x, x + 0.06, 0.15, 1.02, -4, -2.9, COR.branco, h + 0.1, 0.3, 'cai', mv());
    for (const x of [-4.8, -4, -3.2]) { h = hm(); roda('y', x, 0.78, -2.62, 0.18, 0.06, COR.mostarda, h, 0.3, 'cai', mv({ tex: TEX.tecido })); roda('y', x, 0.45, -2.62, 0.025, 0.6, COR.ferro, h, 0.3, 'cai', mv()); roda('y', x, 0.165, -2.62, 0.17, 0.03, COR.ferro, h, 0.3, 'cai', mv()); }
    for (const [x, c] of [[-3, 0xd98b3a], [-2.9, 0xc4462f], [-3.08, 0x7fa04a]]) mac(x - 0.05, x + 0.05, 1.1, 1.2, -3.5 + (x + 3) * 0.6, -3.4 + (x + 3) * 0.6, c, em(A, 0.72), 0.25, 'cai', mv());
    roda('y', -2.98, 1.095, -3.44, 0.17, 0.03, COR.branco, em(A, 0.7), 0.25, 'cai', mv());
    for (const x of [-4.8, -4, -3.2]) candeeiro(x, -3.45, 2.98, 2.05, 0.13, 0.18, 3);

    zona('moveis_medida');

    // sala: recuperador a lenha, mesa de jantar posta, tapete, sofá, quadro, planta, cortinas
    // o recuperador fica virado para a janela grande; a chaminé sai por cima dele
    casa(CHX - 0.5, CHX + 0.5, 0.15, 2.98, -3.5, -2.85, COR.pedra, em(A, 0.24), 0.4, 'sobe', mv({ tex: TEX.pedra, brilho: 0.3 })); casa(CHX - 0.62, CHX + 0.62, 0.15, 0.21, -2.86, -2.4, COR.ferro, em(A, 0.3), 0.3, 'x+', mv());
    casa(CHX - 0.47, CHX + 0.47, 0.7, 1.62, -2.86, -2.8, COR.preto, em(A, 0.4), 0.3, 'cai', mv({ tex: TEX.lacado })); casa(CHX - 0.41, CHX + 0.41, 0.77, 1.55, -2.805, -2.79, 0x120a06, em(A, 0.66), 0.3, 'surge', { tex: TEX.chama }); roda('y', CHX + 0.44, 1.15, -2.78, 0.014, 0.3, COR.inox, em(A, 0.42), 0.3, 'cai', mv());
    for (const [y, r, dx] of [[0.83, 0.05, -0.04], [0.9, 0.045, 0.05]]) roda('x', CHX + dx, y, -2.77, r, 0.5, COR.tronco, em(A, 0.6), 0.3, 'cai', mv({ tex: TEX.madeira }));
    casa(CHX - 0.43, CHX + 0.43, 0.24, 0.64, -2.86, -2.845, COR.preto, em(A, 0.4), 0.3, 'surge', mv()); for (let k = 0; k < 14; k++) { const f = k < 7 ? 0 : 1; roda('z', CHX - 0.36 + (k % 7) * 0.12, 0.31 + f * 0.11 + 0.1 * (k % 2), -2.84, 0.055, 0.1, [0xc9975f, 0xb98552, 0xa9744a][k % 3], em(A, 0.52 + k * 0.006), 0.25, 'cai', mv({ alto: 0.4 })); }
    zona();
    h = hm(); casa(-6.25, -4.55, 0.86, 0.91, -1.25, -0.25, COR.madeira, h, 0.3, 'cai', mv({ tex: TEX.madeira })); for (const x of [-6.05, -4.75]) casa(x - 0.03, x + 0.03, 0.15, 0.86, -1.05, -0.45, COR.ferro, h, 0.3, 'cai', mv());
    for (const x of [-5.85, -4.95]) { cadeira(x, -1.5, 0, hm()); cadeira(x, 0.02, Math.PI, hm()); }
    for (const x of [-5.85, -4.95]) for (const z of [-1, -0.5]) roda('y', x, 0.92, z, 0.12, 0.015, COR.branco, em(A, 0.74), 0.25, 'cai', mv());
    roda('y', -5.4, 1.02, -0.75, 0.05, 0.2, COR.azul, em(A, 0.74), 0.25, 'cai', mv()); folhas.push({ c: [-5.4, 1.25, -0.75], s: [0.26, 0.3, 0.26], cor: COR.oliveira, t: em(A, 0.76), d: 0.3, modo: 'cresce', tex: TEX.folha, n: folhas.length });
    candeeiro(-5.4, -0.75, 2.98, 1.9, 0.32, 0.16, 2.4);
    casa(-4.1, -1.5, 0.15, 0.175, -2.35, 0.45, COR.branco, hm(), 0.3, 'x+', mv({ tex: TEX.tecido })); casa(-3.95, -1.65, 0.175, 0.178, -2.2, 0.3, COR.azul, hm(), 0.3, 'x+', mv({ tex: TEX.tecido, tom: 1.5 }));
    h = em(A, 0.52); mac(-1.5, -0.48, 0.2, 0.56, -2.35, 0.35, COR.tecido, h, 0.3, 'cai', mv({ tex: TEX.tecido, dis: 1 })); mac(-0.78, -0.45, 0.35, 1, -2.35, 0.35, COR.tecido, h, 0.3, 'cai', mv({ tex: TEX.tecido, dis: 1 })); for (const z of [-2.48, 0.22]) mac(-1.48, -0.48, 0.2, 0.76, z, z + 0.26, COR.tecido, h, 0.3, 'cai', mv({ tex: TEX.tecido, dis: 1 }));
    for (const z of [-1.6, -0.75, 0]) almofada(-1.08, 0.6, z - 0.22, 0.72, 0.16, 0.78, COR.branco, hm(), 0);
    almofada(-0.88, 0.82, -1.95, 0.16, 0.42, 0.42, COR.mostarda, hm(), [0, 0, 0.3]); almofada(-0.88, 0.82, 0, 0.16, 0.42, 0.42, COR.azul, hm(), [0, 0, 0.3]);
    h = hm(); roda('y', -2.75, 0.5, -0.95, 0.46, 0.05, COR.madeira, h, 0.3, 'cai', mv({ tex: TEX.madeira })); roda('y', -2.75, 0.33, -0.95, 0.07, 0.32, COR.ferro, h, 0.3, 'cai', mv()); casa(-2.95, -2.7, 0.525, 0.56, -1.05, -0.87, COR.barro, h + 0.1, 0.3, 'cai', mv());
    casa(-0.44, -0.41, 1.35, 2.25, -1.85, -0.15, COR.ferro, hm(), 0.3, 'cai', mv()); casa(-0.46, -0.44, 1.4, 2.2, -1.8, -0.2, 0xffffff, h, 0.3, 'cai', mv({ tex: TEX.pintura, brilho: 0.35 }));
    vaso(-0.85, 0.15, 0.62, 1.05, COR.barro, hm()); vaso(-6.45, 0.15, 0.42, 0.9, COR.branco, hm());
    for (const [x0, x1, y0, y1, z] of [[-6.58, -6.42, 0.16, 2.9, 0.74], [-0.72, -0.56, 0.16, 2.9, 0.74], [-1.08, -0.82, 3.4, 6.12, 1.22], [3.36, 3.58, 3.4, 6.12, 1.22]]) for (let i = 0; i < 3; i++) { const l = (x1 - x0) / 3; roda('y', x0 + l * (i + 0.5), (y0 + y1) / 2, z, l * 0.62, y1 - y0, COR.branco, hm(0.003), 0.3, 'cai', mv({ tex: TEX.tecido, brilho: 0.3 })); }

    zona('moveis_medida');
    // entrada e escritório, por trás da porta e da janela da direita
    h = hm(); casa(0.05, 1.25, 0.95, 1, -2.86, -2.5, COR.nogueira, h, 0.3, 'cai', mv({ tex: TEX.madeira })); pe(0.12, -2.55, 0.15, 0.95, h); pe(1.18, -2.55, 0.15, 0.95, h); roda('y', 0.65, 1.75, -2.87, 0.36, 0.03, COR.inox, h, 0.3, 'cai', mv({ rot: [Math.PI / 2, 0, 0], tex: TEX.vidroEscuro, tom: 1.6 }));
    for (let n = 0; n < 5; n++) { h = hm(0.003); casa(3.1, 5.6, 0.25 + n * 0.5, 0.29 + n * 0.5, -2.88, -2.55, COR.nogueira, h, 0.3, 'cai', mv({ tex: TEX.madeira })); if (n < 4) for (let k = 0; k < 13; k++) { const x = 3.16 + k * 0.185, v = acaso(n * 31 + k); if (v > 0.24) casa(x, x + 0.05 + 0.1 * v, 0.29 + n * 0.5, 0.5 + n * 0.5 + 0.13 * v, -2.84, -2.62, [COR.azul, COR.barro, COR.branco, COR.mostarda, COR.salva, COR.escuro][Math.floor(v * 37) % 6], h + 0.1, 0.25, 'cai', mv({ alto: 0.3, brilho: 0.4 })); } }
    for (const x of [3.07, 5.58]) casa(x, x + 0.04, 0.15, 2.4, -2.88, -2.55, COR.nogueira, h, 0.3, 'cai', mv({ tex: TEX.madeira }));
    h = hm(); casa(3.6, 5.3, 0.86, 0.91, -1.1, -0.35, COR.madeira, h, 0.3, 'cai', mv({ tex: TEX.madeira })); for (const x of [3.7, 5.2]) casa(x - 0.025, x + 0.025, 0.15, 0.86, -1.05, -0.4, COR.ferro, h, 0.3, 'cai', mv());
    casa(4.15, 4.8, 1.02, 1.4, -0.52, -0.49, COR.preto, h + 0.1, 0.3, 'cai', mv()); casa(4.17, 4.78, 1.04, 1.38, -0.53, -0.52, 0x9fc4ff, h + 0.1, 0.3, 'cai', mv({ tex: TEX.ecra })); cadeira(4.45, -1.45, 0, hm(), COR.escuro); candeeiro(4.45, -0.7, 2.98, 2.1, 0.22, 0.14, 2.6);

    // quarto: cama com colcha, cabeceira, mesas, tapete, quadro, poltrona e planta
    h = hm(); casa(-0.9, 3.3, 3.5, 4.5, -3.38, -3.32, COR.nogueira, h, 0.3, 'cai', mv({ tex: TEX.madeira, brilho: 0.4 })); casa(-0.1, 2.6, 3.38, 3.4, -2.6, -0.3, COR.branco, h, 0.3, 'x+', mv({ tex: TEX.tecido }));
    h = hm(); casa(0.22, 2.18, 3.42, 3.62, -3.3, -1.15, COR.nogueira, h, 0.3, 'cai', mv({ tex: TEX.madeira })); mac(0.24, 2.16, 3.58, 3.92, -3.28, -1.18, COR.branco, h, 0.3, 'cai', mv({ tex: TEX.tecido })); mac(0.18, 2.22, 3.6, 3.96, -2.35, -1.14, COR.azul, h + 0.1, 0.3, 'cai', mv({ tex: TEX.tecido, tom: 1.25 }));
    for (const x of [0.72, 1.68]) { almofada(x, 4, -3.02, 0.76, 0.2, 0.42, COR.branco, hm(), [-0.35, 0, 0]); almofada(x, 4.02, -2.78, 0.5, 0.18, 0.3, COR.mostarda, hm(0.002), [-0.5, 0, 0]); }
    for (const x of [-0.22, 2.62]) { h = hm(); casa(x - 0.24, x + 0.24, 3.45, 3.85, -3.3, -2.9, COR.nogueira, h, 0.3, 'cai', mv({ tex: TEX.madeira })); roda('y', x, 3.95, -3.1, 0.03, 0.2, COR.ferro, h, 0.3, 'cai', mv()); roda('y', x, 4.15, -3.1, 0.13, 0.22, COR.luz, em(A, 0.72), 0.25, 'cai', { alto: 0.5, brilho: 3 }); }
    casa(3.66, 3.69, 4.55, 5.5, -1.9, -0.6, 0xffffff, hm(), 0.3, 'cai', mv({ tex: TEX.pintura, brilho: 0.35 }));
    h = hm(); mac(2.75, 3.5, 3.45, 3.8, -0.9, -0.1, COR.barro, h, 0.3, 'cai', mv({ tex: TEX.tecido })); mac(3.28, 3.52, 3.55, 4.25, -0.9, -0.1, COR.barro, h, 0.3, 'cai', mv({ tex: TEX.tecido })); vaso(-0.85, 3.38, 0.85, 0.95, COR.branco, hm()); candeeiro(1.2, -0.9, 6.18, 5.1, 0.34, 0.2, 2);
    // casa de banho, atrás do ripado: banheira, lavatório e espelho com luz
    h = hm(); mac(4.2, 5.95, 3.4, 3.98, -0.3, 0.5, COR.branco, h, 0.3, 'cai', mv({ brilho: 0.3 })); casa(5.1, 6.9, 4.15, 4.25, -5.18, -4.7, COR.branco, h, 0.3, 'cai', mv()); casa(5.2, 6.8, 4.6, 5.6, -5.19, -5.16, 0xdfeaf2, h, 0.3, 'cai', mv({ brilho: 1.4 })); casa(3.86, 3.88, 3.38, 6.18, -5.2, 1.3, COR.lajeta, em(A, 0.3), 0.4, 'z+', mv({ tex: TEX.tijolo, brilho: 0.5 }));

    zona('moveis_medida');
    // garagem: chão pintado, luz no teto, estantes, bancada, bicicleta, prancha
    casa(6.16, 11.08, 0.08, 0.1, -4.18, 2.2, 0x9da3ab, em(A, 0.1), 0.4, 'z+', { fd: 0.3, brilho: 0.14, tex: TEX.lacado }); casa(6.16, 11.08, 2.98, 3.04, -4.18, 2.2, COR.reboco, em(A, 0.14), 0.4, 'x+', { brilho: 0.7, fd: 0.3 });
    for (const x of [7.9, 9.7]) casa(x - 0.06, x + 0.06, 2.92, 2.98, -3, 0.2, 0xffffff, em(A, 0.6), 0.25, 'surge', { brilho: 3 });
    for (const y of [0.5, 1.15, 1.8, 2.4]) { h = hm(0.003); casa(6.5, 10.4, y, y + 0.04, -4.15, -3.68, COR.aco, h, 0.3, 'cai', mv()); if (y < 2.2) for (let k = 0; k < 6; k++) { const x = 6.58 + k * 0.64, v = acaso(y * 7 + k); if (v > 0.18) casa(x, x + 0.34 + 0.2 * v, y + 0.04, y + 0.28 + 0.24 * v, -4.1, -3.74, [0xc79a63, COR.azul, COR.barro, 0xc79a63, COR.branco, COR.mostarda][k], h + 0.1, 0.25, 'cai', mv({ alto: 0.4, brilho: 0.3 })); } }
    for (const x of [6.5, 8.44, 10.38]) casa(x, x + 0.04, 0.1, 2.44, -3.72, -3.68, COR.aco, h, 0.3, 'cai', mv());
    h = hm(); casa(10.5, 11.06, 0.95, 1.02, -3.2, -0.9, COR.madeira, h, 0.3, 'cai', mv({ tex: TEX.madeira })); for (const z of [-3.1, -1]) casa(10.55, 11, 0.1, 0.95, z - 0.04, z + 0.04, COR.escuro, h, 0.3, 'cai', mv()); casa(11.03, 11.06, 1.25, 2.1, -3.1, -1.1, COR.barro, h, 0.3, 'cai', mv({ brilho: 0.4 })); casa(10.6, 10.95, 1.02, 1.25, -1.6, -1.15, 0xb33a2c, h + 0.1, 0.3, 'cai', mv({ brilho: 0.3 }));
    for (const z of [-0.2, 0.84]) roda('x', 10.92, 0.44, z, 0.33, 0.035, COR.preto, hm(), 0.3, 'cai', mv()); casa(10.9, 10.94, 0.72, 0.77, -0.05, 0.72, COR.barro, h, 0.3, 'cai', mv({ rot: [0.12, 0, 0] })); casa(10.9, 10.94, 0.42, 0.98, 0.16, 0.2, COR.barro, h, 0.3, 'cai', mv({ rot: [0.25, 0, 0] })); casa(10.82, 11.02, 0.98, 1.03, 0.02, 0.24, COR.preto, h, 0.3, 'cai', mv()); casa(10.68, 11.06, 1.02, 1.05, 0.7, 0.74, COR.ferro, h, 0.3, 'cai', mv());
    mac(6.2, 6.3, 0.15, 2.35, -2.9, -2.35, 0xf0e9d8, hm(), 0.3, 'cai', mv({ brilho: 0.3 })); casa(6.16, 6.2, 1.1, 1.5, -1.3, -1.05, COR.branco, hm(), 0.3, 'cai', mv({ brilho: 0.4 }));

    zona();

    // ── Exterior: piscina, deck, relva, caminho, muros, árvores ──
    for (const [x0, x1, z0, z1, m] of [[-9.8, -1.2, 3.95, 4.3, 'x+'], [-9.8, -1.2, 7.3, 7.65, 'x-'], [-9.8, -9.4, 4.3, 7.3, 'z+'], [-1.6, -1.2, 4.3, 7.3, 'z-']]) casa(x0, x1, -0.06, 0.06, z0, z1, COR.lajeta, em(X, 0.02), 0.4, m, { tex: TEX.betao, fd: 0.3 });
    casa(-9.4, -1.6, -0.9, -0.1, 4.3, 7.3, COR.agua, em(X, 0.22), 0.7, 'sobe', { tex: TEX.agua, fd: 0.4 });
    zona('piscinas');
    for (let i = 0; i < 14; i++) casa(-8.2, 0.9, -0.06, 0.1, 1.18 + i * 0.197, 1.36 + i * 0.197, COR.deck, em(X, 0.02 + i * 0.02), 0.35, i % 2 ? 'x-' : 'x+', { ...mad, tom: 0.9 + 0.2 * acaso(i + 50) });
    for (let i = 0; i < 2; i++) for (let k = 0; k < 4; k++) casa(-1.15 + i * 1.02, -0.16 + i * 1.02, -0.05, 0.05, 4.3 + k * 0.84, 5.11 + k * 0.84, COR.lajeta, em(X, 0.15 + 0.03 * (i + k)), 0.3, 'cai', { alto: 0.6, tex: TEX.betao });
    for (const x of [-0.95, 0.05]) {
      casa(x, x + 0.66, 0.25, 0.33, 4.9, 6.6, COR.tecido, em(X, 0.5), 0.3, 'cai', { alto: 0.8 });
      casa(x, x + 0.66, 0.3, 0.38, 4.35, 5.05, COR.tecido, em(X, 0.52), 0.3, 'cai', { alto: 0.8, rot: [0.75, 0, 0], dy: 0.2 });
      casa(x + 0.05, x + 0.61, 0.05, 0.25, 5.1, 6.4, COR.madeira, em(X, 0.48), 0.3, 'sobe', mad);
    }
    for (let i = 0; i < 8; i++) casa(1.35, 2.95, -0.05, 0.07, 1.25 + i * 0.95, 2 + i * 0.95, COR.lajeta, em(X, 0.1 + i * 0.04), 0.3, 'cai', { alto: 0.6, tex: TEX.betao });
    zona();
    // pátio do churrasco: churrasqueira de alvenaria, bancada, pérgula e mesa posta
    for (let i = 0; i < 5; i++) for (let k = 0; k < 8; k++) casa(-12.6 + i * 0.84, -11.78 + i * 0.84, -0.05, 0.05, -3.5 + k * 0.8625, -2.66 + k * 0.8625, COR.lajeta, em(X, 0.06 + 0.02 * (i + k)), 0.3, 'cai', { alto: 0.6, tex: TEX.betao, tom: 0.94 + 0.12 * acaso(i * 9 + k), ar: 'calcetamento' });
    const bq = (q) => em(X, 0.16 + q), pdr = { tex: TEX.pedra, fd: 0.3 };
    for (const [x0, x1] of [[-12.35, -12.15], [-11.3, -11.1], [-10.25, -10.05], [-9.3, -9.1]]) casa(x0, x1, 0.05, 0.9, -3.4, -2.6, COR.pedra, bq(0), 0.35, 'sobe', pdr);
    casa(-12.35, -9.1, 0.05, 0.9, -3.45, -3.32, COR.pedra, bq(0), 0.35, 'sobe', pdr); casa(-12.4, -9.05, 0.9, 0.98, -3.45, -2.55, COR.lajeta, bq(0.1), 0.35, 'x+', { tex: TEX.betao, fd: 0.3 });
    casa(-12.15, -11.3, 0.45, 0.48, -3.3, -2.66, COR.madeira, bq(0.1), 0.3, 'surge', mad); for (let i = 0; i < 9; i++) roda('z', -12 + (i % 5) * 0.14 + (i > 4 ? 0.07 : 0), 0.13 + (i > 4 ? 0.12 : 0), -2.95, 0.065, 0.55, i % 2 ? COR.madeira : COR.tronco, bq(0.16 + i * 0.008), 0.25, 'cai', { alto: 0.4, tex: TEX.madeira });
    for (const x of [-11.9, -10.72]) casa(x, x + 0.16, 0.98, 1.72, -3.45, -2.72, COR.pedra, bq(0.12), 0.35, 'sobe', pdr); casa(-11.9, -10.56, 0.98, 1.72, -3.47, -3.32, 0x4a4039, bq(0.12), 0.35, 'sobe', { tex: TEX.tijolo, fd: 0.3 });
    casa(-12, -10.46, 1.72, 2.02, -3.5, -2.62, COR.reboco, bq(0.2), 0.3, 'sobe', { fd: 0.3 }); casa(-11.8, -10.66, 2.02, 2.34, -3.46, -2.78, COR.reboco, bq(0.24), 0.3, 'sobe', { fd: 0.3 }); casa(-11.5, -10.96, 2.34, 3.3, -3.4, -2.92, COR.reboco, bq(0.28), 0.3, 'sobe', { fd: 0.3 });
    casa(-11.58, -10.88, 3.42, 3.48, -3.48, -2.84, COR.barro, bq(0.34), 0.3, 'cai', { alto: 0.5 }); for (const x of [-11.48, -11.02]) casa(x, x + 0.06, 3.3, 3.42, -3.38, -2.94, COR.reboco, bq(0.32), 0.3, 'surge');
    casa(-11.72, -10.74, 0.99, 1.06, -3.28, -2.76, 0xff7a2c, em(X, 0.7), 0.3, 'surge', { tex: TEX.fogo, brilho: 1 }); for (let i = 0; i < 15; i++) casa(-11.72 + i * 0.068, -11.705 + i * 0.068, 1.17, 1.185, -3.3, -2.7, COR.aco, em(X, 0.6), 0.3, 'surge');
    for (let i = 0; i < 10; i++) mac(-11.68 + (i % 5) * 0.19, -11.53 + (i % 5) * 0.19, 1.185, 1.235, i < 5 ? -3.2 : -2.96, i < 5 ? -3.04 : -2.78, i % 3 ? 0x8a4526 : 0xb5713a, em(X, 0.72 + i * 0.01), 0.25, 'cai', { alto: 0.3 });
    casa(-10.35, -9.75, 0.981, 0.99, -3.2, -2.8, COR.inox, bq(0.3), 0.3, 'surge', { tex: TEX.lacado }); roda('y', -10.05, 1.12, -3.25, 0.015, 0.28, COR.inox, bq(0.3), 0.3, 'surge'); casa(-10.065, -10.035, 1.24, 1.27, -3.25, -3.05, COR.inox, bq(0.3), 0.3, 'surge');
    casa(-9.65, -9.2, 0.98, 1.01, -3.1, -2.75, COR.madeira, bq(0.3), 0.3, 'cai', { ...mad, alto: 0.4 }); for (const [x, c] of [[-9.52, 0xc4462f], [-9.36, 0x6f9a45]]) mac(x - 0.06, x + 0.06, 1.01, 1.11, -2.98, -2.86, c, bq(0.36), 0.25, 'cai', { alto: 0.3 });
    // pérgula com luzes
    const PG = { tex: TEX.madeira, fd: 0.3 };
    for (const x of [-12.45, -8.75]) for (const z of [-0.35, 3.15]) casa(x, x + 0.14, 0, 2.55, z, z + 0.14, COR.nogueira, em(X, 0.22), 0.35, 'sobe', PG);
    for (const z of [-0.33, 3.17]) casa(-12.75, -8.3, 2.55, 2.71, z, z + 0.1, COR.nogueira, em(X, 0.32), 0.3, 'x+', PG);
    for (let i = 0; i < 12; i++) casa(-12.5 + i * 0.345, -12.43 + i * 0.345, 2.71, 2.83, -0.65, 3.55, COR.madeira, em(X, 0.36 + i * 0.012), 0.3, i % 2 ? 'z-' : 'z+', PG);
    for (const z of [-0.2, 3.1]) for (let i = 0; i < 8; i++) mac(-12.1 + i * 0.45, -12.02 + i * 0.45, 2.36 - 0.1 * Math.sin(i * 0.9), 2.46 - 0.1 * Math.sin(i * 0.9), z, z + 0.08, COR.luz, em(X, 0.6 + i * 0.01), 0.25, 'surge', { brilho: 3.4 });
    // mesa de exterior, posta, com bancos corridos
    const mesa = (q) => em(X, 0.46 + q);
    for (let i = 0; i < 5; i++) casa(-11.85, -9.35, 0.76, 0.8, 0.78 + i * 0.19, 0.95 + i * 0.19, COR.madeira, mesa(i * 0.01), 0.3, 'cai', { ...PG, alto: 0.8, tom: 0.94 + 0.12 * acaso(i) });
    for (const z of [0.16, 2.06]) casa(-11.7, -9.5, 0.43, 0.48, z, z + 0.36, COR.madeira, mesa(0.04), 0.3, 'cai', { ...PG, alto: 0.8 });
    for (const x of [-11.5, -9.76]) { casa(x, x + 0.07, 0.05, 0.76, 0.9, 1.6, COR.ferro, mesa(0), 0.3, 'cai', { alto: 0.8 }); for (const z of [0.22, 2.12]) casa(x, x + 0.07, 0.05, 0.43, z, z + 0.24, COR.ferro, mesa(0.03), 0.3, 'cai', { alto: 0.8 }); }
    for (const x of [-11.3, -10.6, -9.9]) for (const z of [0.95, 1.55]) { roda('y', x, 0.81, z, 0.12, 0.015, COR.branco, mesa(0.1), 0.25, 'cai', { alto: 0.4 }); roda('y', x + 0.2, 0.86, z + (z < 1.2 ? 0.1 : -0.1), 0.028, 0.11, 0xbfe0ee, mesa(0.11), 0.25, 'cai', { alto: 0.4, tex: TEX.lacado }); }
    roda('y', -10.95, 0.85, 1.25, 0.16, 0.08, COR.azul, mesa(0.12), 0.25, 'cai', { alto: 0.4 }); for (let i = 0; i < 5; i++) mac(-11.06 + i * 0.05, -10.94 + i * 0.05, 0.86, 0.95, 1.16 + (i % 2) * 0.1, 1.28 + (i % 2) * 0.1, i % 2 ? 0x7fa04a : 0xc4462f, mesa(0.14), 0.25, 'cai', { alto: 0.4 }); roda('y', -10.25, 0.94, 1.25, 0.04, 0.26, 0x6b1f2b, mesa(0.13), 0.25, 'cai', { alto: 0.4, tex: TEX.lacado });
    for (let i = 0; i < 16; i++) fumos.push({ c: [0, 0, 0], s: [1, 1, 1], cor: 0xffffff, t: em(X, 0.8), d: 0.5, modo: 'surge', fd: 0, grupo: 'fumo' + i, n: i });
    for (let i = 16; i < 30; i++) fumos.push({ c: [0, 0, 0], s: [1, 1, 1], cor: 0xffffff, t: em(X, 0.7), d: 0.8, modo: 'surge', fd: 0, grupo: 'fumo' + i, n: i });   // chaminé

    // acesso da garagem em calçada, candeeiros do jardim, caixa do correio
    for (let i = 0; i < 6; i++) for (let k = 0; k < 8; k++) casa(6.62 + i * 0.75, 7.34 + i * 0.75, -0.05, 0.04, 2.6 + k * 0.8, 3.37 + k * 0.8, COR.calcada, em(X, 0.4) + 0.06 * (k + 0.5 * (i % 2)) + 0.03 * i, 0.3, 'cai', { alto: 0.6, ar: 'calcetamento', tex: TEX.calcada, tom: 0.9 + 0.2 * acaso(i * 11 + k) });
    for (const [x, z] of [[3.25, 3.3], [3.25, 6.2], [1.05, 8.2], [6.3, 4.6], [6.3, 7.4], [-9.95, 8.1], [-5.5, 8.1]]) { roda('y', x, 0.26, z, 0.045, 0.52, COR.ferro, em(X, 0.5), 0.3, 'sobe'); roda('y', x, 0.56, z, 0.06, 0.09, COR.luz, em(X, 0.55), 0.3, 'cai', { alto: 0.4, brilho: 3.2 }); }
    casa(3.35, 3.85, 0.95, 1.3, 8.35, 8.6, COR.ferro, em(X, 0.5), 0.3, 'cai', { alto: 0.6, tex: TEX.lacado }); casa(3.56, 3.64, 0, 0.95, 8.43, 8.51, COR.ferro, em(X, 0.48), 0.3, 'sobe');
    casa(-0.24, -0.04, 0.3, 0.34, 5.2, 5.5, COR.madeira, em(X, 0.55), 0.3, 'cai', { ...mad, alto: 0.5 }); roda('y', -0.14, 0.17, 5.35, 0.03, 0.26, COR.ferro, em(X, 0.54), 0.3, 'sobe'); roda('y', -0.14, 0.42, 5.35, 0.035, 0.14, 0xf2a53a, em(X, 0.58), 0.3, 'cai', { alto: 0.3, tex: TEX.lacado });
    zona();
    const livre = (x, z) => !((x > -7.2 && x < 6.4 && z > -6.2 && z < 1.2) || (x > -9.7 && x < -1.3 && z > 4 && z < 7.6) || (x > 6 && x < 11.4 && z > -4.5 && z < 2.5) || (x > 6.6 && x < 11.1 && z > 2.6) || (x > -12.6 && x < -8.4 && z > -3.5 && z < 3.4));
    for (let x = -13; x < 13; x += 1) for (let z = -9; z < 9; z += 1) {
      // mosaicos de 1 m, recortados à volta da casa e da piscina
      for (const [a, b, c, d] of corta([x, x + 1, z, z + 1])) {
        if (!livre((a + b) / 2, (c + d) / 2)) continue;
        casa(a, b, -0.06, 0, c, d, COR.relva, em(X, 0.12) + 0.05 * Math.hypot(a - 1, c - 1) * 0.9, 0.3, 'sobe', { tex: TEX.relva, fd: 0.35 });
      }
    }
    function corta([a, b, c, d]) {
      const cortaEixo = (i, f, pts) => { const r = [i]; for (const p of pts) if (p > i + 0.01 && p < f - 0.01) r.push(p); r.push(f); return r.sort((u, v) => u - v); };
      const xs = cortaEixo(a, b, [-12.6, -8.4, -7.3, 6.5, -9.6, -1.4, 6.6, 11.1]), zs = cortaEixo(c, d, [-6.3, -3.5, 1.3, 2.6, 3.4, 4.1, 7.5]), r = [];
      for (let i = 0; i + 1 < xs.length; i++) for (let k = 0; k + 1 < zs.length; k++) r.push([xs[i], xs[i + 1], zs[k], zs[k + 1]]);
      return r;
    }
    // ervas: tufos sobre a relva, fora de tudo o que é pavimento
    const PAV = [[-8.35, 1.05, 1.1, 4.05], [-9.95, -1.05, 3.85, 7.8], [-1.3, 1.05, 4.2, 7.8], [1.25, 3.05, 1.1, 8.9], [-7.3, 6.5, -6.3, 1.3], [6, 11.5, -4.6, 2.65], [6.5, 11.2, 2.5, 9], [-12.75, -8.3, -3.65, 3.5]], passo = leve ? 0.44 : 0.29;
    for (let x = -12.6; x < 12.6; x += passo) for (let z = -8.6; z < 8.8; z += passo) {
      const k = ervas.length, a = x + passo * acaso(k + x * 7), b = z + passo * acaso(k * 2 + z * 5); if (PAV.some(([x0, x1, z0, z1]) => a > x0 && a < x1 && b > z0 && b < z1)) continue;
      const g = 0.3 + 0.16 * acaso(k + 8); ervas.push({ c: [a, 0.05, b], s: [g, 0.1 + 0.07 * acaso(k + 9), g], cor: [0x5f8a3c, 0x6b9440, 0x527a36, 0x7a9a4a][k % 4], t: em(X, 0.2) + 0.05 * Math.hypot(a - 1, b - 1), d: 0.3, modo: 'sobe', fd: 0, tex: TEX.erva, n: k, rot: [0, k * 1.7, 0] });
    }
    zona();
    const muro = (x0, x1, h, z0, z1, q, modo) => { casa(x0, x1, -0.06, h, z0, z1, COR.reboco, em(X, q), 0.5, modo, { fd: 0.3 }); casa(x0 - 0.03, x1 + 0.03, h, h + 0.05, z0 - 0.03, z1 + 0.03, COR.lajeta, em(X, q + 0.15), 0.5, modo, { fd: 0.3 }); };
    muro(-12.94, 12.94, 1.7, -8.94, -8.74, 0.05, 'x+'); muro(12.74, 12.94, 1.1, -8.74, 8.74, 0.12, 'z+'); muro(4.2, 6.3, 0.55, 8.74, 8.94, 0.2, 'x+'); muro(11.4, 12.94, 0.55, 8.74, 8.94, 0.2, 'x+'); muro(-12.94, -12.74, 0.45, -8.74, 8.94, 0.08, 'z+'); zona('vedacoes_muros');
    mac(11.74, 12.56, -0.05, 1.46, -5.56, 2.96, COR.sebe, em(X, 0.66), 0.5, 'sobe', { tex: TEX.folha });
    for (const [x0, x1] of [[4.4, 6.2], [11.6, 12.7]]) mac(x0, x1, -0.05, 0.8, 7.95, 8.6, COR.sebe, em(X, 0.7), 0.5, 'sobe', { tex: TEX.folha });
    // raminhos de folhas à volta de uma copa: n por metro quadrado, virados para fora (`sobe`: para cima, como no cipreste)
    const enrama = (x, y, z, l, h, e, cor, t, porM2, tam, paraCima = 0, caixa = 0) => {
      const n = Math.round((caixa ? 2 * h * (l + e) + l * e : 2.6 * (l + e) / 2 * h) * porM2 * (leve ? 0.5 : 1));
      for (let i = 0; i < n; i++) {
        const k = ramos.length, v = 1 - 1.75 * (i + 0.5) / n, a = i * 2.39996 + acaso(k), r = Math.sqrt(1 - v * v); let d = [r * Math.cos(a), v, r * Math.sin(a)], q = d;
        if (caixa) { const m = Math.max(Math.abs(d[0]), Math.abs(d[1]), Math.abs(d[2])), u = [d[0] / m, d[1] / m, d[2] / m]; q = u.map((w, j) => (Math.abs(w) > 0.999 ? w : (acaso(k * 3 + j) * 2 - 1))); }
        const f = (caixa ? 0.97 : 0.8 + 0.26 * acaso(k + 5)) / 2, c = [x + q[0] * l * f, y + q[1] * h * f, z + q[2] * e * f];
        d = [d[0] + (acaso(k + 1) - 0.5) * 0.7, d[1] + paraCima + 0.25, d[2] + (acaso(k + 2) - 0.5) * 0.7]; const m = Math.hypot(...d), g = tam * (0.75 + 0.6 * acaso(k + 7));
        ramos.push({ c, s: [g, g * (paraCima ? 1.5 : 1), g], cor, t: t + 0.12 + 0.25 * acaso(k + 3), d: 0.4, modo: 'cresce', fd: 0, tex: TEX.folhinha, n: k, tom: 0.72 + 0.5 * acaso(k + 4), rot: [Math.atan2(d[2], d[1]), (acaso(k + 6) - 0.5) * 1.4, -Math.asin(lim(d[0] / m, -1, 1))] });
      }
    };
    const copa = (x, y, z, l, h, cor, q, atraso, o = {}) => enrama(x, y, z, l, h, l, cor, em(X, q) + atraso, o.m2 || 15, o.tam || 0.36, o.cima) || folhas.push({ c: [x, y, z], s: [l * 0.86, h * 0.88, l * 0.86], cor, t: em(X, q) + atraso, d: 0.55, modo: 'cresce', tex: TEX.folha, n: folhas.length, rot: [0, x * 3 + z, 0], tom: 0.5 + 0.2 * acaso(folhas.length + 3) });
    const oliveira = (x, z, k, q) => {
      casa(x - 0.13 * k, x + 0.13 * k, -0.05, 1.7 * k, z - 0.13 * k, z + 0.13 * k, COR.tronco, em(X, q), 0.4, 'sobe', { rot: [0.06, 0.5, -0.1], tex: TEX.madeira });
      casa(x - 0.08 * k, x + 0.08 * k, 1 * k, 2.3 * k, z - 0.08 * k, z + 0.08 * k, COR.tronco, em(X, q), 0.4, 'sobe', { rot: [-0.35, 0, 0.5], tex: TEX.madeira });
      [[0, 2.75, 0, 2.1, 1.6], [0.85, 2.4, 0.3, 1.6, 1.25], [-0.8, 2.45, 0.25, 1.7, 1.3], [0.15, 2.35, -0.85, 1.6, 1.2], [0.1, 2.3, 0.85, 1.45, 1.1], [-0.35, 3.15, -0.2, 1.3, 1], [0.5, 2.95, 0.5, 1, 0.8], [-0.75, 2.8, 0.75, 0.95, 0.75], [1.15, 2.75, -0.4, 0.95, 0.75], [-1.25, 2.6, -0.3, 0.9, 0.7]].forEach(([dx, y, dz, l, h], i) => copa(x + dx * k, y * k, z + dz * k, l * k, h * k, COR.oliveira, q + 0.1, i * 0.05, { tam: 0.34 + 0.1 * k, m2: 15 }));
    };
    oliveira(-10.9, -5.9, 1.05, 0.62); oliveira(12.1, 5.9, 0.62, 0.66);
    for (const [x, h, q] of [[-8.6, 4.4, 0.6], [8.2, 5.4, 0.64], [9.7, 6.2, 0.66], [11.2, 5.6, 0.68]]) {
      casa(x - 0.08, x + 0.08, -0.05, 0.7, -8.08, -7.92, COR.tronco, em(X, q), 0.3, 'sobe');
      copa(x, 0.4 + h / 2, -8, 1.15, h, COR.cipreste, q, 0.05, { cima: 1.8, tam: 0.3, m2: 22 });
    }
    [[3.5, 1.9, 0.7], [4.3, 2, 0.9], [5.2, 1.95, 0.75], [0.9, 7.6, 0.6], [-10.9, 5, 0.8], [-11.3, 6.4, 1], [-10.9, 7.7, 0.7], [-12.2, -4.4, 0.9], [-9.2, -4.2, 0.7], [12.1, 3.9, 0.9], [12.2, 7.3, 0.8], [5, 8.1, 0.6]].forEach(([x, z, l], i) => copa(x, l * 0.38, z, l, l * 0.85, i % 3 ? COR.sebe : COR.oliveira, 0.7, i * 0.03, { m2: 42, tam: 0.24 }));
    enrama(12.15, 0.72, -1.3, 0.9, 1.5, 8.5, COR.sebe, em(X, 0.7), 26, 0.28, 0, 1); for (const [a, b] of [[4.4, 6.2], [11.6, 12.7]]) enrama((a + b) / 2, 0.38, 8.28, b - a, 0.8, 0.62, COR.sebe, em(X, 0.74), 34, 0.24, 0, 1);
    zona('paisagismo_jardins');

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

    zona();
    const exo = { alto: 2, grupo: 'escavadora', sai: em(F, 0.9), saiD: 0.25, fd: 0.3 }, te = em(F, 0.14);
    const ex = (x0, x1, y0, y1, z0, z1, cor, o, f = casa) => f(x0, x1, y0, y1, z0, z1, cor, te, 0.3, 'cai', { ...exo, ...o }), exr = (x, y, z, r, l, cor, o) => roda('z', x, y, z, r, l, cor, te, 0.3, 'cai', { ...exo, ...o });
    for (const z of [-0.8, 0.8]) { ex(-1.45, 1.45, G, 0.66, z - 0.22, z + 0.22, COR.preto, {}, mac); for (let i = 0; i < 9; i++) ex(-1.2 + i * 0.28, -1.05 + i * 0.28, 0.62, 0.69, z - 0.23, z + 0.23, COR.ferro); for (const x of [-1, -0.5, 0, 0.5, 1]) exr(x, 0.28, z, 0.17, 0.46, COR.aco); }   // lagartas
    roda('y', 0, 0.72, 0, 0.6, 0.14, COR.escuro, te, 0.3, 'cai', exo); ex(-1.25, 1, 0.78, 1.45, -0.9, 0.9, COR.grua); ex(-1.65, -0.9, 0.82, 1.62, -0.88, 0.88, COR.escuro, {}, mac); ex(-0.95, -0.05, 1.45, 1.72, -0.86, 0.1, COR.grua);
    ex(0.02, 1.02, 1.45, 2.42, 0.02, 0.86, 0x1c2c3c, { tex: TEX.vidroEscuro }); ex(-0.04, 1.06, 2.42, 2.5, -0.02, 0.9, COR.grua); for (const x of [0, 0.98]) for (const z of [0, 0.82]) ex(x, x + 0.06, 1.45, 2.42, z, z + 0.06, COR.grua);   // cabine
    ex(0.55, 3.25, 2.02, 2.32, -0.5, -0.24, COR.grua, { rot: [0, 0, 0.52] }); ex(2.55, 4.25, 1.55, 1.78, -0.47, -0.27, COR.grua, { rot: [0, 0, -1.08] }); ex(1, 2.4, 1.78, 1.88, -0.42, -0.32, COR.inox, { rot: [0, 0, 0.72] }); exr(2.95, 2.74, -0.37, 0.15, 0.34, COR.escuro);   // lança
    ex(3.4, 4, 0.18, 0.86, -0.82, 0.08, COR.aco, { rot: [0, 0, -0.35] }); for (let i = 0; i < 5; i++) ex(3.34, 3.42, 0.08, 0.3, -0.78 + i * 0.19, -0.7 + i * 0.19, COR.inox, { rot: [0, 0, -0.5] });   // balde

    zona('escavacao');
    const an = (x0, x1, y0, y1, z0, z1, cor, q, modo) => casa(x0, x1, y0, y1, z0, z1, cor, em(E, q), 0.3, modo, { sai: em(A, 0.8) - 0.03 * y0, saiD: 0.25, fd: 0.3 });
    for (const x of [3.1, 5.3, 7.9]) for (const z of [2.75, 3.65]) an(x - 0.03, x + 0.03, 0, 6.9, z - 0.03, z + 0.03, COR.aco, 0.5, 'sobe');
    for (const y of [2.1, 4.2, 6.1]) { for (const z of [2.75, 3.65]) an(3.1, 7.9, y + 0.9, y + 0.95, z - 0.02, z + 0.02, COR.aco, 0.6, 'x+'); an(3.1, 7.9, y, y + 0.06, 2.78, 3.62, COR.soalho, 0.62, 'x+'); }

    // estaleiro: paletes de tijolo, madeiras, sacos, monte de areia, betoneira, bidão
    const est = (t, sai) => ({ sai, saiD: 0.3, fd: 0.3, alto: 1.4 });
    for (const [x, z, n, sai] of [[4.5, 5.7, 5, em(C, 0.4)], [-9.3, -5.2, 4, em(C, 0.2)], [5.9, 6.4, 3, em(E, 0.75)]]) {
      casa(x - 0.62, x + 0.62, G, G + 0.13, z - 0.5, z + 0.5, COR.soalho, em(F, 0.7), 0.3, 'cai', { ...est(0, sai), tex: TEX.madeira });
      for (let k = 0; k < n; k++) for (let i = 0; i < 2; i++) casa(x - 0.6 + i * 0.605, x - 0.005 + i * 0.605, G + 0.13 + k * 0.2, G + 0.325 + k * 0.2, z - 0.46, z + 0.46, COR.tijolo, em(F, 0.74 + k * 0.03), 0.25, 'cai', { ...est(0, sai - 0.3 * (n - k) * 0.5), tex: TEX.tijolo, tom: 0.9 + 0.2 * acaso(k * 5 + i) });
    }
    for (let i = 0; i < 9; i++) casa(-12.2 + (i % 3) * 0.24, -12 + (i % 3) * 0.24, G + 0.02 + Math.floor(i / 3) * 0.13, G + 0.14 + Math.floor(i / 3) * 0.13, -0.8, 3.2, COR.soalho, em(F, 0.72 + i * 0.01), 0.3, 'cai', { ...est(0, em(A, 0.7)), tex: TEX.madeira, tom: 0.85 + 0.3 * acaso(i) });
    copas3(6.1, 3.9);
    function copas3(x, z) { for (const [dx, dz, l, h] of [[0, 0, 1.9, 0.9], [0.5, 0.3, 1.2, 0.5], [-0.5, 0.25, 1.1, 0.55]]) folhas.push({ c: [x + dx, G + 0.02, z + dz], s: [l, h * 1.5, l], cor: 0xc9ad7a, t: em(F, 0.7), d: 0.4, modo: 'cresce', tex: TEX.terra, n: folhas.length, sai: em(C, 0.1), saiD: 0.3 }); }
    const sai = em(C, 0.15), bt = { ...est(0, sai) };
    for (const dx of [-0.3, 0.3]) casa(3.1 + dx - 0.03, 3.1 + dx + 0.03, G, G + 0.8, 4.27, 4.33, COR.grua, em(E, 0.02), 0.3, 'cai', bt); roda('x', 3.1, G + 0.18, 4.75, 0.18, 0.5, COR.preto, em(E, 0.02), 0.3, 'cai', bt);
    cils.push({ c: [0, 0, 0], s: [0.78, 0.85, 0.78], cor: COR.grua, t: em(E, 0.04), d: 0.3, modo: 'surge', grupo: 'betoneira', n: cils.length, ...bt }, { c: [0, 0.46, 0], s: [0.5, 0.2, 0.5], cor: COR.escuro, t: em(E, 0.04), d: 0.3, modo: 'surge', grupo: 'betoneira', n: cils.length + 1, ...bt }); for (let i = 0; i < 4; i++) opacas.push({ c: [0.4 * Math.cos(i * 1.57), 0, 0.4 * Math.sin(i * 1.57)], s: [0.05, 0.6, 0.05], cor: COR.escuro, t: em(E, 0.04), d: 0.3, modo: 'surge', grupo: 'betoneira', n: opacas.length, ...bt });
    for (let i = 0; i < 6; i++) mac(1.7 + (i % 2) * 0.62, 2.28 + (i % 2) * 0.62, G + Math.floor(i / 2) * 0.16, G + 0.17 + Math.floor(i / 2) * 0.16, 5.6, 6, 0xcfc8b8, em(F, 0.8 + i * 0.01), 0.25, 'cai', est(0, em(C, 0.1)));
    // janelas encostadas a um cavalete, à espera de quem as ponha
    for (let i = 0; i < 4; i++) { const o = { sai: vidroT(i) - 0.55, saiD: 0.2, rot: [-0.16, 0, 0], fd: 0.25, alto: 1 }; vidro(-10.6, -9.2, 0.02, 2.4, 3.1 - i * 0.09, 3.125 - i * 0.09, COR.vidro, em(I, 0.6 + i * 0.06), 0.3, 'cai', o); casa(-10.65, -9.15, -0.05, 0.02, 3.3 - i * 0.09, 3.36 - i * 0.09, COR.ferro, em(I, 0.6 + i * 0.06), 0.3, 'cai', { ...o, rot: undefined }); }

    // ── Carro da casa: entra na garagem quando a obra acaba ──
    const ca = { grupo: 'carroCasa', dis: 1, fd: 0 }, hc = CHEGA - 0.25, cr = (l, ...a) => l(...a.slice(0, 6), a[6], hc, 0.3, 'surge', { ...ca, ...a[7] });
    const carro = (cor, t, d, o, esc) => [[cor, TEX.lacado], [0x10151d, TEX.vidroEscuro], [cor, TEX.lacado]].forEach(([c, tex], parte) => carros.push({ c: [0, 0, 0], s: esc, cor: c, t, d, modo: 'surge', tex, parte, n: carros.length, ...o }));
    const rodas = (l, t, d, o, jante) => { for (const x of [-1, 1]) for (const z of [-1.34, 1.36]) { roda('x', x * 0.8, 0.37, z, 0.43, 0.215, 0x0b0d10, t, d, 'surge', o); roda('x', x * 0.82, 0.34, z, 0.34, 0.21, COR.preto, t, d, 'surge', o); roda('x', x * 0.925, 0.34, z, 0.235, 0.02, jante, t, d, 'surge', { ...o, tex: TEX.lacado }); for (let k = 0; k < 5; k++) l.push({ c: [x * 0.937, 0.34, z], s: [0.01, 0.05, 0.4], cor: COR.escuro, t, d, modo: 'surge', n: l.length, rot: [k * 0.628, 0, 0], ...o }); } };
    carro(0x6f86a3, hc, 0.3, ca, [1, 1, 1]); rodas(opacas, hc, 0.3, ca, COR.inox);
    cr(casa, -0.58, 0.58, 0.8, 0.86, -2.15, -2.1, 0xc2241c, { brilho: 2.5 }); for (const x of [-0.5, 0.5]) cr(casa, x - 0.15, x + 0.15, 0.66, 0.73, 2.08, 2.14, 0xfff3d6, { brilho: 4 }); cr(casa, -0.26, 0.26, 0.52, 0.63, -2.17, -2.13, COR.branco); cr(casa, -0.84, 0.84, 0.24, 0.36, -1.9, 1.9, COR.preto);

    // ── Carro elétrico: estaciona à porta da garagem e fica a carregar na wallbox ──
    const ev = { grupo: 'carroEV', dis: 1, fd: 0 }, he = CHEGA + 0.55, er = (l, ...a) => l(...a.slice(0, 7), he, 0.35, 'surge', { ...ev, ...a[7] });
    carro(0xf3f5f7, he, 0.35, ev, [1.02, 1.08, 1]); rodas(opacas, he, 0.35, ev, 0xe3e7ec);
    er(casa, -0.6, 0.6, 0.75, 0.79, 2.08, 2.15, 0xffffff, { brilho: 5 }); er(casa, -0.58, 0.58, 0.9, 0.94, -2.15, -2.08, 0xe0281c, { brilho: 3 }); er(casa, -0.4, 0.4, 0.5, 0.6, 2.12, 2.17, COR.preto); er(casa, -0.85, 0.85, 0.24, 0.36, -1.9, 1.9, COR.preto);
    for (const x of [-0.93, 0.93]) { er(mac, x - 0.09, x + 0.09, 1.08, 1.2, 0.78, 0.94, 0xf3f5f7, { tex: TEX.lacado }); for (const z of [-0.55, 0.35]) er(casa, x * 0.988 - 0.01, x * 0.988 + 0.01, 0.86, 0.885, z, z + 0.2, COR.aco); }
    // cabo: cai da wallbox e sobe até à tomada do carro; a luz verde corre para o carro
    roda('x', 6.6, 0.9, 3.72, 0.1, 0.05, 0x2fe08a, LIGA, 0.3, 'surge', { fd: 0, tex: TEX.carga }); roda('x', 6.52, 0.9, 3.72, 0.055, 0.16, COR.preto, LIGA, 0.3, 'surge', { fd: 0 });
    const cabo = (u) => [6.42 + 0.04 * u, 1.16 + (0.9 - 1.16) * u - 3.1 * u * (1 - u) * (1 - 0.15 * u), 2.7 + 1.02 * u];
    for (let i = 0; i < 14; i++) {
      const a = cabo(i / 14), b = cabo((i + 1) / 14), d = b.map((v, k) => v - a[k]), l = Math.hypot(...d);
      cils.push({ c: a.map((v, k) => (v + b[k]) / 2), s: [0.065, l * 1.12, 0.065], cor: 0x1d5b40, t: LIGA + i * 0.02, d: 0.2, modo: 'surge', fd: 0, tex: TEX.carga, n: cils.length, rot: [Math.atan2(d[2], d[1]), 0, -Math.asin(d[0] / l)] });
    }
    zona();

    const gente = elenco({ opacas, macios, cils, folhas, vidros });
    return { ramos, ervas, opacas, macios, cils, vidros, folhas, arame, tubos, tracos, carros, fumos, gente, membros: gente.membros, capacetes: gente.capacetes, bolas: gente.bolas };
  }

  // ── GENTE ────────────────────────────────────────────────────────────────────
  // Um corpo são ossos (matrizes) com peças agarradas. A postura diz só onde estão
  // a anca, o tronco, a cabeça, as mãos e os pés; joelhos e cotovelos calculam-se.
  // Referencial do corpo: z para a frente, y para cima, direita em −x, 1,75 m.
  const PELE = [0xe3ae8a, 0xc68c64, 0x8a5838, 0xefc3a2], CABELO = [0x2a1d16, 0x5b3a22, 0x8d6a3f, 0x77736d, 0x15120f];
  const DE_PE = { h: 0.925, hz: 0, inc: 0.03, gira: 0, rol: 0, cy: 0, cp: 0, d: [-0.25, 0.84, 0.07], e: [0.25, 0.84, 0.07], pd: [-0.1, 0.08, 0], pe: [0.1, 0.08, 0] };
  const postura = (o) => { const p = { ...DE_PE, ...o }; return [p.h, p.hz, p.inc, p.gira, p.rol, p.cy, p.cp, ...p.d, ...p.e, ...p.pd, ...p.pe]; };
  const vai = (x) => 0.5 - 0.5 * Math.cos(x * Math.PI * 2);   // vai e vem suave, período 1
  const S = Math.sin;
  const AJOELHADO = { h: 0.47, hz: -0.12, pd: [-0.13, 0.1, -0.5], pe: [0.15, 0.08, 0.3] };
  const SENTADO = { h: 0.52, inc: -0.06, pd: [-0.12, 0.08, 0.44], pe: [0.12, 0.08, 0.46], d: [-0.14, 0.68, 0.32], e: [0.14, 0.68, 0.32] };
  // Cada gesto: segundos desde que começou e uma semente → postura
  const GESTOS = {
    parado: (s, n) => postura({ rol: 0.03 * S(s * 0.9 + n), cy: 0.35 * S(s * 0.5 + n), h: 0.922 + 0.004 * S(s * 1.7), d: [-0.25, 0.85, 0.08 + 0.02 * S(s + n)] }),
    planta: (s, n) => postura({ inc: 0.06, cp: 0.42, cy: 0.25 * S(s * 0.8 + n), d: [-0.24, 1.14, 0.34], e: [0.24, 1.14, 0.34] }),
    aponta: (s, n) => postura({ inc: 0.05, gira: -0.2, cy: -0.25, d: [-0.42, 1.42 + 0.05 * S(s * 5), 0.56], e: [0.22, 1.1, 0.3] }),
    acena: (s) => postura({ d: [-0.38 + 0.14 * S(s * 7), 1.82, 0.16], e: [0.25, 0.86, 0.08], cy: -0.1, rol: 0.04 }),
    manda: (s) => postura({ d: [-0.42, 1.35 + 0.4 * S(s * 5), 0.25], e: [0.42, 1.35 + 0.4 * S(s * 5), 0.25] }),
    assenta: (s) => { const u = vai(s / 0.85), y = 0.55 + Math.min(1, s / 1.4) * 0.85; return postura({ h: 0.9 - 0.16 * u * (1 - u * 0.3), inc: 0.3 + 0.55 * u, gira: -0.5 * u, cp: 0.3, d: [-0.12 - 0.36 * u, y * (1 - u) + 0.42 * u, 0.56 - 0.2 * u], e: [0.16, y * (1 - u * 0.4), 0.5 - 0.06 * u], pd: [-0.17, 0.08, -0.06], pe: [0.15, 0.08, 0.1] }); },
    apanha: (s) => { const u = vai(Math.min(0.5, s / 0.7)); return postura({ h: 0.92 - 0.24 * u, inc: 0.95 * u, d: [-0.22, 1.02 - 0.5 * u, 0.42], e: [0.22, 1.02 - 0.5 * u, 0.42], cp: 0.2 }); },
    leva: (s) => postura({ inc: -0.06, d: [-0.24, 1.04, 0.38], e: [0.24, 1.04, 0.38] }),
    segura: (s) => postura({ inc: 0.1, cp: -0.1, d: [-0.34, 1.5, 0.44], e: [0.34, 1.02, 0.44] }),
    viga: (s) => postura({ inc: 0.04, d: [-0.3, 1.6, 0.16], e: [0.24, 0.9, 0.1] }),
    martela: (s) => { const u = Math.pow(vai(s * 2.4), 0.6); return postura({ inc: 0.1 - 0.06 * u, cp: 0, d: [-0.1 - 0.16 * u, 1.34 + 0.3 * u, 0.5 - 0.2 * u], e: [0.16, 1.3, 0.5] }); },
    aparafusa: (s, n) => postura({ inc: 0.1, cp: -0.12, gira: 0.1 * S(s * 1.4 + n), d: [-0.06 + 0.01 * S(s * 40), 1.44 + 0.16 * S(s * 1.4 + n), 0.5], e: [0.2, 1.3 + 0.1 * S(s * 1.4 + n), 0.46] }),
    teto: (s, n) => postura({ inc: -0.06, cp: -0.5, d: [-0.1 + 0.05 * S(s * 3 + n), 1.94, 0.24], e: [0.18, 1.9, 0.28] }),
    chao: (s, n) => { const u = Math.pow(vai(s * 2.2 + n), 0.6); return postura({ ...AJOELHADO, inc: 0.78 - 0.1 * u, cp: 0.2, d: [-0.1 - 0.08 * u, 0.16 + 0.36 * u, 0.62 - 0.1 * u], e: [0.2, 0.12, 0.62] }); },
    espalha: (s, n) => postura({ ...AJOELHADO, inc: 0.8, gira: 0.3 * S(s * 4 + n), cp: 0.2, d: [-0.1 + 0.28 * S(s * 4 + n), 0.1, 0.62 + 0.08 * S(s * 8)], e: [0.24, 0.12, 0.5] }),
    pinta: (s, n) => { const y = 0.34 * S(s * 3.6 + n); return postura({ h: 0.9, inc: 0.06, cp: -0.16 - y * 0.5, d: [-0.1, 1.36 + y, 0.42], e: [0.08, 1.06 + y, 0.34], pd: [-0.14, 0.08, 0.1], pe: [0.14, 0.08, -0.1] }); },
    cava: (s) => { const u = vai(s / 1.1); return postura({ h: 0.9 - 0.14 * u, inc: 0.2 + 0.5 * u, gira: -0.5 * (1 - u), cp: 0.3, d: [-0.14, 0.72 + 0.34 * (1 - u), 0.46], e: [0.16, 0.98 + 0.2 * (1 - u), 0.22], pd: [-0.14, 0.08, 0.16], pe: [0.16, 0.08, -0.12] }); },
    // a família
    grelha: (s) => postura({ inc: 0.14, cp: 0.35, cy: 0.1 * S(s), d: [-0.16 + 0.2 * S(s * 2.2), 1.2 + 0.06 * S(s * 4.4), 0.56], e: [0.24, 1, 0.3] }),
    conversa: (s, n) => postura({ rol: 0.04 * S(s * 0.8 + n), cy: 0.3 * S(s * 0.6 + n), d: [-0.26 - 0.08 * S(s * 2.1), 1.14 + 0.16 * S(s * 2.6 + n), 0.3], e: [0.18, 1.16 + 0.2 * Math.pow(vai(s / 6), 8), 0.28 - 0.1 * Math.pow(vai(s / 6), 8)] }),
    come: (s, n) => { const u = Math.pow(vai(s / 2.6 + n), 3); return postura({ ...SENTADO, inc: 0.12, cp: 0.25 - 0.2 * u, cy: 0.3 * S(s * 0.7 + n * 9) * (1 - u), d: [-0.14, 0.9 + 0.42 * u, 0.42 - 0.2 * u], e: [0.18, 0.88, 0.4] }); },
    sentado: (s, n) => postura({ ...SENTADO, cy: 0.4 * S(s * 0.6 + n), d: [-0.16 - 0.06 * S(s * 1.9), 0.8 + 0.16 * S(s * 2.3 + n), 0.34] }),
    le: (s, n) => postura({ ...SENTADO, inc: -0.14, cp: 0.42, d: [-0.12, 0.92, 0.34], e: [0.12, 0.92, 0.34], cy: 0.12 * S(s * 0.9 + n) }),
    deitado: (s, n) => postura({ h: 0.4, inc: -0.95, cp: 0.35, cy: 0.3 * S(s * 0.4 + n), pd: [-0.1, 0.4, 0.86], pe: [0.1, 0.5 + 0.06 * S(s * 0.8), 0.72], d: [-0.3, 0.72, -0.5], e: [0.16, 0.66, 0.02] }),
    nada: (s) => { const a = s * 4.2; return postura({ h: 0.02, inc: 1.5, rol: 0.25 * S(a), cp: -0.5, d: [-0.22, 0.05 + 0.3 * Math.max(0, S(a)), 0.55 - 0.5 * Math.cos(a)], e: [0.22, 0.05 + 0.3 * Math.max(0, -S(a)), 0.55 + 0.5 * Math.cos(a)], pd: [-0.08, 0.02 + 0.08 * S(a * 2.4), -0.84], pe: [0.08, 0.02 - 0.08 * S(a * 2.4), -0.84] }); },
    rega: (s, n) => postura({ inc: 0.16, cp: 0.3, gira: 0.3 * S(s * 0.8 + n), d: [-0.14, 1.06, 0.46], e: [0.1, 1, 0.36] }),
    varanda: (s, n) => postura({ inc: 0.2, h: 0.9, cy: 0.45 * S(s * 0.45 + n), d: [-0.2, 1.1, 0.36], e: [0.2, 1.1, 0.36], pe: [0.12, 0.08, 0.16] }),
  };
  // Passada: distância andada (m), correr e o que as mãos levam
  function passada(m, corre, maos) {
    const f = m / (corre ? 0.95 : 0.7) * Math.PI, a = corre ? 0.44 : 0.32, l = corre ? 0.3 : 0.14, b = corre ? 0.42 : 0.3, y = corre ? 1.06 : 0.86;
    const p = postura({ h: (corre ? 0.87 : 0.9) + 0.025 * Math.cos(2 * f), inc: corre ? 0.2 : 0.06, gira: 0.12 * S(f),
      pd: [-0.1, 0.08 + l * Math.max(0, Math.cos(f)), a * S(f)], pe: [0.1, 0.08 + l * Math.max(0, -Math.cos(f)), -a * S(f)],
      d: [-0.26, y, 0.08 - b * S(f)], e: [0.26, y, 0.08 + b * S(f)] });
    if (maos) { const q = GESTOS[maos](0, 0); for (let i = 7; i < 13; i++) p[i] = q[i]; p[2] = q[2] + 0.05; }
    return p;
  }

  // O elenco: quem é, o que veste, o que traz e o guião. Cada passo é [hora, x, y,
  // z, para onde olha (graus: 0 de frente, 90 direita, 180 para a casa), gesto,
  // o que as mãos fazem até ao passo seguinte]. Quem tem `ciclo` repete-o sempre.
  function elenco(lotes) {
    const GENTE = 63;   // número de atividade das pessoas: nunca escurecem
    const membros = [], capacetes = [], bolas = [], gente = [], L = { ...lotes, membros, capacetes, bolas };
    const AMARELO = 0xf2b632, LARANJA = 0xf07a2a, BRANCO = 0xf1f1ee, AZUL = 0x3f74b8, VERDE = 0x5f8f4e;
    let n = 0;
    function pessoa(o) {
      const id = 'g' + n, sem = n++ * 1.7, k = (o.alt || 1.75) / 1.75, pele = PELE[o.pele ?? n % 4], cab = CABELO[o.cabelo ?? n % 5], crianca = k < 0.8;
      const obra = !!o.capacete, camisa = o.camisa || 0x4a5d78, calca = o.calca || 0x39475c, manga = o.curta === false || obra ? camisa : pele;
      const poe = (lista, osso, c, s, cor, x) => L[lista].push({ c, s, cor, t: o.de, d: 0.3, modo: 'surge', grupo: id + osso, dis: 1, fd: 0, ar: GENTE, sai: o.ate, saiD: 0.3, n: L[lista].length, ...x });
      const m = 'macios', T = TEX;
      poe(m, 'tronco', [0, 0.02, 0], [0.34, 0.25, 0.23], o.vestido || calca, { tex: T.tecido });
      poe(m, 'tronco', [0, 0.29, 0], [0.4, 0.5, 0.235], o.colete || camisa, { tex: o.colete ? T.colete : T.tecido });
      if (o.vestido) poe('membros', 'tronco', [0, -0.2, 0], [0.46, 0.5, 0.36], o.vestido, { tex: T.tecido, rot: [Math.PI, 0, 0] });
      const kc = crianca ? 1.22 : 1;
      poe(m, 'cabeca', [0, 0.04, 0], [0.1, 0.16, 0.1], pele); poe('bolas', 'cabeca', [0, 0.18 * kc, 0.012], [0.175 * kc, 0.235 * kc, 0.205 * kc], pele, { tex: T.cara });
      if (obra) { poe('capacetes', 'cabeca', [0, 0.235, 0.012], [0.26, 0.17, 0.29], o.capacete, { tex: T.lacado }); poe('bolas', 'cabeca', [0, 0.17, -0.04], [0.18, 0.13, 0.16], cab); }
      else { poe('bolas', 'cabeca', [0, 0.235 * kc, -0.022], [0.195 * kc, 0.17 * kc, 0.215 * kc], cab); if (o.longo) poe(m, 'cabeca', [0, 0.1, -0.075], [0.19, 0.32, 0.1], cab); }
      for (const q of 'DE') {
        poe('membros', 'braco' + q, [0, 0, 0], [0.105, 0.33, 0.11], camisa, { tex: T.tecido }); poe('membros', 'ante' + q, [0, 0, 0], [0.08, 0.29, 0.082], manga, { tex: manga === pele ? 0 : T.tecido });
        poe(m, 'ante' + q, [0, -0.17, 0], [0.075, 0.12, 0.06], obra ? (o.luvas || 0xc9a46a) : pele);
        poe('membros', 'coxa' + q, [0, 0, 0], [0.165, 0.48, 0.17], o.vestido || o.calcoes === undefined ? (o.vestido ? pele : calca) : o.calcoes, { tex: o.vestido ? 0 : T.tecido }); poe('membros', 'perna' + q, [0, 0, 0], [0.12, 0.46, 0.13], o.vestido || o.calcoes !== undefined ? pele : calca);
        if (!o.descalco) poe(m, 'pe' + q, [0, -0.03, 0.05], [0.1, 0.1, 0.27], obra ? 0x4a3526 : o.sapato || 0xe9e6df); else poe(m, 'pe' + q, [0, -0.03, 0.05], [0.085, 0.07, 0.23], pele);
      }
      // o que traz: [lote, osso, centro, medidas, cor, opções com hora própria]
      (o.traz || []).forEach(([lista, osso, c, s, cor, x]) => poe(lista, osso, c, s, cor, x));

      // guião → troços de tempo: parado a fazer algo, ou a andar até ao passo seguinte
      const g = { id, k, sem, de: o.de, ate: o.ate ?? Infinity, ciclo: o.ciclo, fase: o.fase || 0, nadador: o.nadador, trocos: [] };
      o.passos.forEach((a, i) => {
        const b = o.passos[i + 1], ini = a[0], p = a.slice(1, 4);
        if (!b) { g.trocos.push({ ini, fim: Infinity, p, q: p, rumo: a[4], gesto: a[5] }); return; }
        const q = b.slice(1, 4), d = Math.hypot(q[0] - p[0], q[2] - p[2]), v = o.vel || 1.7, parte = d > 0.05 ? Math.max(ini, b[0] - d / v) : b[0];
        if (parte > ini + 0.01) g.trocos.push({ ini, fim: parte, p, q: p, rumo: a[4], gesto: a[5] });
        if (d > 0.05) g.trocos.push({ ini: parte, fim: b[0], p, q, d: d / k, rumo: o.fixo ? a[4] : Math.atan2(q[0] - p[0], q[2] - p[2]) * 180 / Math.PI, corre: o.corre, maos: a[6] });
      });
      gente.push(g); return g;
    }

    // ferramentas
    const plantaPapel = ['opacas', 'carga', [0, 0.02, 0.04], [0.56, 0.012, 0.4], 0xdfe9fb, { rot: [0.5, 0, 0] }];
    const martelo = [['cils', 'maoD', [0, -0.02, 0.12], [0.03, 0.3, 0.03], COR.madeira, { rot: [Math.PI / 2, 0, 0] }], ['opacas', 'maoD', [0, -0.02, 0.27], [0.05, 0.13, 0.05], COR.aco]];
    const aparafusadora = [['opacas', 'maoD', [0, 0.02, 0.1], [0.06, 0.08, 0.2], AMARELO], ['opacas', 'maoD', [0, -0.07, 0.04], [0.05, 0.14, 0.06], COR.preto], ['cils', 'maoD', [0, 0.02, 0.24], [0.015, 0.1, 0.015], COR.aco, { rot: [Math.PI / 2, 0, 0] }]];
    const rolo = [['cils', 'carga', [0, 0.42, 0.08], [0.028, 1.3, 0.028], COR.aco, { rot: [0.16, 0, 0] }], ['cils', 'carga', [0, 1.1, 0.24], [0.11, 0.34, 0.11], 0xf7f5ef, { rot: [0, 0, Math.PI / 2] }]];
    const pa = [['cils', 'carga', [0, -0.12, 0.02], [0.035, 1.25, 0.035], COR.madeira, { rot: [-0.55, 0, 0] }], ['opacas', 'carga', [0, -0.72, 0.4], [0.22, 0.3, 0.03], COR.aco, { rot: [-0.55, 0, 0] }]];
    const tijolo = (x) => ['opacas', 'maoD', [0, -0.06, 0.06], [0.42, 0.19, 0.2], COR.tijolo, x];
    const talocha = ['opacas', 'maoD', [0, -0.06, 0.08], [0.3, 0.03, 0.14], COR.aco];
    const cinto = ['macios', 'tronco', [0, 0.06, 0], [0.37, 0.09, 0.26], 0x6b4a2c];
    const OBRA = { capacete: AMARELO, colete: LARANJA, calca: 0x3b4a63, camisa: 0x55677f };

    // ── Quem constrói ──
    // engenheira com o projeto na mão; manobrador chamado por quem guia a escavadora
    pessoa({ ...OBRA, capacete: BRANCO, colete: 0xd7e04a, camisa: 0xdfe7f2, longo: 1, cabelo: 1, pele: 0, de: em(F, 0.16), ate: em(E, 0.96), traz: [plantaPapel], passos: [[em(F, 0.16), -10.4, G, 2.9, 70, 'planta'], [em(F, 0.5), -10.4, G, 2.9, 70, 'aponta'], [em(F, 0.95), -10.4, G, 2.9, 100, 'planta'], [em(E, 0.38), -9.4, G, 1.2, 90, 'aponta'], [em(E, 0.6), -9.4, G, 1.2, 70, 'planta']] });
    pessoa({ ...OBRA, de: em(F, 0.2), ate: em(E, 0.02), passos: [[em(F, 0.2), 5.2, G, 5.6, -130, 'manda'], [em(F, 0.96), 4.4, G, 4.6, -130, 'acena']] });
    for (const [x, z, r] of [[-4.6, -1.2, 40], [0.2, -3.4, -60]]) pessoa({ ...OBRA, capacete: LARANJA, colete: 0xd7e04a, de: em(F, 0.46), ate: em(F, 0.78), traz: martelo, passos: [[em(F, 0.46), x, -0.97, z, r, 'chao']] });
    for (const [x, z, r] of [[-4.8, -0.4, 60], [1.2, -1.2, -50]]) pessoa({ ...OBRA, capacete: AZUL, de: em(F, 0.84), ate: em(E, 0.2), traz: pa, passos: [[em(F, 0.84), x, 0.12, z, r, 'cava']] });
    // pedreiros a assentar tijolo, um em cada parede
    for (const [de, ate, a, b, r, cor] of [[em(E, 0.28), em(C, 0), [-7.75, G, -0.6], [-7.75, G, -2], 90, AMARELO], [em(E, 0.3), em(C, 0.05), [0.1, G, 1.85], [1, G, 1.85], 180, LARANJA], [em(E, 0.3), em(C, 0.02), [11.1, G, 3.15], [10.9, G, 3.15], 180, AZUL], [em(E, 0.58), em(C, 0.2), [-2.05, 3.35, 0.9], [-2.05, 3.35, -0.1], 90, AMARELO], [em(E, 0.6), em(C, 0.12), [0.1, 3.35, 2.15], [1.2, 3.35, 2.15], 180, BRANCO]]) {
      const meio = (de + ate) / 2;
      pessoa({ ...OBRA, capacete: cor, de, ate, traz: [tijolo(), cinto], passos: [[de, ...a, r, 'assenta'], [meio + 0.3, ...b, r, 'assenta']], vel: 2.4 });
    }
    // servente: leva tijolos da palete para a parede, duas viagens
    { const ida = em(E, 0.36), ca = { dis: 1 }; const bloco = (de, ate) => [0, 1].map(i => ['opacas', 'carga', [0, 0.06 + i * 0.2, 0.02], [0.5, 0.19, 0.24], COR.tijolo, { ...ca, t: de, d: 0.05, sai: ate, saiD: 0.05 }]);
      pessoa({ ...OBRA, colete: 0xd7e04a, capacete: LARANJA, de: em(E, 0.26), ate: em(C, 0.12), vel: 2.6, traz: [...bloco(ida - 0.15, ida + 1.25), ...bloco(ida + 2.35, em(C, 0.5))], passos: [[em(E, 0.26), 4.1, G, 4.75, 20, 'apanha'], [ida, 4.1, G, 4.75, 20, 'leva', 'leva'], [ida + 1.25, 1.35, G, 2.5, 180, 'apanha'], [ida + 2.3, 4.1, G, 4.75, 20, 'apanha'], [ida + 2.6, 4.1, G, 4.75, 20, 'leva', 'leva'], [em(C, 0.1), 2.2, G, 2.6, 180, 'leva']] }); }
    // dois carpinteiros com uma viga ao ombro
    { const de = em(E, 0.3), ate = em(C, 0.85), viga = ['opacas', 'raiz', [-0.16, 1.5, -1.25], [0.14, 0.17, 4.2], COR.soalho, { tex: TEX.madeira }];
      for (const i of [0, 1]) pessoa({ ...OBRA, capacete: i ? AMARELO : LARANJA, camisa: 0x8c4b3a, de, ate, vel: 2, traz: i ? [cinto] : [viga, cinto], passos: [[de, -9 - i * 2.5, G, 3.3, 90, 'viga', 'viga'], [em(C, 0.5), 2.1 - i * 2.5, G, 3.3, 90, 'viga', 'viga']] }); }
    // telhadores, e depois os painéis solares e o ar condicionado
    pessoa({ ...OBRA, capacete: AZUL, de: em(C, 0.02), ate: em(I, 0.02), traz: [talocha], passos: [[em(C, 0.02), -5.9, 3.46, 0.2, 130, 'espalha'], [em(C, 0.6), -4.1, 3.5, 0.2, 130, 'espalha']] });
    pessoa({ ...OBRA, capacete: LARANJA, de: em(C, 0.08), ate: em(I, 0.1), traz: martelo, passos: [[em(C, 0.08), -0.5, 6.66, 1.4, 150, 'chao'], [em(C, 0.65), 1.6, 6.7, 1.4, 150, 'chao']] });
    pessoa({ ...OBRA, capacete: BRANCO, colete: 0xd7e04a, de: em(I, 0.7), ate: em(J, 0.12), traz: aparafusadora, passos: [[em(I, 0.7), 0.1, 6.73, 0.25, 170, 'chao'], [em(I, 0.87), 2.6, 6.73, 0.25, 170, 'chao'], [em(J, 0.02), 5.2, 6.73, 0.25, 190, 'chao']], vel: 4 });
    pessoa({ ...OBRA, capacete: BRANCO, colete: 0xd7e04a, de: em(I, 0.68), ate: em(J, 0.14), passos: [[em(I, 0.68), -1, 6.73, -0.9, 90, 'segura', 'segura'], [em(I, 0.94), -1, 6.73, -0.9, 90, 'aponta']] });
    pessoa({ ...OBRA, capacete: AZUL, de: em(I, 0.44), ate: em(J, 0.06), traz: aparafusadora, passos: [[em(I, 0.44), 10.75, 3.53, 1.5, 250, 'aparafusa']] });
    pessoa({ ...OBRA, capacete: AMARELO, de: em(I, 0.2), ate: em(I, 0.66), traz: martelo, passos: [[em(I, 0.2), -9.9, G, 4.9, 60, 'chao']] });
    pessoa({ ...OBRA, capacete: LARANJA, de: em(I, 0), ate: em(I, 0.62), traz: aparafusadora, passos: [[em(I, 0), 6.95, G, 3.15, 222, 'aparafusa']] });
    // vidraceiros: trazem os vidros da sala, um a um, e encaixam-nos
    { const X0 = -5.83, L1 = 1.49, z1 = 1.72, traz = [], pa2 = [[], []];
      for (let i = 0; i < 4; i++) {
        const tv = vidroT(i), x = X0 + i * L1, antes = i ? vidroT(i - 1) + 0.1 : em(J, 0.02);
        traz.push(['vidros', 'raiz', [-0.62, 1.38, 0.5], [1.42, 2.5, 0.03], COR.vidro, { t: antes + (i ? 0.16 : -0.2), d: 0.12, sai: tv, saiD: 0.01, tom: 1.3 }], ['opacas', 'raiz', [-0.62, 0.11, 0.5], [1.42, 0.05, 0.05], COR.ferro, { t: antes + (i ? 0.16 : -0.2), d: 0.12, sai: tv, saiD: 0.01 }]);
        for (const q of [0, 1]) { const dx = q ? 0.62 : -0.62; pa2[q].push([antes, x + dx - (i ? L1 * 0.4 : 1.6), G, i ? 2.7 : 3.7, 180, 'segura', 'segura'], [tv, x + dx, G, z1, 180, 'segura', 'segura']); } }
      for (const q of [0, 1]) pessoa({ ...OBRA, capacete: q ? BRANCO : AZUL, camisa: 0x2f5d8a, de: em(J, 0), ate: em(A, 0.08), fixo: 1, vel: 3, traz: q ? [] : traz, passos: pa2[q] }); }
    // caixilhos de cima, guarda do terraço e portão da garagem
    pessoa({ ...OBRA, capacete: BRANCO, de: em(J, 0.1), ate: em(A, 0.06), traz: aparafusadora, passos: [[em(J, 0.1), 0.2, 3.38, 2.06, 170, 'aparafusa'], [em(J, 0.6), 2.2, 3.38, 2.06, 190, 'aparafusa']] });
    pessoa({ ...OBRA, capacete: AMARELO, colete: 0xd7e04a, de: em(J, 0.64), ate: em(A, 0.14), traz: aparafusadora, passos: [[em(J, 0.64), -6.1, 3.53, 0.35, 10, 'martela'], [em(J, 0.96), -3.4, 3.53, 0.35, -10, 'martela']] });
    for (const q of [0, 1]) pessoa({ ...OBRA, capacete: q ? AMARELO : LARANJA, de: em(J, 0.48 + q * 0.04), ate: em(A, 0.06), traz: q ? martelo : aparafusadora, passos: [[em(J, 0.48 + q * 0.04), q ? 10.2 : 7.7, G, 3.05, q ? 195 : 165, 'aparafusa'], [em(J, 0.8), q ? 9.7 : 8.1, G, 2.98, q ? 195 : 165, 'teto']] });
    // carpinteiro com a porta de entrada
    pessoa({ ...OBRA, capacete: LARANJA, camisa: 0x8c4b3a, colete: 0xd7e04a, de: em(A, 0.2), ate: em(A, 0.78), vel: 2.6, traz: [['opacas', 'raiz', [0, 1.34, 0.46], [1.24, 2.5, 0.07], COR.madeira, { tex: TEX.madeira, sai: T_PORTA, saiD: 0.01 }], ...aparafusadora.map(([a, b, c, d, e, x]) => [a, b, c, d, e, { ...x, t: T_PORTA + 0.1, d: 0.1 }]), cinto], passos: [[em(A, 0.2), 2.15, G, 5.1, 180, 'segura', 'segura'], [T_PORTA, 2.15, G, 1.5, 180, 'segura'], [T_PORTA + 0.15, 2.15, G, 1.55, 180, 'aparafusa']] });
    // pintores, estucador, ripado, soalho e a entrega do sofá
    pessoa({ ...OBRA, capacete: BRANCO, colete: 0xf4f2ee, camisa: 0xf4f2ee, calca: 0xe6e2d8, de: em(A, 0), ate: em(X, 0.04), traz: rolo, passos: [[em(A, 0), -2.1, 3.53, -1.9, 90, 'pinta'], [em(A, 0.2), -2.1, 3.53, -0.7, 90, 'pinta'], [em(A, 0.5), -2.1, 3.53, 0.6, 90, 'pinta']], vel: 3 });
    pessoa({ ...OBRA, capacete: BRANCO, colete: 0xf4f2ee, camisa: 0xf4f2ee, calca: 0xe6e2d8, de: em(A, 0.02), ate: em(A, 0.74), traz: rolo, passos: [[em(A, 0.02), 3.7, 4.26, 3.2, 180, 'pinta'], [em(A, 0.34), 7, 4.26, 3.2, 180, 'pinta']], vel: 3 });
    pessoa({ ...OBRA, capacete: AMARELO, camisa: 0x8c4b3a, de: em(A, 0.42), ate: em(A, 0.78), traz: [...martelo, cinto], passos: [[em(A, 0.42), 4.4, 4.26, 3.1, 180, 'martela'], [em(A, 0.66), 6, 4.26, 3.1, 180, 'martela']] });
    pessoa({ ...OBRA, capacete: AZUL, de: em(A, 0.18), ate: em(A, 0.5), traz: martelo, passos: [[em(A, 0.18), -4.9, 0.15, -0.2, 200, 'chao'], [em(A, 0.36), -3.2, 0.15, -0.2, 200, 'chao']] });
    { const de = em(A, 0.24), ate = em(A, 0.56), sofa = [['macios', 'raiz', [0, 0.62, 1.5], [1, 0.36, 2.3], COR.tecido, { tex: TEX.tecido, sai: em(A, 0.52), saiD: 0.1 }], ['macios', 'raiz', [0.36, 0.95, 1.5], [0.32, 0.62, 2.3], COR.tecido, { tex: TEX.tecido, sai: em(A, 0.52), saiD: 0.1 }]];
      for (const q of [0, 1]) pessoa({ ...OBRA, capacete: q ? LARANJA : AMARELO, camisa: 0x3c6a58, colete: 0x4f7f6c, de, ate, fixo: 1, vel: 3, traz: q ? [] : sofa, passos: [[de, -5.85, G, 6.7 - q * 3, q ? 0 : 180, 'leva', 'leva'], [em(A, 0.5), -5.85 + (q ? 0.4 : 0), 0.13, 2.6 - q * 3, q ? 0 : 180, 'leva']] }); }
    pessoa({ ...OBRA, capacete: BRANCO, colete: 0xf4f2ee, camisa: 0xf4f2ee, calca: 0xe6e2d8, de: em(A, 0.05), ate: em(A, 0.6), traz: [talocha], passos: [[em(A, 0.05), 11.0, G, 3.1, 190, 'aparafusa'], [em(A, 0.3), 9.2, G, 3.1, 180, 'teto']] });
    pessoa({ ...OBRA, capacete: AMARELO, camisa: 0x3c6a58, colete: 0x4f7f6c, de: em(A, 0.58), ate: em(X, 0.05), vel: 1.8, traz: [['macios', 'carga', [0, 0.06, 0.06], [0.44, 0.4, 0.2], COR.mostarda, { tex: TEX.tecido, sai: em(A, 0.86), saiD: 0.05 }]], passos: [[em(A, 0.58), -4.3, 0.15, -2.3, 90, 'leva', 'leva'], [em(A, 0.84), -1.95, 0.15, -1.6, 90, 'apanha'], [em(A, 0.92), -1.95, 0.15, -1.6, 20, 'acena']] });
    pessoa({ ...OBRA, capacete: BRANCO, colete: 0xd7e04a, camisa: 0xdfe7f2, longo: 1, cabelo: 1, pele: 0, de: em(A, 0.62), ate: em(X, 0.06), vel: 1.5, traz: [plantaPapel], passos: [[em(A, 0.62), 4.2, G, 4.6, 180, 'planta', 'planta'], [em(A, 0.9), 2.4, G, 3.2, 200, 'planta']] });
    // exterior: deck, calçada, jardim
    for (const [x, z, r, q0, q1] of [[-7.2, 2.3, 150, 0.02, 0.62], [-3.1, 3.2, 170, 0.06, 0.66]]) pessoa({ ...OBRA, camisa: 0x8c4b3a, de: em(X, q0), ate: em(X, q1), traz: [...martelo, cinto], passos: [[em(X, q0), x, 0.1, z, r, 'chao'], [em(X, q1 - 0.24), x + 1.5, 0.1, z, r, 'chao']] });
    pessoa({ ...OBRA, capacete: LARANJA, de: em(X, 0.38), ate: em(X, 0.84), traz: martelo, passos: [[em(X, 0.38), 8.2, 0.04, 3.6, 30, 'chao'], [em(X, 0.58), 9, 0.04, 5.4, -20, 'chao'], [em(X, 0.74), 8.6, 0.04, 7, -20, 'chao']] });
    pessoa({ ...OBRA, capacete: AMARELO, colete: 0xd7e04a, de: em(X, 0.1), ate: em(X, 0.62), traz: [talocha], passos: [[em(X, 0.1), -10.6, 0.05, -2, 180, 'espalha'], [em(X, 0.36), -11.6, 0.05, -1.9, 180, 'aparafusa']] });
    const JARDIM = { capacete: VERDE, colete: 0xd7e04a, calca: 0x4a5138, camisa: 0x5d7a4c };
    pessoa({ ...JARDIM, de: em(X, 0.4), ate: em(X, 0.84), traz: pa, passos: [[em(X, 0.4), 4.1, 0, 4.8, -40, 'cava'], [em(X, 0.64), 4.3, 0, 6.6, 60, 'cava']] });
    pessoa({ ...JARDIM, longo: 1, de: em(X, 0.34), ate: em(X, 0.9), vel: 1.9, traz: [['cils', 'carga', [0, -0.02, 0.1], [0.34, 0.3, 0.34], COR.barro, { sai: em(X, 0.7), saiD: 0.1 }], ['folhas', 'carga', [0, 0.45, 0.1], [0.7, 0.8, 0.7], COR.sebe, { tex: TEX.folha, sai: em(X, 0.7), saiD: 0.1 }]], passos: [[em(X, 0.34), -7.6, 0, 8.3, -90, 'leva', 'leva'], [em(X, 0.7), -10.3, 0, 7.9, -90, 'leva'], [em(X, 0.75), -10.3, 0, 7.9, -60, 'espalha']] });

    // ── Quem lá vive ──
    const E0 = em(X, 0.84);
    // no grelhador: vira a carne, volta-se para a mesa e conversa
    pessoa({ alt: 1.8, pele: 0, cabelo: 1, camisa: 0x2f5d8a, calca: 0x6f624e, de: E0, ciclo: 13, traz: [['macios', 'tronco', [0, 0.16, 0.035], [0.37, 0.62, 0.215], 0x8f2f2a, { tex: TEX.tecido }], ['opacas', 'maoD', [0, -0.03, 0.17], [0.02, 0.02, 0.34], COR.inox]], passos: [[0, -11.2, 0.05, -2.05, 180, 'grelha'], [5.2, -11.2, 0.05, -2.05, 25, 'conversa'], [8.4, -10.1, 0.05, -2.1, 180, 'grelha'], [10.6, -11.2, 0.05, -2.05, 180, 'grelha'], [13, -11.2, 0.05, -2.05, 180, 'grelha']] });
    // à mesa
    pessoa({ alt: 1.68, pele: 1, cabelo: 0, longo: 1, camisa: 0xc9573f, calca: 0x39475c, de: E0 + 0.1, ciclo: 11, passos: [[0, -11.2, 0, 0.36, 0, 'come'], [6, -11.2, 0, 0.36, 30, 'sentado'], [11, -11.2, 0, 0.36, 0, 'come']] });
    pessoa({ alt: 1.76, pele: 2, cabelo: 4, camisa: COR.mostarda, calca: 0x4d5a6b, de: E0 + 0.15, ciclo: 9, passos: [[0, -10, 0, 0.36, -25, 'sentado'], [4.6, -10, 0, 0.36, 0, 'come'], [9, -10, 0, 0.36, -25, 'sentado']] });
    pessoa({ alt: 1.66, pele: 3, cabelo: 3, camisa: 0x6f8f86, calca: 0x3a3f47, de: E0 + 0.2, ciclo: 10, passos: [[0, -10.6, 0, 2.22, 180, 'come'], [5, -10.6, 0, 2.22, 205, 'sentado'], [10, -10.6, 0, 2.22, 180, 'come']] });
    // da cozinha para a mesa com a travessa, pela porta de correr aberta
    pessoa({ alt: 1.7, pele: 3, cabelo: 2, longo: 1, vestido: 0x5b7fa6, camisa: 0x5b7fa6, de: E0 + 0.1, ciclo: 21, fase: 9, vel: 1.25, traz: [['cils', 'carga', [0, 0.03, 0.06], [0.44, 0.03, 0.44], COR.branco], ...[0, 1, 2].map(i => ['macios', 'carga', [-0.1 + i * 0.1, 0.08, 0.04 + (i % 2) * 0.07], [0.12, 0.09, 0.12], [0xc4462f, 0x7fa04a, 0xe2b04a][i]])], passos: [[0, -3.9, 0.15, -2.2, 180, 'leva', 'leva'], [3, -3.9, 0.15, -2.2, 180, 'leva', 'leva'], [5, -5.9, 0.15, 0.3, 0, 'leva', 'leva'], [6.4, -5.9, 0.1, 1.9, -90, 'leva', 'leva'], [9.2, -8.9, 0.05, 1.5, -90, 'leva', 'leva'], [12.5, -8.9, 0.05, 1.5, -90, 'leva', 'leva'], [15.6, -5.9, 0.1, 1.9, 180, 'leva', 'leva'], [17, -5.9, 0.15, 0.3, 180, 'leva', 'leva'], [21, -3.9, 0.15, -2.2, 180, 'leva', 'leva']] });
    // no sofá, na varanda, na espreguiçadeira e na piscina
    pessoa({ alt: 1.78, pele: 0, cabelo: 3, camisa: 0x7a8f6a, calca: 0x3a4658, de: E0, ciclo: 12, traz: [['opacas', 'carga', [0, 0.02, 0.02], [0.34, 0.02, 0.24], COR.branco, { rot: [-0.7, 0, 0] }]], passos: [[0, -1.25, 0.16, -0.75, -90, 'le'], [12, -1.25, 0.16, -0.75, -90, 'le']] });
    pessoa({ alt: 1.72, pele: 2, cabelo: 0, longo: 1, vestido: 0xd9b24a, camisa: 0xd9b24a, de: E0 + 0.05, ciclo: 16, vel: 1, passos: [[0, 0.3, 3.39, 1.98, 0, 'varanda'], [5.5, 0.3, 3.39, 1.98, -20, 'acena'], [8, 0.3, 3.39, 1.98, 0, 'varanda'], [12, 2.6, 3.39, 1.98, 15, 'varanda'], [16, 0.3, 3.39, 1.98, 0, 'varanda']] });
    pessoa({ alt: 1.74, pele: 1, cabelo: 1, camisa: PELE[1], calca: 0xb4593a, calcoes: 0xb4593a, descalco: 1, de: E0 + 0.1, ciclo: 10, passos: [[0, -0.62, 0, 5.15, 0, 'deitado'], [10, -0.62, 0, 5.15, 0, 'deitado']] });
    pessoa({ alt: 1.72, pele: 3, cabelo: 0, camisa: PELE[3], calca: 0x2f5d8a, calcoes: 0x2f5d8a, descalco: 1, de: E0 + 0.05, ciclo: 18, nadador: 1, vel: 0.8, passos: [[0, -8.4, -0.19, 5.3, 90, 'nada'], [8, -2.8, -0.19, 5.3, 90, 'nada'], [9, -2.8, -0.19, 6.3, -90, 'nada'], [17, -8.4, -0.19, 6.3, -90, 'nada'], [18, -8.4, -0.19, 5.3, 90, 'nada']] });
    // crianças a correr atrás da bola, com o cão
    const volta = [[0, 3.7, 3.2], [1.6, 5.7, 3.3], [3, 5.6, 5.4], [4.5, 3.8, 6.2], [5.6, 2.1, 6.9], [6.8, 3.4, 5], [8, 3.7, 3.2]];
    const corrida = volta.map(([h, x, z]) => [h, x, 0, z, 0, 'parado']);
    gente.crianca = pessoa({ alt: 1.18, pele: 0, cabelo: 2, camisa: 0xe0593e, calca: 0x3d5a80, calcoes: 0x3d5a80, de: E0, ciclo: 8, vel: 0.5, corre: 1, passos: corrida });
    pessoa({ alt: 1.05, pele: 1, cabelo: 0, longo: 1, vestido: 0xf2c84b, camisa: 0xf2c84b, de: E0 + 0.1, ciclo: 8, fase: -0.75, vel: 0.5, corre: 1, passos: corrida });
    // o cão e a bola seguem o mesmo percurso
    const cao = (lista, osso, c, s, cor, x) => L[lista].push({ c, s, cor, t: E0, d: 0.3, modo: 'surge', grupo: 'cao' + osso, dis: 1, fd: 0, n: L[lista].length, ...x }), PELO = 0xb98047;
    cao('macios', '', [0, 0.42, 0], [0.24, 0.27, 0.66], PELO); cao('macios', '', [0, 0.45, 0.2], [0.26, 0.3, 0.3], 0xefe2cc); cao('macios', 'Cabeca', [0, 0.08, 0.06], [0.2, 0.2, 0.24], PELO); cao('macios', 'Cabeca', [0, 0.04, 0.2], [0.1, 0.1, 0.17], 0xefe2cc); cao('macios', 'Cabeca', [0, 0.06, 0.285], [0.045, 0.04, 0.03], COR.preto);
    for (const x of [-0.1, 0.1]) cao('macios', 'Cabeca', [x, 0.08, 0.01], [0.05, 0.17, 0.11], 0x7d5129); cao('membros', 'Rabo', [0, 0.14, 0], [0.06, 0.3, 0.06], PELO, { rot: [Math.PI, 0, 0] }); for (let i = 0; i < 4; i++) cao('membros', 'P' + i, [0, -0.16, 0], [0.085, 0.36, 0.09], i < 2 ? 0xefe2cc : PELO);
    L.bolas.push({ c: [0, 0, 0], s: [0.24, 0.24, 0.24], cor: 0xf4f4f2, t: E0, d: 0.3, modo: 'surge', grupo: 'bola', dis: 1, fd: 0, tex: TEX.pintura, n: L.bolas.length });

    Object.assign(gente, { membros, capacetes, bolas });
    return gente;
  }

  // Onde está e em que postura uma pessoa, à hora h (trocos: ver `pessoa`)
  function instante(g, h) {
    const tr = g.trocos; let i = 0; while (i < tr.length - 1 && h >= tr[i].fim) i++;
    const faz = (a) => { const s = Math.max(0, h - a.ini); if (!a.d) return GESTOS[a.gesto](s, g.sem); const m = lim(s / (a.fim - a.ini)) * a.d; return g.nadador ? GESTOS.nada(h, g.sem) : passada(m, a.corre, a.maos); };
    const a = tr[i], ant = tr[i - 1] || (g.ciclo ? tr[tr.length - 2] : null), u = a.d ? lim((h - a.ini) / (a.fim - a.ini)) : 0;
    let p = faz(a), rumo = a.rumo;
    if (ant && h - a.ini < 0.3) {
      const q = suave((h - a.ini) / 0.3), b = g.nadador ? p : ant.d ? passada(ant.d, ant.corre, ant.maos) : GESTOS[ant.gesto](Math.max(0, ant.fim - ant.ini), g.sem);
      p = p.map((v, k) => b[k] + (v - b[k]) * q); let d = (rumo - ant.rumo) % 360; if (d > 180) d -= 360; if (d < -180) d += 360; rumo = ant.rumo + d * q;
    }
    return { x: a.p[0] + (a.q[0] - a.p[0]) * u, y: a.p[1] + (a.q[1] - a.p[1]) * u, z: a.p[2] + (a.q[2] - a.p[2]) * u, rumo: rumo * Math.PI / 180, p };
  }

  // Põe os ossos de toda a gente no sítio. Devolve a função que o faz a cada instante.
  function anima(T, gente, grupos) {
    const OSSOS = ['raiz', 'tronco', 'cabeca', 'carga', 'maoD', ...['braco', 'ante', 'coxa', 'perna', 'pe'].flatMap(o => [o + 'D', o + 'E'])];
    gente.forEach(g => OSSOS.forEach(o => { grupos[g.id + o] = new T.Matrix4(); }));
    for (const o of ['cao', 'caoCabeca', 'caoRabo', 'caoP0', 'caoP1', 'caoP2', 'caoP3', 'bola']) grupos[o] = new T.Matrix4();
    const A = new T.Matrix4(), B = new T.Matrix4(), v = () => new T.Vector3(), a = v(), b = v(), j = v(), dir = v(), lado = v(), frente = v(), ex = v(), ez = v(), eixo = v(), Eu = new T.Euler();
    // osso de p para q, com o y para p; `zz` é o lado para onde olha
    const osso = (m, p, q, zz) => { eixo.copy(p).sub(q).normalize(); ex.copy(eixo).cross(zz); if (ex.lengthSq() < 1e-5) ex.set(1, 0, 0); ex.normalize(); ez.copy(ex).cross(eixo); m.makeBasis(ex, eixo, ez).setPosition((p.x + q.x) / 2, (p.y + q.y) / 2, (p.z + q.z) / 2); };
    // dois ossos de comprimentos l1 e l2 de `a` até `b`; o joelho (ou cotovelo) `j` dobra para `polo`
    const dobra = (l1, l2, polo) => {
      dir.copy(b).sub(a); const d = lim(dir.length(), 0.08, l1 + l2 - 0.002); dir.normalize(); b.copy(a).addScaledVector(dir, d);
      const c = (l1 * l1 + d * d - l2 * l2) / (2 * l1 * d); lado.copy(polo).addScaledVector(dir, -polo.dot(dir)).normalize();
      j.copy(a).addScaledVector(dir, l1 * c).addScaledVector(lado, l1 * Math.sqrt(Math.max(0, 1 - c * c)));
    };
    const Z = new T.Vector3(0, 0, 1), polo = v();
    return (t, seg) => {
      for (const g of gente) {
        if (t < g.de - 0.05 || t > g.ate + 0.5) continue;
        let h = g.ciclo ? (((seg + g.fase) % g.ciclo) + g.ciclo) % g.ciclo : t;
        const i = instante(g, h), p = i.p, G0 = (o) => grupos[g.id + o], raiz = G0('raiz');
        raiz.makeRotationY(i.rumo).scale(ex.set(g.k, g.k, g.k)).setPosition(i.x, i.y, i.z);
        const tr = A.makeRotationFromEuler(Eu.set(p[2], p[3], p[4])).setPosition(0, p[0], p[1]);
        G0('tronco').multiplyMatrices(raiz, tr);
        // cabeça: compensa a inclinação do tronco para continuar a olhar em frente
        B.makeRotationFromEuler(Eu.set(p[6] - p[2] * 0.75, p[5] - p[3] * 0.6, 0)).setPosition(0, 0.53, 0.01); G0('cabeca').multiplyMatrices(G0('tronco'), B);
        for (const q of [-1, 1]) {
          const L = q < 0 ? 'D' : 'E', m = q < 0 ? 7 : 10, pe = q < 0 ? 13 : 16;
          a.set(q * 0.2, 0.465, 0).applyMatrix4(tr); b.set(p[m], p[m + 1], p[m + 2]); dobra(0.29, 0.3, polo.set(q * 0.55, -0.7, -0.6));
          osso(G0('braco' + L), a, j, Z); G0('braco' + L).premultiply(raiz); osso(G0('ante' + L), j, b, Z); G0('ante' + L).premultiply(raiz);
          if (q < 0) { G0('maoD').makeTranslation(b.x, b.y, b.z).premultiply(raiz); }
          a.set(q * 0.095, -0.02, 0).applyMatrix4(tr); b.set(p[pe], p[pe + 1], p[pe + 2]); dobra(0.42, 0.42, polo.set(q * 0.12, 0.1, 1));
          osso(G0('coxa' + L), a, j, Z); G0('coxa' + L).premultiply(raiz); osso(G0('perna' + L), j, b, Z); G0('perna' + L).premultiply(raiz);
          // o pé dobra com a perna quando ela vai para trás
          const ergue = Math.atan2(j.z - b.z, j.y - b.y); B.makeRotationX(Math.max(0, ergue) * 0.8).setPosition(b.x, b.y, b.z); G0('pe' + L).multiplyMatrices(raiz, B);
        }
        G0('carga').makeTranslation((p[7] + p[10]) / 2, (p[8] + p[11]) / 2, (p[9] + p[12]) / 2).premultiply(raiz);
      }
      if (gente.crianca && t > gente.crianca.de - 0.05) {
        const c = gente.crianca, em2 = (s) => instante(c, (((seg + s) % c.ciclo) + c.ciclo) % c.ciclo), f = em2(-1.5), bo = em2(0.5), fa = seg * 13, m = grupos.cao;
        m.makeRotationY(f.rumo).setPosition(f.x, f.y + 0.04 * Math.abs(Math.sin(fa)), f.z); m.multiply(B.makeRotationX(0.07 * Math.sin(fa)));
        grupos.caoCabeca.multiplyMatrices(m, B.makeTranslation(0, 0.54, 0.34)); grupos.caoRabo.multiplyMatrices(m, B.makeRotationFromEuler(Eu.set(-0.7, 0, 0.5 * Math.sin(seg * 17))).setPosition(0, 0.5, -0.3));
        for (let k = 0; k < 4; k++) grupos['caoP' + k].multiplyMatrices(m, B.makeRotationX(0.75 * Math.sin(fa + (k < 2 ? 0 : 2.4) + (k % 2) * 0.7)).setPosition(k % 2 ? 0.08 : -0.08, 0.36, k < 2 ? 0.2 : -0.22));
        grupos.bola.makeRotationFromEuler(Eu.set(seg * 9, bo.rumo, 0)).setPosition(bo.x + 0.15, 0.12 + 0.35 * Math.abs(Math.sin(seg * 3.1)), bo.z);
      }
    };
  }


  // ── MATERIAIS ────────────────────────────────────────────────────────────────
  // O material normal do Three.js com três acrescentos: textura por cálculo (sem
  // imagens), luz interior ao anoitecer e o estado "desenho" (linhas brancas).
  // ── TERRENO: o que se vê ao sair das nuvens (pedido do dono, 2027-01-02) ─────
  // Campos, estrada, árvores e casas vizinhas à volta do lote, e a erva do próprio lote até a
  // escavadora a tirar. O chão é um plano só: as cores vêm de um mapa pintado aqui (CAMPO
  // metros de lado); a estrada, o passeio e o grão fazem-se no material. Não há árvores à
  // frente, entre a câmara e a casa.
  const CAMPO = 430;
  const naEstrada = (x, z) => { const q = z - 0.0006 * x * x; return q > 8.2 && q < 19; };
  // pouco = sem placa gráfica: só as árvores de perto, sem folhas soltas
  function campo(leve, pouco) {
    const copas = [], cubos = [], ramos = [], sombras = [], telhado = 0.5, ja = { t: -9, d: 0.1, modo: 'surge', fd: 0 };
    const tom = (x, z, v) => v * (1 - 0.4 * lim((Math.hypot(x, z) - 20) / 55));
    const cubo = (x, y, z, l, h, e, cor, o) => cubos.push({ c: [x, y, z], s: [l, h, e], cor, ...ja, n: cubos.length, tom: tom(x, z, 1), ...o });
    const arvore = (x, z, l, cor, sai) => {
      if (pouco && Math.hypot(x, z) > 42) return;
      const k = copas.length, h = l * (0.85 + 0.3 * acaso(k + 2)), base = sai ? 0 : l * 0.32, o = { cor, tex: TEX.folha, ...ja, ...(sai ? { sai, saiD: 0.25 } : {}) };
      copas.push({ c: [x, base + h * 0.5, z], s: [l, h, l], ...o, n: k, rot: [0, k * 1.3, 0], tom: tom(x, z, 0.75 + 0.4 * acaso(k + 5)) });
      if (!leve && l > 2) for (const [a, b] of [[1, 0.1], [-0.7, 0.75], [-0.3, -0.9]]) copas.push({ c: [x + a * l * 0.3, base + h * (0.34 + 0.2 * acaso(k + a * 9)), z + b * l * 0.3], s: [l * 0.7, h * 0.66, l * 0.7], ...o, n: copas.length, rot: [0, k + a, 0], tom: tom(x, z, 0.65 + 0.4 * acaso(k + b * 7)) });
      // as mais próximas têm folhas soltas à volta da copa
      if (!pouco && Math.hypot(x, z) < (leve ? 30 : 50)) for (let i = 0, n = Math.round(l * h * (sai ? 16 : leve ? 6 : 11)); i < n; i++) {
        const j = ramos.length, v = 1 - 1.7 * (i + 0.5) / n, a = i * 2.39996 + acaso(j), r = Math.sqrt(1 - v * v), q = [r * Math.cos(a), v, r * Math.sin(a)], f = 0.46 + 0.14 * acaso(j + 5), g = (sai ? 0.34 : 0.62) * (0.75 + 0.6 * acaso(j + 7));
        const d = [q[0] + (acaso(j + 1) - 0.5) * 0.7, q[1] + 0.25, q[2] + (acaso(j + 2) - 0.5) * 0.7], m = Math.hypot(...d);
        ramos.push({ c: [x + q[0] * l * f, base + h * 0.5 + q[1] * h * f, z + q[2] * l * f], s: [g, g, g], ...o, tex: TEX.folhinha, n: j, tom: tom(x, z, 0.72 + 0.5 * acaso(j + 4)), rot: [Math.atan2(d[2], d[1]), (acaso(j + 6) - 0.5) * 1.4, -Math.asin(lim(d[0] / m, -1, 1))] });
      }
      if (!sai) { cubo(x, base * 0.6, z, l * 0.1, base * 1.5, l * 0.1, COR.tronco); sombras.push([x, z, l, h + base]); }
    };
    // casas da vizinhança: corpo, telhado de duas águas e janelas que se acendem ao anoitecer
    for (const [x, z, l, e, h, cor] of [[36, -3, 11, 8, 5.6, COR.reboco], [22, -40, 12, 8, 3.2, 0xe9dcc2], [-30, -46, 10, 8, 5.6, COR.reboco], [58, -22, 12, 9, 3.2, COR.reboco], [-62, -18, 11, 8, 3.2, 0xefe3d0], [44, 33, 12, 9, 5.6, COR.reboco], [-4, -66, 13, 8, 3.2, COR.reboco]]) {
      cubo(x, h / 2, z, l, h, e, cor);
      const sobe = e / 2 * Math.tan(telhado), ag = (e / 2 + 0.55) / Math.cos(telhado);
      for (const q of [-1, 1]) cubo(x, h + sobe / 2 + 0.06, z + q * (e / 4 + 0.12), l + 0.9, 0.2, ag, 0xa9573a, { rot: [q * telhado, 0, 0], tex: TEX.barro });
      for (let i = 0; i < 4; i++) cubo(x, h + sobe * (i + 0.5) / 4, z, l - 0.02, sobe / 4 + 0.01, e * (1 - (i + 0.8) / 4), cor);
      cubo(x + l * 0.28, h + sobe + 0.2, z - 0.8, 0.7, 1.5, 0.7, cor);
      for (let a = 1.5; a < h; a += 2.6) for (let i = 0; i < 3; i++) for (const q of [-1, 1]) cubo(x + (i - 1) * l * 0.3, a, z + q * e / 2, 1.2, 1.25, 0.08, 0x46505e, { brilho: (i + q + a * 3 | 0) % 3 ? 0 : 5, tex: TEX.lacado });
      sombras.push([x, z, l, h + sobe, e]);
    }
    // olival em filas, atrás e à esquerda; árvores soltas à direita, atrás e nas beiras
    for (let i = 0; i < 9; i++) for (let k = 0; k < 7; k++) { const x = -19 - i * 6.4 + 1.2 * acaso(i * 9 + k), z = -17 - k * 6.4 + 1.2 * acaso(i + k * 13); if (acaso(i * 31 + k * 7) > 0.2 && Math.hypot(x + 30, z + 46) > 10 && Math.hypot(x, z) < 72) arvore(x, z, 2.6 + 1.1 * acaso(i + k * 3), COR.oliveira); }
    for (const [x, z, l] of [[17, -13, 4.6], [20.5, -17, 5.4], [16.5, -20, 3.8], [25.5, -12, 4], [27, 5, 3.6], [44, 6, 4.4], [46, -8, 5.2], [33, -16, 5.4], [38, -28, 4.8], [10, -24, 5], [3, -27, 4.2], [-5, -23, 4.6], [-12, -29, 3.9], [12, -35, 4.4], [31, -47, 5.6], [14, -52, 5], [-16, -58, 5.4], [50, -38, 5.8], [66, -8, 5], [-18, -4, 3.4], [-20, 4, 4.2], [-26, -8, 4.6], [-46, -4, 5.4], [-52, 4, 4.4], [-38, 3, 3.6], [-70, 2, 5.2], [56, 24, 5], [34, 24, 4.2], [60, 40, 5.4], [30, 44, 4.8]]) arvore(x, z, l, acaso(x * 3 + z) > 0.5 ? 0x4d6d35 : COR.sebe);
    // mato no lote, que sai quando se começa a desenhar a planta
    for (const [x, z, l] of [[-10.5, -6.6, 1.5], [-9.4, 0.4, 1], [-3.2, -3.1, 1.2], [3.6, 5.6, 1.3], [9.3, -6.4, 1.6], [10.6, 4.6, 1], [-4.6, 6.1, 0.9], [1.4, -7.4, 1.1]]) arvore(x, z, l, l > 1.1 ? COR.sebe : 0x7c8a48, em(P, 0.02 + 0.006 * (x + 13)));
    return { copas, cubos, ramos, sombras };
  }
  // O mapa das cores: campos cercados de sebes, um caminho de terra e as sombras das árvores e das casas
  function pintaCampo(T, sombras, leve, estrada) {
    const n = leve && !estrada ? 1024 : 2048, tela = document.createElement('canvas'), g = tela.getContext('2d'), M = CAMPO / 2; tela.width = tela.height = n; g.scale(n / CAMPO, n / CAMPO); g.translate(M, M);
    const TONS = ['#6b7d40', '#5b7338', '#82884a', '#a7965c', '#b9a66c', '#8b6f4e', '#50683a', '#98924f', '#75803f'];
    let s = 1;
    const parte = (x0, x1, z0, z1) => {
      const w = x1 - x0, h = z1 - z0, k = s++;
      if (w > 62 || h > 62 || (Math.min(w, h) > 34 && acaso(k) > 0.45)) { const q = 0.36 + 0.28 * acaso(k + 50); if (w > h) { parte(x0, x0 + w * q, z0, z1); parte(x0 + w * q, x1, z0, z1); } else { parte(x0, x1, z0, z0 + h * q); parte(x0, x1, z0 + h * q, z1); } return; }
      g.fillStyle = TONS[Math.floor(acaso(k + 9) * TONS.length)]; g.fillRect(x0, z0, w, h);
      if (acaso(k + 21) > 0.35) { g.fillStyle = `rgba(40,34,18,${0.1 + 0.14 * acaso(k + 3)})`; const e = 1.6 + 1.6 * acaso(k + 33), deitado = acaso(k + 44) > 0.5; for (let v = 0; v < (deitado ? h : w); v += e) deitado ? g.fillRect(x0, z0 + v, w, e * 0.42) : g.fillRect(x0 + v, z0, e * 0.42, h); }
      // sebes: manchas seguidas ao longo das beiras
      g.fillStyle = '#3f5629'; for (let v = 0; v < w + h; v += 1.1) { const b = acaso(k * 7 + v); if (b < 0.16) continue; const [a, c] = v < w ? [x0 + v, z0] : [x0, z0 + v - w]; g.beginPath(); g.arc(a + b * 0.5, c + b * 0.4, 0.6 + 0.75 * b, 0, 7); g.fill(); }
    };
    g.save(); g.rotate(-0.09); parte(-M * 1.2, M * 1.2, -M * 1.2, M * 1.2); g.restore();
    // caminho de terra, e o prado onde fica o lote
    g.strokeStyle = '#a58a62'; g.lineWidth = 3.4; g.beginPath(); g.moveTo(-26, 17); g.bezierCurveTo(-34, 60, -12, 90, -40, M); g.moveTo(50, 9); g.bezierCurveTo(58, -40, 40, -80, 70, -M); g.stroke();
    g.fillStyle = '#7d8745'; g.beginPath(); g.roundRect ? g.roundRect(-15.5, -11.5, 31, 21, 1) : g.rect(-15.5, -11.5, 31, 21); g.fill();
    // o sol vem da frente e da direita: as sombras caem para trás e para a esquerda
    for (const [x, z, l, h, e] of sombras) {
      g.fillStyle = 'rgba(16,24,12,.3)';
      if (e) { const a = -0.62 * h * 0.8, b = -0.81 * h * 0.8; g.beginPath(); g.moveTo(x + l / 2, z - e / 2); g.lineTo(x + l / 2 + a, z - e / 2 + b); g.lineTo(x - l / 2 + a, z - e / 2 + b); g.lineTo(x - l / 2 + a, z + e / 2 + b); g.lineTo(x - l / 2, z + e / 2); g.lineTo(x - l / 2, z - e / 2); g.fill(); g.fillStyle = 'rgba(16,24,12,.2)'; g.fillRect(x - l / 2 - 1, z - e / 2 - 1, l + 2, e + 2); }
      else { g.strokeStyle = g.fillStyle; g.lineCap = 'round'; g.lineWidth = l * 0.92; g.beginPath(); g.moveTo(x - 0.16 * h, z - 0.21 * h); g.lineTo(x - 0.44 * h, z - 0.57 * h); g.stroke(); }
    }
    // ao longe, onde já não há árvores a sério, ficam pintadas
    for (let i = 0; i < 420; i++) { const a = i * 2.39996, d = 82 + 132 * Math.sqrt(acaso(i + 600)), x = d * Math.cos(a), z = d * Math.sin(a), l = 1.8 + 2.2 * acaso(i + 700); if (naEstrada(x, z)) continue; g.fillStyle = 'rgba(16,24,12,.4)'; g.beginPath(); g.arc(x - l * 0.5, z - l * 0.65, l, 0, 7); g.fill(); g.fillStyle = ['#40592b', '#4c6634', '#63794a'][i % 3]; g.beginPath(); g.arc(x, z, l, 0, 7); g.fill(); g.fillStyle = 'rgba(190,205,130,.16)'; g.beginPath(); g.arc(x + l * 0.25, z + l * 0.3, l * 0.55, 0, 7); g.fill(); }
    // a estrada faz-se no material, menos sem placa gráfica, onde fica já pintada
    if (estrada) for (const [dz, e, cor, traco] of [[0, 9.4, '#8f8d88', []], [0, 6.6, '#4b4d52', []], [-3.35, 0.2, '#b5b3ae', []], [3.35, 0.2, '#b5b3ae', []], [0, 0.16, '#cfcfcf', [3, 3]]]) {
      g.strokeStyle = cor; g.lineWidth = e; g.lineCap = 'butt'; g.setLineDash(traco); g.beginPath();
      for (let x = -M; x <= M; x += 5) g.lineTo(x, 13.7 + dz + 0.0006 * x * x); g.stroke();
    }
    const tex = new T.CanvasTexture(tela); tex.colorSpace = T.SRGBColorSpace; tex.anisotropy = estrada ? 1 : 8; return tex;
  }
  // O terreno sem placa gráfica: a mesma imagem, sem contas de luz nem de grão
  const campoSimples = (T) => new T.ShaderMaterial({
    transparent: true, uniforms: { uCampo: comum.uCampo, uTerra: comum.uTerra, uLuzC: comum.uLuzC },
    vertexShader: 'varying vec2 m; void main() { m = vec2(position.x, -position.y); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
    fragmentShader: `varying vec2 m; uniform sampler2D uCampo; uniform vec3 uTerra; uniform float uLuzC;
      void main() {
        if (uTerra.z > 0. && abs(m.x) < 13. && abs(m.y) < 9. && length(m - vec2(1., 3.)) / 17. < uTerra.z * 1.25) discard;
        float d = length(m * vec2(.94, 1.)), a = 1. - smoothstep(mix(52., 150., uTerra.x), mix(108., 214., uTerra.x), d); if (a < .01) discard;
        vec3 c = texture2D(uCampo, vec2(m.x, -m.y) / ${CAMPO}. + .5).rgb * mix(.5 + .5 * (1. - smoothstep(18., 74., d)), .8, uTerra.x) * uLuzC;
        gl_FragColor = vec4(mix(c, c * .2 + vec3(.006, .017, .055), uTerra.y), a);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  // uTerra: [acabado de sair das nuvens, planta por cima, erva tirada do lote]
  const NO_CAMPO = `
            vec2 m = vMun.xz; float z = m.y - .0006 * m.x * m.x, f = fwidth(z) + .02;
            float n1 = ruido(vec3(m * .13, 1.)), n2 = ruido(vec3(m * .9, 2.)), n3 = ruido(vec3(m * 6.5, 3.)), lote = step(abs(m.x), 13.) * step(abs(m.y), 9.);
            if (lote > .5 && uTerra.z > 0. && length(m - vec2(1., 3.)) / 17. + .22 * (n2 - .5) < uTerra.z * 1.25) discard;
            vec3 c = texture2D(uCampo, vec2(m.x, -m.y) / ${CAMPO}. + .5).rgb * (.5 + .46 * n1 + .32 * n2 + .3 * n3 * mix(.4, 1., perto)) * vec3(.94, 1., .86);
            c = mix(c, vec3(.27, .2, .12) * (.7 + .6 * n3), smoothstep(.55, .95, .55 * n2 + .45 * n1) * .4);
            vec3 asf = vec3(.07, .073, .08) * (.75 + .3 * n1 + .35 * n3), pd = vec3(.33, .32, .3) * (.8 + .3 * n2) * mix(.72, 1., smoothstep(0., .05 + f, .6 - abs(mod(m.x, 1.2) - .6)));
            asf = mix(asf, vec3(.62), (1. - smoothstep(.07, .07 + f, abs(z - 13.7))) * step(fract(m.x / 6.), .5) * .8);
            pd = mix(pd, vec3(.5, .49, .47), (1. - smoothstep(.09, .09 + f, abs(abs(z - 13.7) - 3.35))) * .7);
            c = mix(c, pd, smoothstep(9. - f, 9. + f, z) * (1. - smoothstep(18.4 - f, 18.4 + f, z)));
            c = mix(c, asf, 1. - smoothstep(3.3 - f, 3.3 + f, abs(z - 13.7)));
            c *= mix(.5 + .5 * (1. - smoothstep(18., 74., length(m))), .8, uTerra.x);   // a luz fica na obra
            diffuseColor.rgb = mix(c, c * .2 + vec3(.006, .017, .055), uTerra.y);
            campoA = 1. - smoothstep(mix(52., 150., uTerra.x), mix(108., 214., uTerra.x), length(m * vec2(.94, 1.)));`;

  const comum = { uLuz: { value: 0 }, uRaioX: { value: 0 }, uTempo: { value: 0 }, uZona: { value: [0, 0, 0, 0] }, uCont: { value: null }, uTela: { value: [1, 1, 0] }, uTerra: { value: [0, 0, 0] }, uCampo: { value: null }, uLuzC: { value: 1 }, uFrente: { value: [0, 1, 0] } };   // uZona: [atividade, força, a anterior, força]
  // `recorta`: aparece por grão e tem folhas soltas; só para pessoas, carro e folhagem,
  // porque um material com recortes obriga a pintar também o que está tapado.
  function veste(mat, opacidade, recorta, noCampo) {
    mat.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, comum);
      s.vertexShader = s.vertexShader
        .replace('#include <common>', `#include <common>
          attribute vec4 aFixo; attribute float aFant; uniform vec3 uFrente;
          varying vec3 vLoc, vMeia, vNl, vMun; varying vec4 vFixo; varying float vFant;`)
        .replace('#include <begin_vertex>', `#include <begin_vertex>
          vec3 esc = vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz));
          vLoc = position * esc; vMeia = esc * .5; vNl = abs(normal); vFixo = aFixo; vFant = aFant;
          // as árvores e as casas que ficariam entre a câmara e a casa encolhem até desaparecer
          vec2 sitio = instanceMatrix[3].xz;
          if (uFrente.z > 0. && (abs(sitio.x) > 13.2 || abs(sitio.y) > 9.2)) transformed *= 1. - uFrente.z * smoothstep(0., 3., dot(sitio, uFrente.xy)) * (1. - smoothstep(15., 19., abs(sitio.x * uFrente.y - sitio.y * uFrente.x)));
          vMun = (modelMatrix * instanceMatrix * vec4(position, 1.)).xyz;`);
      s.fragmentShader = s.fragmentShader
        .replace('#include <common>', `#include <common>
          uniform float uLuz, uRaioX, uTempo; uniform vec4 uZona; uniform sampler2D uCont; uniform vec3 uTela; ${noCampo ? 'uniform sampler2D uCampo; uniform vec3 uTerra;' : ''}
          varying vec3 vLoc, vMeia, vNl, vMun; varying vec4 vFixo; varying float vFant;
          float hx(vec3 p) { p = fract(p * vec3(.1031, .1030, .0973)); p += dot(p, p.yxz + 33.33); return fract((p.x + p.y) * p.z); }
          float ruido(vec3 p) {
            vec3 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
            return mix(mix(mix(hx(i), hx(i + vec3(1,0,0)), f.x), mix(hx(i + vec3(0,1,0)), hx(i + vec3(1,1,0)), f.x), f.y),
                       mix(mix(hx(i + vec3(0,0,1)), hx(i + vec3(1,0,1)), f.x), mix(hx(i + vec3(0,1,1)), hx(i + vec3(1,1,1)), f.x), f.y), f.z);
          }`)
        .replace('#include <color_fragment>', `#include <color_fragment>
          ${recorta ? 'if (vFant < -.002 && hx(vec3(floor(gl_FragCoord.xy), 3.)) < -vFant) discard;' : ''}
          float tx = vFixo.x, campoA = 1.; vec3 agua = vec3(0.);
          // alt: relevo em metros, que mais abaixo inclina a luz; ao longe apaga-se para não cintilar
          float alt = 0., perto = clamp(.03 / max(length(fwidth(vMun)), 1e-4), 0., 1.);
          vec2 uvM = vNl.x > .5 ? vMun.zy : vNl.y > .5 ? vMun.xz : vMun.xy;
          if (tx < .5) {                      // reboco e tinta: manchas muito leves nas peças grandes
            if (max(vMeia.x, max(vMeia.y, vMeia.z)) > .7) { float m = ruido(vMun * .8) * .55 + ruido(vMun * 3.3) * .3; diffuseColor.rgb *= .94 + .11 * m; alt = .0016 * ruido(vMun * 38.); }
          } else if (tx < 1.5) {              // madeira: veio ao longo do lado maior
            vec3 e = vMeia.x > max(vMeia.y, vMeia.z) ? vec3(.5, 9., 9.) : vMeia.y > vMeia.z ? vec3(9., .5, 9.) : vec3(9., 9., .5);
            vec3 w = vLoc * e + vFixo.z * 91.; float v = ruido(w), fio = ruido(w * vec3(3.7, 3.7, 3.7)) * .6 + ruido(w * 8.3) * .4;
            diffuseColor.rgb *= .78 + .3 * v + .2 * vFixo.z; diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(.66, .54, .44), smoothstep(.5, .85, fio) * .6 * perto); alt = .0022 * fio;
          } else if (tx > 1.5 && tx < 2.5) {  // betão
            float po = smoothstep(.68, .92, ruido(vMun * 34.)) * perto; diffuseColor.rgb *= (.84 + .16 * ruido(vMun * .9 + vFixo.z * 31.) + .1 * ruido(vMun * 6.)) * (1. - .2 * po); alt = .0022 * ruido(vMun * 15.) - .0012 * po;
          } else if (tx > 2.5 && tx < 3.5) {  // pedra em fiadas
            float fi = floor(uvM.y / .24), de = hx(vec3(fi, 3., 1.)) * 5., lg = .55 + .5 * hx(vec3(fi, 1., 7.));
            vec2 q = vec2(fract(uvM.x / lg + de) * lg, fract(uvM.y / .24) * .24);
            float tom = hx(vec3(fi, floor(uvM.x / lg + de), 5.)), ju = min(min(q.x, lg - q.x), min(q.y, .24 - q.y));
            float gr = ruido(vMun * 9.) * .6 + ruido(vMun * 27.) * .4, cz = hx(vec3(floor(uvM.x / lg + de), fi, 9.));
            diffuseColor.rgb *= mix(mix(vec3(.72, .74, .78), vec3(1.16, 1.02, .84), cz), vec3(1.), .25) * (.66 + .5 * tom) * mix(.38, 1., smoothstep(.0, .026, ju)) * (.78 + .42 * gr); alt = .02 * smoothstep(0., .035, ju) * (.6 + .6 * tom) + .011 * gr;
          } else if (tx > 3.5 && tx < 4.5) {  // relva e folhagem
            float m = ruido(vMun * .7) * .6 + ruido(vMun * 2.3) * .4, fn = ruido(vMun * vec3(24., 4., 24.)); diffuseColor.rgb *= mix(vec3(.62, .72, .5), vec3(1.12, 1.04, .72), m) * (.62 + .62 * fn); alt = .02 * fn;
          } else if (tx > 4.5 && tx < 5.5) {  // água da piscina
            vec2 w = vMun.xz * 3.1; float s = 0.;
            for (int i = 0; i < 3; i++) { w += vec2(sin(w.y * 1.7 + uTempo * .9 + float(i)), cos(w.x * 1.5 - uTempo * .7)) * .45; s += abs(sin(w.x + w.y)); }
            float ca = pow(1. - s / 3., 2.2);
            alt = .016 * (sin(w.x * .9) + sin(w.y * 1.1)) + .006 * sin(w.x * 3.1 + w.y * 2.3); vec2 lj = abs(fract(vMun.xz / .42 + .035 * vec2(sin(w.x), cos(w.y))) - .5); diffuseColor.rgb = mix(diffuseColor.rgb * (.82 - .16 * smoothstep(.455, .49, max(lj.x, lj.y)) * perto), vec3(.55, .95, 1.), ca * .5);
            agua = vec3(.05, .5, .62) * (.18 + 1.1 * uLuz) * (.7 + 1.1 * ca);
          } else if (tx > 5.5 && tx < 6.5) {  // terra em camadas
            float c = vMun.y + .12 * ruido(vec3(vMun.xz * .7, 1.));
            float pe = smoothstep(.6, .95, ruido(vMun * 15.)); diffuseColor.rgb *= .6 + .34 * ruido(vMun * 2.2) + .3 * ruido(vMun * 12.); diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.3, .25, .2), pe * .42 * perto); alt = .045 * ruido(vMun * 4.) + .018 * ruido(vMun * 13.) + .004 * pe;
            if (vNl.y < .5) diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(1.35, 1.25, 1.12), smoothstep(-.42, -.5, c) * .8);
          } else if (tx > 6.5 && tx < 7.5) {  // painel solar
            vec2 g = abs(fract(vLoc.xz / vec2(.28, .28)) - .5); diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.35, .42, .55), smoothstep(.46, .49, max(g.x, g.y)) * .55);
          } else if (tx > 7.5 && tx < 8.5) {  // colete refletor
            float b = step(abs(vLoc.y + .05), .026) + step(abs(vLoc.y + .15), .026) + step(abs(abs(vLoc.x) - .105), .024) * step(-.05, vLoc.y);
            diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.8, .84, .86), min(b, 1.));
          } else if (tx > 8.5 && tx < 9.5) {  // quadro
            vec3 c = mix(vec3(.1, .2, .34), vec3(.9, .82, .68), smoothstep(.38, .56, ruido(vLoc * 2.4 + vFixo.z * 50.)));
            diffuseColor.rgb *= mix(c, vec3(.72, .28, .14), smoothstep(.6, .68, ruido(vLoc * 3.3 + 9. + vFixo.z * 20.)));
          } else if (tx > 10.5 && tx < 11.5) { // tijolo e azulejo miúdos
            float fi = floor(uvM.y / .1); vec2 q = vec2(fract(uvM.x / .25 + .5 * mod(fi, 2.)) * .25, fract(uvM.y / .1) * .1);
            float ju = min(min(q.x, .25 - q.x), min(q.y, .1 - q.y)); diffuseColor.rgb *= mix(.62, .84 + .3 * hx(vec3(fi, floor(uvM.x / .25 + .5 * mod(fi, 2.)), 2.)), smoothstep(.0, .012, ju)) * (.9 + .2 * ruido(vMun * 20.)); alt = .008 * smoothstep(0., .014, ju);
          } else if (tx > 11.5 && tx < 12.5) { // tecido
            diffuseColor.rgb *= .86 + .24 * ruido(vLoc * 7. + vFixo.z * 20.); alt = .004 * ruido(vLoc * 26. + vFixo.z * 20.);
          } else if (tx > 12.5 && tx < 13.5) { // lume e brasas
            float c = ruido(vLoc * 13. + vec3(0., -uTempo * 1.6, uTempo * .7)); agua = vec3(1., .3, .05) * (.15 + 1.5 * c * c) * (.5 + uLuz);
          } else if (tx > 13.5 && tx < 14.5) { // ecrã ligado
            agua = diffuseColor.rgb * (.2 + .5 * uLuz);
          } else if (tx > 14.5 && tx < 15.5) { // cara
            vec2 o = vec2(abs(vLoc.x) - vMeia.x * .42, vLoc.y - vMeia.y * .1); float fr = step(0., vLoc.z);
            float tr = max(step(length(o), vMeia.x * .16), step(abs(o.x), vMeia.x * .22) * step(abs(o.y - vMeia.y * .2), vMeia.y * .045));
            tr = max(tr, step(abs(vLoc.x), vMeia.x * .32) * step(abs(vLoc.y + vMeia.y * .48), vMeia.y * .05) * .7); diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.09, .05, .04), tr * fr * .85);
          } else if (tx > 24.5) {              // o campo à volta do lote
            ${noCampo ? NO_CAMPO : ''}
          } else if (tx > 23.5) {              // erva: mais escura junto à terra
            diffuseColor.rgb *= mix(.5, 1.28, smoothstep(-.5, .6, vLoc.y / max(vMeia.y * 2., .01))) * (.8 + .4 * vFixo.z);
          } else if (tx > 22.5) {              // folhas soltas
            diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(1.35, 1.22, .7), step(.72, vFixo.z) * .6) * mix(.5, 1.3, smoothstep(.02, .9, length(vLoc) / max(vMeia.y * 2., .01)));
          } else if (tx > 21.5) {              // godo: seixos do telhado
            float g1 = ruido(vMun * 17.), g2 = ruido(vMun * 31.); diffuseColor.rgb *= mix(.9, .5 + .62 * g1 + .36 * g2, perto); alt = .02 * g1 + .01 * g2;
          } else if (tx > 20.5) {              // tijolo furado, com estrias
            float et = smoothstep(.1, .3, abs(fract(vLoc.y / .05) - .5)); diffuseColor.rgb *= (.78 + .3 * ruido(vMun * 11.) + .14 * ruido(vMun * 41.)) * mix(1., .86 + .14 * et, perto); alt = .005 * et;
          } else if (tx > 19.5) {              // luz verde que corre: cabo e wallbox
            float c = fract((vMun.z - vMun.y * .4) * 1.5 - uTempo * 1.3); agua = vec3(.08, 1., .42) * (.16 + 1.5 * smoothstep(.45, .95, c) * (1. - smoothstep(.95, 1., c))) * (.7 + .5 * uLuz);
          } else if (tx > 18.5) {              // chama do recuperador
            float y = vLoc.y / vMeia.y * .5 + .5, n = ruido(vec3(vLoc.x * 11., vLoc.y * 7. - uTempo * 2.8, uTempo * .6)) * .7 + ruido(vec3(vLoc.x * 26., vLoc.y * 15. - uTempo * 4.5, 3.)) * .3;
            float fl = smoothstep(.02, .42, n * 1.25 + .2 - y - pow(abs(vLoc.x / vMeia.x), 4.) * .5); agua = mix(vec3(1., .13, .01), vec3(1., .72, .24), smoothstep(.25, 1., fl * (1.25 - y))) * (fl * 1.5 + .05) * (.6 + .16 * uLuz);
          } else if (tx > 17.5) {              // folhagem: folhas soltas no contorno, sombra entre elas
            float f1 = ruido(vMun * 15.), f2 = ruido(vMun * 34. + 7.), bo = abs(dot(normalize(vNormal), normalize(vViewPosition)));
            ${recorta ? 'if (vFant < .5 && bo < .62 && f1 * .6 + f2 * .4 > .2 + bo * 1.05) discard;' : ''}
            diffuseColor.rgb *= (.42 + .62 * f1 + .5 * f2) * mix(.72, 1.12, smoothstep(-.5, .5, vLoc.y / max(.1, vMeia.y * 2.)));
          } else if (tx > 16.5) {              // calçada
            vec2 q = uvM / .15; vec2 c = floor(q); q = fract(q) * .15; float ju = min(min(q.x, .15 - q.x), min(q.y, .15 - q.y));
            diffuseColor.rgb *= mix(.5, .74 + .46 * hx(vec3(c, 4.)), smoothstep(.0, .025, ju)) * (.88 + .24 * ruido(vMun * 31.)); alt = .012 * smoothstep(0., .035, ju) + .004 * ruido(vMun * 40.);
          }
          // sombra de contacto: as paredes escurecem junto ao chão
          if (vNl.y < .5 && (tx < 3.5 || tx > 7.5)) diffuseColor.rgb *= mix(.8, 1., smoothstep(-.06, .5, vMun.y));`)
        .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
          if (tx > 4.5 && tx < 5.5) roughnessFactor = .08; else if (tx > 6.5 && tx < 7.5) roughnessFactor = .18; else if (tx > 9.5 && tx < 10.5) roughnessFactor = .1; else if (tx > 15.5 && tx < 16.5) roughnessFactor = .26; else if (tx > .5 && tx < 1.5) roughnessFactor = .62; else if (tx > 24.5) roughnessFactor = .97; else if (tx > 22.5) roughnessFactor = .7;`)
        .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
          if (tx > 22.5) normal = normalize(vNormal);   // folhas: a mesma luz dos dois lados
          else {
            vec3 pX = dFdx(-vViewPosition), pY = dFdy(-vViewPosition), r1 = cross(pY, normal), r2 = cross(normal, pX); float det = dot(pX, r1); vec2 dA = vec2(dFdx(alt), dFdy(alt)) * perto;
            normal = normalize(abs(det) * normal - sign(det) * (dA.x * r1 + dA.y * r2));
          }`)
        .replace('#include <aomap_fragment>', opacidade ? '' : `float oc = mix(1., texture2D(uCont, gl_FragCoord.xy * uTela.xy).x, uTela.z);
          reflectedLight.indirectDiffuse *= oc; reflectedLight.indirectSpecular *= oc; reflectedLight.directDiffuse *= mix(1., oc, .4);`)
        .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
          totalEmissiveRadiance += diffuseColor.rgb * vec3(1., .66, .34) * vFixo.y * uLuz + agua;`)
        .replace('#include <opaque_fragment>', `
          float ativ = floor(vFixo.w * .5 + .01), zn = uZona.y * step(abs(ativ - uZona.x), .5) + uZona.w * step(abs(ativ - uZona.z), .5);
          float fant = max(max(vFant, 0.), clamp(vFixo.w - 2. * ativ, 0., 1.) * uRaioX) * (1. - .75 * zn);
          vec3 fw = fwidth(vLoc), q3 = (vMeia - abs(vLoc)) + vNl * 1e3;
          vec3 l3 = 1. - smoothstep(fw * .6, fw * 1.7, q3); float traco = max(l3.x, max(l3.y, l3.z));
          if (max(vNl.x, max(vNl.y, vNl.z)) < .995) traco = 1. - smoothstep(.1, .45, abs(dot(normalize(vNormal), normalize(vViewPosition))));   // formas redondas: só o contorno
          outgoingLight = mix(outgoingLight, mix(vec3(.012, .03, .085), vec3(.62, .76, 1.), traco), fant);
          ${opacidade}
          // a atividade da vez acende-se a laranja; o resto da casa recua um pouco
          outgoingLight *= 1. - .42 * (uZona.y + uZona.w) * (1. - zn) * step(ativ, 62.);
          outgoingLight = mix(outgoingLight, mix(outgoingLight * vec3(1.05, .5, .17) + vec3(.8, .23, .02) * (.2 + .06 * sin(uTempo * 5.)), vec3(1.7, .82, .3), traco * .85), zn);
          #include <opaque_fragment>`);
    };
    mat.customProgramCacheKey = () => opacidade + !!recorta + !!noCampo;   // sem isto, o fumo e o vidro partilhavam o mesmo programa
    return mat;
  }

  // ── FORMAS (todas cabem num cubo de 1 m, como a caixa) ───────────────────────
  // sólido de revolução a partir do perfil [raio, y]; ponto repetido = aresta viva
  function torno(T, perfil, lados) {
    const pos = [], nor = [], idx = [], n = perfil.length;
    const seg = perfil.slice(1).map((b, i) => { const dr = b[0] - perfil[i][0], dy = b[1] - perfil[i][1], l = Math.hypot(dr, dy); return l < 1e-6 ? null : [dy / l, -dr / l]; });
    perfil.forEach(([r, y], i) => {
      const a = [seg[i - 1], seg[i]].filter(Boolean), nr = a.reduce((s, v) => s + v[0], 0), ny = a.reduce((s, v) => s + v[1], 0), l = Math.hypot(nr, ny) || 1;
      for (let k = 0; k <= lados; k++) { const g = k / lados * Math.PI * 2, c = Math.cos(g), q = Math.sin(g); pos.push(r * c, y, r * q); nor.push(nr / l * c, ny / l, nr / l * q); }
    });
    for (let i = 0; i + 1 < n; i++) if (seg[i]) for (let k = 0; k < lados; k++) { const a = i * (lados + 1) + k, b = a + lados + 1; idx.push(a, b, a + 1, a + 1, b, b + 1); }
    const g = new T.BufferGeometry(); g.setAttribute('position', new T.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new T.Float32BufferAttribute(nor, 3)); g.setIndex(idx); return g;
  }
  // caixa de cantos redondos: e=1 é uma esfera, perto de 0 é um cubo
  function almofadada(T, e, nu, nv) {
    const pos = [], nor = [], idx = [], p = (v, x) => Math.sign(v) * Math.pow(Math.abs(v), x), m = 2 - e;
    for (let i = 0; i <= nv; i++) for (let k = 0; k <= nu; k++) {
      const v = (i / nv - 0.5) * Math.PI, u = k / nu * Math.PI * 2, cv = Math.max(0, Math.cos(v)), sv = Math.sin(v), cu = Math.cos(u), su = Math.sin(u);
      pos.push(0.5 * p(cv, e) * p(cu, e), 0.5 * p(sv, e), 0.5 * p(cv, e) * p(su, e));
      const a = p(cv, m) * p(cu, m), b = p(sv, m), c = p(cv, m) * p(su, m), l = Math.hypot(a, b, c) || 1; nor.push(a / l, b / l, c / l);
    }
    for (let i = 0; i < nv; i++) for (let k = 0; k < nu; k++) { const a = i * (nu + 1) + k, b = a + nu + 1; idx.push(a, b, a + 1, a + 1, b, b + 1); }
    const g = new T.BufferGeometry(); g.setAttribute('position', new T.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new T.Float32BufferAttribute(nor, 3)); g.setIndex(idx); return g;
  }
  // carroçaria: secções arredondadas ao longo do carro [z, y de baixo, y de cima, meia
  // largura]; `fecha` estreita-as em cima, como nos vidros
  function casco(T, est, fecha, n) {
    const pos = [], idx = [], p = (v) => Math.sign(v) * Math.pow(Math.abs(v), 0.5), N = n + 1;
    est.forEach(([z, a, b, l]) => { for (let k = 0; k <= n; k++) { const u = k / n * Math.PI * 2, y = p(Math.sin(u)); pos.push(l * p(Math.cos(u)) * (1 - fecha * (y + 1) / 2), (a + b) / 2 + (b - a) / 2 * y, z); } });
    for (let i = 0; i + 1 < est.length; i++) for (let k = 0; k < n; k++) { const a = i * N + k, b = a + N; idx.push(a, a + 1, b, a + 1, b + 1, b); }
    [0, est.length - 1].forEach((i, q) => { const c = pos.length / 3; pos.push(0, (est[i][1] + est[i][2]) / 2, est[i][0]); for (let k = 0; k < n; k++) { const a = i * N + k; idx.push(...(q ? [c, a, a + 1] : [c, a + 1, a])); } });
    const g = new T.BufferGeometry(); g.setAttribute('position', new T.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals(); return g;
  }

  // folhas ou ervas soltas: cada lâmina é um losango dobrado que sai do centro (folhas) ou do chão (erva)
  function laminas(T, n, erva) {
    const pos = [], nor = [], idx = [];
    for (let i = 0; i < n; i++) {
      const g = i * 2.39996 + acaso(i + 40), ab = erva ? 0.12 + 0.5 * acaso(i + 50) : 0.25 + 1.05 * (i + 0.5) / n, c = erva ? 0.75 + 0.35 * acaso(i + 60) : 0.6 + 0.35 * acaso(i + 60), l = erva ? 0.055 : 0.15;
      const d = [Math.cos(g) * Math.sin(ab), Math.cos(ab), Math.sin(g) * Math.sin(ab)], w = [-Math.sin(g) * l, 0, Math.cos(g) * l], o = erva ? [0.3 * (acaso(i + 70) - 0.5), -0.5, 0.3 * (acaso(i + 80) - 0.5)] : [0, 0, 0], k = pos.length / 3, m = erva ? 0.35 : 0.5;
      const em = (q, h) => o.map((v, j) => v + d[j] * c * q + w[j] * h - (j === 1 ? 0.16 * q * q * c : 0));
      pos.push(...em(0, erva ? 1 : 0.1), ...em(0, erva ? -1 : -0.1), ...em(m, 1), ...em(m, -1), ...em(1, 0));
      const nx = [d[0] * 0.55, erva ? 1 : 0.8, d[2] * 0.55], t = Math.hypot(...nx); for (let j = 0; j < 5; j++) nor.push(nx[0] / t, nx[1] / t, nx[2] / t);
      idx.push(k, k + 2, k + 1, k + 1, k + 2, k + 3, k + 2, k + 4, k + 3);
    }
    const g = new T.BufferGeometry(); g.setAttribute('position', new T.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new T.Float32BufferAttribute(nor, 3)); g.setIndex(idx); return g;
  }

  // Sombras de contacto: a partir da profundidade da cena (desenhada antes, em pequeno)
  // mede-se quanto cada ponto está rodeado de outras peças. Os materiais opacos leem o
  // resultado e escurecem os cantos, as juntas e o que está debaixo de alguma coisa.
  function contacto(T, r, leve) {
    const alvoP = new T.WebGLRenderTarget(1, 1, { depthTexture: new T.DepthTexture(1, 1) }), cru = new T.WebGLRenderTarget(1, 1, { depthBuffer: false }), fim = new T.WebGLRenderTarget(1, 1, { depthBuffer: false });
    const comuns = { uProf: { value: alvoP.depthTexture }, uCru: { value: cru.texture }, uP: { value: new T.Matrix4() }, uPi: { value: new T.Matrix4() }, uPx: { value: [1, 1] } };
    const passo = (corpo) => new T.ShaderMaterial({ depthTest: false, depthWrite: false, uniforms: comuns, vertexShader: 'varying vec2 u; void main() { u = position.xy * .5 + .5; gl_Position = vec4(position.xy, 0., 1.); }',
      fragmentShader: `varying vec2 u; uniform sampler2D uProf, uCru; uniform mat4 uP, uPi; uniform vec2 uPx;
        vec3 ponto(vec2 v) { vec4 p = uPi * vec4(vec3(v, texture2D(uProf, v).x) * 2. - 1., 1.); return p.xyz / p.w; }
        void main() { if (texture2D(uProf, u).x > .99999) { gl_FragColor = vec4(1.); return; } ${corpo} }` });
    const medir = passo(`
          vec3 p = ponto(u), a = ponto(u + vec2(uPx.x, 0.)) - p, b = p - ponto(u - vec2(uPx.x, 0.)), c = ponto(u + vec2(0., uPx.y)) - p, d = p - ponto(u - vec2(0., uPx.y));
          vec3 n = normalize(cross(abs(a.z) < abs(b.z) ? a : b, abs(c.z) < abs(d.z) ? c : d));
          float gira = 6.2832 * fract(52.9829 * fract(dot(gl_FragCoord.xy, vec2(.06711, .00584)))), soma = 0.;
          for (int i = 0; i < ${leve ? 9 : 16}; i++) {
            float q = (float(i) + .5) / ${leve ? '9.' : '16.'}, R = i % 2 == 0 ? 1.5 : .45, g = gira + float(i) * 2.39996;
            vec2 o = vec2(cos(g), sin(g)) * sqrt(q) * R * .5 * vec2(uP[0][0], uP[1][1]) / -p.z;
            vec3 v = ponto(u + o) - p; float l = dot(v, v), f = max(0., 1. - l / (R * R));
            soma += f * max(0., dot(v, n) / sqrt(l + 1e-4) - .12);
          }
          gl_FragColor = vec4(vec3(clamp(1. - soma * ${leve ? '2.1 / 9.' : '2.1 / 16.'}, 0., 1.)), 1.);`);
    const alisar = passo(`
          float z = ponto(u).z, s = 0., w = 0.;
          for (int i = -2; i < 2; i++) for (int j = -2; j < 2; j++) { vec2 v = u + (vec2(float(i), float(j)) + .5) * uPx; float k = exp(-abs(ponto(v).z - z) * 5.) + 1e-3; s += texture2D(uCru, v).x * k; w += k; }
          gl_FragColor = vec4(vec3(s / w), 1.);`);
    const quadro = new T.Mesh(new T.PlaneGeometry(2, 2), medir), palco = new T.Scene(), so = new T.MeshBasicMaterial({ side: T.DoubleSide }); quadro.frustumCulled = false; palco.add(quadro);
    return {
      tex: fim.texture,
      mede(w, h) { w = Math.max(1, Math.round(w)); h = Math.max(1, Math.round(h)); alvoP.setSize(w, h); cru.setSize(w, h); fim.setSize(w, h); comuns.uPx.value = [1 / w, 1 / h]; },
      // só entram as peças da camada 1 (as opacas)
      desenha(cena, cam) {
        const auto = r.shadowMap.autoUpdate; r.shadowMap.autoUpdate = false; cena.overrideMaterial = so; cam.layers.set(1);
        r.setRenderTarget(alvoP); r.render(cena, cam);
        cam.layers.set(0); cena.overrideMaterial = null; comuns.uP.value.copy(cam.projectionMatrix); comuns.uPi.value.copy(cam.projectionMatrixInverse);
        quadro.material = medir; r.setRenderTarget(cru); r.render(palco, cam); quadro.material = alisar; r.setRenderTarget(fim); r.render(palco, cam);
        r.setRenderTarget(null); r.shadowMap.autoUpdate = auto;
      },
      fecha() { [alvoP, cru, fim, medir, alisar, so, quadro.geometry].forEach(x => x.dispose()); },
    };
  }

  // Um lote = muitas peças numa só chamada à placa gráfica
  function lote(T, geo, mat, itens, sombra) {
    const n = itens.length, g = geo.clone(), fixo = new T.InstancedBufferAttribute(new Float32Array(n * 4), 4), fant = new T.InstancedBufferAttribute(new Float32Array(n), 1), cor = new T.Color();
    const m = new T.InstancedMesh(g, mat, n), dono = itens.slice();
    itens.forEach((i, k) => {
      fixo.array.set([i.tex || 0, i.brilho || 0, acaso(i.n + 17), (i.rx || 0) + 2 * (i.ar > 0 ? i.ar : INTRO_ZONA[i.ar] || 0)], k * 4);
      m.setColorAt(k, cor.set(i.cor).multiplyScalar(i.tom || 1));
      i.a = 0; i.lugar = k;
    });
    g.setAttribute('aFixo', fixo); g.setAttribute('aFant', fant.setUsage(T.DynamicDrawUsage));
    m.instanceMatrix.setUsage(T.DynamicDrawUsage);
    m.frustumCulled = false; m.castShadow = m.receiveShadow = !!sombra; m.count = 0;
    // as peças visíveis ficam sempre nos primeiros lugares: só essas vão para a placa gráfica
    const vetores = [[m.instanceMatrix.array, 16], [m.instanceColor.array, 3], [fixo.array, 4], [fant.array, 1]];
    const muda = (i, l) => {
      const k = i.lugar, o = dono[l]; if (o === i) return;
      for (const [v, p] of vetores) for (let j = 0; j < p; j++) { const x = v[k * p + j]; v[k * p + j] = v[l * p + j]; v[l * p + j] = x; }
      dono[l] = i; dono[k] = o; i.lugar = l; o.lugar = k; fixo.needsUpdate = m.instanceColor.needsUpdate = true;
    };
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
        // só se recalcula o que mudou (ou anda com uma máquina ou uma pessoa)
        if (!visto) { if (i.a === 0) continue; i.a = 0; mudou = true; muda(i, --m.count); continue; } else { if (!i.grupo && i.a === q && i.b === s && i.e === f && i.g === h) continue; if (i.a === 0) muda(i, m.count++); i.a = q; i.b = s; i.e = f; i.g = h; }
        mudou = true;
        let [x, y, z] = i.c, [sx, sy, sz] = i.s;
        if (!i.dis) { const r = q * (i.modo === 'cai' || i.modo === 'surge' ? 1 : s);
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
        } }
        y += i.dy || 0;
        if (i.grupo === 'cabo') M.copy(grupos.cabo);
        else {
          Q.setFromEuler(i.rot ? Eu.set(i.rot[0], i.rot[1], i.rot[2]) : Eu.set(0, 0, 0));
          M.compose(V.set(x, y, z), Q, S.set(sx, sy, sz));
          if (i.grupo) M.premultiply(grupos[i.grupo]);
        }
        m.setMatrixAt(i.lugar, M); fant.array[i.lugar] = i.dis ? q * s - 1 : f;
      }
      if (mudou) for (const [v, p] of [[m.instanceMatrix, 16], [fant, 1]]) { v.clearUpdateRanges(); v.addUpdateRange(0, m.count * p); v.needsUpdate = true; }
    };
    return m;
  }

  // ── CÂMARA: instante, azimute, elevação, largura e altura a mostrar, alvo ────
  const VISTAS = [
    [0, 0, 88.5, 30, 20, 0, -1, 0], [em(P, 0.5), -3, 84, 29, 20, 0, -1, 0], [em(P, 1), -36, 40, 29, 20, 0, 0.6, 0],
    [em(F, 0.9), -41, 32, 28, 18, 0, 1, 0.5], [em(E, 0.3), -38, 27, 26, 18, 0, 2.4, 0.4], [em(E, 0.75), -32, 21, 24, 15, 0.6, 2.8, 0.4], [em(C, 0.15), -27, 27, 24, 16, 1, 3.4, 0],
    [em(C, 1), -20, 29, 23, 15, 1.2, 3, 0], [em(I, 0.9), -25, 20, 23, 14, 1, 2.8, 0], [em(J, 0.3), -30, 14, 19, 12, 0.2, 2.5, 0.6], [em(J, 0.95), -26, 13, 21, 13, 1.6, 2.6, 0.4],
    [em(A, 0.45), -33, 14, 20, 13, 0.6, 2.6, 0.6], [em(A, 0.95), -37, 16, 22, 14, 0.8, 2.5, 0.6], [em(X, 0.45), -40, 23, 29, 17, 0, 1.6, 0.6], [em(X, 1), -38, 19, 29, 16, 0, 1.9, 0.6],
    [TOTAL, -32, 14, 27.5, 12, -0.9, 2.3, 0.4],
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
    // sem placa gráfica (o processador faz tudo): começa logo na versão leve, sem sombras de contacto e com menos resolução
    const gl = r.getContext(), info = gl.getExtension('WEBGL_debug_renderer_info'), semPlaca = /swiftshader|llvmpipe|softpipe|software|basic render/i.test(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
    if (semPlaca) leve = true;
    r.setClearColor(0, 0); r.toneMapping = T.ACESFilmicToneMapping; r.toneMappingExposure = 1.05;
    r.shadowMap.enabled = true; r.shadowMap.type = T.PCFShadowMap;
    const cena = new T.Scene(), cam = new T.PerspectiveCamera(24, 1, 5, 260), pc = pecas(leve);

    // reflexos do vidro e da água: um céu em degradê, sem imagem
    const cv = document.createElement('canvas'); cv.width = 256; cv.height = 128;
    const c2 = cv.getContext('2d'), gr = c2.createLinearGradient(0, 0, 0, 128);
    [[0, '#9fc0ea'], [0.42, '#e9eef6'], [0.5, '#f4dcc0'], [0.54, '#3a4358'], [1, '#1b2233']].forEach(([o, c]) => gr.addColorStop(o, c));
    c2.fillStyle = gr; c2.fillRect(0, 0, 256, 128);
    for (let i = 0; i < 46; i++) { const x = acaso(i) * 256, y = 14 + 44 * acaso(i + 90), l = 12 + 34 * acaso(i + 180); c2.fillStyle = `rgba(255,255,255,${0.1 + 0.2 * acaso(i + 270)})`; c2.beginPath(); c2.ellipse(x, y, l, l * 0.16, 0, 0, 7); c2.fill(); }
    for (let x = 0; x < 256; x += 3) { c2.fillStyle = x % 2 ? '#4c5a4a' : '#3d4b45'; c2.fillRect(x, 62 - 7 * acaso(x + 7), 4, 12); }   // arvoredo ao longe, que se vê nos vidros
    const ceu = new T.CanvasTexture(cv); ceu.mapping = T.EquirectangularReflectionMapping; ceu.colorSpace = T.SRGBColorSpace;
    const pm = new T.PMREMGenerator(r), amb = pm.fromEquirectangular(ceu).texture; pm.dispose(); ceu.dispose();
    cena.environment = amb;

    const hemi = new T.HemisphereLight(0xdde8ff, 0x6a5f55, 0.95), sol = new T.DirectionalLight(0xfff0da, 3.1);
    sol.position.set(13, 21, 17); sol.castShadow = true;
    const sc = sol.shadow; sc.mapSize.set(leve ? 1024 : 2048, leve ? 1024 : 2048); sc.camera.left = sc.camera.bottom = -19; sc.camera.right = sc.camera.top = 19; sc.camera.near = 4; sc.camera.far = 60; sc.bias = -0.0006; sc.normalBias = 0.035; sc.radius = 2.5;
    cena.add(hemi, sol, sol.target);
    const luzes = [[-3.6, 2.3, -0.6, 0xffb066, 60, 11], [1.2, 5.3, 0.4, 0xffb066, 46, 10], [-3.4, 1.9, 2.2, 0xffb878, 24, 8], [-5.5, 0.5, 5.8, 0x3fd0ea, 22, 8], [8.8, 2.5, 0.4, 0xffdcae, 42, 9], [-10.6, 2.3, 0.6, 0xffb066, 40, 8]].filter((_, i) => !leve || (i !== 1 && i !== 2)).map(([x, y, z, c, f, d]) => { const l = new T.PointLight(c, 0, d, 2); l.position.set(x, y, z); l.forca = f; cena.add(l); return l; });

    const cubo = new T.BoxGeometry(1, 1, 1), copa = almofadada(T, 1, leve ? 13 : 18, leve ? 9 : 12), ps = copa.attributes.position;
    for (let i = 0; i < ps.count; i++) { const x = ps.getX(i), y = ps.getY(i), z = ps.getZ(i), k = 1 + 0.07 * Math.sin(x * 15 + 1) * Math.sin(y * 13 + 2) + 0.06 * Math.sin(z * 17 + x * 6) + 0.05 * Math.sin(y * 24 + z * 9); ps.setXYZ(i, x * k, y * k, z * k); }
    const opaco = veste(new T.MeshStandardMaterial({ roughness: 0.82, metalness: 0, envMapIntensity: 0.55 }), '');
    const mVidro = veste(new T.MeshStandardMaterial({ roughness: 0.04, metalness: 0.55, transparent: true, opacity: 0.3, depthWrite: false, envMapIntensity: 1.5 }), 'diffuseColor.a = mix(mix(diffuseColor.a, .1 + .85 * traco, fant), .5, zn);');
    const mArame = veste(new T.MeshStandardMaterial({ transparent: true, depthWrite: false, side: T.DoubleSide }), 'diffuseColor.a = opacity * (.05 + .95 * traco); outgoingLight = vec3(.62, .76, 1.);');
    const mTubo = () => new T.MeshBasicMaterial({ transparent: true, depthTest: false, depthWrite: false, toneMapped: false });
    const mFumo = veste(new T.MeshStandardMaterial({ transparent: true, opacity: 0.26, depthWrite: false, roughness: 1 }), 'float bf = abs(dot(normalize(vNormal), normalize(vViewPosition))); diffuseColor.a = opacity * smoothstep(.15, 1., bf) * bf * bf * smoothstep(.25, .75, ruido(vMun * 2.6 - vec3(0., uTempo * .9, 0.)));');
    const recorte = veste(new T.MeshStandardMaterial({ roughness: 0.82, metalness: 0, envMapIntensity: 0.55 }), '', true), lotes = [];
    const poe = (geo, mat, itens, sombra, ordem) => { const l = lote(T, geo, mat, itens, sombra); l.renderOrder = ordem || 0; lotes.push(l); return l; };
    const solto = (i) => i.dis || i.tex === TEX.folha, f = (a, b) => (leve ? a : b);
    const almofadas = almofadada(T, 0.5, f(12, 16), f(6, 8)), cilindro = torno(T, [[0, -0.5], [0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [0.5, 0.5], [0, 0.5]], f(10, 16)), esfera = almofadada(T, 1, f(10, 14), f(7, 9));
    for (const [geo, itens] of [[cubo, pc.opacas], [almofadas, pc.macios], [cilindro, pc.cils]]) { poe(geo, opaco, itens.filter(i => !solto(i)), true); poe(geo, recorte, itens.filter(solto), true); }
    const folhagem = veste(new T.MeshStandardMaterial({ roughness: 0.7, metalness: 0, envMapIntensity: 0.4, side: T.DoubleSide }), '');
    poe(laminas(T, f(7, 9)), folhagem, pc.ramos, true); poe(laminas(T, f(5, 7), true), folhagem, pc.ervas).receiveShadow = true;
    poe(copa, recorte, pc.folhas, true); poe(esfera, recorte, pc.bolas).receiveShadow = true;
    poe(torno(T, [[0, -0.5], [0.33, -0.46], [0.37, -0.39], [0.5, 0.3], [0.47, 0.41], [0.3, 0.49], [0, 0.5]], f(7, 10)), recorte, pc.membros, true);
    poe(torno(T, [[0, -0.42], [0.5, -0.42], [0.5, -0.42], [0.5, -0.36], [0.5, -0.36], [0.42, -0.33], [0.42, -0.1], [0.37, 0.16], [0.26, 0.36], [0, 0.5]], f(10, 14)), recorte, pc.capacetes, true);
    [[[-2.14, 0.44, 0.84, 0.6], [-2.08, 0.35, 0.98, 0.76], [-1.85, 0.3, 1.05, 0.86], [-1.2, 0.28, 1.07, 0.9], [0, 0.28, 1.05, 0.905], [1.1, 0.28, 1, 0.9], [1.7, 0.3, 0.93, 0.86], [2.04, 0.35, 0.82, 0.77], [2.14, 0.44, 0.7, 0.62]],
      [[-2, 0.9, 1.02, 0.66], [-1.6, 0.9, 1.33, 0.75], [-1.1, 0.9, 1.49, 0.78], [-0.4, 0.9, 1.54, 0.79], [0.25, 0.9, 1.48, 0.78], [0.8, 0.9, 1.25, 0.77], [1.38, 0.9, 0.99, 0.72]],
      [[-1.5, 1.36, 1.4, 0.5], [-1.1, 1.45, 1.51, 0.58], [-0.4, 1.49, 1.557, 0.6], [0.1, 1.46, 1.525, 0.58], [0.36, 1.42, 1.46, 0.52]]].forEach((est, parte) => poe(casco(T, est, parte === 1 ? 0.24 : 0, f(16, 24)), recorte, pc.carros.filter(i => i.parte === parte), true));
    poe(cubo, mVidro, pc.vidros, false, 2); poe(esfera, mFumo, pc.fumos, false, 3);
    const lArame = poe(cubo, mArame, pc.arame.map(i => ({ ...i, fd: 1e6 })), false, 3), lTubos = ['eletricistas', 'picheleiros', 'climatizacao_avac'].map(k => { const l = poe(cubo, mTubo(), pc.tubos.filter(i => i.ar === k), false, 4); l.zona = INTRO_ZONA[k]; return l; });
    // o campo à volta: sem sombras calculadas (são pintadas) nem cantos escuros
    const volta = campo(leve, semPlaca), semCantos = [poe(copa, recorte, volta.copas), poe(cubo, opaco, volta.cubos)], mapaCampo = comum.uCampo.value = pintaCampo(T, volta.sombras, leve, semPlaca);
    if (volta.ramos.length) semCantos.push(poe(laminas(T, f(5, 7)), folhagem, volta.ramos));
    if (semPlaca) { const m = new T.Mesh(new T.PlaneGeometry(CAMPO, CAMPO), campoSimples(T)); m.rotation.x = -Math.PI / 2; m.position.y = -0.05; m.renderOrder = -1; cena.add(m); }
    else poe(new T.PlaneGeometry(1, 1), veste(new T.MeshStandardMaterial({ roughness: 1, metalness: 0, transparent: true, envMapIntensity: 0.3 }), 'diffuseColor.a = campoA;', false, true), [{ c: [0, -0.05, 0], s: [CAMPO, CAMPO, 1], rot: [-Math.PI / 2, 0, 0], cor: 0xffffff, t: -9, d: 0.1, modo: 'surge', fd: 0, tex: TEX.campo, n: 1 }], false, -1).receiveShadow = true;
    cena.add(...lotes); lotes.forEach(l => { if (!l.material.transparent && !semCantos.includes(l)) l.layers.enable(1); });

    // a quadrícula de desenho, por cima do terreno enquanto há planta
    const folha = new T.Mesh(new T.PlaneGeometry(120, 120), new T.ShaderMaterial({
      transparent: true, depthWrite: false, uniforms: { uF: { value: 1 } },
      vertexShader: 'varying vec2 p; void main() { p = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
      fragmentShader: `varying vec2 p; uniform float uF;
        float g(vec2 q, float e) { vec2 a = abs(fract(q - .5) - .5) / fwidth(q); return 1. - min(min(a.x, a.y) / e, 1.); }
        void main() { float d = length(p * vec2(.9, 1.1)); float k = 1. - smoothstep(10., 44., d);
          gl_FragColor = vec4(.56, .7, 1., (max(g(p, 1.) * .1, g(p / 5., 1.3) * .22)) * k * uF); }`,
    }));
    folha.rotation.x = -Math.PI / 2; folha.position.y = -0.04;
    cena.add(folha);

    // a planta: cada traço é uma fita com a hora a que o lápis passa em cada ponta
    const pos = [], hora = [], idx = [], zon = [];
    for (const [x0, z0, x1, z1, a, b, e, zn] of pc.tracos) {
      const l = Math.hypot(x1 - x0, z1 - z0) || 1, nx = -(z1 - z0) / l * e / 2, nz = (x1 - x0) / l * e / 2, k = pos.length / 3;
      pos.push(x0 + nx, 0, z0 + nz, x0 - nx, 0, z0 - nz, x1 + nx, 0, z1 + nz, x1 - nx, 0, z1 - nz); hora.push(a, a, b, b); zon.push(zn, zn, zn, zn); idx.push(k, k + 1, k + 2, k + 2, k + 1, k + 3);
    }
    const gp = new T.BufferGeometry(); gp.setAttribute('position', new T.Float32BufferAttribute(pos, 3)); gp.setAttribute('hora', new T.Float32BufferAttribute(hora, 1)); gp.setAttribute('zona', new T.Float32BufferAttribute(zon, 1)); gp.setIndex(idx);
    const planta = new T.Mesh(gp, new T.ShaderMaterial({
      transparent: true, depthWrite: false, side: T.DoubleSide, uniforms: { uT: { value: 0 }, uA: { value: 1 }, uZona: comum.uZona },
      vertexShader: 'attribute float hora, zona; uniform vec4 uZona; varying float h, zn; void main() { h = hora; zn = uZona.y * step(abs(zona - uZona.x), .5) + uZona.w * step(abs(zona - uZona.z), .5); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
      fragmentShader: 'varying float h, zn; uniform float uT, uA; void main() { if (h > uT) discard; float n = exp(-(uT - h) * 9.); gl_FragColor = vec4(mix(mix(vec3(.8, .88, 1.), vec3(1., .62, .25), zn), vec3(1.), n), uA * (.62 + .38 * max(n, zn))); }',
    }));
    planta.frustumCulled = false; planta.renderOrder = 1;
    // cotas
    const ct = document.createElement('canvas'); ct.width = ct.height = 1024; const c3 = ct.getContext('2d');
    c3.fillStyle = '#cfdcfb'; c3.font = '600 27px Inter, sans-serif'; c3.textAlign = 'center';
    const px = (m) => 512 + m * 1024 / 30;
    c3.fillText('18,40', px(2.2), px(-7.75)); c3.save(); c3.translate(px(-8.65), px(-2.5)); c3.rotate(-Math.PI / 2); c3.fillText('7,00', 0, 0); c3.restore();
    c3.fillText('8,00 × 3,20', px(-5.5), px(6)); c3.fillText('26,00', px(6), px(8.65));
    const tc = new T.CanvasTexture(ct); tc.colorSpace = T.SRGBColorSpace; tc.anisotropy = 4;
    const cotas = new T.Mesh(new T.PlaneGeometry(30, 30), new T.MeshBasicMaterial({ map: tc, transparent: true, depthWrite: false, toneMapped: false })); cotas.rotation.x = -Math.PI / 2; cotas.renderOrder = 1;
    cena.add(planta, cotas);

    // ── O instante t, por inteiro ──
    const grupos = { grua: new T.Matrix4(), carro: new T.Matrix4(), cabo: new T.Matrix4(), escavadora: new T.Matrix4(), correr: new T.Matrix4(), betoneira: new T.Matrix4(), carroCasa: new T.Matrix4(), carroEV: new T.Matrix4(), helice0: new T.Matrix4(), helice1: new T.Matrix4() }, aux = new T.Matrix4(), alvo = new T.Vector3();
    for (let k = 0; k < 30; k++) { grupos['fumo' + k] = new T.Matrix4(); if (k < 5) grupos['portao' + k] = new T.Matrix4(); }
    const mexeGente = anima(T, pc.gente, grupos);
    const LAJES = [[-4.3, -2.5, 3.35], [3, -1.8, 3.35], [9.4, -1, 3.35], [3, -1.5, 6.55]].map((l, i) => [...l, H_LAJE[i]]);
    const mira = LAJES.map(([x, z]) => [Math.atan2(-(z + 7.3), x - 10.4), Math.hypot(x - 10.4, z + 7.3)]);
    const roda2 = new T.Matrix4();
    function estado(t, seg, desvio, vez) {
      [vez.k, vez.f, vez.k0, vez.f0].forEach((v, i) => { comum.uZona.value[i] = v; });
      // a grua aponta para a laje que está a pousar
      let ang = mira[0][0], raio = mira[0][1];
      for (let i = 1; i < mira.length; i++) { const u = entre(t, H_LAJE[i - 1] + 0.3, H_LAJE[i] + 0.1); ang += (mira[i][0] - mira[i - 1][0]) * u; raio += (mira[i][1] - mira[i - 1][1]) * u; }
      ang += (1 - entre(t, em(F, 0.7), H_LAJE[0])) * 0.9 - entre(t, H_LAJE[3] + 0.5, H_LAJE[3] + 2.4) * 0.8;
      // +x da lança → direção ang (atan2 com z invertido)
      grupos.grua.makeRotationY(ang).setPosition(10.4, 0, -7.3); grupos.carro.copy(grupos.grua).multiply(aux.makeTranslation(raio, 0, 0));
      let y = 8.6; LAJES.forEach(([, , base, h]) => { const q = trava((t - h) / 0.45), sobe = entre(t, h + 0.5, h + 0.9); if (t > h) y = (base + (1 - q) * 3.1) * (1 - sobe) + 8.6 * sobe; });
      const topo = 10.2; grupos.cabo.copy(grupos.carro).multiply(aux.makeTranslation(0, (topo + y) / 2, 0)).multiply(aux.makeScale(0.05, topo - y, 0.05));
      const q = (t - em(F, 0.14)) / INTRO_FASES[F].dur, vai = entre(t, em(F, 0.82), em(F, 1));
      grupos.escavadora.makeRotationY(Math.PI * 0.62 + 0.55 * Math.sin(q * 9)).setPosition(1.3 + vai * 9, 0, 3.4 + vai * 2);

      // betoneira, portão que sobe pela calha, folha de vidro que corre, carro e fumo
      grupos.betoneira.makeTranslation(3.1, 0.82, 4.3).multiply(aux.makeRotationZ(0.7)).multiply(roda2.makeRotationY(seg * 4));
      const abre = entre(t, ABRE, ABRE + 0.9);
      for (let k = 0; k < 5; k++) { const c = 0.325 + k * 0.49 + abre * 2.5, v = lim((c - 2.3) / 0.35); grupos['portao' + k].makeRotationX(-v * Math.PI / 2).setPosition(8.8, Math.min(c, 2.66), 2.3 - Math.max(0, c - 2.5)); }
      grupos.correr.makeTranslation(-6.53 + 1.46 * entre(t, ABRE, ABRE + 0.6), 0, 0);
      const ent = suave((t - CHEGA) / 1.9), zc = 6.5 - 7.5 * ent; grupos.carroCasa.makeRotationY(Math.PI).setPosition(9.35, zc > 2.6 ? 0.04 : 0.1, zc);
      grupos.carroEV.makeTranslation(7.5, 0.04, 8.2 - 2.92 * suave((t - CHEGA - 0.55) / 1.4));
      for (let k = 0; k < 2; k++) grupos['helice' + k].makeRotationZ(-seg * (7 + k)).setPosition(9.28, 4.1 + k * 0.63, 1.34);
      for (let k = 0; k < 30; k++) {   // 0 a 15: churrasco; 16 a 29: chaminé
        const ch = k > 15, n = ch ? 14 : 16, u = (seg * (ch ? 0.11 : 0.14) + k / n) % 1, e = (ch ? 0.45 + 1.9 * u : 0.3 + 1.25 * u) * lim((1 - u) * 2.5) * lim(u * 8) + 1e-4, dx = 0.12 * Math.sin(k * 2 + seg);
        grupos['fumo' + k].makeScale(e, e, e).setPosition(ch ? -1.95 + 1.5 * u * u + dx : -11.23 + 0.9 * u * u + dx, ch ? 8.2 + 2.1 * u : 3.4 + 2.3 * u, ch ? -3.12 - 0.5 * u : -3.16 - 0.3 * u);
      }
      mexeGente(t, seg);

      const noite = entre(t, em(X, 0.62), em(FIM, 0.45));
      comum.uLuz.value = noite * 2.1; comum.uTempo.value = seg;
      comum.uRaioX.value = 0.93 * entre(t, em(I, 0), em(I, 0.14)) * (1 - entre(t, em(I, 0.72), em(I, 0.84)));
      sol.intensity = 3.1 - 2.45 * noite; sol.color.setRGB(1 - 0.3 * noite, 0.94 - 0.14 * noite, 0.84 + 0.16 * noite); hemi.intensity = 0.95 - 0.4 * noite; hemi.color.setRGB(0.86 - 0.46 * noite, 0.91 - 0.33 * noite, 1);
      cena.environmentIntensity = 1 - 0.45 * noite; luzes.forEach(l => { l.intensity = l.forca * noite; });
      mArame.opacity = 0.85 * (1 - entre(t, em(E, 0.05), em(E, 0.5))); lArame.visible = mArame.opacity > 0.01;
      { const o = 1 - entre(t, em(I, 0.76), em(I, 0.98)), z = comum.uZona.value; for (const l of lTubos) { l.material.opacity = o * (0.3 + 0.7 * Math.min(1, (l.zona === z[0] ? z[1] : 0) + (l.zona === z[2] ? z[3] : 0))); l.visible = o > 0.01 && t > em(I, 0); } }
      lotes.forEach(l => l.visible && l.atualizar(t, grupos));

      const risca = 1 - entre(t, em(F, 0.2), em(F, 0.62)), limpa = entre(t, em(F, 0.02), em(F, 0.3)), desenho = entre(t, em(P, 0), em(P, 0.24)) * (1 - entre(t, em(F, 0), em(F, 0.34)));
      planta.position.y = -0.03; cotas.position.y = -0.025; planta.visible = cotas.visible = risca > 0.01;
      planta.material.uniforms.uT.value = t; planta.material.uniforms.uA.value = risca; cotas.material.opacity = risca * entre(t, em(P, 0.34), em(P, 0.48)) * 0.95;
      comum.uTerra.value = [lim((desvio.longe - 1) / 1.1), desenho * 0.66, limpa]; comum.uLuzC.value = 1.5 - 0.75 * noite; folha.material.uniforms.uF.value = desenho; folha.visible = desenho > 0.01;

      // ── câmara: cabe na zona livre (fora do painel) e roda devagar no fim ──
      // Quem pega na casa com o rato (`mao`) manda na câmara; `f` é quanto manda: 1 enquanto a tem, e volta a 0 ao repor a vista
      const [az, el, lg, al, tx0, ty0, tz0] = vista(t), tx = (medida.alto ? tx0 + 0.6 : tx0) + mao.f * mao.x, ty = ty0 + mao.f * mao.y, tz = tz0 + mao.f * mao.z;
      const solta = 1 - mao.f, azD = az + desvio.az, elD = el + desvio.el; olhar[3] = azD; olhar[0] = azD * solta + mao.az * mao.f; olhar[1] = elD * solta + mao.el * mao.f;
      const A0 = olhar[0] * Math.PI / 180, E0 = olhar[1] * Math.PI / 180;
      comum.uFrente.value = [Math.sin(A0), Math.cos(A0), mao.f * (1 - entre(olhar[1], 34, 46))];
      const k = medida.h / (2 * Math.tan(cam.fov * Math.PI / 360)), L = medida.livre, aperto = medida.alto ? 0.95 : 1;   // ao alto, o terreno pode sair dos lados; a casa não
      const d = Math.max(lg * aperto * k / L.w, al * k / L.h) * desvio.longe * (1 + mao.f * (mao.zoom - 1));   // `longe`: a descer do globo
      alvo.set(tx, ty, tz); cam.position.set(tx + d * Math.sin(A0) * Math.cos(E0), ty + d * Math.sin(E0), tz + d * Math.cos(A0) * Math.cos(E0));
      cam.near = Math.max(1, mao.f ? d * 0.16 : Math.min(d - 45, d * 0.42)); cam.far = d + 190; olhar[2] = d;
      cam.setViewOffset(medida.w, medida.h, medida.w / 2 - (L.x + L.w / 2), medida.h / 2 - (L.y + L.h / 2), medida.w, medida.h);
      cam.lookAt(alvo); cam.updateMatrixWorld();
      return noite;
    }
    const olhar = [0, 0, 1, 0], mao = { f: 0, az: 0, el: 0, zoom: 1, x: 0, y: 0, z: 0 };   // rotação, altura e distância da câmara, e a rotação que o guião pede; e o que a pessoa lhe fez
    const medida = { w: 1, h: 1, alto: false, livre: { x: 0, y: 0, w: 1, h: 1 } };
    let densidade = Math.min(window.devicePixelRatio || 1, semPlaca ? 0.8 : leve ? 1.6 : 2), cadaSombra = 1, nq = 0, cantos = semPlaca ? null : contacto(T, r, leve);
    const poeTamanho = () => { const { w, h } = medida, e = Math.min(densidade, leve ? 0.8 : 1); r.setPixelRatio(densidade); r.setSize(w, h, false); if (cantos) { cantos.mede(w * e, h * e); comum.uCont.value = cantos.tex; } comum.uTela.value = [1 / (w * densidade), 1 / (h * densidade), cantos ? 1 : 0]; };
    let globo = null;
    return {
      estado, olhar, mao,
      // quanto é que o ponteiro está para o lado e para cima do centro da vista, em metros, no plano da casa
      aoPonteiro(px, py) {
        const L = medida.livre, m = 2 * Math.tan(cam.fov * Math.PI / 360) * olhar[2] / medida.h, u = (px - L.x - L.w / 2) * m, v = (L.y + L.h / 2 - py) * m, A = olhar[0] * Math.PI / 180, E = olhar[1] * Math.PI / 180;
        return [u * Math.cos(A) - v * Math.sin(E) * Math.sin(A), v * Math.cos(E), -u * Math.sin(A) - v * Math.sin(E) * Math.cos(A)];
      },
      globo: {
        cria(imagens) { if (!globo) globo = criaGlobo(T, r, imagens); },
        desenha: (v, onde) => globo.desenha(v, onde, medida),
        fecha() { if (globo) globo.fecha(); globo = null; },
      },
      desenha() { if (cadaSombra > 1 && nq++ % cadaSombra === 0) r.shadowMap.needsUpdate = true; if (cantos) cantos.desenha(cena, cam); r.render(cena, cam); },
      mede(w, h, alto, livre) { Object.assign(medida, { w, h, alto, livre }); cam.aspect = w / h; poeTamanho(); },
      // aparelho lento: primeiro sem sombras de contacto, depois menos resolução e, no fim, sombras de 3 em 3 fotogramas
      alivia() { if (cantos) { cantos.fecha(); cantos = null; poeTamanho(); return true; } if (densidade <= 0.8) { r.shadowMap.autoUpdate = false; cadaSombra = 3; return false; } densidade = Math.max(0.8, densidade * 0.72); poeTamanho(); return true; },
      // ponto da casa → píxeis do ecrã da intro
      projeta(p3) { const q = alvo.set(...p3).project(cam); return [(q.x * 0.5 + 0.5) * medida.w, (0.5 - q.y * 0.5) * medida.h]; },
      fecha() { this.globo.fecha(); lotes.forEach(l => { l.geometry.dispose(); l.dispose(); }); if (cantos) cantos.fecha(); amb.dispose(); mapaCampo.dispose(); r.dispose(); r.forceContextLoss(); },
    };
  }

  // ── GLOBO: o princípio da intro (pedido do dono, 2027-01-02) ─────────────────
  // A Terra roda até ao sítio de quem está a ver, a câmara desce, passa pelas nuvens e, por
  // baixo delas, já está o terreno onde a casa se vai construir. É tudo um plano do tamanho do ecrã: cada ponto
  // pergunta que bocado da Terra, ou que nuvem, tem à frente. Tempos em segundos reais;
  // alturas em raios da Terra.
  const VOO = { roda: 1.9, desce: 0.9, dura: 3.4, casa: 4, fim: 5.4 }, ALTO = 2.55, BAIXO = 0.006, BRANCO = 0.032;
  const IBERIA = [-12, 35, 4, 45];   // o que a fotografia de perto mostra (oeste, sul, este, norte): ver gerar-globo.js
  // Nuvens, da mais alta para a mais baixa: [altura, ponto da imagem "ceu" que fica por cima do sítio]. São abertas
  // entre nuvens, para se ver sempre o sítio, menos na 4.ª, que tapa tudo quando a Terra dá lugar à casa.
  const CAMADAS = [[0.1, 0.234, 0.047], [0.07, 0.875, 0.516], [0.048, 0.406, 0.672], [0.033, 0.7, 0.328], [0.0215, 0.219, 0.844], [0.014, 0.766, 0.813], [0.0088, 0.234, 0.047]];
  const altitude = (v) => ALTO * Math.pow(BAIXO / ALTO, suave((v - VOO.desce) / VOO.dura));
  const CEU = (() => { let a = VOO.desce, b = VOO.fim; for (let i = 0; i < 40; i++) { const m = (a + b) / 2; if (altitude(m) > BRANCO) a = m; else b = m; } return b; })();   // a hora em que só se vê nuvem: aí a Terra dá lugar à casa

  function criaGlobo(T, r, imagens) {
    const tex = imagens.map((im, i) => { const x = new T.CanvasTexture(im); x.wrapS = i === 2 ? 1001 : 1000; x.wrapT = i === 3 ? 1000 : 1001; x.anisotropy = 4; r.initTexture(x); return x; });   // 1000 = repete, 1001 = para na beira
    const u = { tTerra: { value: tex[0] }, tNuvens: { value: tex[1] }, tPerto: { value: tex[2] }, tCeu: { value: tex[3] }, uC: { value: [0, 0] }, uF: { value: 1 }, uA: { value: ALTO }, uM: { value: [1, 0, 0, 0, 1, 0, 0, 0, 1] }, uBranco: { value: 0 }, uChao: { value: 1 } };
    const mat = new T.ShaderMaterial({
      transparent: true, premultipliedAlpha: true, depthTest: false, depthWrite: false, uniforms: u,
      vertexShader: 'void main() { gl_Position = vec4(position.xy * 2., 0., 1.); }',
      fragmentShader: `uniform sampler2D tTerra, tNuvens, tPerto, tCeu; uniform vec2 uC; uniform float uF, uA, uBranco, uChao; uniform mat3 uM;
        const vec3 SOL = vec3(-.52, .46, .72);
        float acaso(vec2 q) { return fract(sin(dot(q, vec2(127.1, 311.7))) * 43758.5453); }
        void main() {
          vec2 p = (gl_FragCoord.xy - uC) / uF; vec4 cor = vec4(0.);
          if (uChao > .5) {
            // o raio deste ponto do ecrã até à esfera; fora dela, o sítio onde passa mais perto
            vec3 d = normalize(vec3(p, -1.)); float D = 1. + uA, b = D * d.z, perto = sqrt(max(D * D - b * b, 0.)), h = max(b * b - uA * (2. + uA), 0.);
            vec3 N = normalize(vec3(0., 0., D) + d * (-b - sqrt(h))), g = uM * N;
            float lat = asin(clamp(g.z, -1., 1.)), lon = atan(g.y, g.x), cheio = clamp((1. - perto) / max(fwidth(perto), 1e-6) + .5, 0., 1.);
            vec2 uv = vec2(lon / 6.2831853 + .5, lat / 3.1415927 + .5); float volta = fract(uv.x + .5) - .5; if (fwidth(uv.x) > .5) uv.x = volta;   // a costura do mapa, no meio do Pacífico

            vec2 q = (vec2(lon, lat) * 57.29578 - vec2(${IBERIA[0]}., ${IBERIA[1]}.)) / vec2(${IBERIA[2] - IBERIA[0]}., ${IBERIA[3] - IBERIA[1]}.), beira = smoothstep(0., .14, q) * smoothstep(0., .14, 1. - q);
            vec3 c = mix(texture2D(tTerra, uv).rgb, texture2D(tPerto, clamp(q, 0., 1.)).rgb, beira.x * beira.y * smoothstep(2.4, 1.2, uA));
            float mar = smoothstep(.02, .14, c.b - max(c.r, c.g * .92));
            c = pow(c, vec3(.8)) * 1.12; c = mix(c, c * .7 + vec3(.02, .1, .26), mar * .7);
            float ha = smoothstep(.1, .55, uA), nuvem = texture2D(tNuvens, uv).r * ha, sombra = texture2D(tNuvens, uv + vec2(-.0028, .0028)).r * ha;
            c *= 1. - .42 * sombra; c = mix(c, vec3(.96, .975, 1.), nuvem * .93);
            float s = dot(N, normalize(SOL)), dia = smoothstep(-.16, .5, s), frente = -dot(N, d), ar = pow(1. - clamp(frente, 0., 1.), 2.6);
            c *= mix(vec3(.05, .08, .17), vec3(1.05), dia); c = mix(c, vec3(.42, .68, 1.) * (.12 + .95 * dia), ar * .8);
            c = mix(c, vec3(.5, .68, .93), .16 * smoothstep(.5, .05, uA));   // mais perto, o ar entre a câmara e o chão
            float aura = exp(-max(perto - 1., 0.) * 11.) * smoothstep(-.75, .8, dot(normalize(p + 1e-5), normalize(SOL.xy)));
            vec2 cel = floor(gl_FragCoord.xy / 3.); float e = acaso(cel), estrela = step(.9985, e) * (.25 + .75 * acaso(cel + 9.)) * .8;
            cor = mix(vec4(vec3(.3, .58, 1.) * aura * .95 + estrela, aura * .45), vec4(c, 1.), cheio);
          }
          // as nuvens por onde se passa, da mais perto para a mais longe
          vec4 ceu = vec4(0.);
          ${CAMADAS.map(([c, x, y], i) => `{ float k = (uA - ${c}) / ${c}; if (k > 0. && k < 5.) { vec2 q = mat2(${Math.cos(i * 1.9).toFixed(4)}, ${Math.sin(i * 1.9).toFixed(4)}, ${(-Math.sin(i * 1.9)).toFixed(4)}, ${Math.cos(i * 1.9).toFixed(4)}) * p * k * .6 + vec2(${x}, ${y});
            vec2 n = textureGrad(tCeu, q, dFdx(p) * k * .6, dFdy(p) * k * .6).rg; float a = smoothstep(.05, .97, n.r) * smoothstep(0., .5, k) * smoothstep(5., 1.6, k) * (1. - ceu.a); ceu += vec4(mix(vec3(.4, .51, .72), vec3(1.), smoothstep(.2, .92, n.g)) * a, a); } }`).join(' ')}
          cor = ceu + cor * (1. - ceu.a);
          gl_FragColor = mix(cor, vec4(.86, .91, .97, 1.), uBranco);
        }`,
    });
    const plano = new T.Mesh(new T.PlaneGeometry(1, 1), mat), cena = new T.Scene(), cam = new T.PerspectiveCamera(); plano.frustumCulled = false; cena.add(plano);
    return {
      // v: segundos de voo; onde: [latitude, longitude]; devolve onde está o sítio no ecrã e quanto se vê
      desenha(v, onde, m) {
        const gira = suave(v / VOO.roda), R = Math.PI / 180, fi = (18 + (onde[0] - 18) * gira) * R, la = (onde[1] - 64 * (1 - gira)) * R, a = altitude(v), pr = r.getPixelRatio();
        const n = [Math.cos(fi) * Math.cos(la), Math.cos(fi) * Math.sin(la), Math.sin(fi)], e = [-Math.sin(la), Math.cos(la), 0], c = [-Math.sin(fi) * Math.cos(la), -Math.sin(fi) * Math.sin(la), Math.cos(fi)];
        // o globo fica ao meio do ecrã; a casa, ao meio do espaço livre ao lado da lista
        const q = entre(v, CEU - 0.7, CEU), x = m.w / 2 + (m.livre.x + m.livre.w / 2 - m.w / 2) * q, y = m.h / 2 + (m.livre.y + m.livre.h / 2 - m.h / 2) * q, foco = (m.alto ? 0.43 * m.w : 0.37 * Math.min(m.h, m.w)) * Math.sqrt((1 + ALTO) * (1 + ALTO) - 1);
        u.uM.value = [...e, ...c, ...n]; u.uC.value = [x * pr, (m.h - y) * pr]; u.uF.value = foco * pr; u.uA.value = a; u.uChao.value = v < CEU ? 1 : 0;
        u.uBranco.value = Math.exp(-Math.pow(Math.log(a / BRANCO) / (v < CEU ? 0.55 : 0.4), 2));
        r.autoClear = v < CEU; r.render(cena, cam); r.autoClear = true;
        const f = onde[0] * R, l = onde[1] * R, s = [Math.cos(f) * Math.cos(l), Math.cos(f) * Math.sin(l), Math.sin(f)], por = (k) => s[0] * k[0] + s[1] * k[1] + s[2] * k[2], z = por(n), k = foco / (1 + a - z);
        return { x: x + por(e) * k, y: y - por(c) * k, v: v < CEU ? entre(z, 0.45, 0.75) * (1 - entre(u.uBranco.value, 0.05, 0.5)) : 0 };
      },
      fecha() { tex.forEach(x => x.dispose()); mat.dispose(); plano.geometry.dispose(); },
    };
  }

  // ── ECRÃ: painel dos profissionais, traço até à casa, barra das fases ────────
  const SETA = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg>';
  const PAUSA = '<svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor" aria-hidden="true"><rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="5" width="4" height="14" rx="1"/></svg>';
  const TOCA = '<svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor" aria-hidden="true"><path d="M8 5.5v13a.8.8 0 0 0 1.2.7l10.3-6.5a.8.8 0 0 0 0-1.4L9.2 4.8A.8.8 0 0 0 8 5.5z"/></svg>';

  const RODA = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M16.5 7.5C15.6 4.2 14 2 12 2 9.2 2 7 6.5 7 12s2.2 10 5 10l1-.2M15.2 13.7l3.8 1.9-1.9 3.8M19 15.6c-1.8.9-4.3 1.4-7 1.4-5.5 0-10-2.2-10-5s4.5-5 10-5c4.8 0 8.9 1.7 9.8 4"/></svg>';
  const REPOR = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 5v5h5M4.6 10a8 8 0 1 1-.4 4.5"/></svg>';

  function abrir() {
    const T = window.THREE; raiz = document.getElementById('introCasa');
    if (!T || !raiz || raiz.querySelector('canvas')) return false;
    const nome = (k) => (t('sectors') || {})[k] || (t('sectorOptions') || {})[k] || k;
    const el = (tag, classe, html) => { const e = document.createElement(tag); e.className = classe; if (html) e.innerHTML = html; return e; };
    // os ícones das atividades são os do site (SECTOR_ICONS, biblioteca lucide); se ela não chegou, fica só o nome
    const icone = (k) => { try { const n = SECTOR_ICONS[k].replace(/(^|-)([a-z0-9])/g, (_, a, b) => b.toUpperCase()), e = lucide.createElement(lucide[n] || lucide.icons[n]); e.setAttribute('aria-hidden', 'true'); e.classList.add('intro-ico'); return e; } catch (_) { return ''; } };
    const canvas = el('canvas', 'intro-tela'), noite = el('div', 'intro-noite'), linhas = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), etiqueta = el('div', 'intro-etiqueta'), marco = el('div', 'intro-sitio', '<b></b><i></i>'), roda = el('div', 'intro-roda', RODA + '<span></span>'), repor = el('button', 'intro-repor', REPOR + '<span></span>'), painel = el('div', 'intro-painel'), barra = el('div', 'intro-barra'), pausa = el('button', 'intro-pausa', PAUSA);
    canvas.setAttribute('aria-hidden', 'true'); linhas.setAttribute('class', 'intro-linhas'); linhas.setAttribute('aria-hidden', 'true'); linhas.innerHTML = '<path class="sombra" pathLength="1"/><path pathLength="1"/><g><circle r="13"/><circle r="6"/></g>'; etiqueta.setAttribute('aria-hidden', 'true'); pausa.type = 'button';
    barra.setAttribute('role', 'group');
    let cena;
    try { cena = criaCena(T, canvas, window.matchMedia('(pointer:coarse)').matches || window.innerWidth <= 1024); }
    catch (e) { console.warn('[intro]', e && e.message); window._introSair(); return false; }

    let tempo = 0, seg = 0, antes = 0, rodando = true, vivo = true, faseVista = -1, paraEm = null, salto = null, ponteiro = [0, 0], desvio = { az: 0, el: 0, longe: 1 }, profs = [], naEtiqueta = null, larguraEt = 0, alturaEt = 0, daqui = [0, 0], lentos = 0, medidos = 0, presos = 0;
    const saltar = document.getElementById('introSaltar'), lingua = document.getElementById('introLingua');
    INTRO_FASES.slice(0, FIM).forEach((f, i) => {
      const b = el('button', 'intro-fase', '<span class="intro-trilho"><i></i></span><span class="intro-nome"></span>'); b.type = 'button';
      b.onclick = () => irFase(i); barra.append(b);
    });
    const enche = [...barra.querySelectorAll('i')];
    raiz.prepend(noite, canvas, linhas, etiqueta, marco); raiz.append(painel, repor, barra, roda); saltar.before(pausa); repor.type = 'button'; repor.hidden = roda.hidden = true;

    function poePainel(i) {
      if (i === faseVista) return; faseVista = i;
      const f = INTRO_FASES[i], fim = i === FIM; profs = []; painel.innerHTML = '';
      raiz.classList.toggle('no-fim', fim);
      const h = el('h2', 'intro-titulo'); h.textContent = t(f.nome); painel.append(h);
      if (fim) {
        const s = el('p', 'intro-sub'), b = el('button', 'intro-cta'); s.textContent = t('introSub'); b.type = 'button'; b.textContent = t('introCta'); b.onclick = () => window._introSair(); painel.append(s, b);
      }
      Object.entries(f.prof).forEach(([k, ponto], n) => {
        const b = el('button', 'intro-prof', '<span></span>' + SETA); b.type = 'button'; b.firstChild.textContent = nome(k); b.prepend(icone(k)); b.style.animationDelay = n * 70 + 'ms';
        b.onclick = () => window._introSair(k); painel.append(b); profs.push({ k, b, ponto, hora: em(i, ponto[3]) });
      });
      [...barra.children].forEach((b, n) => { if (n === i) b.setAttribute('aria-current', 'step'); else b.removeAttribute('aria-current'); });
    }
    // De quem é a vez: quem tem o rato ou o foco em cima ou, sem isso, o último a começar.
    // Devolve também o anterior, que se apaga enquanto este se acende.
    function aVez() {
      if (faseVista === FIM || !profs.length) return { k: 0, f: 0, k0: 0, f0: 0 };
      const alvo = profs.find(p => p.b.matches(':hover, :focus-visible')); let n = 0;
      while (!salto && n < profs.length - 1 && tempo >= profs[n + 1].hora) n++;
      const p = alvo || profs[n], u = alvo ? 1 : suave((tempo - p.hora) / 0.25), fecho = faseVista === FIM - 1 ? 1 - entre(tempo, INI[FIM] - 0.25, INI[FIM]) : 1;
      return { p, k: INTRO_ZONA[p.k], f: u * fecho, k0: !alvo && n ? INTRO_ZONA[profs[n - 1].k] : 0, f0: !alvo && n ? 1 - u : 0 };
    }
    // Da lista à casa (pedido do dono, 2027-01-01): o sublinhado da atividade que está a trabalhar
    // continua até ao sítio onde ela trabalha, na horizontal e, no fim, a 45°. Num ecrã ao alto a
    // lista está por baixo da casa e o traço passaria por cima das outras: aí o nome vai numa
    // etiqueta por cima do ponto, sem sair do ecrã.
    function poeTraco(p) {
      const alto = raiz.classList.contains('ao-alto');
      if (p !== naEtiqueta) {
        naEtiqueta = p; profs.forEach(x => x.b.classList.toggle('na-vez', x === p));
        etiqueta.hidden = !p || !alto; linhas.style.display = p ? '' : 'none'; if (!p) return;
        if (alto) { etiqueta.replaceChildren(icone(p.k), nome(p.k)); etiqueta.onclick = () => window._introSair(p.k); etiqueta.style.translate = ''; larguraEt = etiqueta.offsetWidth; alturaEt = etiqueta.offsetHeight; }
        else {   // onde acaba o sublinhado: pela posição no painel, que o deslizar de entrada não muda (o body tem zoom)
          const r = raiz.getBoundingClientRect(), q = painel.getBoundingClientRect(), e = r.width / raiz.clientWidth || 1;
          daqui = [(q.left - r.left) / e + p.b.offsetLeft + p.b.offsetWidth - 1, (q.top - r.top) / e + p.b.offsetTop + p.b.offsetHeight - 0.5];
        }
        for (const e of [etiqueta, ...linhas.children]) { e.style.animation = 'none'; void e.getBoundingClientRect(); e.style.animation = ''; }
      }
      if (!p) return;
      const [px, b] = cena.projeta(p.ponto), a = lim(px, 16, raiz.clientWidth - 16), n = (v) => v.toFixed(1); let d;
      // à mão, o ponto pode ficar fora do ecrã (de muito perto) ou atrás da casa (do outro lado): aí não há traço
      const o = cena.olhar, lado = Math.abs(((o[0] - o[3]) % 360 + 540) % 360 - 180), fora = cena.mao.f > 0 && ((lado > 80 && o[1] < 65) || Math.abs(px - a) > 1 || b < 60 || b > raiz.clientHeight - 60); linhas.style.visibility = etiqueta.style.visibility = fora ? 'hidden' : '';
      if (alto) {
        const x = lim(a, 12 + larguraEt / 2, raiz.clientWidth - 12 - larguraEt / 2), y = Math.max(b - 54, 78 + alturaEt);
        etiqueta.style.translate = `${n(x - larguraEt / 2)}px ${n(y - alturaEt)}px`;
        d = `M${n(lim(a, x - larguraEt / 2 + 12, x + larguraEt / 2 - 12))} ${n(y)}L${n(a)} ${n(b)}`;
      } else {
        const [x, y] = daqui;
        d = `M${n(x)} ${n(y)}H${n(Math.max(x + 16, a - Math.abs(b - y)))}L${n(a)} ${n(b)}`;
      }
      const [s1, s2, g] = linhas.children; s1.setAttribute('d', d); s2.setAttribute('d', d); g.setAttribute('transform', `translate(${n(a)} ${n(b)})`);
    }
    function mede() {
      const w = raiz.clientWidth, h = raiz.clientHeight, alto = w < h * 1.1; if (!w || !h) return;
      raiz.classList.toggle('ao-alto', alto);
      // os nomes das fases são grandes: se não couberem numa linha, passam a duas de quatro
      barra.classList.remove('dupla'); barra.classList.toggle('dupla', barra.scrollWidth > barra.clientWidth + 1); raiz.style.setProperty('--barra', barra.offsetHeight + 'px');
      const topo = alto ? 64 : 40, base = alto ? 296 : barra.offsetHeight + 40, lado = alto ? 0 : painel.offsetLeft + painel.offsetWidth + 10;
      cena.mede(w, h, alto, alto ? { x: 10, y: topo, w: w - 20, h: Math.max(150, h - topo - base) } : { x: lado, y: topo, w: w - lado - 30, h: h - topo - base });
      naEtiqueta = null;   // a lista mudou de sítio: o traço volta a medir-se
    }
    function mostraPausa() { pausa.innerHTML = rodando ? PAUSA : TOCA; pausa.setAttribute('aria-label', t(rodando ? 'introPausa' : 'introContinuar')); }
    // Uma fase escolhida na barra corre até ao fim e fica parada, para dar tempo de ler
    function irFase(i) { voo = VOO.fim; salto = { de: tempo, para: em(i, 0.02), q: 0 }; paraEm = em(i, 0.97); rodando = true; mostraPausa(); }
    pausa.onclick = () => { rodando = !rodando; if (rodando) paraEm = null; mostraPausa(); };

    // ── O voo do globo. Desce-se ao sítio já conhecido e nunca se pede a localização aqui: a do
    // aparelho, se já foi autorizada; senão a terra ou o país que a pessoa disse; senão Portugal.
    let voo = VOO.fim, alvo = { pais: 'pt', lat: 39.5, lng: -8 }; const onde = [0, 0];
    const poeAlvo = (a) => { alvo = a; marco.firstChild.textContent = a.nome || (a.pais ? _paisNome(a.pais) : t('introAqui')); };
    function aoGlobo(v) {
      cena.globo.cria(window._introGlobo); marco.hidden = false; voo = v;
      const o = _ondeLe(), pais = _COUNTRY_VIEWS[o.pais];
      poeAlvo(Number.isFinite(o.lat) && Number.isFinite(o.lng) ? { nome: o.label, lat: o.lat, lng: o.lng } : pais ? { pais: o.pais, lat: pais[0], lng: pais[1] } : alvo);
      onde[0] = alvo.lat; onde[1] = alvo.lng;
    }
    async function aoSitio() {
      try {
        if ((await navigator.permissions.query({ name: 'geolocation' })).state !== 'granted') return;
        const c = (await _localizarUma(600000)).coords, a = alvo, perto = a.nome && Math.hypot(c.latitude - a.lat, (c.longitude - a.lng) * Math.cos(a.lat * Math.PI / 180)) < 0.14;   // uns 15 km: é a terra que já se conhece
        if (vivo && voo < 1.1) poeAlvo({ nome: perto ? a.nome : '', lat: c.latitude, lng: c.longitude });
      } catch (_) { /* fica o sítio que já se sabia */ }
    }

    const faseDe = (x) => { let i = FIM; while (i && x < INI[i]) i--; return i; };
    function quadro(agora) {
      if (!vivo) return;
      const dt = Math.min(0.05, (agora - antes) / 1000 || 0), bruto = agora - antes; antes = agora; 
      if (voo < VOO.fim && rodando) voo = Math.min(VOO.fim, voo + Math.min(0.25, Math.max(0, bruto) / 1000));   // segundos reais, também num aparelho lento
      const naTerra = voo < VOO.casa; if (rodando && voo >= CEU) seg += dt;
      // aparelho lento: baixa a resolução até a animação correr bem
      if (bruto > 0 && bruto < 400 && seg > 0.4 && voo >= VOO.fim) { medidos++; if (bruto > 30) lentos++; if (bruto > 55) presos++; if (presos >= 5) { cena.alivia(); medidos = lentos = presos = 0; } else if (medidos >= 24) { if (lentos > 12) cena.alivia(); medidos = lentos = presos = 0; } }
      if (salto) {
        salto.q = Math.min(1, salto.q + dt / 0.9); tempo = salto.de + (salto.para - salto.de) * suave(salto.q);
        poePainel(faseDe(salto.para)); if (salto.q === 1) salto = null;
      } else if (rodando && !naTerra) {
        const i = faseDe(tempo), preso = painel.querySelector('.intro-prof:hover, .intro-prof:focus-visible') && i !== FIM;
        tempo = Math.min(TOTAL, tempo + dt * INTRO_RITMO); if (preso) tempo = Math.min(tempo, em(i, 0.999));
        if (paraEm != null && tempo >= paraEm) { tempo = paraEm; rodando = false; mostraPausa(); }
        poePainel(faseDe(tempo));
      }
      desenhaInstante();
      requestAnimationFrame(quadro);
    }
    function desenhaInstante() {
      const fim = entre(tempo, em(FIM, 0.5), TOTAL);
      aoDar();
      desvio.az += (ponteiro[0] * 5 + fim * 7 * Math.sin(seg * 0.22) - desvio.az) * 0.06; desvio.el += (ponteiro[1] * 2 - desvio.el) * 0.06;
      const vez = aVez(), ar = voo < VOO.fim;
      raiz.classList.toggle('no-globo', voo < VOO.casa - 0.2);
      if (!ar || voo >= CEU) {
        desvio.longe = 1 + 2.2 * (1 - trava((voo - CEU) / (VOO.fim - CEU)));
        noite.style.opacity = cena.estado(tempo, seg, desvio, vez).toFixed(3); cena.desenha();
      }
      if (ar) {
        onde[0] += (alvo.lat - onde[0]) * 0.12; onde[1] += (((alvo.lng - onde[1] + 540) % 360 + 360) % 360 - 180) * 0.12;
        const q = cena.globo.desenha(voo, onde); marco.style.translate = `${q.x.toFixed(1)}px ${q.y.toFixed(1)}px`; 
        // o nome não sai do ecrã nem passa por cima dos botões
        const b = marco.firstChild, meia = b.offsetWidth / 2 + 12; b.style.left = (Math.max(meia, Math.min(raiz.clientWidth - meia, q.x)) - q.x).toFixed(1) + 'px';
        marco.style.opacity = (q.v * entre(q.y - b.offsetHeight, 84, 124)).toFixed(2);
      } else if (!marco.hidden) { marco.hidden = true; cena.globo.fecha(); }
      poeTraco(vez.p);
      enche.forEach((e, i) => { e.style.transform = 'scaleX(' + lim((tempo - INI[i]) / INTRO_FASES[i].dur).toFixed(3) + ')'; });
    }
    // ── Andar à volta da casa (pedido do dono, 2027-01-02): arrastar roda, a roda do rato aproxima do
    // sítio onde está o ponteiro, as setas e o + e o − fazem o mesmo, e "Repor a vista" devolve a
    // câmara ao guião. A obra não para. Funciona também com o dedo.
    const quer = { az: 0, el: 0, zoom: 1, rato: [0, 0] }, mao = cena.mao; let pegou = null, larga = false, rodou = false;
    const pega = () => {
      if (mao.f < 1 || larga) { [mao.az, mao.el] = cena.olhar; if (!mao.f) { mao.zoom = quer.zoom = 1; mao.x = mao.y = mao.z = 0; } else { const f = mao.f; mao.zoom = 1 + f * (mao.zoom - 1); quer.zoom = mao.zoom; for (const k of 'xyz') mao[k] *= f; } quer.az = mao.az; quer.el = mao.el; }
      mao.f = 1; larga = false; rodou = true;
    };
    const naObra = () => voo >= VOO.casa;
    const gira = (x, y) => { quer.az -= x; quer.el = lim(quer.el + y, 7, 88.5); };
    const aproxima = (k, px, py) => { quer.zoom = lim(quer.zoom * k, 0.3, 1.5); quer.rato = [px, py]; };
    const solta = () => { if (!mao.f) return; larga = true; mao.az = quer.az = mao.az - 360 * Math.round((mao.az - cena.olhar[3]) / 360); };   // pelo lado mais curto
    // um passo: a câmara vai atrás do que se pediu, com suavidade. Conta o tempo que passou, e não as
    // imagens: num aparelho lento chega ao sítio ao mesmo tempo
    let deu = performance.now();
    function aoDar() {
      const x = performance.now(), s = (x - deu) / 1000, anda = (v) => 1 - Math.exp(-v * s); deu = x;
      if (mao.f && !larga) {
        mao.az += (quer.az - mao.az) * anda(15); mao.el += (quer.el - mao.el) * anda(15);
        const de = mao.zoom, para = Math.abs(quer.zoom - de) < 0.001 ? quer.zoom : de + (quer.zoom - de) * anda(10.5);
        if (para < de) { const d = cena.aoPonteiro(...quer.rato), q = 1 - para / de; mao.x = lim(mao.x + d[0] * q, -12, 12); mao.y = lim(mao.y + d[1] * q, -3, 5); mao.z = lim(mao.z + d[2] * q, -8, 8); }
        else if (para > de) { const q = de < 1 ? Math.max(0, (1 - para) / (1 - de)) : 0; for (const k of 'xyz') mao[k] *= q; }   // ao afastar, a casa volta ao meio
        mao.zoom = para;
      } else if (larga) { mao.f = mao.f < 0.004 ? 0 : mao.f * (1 - anda(7.7)); if (!mao.f) larga = false; }
      repor.hidden = !mao.f || larga; roda.hidden = rodou || !naObra() || faseVista < 1;
    }
    repor.onclick = () => { solta(); if (document.activeElement === repor) raiz.focus({ preventScroll: true }); };
    const fora = (e) => e.target.closest('button, label, select');
    const agarra = (e) => { if (e.button || fora(e) || !naObra() || pegou) return; pega(); pegou = { id: e.pointerId, x: e.clientX, y: e.clientY }; try { raiz.setPointerCapture(e.pointerId); } catch (_) {} raiz.classList.add('a-rodar'); };
    const arrasta = (e) => { if (!pegou || e.pointerId !== pegou.id) return; gira((e.clientX - pegou.x) * 0.28, (e.clientY - pegou.y) * 0.2); pegou.x = e.clientX; pegou.y = e.clientY; };
    const deixa = (e) => { if (pegou && e.pointerId === pegou.id) { pegou = null; raiz.classList.remove('a-rodar'); } };
    const rodinha = (e) => {
      e.preventDefault(); if (!naObra()) return; pega();
      const r = raiz.getBoundingClientRect(), z = r.width / raiz.clientWidth || 1;
      aproxima(Math.exp(lim(e.deltaY * (e.deltaMode ? 30 : 1) * (e.ctrlKey ? 5 : 1), -160, 160) * 0.0016), (e.clientX - r.left) / z, (e.clientY - r.top) / z);
    };
    raiz.addEventListener('pointerdown', agarra); raiz.addEventListener('pointermove', arrasta); raiz.addEventListener('pointerup', deixa); raiz.addEventListener('pointercancel', deixa); raiz.addEventListener('wheel', rodinha, { passive: false });

    const mexe = (e) => { if (e.pointerType === 'mouse') ponteiro = [e.clientX / window.innerWidth * 2 - 1, e.clientY / window.innerHeight * 2 - 1]; };
    const tecla = (e) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); window._introSair(); return; }
      const passo = { ArrowLeft: [-15, 0], ArrowRight: [15, 0], ArrowUp: [0, 8], ArrowDown: [0, -8], '+': 0.8, '=': 0.8, '-': 1.25 }[e.key];
      if (passo && naObra() && !e.ctrlKey && !e.metaKey && e.target.tagName !== 'SELECT') {
        e.preventDefault(); pega();
        if (passo.length) gira(...passo); else { const r = raiz.getBoundingClientRect(), z = r.width / raiz.clientWidth || 1, q = cena.projeta([0, 2, 0]); aproxima(passo, q[0], q[1]); }
        return;
      }
      if (e.key !== 'Tab') return;
      const b = [...raiz.querySelectorAll('button, select')].filter(x => x.offsetParent !== null && getComputedStyle(x).visibility !== 'hidden'), i = b.indexOf(document.activeElement);
      if (i < 0 || (e.shiftKey ? i === 0 : i === b.length - 1)) { e.preventDefault(); b[e.shiftKey ? b.length - 1 : 0].focus(); }
    };
    canvas.addEventListener('webglcontextlost', () => { if (vivo) window._introSair(); });
    window.addEventListener('pointermove', mexe); window.addEventListener('resize', mede); document.addEventListener('keydown', tecla, true);
    window.addEventListener('hx-intro-fim', () => {
      raiz.removeEventListener('pointerdown', agarra); raiz.removeEventListener('pointermove', arrasta); raiz.removeEventListener('pointerup', deixa); raiz.removeEventListener('pointercancel', deixa); raiz.removeEventListener('wheel', rodinha);
      vigia.disconnect(); window.removeEventListener('pointermove', mexe); window.removeEventListener('resize', mede); document.removeEventListener('keydown', tecla, true);
      // espera pelo fim do esbatimento do ecrã (ver _introSair)
      setTimeout(() => { vivo = false; cena.fecha(); [canvas, noite, linhas, etiqueta, marco, painel, barra, pausa, roda, repor].forEach(x => x.remove()); raiz.classList.remove('pronta', 'no-fim', 'no-globo', 'a-rodar'); window.hxIntro.agora = null; }, 420);
    }, { once: true });

    // Os textos todos, na língua do site. Mudá-la (no #introLingua) não recomeça a obra.
    function escreve() {
      roda.lastChild.textContent = t('introRodar'); repor.lastChild.textContent = t('introRepor');
      saltar.textContent = t('introSaltar'); raiz.setAttribute('aria-label', t('introAria')); barra.setAttribute('aria-label', t('introFases')); mostraPausa();
      if (lingua) { lingua.value = currentLang; lingua.previousElementSibling.textContent = currentLang.toUpperCase(); }
      [...barra.children].forEach((b, i) => { const n = t(INTRO_FASES[i].nome); b.lastChild.textContent = n; b.setAttribute('aria-label', n); });
      poeAlvo(alvo);
      const i = Math.max(0, faseVista); faseVista = -1; naEtiqueta = null; poePainel(i); mede(); desenhaInstante();
    }
    const vigia = new MutationObserver(escreve); vigia.observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] });
    escreve();
    // para os testes e para afinar: mostrar um instante exato, parado (`mais` = segundos depois do fim; `globo` = segundos de voo)
    window.hxIntro.agora = {
      ver(s, mais = 0) { rodando = false; salto = null; voo = VOO.fim; tempo = lim(s, 0, TOTAL); seg = s + mais; mostraPausa(); poePainel(faseDe(tempo)); desenhaInstante(); }, total: TOTAL, ini: INI,
      globo(v) { aoGlobo(v); rodando = false; salto = null; seg = Math.max(0, v - CEU); tempo = Math.max(0, v - VOO.casa) * INTRO_RITMO; mostraPausa(); poePainel(0); desenhaInstante(); return { ...alvo, nome: marco.firstChild.textContent }; }, voo: { ...VOO, ceu: CEU },
      // ver a casa de um ângulo exato (graus à volta, graus de altura, aproximação)
      olha(az, el, zoom = 1) { pega(); Object.assign(mao, { az, el, zoom, x: 0, y: 0, z: 0 }); Object.assign(quer, { az, el, zoom }); desenhaInstante(); },
      get estado() { return { voo, tempo, alvo, olhar: cena.olhar.slice(0, 2), mao: { ...mao } }; },
    };
    function comeca() {
      if (!vivo || !document.documentElement.classList.contains('hx-intro')) return;
      if (chegaram()) { aoGlobo(0); aoSitio(); desenhaInstante(); }   // sem as imagens, ou com as animações reduzidas, começa logo na casa
      raiz.classList.add('pronta'); raiz.tabIndex = -1; raiz.focus({ preventScroll: true });
      requestAnimationFrame((x) => { antes = x; quadro(x); });
    }
    // Espera um pouco pelas imagens do globo. Quem acabou de abrir a página tem 6 s até a intro desistir (index.html)
    const imagens = window._introGlobo || [], chegaram = () => imagens.length > 0 && imagens.every(m => m.complete && m.naturalWidth), agora = performance.now();
    const espera = !imagens.length || chegaram() ? 0 : window._introPressa ? lim(5000 - agora, 0, 1500) : 3000;
    if (!espera) comeca();
    else Promise.race([Promise.all(imagens.map(m => m.decode())), new Promise((sim) => setTimeout(sim, espera))]).then(comeca, comeca);
    return true;
  }
  window.hxIntro = { abrir, agora: null };
})();
