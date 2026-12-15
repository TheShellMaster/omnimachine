// Outils numériques optimisés : aléatoire déterministe, grille spatiale sans allocations,
// échantillonnage FPS, regroupement équilibré rapide, appariement glouton.

export function rng(seed = 1) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
export const lerp = (a, b, t) => a + (b - a) * t;
export const smoothstep = (t) => {
  t = clamp(t, 0, 1);
  return t * t * (3 - 2 * t);
};
export const easeInOut = (t) => {
  t = clamp(t, 0, 1);
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
};
export const easeOut = (t) => 1 - Math.pow(1 - clamp(t, 0, 1), 3);
export const easeIn = (t) => Math.pow(clamp(t, 0, 1), 3);

/**
 * Échantillonnage par point le plus éloigné (3D) : choisit N indices parmi M candidats
 * pour obtenir une couverture uniforme de la surface.
 */
export function farthestPoints3(cand, M, N, rand) {
  const out = new Int32Array(N);
  if (M === 0) return out;
  const d = new Float32Array(M).fill(1e30);
  let cur = (rand() * M) | 0;
  for (let k = 0; k < N; k++) {
    out[k] = cur;
    if (k >= M - 1) {
      for (let r = k + 1; r < N; r++) out[r] = (rand() * M) | 0;
      break;
    }
    const ox = cand[cur * 3], oy = cand[cur * 3 + 1], oz = cand[cur * 3 + 2];
    let best = -1, bi = 0;
    for (let i = 0; i < M; i++) {
      const b = i * 3;
      const dx = cand[b] - ox, dy = cand[b + 1] - oy, dz = cand[b + 2] - oz;
      const s = dx * dx + dy * dy + dz * dz;
      const di = s < d[i] ? (d[i] = s) : d[i];
      if (di > best) { best = di; bi = i; }
    }
    cur = bi;
  }
  return out;
}

export function farthestPoints4(cand, M, N, rand) {
  const out = new Int32Array(N);
  if (M === 0) return out;
  const d = new Float32Array(M).fill(1e30);
  let cur = (rand() * M) | 0;
  for (let k = 0; k < N; k++) {
    out[k] = cur;
    if (k >= M - 1) {
      for (let r = k + 1; r < N; r++) out[r] = (rand() * M) | 0;
      break;
    }
    const o = cur * 4;
    const ox = cand[o], oy = cand[o + 1], oz = cand[o + 2], ow = cand[o + 3];
    let best = -1, bi = 0;
    for (let i = 0; i < M; i++) {
      const b = i * 4;
      const dx = cand[b] - ox, dy = cand[b + 1] - oy, dz = cand[b + 2] - oz, dw = cand[b + 3] - ow;
      const s = dx * dx + dy * dy + dz * dz + dw * dw;
      const di = s < d[i] ? (d[i] = s) : d[i];
      if (di > best) { best = di; bi = i; }
    }
    cur = bi;
  }
  return out;
}

/**
 * Grille spatiale par table de hachage en tableaux typés (zéro allocation GC par image).
 * Utilisée pour les collisions module-module, le picking et les liaisons.
 */
export class FastSpatialHash {
  constructor(maxN, tableSize = 16384) {
    // tableSize doit être une puissance de 2
    this.mask = tableSize - 1;
    this.head = new Int32Array(tableSize).fill(-1);
    this.next = new Int32Array(maxN).fill(-1);
    this.cellX = new Int32Array(maxN);
    this.cellY = new Int32Array(maxN);
    this.cellZ = new Int32Array(maxN);
    this.invH = 1;
  }

  _hash(ix, iy, iz) {
    return ((Math.imul(ix, 73856093) ^ Math.imul(iy, 19349663) ^ Math.imul(iz, 83492791)) & this.mask);
  }

  build(pos, N, cellSize) {
    this.head.fill(-1);
    const invH = (this.invH = 1 / Math.max(1e-4, cellSize));
    const head = this.head, next = this.next;
    const cx = this.cellX, cy = this.cellY, cz = this.cellZ;
    for (let i = 0; i < N; i++) {
      const o = i * 3;
      const ix = Math.floor(pos[o] * invH);
      const iy = Math.floor(pos[o + 1] * invH);
      const iz = Math.floor(pos[o + 2] * invH);
      cx[i] = ix; cy[i] = iy; cz[i] = iz;
      const h = this._hash(ix, iy, iz);
      next[i] = head[h];
      head[h] = i;
    }
  }

