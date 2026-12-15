// Corps humain riggé (Mixamo Vanguard) : calibrage exact sur TPose, combinaison biomimétique
// futuriste, cinématique inverse anatomique des bras, orientation du poignet et flexion des 5 doigts.

import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

const SIDES = { L: 'Left', R: 'Right' };
const FINGERS = ['Thumb', 'Index', 'Middle', 'Ring', 'Pinky'];
const FINGER_MAX = {
  Thumb: [0.42, 0.55, 0.6],
  Index: [1.35, 1.55, 1.05],
  Middle: [1.4, 1.6, 1.05],
  Ring: [1.35, 1.55, 1.0],
  Pinky: [1.3, 1.5, 0.95],
};

const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3(), _t = new THREE.Vector3();
const _d1 = new THREE.Vector3(), _d2 = new THREE.Vector3(), _e = new THREE.Vector3(), _p = new THREE.Vector3();
const _q = new THREE.Quaternion(), _qw = new THREE.Quaternion(), _qp = new THREE.Quaternion(), _qi = new THREE.Quaternion();
const _m4 = new THREE.Matrix4();

export async function loadCharacter(url) {
  const gltf = await new GLTFLoader().loadAsync(url);
  return new Character(gltf);
}

export class Character {
  constructor(gltf) {
    this.root = gltf.scene;
    this.root.rotation.y = Math.PI; // face à la caméra (+Z)
    this.bones = {};
    this.visor = null;
    this.body = null;

    this.root.traverse((o) => {
      if (o.isBone) this.bones[o.name] = o;
      if (o.isMesh) {
        o.frustumCulled = false;
        o.castShadow = false;
        o.receiveShadow = true;
      }
      if (o.isSkinnedMesh) {
        if (/visor/i.test(o.name)) this.visor = o;
        else if (!this.body) this.body = o;
      }
    });

    this.bone = (side, part) => this.bones[`mixamorig${SIDES[side] ?? ''}${part}`];

    this.mixer = new THREE.AnimationMixer(this.root);
    this.actions = {};
    for (const clip of gltf.animations) {
      this.actions[clip.name] = this.mixer.clipAction(clip);
    }

    // Calibrage impératif en TPose avant de mesurer les repères des bras/doigts/armure
    if (this.actions.TPose) {
      this.actions.TPose.reset().play();
      this.mixer.update(0);
    }
    this.root.updateMatrixWorld(true);

    // Mesure du facteur d'échelle réel os-local → monde (Mixamo utilise généralement 0.01)
    const armB = this.bone('L', 'Arm');
    const foreB = this.bone('L', 'ForeArm');
    if (armB && foreB) {
      const p0 = armB.getWorldPosition(new THREE.Vector3());
      const p1 = foreB.getWorldPosition(new THREE.Vector3());
      const worldLen = p0.distanceTo(p1);
      const localLen = foreB.position.length() || 1;
      this.boneScale = worldLen / localLen; // ~0.01 (1 unité locale = 1 cm)
    } else {
      this.boneScale = 0.01;
    }

    this.arms = { L: this.setupArm('L'), R: this.setupArm('R') };
    this.setupSuitAndGloves();

    // Arrêt de TPose et passage propre en Idle
    if (this.actions.TPose) this.actions.TPose.stop();
    this.current = null;
    this.setLocomotion('Idle', 1);
    this.mixer.update(0);
    this.root.updateMatrixWorld(true);

    // Cache des capsules de collision corporelle (mètres monde)
    this.colliders = [
      { a: new THREE.Vector3(), b: new THREE.Vector3(), r: 0.24 }, // torse
      { a: new THREE.Vector3(), b: new THREE.Vector3(), r: 0.16 }, // tête
      { a: new THREE.Vector3(), b: new THREE.Vector3(), r: 0.12 }, // avant-bras L
      { a: new THREE.Vector3(), b: new THREE.Vector3(), r: 0.12 }, // avant-bras R
    ];
  }

  setLocomotion(name, speed = 1) {
    const next = this.actions[name];
    if (!next) return;
    next.timeScale = speed;
    if (this.current === next) return;
    next.reset().play();
    if (this.current) this.current.crossFadeTo(next, 0.35, false);
    this.current = next;
  }

