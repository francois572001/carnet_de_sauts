# Carnet de sauts

Carnet de sauts en parachute sous forme d'appli web installable (PWA) : fonctionne hors connexion,
les données restent uniquement sur le téléphone (stockage du navigateur).

## Contenu

- `appli/` : l'application (HTML, CSS, JavaScript, sans dépendance ni compilation).
  - Sommaire : statistiques, sauts par mois empilés par type, synthèses par zone, aéronef, équipement, type, année.
  - Sauts : liste, recherche, saisie, duplication.
  - Matériel : équipements, composants, numéros de série, rappels.
  - Plus : sauvegarde (JSON, partage), export CSV, import, listes, réglages.
- `outils/` : scripts ayant servi à récupérer les données de l'ancienne appli Android « Carnet de sauts en parachute v2.2.4b »
  (lecture d'écran via ADB, fusion avec un export de 2025) et à générer les icônes.

Les données du carnet ne sont **pas** dans ce dépôt (voir `.gitignore`).

## Utiliser l'appli

Servir le dossier `appli/` en HTTPS (par exemple GitHub Pages) ou en local :

```
python -m http.server 8765
```

puis ouvrir `http://localhost:8765/appli/`. Sur le téléphone, Chrome → ⋮ → « Installer l'appli »,
puis Plus → Importer → choisir la sauvegarde `.json`.

## Format des données

Fichier JSON `carnet-sauts/1` : `jumps`, `rigs` (avec `components` et `reminders`), `locations`,
`aircrafts`, `skydive_types`, `settings`, `meta`. Les sauts référencent les équipements, zones, aéronefs et types par leur nom.

## Mettre à jour l'appli

Après une modification, augmenter `VERSION` dans `appli/sw.js` et `APP_VERSION` dans `appli/app.js`,
pour que les téléphones récupèrent la nouvelle version.
