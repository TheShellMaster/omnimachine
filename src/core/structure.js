// Analyse structurelle, treillis modulaire (Nœud-Ω face-à-face) et exports de réalisation (Blueprint JSON, STL binaire, OBJ).
// Sans dépendance à Three.js (partageable entre navigateur, Worker et serveur).

import { neighbourBonds } from './util.js';

export const MODULE_EDGE_MM = 40; // arête physique d'un module Nœud-Ω macro v1 (40 mm)
export const MODULE_MASS_KG = 0.11; // masse estimée par module (110 g)

/**
 * Quantifie des positions 3D sur un treillis cubique sans doublons (liaison face-à-face).
 * Si deux points tombent dans la même case, cherche la case voisine libre la plus proche.
 */
export function snapToLattice(pos, N, step) {
  const out = new Float32Array(N * 3);
  const grid = new Int32Array(N * 3);
  const occupied = new Set();
  const inv = 1 / Math.max(1e-4, step);
  const key = (ix, iy, iz) => `${ix},${iy},${iz}`;

  for (let i = 0; i < N; i++) {
    const o = i * 3;
    const gx = Math.round(pos[o] * inv);
    const gy = Math.round(pos[o + 1] * inv);
    const gz = Math.round(pos[o + 2] * inv);

    let fx = gx, fy = gy, fz = gz;
    let found = false;
    if (!occupied.has(key(fx, fy, fz))) {
      found = true;
    } else {
      // Spirale de recherche locale sur les coquilles cubiques
      for (let r = 1; r <= 6 && !found; r++) {
        let bestD2 = 1e9;
        for (let dx = -r; dx <= r; dx++) {
          for (let dy = -r; dy <= r; dy++) {
            for (let dz = -r; dz <= r; dz++) {
              if (Math.max(Math.abs(dx), Math.abs(dy), Math.abs(dz)) !== r) continue;
              const kx = gx + dx, ky = gy + dy, kz = gz + dz;
              if (occupied.has(key(kx, ky, kz))) continue;
              const d2 = dx * dx + dy * dy + dz * dz;
              if (d2 < bestD2) {
                bestD2 = d2;
                fx = kx; fy = ky; fz = kz;
                found = true;
              }
            }
          }
        }
      }
    }
    occupied.add(key(fx, fy, fz));
    grid[o] = fx; grid[o + 1] = fy; grid[o + 2] = fz;
    out[o] = fx * step; out[o + 1] = fy * step; out[o + 2] = fz * step;
  }

  // Liaisons face-à-face (6-connexité sur le treillis) + fallback voisinage si besoin
  const indexByKey = new Map();
  for (let i = 0; i < N; i++) {
    indexByKey.set(key(grid[i * 3], grid[i * 3 + 1], grid[i * 3 + 2]), i);
  }
  const pairs = [];
  const DIRS = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  for (let i = 0; i < N; i++) {
    const gx = grid[i * 3], gy = grid[i * 3 + 1], gz = grid[i * 3 + 2];
    for (const [dx, dy, dz] of DIRS) {
      const j = indexByKey.get(key(gx + dx, gy + dy, gz + dz));
      if (j !== undefined) pairs.push(i, j);
    }
  }
  const bonds = pairs.length >= N * 0.5 ? new Uint32Array(pairs) : neighbourBonds(out, N, step * 1.65, 4);
  return { pos: out, grid, bonds, step };
}

/**
 * Analyse structurelle complète : composantes connexes, modules isolés,
 * intégrité, centre de gravité, dimensions et bilan physique.
 */
