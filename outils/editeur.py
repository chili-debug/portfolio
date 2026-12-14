#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Éditeur du portfolio — fonctionne uniquement sur ton ordinateur.

    Double-clic sur « Modifier le site.bat » à la racine du dossier,
    ou :  python outils/editeur.py

Une page s'ouvre dans ton navigateur. Tu y ajoutes et modifies tes projets,
tu déposes images, PDF, fichiers Illustrator ou vidéos : ils sont convertis
pour le web automatiquement (WebP, MP4), les originaux sont gardés dans un
sous-dossier « originaux » qui ne part jamais sur GitHub.

Rien n'est publié par l'éditeur : quand tu es satisfaite, ouvre GitHub
Desktop, « Commit to main », puis « Push origin ».

Prérequis (déjà installés sur ton ordinateur) :
    python -m pip install pillow pymupdf imageio-ffmpeg
"""

import functools
import hashlib
import http.server
import io
import json
import pathlib
import re
import shutil
import socketserver
import subprocess
import sys
import tempfile
import unicodedata
import urllib.parse
import webbrowser

try:
    from PIL import Image, ImageOps
except ImportError:
    sys.exit("Il manque Pillow. Lance :  python -m pip install pillow pymupdf imageio-ffmpeg")

try:
    import pymupdf
except ImportError:
    pymupdf = None

try:
    import imageio_ffmpeg
    FFMPEG = imageio_ffmpeg.get_ffmpeg_exe()
except Exception:
    FFMPEG = None


RACINE = pathlib.Path(__file__).resolve().parent.parent
SAUVEGARDES = RACINE / "outils" / "editeur" / "sauvegardes"   # jamais publié
STYLE_CSS = RACINE / "assets" / "css" / "style.css"
PAGES_HTML = ["index.html", "projets.html", "projet.html", "info.html",
              "extras.html", "extra.html", "contact.html"]

# Les quatre fichiers de contenu que l'éditeur sait écrire.
#   clé : (fichier, nom de la constante JavaScript, titre de l'en-tête)
FICHIERS = {
    "projets": (RACINE / "data" / "projects.js", "PROJECTS", "projects.js — projets d'architecture"),
    "extras":  (RACINE / "data" / "extras.js",   "EXTRAS",   "extras.js — projets personnels"),
    "info":    (RACINE / "data" / "info.js",     "INFO",     "info.js — page Info"),
    "site":    (RACINE / "data" / "site.js",     "SITE",     "site.js — nom, menu, accueil, contact"),
}

# Dossiers d'images selon ce qu'on modifie.
DOSSIERS = {"projets": RACINE / "images" / "projets",
            "extras":  RACINE / "images" / "extras",
            "info":    RACINE / "images"}

# Polices proposées dans les paramètres : (adresse Google Fonts, famille de secours).
# Toutes vérifiées : elles se chargent avec les graisses dont le site a besoin.
SANS = "ui-sans-serif, system-ui, -apple-system, \"Segoe UI\", Roboto, Helvetica, Arial, sans-serif"
SERIF = "Georgia, \"Times New Roman\", serif"
MONO = "ui-monospace, \"SF Mono\", Menlo, Consolas, monospace"
POLICES = {
    "Geist":              ("Geist:ital,wght@0,300..600;1,300..600", SANS),
    "Inter":              ("Inter:ital,wght@0,300..600;1,300..600", SANS),
    "IBM Plex Sans":      ("IBM+Plex+Sans:ital,wght@0,300;0,400;0,500;0,600;1,300;1,400;1,500;1,600", SANS),
    "DM Sans":            ("DM+Sans:ital,wght@0,300..600;1,300..600", SANS),
    "Work Sans":          ("Work+Sans:ital,wght@0,300..600;1,300..600", SANS),
    "Hanken Grotesk":     ("Hanken+Grotesk:ital,wght@0,300..600;1,300..600", SANS),
    "Instrument Sans":    ("Instrument+Sans:ital,wght@0,400..600;1,400..600", SANS),
    "Public Sans":        ("Public+Sans:ital,wght@0,300..600;1,300..600", SANS),
    "Libre Franklin":     ("Libre+Franklin:ital,wght@0,300..600;1,300..600", SANS),
    "Archivo":            ("Archivo:ital,wght@0,300..600;1,300..600", SANS),
    "Manrope":            ("Manrope:wght@300..600", SANS),
    "Space Grotesk":      ("Space+Grotesk:wght@300..600", SANS),
    "Source Serif 4":     ("Source+Serif+4:ital,wght@0,300..600;1,300..600", SERIF),
    "Newsreader":         ("Newsreader:ital,wght@0,300..600;1,300..600", SERIF),
    "EB Garamond":        ("EB+Garamond:ital,wght@0,400..600;1,400..600", SERIF),
    "Cormorant Garamond": ("Cormorant+Garamond:ital,wght@0,300;0,400;0,500;0,600;1,300;1,400;1,500;1,600", SERIF),
    "IBM Plex Mono":      ("IBM+Plex+Mono:ital,wght@0,300;0,400;0,500;0,600;1,300;1,400;1,500;1,600", MONO),
    "JetBrains Mono":     ("JetBrains+Mono:ital,wght@0,300..600;1,300..600", MONO),
}

# Réglages de style modifiables, tous dans le premier bloc :root de style.css.
VARIABLES = ["fond", "texte", "accent", "t-menu", "t-titre", "t-index",
             "t-corps", "t-prose", "t-legende", "contenu-max"]

COTE_PHOTO = 2000        # côté le plus long d'une photo
COTE_DESSIN = 2400       # un plan a besoin d'un peu plus de pixels pour se lire
COTE_VIDEO = 1600
PDF_MAX_MO = 50          # au-delà, le PDF à télécharger est allégé

EXT_IMAGE = {".jpg", ".jpeg", ".png", ".webp", ".tif", ".tiff", ".bmp"}
EXT_VIDEO = {".mp4", ".mov", ".m4v", ".webm"}
EXT_VECTEUR = {".pdf", ".ai"}

def entete(titre):
    return ("/* ==========================================================================\n"
            f"   {titre}\n\n"
            "   Ce fichier est écrit par l'éditeur (double-clic sur « Modifier le\n"
            "   site.bat »). Tu peux encore le modifier à la main, mais ferme l'éditeur\n"
            "   avant : il refusera d'enregistrer par-dessus une modification extérieure.\n"
            "   ========================================================================== */\n\n")


# ----------------------------------------------------------------- outils

def slugifier(texte):
    t = unicodedata.normalize("NFKD", str(texte)).encode("ascii", "ignore").decode()
    t = re.sub(r"[^a-z0-9]+", "-", t.lower()).strip("-")
    return t or "fichier"


SLUG_OK = re.compile(r"^[a-z0-9][a-z0-9-]*$")


def empreinte(chemin):
    return hashlib.sha1(chemin.read_bytes()).hexdigest() if chemin.exists() else ""


def nom_libre(dossier, base, ext):
    """Un nom qui n'écrase rien : base.ext, base-2.ext, base-3.ext…"""
    p = dossier / f"{base}{ext}"
    n = 2
    while p.exists():
        p = dossier / f"{base}-{n}{ext}"
        n += 1
    return p


