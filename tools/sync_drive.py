#!/usr/bin/env python3
"""
Synchronise le site avec Google Drive.

Prestations
  Chaque sous-dossier du dossier Drive des prestations (DRIVE_FOLDER_ID) devient
  une prestation. Il contient tous les médias de la soirée, et seul son
  sous-dossier « Selection » est publié :
  - le nom du dossier est son titre, précédé de l'année et du mois
    (« 202507 Château Perché ») ;
  - le fichier texte (.txt, .md ou Google Doc) est sa description ;
  - les photos et les vidéos forment le carrousel, triées par nom de fichier :
    le premier fichier sert de couverture (pour une vidéo, sa première image). Les vidéos sont converties en MP4
    (H.264, sans le son) avec ffmpeg.
  Les photos sont redimensionnées et publiées dans assets/prestations/, la liste
  est écrite dans assets/js/projects.js. Un dossier sans photo ni vidéo est ignoré.

Parc matériel
  Le Google Sheet de l'inventaire (MATERIEL_SHEET_ID) est chiffré avec
  MATERIEL_PASSWORD (AES-256-GCM, clé dérivée par PBKDF2-SHA256) et publié dans
  assets/data/materiel.enc.json. Une colonne « Image » peut contenir un lien
  Drive ou l'adresse d'une image : l'image est réduite et chiffrée elle aussi
  (assets/data/materiel/). La page materiel.html déchiffre tout dans le navigateur.

Variables d'environnement (GitHub Actions)
  GOOGLE_SERVICE_ACCOUNT   clé JSON du compte de service Google
  DRIVE_FOLDER_ID          identifiant du dossier des prestations
  MATERIEL_SHEET_ID        identifiant du Google Sheet de l'inventaire
  MATERIEL_PASSWORD        mot de passe de la page matériel

Essai en local, sans Drive :
  python tools/sync_drive.py --local ~/Desktop/Prestations --materiel-csv parc.csv
"""
import argparse
import base64
import csv
import hashlib
import hmac
import io
import json
import os
import re
import shutil
import sys
import time
import unicodedata
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone

from PIL import Image, ImageOps

try:  # photos HEIC des iPhone
    from pillow_heif import register_heif_opener
    register_heif_opener()
except ImportError:
    pass

SITE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT_MEDIA = "assets/prestations"
OUT_JS = "assets/js/projects.js"
OUT_ENC = "assets/data/materiel.enc.json"
STATE = "tools/state.json"

FULL = 2000        # plus grand côté des photos du carrousel, en px
THUMB = 800        # plus petit côté des miniatures, en px
PBKDF2_ITER = 600000

FOLDER = "application/vnd.google-apps.folder"
GDOC = "application/vnd.google-apps.document"
IMAGE_EXT = {".jpg", ".jpeg", ".png", ".webp", ".heic", ".heif", ".tif", ".tiff"}
VIDEO_EXT = {".mp4", ".mov", ".m4v", ".webm", ".avi", ".mkv", ".mts", ".3gp"}
TEXT_EXT = {".txt", ".md"}


def log(*a):
    print(*a, flush=True)


# ---------------------------------------------------------------- sources

