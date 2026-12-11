// Page Exo : un corps humain équipé d'un exosquelette et de gants lumineux,
// entouré de nanomachines qui obéissent aux gestes de la main.

import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { createViewport, startLoop } from '../core/render.js';
import { createShapeService } from '../core/remote.js';
import { CATALOG } from '../core/shapes.js';
import { loadCharacter } from './character.js';
import { buildArmor } from './armor.js';
import { HandInput } from './hands.js';
import { Nanos } from './nanos.js';
import { FORMS, gripPoint, mountMatrix, dualMatrix } from './forms.js';

const NANO_COUNT = 1800;
const SHAPE_N = 864; // multiple de 96 (contrainte du serveur de calcul)
const $ = (id) => document.getElementById(id);
const GESTURE_FR = { none: 'repos', open: 'paume ouverte', fist: 'poing fermé', pinch: 'pincement', point: 'index tendu' };

// ------------------------------------------------------------------ scène
const view = createViewport($('view'), { fov: 32, near: 0.05, far: 60, background: 0x03050a, fog: 0.06,
  bloom: { strength: 0.7, radius: 0.4, threshold: 0.82 } });
const { scene, camera, renderer } = view;
renderer.shadowMap.enabled = false; // pas d'ombres portées dynamiques : coût élevé pour peu de gain ici
camera.position.set(0, 1.45, 3.6);
const controls = new OrbitControls(camera, renderer.domElement);
controls.target.set(0, 1.15, 0);
controls.enableDamping = true;
controls.minDistance = 1.2;
controls.maxDistance = 7;
controls.maxPolarAngle = Math.PI * 0.56;
// le clic gauche et le clic droit servent aux gestes : la caméra tourne au clic molette
controls.mouseButtons = { LEFT: null, MIDDLE: THREE.MOUSE.ROTATE, RIGHT: null };
controls.update();

scene.add(new THREE.HemisphereLight(0x8fb4ff, 0x0a0d14, 0.6));
const key = new THREE.DirectionalLight(0xffffff, 1.6);
key.position.set(2, 4, 3);
scene.add(key);
const rim = new THREE.DirectionalLight(0x3ee7ff, 1.2);
rim.position.set(-3, 2, -3);
scene.add(rim);

// sol du laboratoire : grille lumineuse discrète
const floor = new THREE.Mesh(new THREE.CircleGeometry(6, 48), new THREE.MeshStandardMaterial({ color: 0x070a11, metalness: 0.6, roughness: 0.55 }));
floor.rotation.x = -Math.PI / 2;
scene.add(floor);
const grid = new THREE.PolarGridHelper(4, 16, 8, 64, 0x123044, 0x0b1a26);
grid.position.y = 0.002;
scene.add(grid);
const ring = new THREE.Mesh(new THREE.RingGeometry(0.62, 0.66, 64), new THREE.MeshBasicMaterial({ color: 0x3ee7ff, toneMapped: false, transparent: true, opacity: 0.5 }));
ring.rotation.x = -Math.PI / 2;
ring.position.y = 0.004;
scene.add(ring);

// ------------------------------------------------------------------ interface
const status = (msg, kind = '') => {
  const el = $('status');
  el.textContent = msg;
  el.style.display = 'block';
  el.style.color = kind === 'warn' ? 'var(--amber)' : 'var(--text)';
  clearTimeout(status.timer);
  status.timer = setTimeout(() => { el.style.display = 'none'; }, 3500);
};
const shapes = createShapeService(status);
shapes.wake();

const theoretical = FORMS.filter((f) => f.mount === 'orb' && f.id !== 'drone' && f.id !== 'engrenages');
const choice = { L: 'bouclier', R: 'epee', dual: 'hopf' };
function fillSelect(sel, list, value) {
  for (const f of list) sel.add(new Option(f.name, f.id, false, f.id === value));
}
fillSelect($('fL'), FORMS, choice.L);
fillSelect($('fR'), FORMS, choice.R);
fillSelect($('fD'), theoretical, choice.dual);
$('fL').onchange = (e) => { choice.L = e.target.value; preload(choice.L); };
$('fR').onchange = (e) => { choice.R = e.target.value; preload(choice.R); };
$('fD').onchange = (e) => { choice.dual = e.target.value; preload(choice.dual); };

// ------------------------------------------------------------------ formes
const formById = Object.fromEntries(FORMS.map((f) => [f.id, f]));
const defById = Object.fromEntries(CATALOG.map((d) => [d.id, d]));
const ready = new Map(); // id → { shape, grip }
const pending = new Map();
function preload(id) {
  if (ready.has(id)) return Promise.resolve(ready.get(id));
  if (!pending.has(id)) {
    pending.set(id, shapes.get(defById[id], SHAPE_N, 8).then((shape) => {
      const entry = { shape, grip: gripPoint(formById[id], shape) };
      ready.set(id, entry);
      return entry;
    }));
  }
  return pending.get(id);
}

