/* Banner do cabeçalho: a intro 3D (a casa a ser construída) em ciclo, à velocidade 1
   (pedido do dono, 01/01/2027). É um vídeo mudo gravado da própria intro
   (scripts/gerar-banner.js): ao lado do mapa, a cena 3D a correr sempre gastava a
   placa gráfica e a bateria. A frase está sempre à vista; por baixo, em letra pequena, a
   fase e a atividade do momento, em HTML para seguirem a língua do site.
   Há um vídeo de dia, em fundo branco, e um ao anoitecer, para o modo escuro; a imagem
   parada de cada um está no CSS (.bn-foto).
   Só se carrega a partir de 1280px e depois do load (ver o #bannerCasa no index.html).
   Servido com cache de 1 ano: ao editar, mudar o número no nome do ficheiro e no
   index.html. As durações e as frações são as do INTRO_FASES (testes/copias.test.js). */
const BANNER_VIDEO = { claro: '/intro-banner-claro.v1.mp4', escuro: '/intro-banner.v2.mp4' };
// [nome da fase, segundos, [[atividade, fração da fase em que entra], …]]
const BANNER_FASES = [
  ['introProjeto', 2.4, [['topografia', 0], ['arquitetura_projetos', 0.3], ['engenharia_civil', 0.64]]],
  ['introFundacoes', 2.4, [['escavacao', 0], ['betao_cimento', 0.55]]],
  ['introEstrutura', 4, [['cofragem', 0], ['pedreiros', 0.34], ['alvenaria', 0.66]]],
  ['introCobertura', 2.6, [['isolamento', 0], ['impermeabilizacao', 0.3], ['telhados_coberturas', 0.64]]],
  ['introInstalacoes', 4.4, [['eletricistas', 0], ['picheleiros', 0.27], ['climatizacao_avac', 0.5], ['energias_renovaveis', 0.77]]],
  ['introJanelas', 3.4, [['caixilharia', 0], ['vidraceiros', 0.27], ['portoes_vedacoes', 0.54], ['serralharia', 0.79]]],
  ['introAcabamentos', 3.8, [['pintores', 0], ['pavimentos', 0.24], ['carpinteiros', 0.48], ['moveis_medida', 0.74]]],
  ['introExterior', 3.6, [['vedacoes_muros', 0], ['piscinas', 0.24], ['calcetamento', 0.49], ['paisagismo_jardins', 0.74]]],
  ['introFim', 2.6, []],
];

(function () {
  const casa = document.getElementById('bannerCasa');
  if (!casa || casa.dataset.pronto) return;
  casa.dataset.pronto = '1';
  const txt = document.getElementById('bnTxt');
  const FIM = BANNER_FASES.length - 1, INI = BANNER_FASES.map((_, i) => BANNER_FASES.slice(0, i).reduce((s, f) => s + f[1], 0));
  const rede = navigator.connection || {};
  const parado = (window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches) || rede.saveData || /2g|3g/.test(rede.effectiveType || '');

  // sem movimento, ou ligação lenta (como a intro): fica a casa pronta, com a frase
  if (parado) return;

  const fase = document.createElement('div');
  fase.className = 'bn-fase';
  fase.setAttribute('aria-hidden', 'true');
  fase.innerHTML = '<b></b> <span></span>';
  const [nome, ativ] = fase.children;
  let posto = '';
  function escreve(i, q) {
    const f = BANNER_FASES[i], a = f[2].filter(x => x[1] <= q).pop(), sc = (translations[currentLang] || translations.pt).sectors || {};
    const estado = currentLang + i + (a ? a[0] : '');
    if (estado === posto) return;
    posto = estado;
    txt.classList.toggle('no-fim', i === FIM);
    nome.textContent = a ? t(f[0]) : '';   // com a casa pronta não há nada a dizer
    ativ.textContent = a ? sc[a[0]] || a[0] : '';
  }

  const barra = document.createElement('div');
  barra.className = 'bn-fases';
  barra.setAttribute('aria-hidden', 'true');
  barra.innerHTML = BANNER_FASES.slice(0, FIM).map(f => '<i style="flex-grow:' + f[1] + '"><b></b></i>').join('');
  txt.append(fase, barra);
  const enche = barra.querySelectorAll('b');

  const v = document.createElement('video');
  v.className = 'bn-video';
  v.muted = v.loop = v.playsInline = true;
  v.preload = 'auto';
  v.tabIndex = -1;
  v.setAttribute('aria-hidden', 'true');
  // ao mudar de tema troca-se o vídeo no mesmo instante da obra
  let tema = '';
  function veste() {
    const quer = document.documentElement.getAttribute('data-theme') === 'dark' ? 'escuro' : 'claro';
    if (quer === tema) return;
    const s = v.currentTime;
    tema = quer;
    casa.classList.remove('a-correr');
    v.src = BANNER_VIDEO[tema];
    if (s) v.addEventListener('loadedmetadata', () => { v.currentTime = s; }, { once: true });
  }
  veste();

  function mostra() {
    const s = v.currentTime;
    let i = FIM; while (i && s < INI[i]) i--;
    escreve(i, (s - INI[i]) / BANNER_FASES[i][1]);
    enche.forEach((e, k) => { e.style.transform = 'scaleX(' + Math.min(1, Math.max(0, (s - INI[k]) / BANNER_FASES[k][1])).toFixed(3) + ')'; });
  }
  v.addEventListener('timeupdate', mostra);

  const PAUSA = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z"/></svg>', TOCA = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5.2v13.6L19 12z"/></svg>';
  const bt = document.createElement('button');
  bt.type = 'button';
  bt.className = 'bn-pausa';
  let querParado = false;   // parou-o a pessoa: não recomeça sozinho
  const mostraBt = () => { bt.innerHTML = querParado ? TOCA : PAUSA; bt.setAttribute('aria-label', t(querParado ? 'introContinuar' : 'introPausa')); };
  // corre só quando se vê: separador à vista, cabeçalho no ecrã e intro grande fechada
  let aVista = true;
  const decide = () => {
    if (querParado || !aVista || document.hidden || document.documentElement.classList.contains('hx-intro')) v.pause();
    else { const p = v.play(); if (p) p.catch(() => {}); }   // se o browser não deixar, fica a imagem
  };
  bt.onclick = () => { querParado = !querParado; mostraBt(); decide(); };
  mostraBt();
  v.addEventListener('playing', () => casa.classList.add('a-correr'));
  document.getElementById('bnCena').appendChild(v);
  casa.appendChild(bt);
  document.addEventListener('visibilitychange', decide);
  if (window.IntersectionObserver) new IntersectionObserver(e => { aVista = e[e.length - 1].isIntersecting; decide(); }).observe(casa);
  // a classe hx-intro (intro aberta), a língua e o tema mudam no <html>
  new MutationObserver(() => { veste(); decide(); mostraBt(); mostra(); }).observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'lang', 'data-theme'] });
  decide();
})();