  setupArm(side) {
    const upper = this.bone(side, 'Arm');
    const lower = this.bone(side, 'ForeArm');
    const hand = this.bone(side, 'Hand');
    const palmDown = new THREE.Vector3(0, -1, 0);
    const pinkyBase = this.bone(side, 'HandPinky1').getWorldPosition(new THREE.Vector3());

    const fingers = [];
    FINGERS.forEach((f, fi) => {
      for (let k = 1; k <= 3; k++) {
        const bone = this.bone(side, `Hand${f}${k}`);
        const child = this.bone(side, `Hand${f}${k + 1}`);
        if (!bone || !child) continue;
        const p0 = bone.getWorldPosition(new THREE.Vector3());
        const p1 = child.getWorldPosition(new THREE.Vector3());
        const dir = p1.sub(p0).normalize();
        const toward = f === 'Thumb'
          ? pinkyBase.clone().sub(p0).normalize().add(palmDown).normalize()
          : palmDown;
        const axisW = new THREE.Vector3().crossVectors(dir, toward).normalize();
        const axis = axisW.applyQuaternion(bone.getWorldQuaternion(new THREE.Quaternion()).invert());
        fingers.push({ bone, finger: fi, axis, max: FINGER_MAX[f][k - 1], rest: bone.quaternion.clone() });
      }
    });

    const handInv = hand.getWorldQuaternion(new THREE.Quaternion()).invert();
    const palmNormalLocal = palmDown.clone().applyQuaternion(handInv).normalize();
    const handPos = hand.getWorldPosition(new THREE.Vector3());
    const middlePos = this.bone(side, 'HandMiddle1').getWorldPosition(new THREE.Vector3());
    const fingerDirLocal = middlePos.sub(handPos).applyQuaternion(handInv).normalize();
    const thumbLocal = this.bone(side, 'HandThumb1').getWorldPosition(new THREE.Vector3())
      .sub(handPos).applyQuaternion(handInv);
    thumbLocal.addScaledVector(palmNormalLocal, -thumbLocal.dot(palmNormalLocal)).normalize();

    // Base canonique dans le repère de la main (X: latéral pouce, Y: vers doigts, Z: hors paume)
    const handBasisLocal = new THREE.Matrix4().makeBasis(
      new THREE.Vector3().crossVectors(fingerDirLocal, palmNormalLocal).normalize(),
      fingerDirLocal,
      palmNormalLocal,
    );
    const handBasisQuatLocal = new THREE.Quaternion().setFromRotationMatrix(handBasisLocal);

    return {
      side, upper, lower, hand, fingers,
      palmNormalLocal, fingerDirLocal, thumbLocal, handBasisQuatLocal,
      weight: 0,
      curl: [0.12, 0.12, 0.12, 0.12, 0.12],
      target: new THREE.Vector3(),
      pole: new THREE.Vector3(side === 'L' ? 0.55 : -0.55, -0.85, -0.55).normalize(),
      palmQuat: null,
    };
  }

