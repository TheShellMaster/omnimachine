// Moteur de l'essaim : modules, sous-machines, chorégraphies, physique et contrôle distribué.

import * as THREE from 'three';
import { rng, clamp, lerp, easeInOut, easeOut, greedyMatch } from '../core/util.js';
import { podTemplate } from '../core/shapes.js';

const Z = new THREE.Vector3(0, 0, 1);
const UP = new THREE.Vector3(0, 1, 0);
const _qs = new THREE.Quaternion(), _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _v = new THREE.Vector3(), _v2 = new THREE.Vector3();

// États (couleur du noyau)
export const ST = { DOCKED: 0, TRANSIT: 1, POD: 2, FLOW: 3, TELEPORT: 4, DAMAGED: 5, DEBRIS: 6, REWIND: 7, SPAWN: 8 };

/** Rotation d'un vecteur (x,y,z) par un quaternion, écrite dans out[o..o+2]. */
function qrot(q, x, y, z, out, o) {
  const qx = q.x, qy = q.y, qz = q.z, qw = q.w;
  const tx = 2 * (qy * z - qz * y), ty = 2 * (qz * x - qx * z), tz = 2 * (qx * y - qy * x);
  out[o] = x + qw * tx + (qy * tz - qz * ty);
  out[o + 1] = y + qw * ty + (qz * tx - qx * tz);
  out[o + 2] = z + qw * tz + (qx * ty - qy * tx);
}

const _m4 = new THREE.Matrix4(), _o = new THREE.Vector3();
/** Orientation « regarde vers dir » avec roulis stable (verticale de référence). */
function lookQuat(dir, out) {
  _v2.copy(dir);
  if (Math.abs(_v2.y) > 0.98 * _v2.length()) _v2.x += 0.05;
  _m4.lookAt(_o, _v2, UP);
  // lookAt aligne -Z sur la direction : on veut +Z vers l'avant
  out.setFromRotationMatrix(_m4);
  return out.multiply(_qFlip);
}
const _qFlip = new THREE.Quaternion().setFromAxisAngle(UP, Math.PI);
const easeSine = (t) => 0.5 - 0.5 * Math.cos(Math.PI * clamp(t, 0, 1));

function bezier(p0, p1, p2, p3, t, out) {
  const u = 1 - t;
  const a = u * u * u, b = 3 * u * u * t, c = 3 * u * t * t, d = t * t * t;
  out.set(
    a * p0.x + b * p1.x + c * p2.x + d * p3.x,
    a * p0.y + b * p1.y + c * p2.y + d * p3.y,
    a * p0.z + b * p1.z + c * p2.z + d * p3.z,
  );
  return out;
}
function bezierTangent(p0, p1, p2, p3, t, out) {
  const u = 1 - t;
  const a = -3 * u * u, b = 3 * u * u - 6 * u * t, c = 6 * u * t - 3 * t * t, d = 3 * t * t;
  out.set(
    a * p0.x + b * p1.x + c * p2.x + d * p3.x,
    a * p0.y + b * p1.y + c * p2.y + d * p3.y,
    a * p0.z + b * p1.z + c * p2.z + d * p3.z,
  );
  return out;
}

export class Swarm {
  constructor(MAXN) {
    this.MAXN = MAXN;
    const f3 = () => new Float32Array(MAXN * 3);
    this.pos = f3(); this.vel = f3();
    this.quat = new Float32Array(MAXN * 4);
    this.angv = f3();
    this.dP = f3(); this.dN = f3(); this.prevDP = f3();
    this.srcLocal = f3();
    this.flowS = f3(); this.flowC = f3();
    this.flowDelay = new Float32Array(MAXN); this.flowDur = new Float32Array(MAXN);
    this.spin = new Float32Array(MAXN);
    this.scale = new Float32Array(MAXN).fill(1);
    this.spawn = new Float32Array(MAXN);
    this.free = new Float32Array(MAXN);
    this.heat = new Float32Array(MAXN);
    this.hop = new Int32Array(MAXN).fill(-1);
    this.slot = new Int32Array(MAXN);
    this.cluster = new Int16Array(MAXN);
    this.podIdx = new Int32Array(MAXN);
    this.state = new Uint8Array(MAXN);
    this.teleport = new Uint8Array(MAXN);
    for (let i = 0; i < MAXN; i++) this.quat[i * 4 + 3] = 1;

    this.N = 0; this.K = 16; this.m = 0;
    this.renderN = 0;
    this.shape = null;
    this.clusters = [];
    this.t = 0; // temps simulé
    this.mode = 'docked';
    this.style = 'armure';
    this.laws = { gravity: true, inertia: true, mass: true, causality: true };
    this.floorY = -11;
    this.rand = rng(1234);
    this.history = [];
    this.historyMax = 420;
    this.rewindIdx = 0;
    this.gradient = { on: false, seed: -1, t0: 0, max: 0 };
    this.listeners = [];
    this.modSize = 0.6;
    this.dying = null;
    this.slotOwner = new Int32Array(MAXN);
  }

  on(fn) { this.listeners.push(fn); }
  emit(kind, msg) { for (const f of this.listeners) f(kind, msg); }

  // ------------------------------------------------------------ mise en place
  init(shape, K) {
    this.shape = shape;
    this.N = shape.N;
    this.renderN = this.N;
    this.K = K;
    this.m = this.N / K;
    this.pod = podTemplate(this.m, shape.spacing);
    shape.update(this.t);
    for (let i = 0; i < this.N; i++) {
      this.slot[i] = i;
      this.pos.set(shape.p.subarray(i * 3, i * 3 + 3), i * 3);
      this.vel.fill(0, i * 3, i * 3 + 3);
      this.free[i] = 0;
      this.scale[i] = 1;
    }
    this.modSize = shape.spacing;
    this.rebuildClustersFromSlots(shape.clusters(K).labels);
    this.mode = 'docked';
    this.computeDesired(0);
    this.prevDP.set(this.dP);
    this.updateSlotOwner();
  }