// ------------------------------------------------------------------ démarrage
const character = await loadCharacter('models/Soldier.glb');
scene.add(character.root);
const armor = buildArmor(character, scene);
const nanos = new Nanos(scene, NANO_COUNT);
const input = new HandInput(renderer.domElement, camera);
$('loading').remove();
preload(choice.L); preload(choice.R); preload(choice.dual);

function cycle(side) {
  const list = side === 'dual' ? theoretical : FORMS;
  const sel = side === 'dual' ? $('fD') : $('f' + side);
  const i = list.findIndex((f) => f.id === choice[side]);
  choice[side] = list[(i + 1) % list.length].id;
  sel.value = choice[side];
  preload(choice[side]);
  status(`${side === 'L' ? 'Main gauche' : side === 'R' ? 'Main droite' : 'Deux mains'} : ${formById[choice[side]].name}`);
}
input.on((type, side) => {
  if (type !== 'cycle') return;
  // un pincement pendant une forme à deux mains change l'objet commun
  cycle(tasks.dual ? 'dual' : side);
});

// ------------------------------------------------------------------ commandes
$('bCam').onclick = async () => {
  const b = $('bCam');
  if (input.mode === 'camera') {
    input.disableCamera();
    $('cam').style.display = 'none';
    b.classList.remove('on');
    b.textContent = '◉ Activer la caméra (suivi des mains)';
    return;
  }
  b.textContent = 'Chargement du suivi des mains…';
  try {
    await input.enableCamera($('video'));
    $('cam').style.display = 'block';
    b.classList.add('on');
    b.textContent = '◼ Couper la caméra';
  } catch (e) {
    b.textContent = '◉ Activer la caméra (suivi des mains)';
    status(`Caméra indisponible : ${e.message}`, 'warn');
  }
};
$('bMirror').onclick = (e) => {
  input.mouse.mirror = !input.mouse.mirror;
  e.target.classList.toggle('on', input.mouse.mirror);
};
let assist = 1;
for (const b of $('loco').children) {
  b.onclick = () => {
    for (const o of $('loco').children) o.classList.toggle('on', o === b);
    character.setLocomotion(b.dataset.a, Number(b.dataset.s));
    assist = Number(b.dataset.f);
  };
}
$('bBloom').onclick = (e) => { view.bloom.enabled = !view.bloom.enabled; e.target.classList.toggle('on', view.bloom.enabled); };
$('bRot').onclick = (e) => { controls.autoRotate = !controls.autoRotate; e.target.classList.toggle('on', controls.autoRotate); };
controls.autoRotateSpeed = 0.6;

// ------------------------------------------------------------------ logique des gestes
const palms = {
  L: { pos: new THREE.Vector3(), normal: new THREE.Vector3(), finger: new THREE.Vector3() },
  R: { pos: new THREE.Vector3(), normal: new THREE.Vector3(), finger: new THREE.Vector3() },
};
const tasks = { L: null, R: null, dual: null };
const env = {
  hips: new THREE.Vector3(),
  forearms: { L: [new THREE.Vector3(), new THREE.Vector3()], R: [new THREE.Vector3(), new THREE.Vector3()] },
  hands: { L: { active: false, pos: palms.L.pos, speed: 0 }, R: { active: false, pos: palms.R.pos, speed: 0 } },
};

function makeTask(kind, id, side) {
  const entry = id ? ready.get(id) : null;
  if (kind === 'form' && !entry) { preload(id); return null; } // forme en cours de calcul
  return {
    kind, id, side,
    shape: entry?.shape ?? null,
    grip: entry?.grip ?? new THREE.Vector3(),
    form: id ? formById[id] : null,
    matrix: new THREE.Matrix4(),
    palm: side === 'dual' ? new THREE.Vector3() : palms[side].pos,
    size: id ? Math.min(0.016, formById[id].size * 0.016) : 0.007,
  };
}

/** Choisit pour chaque main ce que font les nanomachines : rien, rassemblement, ou objet. */
function decide() {
  const h = input.hands;
  const both = h.L.active && h.R.active;
  // deux paumes ouvertes : objet théorique tenu entre les mains
  if (both && h.L.stableGesture === 'open' && h.R.stableGesture === 'open') {
    if (!tasks.dual || tasks.dual.id !== choice.dual) {
      const t = makeTask('form', choice.dual, 'dual');
      if (t) { setTask('L', null); setTask('R', null); setTask('dual', t); }
    }
    return;
  }
  if (tasks.dual) setTask('dual', null);
  for (const s of ['L', 'R']) {
    const g = h[s].active ? h[s].stableGesture : 'none';
    const cur = tasks[s];
    if (g === 'fist' || (g === 'pinch' && cur?.kind === 'form')) {
      if (!cur || cur.kind !== 'form' || cur.id !== choice[s]) {
        const t = makeTask('form', choice[s], s);
        if (t) setTask(s, t);
      }
    } else if (g === 'open') {
      if (!cur || cur.kind !== 'gather') setTask(s, makeTask('gather', null, s));
    } else if (cur) setTask(s, null);
  }
}
function setTask(side, t) {
  tasks[side] = t;
  nanos.setTask(side, t);
}

