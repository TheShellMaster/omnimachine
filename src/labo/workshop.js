// Atelier : vue éclatée et fiche technique du module élémentaire Nœud-Ω.

import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';

const SPEC_HTML = `
<h2>NŒUD-Ω · module élémentaire</h2>
<p style="margin-top:6px">Cube pivotant sans moteur externe : un volant d’inertie freiné brusquement transfère son moment cinétique à la coque, qui bascule autour d’une arête (principe démontré par les <b>M-Blocks</b> du MIT). Les six faces sont identiques et <b>sans genre</b> : n’importe quelle face s’accroche à n’importe quelle autre.</p>

<h4>Composants</h4>
<ul>
<li><b>Châssis</b> : 12 arêtes porteuses, pivot sur chaque arête.</li>
<li><b>Volant d’inertie à cardan</b> (3 axes) et <b>frein électromagnétique</b> : un freinage en moins de 10 ms produit le pivot de 90° ou 180°.</li>
<li><b>24 aimants électropermanents</b> (4 par face) : ils verrouillent sans consommer d’énergie et se commutent par une impulsion. Ils corrigent la limite des aimants permanents des M-Blocks, qui empêchent de choisir son voisin.</li>
<li><b>Électrode électrostatique</b> par face (principe des Catoms de Claytronics) : adhésion fine, roulement et bus de données par contact.</li>
<li><b>Bobine d’induction</b> par face : l’énergie passe d’un module à l’autre, sans câble.</li>
<li><b>Carte de contrôle</b> (microcontrôleur, centrale inertielle, radio de secours) et <b>supercondensateur</b>.</li>
<li><b>LED d’état</b> : arrimé, en transit, en essaim ou endommagé, comme dans le simulateur.</li>
</ul>

<h4>Cibles de conception, prototype macro v1 (estimations)</h4>
<table>
<tr><td>Arête</td><td>40 mm</td></tr>
<tr><td>Masse visée</td><td>≈ 110 g</td></tr>
<tr><td>Points de liaison</td><td>6 faces × 4 EPM</td></tr>
<tr><td>Pivot</td><td>90° / 180° sur 12 arêtes</td></tr>
<tr><td>Énergie</td><td>supercondensateur + induction</td></tr>
<tr><td>Communication</td><td>bus série par contact, 6 voisins</td></tr>
<tr><td>Connaissance du module</td><td>ses voisins directs uniquement</td></tr>
</table>
<p class="src" style="margin-top:6px">Valeurs de travail à valider sur un prototype réel. Elles ne viennent pas de mesures.</p>

<h4>Feuille de route d’échelle</h4>
<ul>
<li><b>Macro (cm)</b> : volant d’inertie + EPM, réalisable aujourd’hui.</li>
<li><b>Micro (mm)</b> : la force électrostatique remplace les aimants, fabrication MEMS.</li>
<li><b>Nano (théorique)</b> : quasi-sphères roulantes à pôles commutés, l’hypothèse du document de départ.</li>
</ul>

<h4>Pile de contrôle</h4>
<ul>
<li><b>Local</b> : asservissement PD, verrouillage des faces, détection des voisins.</li>
<li><b>Distribué</b> : gradient par sauts depuis une graine (méthode des Kilobots), consensus de voisinage.</li>
<li><b>Sous-machine</b> : vol et repli en mini-drone, comportement d’essaim (boids).</li>
<li><b>Global</b> : découpage en grappes équilibrées et appariement des sous-machines avec les cibles.</li>
</ul>
<p class="src" style="margin-top:10px">Inspirations : M-Blocks (MIT CSAIL), Claytronics (CMU/Intel), Kilobots (Harvard), M-TRAN, SMORES. Détails et liens dans <code>docs/PLAN.md</code>.</p>
`;

export class Workshop {
  constructor(canvas, labelsEl, panelEl) {
    this.canvas = canvas;
    this.labelsEl = labelsEl;
    panelEl.innerHTML = SPEC_HTML;
    this.explode = 0.65;
    this.spinFly = true;
    this.showLabels = true;
    this.running = false;
    this.parts = [];
    this.labels = [];
  }

