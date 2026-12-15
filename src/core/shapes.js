// Catalogue des formes : objets physiques, objets théoriques, formes utilisateur.
// Chaque constructeur renvoie des positions (et normales) brutes ; le pipeline
// commun normalise, regroupe en sous-machines et calcule les liaisons.

import { farthestPoints3, farthestPoints4, medianSpacing, neighbourBonds, balancedClusters, rng, clamp } from './util.js';

const { sin, cos, abs, sqrt, hypot, max, min, atan2, PI } = Math;
const TAU = PI * 2;

// ---------------------------------------------------------------- SDF
export const sd = {
  sphere: (x, y, z, r) => hypot(x, y, z) - r,
  box(x, y, z, bx, by, bz, r = 0) {
    const qx = abs(x) - bx + r, qy = abs(y) - by + r, qz = abs(z) - bz + r;
    return hypot(max(qx, 0), max(qy, 0), max(qz, 0)) + min(max(qx, qy, qz), 0) - r;
  },
  capsule(x, y, z, ax, ay, az, bx, by, bz, r) {
    const px = x - ax, py = y - ay, pz = z - az;
    const ex = bx - ax, ey = by - ay, ez = bz - az;
    const h = clamp((px * ex + py * ey + pz * ez) / (ex * ex + ey * ey + ez * ez), 0, 1);
    return hypot(px - ex * h, py - ey * h, pz - ez * h) - r;
  },
  cylY(x, y, z, r, h) {
    const dx = hypot(x, z) - r, dy = abs(y) - h;
    return min(max(dx, dy), 0) + hypot(max(dx, 0), max(dy, 0));
  },
  cylZ(x, y, z, r, h) {
    const dx = hypot(x, y) - r, dy = abs(z) - h;
    return min(max(dx, dy), 0) + hypot(max(dx, 0), max(dy, 0));
  },
  torusY: (x, y, z, R, r) => hypot(hypot(x, z) - R, y) - r,
  ellipsoid(x, y, z, a, b, c) {
    const k0 = hypot(x / a, y / b, z / c);
    const k1 = hypot(x / (a * a), y / (b * b), z / (c * c));
    return k1 < 1e-9 ? -min(a, b, c) : (k0 * (k0 - 1)) / k1;
  },
  smin(a, b, k) {
    const h = clamp(0.5 + (0.5 * (b - a)) / k, 0, 1);
    return b + (a - b) * h - k * h * (1 - h);
  },
};

/** Polygone 2D (Inigo Quilez). pts = [x0,y0,x1,y1,...] */
function sdPolygon(px, py, pts) {
  const n = pts.length / 2;
  let d = (px - pts[0]) ** 2 + (py - pts[1]) ** 2;
  let s = 1;
  for (let i = 0, j = n - 1; i < n; j = i, i++) {
    const vix = pts[i * 2], viy = pts[i * 2 + 1], vjx = pts[j * 2], vjy = pts[j * 2 + 1];
    const ex = vjx - vix, ey = vjy - viy, wx = px - vix, wy = py - viy;
    const h = clamp((wx * ex + wy * ey) / (ex * ex + ey * ey), 0, 1);
    const bx = wx - ex * h, by = wy - ey * h;
    d = min(d, bx * bx + by * by);
    const c1 = py >= viy, c2 = py < vjy, c3 = ex * wy > ey * wx;
    if ((c1 && c2 && c3) || (!c1 && !c2 && !c3)) s = -s;
  }
  return s * sqrt(d);
}

/**
 * Projette des points aléatoires sur la surface f=0 par itérations de Newton,
 * puis renvoie des candidats (positions, normales, étiquettes de pièce).
 */
function sampleImplicit(f, bmin, bmax, M, rand, tagFn, accept) {
  const P = new Float32Array(M * 3), Nn = new Float32Array(M * 3), T = new Int16Array(M);
  const sx = bmax[0] - bmin[0], sy = bmax[1] - bmin[1], sz = bmax[2] - bmin[2];
  const diag = hypot(sx, sy, sz);
  const e = diag * 2e-4;
  const tol = diag * 1.5e-3;
  let count = 0, tries = 0;
  const grad = [0, 0, 0];
  const evalGrad = (x, y, z) => {
    // Gradient tétraédrique : 4 évaluations
    const a = f(x + e, y - e, z - e), b = f(x - e, y - e, z + e), c = f(x - e, y + e, z - e), d = f(x + e, y + e, z + e);
    grad[0] = (a - b - c + d) / (4 * e);
    grad[1] = (-a - b + c + d) / (4 * e);
    grad[2] = (-a + b - c + d) / (4 * e);
    return (a + b + c + d) / 4;
  };
  while (count < M && tries < M * 25) {
    tries++;
    let x = bmin[0] + rand() * sx, y = bmin[1] + rand() * sy, z = bmin[2] + rand() * sz;
    let ok = false;
    for (let it = 0; it < 14; it++) {
      const v = evalGrad(x, y, z);
      const g2 = grad[0] ** 2 + grad[1] ** 2 + grad[2] ** 2;
      if (!(g2 > 1e-12)) break;
      let step = v / g2;
      // Pas borné pour les fonctions implicites non distances
      const sl = abs(step) * sqrt(g2);
      if (sl > diag * 0.25) step *= (diag * 0.25) / sl;
      x -= grad[0] * step; y -= grad[1] * step; z -= grad[2] * step;
      if (abs(v) / sqrt(g2) < tol * 0.05) { ok = true; break; }
    }
    if (!ok) {
      const v = evalGrad(x, y, z);
      const g = hypot(grad[0], grad[1], grad[2]);
      if (!(g > 0) || abs(v) / g > tol) continue;
    }
    if (x < bmin[0] - tol || x > bmax[0] + tol || y < bmin[1] - tol || y > bmax[1] + tol || z < bmin[2] - tol || z > bmax[2] + tol) continue;
    if (!Number.isFinite(x + y + z)) continue;
    if (accept && !accept(x, y, z)) continue;
    evalGrad(x, y, z);
    const g = hypot(grad[0], grad[1], grad[2]) || 1;
    P[count * 3] = x; P[count * 3 + 1] = y; P[count * 3 + 2] = z;
    Nn[count * 3] = grad[0] / g; Nn[count * 3 + 1] = grad[1] / g; Nn[count * 3 + 2] = grad[2] / g;
    T[count] = tagFn ? tagFn(x, y, z) : 0;
    count++;
  }
  return { cand: true, P, N: Nn, T, M: count };
}

/** Surface paramétrique échantillonnée aléatoirement en (u,v). */
function sampleParametric(F, u0, u1, v0, v1, M, rand) {
  const P = new Float32Array(M * 3), Nn = new Float32Array(M * 3), T = new Int16Array(M);
  const UV = new Float32Array(M * 2);
  const out = [0, 0, 0], a = [0, 0, 0], b = [0, 0, 0];
  const du = (u1 - u0) * 1e-4, dv = (v1 - v0) * 1e-4;
  let count = 0, tries = 0;
  while (count < M && tries < M * 4) {
    tries++;
    const u = u0 + rand() * (u1 - u0), v = v0 + rand() * (v1 - v0);
    F(u, v, out);
    const x = out[0], y = out[1], z = out[2];
    F(u + du, v, a);
    F(u, v + dv, b);
    const ax = a[0] - x, ay = a[1] - y, az = a[2] - z, bx = b[0] - x, by = b[1] - y, bz = b[2] - z;
    let nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx;
    const nl = hypot(nx, ny, nz);
    if (!Number.isFinite(x + y + z)) continue;
    if (nl > 0) { nx /= nl; ny /= nl; nz /= nl; } else { nx = 0; ny = 1; nz = 0; }
    P[count * 3] = x; P[count * 3 + 1] = y; P[count * 3 + 2] = z;
    Nn[count * 3] = nx; Nn[count * 3 + 1] = ny; Nn[count * 3 + 2] = nz;
    UV[count * 2] = u; UV[count * 2 + 1] = v;
    count++;
  }
  return { cand: true, P, N: Nn, T, UV, M: count };
}

