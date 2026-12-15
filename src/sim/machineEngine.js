// Moteur unifié de matière programmable (OMNIMACHINE 2.0) :
// - Simulation métrique unifiée (1 unité = 1 mètre) compatible avec l'opérateur humain et les mains 3D
// - Collisions module-module par table de hachage spatiale (O(N)) + évitement des capsules du corps
// - Sous-machines articulées réelles (rotor, pivot oscillant, vérin linéaire) + vue éclatée continue
// - Modes de reconfiguration : Armure (drones), Nano-flux, Treillis (pas discrets), Téléportation
// - Lois physiques modulables : gravité, inertie, conservation de la masse, flèche du temps

import * as THREE from 'three';
import { rng, clamp, lerp, easeInOut, easeOut, greedyMatch, FastSpatialHash } from '../core/util.js';
import { podTemplate } from '../core/shapes.js';
import { snapToLattice, analyzeStructure } from '../core/structure.js';

const Z = new THREE.Vector3(0, 0, 1);
const UP = new THREE.Vector3(0, 1, 0);
const _qs = new THREE.Quaternion();
const _q = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();
const _qFlip = new THREE.Quaternion().setFromAxisAngle(UP, Math.PI);
const _v = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _m4 = new THREE.Matrix4();
const _o = new THREE.Vector3();

export const ST = {
  DOCKED: 0,
  TRANSIT: 1,
  POD: 2,
  FLOW: 3,
  TELEPORT: 4,
  DAMAGED: 5,
  DEBRIS: 6,
  REWIND: 7,
  SPAWN: 8,
  HAND: 9,
};

function qrot(q, x, y, z, out, o) {
  const qx = q.x, qy = q.y, qz = q.z, qw = q.w;
  const tx = 2 * (qy * z - qz * y), ty = 2 * (qz * x - qx * z), tz = 2 * (qx * y - qy * x);
  out[o] = x + qw * tx + (qy * tz - qz * ty);
  out[o + 1] = y + qw * ty + (qz * tx - qx * tz);
  out[o + 2] = z + qw * tz + (qx * ty - qy * tx);
}

function lookQuat(dir, out) {
  _v2.copy(dir);
  if (Math.abs(_v2.y) > 0.98 * _v2.length()) _v2.x += 0.05;
  _m4.lookAt(_o, _v2, UP);
  out.setFromRotationMatrix(_m4);
  return out.multiply(_qFlip);
}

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

export class MachineEngine {
  constructor(MAXN = 3840) {
    this.MAXN = MAXN;
    const f3 = () => new Float32Array(MAXN * 3);
    this.pos = f3();
    this.vel = f3();
    this.quat = new Float32Array(MAXN * 4);
    this.angv = f3();
    this.dP = f3();
    this.dN = f3();
    this.prevDP = f3();
    this.srcLocal = f3();
    this.flowS = f3();
    this.flowC = f3();
    this.flowDelay = new Float32Array(MAXN);
    this.flowDur = new Float32Array(MAXN);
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
    this.handOverride = new Int8Array(MAXN).fill(-1); // -1 aucun, 0 L, 1 R
    for (let i = 0; i < MAXN; i++) this.quat[i * 4 + 3] = 1;

    this.N = 0;
    this.K = 16;
    this.m = 0;
    this.renderN = 0;
    this.shape = null;
    this.clusters = [];
    this.t = 0;
    this.mode = 'docked';
    this.style = 'armure'; // 'armure' | 'fluide' | 'treillis' | 'teleportation'
    this.latticeLock = false;
    this.collisions = true;
    this.laws = { gravity: true, inertia: true, mass: true, causality: true };

    // Repère métrique du banc de travail (devant l'opérateur humain)
    this.floorY = 0;
    this.workOrigin = new THREE.Vector3(0, 1.18, 0.72);
    this.workScale = 0.068; // R=8.5 * 0.068 ≈ 0.58 m de rayon
    this.workQuat = new THREE.Quaternion();
    this.explode = 0; // vue éclatée continue 0..1

    // Actionneurs par sous-machine : { mode: 'fixed'|'rotor'|'oscillate'|'linear', axis:[x,y,z], speed, amp }
    this.actuators = [];

    // Interaction mains / corps
    this.bodyColliders = [];
    this.handFields = { L: null, R: null };
    this.grabbedCluster = -1;

    this.rand = rng(1234);
    this.history = [];
    this.historyMax = 360;
    this.rewindIdx = 0;
    this.rewindAcc = 0;
    this.gradient = { on: false, seed: -1, t0: 0, max: 0, reached: 0 };
    this.listeners = [];
    this.modSize = 0.04;
    this.modSizeTarget = 0.04;
    this.dying = null;
    this.slotOwner = new Int32Array(MAXN);
    this.hash = new FastSpatialHash(MAXN, 16384);

    // Positions monde pré-transformées de la forme active
    this.worldShapeP = f3();
    this.worldShapeN = f3();
    this.worldCentroids = [];
    this.structureStats = null;
    this._statsTimer = 0;
  }

  on(fn) { this.listeners.push(fn); }
  emit(kind, msg) { for (const f of this.listeners) f(kind, msg); }

  init(shape, K) {
    this.shape = shape;
    this.N = shape.N;
    this.renderN = this.N;
    this.K = K;
    this.m = Math.ceil(this.N / K);
    this.pod = podTemplate(Math.max(4, this.m), shape.spacing);
    this._initActuators(K);
    shape.update(this.t);
    this.transformShapeToWorld();

    for (let i = 0; i < this.N; i++) {
      this.slot[i] = i;
      this.pos.set(this.worldShapeP.subarray(i * 3, i * 3 + 3), i * 3);
      this.vel.fill(0, i * 3, i * 3 + 3);
      this.free[i] = 0;
      this.scale[i] = 1;
      this.handOverride[i] = -1;
    }
    this.modSize = shape.spacing * this.workScale;
    this.modSizeTarget = this.modSize;
    this.rebuildClustersFromSlots(shape.clusters(K).labels);
    this.mode = 'docked';
    this.computeDesired(0);
    this.prevDP.set(this.dP.subarray(0, this.N * 3));
    this.updateSlotOwner();
    this.refreshStructureStats();
  }

  _initActuators(K) {
    this.actuators = Array.from({ length: K }, () => ({
      mode: 'fixed',
      axis: [0, 1, 0],
      speed: 2.0,
      amp: 0.4,
    }));
  }

  setActuator(clusterId, spec) {
    if (clusterId < 0 || clusterId >= this.K) return;
    Object.assign(this.actuators[clusterId], spec);
  }

