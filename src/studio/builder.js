// Éditeur structurel 3D sur treillis cubique (Modélisation, Sous-machines & Réalisation) :
// - Grille cubique réelle (Nœud-Ω face-à-face)
// - Raycasting exact sur les faces des blocs (compatible souris et pointeur index webcam)
// - Symétries X/Y/Z, peinture de sous-machines, historique Annuler/Rétablir
// - Gabarits structurels prêts à modifier + import depuis n'importe quelle forme du catalogue

import * as THREE from 'three';
import { shapeFromBuffers } from '../core/shapes.js';
import { snapToLattice, analyzeStructure } from '../core/structure.js';
import { neighbourBonds } from '../core/util.js';

const keyOf = (gx, gy, gz) => `${gx},${gy},${gz}`;
const DIRS = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];

export class VoxelBuilder {
  constructor(step = 0.65) {
    this.step = step;
    this.voxels = new Map(); // key -> { gx, gy, gz, cluster }
    this.mirror = { x: false, y: false, z: false };
    this.activeCluster = 0;
    this.undoStack = [];
    this.redoStack = [];
    this.loadPreset('chassis');
  }

  _snapshot() {
    const arr = [];
    for (const v of this.voxels.values()) arr.push([v.gx, v.gy, v.gz, v.cluster]);
    return arr;
  }

  _restore(arr) {
    this.voxels.clear();
    for (const [gx, gy, gz, cluster] of arr) {
      this.voxels.set(keyOf(gx, gy, gz), { gx, gy, gz, cluster });
    }
  }

  pushUndo() {
    this.undoStack.push(this._snapshot());
    if (this.undoStack.length > 40) this.undoStack.shift();
    this.redoStack.length = 0;
  }

  undo() {
    if (!this.undoStack.length) return false;
    this.redoStack.push(this._snapshot());
    this._restore(this.undoStack.pop());
    return true;
  }

  redo() {
    if (!this.redoStack.length) return false;
    this.undoStack.push(this._snapshot());
    this._restore(this.redoStack.pop());
    return true;
  }

  _mirrorCoords(gx, gy, gz) {
    const xs = this.mirror.x && gx !== 0 ? [gx, -gx] : [gx];
    const ys = this.mirror.y && gy !== 0 ? [gy, -gy] : [gy];
    const zs = this.mirror.z && gz !== 0 ? [gz, -gz] : [gz];
    const out = [];
    for (const x of xs) for (const y of ys) for (const z of zs) out.push([x, y, z]);
    return out;
  }

  add(gx, gy, gz, cluster = this.activeCluster) {
    this.pushUndo();
    for (const [x, y, z] of this._mirrorCoords(gx, gy, gz)) {
      this.voxels.set(keyOf(x, y, z), { gx: x, gy: y, gz: z, cluster });
    }
    return this.voxels.size;
  }

  remove(gx, gy, gz) {
    if (this.voxels.size <= 1) return false;
    this.pushUndo();
    for (const [x, y, z] of this._mirrorCoords(gx, gy, gz)) {
      if (this.voxels.size <= 1) break;
      this.voxels.delete(keyOf(x, y, z));
    }
    return true;
  }

  paint(gx, gy, gz, cluster = this.activeCluster) {
    this.pushUndo();
    for (const [x, y, z] of this._mirrorCoords(gx, gy, gz)) {
      const v = this.voxels.get(keyOf(x, y, z));
      if (v) v.cluster = cluster;
    }
  }

