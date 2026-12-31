// Logótipos guardados na base: WebP e no máximo 256 px. São a maior parte do
// tamanho da base, por isso cada um entra o mais leve possível.
const { LOGO_DATA_URI } = require('./og-empresa');
const LADO = 256;

let _sharp;
function sharpOuNada() {
  if (_sharp === undefined) { try { _sharp = require('sharp'); } catch (_) { _sharp = null; } }
  return _sharp;
}

// Devolve o logótipo mais leve, ou o próprio quando não há ganho que valha
// (menos de 20%), o formato não se converte (GIF, SVG, ICO) ou o sharp falha.
async function encolherLogo(dataUri) {
  const sharp = sharpOuNada();
  const m = typeof dataUri === 'string' && LOGO_DATA_URI.exec(dataUri);
  if (!sharp || !m || !/^image\/(png|jpe?g|webp|avif|bmp)$/i.test(m[1])) return dataUri;
  try {
    const base = () => sharp(Buffer.from(m[2], 'base64'), { failOn: 'none' }).rotate()
      .resize({ width: LADO, height: LADO, fit: 'inside', withoutEnlargement: true });
    // Sem perdas ganha nos logótipos de cores lisas; com perdas, nas fotografias
    const [a, b] = await Promise.all([
      base().webp({ lossless: true }).toBuffer(),
      base().webp({ quality: 90, alphaQuality: 100 }).toBuffer(),
    ]);
    const novo = 'data:image/webp;base64,' + (a.length <= b.length ? a : b).toString('base64');
    return novo.length < dataUri.length * 0.8 ? novo : dataUri;
  } catch (_) { return dataUri; }
}

module.exports = { encolherLogo, temSharp: () => !!sharpOuNada() };
