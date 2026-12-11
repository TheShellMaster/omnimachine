// OMNIMACHINE — point d'entrée : rendu, interface et boucle de simulation.

import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { CATALOG, buildShape, shapeFromData, customParametric, customImplicit, customText, customMesh, parseMesh } from './shapes.js';
import { Swarm, ST } from './swarm.js';
import { Workshop } from './workshop.js';

const MAXN = 3840;
const $ = (id) => document.getElementById(id);

// ------------------------------------------------------------------ rendu
const canvas = $('view');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(1.75, window.devicePixelRatio));
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
renderer.outputColorSpace = THREE.SRGBColorSpace;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x04060c);
scene.fog = new THREE.FogExp2(0x04060c, 0.0105);
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;

const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 2000);
camera.position.set(21, 9, 27);
const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true;
controls.dampingFactor = 0.07;
controls.minDistance = 6;
controls.maxDistance = 120;
controls.autoRotate = true;
controls.autoRotateSpeed = 0.45;
controls.target.set(0, -0.5, 0);

scene.add(new THREE.HemisphereLight(0x8fb8ff, 0x070a12, 0.55));
const key = new THREE.DirectionalLight(0xffffff, 1.5);
key.position.set(12, 20, 10);
scene.add(key);
const rimA = new THREE.PointLight(0x3ee7ff, 220, 80, 1.6);
rimA.position.set(-18, 6, -14);
scene.add(rimA);
const rimB = new THREE.PointLight(0xb072ff, 160, 80, 1.6);
rimB.position.set(16, -4, -18);
scene.add(rimB);

// Sol holographique
const FLOOR = -11;
const grid = new THREE.GridHelper(160, 80, 0x1c3a5c, 0x0d1a2a);
grid.position.y = FLOOR;
grid.material.transparent = true;
grid.material.opacity = 0.55;
scene.add(grid);
const ringMat = new THREE.MeshBasicMaterial({ color: 0x3ee7ff, transparent: true, opacity: 0.35, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
for (const [a, b, o] of [[9.4, 9.55, 0.5], [12.5, 12.56, 0.25], [17, 17.04, 0.15]]) {
  const r = new THREE.Mesh(new THREE.RingGeometry(a, b, 160), ringMat.clone());
  r.material.opacity = o;
  r.rotation.x = -Math.PI / 2;
  r.position.y = FLOOR + 0.02;
  scene.add(r);
}
{
  const n = 1800, p = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const u = Math.random() * 2 - 1, a = Math.random() * Math.PI * 2, r = 400 + Math.random() * 400;
    const s = Math.sqrt(1 - u * u);
    p[i * 3] = r * s * Math.cos(a); p[i * 3 + 1] = r * u; p[i * 3 + 2] = r * s * Math.sin(a);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(p, 3));
  scene.add(new THREE.Points(g, new THREE.PointsMaterial({ color: 0x8aa6d6, size: 1.4, sizeAttenuation: true, fog: false, transparent: true, opacity: 0.7 })));
}

// Géométrie d'un module : coque arrondie + 6 plaques de liaison (bicolore)
function moduleGeometry() {
  const body = new RoundedBoxGeometry(0.86, 0.86, 0.86, 2, 0.13);
  const parts = [body];
  const colorize = (g, c) => {
    const n = g.attributes.position.count;
    const col = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) col.set(c, i * 3);
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    return g;
  };
  colorize(body, [1, 1, 1]);
  const dirs = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
  for (const d of dirs) {
    const plate = new THREE.BoxGeometry(0.56, 0.56, 0.03);
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), new THREE.Vector3(...d));
    plate.applyQuaternion(q);
    plate.translate(d[0] * 0.43, d[1] * 0.43, d[2] * 0.43);
    // les attributs doivent correspondre au corps arrondi
    const g = plate.index ? plate.toNonIndexed() : plate;
    colorize(g, [0.28, 0.32, 0.4]);
    parts.push(g);
  }
  const unify = parts.map((g) => {
    const ng = g.index ? g.toNonIndexed() : g;
    for (const k of Object.keys(ng.attributes)) if (!['position', 'normal', 'color'].includes(k)) ng.deleteAttribute(k);
    return ng;
  });
  return mergeGeometries(unify);
}
function coreGeometry() {
  const lens = new THREE.CylinderGeometry(0.1, 0.1, 0.05, 12);
  lens.rotateX(Math.PI / 2);
  lens.translate(0, 0, 0.45);
  return lens;
}

const bodyMat = new THREE.MeshStandardMaterial({ color: 0xffffff, metalness: 0.82, roughness: 0.3, vertexColors: true });
const bodyMesh = new THREE.InstancedMesh(moduleGeometry(), bodyMat, MAXN);
bodyMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
bodyMesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(MAXN * 3), 3);
bodyMesh.frustumCulled = false;
scene.add(bodyMesh);
const coreMat = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false });
const coreMesh = new THREE.InstancedMesh(coreGeometry(), coreMat, MAXN);
coreMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
coreMesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(MAXN * 3), 3);
coreMesh.frustumCulled = false;
scene.add(coreMesh);

// Liaisons magnétiques
const MAXB = MAXN * 6;
const bondPos = new Float32Array(MAXB * 6), bondCol = new Float32Array(MAXB * 6);
const bondGeo = new THREE.BufferGeometry();
bondGeo.setAttribute('position', new THREE.BufferAttribute(bondPos, 3).setUsage(THREE.DynamicDrawUsage));
bondGeo.setAttribute('color', new THREE.BufferAttribute(bondCol, 3).setUsage(THREE.DynamicDrawUsage));
const bondLines = new THREE.LineSegments(bondGeo, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }));
bondLines.frustumCulled = false;
scene.add(bondLines);

