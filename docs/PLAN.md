# OMNIMACHINE — Plan de travail

Matière programmable modulaire : un objet composé de milliers de modules identiques qui
se détache en sous-machines autonomes (comme une armure qui se divise) puis se
réassemble sous la forme de n'importe quel objet physique ou théorique.

## 0. Ce qui existe réellement (état de l'art)

| Système | Labo | Principe retenu pour Omnimachine |
|---|---|---|
| **M-Blocks / 3D M-Blocks** | MIT CSAIL (Romanishin, Gilpin, Rus) | Cube sans moteur externe : un **volant d'inertie** freiné brusquement fait **pivoter** le module autour d'une arête. **Aimants permanents diamétraux** libres en rotation sur chaque arête → toujours en polarité opposée, n'importe quelle face s'accroche à n'importe quelle autre. |
| **Claytronics / Catoms** | CMU + Intel | **Verrou électrostatique** (condensateur à électrodes souples) : la même électrode sert à **accrocher et à faire rouler**. Faible force mais **miniaturisable** → la voie vers le « nano ». |
| **Kilobots** | Harvard (Rubenstein, Nagpal) | 1 024 robots, **contrôle 100 % décentralisé** : un **gradient** (nombre de sauts) part d'une graine, suivi de bord, localisation locale. |
| **M-TRAN, SMORES, ATRON** | AIST, UPenn, SDU | Architectures **hybrides chaîne/treillis** : la chaîne pour la locomotion, le treillis pour la reconfiguration. |
| **SHAPEBUGS, Huddle** | Harvard, 2026 | Formation de forme par trilatération locale ou par simple signalisation d'attachement, sans gradient global. |

Limites connues à respecter dans la modélisation :
- le treillis est rapide à reconfigurer mais contraint quand il y a beaucoup de modules ;
- la force électrostatique est faible face aux aimants ;
- les aimants permanents empêchent de choisir finement le voisin → **aimants électropermanents (EPM)** commutables ;
- la formation par gradient pur est lente (peu de parallélisme) → le mouvement doit être **parallèle par grappes**.

## 1. Architecture retenue