export function analyzeStructure(pos, N, bonds, modSize = 0.5) {
  if (!N) {
    return {
      N: 0, bondCount: 0, components: 0, largestComponent: 0,
      isolated: 0, integrity: 0, com: [0, 0, 0],
      dimsMm: [0, 0, 0], massKg: 0, epmLocks: 0, avgDegree: 0,
    };
  }

  // Liste d'adjacence rapide
  const deg = new Int32Array(N);
  for (let k = 0; k < bonds.length; k++) {
    if (bonds[k] < N) deg[bonds[k]]++;
  }
  const start = new Int32Array(N + 1);
  for (let i = 0; i < N; i++) start[i + 1] = start[i] + deg[i];
  const adj = new Int32Array(start[N]);
  const fill = start.slice(0, N);
  for (let k = 0; k < bonds.length; k += 2) {
    const a = bonds[k], b = bonds[k + 1];
    if (a < N && b < N) {
      adj[fill[a]++] = b;
      adj[fill[b]++] = a;
    }
  }

  // BFS des composantes connexes
  const vis = new Uint8Array(N);
  const queue = new Int32Array(N);
  let components = 0, largest = 0, isolated = 0;
  for (let i = 0; i < N; i++) {
    if (deg[i] === 0) isolated++;
    if (vis[i]) continue;
    components++;
    let qh = 0, qt = 0;
    queue[qt++] = i;
    vis[i] = 1;
    while (qh < qt) {
      const u = queue[qh++];
      for (let e = start[u]; e < start[u + 1]; e++) {
        const v = adj[e];
        if (!vis[v]) { vis[v] = 1; queue[qt++] = v; }
      }
    }
    if (qt > largest) largest = qt;
  }

  // Centre de masse & boîte englobante
  let cx = 0, cy = 0, cz = 0;
  let minx = 1e9, miny = 1e9, minz = 1e9, maxx = -1e9, maxy = -1e9, maxz = -1e9;
  for (let i = 0; i < N; i++) {
    const x = pos[i * 3], y = pos[i * 3 + 1], z = pos[i * 3 + 2];
    cx += x; cy += y; cz += z;
    if (x < minx) minx = x; if (x > maxx) maxx = x;
    if (y < miny) miny = y; if (y > maxy) maxy = y;
    if (z < minz) minz = z; if (z > maxz) maxz = z;
  }
  const scaleMm = MODULE_EDGE_MM / Math.max(1e-4, modSize);
  const bondPairs = bonds.length >> 1;
  const integrity = Math.max(0, Math.min(1, (largest / N) * (1 - 0.15 * Math.min(1, isolated / Math.max(1, N * 0.25)))));

  return {
    N,
    bondCount: bondPairs,
    components,
    largestComponent: largest,
    isolated,
    integrity,
    com: [cx / N, cy / N, cz / N],
    dimsMm: [
      Math.round((maxx - minx + modSize) * scaleMm),
      Math.round((maxy - miny + modSize) * scaleMm),
      Math.round((maxz - minz + modSize) * scaleMm),
    ],
    massKg: +(N * MODULE_MASS_KG).toFixed(2),
    epmLocks: bondPairs * 4,
    avgDegree: +((bonds.length) / N).toFixed(2),
  };
}

/**
 * Exporte un plan d'assemblage complet (Blueprint JSON) prêt pour la réalisation matérielle.
 */
export function exportBlueprintJSON({ name, pos, quat, cluster, bonds, modSize, actuators = [] }) {
  const N = Math.floor(pos.length / 3);
  const analysis = analyzeStructure(pos, N, bonds, modSize);
  const scaleMm = MODULE_EDGE_MM / Math.max(1e-4, modSize);
  const modules = new Array(N);
  for (let i = 0; i < N; i++) {
    modules[i] = {
      id: i,
      cluster: cluster ? cluster[i] : 0,
      posMm: [
        +(pos[i * 3] * scaleMm).toFixed(2),
        +(pos[i * 3 + 1] * scaleMm).toFixed(2),
        +(pos[i * 3 + 2] * scaleMm).toFixed(2),
      ],
      quat: quat ? [
        +quat[i * 4].toFixed(4),
        +quat[i * 4 + 1].toFixed(4),
        +quat[i * 4 + 2].toFixed(4),
        +quat[i * 4 + 3].toFixed(4),
      ] : [0, 0, 0, 1],
    };
  }
  const bondList = [];
  for (let k = 0; k < bonds.length; k += 2) bondList.push([bonds[k], bonds[k + 1]]);
  return JSON.stringify({
    format: 'omnimachine-blueprint-v2',
    name: name || 'Structure-Omega',
    createdAt: new Date().toISOString(),
    moduleSpec: { type: 'Noeud-Omega', edgeMm: MODULE_EDGE_MM, massKg: MODULE_MASS_KG, epmPerFace: 4 },
    summary: analysis,
    actuators,
    modules,
    bonds: bondList,
  }, null, 2);
}