// Post-traitement
const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, camera));
const bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.55, 0.42, 0.9);
composer.addPass(bloom);
composer.addPass(new OutputPass());

function resize() {
  const w = window.innerWidth, h = window.innerHeight;
  renderer.setSize(w, h, false);
  composer.setSize(w, h);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  workshop.resize();
}

// ------------------------------------------------------------------ état
const swarm = new Swarm(MAXN);
swarm.floorY = FLOOR;
const settings = { N: 1920, K: 16, timeScale: 1, tint: true, bonds: true, gradient: false };
const shapeCache = new Map();
let currentDef = null;
let customCount = 0;

const busy = $('busy');
const nextFrame = () => new Promise((r) => requestAnimationFrame(() => r()));
// ------------------------------------------------------------------ serveur de calcul (Render)
// Adresse : ?server=… dans l'URL, sinon celle fixée au build (OMNI_SERVER), sinon calcul local.
const SERVER = (new URLSearchParams(location.search).get('server') ?? (typeof __OMNI_SERVER__ !== 'undefined' ? __OMNI_SERVER__ : '')).replace(/\/$/, '');
const remote = { up: false, checked: false, dynamic: new Set() };
async function fetchJSON(url, opts = {}, ms = 20000) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), ms);
  try {
    const r = await fetch(url, { ...opts, signal: ctl.signal });
    const j = await r.json();
    if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
    return j;
  } finally {
    clearTimeout(timer);
  }
}
async function wakeServer() {
  if (!SERVER) { remote.checked = true; return; }
  // Le palier gratuit de Render s'endort : le premier appel peut prendre ~1 min.
  log('Connexion au serveur de calcul…');
  for (let attempt = 0; attempt < 4 && !remote.up; attempt++) {
    try {
      await fetchJSON(`${SERVER}/health`, {}, 25000);
      remote.up = true;
      log('Serveur de calcul en ligne : les formes lourdes sont calculées à distance', 'ok');
    } catch {
      /* nouvel essai */
    }
  }
  if (!remote.up) log('Serveur de calcul injoignable : calcul local', 'warn');
  remote.checked = true;
}

async function computeRemote(def, N) {
  if (!remote.up || remote.dynamic.has(def.id)) return null;
  let d;
  if (def.remote) d = await fetchJSON(`${SERVER}/api/custom`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...def.remote, N, K: settings.K }) }, 45000);
  else if (!def.id.startsWith('custom-')) d = await fetchJSON(`${SERVER}/api/shape?id=${encodeURIComponent(def.id)}&N=${N}&K=${settings.K}`, {}, 45000);
  else return null;
  if (d.dynamic) { remote.dynamic.add(def.id); return null; }
  const s = shapeFromData(def, d);
  log(`Forme « ${def.name} » calculée par le serveur : ${N} cases, ${s.bonds.length / 2} liaisons (${d.ms} ms)`);
  return s;
}

async function getShape(def, N) {
  const key = `${def.id}|${N}`;
  if (shapeCache.has(key)) return shapeCache.get(key);
  busy.classList.add('show');
  await nextFrame();
  await nextFrame();
  try {
    let s = null;
    try {
      s = await computeRemote(def, N);
    } catch (e) {
      log(`Serveur : ${e.message}, calcul local`, 'warn');
    }
    if (!s) {
      const t0 = performance.now();
      s = buildShape(def, N);
      log(`Forme « ${def.name} » modélisée localement : ${N} cases, ${s.bonds.length / 2} liaisons (${Math.round(performance.now() - t0)} ms)`);
    }
    s.clusters(settings.K);
    shapeCache.set(key, s);
    return s;
  } finally {
    busy.classList.remove('show');
  }
}

async function selectShape(def) {
  if (swarm.mode === 'rewind') return toast('Rétro-reconstruction en cours');
  let shape;
  try {
    shape = await getShape(def, settings.N);
  } catch (e) {
    console.error(e);
    toast(`Impossible de modéliser cette forme : ${e.message}`);
    return false;
  }
  currentDef = def;
  swarm.setTarget(shape);
  updateCaption(def);
  markActive();
  return true;
}

// ------------------------------------------------------------------ interface
const logEl = $('log');
function log(msg, cls = '') {
  const d = document.createElement('div');
  if (cls) d.className = cls;
  const t = new Date();
  d.innerHTML = `<span class="tm">${t.toTimeString().slice(0, 8)}</span>`;
  d.appendChild(document.createTextNode(msg));
  logEl.prepend(d);
  while (logEl.children.length > 9) logEl.lastChild.remove();
}
let toastTimer = 0;
function toast(msg) {
  const el = $('toast');
  el.textContent = msg;
  el.style.display = 'block';
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.style.display = 'none'), 3200);
}

swarm.on((kind, msg) => {
  if (kind === 'shape') return;
  if (kind === 'done') log(`Forme « ${msg} » verrouillée : état cristallin`, 'ok');
  else if (kind === 'dock') return;
  else log(msg, kind === 'warn' ? 'warn' : '');
});

