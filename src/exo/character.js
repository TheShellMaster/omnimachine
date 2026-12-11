// Corps humain riggé (squelette Mixamo) : animation, cinématique inverse des bras,
// flexion des doigts pilotée par la main de l'utilisateur, gants lumineux intégrés au matériau.

import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

const SIDES = { L: 'Left', R: 'Right' };
const FINGERS = ['Thumb', 'Index', 'Middle', 'Ring', 'Pinky'];
const FINGER_MAX = { Thumb: [0.45, 0.55, 0.6], Index: [1.35, 1.6, 1.1], Middle: [1.4, 1.65, 1.1], Ring: [1.4, 1.6, 1.05], Pinky: [1.35, 1.55, 1.0] };

const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3(), _t = new THREE.Vector3();
const _d1 = new THREE.Vector3(), _d2 = new THREE.Vector3(), _e = new THREE.Vector3(), _p = new THREE.Vector3();
const _q = new THREE.Quaternion(), _qw = new THREE.Quaternion(), _qp = new THREE.Quaternion(), _qi = new THREE.Quaternion();

export async function loadCharacter(url) {
  const gltf = await new GLTFLoader().loadAsync(url);
  return new Character(gltf);
}

export class Character {
  constructor(gltf) {
    this.root = gltf.scene;
    this.root.rotation.y = Math.PI; // le modèle regarde vers -Z : on le tourne face à la caméra
    this.bones = {};
    this.root.traverse((o) => {
      if (o.isBone) this.bones[o.name] = o;
      if (o.isMesh) o.frustumCulled = false;
      if (o.isSkinnedMesh && !this.body && !/visor/i.test(o.name)) this.body = o;
    });
    this.bone = (side, part) => this.bones[`mixamorig${SIDES[side] ?? ''}${part}`];
    this.root.updateMatrixWorld(true);

    this.mixer = new THREE.AnimationMixer(this.root);
    this.actions = {};
    for (const clip of gltf.animations) this.actions[clip.name] = this.mixer.clipAction(clip);
    this.current = null;
    this.setLocomotion('Idle', 1);

    this.arms = { L: this.setupArm('L'), R: this.setupArm('R') };
    this.setupGloves();
  }

  /** Repos, marche ou course, avec fondu enchaîné. */
  setLocomotion(name, speed = 1) {
    const next = this.actions[name];
    if (!next) return;
    next.timeScale = speed;
    if (this.current === next) return;
    next.reset().play();
    if (this.current) this.current.crossFadeTo(next, 0.4, false);
    this.current = next;
  }

  setupArm(side) {
    const upper = this.bone(side, 'Arm'), lower = this.bone(side, 'ForeArm'), hand = this.bone(side, 'Hand');
    // T-pose au repos : paume vers le bas (-Y monde). Axe de flexion de chaque phalange calculé
    // géométriquement, dans le repère local de l'os.
    const fingers = [];
    const palmDown = new THREE.Vector3(0, -1, 0);
    const pinkyBase = this.bone(side, 'HandPinky1').getWorldPosition(new THREE.Vector3());
    FINGERS.forEach((f, fi) => {
      for (let k = 1; k <= 3; k++) {
        const bone = this.bone(side, `Hand${f}${k}`), child = this.bone(side, `Hand${f}${k + 1}`);
        if (!bone || !child) continue;
        const p0 = bone.getWorldPosition(new THREE.Vector3()), p1 = child.getWorldPosition(new THREE.Vector3());
        const dir = p1.sub(p0).normalize();
        // le pouce se replie vers la base de l'auriculaire, les autres doigts vers la paume
        const toward = f === 'Thumb' ? pinkyBase.clone().sub(p0).normalize().add(palmDown).normalize() : palmDown;
        const axisW = new THREE.Vector3().crossVectors(dir, toward).normalize();
        const axis = axisW.applyQuaternion(bone.getWorldQuaternion(new THREE.Quaternion()).invert());
        fingers.push({ bone, finger: fi, axis, max: FINGER_MAX[f][k - 1], rest: bone.quaternion.clone() });
      }
    });
    // normale de la paume dans le repère local de la main
    const handInv = hand.getWorldQuaternion(new THREE.Quaternion()).invert();
    const palmNormalLocal = palmDown.clone().applyQuaternion(handInv);
    // direction du pouce (repère local de la main), perpendiculaire à l'axe des doigts
    const handPos = hand.getWorldPosition(new THREE.Vector3());
    const thumbLocal = this.bone(side, 'HandThumb1').getWorldPosition(new THREE.Vector3()).sub(handPos).applyQuaternion(handInv);
    thumbLocal.y = 0;
    thumbLocal.normalize();
    return {
      side, upper, lower, hand, fingers, palmNormalLocal, thumbLocal,
      weight: 0, curl: [0, 0, 0, 0, 0],
      target: new THREE.Vector3(),
      // le coude pointe vers le bas, l'arrière et l'extérieur
      pole: new THREE.Vector3(side === 'L' ? 0.6 : -0.6, -1, -0.5).normalize(),
    };
  }