/** Sélectionne N points bien répartis parmi les candidats. */
function selectFPS(c, N, rand) {
  const idx = farthestPoints3(c.P, c.M, N, rand);
  const p = new Float32Array(N * 3), n = new Float32Array(N * 3), tag = new Int16Array(N);
  const uv = c.UV ? new Float32Array(N * 2) : null;
  for (let k = 0; k < N; k++) {
    const i = idx[k];
    const j = k >= c.M ? 0.02 : 0; // petit décalage si répétition
    p[k * 3] = c.P[i * 3] + (rand() - 0.5) * j;
    p[k * 3 + 1] = c.P[i * 3 + 1] + (rand() - 0.5) * j;
    p[k * 3 + 2] = c.P[i * 3 + 2] + (rand() - 0.5) * j;
    n[k * 3] = c.N[i * 3]; n[k * 3 + 1] = c.N[i * 3 + 1]; n[k * 3 + 2] = c.N[i * 3 + 2];
    tag[k] = c.T[i];
    if (uv) { uv[k * 2] = c.UV[i * 2]; uv[k * 2 + 1] = c.UV[i * 2 + 1]; }
  }
  return { p, n, tag, uv };
}

// ------------------------------------------- Chaînes cinématiques articulées
/**
 * joints: [{pivot:[x,y,z], axis:[x,y,z], parent:-1|i, angle:(t)=>rad}]
 * partJoint: pour chaque étiquette de pièce, l'articulation qui la porte (-1 = fixe)
 */
function makeJointAnimator(base, baseN, tags, partJoint, joints) {
  const J = joints.length;
  const mats = joints.map(() => new Float64Array(12));
  const tmp = new Float64Array(12);
  const rot = (m, px, py, pz, ax, ay, az, ang) => {
    const l = hypot(ax, ay, az); ax /= l; ay /= l; az /= l;
    const c = cos(ang), s = sin(ang), t = 1 - c;
    const r00 = t * ax * ax + c, r01 = t * ax * ay - s * az, r02 = t * ax * az + s * ay;
    const r10 = t * ax * ay + s * az, r11 = t * ay * ay + c, r12 = t * ay * az - s * ax;
    const r20 = t * ax * az - s * ay, r21 = t * ay * az + s * ax, r22 = t * az * az + c;
    m[0] = r00; m[1] = r01; m[2] = r02; m[3] = px - (r00 * px + r01 * py + r02 * pz);
    m[4] = r10; m[5] = r11; m[6] = r12; m[7] = py - (r10 * px + r11 * py + r12 * pz);
    m[8] = r20; m[9] = r21; m[10] = r22; m[11] = pz - (r20 * px + r21 * py + r22 * pz);
  };
  const mul = (o, a, b) => {
    // o = a * b (affines 3x4)
    for (let r = 0; r < 3; r++) {
      const a0 = a[r * 4], a1 = a[r * 4 + 1], a2 = a[r * 4 + 2], a3 = a[r * 4 + 3];
      o[r * 4] = a0 * b[0] + a1 * b[4] + a2 * b[8];
      o[r * 4 + 1] = a0 * b[1] + a1 * b[5] + a2 * b[9];
      o[r * 4 + 2] = a0 * b[2] + a1 * b[6] + a2 * b[10];
      o[r * 4 + 3] = a0 * b[3] + a1 * b[7] + a2 * b[11] + a3;
    }
  };
  return (t, outP, outN) => {
    for (let j = 0; j < J; j++) {
      const jt = joints[j];
      rot(tmp, jt.pivot[0], jt.pivot[1], jt.pivot[2], jt.axis[0], jt.axis[1], jt.axis[2], jt.angle(t));
      if (jt.parent >= 0) mul(mats[j], mats[jt.parent], tmp);
      else mats[j].set(tmp);
    }
    const n = tags.length;
    for (let i = 0; i < n; i++) {
      const jj = partJoint[tags[i]] ?? -1;
      const x = base[i * 3], y = base[i * 3 + 1], z = base[i * 3 + 2];
      const nx = baseN[i * 3], ny = baseN[i * 3 + 1], nz = baseN[i * 3 + 2];
      if (jj < 0) {
        outP[i * 3] = x; outP[i * 3 + 1] = y; outP[i * 3 + 2] = z;
        outN[i * 3] = nx; outN[i * 3 + 1] = ny; outN[i * 3 + 2] = nz;
        continue;
      }
      const m = mats[jj];
      outP[i * 3] = m[0] * x + m[1] * y + m[2] * z + m[3];
      outP[i * 3 + 1] = m[4] * x + m[5] * y + m[6] * z + m[7];
      outP[i * 3 + 2] = m[8] * x + m[9] * y + m[10] * z + m[11];
      outN[i * 3] = m[0] * nx + m[1] * ny + m[2] * nz;
      outN[i * 3 + 1] = m[4] * nx + m[5] * ny + m[6] * nz;
      outN[i * 3 + 2] = m[8] * nx + m[9] * ny + m[10] * nz;
    }
  };
}

/** Forme SDF composée de pièces (étiquetées) ; option : articulations. */
function partsShape(parts, bmin, bmax, opts = {}) {
  return (N, rand) => {
    const k = opts.smooth ?? 0.25;
    const f = (x, y, z) => {
      let d = parts[0].f(x, y, z);
      for (let i = 1; i < parts.length; i++) {
        const di = parts[i].f(x, y, z);
        d = parts[i].hard || k <= 0 ? min(d, di) : sd.smin(d, di, k);
      }
      return d;
    };
    const tagFn = (x, y, z) => {
      let best = 1e9, bi = 0;
      for (let i = 0; i < parts.length; i++) {
        const di = abs(parts[i].f(x, y, z));
        if (di < best) { best = di; bi = i; }
      }
      return bi;
    };
    const M = Math.min(18000, N * 6);
    const c = sampleImplicit(f, bmin, bmax, M, rand, tagFn);
    const s = selectFPS(c, N, rand);
    if (opts.joints) {
      const partJoint = parts.map((p) => p.joint ?? -1);
      const anim = makeJointAnimator(s.p.slice(), s.n.slice(), s.tag, partJoint, opts.joints);
      s.animate = anim;
    }
    return s;
  };
}

// ============================================================ PHYSIQUES

const blocTransport = () => (N, rand) => {
  const f = (x, y, z) => sd.box(x, y, z, 3, 3, 3, 0.5);
  const c = sampleImplicit(f, [-3.5, -3.5, -3.5], [3.5, 3.5, 3.5], Math.min(16000, N * 6), rand);
  return selectFPS(c, N, rand);
};

function armure() {
  const S = sd;
  const parts = [
    // casque avec fente de visière et crête
    { f: (x, y, z) => max(S.ellipsoid(x, y - 15.6, z, 1.25, 1.5, 1.38), -S.box(x, y - 15.65, z - 1.25, 0.95, 0.11, 0.6)) },
    { f: (x, y, z) => S.box(x, y - 16.75, z + 0.1, 0.1, 0.45, 1.05, 0.08) },
    { f: (x, y, z) => S.cylY(x, y - 14.0, z, 0.55, 0.45) },
    // plastron et abdomen
    { f: (x, y, z) => S.smin(S.ellipsoid(x, y - 11.7, z - 0.1, 2.35, 2.15, 1.42), S.ellipsoid(x, y - 9.35, z, 1.75, 1.55, 1.15), 0.5) },
    // épaulières
    { f: (x, y, z) => S.ellipsoid(abs(x) - 2.75, y - 13.05, z, 1.35, 0.95, 1.28) },
    // bras + gantelets + mains
    { f: (x, y, z) => S.capsule(abs(x), y, z, 2.95, 12.4, 0, 3.3, 9.6, 0.1, 0.62) },
    { f: (x, y, z) => S.capsule(abs(x), y, z, 3.3, 9.6, 0.1, 3.5, 7.1, 0.55, 0.72) },
    { f: (x, y, z) => S.ellipsoid(abs(x) - 3.55, y - 6.3, z - 0.6, 0.5, 0.66, 0.42) },
    // ceinture et bassin
    { f: (x, y, z) => S.torusY(x / 1.0, y - 8.05, z / 0.78, 1.55, 0.32) },
    { f: (x, y, z) => S.ellipsoid(x, y - 7.35, z, 1.85, 0.95, 1.15) },
    // jambes
    { f: (x, y, z) => S.capsule(abs(x), y, z, 0.95, 7.0, 0, 1.05, 3.9, 0.1, 0.8) },
    { f: (x, y, z) => S.sphere(abs(x) - 1.05, y - 3.9, z - 0.3, 0.62) },
    { f: (x, y, z) => S.capsule(abs(x), y, z, 1.05, 3.9, 0.1, 1.1, 0.95, 0, 0.66) },
    { f: (x, y, z) => S.box(abs(x) - 1.12, y - 0.42, z - 0.35, 0.6, 0.42, 0.98, 0.2) },
  ];
  return partsShape(parts, [-4.4, -0.2, -1.8], [4.4, 17.4, 2.0], { smooth: 0.2 });
}

