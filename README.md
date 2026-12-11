# OMNIMACHINE

Simulateur 3D de **matière programmable modulaire** : un objet fait de milliers de modules
identiques (« Nœud-Ω ») qui se divise en **sous-machines autonomes**, comme une armure qui se
détache plaque par plaque. Chaque plaque se replie en mini-drone, vole en essaim, puis se
redéploie pour former n'importe quel objet **physique** ou **théorique**.

## Lancer

Ouvrir `dist/omnimachine.html` dans Chrome, Firefox ou Edge. C'est un fichier unique, qui
fonctionne **hors ligne** et sans installation.

Pour reconstruire après une modification du code :

```bash
npm install        # three + esbuild, installés dans le projet uniquement
npm run build      # → dist/omnimachine.html
npm test           # tests de bout en bout (Playwright + Chrome système)
```

## Déploiement

[![Déployer le simulateur sur Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2FTheShellMaster%2Fomnimachine&project-name=omnimachine)
[![Déployer le serveur de calcul sur Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/TheShellMaster/omnimachine)

| Service | Rôle | Configuration |
|---|---|---|
| **Vercel** | héberge le simulateur (site statique, `dist/`) | `vercel.json` |
| **Render** | serveur de calcul : échantillonnage, sous-machines et liaisons des formes lourdes | `render.yaml`, `server/index.mjs` |

Le navigateur appelle le serveur de calcul (`/api/shape`, `/api/custom`). S'il est injoignable
(par exemple endormi sur l'offre gratuite de Render), le calcul se fait localement. Pour changer
d'adresse : `?server=https://…` dans l'URL, ou `OMNI_SERVER=… npm run build`. Les formes animées
(4D, Hopf, Lorenz, articulations) restent calculées dans le navigateur.

Les expressions des formes personnalisées passent par un analyseur mathématique en liste blanche :
aucun `eval` ni `new Function`, ni côté navigateur ni côté serveur.

## Ce que fait le simulateur

| Domaine | Contenu |
|---|---|
| **Objets physiques** | bloc de transport, armure complète, épée, bouclier, bras robotique 6 axes animé, drone dont les hélices tournent vraiment, train d'engrenages aux rapports exacts |
| **Objets théoriques** | tesseract 4D en rotation, fibration de Hopf, bouteille de Klein, ruban de Möbius (flux qui s'inverse), surface de Boy, triangle de Penrose avec « vue impossible », attracteur de Lorenz, Mandelbulb, éponge de Menger, gyroïde, nœud de trèfle |
| **Formes personnalisées** | équation paramétrique x(u,v), y(u,v), z(u,v) ; surface implicite f(x,y,z)=0 ; texte 3D ; import STL/OBJ |
| **Reconfiguration** | *Armure* (détachement → repli en drone → vol → déploiement → arrimage), *Nano-flux* (construction de bas en haut, module par module), *Téléportation* |
| **Lois physiques** | gravité, inertie bornée, conservation de la masse (mitose et résorption), flèche du temps (rétro-reconstruction) |
| **Interactions** | clic : impact et auto-cicatrisation ; Maj+clic : gradient de contrôle distribué ; survol : fiche du module |
| **Atelier** | vue éclatée en 3D du module Nœud-Ω et fiche technique |

### Raccourcis
`Espace` séparer / rassembler · `A` rassembler · `D` désintégrer · `R` rétro-reconstruction ·
`G` gradient · `V` vue impossible (Penrose) · `H` masquer l'interface

## Architecture du code

```
src/util.js      échantillonnage par point le plus éloigné, k-means équilibré, appariement glouton, liaisons
src/shapes.js    fonctions de distance signée (SDF), surfaces paramétriques, 4D, chaînes cinématiques, import
src/swarm.js     machine à états par sous-machine, chorégraphies, asservissement PD, boids, gradient, historique
src/workshop.js  vue éclatée du module
src/main.js      rendu instancié (Three.js), liaisons, halo lumineux (bloom), interface, qualité adaptative
docs/PLAN.md     état de l'art, architecture, plan de travail, sources
tests/run.py     tests de bout en bout
server/index.mjs serveur de calcul (Render)
```

Le plan complet, l'état de l'art (M-Blocks, Claytronics, Kilobots…) et les sources sont dans
[`docs/PLAN.md`](docs/PLAN.md).
