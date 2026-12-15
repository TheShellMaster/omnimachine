// OMNIMACHINE 2.0 — Studio unifié de matière programmable, modélisation 3D et contrôle gestuel.

import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { createViewport, startLoop } from '../core/render.js';
import { createShapeService } from '../core/remote.js';
import { CATALOG, customParametric, customImplicit, customText, customMesh, parseMesh } from '../core/shapes.js';
import { exportBlueprintJSON, exportBinarySTL } from '../core/structure.js';
import { loadCharacter } from '../exo/character.js';
import { buildArmor } from '../exo/armor.js';
import { HandInput } from '../exo/hands.js';
import { MachineEngine, ST } from '../sim/machineEngine.js';
import { VoxelBuilder } from './builder.js';
import { Workshop } from '../labo/workshop.js';

const MAXN = 3840;
const $ = (id) => document.getElementById(id);
const GESTURE_FR = { none: 'repos', open: 'paume ouverte', fist: 'poing fermé', pinch: 'pincement', point: 'pointeur laser' };
const PHASE_FR = { docked: 'arrimé', wait: 'déverrouillage', detach: 'détachement', compact: 'repli drone', fly: 'en vol', swarm: 'essaim', deploy: 'déploiement', dock: 'arrimage', flow: 'nano-flux', debris: 'débris' };

// ------------------------------------------------------------------ scène & rendu partagé
const view = createViewport($('view'), {
  fov: 38,
  near: 0.04,
  far: 120,
  background: 0x03060c,
  fog: 0.045,
  bloom: { strength: 0.32, radius: 0.35, threshold: 1.05 },
});
const { scene, camera, renderer, bloom } = view;

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.08;
controls.minDistance = 0.65;
controls.maxDistance = 12;
controls.maxPolarAngle = Math.PI * 0.52;
// Clic gauche = outil / interaction 3D ; clic droit = orbite caméra (accessible trackpad & souris)
controls.mouseButtons = { LEFT: null, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.ROTATE };

// Éclairage studio propre
scene.add(new THREE.HemisphereLight(0x9bc4ff, 0x090e18, 0.72));
const keyLight = new THREE.DirectionalLight(0xffffff, 1.65);
keyLight.position.set(2.5, 4.5, 3.2);
scene.add(keyLight);
const rimCyan = new THREE.PointLight(0x38e2ff, 4.5, 12, 1.5);
rimCyan.position.set(-2.2, 2.0, -1.6);
scene.add(rimCyan);
const rimViolet = new THREE.PointLight(0xb072ff, 3.2, 12, 1.5);
rimViolet.position.set(2.2, 1.2, -1.8);
scene.add(rimViolet);

// Plateforme laboratoire (métrique, y = 0)
const floor = new THREE.Mesh(
  new THREE.CircleGeometry(7, 64),
  new THREE.MeshStandardMaterial({ color: 0x070b13, metalness: 0.55, roughness: 0.5 }),
);
floor.rotation.x = -Math.PI / 2;
scene.add(floor);

const grid = new THREE.PolarGridHelper(4.5, 16, 9, 64, 0x163852, 0x0b1a28);
grid.position.y = 0.002;
scene.add(grid);

const WORK_CENTER = new THREE.Vector3(0, 1.18, 0.72);
const benchRing = new THREE.Mesh(
  new THREE.RingGeometry(0.54, 0.565, 64),
  new THREE.MeshBasicMaterial({ color: 0x38e2ff, transparent: true, opacity: 0.45, side: THREE.DoubleSide }),
);
benchRing.rotation.x = -Math.PI / 2;
benchRing.position.set(WORK_CENTER.x, 0.004, WORK_CENTER.z);
scene.add(benchRing);

const opRing = new THREE.Mesh(
  new THREE.RingGeometry(0.42, 0.44, 64),
  new THREE.MeshBasicMaterial({ color: 0x5cffb0, transparent: true, opacity: 0.35, side: THREE.DoubleSide }),
);
opRing.rotation.x = -Math.PI / 2;
opRing.position.set(0, 0.004, -0.25);
scene.add(opRing);

// Champ d'étoiles discret
{
  const n = 900, p = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const u = Math.random() * 2 - 1, a = Math.random() * Math.PI * 2, r = 24 + Math.random() * 28;
    const s = Math.sqrt(1 - u * u);
    p[i * 3] = r * s * Math.cos(a); p[i * 3 + 1] = Math.abs(r * u) + 1; p[i * 3 + 2] = r * s * Math.sin(a);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(p, 3));
  scene.add(new THREE.Points(g, new THREE.PointsMaterial({ color: 0x7ea6d8, size: 0.08, transparent: true, opacity: 0.55 })));
}

// ------------------------------------------------------------------ géométries Nœud-Ω
function moduleGeometry() {
  const body = new RoundedBoxGeometry(0.86, 0.86, 0.86, 1, 0.12);
  const parts = [body];
  const colorize = (g, c) => {
    const n = g.attributes.position.count;
    const col = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) col.set(c, i * 3);
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    return g;
  };
  colorize(body, [0.82, 0.88, 0.96]);
  for (const d of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]) {
    const plate = new THREE.BoxGeometry(0.52, 0.52, 0.04);
    plate.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), new THREE.Vector3(...d)));
    plate.translate(d[0] * 0.425, d[1] * 0.425, d[2] * 0.425);
    const g = plate.index ? plate.toNonIndexed() : plate;
    colorize(g, [0.22, 0.26, 0.34]);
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
  return new THREE.OctahedronGeometry(0.21, 0);
}

const bodyMat = new THREE.MeshStandardMaterial({ color: 0xffffff, metalness: 0.82, roughness: 0.28, vertexColors: true });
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

const MAXB = MAXN * 6;
const bondPos = new Float32Array(MAXB * 6);
const bondCol = new Float32Array(MAXB * 6);
const bondGeo = new THREE.BufferGeometry();
bondGeo.setAttribute('position', new THREE.BufferAttribute(bondPos, 3).setUsage(THREE.DynamicDrawUsage));
bondGeo.setAttribute('color', new THREE.BufferAttribute(bondCol, 3).setUsage(THREE.DynamicDrawUsage));
const bondLines = new THREE.LineSegments(
  bondGeo,
  new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.65, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }),
);
bondLines.frustumCulled = false;
scene.add(bondLines);

// ------------------------------------------------------------------ gizmos détecteurs & laser CAO
const makeHandGizmo = (hex) => {
  const g = new THREE.Group();
  const ring = new THREE.Mesh(
    new THREE.RingGeometry(0.055, 0.068, 32),
    new THREE.MeshBasicMaterial({ color: hex, side: THREE.DoubleSide, transparent: true, opacity: 0.85, toneMapped: false }),
  );
  ring.rotation.x = -Math.PI / 2;
  const dot = new THREE.Mesh(new THREE.SphereGeometry(0.014, 12, 8), new THREE.MeshBasicMaterial({ color: hex, toneMapped: false }));
  g.add(ring, dot);
  g.visible = false;
  scene.add(g);
  return g;
};
const handGizmos = { L: makeHandGizmo(0x38e2ff), R: makeHandGizmo(0xb072ff) };