class Drive:
    API = "https://www.googleapis.com/drive/v3/files"

    def __init__(self, service_account_json):
        try:
            self.sa = json.loads(service_account_json)
            self.sa["client_email"], self.sa["private_key"]
        except (ValueError, KeyError, TypeError):
            raise RuntimeError("le secret GOOGLE_SERVICE_ACCOUNT n'est pas la clé JSON complète : il faut y coller "
                               "tout le contenu du fichier .json, de la première { à la dernière }.")
        self.token, self.exp = None, 0

    def _token(self):
        if self.token and time.time() < self.exp - 60:
            return self.token
        from cryptography.hazmat.primitives import hashes, serialization
        from cryptography.hazmat.primitives.asymmetric import padding

        def b64(b):
            return base64.urlsafe_b64encode(b).rstrip(b"=")

        now = int(time.time())
        aud = self.sa.get("token_uri", "https://oauth2.googleapis.com/token")
        head = b64(json.dumps({"alg": "RS256", "typ": "JWT"}).encode())
        claims = b64(json.dumps({
            "iss": self.sa["client_email"],
            "scope": "https://www.googleapis.com/auth/drive.readonly",
            "aud": aud, "iat": now, "exp": now + 3600,
        }).encode())
        key = serialization.load_pem_private_key(self.sa["private_key"].encode(), password=None)
        sig = b64(key.sign(head + b"." + claims, padding.PKCS1v15(), hashes.SHA256()))
        body = urllib.parse.urlencode({
            "grant_type": "urn:ietf:params:oauth:grant-type:jwt-bearer",
            "assertion": (head + b"." + claims + b"." + sig).decode(),
        }).encode()
        try:
            with urllib.request.urlopen(urllib.request.Request(aud, data=body), timeout=60) as r:
                res = json.load(r)
        except urllib.error.HTTPError as e:
            raise RuntimeError("Google refuse la clé du compte de service (%s) : la clé a peut-être été supprimée ou "
                               "remplacée. %s" % (e.code, e.read()[:300].decode("utf-8", "replace")))
        self.token, self.exp = res["access_token"], now + int(res.get("expires_in", 3600))
        return self.token

    def _get(self, url, params=None):
        if params:
            url += "?" + urllib.parse.urlencode(params)
        for attempt in range(5):
            req = urllib.request.Request(url, headers={"Authorization": "Bearer " + self._token()})
            try:
                with urllib.request.urlopen(req, timeout=180) as r:
                    return r.read()
            except urllib.error.HTTPError as e:
                if e.code in (429, 500, 502, 503, 504) and attempt < 4:
                    time.sleep(2 ** attempt * 2)
                    continue
                hint = {404: " Introuvable : vérifiez l'identifiant (DRIVE_FOLDER_ID, MATERIEL_SHEET_ID) et que le "
                             "dossier ou le Sheet est partagé avec le compte de service.",
                        403: " Accès refusé : l'API Google Drive est-elle activée dans le projet Google Cloud ?"}.get(e.code, "")
                raise RuntimeError("Google Drive a répondu %s pour %s.%s %s" % (e.code, url.split("?")[0], hint, e.read()[:300].decode("utf-8", "replace")))

    def children(self, folder_id):
        files, page = [], None
        while True:
            p = {
                "q": "'%s' in parents and trashed=false" % folder_id,
                "fields": "nextPageToken,files(id,name,mimeType,md5Checksum,modifiedTime,createdTime,thumbnailLink,imageMediaMetadata(time))",
                "pageSize": 1000, "supportsAllDrives": "true", "includeItemsFromAllDrives": "true",
            }
            if page:
                p["pageToken"] = page
            res = json.loads(self._get(self.API, p))
            for f in res.get("files", []):
                files.append({
                    "id": f["id"], "name": f["name"], "mime": f["mimeType"],
                    "folder": f["mimeType"] == FOLDER,
                    "version": f.get("md5Checksum") or f.get("modifiedTime"),
                    "created": f.get("createdTime", ""),
                    "taken": (f.get("imageMediaMetadata") or {}).get("time"),
                    "thumb": f.get("thumbnailLink"),
                })
            page = res.get("nextPageToken")
            if not page:
                return files

    def read(self, f):
        if f["mime"] == GDOC:
            return self._get("%s/%s/export" % (self.API, f["id"]), {"mimeType": "text/plain"})
        return self._get("%s/%s" % (self.API, f["id"]), {"alt": "media", "supportsAllDrives": "true"})

    def preview(self, f):
        """Image JPEG rendue par Google, pour les formats que Pillow ne lit pas."""
        if not f.get("thumb"):
            return None
        return self._get(re.sub(r"=s\d+$", "", f["thumb"]) + "=s%d" % FULL)

    def visible(self):
        """Les dossiers et Sheets partagés avec le compte de service, avec leur identifiant."""
        res = json.loads(self._get(self.API, {
            "q": "trashed=false and (mimeType='%s' or mimeType='application/vnd.google-apps.spreadsheet')" % FOLDER,
            "fields": "files(id,name)", "pageSize": 50,
            "supportsAllDrives": "true", "includeItemsFromAllDrives": "true"}))
        return ["« %s » (%s)" % (f["name"], f["id"]) for f in res.get("files", [])]

    def sheet_csv(self, sheet_id):
        return self._get("%s/%s/export" % (self.API, sheet_id), {"mimeType": "text/csv"})


class Local:
    """Un dossier de l'ordinateur qui imite le dossier Drive, pour les essais."""

    def __init__(self, root):
        self.root = os.path.abspath(os.path.expanduser(root))

    def children(self, folder_id):
        d = os.path.join(self.root, folder_id)
        out = []
        for n in os.listdir(d):
            if n.startswith("."):
                continue
            p = os.path.join(d, n)
            st = os.stat(p)
            out.append({
                "id": os.path.relpath(p, self.root), "name": n, "mime": "",
                "folder": os.path.isdir(p),
                "version": "%d-%d" % (st.st_mtime_ns, st.st_size),
                "created": datetime.fromtimestamp(st.st_mtime, timezone.utc).isoformat(),
                "taken": None, "thumb": None,
            })
        return out

    def read(self, f):
        with open(os.path.join(self.root, f["id"]), "rb") as fh:
            return fh.read()

    def preview(self, f):
        return None


# ---------------------------------------------------------------- helpers

def drive_id(value):
    """Un identifiant Drive, même si c'est l'adresse complète qui a été collée."""
    v = (value or "").strip()
    m = re.search(r"(?:folders/|/d/|[?&]id=)([\w-]{20,})", v) or re.search(r"([\w-]{25,})", v)
    return m.group(1) if m else v


def natural(name):
    s = unicodedata.normalize("NFC", name).lower()
    return [int(t) if t.isdigit() else t for t in re.split(r"(\d+)", s)]


def slugify(s):
    s = unicodedata.normalize("NFKD", s).encode("ascii", "ignore").decode().lower()
    return re.sub(r"[^a-z0-9]+", "-", s).strip("-") or "prestation"


def ext(name):
    return os.path.splitext(name)[1].lower()


def is_image(f):
    return not f["folder"] and (ext(f["name"]) in IMAGE_EXT or f["mime"].startswith("image/"))


def is_video(f):
    return not f["folder"] and (ext(f["name"]) in VIDEO_EXT or f["mime"].startswith("video/"))


def is_text(f):
    return not f["folder"] and (ext(f["name"]) in TEXT_EXT or f["mime"] in (GDOC, "text/plain", "text/markdown"))


def walk(src, folder_id):
    """Tous les fichiers d'un dossier de prestation, sous-dossiers compris."""
    out = []
    for f in src.children(folder_id):
        if f["folder"]:
            out += [dict(g, name=f["name"] + "/" + g["name"]) for g in walk(src, f["id"])]
        else:
            out.append(f)
    return out


FACT = re.compile(r"^\s*([^:\n]{1,32}?)\s*:\s*(?!//)(.*?)\s*$")   # « Clé : valeur », la valeur peut être à la ligne


TEXT_V = 2   # version de la lecture des textes : la changer relit tous les Google Docs

# les clés reconnues dans le Google Doc (comparées sans accents ni majuscules)
TITLE_KEYS = ("title", "titre", "nom du projet", "projet", "project")
DATE_KEYS = ("date", "annee", "year", "mois", "month")
TEXT_KEYS = ("description", "descriptif", "texte", "text", "about", "a propos", "resume", "intention")

