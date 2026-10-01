// Baut src/main.js inkl. Three.js zu einem Skript und bettet es in src/template.html ein.
// Ergebnis: lumen.html – eine einzige Datei, die ohne Internet per Doppelklick läuft.
import { build } from 'esbuild';
import fs from 'fs';

const out = await build({
  entryPoints: ['src/main.js'], bundle: true, format: 'iife', minify: true,
  target: ['es2020', 'safari14'], write: false, legalComments: 'none',
});
let js = out.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
const header = '/* LUMEN – enthält three.js r160 (MIT-Lizenz, © 2010-2023 three.js authors) */\n';
const tpl = fs.readFileSync('src/template.html', 'utf8');
fs.writeFileSync('lumen.html', tpl.replace('/*__LUMEN_BUNDLE__*/', () => header + js));
console.log('lumen.html gebaut:', (fs.statSync('lumen.html').size / 1024).toFixed(0), 'KB');