const btnByShape = new Map();
for (const def of CATALOG) {
  const b = document.createElement('button');
  b.textContent = def.name;
  b.title = def.desc;
  b.onclick = () => selectShape(def);
  $(def.cat === 'physique' ? 'gPhys' : 'gTheo').appendChild(b);
  btnByShape.set(def.id, b);
}
function markActive() {
  for (const [id, b] of btnByShape) b.classList.toggle('on', currentDef && id === currentDef.id);
  $('aPenrose').style.display = currentDef && currentDef.id === 'penrose' ? '' : 'none';
  if (!(currentDef && currentDef.id === 'penrose') && impossibleView) toggleImpossibleView(false);
}
function updateCaption(def) {
  const cat = $('capCat');
  cat.className = `cat ${def.cat}`;
  cat.textContent = def.cat === 'physique' ? 'objet physique' : def.cat === 'theorique' ? 'objet théorique' : 'forme personnalisée';
  $('capName').textContent = def.name;
  $('capDesc').textContent = def.desc;
}

function buildPods() {
  const el = $('pods');
  el.innerHTML = '';
  el.style.gridTemplateColumns = `repeat(${Math.min(16, settings.K)}, 1fr)`;
  for (let i = 0; i < settings.K; i++) el.appendChild(document.createElement('i'));
}

// Mode de reconfiguration
$('segStyle').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  for (const x of $('segStyle').children) x.classList.toggle('on', x === b);
  swarm.style = b.dataset.v;
  log(`Mode de reconfiguration : ${b.textContent}`);
});

// Lois
function law(id, rowId, fn) {
  const el = $(id);
  const apply = () => {
    $(rowId).classList.toggle('law-off', !el.checked);
    fn(el.checked);
  };
  el.addEventListener('change', () => { apply(); });
  apply();
}
law('lGrav', 'rGrav', (v) => { swarm.laws.gravity = v; });
law('lInert', 'rInert', (v) => { swarm.laws.inertia = v; });
law('lMass', 'rMass', (v) => {
  swarm.laws.mass = v;
  $('rN').disabled = v;
});
law('lTime', 'rTime', (v) => { swarm.laws.causality = v; });
for (const [id, label] of [['lGrav', 'Gravité'], ['lInert', 'Inertie bornée'], ['lMass', 'Conservation de la masse'], ['lTime', 'Flèche du temps']]) {
  $(id).addEventListener('change', (e) => log(`Loi « ${label} » ${e.target.checked ? 'rétablie' : 'suspendue'}`, e.target.checked ? '' : 'warn'));
}

// Paramètres
$('rN').addEventListener('input', (e) => ($('oN').textContent = e.target.value));
$('rN').addEventListener('change', async (e) => {
  if (swarm.laws.mass) return;
  const N = +e.target.value;
  if (N === settings.N) return;
  if (swarm.mode === 'rewind') return toast('Rétro-reconstruction en cours');
  settings.N = N;
  const shape = await getShape(currentDef, N);
  shape.clusters(settings.K);
  swarm.setTarget(shape);
});
$('segK').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  const K = +b.dataset.v;
  if (!swarm.setK(K)) return toast('Le redécoupage se fait à l’arrêt : attendez que la forme soit verrouillée');
  settings.K = K;
  for (const x of $('segK').children) x.classList.toggle('on', x === b);
  $('oK').textContent = K;
  buildPods();
});
$('rT').addEventListener('input', (e) => {
  settings.timeScale = +e.target.value;
  $('oT').textContent = `${settings.timeScale.toFixed(2).replace('.', ',')}×`;
});
$('tTint').addEventListener('change', (e) => (settings.tint = e.target.checked));
$('tBonds').addEventListener('change', (e) => (settings.bonds = e.target.checked));
$('tGrad').addEventListener('change', (e) => {
  settings.gradient = e.target.checked;
  if (settings.gradient) {
    // graine par défaut : le module le plus bas (contact au sol)
    let lo = 0;
    for (let i = 1; i < swarm.N; i++) if (swarm.pos[i * 3 + 1] < swarm.pos[lo * 3 + 1]) lo = i;
    const h = swarm.computeGradient(lo);
    log(`Gradient distribué depuis le module #${lo} : ${h} sauts pour couvrir ${swarm.gradient.reached} modules`);
  }
});
$('tRot').addEventListener('change', (e) => (controls.autoRotate = e.target.checked));
$('tBloom').addEventListener('change', (e) => (bloom.enabled = e.target.checked));

// Actions
function splitOrJoin() {
  if (swarm.mode === 'swarm' || swarm.clusters.some((c) => c.intent === 'swarm' && c.phase !== 'docked')) assemble();
  else split();
}
function split() {
  if (swarm.mode === 'debris' || swarm.mode === 'rewind') return toast('Les modules sont dispersés : rassemblez-les d’abord');
  swarm.detach();
}
function assemble() {
  if (swarm.mode === 'rewind') return;
  swarm.setTarget(swarm.shape);
}
function boom() {
  swarm.disintegrate();
}
function rewind() {
  if (swarm.mode !== 'debris') return;
  if (swarm.laws.causality) return toast('Suspendez la loi « Flèche du temps » pour remonter le temps');
  swarm.rewind();
}
$('aSplit').onclick = split;
$('aJoin').onclick = assemble;
$('aBoom').onclick = boom;
$('aRewind').onclick = rewind;
$('aPenrose').onclick = () => toggleImpossibleView();