MONTHS = {m: i + 1 for i, names in enumerate((
    ("janvier", "january", "jan"), ("fevrier", "february", "feb", "fev"), ("mars", "march", "mar"),
    ("avril", "april", "apr", "avr"), ("mai", "may"), ("juin", "june", "jun"),
    ("juillet", "july", "jul", "juil"), ("aout", "august", "aug"), ("septembre", "september", "sep", "sept"),
    ("octobre", "october", "oct"), ("novembre", "november", "nov"), ("decembre", "december", "dec"),
)) for m in names}


def parse_date(v):
    """« Décembre 2025 », « 12/2025 », « 2025-12 », « 14 décembre 2025 », « 2025 » :
    (année, « AAAA-MM » ou None), ou None si aucune année n'y est."""
    f = fold(v)
    y = YEAR.search(f)
    if not y:
        return None
    year = int(y.group(1))
    month = None
    for w in re.findall(r"[a-z]+", f):
        if w in MONTHS:
            month = MONTHS[w]
            break
    if month is None:
        m = re.search(r"(?<!\d)((?:19|20)\d{2})[\-/.](\d{1,2})(?!\d)", f) \
            or re.search(r"(?<!\d)(\d{1,2})[\-/.]((?:19|20)\d{2})(?!\d)", f) \
            or re.search(r"(?<!\d)\d{1,2}[\-/.](\d{1,2})[\-/.]((?:19|20)\d{2})(?!\d)", f)
        if m:
            a, b = m.groups()
            n = int(b) if len(a) == 4 else int(a)
            month = n if 1 <= n <= 12 else None
    return year, ("%d-%02d" % (year, month) if month else None)


def parse_text(raw):
    """Le texte de la prestation (le Google Doc du dossier Selection), sous la forme :

        Title: Hors Sol
        Date: Décembre 2025
        Event: Useless Records
        Location: Paris, Saint-Denis
        With: Combeuil Audio
        Description: Installation of our home-made chandeliers…

    Title remplace le nom du dossier, Date sa date ; Description (sur une ou
    plusieurs lignes, jusqu'à la fin ou la clé suivante) est le texte ; toutes les
    autres lignes « Clé: valeur » forment la fiche, dans l'ordre du document.
    Un texte libre sans clé, ou après une ligne vide sous la fiche, est la description.
    Renvoie (fiche, description, {"title", "year", "month"} trouvés)."""
    t = raw.decode("utf-8-sig", errors="replace").replace("\r\n", "\n").replace("\r", "\n").replace("\u00a0", " ")
    facts, meta, desc = {}, {}, []
    cur = None          # la clé en cours : une ligne sans clé la continue
    blank = False
    for line in t.split("\n"):
        if not line.strip():
            blank = True
            if cur == "desc":
                desc.append("")
            continue
        m = FACT.match(line)
        key = m and m.group(1).strip()
        # une clé : quelques mots, sans chiffre (« Concert à 20:00 » n'en est pas une). Dans
        # la description, seules Title, Date, Description, ou une clé après une ligne vide,
        # en sortent : « Note : … » au milieu du texte reste dans le texte.
        if key and len(key.split()) <= 4 and not re.search(r"\d", key) \
                and (cur != "desc" or blank or fold(key) in TITLE_KEYS + DATE_KEYS + TEXT_KEYS):
            k, v = fold(key), m.group(2).strip()
            blank = False
            if k in TEXT_KEYS:
                cur = "desc"
                if desc and desc[-1]:
                    desc.append("")
                if v:
                    desc.append(v)
            elif k in TITLE_KEYS:
                meta["title"], cur = v, None
            elif k in DATE_KEYS and parse_date(v):
                meta["year"], meta["month"] = parse_date(v)
                cur = None
            else:
                facts[key] = v
                cur = key
            continue
        text = line.strip()
        if cur == "desc" or cur is None or blank:
            # la description, ou un texte libre (après une ligne vide sous la fiche)
            if cur != "desc" and desc and desc[-1]:
                desc.append("")
            cur = "desc"
            desc.append(text)
        else:
            facts[cur] = (facts[cur] + " " + text).strip()   # une valeur de la fiche sur deux lignes
        blank = False
    facts = {k: v for k, v in facts.items() if v}
    paras = re.split(r"\n\s*\n", "\n".join(desc).strip())
    return facts, "\n\n".join(p.strip() for p in paras if p.strip()), meta


YEAR = re.compile(r"(?<!\d)((?:19|20)\d{2})(?!\d)")
YEAR_KEYS = ("année", "annee", "year", "date")


def exif_date(im):
    try:
        ex = im.getexif()
        v = ex.get_ifd(0x8769).get(36867) or ex.get(306)
    except Exception:
        return None
    return norm_date(v)


def norm_date(v):
    m = re.match(r"^\s*(\d{4})[:\-](\d{2})[:\-](\d{2})", v or "")
    return "%s-%s-%s" % m.groups() if m and m.group(1) > "1900" else None


def flatten(im):
    if im.mode in ("RGBA", "LA") or (im.mode == "P" and "transparency" in im.info):
        im = im.convert("RGBA")
        bg = Image.new("RGB", im.size, (0, 0, 0))
        bg.paste(im, mask=im.split()[3])
        return bg
    return im.convert("RGB")


def process_image(data, dest, base):
    """Écrit base.jpg (carrousel) et base-t.jpg (miniature). Renvoie les dimensions."""
    im = Image.open(io.BytesIO(data))
    icc = im.info.get("icc_profile")
    taken = exif_date(im)
    im = flatten(ImageOps.exif_transpose(im))
    full = im.copy()
    full.thumbnail((FULL, FULL), Image.LANCZOS)
    full.save(os.path.join(dest, base + ".jpg"), "JPEG", quality=84, optimize=True, progressive=True, icc_profile=icc)
    k = min(1.0, THUMB / min(im.size))
    thumb = im.resize((max(1, round(im.width * k)), max(1, round(im.height * k))), Image.LANCZOS) if k < 1 else im
    thumb.save(os.path.join(dest, base + "-t.jpg"), "JPEG", quality=78, optimize=True, progressive=True, icc_profile=icc)
    return {"w": full.width, "h": full.height, "taken": taken}