  loadPreset(name) {
    this.pushUndo();
    this.voxels.clear();
    const put = (x, y, z, c = 0) => this.voxels.set(keyOf(x, y, z), { gx: x, gy: y, gz: z, cluster: c });

    if (name === 'chassis') {
      // Châssis drone quadri-rotor modulaire structuré
      for (let x = -2; x <= 2; x++) for (let z = -2; z <= 2; z++) put(x, 0, z, 0);
      for (let x = -1; x <= 1; x++) for (let z = -1; z <= 1; z++) put(x, 1, z, 0);
      const arms = [[1, 1, 1], [-1, 1, 2], [1, -1, 3], [-1, -1, 4]];
      for (const [sx, sz, c] of arms) {
        for (let k = 3; k <= 6; k++) put(sx * k, 0, sz * k, c);
        // nacelle moteur + rotor
        for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
          if (Math.abs(dx) + Math.abs(dz) <= 1) put(sx * 6 + dx, 1, sz * 6 + dz, c + 4);
        }
        for (let r = -2; r <= 2; r++) {
          put(sx * 6 + r, 2, sz * 6, c + 4);
          put(sx * 6, 2, sz * 6 + r, c + 4);
        }
      }
    } else if (name === 'exo-pack') {
      // Exosquelette dorsal + ailettes articulées
      for (let y = -4; y <= 4; y++) {
        for (let x = -1; x <= 1; x++) put(x, y, 0, 0);
      }
      for (let x = -2; x <= 2; x++) for (let y = 1; y <= 3; y++) put(x, y, 1, 1);
      for (const sx of [-1, 1]) {
        const c = sx > 0 ? 2 : 3;
        for (let k = 2; k <= 7; k++) {
          put(sx * k, 2 + Math.floor(k / 3), -1, c);
          put(sx * k, 1 + Math.floor(k / 3), -1, c);
        }
      }
    } else if (name === 'bridge') {
      // Pont treillis spatial
      for (let x = -8; x <= 8; x++) {
        for (let z = -2; z <= 2; z++) put(x, -1, z, Math.floor((x + 8) / 3) % 8);
        if (Math.abs(x) % 2 === 0) {
          put(x, 0, -2, 6); put(x, 0, 2, 6);
          put(x, 1, -2, 6); put(x, 1, 2, 6);
        }
        put(x, 2, -2, 7); put(x, 2, 2, 7);
      }
      for (let x = -8; x <= 8; x += 2) {
        for (let z = -2; z <= 2; z++) put(x, 2, z, 7);
      }
    } else {
      // Cube structurel creux (arêtes + noyau)
      const R = 4;
      for (let x = -R; x <= R; x++) {
        for (let y = -R; y <= R; y++) {
          for (let z = -R; z <= R; z++) {
            const edges = (Math.abs(x) === R ? 1 : 0) + (Math.abs(y) === R ? 1 : 0) + (Math.abs(z) === R ? 1 : 0);
            if (edges >= 2) put(x, y, z, (Math.abs(x) + Math.abs(y) + Math.abs(z)) % 8);
          }
        }
      }
    }
    return this.voxels.size;
  }

  /** Importe une Shape existante dans l'éditeur en la quantifiant sur le treillis cubique. */
  importFromShape(shape, K = 8) {
    this.pushUndo();
    this.voxels.clear();
    const snapped = snapToLattice(shape.base, shape.N, shape.spacing);
    const { labels } = shape.clusters(K);
    this.step = shape.spacing;
    for (let i = 0; i < shape.N; i++) {
      const gx = snapped.grid[i * 3], gy = snapped.grid[i * 3 + 1], gz = snapped.grid[i * 3 + 2];
      this.voxels.set(keyOf(gx, gy, gz), { gx, gy, gz, cluster: labels[i] % K });
    }
    return this.voxels.size;
  }

  /** Raycast exact rayon-boîtes sur l'ensemble des modules de l'éditeur. */
  raycast(ray, workOrigin, workQuat, workScale) {
    const invQ = workQuat.clone().invert();
    const ro = ray.origin.clone().sub(workOrigin).applyQuaternion(invQ).divideScalar(workScale);
    const rd = ray.direction.clone().applyQuaternion(invQ).normalize();
    const half = this.step * 0.48;

    let bestT = Infinity;
    let bestHit = null;

    for (const v of this.voxels.values()) {
      const cx = v.gx * this.step, cy = v.gy * this.step, cz = v.gz * this.step;
      const minX = cx - half, maxX = cx + half;
      const minY = cy - half, maxY = cy + half;
      const minZ = cz - half, maxZ = cz + half;

      let tmin = -Infinity, tmax = Infinity;
      let hitAxis = -1, hitSign = 0;

      const axes = [[ro.x, rd.x, minX, maxX, 0], [ro.y, rd.y, minY, maxY, 1], [ro.z, rd.z, minZ, maxZ, 2]];
      let missed = false;
      for (const [o, d, mn, mx, ax] of axes) {
        if (Math.abs(d) < 1e-8) {
          if (o < mn || o > mx) { missed = true; break; }
        } else {
          let t1 = (mn - o) / d;
          let t2 = (mx - o) / d;
          let s = -1;
          if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; s = 1; }
          if (t1 > tmin) { tmin = t1; hitAxis = ax; hitSign = s; }
          if (t2 < tmax) tmax = t2;
          if (tmin > tmax) { missed = true; break; }
        }
      }
      if (!missed && tmin > 0 && tmin < bestT) {
        bestT = tmin;
        const normal = [0, 0, 0];
        if (hitAxis >= 0) normal[hitAxis] = hitSign;
        bestHit = { gx: v.gx, gy: v.gy, gz: v.gz, cluster: v.cluster, normal, dist: tmin };
      }
    }

    // Si aucun voxel touché, intersection avec le plan horizontal y=0 de l'objet
    if (!bestHit && Math.abs(rd.y) > 1e-4) {
      const t = -ro.y / rd.y;
      if (t > 0 && t < 80) {
        const hx = ro.x + rd.x * t, hz = ro.z + rd.z * t;
        const gx = Math.round(hx / this.step), gz = Math.round(hz / this.step);
        if (Math.abs(gx) <= 14 && Math.abs(gz) <= 14) {
          bestHit = { gx, gy: -1, gz, cluster: this.activeCluster, normal: [0, 1, 0], onFloor: true, dist: t };
        }
      }
    }

    return bestHit;
  }

  /** Compile les voxels en une Shape prête pour la simulation + analyse structurelle. */
  toShape(K = 8, name = 'Structure personnalisée') {
    const list = Array.from(this.voxels.values());
    const N = list.length;
    const p = new Float32Array(N * 3);
    const n = new Float32Array(N * 3);
    const tag = new Int16Array(N);
    const labels = new Int16Array(N);
    const indexByKey = new Map();

    list.forEach((v, i) => {
      p[i * 3] = v.gx * this.step;
      p[i * 3 + 1] = v.gy * this.step;
      p[i * 3 + 2] = v.gz * this.step;
      n[i * 3] = 0; n[i * 3 + 1] = 1; n[i * 3 + 2] = 0;
      labels[i] = Math.abs(v.cluster) % K;
      tag[i] = labels[i];
      indexByKey.set(keyOf(v.gx, v.gy, v.gz), i);
    });

    const pairs = [];
    list.forEach((v, i) => {
      for (const [dx, dy, dz] of DIRS) {
        const j = indexByKey.get(keyOf(v.gx + dx, v.gy + dy, v.gz + dz));
        if (j !== undefined) pairs.push(i, j);
      }
    });
    const bonds = pairs.length ? new Uint32Array(pairs) : neighbourBonds(p, N, this.step * 1.5, 4);

    // Centroïdes des K sous-machines
    const centroids = new Float32Array(K * 3);
    const counts = new Int32Array(K);
    for (let i = 0; i < N; i++) {
      const c = labels[i];
      counts[c]++;
      centroids[c * 3] += p[i * 3];
      centroids[c * 3 + 1] += p[i * 3 + 1];
      centroids[c * 3 + 2] += p[i * 3 + 2];
    }
    for (let c = 0; c < K; c++) {
      if (counts[c] > 0) {
        centroids[c * 3] /= counts[c];
        centroids[c * 3 + 1] /= counts[c];
        centroids[c * 3 + 2] /= counts[c];
      }
    }

    const def = {
      id: `custom-cad-${Date.now()}`,
      cat: 'custom',
      name,
      desc: `Assemblage modulaire de ${N} Nœuds-Ω (${(bonds.length / 2)} liaisons EPM).`,
      rawVoxels: true,
    };

    const shape = shapeFromBuffers(def, {
      N, K, spacing: this.step, p, n, tag, bonds, labels, centroids,
    });
    shape.latticeApplied = true;
    shape.analysis = analyzeStructure(p, N, bonds, this.step);
    return shape;
  }
}
