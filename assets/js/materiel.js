/* Parc matériel.
   L'inventaire est publié chiffré (assets/data/materiel.enc.json, écrit par
   tools/sync_drive.py depuis le Google Sheet), ses images aussi
   (assets/data/materiel/*.bin). Le mot de passe dérive la clé (PBKDF2-SHA256)
   qui les déchiffre (AES-256-GCM), ici, dans le navigateur : sans le mot de
   passe, les fichiers publiés sont illisibles.

   Chaque ligne du Sheet devient une fiche : image (le matériel en action),
   marque, modèle (ou nom), quantité, commentaire, puis les autres colonnes.
   Une colonne « Catégorie » (ou « Type ») range les fiches par catégorie.
   Quand la ligne a aussi une image « catalogue », un clic sur la fiche
   l'ouvre en grand. */
(function () {
  const root = document.querySelector("[data-materiel]");
  if (!root) return;
  const fr = window.LANG === "fr";
  const L = fr ? {
    opening: "Ouverture…", wrong: "Mot de passe incorrect.", none: "Aucun inventaire publié pour l'instant.",
    failed: "Impossible d'ouvrir l'inventaire.", insecure: "Cette page doit être ouverte en https.",
    search: "Rechercher", items: (n) => n + " objet" + (n > 1 ? "s" : ""), locked: "Page verrouillée après 2 heures d'inactivité.",
    updated: "Mis à jour le", other: "Autre", empty: "Aucun résultat.",
    catalog: "Catalogue", close: "Fermer",
  } : {
    opening: "Opening…", wrong: "Wrong password.", none: "No inventory published yet.",
    failed: "The inventory could not be opened.", insecure: "This page must be opened over https.",
    search: "Search", items: (n) => n + " item" + (n > 1 ? "s" : ""), locked: "Locked after 2 hours without activity.",
    updated: "Updated", other: "Other", empty: "No results.",
    catalog: "Catalogue", close: "Close",
  };
  const form = root.querySelector(".inv-lock");
  const input = form.querySelector("input");
  const msg = form.querySelector(".inv-msg");
  const out = root.querySelector(".inv");
  const IDLE = 2 * 60 * 60 * 1000; // locks again after 2 hours without activity, and on every reload
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  const fold = (s) => String(s).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
  const bytes = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  const say = (text, err) => { msg.textContent = text; msg.classList.toggle("err", !!err); };
  let urls = []; // object URLs of the decrypted images, freed on lock

  async function open(password) {
    if (!window.crypto || !crypto.subtle) throw Object.assign(new Error(), { code: "insecure" });
    const r = await fetch("assets/data/materiel.enc.json", { cache: "no-cache" });
    if (!r.ok) throw Object.assign(new Error(), { code: "none" });
    const e = await r.json();
    const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveKey"]);
    const key = await crypto.subtle.deriveKey(
      { name: "PBKDF2", hash: "SHA-256", salt: bytes(e.salt), iterations: e.iter },
      base, { name: "AES-GCM", length: 256 }, false, ["decrypt"]);
    let plain;
    try {
      plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: bytes(e.iv) }, key, bytes(e.data));
    } catch (err) {
      throw Object.assign(new Error(), { code: "wrong" });
    }
    return { inv: JSON.parse(new TextDecoder().decode(plain)), key };
  }

  // an image file is: 12 bytes of IV, then the encrypted JPEG (.bin) or MP4 (.vbin)
  const isVideo = (path) => /\.vbin$/.test(path);
  async function picture(path, key) {
    const r = await fetch(path);
    if (!r.ok) throw new Error(r.status);
    const buf = new Uint8Array(await r.arrayBuffer());
    const jpg = await crypto.subtle.decrypt({ name: "AES-GCM", iv: buf.slice(0, 12) }, key, buf.slice(12));
    const url = URL.createObjectURL(new Blob([jpg], { type: isVideo(path) ? "video/mp4" : "image/jpeg" }));
    urls.push(url);
    return url;
  }

  const value = (v) => /^https?:\/\/\S+$/.test(v)
    ? `<a href="${esc(v)}" target="_blank" rel="noopener">${esc(v.replace(/^https?:\/\/(www\.)?/, "").slice(0, 32))}</a>`
    : esc(v);

  function render(inv, key) {
    const cols = inv.columns || [], rows = inv.rows || [], imgs = inv.images || [], cats = inv.catalog || [];
    const find = (re) => cols.findIndex((c) => re.test(fold(c)));
    const cat = find(/^(categor|type$)/);
    const name = find(/^(nom|name|designation|objet|article|modele|model)/);
    const brand = find(/^(marque|brand|fabricant)/);
    const qty = find(/^(quant|qte|qty|nombre|nb\b)/);
    const note = find(/^(comment|remarque|note|observation|info)/);
    const rest = cols.map((c, i) => i).filter((i) => ![cat, name, brand, qty, note].includes(i));

    const groups = new Map();
    rows.forEach((r, k) => {
      const g = cat >= 0 ? (r[cat] || L.other) : "";
      if (!groups.has(g)) groups.set(g, []);
      groups.get(g).push(k);
    });
    const card = (k) => {
      const r = rows[k];
      const title = (name >= 0 && r[name]) || r.find((v, i) => v && i !== cat && i !== qty) || "—";
      const extra = rest.filter((i) => r[i] && !(name < 0 && r[i] === title));
      const open = cats[k] ? ` data-k="${k}" tabindex="0" role="button" aria-haspopup="dialog"` : "";
      const pic = imgs[k] || cats[k];   // no picture in action: the catalogue one goes on the card
      return `<article class="inv-card${cats[k] ? " has-cat" : ""}"${open} data-q="${esc(fold(r.join(" ")))}">
        <div class="inv-img">${!pic ? "" : isVideo(pic)
          ? `<video muted loop playsinline data-src="${esc(pic)}"></video>`
          : `<img alt="" data-src="${esc(pic)}">`}</div>
        <div class="inv-txt">
          ${brand >= 0 && r[brand] ? `<span class="mono inv-brand">${esc(r[brand])}</span>` : ""}
          <h3>${esc(title)}</h3>
          ${extra.length ? `<dl>${extra.map((i) => `<dt>${esc(cols[i])}</dt><dd>${value(r[i])}</dd>`).join("")}</dl>` : ""}
          ${note >= 0 && r[note] ? `<p class="mono inv-note">${value(r[note])}</p>` : ""}
        </div>
        ${qty >= 0 && r[qty] ? `<span class="mono inv-qty">× ${esc(r[qty])}</span>` : ""}
        ${cats[k] ? `<span class="mono inv-more">${L.catalog} ↗</span>` : ""}
      </article>`;
    };

    const when = inv.updated ? new Date(inv.updated).toLocaleDateString(fr ? "fr-FR" : "en-GB", { day: "numeric", month: "long", year: "numeric" }) : "";
    out.innerHTML = `
      <div class="inv-tools">
        <input type="search" placeholder="${L.search}" aria-label="${L.search}">
        <span class="mono inv-count">${L.items(rows.length)}</span>
        ${when ? `<span class="mono inv-date">${L.updated} ${when}</span>` : ""}
      </div>
      ${[...groups].map(([g, ks]) => `
        <section class="inv-group">
          ${cat >= 0 ? `<h2>${esc(g)} <span class="mono">${ks.length}</span></h2>` : ""}
          <div class="inv-grid">${ks.map(card).join("")}</div>
        </section>`).join("")}
      <p class="mono inv-none" hidden>${L.empty}</p>
      <dialog class="inv-view" aria-label="${L.catalog}">
        <button type="button" class="mono inv-close" aria-label="${L.close}">${L.close} ✕</button>
        <div class="inv-view-media"></div>
        <div class="inv-txt inv-view-txt"></div>
      </dialog>`;

    // images and videos: decrypted when their card comes near the screen;
    // videos play in a loop, without sound, only while they are on screen
    const load = (el) => picture(el.dataset.src, key)
      .then((u) => {
        el.src = u;
        el.closest(".inv-img").classList.add("on");
        if (el.tagName === "VIDEO" && el.dataset.visible) el.play().catch(() => {});
      })
      .catch(() => el.remove());
    const pics = out.querySelectorAll("[data-src]");
    if ("IntersectionObserver" in window) {
      const io = new IntersectionObserver((es) => es.forEach((e) => {
        if (e.isIntersecting) { io.unobserve(e.target); load(e.target); }
      }), { rootMargin: "600px 0px" });
      const vio = new IntersectionObserver((es) => es.forEach((e) => {
        const v = e.target;
        if (e.isIntersecting) { v.dataset.visible = "1"; if (v.src) v.play().catch(() => {}); }
        else { delete v.dataset.visible; v.pause(); }
      }));
      pics.forEach((el) => { io.observe(el); if (el.tagName === "VIDEO") vio.observe(el); });
    } else pics.forEach((el) => { el.dataset.visible = "1"; load(el); });

    // the catalogue picture of a card, opened large on click (or Enter), like a prestation
    const view = out.querySelector(".inv-view");
    const media = view.querySelector(".inv-view-media");
    const show = (card) => {
      const path = cats[+card.dataset.k];
      view.querySelector(".inv-view-txt").innerHTML = card.querySelector(".inv-txt").innerHTML
        + (card.querySelector(".inv-qty") ? card.querySelector(".inv-qty").outerHTML : "");
      media.innerHTML = "";
      media.classList.remove("on");
      if (typeof view.showModal === "function") view.showModal(); else view.setAttribute("open", "");
      picture(path, key).then((u) => {
        if (!view.open) return;
        const el = document.createElement(isVideo(path) ? "video" : "img");
        if (el.tagName === "VIDEO") { el.muted = true; el.loop = true; el.playsInline = true; el.autoplay = true; }
        else el.alt = "";
        el.src = u;
        media.appendChild(el);
        media.classList.add("on");
        if (el.tagName === "VIDEO") el.play().catch(() => {});
      }).catch(() => {});
    };
    const hide = () => { if (view.open) view.close(); };
    view.addEventListener("close", () => { media.innerHTML = ""; });
    view.querySelector(".inv-close").addEventListener("click", hide);
    view.addEventListener("click", (e) => { if (e.target === view) hide(); });   // a click outside the picture
    out.addEventListener("click", (e) => {
      const card = e.target.closest(".inv-card.has-cat");
      if (card && !e.target.closest("a")) show(card);
    });
    out.addEventListener("keydown", (e) => {
      const card = e.target.closest && e.target.closest(".inv-card.has-cat");
      if (card && e.target === card && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); show(card); }
    });

    const search = out.querySelector("input");
    const count = out.querySelector(".inv-count");
    search.addEventListener("input", () => {
      const words = fold(search.value).split(/\s+/).filter(Boolean);
      let total = 0;
      out.querySelectorAll(".inv-group").forEach((sec) => {
        let n = 0;
        sec.querySelectorAll(".inv-card").forEach((c) => {
          const ok = words.every((w) => c.dataset.q.includes(w));
          c.hidden = !ok;
          if (ok) n++;
        });
        sec.hidden = !n;
        total += n;
      });
      count.textContent = L.items(total);
      out.querySelector(".inv-none").hidden = total > 0;
    });
    form.hidden = true;
    out.hidden = false;
    idle();
  }

  // nothing is kept: a reload asks for the password again, and so does a long pause
  let timer = 0;
  function lock() {
    clearTimeout(timer);
    urls.forEach((u) => URL.revokeObjectURL(u)); urls = [];
    out.hidden = true; out.innerHTML = "";
    form.hidden = false; input.value = "";
    say(L.locked);
  }
  function idle() {
    clearTimeout(timer);
    if (!out.hidden) timer = setTimeout(lock, IDLE);
  }
  ["pointerdown", "pointermove", "keydown", "scroll", "touchstart"].forEach((ev) =>
    window.addEventListener(ev, idle, { passive: true }));

  async function unlock(password) {
    say(L.opening);
    form.querySelector("button").disabled = true;
    try {
      const { inv, key } = await open(password);
      input.value = "";
      render(inv, key);
      say("");
    } catch (e) {
      say(L[e.code] || L.failed, true);
    } finally {
      form.querySelector("button").disabled = false;
    }
  }

  form.addEventListener("submit", (e) => {
    e.preventDefault();
    if (input.value) unlock(input.value);
  });
})();