const laserGeo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(0, 0, 1)]);
const laserLine = new THREE.Line(laserGeo, new THREE.LineBasicMaterial({ color: 0x5cffb0, transparent: true, opacity: 0.8, toneMapped: false }));
laserLine.visible = false;
laserLine.frustumCulled = false;
scene.add(laserLine);

const hoverBox = new THREE.Mesh(
  new THREE.BoxGeometry(1, 1, 1),
  new THREE.MeshBasicMaterial({ color: 0x5cffb0, wireframe: true, transparent: true, opacity: 0.9, toneMapped: false }),
);
hoverBox.visible = false;
scene.add(hoverBox);

// ------------------------------------------------------------------ état global & moteur
const engine = new MachineEngine(MAXN);
engine.floorY = 0;
engine.workOrigin.copy(WORK_CENTER);
const builder = new VoxelBuilder(0.65);

const settings = {
  mode: document.body.dataset.defaultMode || 'operator',
  N: 1536,
  K: 16,
  timeScale: 1,
  tint: true,
  bonds: true,
  gradient: false,
  cadTool: 'add', // 'add' | 'remove' | 'paint'
  armorDeployed: false,
};

let currentDef = null;
let customCount = 0;
let camTween = null;
let impossibleView = false;

const logEl = $('log');
function log(msg, cls = '') {
  const d = document.createElement('div');
  if (cls) d.className = cls;
  const t = new Date();
  d.innerHTML = `<span class="tm">${t.toTimeString().slice(0, 8)}</span>`;
  d.appendChild(document.createTextNode(msg));
  logEl.prepend(d);
  while (logEl.children.length > 8) logEl.lastChild.remove();
}

let toastTimer = 0;
function toast(msg) {
  const el = $('toast');
  el.textContent = msg;
  el.style.display = 'block';
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.style.display = 'none'; }, 3200);
}

const busy = $('busy');
const nextFrame = () => new Promise((r) => requestAnimationFrame(() => r()));
const shapes = createShapeService((msg, kind) => log(msg, kind === 'warn' ? 'warn' : kind === 'ok' ? 'ok' : ''));

async function getShape(def, N) {
  busy.classList.add('show');
  await nextFrame();
  try {
    return await shapes.get(def, N, settings.K);
  } finally {
    busy.classList.remove('show');
  }
}

async function selectShape(def, opts = {}) {
  if (engine.mode === 'rewind') { toast('Rétro-reconstruction en cours'); return false; }
  let shape;
  try {
    shape = await getShape(def, settings.N);
  } catch (e) {
    console.error(e);
    toast(`Impossible de modéliser cette forme : ${e.message}`);
    return false;
  }
  currentDef = def;
  engine.setTarget(shape, opts);
  updateCaption(def);
  markActive();
  return true;
}

function applyPresetActuators(id) {
  if (id === 'drone') {
    for (let c = 0; c < Math.min(4, engine.K); c++) {
      engine.setActuator(c, { mode: 'rotor', axis: [0, 1, 0], speed: (c % 2 ? 6 : -6), amp: 1 });
    }
  } else if (id === 'engrenages') {
    for (let c = 0; c < Math.min(3, engine.K); c++) {
      engine.setActuator(c, { mode: 'rotor', axis: [0, 0, 1], speed: (c % 2 ? -1.4 : 1.4), amp: 1 });
    }
  }
}

engine.on((kind, msg) => {
  if (kind === 'shape' || kind === 'dock') return;
  if (kind === 'done') log(`« ${msg} » verrouillé (état cristallin)`, 'ok');
  else log(msg, kind === 'warn' ? 'warn' : '');
});

// ------------------------------------------------------------------ chargement opérateur & mains
const character = await loadCharacter('models/Soldier.glb');
character.root.position.set(0, 0, -0.25);
scene.add(character.root);
const armor = buildArmor(character, scene);
const input = new HandInput(renderer.domElement, camera);
const workshop = new Workshop($('shopView'), $('shopLabels'), $('shopPanel'));

$('loading').remove();

// ------------------------------------------------------------------ navigation & modes
function tweenCamera(toPos, toTarget, toFov = 38, dur = 0.9) {
  camTween = {
    t: 0,
    dur,
    fromPos: camera.position.clone(),
    fromTarget: controls.target.clone(),
    fromFov: camera.fov,
    toPos: toPos.clone(),
    toTarget: toTarget.clone(),
    toFov,
  };
}

function setMode(mode) {
  if (mode === 'workshop') {
    $('shop').classList.add('show');
    workshop.open();
    return;
  }
  if ($('shop').classList.contains('show')) {
    $('shop').classList.remove('show');
    workshop.close();
  }
  settings.mode = mode;
  for (const b of $('modeTabs').children) b.classList.toggle('on', b.dataset.mode === mode);
  for (const p of document.querySelectorAll('.mode-pane')) p.classList.toggle('show', p.dataset.pane === mode);

  if (mode === 'operator') {
    engine.workScale = 0.048;
    engine.workOrigin.set(0.56, 1.16, 0.68);
    benchRing.position.set(engine.workOrigin.x, 0.004, engine.workOrigin.z);
    if (engine.shape) {
      engine.modSizeTarget = engine.shape.spacing * engine.workScale;
      engine.transformShapeToWorld();
    }
    tweenCamera(new THREE.Vector3(-0.38, 1.48, 2.85), new THREE.Vector3(0.22, 1.12, 0.25), 38);
  } else if (mode === 'model') {
    engine.workScale = 0.068;
    engine.workOrigin.copy(WORK_CENTER);
    benchRing.position.set(engine.workOrigin.x, 0.004, engine.workOrigin.z);
    if (engine.shape) {
      engine.modSizeTarget = engine.shape.spacing * engine.workScale;
      engine.transformShapeToWorld();
    }
    engine.latticeLock = true;
    $('tLattice').checked = true;
    tweenCamera(new THREE.Vector3(1.15, 1.55, 2.15), engine.workOrigin, 36);
  } else if (mode === 'simulate') {
    engine.workScale = 0.068;
    engine.workOrigin.copy(WORK_CENTER);
    benchRing.position.set(engine.workOrigin.x, 0.004, engine.workOrigin.z);
    if (engine.shape) {
      engine.modSizeTarget = engine.shape.spacing * engine.workScale;
      engine.transformShapeToWorld();
    }
    tweenCamera(new THREE.Vector3(1.45, 1.58, 2.38), engine.workOrigin, 38);
  }
}

$('modeTabs').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (b) setMode(b.dataset.mode);
});

// ------------------------------------------------------------------ peuplement UI
const btnByShape = new Map();
for (const def of CATALOG) {
  const b = document.createElement('button');
  b.textContent = def.name;
  b.title = def.desc;
  b.onclick = () => selectShape(def);
  $(def.cat === 'physique' ? 'gPhys' : 'gTheo').appendChild(b);
  btnByShape.set(def.id, b);
}