  /** Transforme les positions/normales normalisées (R=8.5) dans le repère métrique de la scène. */
  transformShapeToWorld() {
    const N = this.N;
    const sp = this.shape.p;
    const sn = this.shape.n;
    const wp = this.worldShapeP;
    const wn = this.worldShapeN;
    const ox = this.workOrigin.x, oy = this.workOrigin.y, oz = this.workOrigin.z;
    const sc = this.workScale;
    const q = this.workQuat;
    const qx = q.x, qy = q.y, qz = q.z, qw = q.w;
    const hasRot = Math.abs(qw - 1) > 1e-5 || qx !== 0 || qy !== 0 || qz !== 0;

    for (let i = 0; i < N; i++) {
      const o = i * 3;
      const x = sp[o] * sc, y = sp[o + 1] * sc, z = sp[o + 2] * sc;
      if (hasRot) {
        qrot(q, x, y, z, wp, o);
        wp[o] += ox; wp[o + 1] += oy; wp[o + 2] += oz;
        qrot(q, sn[o], sn[o + 1], sn[o + 2], wn, o);
      } else {
        wp[o] = x + ox; wp[o + 1] = y + oy; wp[o + 2] = z + oz;
        wn[o] = sn[o]; wn[o + 1] = sn[o + 1]; wn[o + 2] = sn[o + 2];
      }
    }
  }

