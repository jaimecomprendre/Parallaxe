/* Parc matériel.
   L'inventaire est publié chiffré (assets/data/materiel.enc.json, écrit par
   tools/sync_drive.py depuis le Google Sheet). Le mot de passe dérive la clé
   (PBKDF2-SHA256) qui le déchiffre (AES-256-GCM), ici, dans le navigateur :
   sans le mot de passe, le fichier publié est illisible. */
(function () {
  const root = document.querySelector("[data-materiel]");
  if (!root) return;
  const fr = window.LANG === "fr";
  const L = fr ? {
    opening: "Ouverture…", wrong: "Mot de passe incorrect.", none: "Aucun inventaire publié pour l'instant.",
    failed: "Impossible d'ouvrir l'inventaire.", insecure: "Cette page doit être ouverte en https.",
    search: "Rechercher", items: (n) => n + " ligne" + (n > 1 ? "s" : ""), lock: "Verrouiller",
    updated: "Mis à jour le", other: "Autre", empty: "Aucun résultat.",
  } : {
    opening: "Opening…", wrong: "Wrong password.", none: "No inventory published yet.",
    failed: "The inventory could not be opened.", insecure: "This page must be opened over https.",
    search: "Search", items: (n) => n + " item" + (n > 1 ? "s" : ""), lock: "Lock",
    updated: "Updated", other: "Other", empty: "No results.",
  };
  const form = root.querySelector(".inv-lock");
  const input = form.querySelector("input");
  const msg = form.querySelector(".inv-msg");
  const out = root.querySelector(".inv");
  const KEY = "paralaxe-materiel";
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  const fold = (s) => String(s).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const bytes = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  const say = (text, err) => { msg.textContent = text; msg.classList.toggle("err", !!err); };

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
    return JSON.parse(new TextDecoder().decode(plain));
  }

  const cell = (v) => /^https?:\/\/\S+$/.test(v)
    ? `<a href="${esc(v)}" target="_blank" rel="noopener">${esc(v.replace(/^https?:\/\/(www\.)?/, "").slice(0, 40))}</a>`
    : esc(v);

  function render(inv) {
    const cols = inv.columns || [], rows = inv.rows || [];
    // a "Catégorie" (or "Type") column groups the rows
    const g = cols.findIndex((c) => /^(cat[ée]gor|category|type$)/i.test(fold(c)));
    const show = cols.map((c, i) => i).filter((i) => i !== g);
    const groups = new Map();
    rows.forEach((r) => {
      const k = g >= 0 ? (r[g] || L.other) : "";
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(r);
    });
    const when = inv.updated ? new Date(inv.updated).toLocaleDateString(fr ? "fr-FR" : "en-GB", { day: "numeric", month: "long", year: "numeric" }) : "";
    out.innerHTML = `
      <div class="inv-tools">
        <input type="search" placeholder="${L.search}" aria-label="${L.search}">
        <span class="mono inv-count">${L.items(rows.length)}</span>
        ${when ? `<span class="mono inv-date">${L.updated} ${when}</span>` : ""}
        <button type="button" class="mono inv-out">${L.lock}</button>
      </div>
      ${[...groups].map(([name, rs]) => `
        <section class="inv-group">
          ${g >= 0 ? `<h2>${esc(name)} <span class="mono">${rs.length}</span></h2>` : ""}
          <div class="inv-scroll"><table>
            <thead><tr>${show.map((i) => `<th scope="col">${esc(cols[i])}</th>`).join("")}</tr></thead>
            <tbody>${rs.map((r) => `<tr data-q="${esc(fold(r.join(" ")))}">${show.map((i) => `<td>${cell(r[i] || "")}</td>`).join("")}</tr>`).join("")}</tbody>
          </table></div>
        </section>`).join("")}
      <p class="mono inv-none" hidden>${L.empty}</p>`;

    const search = out.querySelector("input");
    const count = out.querySelector(".inv-count");
    search.addEventListener("input", () => {
      const words = fold(search.value).split(/\s+/).filter(Boolean);
      let total = 0;
      out.querySelectorAll(".inv-group").forEach((sec) => {
        let n = 0;
        sec.querySelectorAll("tbody tr").forEach((tr) => {
          const ok = words.every((w) => tr.dataset.q.includes(w));
          tr.hidden = !ok;
          if (ok) n++;
        });
        sec.hidden = !n;
        total += n;
      });
      count.textContent = L.items(total);
      out.querySelector(".inv-none").hidden = total > 0;
    });
    out.querySelector(".inv-out").addEventListener("click", () => {
      try { sessionStorage.removeItem(KEY); } catch (e) {}
      out.hidden = true; out.innerHTML = "";
      form.hidden = false; input.value = ""; say("");
      input.focus();
    });
    form.hidden = true;
    out.hidden = false;
  }

  async function unlock(password, quiet) {
    say(L.opening);
    form.querySelector("button").disabled = true;
    try {
      render(await open(password));
      say("");
      try { sessionStorage.setItem(KEY, password); } catch (e) {}
    } catch (e) {
      if (quiet) { say(""); try { sessionStorage.removeItem(KEY); } catch (x) {} }
      else say(L[e.code] || L.failed, true);
    } finally {
      form.querySelector("button").disabled = false;
    }
  }

  form.addEventListener("submit", (e) => {
    e.preventDefault();
    if (input.value) unlock(input.value);
  });

  // already opened in this tab: no need to type it again
  let saved = null;
  try { saved = sessionStorage.getItem(KEY); } catch (e) {}
  if (saved) unlock(saved, true);
})();