// 12 triangles d'un cube unitaire [-0.5, 0.5]^3 avec normales
const CUBE_FACES = [
  // +X
  { n: [1, 0, 0], v: [[0.5, -0.5, -0.5], [0.5, 0.5, -0.5], [0.5, 0.5, 0.5], [0.5, -0.5, 0.5]] },
  // -X
  { n: [-1, 0, 0], v: [[-0.5, -0.5, 0.5], [-0.5, 0.5, 0.5], [-0.5, 0.5, -0.5], [-0.5, -0.5, -0.5]] },
  // +Y
  { n: [0, 1, 0], v: [[-0.5, 0.5, -0.5], [-0.5, 0.5, 0.5], [0.5, 0.5, 0.5], [0.5, 0.5, -0.5]] },
  // -Y
  { n: [0, -1, 0], v: [[-0.5, -0.5, 0.5], [-0.5, -0.5, -0.5], [0.5, -0.5, -0.5], [0.5, -0.5, 0.5]] },
  // +Z
  { n: [0, 0, 1], v: [[-0.5, -0.5, 0.5], [0.5, -0.5, 0.5], [0.5, 0.5, 0.5], [-0.5, 0.5, 0.5]] },
  // -Z
  { n: [0, 0, -1], v: [[0.5, -0.5, -0.5], [-0.5, -0.5, -0.5], [-0.5, 0.5, -0.5], [0.5, 0.5, -0.5]] },
];

function rotVecQ(q, v) {
  const qx = q[0], qy = q[1], qz = q[2], qw = q[3];
  const x = v[0], y = v[1], z = v[2];
  const tx = 2 * (qy * z - qz * y), ty = 2 * (qz * x - qx * z), tz = 2 * (qx * y - qy * x);
  return [
    x + qw * tx + (qy * tz - qz * ty),
    y + qw * ty + (qz * tx - qx * tz),
    z + qw * tz + (qx * ty - qy * tx),
  ];
}

/**
 * Génère un fichier STL binaire (en millimètres réels) à partir des modules assemblés.
 */
export function exportBinarySTL(pos, quat, modSize) {
  const N = Math.floor(pos.length / 3);
  const triCount = N * 12;
  const buf = new ArrayBuffer(84 + triCount * 50);
  const dv = new DataView(buf);
  const header = 'OMNIMACHINE NOEUD-OMEGA BINARY STL';
  for (let i = 0; i < header.length; i++) dv.setUint8(i, header.charCodeAt(i));
  dv.setUint32(80, triCount, true);

  const scaleMm = MODULE_EDGE_MM / Math.max(1e-4, modSize);
  const cubeSize = MODULE_EDGE_MM * 0.94;
  let off = 84;
  const q = [0, 0, 0, 1];
  for (let i = 0; i < N; i++) {
    const px = pos[i * 3] * scaleMm;
    const py = pos[i * 3 + 1] * scaleMm;
    const pz = pos[i * 3 + 2] * scaleMm;
    if (quat) {
      q[0] = quat[i * 4]; q[1] = quat[i * 4 + 1]; q[2] = quat[i * 4 + 2]; q[3] = quat[i * 4 + 3];
    }
    for (const f of CUBE_FACES) {
      const n = rotVecQ(q, f.n);
      const p0 = rotVecQ(q, f.v[0]);
      const p1 = rotVecQ(q, f.v[1]);
      const p2 = rotVecQ(q, f.v[2]);
      const p3 = rotVecQ(q, f.v[3]);
      for (const tri of [[p0, p1, p2], [p0, p2, p3]]) {
        dv.setFloat32(off, n[0], true);
        dv.setFloat32(off + 4, n[1], true);
        dv.setFloat32(off + 8, n[2], true);
        for (let k = 0; k < 3; k++) {
          const vo = off + 12 + k * 12;
          dv.setFloat32(vo, px + tri[k][0] * cubeSize, true);
          dv.setFloat32(vo + 4, py + tri[k][1] * cubeSize, true);
          dv.setFloat32(vo + 8, pz + tri[k][2] * cubeSize, true);
        }
        dv.setUint16(off + 48, 0, true);
        off += 50;
      }
    }
  }
  return new Uint8Array(buf);
}