// Vue impossible (Penrose) : travelling compensé vers la direction (1,1,1)
let impossibleView = false;
let camTween = null;
function toggleImpossibleView(force) {
  impossibleView = force ?? !impossibleView;
  const fromPos = camera.position.clone(), fromFov = camera.fov, fromTarget = controls.target.clone();
  let toPos, toFov;
  const toTarget = new THREE.Vector3(0, 0, 0);
  if (impossibleView) {
    toFov = 6;
    const d = 10.5 / Math.tan(THREE.MathUtils.degToRad(toFov / 2));
    toPos = new THREE.Vector3(1, 1, 1).normalize().multiplyScalar(d);
    controls.autoRotate = false;
    $('tRot').checked = false;
    log('Alignement sur l’axe (1,1,1) : les trois barres semblent se refermer');
  } else {
    toFov = 40;
    toPos = new THREE.Vector3(21, 9, 27);
    toTarget.set(0, -0.5, 0);
  }
  camTween = { t: 0, dur: 1.8, fromPos, fromFov, toPos, toFov, fromTarget, toTarget };
  $('aPenrose').classList.toggle('on', impossibleView);
}
function updateCamTween(dt) {
  if (!camTween) return;
  camTween.t += dt;
  const s = Math.min(1, camTween.t / camTween.dur);
  const e = s < 0.5 ? 4 * s * s * s : 1 - Math.pow(-2 * s + 2, 3) / 2;
  // interpolation sur la direction et la distance (travelling compensé)
  const fromDir = camTween.fromPos.clone().sub(camTween.fromTarget);
  const toDir = camTween.toPos.clone().sub(camTween.toTarget);
  const dist = THREE.MathUtils.lerp(fromDir.length(), toDir.length(), e);
  const dir = fromDir.normalize().lerp(toDir.normalize(), e).normalize();
  controls.target.lerpVectors(camTween.fromTarget, camTween.toTarget, e);
  camera.position.copy(controls.target).addScaledVector(dir, dist);
  camera.fov = THREE.MathUtils.lerp(camTween.fromFov, camTween.toFov, e);
  camera.near = Math.max(0.1, dist - 40);
  camera.far = dist + 400;
  camera.updateProjectionMatrix();
  controls.maxDistance = Math.max(120, dist * 1.2);
  if (s >= 1) camTween = null;
}

// Clavier
window.addEventListener('keydown', (e) => {
  if (e.target.closest && e.target.closest('input, textarea, select')) return;
  if ($('mCustom').classList.contains('show') || $('shop').classList.contains('show')) {
    if (e.key === 'Escape') { closeCustom(); closeShop(); }
    return;
  }
  const k = e.key.toLowerCase();
  if (k === ' ') { e.preventDefault(); splitOrJoin(); }
  else if (k === 'a') assemble();
  else if (k === 'd') boom();
  else if (k === 'r') rewind();
  else if (k === 'v' && currentDef?.id === 'penrose') toggleImpossibleView();
  else if (k === 'h') document.body.classList.toggle('hide-ui');
  else if (k === 'g') { $('tGrad').checked = !$('tGrad').checked; $('tGrad').dispatchEvent(new Event('change')); }
});

// Souris : survol, impact, graine de gradient
const raycaster = new THREE.Raycaster();
const mouse = new THREE.Vector2();
let pointerIn = false, downAt = null;
const tip = $('tip');
canvas.addEventListener('pointermove', (e) => {
  mouse.set((e.clientX / window.innerWidth) * 2 - 1, -(e.clientY / window.innerHeight) * 2 + 1);
  pointerIn = true;
  tip.style.left = `${e.clientX + 16}px`;
  tip.style.top = `${e.clientY + 12}px`;
});
canvas.addEventListener('pointerleave', () => { pointerIn = false; tip.style.display = 'none'; });
canvas.addEventListener('pointerdown', (e) => { downAt = { x: e.clientX, y: e.clientY, t: performance.now() }; });
canvas.addEventListener('pointerup', (e) => {
  if (!downAt) return;
  const moved = Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y);
  const quick = performance.now() - downAt.t < 350;
  downAt = null;
  if (moved > 5 || !quick || e.button !== 0) return;
  raycaster.setFromCamera(mouse, camera);
  const i = swarm.pick(raycaster.ray, swarm.modSize * 0.55);
  if (i < 0) return;
  const p = new THREE.Vector3(swarm.pos[i * 3], swarm.pos[i * 3 + 1], swarm.pos[i * 3 + 2]);
  if (e.shiftKey) {
    const h = swarm.computeGradient(i);
    settings.gradient = true;
    $('tGrad').checked = true;
    log(`Graine de gradient : module #${i}, ${h} sauts pour couvrir ${swarm.gradient.reached} modules`);
  } else {
    swarm.impact(p, raycaster.ray.direction, 1.2 + swarm.modSize * 3.2, 16);
  }
});

const PHASE_FR = { docked: 'arrimé', wait: 'déverrouillage', detach: 'détachement', compact: 'repli en drone', fly: 'en vol', swarm: 'essaim', deploy: 'déploiement', dock: 'arrimage', flow: 'nano-flux', debris: 'débris' };
function updateTip() {
  if (!pointerIn || downAt) { tip.style.display = 'none'; return; }
  raycaster.setFromCamera(mouse, camera);
  const i = swarm.pick(raycaster.ray, swarm.modSize * 0.55);
  if (i < 0) { tip.style.display = 'none'; return; }
  const cl = swarm.clusters[swarm.cluster[i]];
  const deg = degreeOf(swarm.slot[i]);
  tip.innerHTML = `<b>Module #${String(i).padStart(4, '0')}</b><br>sous-machine ${String(cl.id + 1).padStart(2, '0')} · ${PHASE_FR[cl.phase] || cl.phase}<br>case ${swarm.slot[i]} · ${deg} voisins liés${swarm.hop[i] >= 0 && settings.gradient ? `<br>gradient : ${swarm.hop[i]} sauts` : ''}${swarm.free[i] > 0 ? '<br><span style="color:#ff4d6a">libre / endommagé</span>' : ''}`;
  tip.style.display = 'block';
}
let degCache = null, degShape = null;
function degreeOf(slot) {
  if (degShape !== swarm.shape) {
    degShape = swarm.shape;
    degCache = new Uint8Array(swarm.shape.N);
    const b = swarm.shape.bonds;
    for (let k = 0; k < b.length; k++) degCache[b[k]]++;
  }
  return degCache[slot] || 0;
}

