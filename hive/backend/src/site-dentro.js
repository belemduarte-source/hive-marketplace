// O site de uma empresa deixa-se mostrar dentro da Hivex, ao lado da ficha? O browser não
// diz porque é que uma moldura ficou em branco, por isso pergunta-se aqui: pede-se a
// página e leem-se só os cabeçalhos. O corpo nunca se lê nem se devolve.
//
// O endereço é escrito por quem gere a ficha: só se ligam endereços públicos (o IP é
// visto no momento da ligação, em cada redirecionamento), nas portas normais.
const https = require('https'), http = require('http'), dns = require('dns'), net = require('net');

const PRIVADOS = new net.BlockList();
[['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24],
 ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 4], ['240.0.0.0', 4]].forEach(([r, n]) => PRIVADOS.addSubnet(r, n, 'ipv4'));
// em IPv6 só o que é público (2000::/3), sem os endereços que levam um IPv4 lá dentro
const PUBLICO6 = new net.BlockList(), DISFARCE6 = new net.BlockList();
PUBLICO6.addSubnet('2000::', 3, 'ipv6');
[['2001::', 32], ['2002::', 16], ['2001:db8::', 32]].forEach(([r, n]) => DISFARCE6.addSubnet(r, n, 'ipv6'));
function ipPublico(ip) {
  const v = net.isIP(ip);
  if (v === 4) return !PRIVADOS.check(ip, 'ipv4');
  return v === 6 && PUBLICO6.check(ip, 'ipv6') && !DISFARCE6.check(ip, 'ipv6');
}

// O endereço pronto a pedir, ou null se não for o de um site público
function endereco(txt, base) {
  let u;
  try { u = new URL(base || /^https?:\/\//i.test(txt) ? txt : 'https://' + txt, base); } catch (_) { return null; }
  const h = u.hostname;
  if (!/^https?:$/.test(u.protocol) || u.port || u.username || u.password) return null;
  if (!h.includes('.') || h.startsWith('[') || net.isIP(h) || /(^|\.)(hivex\.pt|localhost|local|internal)$/i.test(h)) return null;
  return u;
}

function procura(nome, opts, cb) {
  dns.lookup(nome, { ...opts, all: true }, (e, ips) => {
    if (e) return cb(e);
    if (!ips.length || !ips.every(x => ipPublico(x.address))) return cb(Object.assign(new Error('endereço privado'), { code: 'EPRIVADO' }));
    if (opts.all) cb(null, ips); else cb(null, ips[0].address, ips[0].family);
  });
}

// Só a linha de estado e os cabeçalhos
function cabecalhos(u, signal) {
  return new Promise((sim, nao) => {
    const q = (u.protocol === 'https:' ? https : http).get(u, { lookup: procura, signal, agent: false,
      headers: { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36', accept: 'text/html,*/*;q=0.8', 'accept-language': 'pt-PT,pt;q=0.9,en;q=0.7' } },
    r => { sim({ estado: r.statusCode, cab: r.headers }); r.destroy(); });
    q.on('error', nao);
  });
}

// O que o próprio site diz sobre aparecer dentro de outro. O frame-ancestors, quando
// existe, manda; o X-Frame-Options só conta sem ele (é assim nos browsers).
function deixa(cab) {
  const csp = [].concat(cab['content-security-policy'] || []).join(',');
  const fa = [...csp.matchAll(/(?:^|[;,])\s*frame-ancestors\s+([^;,]*)/gi)].map(m => m[1].trim().toLowerCase().split(/\s+/));
  if (fa.length) return fa.every(l => l.some(x => x === '*' || x === 'https:' || /^(https:\/\/)?(\*|www)\.hivex\.pt$/.test(x)));
  return !/\b(deny|sameorigin)\b/i.test(String(cab['x-frame-options'] || ''));
}

// { abre: true, url } ou { abre: false, motivo: 'recusa' | 'falha' }
async function verSite(txt, { pedir = cabecalhos, ms = 5500 } = {}) {
  const de = endereco(String(txt || '').trim());
  if (!de) return { abre: false, motivo: 'recusa' };
  const segue = async (u, signal) => {
    for (let i = 0; i < 6; i++) {
      const r = await pedir(u, signal), para = r.estado >= 300 && r.estado < 400 && r.cab.location;
      if (!para) return { u, ...r };
      u = endereco(para, u.href);
      if (!u) return null;
    }
    return null;
  };
  // a Hivex é https: um site só em http não se pode mostrar lá dentro
  const seguro = new URL(de.href); seguro.protocol = 'https:';
  try {
    const r = await segue(seguro, AbortSignal.timeout(ms));
    if (!r || r.estado >= 400 || r.u.protocol !== 'https:' || !deixa(r.cab)) return { abre: false, motivo: 'recusa' };
    return { abre: true, url: r.u.href };
  } catch (_) {
    // não respondeu em https: se responder em http, existe e abre-se à parte
    try { if (await segue(new URL(de.href.replace(/^https:/i, 'http:')), AbortSignal.timeout(2500))) return { abre: false, motivo: 'recusa' }; } catch (_) {}
    return { abre: false, motivo: 'falha' };
  }
}

module.exports = { verSite, deixa, endereco, ipPublico };