const handEquipChoices = CATALOG.filter((d) => ['epee', 'bouclier', 'drone', 'engrenages', 'tesseract', 'hopf', 'klein', 'trefle', 'gyroide', 'mandelbulb'].includes(d.id));
const handChoice = { L: 'bouclier', R: 'epee', dual: 'hopf' };
for (const [selId, key] of [['fL', 'L'], ['fR', 'R'], ['fD', 'dual']]) {
  const sel = $(selId);
  for (const d of handEquipChoices) sel.add(new Option(d.name, d.id, false, d.id === handChoice[key]));
  sel.onchange = (e) => {
    handChoice[key] = e.target.value;
    const def = CATALOG.find((d) => d.id === handChoice[key]);
    if (def && settings.mode === 'operator') selectShape(def);
  };
}

function populateClusterSelect() {
  const sel = $('selCluster');
  const prev = sel.value || '0';
  sel.innerHTML = '';
  for (let c = 0; c < engine.K; c++) {
    sel.add(new Option(`Sous-machine #${String(c + 1).padStart(2, '0')}`, String(c)));
  }
  sel.value = Number(prev) < engine.K ? prev : '0';
  syncActuatorUI();
}

function syncActuatorUI() {
  const cid = Number($('selCluster').value || 0);
  const act = engine.actuators[cid];
  if (!act) return;
  $('selActuator').value = act.mode;
  $('rActSpeed').value = act.speed;
  $('oActSpeed').textContent = `${act.speed.toFixed(1).replace('.', ',')} rad/s`;
  const axStr = act.axis.join(',');
  for (const b of $('actAxis').children) b.classList.toggle('on', b.dataset.ax === axStr);
}

function buildPods() {
  const el = $('pods');
  el.innerHTML = '';
  el.style.gridTemplateColumns = `repeat(${Math.min(16, settings.K)}, 1fr)`;
  for (let i = 0; i < settings.K; i++) el.appendChild(document.createElement('i'));
  populateClusterSelect();
}

function markActive() {
  for (const [id, b] of btnByShape) b.classList.toggle('on', currentDef && id === currentDef.id);
  $('aPenrose').style.display = currentDef && currentDef.id === 'penrose' ? '' : 'none';
  if (!(currentDef && currentDef.id === 'penrose') && impossibleView) toggleImpossibleView(false);
}

function updateCaption(def) {
  const cat = $('capCat');
  cat.className = `cat ${def.cat}`;
  cat.textContent = def.cat === 'physique' ? 'objet physique' : def.cat === 'theorique' ? 'objet théorique' : 'structure modulaire';
  $('capName').textContent = def.name;
  $('capDesc').textContent = def.desc;
}

// ------------------------------------------------------------------ contrôles Opérateur & Caméra
async function toggleCamera() {
  const b1 = $('bCam'), b2 = $('bCamTop'), pill = $('sensorPill');
  if (input.mode === 'camera') {
    input.disableCamera();
    $('cam').style.display = 'none';
    b1.classList.remove('on'); b2.classList.remove('on');
    b1.textContent = '◉ Activer le suivi des mains (Webcam)';
    b2.textContent = '◉ Caméra';
    pill.textContent = 'Souris 3D';
    pill.classList.remove('live');
    return;
  }
  b1.textContent = 'Chargement capteurs…';
  try {
    await input.enableCamera($('video'));
    $('cam').style.display = 'block';
    b1.classList.add('on'); b2.classList.add('on');
    b1.textContent = '◼ Couper la webcam';
    b2.textContent = '◼ Caméra ON';
    pill.textContent = 'Webcam + Détecteurs';
    pill.classList.add('live');
    log('Suivi des mains MediaPipe activé', 'ok');
  } catch (e) {
    b1.textContent = '◉ Activer le suivi des mains (Webcam)';
    toast(`Caméra indisponible : ${e.message}`);
  }
}
$('bCam').onclick = toggleCamera;
$('bCamTop').onclick = toggleCamera;
$('bToggleUi').onclick = () => document.body.classList.toggle('hide-ui');

$('segMouseSide').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  input.mouse.activeSide = b.dataset.v;
  for (const x of $('segMouseSide').children) x.classList.toggle('on', x === b);
});
$('selGesture').onchange = (e) => { input.mouse.gestureMode = e.target.value; };

$('tDeployArmor').onchange = (e) => {
  settings.armorDeployed = e.target.checked;
  armor.setArmorDeployed(settings.armorDeployed);
  if (settings.armorDeployed) {
    engine.detach();
    log('Armure détachée du corps sur l’essaim programmable', 'ok');
  } else {
    engine.setTarget(engine.shape);
    log('Armure ré-arrimée sur l’opérateur');
  }
};

for (const b of $('loco').children) {
  b.onclick = () => {
    for (const o of $('loco').children) o.classList.toggle('on', o === b);
    character.setLocomotion(b.dataset.a, Number(b.dataset.s));
  };
}

// ------------------------------------------------------------------ contrôles Modélisation & Réalisation
async function applyBuilderToEngine(name = 'Structure modulaire') {
  const shape = builder.toShape(settings.K, name);
  settings.N = shape.N;
  $('oN').textContent = shape.N;
  currentDef = shape.def;
  if (engine.N !== shape.N) engine.resize(shape);
  else engine.setTarget(shape, { style: 'treillis', keepActuators: true });
  updateCaption(shape.def);
  markActive();
}

$('cadTools').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  settings.cadTool = b.dataset.t;
  for (const x of $('cadTools').children) x.classList.toggle('on', x === b);
});

$('cadMirror').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  const ax = b.dataset.m;
  builder.mirror[ax] = !builder.mirror[ax];
  b.classList.toggle('on', builder.mirror[ax]);
});

$('bUndo').onclick = () => { if (builder.undo()) applyBuilderToEngine('Structure modulaire'); };
$('bRedo').onclick = () => { if (builder.redo()) applyBuilderToEngine('Structure modulaire'); };

$('selCluster').onchange = (e) => {
  builder.activeCluster = Number(e.target.value);
  syncActuatorUI();
};
$('selActuator').onchange = (e) => {
  const cid = Number($('selCluster').value);
  engine.setActuator(cid, { mode: e.target.value });
  log(`Sous-machine #${cid + 1} : actionneur ${e.target.value}`);
};
$('actAxis').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  const cid = Number($('selCluster').value);
  engine.setActuator(cid, { axis: b.dataset.ax.split(',').map(Number) });
  for (const x of $('actAxis').children) x.classList.toggle('on', x === b);
});
$('rActSpeed').addEventListener('input', (e) => {
  const sp = +e.target.value;
  $('oActSpeed').textContent = `${sp.toFixed(1).replace('.', ',')} rad/s`;
  engine.setActuator(Number($('selCluster').value), { speed: sp });
});

$('cadPresets').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  builder.loadPreset(b.dataset.p);
  applyBuilderToEngine(`Gabarit : ${b.textContent}`);
  if (b.dataset.p === 'chassis') {
    for (let c = 5; c <= 8 && c < engine.K; c++) engine.setActuator(c, { mode: 'rotor', axis: [0, 1, 0], speed: c % 2 ? 6 : -6 });
  }
});

$('bImportShape').onclick = () => {
  if (!engine.shape) return;
  builder.importFromShape(engine.shape, settings.K);
  applyBuilderToEngine(`${currentDef?.name || 'Forme'} (treillis)`);
  log('Forme convertie en treillis cubique éditable', 'ok');
};