def relatif(p):
    return p.relative_to(RACINE).as_posix()


def taille_lisible(octets):
    mo = octets / 1048576
    return f"{mo:.0f} Mo" if mo >= 1 else f"{octets / 1024:.0f} Ko"


# ------------------------------------------------------------- conversions

def vers_webp(img, dest, cote, qualite=82, essayer_sans_perte=False):
    """Redimensionne au côté le plus long et enregistre en WebP."""
    if img.mode in ("RGBA", "LA", "P"):
        img = img.convert("RGBA")
        fond = Image.new("RGB", img.size, (255, 255, 255))   # le site est blanc
        fond.paste(img, mask=img.split()[-1])
        img = fond
    else:
        img = img.convert("RGB")

    m = max(img.size)
    if m > cote:
        f = cote / m
        img = img.resize((round(img.width * f), round(img.height * f)), Image.LANCZOS)

    avec = io.BytesIO()
    img.save(avec, format="WEBP", quality=qualite, method=5)
    meilleur = avec.getvalue()
    if essayer_sans_perte:
        sans = io.BytesIO()
        img.save(sans, format="WEBP", lossless=True, method=5)
        if len(sans.getvalue()) < len(meilleur):
            meilleur = sans.getvalue()
    dest.write_bytes(meilleur)
    return {"src": relatif(dest), "w": img.width, "h": img.height}


