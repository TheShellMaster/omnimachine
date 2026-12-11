// Nanomachines : elles flottent en orbite autour du corps et des avant-bras, suivent la main
// quand elle bouge, se rassemblent dans la paume ouverte, et se forment en objet à partir
// de la main (les plus proches d'abord : l'objet « pousse » hors du poing).

import * as THREE from 'three';

const MODE = { ORBIT: 0, TRAIL: 1, TASK: 2 };
const TRAIL_LEN = 48;
const GROW_TIME = 0.85;

// gains de l'asservissement (raideur, amortissement relatif) par comportement
const GAIN = {
  orbit: [5, 0.55],
  trail: [28, 0.8],
  stream: [26, 0.85],
  gather: [40, 0.8],
  form: [90, 0.95],
};

function fibonacciSphere(i, n, out) {
  const y = 1 - (2 * (i + 0.5)) / n;
  const r = Math.sqrt(1 - y * y);
  const a = i * 2.399963229728653;
  return out.set(Math.cos(a) * r, y, Math.sin(a) * r);
}

export class Nanos {
  constructor(scene, N, rand = Math.random) {
    this.N = N;
    this.pos = new Float32Array(N * 3);
    this.vel = new Float32Array(N * 3);
    this.tgt = new Float32Array(N * 3);
    this.prevTgt = new Float32Array(N * 3);
    this.mode = new Uint8Array(N);
    this.owner = new Int8Array(N).fill(-1); // index de tâche, -1 = libre
    this.slot = new Int32Array(N);
    this.delay = new Float32Array(N);
    this.trailLag = new Uint8Array(N);
    this.size = new Float32Array(N).fill(0.007);
    this.heat = new Float32Array(N);
    // orbite : bande (0 corps, 1 avant-bras gauche, 2 droit), rayon, hauteur, phase, vitesse, inclinaison
    this.band = new Uint8Array(N);
    this.orb = new Float32Array(N * 6);
    this.rot = new Float32Array(N * 9);
    const q = new THREE.Quaternion(), m = new THREE.Matrix3(), m4 = new THREE.Matrix4();
    for (let i = 0; i < N; i++) {
      const u = rand();
      this.band[i] = u < 0.7 ? 0 : u < 0.85 ? 1 : 2;
      const o = i * 6;
      if (this.band[i] === 0) {
        this.orb[o] = 0.36 + rand() * 0.42;
        this.orb[o + 1] = 0.25 + rand() * 1.7;
      } else {
        this.orb[o] = 0.06 + rand() * 0.07;
        this.orb[o + 1] = rand();
      }
      this.orb[o + 2] = rand() * Math.PI * 2;
      this.orb[o + 3] = (0.25 + rand() * 0.6) * (rand() < 0.5 ? -1 : 1) * (this.band[i] ? 3 : 1);
      this.orb[o + 4] = (rand() - 0.5) * 0.5;
      this.orb[o + 5] = 0.5 + rand() * 2;
      q.set(rand() - 0.5, rand() - 0.5, rand() - 0.5, rand() - 0.5).normalize();
      m.setFromMatrix4(m4.makeRotationFromQuaternion(q));
      this.rot.set(m.elements, i * 9);
      this.pos[i * 3] = (rand() - 0.5) * 2;
      this.pos[i * 3 + 1] = rand() * 2;
      this.pos[i * 3 + 2] = (rand() - 0.5) * 2;
    }
    this.tasks = [null, null, null]; // L, R, deux mains
    this.trail = {
      L: { on: false, quiet: 0, hist: new Float32Array(TRAIL_LEN * 3), head: 0, count: 0 },
      R: { on: false, quiet: 0, hist: new Float32Array(TRAIL_LEN * 3), head: 0, count: 0 },
    };
    this.armFrames = [0, 1].map(() => ({ a: null, b: null, n1: new THREE.Vector3(), n2: new THREE.Vector3() }));
    this.rand = rand;
    this.buildMeshes(scene);
  }