  /** Appelle cb(j) pour chaque voisin potentiel dans les 27 cellules autour de (x, y, z). */
  query(x, y, z, cb) {
    const invH = this.invH;
    const ix = Math.floor(x * invH);
    const iy = Math.floor(y * invH);
    const iz = Math.floor(z * invH);
    const head = this.head, next = this.next;
    const cx = this.cellX, cy = this.cellY, cz = this.cellZ;
    for (let dx = -1; dx <= 1; dx++) {
      const gx = ix + dx;
      for (let dy = -1; dy <= 1; dy++) {
        const gy = iy + dy;
        for (let dz = -1; dz <= 1; dz++) {
          const gz = iz + dz;
          let j = head[this._hash(gx, gy, gz)];
          while (j >= 0) {
            if (cx[j] === gx && cy[j] === gy && cz[j] === gz) cb(j);
            j = next[j];
          }
        }
      }
    }
  }
}

/** Grille spatiale générique par Map (utilisée pour des insertions/suppressions ponctuelles). */
export class SpatialGrid {
  constructor(h) {
    this.h = h;
    this.map = new Map();
  }
  key(ix, iy, iz) {
    return (ix + 512) + (iy + 512) * 1024 + (iz + 512) * 1048576;
  }
  insert(i, x, y, z) {
    const k = this.key(Math.floor(x / this.h), Math.floor(y / this.h), Math.floor(z / this.h));
    let a = this.map.get(k);
    if (!a) this.map.set(k, (a = []));
    a.push(i);
  }
  cell(ix, iy, iz) {
    return this.map.get(this.key(ix, iy, iz));
  }
}

/** Distance médiane au plus proche voisin (estimée sur un sous-échantillon). */
export function medianSpacing(p, N, rand) {
  if (N <= 1) return 0.5;
  const S = Math.min(N, 200);
  const ds = [];
  for (let s = 0; s < S; s++) {
    const i = (rand() * N) | 0;
    const x = p[i * 3], y = p[i * 3 + 1], z = p[i * 3 + 2];
    let best = 1e30;
    for (let j = 0; j < N; j++) {
      if (j === i) continue;
      const dx = p[j * 3] - x, dy = p[j * 3 + 1] - y, dz = p[j * 3 + 2] - z;
      const d = dx * dx + dy * dy + dz * dz;
      if (d < best && d > 1e-10) best = d;
    }
    ds.push(Math.sqrt(best));
  }
  ds.sort((a, b) => a - b);
  return ds[ds.length >> 1] || 0.5;
}

/** Liaisons entre voisins proches : jusqu'à `k` voisins à moins de `maxD`. */
export function neighbourBonds(p, N, maxD, k = 3) {
  const g = new SpatialGrid(maxD);
  for (let i = 0; i < N; i++) g.insert(i, p[i * 3], p[i * 3 + 1], p[i * 3 + 2]);
  const seen = new Set();
  const pairs = [];
  const md2 = maxD * maxD;
  const cand = [];
  for (let i = 0; i < N; i++) {
    const x = p[i * 3], y = p[i * 3 + 1], z = p[i * 3 + 2];
    const ix = Math.floor(x / maxD), iy = Math.floor(y / maxD), iz = Math.floor(z / maxD);
    cand.length = 0;
    for (let a = -1; a <= 1; a++)
      for (let b = -1; b <= 1; b++)
        for (let c = -1; c <= 1; c++) {
          const cell = g.cell(ix + a, iy + b, iz + c);
          if (!cell) continue;
          for (const j of cell) {
            if (j === i) continue;
            const dx = p[j * 3] - x, dy = p[j * 3 + 1] - y, dz = p[j * 3 + 2] - z;
            const d = dx * dx + dy * dy + dz * dz;
            if (d < md2) cand.push(d, j);
          }
        }
    const idx = [];
    for (let c = 0; c < cand.length; c += 2) idx.push(c);
    idx.sort((u, v) => cand[u] - cand[v]);
    for (let c = 0; c < Math.min(k, idx.length); c++) {
      const j = cand[idx[c] + 1];
      const a = Math.min(i, j), b = Math.max(i, j);
      const key = a * 65536 + b;
      if (!seen.has(key)) {
        seen.add(key);
        pairs.push(a, b);
      }
    }
  }
  return new Uint32Array(pairs);
}

