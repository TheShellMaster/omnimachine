// Exosquelette modulaire et détecteurs haptiques du corps humain :
// - Calibré en TPose dans l'échelle exacte du squelette (mètres / cm)
// - Plaques solides à épaisseur réelle (pas de cylindres ouverts plats)
// - Bracelets détecteurs / émetteurs aux poignets et paumes
// - Vérins télescopiques mesurés au repos exact

import * as THREE from 'three';

const Y = new THREE.Vector3(0, 1, 0);
const Z = new THREE.Vector3(0, 0, 1);
const CYAN = 0x38e2ff;
const _dir = new THREE.Vector3();
const _q = new THREE.Quaternion();

const materials = {
  armor: new THREE.MeshStandardMaterial({ color: 0x222936, metalness: 0.84, roughness: 0.28 }),
  frame: new THREE.MeshStandardMaterial({ color: 0x4f5c70, metalness: 0.9, roughness: 0.24 }),
  carbon: new THREE.MeshStandardMaterial({ color: 0x121720, metalness: 0.35, roughness: 0.55 }),
  glow: new THREE.MeshBasicMaterial({ color: CYAN, toneMapped: false }),
  glowSoft: new THREE.MeshBasicMaterial({ color: new THREE.Color(CYAN).multiplyScalar(0.5), toneMapped: false }),
};

/** Rayon d'un membre (dans le repère local de l'os), mesuré sur les sommets influencés. */
function limbRadius(body, bone, child) {
  const skel = body.skeleton;
  const bi = skel.bones.indexOf(bone);
  const geo = body.geometry;
  const si = geo.attributes.skinIndex;
  const sw = geo.attributes.skinWeight;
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
    if (t < len * 0.18 || t > len * 0.82) continue;
    radii.push(v.addScaledVector(axis, -t).length());
  }
  radii.sort((a, b) => a - b);
  return radii.length ? radii[Math.floor(radii.length * 0.55)] : len * 0.13;
}

function localDir(bone, worldDir) {
  return worldDir.clone().applyQuaternion(bone.getWorldQuaternion(new THREE.Quaternion()).invert()).normalize();
}

/** Plaque courbe volumétrique (arc extrudé avec véritable épaisseur radiale). */
function makeCurvedPlateGeo(rInner, rOuter, height, arc, segs = 10) {
  const shape = new THREE.Shape();
  const a0 = -arc / 2, a1 = arc / 2;
  shape.moveTo(Math.cos(a0) * rOuter, Math.sin(a0) * rOuter);
  for (let i = 0; i <= segs; i++) {
    const a = a0 + (i / segs) * arc;
    shape.lineTo(Math.cos(a) * rOuter, Math.sin(a) * rOuter);
  }
  for (let i = segs; i >= 0; i--) {
    const a = a0 + (i / segs) * arc;
    shape.lineTo(Math.cos(a) * rInner, Math.sin(a) * rInner);
  }
  shape.closePath();
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: height,
    bevelEnabled: true,
    bevelThickness: (rOuter - rInner) * 0.25,
    bevelSize: (rOuter - rInner) * 0.22,
    bevelSegments: 1,
    curveSegments: segs,
  });
  geo.rotateX(-Math.PI / 2);
  geo.translate(0, -height / 2, 0);
  return geo;
}

/** Plaques d'armure volumétriques segmentées autour de l'axe d'un os. */
function limbPlates(bone, child, radius, { count = 2, arc = 0.92, gap = 0.24, from = 0.18, to = 0.78, scale = 0.98, out }) {
  const group = new THREE.Group();
  const len = child.position.length();
  const axis = child.position.clone().normalize();
  const align = new THREE.Quaternion().setFromUnitVectors(Y, axis);
  const outCyl = out.clone().applyQuaternion(align.clone().invert());
  const thetaOut = Math.atan2(outCyl.z, outCyl.x);
  const h = (to - from) * len;
  const rIn = radius * scale;
  const rOut = rIn + radius * 0.1;

  const geo = makeCurvedPlateGeo(rIn, rOut, h * 0.92, arc, 8);
  for (let k = 0; k < count; k++) {
    const center = thetaOut + (k - (count - 1) / 2) * (arc + gap);
    const holder = new THREE.Group();
    holder.rotation.y = -center;
    const plate = new THREE.Mesh(geo, materials.armor);
    holder.add(plate);

    // Liseré optique fin encastré sur la plaque
    const strip = new THREE.Mesh(
      new THREE.BoxGeometry(radius * 0.14, h * 0.56, radius * 0.08),
      materials.glowSoft,
    );
    strip.position.set(rOut + radius * 0.01, 0, 0);
    holder.add(strip);
    group.add(holder);
  }

  // Bague de maintien discrète
  const collar = new THREE.Mesh(new THREE.TorusGeometry(rIn * 1.01, radius * 0.06, 8, 22), materials.frame);
  collar.rotation.x = Math.PI / 2;
  collar.position.y = h * 0.44;
  group.add(collar);

  group.quaternion.copy(align);
  group.position.copy(axis).multiplyScalar(((from + to) / 2) * len);
  bone.add(group);
  return group;
}

