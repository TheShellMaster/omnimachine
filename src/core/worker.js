// Web Worker pour le calcul hors thread principal des formes lourdes,
// du regroupement équilibré en sous-machines et du treillis modulaire.

import { CATALOG, buildShape, customParametric, customImplicit, customText, customMesh } from './shapes.js';
import { snapToLattice } from './structure.js';

const defById = Object.fromEntries(CATALOG.map((d) => [d.id, d]));

self.onmessage = (e) => {
  const { reqId, kind, id, N, K, spec, lattice } = e.data;
  try {
    let def = null;
    if (kind === 'catalog') {
      def = defById[id];
      if (!def) throw new Error(`Forme inconnue : ${id}`);
    } else if (kind === 'param') {
      def = { id, name: 'Surface paramétrique', build: customParametric(spec.x, spec.y, spec.z, spec.u0, spec.u1, spec.v0, spec.v1) };
    } else if (kind === 'impl') {
      def = { id, name: 'Surface implicite', build: customImplicit(spec.f, spec.R) };
    } else if (kind === 'text') {
      def = { id, name: spec.text, build: customText(spec.text) };
    } else if (kind === 'mesh') {
      const tris = spec.tris instanceof Float32Array ? spec.tris : new Float32Array(spec.tris);
      def = { id, name: spec.name || 'Maillage', build: customMesh(tris) };
    } else {
      throw new Error(`Type de tâche worker inconnu : ${kind}`);
    }

    const shape = buildShape(def, N);
    if (shape.dynamic) {
      // Les formes dynamiques conservent leur fermeture d'animation côté principal
      self.postMessage({ reqId, dynamic: true });
      return;
    }

    let p = shape.base;
    let bonds = shape.bonds;
    let spacing = shape.spacing;
    if (lattice) {
      const snapped = snapToLattice(p, N, spacing);
      p = snapped.pos;
      bonds = snapped.bonds;
    }
    shape.base = p;
    shape.p = p;
    shape.bonds = bonds;

    const cl = shape.clusters(K);
    const payload = {
      reqId,
      dynamic: false,
      N: shape.N,
      K,
      spacing,
      p,
      n: shape.n,
      tag: shape.tag,
      bonds,
      labels: cl.labels,
      centroids: cl.centroids,
    };
    const transfer = [p.buffer, shape.n.buffer, shape.tag.buffer, bonds.buffer, cl.labels.buffer, cl.centroids.buffer];
    self.postMessage(payload, transfer);
  } catch (err) {
    self.postMessage({ reqId, error: err?.message || String(err) });
  }
};