VIDEO_STEPS = ((1920, 26), (1280, 30))   # (plus grand côté, qualité CRF) : la 2e si la 1re dépasse VIDEO_MAX
VIDEO_MAX = 90 * 1024 * 1024             # GitHub refuse les fichiers de plus de 100 Mo


def ffmpeg():
    import imageio_ffmpeg
    return imageio_ffmpeg.get_ffmpeg_exe()


def process_video(data, dest, base):
    """Écrit base.mp4 (H.264, sans le son : le site lit les vidéos en muet, en boucle),
    base.jpg (première image) et base-t.jpg (miniature)."""
    import subprocess
    import tempfile
    exe = ffmpeg()
    out = os.path.join(dest, base + ".mp4")
    with tempfile.NamedTemporaryFile(suffix=".video") as tmp:
        tmp.write(data)
        tmp.flush()
        for side, crf in VIDEO_STEPS:
            fit = "scale='min(%d,iw)':'min(%d,ih)':force_original_aspect_ratio=decrease,scale=trunc(iw/2)*2:trunc(ih/2)*2" % (side, side)
            subprocess.run([exe, "-y", "-v", "error", "-i", tmp.name, "-an", "-vf", fit, "-c:v", "libx264",
                            "-preset", "medium", "-crf", str(crf), "-pix_fmt", "yuv420p", "-movflags", "+faststart", out],
                           check=True, capture_output=True)
            if os.path.getsize(out) <= VIDEO_MAX:
                break
        else:
            os.remove(out)
            raise RuntimeError("vidéo trop longue, plus de 90 Mo même réduite")
    frame = subprocess.run([exe, "-v", "error", "-i", out, "-frames:v", "1", "-f", "image2pipe", "-c:v", "png", "-"],
                           check=True, capture_output=True).stdout
    im = Image.open(io.BytesIO(frame)).convert("RGB")
    im.save(os.path.join(dest, base + ".jpg"), "JPEG", quality=84, optimize=True, progressive=True)
    k = min(1.0, THUMB / min(im.size))
    thumb = im.resize((max(1, round(im.width * k)), max(1, round(im.height * k))), Image.LANCZOS) if k < 1 else im
    thumb.save(os.path.join(dest, base + "-t.jpg"), "JPEG", quality=78, optimize=True, progressive=True)
    return {"type": "video", "w": im.width, "h": im.height, "taken": None}


def write_if_changed(path, content):
    old = None
    if os.path.exists(path):
        with open(path, encoding="utf-8") as fh:
            old = fh.read()
    if old != content:
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, "w", encoding="utf-8") as fh:
            fh.write(content)
        return True
    return False


# ---------------------------------------------------------------- prestations

SELECTION = ("selection", "selections", "select")   # nom du sous-dossier publié (sans accent ni majuscule)

# « 202507 Château Perché » : année et mois, puis le nom de la prestation
DATED = re.compile(r"^\s*((?:19|20)\d{2})[\s\-_.]*(0[1-9]|1[0-2])(?!\d)[\s\-_.,–—:]*(.*)$")


# « 03-scène crédit:Luc Bertrand.jpg », « 03 credit_Luc_Bertrand.mp4 », « 03 ©Luc Bertrand.jpg »
CREDIT = re.compile(r"(?:^|[\s_\-.(\[])(?:cr[ée]dits?[\s:=_\-]|©|\(c\))[\s:=_\-]*(.+?)[\s)\]]*$", re.I)


def credit(filename):
    """Le crédit écrit à la fin du nom de fichier, ou None."""
    stem = os.path.splitext(unicodedata.normalize("NFC", filename.split("/")[-1]))[0]
    m = CREDIT.search(stem)
    if not m:
        return None
    name = re.sub(r"\s+", " ", m.group(1).replace("_", " ")).strip(" -.")
    return name or None


def outputs(meta):
    exts = (".mp4", ".jpg", "-t.jpg") if meta.get("type") == "video" else (".jpg", "-t.jpg")
    return [meta["base"] + e for e in exts]


