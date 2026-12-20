/* Banner do cabeçalho: "Como funciona" em 15 segundos (pedido do dono, 20/12/2026).
   Um vídeo feito em código, não um ficheiro de vídeo: fica nítido em qualquer
   ecrã, traduz-se com a página (PT/EN/FR/ES/DE) e pesa poucos KB.
   Só se carrega a partir de 1280px (ver o fim do #navAdBanner no index.html);
   sem este ficheiro o slide mostra o texto que está no HTML.
   Quem roda os anúncios é o app.vNNN.js, de 15 em 15 s: este guião cabe nesses
   15 s e recomeça sempre que o slide volta a ficar .active.
   Servido com cache de 1 ano: ao editar, mudar o número no nome do ficheiro e
   no index.html. */
(function () {
  var slide = document.querySelector('#navAdBanner .nav-ad-demo');
  if (!slide || slide.dataset.pronto) return;
  slide.dataset.pronto = '1';

  var TXT = {
    pt: { selo: 'Como funciona', p: [['Diga o que precisa', 'Escreva o serviço ou a cidade.'], ['Veja quem está perto', 'As empresas aparecem no mapa.'], ['Peça orçamento', 'O pedido vai direto para a empresa.'], ['Compare e escolha', 'As respostas num só lugar.']],
      q: 'eletricista', of: 'Eletricista', km: 'a 1,2 km', alv: 'Alvará verificado', bt: 'Pedir orçamento', env: 'Pedido enviado', emp: 'Empresa', cta: 'Experimente<br>agora', pr: ['480 €', '520 €', '610 €'] },
    en: { selo: 'How it works', p: [['Say what you need', 'Type a service or a city.'], ['See who is nearby', 'Companies show up on the map.'], ['Ask for a quote', 'Your request goes straight to the company.'], ['Compare and choose', 'All the replies in one place.']],
      q: 'electrician', of: 'Electrician', km: '1.2 km away', alv: 'Verified licence', bt: 'Get a quote', env: 'Request sent', emp: 'Company', cta: 'Try it<br>now', pr: ['€480', '€520', '€610'] },
    fr: { selo: 'Comment ça marche', p: [['Dites votre besoin', 'Écrivez un service ou une ville.'], ['Voyez qui est proche', 'Les entreprises s’affichent sur la carte.'], ['Demandez un devis', 'La demande va droit à l’entreprise.'], ['Comparez, choisissez', 'Les réponses réunies ici.']],
      q: 'électricien', of: 'Électricien', km: 'à 1,2 km', alv: 'Licence vérifiée', bt: 'Demander un devis', env: 'Demande envoyée', emp: 'Entreprise', cta: 'Essayez<br>maintenant', pr: ['480 €', '520 €', '610 €'] },
    es: { selo: 'Cómo funciona', p: [['Diga qué necesita', 'Escriba el servicio o la ciudad.'], ['Vea quién está cerca', 'Las empresas aparecen en el mapa.'], ['Pida presupuesto', 'La solicitud va directa a la empresa.'], ['Compare y elija', 'Las respuestas en un solo lugar.']],
      q: 'electricista', of: 'Electricista', km: 'a 1,2 km', alv: 'Licencia verificada', bt: 'Pedir presupuesto', env: 'Solicitud enviada', emp: 'Empresa', cta: 'Pruébelo<br>ahora', pr: ['480 €', '520 €', '610 €'] },
    de: { selo: 'So funktioniert’s', p: [['Suche starten', 'Leistung oder Stadt eingeben.'], ['Wer ist in der Nähe?', 'Die Firmen erscheinen auf der Karte.'], ['Angebot anfragen', 'Die Anfrage geht direkt an die Firma.'], ['Vergleichen, wählen', 'Alle Antworten an einem Ort.']],
      q: 'Elektroinstallation', of: 'Elektriker', km: '1,2 km entfernt', alv: 'Geprüfte Lizenz', bt: 'Angebot anfragen', env: 'Anfrage gesendet', emp: 'Firma', cta: 'Jetzt<br>testen', pr: ['480 €', '520 €', '610 €'] }
  };
  // Início de cada passo (ms); o último fica parado até o slide mudar, aos 15 s
  var INI = [0, 3500, 6700, 10300], FIM = 14600;

  var css = '#navAdBanner .nav-ad-demo.nav-ad-content{padding:0;gap:0;cursor:pointer;text-align:left}' +
  '.hxd{position:absolute;inset:0;display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.32fr);align-items:center;gap:14px;padding:14px 14px 14px 20px;color:#0f172a;font-family:inherit;overflow:hidden}' +
  '.hxd *{box-sizing:border-box}' +
  '.hxd-t{display:flex;flex-direction:column;align-items:flex-start;min-width:0;height:100%;justify-content:center}' +
  '.hxd-selo{background:#2563eb;color:#fff;font-size:14px;font-weight:700;line-height:1.3;padding:4px 12px;border-radius:999px;white-space:nowrap}' +
  '.hxd-cx{position:relative;width:100%;height:64px;margin:12px 0 16px}' +
  '.hxd-p{position:absolute;inset:0;opacity:0;transform:translateY(14px);transition:opacity .3s,transform .45s cubic-bezier(.2,.8,.2,1)}' +
  '.hxd-p.foi{transform:translateY(-14px)}' +
  '.hxd-p.on{opacity:1;transform:none}' +
  '.hxd-p b{display:block;font-size:25px;line-height:1.22;font-weight:700;letter-spacing:-.01em}' +
  '.hxd-p span{display:none;font-size:17px;line-height:1.35;color:#475569;margin-top:6px}' +
  '.hxd-bar{display:flex;gap:6px;width:100%;max-width:230px}' +
  '.hxd-bar i{flex:1;height:5px;border-radius:5px;background:#cbd5e1;overflow:hidden}' +
  '.hxd-bar i::after{content:"";display:block;height:100%;border-radius:5px;background:#2563eb;transform:scaleX(0);transform-origin:0 0}' +
  '.hxd-bar i.foi::after{transform:none}' +
  '.hxd-bar i.on::after{transform:none;transition:transform var(--d,3s) linear}' +
  '.hxd-lista{display:none}' +
  /* palco */
  '.hxd-s{position:relative;height:100%;min-width:0;border-radius:14px;overflow:hidden;background:#eaf1e6;box-shadow:0 0 0 1px rgba(15,23,42,.1),0 10px 24px -10px rgba(15,23,42,.35);contain:strict}' +
  '.hxd-m{position:absolute;inset:0;width:100%;height:100%;transform:scale(1.35);transition:transform 1.5s cubic-bezier(.2,.7,.2,1)}' +
  '.hxd-veu{position:absolute;inset:0;background:rgba(239,246,255,.78);transition:opacity .6s}' +
  '.hxd-q{position:absolute;left:5%;right:5%;top:calc(50% - 23px);height:46px;display:flex;align-items:center;gap:8px;padding:0 5px 0 12px;border-radius:12px;background:#fff;box-shadow:0 8px 22px -8px rgba(15,23,42,.45);transition:top .6s cubic-bezier(.3,.8,.3,1),opacity .3s}' +
  '.hxd-q>svg{flex:none;width:18px;height:18px;color:#64748b}' +
  '.hxd-q em{flex:1;min-width:0;font-style:normal;font-size:16px;font-weight:600;white-space:nowrap;overflow:hidden}' +
  '.hxd-q em::after{content:"";display:inline-block;width:2px;height:18px;margin-left:2px;background:#2563eb;vertical-align:-3px;animation:hxdPisca 1s steps(1) infinite}' +
  '.hxd-q u{flex:none;display:flex;align-items:center;justify-content:center;width:38px;height:36px;border-radius:9px;background:#2563eb;color:#fff;transition:transform .15s}' +
  '.hxd-q u svg{width:18px;height:18px}' +
  '.hxd .clic{transform:scale(.9) !important}' +
  '.hxd-pin{position:absolute;width:38px;height:42px;margin:-21px 0 0 -19px;opacity:0;transform:translateY(-70px);transition:none}' +
  '.hxd-pin svg{width:100%;height:100%;display:block;filter:drop-shadow(0 4px 5px rgba(15,23,42,.35))}' +
  '.hxd-pin.forte{z-index:1}' +
  '.hxd-pin.forte::before{content:"";position:absolute;inset:-7px;border-radius:50%;background:rgba(37,99,235,.35);opacity:0}' +
  '.hxd[data-c="2"] .hxd-pin{opacity:1;transform:none;transition:transform .55s cubic-bezier(.3,1.6,.5,1) var(--a),opacity .2s var(--a)}' +
  '.hxd[data-c="2"] .hxd-pin.sel{transform:scale(1.3);transition:transform .35s cubic-bezier(.3,1.6,.5,1)}' +
  '.hxd-pin.sel::before{animation:hxdOnda 1.1s ease-out infinite}' +
  '.hxd-pin .cor{fill:#f08c0a;transition:fill .25s}.hxd-pin.sel .cor{fill:#2563eb}' +
  '.hxd-f{position:absolute;inset:10px;display:flex;flex-direction:column;justify-content:space-between;gap:8px;max-width:340px;margin:0 auto;padding:13px;border-radius:13px;background:#fff;box-shadow:0 12px 28px -10px rgba(15,23,42,.5);opacity:0;transform:scale(.25);transform-origin:56% 60%;transition:opacity .25s,transform .5s cubic-bezier(.25,1.25,.5,1)}' +
  '.hxd[data-c="3"] .hxd-f{opacity:1;transform:none}' +
  '.hxd[data-c="4"] .hxd-f{transform:scale(.94)}' +
  '.hxd-fc{display:flex;gap:11px;align-items:center;min-width:0}' +
  '.hxd-lg{flex:none;display:flex;align-items:center;justify-content:center;width:50px;height:50px;border-radius:12px;background:#c48003;color:#fff}' +
  '.hxd-lg svg{width:27px;height:27px}' +
  '.hxd-fc div{min-width:0}' +
  '.hxd-fc b{display:block;font-size:19px;font-weight:700;line-height:1.25}' +
  '.hxd-fc small{display:block;font-size:14px;line-height:1.35;color:#475569}' +
  '.hxd-alv{display:flex;align-items:center;gap:6px;font-size:14px;font-weight:600;line-height:1.3;color:#15803d;white-space:nowrap}' +
  '.hxd-alv svg{flex:none;width:17px;height:17px}' +
  '.hxd-bt{position:relative;flex:none;height:42px;border-radius:10px;background:#2563eb;color:#fff;font-size:16px;font-weight:700;overflow:hidden;transition:transform .15s,background .25s}' +
  '.hxd-bt span{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;gap:7px;white-space:nowrap;transition:transform .35s cubic-bezier(.2,.8,.2,1)}' +
  '.hxd-bt span+span{transform:translateY(100%)}' +
  '.hxd-bt svg{width:19px;height:19px}' +
  '.hxd-bt.env{background:#15803d}.hxd-bt.env span{transform:translateY(-100%)}.hxd-bt.env span+span{transform:none}' +
  '.hxd-r{position:absolute;inset:10px;display:flex;flex-direction:column;gap:7px;max-width:400px;margin:0 auto}' +
  '.hxd-r div{flex:1;min-height:0;display:flex;align-items:center;gap:10px;padding:0 12px;border-radius:11px;background:#fff;box-shadow:0 6px 16px -8px rgba(15,23,42,.5);font-size:16px;font-weight:600;white-space:nowrap;opacity:0;transform:translateX(110%)}' +
  '.hxd[data-c="4"] .hxd-r div{opacity:1;transform:none;transition:transform .55s cubic-bezier(.2,1.1,.4,1) var(--a),opacity .2s var(--a),background .3s,color .3s}' +
  '.hxd-r b{margin-left:auto;font-size:18px;font-weight:700}' +
  '.hxd-r i{flex:none;width:24px;height:24px;border-radius:50%;border:2px solid #cbd5e1;display:flex;align-items:center;justify-content:center;transition:background .25s,border-color .25s}' +
  '.hxd-r i svg{width:15px;height:15px;opacity:0;color:#15803d}' +
  '.hxd-r .ok{background:#15803d !important;color:#fff}.hxd-r .ok i{background:#fff;border-color:#fff}.hxd-r .ok i svg{opacity:1}' +
  '.hxd[data-c="4"] .hxd-r.feito div:not(.ok){opacity:.6;transition:opacity .3s}' +
  '.hxd-cf{position:absolute;width:9px;height:10px;margin:-5px;opacity:0;clip-path:polygon(50% 0,100% 25%,100% 75%,50% 100%,0 75%,0 25%)}' +
  '.hxd-cf.on{animation:hxdCf 1.1s cubic-bezier(.15,.7,.4,1) forwards}' +
  '.hxd-rato{position:absolute;left:0;top:0;width:25px;height:25px;z-index:3;opacity:0;filter:drop-shadow(0 2px 3px rgba(15,23,42,.45));transition:transform .75s cubic-bezier(.4,.1,.2,1),opacity .25s}' +
  '.hxd-rato.on{opacity:1}' +
  '.hxd-rato svg{width:100%;height:100%;display:block}' +
  '.hxd-rato::before{content:"";position:absolute;left:-14px;top:-14px;width:34px;height:34px;border-radius:50%;border:3px solid #2563eb;opacity:0}' +
  '.hxd-rato.bate::before{animation:hxdOnda .5s ease-out}' +
  '.hxd[data-c="2"] .hxd-m,.hxd[data-c="3"] .hxd-m{transform:none}' +
  '.hxd[data-c="2"] .hxd-veu{opacity:0}' +
  '.hxd[data-c="2"] .hxd-q{top:9px}' +
  '.hxd[data-c="2"] .hxd-q em::after{display:none}' +
  '.hxd[data-c="3"] .hxd-q,.hxd[data-c="4"] .hxd-q{top:9px;opacity:0}' +
  /* o botão da direita só existe quando há largura; em baixo, o slide inteiro é clicável */
  '.hxd-cta{display:none;flex-direction:column;align-items:center;gap:10px;border:0;background:none;color:#1d4ed8;font:inherit;font-size:18px;font-weight:700;line-height:1.25;text-align:center;cursor:pointer}' +
  '.hxd-cta span+span{display:flex;align-items:center;justify-content:center;width:66px;height:66px;border-radius:50%;background:#2563eb;color:#fff;transition:transform .2s}' +
  '.hxd-cta svg{width:30px;height:30px}' +
  '.nav-ad-demo:hover .hxd-cta span+span{transform:scale(1.07)}' +
  '.hxd-cta:focus-visible{outline:3px solid #2563eb;outline-offset:4px;border-radius:12px}' +
  '.hxd-sr{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}' +
  '.hxd.sem *,.hxd.sem *::before,.hxd.sem *::after{transition:none !important;animation:none !important}' +
  '@keyframes hxdPisca{50%{opacity:0}}' +
  '@keyframes hxdOnda{from{opacity:.9;transform:scale(.5)}to{opacity:0;transform:scale(1.7)}}' +
  '@keyframes hxdCf{0%{opacity:1;transform:none}70%{opacity:1}100%{opacity:0;transform:translate(var(--x),var(--y)) rotate(220deg)}}' +
  /* larguras: a faixa tem 440px num portátil, 930 em 1920 e 1570 em 2560 */
  '@container (max-width:519px){.hxd-selo{font-size:13px;padding:3px 10px}.hxd-p b{font-size:22px}.hxd-cx{height:56px}.hxd-q{left:4%;right:4%;padding-left:11px;gap:6px}.hxd-q>svg{display:none}.hxd-r{gap:6px}.hxd-r div{gap:8px;padding:0 10px}}' +
  /* portátil pequeno, sobretudo em francês e alemão (coluna da direita mais larga) */
  '@container (max-width:449px){.hxd{grid-template-columns:minmax(0,1fr) minmax(0,1.5fr);gap:10px;padding:12px 11px 12px 15px}.hxd-selo{font-size:12px;padding:3px 9px}.hxd-p b{font-size:20px}.hxd-q{padding-left:9px;padding-right:4px;gap:4px}.hxd-q u{width:34px;height:36px}.hxd-f{inset:8px;padding:11px}.hxd-fc{gap:9px}.hxd-lg{width:42px;height:42px}.hxd-fc b{font-size:17px}.hxd-fc small,.hxd-alv{font-size:13px}.hxd-bt{font-size:14px}.hxd-bt span{gap:5px}.hxd-bt svg{width:16px;height:16px}.hxd-r{inset:8px}.hxd-r div{gap:7px;padding:0 9px;font-size:14px}.hxd-r b{font-size:15.5px}.hxd-r i{width:19px;height:19px}.hxd-r i svg{width:12px;height:12px}}' +
  '@container (min-width:760px){.hxd{grid-template-columns:270px minmax(0,1fr) auto;gap:24px;padding:14px 22px 14px 28px}.hxd-p b{font-size:26px}.hxd-p span{display:block}.hxd-cx{height:88px;margin:12px 0 12px}.hxd-cta{display:flex}.hxd-selo{font-size:15px}}' +
  '@container (min-width:1200px){.hxd{grid-template-columns:330px 250px minmax(0,1fr) auto;gap:30px}.hxd-p b{font-size:30px}.hxd-p span{font-size:18px}.hxd-cx{height:94px}' +
    '.hxd-lista{display:flex;flex-direction:column;gap:6px;list-style:none;font-size:17px;font-weight:600;color:#64748b}' +
    '.hxd-lista li{display:flex;align-items:center;gap:10px;padding:4px 0;transition:color .3s}.hxd-lista li::before{content:attr(data-n);flex:none;width:28px;height:28px;border-radius:50%;display:flex;align-items:center;justify-content:center;font-size:15px;background:#e2e8f0;color:#334155;transition:background .3s,color .3s}' +
    '.hxd-lista .on{color:#0f172a}.hxd-lista .on::before{background:#2563eb;color:#fff}.hxd-lista .foi::before{background:#15803d;color:#fff}}' +
  /* com a ficha aberta o banner tem 144px: menos linhas em cada quadro */
  '@media (min-width:1280px){body:has(.detail-panel.open) .hxd{padding-top:8px;padding-bottom:8px}body:has(.detail-panel.open) .hxd-cx{margin:6px 0 8px}body:has(.detail-panel.open) .hxd-p span,body:has(.detail-panel.open) .hxd-alv{display:none}body:has(.detail-panel.open) .hxd-cx{height:62px}body:has(.detail-panel.open) .hxd-f,body:has(.detail-panel.open) .hxd-r{inset:6px;gap:5px}body:has(.detail-panel.open) .hxd-f{padding:9px 12px}body:has(.detail-panel.open) .hxd-lg{width:42px;height:42px}body:has(.detail-panel.open) .hxd-lista{gap:0}}';
  var st = document.createElement('style');
  st.textContent = css;
  document.head.appendChild(st);

  var ic = function (d, w) { return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="' + (w || 2.2) + '" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + d + '</svg>'; };
  var LUPA = ic('<circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/>'), RAIO = ic('<path d="M13 2 4 14h7l-1 8 9-12h-7z"/>'), CERTO = ic('<path d="m5 12.5 4.5 4.5L19 7.5"/>', 3);
  var pin = function (x, y, a, forte) {
    return '<div class="hxd-pin' + (forte ? ' forte' : '') + '" style="left:' + x + '%;top:' + y + '%;--a:' + a + 's"><svg viewBox="0 0 38 42"><path class="cor" d="M19 1.5 36 11v20L19 40.5 2 31V11z" stroke="#fff" stroke-width="2.5" stroke-linejoin="round"/><path d="M20.500 11 12.500 22.500h5.500l-1 8.500 8.500-12H20z" fill="#fff"/></svg></div>';
  };
  // Mapa desenhado (não é um sítio a sério): ruas, jardins e rio nas cores do mapa do site
  var MAPA = '<svg class="hxd-m" viewBox="0 0 400 170" preserveAspectRatio="xMidYMid slice" aria-hidden="true"><path fill="#f6f2ea" d="M0 0h400v170H0z"/><path fill="#cfe5c0" d="M28 18h62v40H28zM282 12h54v34h-54zM196 84h44v32h-44z"/><path fill="#a9cbff" d="M0 138c60-16 120 8 190-2s130-28 210-12v46H0z"/><g fill="none" stroke="#fff" stroke-width="7"><path d="M0 70c90-10 180 12 400-8M110 0c-6 50 10 90 4 138M252 0c4 40-10 80 2 130M0 112c120-14 260 10 400-10M180 0c6 40-6 80 0 132"/></g><g fill="none" stroke="#f6c667" stroke-width="5"><path d="M0 34c120 18 250-10 400 14M340 0c-14 40 4 84-8 124"/></g><g fill="none" stroke="#e7e0d2" stroke-width="2"><path d="M20 0v130M60 60v60M145 30v90M215 10v66M300 50v70M372 40v76M0 92h110M180 96h80M250 30h90"/></g></svg>';

  var raiz, E = {}, tempos = [], lingua = '';
  var calmo = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  var qs = function (s) { return raiz.querySelector(s); };
  var qsa = function (s) { return [].slice.call(raiz.querySelectorAll(s)); };

  function montar() {
    lingua = (document.documentElement.lang || 'pt').slice(0, 2);
    var T = TXT[lingua] || TXT.pt;
    var cor = ['#f97316', '#2563eb', '#facc15', '#22c55e'], cf = '';
    for (var k = 0; k < 14; k++) {
      var g = k / 14 * 6.283, d = 46 + (k % 3) * 18;
      cf += '<s class="hxd-cf" style="background:' + cor[k % 4] + ';--x:' + Math.round(Math.cos(g) * d * 1.5) + 'px;--y:' + Math.round(Math.sin(g) * d) + 'px"></s>';
    }
    slide.innerHTML = '<div class="hxd sem" data-c="1">' +
      '<span class="hxd-sr">' + T.selo + ': ' + T.p.map(function (p, i) { return (i + 1) + '. ' + p[0] + ' — ' + p[1]; }).join(' ') + '</span>' +
      '<div class="hxd-t" aria-hidden="true"><span class="hxd-selo">' + T.selo + '</span><div class="hxd-cx">' +
        T.p.map(function (p) { return '<div class="hxd-p"><b>' + p[0] + '</b><span>' + p[1] + '</span></div>'; }).join('') +
      '</div><div class="hxd-bar"><i></i><i></i><i></i><i></i></div></div>' +
      '<ul class="hxd-lista" aria-hidden="true">' + T.p.map(function (p, i) { return '<li data-n="' + (i + 1) + '">' + p[0] + '</li>'; }).join('') + '</ul>' +
      '<div class="hxd-s" aria-hidden="true">' + MAPA +
        pin(17, 52, .05) + pin(34, 82, .2) + pin(56, 60, .32, 1) + pin(74, 84, .44) + pin(85, 50, .56) +
        '<div class="hxd-veu"></div>' +
        '<div class="hxd-q">' + LUPA + '<em></em><u>' + ic('<path d="M5 12h14M13 6l6 6-6 6"/>', 2.6) + '</u></div>' +
        '<div class="hxd-f"><div class="hxd-fc"><span class="hxd-lg">' + RAIO + '</span><div><b>' + T.of + '</b><small>' + T.km + '</small></div></div>' +
          '<div class="hxd-alv">' + ic('<path d="M12 3 5 6v5c0 5 3 8 7 10 4-2 7-5 7-10V6z"/><path d="m9 11.500 2.200 2.200L15.500 9.500"/>') + T.alv + '</div>' +
          '<div class="hxd-bt"><span>' + T.bt + '</span><span>' + CERTO + T.env + '</span></div></div>' +
        '<div class="hxd-r">' + T.pr.map(function (p, i) { return '<div style="--a:' + (.15 + i * .35) + 's"><i>' + CERTO + '</i>' + T.emp + ' ' + 'ABC'.charAt(i) + '<b>' + p + '</b></div>'; }).join('') + '</div>' + cf +
        '<div class="hxd-rato"><svg viewBox="0 0 24 24"><path d="M4 2.500v17l4.700-4.300 3 6.600 3.200-1.400-3-6.500h6.400z" fill="#0f172a" stroke="#fff" stroke-width="1.600" stroke-linejoin="round"/></svg></div>' +
      '</div>' +
      '<button type="button" class="hxd-cta"><span>' + T.cta + '</span><span>' + ic('<path d="M5 12h14M13 6l6 6-6 6"/>', 2.4) + '</span></button></div>';
    raiz = slide.firstChild;
    E = { em: qs('.hxd-q em'), ir: qs('.hxd-q u'), forte: qs('.forte'), bt: qs('.hxd-bt'), r: qs('.hxd-r'), esc: qs('.hxd-r div'), rato: qs('.hxd-rato'), p: qsa('.hxd-p'), b: qsa('.hxd-bar i'), l: qsa('.hxd-lista li'), cf: qsa('.hxd-cf'), q: T.q };
  }

  // A frase escrita cabe sempre inteira (palco estreito, línguas mais compridas)
  function ajustar() {
    var f = 16;
    E.em.style.fontSize = ''; E.em.textContent = E.q;
    while (f > 12 && E.em.scrollWidth > E.em.clientWidth) E.em.style.fontSize = --f + 'px';
    E.em.textContent = '';
  }
  function parar() { tempos.forEach(clearTimeout); tempos = []; }
  function aos(ms, f) { tempos.push(setTimeout(f, ms)); }

  function passo(n) {
    raiz.dataset.c = n + 1;
    [E.p, E.b, E.l].forEach(function (g) { g.forEach(function (el, i) { el.classList.toggle('on', i === n); el.classList.toggle('foi', i < n); }); });
    E.b[n].style.setProperty('--d', ((INI[n + 1] || FIM) - INI[n]) + 'ms');
  }
  // Ponta do rato sobre um elemento do palco (offset*: imune ao zoom da página)
  function centro(el, fx, fy) {
    var x = el.offsetWidth * (fx || .5), y = el.offsetHeight * (fy || .5);
    while (el && !el.classList.contains('hxd-s')) { x += el.offsetLeft; y += el.offsetTop; el = el.offsetParent; }
    return [x, y];
  }
  function rato(el, fx, fy) { var c = centro(el, fx, fy); E.rato.style.transform = 'translate(' + (c[0] - 4) + 'px,' + (c[1] - 2) + 'px)'; }
  function clique(el, depois) {
    E.rato.classList.remove('bate'); void E.rato.offsetWidth; E.rato.classList.add('bate');
    el.classList.add('clic');
    aos(170, function () { el.classList.remove('clic'); if (depois) depois(); });
  }
  function festa() {
    var c = centro(E.esc, .5, .5);
    E.cf.forEach(function (s) { s.style.left = c[0] + 'px'; s.style.top = c[1] + 'px'; s.classList.add('on'); });
  }
  function limpar() {
    parar();
    raiz.classList.add('sem');
    E.em.textContent = '';
    E.forte.classList.remove('sel'); E.bt.classList.remove('env', 'clic'); E.ir.classList.remove('clic');
    E.r.classList.remove('feito'); E.esc.classList.remove('ok', 'clic'); E.rato.classList.remove('on', 'bate');
    E.cf.forEach(function (s) { s.classList.remove('on'); });
    raiz.dataset.c = 1;
    [E.p, E.b, E.l].forEach(function (g) { g.forEach(function (el) { el.classList.remove('on', 'foi'); }); });
  }

  function tocar() {
    limpar();
    if (calmo) {            // sem movimento: o último quadro, parado
      passo(3); E.r.classList.add('feito'); E.esc.classList.add('ok');
      return;
    }
    ajustar();
    E.p[0].classList.add('on');
    E.rato.style.transform = 'translate(' + (raiz.querySelector('.hxd-s').offsetWidth * .4) + 'px,' + (raiz.querySelector('.hxd-s').offsetHeight + 10) + 'px)';
    void raiz.offsetWidth;
    raiz.classList.remove('sem');
    passo(0);
    // 1. escreve e pesquisa
    for (var i = 1; i <= E.q.length; i++) (function (n) { aos(350 + n * 110, function () { E.em.textContent = E.q.slice(0, n); }); })(i);
    aos(1900, function () { E.rato.classList.add('on'); rato(E.ir, .5, .6); });
    aos(2900, function () { clique(E.ir); });
    // 2. as empresas caem no mapa
    aos(INI[1], function () { passo(1); });
    aos(INI[1] + 1300, function () { rato(E.forte, .5, .6); });
    aos(INI[1] + 2150, function () { E.forte.classList.add('sel'); E.rato.classList.remove('bate'); void E.rato.offsetWidth; E.rato.classList.add('bate'); });
    // 3. a ficha e o pedido
    aos(INI[2], function () { passo(2); });
    aos(INI[2] + 900, function () { rato(E.bt, .62, .62); });
    aos(INI[2] + 1800, function () { clique(E.bt, function () { E.bt.classList.add('env'); }); });
    // 4. as respostas e a escolha
    aos(INI[3], function () { passo(3); });
    aos(INI[3] + 1500, function () { rato(E.esc, .55, .62); });
    aos(INI[3] + 2400, function () { clique(E.esc, function () { E.esc.classList.add('ok'); E.r.classList.add('feito'); festa(); }); });
    aos(INI[3] + 3100, function () { E.rato.classList.remove('on'); });
  }

  function estado() { if (slide.classList.contains('active') && !document.hidden) tocar(); else limpar(); }

  montar();
  slide.removeAttribute('onclick');
  slide.addEventListener('click', function () { var i = document.getElementById('searchUnified'); if (i) { i.focus(); i.select(); } });
  var ativo = slide.classList.contains('active');
  new MutationObserver(function () { var a = slide.classList.contains('active'); if (a !== ativo) { ativo = a; estado(); } }).observe(slide, { attributes: true, attributeFilter: ['class'] });
  new MutationObserver(function () { if ((document.documentElement.lang || 'pt').slice(0, 2) !== lingua) { parar(); montar(); estado(); } }).observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] });
  document.addEventListener('visibilitychange', estado);
  estado();
})();