  rebuildClustersFromSlots(labels) {
    const K = this.K;
    const counts = new Int32Array(K);
    for (let i = 0; i < this.N; i++) {
      const c = Math.min(K - 1, Math.max(0, labels[this.slot[i]] ?? (i % K)));
      counts[c]++;
    }
    let maxCount = 1;
    for (let c = 0; c < K; c++) if (counts[c] > maxCount) maxCount = counts[c];
    this.m = Math.round(this.N / K);
    if (!this.pod || this.pod.p.length < maxCount * 3) {
      this.pod = podTemplate(maxCount, this.shape?.spacing || 0.5);
    }
    this.clusters = [];
    for (let c = 0; c < K; c++) {
      const len = counts[c];
      this.clusters.push({
        id: c, phase: 'docked', t: 0, dur: 1, delay: 0,
        members: new Int32Array(len), podOwner: new Int32Array(len), count: 0,
        C: new THREE.Vector3(), V: new THREE.Vector3(), Q: new THREE.Quaternion(),
        out: new THREE.Vector3(0, 1, 0), tilt: new THREE.Quaternion(),
        P0: new THREE.Vector3(), P1: new THREE.Vector3(), P2: new THREE.Vector3(), P3: new THREE.Vector3(),
        dst: c, intent: 'assemble',
        orbitR: 0.95 + (c % 3) * 0.16, orbitH: 0.9 + (c % 5) * 0.18, orbitPhase: c * 0.7,
        Cdst: new THREE.Vector3(), outDst: new THREE.Vector3(0, 1, 0),
        baseCenter: new THREE.Vector3(),
      });
    }
    for (let i = 0; i < this.N; i++) {
      const c = Math.min(K - 1, Math.max(0, labels[this.slot[i]] ?? (i % K)));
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
    const len = cl.count || mem.length;
    if (!len) return out;
    for (let k = 0; k < len; k++) {
      const i = mem[k];
      out.x += arr[i * 3]; out.y += arr[i * 3 + 1]; out.z += arr[i * 3 + 2];
    }
    return out.multiplyScalar(1 / len);
  }

  dstCentroid(d, out) {
    out.set(0, 0, 0);
    const slots = this.dstSlots[d];
    if (!slots || !slots.length) return out;
    const p = this.worldShapeP;
    for (let k = 0; k < slots.length; k++) {
      const s = slots[k];
      out.x += p[s * 3]; out.y += p[s * 3 + 1]; out.z += p[s * 3 + 2];
    }
    return out.multiplyScalar(1 / slots.length);
  }

  computeDstSlots() {
    const { labels, centroids } = this.shape.clusters(this.K);
    this.dstSlots = Array.from({ length: this.K }, () => []);
    for (let s = 0; s < this.N; s++) this.dstSlots[labels[s]].push(s);
    this.dstSlots = this.dstSlots.map((a) => Int32Array.from(a));
    // Centroïdes en coordonnées monde
    this.dstBaseCent = new Float32Array(this.K * 3);
    for (let k = 0; k < this.K; k++) {
      _v.set(centroids[k * 3] * this.workScale, centroids[k * 3 + 1] * this.workScale, centroids[k * 3 + 2] * this.workScale);
      _v.applyQuaternion(this.workQuat).add(this.workOrigin);
      this.dstBaseCent[k * 3] = _v.x;
      this.dstBaseCent[k * 3 + 1] = _v.y;
      this.dstBaseCent[k * 3 + 2] = _v.z;
    }
  }

  setTarget(shape, opts = {}) {
    const fromDebris = this.mode === 'debris' || this.mode === 'rewind';
    if (shape.N !== this.N) return this.resize(shape);
    const sameShape = shape === this.shape;
    this.shape = shape;
    if (!sameShape && !opts.keepActuators) this._initActuators(this.K);

    // En mode treillis, on quantifie la forme sur une grille cubique face-à-face
    if (this.latticeLock && !shape.dynamic && !shape.latticeApplied) {
      const snapped = snapToLattice(shape.base, shape.N, shape.spacing);
      shape.base = snapped.pos;
      shape.p = snapped.pos;
      shape.bonds = snapped.bonds;
      shape.latticeApplied = true;
    }

    shape.update(this.t);
    this.transformShapeToWorld();
    this.modSizeTarget = shape.spacing * this.workScale;

    const style = fromDebris ? 'fluide' : (opts.style ?? this.style);
    if (fromDebris) {
      for (let i = 0; i < this.N; i++) this.free[i] = 0;
      this.emit('info', 'Réamorçage : reconnexion des modules au treillis');
    }

    if (style === 'armure') this.planArmor(sameShape);
    else this.planFlow(style === 'teleportation', style === 'treillis');

    this.mode = 'transition';
    this.refreshStructureStats();
    this.emit('shape', shape.def.name);
  }

  planArmor(sameShape) {
    this.computeDstSlots();
    const K = this.K;
    const cents = this.clusters.map((cl) => this.centroidOf(cl, this.pos, new THREE.Vector3()));
    const pairs = [];
    for (let c = 0; c < K; c++) {
      for (let d = 0; d < K; d++) {
        const b = this.dstBaseCent;
        const dx = cents[c].x - b[d * 3], dy = cents[c].y - b[d * 3 + 1], dz = cents[c].z - b[d * 3 + 2];
        pairs.push([dx * dx + dy * dy + dz * dz, c, d]);
      }
    }
    pairs.sort((a, b) => a[0] - b[0]);
    const usedC = new Uint8Array(K), usedD = new Uint8Array(K);
    for (const [, c, d] of pairs) {
      if (usedC[c] || usedD[d]) continue;
      usedC[c] = usedD[d] = 1;
      this.clusters[c].dst = d;
    }

    const order = this.clusters.map((cl, c) => [cents[c].y, c]).sort((a, b) => b[0] - a[0]);
    order.forEach(([, c], rank) => {
      const cl = this.clusters[c];
      cl.intent = 'assemble';
      const d = cl.dst;
      const b = this.dstBaseCent;
      cl.outDst.set(b[d * 3] - this.workOrigin.x, (b[d * 3 + 1] - this.workOrigin.y) * 0.6, b[d * 3 + 2] - this.workOrigin.z);
      if (cl.outDst.lengthSq() < 1e-5) cl.outDst.set(0, 1, 0);
      cl.outDst.normalize();

      if (cl.phase === 'docked') {
        cl.C.copy(cents[c]);
        this.captureLocal(cl);
        cl.out.copy(cl.C).sub(this.workOrigin).multiplyScalar(1);
        cl.out.y *= 0.5;
        if (cl.out.lengthSq() < 1e-5) cl.out.set(0, 1, 0);
        cl.out.normalize();
        cl.phase = 'wait';
        cl.t = 0;
        cl.delay = rank * (sameShape ? 0.025 : 0.055);
        cl.Q.identity();
        _v.crossVectors(cl.out, UP);
        if (_v.lengthSq() < 1e-4) _v.set(1, 0, 0);
        cl.tilt.setFromAxisAngle(_v.normalize(), 0.4 + this.rand() * 0.35);
      } else if (cl.phase === 'swarm' || cl.phase === 'fly') {
        this.startFly(cl);
      } else if (cl.phase === 'deploy' || cl.phase === 'dock' || cl.phase === 'flow') {
        cl.C.copy(cents[c]);
        this.captureLocal(cl);
        cl.Q.identity();
        cl.out.copy(cl.C).sub(this.workOrigin).normalize();
        if (cl.out.lengthSq() < 1e-4) cl.out.set(0, 1, 0);
        this.startCompact(cl);
      }
    });
    this.emit('info', `Planification : ${K} sous-machines appariées`);
  }

  captureLocal(cl) {
    for (let k = 0; k < cl.count; k++) {
      const i = cl.members[k];
      this.srcLocal[i * 3] = this.pos[i * 3] - cl.C.x;
      this.srcLocal[i * 3 + 1] = this.pos[i * 3 + 1] - cl.C.y;
      this.srcLocal[i * 3 + 2] = this.pos[i * 3 + 2] - cl.C.z;
    }
  }

  startCompact(cl) {
    cl.phase = 'compact';
    cl.t = 0;
    const m = cl.count;
    const src = new Float32Array(m * 3), dst = new Float32Array(m * 3);
    _q.copy(cl.tilt);
    cl.Qc = _q.clone();
    const ps = this.workScale;
    for (let k = 0; k < m; k++) {
      const i = cl.members[k];
      src[k * 3] = this.srcLocal[i * 3];
      src[k * 3 + 1] = this.srcLocal[i * 3 + 1];
      src[k * 3 + 2] = this.srcLocal[i * 3 + 2];
      qrot(cl.Qc, this.pod.p[k * 3] * ps, this.pod.p[k * 3 + 1] * ps, this.pod.p[k * 3 + 2] * ps, dst, k * 3);
    }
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
    const hopOut = 0.25 + this.modSize * 5;
    cl.P0.copy(cl.C);
    cl.P3.copy(cl.Cdst).addScaledVector(cl.outDst, hopOut);
    const dist = cl.P0.distanceTo(cl.P3);
    _v.copy(cl.P0).sub(this.workOrigin).normalize();
    if (_v.lengthSq() < 1e-4) _v.set(0, 1, 0);
    if (fromSwarm && cl.V.lengthSq() > 0.05) _v.copy(cl.V).normalize();
    cl.P1.copy(cl.P0).addScaledVector(_v, dist * 0.35 + 0.18).addScaledVector(UP, dist * 0.16);
    cl.P2.copy(cl.P3).addScaledVector(cl.outDst, dist * 0.35 + 0.18).addScaledVector(UP, dist * 0.1);
    let L = 0;
    const a = new THREE.Vector3().copy(cl.P0), b = new THREE.Vector3();
    for (let k = 1; k <= 20; k++) {
      bezier(cl.P0, cl.P1, cl.P2, cl.P3, k / 20, b);
      L += a.distanceTo(b);
      a.copy(b);
    }
    const amax = this.laws.inertia ? 14 : Infinity;
    cl.dur = Math.max(0.75 + L / 2.2, Math.sqrt((4.935 * L) / (0.45 * amax)));
    cl.L = L;
  }

  startDeploy(cl) {
    cl.phase = 'deploy';
    cl.t = 0;
    const m = cl.count;
    const slots = this.dstSlots[cl.dst];
    this.dstCentroid(cl.dst, cl.Cdst);
    const src = new Float32Array(m * 3), dst = new Float32Array(m * 3);
    const p = this.worldShapeP;
    const ps = this.workScale;
    for (let k = 0; k < m; k++) {
      qrot(cl.Q, this.pod.p[k * 3] * ps, this.pod.p[k * 3 + 1] * ps, this.pod.p[k * 3 + 2] * ps, src, k * 3);
      const s = slots[k];
      dst[k * 3] = p[s * 3] - cl.Cdst.x;
      dst[k * 3 + 1] = p[s * 3 + 1] - cl.Cdst.y;
      dst[k * 3 + 2] = p[s * 3 + 2] - cl.Cdst.z;
    }
    let rs = 0, rd = 0;
    for (let k = 0; k < m * 3; k++) { rs += src[k] * src[k]; rd += dst[k] * dst[k]; }
    const sc = Math.sqrt(rd / (rs || 1));
    for (let k = 0; k < m * 3; k++) src[k] *= sc;
    const a = greedyMatch(src, dst, m, this.rand);
    for (let k = 0; k < m; k++) this.slot[cl.podOwner[k]] = slots[a[k]];
    cl.Qd = cl.Q.clone();
  }

  planFlow(teleport, latticeStep = false) {
    const N = this.N;
    const a = greedyMatch(this.pos.subarray(0, N * 3), this.worldShapeP.subarray(0, N * 3), N, this.rand);
    let miny = 1e9, maxy = -1e9;
    for (let s = 0; s < N; s++) {
      const y = this.worldShapeP[s * 3 + 1];
      if (y < miny) miny = y;
      if (y > maxy) maxy = y;
    }
    for (let i = 0; i < N; i++) {
      this.slot[i] = a[i];
      const s = a[i];
      const sx = this.pos[i * 3], sy = this.pos[i * 3 + 1], sz = this.pos[i * 3 + 2];
      const tx = this.worldShapeP[s * 3], ty = this.worldShapeP[s * 3 + 1], tz = this.worldShapeP[s * 3 + 2];
      this.flowS[i * 3] = sx; this.flowS[i * 3 + 1] = sy; this.flowS[i * 3 + 2] = sz;
      const dist = Math.hypot(tx - sx, ty - sy, tz - sz);
      const mx = (sx + tx) / 2 - this.workOrigin.x;
      const my = (sy + ty) / 2 - this.workOrigin.y;
      const mz = (sz + tz) / 2 - this.workOrigin.z;
      const ml = Math.hypot(mx, my, mz) || 1;
      const j = dist * 0.16;
      this.flowC[i * 3] = (sx + tx) / 2 + (mx / ml) * dist * 0.28 + (this.rand() - 0.5) * j;
      this.flowC[i * 3 + 1] = (sy + ty) / 2 + (my / ml) * dist * 0.28 + (this.rand() - 0.5) * j + dist * 0.12;
      this.flowC[i * 3 + 2] = (sz + tz) / 2 + (mz / ml) * dist * 0.28 + (this.rand() - 0.5) * j;

      const h = (ty - miny) / Math.max(1e-5, maxy - miny);
      this.flowDelay[i] = (teleport ? 1.1 : latticeStep ? 0.65 : 0.85) * h + this.rand() * 0.2;
      this.flowDur[i] = teleport ? 0.45 : latticeStep ? 0.8 + dist * 0.45 : 0.9 + dist * 0.4;
      this.teleport[i] = teleport ? 1 : 0;
      this.free[i] = 0;
    }
    this.rebuildClustersFromSlots(this.shape.clusters(this.K).labels);
    for (const cl of this.clusters) {
      cl.phase = 'flow';
      cl.t = 0;
      cl.dur = 0;
      for (let k = 0; k < cl.count; k++) {
        const i = cl.members[k];
        cl.dur = Math.max(cl.dur, this.flowDelay[i] + this.flowDur[i]);
      }
    }
    const label = teleport ? 'Téléportation non locale'
      : latticeStep ? 'Pivots sur treillis (M-Blocks)'
      : 'Nano-flux laminaire';
    this.emit('info', label);
  }

  detach() {
    if (this.mode === 'debris' || this.mode === 'rewind') return;
    const cents = this.clusters.map((cl) => this.centroidOf(cl, this.pos, new THREE.Vector3()));
    const order = this.clusters.map((cl, c) => [cents[c].y, c]).sort((a, b) => b[0] - a[0]);
    order.forEach(([, c], rank) => {
      const cl = this.clusters[c];
      cl.intent = 'swarm';
      cl.orbitR = 0.9 + (c % 3) * 0.22 + this.rand() * 0.15;
      cl.orbitH = 0.75 + (c % 4) * 0.26 + (this.rand() - 0.5) * 0.15;
      cl.orbitPhase = this.rand() * Math.PI * 2;
      if (cl.phase === 'docked' || cl.phase === 'deploy' || cl.phase === 'dock' || cl.phase === 'flow') {
        cl.C.copy(cents[c]);
        this.captureLocal(cl);
        cl.out.copy(cl.C).sub(this.workOrigin);
        cl.out.y *= 0.5;
        if (cl.out.lengthSq() < 1e-5) cl.out.set(0, 1, 0);
        cl.out.normalize();
        _v.crossVectors(cl.out, UP);
        if (_v.lengthSq() < 1e-4) _v.set(1, 0, 0);
        cl.tilt.setFromAxisAngle(_v.normalize(), 0.45 + this.rand() * 0.35);
        cl.Q.identity();
        cl.phase = cl.phase === 'docked' ? 'wait' : 'detach';
        cl.C0 = null;
        cl.t = 0;
        cl.delay = rank * 0.06;
      } else if (cl.phase === 'fly') {
        cl.phase = 'swarm';
        cl.V.copy(bezierTangent(cl.P0, cl.P1, cl.P2, cl.P3, easeInOut(cl.t / cl.dur), _v)).multiplyScalar(1 / cl.dur);
      }
    });
    this.mode = 'transition';
    this.emit('info', `Séparation : ${this.K} sous-machines en patrouille`);
  }

  disintegrate() {
    if (this.mode === 'rewind') return;
    this.history = [];
    const ox = this.workOrigin.x, oy = this.workOrigin.y, oz = this.workOrigin.z;
    for (let i = 0; i < this.N; i++) {
      const dx = this.pos[i * 3] - ox, dy = this.pos[i * 3 + 1] - oy, dz = this.pos[i * 3 + 2] - oz;
      const l = Math.hypot(dx, dy, dz) || 1;
      const sp = 0.8 + this.rand() * 1.4;
      this.vel[i * 3] = (dx / l) * sp + (this.rand() - 0.5) * 0.6;
      this.vel[i * 3 + 1] = (dy / l) * sp * 0.6 + 0.7 + this.rand() * 0.9;
      this.vel[i * 3 + 2] = (dz / l) * sp + (this.rand() - 0.5) * 0.6;
      this.angv[i * 3] = (this.rand() - 0.5) * 14;
      this.angv[i * 3 + 1] = (this.rand() - 0.5) * 14;
      this.angv[i * 3 + 2] = (this.rand() - 0.5) * 14;
      this.free[i] = Infinity;
    }
    for (const cl of this.clusters) cl.phase = 'debris';
    this.mode = 'debris';
    this.recordFrame();
    this.emit('warn', 'Désintégration : rupture de toutes les liaisons EPM');
  }

  rewind() {
    if (this.mode !== 'debris' || this.history.length < 2) return false;
    this.mode = 'rewind';
    this.rewindIdx = this.history.length - 1;
    this.rewindAcc = 0;
    this.emit('info', `Rétro-reconstruction (${this.history.length} états)`);
    return true;
  }

  recordFrame() {
    if (this.history.length >= this.historyMax) return;
    const n = this.N;
    this.history.push({ p: this.pos.slice(0, n * 3), q: this.quat.slice(0, n * 4) });
  }

  impact(point, dir, radius = 0.25, strength = 2.4) {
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
      this.vel[i * 3 + 1] += (dir.y * 0.6 + (dy / l) * 0.8) * strength * f + 0.4;
      this.vel[i * 3 + 2] += (dir.z * 0.6 + (dz / l) * 0.8) * strength * f;
      this.angv[i * 3] = (this.rand() - 0.5) * 18;
      this.angv[i * 3 + 1] = (this.rand() - 0.5) * 18;
      this.angv[i * 3 + 2] = (this.rand() - 0.5) * 18;
      this.free[i] = 0.35 + f * 0.5 + this.rand() * 0.25;
      this.heat[i] = 1;
      hit++;
    }
    if (seed >= 0) {
      this.computeGradient(seed);
      for (let i = 0; i < this.N; i++) {
        if (this.free[i] > 0 && this.hop[i] >= 0) this.free[i] += Math.max(0, 6 - this.hop[i]) * 0.04;
      }
    }
    if (hit) this.emit('warn', `Impact : ${hit} modules éjectés, auto-réparation par gradient`);
    return hit;
  }

