// Construit dist/omnimachine.html : un fichier unique, autonome, utilisable hors ligne.
import { build } from 'esbuild';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';

const watch = process.argv.includes('--dev');
const res = await build({
  entryPoints: ['src/main.js'],
  bundle: true,
  format: 'esm',
  minify: !watch,
  write: false,
  target: 'es2020',
  legalComments: 'none',
  define: { __OMNI_SERVER__: JSON.stringify(process.env.OMNI_SERVER ?? 'https://omnimachine-compute.onrender.com') },
});
const js = res.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
const html = readFileSync('index.html', 'utf8').replace('<!--APP-->', () => `<script type="module">\n${js}\n</script>`);
mkdirSync('dist', { recursive: true });
writeFileSync('dist/omnimachine.html', html);
writeFileSync('dist/index.html', html);
console.log(`dist/omnimachine.html — ${(html.length / 1024).toFixed(0)} Ko`);
