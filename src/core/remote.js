// Service de calcul des formes : cache → serveur distant → Web Worker local → fallback direct.

import { buildShape, shapeFromData, shapeFromBuffers } from './shapes.js';

/* global __OMNI_SERVER__ */
const BUILD_SERVER = typeof __OMNI_SERVER__ !== 'undefined' ? __OMNI_SERVER__ : '';

async function fetchJSON(url, opts = {}, ms = 20000) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), ms);
  try {
    const r = await fetch(url, { ...opts, signal: ctl.signal });
    const j = await r.json();
    if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
    return j;
  } finally {
    clearTimeout(timer);
  }
}

export function createShapeService(log = () => {}) {
  const server = (new URLSearchParams(location.search).get('server') ?? BUILD_SERVER).replace(/\/$/, '');
  const state = { server, up: false, checked: !server };
  const dynamicIds = new Set();
  const cache = new Map();
  let waking = null;

  // Web Worker dédié (aucun gel de l'interface lors des builds lourds)
  let worker = null;
  let nextReq = 1;
  const inflight = new Map();
  if (typeof Worker !== 'undefined') {
    try {
      worker = new Worker('assets/worker.js', { type: 'module' });
      worker.onmessage = (e) => {
        const d = e.data;
        const job = inflight.get(d.reqId);
        if (!job) return;
        inflight.delete(d.reqId);
        if (d.error) job.reject(new Error(d.error));
        else job.resolve(d);
      };
      worker.onerror = () => {
        for (const job of inflight.values()) job.reject(new Error('Worker indisponible'));
        inflight.clear();
        worker = null;
      };
    } catch {
      worker = null;
    }
  }

  function runWorker(def, N, K) {
    if (!worker || dynamicIds.has(def.id)) return Promise.resolve(null);
    let msg = null;
    if (!def.id.startsWith('custom-') && !def.rawVoxels) {
      msg = { kind: 'catalog', id: def.id, N, K };
    } else if (def.workerSpec) {
      msg = { ...def.workerSpec, id: def.id, N, K };
    } else {
      return Promise.resolve(null);
    }
    return new Promise((resolve, reject) => {
      const reqId = nextReq++;
      inflight.set(reqId, { resolve, reject });
      worker.postMessage({ reqId, ...msg });
    }).then((d) => {
      if (!d || d.dynamic) {
        if (d?.dynamic) dynamicIds.add(def.id);
        return null;
      }
      return shapeFromBuffers(def, d);
    }).catch(() => null);
  }

  function wake() {
    if (!server) return Promise.resolve(false);
    if (waking) return waking;
    waking = (async () => {
      for (let attempt = 0; attempt < 2 && !state.up; attempt++) {
        try {
          await fetchJSON(`${server}/health`, {}, 6000);
          state.up = true;
        } catch {
          /* repli worker local */
        }
      }
      state.checked = true;
      log(state.up ? 'Serveur de calcul connecté' : 'Calcul local multi-thread (Web Worker)', state.up ? 'ok' : '');
      return state.up;
    })();
    return waking;
  }

  async function computeRemote(def, N, K) {
    if (!state.up || dynamicIds.has(def.id)) return null;
    let d;
    if (def.remote) {
      d = await fetchJSON(`${server}/api/custom`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...def.remote, N, K }),
      }, 25000);
    } else if (!def.id.startsWith('custom-') && !def.rawVoxels) {
      d = await fetchJSON(`${server}/api/shape?id=${encodeURIComponent(def.id)}&N=${N}&K=${K}`, {}, 25000);
    } else return null;
    if (d.dynamic) { dynamicIds.add(def.id); return null; }
    return shapeFromData(def, d);
  }

  async function get(def, N, K) {
    const key = `${def.id}|${N}`;
    if (cache.has(key)) return cache.get(key);
    let shape = null;
    let where = 'local';
    const t0 = performance.now();
    try {
      shape = await computeRemote(def, N, K);
      if (shape) where = 'serveur';
    } catch {
      shape = null;
    }
    if (!shape) {
      shape = await runWorker(def, N, K);
      if (shape) where = 'worker';
    }
    if (!shape) {
      shape = buildShape(def, N);
      where = 'local';
    }
    shape.clusters(K);
    cache.set(key, shape);
    log(`« ${def.name} » : ${N} modules (${where}, ${Math.round(performance.now() - t0)} ms)`);
    return shape;
  }

  function registerCustom(def) {
    cache.set(`${def.id}|${def.N}`, def);
  }

  return { state, wake, get, registerCustom };
}