def sync_prestations(src, root_id, state):
    old = state.get("prestations", {})
    media_root = os.path.join(SITE, OUT_MEDIA)
    os.makedirs(media_root, exist_ok=True)

    # un dossier dont le nom commence par « _ » n'est pas une prestation (photos de l'inventaire, brouillons…)
    folders = sorted((f for f in src.children(root_id) if f["folder"] and not f["name"].lstrip().startswith(("_", "."))),
                     key=lambda f: (natural(f["name"]), f["id"]))
    if not folders and old:
        raise RuntimeError("Le dossier Drive ne contient plus aucun sous-dossier. Rien n'est supprimé : "
                           "vérifiez qu'il est toujours partagé avec le compte de service.")

    new, projects, used = {}, [], set()
    for fo in folders:
        name = re.sub(r"\s+", " ", unicodedata.normalize("NFC", fo["name"])).strip()
        m = DATED.match(name)
        title = (m.group(3).strip() or name) if m else name
        month = "%s-%s" % (m.group(1), m.group(2)) if m else None

        # seul le sous-dossier « Selection » est publié ; le reste du dossier (tous les médias bruts) est ignoré
        sel = next((c for c in src.children(fo["id"]) if c["folder"] and fold(c["name"]) in SELECTION), None)
        if not sel:
            log("· %s : pas de sous-dossier « Selection », ignoré" % name)
            continue
        files = walk(src, sel["id"])
        items = sorted((f for f in files if is_image(f) or is_video(f)), key=lambda f: (natural(f["name"]), f["id"]))
        texts = sorted((f for f in files if is_text(f)), key=lambda f: natural(f["name"]))
        if not items:
            log("· %s : ni photo ni vidéo dans « Selection », ignoré" % name)
            continue

        root_slug = slugify((month + " " if month else "") + title)
        slug, n = root_slug, 2
        while slug in used:
            slug, n = "%s-%d" % (root_slug, n), n + 1
        used.add(slug)
        prev = old.get(fo["id"], {})
        dest = os.path.join(media_root, slug)
        if prev.get("slug") and prev["slug"] != slug and os.path.isdir(os.path.join(media_root, prev["slug"])) and not os.path.exists(dest):
            os.rename(os.path.join(media_root, prev["slug"]), dest)  # dossier renommé dans Drive
        os.makedirs(dest, exist_ok=True)

        done, media, added = {}, [], 0
        for f in items:
            video = is_video(f)
            base = ("vid-" if video else "img-") + hashlib.sha1(f["id"].encode()).hexdigest()[:10]
            meta = prev.get("files", {}).get(f["id"])
            fresh = meta and meta["version"] == f["version"] and meta.get("base") == base \
                and all(os.path.exists(os.path.join(dest, o)) for o in outputs(meta))
            if not fresh:
                try:
                    if video:
                        log("  … %s / %s : conversion de la vidéo" % (name, f["name"]))
                        meta = process_video(src.read(f), dest, base)
                    else:
                        try:
                            meta = process_image(src.read(f), dest, base)
                        except Image.UnidentifiedImageError:
                            alt = src.preview(f)
                            if not alt:
                                raise
                            meta = process_image(alt, dest, base)
                except Exception as e:
                    err = getattr(e, "stderr", None)
                    log("  ! %s / %s : illisible (%s), ignorée" % (name, f["name"], (err or b"").decode("utf-8", "replace").strip()[-300:] or e))
                    continue
                meta.update(version=f["version"], base=base, taken=norm_date(f.get("taken")) or meta["taken"])
                added += 1
            done[f["id"]] = meta
            path = "%s/%s/%s" % (OUT_MEDIA, slug, base)
            if video:
                m = {"type": "video", "src": path + ".mp4", "poster": path + ".jpg",
                     "thumb": path + "-t.jpg", "w": meta["w"], "h": meta["h"]}
            else:
                m = {"type": "image", "src": path + ".jpg", "thumb": path + "-t.jpg", "w": meta["w"], "h": meta["h"]}
            c = credit(f["name"])
            if c:
                m["credit"] = c
            media.append(m)
        if not media:
            continue

        # fichiers supprimés ou remplacés dans Drive
        keep = {o for meta in done.values() for o in outputs(meta)}
        for fname in os.listdir(dest):
            if fname not in keep:
                os.remove(os.path.join(dest, fname))

        text = prev.get("text") or {}
        if texts and (text.get("version") != texts[0]["version"] or text.get("v") != TEXT_V):
            facts, intent, doc = parse_text(src.read(texts[0]))
            text = {"version": texts[0]["version"], "v": TEXT_V, "facts": facts, "intent": intent, "doc": doc}
        elif not texts:
            text = {}
        facts = dict(text.get("facts", {}))
        # le Google Doc a le dernier mot sur le titre et la date du dossier
        doc = text.get("doc", {})
        if doc.get("title"):
            title = doc["title"]
        if doc.get("year"):
            month = doc.get("month")
            year_doc = doc["year"]
        else:
            year_doc = None

        dates = sorted(d for d in (x.get("taken") for x in done.values()) if d)
        year = year_doc or (int(month[:4]) if month else None)
        for k in list(facts):
            if k.lower() in YEAR_KEYS and YEAR.search(facts[k]):
                year = year or int(YEAR.search(facts[k]).group(1))
                if k.lower() != "date":
                    del facts[k]  # l'année est déjà affichée à part
                break
        if year is None and YEAR.search(title):
            year = int(YEAR.search(title).group(1))
        if year is None:
            year = int((dates[0] if dates else fo["created"] or datetime.now(timezone.utc).isoformat())[:4])

        p = {"slug": slug, "title": title, "year": year}
        if month:
            p["month"] = month
        p.update(facts=facts, intent=text.get("intent", ""), media=media,
                 _sort=(month or str(year), dates[0] if dates else fo["created"][:10], title))
        projects.append(p)
        new[fo["id"]] = {"slug": slug, "files": done, "text": text}
        photos = sum(1 for x in media if x["type"] == "image")
        log("· %s : %d photo(s), %d vidéo(s)%s%s" % (name, photos, len(media) - photos,
            ", %d nouvelle(s)" % added if added else "", "" if texts else ", pas de texte"))

    if not projects and old:
        raise RuntimeError("Aucune prestation publiable (aucun dossier n'a de sous-dossier « Selection » avec des "
                           "photos). Rien n'est supprimé du site : vérifiez DRIVE_FOLDER_ID et le contenu du dossier.")

    # prestations supprimées de Drive
    for fname in os.listdir(media_root):
        if fname not in used and os.path.isdir(os.path.join(media_root, fname)):
            shutil.rmtree(os.path.join(media_root, fname))
            log("· %s : supprimée" % fname)

    projects.sort(key=lambda p: p["_sort"], reverse=True)
    for p in projects:
        del p["_sort"]
    # fond de l'accueil : la couverture (premier fichier du dossier) de chaque prestation, et rien d'autre
    hero = [{"slug": p["slug"], "src": p["media"][0].get("poster") or p["media"][0]["src"]} for p in projects]
    js = ("// Généré par tools/sync_drive.py depuis le dossier Google Drive des prestations.\n"
          "// Ne pas modifier à la main : les changements seraient écrasés à la prochaine synchronisation.\n"
          "window.PROJECTS = " + json.dumps(projects, ensure_ascii=False, indent=1) + ";\n\n"
          "// Photos du fond de l'accueil\n"
          "window.HERO = " + json.dumps(hero, ensure_ascii=False, indent=1) + ";\n")
    write_if_changed(os.path.join(SITE, OUT_JS), js)
    state["prestations"] = new
    log("%d prestation(s) publiée(s)." % len(projects))