  computeGradient(seedModule) {
    const N = this.N;
    this.updateSlotOwner();
    const bonds = this.shape.bonds;
    const adjStart = new Int32Array(N + 1);
    for (let b = 0; b < bonds.length; b++) if (bonds[b] < N) adjStart[bonds[b] + 1]++;
    for (let i = 0; i < N; i++) adjStart[i + 1] += adjStart[i];
    const adj = new Int32Array(adjStart[N]);
    const fill = adjStart.slice(0, N);
    for (let b = 0; b < bonds.length; b += 2) {
      const a = bonds[b], c = bonds[b + 1];
      if (a < N && c < N) {
        adj[fill[a]++] = c;
        adj[fill[c]++] = a;
      }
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

  resize(shape) {
    const oldN = this.N, newN = shape.N;
    if (newN > oldN) {
      for (let i = oldN; i < newN; i++) {
        const j = (this.rand() * oldN) | 0;
        for (let k = 0; k < 3; k++) {
          this.pos[i * 3 + k] = this.pos[j * 3 + k] + (this.rand() - 0.5) * 0.02;
          this.vel[i * 3 + k] = 0;
        }
        this.quat.copyWithin(i * 4, j * 4, j * 4 + 4);
        this.spawn[i] = 1;
        this.scale[i] = 0;
        this.free[i] = 0;
      }
      this.emit('info', `Mitose : +${newN - oldN} modules Nœud-Ω répliqués`);
    } else {
      this.dying = { from: newN, to: oldN, t: 0 };
      this.emit('info', `Résorption : -${oldN - newN} modules`);
    }
    this.N = newN;
    this.renderN = Math.max(oldN, newN);
    this.m = Math.ceil(newN / this.K);
    this.pod = podTemplate(Math.max(4, this.m), shape.spacing);
    this.shape = shape;
    this._initActuators(this.K);
    shape.update(this.t);
    this.transformShapeToWorld();
    if (this.mode === 'debris' || this.mode === 'rewind') {
      for (let i = 0; i < newN; i++) this.free[i] = 0;
      this.history = [];
    }
    this.planFlow(false);
    this.mode = 'transition';
    this.refreshStructureStats();
    this.emit('shape', shape.def.name);
  }

  setK(K) {
    if (this.mode !== 'docked') return false;
    this.K = K;
    this.m = Math.ceil(this.N / K);
    this.pod = podTemplate(Math.max(4, this.m), this.shape.spacing);
    this._initActuators(K);
    this.rebuildClustersFromSlots(this.shape.clusters(K).labels);
    this.emit('info', `Structure découpée en ${K} sous-machines`);
    return true;
  }

  refreshStructureStats() {
    if (!this.shape) return;
    this.structureStats = analyzeStructure(this.worldShapeP, this.N, this.shape.bonds, this.modSize);
  }

  // ------------------------------------------------------------ cinématique & cibles
  computeDesired(dt) {
    const sp = this.worldShapeP;
    const sn = this.worldShapeN;
    const dP = this.dP, dN = this.dN;
    const pod = this.pod;
    const ps = this.workScale;
    const tmp = [0, 0, 0], tmpN = [0, 0, 0];
    const explode = this.explode;
    const ox = this.workOrigin.x, oy = this.workOrigin.y, oz = this.workOrigin.z;

    for (const cl of this.clusters) {
      cl.t += dt;
      const mem = cl.members;
      const count = cl.count;
      switch (cl.phase) {
        case 'docked':
        case 'debris': {
          // Calcul du centroïde de grappe + éventuel actionneur mécanique ou vue éclatée
          let cx = 0, cy = 0, cz = 0;
          for (let k = 0; k < count; k++) {
            const s = this.slot[mem[k]];
            cx += sp[s * 3]; cy += sp[s * 3 + 1]; cz += sp[s * 3 + 2];
          }
          if (count > 0) { cx /= count; cy /= count; cz /= count; }
          const act = this.actuators[cl.id];
          let hasAct = false;
          let linOffX = 0, linOffY = 0, linOffZ = 0;
          if (act && act.mode !== 'fixed') {
            hasAct = true;
            _v.set(act.axis[0], act.axis[1], act.axis[2]);
            if (_v.lengthSq() < 1e-4) _v.set(0, 1, 0);
            _v.normalize();
            if (act.mode === 'rotor') {
              _q.setFromAxisAngle(_v, this.t * act.speed);
            } else if (act.mode === 'oscillate') {
              _q.setFromAxisAngle(_v, Math.sin(this.t * act.speed) * act.amp);
            } else if (act.mode === 'linear') {
              hasAct = false;
              const d = Math.sin(this.t * act.speed) * act.amp * 0.15;
              linOffX = _v.x * d; linOffY = _v.y * d; linOffZ = _v.z * d;
            }
          }

          let ex = 0, ey = 0, ez = 0;
          if (explode > 0.001) {
            const dx = cx - ox, dy = cy - oy, dz = cz - oz;
            const dl = Math.hypot(dx, dy, dz) || 1;
            const push = explode * 0.48;
            ex = (dx / dl) * push; ey = (dy / dl) * push; ez = (dz / dl) * push;
          }

          for (let k = 0; k < count; k++) {
            const i = mem[k];
            const s = this.slot[i];
            let x = sp[s * 3], y = sp[s * 3 + 1], z = sp[s * 3 + 2];
            let nx = sn[s * 3], ny = sn[s * 3 + 1], nz = sn[s * 3 + 2];
            if (hasAct) {
              qrot(_q, x - cx, y - cy, z - cz, tmp, 0);
              x = cx + tmp[0]; y = cy + tmp[1]; z = cz + tmp[2];
              qrot(_q, nx, ny, nz, tmpN, 0);
              nx = tmpN[0]; ny = tmpN[1]; nz = tmpN[2];
            }
            dP[i * 3] = x + ex + linOffX;
            dP[i * 3 + 1] = y + ey + linOffY;
            dP[i * 3 + 2] = z + ez + linOffZ;
            dN[i * 3] = nx; dN[i * 3 + 1] = ny; dN[i * 3 + 2] = nz;
            this.state[i] = ST.DOCKED;
            this.spin[i] = 0;
          }
          break;
        }

        case 'wait': {
          for (let k = 0; k < count; k++) {
            const i = mem[k];
            dP[i * 3] = cl.C.x + this.srcLocal[i * 3];
            dP[i * 3 + 1] = cl.C.y + this.srcLocal[i * 3 + 1];
            dP[i * 3 + 2] = cl.C.z + this.srcLocal[i * 3 + 2];
            this.state[i] = ST.DOCKED;
          }
          if (cl.t >= cl.delay) { cl.phase = 'detach'; cl.t = 0; cl.dur = 0.55; cl.C0 = cl.C.clone(); }
          break;
        }

        case 'detach': {
          if (!cl.C0) cl.C0 = cl.C.clone();
          const s = easeInOut(cl.t / 0.55);
          cl.C.copy(cl.C0).addScaledVector(cl.out, s * (0.16 + this.modSize * 3));
          _q.identity().slerp(cl.tilt, s);
          for (let k = 0; k < count; k++) {
            const i = mem[k];
            qrot(_q, this.srcLocal[i * 3], this.srcLocal[i * 3 + 1], this.srcLocal[i * 3 + 2], dP, i * 3);
            dP[i * 3] += cl.C.x; dP[i * 3 + 1] += cl.C.y; dP[i * 3 + 2] += cl.C.z;
            this.state[i] = ST.TRANSIT;
            this.spin[i] = s * Math.PI * 2;
          }
          if (cl.t >= 0.55) {
            for (let k = 0; k < count; k++) {
              const i = mem[k];
              qrot(cl.tilt, this.srcLocal[i * 3], this.srcLocal[i * 3 + 1], this.srcLocal[i * 3 + 2], this.srcLocal, i * 3);
            }
            cl.C0 = null;
            cl.C1 = cl.C.clone();
            this.startCompact(cl);
          }
          break;
        }

        case 'compact': {
          const s = easeInOut(cl.t / 0.5);
          if (!cl.C1) cl.C1 = cl.C.clone();
          cl.C.copy(cl.C1).addScaledVector(cl.out, s * 0.1);
          cl.Q.copy(cl.Qc);
          for (let k = 0; k < count; k++) {
            const i = mem[k];
            const pk = this.podIdx[i];
            qrot(cl.Q, pod.p[pk * 3] * ps, pod.p[pk * 3 + 1] * ps, pod.p[pk * 3 + 2] * ps, tmp, 0);
            qrot(cl.Q, pod.n[pk * 3], pod.n[pk * 3 + 1], pod.n[pk * 3 + 2], tmpN, 0);
            dP[i * 3] = cl.C.x + lerp(this.srcLocal[i * 3], tmp[0], s);
            dP[i * 3 + 1] = cl.C.y + lerp(this.srcLocal[i * 3 + 1], tmp[1], s);
            dP[i * 3 + 2] = cl.C.z + lerp(this.srcLocal[i * 3 + 2], tmp[2], s);
            dN[i * 3] = lerp(dN[i * 3], tmpN[0], s);
            dN[i * 3 + 1] = lerp(dN[i * 3 + 1], tmpN[1], s);
            dN[i * 3 + 2] = lerp(dN[i * 3 + 2], tmpN[2], s);
            this.state[i] = ST.TRANSIT;
            this.spin[i] = Math.PI * 2 * (1 + s);
          }
          if (cl.t >= 0.5) {
            cl.C1 = null;
            if (cl.intent === 'swarm') {
              cl.phase = 'swarm';
              cl.V.copy(cl.out).multiplyScalar(0.6);
            } else this.startFly(cl);
          }
          break;
        }

        case 'fly':
        case 'swarm': {
          if (cl.phase === 'fly') {
            this.dstCentroid(cl.dst, cl.Cdst);
            cl.P3.copy(cl.Cdst).addScaledVector(cl.outDst, 0.25 + this.modSize * 5);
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
            cl.Q.slerp(_q2, 1 - Math.exp(-3.0 * dt));
          }
          for (let k = 0; k < count; k++) {
            const i = mem[k];
            const pk = this.podIdx[i];
            qrot(cl.Q, pod.p[pk * 3] * ps, pod.p[pk * 3 + 1] * ps, pod.p[pk * 3 + 2] * ps, dP, i * 3);
            qrot(cl.Q, pod.n[pk * 3], pod.n[pk * 3 + 1], pod.n[pk * 3 + 2], dN, i * 3);
            dP[i * 3] += cl.C.x; dP[i * 3 + 1] += cl.C.y; dP[i * 3 + 2] += cl.C.z;
            this.state[i] = ST.POD;
            this.spin[i] = 0;
          }
          break;
        }

        case 'deploy': {
          const s = easeInOut(cl.t / 0.5);
          this.dstCentroid(cl.dst, cl.Cdst);
          cl.C.copy(cl.Cdst).addScaledVector(cl.outDst, 0.25 + this.modSize * 5);
          cl.Q.copy(cl.Qd).slerp(_q2.identity(), s);
          for (let k = 0; k < count; k++) {
            const i = mem[k];
            const pk = this.podIdx[i];
            const sl = this.slot[i];
            qrot(cl.Q, pod.p[pk * 3] * ps, pod.p[pk * 3 + 1] * ps, pod.p[pk * 3 + 2] * ps, tmp, 0);
            qrot(cl.Q, pod.n[pk * 3], pod.n[pk * 3 + 1], pod.n[pk * 3 + 2], tmpN, 0);
            dP[i * 3] = cl.C.x + lerp(tmp[0], sp[sl * 3] - cl.Cdst.x, s);
            dP[i * 3 + 1] = cl.C.y + lerp(tmp[1], sp[sl * 3 + 1] - cl.Cdst.y, s);
            dP[i * 3 + 2] = cl.C.z + lerp(tmp[2], sp[sl * 3 + 2] - cl.Cdst.z, s);
            dN[i * 3] = lerp(tmpN[0], sn[sl * 3], s);
            dN[i * 3 + 1] = lerp(tmpN[1], sn[sl * 3 + 1], s);
            dN[i * 3 + 2] = lerp(tmpN[2], sn[sl * 3 + 2], s);
            this.state[i] = ST.TRANSIT;
            this.spin[i] = -s * Math.PI * 2;
          }
          if (cl.t >= 0.5) { cl.phase = 'dock'; cl.t = 0; }
          break;
        }

        case 'dock': {
          const s = easeOut(cl.t / 0.45);
          const off = (1 - s) * (0.25 + this.modSize * 5);
          for (let k = 0; k < count; k++) {
            const i = mem[k];
            const sl = this.slot[i];
            dP[i * 3] = sp[sl * 3] + cl.outDst.x * off;
            dP[i * 3 + 1] = sp[sl * 3 + 1] + cl.outDst.y * off;
            dP[i * 3 + 2] = sp[sl * 3 + 2] + cl.outDst.z * off;
            dN[i * 3] = sn[sl * 3]; dN[i * 3 + 1] = sn[sl * 3 + 1]; dN[i * 3 + 2] = sn[sl * 3 + 2];
            this.state[i] = s > 0.96 ? ST.DOCKED : ST.TRANSIT;
            this.spin[i] = 0;
          }
          if (cl.t >= 0.45) {
            cl.phase = 'docked';
            this.emit('dock', cl.id);
          }
          break;
        }

        case 'flow': {
          const isLattice = this.style === 'treillis';
          for (let k = 0; k < count; k++) {
            const i = mem[k];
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
            } else if (isLattice) {
              // Mouvement orthogonal par axes X → Z → Y (esprit pivots M-Blocks)
              const sx = this.flowS[i * 3], sy = this.flowS[i * 3 + 1], sz = this.flowS[i * 3 + 2];
              const ux = clamp(u * 3, 0, 1), uz = clamp(u * 3 - 1, 0, 1), uy = clamp(u * 3 - 2, 0, 1);
              dP[i * 3] = lerp(sx, tx, easeInOut(ux));
              dP[i * 3 + 2] = lerp(sz, tz, easeInOut(uz));
              dP[i * 3 + 1] = lerp(sy, ty, easeInOut(uy));
              this.state[i] = u >= 1 ? ST.DOCKED : u > 0 ? ST.FLOW : ST.TRANSIT;
              this.spin[i] = (ux > 0 && ux < 1) || (uy > 0 && uy < 1) || (uz > 0 && uz < 1) ? Math.PI * 2 * u : 0;
            } else {
              const e = easeInOut(u), v = 1 - e;
              const sx = this.flowS[i * 3], sy = this.flowS[i * 3 + 1], sz = this.flowS[i * 3 + 2];
              const cx = this.flowC[i * 3], cy = this.flowC[i * 3 + 1], cz = this.flowC[i * 3 + 2];
              dP[i * 3] = v * v * sx + 2 * v * e * cx + e * e * tx;
              dP[i * 3 + 1] = v * v * sy + 2 * v * e * cy + e * e * ty;
              dP[i * 3 + 2] = v * v * sz + 2 * v * e * cz + e * e * tz;
              this.state[i] = u >= 1 ? ST.DOCKED : u > 0 ? ST.FLOW : ST.TRANSIT;
              this.spin[i] = e * Math.PI * 3;
            }
            if (u > 0) {
              dN[i * 3] = sn[sl * 3]; dN[i * 3 + 1] = sn[sl * 3 + 1]; dN[i * 3 + 2] = sn[sl * 3 + 2];
            }
          }
          if (cl.t >= cl.dur) {
            cl.phase = 'docked';
            for (let k = 0; k < count; k++) {
              const i = mem[k];
              this.teleport[i] = 0;
              this.scale[i] = 1;
            }
          }
          break;
        }
      }
    }
  }

  boids(cl, dt) {
    const p = cl.C, v = cl.V;
    cl.orbitPhase += dt * 0.45;
    const ox = this.workOrigin.x, oz = this.workOrigin.z;
    const rx = p.x - ox, rz = p.z - oz;
    const r = Math.hypot(rx, rz) || 1;
    const tx = -rz / r, tz = rx / r;
    const speed = 1.05;
    const hT = cl.orbitH + Math.sin(cl.orbitPhase * 1.5 + cl.id) * 0.24;
    _v2.set(
      tx * speed + (rx / r) * (cl.orbitR - r) * 1.6,
      (hT - p.y) * 1.6,
      tz * speed + (rz / r) * (cl.orbitR - r) * 1.6,
    );
    for (const o of this.clusters) {
      if (o === cl || (o.phase !== 'swarm' && o.phase !== 'fly')) continue;
      const dx = p.x - o.C.x, dy = p.y - o.C.y, dz = p.z - o.C.z;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 < 0.25 && d2 > 1e-5) {
        const f = Math.min(2.2, ((0.25 - d2) / 0.25) * 1.8 / Math.sqrt(d2));
        _v2.x += dx * f; _v2.y += dy * f; _v2.z += dz * f;
      }
    }
    v.lerp(_v2, 1 - Math.exp(-2.2 * dt));
    p.addScaledVector(v, dt);
    if (p.y < this.floorY + 0.3) { p.y = this.floorY + 0.3; v.y = Math.abs(v.y); }
  }

