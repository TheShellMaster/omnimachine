// Objets formables par les nanomachines et leur ancrage sur le corps.
//   grip    : tenu dans le poing (lame dans l'axe du pouce)
//   forearm : fixé sur l'avant-bras (bouclier)
//   orb     : flotte au-dessus de la main (objets théoriques)
// Chaque forme est échantillonnée par le moteur de formes (rayon normalisé 8,5).

import * as THREE from 'three';

export const FORMS = [
  { id: 'epee', name: 'Épée', mount: 'grip', size: 1.05 },
  { id: 'bouclier', name: 'Bouclier', mount: 'forearm', size: 0.72 },
  { id: 'drone', name: 'Drone', mount: 'orb', size: 0.42 },
  { id: 'engrenages', name: 'Engrenages', mount: 'orb', size: 0.42 },
  { id: 'tesseract', name: 'Tesseract 4D', mount: 'orb', size: 0.5 },
  { id: 'hopf', name: 'Fibration de Hopf', mount: 'orb', size: 0.5 },
  { id: 'klein', name: 'Bouteille de Klein', mount: 'orb', size: 0.45 },
  { id: 'trefle', name: 'Nœud de trèfle', mount: 'orb', size: 0.45 },
  { id: 'gyroide', name: 'Gyroïde', mount: 'orb', size: 0.45 },
  { id: 'mandelbulb', name: 'Mandelbulb', mount: 'orb', size: 0.45 },
];

const _x = new THREE.Vector3(), _y = new THREE.Vector3(), _z = new THREE.Vector3();
const _m = new THREE.Matrix4();

/** Point de prise d'une forme (repère normalisé) : poignée pour une arme, centre sinon. */
export function gripPoint(form, shape) {
  if (form.mount !== 'grip') return new THREE.Vector3();
  let lo = Infinity, hi = -Infinity;
  for (let i = 1; i < shape.base.length; i += 3) { lo = Math.min(lo, shape.base[i]); hi = Math.max(hi, shape.base[i]); }
  // la poignée de l'épée occupe 8 à 30 % de la hauteur depuis le pommeau
  return new THREE.Vector3(0, lo + (hi - lo) * 0.19, 0);
}

/**
 * Matrice monde de l'ancrage : forme normalisée → monde.
 * @param {object} c personnage ; @param {string} side 'L'|'R'
 * @param {{pos,normal,finger}} palm repère de la paume (monde)
 */
export function mountMatrix(form, c, side, palm, grip, time, out) {
  const scale = form.size / 17; // diamètre normalisé = 17
  if (form.mount === 'grip') {
    // lame dans l'axe du pouce, comme une épée tenue au poing
    c.arms[side].hand.getWorldQuaternion(_q);
    _y.copy(c.arms[side].thumbLocal).applyQuaternion(_q);
    _z.copy(palm.normal);
    _x.crossVectors(_y, _z).normalize();
    _z.crossVectors(_x, _y).normalize();
    _pos.copy(palm.pos).addScaledVector(palm.normal, 0.025);
  } else if (form.mount === 'forearm') {
    const arm = c.arms[side];
    arm.lower.getWorldPosition(_a);
    arm.hand.getWorldPosition(_b);
    _y.subVectors(_b, _a).normalize();
    _z.copy(palm.normal).negate();
    _x.crossVectors(_y, _z).normalize();
    _z.crossVectors(_x, _y).normalize();
    _pos.lerpVectors(_a, _b, 0.55).addScaledVector(_z, 0.07);
  } else {
    // en orbite au-dessus de la main, rotation lente autour de la verticale
    const a = time * 0.6;
    _x.set(Math.cos(a), 0, -Math.sin(a));
    _y.set(0, 1, 0);
    _z.set(Math.sin(a), 0, Math.cos(a));
    _pos.copy(palm.pos).add(_up.set(0, form.size * 0.62 + 0.08, 0));
  }
  _m.makeBasis(_x, _y, _z).scale(_s.set(scale, scale, scale));
  _m.setPosition(_pos);
  out.copy(_m).multiply(_t.makeTranslation(-grip.x, -grip.y, -grip.z));
  return out;
}

/** Objet théorique tenu entre les deux mains : taille proportionnelle à leur écart. */
export function dualMatrix(form, pL, pR, time, out) {
  const span = pL.distanceTo(pR);
  const scale = Math.max(0.2, span * 0.85) / 17;
  const a = time * 0.4;
  _x.set(Math.cos(a), 0, -Math.sin(a));
  _y.set(0, 1, 0);
  _z.set(Math.sin(a), 0, Math.cos(a));
  _m.makeBasis(_x, _y, _z).scale(_s.set(scale, scale, scale));
  _m.setPosition(_pos.lerpVectors(pL, pR, 0.5));
  return out.copy(_m);
}

const _q = new THREE.Quaternion(), _a = new THREE.Vector3(), _b = new THREE.Vector3();
const _pos = new THREE.Vector3(), _up = new THREE.Vector3(), _s = new THREE.Vector3(), _t = new THREE.Matrix4();
