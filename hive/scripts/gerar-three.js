#!/usr/bin/env node
/*
 * gerar-three.js — gera hive/frontend/three-intro.vN.js, a parte do Three.js que
 * a intro 3D (intro-casa.vN.js) usa: ~140 KB comprimidos em vez da biblioteca toda.
 *
 * Só é preciso correr para mudar a versão do Three.js ou quando a intro passa a
 * usar mais alguma peça (acrescentar o nome a PECAS). O ficheiro tem cache de
 * 1 ano no browser: se o conteúdo mudar, subir FICHEIRO e a referência no
 * index.html.
 *
 * Uso:  node hive/scripts/gerar-three.js   (precisa de internet: npm)
 */
const { execFileSync } = require('child_process');
const fs = require('fs'), os = require('os'), path = require('path');

const THREE = '0.188.0', ESBUILD = '0.25.12', FICHEIRO = 'three-intro.v2.js';
const PECAS = [
  'ACESFilmicToneMapping', 'BoxGeometry', 'BufferGeometry', 'CanvasTexture', 'Color', 'DepthTexture', 'DirectionalLight', 'DoubleSide',
  'DynamicDrawUsage', 'EquirectangularReflectionMapping', 'Euler', 'Float32BufferAttribute', 'HemisphereLight',
  'InstancedBufferAttribute', 'InstancedMesh', 'Matrix4', 'Mesh', 'MeshBasicMaterial',
  'MeshStandardMaterial', 'PCFShadowMap', 'PMREMGenerator', 'PerspectiveCamera', 'PlaneGeometry', 'PointLight',
  'Quaternion', 'SRGBColorSpace', 'Scene', 'ShaderMaterial', 'ShadowMaterial', 'Vector3', 'WebGLRenderTarget',
  'WebGLRenderer',
];

const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'hivex-three-'));
try {
  fs.writeFileSync(path.join(pasta, 'package.json'), '{"private":true}');
  execFileSync('npm', ['install', '--silent', '--no-audit', '--no-fund', `three@${THREE}`, `esbuild@${ESBUILD}`], { cwd: pasta, stdio: 'inherit' });
  fs.writeFileSync(path.join(pasta, 'entrada.js'), `export { ${PECAS.join(', ')} } from 'three';\n`);
  const saida = path.resolve(__dirname, '..', 'frontend', FICHEIRO);
  execFileSync(path.join(pasta, 'node_modules', '.bin', 'esbuild'), [
    'entrada.js', '--bundle', '--minify', '--format=iife', '--global-name=THREE', '--target=es2020', '--legal-comments=none',
    `--banner:js=/*! three.js ${THREE} (parte usada pela intro 3D; gerado por hive/scripts/gerar-three.js) — Copyright © 2010-2026 three.js authors, licença MIT: https://github.com/mrdoob/three.js/blob/dev/LICENSE */`,
    `--outfile=${saida}`,
  ], { cwd: pasta, stdio: 'inherit' });
  const gz = require('zlib').gzipSync(fs.readFileSync(saida)).length;
  console.log(`✔ ${FICHEIRO}: ${Math.round(fs.statSync(saida).size / 1024)} KB, ${Math.round(gz / 1024)} KB comprimido`);
} finally {
  fs.rmSync(pasta, { recursive: true, force: true });
}
