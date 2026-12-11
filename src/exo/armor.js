// Exosquelette d'assistance : plaques fixées aux os du personnage, dimensionnées sur son corps réel
// (rayon des membres mesuré sur le maillage), vérins hydrauliques aux genoux et aux coudes,
// réacteur dorsal, protection de mâchoire et capteurs latéraux du casque.

import * as THREE from 'three';

const Y = new THREE.Vector3(0, 1, 0);
const CYAN = 0x3ee7ff;
const _dir = new THREE.Vector3(), _q = new THREE.Quaternion();

const materials = {
  plate: new THREE.MeshStandardMaterial({ color: 0x252b35, metalness: 0.92, roughness: 0.32, side: THREE.DoubleSide }),
  frame: new THREE.MeshStandardMaterial({ color: 0x58606e, metalness: 0.95, roughness: 0.25 }),
  glow: new THREE.MeshBasicMaterial({ color: CYAN, toneMapped: false }),
  glowSoft: new THREE.MeshBasicMaterial({ color: new THREE.Color(CYAN).multiplyScalar(0.55), toneMapped: false }),
};

/** Rayon d'un membre (cm, repère local de l'os), mesuré sur les sommets qu'il influence le plus. */
function limbRadius(body, bone, child) {
  const skel = body.skeleton;
  const bi = skel.bones.indexOf(bone);
  const geo = body.geometry;
  const si = geo.attributes.skinIndex, sw = geo.attributes.skinWeight;
  const inv = new THREE.Matrix4().copy(bone.matrixWorld).invert();
  const axis = child.position.clone().normalize();
  const len = child.position.length();
  const v = new THREE.Vector3();
  const radii = [];
  for (let i = 0; i < si.count; i++) {
    let best = 0, bk = -1;
    for (let k = 0; k < 4; k++) {
      const w = sw.getComponent(i, k);
      if (w > best) { best = w; bk = si.getComponent(i, k); }
    }
    if (bk !== bi) continue;
    body.getVertexPosition(i, v);
    v.applyMatrix4(body.matrixWorld).applyMatrix4(inv);
    const t = v.dot(axis);
    if (t < len * 0.15 || t > len * 0.85) continue;
    radii.push(v.addScaledVector(axis, -t).length());
  }
  radii.sort((a, b) => a - b);
  return radii.length ? radii[Math.floor(radii.length * 0.8)] : len * 0.12;
}

/** Direction du monde exprimée dans le repère local d'un os (au repos). */
function localDir(bone, worldDir) {
  return worldDir.clone().applyQuaternion(bone.getWorldQuaternion(new THREE.Quaternion()).invert()).normalize();
}

/**
 * Plaques cylindriques segmentées autour de l'axe de l'os.
 * @param {number} count nombre de plaques, centrées sur la direction `out`
 */
function limbPlates(bone, child, radius, { count = 3, arc = 1.15, gap = 0.12, from = 0.12, to = 0.82, scale = 1.22, taper = 0.9, out }) {
  const group = new THREE.Group();
  const len = child.position.length();
  const axis = child.position.clone().normalize();
  const align = new THREE.Quaternion().setFromUnitVectors(Y, axis);
  const outCyl = out.clone().applyQuaternion(align.clone().invert());
  const thetaOut = Math.atan2(outCyl.x, outCyl.z);
  const h = (to - from) * len;
  const r = radius * scale;
  for (let k = 0; k < count; k++) {
    const center = thetaOut + (k - (count - 1) / 2) * (arc + gap);
    const plate = new THREE.Mesh(new THREE.CylinderGeometry(r * taper, r, h, 10, 1, true, center - arc / 2, arc), materials.plate);
    group.add(plate);
    // liseré lumineux sur le bord de chaque plaque
    const edge = new THREE.Mesh(new THREE.CylinderGeometry(r * 1.01, r * 1.01, h * 0.05, 10, 1, true, center - arc / 2 + 0.06, arc - 0.12), materials.glow);
    edge.position.y = -h * 0.32;
    group.add(edge);
  }
  // bagues de maintien aux extrémités
  for (const yy of [-h / 2, h / 2]) {
    const ring = new THREE.Mesh(new THREE.TorusGeometry(r * (yy > 0 ? taper : 1) * 0.98, r * 0.06, 6, 20), materials.frame);
    ring.rotation.x = Math.PI / 2;
    ring.position.y = yy;
    group.add(ring);
  }
  group.quaternion.copy(align);
  group.position.copy(axis).multiplyScalar((from + to) / 2 * len);
  bone.add(group);
  return group;
}