  /** Applique les champs d'attraction/répulsion des mains et détecteurs aux modules proches. */
  applyHandFields(hands, time) {
    this.handOverride.fill(-1);
    if (!hands || this.mode === 'debris' || this.mode === 'rewind') return;

    for (const [sideIdx, side] of [[0, 'L'], [1, 'R']]) {
      const h = hands[side];
      if (!h || !h.active) continue;
      const g = h.stableGesture;
      if (g !== 'open' && g !== 'fist') continue;
      const px = h.target.x, py = h.target.y, pz = h.target.z;
      const r2 = g === 'open' ? 0.22 * 0.22 : 0.15 * 0.15;
      let rank = 0;
      for (let i = 0; i < this.N; i++) {
        if (this.handOverride[i] >= 0) continue;
        const o = i * 3;
        const dx = this.pos[o] - px, dy = this.pos[o + 1] - py, dz = this.pos[o + 2] - pz;
        const d2 = dx * dx + dy * dy + dz * dz;
        if (d2 > r2) continue;
        this.handOverride[i] = sideIdx;
        this.state[i] = ST.HAND;
        const a = time * 3.5 + i * 0.37;
        const rad = g === 'open' ? 0.08 + (rank % 7) * 0.012 : 0.045;
        this.dP[o] = px + Math.cos(a) * rad;
        this.dP[o + 1] = py + 0.06 + Math.sin(a * 0.7) * rad * 0.5;
        this.dP[o + 2] = pz + Math.sin(a) * rad;
        rank++;
      }
    }
  }