# ---------------------------------------------------------------- parc matériel

def read_inventory(raw):
    rows = [[c.strip() for c in r] for r in csv.reader(io.StringIO(raw.decode("utf-8-sig", errors="replace")))]
    rows = [r for r in rows if any(r)]
    if not rows:
        return {"columns": [], "rows": []}
    head, body = rows[0], rows[1:]
    width = max(len(r) for r in rows)
    cell = lambda r, i: r[i] if i < len(r) else ""
    keep = [i for i in range(width) if cell(head, i) or any(cell(r, i) for r in body)]
    return {
        "columns": [cell(head, i) or "Colonne %d" % (i + 1) for i in keep],
        "rows": [[cell(r, i) for i in keep] for r in body],
    }


OUT_INV_IMG = "assets/data/materiel"   # images de l'inventaire, chiffrées elles aussi
INV_IMG = 800                           # plus grand côté des images de l'inventaire
INV_IMG_LARGE = 1600                    # … et des images « catalogue », vues en grand au clic
IMAGE_COL = re.compile(r"^(image|photo|visuel|illustration|catalog)", re.I)
CATALOG_COL = re.compile(r"catalog", re.I)   # la colonne d'image « catalogue », ouverte au clic sur la fiche
DRIVE_ID = re.compile(r"(?:/d/|[?&]id=)([\w-]{20,})")


def fold(s):
    return unicodedata.normalize("NFKD", s).encode("ascii", "ignore").decode().lower().strip()


def image_source(value, drive, base_dir):
    """Ce que contient la case « Image » : un lien Drive, l'adresse d'une image
    sur internet, ou (en local) un chemin de fichier : une photo ou une vidéo.
    Renvoie (clé, version, lecture, est_une_vidéo)."""
    v = value.strip()
    m = DRIVE_ID.search(v)
    if m and drive and ("google.com" in v):
        fid = m.group(1)
        meta = json.loads(drive._get("%s/%s" % (Drive.API, fid), {"fields": "name,mimeType,md5Checksum,modifiedTime", "supportsAllDrives": "true"}))
        video = meta.get("mimeType", "").startswith("video/") or ext(meta.get("name", "")) in VIDEO_EXT
        return "drive:" + fid, meta.get("md5Checksum") or meta.get("modifiedTime"), \
            lambda: drive._get("%s/%s" % (Drive.API, fid), {"alt": "media", "supportsAllDrives": "true"}), video
    if re.match(r"^https?://", v):
        def get():
            req = urllib.request.Request(v, headers={"User-Agent": "Mozilla/5.0 (site-sync)"})
            with urllib.request.urlopen(req, timeout=60) as r:
                return r.read()
        return "url:" + v, "1", get, ext(urllib.parse.urlparse(v).path) in VIDEO_EXT
    p = os.path.join(base_dir, os.path.expanduser(v)) if base_dir else None
    if p and os.path.isfile(p):
        st = os.stat(p)
        return "file:" + os.path.abspath(p), "%d-%d" % (st.st_mtime_ns, st.st_size), lambda: open(p, "rb").read(), ext(p) in VIDEO_EXT
    raise ValueError("ni un lien Drive, ni une adresse d'image")


def small_jpeg(data, size=INV_IMG):
    im = flatten(ImageOps.exif_transpose(Image.open(io.BytesIO(data))))
    im.thumbnail((size, size), Image.LANCZOS)
    buf = io.BytesIO()
    im.save(buf, "JPEG", quality=80, optimize=True, progressive=True)
    return buf.getvalue()


INV_VIDEO_SECONDS = 20   # les vidéos de l'inventaire sont coupées à 20 s : elles tournent en boucle sur la fiche


def small_video(data, size=INV_IMG):
    """Petite vidéo MP4 sans le son pour une fiche de l'inventaire."""
    import subprocess
    import tempfile
    with tempfile.TemporaryDirectory() as d:
        src, out = os.path.join(d, "in.video"), os.path.join(d, "out.mp4")
        with open(src, "wb") as fh:
            fh.write(data)
        fit = "scale='min(%d,iw)':'min(%d,ih)':force_original_aspect_ratio=decrease,scale=trunc(iw/2)*2:trunc(ih/2)*2" % (size, size)
        subprocess.run([ffmpeg(), "-y", "-v", "error", "-i", src, "-t", str(INV_VIDEO_SECONDS), "-an", "-vf", fit,
                        "-c:v", "libx264", "-preset", "medium", "-crf", "30", "-pix_fmt", "yuv420p",
                        "-movflags", "+faststart", out], check=True, capture_output=True)
        with open(out, "rb") as fh:
            return fh.read()