function epee() {
  const S = sd;
  const blade = (x, y, z) => {
    const w = 0.85 * clamp((13 - y) / 2.6, 0.02, 1);
    const t = 0.22 * clamp((13 - y) / 2.6, 0.05, 1);
    const rh = (abs(x) * t + abs(z) * w - w * t) / hypot(w, t);
    return max(rh, abs(y - 6.5) - 6.5);
  };
  const parts = [
    { f: blade },
    { f: (x, y, z) => S.box(x, y + 0.3, z, 2.7, 0.28, 0.45, 0.15) },
    { f: (x, y, z) => S.sphere(abs(x) - 2.9, y + 0.3, z, 0.45) },
    { f: (x, y, z) => S.sphere(x, y + 0.3, z - 0.32, 0.36) },
    { f: (x, y, z) => S.cylY(x, y + 2.3, z, 0.38, 1.9) },
    { f: (x, y, z) => S.sphere(x, y + 4.5, z, 0.72) },
  ];
  return partsShape(parts, [-3.5, -5.3, -1], [3.5, 13.1, 1], { smooth: 0.12 });
}

function bouclier() {
  const S = sd;
  const kite = [-5, 3.2, 5, 3.2, 0, -9.2];
  const curve = (x, y) => -(x * x) * 0.05 - (y * y) * 0.012;
  const profile = (x, y) => S.smin(hypot(x, y - 2.6) - 5.0, sdPolygon(x, y, kite), 0.4);
  const parts = [
    { f: (x, y, z) => max(profile(x, y), abs(z - curve(x, y)) - 0.32), hard: true },
    { f: (x, y, z) => S.ellipsoid(x, y - 1.4, z - curve(x, y) - 0.25, 1.35, 1.35, 0.9) },
    { f: (x, y, z) => S.capsule(x, y, z - curve(x, y) - 0.3, 0, -7.2, 0, 0, 5.8, 0, 0.22) },
    { f: (x, y, z) => S.capsule(x, y, z - curve(x, y) - 0.3, -4.2, 1.4, 0, 4.2, 1.4, 0, 0.22) },
  ];
  return partsShape(parts, [-5.4, -9.6, -2.6], [5.4, 7.9, 1.4], { smooth: 0.15 });
}

function brasRobotique() {
  const S = sd;
  const parts = [
    { f: (x, y, z) => S.cylY(x, y - 0.5, z, 2.6, 0.5), joint: -1 },
    { f: (x, y, z) => S.cylY(x, y - 1.75, z, 1.5, 0.75), joint: 0 },
    { f: (x, y, z) => S.cylZ(x, y - 3.0, z, 1.15, 0.95), joint: 1 },
    { f: (x, y, z) => S.capsule(x, y, z, 0, 3, 0, 0, 9, 0, 0.75), joint: 1 },
    { f: (x, y, z) => S.cylZ(x, y - 9.0, z, 0.95, 0.85), joint: 2 },
    { f: (x, y, z) => S.capsule(x, y, z, 0, 9, 0, 5.1, 9, 0, 0.6), joint: 2 },
    { f: (x, y, z) => S.sphere(x - 5.4, y - 9, z, 0.65), joint: 3 },
    { f: (x, y, z) => S.box(x - 6.25, y - 9, z, 0.38, 0.85, 0.75, 0.12), joint: 3 },
    { f: (x, y, z) => S.box(x - 7.35, y - 9.6, z, 0.95, 0.17, 0.5, 0.08), joint: 4 },
    { f: (x, y, z) => S.box(x - 7.35, y - 8.4, z, 0.95, 0.17, 0.5, 0.08), joint: 5 },
  ];
  const joints = [
    { pivot: [0, 0, 0], axis: [0, 1, 0], parent: -1, angle: (t) => 0.7 * sin(0.35 * t) },
    { pivot: [0, 3, 0], axis: [0, 0, 1], parent: 0, angle: (t) => 0.4 * sin(0.5 * t) },
    { pivot: [0, 9, 0], axis: [0, 0, 1], parent: 1, angle: (t) => -0.35 + 0.45 * sin(0.7 * t + 1) },
    { pivot: [5.4, 9, 0], axis: [1, 0, 0], parent: 2, angle: (t) => 0.9 * t },
    { pivot: [6.6, 9.35, 0], axis: [0, 0, 1], parent: 3, angle: (t) => 0.2 + 0.2 * sin(2.2 * t) },
    { pivot: [6.6, 8.65, 0], axis: [0, 0, 1], parent: 3, angle: (t) => -0.2 - 0.2 * sin(2.2 * t) },
  ];
  return partsShape(parts, [-2.8, -0.1, -2.8], [8.4, 10.1, 2.8], { smooth: 0.15, joints });
}

function drone() {
  const S = sd;
  const motors = [[4, 4], [-4, 4], [4, -4], [-4, -4]];
  const parts = [
    { f: (x, y, z) => S.smin(S.ellipsoid(x, y, z, 1.9, 0.72, 1.9), S.ellipsoid(x, y - 0.55, z, 1.1, 0.6, 1.1), 0.3) },
    { f: (x, y, z) => S.sphere(x, y + 0.9, z - 0.6, 0.55) },
    { f: (x, y, z) => S.capsule(abs(x), y, abs(z), 0.8, 0.1, 0.8, 4, 0.25, 4, 0.3) },
    { f: (x, y, z) => S.cylY(abs(x) - 4, y - 0.35, abs(z) - 4, 0.55, 0.38) },
    { f: (x, y, z) => S.capsule(x, y, abs(z), -1.6, -1.35, 1.1, 1.6, -1.35, 1.1, 0.14), hard: true },
    { f: (x, y, z) => S.capsule(abs(x), y, abs(z), 0.9, -0.4, 1.0, 1.1, -1.35, 1.1, 0.12) },
  ];
  const joints = [];
  motors.forEach(([mx, mz], i) => {
    const dir = i === 0 || i === 3 ? 1 : -1;
    parts.push({ f: (x, y, z) => S.box(x - mx, y - 0.85, z - mz, 1.85, 0.05, 0.26, 0.04), joint: i, hard: true });
    joints.push({ pivot: [mx, 0, mz], axis: [0, 1, 0], parent: -1, angle: (t) => dir * 4 * t });
  });
  return partsShape(parts, [-6, -1.6, -6], [6, 1.1, 6], { smooth: 0.12, joints });
}

function engrenages() {
  const S = sd;
  const gear = (n, R, A, hole, spokes) => (x, y, z) => {
    const r = hypot(x, y);
    const th = atan2(y, x);
    let d = r - (R + A * clamp(1.7 * cos(n * th), -1, 1));
    d *= 0.6;
    d = max(d, -(r - hole));
    if (spokes) {
      for (let k = 0; k < spokes; k++) {
        const a = (k / spokes) * TAU + PI / spokes;
        d = max(d, -(hypot(x - cos(a) * R * 0.55, y - sin(a) * R * 0.55) - R * 0.22));
      }
    }
    return max(d, abs(z) - 0.55);
  };
  const n1 = 16, n2 = 10, n3 = 8;
  const m = 0.5;
  const r1 = (m * n1) / 2, r2 = (m * n2) / 2, r3 = (m * n3) / 2;
  const c1 = [-2.9, -0.8], c2 = [c1[0] + r1 + r2, c1[1]];
  const ang3 = 1.1;
  const c3 = [c2[0] + cos(ang3) * (r2 + r3), c2[1] + sin(ang3) * (r2 + r3)];
  const g1 = gear(n1, r1, 0.42, 0.7, 5), g2 = gear(n2, r2, 0.42, 0.5, 0), g3 = gear(n3, r3, 0.42, 0.45, 0);
  const off2 = PI / n2, off3 = PI / n3 + 0.2;
  const rotIn = (f, cx, cy, a) => (x, y, z) => {
    const dx = x - cx, dy = y - cy;
    return f(dx * cos(a) + dy * sin(a), -dx * sin(a) + dy * cos(a), z);
  };
  const parts = [
    { f: g1, joint: 0, hard: true },
    { f: rotIn(g2, c2[0], c2[1], -off2), joint: 1, hard: true },
    { f: rotIn(g3, c3[0], c3[1], -off3), joint: 2, hard: true },
  ];
  // décaler la première roue
  parts[0].f = rotIn(g1, c1[0], c1[1], 0);
  const w = 0.35;
  const joints = [
    { pivot: [c1[0], c1[1], 0], axis: [0, 0, 1], parent: -1, angle: (t) => w * t },
    { pivot: [c2[0], c2[1], 0], axis: [0, 0, 1], parent: -1, angle: (t) => (-w * n1 / n2) * t },
    { pivot: [c3[0], c3[1], 0], axis: [0, 0, 1], parent: -1, angle: (t) => (w * n1 / n3) * t },
  ];
  return partsShape(parts, [c1[0] - r1 - 1, c1[1] - r1 - 1, -0.7], [c2[0] + r2 + 1, c3[1] + r3 + 1, 0.7], { smooth: 0, joints });
}

