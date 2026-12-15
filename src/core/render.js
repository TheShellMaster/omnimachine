// Rendu partagé : renderer optimisé, halo lumineux à mi-résolution, qualité adaptative.

import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';

/**
 * @param {HTMLCanvasElement} canvas
 * @param {{ fov?: number, near?: number, far?: number, background?: number, fog?: number,
 *           bloom?: { strength: number, radius: number, threshold: number } }} opts
 */
export function createViewport(canvas, opts = {}) {
  // Pas d'antialiasing matériel : le rendu passe par le post-traitement, qui l'ignorerait.
  const maxDpr = Math.min(1.25, window.devicePixelRatio || 1);
  let dpr = maxDpr;
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
  renderer.setPixelRatio(dpr);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.08;
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(opts.background ?? 0x04060c);
  if (opts.fog) scene.fog = new THREE.FogExp2(opts.background ?? 0x04060c, opts.fog);
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  pmrem.dispose();

  const camera = new THREE.PerspectiveCamera(opts.fov ?? 40, 1, opts.near ?? 0.1, opts.far ?? 2000);

  const composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene, camera));
  const b = opts.bloom ?? { strength: 0.34, radius: 0.35, threshold: 1.05 };
  const bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), b.strength, b.radius, b.threshold);
  composer.addPass(bloom);
  composer.addPass(new OutputPass());

  const listeners = [];
  function resize() {
    const w = window.innerWidth, h = window.innerHeight;
    renderer.setPixelRatio(dpr);
    composer.setPixelRatio(dpr);
    renderer.setSize(w, h, false);
    composer.setSize(w, h);
    // le halo n'a pas besoin de la pleine résolution : 4× moins de pixels à traiter
    bloom.setSize(Math.ceil((w * dpr) / 2), Math.ceil((h * dpr) / 2));
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    for (const f of listeners) f(w, h);
  }
  window.addEventListener('resize', resize);

  // Qualité adaptative : baisse la résolution interne si la machine peine, la remonte sinon.
  let slowT = 0, fastT = 0;
  function adapt(rdt) {
    if (rdt > 1 / 40) { slowT += rdt; fastT = 0; } else if (rdt < 1 / 58) { fastT += rdt; slowT = 0; }
    if (slowT > 1.5 && dpr > 0.5) { dpr = Math.max(0.5, dpr - 0.15); slowT = 0; resize(); }
    else if (fastT > 8 && dpr < maxDpr) { dpr = Math.min(maxDpr, dpr + 0.15); fastT = 0; resize(); }
  }

  return {
    renderer, scene, camera, composer, bloom,
    resize,
    onResize: (f) => listeners.push(f),
    /** Rend une image et ajuste la qualité ; `rdt` = durée réelle de l'image précédente. */
    render(rdt) {
      adapt(rdt);
      if (bloom.enabled) composer.render();
      else renderer.render(scene, camera);
    },
    get dpr() { return dpr; },
  };
}

/** Boucle d'animation qui s'arrête quand l'onglet est caché (économie CPU/GPU). */
export function startLoop(step) {
  let last = performance.now();
  let running = true;
  function frame(now) {
    if (!running) return;
    requestAnimationFrame(frame);
    const rdt = Math.min(0.05, (now - last) / 1000);
    last = now;
    step(rdt);
  }
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) running = false;
    else if (!running) { running = true; last = performance.now(); requestAnimationFrame(frame); }
  });
  requestAnimationFrame(frame);
}