  /** Reconstruit les sous-machines d'après l'étiquette de grappe de chaque case. */
  rebuildClustersFromSlots(labels) {
    const K = this.K, m = this.m;
    this.clusters = [];
    for (let c = 0; c < K; c++) {
      this.clusters.push({
        id: c, phase: 'docked', t: 0, dur: 1, delay: 0,
        members: new Int32Array(m), podOwner: new Int32Array(m), count: 0,
        C: new THREE.Vector3(), V: new THREE.Vector3(), Q: new THREE.Quaternion(),
        out: new THREE.Vector3(0, 1, 0), tilt: new THREE.Quaternion(),
        P0: new THREE.Vector3(), P1: new THREE.Vector3(), P2: new THREE.Vector3(), P3: new THREE.Vector3(),
        dst: c, intent: 'assemble', orbitR: 12, orbitH: 0, orbitPhase: 0,
        Cdst: new THREE.Vector3(), outDst: new THREE.Vector3(0, 1, 0),
      });
    }
    for (let i = 0; i < this.N; i++) {
      const c = labels[this.slot[i]];
      const cl = this.clusters[c];
      this.cluster[i] = c;
      this.podIdx[i] = cl.count;
      cl.podOwner[cl.count] = i;
      cl.members[cl.count++] = i;
    }
  }

  updateSlotOwner() {
    this.slotOwner.fill(-1);
    for (let i = 0; i < this.N; i++) this.slotOwner[this.slot[i]] = i;
  }

  centroidOf(cl, arr, out) {
    out.set(0, 0, 0);
    const mem = cl.members;
    for (let k = 0; k < mem.length; k++) {
      const i = mem[k];
      out.x += arr[i * 3]; out.y += arr[i * 3 + 1]; out.z += arr[i * 3 + 2];
    }
    return out.multiplyScalar(1 / mem.length);
  }

  /** Centre courant de la grappe cible `d` dans la forme (suit l'animation). */
  dstCentroid(d, out) {
    out.set(0, 0, 0);
    let n = 0;
    const p = this.shape.p;
    const slots = this.dstSlots[d];
    for (let k = 0; k < slots.length; k++) {
      const s = slots[k];
      out.x += p[s * 3]; out.y += p[s * 3 + 1]; out.z += p[s * 3 + 2];
      n++;
    }
    return out.multiplyScalar(1 / Math.max(1, n));
  }

  computeDstSlots() {
    const { labels, centroids } = this.shape.clusters(this.K);
    this.dstSlots = Array.from({ length: this.K }, () => []);
    for (let s = 0; s < this.N; s++) this.dstSlots[labels[s]].push(s);
    this.dstSlots = this.dstSlots.map((a) => Int32Array.from(a));
    this.dstBaseCent = centroids;
  }

  // ------------------------------------------------------------ commandes
  /** Lance la reconfiguration vers une nouvelle forme. */
  setTarget(shape) {
    const fromDebris = this.mode === 'debris' || this.mode === 'rewind';
    if (shape.N !== this.N) return this.resize(shape);
    const sameShape = shape === this.shape;
    this.shape = shape;
    shape.update(this.t);
    this.modSizeTarget = shape.spacing;
    const style = fromDebris ? 'fluide' : this.style;
    if (fromDebris) {
      for (let i = 0; i < this.N; i++) { this.free[i] = 0; }
      this.emit('info', 'Réamorçage : les débris se reconnectent au réseau');
    }
    if (style === 'armure') this.planArmor(sameShape);
    else this.planFlow(style === 'teleportation');
    this.mode = 'transition';
    this.emit('shape', shape.def.name);
  }

  planArmor(sameShape) {
    this.computeDstSlots();
    const K = this.K;
    const cents = this.clusters.map((cl) => this.centroidOf(cl, this.pos, new THREE.Vector3()));
    // Appariement glouton sous-machine → grappe cible
    const pairs = [];
    for (let c = 0; c < K; c++)
      for (let d = 0; d < K; d++) {
        const b = this.dstBaseCent;
        const dx = cents[c].x - b[d * 3], dy = cents[c].y - b[d * 3 + 1], dz = cents[c].z - b[d * 3 + 2];
        pairs.push([dx * dx + dy * dy + dz * dz, c, d]);
      }
    pairs.sort((a, b) => a[0] - b[0]);
    const usedC = new Uint8Array(K), usedD = new Uint8Array(K);
    for (const [, c, d] of pairs) {
      if (usedC[c] || usedD[d]) continue;
      usedC[c] = usedD[d] = 1;
      this.clusters[c].dst = d;
    }
    // Ordre de détachement : du haut vers le bas, comme on retire une armure
    const order = this.clusters.map((cl, c) => [cents[c].y, c]).sort((a, b) => b[0] - a[0]);
    order.forEach(([, c], rank) => {
      const cl = this.clusters[c];
      cl.intent = 'assemble';
      const d = cl.dst;
      const b = this.dstBaseCent;
      cl.outDst.set(b[d * 3], b[d * 3 + 1] * 0.6, b[d * 3 + 2]);
      if (cl.outDst.lengthSq() < 1e-4) cl.outDst.set(0, 1, 0);
      cl.outDst.normalize();
      if (cl.phase === 'docked') {
        cl.C.copy(cents[c]);
        this.captureLocal(cl);
        cl.out.copy(cl.C).setY(cl.C.y * 0.5);
        if (cl.out.lengthSq() < 1e-4) cl.out.set(0, 1, 0);
        cl.out.normalize();
        cl.phase = 'wait';
        cl.t = 0;
        cl.delay = rank * (sameShape ? 0.03 : 0.07);
        cl.Q.identity();
        _v.crossVectors(cl.out, UP);
        if (_v.lengthSq() < 1e-4) _v.set(1, 0, 0);
        cl.tilt.setFromAxisAngle(_v.normalize(), 0.45 + this.rand() * 0.4);
      } else if (cl.phase === 'swarm' || cl.phase === 'fly') {
        this.startFly(cl);
      } else if (cl.phase === 'deploy' || cl.phase === 'dock' || cl.phase === 'flow') {
        cl.C.copy(cents[c]);
        this.captureLocal(cl);
        cl.Q.identity();
        cl.out.copy(cl.C).normalize();
        this.startCompact(cl);
      }
      // 'wait', 'detach', 'compact' : la suite lira cl.dst
    });
    this.emit('info', `Plan de reconfiguration : ${K} sous-machines appariées`);
  }

  captureLocal(cl) {
    for (const i of cl.members) {
      this.srcLocal[i * 3] = this.pos[i * 3] - cl.C.x;
      this.srcLocal[i * 3 + 1] = this.pos[i * 3 + 1] - cl.C.y;
      this.srcLocal[i * 3 + 2] = this.pos[i * 3 + 2] - cl.C.z;
    }
  }