// ============================================================ THÉORIQUES

function tesseract() {
  return (N, rand) => {
    const M = Math.min(16000, N * 6);
    const C = new Float32Array(M * 4);
    for (let i = 0; i < M; i++) {
      const v = [rand() < 0.5 ? -1 : 1, rand() < 0.5 ? -1 : 1, rand() < 0.5 ? -1 : 1, rand() < 0.5 ? -1 : 1];
      if (rand() < 0.8) {
        // arête : une coordonnée libre
        v[(rand() * 4) | 0] = rand() * 2 - 1;
      } else {
        // face carrée : deux coordonnées libres (bordure renforcée)
        const a = (rand() * 4) | 0;
        let b = (rand() * 3) | 0;
        if (b >= a) b++;
        v[a] = rand() * 2 - 1;
        v[b] = rand() * 2 - 1;
      }
      C.set(v, i * 4);
    }
    const idx = farthestPoints4(C, M, N, rand);
    const b4 = new Float32Array(N * 4);
    for (let k = 0; k < N; k++) b4.set(C.subarray(idx[k] * 4, idx[k] * 4 + 4), k * 4);
    const p = new Float32Array(N * 3), n = new Float32Array(N * 3);
    const animate = (t, oP, oN) => {
      const a = 0.32 * t, b = 0.21 * t, c = 0.13 * t;
      const ca = cos(a), sa = sin(a), cb = cos(b), sb = sin(b), cc = cos(c), sc = sin(c);
      for (let i = 0; i < N; i++) {
        let x = b4[i * 4], y = b4[i * 4 + 1], z = b4[i * 4 + 2], w = b4[i * 4 + 3];
        // rotations dans les plans XW, ZW et XY
        let t1 = x * ca - w * sa; w = x * sa + w * ca; x = t1;
        t1 = z * cb - w * sb; w = z * sb + w * cb; z = t1;
        t1 = x * cc - y * sc; y = x * sc + y * cc; x = t1;
        const k = 3 / (3 - w);
        oP[i * 3] = x * k; oP[i * 3 + 1] = y * k; oP[i * 3 + 2] = z * k;
        const l = hypot(x, y, z) || 1;
        oN[i * 3] = x / l; oN[i * 3 + 1] = y / l; oN[i * 3 + 2] = z / l;
      }
    };
    animate(0, p, n);
    return { p, n, tag: new Int16Array(N), animate, fixedScale: true };
  };
}

function hopf() {
  return (N, rand) => {
    // Fibres au-dessus de cercles de latitude de S²
    const fibers = [];
    // latitudes bornées : près du pôle, la projection stéréographique fait exploser les cercles
    const lats = [0.16, 0.28, 0.4, 0.52];
    const counts = [6, 9, 12, 15];
    lats.forEach((l, i) => {
      for (let k = 0; k < counts[i]; k++) fibers.push({ th: l * PI, ph: (k / counts[i]) * TAU + i * 0.37, hue: i });
    });
    // Longueur projetée approximative de chaque fibre pour répartir les modules
    const pt = (th, ph, al, out, rot = 0) => {
      const c = cos(th / 2), s = sin(th / 2);
      const x = c * cos(al), y = c * sin(al), z = s * cos(al + ph + rot), w = s * sin(al + ph + rot);
      const d = 1 - w;
      out[0] = x / d; out[1] = z / d; out[2] = y / d;
    };
    const tmp = [0, 0, 0], tmp2 = [0, 0, 0];
    const lens = fibers.map((f) => {
      let L = 0;
      pt(f.th, f.ph, 0, tmp2);
      for (let k = 1; k <= 64; k++) {
        pt(f.th, f.ph, (k / 64) * TAU, tmp);
        L += hypot(tmp[0] - tmp2[0], tmp[1] - tmp2[1], tmp[2] - tmp2[2]);
        tmp2[0] = tmp[0]; tmp2[1] = tmp[1]; tmp2[2] = tmp[2];
      }
      return L;
    });
    const total = lens.reduce((a, b) => a + b, 0);
    const fid = new Int16Array(N), al0 = new Float32Array(N);
    let k = 0;
    fibers.forEach((f, i) => {
      const cnt = i === fibers.length - 1 ? N - k : Math.round((lens[i] / total) * N);
      for (let j = 0; j < cnt && k < N; j++, k++) {
        fid[k] = i;
        al0[k] = (j / cnt) * TAU;
      }
    });
    while (k < N) { fid[k] = 0; al0[k] = rand() * TAU; k++; }
    const p = new Float32Array(N * 3), n = new Float32Array(N * 3);
    const animate = (t, oP, oN) => {
      const flow = 0.35 * t, rot = 0.12 * t;
      for (let i = 0; i < N; i++) {
        const f = fibers[fid[i]];
        pt(f.th, f.ph, al0[i] + flow, tmp, rot);
        oP[i * 3] = tmp[0]; oP[i * 3 + 1] = tmp[1]; oP[i * 3 + 2] = tmp[2];
        pt(f.th, f.ph, al0[i] + flow + 0.01, tmp2, rot);
        // normale : perpendiculaire à la tangente, orientée vers l'extérieur
        let tx = tmp2[0] - tmp[0], ty = tmp2[1] - tmp[1], tz = tmp2[2] - tmp[2];
        const tl = hypot(tx, ty, tz) || 1; tx /= tl; ty /= tl; tz /= tl;
        let rx = tmp[0], ry = tmp[1], rz = tmp[2];
        const d = rx * tx + ry * ty + rz * tz;
        rx -= d * tx; ry -= d * ty; rz -= d * tz;
        const rl = hypot(rx, ry, rz) || 1;
        oN[i * 3] = rx / rl; oN[i * 3 + 1] = ry / rl; oN[i * 3 + 2] = rz / rl;
      }
    };
    animate(0, p, n);
    const tag = new Int16Array(N);
    for (let i = 0; i < N; i++) tag[i] = fibers[fid[i]].hue;
    return { p, n, tag, animate, fixedScale: true };
  };
}

function klein() {
  return (N, rand) => {
    const F = (u, v, o) => {
      const cu = cos(u), su = sin(u), cv = cos(v), sv = sin(v);
      const cu2 = cu * cu, cu3 = cu2 * cu, cu4 = cu2 * cu2, cu5 = cu4 * cu, cu6 = cu4 * cu2, cu7 = cu6 * cu;
      const x = (-2 / 15) * cu * (3 * cv - 30 * su + 90 * cu4 * su - 60 * cu6 * su + 5 * cu * cv * su);
      const y = (-1 / 15) * su * (3 * cv - 3 * cu2 * cv - 48 * cu4 * cv + 48 * cu6 * cv - 60 * su + 5 * cu * cv * su - 5 * cu3 * cv * su - 80 * cu5 * cv * su + 80 * cu7 * cv * su);
      const z = (2 / 15) * (3 + 5 * cu * su) * sv;
      o[0] = x; o[1] = -y; o[2] = z;
    };
    const c = sampleParametric(F, 0, PI, 0, TAU, Math.min(16000, N * 6), rand);
    return selectFPS(c, N, rand);
  };
}

function mobius() {
  return (N, rand) => {
    const R = 3, W = 1.35;
    const F = (u, s, o) => {
      const r = R + s * cos(u / 2);
      o[0] = r * cos(u); o[1] = s * sin(u / 2); o[2] = r * sin(u);
    };
    const c = sampleParametric(F, 0, TAU, -W, W, Math.min(16000, N * 6), rand);
    const s = selectFPS(c, N, rand);
    const uv = s.uv;
    const tmp = [0, 0, 0], a = [0, 0, 0], b = [0, 0, 0];
    // Flux le long du ruban : au bout d'un tour, les modules reviennent… de l'autre côté.
    s.animate = (t, oP, oN) => {
      const du = 0.25 * t;
      for (let i = 0; i < N; i++) {
        const u = uv[i * 2] + du, v = uv[i * 2 + 1];
        F(u, v, tmp); F(u + 1e-3, v, a); F(u, v + 1e-3, b);
        const ax = a[0] - tmp[0], ay = a[1] - tmp[1], az = a[2] - tmp[2];
        const bx = b[0] - tmp[0], by = b[1] - tmp[1], bz = b[2] - tmp[2];
        let nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx;
        const l = hypot(nx, ny, nz) || 1;
        oP[i * 3] = tmp[0]; oP[i * 3 + 1] = tmp[1]; oP[i * 3 + 2] = tmp[2];
        oN[i * 3] = nx / l; oN[i * 3 + 1] = ny / l; oN[i * 3 + 2] = nz / l;
      }
    };
    return s;
  };
}