  /** Collision module-module par grille spatiale + évitement du corps humain. */
  resolveCollisions() {
    const N = this.N;
    const minD = this.modSize * 0.92;
    const minD2 = minD * minD;
    this.hash.build(this.pos, N, minD * 1.1);
    const pos = this.pos, vel = this.vel;

    for (let i = 0; i < N; i++) {
      // On évite de faire vibrer les modules déjà verrouillés en état cristallin stable
      const isStaticDocked = this.mode === 'docked' && this.free[i] <= 0 && this.handOverride[i] < 0;
      if (isStaticDocked) continue;
      const o = i * 3;
      const x = pos[o], y = pos[o + 1], z = pos[o + 2];
      this.hash.query(x, y, z, (j) => {
        if (j <= i) return;
        const jo = j * 3;
        const dx = x - pos[jo], dy = y - pos[jo + 1], dz = z - pos[jo + 2];
        const d2 = dx * dx + dy * dy + dz * dz;
        if (d2 < minD2 && d2 > 1e-8) {
          const d = Math.sqrt(d2);
          const push = (minD - d) * 0.45;
          const nx = dx / d, ny = dy / d, nz = dz / d;
          pos[o] += nx * push; pos[o + 1] += ny * push; pos[o + 2] += nz * push;
          pos[jo] -= nx * push; pos[jo + 1] -= ny * push; pos[jo + 2] -= nz * push;
          const rvx = vel[o] - vel[jo], rvy = vel[o + 1] - vel[jo + 1], rvz = vel[o + 2] - vel[jo + 2];
          const vn = rvx * nx + rvy * ny + rvz * nz;
          if (vn < 0) {
            const imp = vn * 0.35;
            vel[o] -= nx * imp; vel[o + 1] -= ny * imp; vel[o + 2] -= nz * imp;
            vel[jo] += nx * imp; vel[jo + 1] += ny * imp; vel[jo + 2] += nz * imp;
          }
        }
      });
    }

    // Évitement des capsules de l'opérateur humain
    if (this.bodyColliders.length) {
      for (let i = 0; i < N; i++) {
        if (this.handOverride[i] >= 0) continue;
        const o = i * 3;
        const px = pos[o], py = pos[o + 1], pz = pos[o + 2];
        for (const col of this.bodyColliders) {
          const abx = col.b.x - col.a.x, aby = col.b.y - col.a.y, abz = col.b.z - col.a.z;
          const ab2 = abx * abx + aby * aby + abz * abz || 1e-5;
          const t = clamp(((px - col.a.x) * abx + (py - col.a.y) * aby + (pz - col.a.z) * abz) / ab2, 0, 1);
          const cx = col.a.x + abx * t, cy = col.a.y + aby * t, cz = col.a.z + abz * t;
          const dx = px - cx, dy = py - cy, dz = pz - cz;
          const minR = col.r + this.modSize * 0.6;
          const d2 = dx * dx + dy * dy + dz * dz;
          if (d2 < minR * minR && d2 > 1e-8) {
            const d = Math.sqrt(d2);
            const f = (minR - d) / d;
            pos[o] += dx * f; pos[o + 1] += dy * f; pos[o + 2] += dz * f;
          }
        }
      }
    }
  }