function downloadFile(filename, data, mime) {
  const blob = new Blob([data], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

$('bExpJson').onclick = () => {
  const json = exportBlueprintJSON({
    name: currentDef?.name || 'Omni-Structure',
    pos: engine.worldShapeP.subarray(0, engine.N * 3),
    quat: engine.quat.subarray(0, engine.N * 4),
    cluster: engine.cluster.subarray(0, engine.N),
    bonds: engine.shape.bonds,
    modSize: engine.modSize,
    actuators: engine.actuators,
  });
  downloadFile(`${(currentDef?.id || 'omnimachine').replace(/\W+/g, '-')}-blueprint.json`, json, 'application/json');
  log('Blueprint JSON exporté pour réalisation', 'ok');
};

$('bExpStl').onclick = () => {
  const stl = exportBinarySTL(
    engine.worldShapeP.subarray(0, engine.N * 3),
    engine.quat.subarray(0, engine.N * 4),
    engine.modSize,
  );
  downloadFile(`${(currentDef?.id || 'omnimachine').replace(/\W+/g, '-')}.stl`, stl, 'application/octet-stream');
  log('Maillage STL binaire (mm) exporté', 'ok');
};

$('bSaveLocal').onclick = () => {
  localStorage.setItem('omnimachine_project_v2', JSON.stringify({
    voxels: builder._snapshot(),
    actuators: engine.actuators,
    K: settings.K,
  }));
  toast('Projet sauvegardé localement');
  log('Projet sauvegardé dans le navigateur', 'ok');
};

$('bLoadLocal').onclick = () => {
  const raw = localStorage.getItem('omnimachine_project_v2');
  if (!raw) return toast('Aucun projet sauvegardé');
  const data = JSON.parse(raw);
  builder._restore(data.voxels || []);
  applyBuilderToEngine('Projet chargé');
  if (Array.isArray(data.actuators)) data.actuators.forEach((a, idx) => engine.setActuator(idx, a));
  syncActuatorUI();
  log('Projet rechargé', 'ok');
};

// ------------------------------------------------------------------ contrôles Simulation & Lois
$('segStyle').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  for (const x of $('segStyle').children) x.classList.toggle('on', x === b);
  engine.style = b.dataset.v;
  log(`Mode de reconfiguration : ${b.textContent}`);
});

$('rExplode').addEventListener('input', (e) => {
  engine.explode = +e.target.value;
  $('oExplode').textContent = `${Math.round(engine.explode * 100)} %`;
});

function law(id, rowId, fn) {
  const el = $(id);
  const apply = () => { $(rowId).classList.toggle('law-off', !el.checked); fn(el.checked); };
  el.addEventListener('change', apply);
  apply();
}
law('lGrav', 'rGrav', (v) => { engine.laws.gravity = v; });
law('lInert', 'rInert', (v) => { engine.laws.inertia = v; });
law('lMass', 'rMass', (v) => { engine.laws.mass = v; $('rN').disabled = v; });
law('lTime', 'rTime', (v) => { engine.laws.causality = v; });

$('tColl').onchange = (e) => { engine.collisions = e.target.checked; };
$('tLattice').onchange = (e) => {
  engine.latticeLock = e.target.checked;
  if (engine.shape && !engine.shape.dynamic) engine.setTarget(engine.shape);
};

$('rN').addEventListener('input', (e) => ($('oN').textContent = e.target.value));
$('rN').addEventListener('change', async (e) => {
  if (engine.laws.mass) return;
  const N = +e.target.value;
  if (N === settings.N || !currentDef) return;
  settings.N = N;
  const shape = await getShape(currentDef, N);
  shape.clusters(settings.K);
  engine.setTarget(shape);
});

$('segK').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  const K = +b.dataset.v;
  if (!engine.setK(K)) return toast('Attendez l’état arrimé pour redécouper');
  settings.K = K;
  for (const x of $('segK').children) x.classList.toggle('on', x === b);
  $('oK').textContent = K;
  buildPods();
});

$('rT').addEventListener('input', (e) => {
  settings.timeScale = +e.target.value;
  $('oT').textContent = `${settings.timeScale.toFixed(2).replace('.', ',')}×`;
});
$('tTint').onchange = (e) => (settings.tint = e.target.checked);
$('tBonds').onchange = (e) => (settings.bonds = e.target.checked);
$('tGrad').onchange = (e) => {
  settings.gradient = e.target.checked;
  if (settings.gradient) {
    let lo = 0;
    for (let i = 1; i < engine.N; i++) if (engine.pos[i * 3 + 1] < engine.pos[lo * 3 + 1]) lo = i;
    const h = engine.computeGradient(lo);
    log(`Gradient distribué : ${h} sauts (${engine.gradient.reached} modules)`);
  }
};
$('tRot').onchange = (e) => (controls.autoRotate = e.target.checked);
$('tBloom').onchange = (e) => (bloom.enabled = e.target.checked);

// ------------------------------------------------------------------ actions globales & Penrose
function splitOrJoin() {
  if (engine.mode === 'swarm' || engine.clusters.some((c) => c.intent === 'swarm' && c.phase !== 'docked')) assemble();
  else split();
}
function split() {
  if (engine.mode === 'debris' || engine.mode === 'rewind') return toast('Rassemblez les débris d’abord');
  engine.detach();
}
function assemble() {
  if (engine.mode === 'rewind') return;
  engine.setTarget(engine.shape);
}
function boom() { engine.disintegrate(); }
function rewind() {
  if (engine.mode !== 'debris') return;
  if (engine.laws.causality) return toast('Désactivez la flèche du temps pour remonter');
  engine.rewind();
}
$('aSplit').onclick = split;
$('aJoin').onclick = assemble;
$('aBoom').onclick = boom;
$('aRewind').onclick = rewind;
$('aPenrose').onclick = () => toggleImpossibleView();

function toggleImpossibleView(force) {
  impossibleView = force ?? !impossibleView;
  if (impossibleView) {
    const fov = 7;
    const d = (8.5 * engine.workScale * 1.35) / Math.tan(THREE.MathUtils.degToRad(fov / 2));
    const toPos = engine.workOrigin.clone().add(new THREE.Vector3(1, 1, 1).normalize().multiplyScalar(d));
    controls.autoRotate = false;
    $('tRot').checked = false;
    tweenCamera(toPos, engine.workOrigin, fov, 1.5);
  } else {
    tweenCamera(new THREE.Vector3(1.45, 1.58, 2.38), engine.workOrigin, 38, 1.1);
  }
  $('aPenrose').classList.toggle('on', impossibleView);
}

function updateCamTween(dt) {
  if (!camTween) return;
  camTween.t += dt;
  const s = Math.min(1, camTween.t / camTween.dur);
  const e = s < 0.5 ? 4 * s * s * s : 1 - Math.pow(-2 * s + 2, 3) / 2;
  controls.target.lerpVectors(camTween.fromTarget, camTween.toTarget, e);
  camera.position.lerpVectors(camTween.fromPos, camTween.toPos, e);
  camera.fov = THREE.MathUtils.lerp(camTween.fromFov, camTween.toFov, e);
  camera.updateProjectionMatrix();
  if (s >= 1) camTween = null;
}

// ------------------------------------------------------------------ interactions souris & mains sur les machines
const raycaster = new THREE.Raycaster();
const mouseNDC = new THREE.Vector2();
const tip = $('tip');
let pointerIn = false;
let downAt = null;
let dragGrab = null;
let lastHoverHit = null;

