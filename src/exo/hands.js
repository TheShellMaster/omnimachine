// Entrée « mains » : suivi de la vraie main par webcam (MediaPipe Hand Landmarker),
// ou souris en repli. Produit pour chaque main du personnage : position cible (monde),
// flexion des 5 doigts, geste reconnu et vitesse.

import * as THREE from 'three';

const MP_VERSION = '1.3.0';
const WASM_URL = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MP_VERSION}/wasm`;
const MODEL_URL = 'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';
const DETECT_INTERVAL = 1 / 30;

// Indices MediaPipe : 0 poignet ; pouce 1-4 ; index 5-8 ; majeur 9-12 ; annulaire 13-16 ; auriculaire 17-20
const TIPS = [4, 8, 12, 16, 20], MCPS = [2, 5, 9, 13, 17];

/** Espace de travail des mains devant le personnage (mètres). */
const WORK = { x: 1.0, yTop: 1.95, yRange: 1.25, zNear: 0.62, zFar: 0.14 };

function emptyHand() {
  return {
    active: false, target: new THREE.Vector3(), prev: new THREE.Vector3(), speed: 0,
    curl: [0, 0, 0, 0, 0], gesture: 'none', stableGesture: 'none', streak: 0,
    lastSeen: -1, landmarks: null, pinchEdge: false,
  };
}

const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

/** Flexion de chaque doigt (0 tendu → 1 replié) et geste. */
function analyse(lm) {
  const palm = dist(lm[0], lm[9]) || 1e-3;
  const curl = TIPS.map((tip, i) => {
    const ratio = dist(lm[tip], lm[0]) / Math.max(1e-3, dist(lm[MCPS[i]], lm[0]));
    return i === 0
      ? THREE.MathUtils.clamp((1.55 - dist(lm[4], lm[17]) / palm) / 0.8, 0, 1)
      : THREE.MathUtils.clamp((1.9 - ratio) / 0.95, 0, 1);
  });
  const extended = curl.slice(1).map((c) => c < 0.45);
  const n = extended.filter(Boolean).length;
  const pinch = dist(lm[4], lm[8]) < palm * 0.32;
  let gesture = 'none';
  if (pinch && n <= 3 && curl[1] > 0.2) gesture = 'pinch';
  else if (n === 0) gesture = 'fist';
  else if (n >= 4) gesture = 'open';
  else if (extended[0] && n === 1) gesture = 'point';
  return { curl, gesture, palm };
}

export class HandInput {
  constructor(canvas, camera) {
    this.hands = { L: emptyHand(), R: emptyHand() };
    this.mode = 'mouse';
    this.time = 0;
    this.camera = camera;
    this.listeners = [];
    this.setupMouse(canvas);
  }

  on(fn) { this.listeners.push(fn); }
  emit(type, side) { for (const f of this.listeners) f(type, side); }

  // ------------------------------------------------------------------ souris
  setupMouse(canvas) {
    const ray = new THREE.Raycaster();
    const ndc = new THREE.Vector2();
    const plane = new THREE.Plane(new THREE.Vector3(0, 0, 1), -0.42);
    const hit = new THREE.Vector3();
    this.mouse = { side: 'R', buttons: 0, lastMove: -10, mirror: false, inside: false };
    canvas.addEventListener('pointermove', (e) => {
      const r = canvas.getBoundingClientRect();
      ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
      ray.setFromCamera(ndc, this.camera);
      if (!ray.ray.intersectPlane(plane, hit)) return;
      this.mouse.point = hit.clone();
      this.mouse.lastMove = this.time;
      this.mouse.inside = true;
    });
    canvas.addEventListener('pointerleave', () => { this.mouse.inside = false; });
    canvas.addEventListener('pointerdown', (e) => {
      if (e.button !== 1) this.mouse.buttons = e.buttons & 3; // le clic molette est réservé à la caméra
    });
    window.addEventListener('pointerup', (e) => { this.mouse.buttons = e.buttons & 3; });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    canvas.addEventListener('wheel', (e) => {
      if (!e.shiftKey) return; // la molette seule zoome ; Maj+molette change d'objet
      e.preventDefault();
      this.emit('cycle', this.mouse.side);
    }, { passive: false });
  }

  updateMouse() {
    const m = this.mouse;
    const live = m.point && (m.inside || m.buttons);
    for (const s of ['L', 'R']) this.hands[s].active = false;
    if (!live) return;
    // la souris pilote la main du côté où elle se trouve (le personnage fait face à l'écran)
    m.side = m.point.x >= 0 ? 'L' : 'R';
    const gesture = m.buttons & 1 ? 'fist' : m.buttons & 2 ? 'open' : 'none';
    const curl = gesture === 'fist' ? [0.9, 1, 1, 1, 1] : gesture === 'open' ? [0, 0, 0, 0, 0] : [0.3, 0.25, 0.3, 0.35, 0.4];
    const sides = m.mirror ? ['L', 'R'] : [m.side];
    for (const s of sides) {
      const h = this.hands[s];
      h.active = true;
      const x = m.mirror ? Math.abs(m.point.x) * (s === 'L' ? 1 : -1) : m.point.x;
      h.target.set(THREE.MathUtils.clamp(x, -0.95, 0.95), THREE.MathUtils.clamp(m.point.y, 0.55, 2.0), 0.42);
      h.curl = curl;
      this.setGesture(h, s, gesture, true);
    }
  }

  // ------------------------------------------------------------------ webcam
  async enableCamera(video) {
    const { FilesetResolver, HandLandmarker } = await import('@mediapipe/tasks-vision');
    const fileset = await FilesetResolver.forVisionTasks(WASM_URL);
    const make = (delegate) => HandLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: MODEL_URL, delegate },
      runningMode: 'VIDEO',
      numHands: 2,
      minHandDetectionConfidence: 0.6,
      minTrackingConfidence: 0.5,
    });
    try {
      this.landmarker = await make('GPU');
    } catch {
      this.landmarker = await make('CPU');
    }
    const stream = await navigator.mediaDevices.getUserMedia({ video: { width: 640, height: 480, facingMode: 'user' }, audio: false });
    video.srcObject = stream;
    await video.play();
    this.video = video;
    this.mode = 'camera';
    this.lastDetect = 0;
  }

  disableCamera() {
    this.video?.srcObject?.getTracks().forEach((t) => t.stop());
    this.video = null;
    this.mode = 'mouse';
  }

  updateCamera() {
    const v = this.video;
    if (!v || v.readyState < 2) return;
    if (this.time - this.lastDetect < DETECT_INTERVAL) return;
    this.lastDetect = this.time;
    const res = this.landmarker.detectForVideo(v, performance.now());
    const seen = { L: false, R: false };
    res.landmarks.forEach((lm, i) => {
      // MediaPipe suppose une image en miroir : sur la webcam brute, « Left » est la main droite
      // de l'utilisateur, qui apparaît du côté gauche du personnage dans la vue miroir.
      const label = res.handedness?.[i]?.[0]?.categoryName ?? res.handednesses?.[i]?.[0]?.categoryName;
      const s = label === 'Left' ? 'L' : 'R';
      if (seen[s]) return;
      seen[s] = true;
      const h = this.hands[s];
      const { curl, gesture, palm } = analyse(lm);
      const c = lm[9];
      const depth = THREE.MathUtils.clamp((palm - 0.07) / 0.17, 0, 1);
      h.target.set(
        (0.5 - c.x) * 2 * WORK.x,
        WORK.yTop - c.y * WORK.yRange,
        THREE.MathUtils.lerp(WORK.zFar, WORK.zNear, depth),
      );
      h.curl = curl;
      h.landmarks = lm;
      h.lastSeen = this.time;
      this.setGesture(h, s, gesture, false);
    });
    for (const s of ['L', 'R']) {
      const h = this.hands[s];
      h.active = this.time - h.lastSeen < 0.35;
      if (!h.active) { h.landmarks = null; this.setGesture(h, s, 'none', true); }
    }
  }

  /** Geste confirmé sur plusieurs images (évite le scintillement). */
  setGesture(h, side, g, immediate) {
    if (g === h.gesture) h.streak++;
    else { h.gesture = g; h.streak = 1; }
    if ((immediate || h.streak >= 3) && h.stableGesture !== g) {
      const prev = h.stableGesture;
      h.stableGesture = g;
      if (g === 'pinch' && prev !== 'pinch') this.emit('cycle', side);
    }
  }

  update(dt) {
    this.time += dt;
    if (this.mode === 'camera') this.updateCamera();
    else this.updateMouse();
    for (const s of ['L', 'R']) {
      const h = this.hands[s];
      const v = h.prev.distanceTo(h.target) / Math.max(dt, 1e-3);
      h.speed += (v - h.speed) * (1 - Math.exp(-dt * 10));
      h.prev.copy(h.target);
    }
  }
}
