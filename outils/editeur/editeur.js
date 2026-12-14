/* Éditeur du portfolio — interface.
   Tout passe par le petit serveur outils/editeur.py, qui écrit les fichiers. */
(function () {
  "use strict";

  // ======================================================================
  // Réglages
  // ======================================================================

  var ORDRE = {
    projets: ["slug", "no", "titre", "annee", "court", "cadre", "lieu", "type", "sousTitre",
              "date", "superviseur", "collaborateurs", "concept", "description", "contribution",
              "cover", "coverW", "coverH", "images", "video", "telechargement"],
    extras:  ["slug", "brouillon", "titre", "annee", "ratio", "cover", "coverW", "coverH",
              "description", "images"]
  };

  var COLLECTIONS = {
    projets: {
      mot: "projet", bouton: "+ Nouveau projet", param: "p", page: "projet.html",
      vues: [["fiche", "Projet"], ["/projets.html", "Index"], ["/index.html", "Accueil"]]
    },
    extras: {
      mot: "extra", bouton: "+ Nouvel extra", param: "e", page: "extra.html",
      vues: [["fiche", "Extra"], ["/extras.html", "Mosaïque"]]
    }
  };

  var VUES = {
    info: [["/info.html", "Info"]],
    contact: [["/contact.html", "Contact"]],
    parametres: [["/index.html", "Accueil"], ["/projets.html", "Projets"], ["projet", "Un projet"],
                 ["/info.html", "Info"], ["/extras.html", "Extras"], ["/contact.html", "Contact"]]
  };

  // Colonnes de chaque type de section de la page Info.
  var GRILLES = {
    formation:    { nom: "Parcours (5 colonnes)", colonnes: ["Diplôme", "Établissement", "Programme ou poste", "Années", "Lieu"] },
    logiciels:    { nom: "Logiciels (4 colonnes)", colonnes: ["Logiciel", "Niveau", "Logiciel", "Niveau"] },
    distinctions: { nom: "Liste datée (2 colonnes)", colonnes: ["Intitulé", "Année"] }
  };

  // Liens de contact : le lien se fabrique à partir du texte quand c'est possible.
  var TYPES_LIEN = {
    courriel:  { label: "Courriel",  exemple: "nom@exemple.com",
                 lien: function (v) { return "mailto:" + v.trim(); } },
    telephone: { label: "Téléphone", exemple: "+1 418 000 0000",
                 lien: function (v) { return "tel:" + v.replace(/[^\d+]/g, ""); } },
    instagram: { label: "Instagram", exemple: "@ton.pseudo",
                 lien: function (v) {
                   return "https://www.instagram.com/" + v.trim()
                     .replace(/^https?:\/\/(www\.)?instagram\.com\//, "").replace(/^@/, "").replace(/\/+$/, "");
                 } },
    linkedin:  { label: "LinkedIn",  exemple: "Prénom Nom", adresse: "https://www.linkedin.com/in/…" },
    site:      { label: "Site web",  exemple: "monsite.com",
                 lien: function (v) { v = v.trim(); return /^https?:\/\//.test(v) ? v : "https://" + v; } },
    autre:     { label: "",          exemple: "Texte affiché", adresse: "https://…" }
  };

  var DEFAUTS = {
    fond: "#ffffff", texte: "#1c1c1c", accent: "#173eeb", police: "Geist",
    "t-menu": "24px", "t-titre": "20px", "t-index": "18px", "t-corps": "14px",
    "t-prose": "15px", "t-legende": "10px", "contenu-max": "1600px"
  };

  var etat = {
    d: {},                 // projets, extras, info, site — tels qu'ils seront écrits
    empreintes: {},
    theme: {},             // réglages de style
    themeEnregistre: "",
    polices: {},
    modifies: new Set(),   // fichiers à écrire : projets, extras, info, site, theme
    modesModifies: new Set(),
    mode: "projets",
    courant: { projets: -1, extras: -1 },
    vue: {}
  };

  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return [].slice.call((r || document).querySelectorAll(s)); };

  // ======================================================================
  // Utilitaires
  // ======================================================================

  function api(chemin, options) {
    options = options || {};
    options.headers = Object.assign({ "X-Editeur": "1" }, options.headers || {});
    return fetch(chemin, options).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (d) {
        if (!r.ok) throw new Error(d.erreur || ("erreur " + r.status));
        return d;
      });
    });
  }

  var minuterieToast;
  function toast(msg, erreur) {
    var t = $("#toast");
    t.textContent = msg;
    t.className = "toast visible" + (erreur ? " erreur" : "");
    clearTimeout(minuterieToast);
    minuterieToast = setTimeout(function () { t.className = "toast"; }, erreur ? 7000 : 3000);
  }

  function slugifier(t) {
    return String(t || "").normalize("NFKD").replace(/[̀-ͯ]/g, "")
      .toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  }

  function el(tag, attrs, texte) {
    var e = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) { e.setAttribute(k, attrs[k]); });
    if (texte != null) e.textContent = texte;
    return e;
  }

  function bouton(symbole, titre, action, classe) {
    var b = el("button", { type: "button", title: titre, "aria-label": titre, "class": "icone " + (classe || "") }, symbole);
    b.addEventListener("click", action);
    return b;
  }

  function deplacer(tableau, de, vers) {
    if (vers < 0 || vers >= tableau.length || de === vers) return false;
    tableau.splice(vers, 0, tableau.splice(de, 1)[0]);
    return true;
  }

  /** Copie propre : sans les clés internes (« _… »), dans l'ordre voulu. */
  function nettoyer(o, ordre) {
    var r = {};
    (ordre || []).forEach(function (k) { if (k in o) r[k] = o[k]; });
    Object.keys(o).forEach(function (k) { if (!(k in r) && k[0] !== "_") r[k] = o[k]; });
    return r;
  }

  // italique : *mot* dans l'éditeur, <em>mot</em> dans le fichier
  function versEtoiles(s) { return String(s).replace(/<em>(.*?)<\/em>/g, "*$1*"); }
  function versEm(s) { return String(s).replace(/\*([^*]+)\*/g, "<em>$1</em>"); }

  // ======================================================================
  // Chargement
  // ======================================================================

  function lire(texte, constante) {
    return new Function(texte + "\n;return " + constante + ";")();
  }

  function charger() {
    return fetch("/api/donnees").then(function (r) {
      if (!r.ok) throw new Error();
      return r.json();
    }).then(function (d) {
      etat.d.projets = lire(d.fichiers.projets, "PROJECTS");
      etat.d.extras = lire(d.fichiers.extras, "EXTRAS");
      etat.d.info = lire(d.fichiers.info, "INFO");
      etat.d.site = lire(d.fichiers.site, "SITE");
      etat.d.info.sections.forEach(function (s) {
        s.lignes = s.lignes.map(function (l) { return l.map(versEtoiles); });
      });
      etat.d.info.photo = etat.d.info.photo || { src: "", alt: "" };
      etat.d.site.contact.liens.forEach(function (l) { l._type = deviner(l); });
      etat.empreintes = d.empreintes;
      etat.theme = d.theme;
      etat.themeEnregistre = JSON.stringify(d.theme);
      etat.polices = d.polices;

      $("#app").hidden = false;
      var q = new URLSearchParams(location.search);
      var mode = q.get("mode") || "projets";
      var cible = q.get("p");
      if (cible && COLLECTIONS[mode]) {
        etat.courant[mode] = etat.d[mode].findIndex(function (x) { return x.slug === cible; });
      }
      changerMode(VUES[mode] || COLLECTIONS[mode] ? mode : "projets");
    });
  }

  // ======================================================================
  // Modes (onglets du haut)
  // ======================================================================

  function changerMode(mode) {
    etat.mode = mode;
    $("#app").dataset.mode = mode;
    $$(".modes button").forEach(function (b) { b.classList.toggle("actif", b.dataset.mode === mode); });
    $$(".panneau").forEach(function (p) { p.hidden = true; });
    $("#vide").hidden = true;

    if (COLLECTIONS[mode]) {
      $("#nouveau").textContent = COLLECTIONS[mode].bouton;
      dessinerListe();
      if (mode === "projets") dessinerAccueil();
      ouvrir(etat.courant[mode]);
    } else {
      $("#panneau-" + mode).hidden = false;
      ({ info: dessinerInfo, contact: dessinerContact, parametres: dessinerParametres })[mode]();
      majUrl();
    }
    dessinerVues();
    $(".formulaire").scrollTop = 0;
    apercu();
  }

  function majUrl() {
    var q = "?mode=" + etat.mode;
    if (COLLECTIONS[etat.mode] && courant()) q += "&p=" + encodeURIComponent(courant().slug);
    history.replaceState(null, "", q);
  }

  // ======================================================================
  // Projets et extras : liste
  // ======================================================================

  function liste() { return etat.d[etat.mode]; }
  function courant() { return COLLECTIONS[etat.mode] ? liste()[etat.courant[etat.mode]] : null; }

  function dessinerListe() {
    var ol = $("#elements");
    ol.innerHTML = "";
    var items = liste().map(function (p, i) { return { p: p, i: i }; });
    if (etat.mode === "projets") {
      items.sort(function (a, b) { return String(b.p.no).localeCompare(String(a.p.no), "fr", { numeric: true }); });
    }
    items.forEach(function (x) {
      var li = el("li");
      var b = el("button", { type: "button" });
      if (x.i === etat.courant[etat.mode]) b.setAttribute("aria-current", "true");
      if (x.p.brouillon) b.classList.add("masque");
      b.innerHTML = (x.p.cover ? '<img loading="lazy" alt="">' : '<span class="sans-image"></span>') +
        '<span><span class="titre"></span><span class="info"></span></span>';
      var im = $("img", b);
      if (im) { im.src = "/" + x.p.cover; im.onerror = function () { im.replaceWith(el("span", { "class": "sans-image" })); }; }
      $(".titre", b).textContent = x.p.titre || "Sans titre";
      $(".info", b).textContent = [x.p.no, x.p.annee].filter(Boolean).join(" · ");
      b.addEventListener("click", function () { ouvrir(x.i); dessinerVues(); apercu(); });
      li.appendChild(b);
      ol.appendChild(li);
    });
  }

  function dessinerAccueil() {
    var ol = $("#accueil"), accueil = etat.d.site.accueil;
    ol.innerHTML = "";
    accueil.forEach(function (slug, i) {
      var p = etat.d.projets.find(function (q) { return q.slug === slug; });
      if (!p) return;
      var li = el("li");
      li.appendChild(el("span", {}, p.titre));
      li.appendChild(bouton("↑", "Plus à gauche", function () { if (deplacer(accueil, i, i - 1)) { dessinerAccueil(); changement("site", true); } }));
      li.appendChild(bouton("↓", "Plus à droite", function () { if (deplacer(accueil, i, i + 1)) { dessinerAccueil(); changement("site", true); } }));
      ol.appendChild(li);
    });
  }

  // ======================================================================
  // Projets et extras : formulaire
  // ======================================================================

  function ouvrir(i) {
    etat.courant[etat.mode] = i;
    var p = courant();
    $("#vide").hidden = !!p;
    $("#fiche").hidden = !p;
    dessinerListe();
    majUrl();
    if (!p) return;

    $$("[data-champ]").forEach(function (c) {
      var v = p[c.dataset.champ];
      c.value = v == null ? "" : v;
    });
    if (etat.mode === "extras" && !p.ratio) $('[data-champ="ratio"]').value = "3/2";
    $(".champ-titre").placeholder = etat.mode === "projets" ? "Titre du projet" : "Titre de l’extra";
    $("#sur-accueil").checked = etat.d.site.accueil.indexOf(p.slug) >= 0;
    $("#publie").checked = !p.brouillon;
    $("#youtube").value = p.video && p.video.youtube ? "https://youtu.be/" + p.video.youtube : "";
    $("#youtube-titre").value = p.video && p.video.titre || "";
    dessinerAdresse();
    dessinerCouverture();
    dessinerImages();
    dessinerTelechargement();
    $(".formulaire").scrollTop = 0;
  }

  function dessinerAdresse() {
    var p = courant(), c = COLLECTIONS[etat.mode];
    $("#adresse").textContent = "Adresse : " + c.page + "?" + c.param + "=" + p.slug +
      (p._nouveau ? " (suit le titre jusqu’au premier enregistrement)" : "");
  }

  function dessinerCouverture() {
    var p = courant(), h = $("#couverture");
    h.innerHTML = "";
    if (p.cover) h.appendChild(el("img", { alt: "", src: "/" + p.cover }));
  }

  function dessinerTelechargement() {
    var p = courant(), t = p.telechargement, hote = $("#telechargement");
    hote.innerHTML = "";
    if (!t || etat.mode !== "projets") return;
    var lab = el("label", {}, "Texte du bouton — " + t.href.split("/").pop() + " (" + (t.taille || "") + ")");
    var ligne = el("span", { "class": "ligne" });
    var champ = el("input");
    champ.value = t.label || "";
    champ.addEventListener("input", function () { t.label = champ.value; changement("projets"); });
    var retirer = el("button", { type: "button", "class": "btn" }, "Retirer");
    retirer.addEventListener("click", function () { delete p.telechargement; dessinerTelechargement(); changement("projets", true); });
    ligne.append(champ, retirer);
    lab.appendChild(ligne);
    hote.appendChild(lab);
  }

  function brancherFiche() {
    $$("[data-champ]").forEach(function (c) {
      var evenement = c.tagName === "SELECT" ? "change" : "input";
      c.addEventListener(evenement, function () {
        var p = courant();
        p[c.dataset.champ] = c.value;
        if (c.dataset.champ === "titre") {
          if (p._nouveau) renommer(p);
          dessinerListe();
        }
        changement(etat.mode, c.tagName === "SELECT");
      });
    });

    $("#sur-accueil").addEventListener("change", function (e) {
      var a = etat.d.site.accueil, s = courant().slug, k = a.indexOf(s);
      if (e.target.checked && k < 0) a.push(s);
      if (!e.target.checked && k >= 0) a.splice(k, 1);
      dessinerAccueil();
      changement("site", true);
    });

    $("#publie").addEventListener("change", function (e) {
      var p = courant();
      if (e.target.checked) delete p.brouillon; else p.brouillon = true;
      dessinerListe();
      dessinerVues();
      changement("extras", true);
    });

    function bougerExtra(sens) {
      var i = etat.courant.extras;
      if (!deplacer(etat.d.extras, i, i + sens)) return;
      etat.courant.extras = i + sens;
      dessinerListe();
      changement("extras", true);
    }
    $("#plus-tot").addEventListener("click", function () { bougerExtra(-1); });
    $("#plus-tard").addEventListener("click", function () { bougerExtra(1); });

    function majVideo() {
      var p = courant(), id = idYoutube($("#youtube").value), titre = $("#youtube-titre").value;
      if (!id) { delete p.video; }
      else {
        if (!p.video || p.video.youtube !== id) p.video = { youtube: id };   // l'ancienne affiche ne correspond plus
        if (titre) p.video.titre = titre; else delete p.video.titre;
      }
      changement("projets");
    }
    $("#youtube").addEventListener("input", majVideo);
    $("#youtube-titre").addEventListener("input", majVideo);

    $("#nouveau").addEventListener("click", nouveau);
    $("#supprimer").addEventListener("click", retirer);
  }

  function idYoutube(v) {
    v = String(v || "").trim();
    var m = v.match(/(?:youtu\.be\/|v=|embed\/|shorts\/)([\w-]{11})/);
    return m ? m[1] : (/^[\w-]{11}$/.test(v) ? v : "");
  }

  /** Tant qu'un élément n'a jamais été enregistré, son adresse suit le titre. */
  function renommer(p) {
    var ancien = p.slug, base = slugifier(p.titre) || etat.mode.replace(/s$/, ""), s = base, n = 2;
    while (liste().some(function (q) { return q !== p && q.slug === s; })) s = base + "-" + n++;
    p.slug = s;
    if (etat.mode === "projets") {
      var k = etat.d.site.accueil.indexOf(ancien);
      if (k >= 0) { etat.d.site.accueil[k] = s; changement("site"); }
    }
    dessinerAdresse();
    majUrl();
  }

  function nouveau() {
    var p;
    if (etat.mode === "projets") {
      var max = etat.d.projets.reduce(function (m, q) { return Math.max(m, parseInt(q.no, 10) || 0); }, 0);
      p = {
        slug: "", no: String(max + 1).padStart(3, "0"), titre: "",
        annee: String(new Date().getFullYear()), court: "", cadre: "", lieu: "", type: "", sousTitre: "",
        date: "", superviseur: "", collaborateurs: "", concept: "", description: "", contribution: "",
        cover: "", coverW: null, coverH: null, images: [], _nouveau: true
      };
      etat.d.projets.push(p);
      etat.courant.projets = etat.d.projets.length - 1;
    } else {
      p = { slug: "", titre: "", annee: String(new Date().getFullYear()), ratio: "3/2",
            cover: "", coverW: null, coverH: null, description: "", images: [], _nouveau: true };
      etat.d.extras.unshift(p);   // en tête de la mosaïque
      etat.courant.extras = 0;
    }
    renommer(p);
    ouvrir(etat.courant[etat.mode]);
    dessinerVues();
    $(".champ-titre").focus();
    changement(etat.mode);
  }

  function retirer() {
    var p = courant(), mot = COLLECTIONS[etat.mode].mot;
    if (!confirm("Retirer « " + (p.titre || "cet " + mot) + " » du site ?\n\n" +
                 "Ses images restent sur ton ordinateur, dans images/" + etat.mode + "/" + p.slug + "/.")) return;
    liste().splice(etat.courant[etat.mode], 1);
    if (etat.mode === "projets") {
      var a = etat.d.site.accueil, k = a.indexOf(p.slug);
      if (k >= 0) { a.splice(k, 1); dessinerAccueil(); changement("site"); }
    }
    ouvrir(-1);
    dessinerVues();
    changement(etat.mode, true);
  }

  // ---------------------------------------------------------- cartes d'images

  function dessinerImages() {
    var p = courant(), ol = $("#images");
    ol.innerHTML = "";
    (p.images || []).forEach(function (im, i) { ol.appendChild(carte(im, i)); });
  }

  function carte(im, i) {
    var p = courant(), cle = etat.mode;
    var li = $("#modele-image").content.firstElementChild.cloneNode(true);
    var media = $(".carte__media", li);
    media.appendChild(im.video
      ? el("video", { muted: "", loop: "", autoplay: "", playsinline: "", src: "/" + im.src })
      : el("img", { loading: "lazy", alt: "", src: "/" + im.src }));

    var leg = $(".carte__legende", li), tai = $(".carte__taille", li),
        pos = $(".carte__position", li), dec = $(".carte__decalage input", li);
    leg.value = im.legende || "";
    tai.value = im.taille || (im.demi ? "petite" : "grande");
    pos.value = im.position || "centre";
    dec.value = im.decalage || "";
    pos.disabled = tai.value === "pleine";

    leg.addEventListener("input", function () { im.legende = leg.value; changement(cle); });
    tai.addEventListener("change", function () {
      im.taille = tai.value; delete im.demi;
      pos.disabled = tai.value === "pleine";
      changement(cle, true);
    });
    pos.addEventListener("change", function () { im.position = pos.value; changement(cle, true); });
    dec.addEventListener("input", function () {
      var v = parseInt(dec.value, 10);
      if (v > 0) im.decalage = v; else delete im.decalage;
      changement(cle);
    });

    var couv = $(".carte__couv", li);
    if (im.video) { couv.disabled = true; couv.title = "Une vidéo ne peut pas servir de couverture"; }
    if (p.cover === im.src) couv.classList.add("actif");
    couv.addEventListener("click", function () {
      p.cover = im.src; p.coverW = im.w; p.coverH = im.h;
      dessinerCouverture(); dessinerImages(); dessinerListe(); changement(cle, true);
    });
    $(".carte__haut", li).addEventListener("click", function () { if (deplacer(p.images, i, i - 1)) { dessinerImages(); changement(cle, true); } });
    $(".carte__bas", li).addEventListener("click", function () { if (deplacer(p.images, i, i + 1)) { dessinerImages(); changement(cle, true); } });
    $(".carte__retirer", li).addEventListener("click", function () {
      p.images.splice(i, 1); dessinerImages(); changement(cle, true);
    });

    // glisser-déposer pour réordonner
    li.addEventListener("dragstart", function (e) {
      if (e.target.closest && e.target.closest("input, select")) { e.preventDefault(); return; }
      li.classList.add("glisse");
      e.dataTransfer.setData("text/x-image", String(i));
      e.dataTransfer.effectAllowed = "move";
    });
    li.addEventListener("dragend", function () { li.classList.remove("glisse"); });
    li.addEventListener("dragover", function (e) {
      if (e.dataTransfer.types.indexOf("text/x-image") < 0) return;
      e.preventDefault(); li.classList.add("cible");
    });
    li.addEventListener("dragleave", function () { li.classList.remove("cible"); });
    li.addEventListener("drop", function (e) {
      var de = e.dataTransfer.getData("text/x-image");
      if (de === "") return;
      e.preventDefault(); e.stopPropagation();
      li.classList.remove("cible");
      de = +de;
      if (deplacer(p.images, de, i > de ? i - 1 : i)) { dessinerImages(); changement(cle, true); }
    });
    return li;
  }

  // ======================================================================
  // Dépôts de fichiers
  // ======================================================================

  function brancherDepots() {
    $$(".depot").forEach(function (zone) {
      var entree = $("input[type=file]", zone);
      $(".lien", zone).addEventListener("click", function () { entree.click(); });
      entree.addEventListener("change", function () {
        envoyer(zone, [].slice.call(entree.files));
        entree.value = "";
      });
      zone.addEventListener("dragover", function (e) {
        if (e.dataTransfer.types.indexOf("Files") < 0) return;
        e.preventDefault(); zone.classList.add("survol");
      });
      zone.addEventListener("dragleave", function () { zone.classList.remove("survol"); });
      zone.addEventListener("drop", function (e) {
        if (!e.dataTransfer.files.length) return;
        e.preventDefault(); zone.classList.remove("survol");
        envoyer(zone, [].slice.call(e.dataTransfer.files));
      });
    });
    // un fichier lâché à côté d'une zone ne doit pas ouvrir une autre page
    window.addEventListener("dragover", function (e) { e.preventDefault(); });
    window.addEventListener("drop", function (e) { e.preventDefault(); });
  }

  function envoyer(zone, fichiers) {
    var role = zone.dataset.role;
    var collection = role === "portrait" ? "info" : etat.mode;
    var p = role === "portrait" ? null : courant();
    if (!fichiers.length || (role !== "portrait" && !p)) return;
    if (p && !p.titre.trim()) { toast("Donne d’abord un titre.", true); return; }
    if (role !== "images") fichiers = fichiers.slice(0, 1);

    var texte = $(".depot__texte", zone), avant = texte.textContent;
    zone.classList.add("occupe");
    var fait = 0;

    // un par un : la conversion d'un gros PDF prend quelques secondes
    fichiers.reduce(function (suite, f) {
      return suite.then(function () {
        texte.textContent = "Conversion de " + f.name + " (" + (++fait) + "/" + fichiers.length + ")…";
        return api("/api/televerser?collection=" + collection +
                   "&slug=" + encodeURIComponent(p ? p.slug : "") +
                   "&role=" + (role === "telechargement" ? "telechargement" : "image"), {
          method: "POST",
          headers: { "X-Nom-Fichier": encodeURIComponent(f.name), "Content-Type": "application/octet-stream" },
          body: f
        }).then(function (d) { recevoir(role, p, d); })
          .catch(function (err) { toast(f.name + " : " + err.message, true); });
      });
    }, Promise.resolve()).then(function () {
      texte.textContent = avant;
      zone.classList.remove("occupe");
      if (role === "portrait") { dessinerInfo(); changement("info", true); return; }
      delete p._nouveau;   // des fichiers existent : l'adresse est fixée
      dessinerAdresse(); dessinerCouverture(); dessinerImages(); dessinerTelechargement(); dessinerListe();
      changement(etat.mode, true);
    });
  }

  function recevoir(role, p, d) {
    var photo = d.medias && d.medias.find(function (x) { return !x.video; });
    if (role === "portrait") {
      if (photo) Object.assign(etat.d.info.photo, { src: photo.src, w: photo.w, h: photo.h });
    } else if (role === "telechargement") {
      p.telechargement = Object.assign({ label: "Télécharger le PDF" }, d.telechargement);
    } else if (role === "couverture") {
      if (photo) { p.cover = photo.src; p.coverW = photo.w; p.coverH = photo.h; }
    } else {
      p.images = p.images || [];
      d.medias.forEach(function (m) {
        // Un extra montre déjà sa couverture en grand : la première image
        // devient la couverture plutôt que d'apparaître deux fois.
        if (!p.cover && !m.video) {
          p.cover = m.src; p.coverW = m.w; p.coverH = m.h;
          if (etat.mode === "extras") return;
        }
        var im = { src: m.src, legende: "", w: m.w, h: m.h, taille: "grande", position: "centre" };
        if (m.video) im.video = true;
        p.images.push(im);
      });
    }
  }

  // ======================================================================
  // Page Info
  // ======================================================================

  function dessinerInfo() {
    var info = etat.d.info;
    var h = $("#portrait");
    h.innerHTML = "";
    if (info.photo && info.photo.src) h.appendChild(el("img", { alt: "", src: "/" + info.photo.src }));
    $("#portrait-alt").value = info.photo && info.photo.alt || "";
    $("#bio").value = (info.bio || []).join("\n");
    dessinerSections();
  }

  function dessinerSections() {
    var hote = $("#sections"), sections = etat.d.info.sections;
    hote.innerHTML = "";
    sections.forEach(function (s, si) {
      var g = GRILLES[s.grille] || GRILLES.formation, n = g.colonnes.length;
      var bloc = el("div", { "class": "section-info" });

      // en-tête : titre, type de grille, déplacer, retirer
      var tete = el("div", { "class": "section-info__tete" });
      var lt = el("label", {}, "Titre de la section");
      var titre = el("input");
      titre.value = s.titre;
      titre.addEventListener("input", function () { s.titre = titre.value; changement("info"); });
      lt.appendChild(titre);
      var lg = el("label", {}, "Colonnes");
      var sel = el("select");
      Object.keys(GRILLES).forEach(function (k) { sel.appendChild(el("option", { value: k }, GRILLES[k].nom)); });
      sel.value = s.grille;
      sel.addEventListener("change", function () {
        var m = GRILLES[sel.value].colonnes.length;
        var perdu = s.lignes.some(function (l) { return l.slice(m).some(function (c) { return String(c).trim(); }); });
        if (perdu && !confirm("Ce choix a moins de colonnes : le texte des dernières colonnes sera retiré. Continuer ?")) {
          sel.value = s.grille; return;
        }
        s.grille = sel.value;
        s.lignes = s.lignes.map(function (l) { l = l.slice(0, m); while (l.length < m) l.push(""); return l; });
        dessinerSections();
        changement("info", true);
      });
      lg.appendChild(sel);
      tete.append(lt, lg,
        bouton("↑", "Monter la section", function () { if (deplacer(sections, si, si - 1)) { dessinerSections(); changement("info", true); } }),
        bouton("↓", "Descendre la section", function () { if (deplacer(sections, si, si + 1)) { dessinerSections(); changement("info", true); } }),
        bouton("✕", "Retirer la section", function () {
          if (!confirm("Retirer la section « " + s.titre + " » ?")) return;
          sections.splice(si, 1); dessinerSections(); changement("info", true);
        }, "icone--retirer"));
      bloc.appendChild(tete);

      // lignes
      var gabarit = "repeat(" + n + ", minmax(0, 1fr)) 5.5rem";
      if (s.grille === "distinctions") gabarit = "minmax(0, 4fr) minmax(0, 1fr) 5.5rem";
      var entete = el("div", { "class": "rangee rangee--entete", style: "grid-template-columns:" + gabarit });
      g.colonnes.forEach(function (c) { entete.appendChild(el("span", {}, c)); });
      entete.appendChild(el("span"));
      bloc.appendChild(entete);

      s.lignes.forEach(function (ligne, li) {
        while (ligne.length < n) ligne.push("");
        var r = el("div", { "class": "rangee", style: "grid-template-columns:" + gabarit });
        for (var ci = 0; ci < n; ci++) {
          (function (ci) {
            var c = el("input");
            c.value = ligne[ci];
            c.addEventListener("input", function () { ligne[ci] = c.value; changement("info"); });
            r.appendChild(c);
          })(ci);
        }
        var act = el("span", { "class": "rangee__actions" });
        act.append(
          bouton("↑", "Monter la ligne", function () { if (deplacer(s.lignes, li, li - 1)) { dessinerSections(); changement("info", true); } }),
          bouton("↓", "Descendre la ligne", function () { if (deplacer(s.lignes, li, li + 1)) { dessinerSections(); changement("info", true); } }),
          bouton("✕", "Retirer la ligne", function () { s.lignes.splice(li, 1); dessinerSections(); changement("info", true); }, "icone--retirer"));
        r.appendChild(act);
        bloc.appendChild(r);
      });

      var ajout = el("button", { type: "button", "class": "btn btn--petit" }, "+ Ligne");
      ajout.addEventListener("click", function () {
        s.lignes.push(new Array(n).fill(""));
        dessinerSections();
        var champs = $$(".section-info", hote)[si].querySelectorAll(".rangee:not(.rangee--entete)");
        champs[champs.length - 1].querySelector("input").focus();
        changement("info", true);
      });
      bloc.appendChild(ajout);
      hote.appendChild(bloc);
    });
  }

  function brancherInfo() {
    $("#portrait-alt").addEventListener("input", function (e) { etat.d.info.photo.alt = e.target.value; changement("info"); });
    $("#bio").addEventListener("input", function (e) {
      etat.d.info.bio = e.target.value.split(/\n+/).map(function (s) { return s.trim(); }).filter(Boolean);
      changement("info");
    });
    $("#ajouter-section").addEventListener("click", function () {
      etat.d.info.sections.push({ titre: "Nouvelle section", grille: "distinctions", lignes: [["", ""]] });
      dessinerSections();
      changement("info", true);
    });
  }

  // ======================================================================
  // Contact
  // ======================================================================

  function deviner(l) {
    var h = l.href || "";
    if (/^mailto:/.test(h)) return "courriel";
    if (/^tel:/.test(h)) return "telephone";
    if (/instagram\.com/.test(h)) return "instagram";
    if (/linkedin\.com/.test(h)) return "linkedin";
    if (/^Site/i.test(l.label)) return "site";
    return "autre";
  }

  function dessinerContact() {
    var c = etat.d.site.contact;
    $("#contact-intro").value = c.intro || "";
    var hote = $("#liens");
    hote.innerHTML = "";
    c.liens.forEach(function (l, i) {
      var type = TYPES_LIEN[l._type] || TYPES_LIEN.autre;
      var r = el("div", { "class": "lien-contact" });

      var sel = el("select", { "aria-label": "Type de lien" });
      Object.keys(TYPES_LIEN).forEach(function (k) {
        sel.appendChild(el("option", { value: k }, TYPES_LIEN[k].label || "Autre"));
      });
      sel.value = l._type;
      sel.addEventListener("change", function () {
        var ancien = TYPES_LIEN[l._type];
        if (!l.label || l.label === ancien.label) l.label = TYPES_LIEN[sel.value].label;
        l._type = sel.value;
        if (TYPES_LIEN[l._type].lien) l.href = l.valeur ? TYPES_LIEN[l._type].lien(l.valeur) : "";
        dessinerContact();
        changement("site", true);
      });

      var nom = el("input", { placeholder: "Nom affiché à gauche", "aria-label": "Nom" });
      nom.value = l.label;
      nom.addEventListener("input", function () { l.label = nom.value; changement("site"); });

      var val = el("input", { placeholder: type.exemple, "aria-label": "Texte affiché" });
      val.value = l.valeur;

      var lien = el("input", { placeholder: type.adresse || "", "aria-label": "Adresse du lien" });
      lien.value = l.href;
      if (type.lien) { lien.readOnly = true; lien.title = "Calculé à partir du texte"; }

      val.addEventListener("input", function () {
        l.valeur = val.value;
        if (type.lien) { l.href = val.value.trim() ? type.lien(val.value) : ""; lien.value = l.href; }
        changement("site");
      });
      lien.addEventListener("input", function () { l.href = lien.value.trim(); changement("site"); });

      var act = el("span", { "class": "rangee__actions" });
      act.append(
        bouton("↑", "Monter", function () { if (deplacer(c.liens, i, i - 1)) { dessinerContact(); changement("site", true); } }),
        bouton("↓", "Descendre", function () { if (deplacer(c.liens, i, i + 1)) { dessinerContact(); changement("site", true); } }),
        bouton("✕", "Retirer", function () { c.liens.splice(i, 1); dessinerContact(); changement("site", true); }, "icone--retirer"));

      r.append(sel, nom, val, lien, act);
      hote.appendChild(r);
    });
  }

  function brancherContact() {
    $("#contact-intro").addEventListener("input", function (e) { etat.d.site.contact.intro = e.target.value; changement("site"); });
    $$("[data-ajout]").forEach(function (b) {
      b.addEventListener("click", function () {
        var t = b.dataset.ajout;
        etat.d.site.contact.liens.push({ label: TYPES_LIEN[t].label, valeur: "", href: "", _type: t });
        dessinerContact();
        var lignes = $$("#liens .lien-contact");
        lignes[lignes.length - 1].querySelectorAll("input")[1].focus();
        changement("site");
      });
    });
  }

  // ======================================================================
  // Paramètres
  // ======================================================================

  function dessinerParametres() {
    var site = etat.d.site, th = etat.theme;
    $("#site-nom").value = site.nom || "";

    var menu = $("#menu");
    menu.innerHTML = "";
    site.nav.forEach(function (item) {
      var lab = el("label", {}, item.href.replace(".html", ""));
      var c = el("input");
      c.value = item.label;
      c.addEventListener("input", function () { item.label = c.value; changement("site"); });
      lab.appendChild(c);
      menu.appendChild(lab);
    });

    ["fond", "texte", "accent"].forEach(function (k) {
      $('[data-couleur="' + k + '"]').value = th[k];
      $('[data-hex="' + k + '"]').value = th[k];
    });

    var sel = $("#police");
    if (!sel.options.length) {
      Object.keys(etat.polices).forEach(function (nom) { sel.appendChild(el("option", { value: nom }, nom)); });
    }
    sel.value = th.police;
    $$("[data-taille]").forEach(function (c) { c.value = parseFloat(th[c.dataset.taille]); });
    $("#curseur").checked = site.curseur !== false;
    majEchantillon();
    majContraste();
  }

  function majEchantillon() {
    var nom = etat.theme.police, id = "police-" + slugifier(nom);
    if (!document.getElementById(id)) {
      var l = el("link", { id: id, rel: "stylesheet",
        href: "https://fonts.googleapis.com/css2?family=" + etat.polices[nom] + "&display=swap" });
      document.head.appendChild(l);
    }
    var e = $("#echantillon");
    e.style.fontFamily = '"' + nom + '", sans-serif';
    e.style.color = etat.theme.texte;
    e.style.background = etat.theme.fond;
    $("em", e).style.color = etat.theme.accent;
  }

  function luminance(hex) {
    var c = [1, 3, 5].map(function (i) {
      var v = parseInt(hex.substr(i, 2), 16) / 255;
      return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  }
  function contraste(a, b) {
    var x = luminance(a), y = luminance(b);
    return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
  }

  function majContraste() {
    var th = etat.theme, t = contraste(th.texte, th.fond), a = contraste(th.accent, th.fond);
    var msg = "Contraste texte / fond : " + t.toFixed(1) + " · accent / fond : " + a.toFixed(1) + ".";
    if (t < 4.5) msg += " Le texte sera difficile à lire (viser au moins 4,5).";
    else if (a < 3) msg += " L’accent se distingue mal du fond (viser au moins 3).";
    $("#contraste").textContent = msg;
  }

  function changementTheme(immediat) {
    if (JSON.stringify(etat.theme) === etat.themeEnregistre) etat.modifies.delete("theme");
    else etat.modifies.add("theme");
    majEchantillon();
    majContraste();
    changement(null, immediat);
  }

  function brancherParametres() {
    $("#site-nom").addEventListener("input", function (e) { etat.d.site.nom = e.target.value; changement("site"); });

    $$("[data-couleur]").forEach(function (c) {
      var k = c.dataset.couleur, hex = $('[data-hex="' + k + '"]');
      c.addEventListener("input", function () { etat.theme[k] = c.value; hex.value = c.value; changementTheme(); });
      hex.addEventListener("input", function () {
        var v = hex.value.trim().toLowerCase();
        if (v[0] !== "#") v = "#" + v;
        if (!/^#[0-9a-f]{6}$/.test(v)) return;
        etat.theme[k] = v; c.value = v; changementTheme();
      });
    });

    $("#police").addEventListener("change", function (e) { etat.theme.police = e.target.value; changementTheme(true); });

    $$("[data-taille]").forEach(function (c) {
      c.addEventListener("input", function () {
        var v = parseFloat(c.value);
        if (!(v > 0)) return;
        etat.theme[c.dataset.taille] = v + "px";
        changementTheme();
      });
    });

    $("#curseur").addEventListener("change", function (e) {
      if (e.target.checked) delete etat.d.site.curseur; else etat.d.site.curseur = false;
      changement("site", true);
    });

    $("#reglages-origine").addEventListener("click", function () {
      etat.theme = Object.assign({}, DEFAUTS);
      if (etat.d.site.curseur === false) { delete etat.d.site.curseur; changement("site"); }
      dessinerParametres();
      changementTheme(true);
    });
  }

  // ======================================================================
  // Aperçu
  // ======================================================================

  function vues() { return COLLECTIONS[etat.mode] ? COLLECTIONS[etat.mode].vues : VUES[etat.mode]; }

  function dessinerVues() {
    var hote = $("#vues"), v = vues();
    if (!v.some(function (x) { return x[0] === etat.vue[etat.mode]; })) etat.vue[etat.mode] = v[0][0];
    hote.innerHTML = "";
    v.forEach(function (x) {
      var b = el("button", { type: "button" }, x[1]);
      if (x[0] === etat.vue[etat.mode]) b.classList.add("actif");
      b.addEventListener("click", function () { etat.vue[etat.mode] = x[0]; dessinerVues(); apercu(); });
      hote.appendChild(b);
    });
  }

  function adresseApercu() {
    var v = etat.vue[etat.mode], note = "";
    if (v === "fiche") {
      var p = courant(), c = COLLECTIONS[etat.mode];
      if (!p) v = c.vues[1][0];
      else if (p.brouillon) { v = "/extras.html"; note = "Extra masqué : il n’apparaît pas sur le site."; }
      else v = "/" + c.page + "?" + c.param + "=" + encodeURIComponent(p.slug);
    }
    if (v === "projet") {
      var dernier = etat.d.projets[etat.d.projets.length - 1];
      v = "/projet.html?p=" + encodeURIComponent(dernier ? dernier.slug : "");
    }
    $("#note-apercu").textContent = note;
    return v;
  }

  var minuterieApercu;
  function apercu() {
    var cadre = $("#cadre"), url = adresseApercu();
    var donnees = {};
    etat.modifies.forEach(function (k) { if (k !== "theme") donnees[k] = propre(k); });
    var envoi = etat.modifies.size || apercu.brouillon
      ? api("/api/apercu", { method: "POST", headers: { "Content-Type": "application/json" },
                             body: JSON.stringify({ donnees: donnees, theme: etat.modifies.has("theme") ? etat.theme : null }) })
      : Promise.resolve();
    apercu.brouillon = etat.modifies.size > 0;

    envoi.then(function () {
      var meme = false, defilement = 0;
      try {
        meme = cadre.contentWindow.location.pathname + cadre.contentWindow.location.search === url;
        defilement = cadre.contentWindow.scrollY;
      } catch (e) { /* pas encore chargé */ }
      cadre.onload = function () { if (meme) cadre.contentWindow.scrollTo(0, defilement); };
      if (meme) cadre.contentWindow.location.reload();
      else cadre.src = url;
    }).catch(function (err) { toast(err.message, true); });
  }

  // ======================================================================
  // Enregistrement
  // ======================================================================

  function propre(cle) {
    var d = etat.d[cle];
    if (cle === "projets" || cle === "extras") {
      return d.map(function (p) {
        var o = nettoyer(p, ORDRE[cle]);
        if (!o.images) o.images = [];
        return o;
      });
    }
    if (cle === "info") {
      return {
        photo: d.photo,
        bio: d.bio,
        sections: d.sections.map(function (s) {
          return { titre: s.titre, grille: s.grille, lignes: s.lignes.map(function (l) { return l.map(versEm); }) };
        })
      };
    }
    if (cle === "site") {
      var s = nettoyer(d, ["nom", "curseur", "nav", "accueil", "contact"]);
      s.contact = { intro: d.contact.intro,
                    liens: d.contact.liens.map(function (l) { return nettoyer(l, ["label", "valeur", "href"]); }) };
      return s;
    }
  }

  function changement(cle, immediat) {
    if (cle) etat.modifies.add(cle);
    etat.modesModifies.add(etat.mode);
    var sale = etat.modifies.size > 0;
    $("#enregistrer").disabled = !sale;
    $$(".modes button").forEach(function (b) {
      b.classList.toggle("modifie", sale && etat.modesModifies.has(b.dataset.mode));
    });
    var e = $("#etat");
    e.textContent = sale ? "Modifications non enregistrées" : "À jour";
    e.classList.toggle("attention", sale);
    clearTimeout(minuterieApercu);
    minuterieApercu = setTimeout(apercu, immediat ? 0 : 600);
  }

  function enregistrer() {
    if (!etat.modifies.size) return;
    var b = $("#enregistrer");
    b.disabled = true;
    var donnees = {};
    etat.modifies.forEach(function (k) { if (k !== "theme") donnees[k] = propre(k); });
    api("/api/enregistrer", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ donnees: donnees, theme: etat.modifies.has("theme") ? etat.theme : null,
                             empreintes: etat.empreintes })
    }).then(function (d) {
      etat.empreintes = d.empreintes;
      etat.themeEnregistre = JSON.stringify(etat.theme);
      etat.modifies.clear();
      etat.modesModifies.clear();
      ["projets", "extras"].forEach(function (k) { etat.d[k].forEach(function (p) { delete p._nouveau; }); });
      if (courant()) dessinerAdresse();
      changement(null, true);
      $("#etat").textContent = "Enregistré — à publier avec GitHub Desktop";
      toast(d.retires && d.retires.length
        ? "Enregistré. " + d.retires.length + " fichier(s) qui ne servaient plus rangé(s) dans « originaux/retires »."
        : "Enregistré.");
    }).catch(function (err) {
      b.disabled = false;
      toast(err.message, true);
    });
  }

  // ======================================================================
  // Démarrage
  // ======================================================================

  document.addEventListener("DOMContentLoaded", function () {
    brancherFiche();
    brancherDepots();
    brancherInfo();
    brancherContact();
    brancherParametres();
    $("#enregistrer").addEventListener("click", enregistrer);
    $$(".modes button").forEach(function (b) {
      b.addEventListener("click", function () { if (b.dataset.mode !== etat.mode) changerMode(b.dataset.mode); });
    });
    document.addEventListener("keydown", function (e) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") { e.preventDefault(); enregistrer(); }
    });
    window.addEventListener("beforeunload", function (e) {
      if (etat.modifies.size) { e.preventDefault(); e.returnValue = ""; }
    });

    var scene = $("#scene"), cadre = $("#cadre");
    new ResizeObserver(function () {
      var k = scene.clientWidth / 1440;
      cadre.style.transform = "scale(" + k + ")";
      cadre.style.height = (scene.clientHeight / k) + "px";
    }).observe(scene);

    charger().catch(function (e) { console.error(e); $("#hors-ligne").hidden = false; });
  });
})();