const canvasEl = renderer.domElement;
canvasEl.addEventListener('pointermove', (e) => {
  mouseNDC.set((e.clientX / window.innerWidth) * 2 - 1, -(e.clientY / window.innerHeight) * 2 + 1);
  pointerIn = true;
  tip.style.left = `${e.clientX + 14}px`;
  tip.style.top = `${e.clientY + 12}px`;

  if (dragGrab) {
    raycaster.setFromCamera(mouseNDC, camera);
    const hit = new THREE.Vector3();
    if (raycaster.ray.intersectPlane(dragGrab.plane, hit)) {
      engine.workOrigin.copy(hit.sub(dragGrab.offset));
      engine.workOrigin.y = Math.max(0.45, engine.workOrigin.y);
      benchRing.position.set(engine.workOrigin.x, 0.004, engine.workOrigin.z);
    }
  }
});
canvasEl.addEventListener('pointerleave', () => { pointerIn = false; tip.style.display = 'none'; hoverBox.visible = false; });
canvasEl.addEventListener('pointerdown', (e) => {
  if (e.button !== 0) return;
  downAt = { x: e.clientX, y: e.clientY, t: performance.now() };
  if (settings.mode === 'simulate' || (settings.mode === 'operator' && input.mouse.gestureMode === 'pinch')) {
    raycaster.setFromCamera(mouseNDC, camera);
    const i = engine.pick(raycaster.ray, engine.modSize * 0.7);
    if (i >= 0 && e.altKey) {
      const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(camera.getWorldDirection(new THREE.Vector3()).negate(), engine.workOrigin);
      const hit = new THREE.Vector3();
      if (raycaster.ray.intersectPlane(plane, hit)) {
        dragGrab = { plane, offset: hit.sub(engine.workOrigin) };
      }
    }
  }
});

canvasEl.addEventListener('pointerup', (e) => {
  dragGrab = null;
  if (!downAt || e.button !== 0) return;
  const moved = Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y);
  const quick = performance.now() - downAt.t < 350;
  downAt = null;
  if (moved > 6 || !quick) return;

  raycaster.setFromCamera(mouseNDC, camera);

  // Mode Modélisation : ajout/suppression/peinture de blocs sur la face visée
  if (settings.mode === 'model' && lastHoverHit) {
    const h = lastHoverHit;
    if (settings.cadTool === 'add') {
      builder.add(h.gx + h.normal[0], h.gy + h.normal[1], h.gz + h.normal[2], builder.activeCluster);
    } else if (settings.cadTool === 'remove' && !h.onFloor) {
      builder.remove(h.gx, h.gy, h.gz);
    } else if (settings.cadTool === 'paint' && !h.onFloor) {
      builder.paint(h.gx, h.gy, h.gz, builder.activeCluster);
    }
    applyBuilderToEngine('Structure modulaire');
    return;
  }

  // Mode Simulation / Opérateur : impact ou gradient
  const i = engine.pick(raycaster.ray, engine.modSize * 0.75);
  if (i < 0) return;
  const p = new THREE.Vector3(engine.pos[i * 3], engine.pos[i * 3 + 1], engine.pos[i * 3 + 2]);
  if (e.shiftKey) {
    const h = engine.computeGradient(i);
    settings.gradient = true;
    $('tGrad').checked = true;
    log(`Gradient depuis #${i} : ${h} sauts (${engine.gradient.reached} modules)`);
  } else {
    engine.impact(p, raycaster.ray.direction, 0.22 + engine.modSize * 2.5, 2.2);
  }
});

// Contrôle continu par les mains (webcam ou souris virtuelle)
let prevPinchGrab = { L: false, R: false };
let prevPointWave = { L: false, R: false };
const grabAnchor = { L: new THREE.Vector3(), R: new THREE.Vector3(), origin: new THREE.Vector3() };

function processHandMachineControl() {
  const L = input.hands.L, R = input.hands.R;

  // 1) Contrôle deux mains (webcam ou souris « 2 Mains ») : écarter = éclater/détacher, rapprocher = verrouiller
  if (input.twoHand.active && L.stableGesture === 'open' && R.stableGesture === 'open') {
    const targetExp = THREE.MathUtils.clamp((input.twoHand.span - 0.38) / 0.55, 0, 1);
    engine.explode += (targetExp - engine.explode) * 0.14;
    $('rExplode').value = engine.explode.toFixed(2);
    $('oExplode').textContent = `${Math.round(engine.explode * 100)} %`;
    if (input.twoHand.span > 1.05 && engine.mode === 'docked') engine.detach();
    else if (input.twoHand.span < 0.28 && engine.mode === 'swarm') engine.setTarget(engine.shape);
  }

  // 2) Saisie 3D au pincement ou action laser (webcam et souris 3D)
  for (const s of ['L', 'R']) {
    const h = input.hands[s];
    const isPinch = h.active && h.stableGesture === 'pinch';
    const isPoint = h.active && h.stableGesture === 'point';

    if (isPinch && !prevPinchGrab[s]) {
      if (input.mode === 'camera' && settings.mode === 'model' && lastHoverHit) {
        const hit = lastHoverHit;
        if (settings.cadTool === 'add') builder.add(hit.gx + hit.normal[0], hit.gy + hit.normal[1], hit.gz + hit.normal[2], builder.activeCluster);
        else if (settings.cadTool === 'remove' && !hit.onFloor) builder.remove(hit.gx, hit.gy, hit.gz);
        else if (settings.cadTool === 'paint' && !hit.onFloor) builder.paint(hit.gx, hit.gy, hit.gz, builder.activeCluster);
        applyBuilderToEngine('Structure modulaire');
      } else if (input.mode === 'camera' || settings.mode === 'operator') {
        grabAnchor[s].copy(h.target);
        grabAnchor.origin.copy(engine.workOrigin);
      }
    } else if (isPinch && prevPinchGrab[s] && (input.mode === 'camera' || settings.mode === 'operator') && settings.mode !== 'model') {
      engine.workOrigin.copy(grabAnchor.origin).add(h.target).sub(grabAnchor[s]);
      engine.workOrigin.y = Math.max(0.45, engine.workOrigin.y);
      benchRing.position.set(engine.workOrigin.x, 0.004, engine.workOrigin.z);
    }

    if (isPoint && !prevPointWave[s] && settings.mode !== 'model') {
      const ray = new THREE.Ray(h.aimOrigin, h.aimDir);
      const i = engine.pick(ray, engine.modSize * 2.5);
      if (i >= 0) {
        engine.computeGradient(i);
        settings.gradient = true;
        $('tGrad').checked = true;
      }
    }

    // Poing fermé : équipe la forme sélectionnée si en essaim
    if (h.active && h.stableGesture === 'fist' && engine.mode === 'swarm') {
      const id = handChoice[s];
      const def = CATALOG.find((d) => d.id === id);
      if (def) selectShape(def);
    }

    prevPinchGrab[s] = isPinch;
    prevPointWave[s] = isPoint;
  }
}