  startCompact(cl) {
    cl.phase = 'compact';
    cl.t = 0;
    // Affecte chaque module à une place du gabarit mini-machine (au plus proche)
    const m = this.m;
    const src = new Float32Array(m * 3), dst = new Float32Array(m * 3);
    // le gabarit orienté comme la grappe en sortie de détachement
    _q.copy(cl.tilt);
    cl.Qc = _q.clone();
    for (let k = 0; k < m; k++) {
      const i = cl.members[k];
      src[k * 3] = this.srcLocal[i * 3]; src[k * 3 + 1] = this.srcLocal[i * 3 + 1]; src[k * 3 + 2] = this.srcLocal[i * 3 + 2];
      qrot(cl.Qc, this.pod.p[k * 3], this.pod.p[k * 3 + 1], this.pod.p[k * 3 + 2], dst, k * 3);
    }
    // ramène la plaque à une taille comparable au gabarit pour un meilleur appariement
    const a = greedyMatch(src, dst, m, this.rand);
    for (let k = 0; k < m; k++) {
      const i = cl.members[k];
      this.podIdx[i] = a[k];
      cl.podOwner[a[k]] = i;
    }
  }

  startFly(cl) {
    const fromSwarm = cl.phase === 'swarm' || cl.phase === 'fly';
    cl.phase = 'fly';
    cl.t = 0;
    this.dstCentroid(cl.dst, cl.Cdst);
    cl.P0.copy(cl.C);
    cl.P3.copy(cl.Cdst).addScaledVector(cl.outDst, 4 + this.modSize * 4);
    const dist = cl.P0.distanceTo(cl.P3);
    _v.copy(cl.P0).normalize();
    if (fromSwarm && cl.V.lengthSq() > 0.5) _v.copy(cl.V).normalize();
    cl.P1.copy(cl.P0).addScaledVector(_v, dist * 0.35 + 2).addScaledVector(UP, dist * 0.18);
    cl.P2.copy(cl.P3).addScaledVector(cl.outDst, dist * 0.35 + 2).addScaledVector(UP, dist * 0.1);
    // Longueur réelle de l'arc, puis durée compatible avec l'accélération maximale :
    // profil sinusoïdal → a_max = (π²/2)·L/T², avec une marge pour la rotation du drone.
    let L = 0;
    const a = new THREE.Vector3().copy(cl.P0), b = new THREE.Vector3();
    for (let k = 1; k <= 24; k++) { bezier(cl.P0, cl.P1, cl.P2, cl.P3, k / 24, b); L += a.distanceTo(b); a.copy(b); }
    const amax = this.laws.inertia ? 90 : Infinity;
    cl.dur = Math.max(0.9 + L / 18, Math.sqrt((4.935 * L) / (0.45 * amax)));
    cl.L = L;
  }

  startDeploy(cl) {
    cl.phase = 'deploy';
    cl.t = 0;
    // Appariement module ↔ case cible au sein de la sous-machine
    const m = this.m;
    const slots = this.dstSlots[cl.dst];
    this.dstCentroid(cl.dst, cl.Cdst);
    const src = new Float32Array(m * 3), dst = new Float32Array(m * 3);
    const p = this.shape.p;
    for (let k = 0; k < m; k++) {
      const i = cl.podOwner[k];
      qrot(cl.Q, this.pod.p[k * 3], this.pod.p[k * 3 + 1], this.pod.p[k * 3 + 2], src, k * 3);
      const s = slots[k];
      dst[k * 3] = p[s * 3] - cl.Cdst.x; dst[k * 3 + 1] = p[s * 3 + 1] - cl.Cdst.y; dst[k * 3 + 2] = p[s * 3 + 2] - cl.Cdst.z;
      void i;
    }
    // mise à l'échelle de la source sur l'étendue de la cible
    let rs = 0, rd = 0;
    for (let k = 0; k < m * 3; k++) { rs += src[k] * src[k]; rd += dst[k] * dst[k]; }
    const sc = Math.sqrt(rd / (rs || 1));
    for (let k = 0; k < m * 3; k++) src[k] *= sc;
    const a = greedyMatch(src, dst, m, this.rand);
    for (let k = 0; k < m; k++) this.slot[cl.podOwner[k]] = slots[a[k]];
    cl.Qd = cl.Q.clone();
  }

  /** Transition module par module (nano-flux) ou par téléportation. */
  planFlow(teleport) {
    const N = this.N;
    const a = greedyMatch(this.pos.subarray(0, N * 3), this.shape.p.subarray(0, N * 3), N, this.rand);
    let miny = 1e9, maxy = -1e9;
    for (let s = 0; s < N; s++) { const y = this.shape.p[s * 3 + 1]; if (y < miny) miny = y; if (y > maxy) maxy = y; }
    for (let i = 0; i < N; i++) {
      this.slot[i] = a[i];
      const s = a[i];
      const sx = this.pos[i * 3], sy = this.pos[i * 3 + 1], sz = this.pos[i * 3 + 2];
      const tx = this.shape.p[s * 3], ty = this.shape.p[s * 3 + 1], tz = this.shape.p[s * 3 + 2];
      this.flowS[i * 3] = sx; this.flowS[i * 3 + 1] = sy; this.flowS[i * 3 + 2] = sz;
      const dist = Math.hypot(tx - sx, ty - sy, tz - sz);
      const mx = (sx + tx) / 2, my = (sy + ty) / 2, mz = (sz + tz) / 2;
      const ml = Math.hypot(mx, my, mz) || 1;
      const j = dist * 0.18;
      this.flowC[i * 3] = mx + (mx / ml) * dist * 0.3 + (this.rand() - 0.5) * j;
      this.flowC[i * 3 + 1] = my + (my / ml) * dist * 0.3 + (this.rand() - 0.5) * j + dist * 0.1;
      this.flowC[i * 3 + 2] = mz + (mz / ml) * dist * 0.3 + (this.rand() - 0.5) * j;
      // construction du bas vers le haut, comme une imprimante 3D
      const h = (ty - miny) / Math.max(1e-6, maxy - miny);
      this.flowDelay[i] = (teleport ? 1.4 : 1.0) * h + this.rand() * 0.25;
      this.flowDur[i] = teleport ? 0.55 : 1.1 + dist * 0.035;
      this.teleport[i] = teleport ? 1 : 0;
      this.free[i] = 0;
    }
    this.rebuildClustersFromSlots(this.shape.clusters(this.K).labels);
    for (const cl of this.clusters) {
      cl.phase = 'flow';
      cl.t = 0;
      cl.dur = 0;
      for (const i of cl.members) cl.dur = Math.max(cl.dur, this.flowDelay[i] + this.flowDur[i]);
    }
    this.emit('info', teleport ? 'Téléportation : transfert non local des modules' : 'Nano-flux : chaque module suit sa propre trajectoire');
  }

