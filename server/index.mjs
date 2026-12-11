// Serveur de calcul OMNIMACHINE (déployé sur Render).
// Il calcule les formes lourdes (échantillonnage, sous-machines, liaisons) à la place du navigateur.
//   GET /health
//   GET /api/catalog
//   GET /api/shape?id=armure&N=1920&K=16
//   POST /api/custom  { kind: 'param'|'impl'|'mesh', N, K, ... }
// Réponse : tableaux binaires encodés en base64 (Float32 / Uint32 / Int16).

import { createServer } from 'node:http';
import { CATALOG, buildShape, customParametric, customImplicit, customMesh } from '../src/core/shapes.js';

const PORT = process.env.PORT || 8787;
const MAX_BODY = 8 * 1024 * 1024;
const ALLOWED_N = (N) => Number.isInteger(N) && N >= 96 && N <= 3840 && N % 96 === 0;
const ALLOWED_K = [8, 12, 16, 24, 32];
const cache = new Map();
const CACHE_MAX = 120;

const b64 = (ta) => Buffer.from(ta.buffer, ta.byteOffset, ta.byteLength).toString('base64');

function serialize(shape, K) {
  const { labels, centroids } = shape.clusters(K);
  return {
    id: shape.def.id,
    N: shape.N,
    K,
    dynamic: shape.dynamic,
    spacing: shape.spacing,
    p: b64(shape.base),
    n: b64(shape.n),
    tag: b64(shape.tag),
    bonds: b64(shape.bonds),
    labels: b64(labels),
    centroids: b64(centroids),
  };
}

function remember(key, value) {
  cache.set(key, value);
  if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
  return value;
}

function send(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Cache-Control': code === 200 ? 'public, max-age=86400' : 'no-store',
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) { reject(new Error('Requête trop volumineuse')); req.destroy(); }
      else chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (req.method === 'OPTIONS') return send(res, 204, {});
  try {
    if (url.pathname === '/' || url.pathname === '/health') {
      return send(res, 200, { ok: true, service: 'omnimachine-compute', shapes: CATALOG.length, cached: cache.size });
    }
    if (url.pathname === '/api/catalog') {
      return send(res, 200, CATALOG.map(({ id, cat, name, desc }) => ({ id, cat, name, desc })));
    }
    if (url.pathname === '/api/shape' && req.method === 'GET') {
      const id = url.searchParams.get('id');
      const N = +url.searchParams.get('N');
      const K = +url.searchParams.get('K');
      const def = CATALOG.find((d) => d.id === id);
      if (!def) return send(res, 404, { error: 'Forme inconnue' });
      if (!ALLOWED_N(N) || !ALLOWED_K.includes(K) || N % K) return send(res, 400, { error: 'Paramètres N/K invalides' });
      const key = `${id}|${N}|${K}`;
      if (cache.has(key)) return send(res, 200, cache.get(key));
      const t0 = Date.now();
      const shape = buildShape(def, N);
      // Les formes animées gardent leur animation côté navigateur : on ne renvoie rien.
      if (shape.dynamic) return send(res, 200, remember(key, { id, dynamic: true }));
      const out = serialize(shape, K);
      out.ms = Date.now() - t0;
      return send(res, 200, remember(key, out));
    }
    if (url.pathname === '/api/custom' && req.method === 'POST') {
      const body = JSON.parse(await readBody(req));
      const N = +body.N, K = +body.K;
      if (!ALLOWED_N(N) || !ALLOWED_K.includes(K) || N % K) return send(res, 400, { error: 'Paramètres N/K invalides' });
      let build;
      if (body.kind === 'param') build = customParametric(body.x, body.y, body.z, body.u0, body.u1, body.v0, body.v1);
      else if (body.kind === 'impl') build = customImplicit(body.f, body.R);
      else if (body.kind === 'mesh') {
        const raw = Buffer.from(String(body.tris || ''), 'base64');
        const tris = new Float32Array(raw.buffer, raw.byteOffset, Math.floor(raw.byteLength / 4));
        if (tris.length < 9) return send(res, 400, { error: 'Maillage vide' });
        build = customMesh(tris);
      } else return send(res, 400, { error: 'Type de forme inconnu' });
      const t0 = Date.now();
      const shape = buildShape({ id: `custom-${body.kind}`, name: 'custom', build }, N);
      const out = serialize(shape, K);
      out.ms = Date.now() - t0;
      return send(res, 200, out);
    }
    return send(res, 404, { error: 'Route inconnue' });
  } catch (e) {
    return send(res, 400, { error: e.message });
  }
});

server.listen(PORT, () => console.log(`omnimachine-compute sur le port ${PORT}`));