  /** Transforme le modèle Mixamo en opérateur biomimétique futuriste propre + gants haptiques. */
  setupSuitAndGloves() {
    if (this.visor) {
      this.visor.material = new THREE.MeshPhysicalMaterial({
        color: 0x0c1e2e,
        emissive: 0x0b3a4a,
        emissiveIntensity: 0.45,
        metalness: 0.3,
        roughness: 0.12,
        clearcoat: 1.0,
        clearcoatRoughness: 0.08,
      });
    }

    const geo = this.body.geometry;
    const skel = this.body.skeleton;
    const glowOf = (name) => {
      if (/Hand/.test(name)) return 1.0;
      if (/ForeArm/.test(name)) return 0.45;
      if (/Spine2/.test(name)) return 0.25;
      return 0;
    };
    const sideOf = (name) => (/Left/.test(name) ? 0 : /Right/.test(name) ? 1 : 2);
    const si = geo.attributes.skinIndex;
    const sw = geo.attributes.skinWeight;
    const n = si.count;
    const glove = new Float32Array(n * 3); // x: L, y: R, z: Spine/Core
    for (let v = 0; v < n; v++) {
      for (let k = 0; k < 4; k++) {
        const w = sw.getComponent(v, k);
        if (w <= 0) continue;
        const name = skel.bones[si.getComponent(v, k)].name;
        const s = sideOf(name);
        glove[v * 3 + s] += w * glowOf(name);
      }
    }
    geo.setAttribute('glove', new THREE.BufferAttribute(glove, 3));

    const mat = new THREE.MeshStandardMaterial({
      color: 0x1e2633,
      metalness: 0.42,
      roughness: 0.52,
    });
    const uniforms = {
      uGlove: { value: new THREE.Vector3(0.45, 0.45, 0.4) },
      uGloveColor: { value: new THREE.Color(0x38e2ff) },
      uTime: { value: 0 },
    };

    mat.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, uniforms);
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nattribute vec3 glove;\nvarying vec3 vGlove;\nvarying vec3 vObj;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGlove = glove;\nvObj = position;');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform vec3 uGlove;\nuniform vec3 uGloveColor;\nuniform float uTime;\nvarying vec3 vGlove;\nvarying vec3 vObj;')
        .replace('#include <color_fragment>', `#include <color_fragment>
          // Combinaison carbone biomimétique propre avec micro-trame hexagonale
          float weave = 0.92 + 0.08 * sin(vObj.x * 1.8) * sin(vObj.y * 1.8);
          diffuseColor.rgb *= weave;
          float handMask = clamp(vGlove.x + vGlove.y, 0.0, 1.0);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.035, 0.048, 0.07), smoothstep(0.2, 0.7, handMask));`)
        .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
          float pulse = 0.55 + 0.45 * sin(uTime * 2.6 - vObj.y * 0.08);
          float circuit = smoothstep(0.91, 1.0, abs(sin(vObj.y * 0.16 + vObj.x * 0.09 - uTime * 2.2)));
          float seam = smoothstep(0.94, 1.0, abs(sin(vObj.x * 0.25 + vObj.z * 0.25)));
          float handI = vGlove.x * uGlove.x + vGlove.y * uGlove.y;
          float coreI = vGlove.z * uGlove.z * smoothstep(0.92, 1.0, abs(sin(vObj.x * 0.22)));
          totalEmissiveRadiance += uGloveColor * (handI * (0.18 + 0.82 * max(circuit, seam)) * 1.45 + coreI * pulse * 0.8);`);
    };

    this.body.material = mat;
    this.gloveUniforms = uniforms;
  }

  /** Position, normale et direction des doigts de la paume (mètres monde). */
  palm(side, outPos, outNormal, outFingerDir) {
    const arm = this.arms[side];
    arm.hand.getWorldQuaternion(_qw);
    outFingerDir?.copy(arm.fingerDirLocal).applyQuaternion(_qw).normalize();
    outNormal?.copy(arm.palmNormalLocal).applyQuaternion(_qw).normalize();
    arm.hand.getWorldPosition(outPos);
    _p.copy(arm.fingerDirLocal).applyQuaternion(_qw);
    outPos.addScaledVector(_p, 0.075);
    _p.copy(arm.palmNormalLocal).applyQuaternion(_qw);
    outPos.addScaledVector(_p, 0.022);
    return outPos;
  }

  /** Met à jour les capsules de collision corps/tête/bras pour la simulation des modules. */
  updateColliders() {
    const hips = this.bones.mixamorigHips;
    const spine2 = this.bones.mixamorigSpine2;
    const head = this.bones.mixamorigHead;
    if (hips && spine2) {
      hips.getWorldPosition(this.colliders[0].a);
      spine2.getWorldPosition(this.colliders[0].b);
      this.colliders[0].b.y += 0.12;
    }
    if (head) {
      head.getWorldPosition(this.colliders[1].a);
      this.colliders[1].b.copy(this.colliders[1].a);
      this.colliders[1].b.y += 0.22;
    }
    this.arms.L.lower.getWorldPosition(this.colliders[2].a);
    this.arms.L.hand.getWorldPosition(this.colliders[2].b);
    this.arms.R.lower.getWorldPosition(this.colliders[3].a);
    this.arms.R.hand.getWorldPosition(this.colliders[3].b);
    return this.colliders;
  }

  update(dt, hands, time) {
    for (const s of ['L', 'R']) {
      for (const f of this.arms[s].fingers) f.bone.quaternion.copy(f.rest);
    }
    this.mixer.update(dt);
    this.root.updateMatrixWorld(true);

    for (const s of ['L', 'R']) {
      const arm = this.arms[s];
      const h = hands[s];
      const k = 1 - Math.exp(-dt * 9);
      arm.weight += ((h.active ? 1 : 0) - arm.weight) * k;
      if (h.active) arm.target.lerp(h.target, 1 - Math.exp(-dt * 22));
      for (let i = 0; i < 5; i++) {
        const wantCurl = h.active ? h.curl[i] : 0.14;
        arm.curl[i] += (wantCurl - arm.curl[i]) * (1 - Math.exp(-dt * 15));
      }
      if (arm.weight > 0.01) {
        this.solveArm(arm, arm.target, arm.weight, h.palmQuat);
      }
      this.curlFingers(arm);
    }

    this.gloveUniforms.uTime.value = time;
    this.updateColliders();
  }

  curlFingers(arm) {
    for (const f of arm.fingers) {
      const c = arm.curl[f.finger];
      if (c <= 0.001) continue;
      f.bone.quaternion.multiply(_q.setFromAxisAngle(f.axis, c * f.max));
    }
    arm.hand.updateMatrixWorld(true);
  }

  /**
   * Cinématique inverse analytique à deux segments avec pôle coude anatomique dynamique
   * et orientation du poignet alignée sur la paume détectée.
   */
  solveArm(arm, target, w, palmQuat) {
    const { upper, lower, hand } = arm;
    upper.getWorldPosition(_a);
    lower.getWorldPosition(_b);
    hand.getWorldPosition(_c);
    const l1 = _a.distanceTo(_b);
    const l2 = _b.distanceTo(_c);

    // Empêche la cible de traverser le torse
    const tx = target.x, ty = Math.max(0.45, target.y), tz = Math.max(0.05, target.z);
    _t.set(tx - _a.x, ty - _a.y, tz - _a.z);
    const minReach = Math.max(Math.abs(l1 - l2) + 0.04, (l1 + l2) * 0.22);
    const maxReach = (l1 + l2) * 0.992;
    const dist = THREE.MathUtils.clamp(_t.length(), minReach, maxReach);
    const dir = _t.normalize();

    // Pôle dynamique : le coude reste à l'extérieur et légèrement vers le bas/arrière
    const latSign = arm.side === 'L' ? 1 : -1;
    _p.set(latSign * 0.55, -0.85, -0.45).normalize();
    _p.addScaledVector(dir, -_p.dot(dir));
    if (_p.lengthSq() < 1e-4) _p.set(latSign, -0.5, 0);
    _p.normalize();

    const cosA = THREE.MathUtils.clamp((l1 * l1 + dist * dist - l2 * l2) / (2 * l1 * dist), -1, 1);
    const sinA = Math.sqrt(Math.max(0, 1 - cosA * cosA));
    _e.copy(_a).addScaledVector(dir, l1 * cosA).addScaledVector(_p, l1 * sinA);

    aimBone(upper, _d1.subVectors(_b, _a).normalize(), _d2.subVectors(_e, _a).normalize(), w);
    lower.getWorldPosition(_b);
    hand.getWorldPosition(_c);
    _t.copy(_a).addScaledVector(dir, dist);
    aimBone(lower, _d1.subVectors(_c, _b).normalize(), _d2.subVectors(_t, _b).normalize(), w);

    // Orientation naturelle du poignet vers la paume cible si fournie
    if (palmQuat) {
      // handWorldQuat * handBasisQuatLocal == palmQuat => wantHandWorld = palmQuat * inv(handBasisQuatLocal)
      _qw.copy(palmQuat).multiply(_q.copy(arm.handBasisQuatLocal).invert());
      hand.parent.getWorldQuaternion(_qp);
      _q.copy(_qp).invert().multiply(_qw);
      hand.quaternion.slerp(_q, w * 0.72);
      hand.updateMatrixWorld(true);
    }
  }
}

function aimBone(bone, from, to, w) {
  _q.setFromUnitVectors(from, to);
  if (w < 1) _q.slerp(_qi.identity(), 1 - w);
  bone.getWorldQuaternion(_qw);
  bone.parent.getWorldQuaternion(_qp);
  _qw.premultiply(_q);
  bone.quaternion.copy(_qp.invert().multiply(_qw));
  bone.updateMatrixWorld(true);
}