function boy() {
  return (N, rand) => {
    const r2 = Math.SQRT2;
    const F = (u, v, o) => {
      const cv2 = cos(v) ** 2, s2v = sin(2 * v);
      const den = 2 - r2 * sin(3 * u) * s2v;
      o[0] = (r2 * cv2 * cos(2 * u) + cos(u) * s2v) / den;
      o[2] = (r2 * cv2 * sin(2 * u) - sin(u) * s2v) / den;
      o[1] = (3 * cv2) / den;
    };
    const c = sampleParametric(F, 0, PI, 0, PI, Math.min(16000, N * 6), rand);
    return selectFPS(c, N, rand);
  };
}

/** Triangle de Penrose : trois barres orthogonales qui ne se referment
 *  qu'en apparence, depuis la direction (1,1,1). */
function penrose() {
  const L = 8, T = 1.5;
  const parts = [
    { f: (x, y, z) => sd.box(x - L / 2, y, z, L / 2 + T / 2, T / 2, T / 2) },
    { f: (x, y, z) => sd.box(x - L, y - L / 2, z, T / 2, L / 2 + T / 2, T / 2) },
    { f: (x, y, z) => sd.box(x - L, y - L, z - L / 2, T / 2, T / 2, L / 2 + T / 2 - T) },
  ];
  return partsShape(parts, [-1, -1, -1], [L + 1, L + 1, L + 1], { smooth: 0 });
}

function lorenz() {
  return (N, rand) => {
    const sig = 10, rho = 28, beta = 8 / 3, dt = 0.004;
    let x = 0.1, y = 0, z = 0;
    for (let i = 0; i < 3000; i++) {
      const dx = sig * (y - x), dy = x * (rho - z) - y, dz = x * y - beta * z;
      x += dx * dt; y += dy * dt; z += dz * dt;
    }
    const S = 14000;
    const P = new Float32Array(S * 3);
    const cum = new Float32Array(S);
    for (let i = 0; i < S; i++) {
      const dx = sig * (y - x), dy = x * (rho - z) - y, dz = x * y - beta * z;
      x += dx * dt; y += dy * dt; z += dz * dt;
      // ailes du papillon tournées vers la caméra par défaut (rotation de 38° autour de Y)
      P[i * 3] = x * 0.788 + y * 0.616; P[i * 3 + 1] = z - 25; P[i * 3 + 2] = -x * 0.616 + y * 0.788;
      if (i > 0) cum[i] = cum[i - 1] + hypot(P[i * 3] - P[i * 3 - 3], P[i * 3 + 1] - P[i * 3 - 2], P[i * 3 + 2] - P[i * 3 - 1]);
    }
    const Ltot = cum[S - 1];
    const s0 = new Float32Array(N), off = new Float32Array(N * 3);
    for (let i = 0; i < N; i++) {
      s0[i] = (i / N) * Ltot;
      const a = rand() * TAU, r = 0.35 + rand() * 0.55;
      off[i * 3] = cos(a) * r; off[i * 3 + 1] = (rand() - 0.5) * 0.6; off[i * 3 + 2] = sin(a) * r;
    }
    const find = (s) => {
      let lo = 0, hi = S - 1;
      while (hi - lo > 1) {
        const m = (lo + hi) >> 1;
        if (cum[m] < s) lo = m; else hi = m;
      }
      return lo;
    };
    const animate = (t, oP, oN) => {
      const shift = t * 9;
      for (let i = 0; i < N; i++) {
        let s = (s0[i] + shift) % Ltot;
        const j = find(s);
        const seg = cum[j + 1] - cum[j] || 1;
        const f = (s - cum[j]) / seg;
        const px = P[j * 3] + (P[j * 3 + 3] - P[j * 3]) * f;
        const py = P[j * 3 + 1] + (P[j * 3 + 4] - P[j * 3 + 1]) * f;
        const pz = P[j * 3 + 2] + (P[j * 3 + 5] - P[j * 3 + 2]) * f;
        let tx = P[j * 3 + 3] - P[j * 3], ty = P[j * 3 + 4] - P[j * 3 + 1], tz = P[j * 3 + 5] - P[j * 3 + 2];
        const tl = hypot(tx, ty, tz) || 1;
        tx /= tl; ty /= tl; tz /= tl;
        // décalage tubulaire perpendiculaire à la tangente
        let ox = off[i * 3], oy = off[i * 3 + 1], oz = off[i * 3 + 2];
        const d = ox * tx + oy * ty + oz * tz;
        ox -= d * tx; oy -= d * ty; oz -= d * tz;
        oP[i * 3] = px + ox; oP[i * 3 + 1] = py + oy; oP[i * 3 + 2] = pz + oz;
        const ol = hypot(ox, oy, oz) || 1;
        oN[i * 3] = ox / ol; oN[i * 3 + 1] = oy / ol; oN[i * 3 + 2] = oz / ol;
      }
    };
    const p = new Float32Array(N * 3), n = new Float32Array(N * 3);
    animate(0, p, n);
    return { p, n, tag: new Int16Array(N), animate, fixedScale: true };
  };
}

function mandelbulb() {
  return (N, rand) => {
    const POW = 8;
    const de = (x, y, z) => {
      let zx = x, zy = y, zz = z, dr = 1, r = 0;
      for (let i = 0; i < 10; i++) {
        r = hypot(zx, zy, zz);
        if (r > 2) break;
        const th = Math.acos(clamp(zz / (r || 1e-9), -1, 1)) * POW;
        const ph = atan2(zy, zx) * POW;
        dr = Math.pow(r, POW - 1) * POW * dr + 1;
        const zr = Math.pow(r, POW);
        zx = zr * sin(th) * cos(ph) + x;
        zy = zr * sin(th) * sin(ph) + y;
        zz = zr * cos(th) + z;
      }
      return (0.5 * Math.log(r) * r) / dr;
    };
    const M = Math.min(14000, N * 5);
    const P = new Float32Array(M * 3), Nn = new Float32Array(M * 3);
    let count = 0, tries = 0;
    while (count < M && tries < M * 3) {
      tries++;
      // rayon depuis l'extérieur vers une cible intérieure aléatoire
      let dx = rand() * 2 - 1, dy = rand() * 2 - 1, dz = rand() * 2 - 1;
      const dl = hypot(dx, dy, dz);
      if (dl > 1 || dl < 0.1) continue;
      dx /= dl; dy /= dl; dz /= dl;
      const tx = (rand() - 0.5) * 0.5, ty = (rand() - 0.5) * 0.5, tz = (rand() - 0.5) * 0.5;
      let x = tx + dx * 1.6, y = ty + dy * 1.6, z = tz + dz * 1.6;
      let hit = false;
      for (let s = 0; s < 160; s++) {
        const d = de(x, y, z);
        if (d < 0.0015) { hit = true; break; }
        x -= dx * d * 0.9; y -= dy * d * 0.9; z -= dz * d * 0.9;
        if ((x - tx) * dx + (y - ty) * dy + (z - tz) * dz < -0.2) break;
      }
      if (!hit) continue;
      const e = 0.002;
      let gx = de(x + e, y, z) - de(x - e, y, z), gy = de(x, y + e, z) - de(x, y - e, z), gz = de(x, y, z + e) - de(x, y, z - e);
      const gl = hypot(gx, gy, gz) || 1;
      P[count * 3] = x; P[count * 3 + 1] = z; P[count * 3 + 2] = y;
      Nn[count * 3] = gx / gl; Nn[count * 3 + 1] = gz / gl; Nn[count * 3 + 2] = gy / gl;
      count++;
    }
    return selectFPS({ P, N: Nn, T: new Int16Array(M), M: count }, N, rand);
  };
}

function menger() {
  return (N, rand) => {
    const f = (x, y, z) => {
      let d = sd.box(x, y, z, 1, 1, 1);
      let s = 1;
      for (let m = 0; m < 2; m++) {
        const mod = (v) => ((((v * s) % 2) + 2) % 2) - 1;
        const ax = 1 - 3 * abs(mod(x) * 1), ay = 1 - 3 * abs(mod(y)), az = 1 - 3 * abs(mod(z));
        s *= 3;
        const rx = abs(ax), ry = abs(ay), rz = abs(az);
        const da = max(rx, ry), db = max(ry, rz), dc = max(rz, rx);
        const c = (min(da, db, dc) - 1) / s;
        d = max(d, c);
      }
      return d;
    };
    const c = sampleImplicit(f, [-1.05, -1.05, -1.05], [1.05, 1.05, 1.05], Math.min(18000, N * 7), rand);
    return selectFPS(c, N, rand);
  };
}