// ------------------------------------------------------------------ forme personnalisée
const PRE_PARAM = [
  ['Tore', '(3+cos(v))*cos(u)', 'sin(v)', '(3+cos(v))*sin(u)', '0', '2*PI', '0', '2*PI'],
  ['Coquillage', '2*(1-exp(u/(6*PI)))*cos(u)*cos(v/2)^2', '1-exp(u/(3*PI))-sin(v)+exp(u/(6*PI))*sin(v)', '2*(1-exp(u/(6*PI)))*sin(u)*cos(v/2)^2', '0', '6*PI', '0', '2*PI'],
  ['Hélicoïde', 'v*cos(u)', '0.6*u', 'v*sin(u)', '-2*PI', '2*PI', '-2', '2'],
  ['Fleur sphérique', '(2+0.4*sin(6*u)*sin(6*v))*sin(v)*cos(u)', '(2+0.4*sin(6*u)*sin(6*v))*cos(v)', '(2+0.4*sin(6*u)*sin(6*v))*sin(v)*sin(u)', '0', '2*PI', '0', 'PI'],
  ['Selle de cheval', 'u', '0.35*(u*u-v*v)', 'v', '-2', '2', '-2', '2'],
];
const PRE_IMPL = [
  ['Cœur', '(x^2 + 9/4*z^2 + y^2 - 1)^3 - x^2*y^3 - 9/80*z^2*y^3', '1.5'],
  ['Cube enchevêtré', 'x^4 - 5*x^2 + y^4 - 5*y^2 + z^4 - 5*z^2 + 11.8', '3'],
  ['Schwarz P', 'cos(x) + cos(y) + cos(z)', '5.5'],
  ['Tore', '(sqrt(x*x+z*z)-2)^2 + y*y - 0.45', '3.2'],
];
function fillParam(p) {
  [$('px').value, $('py').value, $('pz').value, $('pu0').value, $('pu1').value, $('pv0').value, $('pv1').value] = p.slice(1);
}
for (const p of PRE_PARAM) {
  const b = document.createElement('button');
  b.textContent = p[0];
  b.onclick = () => fillParam(p);
  $('preParam').appendChild(b);
}
for (const p of PRE_IMPL) {
  const b = document.createElement('button');
  b.textContent = p[0];
  b.onclick = () => { $('fi').value = p[1]; $('fr').value = p[2]; };
  $('preImpl').appendChild(b);
}
fillParam(PRE_PARAM[1]);
$('fi').value = PRE_IMPL[0][1];
$('fr').value = PRE_IMPL[0][2];
let tab = 'param';
let meshTris = null, meshName = '';
const b64 = (ta) => { const u8 = new Uint8Array(ta.buffer, ta.byteOffset, ta.byteLength); let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(s); };
$('cTabs').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  tab = b.dataset.t;
  for (const x of $('cTabs').children) x.classList.toggle('on', x === b);
  for (const p of document.querySelectorAll('.tabpane')) p.classList.toggle('show', p.dataset.t === tab);
  $('cErr').textContent = '';
});
function openCustom() { $('mCustom').classList.add('show'); $('cErr').textContent = ''; }
function closeCustom() { $('mCustom').classList.remove('show'); }
$('bCustom').onclick = openCustom;
$('cCancel').onclick = closeCustom;
async function readFile(file) {
  try {
    const buf = await file.arrayBuffer();
    meshTris = parseMesh(file.name, buf);
    meshName = file.name;
    $('fileInfo').textContent = `${file.name} : ${(meshTris.length / 9).toLocaleString('fr-FR')} triangles lus`;
    $('cErr').textContent = '';
  } catch (err) {
    meshTris = null;
    $('cErr').textContent = err.message;
  }
}
$('fileIn').addEventListener('change', (e) => e.target.files[0] && readFile(e.target.files[0]));
$('drop').addEventListener('dragover', (e) => e.preventDefault());
$('drop').addEventListener('drop', (e) => { e.preventDefault(); if (e.dataTransfer.files[0]) readFile(e.dataTransfer.files[0]); });
$('cGo').onclick = async () => {
  let def;
  try {
    const id = `custom-${++customCount}`;
    if (tab === 'param') {
      const build = customParametric($('px').value, $('py').value, $('pz').value, $('pu0').value, $('pu1').value, $('pv0').value, $('pv1').value);
      def = { id, cat: 'custom', name: 'Surface paramétrique', desc: `x = ${$('px').value} ; y = ${$('py').value} ; z = ${$('pz').value}`, build,
        remote: { kind: 'param', x: $('px').value, y: $('py').value, z: $('pz').value, u0: $('pu0').value, u1: $('pu1').value, v0: $('pv0').value, v1: $('pv1').value } };
    } else if (tab === 'impl') {
      const build = customImplicit($('fi').value, $('fr').value);
      def = { id, cat: 'custom', name: 'Surface implicite', desc: `${$('fi').value} = 0`, build, remote: { kind: 'impl', f: $('fi').value, R: $('fr').value } };
    } else if (tab === 'text') {
      const txt = $('tx').value.trim();
      if (!txt) throw new Error('Saisissez un texte');
      def = { id, cat: 'custom', name: `« ${txt} »`, desc: 'Texte extrudé en volume, modules répartis sur les faces et les flancs.', build: customText(txt) };
    } else {
      if (!meshTris) throw new Error('Choisissez d’abord un fichier STL ou OBJ');
      def = { id, cat: 'custom', name: meshName, desc: `Modèle importé : ${(meshTris.length / 9).toLocaleString('fr-FR')} triangles, échantillonnage pondéré par l’aire.`, build: customMesh(meshTris),
        remote: meshTris.length <= 1.5e6 ? { kind: 'mesh', tris: b64(meshTris) } : undefined };
    }
  } catch (err) {
    $('cErr').textContent = `Erreur : ${err.message}`;
    return;
  }
  closeCustom();
  await selectShape(def);
};