/**
 * Regroupement rapide en K grappes de taille identique (N/K) :
 * k-means++ + Lloyd + rééquilibrage par transfert de frontière (O(N*K) sans tri N*K).
 */
export function balancedClusters(p, N, K, rand) {
  const m = (N / K) | 0;
  const cent = new Float32Array(K * 3);
  const labels = new Int16Array(N);
  if (K <= 1 || N === 0) return { labels, centroids: cent };

  // k-means++
  const d = new Float32Array(N).fill(1e30);
  const first = (rand() * N) | 0;
  cent[0] = p[first * 3]; cent[1] = p[first * 3 + 1]; cent[2] = p[first * 3 + 2];
  for (let k = 1; k < K; k++) {
    let sum = 0;
    const cx = cent[(k - 1) * 3], cy = cent[(k - 1) * 3 + 1], cz = cent[(k - 1) * 3 + 2];
    for (let i = 0; i < N; i++) {
      const dx = p[i * 3] - cx, dy = p[i * 3 + 1] - cy, dz = p[i * 3 + 2] - cz;
      const s = dx * dx + dy * dy + dz * dz;
      if (s < d[i]) d[i] = s;
      sum += d[i];
    }
    let r = rand() * sum, pick = 0;
    for (let i = 0; i < N; i++) {
      r -= d[i];
      if (r <= 0) { pick = i; break; }
    }
    cent[k * 3] = p[pick * 3];
    cent[k * 3 + 1] = p[pick * 3 + 1];
    cent[k * 3 + 2] = p[pick * 3 + 2];
  }

  const dist2 = (i, k) => {
    const dx = p[i * 3] - cent[k * 3], dy = p[i * 3 + 1] - cent[k * 3 + 1], dz = p[i * 3 + 2] - cent[k * 3 + 2];
    return dx * dx + dy * dy + dz * dz;
  };
  const counts = new Int32Array(K);
  const acc = new Float64Array(K * 3);
  const recompute = () => {
    counts.fill(0);
    acc.fill(0);
    for (let i = 0; i < N; i++) {
      const l = labels[i];
      if (l < 0) continue;
      counts[l]++;
      acc[l * 3] += p[i * 3];
      acc[l * 3 + 1] += p[i * 3 + 1];
      acc[l * 3 + 2] += p[i * 3 + 2];
    }
    for (let k = 0; k < K; k++) {
      const c = counts[k];
      if (c > 0) {
        cent[k * 3] = acc[k * 3] / c;
        cent[k * 3 + 1] = acc[k * 3 + 1] / c;
        cent[k * 3 + 2] = acc[k * 3 + 2] / c;
      }
    }
  };

  // Lloyd (8 passes)
  for (let it = 0; it < 8; it++) {
    for (let i = 0; i < N; i++) {
      let best = 1e30, bk = 0;
      for (let k = 0; k < K; k++) {
        const s = dist2(i, k);
        if (s < best) { best = s; bk = k; }
      }
      labels[i] = bk;
    }
    recompute();
  }

  // Rééquilibrage rapide à capacité exacte m = N/K
  // 1) Pour chaque point, on choisit le centroïde le plus proche ayant encore de la capacité
  // en triant les points par regret (distance au 2e plus proche - distance au 1er)
  const bestK = new Int16Array(N);
  const regret = new Float32Array(N);
  const order = new Int32Array(N);
  for (let rep = 0; rep < 2; rep++) {
    for (let i = 0; i < N; i++) {
      let d1 = 1e30, d2 = 1e30, k1 = 0;
      for (let k = 0; k < K; k++) {
        const s = dist2(i, k);
        if (s < d1) { d2 = d1; d1 = s; k1 = k; }
        else if (s < d2) { d2 = s; }
      }
      bestK[i] = k1;
      regret[i] = d2 - d1;
      order[i] = i;
    }
    // Tri des N points (ex: N <= 3840) au lieu de N*K (122880)
    order.sort((a, b) => regret[b] - regret[a]);
    const cap = new Int32Array(K).fill(m);
    labels.fill(-1);
    for (let o = 0; o < N; o++) {
      const i = order[o];
      let bk = bestK[i];
      if (cap[bk] > 0) {
        labels[i] = bk;
        cap[bk]--;
      } else {
        let best = 1e30;
        bk = -1;
        for (let k = 0; k < K; k++) {
          if (cap[k] <= 0) continue;
          const s = dist2(i, k);
          if (s < best) { best = s; bk = k; }
        }
        if (bk >= 0) {
          labels[i] = bk;
          cap[bk]--;
        }
      }
    }
    recompute();
    // Échanges locaux de raffinement
    for (let s = 0; s < N * 8; s++) {
      const i = (rand() * N) | 0, j = (rand() * N) | 0;
      const a = labels[i], b = labels[j];
      if (a === b) continue;
      if (dist2(i, b) + dist2(j, a) < dist2(i, a) + dist2(j, b)) {
        labels[i] = b;
        labels[j] = a;
      }
    }
    recompute();
  }

  return { labels, centroids: cent };
}