function gyroide() {
  return (N, rand) => {
    const R = 2 * PI * 0.92;
    const f = (x, y, z) => sin(x) * cos(y) + sin(y) * cos(z) + sin(z) * cos(x);
    const c = sampleImplicit(f, [-R, -R, -R], [R, R, R], Math.min(18000, N * 6), rand, null, (x, y, z) => hypot(x, y, z) < R);
    return selectFPS(c, N, rand);
  };
}

function trefle() {
  return (N, rand) => {
    const curve = (t, o) => {
      o[0] = sin(t) + 2 * sin(2 * t);
      o[1] = cos(t) - 2 * cos(2 * t);
      o[2] = -sin(3 * t);
    };
    const r = 0.62;
    const c0 = [0, 0, 0], c1 = [0, 0, 0];
    const F = (u, v, o) => {
      curve(u, c0); curve(u + 1e-3, c1);
      let tx = c1[0] - c0[0], ty = c1[1] - c0[1], tz = c1[2] - c0[2];
      const tl = hypot(tx, ty, tz); tx /= tl; ty /= tl; tz /= tl;
      // repère : normale = tangente × axe Z (puis binormale)
      let nx = ty, ny = -tx, nz = 0;
      const nl = hypot(nx, ny, nz) || 1; nx /= nl; ny /= nl; nz /= nl;
      const bx = ty * nz - tz * ny, by = tz * nx - tx * nz, bz = tx * ny - ty * nx;
      o[0] = c0[0] + r * (cos(v) * nx + sin(v) * bx);
      o[1] = c0[1] + r * (cos(v) * ny + sin(v) * by);
      o[2] = c0[2] + r * (cos(v) * nz + sin(v) * bz);
    };
    const c = sampleParametric(F, 0, TAU, 0, TAU, Math.min(16000, N * 6), rand);
    const s = selectFPS(c, N, rand);
    const uv = s.uv;
    const tmp = [0, 0, 0];
    s.animate = (t, oP, oN) => {
      const du = 0.12 * t;
      for (let i = 0; i < N; i++) {
        const u = uv[i * 2] + du, v = uv[i * 2 + 1];
        F(u, v, tmp);
        oP[i * 3] = tmp[0]; oP[i * 3 + 1] = tmp[1]; oP[i * 3 + 2] = tmp[2];
        curve(u, c0);
        const dx = tmp[0] - c0[0], dy = tmp[1] - c0[1], dz = tmp[2] - c0[2];
        const l = hypot(dx, dy, dz) || 1;
        oN[i * 3] = dx / l; oN[i * 3 + 1] = dy / l; oN[i * 3 + 2] = dz / l;
      }
    };
    return s;
  };
}

// ============================================================ UTILISATEUR

// Analyseur d'expressions mathématiques sûr (aucun eval / new Function) :
// nombres, variables autorisées, + - * / ^ **, parenthèses, fonctions en liste blanche.
const FUNCS = {
  sin: Math.sin, cos: Math.cos, tan: Math.tan, asin: Math.asin, acos: Math.acos, atan: Math.atan, atan2: Math.atan2,
  sinh: Math.sinh, cosh: Math.cosh, tanh: Math.tanh, exp: Math.exp, log: Math.log, sqrt: Math.sqrt, abs: Math.abs,
  pow: Math.pow, min: Math.min, max: Math.max, floor: Math.floor, ceil: Math.ceil, round: Math.round, sign: Math.sign, hypot: Math.hypot,
};
const CONSTS = { PI: Math.PI, E: Math.E, pi: Math.PI };

export function compileExpr(args, source) {
  const src = String(source);
  if (src.length > 400) throw new Error('Expression trop longue');
  const toks = [];
  const re = /\s*(?:(\d+\.?\d*(?:[eE][-+]?\d+)?|\.\d+(?:[eE][-+]?\d+)?)|([A-Za-z_]\w*)|(\*\*|[-+*/^(),]))/y;
  let i = 0;
  while (i < src.length) {
    if (/\s/.test(src[i])) { i++; continue; }
    re.lastIndex = i;
    const m = re.exec(src);
    if (!m) throw new Error(`Caractère inattendu « ${src[i]} »`);
    i = re.lastIndex;
    if (m[1] !== undefined) toks.push({ t: 'num', v: parseFloat(m[1]) });
    else if (m[2] !== undefined) toks.push({ t: 'id', v: m[2] });
    else toks.push({ t: 'op', v: m[3] === '**' ? '^' : m[3] });
  }
  if (!toks.length) throw new Error('Expression vide');
  let k = 0;
  const peek = () => toks[k];
  const eat = (v) => { const tk = toks[k]; if (!tk || tk.v !== v) throw new Error(`« ${v} » attendu`); k++; };
  // grammaire : expr = terme (('+'|'-') terme)* ; terme = unaire (('*'|'/') unaire)* ;
  // unaire = '-' unaire | puissance ; puissance = atome ('^' unaire)?
  const expr = () => {
    let a = term();
    while (peek() && (peek().v === '+' || peek().v === '-')) {
      const op = toks[k++].v, b = term(), l = a;
      a = op === '+' ? (e) => l(e) + b(e) : (e) => l(e) - b(e);
    }
    return a;
  };
  const term = () => {
    let a = unary();
    while (peek() && (peek().v === '*' || peek().v === '/')) {
      const op = toks[k++].v, b = unary(), l = a;
      a = op === '*' ? (e) => l(e) * b(e) : (e) => l(e) / b(e);
    }
    return a;
  };
  const unary = () => {
    if (peek() && peek().v === '-') { k++; const a = unary(); return (e) => -a(e); }
    if (peek() && peek().v === '+') { k++; return unary(); }
    return power();
  };
  const power = () => {
    const a = atom();
    if (peek() && peek().v === '^') { k++; const b = unary(); return (e) => Math.pow(a(e), b(e)); }
    return a;
  };
  const atom = () => {
    const tk = toks[k++];
    if (!tk) throw new Error('Expression incomplète');
    if (tk.t === 'num') { const v = tk.v; return () => v; }
    if (tk.v === '(') { const a = expr(); eat(')'); return a; }
    if (tk.t === 'id') {
      if (peek() && peek().v === '(') {
        const f = Object.hasOwn(FUNCS, tk.v) ? FUNCS[tk.v] : null;
        if (!f) throw new Error(`Fonction inconnue « ${tk.v} »`);
        k++;
        const list = [];
        if (!(peek() && peek().v === ')')) {
          list.push(expr());
          while (peek() && peek().v === ',') { k++; list.push(expr()); }
        }
        eat(')');
        return (e) => f(...list.map((g) => g(e)));
      }
      const ai = args.indexOf(tk.v);
      if (ai >= 0) return (e) => e[ai];
      if (Object.hasOwn(CONSTS, tk.v)) { const v = CONSTS[tk.v]; return () => v; }
      throw new Error(`Variable inconnue « ${tk.v} » (autorisées : ${args.join(', ') || 'aucune'})`);
    }
    throw new Error(`Symbole inattendu « ${tk.v} »`);
  };
  const root = expr();
  if (k < toks.length) throw new Error(`Symbole inattendu « ${toks[k].v} »`);
  const env = new Array(args.length);
  const fn = (...a) => { for (let j = 0; j < a.length; j++) env[j] = a[j]; return root(env); };
  fn(...args.map(() => 0.3));
  return fn;
}

export function customParametric(xs, ys, zs, u0s, u1s, v0s, v1s) {
  const fx = compileExpr(['u', 'v'], xs), fy = compileExpr(['u', 'v'], ys), fz = compileExpr(['u', 'v'], zs);
  const num = (s) => compileExpr([], s)();
  const u0 = num(u0s), u1 = num(u1s), v0 = num(v0s), v1 = num(v1s);
  return (N, rand) => {
    const F = (u, v, o) => { o[0] = fx(u, v); o[1] = fy(u, v); o[2] = fz(u, v); };
    const c = sampleParametric(F, u0, u1, v0, v1, Math.min(16000, N * 6), rand);
    if (c.M < 8) throw new Error('La surface ne produit aucun point valide');
    return selectFPS(c, N, rand);
  };
}

export function customImplicit(fs, Rs) {
  const f = compileExpr(['x', 'y', 'z'], fs);
  const R = compileExpr([], Rs)();
  return (N, rand) => {
    const c = sampleImplicit(f, [-R, -R, -R], [R, R, R], Math.min(18000, N * 6), rand);
    if (c.M < 8) throw new Error('Aucun point trouvé sur f(x,y,z)=0 dans le domaine');
    return selectFPS(c, N, rand);
  };
}