def sync_materiel(raw_csv, password, state, drive=None, base_dir=None):
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM

    inv = read_inventory(raw_csv)
    # deux colonnes d'images au plus : « en action » (sur la fiche) et « catalogue » (au
    # clic). La catalogue est celle dont le nom contient « catalogue » ; sinon, la seconde.
    img_cols = [i for i, c in enumerate(inv["columns"]) if IMAGE_COL.match(fold(c)) or CATALOG_COL.search(fold(c))]
    cat_col = next((i for i in img_cols if CATALOG_COL.search(fold(inv["columns"][i]))), None)
    act_col = next((i for i in img_cols if i != cat_col), None)
    if cat_col is None and len(img_cols) > 1:
        cat_col = next(i for i in img_cols if i != act_col)
    roles = [(k, c) for k, c in (("images", act_col), ("catalog", cat_col)) if c is not None]
    sources = {}
    for k, c in roles:
        sources[k] = []
        for r in inv["rows"]:
            v = r[c]
            if not v:
                sources[k].append(None)
                continue
            try:
                sources[k].append(image_source(v, drive, base_dir))
            except Exception as e:
                log("  ! Inventaire, image « %s » : ignorée (%s)" % (v[:80], e))
                sources[k].append(None)
    drop = {c for _, c in roles}
    inv["columns"] = [c for i, c in enumerate(inv["columns"]) if i not in drop]
    inv["rows"] = [[c for i, c in enumerate(r) if i not in drop] for r in inv["rows"]]

    plain = json.dumps([inv, {k: [s and s[:2] for s in v] for k, v in sources.items()}],
                       ensure_ascii=False, separators=(",", ":")).encode()
    # empreinte liée au mot de passe : on ne rechiffre que si l'inventaire, ses images ou le mot de passe changent
    digest = hmac.new(password.encode(), plain, hashlib.sha256).hexdigest()
    out = os.path.join(SITE, OUT_ENC)
    img_dir = os.path.join(SITE, OUT_INV_IMG)
    old = state.get("materiel") if isinstance(state.get("materiel"), dict) else {}
    cache = old.get("images", {})
    if old.get("digest") == digest and os.path.exists(out) \
            and all(os.path.exists(os.path.join(SITE, c["path"])) for c in cache.values()):
        log("Parc matériel : inchangé (%d lignes)." % len(inv["rows"]))
        return

    # le sel reste le même tant que le mot de passe ne change pas : les images déjà chiffrées restent valables
    salt = base64.b64decode(old["salt"]) if old.get("salt") else None
    keyid = salt and hmac.new(password.encode(), salt, hashlib.sha256).hexdigest()
    if not salt or keyid != old.get("keyid"):
        salt, cache = os.urandom(16), {}
        keyid = hmac.new(password.encode(), salt, hashlib.sha256).hexdigest()
    key = hashlib.pbkdf2_hmac("sha256", password.encode(), salt, PBKDF2_ITER, 32)
    aes = AESGCM(key)

    os.makedirs(img_dir, exist_ok=True)
    out_imgs, new_cache = {k: [] for k in sources}, {}
    for k, s in ((k, s) for k, v in sources.items() for s in v):
        images = out_imgs[k]
        if not s:
            images.append("")
            continue
        src_key, version, read, video = s
        size = INV_IMG if k == "images" else INV_IMG_LARGE
        if size != INV_IMG:
            src_key += "@%d" % size    # the same file in both columns: two sizes, two entries
        c = cache.get(src_key)
        if not (c and c["version"] == version and os.path.exists(os.path.join(SITE, c["path"]))):
            try:
                payload = small_video(read(), size) if video else small_jpeg(read(), size)
            except Exception as e:
                err = getattr(e, "stderr", None)
                log("  ! Inventaire, %s %s : illisible (%s)" % ("vidéo" if video else "image", src_key[:90],
                    (err or b"").decode("utf-8", "replace").strip()[-200:] or e))
                images.append("")
                continue
            # .vbin : une vidéo chiffrée, .bin : une photo chiffrée
            name = hashlib.sha256((keyid + src_key + version).encode()).hexdigest()[:16] + (".vbin" if video else ".bin")
            iv = os.urandom(12)
            with open(os.path.join(img_dir, name), "wb") as fh:
                fh.write(iv + aes.encrypt(iv, payload, None))
            c = {"version": version, "path": OUT_INV_IMG + "/" + name}
        new_cache[src_key] = c
        images.append(c["path"])
    keep = {os.path.basename(c["path"]) for c in new_cache.values()}
    for name in os.listdir(img_dir):
        if name not in keep:
            os.remove(os.path.join(img_dir, name))

    inv.update(out_imgs)
    inv["updated"] = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    iv = os.urandom(12)
    data = aes.encrypt(iv, json.dumps(inv, ensure_ascii=False).encode(), None)
    b = lambda x: base64.b64encode(x).decode()
    write_if_changed(out, json.dumps({"v": 1, "kdf": "PBKDF2-SHA256", "iter": PBKDF2_ITER,
                                      "salt": b(salt), "iv": b(iv), "data": b(data)}) + "\n")
    state["materiel"] = {"digest": digest, "salt": b(salt), "keyid": keyid, "images": new_cache}
    log("Parc matériel : chiffré et publié (%d lignes, %d images)." % (len(inv["rows"]), sum(1 for v in out_imgs.values() for i in v if i)))


# ---------------------------------------------------------------- logo

OUT_LOGO = "assets/brand/logo.png"
LOGO_NAME = "logo parallaxe vf.png"   # le fichier à prendre dans le dossier du logo
LOGO_H = 160                           # hauteur en px (affiché à 40 px : net sur les écrans haute densité)
LOGO_V = 2                             # version du traitement : la changer refait le logo