// ------------------------------------------------------------------ raccourcis clavier
window.addEventListener('keydown', (e) => {
  if (e.target.closest && e.target.closest('input, textarea, select')) return;
  if ($('mCustom').classList.contains('show') || $('shop').classList.contains('show')) {
    if (e.key === 'Escape') { closeCustom(); setMode('simulate'); }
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
  else if ((e.ctrlKey || e.metaKey) && k === 'z') { e.preventDefault(); $('bUndo').click(); }
});

// ------------------------------------------------------------------ modal Forme personnalisée
const PRE_PARAM = [
  ['Tore', '(3+cos(v))*cos(u)', 'sin(v)', '(3+cos(v))*sin(u)', '0', '2*PI', '0', '2*PI'],
  ['Coquillage', '2*(1-exp(u/(6*PI)))*cos(u)*cos(v/2)^2', '1-exp(u/(3*PI))-sin(v)+exp(u/(6*PI))*sin(v)', '2*(1-exp(u/(6*PI)))*sin(u)*cos(v/2)^2', '0', '6*PI', '0', '2*PI'],
  ['Hélicoïde', 'v*cos(u)', '0.6*u', 'v*sin(u)', '-2*PI', '2*PI', '-2', '2'],
  ['Fleur sphérique', '(2+0.4*sin(6*u)*sin(6*v))*sin(v)*cos(u)', '(2+0.4*sin(6*u)*sin(6*v))*cos(v)', '(2+0.4*sin(6*u)*sin(6*v))*sin(v)*sin(u)', '0', '2*PI', '0', 'PI'],
];
const PRE_IMPL = [
  ['Cœur', '(x^2 + 9/4*z^2 + y^2 - 1)^3 - x^2*y^3 - 9/80*z^2*y^3', '1.5'],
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
fillParam(PRE_PARAM[0]);
$('fi').value = PRE_IMPL[0][1];
$('fr').value = PRE_IMPL[0][2];

let tab = 'param', meshTris = null, meshName = '';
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
    meshTris = parseMesh(file.name, await file.arrayBuffer());
    meshName = file.name;
    $('fileInfo').textContent = `${file.name} : ${(meshTris.length / 9).toLocaleString('fr-FR')} triangles`;
    $('cErr').textContent = '';
  } catch (err) {
    meshTris = null;
    $('cErr').textContent = err.message;
  }
}
$('fileIn').onchange = (e) => e.target.files[0] && readFile(e.target.files[0]);
$('drop').addEventListener('dragover', (e) => e.preventDefault());
$('drop').addEventListener('drop', (e) => { e.preventDefault(); if (e.dataTransfer.files[0]) readFile(e.dataTransfer.files[0]); });

$('cGo').onclick = async () => {
  let def;
  try {
    const id = `custom-${++customCount}`;
    if (tab === 'param') {
      const spec = { kind: 'param', x: $('px').value, y: $('py').value, z: $('pz').value, u0: $('pu0').value, u1: $('pu1').value, v0: $('pv0').value, v1: $('pv1').value };
      def = { id, cat: 'custom', name: 'Surface paramétrique', desc: `x=${spec.x}`, build: customParametric(spec.x, spec.y, spec.z, spec.u0, spec.u1, spec.v0, spec.v1), workerSpec: spec, remote: spec };
    } else if (tab === 'impl') {
      const spec = { kind: 'impl', f: $('fi').value, R: $('fr').value };
      def = { id, cat: 'custom', name: 'Surface implicite', desc: `${spec.f} = 0`, build: customImplicit(spec.f, spec.R), workerSpec: spec, remote: spec };
    } else if (tab === 'text') {
      const txt = $('tx').value.trim();
      if (!txt) throw new Error('Saisissez un texte');
      def = { id, cat: 'custom', name: `« ${txt} »`, desc: 'Texte 3D extrudé en modules.', build: customText(txt), workerSpec: { kind: 'text', text: txt } };
    } else {
      if (!meshTris) throw new Error('Choisissez un fichier STL ou OBJ');
      def = { id, cat: 'custom', name: meshName, desc: `Maillage importé (${(meshTris.length / 9)} triangles).`, build: customMesh(meshTris), workerSpec: { kind: 'mesh', name: meshName, tris: meshTris }, remote: meshTris.length <= 1.5e6 ? { kind: 'mesh', tris: b64(meshTris) } : undefined };
    }
  } catch (err) {
    $('cErr').textContent = `Erreur : ${err.message}`;
    return;
  }
  closeCustom();
  await selectShape(def);
};

// ------------------------------------------------------------------ Atelier Nœud-Ω
$('shopClose').onclick = () => setMode('simulate');
$('rX').addEventListener('input', (e) => { workshop.explode = +e.target.value; $('oX').textContent = `${Math.round(workshop.explode * 100)} %`; });
$('tFly').onchange = (e) => (workshop.spinFly = e.target.checked);
$('tLbl').onchange = (e) => (workshop.showLabels = e.target.checked);
view.onResize(() => workshop.resize());

// ------------------------------------------------------------------ écriture des instances & liaisons
const COL = {
  [ST.DOCKED]: [0.22, 0.88, 1.0],
  [ST.TRANSIT]: [1.0, 0.68, 0.2],
  [ST.POD]: [0.69, 0.45, 1.0],
  [ST.FLOW]: [0.35, 1.0, 0.68],
  [ST.TELEPORT]: [1.0, 1.0, 1.0],
  [ST.DAMAGED]: [1.0, 0.25, 0.38],
  [ST.DEBRIS]: [0.35, 0.08, 0.12],
  [ST.REWIND]: [0.35, 1.0, 0.72],
  [ST.SPAWN]: [1.0, 0.5, 0.9],
  [ST.HAND]: [0.35, 1.0, 0.75],
};
const hue = (h, s, l) => new THREE.Color().setHSL(h, s, l);
let clusterTint = [];
function refreshTints() {
  clusterTint = [];
  for (let c = 0; c < engine.K; c++) {
    const col = hue((c * 0.618) % 1, 0.52, 0.56);
    clusterTint.push([col.r, col.g, col.b]);
  }
}

