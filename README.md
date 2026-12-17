# Paralläxe

Site de Paralläxe, association de scénographie et de lumière.

Site statique (HTML, CSS, un peu de JavaScript) publié sur GitHub Pages. Les
prestations et le parc matériel viennent de Google Drive : le site se met à
jour tout seul, toutes les heures.

## Ajouter une prestation

Dans le dossier Drive **Content Site Web**, créer un dossier par prestation,
nommé par l'année et le mois puis le nom de la prestation :

```
Content Site Web/
  202612 Culottée/            ← date (AAAAMM) puis titre de la prestation
    description.txt           ← la description de la soirée (.txt ou Google Doc)
    01.jpg, 02.mp4, …         ← photos et vidéos du carrousel, dans l'ordre des noms
```

- La première photo (par ordre de nom) sert de couverture. Pour choisir l'ordre,
  numéroter les fichiers : `01`, `02`, … JPEG, PNG, WebP et HEIC (iPhone) sont acceptés.
- Les vidéos (MP4, MOV…) sont converties pour le web et passent en boucle, sans le son.
  Une vidéo de plus de 90 Mo après conversion est ignorée.
- Le fichier texte peut commencer par une petite fiche, séparée de la
  description par une ligne vide :

  ```
  Lieu : Château de la Ferté-Vidame
  Équipe : Paralläxe, Nico Daydreams
  Année : 2025

  Pour cette édition, nous avons…
  ```

  Une ligne vide entre deux paragraphes de la description crée un nouveau paragraphe.
- La date vient du nom du dossier (`202612` → « Décembre 2026 »). Sans date dans
  le nom, l'année est prise dans la fiche (`Année :`), sinon dans la date des photos. Les prestations sont classées de la plus récente
  à la plus ancienne.
- Renommer un dossier renomme la prestation, le supprimer la retire du site.
  Un dossier sans photo ni vidéo est ignoré.

## Parc matériel

La page `materiel.html` affiche le Google Sheet de l'inventaire, protégé par un
mot de passe. La première ligne du Sheet donne les colonnes. Une colonne
**Catégorie** (ou **Type**) regroupe le matériel par catégorie.

L'inventaire est chiffré avant d'être publié : sans le mot de passe, le fichier
en ligne est illisible. Choisir un mot de passe long (quatre ou cinq mots).

## Mise à jour

Le workflow `.github/workflows/site.yml` lance `tools/sync_drive.py` toutes les
heures, à chaque push et à la demande (onglet **Actions → Site → Run workflow**).
Il ne republie le site que si quelque chose a changé. Ajouter une prestation
prend donc au plus une heure ; pour aller plus vite, lancer le workflow à la main.

## Installation (une seule fois)

1. **Compte de service Google.** Sur [console.cloud.google.com](https://console.cloud.google.com) :
   créer un projet, activer **Google Drive API**, puis *IAM et administration →
   Comptes de service* : créer un compte de service, onglet *Clés → Ajouter une
   clé → JSON*. Un fichier `.json` est téléchargé.
2. **Partage Drive.** Partager le dossier **Content Site Web** et le Google Sheet de
   l'inventaire avec l'adresse du compte de service (`…@….iam.gserviceaccount.com`),
   en lecteur.
3. **GitHub, Settings → Secrets and variables → Actions** :
   - Secrets : `GOOGLE_SERVICE_ACCOUNT` (tout le contenu du fichier `.json`) et
     `MATERIEL_PASSWORD` (le mot de passe de la page matériel).
   - Variables : `DRIVE_FOLDER_ID` et `MATERIEL_SHEET_ID`, les identifiants pris
     dans les adresses Drive (`drive.google.com/drive/folders/IDENTIFIANT` et
     `docs.google.com/spreadsheets/d/IDENTIFIANT/edit`).
4. **GitHub, Settings → Pages** : *Source* → **GitHub Actions**.
5. Lancer **Actions → Site → Run workflow**.

Changer le mot de passe : modifier le secret `MATERIEL_PASSWORD` puis relancer le workflow.

## Essayer en local

```
python3 -m venv .venv && .venv/bin/pip install -r tools/requirements.txt
MATERIEL_PASSWORD=essai .venv/bin/python tools/sync_drive.py --local ~/Desktop/Prestations --materiel-csv parc.csv
python3 -m http.server
```

puis ouvrir http://localhost:8000.

## Fichiers

- `index.html` accueil et liste des prestations
- `work.html?p=slug` page d'une prestation, avec le carrousel
- `materiel.html` parc matériel (mot de passe)
- `about.html`, `contact.html`
- `assets/js/projects.js` la liste des prestations, **générée** par la synchronisation
- `assets/prestations/` les photos, **générées** par la synchronisation
- `assets/fonts` Geist et Geist Mono (SIL Open Font License)