// ------------------------------------------------------------------ atelier
const workshop = new Workshop($('shopView'), $('shopLabels'), $('shopPanel'));
function openShop() { $('shop').classList.add('show'); workshop.open(); }
function closeShop() { $('shop').classList.remove('show'); workshop.close(); }
$('bShop').onclick = openShop;
$('shopClose').onclick = closeShop;
$('rX').addEventListener('input', (e) => { workshop.explode = +e.target.value; $('oX').textContent = `${Math.round(workshop.explode * 100)} %`; });
$('oX').textContent = '65 %';
$('tFly').addEventListener('change', (e) => (workshop.spinFly = e.target.checked));
$('tLbl').addEventListener('change', (e) => (workshop.showLabels = e.target.checked));

// ------------------------------------------------------------------ boucle
const COL = {
  [ST.DOCKED]: [0.24, 0.9, 1.0],
  [ST.TRANSIT]: [1.0, 0.68, 0.2],
  [ST.POD]: [0.69, 0.45, 1.0],
  [ST.FLOW]: [0.36, 1.0, 0.69],
  [ST.TELEPORT]: [1.0, 1.0, 1.0],
  [ST.DAMAGED]: [1.0, 0.25, 0.38],
  [ST.DEBRIS]: [0.32, 0.06, 0.1],
  [ST.REWIND]: [0.36, 1.0, 0.75],
  [ST.SPAWN]: [1.0, 0.5, 0.9],
};
const hue = (h, s, l) => new THREE.Color().setHSL(h, s, l);
let clusterTint = [];
function refreshTints() {
  clusterTint = [];
  for (let c = 0; c < swarm.K; c++) {
    const col = hue((c * 0.618) % 1, 0.55, 0.6);
    clusterTint.push([col.r, col.g, col.b]);
  }
}

let bondCount = 0;
function writeInstances() {
  const n = swarm.renderN;
  const A = bodyMesh.instanceMatrix.array;
  const BC = bodyMesh.instanceColor.array, CC = coreMesh.instanceColor.array;
  const base = swarm.modSize * 0.86;
  const tint = settings.tint;
  const g = swarm.gradient, gradOn = settings.gradient && g.seed >= 0;
  const reveal = (swarm.t - g.t0) * 16;
  const debris = swarm.mode === 'debris';
  const flick = swarm.t;
  if (clusterTint.length !== swarm.K) refreshTints();
  for (let i = 0; i < n; i++) {
    const q = i * 4, p = i * 3, o = i * 16;
    const x = swarm.quat[q], y = swarm.quat[q + 1], z = swarm.quat[q + 2], w = swarm.quat[q + 3];
    const s = base * swarm.scale[i];
    const x2 = x + x, y2 = y + y, z2 = z + z;
    const xx = x * x2, xy = x * y2, xz = x * z2, yy = y * y2, yz = y * z2, zz = z * z2, wx = w * x2, wy = w * y2, wz = w * z2;
    A[o] = (1 - (yy + zz)) * s; A[o + 1] = (xy + wz) * s; A[o + 2] = (xz - wy) * s; A[o + 3] = 0;
    A[o + 4] = (xy - wz) * s; A[o + 5] = (1 - (xx + zz)) * s; A[o + 6] = (yz + wx) * s; A[o + 7] = 0;
    A[o + 8] = (xz + wy) * s; A[o + 9] = (yz - wx) * s; A[o + 10] = (1 - (xx + yy)) * s; A[o + 11] = 0;
    A[o + 12] = swarm.pos[p]; A[o + 13] = swarm.pos[p + 1]; A[o + 14] = swarm.pos[p + 2]; A[o + 15] = 1;

    // couleur du noyau
    let st = swarm.state[i];
    if (debris) st = ST.DEBRIS;
    else if (swarm.free[i] > 0) st = ST.DAMAGED;
    else if (swarm.spawn[i] > 0) st = ST.SPAWN;
    let c = COL[st];
    let k = st === ST.DEBRIS ? 1 : st === ST.DOCKED ? 1.25 : 2.1;
    let cr = c[0] * k, cg = c[1] * k, cb = c[2] * k;
    const heat = swarm.heat[i];
    if (heat > 0 && st !== ST.DEBRIS) {
      cr = cr * (1 - heat) + 2.4 * heat; cg = cg * (1 - heat) + 0.45 * heat; cb = cb * (1 - heat) + 0.6 * heat;
    }
    if (gradOn && !debris && swarm.mode !== 'rewind') {
      const h = swarm.hop[i];
      if (h < 0) { cr = cg = cb = 0.08; }
      else if (h > reveal) { cr = 0.05; cg = 0.08; cb = 0.12; }
      else {
        const front = Math.max(0, 1 - Math.abs(reveal - h) / 2.5);
        const col = hue(0.52 + 0.33 * (h / Math.max(1, g.max)), 1, 0.55);
        cr = col.r * 1.6 + front * 2.2; cg = col.g * 1.6 + front * 2.2; cb = col.b * 1.6 + front * 2.2;
      }
    }
    if (debris) {
      // clignotement aléatoire des modules déconnectés
      const f = Math.sin(flick * 9 + i * 1.7) > 0.93 ? 4 : 1;
      cr *= f; cg *= f; cb *= f;
    }
    CC[p] = cr; CC[p + 1] = cg; CC[p + 2] = cb;

    // couleur de la coque
    let br = 0.62, bg = 0.66, bb = 0.74;
    if (tint) {
      const t = clusterTint[swarm.cluster[i]] || [1, 1, 1];
      br = br * 0.55 + t[0] * 0.45; bg = bg * 0.55 + t[1] * 0.45; bb = bb * 0.55 + t[2] * 0.45;
    }
    if (debris) { br *= 0.55; bg *= 0.55; bb *= 0.6; }
    if (heat > 0) { br = br * (1 - heat * 0.5) + 0.5 * heat; bg *= 1 - heat * 0.5; bb *= 1 - heat * 0.5; }
    BC[p] = br; BC[p + 1] = bg; BC[p + 2] = bb;
  }
  coreMesh.instanceMatrix.array.set(A.subarray(0, n * 16));
  bodyMesh.count = coreMesh.count = n;
  bodyMesh.instanceMatrix.needsUpdate = coreMesh.instanceMatrix.needsUpdate = true;
  bodyMesh.instanceColor.needsUpdate = coreMesh.instanceColor.needsUpdate = true;
}