def convertir_photo(orig, dossier, base):
    img = Image.open(orig)
    img = ImageOps.exif_transpose(img)        # photos de téléphone : bon sens
    return [vers_webp(img, nom_libre(dossier, base, ".webp"), COTE_PHOTO)]


def emprise_dessin(page):
    """Rectangle réellement dessiné sur la page, avec une marge.

    On mesure les pixels et non les tracés : un fichier Illustrator déborde
    souvent loin de son plan de travail. Le recadrage reste volontairement
    large — sur un site blanc, un peu de marge blanche ne se voit pas, alors
    qu'un dessin coupé, si."""
    z = 1200 / max(page.rect.width, page.rect.height)
    pix = page.get_pixmap(matrix=pymupdf.Matrix(z, z), alpha=False)
    gris = Image.open(io.BytesIO(pix.tobytes("png"))).convert("L")
    bb = gris.point(lambda v: 255 if v < 246 else 0).getbbox()
    if not bb:
        return page.rect
    r = pymupdf.Rect(bb[0] / z, bb[1] / z, bb[2] / z, bb[3] / z)
    m = max(r.width, r.height) * 0.03
    return pymupdf.Rect(r.x0 - m, r.y0 - m, r.x1 + m, r.y1 + m) & page.rect


def convertir_dessin(orig, dossier, base):
    """PDF ou Illustrator → une image WebP par page, recadrée."""
    if pymupdf is None:
        raise RuntimeError("PyMuPDF manque :  python -m pip install pymupdf")
    doc = pymupdf.open(orig, filetype="pdf")
    sorties = []
    for i in range(doc.page_count):
        page = doc.load_page(i)
        zone = emprise_dessin(page)
        z = COTE_DESSIN / max(zone.width, zone.height)
        pix = page.get_pixmap(matrix=pymupdf.Matrix(z, z), clip=zone, alpha=False)
        img = Image.open(io.BytesIO(pix.tobytes("png")))
        nom = base if doc.page_count == 1 else f"{base}-p{i + 1}"
        sorties.append(vers_webp(img, nom_libre(dossier, nom, ".webp"),
                                 COTE_DESSIN, qualite=88, essayer_sans_perte=True))
    doc.close()
    return sorties


def convertir_video(orig, dossier, base):
    """Vidéo ou GIF animé → boucle MP4 silencieuse, légère."""
    dest = nom_libre(dossier, base, ".mp4")
    if FFMPEG:
        r = subprocess.run([FFMPEG, "-y", "-i", str(orig),
                            "-vf", f"scale='min({COTE_VIDEO},iw)':-2:flags=lanczos",
                            "-c:v", "libx264", "-crf", "26", "-preset", "slow",
                            "-pix_fmt", "yuv420p", "-an", "-movflags", "+faststart", str(dest)],
                           capture_output=True, text=True)
        if r.returncode != 0:
            raise RuntimeError("conversion vidéo impossible : " + r.stderr[-300:])
        sonde = subprocess.run([FFMPEG, "-i", str(dest)], capture_output=True, text=True).stderr
        m = re.search(r", (\d{2,5})x(\d{2,5})", sonde)
        w, h = (int(m.group(1)), int(m.group(2))) if m else (None, None)
        return [{"src": relatif(dest), "w": w, "h": h, "video": True}]

    # Sans ffmpeg, un GIF devient un WebP animé : plus lourd, mais il marche.
    if orig.suffix.lower() == ".gif":
        img = Image.open(orig)
        dest = nom_libre(dossier, base, ".webp")
        img.save(dest, format="WEBP", save_all=True, quality=80, method=4)
        return [{"src": relatif(dest), "w": img.width, "h": img.height}]
    raise RuntimeError("conversion vidéo indisponible :  python -m pip install imageio-ffmpeg")