export function customText(text) {
  return (N, rand) => {
    const h = 220;
    const font = 'bold 160px "Segoe UI", system-ui, sans-serif';
    const makeCanvas = (w, hh) => (typeof document !== 'undefined'
      ? Object.assign(document.createElement('canvas'), { width: w, height: hh })
      : new OffscreenCanvas(w, hh));
    const probe = makeCanvas(64, h);
    const pctx = probe.getContext('2d');
    pctx.font = font;
    const w = Math.min(4096, Math.ceil(pctx.measureText(text).width) + 40);
    const cv = makeCanvas(w, h);
    const ctx = cv.getContext('2d');
    ctx.font = font;
    ctx.fillStyle = '#fff';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, 20, h / 2);
    const img = ctx.getImageData(0, 0, cv.width, h).data;
    const W = cv.width;
    const inside = (x, y) => x >= 0 && y >= 0 && x < W && y < h && img[(y * W + x) * 4 + 3] > 128;
    const fill = [], edge = [];
    for (let y = 0; y < h; y += 1)
      for (let x = 0; x < W; x += 1) {
        if (!inside(x, y)) continue;
        fill.push(x, y);
        if (!inside(x + 1, y) || !inside(x - 1, y) || !inside(x, y + 1) || !inside(x, y - 1)) edge.push(x, y);
      }
    if (!fill.length) throw new Error('Texte vide');
    const depth = 36;
    const nf = fill.length / 2, ne = edge.length / 2;
    const aFront = nf * 2, aSide = ne * depth;
    const M = Math.min(16000, N * 6);
    const P = new Float32Array(M * 3), Nn = new Float32Array(M * 3);
    for (let i = 0; i < M; i++) {
      let x, y, z, nx = 0, ny = 0, nz = 0;
      if (rand() * (aFront + aSide) < aFront) {
        const k = (rand() * nf) | 0;
        x = fill[k * 2] + rand() - 0.5; y = fill[k * 2 + 1] + rand() - 0.5;
        const front = rand() < 0.5;
        z = front ? depth / 2 : -depth / 2;
        nz = front ? 1 : -1;
      } else {
        const k = (rand() * ne) | 0;
        const ex = edge[k * 2], ey = edge[k * 2 + 1];
        x = ex; y = ey; z = (rand() - 0.5) * depth;
        nx = (inside(ex - 1, ey) ? 1 : 0) - (inside(ex + 1, ey) ? 1 : 0);
        ny = (inside(ex, ey - 1) ? 1 : 0) - (inside(ex, ey + 1) ? 1 : 0);
        const l = hypot(nx, ny) || 1; nx /= l; ny /= l;
        ny = -ny;
      }
      P[i * 3] = x - W / 2; P[i * 3 + 1] = -(y - h / 2); P[i * 3 + 2] = z;
      Nn[i * 3] = nx; Nn[i * 3 + 1] = ny; Nn[i * 3 + 2] = nz;
    }
    return selectFPS({ P, N: Nn, T: new Int16Array(M), M }, N, rand);
  };
}

/** Lecture STL (binaire ou ASCII) et OBJ → triangles. */
export function parseMesh(name, buf) {
  const tris = [];
  const lower = name.toLowerCase();
  if (lower.endsWith('.stl')) {
    const dv = new DataView(buf);
    const n = buf.byteLength >= 84 ? dv.getUint32(80, true) : 0;
    if (buf.byteLength === 84 + n * 50 && n > 0) {
      for (let i = 0; i < n; i++) {
        const o = 84 + i * 50 + 12;
        for (let v = 0; v < 9; v++) tris.push(dv.getFloat32(o + v * 4, true));
      }
    } else {
      const txt = new TextDecoder().decode(buf);
      const re = /vertex\s+([-+\d.eE]+)\s+([-+\d.eE]+)\s+([-+\d.eE]+)/g;
      let m;
      while ((m = re.exec(txt))) tris.push(+m[1], +m[2], +m[3]);
    }
    // STL : Z vers le haut → Y vers le haut
    for (let i = 0; i < tris.length; i += 3) {
      const y = tris[i + 1], z = tris[i + 2];
      tris[i + 1] = z; tris[i + 2] = -y;
    }
  } else if (lower.endsWith('.obj')) {
    const txt = new TextDecoder().decode(buf);
    const V = [];
    for (const line of txt.split('\n')) {
      const p = line.trim().split(/\s+/);
      if (p[0] === 'v') V.push(+p[1], +p[2], +p[3]);
      else if (p[0] === 'f') {
        const ids = p.slice(1).map((s) => {
          const k = parseInt(s.split('/')[0], 10);
          return k < 0 ? V.length / 3 + k : k - 1;
        });
        for (let k = 1; k + 1 < ids.length; k++)
          for (const id of [ids[0], ids[k], ids[k + 1]]) tris.push(V[id * 3], V[id * 3 + 1], V[id * 3 + 2]);
      }
    }
  } else throw new Error('Format non pris en charge (STL ou OBJ)');
  if (tris.length < 9) throw new Error('Aucun triangle lu dans le fichier');
  return new Float32Array(tris);
}

export function customMesh(tris) {
  return (N, rand) => {
    const T = tris.length / 9;
    const cum = new Float64Array(T);
    const fn = new Float32Array(T * 3);
    let acc = 0;
    for (let t = 0; t < T; t++) {
      const o = t * 9;
      const ax = tris[o + 3] - tris[o], ay = tris[o + 4] - tris[o + 1], az = tris[o + 5] - tris[o + 2];
      const bx = tris[o + 6] - tris[o], by = tris[o + 7] - tris[o + 1], bz = tris[o + 8] - tris[o + 2];
      const nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx;
      const l = hypot(nx, ny, nz);
      acc += l / 2 || 0;
      cum[t] = acc;
      fn[t * 3] = nx / (l || 1); fn[t * 3 + 1] = ny / (l || 1); fn[t * 3 + 2] = nz / (l || 1);
    }
    const M = Math.min(16000, N * 6);
    const P = new Float32Array(M * 3), Nn = new Float32Array(M * 3);
    for (let i = 0; i < M; i++) {
      const r = rand() * acc;
      let lo = 0, hi = T - 1;
      while (lo < hi) { const m = (lo + hi) >> 1; if (cum[m] < r) lo = m + 1; else hi = m; }
      const o = lo * 9;
      let a = rand(), b = rand();
      if (a + b > 1) { a = 1 - a; b = 1 - b; }
      for (let k = 0; k < 3; k++) P[i * 3 + k] = tris[o + k] + a * (tris[o + 3 + k] - tris[o + k]) + b * (tris[o + 6 + k] - tris[o + k]);
      Nn[i * 3] = fn[lo * 3]; Nn[i * 3 + 1] = fn[lo * 3 + 1]; Nn[i * 3 + 2] = fn[lo * 3 + 2];
    }
    return selectFPS({ P, N: Nn, T: new Int16Array(M), M }, N, rand);
  };
}

// ============================================================ CATALOGUE

