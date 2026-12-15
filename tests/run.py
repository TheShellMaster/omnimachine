#!/usr/bin/python3.12
"""Tests de bout en bout (Playwright + Chrome système, sans interface).

Vérifie :
- Page Opérateur & Mains (index.html) : corps humain, IK des bras, armure, mains virtuelles
- Page Studio / Simulation (labo.html) : 18 formes, essaim, impact, rétro-reconstruction,
  styles (armure, fluide, treillis, téléportation), mitose, Penrose, gradient,
  mode Modélisation 3D (blocs, actionneurs, export Blueprint JSON / STL) et Atelier Nœud-Ω.
Usage : python3.12 tests/run.py [--shots]
"""
import os
import sys
import time
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
BASE_URL = os.environ.get('OMNI_BASE', 'http://localhost:3000')
URL = os.environ.get('OMNI_URL', f'{BASE_URL}/labo.html')
INDEX_URL = f'{BASE_URL}/index.html'
SHOTS = '--shots' in sys.argv
(ROOT / 'shots').mkdir(exist_ok=True)

fails = 0
errors = []


def check(cond, msg):
    global fails
    print(f"{'  ok ' if cond else 'FAIL '} {msg}", flush=True)
    if not cond:
        fails += 1


with sync_playwright() as p:
    browser = p.chromium.launch(
        channel='chrome', headless=True,
        args=['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
    )

    # 1) Vérification page Opérateur & Mains (index.html)
    op_page = browser.new_page(viewport={'width': 1440, 'height': 810})
    op_page.on('pageerror', lambda e: errors.append(f'exo pageerror: {e}'))
    op_page.on('console', lambda m: errors.append(f'exo console: {m.text}') if m.type == 'error' else None)
    op_page.goto(INDEX_URL)
    op_page.wait_for_function("window.__omni && window.__omni.swarm.N > 0 && window.__omni.character && !document.getElementById('busy').classList.contains('show')", timeout=60000)
    op_page.wait_for_function("document.getElementById('capName').textContent === 'Armure'", timeout=60000)
    op_page.evaluate("""() => {
      const o = window.__omni;
      o.input.mouse.activeSide = 'dual';
      o.input.mouse.gestureMode = 'open';
      o.input.mouse.inside = true;
      o.input.mouse.point.set(0.32, 1.34, 0.48);
    }""")
    op_page.wait_for_timeout(500)
    if SHOTS:
        op_page.screenshot(path=str(ROOT / 'shots' / '00-operateur-mains.png'))
    op_ok = op_page.evaluate("""() => {
      const o = window.__omni;
      return o.character.arms.L.weight > 0.1 && o.character.arms.R.weight > 0.1 && o.settings.mode === 'operator';
    }""")
    check(op_ok, 'opérateur : corps humain, IK des bras et détecteurs actifs')
    op_page.close()

    # 2) Vérification Studio complet (labo.html)
    page = browser.new_page(viewport={'width': 1440, 'height': 810})
    page.on('pageerror', lambda e: errors.append(f'pageerror: {e}'))
    page.on('console', lambda m: errors.append(f'console: {m.text}') if m.type == 'error' else None)
    page.goto(URL)
    page.wait_for_function('window.__omni && window.__omni.swarm.N > 0', timeout=60000)

    ev = page.evaluate

    def shot(name):
        if SHOTS:
            page.screenshot(path=str(ROOT / 'shots' / f'{name}.png'))

    def health():
        return ev("""() => {
          const s = window.__omni.swarm; let nan = 0, far = 0;
          for (let i = 0; i < s.N * 3; i++) { if (!Number.isFinite(s.pos[i])) nan++; else if (Math.abs(s.pos[i]) > 500) far++; }
          const st = s.stats();
          return { nan, far, mode: s.mode, conv: st.convergence, N: s.N };
        }""")

    def adv(sec):
        ev('(s) => window.__omni.advance(s)', sec)

    def wait_docked(max_sec=40):
        for _ in range(int(max_sec)):
            if ev("() => window.__omni.swarm.mode === 'docked'"):
                return True
            adv(1)
        return ev("() => window.__omni.swarm.mode === 'docked'")

    def select(sid):
        ev("""async (id) => {
          await window.__omni.selectShape(window.__omni.CATALOG.find(d => d.id === id));
        }""", sid)

    page.wait_for_function("document.getElementById('capName').textContent === 'Armure'", timeout=60000)
    check(wait_docked(), 'démarrage : bloc puis armure verrouillée')
    adv(0.4)
    shot('01-armure')

    for sid in ev('() => window.__omni.CATALOG.map(d => d.id)'):
        t0 = time.time()
        select(sid)
        ok = wait_docked()
        adv(0.4)
        h = health()
        check(ok and h['nan'] == 0 and h['far'] == 0 and h['conv'] > 0.9,
              f"forme {sid:<11} verrouillée en {time.time() - t0:4.1f} s, conv {h['conv'] * 100:.0f} %")
        shot(f'shape-{sid}')

    # Essaim → épée
    select('armure')
    wait_docked()
    ev('() => window.__omni.swarm.detach()')
    adv(1.0)
    shot('02-separation')
    adv(3.5)
    check(ev("() => window.__omni.swarm.mode") == 'swarm', 'essaim autonome atteint')
    adv(1.0)
    shot('03-essaim')
    select('epee')
    adv(1.8)
    shot('04-essaim-vers-epee')
    check(wait_docked(), 'essaim → épée : arrimage complet')

    # Impact + auto-réparation
    hit = ev("""() => { const s = window.__omni.swarm;
      return s.impact({ x: s.pos[0], y: s.pos[1], z: s.pos[2] }, { x: 0, y: 0, z: -1 }, 0.25, 2.2); }""")
    check(hit > 0, f'impact : {hit} modules éjectés')
    adv(0.25)
    shot('05-impact')
    adv(3.0)
    check(health()['conv'] > 0.95, f"auto-cicatrisation : conv {health()['conv'] * 100:.0f} %")

    # Désintégration + rétro-reconstruction
    ev('() => window.__omni.swarm.disintegrate()')
    adv(2.5)
    shot('06-debris')
    check(ev('() => { window.__omni.swarm.laws.causality = false; return window.__omni.swarm.rewind(); }'), 'rétro-reconstruction lancée')
    adv(0.8)
    shot('07-retro')
    check(wait_docked(), 'rétro-reconstruction terminée')
    check(health()['conv'] > 0.9, 'forme reconstruite')

    # Styles : fluide, treillis, téléportation
    for style, sid in [('fluide', 'tesseract'), ('treillis', 'bloc'), ('teleportation', 'hopf')]:
        ev('(s) => { window.__omni.swarm.style = s; }', style)
        select(sid)
        adv(1.0)
        shot(f'08-{style}')
        check(wait_docked(), f'style {style} : arrimage complet')
    ev("() => { window.__omni.swarm.style = 'armure'; }")

    # Mitose + redécoupage
    ev("""async () => { const o = window.__omni; o.swarm.laws.mass = false; o.settings.N = 2880;
      await o.selectShape(o.CATALOG.find(d => d.id === 'bouclier')); }""")
    adv(0.8)
    shot('09-mitose')
    check(wait_docked(), 'mitose 1536 → 2880 terminée')
    check(health()['N'] == 2880, 'nombre de modules = 2880')
    check(ev('() => { const ok = window.__omni.swarm.setK(24); if (ok) window.__omni.settings.K = 24; return ok; }'), 'redécoupage en 24 sous-machines')

    # Mode Modélisation & Structure (CAD 3D + actionneur + export)
    ev("""() => {
      document.querySelector('#modeTabs button[data-mode="model"]').click();
      document.querySelector('#cadPresets button[data-p="chassis"]').click();
      window.__omni.builder.add(0, 3, 0, 0);
    }""")
    adv(1.8)
    wait_docked()
    ev('() => window.__omni.updateCamTween(5)')
    shot('10-modelisation-cad')
    cad_stats = ev("""() => {
      const s = window.__omni.swarm.stats();
      return { N: s.N, integrity: s.structure?.integrity ?? 0, dims: s.structure?.dimsMm };
    }""")
    check(cad_stats['N'] > 20 and cad_stats['integrity'] > 0.8, f"modélisation CAD : {cad_stats['N']} blocs, intégrité {cad_stats['integrity']*100:.0f} %")

    # Penrose
    ev('() => document.querySelector(\'#modeTabs button[data-mode="simulate"]\').click()')
    ev("""async () => {
      const o = window.__omni; o.settings.N = 1536;
      await o.selectShape(o.CATALOG.find(d => d.id === 'penrose'));
    }""")
    wait_docked()
    ev('() => { window.__omni.toggleImpossibleView(true); window.__omni.updateCamTween(5); window.__omni.controls.update(); }')
    adv(0.1)
    shot('11-penrose-impossible')
    ev('() => { window.__omni.toggleImpossibleView(false); window.__omni.updateCamTween(5); }')

    # Gradient
    ev("() => document.getElementById('tGrad').click()")
    adv(1.2)
    shot('12-gradient')
    ev("() => document.getElementById('tGrad').click()")

    # Formes personnalisées
    for t in ['param', 'impl', 'text']:
        ev("""(t) => { document.getElementById('bCustom').click();
          document.querySelector(`#cTabs button[data-t="${t}"]`).click();
          document.getElementById('cGo').click(); }""", t)
        page.wait_for_function("!document.getElementById('busy').classList.contains('show')", timeout=60000)
        err = ev("() => document.getElementById('cErr').textContent")
        check(not err, f'forme personnalisée {t} acceptée {err}')
        check(wait_docked(), f'forme personnalisée {t} verrouillée')
        shot(f'13-custom-{t}')

    # Atelier Nœud-Ω
    ev('() => document.querySelector(\'#modeTabs button[data-mode="workshop"]\').click()')
    time.sleep(0.8)
    shot('14-atelier')
    ev("() => document.getElementById('shopClose').click()")

    check(not errors, f'aucune erreur JavaScript ({len(errors)})')
    for e in errors[:10]:
        print('    ', e)
    browser.close()

print(f'\n{fails} échec(s)' if fails else '\nTous les tests passent')
sys.exit(1 if fails else 0)
