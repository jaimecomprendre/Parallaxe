#!/usr/bin/env python3
"""
Synchronise le site avec Google Drive.

Prestations
  Chaque sous-dossier du dossier Drive des prestations (DRIVE_FOLDER_ID) devient
  une prestation :
  - le nom du dossier est son titre, précédé de l'année et du mois
    (« 202507 Château Perché ») ;
  - le fichier texte (.txt, .md ou Google Doc) est sa description ;
  - les photos et les vidéos forment le carrousel, triées par nom de fichier :
    la première photo sert de couverture. Les vidéos sont converties en MP4
    (H.264, sans le son) avec ffmpeg.
  Les photos sont redimensionnées et publiées dans assets/prestations/, la liste
  est écrite dans assets/js/projects.js. Un dossier sans photo ni vidéo est ignoré.

Parc matériel
  Le Google Sheet de l'inventaire (MATERIEL_SHEET_ID) est chiffré avec
  MATERIEL_PASSWORD (AES-256-GCM, clé dérivée par PBKDF2-SHA256) et publié dans
  assets/data/materiel.enc.json. La page materiel.html le déchiffre dans le
  navigateur.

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
HERO_COUNT = 8     # photos du fond de l'accueil : la couverture des 8 dernières prestations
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
        self.sa = json.loads(service_account_json)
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
        with urllib.request.urlopen(urllib.request.Request(aud, data=body), timeout=60) as r:
            res = json.load(r)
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
                raise RuntimeError("Google Drive a répondu %s pour %s : %s" % (e.code, url.split("?")[0], e.read()[:400].decode("utf-8", "replace")))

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


FACT = re.compile(r"^\s*([^:\n]{1,32}?)\s*:\s*(?!//)(\S.*)$")


def parse_text(raw):
    """Le texte de la prestation. Un premier bloc de lignes « Clé : valeur »,
    suivi d'une ligne vide, devient la fiche (Lieu, Date, Équipe...) ;
    le reste est la description."""
    t = raw.decode("utf-8-sig", errors="replace").replace("\r\n", "\n").replace("\r", "\n").strip()
    facts = {}
    blocks = re.split(r"\n[ \t]*\n", t, maxsplit=1)
    if len(blocks) == 2:
        lines = [l for l in blocks[0].split("\n") if l.strip()]
        if lines and all(FACT.match(l) for l in lines):
            for l in lines:
                k, v = FACT.match(l).groups()
                facts[k.strip()] = v.strip()
            t = blocks[1]
    paras = [re.sub(r"[ \t]*\n[ \t]*", "\n", p).strip() for p in re.split(r"\n[ \t]*\n", t)]
    return facts, "\n\n".join(p for p in paras if p)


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

# « 202507 Château Perché » : année et mois, puis le nom de la prestation
DATED = re.compile(r"^\s*((?:19|20)\d{2})[-_. ]?(0[1-9]|1[0-2])(?!\d)[\s\-_.,–—:]*(.*)$")


def outputs(meta):
    exts = (".mp4", ".jpg", "-t.jpg") if meta.get("type") == "video" else (".jpg", "-t.jpg")
    return [meta["base"] + e for e in exts]


def sync_prestations(src, root_id, state):
    old = state.get("prestations", {})
    media_root = os.path.join(SITE, OUT_MEDIA)
    os.makedirs(media_root, exist_ok=True)

    folders = sorted((f for f in src.children(root_id) if f["folder"]), key=lambda f: (natural(f["name"]), f["id"]))
    if not folders and old:
        raise RuntimeError("Le dossier Drive ne contient plus aucun sous-dossier. Rien n'est supprimé : "
                           "vérifiez qu'il est toujours partagé avec le compte de service.")

    new, projects, used = {}, [], set()
    for fo in folders:
        name = unicodedata.normalize("NFC", fo["name"]).strip()
        m = DATED.match(name)
        title = (m.group(3).strip() or name) if m else name
        month = "%s-%s" % (m.group(1), m.group(2)) if m else None

        files = walk(src, fo["id"])
        items = sorted((f for f in files if is_image(f) or is_video(f)), key=lambda f: (natural(f["name"]), f["id"]))
        texts = sorted((f for f in files if is_text(f)), key=lambda f: natural(f["name"]))
        if not items:
            log("· %s : ni photo ni vidéo, ignoré" % name)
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
                media.append({"type": "video", "src": path + ".mp4", "poster": path + ".jpg",
                              "thumb": path + "-t.jpg", "w": meta["w"], "h": meta["h"]})
            else:
                media.append({"type": "image", "src": path + ".jpg", "thumb": path + "-t.jpg", "w": meta["w"], "h": meta["h"]})
        if not media:
            continue

        # fichiers supprimés ou remplacés dans Drive
        keep = {o for meta in done.values() for o in outputs(meta)}
        for fname in os.listdir(dest):
            if fname not in keep:
                os.remove(os.path.join(dest, fname))

        text = prev.get("text") or {}
        if texts and text.get("version") != texts[0]["version"]:
            facts, intent = parse_text(src.read(texts[0]))
            text = {"version": texts[0]["version"], "facts": facts, "intent": intent}
        elif not texts:
            text = {}
        facts = dict(text.get("facts", {}))

        dates = sorted(d for d in (x.get("taken") for x in done.values()) if d)
        year = int(month[:4]) if month else None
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

    # prestations supprimées de Drive
    for fname in os.listdir(media_root):
        if fname not in used and os.path.isdir(os.path.join(media_root, fname)):
            shutil.rmtree(os.path.join(media_root, fname))
            log("· %s : supprimée" % fname)

    projects.sort(key=lambda p: p["_sort"], reverse=True)
    for p in projects:
        del p["_sort"]
    hero = []
    for p in projects[:HERO_COUNT]:
        m = next((x for x in p["media"] if x["type"] == "image"), p["media"][0])
        hero.append({"slug": p["slug"], "src": m.get("poster") or m["src"]})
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


def sync_materiel(raw_csv, password, state):
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM

    inv = read_inventory(raw_csv)
    plain = json.dumps(inv, ensure_ascii=False, separators=(",", ":")).encode()
    # empreinte liée au mot de passe : on ne rechiffre que si l'inventaire ou le mot de passe change
    digest = hmac.new(password.encode(), plain, hashlib.sha256).hexdigest()
    out = os.path.join(SITE, OUT_ENC)
    if state.get("materiel") == digest and os.path.exists(out):
        log("Parc matériel : inchangé (%d lignes)." % len(inv["rows"]))
        return
    inv["updated"] = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    salt, iv = os.urandom(16), os.urandom(12)
    key = hashlib.pbkdf2_hmac("sha256", password.encode(), salt, PBKDF2_ITER, 32)
    data = AESGCM(key).encrypt(iv, json.dumps(inv, ensure_ascii=False).encode(), None)
    b = lambda x: base64.b64encode(x).decode()
    write_if_changed(out, json.dumps({"v": 1, "kdf": "PBKDF2-SHA256", "iter": PBKDF2_ITER,
                                      "salt": b(salt), "iv": b(iv), "data": b(data)}) + "\n")
    state["materiel"] = digest
    log("Parc matériel : chiffré et publié (%d lignes)." % len(inv["rows"]))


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

    drive = Drive(env("GOOGLE_SERVICE_ACCOUNT")) if env("GOOGLE_SERVICE_ACCOUNT") else None

    if args.local:
        sync_prestations(Local(args.local), ".", state)
    elif drive and env("DRIVE_FOLDER_ID"):
        sync_prestations(drive, env("DRIVE_FOLDER_ID").strip(), state)
    else:
        log("Prestations : Drive non configuré (GOOGLE_SERVICE_ACCOUNT, DRIVE_FOLDER_ID), rien à faire.")

    password = env("MATERIEL_PASSWORD")
    raw = None
    if args.materiel_csv:
        with open(args.materiel_csv, "rb") as fh:
            raw = fh.read()
    elif drive and env("MATERIEL_SHEET_ID"):
        raw = drive.sheet_csv(env("MATERIEL_SHEET_ID").strip())
    if raw is None:
        log("Parc matériel : Google Sheet non configuré (MATERIEL_SHEET_ID), rien à faire.")
    elif not password:
        log("Parc matériel : MATERIEL_PASSWORD manquant, l'inventaire n'est pas publié.")
    else:
        sync_materiel(raw, password, state)

    write_if_changed(state_path, json.dumps(state, ensure_ascii=False, indent=1, sort_keys=True) + "\n")


if __name__ == "__main__":
    try:
        main()
    except RuntimeError as e:
        log("Erreur : %s" % e)
        sys.exit(1)