/**
 * Appariement glouton « au plus proche libre » entre deux nuages de même taille,
 * via une grille. Retourne assign[i] = index cible.
 */
export function greedyMatch(src, dst, n, rand) {
  let minx = 1e9, maxx = -1e9, miny = 1e9, maxy = -1e9, minz = 1e9, maxz = -1e9;
  for (let j = 0; j < n; j++) {
    const x = dst[j * 3], y = dst[j * 3 + 1], z = dst[j * 3 + 2];
    if (x < minx) minx = x; if (x > maxx) maxx = x;
    if (y < miny) miny = y; if (y > maxy) maxy = y;
    if (z < minz) minz = z; if (z > maxz) maxz = z;
  }
  const vol = Math.max(1e-6, (maxx - minx + 1) * (maxy - miny + 1) * (maxz - minz + 1));
  const h = Math.max(0.05, Math.cbrt(vol / Math.max(1, n)) * 2);
  const g = new SpatialGrid(h);
  for (let j = 0; j < n; j++) g.insert(j, dst[j * 3], dst[j * 3 + 1], dst[j * 3 + 2]);
  const used = new Uint8Array(n);
  const assign = new Int32Array(n).fill(-1);
  const order = new Int32Array(n);
  for (let i = 0; i < n; i++) order[i] = i;
  for (let i = n - 1; i > 0; i--) {
    const j = (rand() * (i + 1)) | 0;
    const t = order[i]; order[i] = order[j]; order[j] = t;
  }
  for (const i of order) {
    const x = src[i * 3], y = src[i * 3 + 1], z = src[i * 3 + 2];
    const ix = Math.floor(x / h), iy = Math.floor(y / h), iz = Math.floor(z / h);
    let best = 1e30, bj = -1;
    for (let r = 0; r < 64 && bj < 0; r++) {
      for (let a = -r; a <= r; a++)
        for (let b = -r; b <= r; b++)
          for (let c = -r; c <= r; c++) {
            if (Math.max(Math.abs(a), Math.abs(b), Math.abs(c)) !== r) continue;
            const cell = g.cell(ix + a, iy + b, iz + c);
            if (!cell) continue;
            for (let q = cell.length - 1; q >= 0; q--) {
              const j = cell[q];
              if (used[j]) { cell.splice(q, 1); continue; }
              const dx = dst[j * 3] - x, dy = dst[j * 3 + 1] - y, dz = dst[j * 3 + 2] - z;
              const s = dx * dx + dy * dy + dz * dz;
              if (s < best) { best = s; bj = j; }
            }
          }
      if (bj >= 0 && r < 63) {
        const rr = r + 1;
        for (let a = -rr; a <= rr; a++)
          for (let b = -rr; b <= rr; b++)
            for (let c = -rr; c <= rr; c++) {
              if (Math.max(Math.abs(a), Math.abs(b), Math.abs(c)) !== rr) continue;
              const cell = g.cell(ix + a, iy + b, iz + c);
              if (!cell) continue;
              for (const j of cell) {
                if (used[j]) continue;
                const dx = dst[j * 3] - x, dy = dst[j * 3 + 1] - y, dz = dst[j * 3 + 2] - z;
                const s = dx * dx + dy * dy + dz * dz;
                if (s < best) { best = s; bj = j; }
              }
            }
      }
    }
    if (bj < 0) {
      for (let j = 0; j < n; j++) if (!used[j]) { bj = j; break; }
    }
    used[bj] = 1;
    assign[i] = bj;
  }
  return assign;
}