def sync_logo(drive, folder_id, state):
    files = [f for f in drive.children(folder_id) if not f["folder"]]
    want = fold(re.sub(r"\s+", " ", LOGO_NAME))
    f = next((f for f in files if fold(re.sub(r"\s+", " ", f["name"])) == want), None)
    if not f:
        log("Logo : « %s » introuvable dans le dossier (fichiers : %s)." % (LOGO_NAME, ", ".join(x["name"] for x in files) or "aucun"))
        return
    out = os.path.join(SITE, OUT_LOGO)
    if (state.get("logo") or {}).get("version") == f["version"] and (state.get("logo") or {}).get("v") == LOGO_V \
            and os.path.exists(out):
        log("Logo : inchangé.")
        return
    im = ImageOps.exif_transpose(Image.open(io.BytesIO(drive.read(f)))).convert("RGBA")
    # le logo est affiché en blanc sur le fond noir du site
    alpha = im.getchannel("A")
    gray = im.convert("L")
    if alpha.getextrema()[0] == 255:
        # pas de transparence : le fond devient transparent. Fond sombre (logo clair) : la
        # luminosité donne l'opacité ; fond clair (logo foncé) : c'est l'inverse.
        w, h = im.size
        corners = [gray.getpixel(p) for p in ((0, 0), (w - 1, 0), (0, h - 1), (w - 1, h - 1))]
        alpha = gray if sum(corners) / 4 < 128 else ImageOps.invert(gray)
        log("Logo : fond %s rendu transparent." % ("sombre" if sum(corners) / 4 < 128 else "clair"))
    else:
        # déjà transparent : un logo foncé passerait inaperçu sur le noir, il est mis en blanc
        px = [p for p in im.getdata() if p[3] > 128]
        lum = sum(0.2126 * r + 0.7152 * g + 0.0722 * b for r, g, b, a in px) / max(1, len(px)) / 255
        if lum >= 0.35:
            alpha = None   # logo clair ou en couleur : gardé tel quel
    if alpha is not None:
        im = Image.merge("RGBA", (*[Image.new("L", im.size, 255)] * 3, alpha))
    box = im.getchannel("A").point(lambda v: 255 if v > 8 else 0).getbbox()   # sans les marges vides
    if box:
        im = im.crop(box)
    if im.height > LOGO_H:
        im = im.resize((max(1, round(im.width * LOGO_H / im.height)), LOGO_H), Image.LANCZOS)
    os.makedirs(os.path.dirname(out), exist_ok=True)
    im.save(out, "PNG", optimize=True)
    state["logo"] = {"version": f["version"], "v": LOGO_V}
    log("Logo : publié (%d × %d px)." % im.size)


# ---------------------------------------------------------------- main

def main():
    global SITE
    ap = argparse.ArgumentParser(description="Synchronise les prestations et le parc matériel depuis Google Drive.")
    ap.add_argument("--local", help="dossier de l'ordinateur à utiliser à la place de Drive (un sous-dossier par prestation)")
    ap.add_argument("--materiel-csv", help="fichier CSV de l'inventaire à utiliser à la place du Google Sheet")
    ap.add_argument("--site", default=SITE, help="dossier du site (par défaut, celui de ce dépôt)")
    args = ap.parse_args()
    SITE = os.path.abspath(args.site)

    env = os.environ.get
    state_path = os.path.join(SITE, STATE)
    state = {}
    if os.path.exists(state_path):
        with open(state_path, encoding="utf-8") as fh:
            state = json.load(fh)

    # ce que le script a reçu (jamais les valeurs secrètes), pour comprendre un échec dans les logs
    def seen(name, value):
        return "%s : %s" % (name, value if value else "ABSENT")
    sa = (env("GOOGLE_SERVICE_ACCOUNT") or "").strip()
    log("Configuration")
    log("  " + seen("GOOGLE_SERVICE_ACCOUNT", sa and "présent (%d caractères)" % len(sa)))
    log("  " + seen("DRIVE_FOLDER_ID", env("DRIVE_FOLDER_ID") and drive_id(env("DRIVE_FOLDER_ID"))))
    log("  " + seen("MATERIEL_SHEET_ID", env("MATERIEL_SHEET_ID") and drive_id(env("MATERIEL_SHEET_ID"))))
    log("  " + seen("MATERIEL_PASSWORD", env("MATERIEL_PASSWORD") and "présent"))
    log("  " + seen("LOGO_FOLDER_ID", env("LOGO_FOLDER_ID") and drive_id(env("LOGO_FOLDER_ID"))))

    drive = Drive(sa) if sa else None
    if drive:
        log("  compte de service : %s" % drive.sa["client_email"])
        visible = drive.visible()
        log("  ce que le compte de service voit dans Drive : %s" % (", ".join(visible) if visible else
            "RIEN. Partagez le dossier et le Sheet avec l'adresse ci-dessus (clic droit → Partager)."))

    if args.local:
        sync_prestations(Local(args.local), ".", state)
    elif drive and env("DRIVE_FOLDER_ID"):
        sync_prestations(drive, drive_id(env("DRIVE_FOLDER_ID")), state)
    else:
        log("Prestations : Drive non configuré (GOOGLE_SERVICE_ACCOUNT, DRIVE_FOLDER_ID), rien à faire.")

    if drive and env("LOGO_FOLDER_ID"):
        sync_logo(drive, drive_id(env("LOGO_FOLDER_ID")), state)

    password = env("MATERIEL_PASSWORD")
    raw = None
    if args.materiel_csv:
        with open(args.materiel_csv, "rb") as fh:
            raw = fh.read()
    elif drive and env("MATERIEL_SHEET_ID"):
        raw = drive.sheet_csv(drive_id(env("MATERIEL_SHEET_ID")))
    if raw is None:
        log("Parc matériel : Google Sheet non configuré (MATERIEL_SHEET_ID), rien à faire.")
    elif not password:
        log("Parc matériel : MATERIEL_PASSWORD manquant, l'inventaire n'est pas publié.")
    else:
        sync_materiel(raw, password, state, drive,
                      os.path.dirname(os.path.abspath(args.materiel_csv)) if args.materiel_csv else None)

    write_if_changed(state_path, json.dumps(state, ensure_ascii=False, indent=1, sort_keys=True) + "\n")


if __name__ == "__main__":
    try:
        main()
    except RuntimeError as e:
        log("Erreur : %s" % e)
        sys.exit(1)