function anchor(bone, localPos) {
  const o = new THREE.Object3D();
  o.position.copy(localPos);
  bone.add(o);
  return o;
}

class Piston {
  constructor(scene, a, b, radiusWorld) {
    this.a = a;
    this.b = b;
    this.barrel = new THREE.Mesh(new THREE.CylinderGeometry(radiusWorld, radiusWorld * 1.1, 1, 10), materials.frame);
    this.rod = new THREE.Mesh(new THREE.CylinderGeometry(radiusWorld * 0.55, radiusWorld * 0.55, 1, 8), materials.glowSoft);
    this.joint = new THREE.Mesh(new THREE.SphereGeometry(radiusWorld * 1.35, 10, 8), materials.armor);
    this.group = new THREE.Group();
    this.group.add(this.barrel, this.rod, this.joint);
    scene.add(this.group);
    this.pa = new THREE.Vector3();
    this.pb = new THREE.Vector3();
    a.getWorldPosition(this.pa);
    b.getWorldPosition(this.pb);
    this.rest = Math.max(0.05, this.pa.distanceTo(this.pb));
    this.extension = 1;
  }

  update() {
    this.a.getWorldPosition(this.pa);
    this.b.getWorldPosition(this.pb);
    const d = this.pa.distanceTo(this.pb);
    this.extension = d / this.rest;
    const dir = _dir.subVectors(this.pb, this.pa).normalize();
    const q = _q.setFromUnitVectors(Y, dir);
    const bl = Math.min(d * 0.72, this.rest * 0.58);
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
 * Construit l'exosquelette ergonomique + les détecteurs poignets/paumes sur le personnage.
 * Précondition : le personnage doit être en TPose au moment de l'appel.
 */
export function buildArmor(character, scene) {
  const { body } = character;
  const B = (side, part) => character.bone(side, part);
  const fwd = new THREE.Vector3(0, 0, 1);
  const up = new THREE.Vector3(0, 1, 0);
  const pistons = [];
  const detachables = [];
  const emitters = { L: null, R: null };

  for (const s of ['L', 'R']) {
    const lat = new THREE.Vector3(s === 'L' ? 1 : -1, 0, 0);
    const arm = B(s, 'Arm');
    const fore = B(s, 'ForeArm');
    const hand = B(s, 'Hand');
    const rArm = limbRadius(body, arm, fore);
    const rFore = limbRadius(body, fore, hand);

    // Épaulière & brassard ergonomiques
    detachables.push(limbPlates(arm, fore, rArm, {
      count: 2, arc: 0.92, from: 0.22, to: 0.72, scale: 0.98,
      out: localDir(arm, lat.clone().multiplyScalar(0.8).add(up).normalize()),
    }));
    detachables.push(limbPlates(fore, hand, rFore, {
      count: 2, arc: 0.96, from: 0.14, to: 0.7, scale: 0.98,
      out: localDir(fore, up),
    }));

    // Bracelet Détecteur + Anneau Émetteur holographique au poignet
    const wristGroup = new THREE.Group();
    const axisF = hand.position.clone().normalize();
    const collar = new THREE.Mesh(new THREE.TorusGeometry(rFore * 1.12, rFore * 0.13, 10, 28), materials.carbon);
    const sensorRing = new THREE.Mesh(new THREE.TorusGeometry(rFore * 1.24, rFore * 0.045, 8, 28), materials.glow.clone());
    const outerHolo = new THREE.Mesh(new THREE.TorusGeometry(rFore * 1.55, rFore * 0.025, 6, 32), materials.glowSoft.clone());
    wristGroup.add(collar, sensorRing, outerHolo);
    wristGroup.quaternion.setFromUnitVectors(Z, axisF);
    wristGroup.position.copy(hand.position).multiplyScalar(0.88);
    fore.add(wristGroup);
    emitters[s] = { wristGroup, sensorRing, outerHolo };

    // Vérin de coude (côté extenseur, diamètre en mètres monde)
    const back = localDir(arm, fwd.clone().negate());
    const backF = localDir(fore, fwd.clone().negate());
    pistons.push(new Piston(
      scene,
      anchor(arm, fore.position.clone().multiplyScalar(0.58).addScaledVector(back, rArm * 1.25)),
      anchor(fore, hand.position.clone().multiplyScalar(0.32).addScaledVector(backF, rFore * 1.25)),
      0.007,
    ));

    // Jambières et cuissardes solides
    const thigh = B(s, 'UpLeg');
    const shin = B(s, 'Leg');
    const foot = B(s, 'Foot');
    const rThigh = limbRadius(body, thigh, shin);
    const rShin = limbRadius(body, shin, foot);
    detachables.push(limbPlates(thigh, shin, rThigh, {
      count: 2, arc: 0.88, from: 0.2, to: 0.76, scale: 0.96, out: localDir(thigh, fwd),
    }));
    detachables.push(limbPlates(shin, foot, rShin, {
      count: 2, arc: 0.92, from: 0.14, to: 0.8, scale: 0.97, out: localDir(shin, fwd),
    }));

    // Vérin latéral de genou
    const latT = localDir(thigh, lat);
    const latS = localDir(shin, lat);
    pistons.push(new Piston(
      scene,
      anchor(thigh, shin.position.clone().multiplyScalar(0.55).addScaledVector(latT, rThigh * 1.2)),
      anchor(shin, foot.position.clone().multiplyScalar(0.35).addScaledVector(latS, rShin * 1.2)),
      0.009,
    ));
  }

  // Réacteur dorsal profilé (en coordonnées locales cm calibrées sur le torse)
  const spine = character.bones.mixamorigSpine2;
  let coreRing = null;
  if (spine) {
    const back = localDir(spine, fwd.clone().negate());
    const pack = new THREE.Group();
    const housing = new THREE.Mesh(new THREE.CylinderGeometry(5.5, 6.8, 15, 6), materials.armor);
    housing.scale.set(1.15, 1, 0.55);
    coreRing = new THREE.Mesh(new THREE.TorusGeometry(3.2, 0.42, 8, 24), materials.glow);
    coreRing.position.z = 2.4;
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(2.1, 2.1, 0.8, 16), materials.carbon);
    hub.rotation.x = Math.PI / 2;
    hub.position.z = 2.2;
    pack.add(housing, coreRing, hub);
    pack.quaternion.setFromUnitVectors(Z, back);
    pack.position.copy(back).multiplyScalar(14.5);
    spine.add(pack);
    detachables.push(pack);
  }

  return {
    pistons,
    detachables,
    emitters,
    setArmorDeployed(deployed) {
      for (const g of detachables) g.visible = !deployed;
      for (const p of pistons) p.group.visible = !deployed;
    },
    update(time = 0, handsState = null) {
      for (const p of pistons) p.update();
      for (const s of ['L', 'R']) {
        const em = emitters[s];
        if (!em) continue;
        const active = handsState?.[s]?.active;
        const gesture = handsState?.[s]?.stableGesture || 'none';
        em.outerHolo.rotation.z = time * (active ? 2.4 : 0.6) * (s === 'L' ? 1 : -1);
        const sTarget = active && gesture !== 'none' ? 1.18 : active ? 1.05 : 0.85;
        em.outerHolo.scale.lerp(_dir.set(sTarget, sTarget, 1), 0.18);
        em.sensorRing.material.color.setHex(
          gesture === 'fist' ? 0xffb238 : gesture === 'pinch' ? 0x5cffb0 : gesture === 'open' ? 0x38e2ff : 0x4b7090,
        );
      }
      if (coreRing) coreRing.rotation.z = -time * 0.8;
    },
  };
}