  /** Détache toutes les sous-machines en essaim autonome. */
  detach() {
    if (this.mode === 'debris' || this.mode === 'rewind') return;
    const cents = this.clusters.map((cl) => this.centroidOf(cl, this.pos, new THREE.Vector3()));
    const order = this.clusters.map((cl, c) => [cents[c].y, c]).sort((a, b) => b[0] - a[0]);
    order.forEach(([, c], rank) => {
      const cl = this.clusters[c];
      cl.intent = 'swarm';
      cl.orbitR = 12 + (c % 3) * 2.6 + this.rand() * 1.5;
      cl.orbitH = (this.rand() - 0.5) * 10;
      cl.orbitPhase = this.rand() * Math.PI * 2;
      if (cl.phase === 'docked' || cl.phase === 'deploy' || cl.phase === 'dock' || cl.phase === 'flow') {
        cl.C.copy(cents[c]);
        this.captureLocal(cl);
        cl.out.copy(cl.C).setY(cl.C.y * 0.5);
        if (cl.out.lengthSq() < 1e-4) cl.out.set(0, 1, 0);
        cl.out.normalize();
        _v.crossVectors(cl.out, UP);
        if (_v.lengthSq() < 1e-4) _v.set(1, 0, 0);
        cl.tilt.setFromAxisAngle(_v.normalize(), 0.5 + this.rand() * 0.4);
        cl.Q.identity();
        cl.phase = cl.phase === 'docked' ? 'wait' : 'detach';
        cl.C0 = null;
        cl.t = 0;
        cl.delay = rank * 0.09;
      } else if (cl.phase === 'fly') {
        cl.phase = 'swarm';
        cl.V.copy(bezierTangent(cl.P0, cl.P1, cl.P2, cl.P3, easeInOut(cl.t / cl.dur), _v)).multiplyScalar(1 / cl.dur);
      }
    });
    this.mode = 'transition';
    this.emit('info', `Séparation : ${this.K} sous-machines passent en vol autonome`);
  }

  /** Désintégration complète : les modules perdent leurs liaisons. */
  disintegrate() {
    if (this.mode === 'rewind') return;
    this.history = [];
    for (let i = 0; i < this.N; i++) {
      let x = this.pos[i * 3], y = this.pos[i * 3 + 1], z = this.pos[i * 3 + 2];
      const l = Math.hypot(x, y, z) || 1;
      const sp = 5 + this.rand() * 9;
      this.vel[i * 3] = (x / l) * sp + (this.rand() - 0.5) * 4;
      this.vel[i * 3 + 1] = (y / l) * sp * 0.6 + 4 + this.rand() * 6;
      this.vel[i * 3 + 2] = (z / l) * sp + (this.rand() - 0.5) * 4;
      this.angv[i * 3] = (this.rand() - 0.5) * 14;
      this.angv[i * 3 + 1] = (this.rand() - 0.5) * 14;
      this.angv[i * 3 + 2] = (this.rand() - 0.5) * 14;
      this.free[i] = Infinity;
    }
    for (const cl of this.clusters) cl.phase = 'debris';
    this.mode = 'debris';
    this.recordFrame();
    this.emit('warn', 'Désintégration : rupture de toutes les liaisons, enregistrement de la trajectoire');
  }

  /** Rétro-reconstruction : rejoue la désintégration à l'envers. */
  rewind() {
    if (this.mode !== 'debris' || this.history.length < 2) return false;
    this.mode = 'rewind';
    this.rewindIdx = this.history.length - 1;
    this.rewindAcc = 0;
    this.emit('info', `Rétro-reconstruction : inversion de la flèche du temps (${this.history.length} états)`);
    return true;
  }

  recordFrame() {
    if (this.history.length >= this.historyMax) return;
    const n = this.N;
    this.history.push({ p: this.pos.slice(0, n * 3), q: this.quat.slice(0, n * 4) });
  }