  /** Gants et manchons lumineux : un attribut par sommet, calculé depuis les poids de peau. */
  setupGloves() {
    const geo = this.body.geometry;
    const skel = this.body.skeleton;
    const glowOf = (name) => {
      if (/Hand/.test(name)) return 1;
      if (/ForeArm/.test(name)) return 0.35;
      return 0;
    };
    const sideOf = (name) => (/Left/.test(name) ? 0 : /Right/.test(name) ? 1 : -1);
    const si = geo.attributes.skinIndex, sw = geo.attributes.skinWeight;
    const n = si.count;
    const glove = new Float32Array(n * 2);
    for (let v = 0; v < n; v++) {
      for (let k = 0; k < 4; k++) {
        const w = sw.getComponent(v, k);
        if (w <= 0) continue;
        const name = skel.bones[si.getComponent(v, k)].name;
        const s = sideOf(name);
        if (s >= 0) glove[v * 2 + s] += w * glowOf(name);
      }
    }
    geo.setAttribute('glove', new THREE.BufferAttribute(glove, 2));
    const mat = this.body.material.clone();
    const uniforms = {
      uGlove: { value: new THREE.Vector2(0.6, 0.6) },
      uGloveColor: { value: new THREE.Color(0x3ee7ff) },
      uTime: { value: 0 },
    };
    mat.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, uniforms);
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nattribute vec2 glove;\nvarying vec2 vGlove;\nvarying vec3 vObj;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGlove = glove;\nvObj = position;');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform vec2 uGlove;\nuniform vec3 uGloveColor;\nuniform float uTime;\nvarying vec2 vGlove;\nvarying vec3 vObj;')
        .replace('#include <color_fragment>', `#include <color_fragment>
          float gMask = clamp(vGlove.x + vGlove.y, 0.0, 1.0);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.015, 0.02, 0.03), smoothstep(0.25, 0.7, gMask));`)
        .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
          // circuits lumineux : lignes fines qui défilent le long du gant
          float circuit = smoothstep(0.82, 1.0, abs(sin(vObj.y * 1.7 + vObj.x * 0.9 - uTime * 3.0)));
          float seam = smoothstep(0.9, 1.0, abs(sin(vObj.x * 2.3 + vObj.z * 2.3)));
          float pattern = 0.25 + 0.75 * max(circuit, seam);
          float gI = vGlove.x * uGlove.x + vGlove.y * uGlove.y;
          totalEmissiveRadiance += uGloveColor * gI * pattern * 2.2;`);
    };
    this.body.material = mat;
    this.gloveUniforms = uniforms;
  }

  /** Position et repère de la paume (monde). */
  palm(side, outPos, outNormal, outFingerDir) {
    const arm = this.arms[side];
    arm.hand.getWorldQuaternion(_qw);
    outFingerDir?.set(0, 1, 0).applyQuaternion(_qw);
    outNormal?.copy(arm.palmNormalLocal).applyQuaternion(_qw);
    arm.hand.getWorldPosition(outPos);
    // centre de la paume : ~7 cm vers les doigts, 2 cm côté paume
    _p.set(0, 1, 0).applyQuaternion(_qw);
    outPos.addScaledVector(_p, 0.07);
    _p.copy(arm.palmNormalLocal).applyQuaternion(_qw);
    outPos.addScaledVector(_p, 0.02);
    return outPos;
  }

  /**
   * @param {number} dt
   * @param {{L: object, R: object}} hands état de chaque main : active, target (monde), curl[5]
   */
  update(dt, hands, time) {
    // les phalanges ne sont pas toutes animées : on repart du repos à chaque image
    for (const s of ['L', 'R']) for (const f of this.arms[s].fingers) f.bone.quaternion.copy(f.rest);
    this.mixer.update(dt);
    this.root.updateMatrixWorld(true);
    for (const s of ['L', 'R']) {
      const arm = this.arms[s], h = hands[s];
      const k = 1 - Math.exp(-dt * 8);
      arm.weight += ((h.active ? 1 : 0) - arm.weight) * k;
      if (h.active) arm.target.lerp(h.target, 1 - Math.exp(-dt * 20));
      for (let i = 0; i < 5; i++) arm.curl[i] += ((h.active ? h.curl[i] : 0.15) - arm.curl[i]) * (1 - Math.exp(-dt * 14));
      if (arm.weight > 0.01) this.solveArm(arm, arm.target, arm.weight);
      this.curlFingers(arm);
    }
    this.gloveUniforms.uTime.value = time;
  }

  curlFingers(arm) {
    for (const f of arm.fingers) {
      const c = arm.curl[f.finger];
      if (c <= 0.001) continue;
      f.bone.quaternion.multiply(_q.setFromAxisAngle(f.axis, c * f.max));
    }
    arm.hand.updateMatrixWorld(true);
  }

  /** Cinématique inverse analytique à deux segments (épaule → coude → poignet). */
  solveArm(arm, target, w) {
    const { upper, lower, hand } = arm;
    upper.getWorldPosition(_a);
    lower.getWorldPosition(_b);
    hand.getWorldPosition(_c);
    const l1 = _a.distanceTo(_b), l2 = _b.distanceTo(_c);
    _t.subVectors(target, _a);
    const dist = THREE.MathUtils.clamp(_t.length(), Math.abs(l1 - l2) + 1e-3, (l1 + l2) * 0.999);
    const dir = _t.normalize();
    const cosA = (l1 * l1 + dist * dist - l2 * l2) / (2 * l1 * dist);
    const sinA = Math.sqrt(Math.max(0, 1 - cosA * cosA));
    _p.copy(arm.pole).addScaledVector(dir, -arm.pole.dot(dir)).normalize();
    _e.copy(_a).addScaledVector(dir, l1 * cosA).addScaledVector(_p, l1 * sinA);
    aimBone(upper, _d1.subVectors(_b, _a).normalize(), _d2.subVectors(_e, _a).normalize(), w);
    lower.getWorldPosition(_b);
    hand.getWorldPosition(_c);
    _t.copy(_a).addScaledVector(dir, dist);
    aimBone(lower, _d1.subVectors(_c, _b).normalize(), _d2.subVectors(_t, _b).normalize(), w);
  }
}

/** Fait tourner un os pour que sa direction `from` (monde) devienne `to`, avec un poids. */
function aimBone(bone, from, to, w) {
  _q.setFromUnitVectors(from, to);
  if (w < 1) _q.slerp(_qi.identity(), 1 - w);
  bone.getWorldQuaternion(_qw);
  bone.parent.getWorldQuaternion(_qp);
  _qw.premultiply(_q);
  bone.quaternion.copy(_qp.invert().multiply(_qw));
  bone.updateMatrixWorld(true);
}