let bondCount = 0;
function writeInstances() {
  const n = engine.renderN;
  const A = bodyMesh.instanceMatrix.array;
  const BC = bodyMesh.instanceColor.array, CC = coreMesh.instanceColor.array;
  const base = engine.modSize * 0.92;
  const tint = settings.tint;
  const g = engine.gradient, gradOn = settings.gradient && g.seed >= 0;
  const reveal = (engine.t - g.t0) * 16;
  const debris = engine.mode === 'debris';
  const flick = engine.t;
  if (clusterTint.length !== engine.K) refreshTints();

  for (let i = 0; i < n; i++) {
    const q = i * 4, p = i * 3, o = i * 16;
    const x = engine.quat[q], y = engine.quat[q + 1], z = engine.quat[q + 2], w = engine.quat[q + 3];
    const s = base * engine.scale[i];
    const x2 = x + x, y2 = y + y, z2 = z + z;
    const xx = x * x2, xy = x * y2, xz = x * z2, yy = y * y2, yz = y * z2, zz = z * z2, wx = w * x2, wy = w * y2, wz = w * z2;
    A[o] = (1 - (yy + zz)) * s; A[o + 1] = (xy + wz) * s; A[o + 2] = (xz - wy) * s; A[o + 3] = 0;
    A[o + 4] = (xy - wz) * s; A[o + 5] = (1 - (xx + zz)) * s; A[o + 6] = (yz + wx) * s; A[o + 7] = 0;
    A[o + 8] = (xz + wy) * s; A[o + 9] = (yz - wx) * s; A[o + 10] = (1 - (xx + yy)) * s; A[o + 11] = 0;
    A[o + 12] = engine.pos[p]; A[o + 13] = engine.pos[p + 1]; A[o + 14] = engine.pos[p + 2]; A[o + 15] = 1;

    let st = engine.state[i];
    if (debris) st = ST.DEBRIS;
    else if (engine.free[i] > 0) st = ST.DAMAGED;
    else if (engine.spawn[i] > 0) st = ST.SPAWN;
    const c = COL[st] || COL[ST.DOCKED];
    const k = st === ST.DEBRIS ? 0.8 : st === ST.DOCKED ? 1.1 : 1.55;
    let cr = c[0] * k, cg = c[1] * k, cb = c[2] * k;

    const heat = engine.heat[i];
    if (heat > 0 && st !== ST.DEBRIS) {
      cr = cr * (1 - heat) + 1.9 * heat;
      cg = cg * (1 - heat) + 0.4 * heat;
      cb = cb * (1 - heat) + 0.55 * heat;
    }
    if (gradOn && !debris && engine.mode !== 'rewind') {
      const h = engine.hop[i];
      if (h < 0) { cr = cg = cb = 0.08; }
      else if (h > reveal) { cr = 0.05; cg = 0.08; cb = 0.12; }
      else {
        const front = Math.max(0, 1 - Math.abs(reveal - h) / 2.5);
        const col = hue(0.52 + 0.33 * (h / Math.max(1, g.max)), 1, 0.55);
        cr = col.r * 1.3 + front * 1.4; cg = col.g * 1.3 + front * 1.4; cb = col.b * 1.3 + front * 1.4;
      }
    }
    if (debris && Math.sin(flick * 9 + i * 1.7) > 0.93) { cr *= 2.5; cg *= 2.5; cb *= 2.5; }
    CC[p] = cr; CC[p + 1] = cg; CC[p + 2] = cb;

    let br = 0.58, bg = 0.64, bb = 0.74;
    if (tint) {
      const t = clusterTint[engine.cluster[i]] || [1, 1, 1];
      br = br * 0.58 + t[0] * 0.42; bg = bg * 0.58 + t[1] * 0.42; bb = bb * 0.58 + t[2] * 0.42;
    }
    if (debris) { br *= 0.5; bg *= 0.5; bb *= 0.55; }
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
  if (settings.bonds && engine.shape && engine.mode !== 'debris' && engine.mode !== 'rewind') {
    engine.updateSlotOwner();
    const b = engine.shape.bonds, own = engine.slotOwner, P = engine.pos;
    const maxD2 = (engine.modSize * 2.5) ** 2;
    const t = engine.t;
    const gradOn = settings.gradient && engine.gradient.seed >= 0;
    const reveal = (engine.t - engine.gradient.t0) * 16;
    for (let k = 0; k < b.length && n < MAXB; k += 2) {
      const i = own[b[k]], j = own[b[k + 1]];
      if (i < 0 || j < 0 || i >= engine.N || j >= engine.N) continue;
      if (engine.state[i] !== ST.DOCKED || engine.state[j] !== ST.DOCKED || engine.free[i] > 0 || engine.free[j] > 0) continue;
      const dx = P[i * 3] - P[j * 3], dy = P[i * 3 + 1] - P[j * 3 + 1], dz = P[i * 3 + 2] - P[j * 3 + 2];
      if (dx * dx + dy * dy + dz * dz > maxD2) continue;
      const o = n * 6;
      bondPos[o] = P[i * 3]; bondPos[o + 1] = P[i * 3 + 1]; bondPos[o + 2] = P[i * 3 + 2];
      bondPos[o + 3] = P[j * 3]; bondPos[o + 4] = P[j * 3 + 1]; bondPos[o + 5] = P[j * 3 + 2];
      let r = 0.08, g = 0.5, bl = 0.72;
      const pulse = 0.35 + 0.55 * Math.max(0, Math.sin(t * 2.2 - (P[i * 3 + 1] + P[i * 3]) * 2.5)) ** 4;
      if (engine.cluster[i] !== engine.cluster[j]) { r = 0.72; g = 0.5; bl = 0.16; }
      if (gradOn) {
        const h = Math.max(engine.hop[i], engine.hop[j]);
        const on = h >= 0 && h <= reveal;
        r = on ? 0.2 : 0.02; g = on ? 0.85 : 0.03; bl = on ? 0.75 : 0.05;
      }
      bondCol[o] = bondCol[o + 3] = r * pulse; bondCol[o + 1] = bondCol[o + 4] = g * pulse; bondCol[o + 2] = bondCol[o + 5] = bl * pulse;
      n++;
    }
  }
  bondCount = n;
  bondGeo.setDrawRange(0, n * 2);
  bondGeo.attributes.position.needsUpdate = true;
  bondGeo.attributes.color.needsUpdate = true;
}

// ------------------------------------------------------------------ HUD, laser CAO & survol
const MODE_UI = {
  docked: ['Arrimé · cristallin', ''],
  transition: ['Reconfiguration', 'transit'],
  swarm: ['Essaim autonome', 'swarm'],
  debris: ['Désintégré', 'alert'],
  rewind: ['Rétro-reconstruction', 'rewind'],
};
let fpsAcc = 0, fpsN = 0, fps = 0, hudT = 0;

function updateHud(dt) {
  fpsAcc += dt; fpsN++; hudT += dt;
  if (hudT < 0.2) return;
  fps = fpsN / fpsAcc; fpsAcc = fpsN = hudT = 0;
  const s = engine.stats();
  const [label, cls] = MODE_UI[s.mode] || MODE_UI.docked;
  const docked = s.phases.docked || 0;
  $('modeText').textContent = label;
  $('modeLine').className = `mode-line ${cls}`;
  $('modeSub').textContent = s.mode === 'transition' ? `${docked}/${s.K} arrimées` : currentDef?.name || '';

  for (const side of ['L', 'R']) {
    const h = input.hands[side];
    $('h' + side).classList.toggle('on', h.active);
    $('g' + side).textContent = h.active ? GESTURE_FR[h.stableGesture] : '—';
    $('o' + side).textContent = h.active ? `z ${(h.target.z * 100).toFixed(0)} cm` : 'en attente';
  }

  $('sN').textContent = s.N.toLocaleString('fr-FR');
  $('sK').textContent = `${s.K} grappes`;
  $('sB').textContent = bondCount.toLocaleString('fr-FR');
  if (s.structure) {
    const pct = Math.round(s.structure.integrity * 100);
    const elInt = $('sInt');
    elInt.textContent = s.structure.isolated > 0 ? `${pct}% (${s.structure.isolated} isolés)` : `${pct} %`;
    elInt.className = s.structure.isolated > 0 ? 'warn' : 'ok';
    $('sDim').textContent = `${s.structure.dimsMm[0]}×${s.structure.dimsMm[1]}×${s.structure.dimsMm[2]}`;
    $('sMass').textContent = `${s.structure.massKg} kg`;
  }
  const conv = Math.round(s.convergence * 100);
  $('sC').textContent = `${conv} %`;
  $('convBar').style.width = `${conv}%`;
  $('sFPS').textContent = Math.round(fps);
  $('sSrv').textContent = shapes.state.up ? 'serveur' : 'worker';

  const pods = $('pods').children;
  for (let i = 0; i < pods.length; i++) pods[i].className = engine.clusters[i]?.phase || '';
  $('podsCount').textContent = `${docked}/${s.K}`;
  $('aRewind').disabled = s.mode !== 'debris';
  $('aSplit').disabled = s.mode === 'debris' || s.mode === 'rewind';
}

function updateHoverAndGizmos() {
  // Gizmos des mains actives
  for (const s of ['L', 'R']) {
    const h = input.hands[s];
    const g = handGizmos[s];
    g.visible = h.active;
    if (h.active) {
      g.position.copy(h.target);
      if (h.hasQuat) g.quaternion.copy(h.palmQuat);
    }
  }

  // Laser & survol bloc en mode Modélisation
  hoverBox.visible = false;
  laserLine.visible = false;
  lastHoverHit = null;

  if (settings.mode === 'model') {
    let ray = null;
    if (input.mode === 'camera' && (input.hands.R.active || input.hands.L.active)) {
      const h = input.hands.R.active ? input.hands.R : input.hands.L;
      ray = new THREE.Ray(h.aimOrigin, h.aimDir);
      const posArr = laserGeo.attributes.position.array;
      posArr[0] = h.aimOrigin.x; posArr[1] = h.aimOrigin.y; posArr[2] = h.aimOrigin.z;
      posArr[3] = h.aimOrigin.x + h.aimDir.x * 2.5; posArr[4] = h.aimOrigin.y + h.aimDir.y * 2.5; posArr[5] = h.aimOrigin.z + h.aimDir.z * 2.5;
      laserGeo.attributes.position.needsUpdate = true;
      laserLine.visible = true;
    } else if (pointerIn) {
      raycaster.setFromCamera(mouseNDC, camera);
      ray = raycaster.ray;
    }

    if (ray) {
      const hit = builder.raycast(ray, engine.workOrigin, engine.workQuat, engine.workScale);
      if (hit) {
        lastHoverHit = hit;
        const tx = settings.cadTool === 'add' ? hit.gx + hit.normal[0] : hit.gx;
        const ty = settings.cadTool === 'add' ? hit.gy + hit.normal[1] : hit.gy;
        const tz = settings.cadTool === 'add' ? hit.gz + hit.normal[2] : hit.gz;
        const sc = builder.step * engine.workScale;
        hoverBox.scale.set(sc, sc, sc);
        hoverBox.position.set(tx * sc, ty * sc, tz * sc).applyQuaternion(engine.workQuat).add(engine.workOrigin);
        hoverBox.quaternion.copy(engine.workQuat);
        hoverBox.material.color.setHex(settings.cadTool === 'remove' ? 0xff4d6a : settings.cadTool === 'paint' ? 0xffb238 : 0x5cffb0);
        hoverBox.visible = true;
      }
    }
  }

  // Infobulle module au survol
  if (!pointerIn || downAt || settings.mode === 'model') { tip.style.display = 'none'; return; }
  raycaster.setFromCamera(mouseNDC, camera);
  const i = engine.pick(raycaster.ray, engine.modSize * 0.7);
  if (i < 0) { tip.style.display = 'none'; return; }
  const cl = engine.clusters[engine.cluster[i]];
  tip.innerHTML = `<b>Nœud-Ω #${String(i).padStart(4, '0')}</b><br>sous-machine ${String(cl.id + 1).padStart(2, '0')} · ${PHASE_FR[cl.phase] || cl.phase}<br>case ${engine.slot[i]}`;
  tip.style.display = 'block';
}

// Aperçu squelette webcam
const camCtx = $('camCanvas').getContext('2d');
const BONES = [[0, 1], [1, 2], [2, 3], [3, 4], [0, 5], [5, 6], [6, 7], [7, 8], [5, 9], [9, 10], [10, 11], [11, 12], [9, 13], [13, 14], [14, 15], [15, 16], [13, 17], [17, 18], [18, 19], [19, 20], [0, 17]];
function drawCamOverlay() {
  if (input.mode !== 'camera') return;
  const { width: w, height: h } = camCtx.canvas;
  camCtx.clearRect(0, 0, w, h);
  for (const s of ['L', 'R']) {
    const lm = input.hands[s].landmarks;
    if (!lm) continue;
    camCtx.strokeStyle = s === 'L' ? '#38e2ff' : '#b072ff';
    camCtx.lineWidth = 2;
    camCtx.beginPath();
    for (const [a, b] of BONES) {
      camCtx.moveTo(lm[a].x * w, lm[a].y * h);
      camCtx.lineTo(lm[b].x * w, lm[b].y * h);
    }
    camCtx.stroke();
  }
}

// ------------------------------------------------------------------ démarrage & boucle
buildPods();
const startBloc = CATALOG.find((d) => d.id === 'bloc');
const waking = shapes.wake();
const initShape = await getShape(startBloc, settings.N);
engine.init(initShape, settings.K);
currentDef = startBloc;
updateCaption(startBloc);
markActive();
refreshTints();
setMode(settings.mode);
if (camTween) updateCamTween(10); // position initiale immédiate sans transition au boot
log(`OMNIMACHINE 2.0 prêt : ${settings.N} Nœuds-Ω, ${settings.K} sous-machines`, 'ok');

setTimeout(async () => {
  await Promise.race([waking, new Promise((r) => setTimeout(r, 2500))]);
  if (currentDef === startBloc) {
    selectShape(CATALOG.find((d) => d.id === 'armure'));
  }
}, 900);

let time = 0;
startLoop((rdt) => {
  if ($('shop').classList.contains('show')) return;
  time += rdt;
  input.update(rdt);
  character.update(rdt, input.hands, time);
  engine.bodyColliders = character.colliders;

  // Illumination des gants selon l'activité des mains
  const ug = character.gloveUniforms.uGlove.value;
  ug.x += ((input.hands.L.active ? 1.25 : 0.4) - ug.x) * Math.min(1, rdt * 7);
  ug.y += ((input.hands.R.active ? 1.25 : 0.4) - ug.y) * Math.min(1, rdt * 7);

  armor.update(time, input.hands);
  processHandMachineControl();

  engine.step(rdt * settings.timeScale, input.hands);
  writeInstances();
  writeBonds();
  updateHoverAndGizmos();
  updateCamTween(rdt);
  controls.update();
  view.render(rdt);
  drawCamOverlay();
  updateHud(rdt);
});

function advance(sec, dt = 1 / 60) {
  const n = Math.ceil(sec / dt);
  for (let i = 0; i < n; i++) engine.step(dt);
  writeInstances();
  writeBonds();
  updateHud(1);
}

view.resize();
window.__omni = {
  swarm: engine,
  engine,
  builder,
  character,
  input,
  selectShape,
  CATALOG,
  settings,
  toggleImpossibleView,
  camera,
  controls,
  advance,
  updateCamTween,
  setMode,
};