def preparer_pdf(orig, dossier, base):
    """PDF à télécharger : gardé tel quel, sauf s'il est trop lourd pour
    GitHub (limite stricte de 100 Mo par fichier). Il est alors aplati en
    images à 200 dpi, ce qui ne se remarque pas à l'écran."""
    dest = nom_libre(dossier, base, ".pdf")
    if orig.stat().st_size <= PDF_MAX_MO * 1048576 or pymupdf is None:
        shutil.copyfile(orig, dest)
    else:
        src = pymupdf.open(orig)
        out = pymupdf.open()
        for i in range(src.page_count):
            pg = src.load_page(i)
            jpg = pg.get_pixmap(dpi=200, alpha=False).tobytes("jpeg", jpg_quality=82)
            np = out.new_page(width=pg.rect.width, height=pg.rect.height)
            np.insert_image(np.rect, stream=jpg)
        out.save(dest, garbage=4, deflate=True)
        out.close()
        src.close()
    return {"href": relatif(dest), "taille": taille_lisible(dest.stat().st_size)}


def traiter_depot(dossier, nom, contenu, role):
    """Range l'original dans « originaux/ » puis produit la version web."""
    originaux = dossier / "originaux"
    originaux.mkdir(parents=True, exist_ok=True)

    ext = pathlib.Path(nom).suffix.lower()
    base = slugifier(pathlib.Path(nom).stem)
    orig = nom_libre(originaux, base, ext)
    orig.write_bytes(contenu)

    if role == "telechargement":
        if ext != ".pdf":
            raise RuntimeError("seul un PDF peut être proposé en téléchargement")
        return {"telechargement": preparer_pdf(orig, dossier, base)}

    if ext == ".gif":
        anime = getattr(Image.open(orig), "n_frames", 1) > 1
        medias = convertir_video(orig, dossier, base) if anime else convertir_photo(orig, dossier, base)
    elif ext in EXT_VIDEO:
        medias = convertir_video(orig, dossier, base)
    elif ext in EXT_VECTEUR:
        medias = convertir_dessin(orig, dossier, base)
    elif ext in EXT_IMAGE:
        medias = convertir_photo(orig, dossier, base)
    else:
        raise RuntimeError(f"format non pris en charge : {ext or nom}")
    return {"medias": medias}


# ------------------------------------------------------------- données

def sauvegarder(chemin):
    """Copie un fichier avant de l'écrire (les 30 dernières versions)."""
    import datetime
    if not chemin.exists():
        return
    SAUVEGARDES.mkdir(parents=True, exist_ok=True)
    stamp = datetime.datetime.now().strftime("%Y-%m-%d_%H-%M-%S")
    shutil.copyfile(chemin, SAUVEGARDES / f"{chemin.stem}_{stamp}{chemin.suffix}")
    for vieux in sorted(SAUVEGARDES.glob(f"{chemin.stem}_*{chemin.suffix}"))[:-30]:
        vieux.unlink()


def ecrire(chemin, texte):
    """Écrit en gardant les fins de ligne du fichier (Windows ou Unix) :
    GitHub Desktop ne montre ainsi que les lignes réellement changées."""
    crlf = chemin.exists() and b"\r\n" in chemin.read_bytes()[:4000]
    chemin.write_text(texte, encoding="utf-8", newline="\r\n" if crlf else "\n")


def js_donnees(cle, valeur):
    chemin, const, titre = FICHIERS[cle]
    return entete(titre) + f"const {const} = " + json.dumps(valeur, ensure_ascii=False, indent=2) + ";\n"


def fichiers_cites(element):
    cites = set()
    if element.get("cover"):
        cites.add(element["cover"])
    for im in element.get("images") or []:
        if im.get("src"):
            cites.add(im["src"])
    v = element.get("video") or {}
    if v.get("affiche"):
        cites.add(v["affiche"])
    t = element.get("telechargement") or {}
    if t.get("href"):
        cites.add(t["href"])
    return cites