function writeBonds() {
  let n = 0;
  if (settings.bonds && swarm.mode !== 'debris' && swarm.mode !== 'rewind') {
    swarm.updateSlotOwner();
    const b = swarm.shape.bonds, own = swarm.slotOwner, P = swarm.pos;
    const maxD2 = (swarm.shape.spacing * 2.3) ** 2;
    const t = swarm.t;
    const gradOn = settings.gradient && swarm.gradient.seed >= 0;
    const reveal = (swarm.t - swarm.gradient.t0) * 16;
    for (let k = 0; k < b.length && n < MAXB; k += 2) {
      const i = own[b[k]], j = own[b[k + 1]];
      if (i < 0 || j < 0) continue;
      if (swarm.state[i] !== ST.DOCKED || swarm.state[j] !== ST.DOCKED || swarm.free[i] > 0 || swarm.free[j] > 0) continue;
      const ci = swarm.clusters[swarm.cluster[i]], cj = swarm.clusters[swarm.cluster[j]];
      if ((ci.phase !== 'docked' && ci.phase !== 'flow') || (cj.phase !== 'docked' && cj.phase !== 'flow')) continue;
      const dx = P[i * 3] - P[j * 3], dy = P[i * 3 + 1] - P[j * 3 + 1], dz = P[i * 3 + 2] - P[j * 3 + 2];
      if (dx * dx + dy * dy + dz * dz > maxD2) continue;
      const o = n * 6;
      bondPos[o] = P[i * 3]; bondPos[o + 1] = P[i * 3 + 1]; bondPos[o + 2] = P[i * 3 + 2];
      bondPos[o + 3] = P[j * 3]; bondPos[o + 4] = P[j * 3 + 1]; bondPos[o + 5] = P[j * 3 + 2];
      let r = 0.1, g = 0.55, bl = 0.75;
      // impulsion d'énergie le long du réseau
      const pulse = 0.35 + 0.65 * Math.max(0, Math.sin(t * 2.2 - (P[i * 3 + 1] + P[i * 3]) * 0.35)) ** 6;
      if (ci !== cj) { r = 0.75; g = 0.55; bl = 0.18; } // liaison entre sous-machines
      if (gradOn) {
        const h = Math.max(swarm.hop[i], swarm.hop[j]);
        const on = h >= 0 && h <= reveal;
        r = on ? 0.2 : 0.02; g = on ? 0.9 : 0.03; bl = on ? 0.8 : 0.05;
      }
      bondCol[o] = bondCol[o + 3] = r * pulse; bondCol[o + 1] = bondCol[o + 4] = g * pulse; bondCol[o + 2] = bondCol[o + 5] = bl * pulse;
      n++;
    }
    // liaisons internes des mini-machines en vol
    const pb = swarm.pod.bonds;
    for (const cl of swarm.clusters) {
      if (cl.phase !== 'fly' && cl.phase !== 'swarm') continue;
      for (let k = 0; k < pb.length && n < MAXB; k += 2) {
        const i = cl.podOwner[pb[k]], j = cl.podOwner[pb[k + 1]];
        if (swarm.free[i] > 0 || swarm.free[j] > 0) continue;
        const o = n * 6;
        bondPos[o] = P[i * 3]; bondPos[o + 1] = P[i * 3 + 1]; bondPos[o + 2] = P[i * 3 + 2];
        bondPos[o + 3] = P[j * 3]; bondPos[o + 4] = P[j * 3 + 1]; bondPos[o + 5] = P[j * 3 + 2];
        bondCol[o] = bondCol[o + 3] = 0.45; bondCol[o + 1] = bondCol[o + 4] = 0.25; bondCol[o + 2] = bondCol[o + 5] = 0.8;
        n++;
      }
    }
  }
  bondCount = n;
  bondGeo.setDrawRange(0, n * 2);
  bondGeo.attributes.position.needsUpdate = true;
  bondGeo.attributes.color.needsUpdate = true;
}