### 1.1 Le module « Nœud-Ω » (niveau 0)
- Cube à arêtes arrondies (format M-Blocks), **6 faces de liaison sans genre** : n'importe quelle face s'accroche à n'importe quelle autre.
- Sur chaque face : **4 aimants électropermanents** (verrouillage sans consommer d'énergie, commutés par impulsion) et une **électrode électrostatique** (fine adhésion, roulement et transmission de données).
- **Volant d'inertie 3 axes** + frein : pivots de 90°/180° autour de n'importe quelle arête → articulation à 360°.
- **Noyau** : microcontrôleur, centrale inertielle (IMU), supercondensateur, LED d'état.
- **Énergie et données transmises par contact** de face à face (induction + bus série local) : aucun câble, aucun maître central.

### 1.2 La sous-machine (niveau 1)
- Grappe équilibrée de *m = N/K* modules : c'est la « plaque d'armure ».
- Autonome : elle se replie en **mini-drone** (carénage + ailerons) pour voler, patrouiller en essaim, puis se redéploie.

### 1.3 L'objet (niveau 2)
- K sous-machines arrimées. Liaisons = graphe de voisinage (k plus proches voisins).
- Formes **physiques** (armure, outils, machines articulées) et **théoriques** (4D, surfaces non orientables, fractales, objets impossibles).

## 2. Contrôle (pile logicielle)

| Couche | Rôle | Algorithme dans le simulateur |
|---|---|---|
| **Planification globale** | décider quelle sous-machine va où | k-means équilibré (taille identique), appariement des grappes par distance |
| **Appariement local** | quel module occupe quelle case | glouton par plus proche voisin libre (grille spatiale) |
| **Chorégraphie** | séquence détachement → repli → vol → déploiement → arrimage | machine à états par sous-machine, courbes de Bézier, décalage temporel |
| **Asservissement** | suivre la consigne | contrôleur PD (ressort-amortisseur) avec saturation d'accélération en mode réaliste |
| **Essaim** | vol libre des sous-machines | boids (séparation, alignement, cohésion orbitale) |
| **Coordination distribuée** | chaque module ne connaît que ses voisins | **gradient par sauts** (méthode Stoy/Kilobots) se propageant sur le graphe des liaisons, utilisé pour l'ordre d'auto-réparation |

## 3. Modélisation des formes

- **Formes à fonction de distance signée (SDF)** : union lisse de primitives → projection de Newton de points aléatoires sur la surface → **échantillonnage par point le plus éloigné** (couverture uniforme).
- **Surfaces paramétriques** : Klein, Boy, Möbius, nœuds.
- **4D** : tesseract et fibration de Hopf, avec rotation dans l'espace 4D puis projection perspective ou stéréographique.
- **Dynamiques** : attracteur de Lorenz, flux le long des fibres et des rubans.
- **Articulées** : chaînes cinématiques (bras robotique, rotors, engrenages engrenés).
- **Utilisateur** : équation paramétrique, surface implicite, texte 3D, import STL/OBJ.

## 4. Lois physiques modulables

| Loi | Réaliste | Hors-lois |
|---|---|---|
| Gravité | chute, rebond, frottement au sol | apesanteur |
| Inertie | accélération bornée | accélération infinie |
| Conservation de la masse | N fixe | **mitose** et résorption en direct |
| Localité | trajectoires continues | **téléportation** |
| Flèche du temps | irréversible | **rétro-reconstruction** (la désintégration rejouée à l'envers) |

## 5. Jalons

- [x] J0 — Recherche, analyse du document Gemini, choix de l'architecture
- [x] J1 — Noyau numérique : échantillonnage, regroupement équilibré, appariement, liaisons
- [x] J2 — Catalogue de formes physiques, théoriques et utilisateur
- [x] J3 — Moteur d'essaim : machine à états, chorégraphie armure, fluide, téléportation
- [x] J4 — Physique : asservissement, impacts, désintégration, rétro-reconstruction, mitose
- [x] J5 — Rendu : modules instanciés PBR, liaisons, bloom, sol holographique
- [x] J6 — Interface : télémétrie, journal, lois, atelier du module (vue éclatée), inspection
- [x] J7 — Fichier unique hors-ligne, tests automatisés dans un navigateur sans interface (headless), captures

## 6. Pistes suivantes (hors périmètre de cette version)
- Collisions module-module pendant le vol (actuellement les trajectoires sont décalées par grappe).
- Planification à pivots discrets sur treillis (mouvements M-Blocks réels, case par case).
- Exécution des builds lourds (Mandelbulb, Menger) dans un Web Worker.
- Export de la forme assemblée (liste des modules et liaisons) au format JSON pour un vrai robot.

## Sources
- Wikipédia — Self-reconfiguring modular robot : https://en.wikipedia.org/wiki/Self-reconfiguring_modular_robot
- Revue « Decoding Modular Reconfigurable Robots » : https://ar5iv.labs.arxiv.org/html/2310.09743
- MIT News, M-Blocks : https://news.mit.edu/2013/simple-scheme-for-self-assembling-robots-1004
- 3D M-Blocks (Romanishin et al.) : https://people.csail.mit.edu/sclaici/pdf/romanishin20153d.pdf
- CMU Claytronics, verrou électrostatique : https://www.cs.cmu.edu/~claytronics/hardware/electrostatic-latch.html
- Catom électrostatique (Actuators 2020) : https://www.mdpi.com/2076-0825/9/2/43/html
- Kilobots, essaim de 1 000 robots : https://seas.harvard.edu/news/self-organizing-thousand-robot-swarm
- Critique technique du papier Kilobots : https://arxiv.org/pdf/1708.03341
- Huddle (2026) : https://arxiv.org/pdf/2603.17768.pdf
- SHAPEBUGS : https://jmvidal.cse.sc.edu/library/cheng05a.pdf