export const CATALOG = [
  { id: 'bloc', cat: 'physique', name: 'Bloc de transport', build: blocTransport(),
    desc: 'Forme compacte de stockage : tous les modules verrouillés en cube, consommation minimale.' },
  { id: 'armure', cat: 'physique', name: 'Armure', build: armure(),
    desc: 'Exosquelette complet : casque à visière, plastron, épaulières, gantelets, jambières. Chaque plaque est une sous-machine.' },
  { id: 'epee', cat: 'physique', name: 'Épée', build: epee(),
    desc: 'Lame à section losange effilée, garde, poignée et pommeau. Les modules du tranchant passent en état cristallin.' },
  { id: 'bouclier', cat: 'physique', name: 'Bouclier', build: bouclier(),
    desc: 'Écu en amande cintré avec umbo central et renforts en croix.' },
  { id: 'bras', cat: 'physique', name: 'Bras robotique', build: brasRobotique(),
    desc: 'Manipulateur 6 axes vivant : lacet, épaule, coude, poignet en roulis continu et pince qui s’ouvre et se ferme.' },
  { id: 'drone', cat: 'physique', name: 'Drone quadrirotor', build: drone(),
    desc: 'Les quatre hélices sont faites de modules qui tournent réellement, en sens alternés.' },
  { id: 'engrenages', cat: 'physique', name: 'Train d’engrenages', build: engrenages(),
    desc: 'Trois roues dentées engrenées (16, 10 et 8 dents) aux rapports de vitesse exacts.' },

  { id: 'tesseract', cat: 'theorique', name: 'Tesseract 4D', build: tesseract(),
    desc: 'Hypercube : 16 sommets, 32 arêtes, 24 faces. Rotation dans les plans XW et ZW puis projection perspective en 3D.' },
  { id: 'hopf', cat: 'theorique', name: 'Fibration de Hopf', build: hopf(),
    desc: 'L’hypersphère S³ découpée en cercles tous enlacés deux à deux, projetée stéréographiquement. Les modules circulent le long des fibres.' },
  { id: 'klein', cat: 'theorique', name: 'Bouteille de Klein', build: klein(),
    desc: 'Surface fermée sans intérieur ni extérieur : elle se traverse elle-même en 3D, pas en 4D.' },
  { id: 'mobius', cat: 'theorique', name: 'Ruban de Möbius', build: mobius(),
    desc: 'Une seule face : les modules qui circulent reviennent après un tour la tête en bas (normale inversée).' },
  { id: 'boy', cat: 'theorique', name: 'Surface de Boy', build: boy(),
    desc: 'Immersion du plan projectif réel dans l’espace (paramétrisation d’Apéry), symétrie d’ordre 3.' },
  { id: 'penrose', cat: 'theorique', name: 'Triangle de Penrose', build: penrose(),
    desc: 'Objet impossible : trois barres à angles droits qui se referment. Utilisez « Vue impossible » pour l’aligner.' },
  { id: 'lorenz', cat: 'theorique', name: 'Attracteur de Lorenz', build: lorenz(),
    desc: 'Le chaos déterministe (σ=10, ρ=28, β=8/3) : les modules s’écoulent le long de la trajectoire.' },
  { id: 'mandelbulb', cat: 'theorique', name: 'Mandelbulb', build: mandelbulb(),
    desc: 'Fractale 3D de puissance 8, surface obtenue par lancer de rayons sur l’estimateur de distance.' },
  { id: 'menger', cat: 'theorique', name: 'Éponge de Menger', build: menger(),
    desc: 'Fractale (niveau 2 affiché) : à la limite de l’infini, son volume est nul et sa surface infinie.' },
  { id: 'gyroide', cat: 'theorique', name: 'Gyroïde', build: gyroide(),
    desc: 'Surface minimale triplement périodique, sans aucune droite ni plan de symétrie, présente dans les ailes de papillons.' },
  { id: 'trefle', cat: 'theorique', name: 'Nœud de trèfle', build: trefle(),
    desc: 'Le nœud non trivial le plus simple : impossible à dénouer sans couper. Les modules circulent dans le tube.' },
];

/**
 * Pipeline : construction brute → normalisation → espacement → liaisons.
 * Le regroupement en sous-machines est fait à la demande (dépend de K).
 */
export function buildShape(def, N, seed = 7, buildFn = def.build) {
  const rand = rng(seed + N * 13 + def.id.length * 101);
  const raw = buildFn(N, rand);
  const p = raw.p, n = raw.n;
  // normalisation : centre de la boîte englobante, rayon 8.5
  let minx = 1e9, miny = 1e9, minz = 1e9, maxx = -1e9, maxy = -1e9, maxz = -1e9;
  for (let i = 0; i < N; i++) {
    const x = p[i * 3], y = p[i * 3 + 1], z = p[i * 3 + 2];
    if (x < minx) minx = x; if (x > maxx) maxx = x;
    if (y < miny) miny = y; if (y > maxy) maxy = y;
    if (z < minz) minz = z; if (z > maxz) maxz = z;
  }
  const cx = (minx + maxx) / 2, cy = (miny + maxy) / 2, cz = (minz + maxz) / 2;
  let R = 0;
  for (let i = 0; i < N; i++) R = max(R, hypot(p[i * 3] - cx, p[i * 3 + 1] - cy, p[i * 3 + 2] - cz));
  const k = 8.5 / (R || 1);
  const cur = new Float32Array(N * 3), curN = new Float32Array(n);
  for (let i = 0; i < N * 3; i += 3) {
    cur[i] = (p[i] - cx) * k; cur[i + 1] = (p[i + 1] - cy) * k; cur[i + 2] = (p[i + 2] - cz) * k;
  }
  const spacing = medianSpacing(cur, N, rand);
  const bonds = neighbourBonds(cur, N, spacing * 1.75, 3);
  const rawP = raw.animate ? new Float32Array(N * 3) : null, rawN = raw.animate ? new Float32Array(N * 3) : null;
  const shape = {
    def, N, spacing, bonds,
    tag: raw.tag || new Int16Array(N),
    base: cur.slice(),
    p: cur, n: curN,
    dynamic: !!raw.animate,
    clusterCache: new Map(),
    update(t) {
      if (!raw.animate) return;
      raw.animate(t, rawP, rawN);
      for (let i = 0; i < N * 3; i += 3) {
        cur[i] = (rawP[i] - cx) * k; cur[i + 1] = (rawP[i + 1] - cy) * k; cur[i + 2] = (rawP[i + 2] - cz) * k;
        curN[i] = rawN[i]; curN[i + 1] = rawN[i + 1]; curN[i + 2] = rawN[i + 2];
      }
    },
    clusters(K) {
      if (!this.clusterCache.has(K)) this.clusterCache.set(K, balancedClusters(this.base, N, K, rng(K * 31 + N)));
      return this.clusterCache.get(K);
    },
  };
  return shape;
}

/** Gabarit de la mini-machine (sous-machine repliée en drone). */
export function podTemplate(m, spacing) {
  const rand = rng(m * 7 + 3);
  const f = (x, y, z) => {
    let d = sd.ellipsoid(x, y, z, 0.9, 0.55, 1.35);
    d = sd.smin(d, sd.box(abs(x) - 1.2, y, z + 0.25, 0.55, 0.07, 0.45, 0.05), 0.15);
    d = sd.smin(d, sd.box(x, y - 0.55, z + 0.7, 0.05, 0.3, 0.4, 0.04), 0.1);
    return d;
  };
  const c = sampleImplicit(f, [-1.9, -0.9, -1.5], [1.9, 1, 1.5], Math.max(m * 8, 400), rand);
  const s = selectFPS(c, m, rand);
  const sp = medianSpacing(s.p, m, rand);
  const k = spacing / (sp || 1);
  for (let i = 0; i < m * 3; i++) s.p[i] *= k;
  return { p: s.p, n: s.n, bonds: neighbourBonds(s.p, m, spacing * 1.75, 3) };
}

/** Reconstruit une forme calculée par le serveur (données base64). */
export function shapeFromData(def, d) {
  const dec = (s, T) => {
    const bin = atob(s);
    const u8 = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
    return new T(u8.buffer);
  };
  const p = dec(d.p, Float32Array);
  const shape = {
    def, N: d.N, spacing: d.spacing,
    bonds: dec(d.bonds, Uint32Array),
    tag: dec(d.tag, Int16Array),
    base: p.slice(), p, n: dec(d.n, Float32Array),
    dynamic: false,
    remote: true,
    clusterCache: new Map([[d.K, { labels: dec(d.labels, Int16Array), centroids: dec(d.centroids, Float32Array) }]]),
    update() {},
    clusters(K) {
      if (!this.clusterCache.has(K)) this.clusterCache.set(K, balancedClusters(this.base, this.N, K, rng(K * 31 + this.N)));
      return this.clusterCache.get(K);
    },
  };
  return shape;
}

/** Construit une Shape directement depuis des buffers typés (ex: sculpture 3D utilisateur ou Worker). */
export function shapeFromBuffers(def, d) {
  const p = d.p instanceof Float32Array ? d.p : new Float32Array(d.p);
  const n = d.n instanceof Float32Array ? d.n : new Float32Array(d.n);
  const tag = d.tag instanceof Int16Array ? d.tag : new Int16Array(d.tag);
  const bonds = d.bonds instanceof Uint32Array ? d.bonds : new Uint32Array(d.bonds);
  const clusterCache = new Map();
  if (d.K && d.labels && d.centroids) {
    clusterCache.set(d.K, {
      labels: d.labels instanceof Int16Array ? d.labels : new Int16Array(d.labels),
      centroids: d.centroids instanceof Float32Array ? d.centroids : new Float32Array(d.centroids),
    });
  }
  return {
    def,
    N: d.N,
    spacing: d.spacing,
    bonds,
    tag,
    base: p.slice(),
    p,
    n,
    dynamic: false,
    clusterCache,
    update() {},
    clusters(K) {
      if (!this.clusterCache.has(K)) this.clusterCache.set(K, balancedClusters(this.base, this.N, K, rng(K * 31 + this.N)));
      return this.clusterCache.get(K);
    },
  };
}
