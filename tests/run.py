#!/usr/bin/python3.12
"""Tests de bout en bout (Playwright + Chrome système, sans interface).

Vérifie chaque forme, chaque commande, l'absence d'erreur JavaScript et de position NaN.
Usage : python3.12 tests/run.py [--shots]
"""
import os
import sys
import time
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
URL = os.environ.get('OMNI_URL', 'http://localhost:3000/labo.html')  # servir dist/ (npx serve dist)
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

    def wait_docked(max_sec=40):
        # Avance la simulation à pas fixe (indépendant de la vitesse de rendu)
        for _ in range(int(max_sec)):
            if ev("() => window.__omni.swarm.mode === 'docked'"):
                return True
            adv(1)
        return ev("() => window.__omni.swarm.mode === 'docked'")

    def adv(sec):
        ev('(s) => window.__omni.advance(s)', sec)

    def select(sid, speed=0):
        ev("(id) => window.__omni.selectShape(window.__omni.CATALOG.find(d => d.id === id))", sid)

    def speed(v):
        pass

    # le simulateur passe seul du bloc à l'armure après 1,4 s
    page.wait_for_function("document.getElementById('capName').textContent === 'Armure'", timeout=60000)
    check(wait_docked(), 'démarrage : bloc puis armure verrouillée')
    adv(0.5)
    shot('01-armure')

    for sid in ev('() => window.__omni.CATALOG.map(d => d.id)'):
        t0 = time.time()
        select(sid)
        ok = wait_docked()
        speed(1)
        time.sleep(0.5)
        adv(0.5)
        h = health()
        check(ok and h['nan'] == 0 and h['far'] == 0 and h['conv'] > 0.9,
              f"forme {sid:<11} verrouillée en {time.time() - t0:4.1f} s, convergence {h['conv'] * 100:.0f} %")
        shot(f'shape-{sid}')

    # Armure → essaim → épée
    select('armure', 1)
    wait_docked()
    ev('() => window.__omni.swarm.detach()')
    adv(1.1)
    shot('02-separation')
    adv(4)
    check(ev("() => window.__omni.swarm.mode") == 'swarm', 'essaim stable atteint')
    adv(1.5)
    shot('03-essaim')
    select('epee', 1)
    adv(2.2)
    shot('04-essaim-vers-epee')
    check(wait_docked(), 'essaim → épée : arrimage complet')

    # Impact puis auto-cicatrisation
    hit = ev("""() => { const s = window.__omni.swarm;
      return s.impact({ x: s.pos[0], y: s.pos[1], z: s.pos[2] }, { x: 0, y: 0, z: -1 }, 2.5, 16); }""")
    check(hit > 0, f'impact : {hit} modules arrachés')
    adv(0.3)
    shot('05-impact')
    adv(3.5)
    check(health()['conv'] > 0.95, f"auto-cicatrisation : convergence {health()['conv'] * 100:.0f} %")

    # Désintégration et rétro-reconstruction
    ev('() => window.__omni.swarm.disintegrate()')
    adv(3)
    shot('06-debris')
    check(ev('() => { window.__omni.swarm.laws.causality = false; return window.__omni.swarm.rewind(); }'), 'rétro-reconstruction lancée')
    adv(0.9)
    shot('07-retro')
    check(wait_docked(), 'rétro-reconstruction terminée')
    check(health()['conv'] > 0.9, 'forme reconstruite')

    # Nano-flux et téléportation
    for style, sid in [('fluide', 'tesseract'), ('teleportation', 'hopf')]:
        ev('(s) => { window.__omni.swarm.style = s; }', style)
        select(sid, 1)
        adv(1.3)
        shot(f'08-{style}')
        check(wait_docked(), f'style {style} : arrimage complet')
    ev("() => { window.__omni.swarm.style = 'armure'; }")

    # Mitose et redécoupage
    ev("""async () => { const o = window.__omni; o.swarm.laws.mass = false; o.settings.N = 2880;
      await o.selectShape(o.CATALOG.find(d => d.id === 'bouclier')); }""")
    adv(0.8)
    shot('09-mitose')
    check(wait_docked(), 'mitose 1920 → 2880 terminée')
    check(health()['N'] == 2880, 'nombre de modules = 2880')
    check(ev('() => { const ok = window.__omni.swarm.setK(24); if (ok) window.__omni.settings.K = 24; return ok; }'), 'redécoupage en 24 sous-machines')
    ev('() => window.__omni.swarm.detach()')
    adv(2.5)
    select('bras', 1)
    check(wait_docked(), '24 sous-machines → bras robotique')
    adv(0.6)
    shot('10-bras-2880')

    # Penrose
    select('penrose')
    wait_docked()
    speed(1)
    ev('() => { window.__omni.toggleImpossibleView(true); window.__omni.updateCamTween(5); window.__omni.controls.update(); }')
    adv(0.1)
    shot('11-penrose-impossible')
    ev('() => { window.__omni.toggleImpossibleView(false); window.__omni.updateCamTween(5); }')

    # Gradient distribué
    ev("() => document.getElementById('tGrad').click()")
    adv(1.5)
    shot('12-gradient')
    ev("() => document.getElementById('tGrad').click()")

    # Formes personnalisées via l'interface
    for t in ['param', 'impl', 'text']:
        ev("""(t) => { document.getElementById('bCustom').click();
          document.querySelector(`#cTabs button[data-t="${t}"]`).click();
          document.getElementById('cGo').click(); }""", t)
        page.wait_for_function("!document.getElementById('busy').classList.contains('show')", timeout=60000)
        err = ev("() => document.getElementById('cErr').textContent")
        check(not err, f'forme personnalisée {t} acceptée {err}')
        check(wait_docked(), f'forme personnalisée {t} verrouillée')
        shot(f'13-custom-{t}')
    ev("""() => { document.getElementById('bCustom').click();
      document.querySelector('#cTabs button[data-t="param"]').click();
      document.getElementById('px').value = 'cos(u';
      document.getElementById('cGo').click(); }""")
    perr = ev("() => document.getElementById('cErr').textContent")
    check(perr.startswith('Erreur'), f'expression invalide signalée : « {perr} »')
    ev("() => document.getElementById('cCancel').click()")

    # Atelier du module
    ev("() => document.getElementById('bShop').click()")
    time.sleep(1.5)
    shot('14-atelier')
    ev("() => document.getElementById('shopClose').click()")

    check(not errors, f'aucune erreur JavaScript ({len(errors)})')
    for e in errors[:10]:
        print('    ', e)
    browser.close()

print(f'\n{fails} échec(s)' if fails else '\nTous les tests passent')
sys.exit(1 if fails else 0)