  ensure() {
    if (this.renderer) return;
    const r = (this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: true }));
    r.setPixelRatio(Math.min(2, window.devicePixelRatio));
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.outputColorSpace = THREE.SRGBColorSpace;
    const scene = (this.scene = new THREE.Scene());
    const pm = new THREE.PMREMGenerator(r);
    scene.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture;
    const cam = (this.camera = new THREE.PerspectiveCamera(36, 1, 0.1, 200));
    cam.position.set(7.5, 5.2, 8.5);
    this.controls = new OrbitControls(cam, this.canvas);
    this.controls.enableDamping = true;
    this.controls.target.set(-1.2, 0, 0);
    this.controls.autoRotate = true;
    this.controls.autoRotateSpeed = 0.6;
    scene.add(new THREE.HemisphereLight(0x9fc8ff, 0x0a0f18, 0.6));
    const key = new THREE.DirectionalLight(0xffffff, 1.6);
    key.position.set(5, 8, 6);
    scene.add(key);
    const rim = new THREE.PointLight(0x3ee7ff, 30, 30);
    rim.position.set(-6, 2, -5);
    scene.add(rim);
    this.build();
  }

  build() {
    const S = this.scene;
    const metal = new THREE.MeshStandardMaterial({ color: 0x8e9aac, metalness: 0.9, roughness: 0.28 });
    const dark = new THREE.MeshStandardMaterial({ color: 0x1b2230, metalness: 0.6, roughness: 0.45 });
    const copper = new THREE.MeshStandardMaterial({ color: 0xc97a3d, metalness: 1, roughness: 0.3 });
    const magnet = new THREE.MeshStandardMaterial({ color: 0x5a6678, metalness: 0.95, roughness: 0.2 });
    const pcb = new THREE.MeshStandardMaterial({ color: 0x0e3a2c, metalness: 0.2, roughness: 0.6 });
    const glow = new THREE.MeshBasicMaterial({ color: 0x3ee7ff });
    const glowAmber = new THREE.MeshBasicMaterial({ color: 0xffb238 });
    const electrode = new THREE.MeshBasicMaterial({ color: 0x2a8cff, transparent: true, opacity: 0.75 });

    const add = (obj, dir, dist, label, sub) => {
      obj.userData.home = obj.position.clone();
      obj.userData.dir = dir.clone().normalize();
      obj.userData.dist = dist;
      S.add(obj);
      this.parts.push(obj);
      if (label) this.addLabel(obj, label, sub);
      return obj;
    };

    // Châssis : 12 arêtes
    const chassis = new THREE.Group();
    const e = 0.96;
    for (const ax of [0, 1, 2])
      for (const a of [-1, 1])
        for (const b of [-1, 1]) {
          const g = new THREE.CylinderGeometry(0.07, 0.07, 1.92, 10);
          const m = new THREE.Mesh(g, metal);
          if (ax === 0) { m.rotation.z = Math.PI / 2; m.position.set(0, a * e, b * e); }
          if (ax === 1) { m.position.set(a * e, 0, b * e); }
          if (ax === 2) { m.rotation.x = Math.PI / 2; m.position.set(a * e, b * e, 0); }
          chassis.add(m);
        }
    for (const x of [-1, 1]) for (const y of [-1, 1]) for (const z of [-1, 1]) {
      const c = new THREE.Mesh(new THREE.SphereGeometry(0.11, 12, 8), metal);
      c.position.set(x * e, y * e, z * e);
      chassis.add(c);
    }
    add(chassis, new THREE.Vector3(0, 0, 0), 0, 'Châssis à 12 arêtes pivots', 'alu usiné');

    // Volant d'inertie à cardan
    const fly = new THREE.Group();
    const rim = new THREE.Mesh(new THREE.TorusGeometry(0.52, 0.09, 14, 48), copper);
    const disk = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.5, 0.05, 40), dark);
    disk.rotation.x = Math.PI / 2;
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.1, 0.3, 16), metal);
    hub.rotation.x = Math.PI / 2;
    const wheel = new THREE.Group();
    wheel.add(rim, disk, hub);
    for (let k = 0; k < 6; k++) {
      const sp = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.95, 0.03), metal);
      sp.rotation.z = (k / 6) * Math.PI;
      wheel.add(sp);
    }
    const g1 = new THREE.Mesh(new THREE.TorusGeometry(0.68, 0.025, 8, 64), metal);
    const g2 = new THREE.Mesh(new THREE.TorusGeometry(0.75, 0.025, 8, 64), metal);
    g2.rotation.y = Math.PI / 2;
    const gimbal = new THREE.Group();
    gimbal.add(g1, g2, wheel);
    fly.add(gimbal);
    this.wheel = wheel;
    this.gimbal = gimbal;
    add(fly, new THREE.Vector3(0, 0, 0), 0, 'Volant d’inertie à cardan', '3 axes');

    // Frein électromagnétique
    const brake = new THREE.Group();
    const caliper = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.3, 0.26), dark);
    const coil = new THREE.Mesh(new THREE.TorusGeometry(0.1, 0.04, 8, 20), copper);
    coil.position.z = 0.15;
    brake.add(caliper, coil);
    brake.position.set(0.62, 0.15, 0);
    add(brake, new THREE.Vector3(1, 0.4, 0.2), 0.55, 'Frein électromagnétique', 'arrêt < 10 ms');

    // Carte de contrôle
    const board = new THREE.Group();
    const plate = new THREE.Mesh(new THREE.BoxGeometry(1.45, 0.06, 1.45), pcb);
    board.add(plate);
    const chip = (w, d, x, z, mat = dark) => {
      const c = new THREE.Mesh(new THREE.BoxGeometry(w, 0.07, d), mat);
      c.position.set(x, 0.06, z);
      board.add(c);
      return c;
    };
    chip(0.42, 0.42, -0.2, -0.15);
    chip(0.18, 0.18, 0.35, -0.38);
    chip(0.3, 0.12, 0.3, 0.35);
    const led = new THREE.Mesh(new THREE.SphereGeometry(0.06, 12, 8), glow);
    led.position.set(0.5, 0.09, 0.0);
    board.add(led);
    board.position.set(0, -0.72, 0);
    add(board, new THREE.Vector3(0, -1, 0), 1.25, 'Carte de contrôle', 'MCU · IMU · radio');
    this.addLabel(led, 'LED d’état', 'arrimé / transit / essaim');

    // Supercondensateur
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.9, 24), new THREE.MeshStandardMaterial({ color: 0x24416e, metalness: 0.5, roughness: 0.35 }));
    cap.rotation.z = Math.PI / 2;
    cap.position.set(0, 0.62, -0.55);
    add(cap, new THREE.Vector3(-0.3, 1, -1), 1.1, 'Supercondensateur', 'tampon d’énergie');

    // Six faces de liaison
    const faces = [
      [1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1],
    ];
    faces.forEach((f, idx) => {
      const n = new THREE.Vector3(...f);
      const face = new THREE.Group();
      const shell = new THREE.Mesh(new RoundedBoxGeometry(1.86, 1.86, 0.12, 3, 0.05), metal);
      face.add(shell);
      // électrode (grille interdigitée)
      for (let k = 0; k < 7; k++) {
        const bar = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.035, 0.01), electrode);
        bar.position.set(0, -0.6 + k * 0.2, 0.066);
        face.add(bar);
      }
      // bobine d'induction centrale
      const ind = new THREE.Mesh(new THREE.TorusGeometry(0.2, 0.035, 8, 28), copper);
      ind.position.z = -0.1;
      face.add(ind);
      const pipe = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 0.03, 16), idx === 2 ? glow : glowAmber);
      pipe.rotation.x = Math.PI / 2;
      pipe.position.z = 0.075;
      face.add(pipe);
      // orientation de la face
      face.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), n);
      face.position.copy(n).multiplyScalar(1.0);
      add(face, n, 1.6);
      // aimants électropermanents : explosent un peu plus loin
      const mg = new THREE.Group();
      for (const [x, y] of [[-0.6, -0.6], [0.6, -0.6], [-0.6, 0.6], [0.6, 0.6]]) {
        const core = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 0.22, 20), magnet);
        core.rotation.x = Math.PI / 2;
        core.position.set(x, y, 0);
        const wind = new THREE.Mesh(new THREE.TorusGeometry(0.17, 0.04, 8, 20), copper);
        wind.position.set(x, y, 0);
        mg.add(core, wind);
      }
      mg.quaternion.copy(face.quaternion);
      mg.position.copy(n).multiplyScalar(0.82);
      add(mg, n, 1.05);
      if (idx === 0) {
        this.addLabel(face, 'Face de liaison sans genre', '×6');
        this.addLabel(mg.children[0], 'Aimants électropermanents', '4 par face');
        this.addLabel(face.children[1], 'Électrode électrostatique', 'adhésion + données');
      }
      if (idx === 4) this.addLabel(ind, 'Bobine d’induction', 'énergie par contact');
    });
  }

  addLabel(obj, text, sub) {
    const el = document.createElement('div');
    el.className = 'lbl';
    el.innerHTML = `${text}${sub ? `<small>${sub}</small>` : ''}`;
    this.labelsEl.appendChild(el);
    this.labels.push({ obj, el });
  }

  open() {
    this.ensure();
    this.running = true;
    this.resize();
    const loop = () => {
      if (!this.running) return;
      requestAnimationFrame(loop);
      this.frame();
    };
    this.last = performance.now();
    loop();
  }

  close() { this.running = false; }

  resize() {
    if (!this.renderer) return;
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  frame() {
    const now = performance.now();
    const dt = Math.min(0.05, (now - this.last) / 1000);
    this.last = now;
    const e = this.explode;
    for (const p of this.parts) {
      p.position.copy(p.userData.home).addScaledVector(p.userData.dir, p.userData.dist * e);
    }
    if (this.spinFly) {
      this.wheel.rotation.z += dt * 14;
      this.gimbal.rotation.y += dt * 0.4;
      this.gimbal.rotation.x = Math.sin(now / 1500) * 0.4;
    }
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight;
    const v = new THREE.Vector3();
    for (const { obj, el } of this.labels) {
      if (!this.showLabels) { el.style.display = 'none'; continue; }
      obj.getWorldPosition(v);
      v.project(this.camera);
      if (v.z > 1) { el.style.display = 'none'; continue; }
      el.style.display = 'block';
      el.style.left = `${((v.x + 1) / 2) * w}px`;
      el.style.top = `${((1 - v.y) / 2) * h}px`;
    }
  }
}