/** Calotte (épaulière, genouillère) orientée vers `out`. */
function cap(bone, radius, out, { offset = 0, phi = 0.45 } = {}) {
  const g = new THREE.Group();
  const shell = new THREE.Mesh(new THREE.SphereGeometry(radius, 14, 8, 0, Math.PI * 2, 0, Math.PI * phi), materials.plate);
  const rim = new THREE.Mesh(new THREE.TorusGeometry(radius * Math.sin(Math.PI * phi), radius * 0.05, 6, 24), materials.glow);
  rim.rotation.x = Math.PI / 2;
  rim.position.y = radius * Math.cos(Math.PI * phi);
  g.add(shell, rim);
  g.quaternion.setFromUnitVectors(Y, out);
  g.position.copy(out).multiplyScalar(offset);
  bone.add(g);
  return g;
}

/** Point d'attache d'un vérin, solidaire d'un os. */
function anchor(bone, localPos) {
  const o = new THREE.Object3D();
  o.position.copy(localPos);
  bone.add(o);
  return o;
}

class Piston {
  constructor(scene, a, b, radius) {
    this.a = a; this.b = b;
    this.barrel = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, 1, 10), materials.frame);
    this.rod = new THREE.Mesh(new THREE.CylinderGeometry(radius * 0.55, radius * 0.55, 1, 8), materials.glowSoft);
    this.joint = new THREE.Mesh(new THREE.SphereGeometry(radius * 1.3, 10, 6), materials.glow);
    scene.add(this.barrel, this.rod, this.joint);
    this.pa = new THREE.Vector3(); this.pb = new THREE.Vector3();
    this.rest = null;
    this.extension = 0;
  }
  update() {
    this.a.getWorldPosition(this.pa);
    this.b.getWorldPosition(this.pb);
    const d = this.pa.distanceTo(this.pb);
    if (this.rest === null) this.rest = d;
    this.extension = d / this.rest;
    const dir = _dir.subVectors(this.pb, this.pa).normalize();
    const q = _q.setFromUnitVectors(Y, dir);
    // le corps du vérin part de A, la tige sort de B : ils coulissent l'un dans l'autre
    const bl = this.rest * 0.62;
    this.barrel.scale.set(1, bl, 1);
    this.barrel.quaternion.copy(q);
    this.barrel.position.copy(this.pa).addScaledVector(dir, bl / 2);
    this.rod.scale.set(1, bl, 1);
    this.rod.quaternion.copy(q);
    this.rod.position.copy(this.pb).addScaledVector(dir, -bl / 2);
    this.joint.position.copy(this.pa);
  }
}

/**
 * Construit l'exosquelette sur le personnage.
 * @returns {{ update(): void, pistons: Piston[], cores: THREE.Mesh[] }}
 */
