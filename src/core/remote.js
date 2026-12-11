// Client du serveur de calcul (Render), partagé par toutes les pages.
// Adresse : ?server=… dans l'URL, sinon celle fixée au build (OMNI_SERVER), sinon calcul local.

import { buildShape, shapeFromData } from './shapes.js';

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

/**
 * @param {(msg: string, kind?: string) => void} log
 */
export function createShapeService(log = () => {}) {
  const server = (new URLSearchParams(location.search).get('server') ?? BUILD_SERVER).replace(/\/$/, '');
  const state = { server, up: false, checked: !server };
  const dynamicIds = new Set();
  const cache = new Map();
  let waking = null;

  /** Réveille le serveur (le palier gratuit de Render s'endort : jusqu'à ~1 min). */
  function wake() {
    if (!server) return Promise.resolve(false);
    if (waking) return waking;
    waking = (async () => {
      for (let attempt = 0; attempt < 4 && !state.up; attempt++) {
        try {
          await fetchJSON(`${server}/health`, {}, 25000);
          state.up = true;
        } catch {
          /* nouvel essai */
        }
      }
      state.checked = true;
      log(state.up ? 'Serveur de calcul en ligne' : 'Serveur de calcul injoignable : calcul local', state.up ? 'ok' : 'warn');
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
      }, 45000);
    } else if (!def.id.startsWith('custom-')) {
      d = await fetchJSON(`${server}/api/shape?id=${encodeURIComponent(def.id)}&N=${N}&K=${K}`, {}, 45000);
    } else return null;
    if (d.dynamic) { dynamicIds.add(def.id); return null; }
    return shapeFromData(def, d);
  }

  /** Forme prête à l'emploi : cache → serveur → calcul local. */
  async function get(def, N, K) {
    const key = `${def.id}|${N}`;
    if (cache.has(key)) return cache.get(key);
    let shape = null;
    const t0 = performance.now();
    try {
      shape = await computeRemote(def, N, K);
    } catch (e) {
      log(`Serveur : ${e.message}, calcul local`, 'warn');
    }
    const where = shape ? 'serveur' : 'local';
    if (!shape) shape = buildShape(def, N);
    shape.clusters(K);
    cache.set(key, shape);
    log(`« ${def.name} » : ${N} cases (${where}, ${Math.round(performance.now() - t0)} ms)`);
    return shape;
  }

  return { state, wake, get };
}
