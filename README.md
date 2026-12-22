# Paralläxe

Site de Paralläxe, association de scénographie et de lumière.

Site statique (HTML, CSS, un peu de JavaScript) publié sur GitHub Pages. Les
prestations et le parc matériel viennent de Google Drive : le site se met à
jour tout seul, toutes les heures.

## Ajouter une prestation

Dans le dossier Drive des prestations, créer un dossier par prestation, nommé
par l'année et le mois puis le nom de la prestation. Il peut contenir tous les
médias de la soirée : **seul son sous-dossier `Selection` est publié**.

```
Prestations/
  202612 Culottée/            ← date (AAAAMM) puis titre de la prestation
    IMG_0001.jpg, …           ← tous les médias de la soirée : ignorés par le site
    Selection/                ← ce qui est publié
      description             ← la description de la soirée (Google Doc ou .txt)
      01.jpg, 02.mp4, …       ← photos et vidéos du carrousel, dans l'ordre des noms
```

- Un dossier sans sous-dossier `Selection` (ou `Sélection`) n'apparaît pas sur le site.
- Le premier fichier (par ordre de nom) sert de couverture : c'est elle qui
  s'affiche dans la liste des prestations et en fond de l'accueil. Pour choisir l'ordre,
  numéroter les fichiers : `01`, `02`, … JPEG, PNG, WebP et HEIC (iPhone) sont acceptés.
- **Crédit photo** : terminer le nom du fichier par `crédit:Luc Bertrand` (ou
  `credit_Luc_Bertrand`, `©Luc Bertrand`) affiche « © Luc Bertrand » en bas à droite
  de la photo ou de la vidéo, par exemple `03-scène crédit:Luc Bertrand.jpg`.
- Les vidéos (MP4, MOV…) sont converties pour le web et passent en boucle, sans le son.
  Une vidéo de plus de 90 Mo après conversion est ignorée.
- Le Google Doc (ou .txt) de `Selection` donne la fiche de la prestation, une
  information par ligne, sous la forme `Clé: valeur` :

  ```
  Title: Useless Seconds
  Date: Décembre 2025
  Event: Useless Records
  Location: Paris, Saint-Denis
  With: Combeuil Audio
  Description: Installation of our home-made chandeliers…
  ```

  - **Title** (ou Titre) remplace le nom du dossier ; **Date** remplace sa date
    (`Décembre 2025`, `12/2025`, `2025-12`, `14 décembre 2025`, ou juste `2025`).
    Les deux sont facultatives : sans elles, ce sont celles du dossier.
  - **Description** est le texte de la prestation : tout ce qui suit, sur une ou
    plusieurs lignes, jusqu'à la fin du document. Une ligne vide crée un nouveau paragraphe.
  - Toutes les autres lignes (Event, Location, With, Role, Light crew…) forment le
    tableau de la fiche, dans l'ordre du document, avec la clé écrite telle quelle.
- La date vient du Google Doc (`Date:`), sinon du nom du dossier (`202612` →
  « Décembre 2026 »), sinon de la date des photos. Les prestations sont classées
  de la plus récente à la plus ancienne.
- Renommer un dossier renomme la prestation, le supprimer la retire du site.
  Un dossier sans photo ni vidéo est ignoré, comme un dossier dont le nom commence par `_`.

## Parc matériel

La page `materiel.html` affiche le Google Sheet **Inventaire**, protégé par un
mot de passe. Chaque ligne devient une fiche. La première ligne du Sheet donne
les colonnes :

| Catégorie | Marque | Modèle | Quantité | Consommation | Commentaire | Image | Image Catalogue |
|---|---|---|---|---|---|---|---|
| Projecteurs | Coemar | PAR 64 | 24 | 1000 W | lampes CP62 | lien Drive (en action) | lien Drive (catalogue) |

- **Image** : le matériel en action, affiché sur la fiche. **Image catalogue** :
  la photo catalogue, qui s'ouvre en grand au clic sur la fiche (les fiches sans
  image catalogue ne s'ouvrent pas). La colonne catalogue est celle dont le nom
  contient « catalogue » ; à défaut, la seconde colonne d'image. Pour les deux : le lien d'une photo ou d'une vidéo dans Drive (clic droit → *Partager*
  → *Copier le lien*), ou l'adresse d'une image sur internet. Une vidéo tourne en
  boucle sur la fiche, sans le son (ses 20 premières secondes). Le fichier doit être
  lisible par le compte de service : le plus simple est de le ranger dans un
  dossier `_Photos inventaire` à l'intérieur de **Content Site Web**. Les dossiers
  dont le nom commence par `_` ne deviennent pas des prestations.
- **Catégorie** range les fiches par catégorie, **Commentaire** s'affiche en bas
  de la fiche. Toute autre colonne ajoutée s'affiche en petit sur la fiche.

L'inventaire et ses images sont chiffrés avant d'être publiés : sans le mot de
passe, les fichiers en ligne sont illisibles. Choisir un mot de passe long
(quatre ou cinq mots).

## Formulaire de contact

La page `contact.html` envoie ses messages (avec pièces jointes, 20 Mo au total)
par un petit script Google, `tools/contact-form.gs`, qui les envoie par e-mail à
contact.parallaxe.fr@gmail.com depuis ce même compte. À installer une fois,
connecté au compte **contact.parallaxe.fr@gmail.com** :

1. Ouvrir https://script.google.com → **Nouveau projet**, le nommer « Formulaire site ».
2. Remplacer tout le code par celui de `tools/contact-form.gs`, enregistrer.
3. Choisir la fonction **test** en haut, cliquer **Exécuter**, accepter les
   autorisations (Google prévient que l'application n'est pas validée : *Paramètres
   avancés → Accéder à Formulaire site*). Un e-mail de test arrive.
4. **Déployer → Nouveau déploiement** → type **Application Web** ; *Exécuter en
   tant que* : **Moi** ; *Qui a accès* : **Tout le monde**. Déployer, copier
   l'**URL de l'application Web** (`https://script.google.com/macros/s/…/exec`).
5. Sur GitHub, **Settings → Secrets and variables → Actions → Variables** :
   ajouter `CONTACT_FORM_URL` avec cette URL, puis relancer le workflow.

Pour modifier le script plus tard : **Déployer → Gérer les déploiements →
modifier → Nouvelle version**, pour garder la même URL. Tant que la variable
n'est pas là (et en aperçu local), le formulaire ouvre la messagerie du visiteur.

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
2. **Partage Drive.** Partager le dossier des prestations et le Google Sheet de
   l'inventaire avec l'adresse du compte de service (`…@….iam.gserviceaccount.com`),
   en lecteur.
3. **GitHub, Settings → Secrets and variables → Actions** :
   - Secrets : `GOOGLE_SERVICE_ACCOUNT` (tout le contenu du fichier `.json`) et
     `MATERIEL_PASSWORD` (le mot de passe de la page matériel).
   - Variables : `DRIVE_FOLDER_ID` et `MATERIEL_SHEET_ID`, les adresses (ou
     seulement les identifiants) du dossier et du Sheet (`drive.google.com/drive/folders/IDENTIFIANT` et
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
- `about.html`
- `contact.html` le formulaire de contact (`assets/js/contact.js`, envoyé par `tools/contact-form.gs`)
- `assets/js/projects.js` la liste des prestations, **générée** par la synchronisation
- `assets/prestations/` les photos, **générées** par la synchronisation
- `assets/fonts` Geist et Geist Mono (SIL Open Font License)
