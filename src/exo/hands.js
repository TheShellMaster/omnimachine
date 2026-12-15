// Contrôle par les mains et détecteurs :
// - Suivi webcam MediaPipe Hand Landmarker avec filtre One-Euro anti-tremblement
// - Extraction de la position 3D, de l'orientation complète de la paume (quaternion),
//   de la flexion des 5 doigts, des gestes (open, fist, pinch, point) et du rayon de visée
// - Repli souris + clavier complet sans bloquer la caméra (clic droit = orbite caméra)

import * as THREE from 'three';

const MP_VERSION = '1.3.0';
const WASM_URL = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MP_VERSION}/wasm`;
const MODEL_URL = 'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';
const DETECT_INTERVAL = 1 / 30;

const TIPS = [4, 8, 12, 16, 20];
const MCPS = [2, 5, 9, 13, 17];

/** Espace de travail devant l'opérateur (mètres monde). */
const WORK = { x: 0.95, yTop: 1.85, yRange: 1.15, zNear: 0.68, zFar: 0.16 };

/** Filtre passe-bas adaptatif One-Euro (fluide au repos, réactif en mouvement rapide). */
class OneEuro {
  constructor(minCutoff = 1.6, beta = 0.08, dCutoff = 1.0) {
    this.minCutoff = minCutoff;
    this.beta = beta;
    this.dCutoff = dCutoff;
    this.x = null;
    this.dx = 0;
  }
  _alpha(dt, cutoff) {
    const tau = 1 / (2 * Math.PI * cutoff);
    return 1 / (1 + tau / Math.max(dt, 1e-4));
  }
  filter(val, dt) {
    if (this.x === null) { this.x = val; this.dx = 0; return val; }
    const edx = (val - this.x) / Math.max(dt, 1e-4);
    this.dx += (edx - this.dx) * this._alpha(dt, this.dCutoff);
    const cutoff = this.minCutoff + this.beta * Math.abs(this.dx);
    this.x += (val - this.x) * this._alpha(dt, cutoff);
    return this.x;
  }
  reset() { this.x = null; this.dx = 0; }
}

function makeVecFilter() {
  return [new OneEuro(1.8, 0.12), new OneEuro(1.8, 0.12), new OneEuro(1.2, 0.06)];
}

function emptyHand() {
  return {
    active: false,
    target: new THREE.Vector3(),
    prev: new THREE.Vector3(),
    vel: new THREE.Vector3(),
    speed: 0,
    palmQuat: new THREE.Quaternion(),
    hasQuat: false,
    aimOrigin: new THREE.Vector3(),
    aimDir: new THREE.Vector3(0, 0, 1),
    curl: [0.14, 0.14, 0.14, 0.14, 0.14],
    gesture: 'none',
    stableGesture: 'none',
    streak: 0,
    lastSeen: -1,
    landmarks: null,
    worldLandmarks: null,
    pinchStrength: 0,
    filter: makeVecFilter(),
  };
}

const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

const _vx = new THREE.Vector3();
const _vy = new THREE.Vector3();
const _vz = new THREE.Vector3();
const _m4 = new THREE.Matrix4();
const _qTmp = new THREE.Quaternion();

/** Calcule la flexion des 5 doigts, le geste et le repère 3D de la paume. */
function analyse(lm, wlm, side) {
  const palm = dist(lm[0], lm[9]) || 1e-3;
  const curl = TIPS.map((tip, i) => {
    const ratio = dist(lm[tip], lm[0]) / Math.max(1e-3, dist(lm[MCPS[i]], lm[0]));
    return i === 0
      ? THREE.MathUtils.clamp((1.55 - dist(lm[4], lm[17]) / palm) / 0.8, 0, 1)
      : THREE.MathUtils.clamp((1.92 - ratio) / 0.95, 0, 1);
  });

  const extended = curl.slice(1).map((c) => c < 0.42);
  const nExt = extended.filter(Boolean).length;
  const pinchDist = dist(lm[4], lm[8]) / palm;
  const pinchStrength = THREE.MathUtils.clamp((0.48 - pinchDist) / 0.25, 0, 1);

  let gesture = 'none';
  if (pinchDist < 0.34 && nExt >= 1) gesture = 'pinch';
  else if (nExt === 0) gesture = 'fist';
  else if (nExt >= 4) gesture = 'open';
  else if (extended[0] && nExt <= 2 && curl[2] > 0.55) gesture = 'point';

  // Orientation 3D de la paume depuis worldLandmarks (ou landmarks)
  const src = wlm || lm;
  const w = src[0], idx = src[5], mid = src[9], pnk = src[17];
  // Conversion coord. image MediaPipe (x droite, y bas, -z vers caméra) → repère monde personnage (+Z vers caméra, +Y haut)
  const toWorld = (p, out) => out.set(-p.x, -p.y, -p.z);
  toWorld(w, _vx);
  toWorld(mid, _vy).sub(_vx).normalize(); // Y : poignet → doigts
  toWorld(idx, _vx);
  toWorld(pnk, _vz);
  // Latéral : index → auriculaire (signe adapté à main L/R)
  if (side === 'L') _vx.sub(_vz).normalize();
  else _vx.subVectors(_vz, _vx).normalize();
  _vz.crossVectors(_vx, _vy).normalize(); // Z : normale paume
  _vx.crossVectors(_vy, _vz).normalize();
  _m4.makeBasis(_vx, _vy, _vz);
  _qTmp.setFromRotationMatrix(_m4);

  return { curl, gesture, palm, pinchStrength, palmQuat: _qTmp.clone() };
}

export class HandInput {
  constructor(canvas, camera) {
    this.hands = { L: emptyHand(), R: emptyHand() };
    this.mode = 'mouse';
    this.time = 0;
    this.camera = camera;
    this.listeners = [];
    this.twoHand = { active: false, span: 0, prevSpan: 0, deltaSpan: 0, center: new THREE.Vector3(), twist: 0 };
    this.setupMouse(canvas);
  }

  on(fn) { this.listeners.push(fn); }
  emit(type, side, data) { for (const f of this.listeners) f(type, side, data); }

  // ------------------------------------------------------------------ souris & clavier 3D
  setupMouse(canvas) {
    const ray = new THREE.Raycaster();
    const ndc = new THREE.Vector2();
    const hit = new THREE.Vector3();
    this.mouse = {
      activeSide: 'R', // 'L' | 'R' | 'dual' | 'auto'
      gestureMode: 'auto', // 'auto' | 'open' | 'fist' | 'pinch' | 'point'
      depth: 0.48,
      buttons: 0,
      inside: false,
      point: new THREE.Vector3(0.28, 1.25, 0.48),
      ndc: new THREE.Vector2(0, 0),
    };

    const plane = new THREE.Plane(new THREE.Vector3(0, 0, 1), -this.mouse.depth);

    canvas.addEventListener('pointermove', (e) => {
      const r = canvas.getBoundingClientRect();
      ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
      this.mouse.ndc.copy(ndc);
      plane.constant = -this.mouse.depth;
      ray.setFromCamera(ndc, this.camera);
      if (ray.ray.intersectPlane(plane, hit)) {
        this.mouse.point.copy(hit);
        this.mouse.inside = true;
      }
    });
    canvas.addEventListener('pointerleave', () => { this.mouse.inside = false; });
    canvas.addEventListener('pointerdown', (e) => {
      if (e.button === 0) this.mouse.buttons |= 1;
    });
    window.addEventListener('pointerup', (e) => {
      if (e.button === 0) this.mouse.buttons &= ~1;
    });
    canvas.addEventListener('wheel', (e) => {
      if (!e.shiftKey) return; // molette seule = zoom OrbitControls ; Maj+molette = profondeur Z main virtuelle
      e.preventDefault();
      this.mouse.depth = THREE.MathUtils.clamp(this.mouse.depth - e.deltaY * 0.0008, 0.18, 0.85);
    }, { passive: false });
  }

  updateMouse() {
    const m = this.mouse;
    for (const s of ['L', 'R']) this.hands[s].active = false;
    if (!m.inside && !(m.buttons & 1)) return;

    const sideMode = m.activeSide;
    const sides = sideMode === 'dual' ? ['L', 'R']
      : sideMode === 'auto' ? [m.point.x >= 0 ? 'L' : 'R']
      : [sideMode];

    let gesture = m.gestureMode;
    if (gesture === 'auto') {
      gesture = (m.buttons & 1) ? 'pinch' : 'open';
    }

    const curl = gesture === 'fist' ? [0.88, 1, 1, 1, 1]
      : gesture === 'open' ? [0.02, 0.02, 0.02, 0.02, 0.02]
      : gesture === 'pinch' ? [0.65, 0.68, 0.1, 0.12, 0.15]
      : gesture === 'point' ? [0.6, 0.02, 0.9, 0.92, 0.95]
      : [0.22, 0.2, 0.25, 0.28, 0.3];

    const ray = new THREE.Raycaster();
    ray.setFromCamera(m.ndc, this.camera);

    for (const s of sides) {
      const h = this.hands[s];
      h.active = true;
      const x = sideMode === 'dual'
        ? Math.max(0.14, Math.abs(m.point.x)) * (s === 'L' ? 1 : -1)
        : m.point.x;
      h.target.set(
        THREE.MathUtils.clamp(x, -0.9, 0.9),
        THREE.MathUtils.clamp(m.point.y, 0.55, 1.95),
        m.depth,
      );
      h.curl = curl;
      h.pinchStrength = gesture === 'pinch' ? 1 : 0;
      h.aimOrigin.copy(ray.ray.origin);
      h.aimDir.copy(ray.ray.direction).normalize();
      h.hasQuat = false;
      this.setGesture(h, s, gesture, true);
    }
  }

  // ------------------------------------------------------------------ webcam (MediaPipe)
  async enableCamera(video) {
    const { FilesetResolver, HandLandmarker } = await import('@mediapipe/tasks-vision');
    const fileset = await FilesetResolver.forVisionTasks(WASM_URL);
    const make = (delegate) => HandLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: MODEL_URL, delegate },
      runningMode: 'VIDEO',
      numHands: 2,
      minHandDetectionConfidence: 0.62,
      minTrackingConfidence: 0.55,
    });
    try { this.landmarker = await make('GPU'); }
    catch { this.landmarker = await make('CPU'); }

    const stream = await navigator.mediaDevices.getUserMedia({
      video: { width: 640, height: 480, facingMode: 'user' },
      audio: false,
    });
    video.srcObject = stream;
    await video.play();
    this.video = video;
    this.mode = 'camera';
    this.lastDetect = 0;
    for (const s of ['L', 'R']) for (const f of this.hands[s].filter) f.reset();
  }

  disableCamera() {
    this.video?.srcObject?.getTracks().forEach((t) => t.stop());
    this.video = null;
    this.mode = 'mouse';
  }

  updateCamera(dt) {
    const v = this.video;
    if (!v || v.readyState < 2) return;
    if (this.time - this.lastDetect < DETECT_INTERVAL) return;
    const stepDt = Math.max(dt, this.time - this.lastDetect);
    this.lastDetect = this.time;

    const res = this.landmarker.detectForVideo(v, performance.now());
    const seen = { L: false, R: false };

    res.landmarks.forEach((lm, i) => {
      const label = res.handedness?.[i]?.[0]?.categoryName ?? res.handednesses?.[i]?.[0]?.categoryName;
      const s = label === 'Left' ? 'L' : 'R';
      if (seen[s]) return;
      seen[s] = true;

      const h = this.hands[s];
      const wlm = res.worldLandmarks?.[i] ?? null;
      const { curl, gesture, palm, pinchStrength, palmQuat } = analyse(lm, wlm, s);
      const c = lm[9];
      const depth = THREE.MathUtils.clamp((palm - 0.065) / 0.16, 0, 1);

      const rawX = (0.5 - c.x) * 2 * WORK.x;
      const rawY = WORK.yTop - c.y * WORK.yRange;
      const rawZ = THREE.MathUtils.lerp(WORK.zFar, WORK.zNear, depth);

      h.target.set(
        h.filter[0].filter(rawX, stepDt),
        h.filter[1].filter(rawY, stepDt),
        h.filter[2].filter(rawZ, stepDt),
      );
      if (!h.hasQuat) { h.palmQuat.copy(palmQuat); h.hasQuat = true; }
      else h.palmQuat.slerp(palmQuat, 0.35);

      // Rayon de visée depuis la base de l'index vers le bout de l'index
      h.aimOrigin.copy(h.target);
      h.aimDir.set(
        -(lm[8].x - lm[5].x),
        -(lm[8].y - lm[5].y),
        -(lm[8].z - lm[5].z) - 0.18,
      ).normalize();

      h.curl = curl;
      h.pinchStrength = pinchStrength;
      h.landmarks = lm;
      h.worldLandmarks = wlm;
      h.lastSeen = this.time;
      this.setGesture(h, s, gesture, false);
    });

    for (const s of ['L', 'R']) {
      const h = this.hands[s];
      h.active = this.time - h.lastSeen < 0.35;
      if (!h.active) {
        h.landmarks = null;
        h.hasQuat = false;
        for (const f of h.filter) f.reset();
        this.setGesture(h, s, 'none', true);
      }
    }
  }

  setGesture(h, side, g, immediate) {
    if (g === h.gesture) h.streak++;
    else { h.gesture = g; h.streak = 1; }
    if ((immediate || h.streak >= 3) && h.stableGesture !== g) {
      const prev = h.stableGesture;
      h.stableGesture = g;
      this.emit('gesture', side, { from: prev, to: g });
    }
  }

  update(dt) {
    this.time += dt;
    if (this.mode === 'camera') this.updateCamera(dt);
    else this.updateMouse();

    for (const s of ['L', 'R']) {
      const h = this.hands[s];
      const invDt = 1 / Math.max(dt, 1e-3);
      h.vel.subVectors(h.target, h.prev).multiplyScalar(invDt);
      const sp = h.vel.length();
      h.speed += (sp - h.speed) * (1 - Math.exp(-dt * 12));
      h.prev.copy(h.target);
    }

    // Télémétrie deux mains (écartement, centre, torsion)
    const L = this.hands.L, R = this.hands.R;
    if (L.active && R.active) {
      const span = L.target.distanceTo(R.target);
      if (!this.twoHand.active) this.twoHand.prevSpan = span;
      this.twoHand.active = true;
      this.twoHand.deltaSpan = (span - this.twoHand.prevSpan) / Math.max(dt, 1e-3);
      this.twoHand.prevSpan = span;
      this.twoHand.span = span;
      this.twoHand.center.lerpVectors(L.target, R.target, 0.5);
      this.twoHand.twist = Math.atan2(L.target.y - R.target.y, L.target.x - R.target.x);
    } else {
      this.twoHand.active = false;
      this.twoHand.deltaSpan = 0;
    }
  }
}
