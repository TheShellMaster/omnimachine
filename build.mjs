// Construit le site dans dist/ :
//   index.html       ← exo.html  (Studio unifié, mode Opérateur & Mains par défaut)
//   labo.html        ← labo.html (Studio unifié, mode Simulation & Essaim par défaut)
//   assets/          bundle ESM minifié + chunk MediaPipe chargé à la demande
//   assets/worker.js Web Worker autonome pour le calcul des formes hors thread principal
//   models/          fichiers de public/
import { build } from 'esbuild';
import { readFileSync, writeFileSync, mkdirSync, rmSync, cpSync, statSync, readdirSync } from 'node:fs';

const PAGES = [
  { html: 'exo.html', out: 'index.html' },
  { html: 'labo.html', out: 'labo.html' },
];

rmSync('dist', { recursive: true, force: true });
mkdirSync('dist', { recursive: true });

const res = await build({
  entryPoints: { studio: 'src/studio/main.js' },
  outdir: 'dist/assets',
  entryNames: '[name]-[hash]',
  chunkNames: 'chunk-[hash]',
  bundle: true,
  splitting: true,
  format: 'esm',
  minify: true,
  target: 'es2022',
  legalComments: 'none',
  metafile: true,
  define: { __OMNI_SERVER__: JSON.stringify(process.env.OMNI_SERVER ?? 'https://omnimachine-compute.onrender.com') },
});

// Worker autonome (sans splitting, directement importable en module Worker)
await build({
  entryPoints: ['src/core/worker.js'],
  outfile: 'dist/assets/worker.js',
  bundle: true,
  splitting: false,
  format: 'esm',
  minify: true,
  target: 'es2022',
  legalComments: 'none',
});

const [studioFile] = Object.entries(res.metafile.outputs).find(([, o]) => o.entryPoint === 'src/studio/main.js');
const scriptSrc = studioFile.replace(/^dist\//, '');

for (const p of PAGES) {
  const html = readFileSync(p.html, 'utf8').replace('<!--APP-->', () => `<script type="module" src="${scriptSrc}"></script>`);
  writeFileSync(`dist/${p.out}`, html);
}
cpSync('public', 'dist', { recursive: true });

for (const f of readdirSync('dist/assets')) {
  console.log(`assets/${f} — ${(statSync(`dist/assets/${f}`).size / 1024).toFixed(0)} Ko`);
}