const MODE_UI = {
  docked: ['Arrimé · cristallin', ''],
  transition: ['Reconfiguration', 'transit'],
  swarm: ['Essaim autonome', 'swarm'],
  debris: ['Désintégré', 'alert'],
  rewind: ['Rétro-reconstruction', 'rewind'],
};
let fpsAcc = 0, fpsN = 0, fps = 0, hudT = 0;
function updateHud(dt) {
  fpsAcc += dt; fpsN++;
  hudT += dt;
  if (hudT < 0.2) return;
  fps = fpsN / fpsAcc; fpsAcc = 0; fpsN = 0; hudT = 0;
  const s = swarm.stats();
  let [label, cls] = MODE_UI[s.mode];
  const docked = s.phases.docked || 0;
  if (s.mode === 'transition' && swarm.clusters.every((c) => c.intent === 'swarm' || c.phase === 'docked') && swarm.clusters.some((c) => c.intent === 'swarm')) {
    label = 'Séparation en sous-machines'; cls = 'swarm';
  }
  $('modeText').textContent = label;
  $('modeLine').className = `mode-line ${cls}`;
  $('modeSub').textContent = s.mode === 'transition' ? `${docked}/${s.K} arrimées`
    : s.mode === 'swarm' ? `${s.K} en vol`
    : s.mode === 'debris' ? `${swarm.history.length} états enregistrés`
    : s.mode === 'rewind' ? `−${(swarm.rewindIdx / 60).toFixed(1).replace('.', ',')} s`
    : currentDef?.name || '';
  $('sN').textContent = s.N.toLocaleString('fr-FR');
  $('sK').textContent = `${s.K} × ${s.m} modules`;
  $('sB').textContent = bondCount.toLocaleString('fr-FR');
  const conv = Math.round(s.convergence * 100);
  $('sC').textContent = `${conv} %`;
  $('convBar').style.width = `${conv}%`;
  $('sE').textContent = `${(s.energy / 1000).toFixed(1).replace('.', ',')} kJ·u`;
  $('sF').textContent = s.free.toLocaleString('fr-FR');
  $('sG').textContent = settings.gradient && swarm.gradient.seed >= 0 ? `${swarm.gradient.max} sauts` : 'inactif';
  $('sFPS').textContent = Math.round(fps);
  $('sSrv').textContent = !SERVER ? 'local' : remote.up ? 'serveur distant' : remote.checked ? 'local (serveur absent)' : 'connexion…';
  const pods = $('pods').children;
  for (let i = 0; i < pods.length; i++) pods[i].className = swarm.clusters[i]?.phase || '';
  $('podsCount').textContent = `${docked}/${s.K} arrimées`;
  $('aRewind').disabled = s.mode !== 'debris';
  $('aSplit').disabled = s.mode === 'debris' || s.mode === 'rewind';
}

// Qualité adaptative : baisse la résolution interne si la machine peine
let pixelRatio = Math.min(1.75, window.devicePixelRatio), slowT = 0, fastT = 0;
function adaptQuality(rdt) {
  if (rdt > 1 / 32) { slowT += rdt; fastT = 0; } else if (rdt < 1 / 55) { fastT += rdt; slowT = 0; }
  if (slowT > 2 && pixelRatio > 0.6) {
    pixelRatio = Math.max(0.6, pixelRatio - 0.25);
    renderer.setPixelRatio(pixelRatio); composer.setPixelRatio(pixelRatio); resize();
    slowT = 0;
  } else if (fastT > 6 && pixelRatio < Math.min(1.75, window.devicePixelRatio)) {
    pixelRatio = Math.min(Math.min(1.75, window.devicePixelRatio), pixelRatio + 0.25);
    renderer.setPixelRatio(pixelRatio); composer.setPixelRatio(pixelRatio); resize();
    fastT = 0;
  }
}

let last = performance.now();
function frame() {
  requestAnimationFrame(frame);
  if ($('shop').classList.contains('show')) return;
  const now = performance.now();
  const rdt = Math.min(0.05, (now - last) / 1000);
  last = now;
  swarm.step(rdt * settings.timeScale);
  writeInstances();
  writeBonds();
  updateCamTween(rdt);
  controls.update();
  updateTip();
  updateHud(rdt);
  adaptQuality(rdt);
  composer.render();
}

/** Avance la simulation sans rendu (tests et précalcul), à pas fixe. */
function advance(sec, dt = 1 / 60) {
  const n = Math.ceil(sec / dt);
  for (let i = 0; i < n; i++) swarm.step(dt);
  writeInstances();
  writeBonds();
  updateHud(1);
}

// ------------------------------------------------------------------ démarrage
window.addEventListener('resize', resize);
resize();
buildPods();
(async () => {
  const bloc = CATALOG.find((d) => d.id === 'bloc');
  const waking = wakeServer();
  const s = await getShape(bloc, settings.N);
  swarm.init(s, settings.K);
  currentDef = bloc;
  updateCaption(bloc);
  markActive();
  refreshTints();
  log('Système initialisé : 1 920 modules Nœud-Ω, 16 sous-machines', 'ok');
  frame();
  // l'armure attend au plus 4 s le serveur, puis se calcule localement si besoin
  setTimeout(async () => {
    await Promise.race([waking, new Promise((r) => setTimeout(r, 4000))]);
    selectShape(CATALOG.find((d) => d.id === 'armure'));
  }, 1400);
})();

// Accès de test / débogage
window.__omni = { swarm, selectShape, CATALOG, settings, toggleImpossibleView, camera, controls, advance, updateCamTween };