def ranger_retires(cle, elements):
    """Les .webp / .mp4 qu'aucun projet ne cite plus sont déplacés dans
    « originaux/retires/ » : ils ne partent plus sur GitHub, mais restent
    récupérables sur ton ordinateur. Rien n'est jamais effacé."""
    deplaces = []
    for e in elements:
        dossier = DOSSIERS[cle] / e["slug"]
        if not dossier.is_dir():
            continue
        cites = fichiers_cites(e)
        for f in dossier.iterdir():
            if f.is_file() and f.suffix.lower() in (".webp", ".mp4") and relatif(f) not in cites:
                corbeille = dossier / "originaux" / "retires"
                corbeille.mkdir(parents=True, exist_ok=True)
                f.replace(nom_libre(corbeille, f.stem, f.suffix))
                deplaces.append(relatif(f))
    return deplaces


def valider(cle, valeur):
    if cle not in ("projets", "extras"):
        return None
    mot = "projet" if cle == "projets" else "extra"
    vus = set()
    for p in valeur:
        s = p.get("slug", "")
        if not SLUG_OK.match(s):
            return f"adresse invalide pour « {p.get('titre', '?')} » : {s!r}"
        if s in vus:
            return f"deux {mot}s ont la même adresse : {s}"
        vus.add(s)
        if not str(p.get("titre", "")).strip():
            return f"un {mot} n'a pas de titre ({s})"
    return None


# ------------------------------------------------------------- style

def bloc_root(css):
    """Position du premier bloc :root (celui des réglages)."""
    a = css.index(":root {")
    return a, css.index("\n}", a)


def lire_theme():
    css = STYLE_CSS.read_text(encoding="utf-8")
    a, b = bloc_root(css)
    root = css[a:b]
    theme = {}
    for v in VARIABLES:
        m = re.search(rf"--{v}:\s*([^;]+);", root)
        theme[v] = m.group(1).strip() if m else ""
    m = re.search(r'--police:\s*"([^"]+)"', root)
    theme["police"] = m.group(1) if m else "Geist"
    return theme


def hex_rgb(h):
    h = h.lstrip("#")
    if len(h) == 3:
        h = "".join(c * 2 for c in h)
    return tuple(int(h[i:i + 2], 16) for i in (0, 2, 4))


COULEUR_OK = re.compile(r"^#[0-9a-fA-F]{6}$")
MESURE_OK = re.compile(r"^\d{1,4}(\.\d+)?px$")


def verifier_theme(theme):
    for v in ("fond", "texte", "accent"):
        if not COULEUR_OK.match(theme.get(v, "")):
            raise ValueError(f"couleur invalide pour {v} : {theme.get(v)!r}")
    for v in VARIABLES[3:]:
        if not MESURE_OK.match(theme.get(v, "")):
            raise ValueError(f"mesure invalide pour {v} : {theme.get(v)!r}")
    if theme.get("police") not in POLICES:
        raise ValueError(f"police inconnue : {theme.get('police')!r}")


def appliquer_theme_css(css, theme):
    """Remplace les valeurs dans le bloc :root, sans toucher aux commentaires."""
    a, b = bloc_root(css)
    root = css[a:b]
    for v in VARIABLES:
        root = re.sub(rf"(--{v}:\s*)[^;]+;", lambda m: m.group(1) + theme[v] + ";", root, count=1)
    famille = POLICES[theme["police"]][1]
    root = re.sub(r"(--police:\s*)[^;]+;", lambda m: m.group(1) + f'"{theme["police"]}", ' + famille + ";",
                  root, count=1)
    r, g, bl = hex_rgb(theme["texte"])
    root = re.sub(r"(--tenu:\s*)[^;]+;", lambda m: m.group(1) + f"rgba({r}, {g}, {bl}, 0.45);", root, count=1)
    root = re.sub(r"(--filet-pale:\s*)[^;]+;", lambda m: m.group(1) + f"rgba({r}, {g}, {bl}, 0.12);", root, count=1)
    return css[:a] + root + css[b:]


