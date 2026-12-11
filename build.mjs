// Construit le site dans dist/ :
//   index.html  ← exo.html  (exosquelette + nanomachines, page d'accueil)
//   labo.html   ← labo.html (laboratoire des formes)
//   assets/     modules JS partagés, découpés et minifiés (MediaPipe chargé à la demande)
//   models/     fichiers de public/
import { build } from 'esbuild';
import { readFileSync, writeFileSync, mkdirSync, rmSync, cpSync, statSync, readdirSync } from 'node:fs';

const PAGES = [
  { html: 'exo.html', entry: 'src/exo/main.js', out: 'index.html', name: 'exo' },
  { html: 'labo.html', entry: 'src/labo/main.js', out: 'labo.html', name: 'labo' },
];

rmSync('dist', { recursive: true, force: true });
mkdirSync('dist', { recursive: true });

const res = await build({
  entryPoints: Object.fromEntries(PAGES.map((p) => [p.name, p.entry])),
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

const outputs = Object.entries(res.metafile.outputs);
for (const p of PAGES) {
  const [file] = outputs.find(([, o]) => o.entryPoint === p.entry);
  const src = file.replace(/^dist\//, '');
  const html = readFileSync(p.html, 'utf8').replace('<!--APP-->', () => `<script type="module" src="${src}"></script>`);
  writeFileSync(`dist/${p.out}`, html);
}
cpSync('public', 'dist', { recursive: true });

for (const f of readdirSync('dist/assets')) {
  console.log(`assets/${f} — ${(statSync(`dist/assets/${f}`).size / 1024).toFixed(0)} Ko`);
}