export function buildArmor(character, scene) {
  const { body } = character;
  const B = (side, part) => character.bone(side, part);
  const fwd = new THREE.Vector3(0, 0, 1), up = new THREE.Vector3(0, 1, 0);
  const pistons = [];
  const cores = [];

  for (const s of ['L', 'R']) {
    const lat = new THREE.Vector3(s === 'L' ? 1 : -1, 0, 0);
    // ----- bras
    const arm = B(s, 'Arm'), fore = B(s, 'ForeArm'), hand = B(s, 'Hand');
    const rArm = limbRadius(body, arm, fore), rFore = limbRadius(body, fore, hand);
    limbPlates(arm, fore, rArm, { count: 2, arc: 1.3, from: 0.2, to: 0.78, out: localDir(arm, lat.clone().add(up).normalize()) });
    cap(arm, rArm * 2.1, localDir(arm, lat.clone().multiplyScalar(0.6).add(up).normalize()), { offset: rArm * 0.15, phi: 0.42 });
    limbPlates(fore, hand, rFore, { count: 3, arc: 1.2, from: 0.08, to: 0.8, out: localDir(fore, up), scale: 1.25 });
    // bracelet de commande au poignet
    const wrist = new THREE.Mesh(new THREE.TorusGeometry(rFore * 1.15, rFore * 0.12, 8, 24), materials.glow);
    wrist.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), hand.position.clone().normalize());
    wrist.position.copy(hand.position).multiplyScalar(0.9);
    fore.add(wrist);
    cores.push(wrist);
    // vérin de coude (côté extenseur)
    const back = localDir(arm, fwd.clone().negate());
    const backF = localDir(fore, fwd.clone().negate());
    pistons.push(new Piston(scene,
      anchor(arm, fore.position.clone().multiplyScalar(0.55).addScaledVector(back, rArm * 1.45)),
      anchor(fore, hand.position.clone().multiplyScalar(0.3).addScaledVector(backF, rFore * 1.4)), 0.009));

    // ----- jambes
    const thigh = B(s, 'UpLeg'), shin = B(s, 'Leg'), foot = B(s, 'Foot');
    const rThigh = limbRadius(body, thigh, shin), rShin = limbRadius(body, shin, foot);
    limbPlates(thigh, shin, rThigh, { count: 3, arc: 1.05, from: 0.14, to: 0.8, out: localDir(thigh, fwd), scale: 1.16 });
    limbPlates(shin, foot, rShin, { count: 3, arc: 1.1, from: 0.1, to: 0.86, out: localDir(shin, fwd), scale: 1.22, taper: 0.82 });
    cap(shin, rShin * 1.35, localDir(shin, fwd), { offset: rShin * 0.75, phi: 0.38 });
    // vérin de genou, côté extérieur de la jambe
    const latT = localDir(thigh, lat), latS = localDir(shin, lat);
    pistons.push(new Piston(scene,
      anchor(thigh, shin.position.clone().multiplyScalar(0.5).addScaledVector(latT, rThigh * 1.35)),
      anchor(shin, foot.position.clone().multiplyScalar(0.32).addScaledVector(latS, rShin * 1.45)), 0.012));
  }

  // ----- réacteur dorsal
  const spine = character.bones.mixamorigSpine2;
  if (spine) {
    const back = localDir(spine, fwd.clone().negate());
    const pack = new THREE.Group();
    const box = new THREE.Mesh(new THREE.BoxGeometry(16, 20, 6), materials.plate);
    const core = new THREE.Mesh(new THREE.CylinderGeometry(3.2, 3.2, 1.5, 20), materials.glow);
    core.rotation.x = Math.PI / 2;
    core.position.z = 3.3;
    const ring = new THREE.Mesh(new THREE.TorusGeometry(4.4, 0.6, 8, 24), materials.frame);
    ring.position.z = 3.2;
    pack.add(box, core, ring);
    for (const x of [-5.5, 5.5]) {
      const vent = new THREE.Mesh(new THREE.BoxGeometry(2.2, 12, 1), materials.glowSoft);
      vent.position.set(x, -2, 3.1);
      pack.add(vent);
    }
    pack.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), back);
    pack.position.copy(back).multiplyScalar(17);
    spine.add(pack);
    cores.push(core);
  }

  // ----- casque : protection de mâchoire et capteurs latéraux (la visière existe déjà sur le modèle)
  const head = character.bones.mixamorigHead;
  if (head) {
    const f = localDir(head, fwd);
    const jaw = new THREE.Group();
    const guard = new THREE.Mesh(new THREE.CylinderGeometry(10.2, 9.0, 6.5, 16, 1, true, -1.25, 2.5), materials.plate);
    const line = new THREE.Mesh(new THREE.CylinderGeometry(10.3, 10.3, 0.5, 16, 1, true, -1.0, 2.0), materials.glow);
    line.position.y = 1.2;
    jaw.add(guard, line);
    jaw.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), f);
    jaw.position.set(0, 5.5, 0).addScaledVector(f, 1.2);
    head.add(jaw);
    for (const sgn of [-1, 1]) {
      const lat = localDir(head, new THREE.Vector3(sgn, 0, 0));
      const pod = new THREE.Mesh(new THREE.CylinderGeometry(3.2, 3.6, 2.4, 16), materials.plate);
      const lens = new THREE.Mesh(new THREE.TorusGeometry(2.3, 0.35, 6, 18), materials.glow);
      pod.quaternion.setFromUnitVectors(Y, lat);
      lens.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), lat);
      pod.position.set(0, 11, 0).addScaledVector(lat, 9.5);
      lens.position.copy(pod.position).addScaledVector(lat, 1.3);
      head.add(pod, lens);
      cores.push(lens);
    }
  }

  return {
    pistons,
    cores,
    update() { for (const p of pistons) p.update(); },
  };
}