def appliquer_theme_html(html, theme):
    """Lien Google Fonts et petite icône d'onglet (couleurs du site)."""
    spec = POLICES[theme["police"]][0]
    html = re.sub(r'<link rel="stylesheet" href="https://fonts\.googleapis\.com/css2\?[^"]*">',
                  f'<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family={spec}&display=swap">',
                  html, count=1)
    fond, accent = theme["fond"].lstrip("#"), theme["accent"].lstrip("#")
    icone = ("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E"
             f"%3Crect width='32' height='32' fill='%23{fond}'/%3E"
             f"%3Ccircle cx='16' cy='16' r='5' fill='%23{accent}'/%3E%3C/svg%3E")
    html = re.sub(r'<link rel="icon" href="[^"]*">', lambda _: f'<link rel="icon" href="{icone}">', html, count=1)
    return html


# ---------------------------------------------------------------- serveur

# Brouillon en mémoire : l'aperçu montre tes changements avant même que tu
# enregistres. Le site servi par l'éditeur lit ce brouillon à la place des
# fichiers ; les fichiers eux-mêmes ne changent qu'à l'enregistrement.
BROUILLON = {"donnees": {}, "theme": None}


def empreintes():
    e = {k: empreinte(v[0]) for k, v in FICHIERS.items()}
    e["style"] = empreinte(STYLE_CSS)
    return e


