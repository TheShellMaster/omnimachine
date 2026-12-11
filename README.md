# OMNIMACHINE

Deux pages :

- **Exosquelette** (page d'accueil) : un corps humain riggé porte un exosquelette d'assistance
  (plaques sur les bras, les jambes et la mâchoire, vérins hydrauliques aux coudes et aux genoux,
  réacteur dorsal) et des **gants lumineux**. Des nanomachines flottent en orbite autour du corps
  et des avant-bras. Elles ne se forment que sur un geste de la main, suivie à la **webcam**
  (MediaPipe) ou à la souris.
- **Labo des formes** (`/labo`) : matière programmable modulaire. Des milliers de modules
  « Nœud-Ω » se divisent en sous-machines et reforment n'importe quel objet physique ou théorique.

## Lancer

En ligne : https://omnimachine.vercel.app (exosquelette) et https://omnimachine.vercel.app/labo.

```bash
npm install        # three, MediaPipe, esbuild : installés dans le projet uniquement
npm run build      # → dist/ (index.html, labo.html, assets/, models/)
npx serve dist     # servir dist/ : la webcam et les modules exigent http(s), pas file://
```

### Gestes (page Exosquelette)

| Geste | Effet |
|---|---|
| bouger la main vite | une partie des nanomachines suit son sillage |
| paume ouverte | elles se rassemblent en sphère dans la paume |
| poing fermé | l'objet choisi se forme à partir de la main (épée au poing, bouclier sur l'avant-bras, objets en orbite au-dessus) |
| pincer pouce-index | objet suivant |
| deux paumes ouvertes | objet théorique entre les mains, à l'échelle de leur écart |
| main relâchée | les nanomachines retournent en orbite |

À la souris : déplacer = main (côté de l'écran), clic gauche = poing, clic droit = paume,
`Maj` + molette = objet suivant, clic molette = tourner la caméra.

## Déploiement

**En ligne**
- Simulateur : https://omnimachine.vercel.app
- Serveur de calcul : https://omnimachine-compute.onrender.com/health

Chaque `git push` sur `main` redéploie automatiquement les deux services.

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

## Labo des formes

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
src/core/util.js      échantillonnage par point le plus éloigné, k-means équilibré, appariement glouton, liaisons
src/core/shapes.js    SDF, surfaces paramétriques, 4D, chaînes cinématiques, import, analyseur d'expressions sûr
src/core/remote.js    client du serveur de calcul (cache → serveur → calcul local)
src/core/render.js    rendu partagé : halo à mi-résolution, qualité adaptative, pause quand l'onglet est caché
src/exo/character.js  corps riggé : animation, cinématique inverse des bras, flexion des doigts, gants lumineux
src/exo/armor.js      exosquelette dimensionné sur le maillage du corps, vérins animés
src/exo/hands.js      suivi des mains (MediaPipe, chargé à la demande) et repli souris, reconnaissance des gestes
src/exo/nanos.js      nanomachines : orbite, sillage, rassemblement, croissance d'objet depuis la main
src/exo/forms.js      catalogue des objets formables et leur ancrage (poing, avant-bras, orbite, deux mains)
src/exo/main.js       page Exosquelette
src/labo/             page Labo (essaim, atelier du module, interface)
public/models/        Soldier.glb (personnage riggé des exemples three.js)
server/index.mjs      serveur de calcul (Render)
docs/PLAN.md          état de l'art, architecture, plan de travail, sources
tests/run.py          tests de bout en bout du labo
```