  step(dt, hands = null) {
    if (dt <= 0 || !this.shape) return;
    this.t += dt;
    const N = this.N;

    if (this.mode === 'rewind') {
      this.stepRewind(dt);
      return;
    }

    this.shape.update(this.t);
    this.transformShapeToWorld();
    this.prevDP.set(this.dP.subarray(0, N * 3));
    this.computeDesired(dt);
    if (hands) this.applyHandFields(hands, this.t);
    if (this.modSizeTarget) this.modSize = lerp(this.modSize, this.modSizeTarget, 1 - Math.exp(-3 * dt));

    const sub = Math.max(1, Math.ceil(dt / (1 / 100)));
    const h = dt / sub;
    const k = 280, c = 2 * Math.sqrt(k);
    const amax = this.laws.inertia ? 18 : Infinity;
    const g = this.laws.gravity ? -9.8 : 0;
    const floor = this.floorY + this.modSize * 0.5;
    const debris = this.mode === 'debris';

    for (let i = 0; i < N; i++) {
      const o = i * 3;
      if (this.spawn[i] > 0) {
        this.spawn[i] = Math.max(0, this.spawn[i] - dt * 1.6);
        this.scale[i] = 1 - this.spawn[i];
      }
      if (this.heat[i] > 0) this.heat[i] = Math.max(0, this.heat[i] - dt * 0.7);
      if (this.teleport[i]) {
        this.pos[o] = this.dP[o]; this.pos[o + 1] = this.dP[o + 1]; this.pos[o + 2] = this.dP[o + 2];
        this.vel[o] = this.vel[o + 1] = this.vel[o + 2] = 0;
        continue;
      }

      let dvx = (this.dP[o] - this.prevDP[o]) / dt;
      let dvy = (this.dP[o + 1] - this.prevDP[o + 1]) / dt;
      let dvz = (this.dP[o + 2] - this.prevDP[o + 2]) / dt;
      const dvl = Math.hypot(dvx, dvy, dvz);
      if (dvl > 8) { const f = 8 / dvl; dvx *= f; dvy *= f; dvz *= f; }

      for (let s = 0; s < sub; s++) {
        if (this.free[i] > 0) {
          if (!debris) this.free[i] -= h;
          this.vel[o + 1] += g * h;
          if (!this.laws.gravity) {
            const drag = debris ? 0.6 : 2.5;
            this.vel[o] *= 1 - drag * h; this.vel[o + 1] *= 1 - drag * h; this.vel[o + 2] *= 1 - drag * h;
          }
          this.pos[o] += this.vel[o] * h; this.pos[o + 1] += this.vel[o + 1] * h; this.pos[o + 2] += this.vel[o + 2] * h;
          if (this.laws.gravity && this.pos[o + 1] < floor) {
            this.pos[o + 1] = floor;
            if (this.vel[o + 1] < 0) this.vel[o + 1] *= -0.35;
            this.vel[o] *= 0.84; this.vel[o + 2] *= 0.84;
            this.angv[o] *= 0.8; this.angv[o + 1] *= 0.8; this.angv[o + 2] *= 0.8;
          }
          if (this.free[i] <= 0 && !debris) this.heat[i] = Math.max(this.heat[i], 0.65);
        } else {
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

    if (this.collisions) this.resolveCollisions();
    this.updateOrientations(dt);

    if (this.dying) {
      this.dying.t += dt;
      const s = 1 - clamp(this.dying.t / 0.45, 0, 1);
      for (let i = this.dying.from; i < this.dying.to; i++) this.scale[i] = s;
      if (s <= 0) { this.dying = null; this.renderN = this.N; }
    }

    if (debris) this.recordFrame();
    if (this.mode === 'transition' && this.clusters.every((cl) => cl.phase === 'docked')) {
      this.mode = 'docked';
      this.updateSlotOwner();
      this.renderN = this.N;
      this.refreshStructureStats();
      this.emit('done', this.shape.def.name);
    } else if (this.mode === 'transition' && this.clusters.every((cl) => cl.phase === 'swarm')) {
      this.mode = 'swarm';
      this.emit('info', 'Essaim autonome en patrouille');
    }
  }

  updateOrientations(dt) {
    const N = this.N;
    const qa = this.quat;
    const rate = 1 - Math.exp(-15 * dt);
    const q = _q, t = _q2;
    const latticeSnap = this.latticeLock && this.mode === 'docked';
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
      } else if (latticeSnap) {
        t.set(0, 0, 0, 1);
        q.slerp(t, rate);
      } else {
        _v.set(this.dN[o], this.dN[o + 1], this.dN[o + 2]);
        if (_v.lengthSq() < 1e-6) _v.set(0, 1, 0);
        _v.normalize();
        t.setFromUnitVectors(Z, _v);
        if (this.spin[i]) t.multiply(_qs.setFromAxisAngle(Z, this.spin[i]));
        if (q.dot(t) < 0) t.set(-t.x, -t.y, -t.z, -t.w);
        q.slerp(t, rate);
      }
      q.normalize();
      qa[o4] = q.x; qa[o4 + 1] = q.y; qa[o4 + 2] = q.z; qa[o4 + 3] = q.w;
    }
  }

  stepRewind(dt) {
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
      this.transformShapeToWorld();
      this.computeDesired(0);
      this.prevDP.set(this.dP.subarray(0, this.N * 3));
      this.emit('done', this.shape.def.name + ' (reconstruit)');
    }
  }

  stats() {
    const N = this.N;
    let near = 0, energy = 0, free = 0;
    const sp = this.worldShapeP;
    const tol = (Math.max(0.02, this.modSize * 0.85)) ** 2;
    for (let i = 0; i < N; i++) {
      const s = this.slot[i];
      const dx = this.pos[i * 3] - sp[s * 3], dy = this.pos[i * 3 + 1] - sp[s * 3 + 1], dz = this.pos[i * 3 + 2] - sp[s * 3 + 2];
      if (dx * dx + dy * dy + dz * dz < tol) near++;
      energy += 0.5 * (this.vel[i * 3] ** 2 + this.vel[i * 3 + 1] ** 2 + this.vel[i * 3 + 2] ** 2);
      if (this.free[i] > 0) free++;
    }
    const phases = {};
    for (const cl of this.clusters) phases[cl.phase] = (phases[cl.phase] || 0) + 1;
    return { N, K: this.K, m: this.m, convergence: N ? near / N : 0, energy, free, phases, mode: this.mode, structure: this.structureStats };
  }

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
