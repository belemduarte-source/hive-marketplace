// Limpeza do que as pessoas escrevem numa ficha ou no nome da conta, antes de
// guardar. O frontend também escapa; isto é a segunda barreira: nada do que fica
// na BD pode trazer marcas HTML, ligações que não sejam http(s) ou imagens que
// sejam documentos (SVG).
const texto = (v, max) => (v == null ? v
  : String(v).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f<>]/g, '').trim().slice(0, max));

// Nome de pessoa (conta): sem marcas nem aspas, numa só linha
const nomePessoa = (v) => String(v == null ? '' : v)
  .replace(/[\u0000-\u001f\u007f<>"`]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120);

const cor = (v) => (typeof v === 'string' && /^#[0-9a-f]{3,8}$/i.test(v.trim()) ? v.trim() : null);

const IMAGEM_INLINE = /^data:image\/(?:png|jpe?g|webp|gif);base64,[A-Za-z0-9+/=\s]+$/i;
const imagemInline = (v, max) => typeof v === 'string' && v.length < max && IMAGEM_INLINE.test(v);

// "empresa.pt" → fica como está (o frontend junta o https); outro protocolo → vazio
function ligacao(v) {
  if (v == null) return v;
  const s = String(v).replace(/[\u0000-\u0020\u007f<>"'`\\]/g, '').slice(0, 500);
  if (/^https?:\/\//i.test(s)) return s;
  return /^[a-z][a-z0-9+.-]*:(?!\d)/i.test(s) ? '' : s;
}
const urlHttp = (v) => typeof v === 'string' && v.length < 2048 && /^https?:\/\/[^\s<>"'`\\]+$/i.test(v);

const LIMITES = {
  name: 200, cae: 60, alvara: 80, certidao_permanente: 60, address: 300, postal_code: 20,
  city: 120, zone: 80, phone: 200, description: 5000, business_hours: 1000,
};
// Corpo do pedido → os mesmos campos, limpos. Só toca nos que vieram: undefined e
// null ficam como estavam (no PUT querem dizer "não mudar").
function ficha(b) {
  const o = { ...(b || {}) };
  for (const k of Object.keys(LIMITES)) if (o[k] != null) o[k] = texto(o[k], LIMITES[k]);
  for (const k of ['website', 'facebook', 'instagram', 'linkedin']) if (o[k] != null) o[k] = ligacao(o[k]);
  if (o.email != null) o.email = texto(o.email, 254).replace(/["'`\s]/g, '');
  const setor = (s) => texto(s, 60).replace(/["'`]/g, '');
  if (o.sector != null) o.sector = setor(o.sector);
  if (o.sectors != null) o.sectors = Array.isArray(o.sectors) ? o.sectors.slice(0, 30).map(setor).filter(Boolean) : undefined;
  if (o.tags != null) o.tags = Array.isArray(o.tags) ? o.tags.slice(0, 20).map(x => texto(x, 60).replace(/["`]/g, '')).filter(Boolean) : undefined;
  // Nome de terra: letras, algarismos, espaços e a pontuação que as terras usam. O
  // apóstrofo passa a tipográfico (L’Aquila), que não fecha um texto em JavaScript.
  for (const k of ['city', 'zone']) if (o[k] != null) o[k] = o[k].replace(/'/g, '’').replace(/[^\p{L}\p{M}\p{N} ’.,()\/-]/gu, '').trim();
  if (o.country != null) o.country = /^[a-z]{2}$/i.test(String(o.country).trim()) ? String(o.country).trim().toLowerCase() : undefined;
  if (o.emoji != null) o.emoji = String(o.emoji).replace(/[\u0000-\u007f]/g, '').slice(0, 16) || undefined;
  if (o.color != null) o.color = cor(o.color) || undefined;
  if (o.pin_type != null) o.pin_type = /^[a-z0-9_-]{1,20}$/i.test(String(o.pin_type)) ? String(o.pin_type) : undefined;
  return o;
}

module.exports = { texto, nomePessoa, cor, imagemInline, ligacao, urlHttp, ficha };