  buildMeshes(scene) {
    const N = this.N;
    this.shell = new THREE.InstancedMesh(new THREE.OctahedronGeometry(1, 0),
      new THREE.MeshStandardMaterial({ color: 0x8c98aa, metalness: 0.9, roughness: 0.3 }), N);
    this.core = new THREE.InstancedMesh(new THREE.OctahedronGeometry(0.5, 0),
      new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false }), N);
    this.core.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(N * 3), 3);
    for (const m of [this.shell, this.core]) {
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      m.frustumCulled = false;
      scene.add(m);
    }
  }

  static key(side) { return side === 'L' ? 0 : side === 'R' ? 1 : 2; }

  /**
   * Attribue (ou libère avec null) une tâche à une main.
   * spec = { kind: 'gather'|'form', shape, grip, matrix (Matrix4 mise à jour par l'appelant),
   *          palm (Vector3 mise à jour par l'appelant), size }
   */
  setTask(side, spec) {
    const k = Nanos.key(side);
    if (this.tasks[k] === spec) return;
    this.release(k);
    if (!spec) return;
    // les nanomachines en traînée rejoignent la formation
    for (const s of side === 'dual' ? ['L', 'R'] : [side]) if (this.trail[s].on) this.stopTrail(s);
    // partage équitable entre les tâches actives
    const active = this.tasks.filter(Boolean).length + 1;
    const quota = Math.floor(this.N / active);
    for (let j = 0; j < 3; j++) if (this.tasks[j]) this.trim(j, quota);
    const free = [];
    for (let i = 0; i < this.N; i++) if (this.owner[i] < 0) free.push(i);
    const P = spec.palm, p = this.pos;
    const d2 = (i) => (p[i * 3] - P.x) ** 2 + (p[i * 3 + 1] - P.y) ** 2 + (p[i * 3 + 2] - P.z) ** 2;
    free.sort((a, b) => d2(a) - d2(b));
    const members = free.slice(0, Math.min(quota, spec.shape ? spec.shape.N : quota));
    const m = members.length;
    // les cases les plus proches de la prise reçoivent les modules les plus proches de la main
    let slots = null;
    if (spec.kind === 'form') {
      const b = spec.shape.base, g = spec.grip;
      slots = Array.from({ length: m }, (_, s) => s);
      const ds = (s) => (b[s * 3] - g.x) ** 2 + (b[s * 3 + 1] - g.y) ** 2 + (b[s * 3 + 2] - g.z) ** 2;
      slots.sort((a, c) => ds(a) - ds(c));
    }
    members.forEach((i, rank) => {
      this.owner[i] = k;
      this.mode[i] = MODE.TASK;
      this.slot[i] = slots ? slots[rank] : rank;
      this.delay[i] = (rank / Math.max(1, m)) * (spec.kind === 'form' ? GROW_TIME : 0.45);
    });
    spec.members = members;
    spec.t = 0;
    this.tasks[k] = spec;
  }

  release(k) {
    const t = this.tasks[k];
    if (!t) return;
    for (const i of t.members) {
      this.owner[i] = -1;
      this.mode[i] = MODE.ORBIT;
      // petite impulsion de dispersion
      this.vel[i * 3] += (this.rand() - 0.5) * 1.2;
      this.vel[i * 3 + 1] += this.rand() * 0.8;
      this.vel[i * 3 + 2] += (this.rand() - 0.5) * 1.2;
    }
    this.tasks[k] = null;
  }

  /** Réduit une tâche à `quota` membres (on rend les derniers arrivés). */
  trim(k, quota) {
    const t = this.tasks[k];
    if (!t || t.members.length <= quota) return;
    for (const i of t.members.slice(quota)) { this.owner[i] = -1; this.mode[i] = MODE.ORBIT; }
    t.members = t.members.slice(0, quota);
  }

  /**
   * @param {{ hips: THREE.Vector3, forearms: {L:[V3,V3], R:[V3,V3]},
   *           hands: {L:{active, pos, speed}, R:{active, pos, speed}} }} env
   */
  update(dt, time, env) {
    this.updateTrails(dt, env);
    this.computeTargets(time, env);
    this.integrate(dt);
    this.writeInstances();
  }

  updateTrails(dt, env) {
    for (const side of ['L', 'R']) {
      const tr = this.trail[side], h = env.hands[side];
      const busy = this.tasks[Nanos.key(side)];
      // un geste rapide de la main entraîne une partie des nanomachines dans son sillage
      if (h.active && !busy && h.speed > 0.9) {
        tr.quiet = 0;
        if (!tr.on) this.startTrail(side, h.pos);
      } else if (tr.on) {
        tr.quiet += dt;
        if (tr.quiet > 1.1 || busy) this.stopTrail(side);
      }
      if (tr.on) {
        tr.head = (tr.head + 1) % TRAIL_LEN;
        tr.hist[tr.head * 3] = h.pos.x; tr.hist[tr.head * 3 + 1] = h.pos.y; tr.hist[tr.head * 3 + 2] = h.pos.z;
        tr.count = Math.min(TRAIL_LEN, tr.count + 1);
      }
    }
  }

  startTrail(side, pos) {
    const tr = this.trail[side];
    tr.on = true;
    tr.count = 1;
    for (let k = 0; k < TRAIL_LEN; k++) tr.hist.set([pos.x, pos.y, pos.z], k * 3);
    const free = [];
    for (let i = 0; i < this.N; i++) if (this.owner[i] < 0 && this.mode[i] === MODE.ORBIT) free.push(i);
    const p = this.pos;
    const d2 = (i) => (p[i * 3] - pos.x) ** 2 + (p[i * 3 + 1] - pos.y) ** 2 + (p[i * 3 + 2] - pos.z) ** 2;
    free.sort((a, b) => d2(a) - d2(b));
    const take = free.slice(0, Math.floor(this.N * 0.3));
    take.forEach((i, r) => {
      this.mode[i] = MODE.TRAIL;
      this.owner[i] = side === 'L' ? 3 : 4;
      this.trailLag[i] = 2 + Math.floor((r / take.length) * (TRAIL_LEN - 4));
    });
  }

  stopTrail(side) {
    this.trail[side].on = false;
    const tag = side === 'L' ? 3 : 4;
    for (let i = 0; i < this.N; i++) if (this.owner[i] === tag) { this.owner[i] = -1; this.mode[i] = MODE.ORBIT; }
  }

  computeTargets(time, env) {
    const { N, tgt, orb } = this;
    this.prevTgt.set(tgt);
    const hx = env.hips.x, hz = env.hips.z;
    const fa = env.forearms;
    // repères des avant-bras pour les anneaux d'orbite
    const armFrames = this.armFrames;
    ['L', 'R'].forEach((s, k) => {
      const f = armFrames[k];
      [f.a, f.b] = fa[s];
      _ax.subVectors(f.b, f.a).normalize();
      f.n1.crossVectors(_ax, Math.abs(_ax.y) > 0.9 ? _X : _Y).normalize();
      f.n2.crossVectors(_ax, f.n1);
    });
    for (let i = 0; i < N; i++) {
      const o = i * 3, q = i * 6;
      const mode = this.mode[i];
      if (mode === MODE.ORBIT) {
        const ang = orb[q + 2] + orb[q + 3] * time;
        const wob = Math.sin(time * orb[q + 5] + orb[q + 2]);
        if (this.band[i] === 0) {
          const r = orb[q] + wob * 0.03;
          tgt[o] = hx + Math.cos(ang) * r;
          tgt[o + 1] = orb[q + 1] + Math.sin(ang) * r * orb[q + 4] + wob * 0.04;
          tgt[o + 2] = hz + Math.sin(ang) * r;
        } else {
          const f = armFrames[this.band[i] - 1];
          const u = orb[q + 1], r = orb[q] + wob * 0.01;
          const c = Math.cos(ang) * r, s = Math.sin(ang) * r;
          tgt[o] = f.a.x + (f.b.x - f.a.x) * u + f.n1.x * c + f.n2.x * s;
          tgt[o + 1] = f.a.y + (f.b.y - f.a.y) * u + f.n1.y * c + f.n2.y * s;
          tgt[o + 2] = f.a.z + (f.b.z - f.a.z) * u + f.n1.z * c + f.n2.z * s;
        }
      } else if (mode === MODE.TRAIL) {
        const tr = this.trail[this.owner[i] === 3 ? 'L' : 'R'];
        const lag = Math.min(this.trailLag[i], tr.count - 1);
        const k = ((tr.head - lag) % TRAIL_LEN + TRAIL_LEN) % TRAIL_LEN;
        const spread = 0.015 + lag * 0.0025;
        tgt[o] = tr.hist[k * 3] + Math.sin(i * 12.9898 + time * 3) * spread;
        tgt[o + 1] = tr.hist[k * 3 + 1] + Math.sin(i * 78.233 + time * 2.6) * spread;
        tgt[o + 2] = tr.hist[k * 3 + 2] + Math.sin(i * 37.719 + time * 3.3) * spread;
      }
    }
    for (const t of this.tasks) if (t) this.taskTargets(t, time);
  }

  taskTargets(task, time) {
    const { tgt } = this;
    const P = task.palm;
    const e = task.matrix.elements;
    const m = task.members.length;
    const ballR = 0.035 + Math.cbrt(m) * 0.0055;
    const spin = time * 2.2;
    const cs = Math.cos(spin), sn = Math.sin(spin);
    const b = task.shape?.p;
    for (const i of task.members) {
      const o = i * 3;
      const elapsed = task.t - this.delay[i];
      if (task.kind === 'gather') {
        fibonacciSphere(this.slot[i], m, _v);
        const r = ballR * (0.8 + 0.2 * Math.sin(time * 4 + this.slot[i]));
        tgt[o] = P.x + (_v.x * cs - _v.z * sn) * r;
        tgt[o + 1] = P.y + 0.06 + _v.y * r;
        tgt[o + 2] = P.z + (_v.x * sn + _v.z * cs) * r;
      } else if (elapsed < 0) {
        // en route : convergence vers la paume avant de prendre place
        tgt[o] = P.x; tgt[o + 1] = P.y; tgt[o + 2] = P.z;
      } else {
        const s = this.slot[i] * 3;
        const x = b[s], y = b[s + 1], z = b[s + 2];
        tgt[o] = e[0] * x + e[4] * y + e[8] * z + e[12];
        tgt[o + 1] = e[1] * x + e[5] * y + e[9] * z + e[13];
        tgt[o + 2] = e[2] * x + e[6] * y + e[10] * z + e[14];
        if (elapsed < 0.05) this.heat[i] = 1;
      }
    }
  }

  integrate(dt) {
    const { N, pos, vel, tgt, prevTgt } = this;
    const steps = dt > 1 / 45 ? 2 : 1;
    const h = dt / steps;
    for (let i = 0; i < N; i++) {
      const mode = this.mode[i];
      const task = mode === MODE.TASK ? this.tasks[this.owner[i]] : null;
      let g;
      if (mode === MODE.ORBIT) g = GAIN.orbit;
      else if (mode === MODE.TRAIL) g = GAIN.trail;
      else if (task.kind === 'gather') g = GAIN.gather;
      else g = task.t < this.delay[i] ? GAIN.stream : GAIN.form;
      const k = g[0], c = 2 * g[1] * Math.sqrt(k);
      const o = i * 3;
      // anticipation : vitesse de la consigne (suivi serré d'un objet tenu en mouvement)
      const ff = mode === MODE.TASK ? 1 : 0;
      let tvx = ((tgt[o] - prevTgt[o]) / dt) * ff, tvy = ((tgt[o + 1] - prevTgt[o + 1]) / dt) * ff, tvz = ((tgt[o + 2] - prevTgt[o + 2]) / dt) * ff;
      // un saut de consigne (changement de tâche) n'est pas une vitesse : on l'ignore
      if (tvx * tvx + tvy * tvy + tvz * tvz > 16) tvx = tvy = tvz = 0;
      for (let s = 0; s < steps; s++) {
        vel[o] += (k * (tgt[o] - pos[o]) + c * (tvx - vel[o])) * h;
        vel[o + 1] += (k * (tgt[o + 1] - pos[o + 1]) + c * (tvy - vel[o + 1])) * h;
        vel[o + 2] += (k * (tgt[o + 2] - pos[o + 2]) + c * (tvz - vel[o + 2])) * h;
        const sp = Math.hypot(vel[o], vel[o + 1], vel[o + 2]);
        if (sp > 7) { const f = 7 / sp; vel[o] *= f; vel[o + 1] *= f; vel[o + 2] *= f; }
        pos[o] += vel[o] * h; pos[o + 1] += vel[o + 1] * h; pos[o + 2] += vel[o + 2] * h;
      }
      // taille : plus dense (donc plus gros) une fois en place dans un objet
      const want = task && task.kind === 'form' && task.t >= this.delay[i] ? task.size : 0.0065;
      this.size[i] += (want - this.size[i]) * Math.min(1, dt * 6);
      if (this.heat[i] > 0) this.heat[i] = Math.max(0, this.heat[i] - dt * 2.5);
    }
    for (const t of this.tasks) if (t) t.t += dt;
  }

  writeInstances() {
    const { N, pos, rot, size } = this;
    const A = this.shell.instanceMatrix.array, B = this.core.instanceMatrix.array, C = this.core.instanceColor.array;
    for (let i = 0; i < N; i++) {
      const o = i * 16, r = i * 9, s = size[i], p = i * 3;
      A[o] = rot[r] * s; A[o + 1] = rot[r + 1] * s; A[o + 2] = rot[r + 2] * s; A[o + 3] = 0;
      A[o + 4] = rot[r + 3] * s; A[o + 5] = rot[r + 4] * s; A[o + 6] = rot[r + 5] * s; A[o + 7] = 0;
      A[o + 8] = rot[r + 6] * s; A[o + 9] = rot[r + 7] * s; A[o + 10] = rot[r + 8] * s; A[o + 11] = 0;
      A[o + 12] = pos[p]; A[o + 13] = pos[p + 1]; A[o + 14] = pos[p + 2]; A[o + 15] = 1;
      const mode = this.mode[i];
      const task = mode === MODE.TASK ? this.tasks[this.owner[i]] : null;
      let cr, cg, cb;
      if (mode === MODE.ORBIT) { cr = 0.15; cg = 0.6; cb = 0.85; }
      else if (mode === MODE.TRAIL) { cr = 0.4; cg = 1.3; cb = 1.6; }
      else if (task.kind === 'gather') { cr = 0.6; cg = 1.4; cb = 2.0; }
      else if (task.t < this.delay[i]) { cr = 1.6; cg = 1.8; cb = 2.0; }
      else { cr = 0.3; cg = 1.35; cb = 1.7; }
      const hh = this.heat[i] * 2.2;
      C[p] = cr + hh; C[p + 1] = cg + hh; C[p + 2] = cb + hh;
    }
    B.set(A);
    this.shell.instanceMatrix.needsUpdate = true;
    this.core.instanceMatrix.needsUpdate = true;
    this.core.instanceColor.needsUpdate = true;
  }

  stats() {
    let orbit = 0, trail = 0, task = 0;
    for (let i = 0; i < this.N; i++) {
      if (this.mode[i] === MODE.ORBIT) orbit++;
      else if (this.mode[i] === MODE.TRAIL) trail++;
      else task++;
    }
    return { orbit, trail, task };
  }
}

const _ax = new THREE.Vector3(), _v = new THREE.Vector3();
const _X = new THREE.Vector3(1, 0, 0), _Y = new THREE.Vector3(0, 1, 0);