  /** Impact : les modules touchés sont arrachés puis réparent la structure. */
  impact(point, dir, radius = 2.6, strength = 16) {
    if (this.mode === 'debris' || this.mode === 'rewind') return 0;
    let hit = 0;
    let seed = -1, best = 1e9;
    const r2 = radius * radius;
    for (let i = 0; i < this.N; i++) {
      const dx = this.pos[i * 3] - point.x, dy = this.pos[i * 3 + 1] - point.y, dz = this.pos[i * 3 + 2] - point.z;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 < best) { best = d2; seed = i; }
      if (d2 > r2) continue;
      const d = Math.sqrt(d2);
      const f = 1 - d / radius;
      const l = d || 1;
      this.vel[i * 3] += (dir.x * 0.6 + (dx / l) * 0.8) * strength * f;
      this.vel[i * 3 + 1] += (dir.y * 0.6 + (dy / l) * 0.8) * strength * f + 2;
      this.vel[i * 3 + 2] += (dir.z * 0.6 + (dz / l) * 0.8) * strength * f;
      this.angv[i * 3] = (this.rand() - 0.5) * 20;
      this.angv[i * 3 + 1] = (this.rand() - 0.5) * 20;
      this.angv[i * 3 + 2] = (this.rand() - 0.5) * 20;
      this.free[i] = 0.35 + f * 0.5 + this.rand() * 0.3;
      this.heat[i] = 1;
      hit++;
    }
    if (seed >= 0) {
      this.computeGradient(seed);
      // Auto-réparation ordonnée par le gradient : la bordure intacte recapture d'abord
      for (let i = 0; i < this.N; i++) {
        if (this.free[i] > 0 && this.hop[i] >= 0) this.free[i] += Math.max(0, 6 - this.hop[i]) * 0.05;
      }
    }
    if (hit) this.emit('warn', `Impact : ${hit} modules arrachés, auto-cicatrisation engagée`);
    return hit;
  }

  /** Gradient par sauts (méthode des essaims Kilobots / Stoy) sur le graphe des liaisons. */
  computeGradient(seedModule) {
    const N = this.N;
    this.updateSlotOwner();
    const bonds = this.shape.bonds;
    const adjStart = new Int32Array(N + 1);
    for (let b = 0; b < bonds.length; b++) adjStart[bonds[b] + 1]++;
    for (let i = 0; i < N; i++) adjStart[i + 1] += adjStart[i];
    const adj = new Int32Array(bonds.length);
    const fill = adjStart.slice(0, N);
    for (let b = 0; b < bonds.length; b += 2) {
      const a = bonds[b], c = bonds[b + 1];
      adj[fill[a]++] = c;
      adj[fill[c]++] = a;
    }
    const hopSlot = new Int32Array(N).fill(-1);
    const s0 = this.slot[seedModule];
    hopSlot[s0] = 0;
    const queue = new Int32Array(N);
    let qh = 0, qt = 0;
    queue[qt++] = s0;
    let maxH = 0;
    while (qh < qt) {
      const s = queue[qh++];
      for (let k = adjStart[s]; k < adjStart[s + 1]; k++) {
        const t = adj[k];
        if (hopSlot[t] < 0) {
          hopSlot[t] = hopSlot[s] + 1;
          if (hopSlot[t] > maxH) maxH = hopSlot[t];
          queue[qt++] = t;
        }
      }
    }
    for (let i = 0; i < N; i++) this.hop[i] = hopSlot[this.slot[i]];
    this.gradient.seed = seedModule;
    this.gradient.t0 = this.t;
    this.gradient.max = maxH;
    this.gradient.reached = qt;
    return maxH;
  }

  /** Changement du nombre de modules : mitose ou résorption. */
  resize(shape) {
    const oldN = this.N, newN = shape.N;
    if (newN > oldN) {
      for (let i = oldN; i < newN; i++) {
        const j = (this.rand() * oldN) | 0;
        for (let k = 0; k < 3; k++) {
          this.pos[i * 3 + k] = this.pos[j * 3 + k] + (this.rand() - 0.5) * 0.05;
          this.vel[i * 3 + k] = 0;
        }
        this.quat.copyWithin(i * 4, j * 4, j * 4 + 4);
        this.spawn[i] = 1;
        this.scale[i] = 0;
        this.free[i] = 0;
      }
      this.emit('info', `Mitose : ${newN - oldN} nouveaux modules répliqués à partir de modules existants`);
    } else {
      this.dying = { from: newN, to: oldN, t: 0 };
      this.emit('info', `Résorption : ${oldN - newN} modules dissous`);
    }
    this.N = newN;
    this.renderN = Math.max(oldN, newN);
    this.m = newN / this.K;
    this.pod = podTemplate(this.m, shape.spacing);
    this.shape = shape;
    shape.update(this.t);
    if (this.mode === 'debris' || this.mode === 'rewind') {
      for (let i = 0; i < newN; i++) this.free[i] = 0;
      this.history = [];
    }
    this.planFlow(false);
    this.mode = 'transition';
    this.emit('shape', shape.def.name);
  }

  /** Nouveau découpage en K sous-machines (uniquement à l'arrêt). */
  setK(K) {
    if (this.mode !== 'docked') return false;
    if (this.N % K) return false;
    this.K = K;
    this.m = this.N / K;
    this.pod = podTemplate(this.m, this.shape.spacing);
    this.rebuildClustersFromSlots(this.shape.clusters(K).labels);
    this.emit('info', `Redécoupage : ${K} sous-machines de ${this.m} modules`);
    return true;
  }

  // ------------------------------------------------------------ simulation
  computeDesired(dt) {
    const N = this.N, shape = this.shape;
    const sp = shape.p, sn = shape.n;
    const dP = this.dP, dN = this.dN;
    const pod = this.pod;
    const tmp = [0, 0, 0], tmpN = [0, 0, 0];

    for (const cl of this.clusters) {
      cl.t += dt;
      const mem = cl.members;
      switch (cl.phase) {
        case 'docked':
        case 'debris': {
          for (const i of mem) {
            const s = this.slot[i];
            dP[i * 3] = sp[s * 3]; dP[i * 3 + 1] = sp[s * 3 + 1]; dP[i * 3 + 2] = sp[s * 3 + 2];
            dN[i * 3] = sn[s * 3]; dN[i * 3 + 1] = sn[s * 3 + 1]; dN[i * 3 + 2] = sn[s * 3 + 2];
            this.state[i] = ST.DOCKED;
            this.spin[i] = 0;
          }
          break;
        }
        case 'wait': {
          // encore arrimée : déverrouillage progressif
          for (const i of mem) {
            dP[i * 3] = cl.C.x + this.srcLocal[i * 3];
            dP[i * 3 + 1] = cl.C.y + this.srcLocal[i * 3 + 1];
            dP[i * 3 + 2] = cl.C.z + this.srcLocal[i * 3 + 2];
            this.state[i] = ST.DOCKED;
          }
          if (cl.t >= cl.delay) { cl.phase = 'detach'; cl.t = 0; cl.dur = 0.7; cl.C0 = cl.C.clone(); }
          break;
        }
        case 'detach': {
          if (!cl.C0) cl.C0 = cl.C.clone();
          const s = easeInOut(cl.t / 0.7);
          cl.C.copy(cl.C0).addScaledVector(cl.out, s * (2.2 + this.modSize * 3));
          _q.identity().slerp(cl.tilt, s);
          for (const i of mem) {
            qrot(_q, this.srcLocal[i * 3], this.srcLocal[i * 3 + 1], this.srcLocal[i * 3 + 2], dP, i * 3);
            dP[i * 3] += cl.C.x; dP[i * 3 + 1] += cl.C.y; dP[i * 3 + 2] += cl.C.z;
            this.state[i] = ST.TRANSIT;
            this.spin[i] = s * Math.PI * 2;
          }
          if (cl.t >= 0.7) {
            // la plaque détachée devient la référence locale (rotation incluse)
            for (const i of mem) {
              qrot(cl.tilt, this.srcLocal[i * 3], this.srcLocal[i * 3 + 1], this.srcLocal[i * 3 + 2], this.srcLocal, i * 3);
            }
            cl.C0 = null;
            cl.C1 = cl.C.clone();
            this.startCompact(cl);
          }
          break;
        }
        case 'compact': {
          const s = easeInOut(cl.t / 0.6);
          if (!cl.C1) cl.C1 = cl.C.clone();
          cl.C.copy(cl.C1).addScaledVector(cl.out, s * 1.2);
          cl.Q.copy(cl.Qc);
          for (const i of mem) {
            const k = this.podIdx[i];
            qrot(cl.Q, pod.p[k * 3], pod.p[k * 3 + 1], pod.p[k * 3 + 2], tmp, 0);
            qrot(cl.Q, pod.n[k * 3], pod.n[k * 3 + 1], pod.n[k * 3 + 2], tmpN, 0);
            dP[i * 3] = cl.C.x + lerp(this.srcLocal[i * 3], tmp[0], s);
            dP[i * 3 + 1] = cl.C.y + lerp(this.srcLocal[i * 3 + 1], tmp[1], s);
            dP[i * 3 + 2] = cl.C.z + lerp(this.srcLocal[i * 3 + 2], tmp[2], s);
            dN[i * 3] = lerp(dN[i * 3], tmpN[0], s); dN[i * 3 + 1] = lerp(dN[i * 3 + 1], tmpN[1], s); dN[i * 3 + 2] = lerp(dN[i * 3 + 2], tmpN[2], s);
            this.state[i] = ST.TRANSIT;
            this.spin[i] = Math.PI * 2 * (1 + s);
          }
          if (cl.t >= 0.6) {
            cl.C1 = null;
            if (cl.intent === 'swarm') {
              cl.phase = 'swarm';
              cl.V.copy(cl.out).multiplyScalar(4);
            } else this.startFly(cl);
          }
          break;
        }
        case 'fly':
        case 'swarm': {
          if (cl.phase === 'fly') {
            this.dstCentroid(cl.dst, cl.Cdst);
            cl.P3.copy(cl.Cdst).addScaledVector(cl.outDst, 4 + this.modSize * 4);
            const s = easeSine(cl.t / cl.dur);
            bezier(cl.P0, cl.P1, cl.P2, cl.P3, s, cl.C);
            bezierTangent(cl.P0, cl.P1, cl.P2, cl.P3, s, _v);
            if (cl.t >= cl.dur) { cl.C.copy(cl.P3); this.startDeploy(cl); }
          } else {
            this.boids(cl, dt);
            _v.copy(cl.V);
          }
          if (_v.lengthSq() > 1e-6) {
            lookQuat(_v.normalize(), _q2);
            if (cl.Q.dot(_q2) < 0) _q2.set(-_q2.x, -_q2.y, -_q2.z, -_q2.w);
            cl.Q.slerp(_q2, 1 - Math.exp(-2.5 * dt));
          }
          for (const i of mem) {
            const k = this.podIdx[i];
            qrot(cl.Q, pod.p[k * 3], pod.p[k * 3 + 1], pod.p[k * 3 + 2], dP, i * 3);
            qrot(cl.Q, pod.n[k * 3], pod.n[k * 3 + 1], pod.n[k * 3 + 2], dN, i * 3);
            dP[i * 3] += cl.C.x; dP[i * 3 + 1] += cl.C.y; dP[i * 3 + 2] += cl.C.z;
            this.state[i] = ST.POD;
            this.spin[i] = 0;
          }
          break;
        }
        case 'deploy': {
          const s = easeInOut(cl.t / 0.6);
          this.dstCentroid(cl.dst, cl.Cdst);
          cl.C.copy(cl.Cdst).addScaledVector(cl.outDst, 4 + this.modSize * 4);
          cl.Q.copy(cl.Qd).slerp(_q2.identity(), s);
          for (const i of mem) {
            const k = this.podIdx[i];
            const sl = this.slot[i];
            qrot(cl.Q, pod.p[k * 3], pod.p[k * 3 + 1], pod.p[k * 3 + 2], tmp, 0);
            qrot(cl.Q, pod.n[k * 3], pod.n[k * 3 + 1], pod.n[k * 3 + 2], tmpN, 0);
            dP[i * 3] = cl.C.x + lerp(tmp[0], sp[sl * 3] - cl.Cdst.x, s);
            dP[i * 3 + 1] = cl.C.y + lerp(tmp[1], sp[sl * 3 + 1] - cl.Cdst.y, s);
            dP[i * 3 + 2] = cl.C.z + lerp(tmp[2], sp[sl * 3 + 2] - cl.Cdst.z, s);
            dN[i * 3] = lerp(tmpN[0], sn[sl * 3], s); dN[i * 3 + 1] = lerp(tmpN[1], sn[sl * 3 + 1], s); dN[i * 3 + 2] = lerp(tmpN[2], sn[sl * 3 + 2], s);
            this.state[i] = ST.TRANSIT;
            this.spin[i] = -s * Math.PI * 2;
          }
          if (cl.t >= 0.6) { cl.phase = 'dock'; cl.t = 0; }
          break;
        }
        case 'dock': {
          const s = easeOut(cl.t / 0.55);
          this.dstCentroid(cl.dst, cl.Cdst);
          const off = (1 - s) * (4 + this.modSize * 4);
          for (const i of mem) {
            const sl = this.slot[i];
            dP[i * 3] = sp[sl * 3] + cl.outDst.x * off;
            dP[i * 3 + 1] = sp[sl * 3 + 1] + cl.outDst.y * off;
            dP[i * 3 + 2] = sp[sl * 3 + 2] + cl.outDst.z * off;
            dN[i * 3] = sn[sl * 3]; dN[i * 3 + 1] = sn[sl * 3 + 1]; dN[i * 3 + 2] = sn[sl * 3 + 2];
            this.state[i] = s > 0.97 ? ST.DOCKED : ST.TRANSIT;
            this.spin[i] = 0;
          }
          if (cl.t >= 0.55) {
            cl.phase = 'docked';
            this.emit('dock', cl.id);
          }
          break;
        }
        case 'flow': {
          for (const i of mem) {
            const sl = this.slot[i];
            const u = clamp((cl.t - this.flowDelay[i]) / this.flowDur[i], 0, 1);
            const tx = sp[sl * 3], ty = sp[sl * 3 + 1], tz = sp[sl * 3 + 2];
            if (this.teleport[i]) {
              const at = u >= 0.5;
              dP[i * 3] = at ? tx : this.flowS[i * 3];
              dP[i * 3 + 1] = at ? ty : this.flowS[i * 3 + 1];
              dP[i * 3 + 2] = at ? tz : this.flowS[i * 3 + 2];
              this.scale[i] = u <= 0 || u >= 1 ? 1 : Math.abs(Math.cos(u * Math.PI)) ** 0.6;
              this.state[i] = u > 0 && u < 1 ? ST.TELEPORT : u >= 1 ? ST.DOCKED : ST.TRANSIT;
            } else {
              const e = easeInOut(u), v = 1 - e;
              const sx = this.flowS[i * 3], sy = this.flowS[i * 3 + 1], sz = this.flowS[i * 3 + 2];
              const cx = this.flowC[i * 3], cy = this.flowC[i * 3 + 1], cz = this.flowC[i * 3 + 2];
              dP[i * 3] = v * v * sx + 2 * v * e * cx + e * e * tx;
              dP[i * 3 + 1] = v * v * sy + 2 * v * e * cy + e * e * ty;
              dP[i * 3 + 2] = v * v * sz + 2 * v * e * cz + e * e * tz;
              this.state[i] = u >= 1 ? ST.DOCKED : u > 0 ? ST.FLOW : ST.TRANSIT;
              this.spin[i] = e * Math.PI * 4;
            }
            if (u > 0) {
              dN[i * 3] = sn[sl * 3]; dN[i * 3 + 1] = sn[sl * 3 + 1]; dN[i * 3 + 2] = sn[sl * 3 + 2];
            }
          }
          if (cl.t >= cl.dur) {
            cl.phase = 'docked';
            for (const i of mem) { this.teleport[i] = 0; this.scale[i] = 1; }
          }
          break;
        }
      }
    }
  }

  boids(cl, dt) {
    const p = cl.C, v = cl.V;
    cl.orbitPhase += dt * 0.25;
    const r = Math.hypot(p.x, p.z) || 1;
    // vitesse souhaitée : orbite + correction radiale + altitude ondulante
    const tx = -p.z / r, tz = p.x / r;
    const speed = 7.5;
    const hT = cl.orbitH + Math.sin(cl.orbitPhase * 1.7 + cl.id) * 3;
    _v2.set(tx * speed + (p.x / r) * (cl.orbitR - r) * 1.2, (hT - p.y) * 1.2, tz * speed + (p.z / r) * (cl.orbitR - r) * 1.2);
    // séparation
    for (const o of this.clusters) {
      if (o === cl || (o.phase !== 'swarm' && o.phase !== 'fly')) continue;
      const dx = p.x - o.C.x, dy = p.y - o.C.y, dz = p.z - o.C.z;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 < 36 && d2 > 1e-4) {
        const f = Math.min(6, ((36 - d2) / 36) * 10 / Math.sqrt(d2));
        _v2.x += dx * f; _v2.y += dy * f; _v2.z += dz * f;
      }
    }
    // alignement léger sur les voisins
    v.lerp(_v2, 1 - Math.exp(-1.6 * dt));
    p.addScaledVector(v, dt);
    if (p.y < this.floorY + 3) { p.y = this.floorY + 3; v.y = Math.abs(v.y); }
  }

  step(dt) {
    if (dt <= 0) return;
    this.t += dt;
    const N = this.N;

    if (this.mode === 'rewind') {
      this.stepRewind(dt);
      return;
    }

    this.shape.update(this.t);
    this.prevDP.set(this.dP.subarray(0, N * 3));
    this.computeDesired(dt);
    if (this.modSizeTarget) this.modSize = lerp(this.modSize, this.modSizeTarget, 1 - Math.exp(-2 * dt));

    // Intégration (sous-pas pour la stabilité)
    const sub = Math.max(1, Math.ceil(dt / (1 / 120)));
    const h = dt / sub;
    const k = 260, c = 2 * Math.sqrt(k);
    const amax = this.laws.inertia ? 90 : Infinity;
    const g = this.laws.gravity ? -16 : 0;
    const floor = this.floorY + this.modSize * 0.3;
    const debris = this.mode === 'debris';
    for (let i = 0; i < N; i++) {
      const o = i * 3;
      if (this.spawn[i] > 0) {
        this.spawn[i] = Math.max(0, this.spawn[i] - dt * 1.4);
        this.scale[i] = 1 - this.spawn[i];
      }
      if (this.heat[i] > 0) this.heat[i] = Math.max(0, this.heat[i] - dt * 0.6);
      if (this.teleport[i]) {
        this.pos[o] = this.dP[o]; this.pos[o + 1] = this.dP[o + 1]; this.pos[o + 2] = this.dP[o + 2];
        this.vel[o] = this.vel[o + 1] = this.vel[o + 2] = 0;
        continue;
      }
      let dvx = (this.dP[o] - this.prevDP[o]) / dt, dvy = (this.dP[o + 1] - this.prevDP[o + 1]) / dt, dvz = (this.dP[o + 2] - this.prevDP[o + 2]) / dt;
      // une consigne discontinue (changement de phase) ne doit pas injecter une vitesse absurde
      const dvl = Math.hypot(dvx, dvy, dvz);
      if (dvl > 45) { const f = 45 / dvl; dvx *= f; dvy *= f; dvz *= f; }
      for (let s = 0; s < sub; s++) {
        if (this.free[i] > 0) {
          // module libre : balistique
          if (!debris) this.free[i] -= h;
          this.vel[o + 1] += g * h;
          if (!this.laws.gravity) {
            const drag = debris ? 0.6 : 2.5;
            this.vel[o] *= 1 - drag * h; this.vel[o + 1] *= 1 - drag * h; this.vel[o + 2] *= 1 - drag * h;
          }
          this.pos[o] += this.vel[o] * h; this.pos[o + 1] += this.vel[o + 1] * h; this.pos[o + 2] += this.vel[o + 2] * h;
          if (this.laws.gravity && this.pos[o + 1] < floor) {
            this.pos[o + 1] = floor;
            if (this.vel[o + 1] < 0) this.vel[o + 1] *= -0.32;
            this.vel[o] *= 0.82; this.vel[o + 2] *= 0.82;
            this.angv[o] *= 0.8; this.angv[o + 1] *= 0.8; this.angv[o + 2] *= 0.8;
          }
          if (this.free[i] <= 0 && !debris) this.heat[i] = Math.max(this.heat[i], 0.6);
        } else {
          // asservissement PD avec anticipation de vitesse
          let ax = k * (this.dP[o] - this.pos[o]) + c * (dvx - this.vel[o]);
          let ay = k * (this.dP[o + 1] - this.pos[o + 1]) + c * (dvy - this.vel[o + 1]);
          let az = k * (this.dP[o + 2] - this.pos[o + 2]) + c * (dvz - this.vel[o + 2]);
          const al = Math.hypot(ax, ay, az);
          if (al > amax) { const f = amax / al; ax *= f; ay *= f; az *= f; }
          this.vel[o] += ax * h; this.vel[o + 1] += ay * h; this.vel[o + 2] += az * h;
          this.pos[o] += this.vel[o] * h; this.pos[o + 1] += this.vel[o + 1] * h; this.pos[o + 2] += this.vel[o + 2] * h;
        }
      }
    }
    this.updateOrientations(dt);

    if (this.dying) {
      this.dying.t += dt;
      const s = 1 - clamp(this.dying.t / 0.5, 0, 1);
      for (let i = this.dying.from; i < this.dying.to; i++) this.scale[i] = s;
      if (s <= 0) { this.dying = null; this.renderN = this.N; }
    }

    if (debris) this.recordFrame();
    if (this.mode === 'transition' && this.clusters.every((cl) => cl.phase === 'docked')) {
      this.mode = 'docked';
      this.updateSlotOwner();
      this.renderN = this.N;
      this.emit('done', this.shape.def.name);
    } else if (this.mode === 'transition' && this.clusters.every((cl) => cl.phase === 'swarm')) {
      this.mode = 'swarm';
      this.emit('info', 'Essaim stable : sous-machines en patrouille orbitale');
    }
  }

  updateOrientations(dt) {
    const N = this.N;
    const qa = this.quat;
    const rate = 1 - Math.exp(-14 * dt);
    const q = _q, t = _q2;
    for (let i = 0; i < N; i++) {
      const o4 = i * 4, o = i * 3;
      q.set(qa[o4], qa[o4 + 1], qa[o4 + 2], qa[o4 + 3]);
      if (this.free[i] > 0) {
        const wx = this.angv[o], wy = this.angv[o + 1], wz = this.angv[o + 2];
        const wl = Math.hypot(wx, wy, wz);
        if (wl > 1e-4) {
          t.setFromAxisAngle(_v.set(wx / wl, wy / wl, wz / wl), wl * dt);
          q.premultiply(t);
        }
      } else {
        _v.set(this.dN[o], this.dN[o + 1], this.dN[o + 2]);
        if (_v.lengthSq() < 1e-6) _v.set(0, 1, 0);
        _v.normalize();
        t.setFromUnitVectors(Z, _v);
        if (this.spin[i]) t.multiply(_qs.setFromAxisAngle(Z, this.spin[i]));
        q.set(qa[o4], qa[o4 + 1], qa[o4 + 2], qa[o4 + 3]);
        if (q.dot(t) < 0) t.set(-t.x, -t.y, -t.z, -t.w);
        q.slerp(t, rate);
      }
      q.normalize();
      qa[o4] = q.x; qa[o4 + 1] = q.y; qa[o4 + 2] = q.z; qa[o4 + 3] = q.w;
    }
  }

  stepRewind(dt) {
    // Lecture à rebours, accélérée de 1,25×
    this.rewindAcc += dt * 60 * 1.25;
    while (this.rewindAcc >= 1 && this.rewindIdx > 0) { this.rewindIdx--; this.rewindAcc -= 1; }
    const f = this.history[this.rewindIdx];
    const n = Math.min(this.N * 3, f.p.length);
    this.pos.set(f.p.subarray(0, n));
    this.quat.set(f.q.subarray(0, (n / 3) * 4));
    for (let i = 0; i < this.N; i++) this.state[i] = ST.REWIND;
    if (this.rewindIdx === 0) {
      for (let i = 0; i < this.N; i++) {
        this.free[i] = 0;
        this.vel[i * 3] = this.vel[i * 3 + 1] = this.vel[i * 3 + 2] = 0;
        this.heat[i] = 0;
      }
      for (const cl of this.clusters) cl.phase = 'docked';
      this.history = [];
      this.mode = 'docked';
      this.shape.update(this.t);
      this.computeDesired(0);
      this.prevDP.set(this.dP.subarray(0, this.N * 3));
      this.emit('done', this.shape.def.name + ' (reconstruit)');
    }
  }

  // ------------------------------------------------------------ télémétrie
  stats() {
    const N = this.N;
    let near = 0, energy = 0, free = 0;
    const sp = this.shape.p, tol = (this.shape.spacing * 0.6) ** 2;
    for (let i = 0; i < N; i++) {
      const s = this.slot[i];
      const dx = this.pos[i * 3] - sp[s * 3], dy = this.pos[i * 3 + 1] - sp[s * 3 + 1], dz = this.pos[i * 3 + 2] - sp[s * 3 + 2];
      if (dx * dx + dy * dy + dz * dz < tol) near++;
      energy += 0.5 * (this.vel[i * 3] ** 2 + this.vel[i * 3 + 1] ** 2 + this.vel[i * 3 + 2] ** 2);
      if (this.free[i] > 0) free++;
    }
    const phases = {};
    for (const cl of this.clusters) phases[cl.phase] = (phases[cl.phase] || 0) + 1;
    return { N, K: this.K, m: this.m, convergence: near / N, energy, free, phases, mode: this.mode };
  }

  /** Module sous un rayon (test rayon-sphère). */
  pick(ray, radius) {
    let best = Infinity, bi = -1;
    const o = ray.origin, d = ray.direction;
    const r2 = radius * radius;
    for (let i = 0; i < this.N; i++) {
      const px = this.pos[i * 3] - o.x, py = this.pos[i * 3 + 1] - o.y, pz = this.pos[i * 3 + 2] - o.z;
      const t = px * d.x + py * d.y + pz * d.z;
      if (t < 0) continue;
      const qx = px - d.x * t, qy = py - d.y * t, qz = pz - d.z * t;
      if (qx * qx + qy * qy + qz * qz < r2 && t < best) { best = t; bi = i; }
    }
    return bi;
  }
}