function updateTaskFrames(time) {
  for (const s of ['L', 'R']) {
    const t = tasks[s];
    if (t?.kind === 'form') {
      if (t.shape.dynamic) t.shape.update(time);
      mountMatrix(t.form, character, s, palms[s], t.grip, time, t.matrix);
    }
  }
  const d = tasks.dual;
  if (d) {
    if (d.shape.dynamic) d.shape.update(time);
    dualMatrix(d.form, palms.L.pos, palms.R.pos, time, d.matrix);
    d.palm.lerpVectors(palms.L.pos, palms.R.pos, 0.5);
  }
}

// ------------------------------------------------------------------ boucle
let time = 0, fpsAcc = 0, fpsN = 0, hudT = 0;
const hipBone = character.bones.mixamorigHips;
startLoop((dt) => {
  time += dt;
  input.update(dt);
  // la main suit la cible ; la vitesse sert aux traînées de nanomachines
  character.update(dt, input.hands, time);
  for (const s of ['L', 'R']) {
    character.palm(s, palms[s].pos, palms[s].normal, palms[s].finger);
    const arm = character.arms[s];
    arm.lower.getWorldPosition(env.forearms[s][0]);
    arm.hand.getWorldPosition(env.forearms[s][1]);
    env.hands[s].active = input.hands[s].active;
    env.hands[s].speed = input.hands[s].speed;
    // les gants s'illuminent quand la main commande
    const u = character.gloveUniforms.uGlove.value;
    const want = !input.hands[s].active ? 0.55 : tasks[s] || tasks.dual ? 1.6 : 1.0;
    const k = s === 'L' ? 'x' : 'y';
    u[k] += (want - u[k]) * Math.min(1, dt * 6);
  }
  hipBone.getWorldPosition(env.hips);
  armor.update();
  decide();
  updateTaskFrames(time);
  nanos.update(dt, time, env);
  ring.material.opacity = 0.35 + 0.2 * Math.sin(time * 2);
  controls.update(dt);
  view.render(dt);
  drawCamOverlay();

  fpsAcc += dt; fpsN++; hudT += dt;
  if (hudT > 0.25) { updateHud(fpsN / fpsAcc); hudT = fpsAcc = fpsN = 0; }
});

// ------------------------------------------------------------------ HUD
function updateHud(fps) {
  const st = nanos.stats();
  for (const s of ['L', 'R']) {
    const h = input.hands[s];
    $('h' + s).classList.toggle('on', h.active);
    $('g' + s).textContent = h.active ? GESTURE_FR[h.stableGesture] : '—';
    const t = tasks[s] ?? (tasks.dual ? tasks.dual : null);
    $('o' + s).textContent = t ? (t.kind === 'gather' ? 'rassemblement' : `forme : ${t.form.name}`) : `prêt : ${formById[choice[s]].name}`;
  }
  $('tInput').textContent = input.mode === 'camera' ? 'webcam (MediaPipe)' : 'souris';
  $('tAssist').textContent = `×${assist.toFixed(1).replace('.', ',')}`;
  const load = armor.pistons.reduce((a, p) => a + Math.abs(1 - p.extension), 0) / armor.pistons.length;
  $('tPistons').textContent = `${Math.round(Math.min(1, load * 4 * assist) * 100)} %`;
  $('tOrbit').textContent = st.orbit;
  $('tTrail').textContent = st.trail;
  $('tForm').textContent = st.task;
  $('tServer').textContent = !shapes.state.server ? 'local' : shapes.state.up ? 'serveur Render' : shapes.state.checked ? 'local (serveur absent)' : 'réveil du serveur…';
  $('tFps').textContent = Math.round(fps);
}

// squelette de la main détectée, dessiné sur l'aperçu de la webcam
const camCtx = $('camCanvas').getContext('2d');
const BONES = [[0, 1], [1, 2], [2, 3], [3, 4], [0, 5], [5, 6], [6, 7], [7, 8], [5, 9], [9, 10], [10, 11], [11, 12], [9, 13], [13, 14], [14, 15], [15, 16], [13, 17], [17, 18], [18, 19], [19, 20], [0, 17]];
function drawCamOverlay() {
  if (input.mode !== 'camera') return;
  const { width: w, height: h } = camCtx.canvas;
  camCtx.clearRect(0, 0, w, h);
  for (const s of ['L', 'R']) {
    const lm = input.hands[s].landmarks;
    if (!lm) continue;
    camCtx.strokeStyle = s === 'L' ? '#3ee7ff' : '#b072ff';
    camCtx.lineWidth = 2;
    camCtx.beginPath();
    for (const [a, b] of BONES) {
      camCtx.moveTo(lm[a].x * w, lm[a].y * h);
      camCtx.lineTo(lm[b].x * w, lm[b].y * h);
    }
    camCtx.stroke();
  }
}

view.resize();
window.__exo = { character, nanos, input, tasks };