class Editeur(http.server.SimpleHTTPRequestHandler):

    extensions_map = {
        **http.server.SimpleHTTPRequestHandler.extensions_map,
        ".webp": "image/webp", ".js": "text/javascript", ".mp4": "video/mp4",
    }

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def parse_request(self):
        ok = super().parse_request()
        if ok:                              # jamais de « 304 » : toujours frais
            del self.headers["If-Modified-Since"]
            del self.headers["If-None-Match"]
        return ok

    def log_message(self, fmt, *args):
        pass

    # --- réponses
    def json(self, code, obj):
        corps = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(corps)))
        self.end_headers()
        self.wfile.write(corps)

    def texte(self, texte, type_):
        corps = texte.encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", type_ + "; charset=utf-8")
        self.send_header("Content-Length", str(len(corps)))
        self.end_headers()
        self.wfile.write(corps)

    def autorise(self):
        """Seule la page de l'éditeur, ouverte sur cet ordinateur, peut
        écrire. Un site web ouvert dans un autre onglet ne peut pas poser
        cet en-tête sans y être autorisé : il ne peut donc rien modifier."""
        if self.headers.get("X-Editeur") != "1":
            return False
        origine = self.headers.get("Origin")
        return origine is None or urllib.parse.urlparse(origine).hostname in ("127.0.0.1", "localhost")

    # --- lecture
    def do_GET(self):
        chemin = urllib.parse.urlparse(self.path).path

        if chemin == "/api/donnees":
            return self.json(200, {
                "fichiers": {k: v[0].read_text(encoding="utf-8") for k, v in FICHIERS.items()},
                "empreintes": empreintes(),
                "theme": lire_theme(),
                "polices": {nom: v[0] for nom, v in POLICES.items()},
                "video": bool(FFMPEG),
                "pdf": pymupdf is not None,
            })

        # Aperçu : le brouillon remplace les fichiers enregistrés.
        for cle, (fichier, _, _) in FICHIERS.items():
            if chemin == "/" + relatif(fichier) and cle in BROUILLON["donnees"]:
                return self.texte(js_donnees(cle, BROUILLON["donnees"][cle]), "text/javascript")
        theme = BROUILLON["theme"]
        if theme and chemin == "/" + relatif(STYLE_CSS):
            return self.texte(appliquer_theme_css(STYLE_CSS.read_text(encoding="utf-8"), theme), "text/css")
        if theme and chemin.lstrip("/") in PAGES_HTML:
            html = (RACINE / chemin.lstrip("/")).read_text(encoding="utf-8")
            return self.texte(appliquer_theme_html(html, theme), "text/html")
        return super().do_GET()

    # --- écriture
    def do_POST(self):
        if not self.autorise():
            return self.json(403, {"erreur": "refusé"})
        longueur = int(self.headers.get("Content-Length", 0))
        corps = self.rfile.read(longueur)
        url = urllib.parse.urlparse(self.path)

        try:
            if url.path == "/api/apercu":
                d = json.loads(corps)
                BROUILLON["donnees"] = {k: v for k, v in d.get("donnees", {}).items() if k in FICHIERS}
                if d.get("theme"):
                    verifier_theme(d["theme"])
                BROUILLON["theme"] = d.get("theme")
                return self.json(200, {"ok": True})

            if url.path == "/api/enregistrer":
                d = json.loads(corps)
                donnees = {k: v for k, v in d.get("donnees", {}).items() if k in FICHIERS}
                theme = d.get("theme")
                actuelles = empreintes()
                for cle in list(donnees) + (["style"] if theme else []):
                    if d.get("empreintes", {}).get(cle) != actuelles[cle]:
                        nom = "style.css" if cle == "style" else FICHIERS[cle][0].name
                        return self.json(409, {"erreur": f"{nom} a été modifié ailleurs depuis l'ouverture "
                                               "de l'éditeur. Recharge la page (tes changements non "
                                               "enregistrés seront perdus)."})
                for cle, valeur in donnees.items():
                    err = valider(cle, valeur)
                    if err:
                        return self.json(400, {"erreur": err})
                if theme:
                    verifier_theme(theme)

                for cle, valeur in donnees.items():
                    chemin = FICHIERS[cle][0]
                    sauvegarder(chemin)
                    ecrire(chemin, js_donnees(cle, valeur))
                if theme:
                    sauvegarder(STYLE_CSS)
                    ecrire(STYLE_CSS, appliquer_theme_css(STYLE_CSS.read_text(encoding="utf-8"), theme))
                    for page in PAGES_HTML:
                        f = RACINE / page
                        ecrire(f, appliquer_theme_html(f.read_text(encoding="utf-8"), theme))

                retires = []
                for cle in ("projets", "extras"):
                    if cle in donnees:
                        retires += ranger_retires(cle, donnees[cle])
                BROUILLON["donnees"], BROUILLON["theme"] = {}, None
                return self.json(200, {"empreintes": empreintes(), "retires": retires})

            if url.path == "/api/televerser":
                q = urllib.parse.parse_qs(url.query)
                collection = q.get("collection", ["projets"])[0]
                slug = q.get("slug", [""])[0]
                role = q.get("role", ["image"])[0]
                nom = urllib.parse.unquote(self.headers.get("X-Nom-Fichier", "fichier"))
                if collection == "info":
                    dossier = DOSSIERS["info"] / "info"
                elif collection in ("projets", "extras") and SLUG_OK.match(slug):
                    dossier = DOSSIERS[collection] / slug
                else:
                    return self.json(400, {"erreur": "donne d'abord un titre"})
                return self.json(200, traiter_depot(dossier, nom, corps, role))

        except Exception as e:
            return self.json(500, {"erreur": str(e)})
        return self.json(404, {"erreur": "inconnu"})


def main():
    handler = functools.partial(Editeur, directory=str(RACINE))
    socketserver.ThreadingTCPServer.allow_reuse_address = True
    socketserver.ThreadingTCPServer.daemon_threads = True
    for port in range(8790, 8800):
        try:
            # 127.0.0.1 seulement : l'éditeur n'est jamais joignable depuis
            # un autre appareil du réseau.
            serveur = socketserver.ThreadingTCPServer(("127.0.0.1", port), handler)
            break
        except OSError:
            continue
    else:
        sys.exit("Aucun port libre entre 8790 et 8799.")

    url = f"http://127.0.0.1:{port}/outils/editeur/"
    print(f"Éditeur ouvert : {url}")
    print("Laisse cette fenêtre ouverte pendant que tu travailles.")
    print("Pour arrêter : ferme-la, ou Ctrl+C.")
    if "--sans-navigateur" not in sys.argv:
        webbrowser.open(url)
    try:
        serveur.serve_forever()
    except KeyboardInterrupt:
        print("\nÉditeur fermé.")


if __name__ == "__main__":
    main()
