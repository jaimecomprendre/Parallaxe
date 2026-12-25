(function () {
  const P = window.PROJECTS || [];
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  /* ------------------------------------------------------------------
     Language. English is in the HTML; French texts sit in data-fr
     attributes (pages) and in i18n.js (projects and small labels).
  ------------------------------------------------------------------ */
  const fr = window.LANG === "fr";
  const T = fr ? window.FR.ui : {
    projects: (n) => n + " projects",
    photos: (n) => n + " photo" + (n > 1 ? "s" : ""),
    videos: (n) => n + " video" + (n > 1 ? "s" : ""),
    open: "Click to open the project",
    year: "Year", date: "Date", intent: "About the event", all: "All projects",
    photo: "Photo", full: "Fullscreen", exitFull: "Exit fullscreen",
  };
  if (fr) {
    document.documentElement.lang = "fr";
    document.querySelectorAll("[data-fr]").forEach((el) => { el.textContent = el.dataset.fr; });
    document.querySelectorAll("[data-fr-label]").forEach((el) => el.setAttribute("aria-label", el.dataset.frLabel));
    // keep the language on internal links, even when the browser keeps no storage
    document.querySelectorAll('a[href$=".html"], a[href*=".html#"], a[href*=".html?"]').forEach((a) => {
      const u = new URL(a.getAttribute("href"), location.href);
      u.searchParams.set("lang", "fr");
      a.setAttribute("href", u.pathname.split("/").pop() + u.search + u.hash);
    });
  }
  document.querySelectorAll("a.lang").forEach((a) => {
    const u = new URL(location.href);
    u.searchParams.set("lang", fr ? "en" : "fr");
    a.setAttribute("href", u.pathname.split("/").pop() + u.search + u.hash);
    a.textContent = fr ? "EN" : "FR";
    a.setAttribute("lang", fr ? "en" : "fr");
    a.title = fr ? "English version" : "Version française";
  });
  const link = (slug) => `work.html?p=${slug}${fr ? "&lang=fr" : ""}`;
  // "2025-07" → "July 2025" / "Juillet 2025"; without a month, the year
  const when = (p) => {
    if (!p.month) return String(p.year);
    const [y, m] = p.month.split("-").map(Number);
    const s = new Date(y, m - 1, 1).toLocaleDateString(fr ? "fr-FR" : "en-GB", { month: "long", year: "numeric" });
    return s.charAt(0).toUpperCase() + s.slice(1);
  };

  /* ------------------------------------------------------------------
     LED matrix text.

     The text is drawn with Geist on a hidden canvas, at twice the size,
     and every LED of the grid covers one square cell. A LED is lit when
     the letter covers more than half of its cell. The dot spacing is set
     so that a vertical stem is exactly a whole number of cells wide, so
     every stem lights the same number of columns, wherever it falls.
     The dots of i and j lose their four corner LEDs, so they read round.

     On the home page (data-spot) a follow-spot lights the letters and,
     sparsely, single LEDs come loose from the edges of the letters and
     step outward on the grid while fading, like the letters eroding.

     data-lines="Light Design|Portfolio"   lines, separated by |
     data-lines-mobile="..."               alternative lines under 760px
     data-align="center"                   centred lines
     data-pitch="3"                        approximate dot spacing in px
     data-board="false"                    hide the unlit LED board
     data-lamp="halogen"                   every dot is a PAR 64 halogen lamp:
                                           warm, orange then red when dimmed,
                                           heats up fast and cools down slowly
  ------------------------------------------------------------------ */
  function LED(canvas) {
    const ds = canvas.dataset;
    const pickLines = () => ((window.innerWidth < 760 && ds.linesMobile) || (fr && ds.linesFr) || ds.lines).split("|");
    const spot = ds.spot === "true";
    const lamps = ds.lamp === "halogen";
    const center = ds.align === "center";
    const box = canvas.parentElement;
    const ctx = canvas.getContext("2d");
    let W, H, dpr, pitch, cols, rows, ox, oy, lines;
    let ink = new Uint8Array(0), onIdx = new Int32Array(0), edges = [], board = null;
    let sx = 0, sy = 0, manual = false, t0 = performance.now();
    const grains = [];          // LEDs coming loose
    const worn = new Map();     // letter LEDs dimmed for a while after losing a grain

    function build() {
      lines = pickLines();
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      W = box.clientWidth; H = box.clientHeight;
      canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
      canvas.style.width = W + "px"; canvas.style.height = H + "px";

      const basePitch = ds.pitch ? +ds.pitch
        : lamps ? (W < 600 ? 4 : W < 1000 ? 5 : 6)   // lamps: small and dense, a clean logo
        : W < 600 ? 4 : W < 1000 ? 5 : 6;
      const padX = ds.pad !== undefined ? +ds.pad : W < 600 ? 20 : 40;
      const padBottom = spot && box.querySelector(".hero-caption") ? (W < 600 ? 70 : 64) : 0;

      // fit the font size to the box, using the real ink bounds of the text
      const S = 2; // supersampling
      const o = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
      o.canvas.width = W * S; o.canvas.height = H * S;
      const lh = 1.08;
      const metrics = (fs) => {
        o.font = `500 ${fs}px Geist`;
        const ms = lines.map((l) => o.measureText(l));
        const asc = Math.max(...ms.map((x) => x.actualBoundingBoxAscent));
        const desc = Math.max(...ms.map((x) => x.actualBoundingBoxDescent));
        return { asc, w: Math.max(...ms.map((x) => x.width)), h: asc + desc + (lines.length - 1) * fs * lh };
      };
      const availH = H - padBottom - (spot ? 48 : 2);
      let fs = 400, mt = metrics(fs);
      while (fs > 12 && (mt.w > W - padX * 2 || mt.h > availH)) { fs -= 2; mt = metrics(fs); }

      // dot spacing: a whole number of cells per stem
      const stem = stemWidth(fs);
      // at least two LEDs per stem when the dots can stay 2.6px apart (phones, small titles)
      let k = Math.max(stem / 2.6 >= 2 ? 2 : 1, Math.round(stem / basePitch));
      // phones: keep the desktop drawing, four LEDs per stem (three if the dots would get too tight)
      if (!lamps && W < 760 && k < 4) k = stem / 4 >= 1.8 ? 4 : stem / 3 >= 1.8 ? 3 : k;
      pitch = stem / k;

      o.setTransform(S, 0, 0, S, 0, 0);
      o.font = `500 ${fs}px Geist`;
      o.fillStyle = "#fff";
      o.textBaseline = "alphabetic";
      o.textAlign = center ? "center" : "left";
      const top = (H - padBottom - mt.h) / 2;
      let word = null;   // the first line as text: font size, left end of the text, baseline
      lines.forEach((ln, i) => {
        // centre the ink of the letters, not their advance box (side bearings differ)
        const m = o.measureText(ln);
        const x = center ? W / 2 - (m.actualBoundingBoxRight - m.actualBoundingBoxLeft) / 2 : padX;
        o.fillText(ln, x, top + mt.asc + i * fs * lh);
        if (i === 0) word = { text: ln, fs, x: center ? x - m.width / 2 : x, y: top + mt.asc };
      });

      // coverage of each cell, from a summed-area table of the alpha channel
      cols = Math.floor(W / pitch); rows = Math.floor(H / pitch);
      ox = (W - (cols - 1) * pitch) / 2; oy = (H - (rows - 1) * pitch) / 2;
      const PW = W * S, PH = H * S;
      const px = o.getImageData(0, 0, PW, PH).data;
      const sat = new Float64Array((PW + 1) * (PH + 1));
      for (let y = 0; y < PH; y++) {
        let run = 0;
        for (let x = 0; x < PW; x++) {
          run += px[(y * PW + x) * 4 + 3];
          sat[(y + 1) * (PW + 1) + x + 1] = sat[y * (PW + 1) + x + 1] + run;
        }
      }
      const area = (x0, y0, x1, y1) => sat[y1 * (PW + 1) + x1] - sat[y0 * (PW + 1) + x1] - sat[y1 * (PW + 1) + x0] + sat[y0 * (PW + 1) + x0];
      const clampX = (v) => Math.max(0, Math.min(PW, Math.round(v))), clampY = (v) => Math.max(0, Math.min(PH, Math.round(v)));

      ink = new Uint8Array(cols * rows);
      const cov = new Float32Array(cols * rows);
      for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
        const cx = (ox + i * pitch) * S, cy = (oy + j * pitch) * S, h = pitch * S / 2;
        const x0 = clampX(cx - h), x1 = clampX(cx + h), y0 = clampY(cy - h), y1 = clampY(cy + h);
        const n = (x1 - x0) * (y1 - y0);
        const c = n > 0 ? area(x0, y0, x1, y1) / (255 * n) : 0;
        cov[j * cols + i] = c;
        if (c > 0.5) ink[j * cols + i] = 1;
      }

      evenStems(k, cov);
      roundDots(k);

      // lamp title: the word in finer pixels, four per lamp where the letters cover them;
      // after the intro loader they gather into the lamps ([cell, dx, dy], dx/dy in cells)
      if (lamps) {
        const sub = [];
        for (let c = 0; c < ink.length; c++) {
          if (!ink[c]) continue;
          const i = c % cols, j = (c - i) / cols, h = pitch * S / 4, mine = [];
          for (const [dx, dy] of [[-0.25, -0.25], [0.25, -0.25], [-0.25, 0.25], [0.25, 0.25]]) {
            const cx = (ox + (i + dx) * pitch) * S, cy = (oy + (j + dy) * pitch) * S;
            const x0 = clampX(cx - h), x1 = clampX(cx + h), y0 = clampY(cy - h), y1 = clampY(cy + h);
            const n = (x1 - x0) * (y1 - y0);
            if (n > 0 && area(x0, y0, x1, y1) / (255 * n) > 0.5) mine.push(c, dx, dy);
          }
          sub.push(...(mine.length ? mine : [c, -0.25, -0.25, c, 0.25, -0.25, c, -0.25, 0.25, c, 0.25, 0.25]));
        }
        fine = Float32Array.from(sub);
      }

      // the lit LEDs snap to the grid: move the grid so that they sit exactly in the middle
      if (center) {
        let minI = cols, maxI = -1, minJ = rows, maxJ = -1;
        for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
          if (!ink[j * cols + i]) continue;
          if (i < minI) minI = i; if (i > maxI) maxI = i; if (j < minJ) minJ = j; if (j > maxJ) maxJ = j;
        }
        if (maxI >= 0) {
          const ox0 = ox, oy0 = oy;
          ox += W / 2 - (ox + (minI + maxI) / 2 * pitch);
          if (spot) oy += (H - padBottom) / 2 - (oy + (minJ + maxJ) / 2 * pitch);
          // where the lit word sits, as text in CSS px of the canvas (moved with the grid):
          // the intro loader writes the same word there before handing over to the lamps
          if (word) canvas.word = { ...word, x: word.x + ox - ox0, y: word.y + oy - oy0 };
        }
      }

      const on = [], offPts = [];
      for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
        if (ink[j * cols + i]) on.push(j * cols + i);
        else offPts.push(ox + i * pitch, oy + j * pitch);
      }
      onIdx = Int32Array.from(on);

      // edge LEDs, with the outward direction (away from the ink around them)
      edges = [];
      for (let j = 2; j < rows - 2; j++) for (let i = 2; i < cols - 2; i++) {
        const c = j * cols + i;
        if (!ink[c] || (ink[c - 1] && ink[c + 1] && ink[c - cols] && ink[c + cols])) continue;
        let dx = 0, dy = 0;
        for (let b = -2; b <= 2; b++) for (let a = -2; a <= 2; a++) if (ink[(j + b) * cols + i + a]) { dx -= a; dy -= b; }
        const len = Math.hypot(dx, dy);
        if (len > 0.5) edges.push(i, j, dx / len, dy / len);
      }

      // the faint unlit board: every LED of the panel, drawn once
      board = document.createElement("canvas");
      board.width = canvas.width; board.height = canvas.height;
      if (lamps) {
        makeLamps();
        makeRay();
        sparks.length = 0;
        // the wall: square panels of 5 × 5 lamps, just around the logo, every lamp visible even when off
        const M = 5, margin = 1;
        let minI = cols, maxI = -1, minJ = rows, maxJ = -1;
        for (const c of onIdx) {
          const i = c % cols, j = (c - i) / cols;
          if (i < minI) minI = i; if (i > maxI) maxI = i; if (j < minJ) minJ = j; if (j > maxJ) maxJ = j;
        }
        const fit = (lo, hi, max) => {        // whole panels, centred on the logo, inside the grid
          const need = hi - lo + 1 + 2 * margin;
          let n = Math.ceil(need / M) * M;
          while (n > max) n -= M;
          let a = Math.round((lo + hi + 1 - n) / 2);
          a = Math.max(0, Math.min(max - n, a));
          return [a, a + n - 1];
        };
        [wall.i0, wall.i1] = maxI >= 0 ? fit(minI, maxI, cols) : [0, cols - 1];
        [wall.j0, wall.j1] = maxJ >= 0 ? fit(minJ, maxJ, rows) : [0, rows - 1];
        // one level per lamp of the matrix; every lamp starts cold and strikes up
        level = new Float32Array((wall.i1 - wall.i0 + 1) * (wall.j1 - wall.j0 + 1));
        // no two halogen lamps burn exactly alike: each one gets its own slight power
        lampGain = new Float32Array(level.length).fill(1);
        // after the intro loader, each lamp of the word turns from a square into its dot at its own moment
        revealDelay = Float32Array.from(level, () => Math.random() * DISSOLVE.spread);
        beamLv = new Float32Array(level.length);
      } else if (ds.board !== "false") {
        const b = board.getContext("2d");
        b.scale(dpr, dpr);
        b.fillStyle = "rgba(255,255,255,0.055)";
        const r = pitch * 0.3;
        b.beginPath();
        for (let i = 0; i < offPts.length; i += 2) { b.moveTo(offPts[i] + r, offPts[i + 1]); b.arc(offPts[i], offPts[i + 1], r, 0, 6.2832); }
        b.fill();
      }

      grains.length = 0; worn.clear();
      if (!sx && !sy) { sx = W * 0.3; sy = H * 0.45; }
      draw(performance.now());
    }

    // Some glyphs (the f, the t) have slightly thinner stems than the I and
    // light one column less. A straight vertical stretch that is one LED
    // narrower than the others gets the missing column, on the side the
    // letter covers most.
    function evenStems(k, cov) {
      if (k < 3) return;
      const minRows = Math.max(4, Math.round(k * 2.5));
      const runAt = (i, j) => { // start of a horizontal run of exactly k-1 LEDs at (i, j), or -1
        if (!ink[j * cols + i] || (i > 0 && ink[j * cols + i - 1])) return -1;
        let n = 0; while (i + n < cols && ink[j * cols + i + n]) n++;
        return n === k - 1 ? n : -1;
      };
      const done = new Uint8Array(cols * rows);
      for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
        if (done[j * cols + i] || runAt(i, j) < 0) continue;
        let e = j;
        while (e + 1 < rows && runAt(i, e + 1) >= 0) e++;
        for (let y = j; y <= e; y++) done[y * cols + i] = 1;
        if (e - j + 1 < minRows) continue;
        let left = 0, right = 0;
        for (let y = j; y <= e; y++) {
          if (i > 0) left += cov[y * cols + i - 1];
          if (i + k - 1 < cols) right += cov[y * cols + i + k - 1];
        }
        const add = left >= right ? i - 1 : i + k - 1;
        if (add < 0 || add >= cols) continue;
        for (let y = j; y <= e; y++) ink[y * cols + add] = 1;
      }
    }

    // i and j dots: small, roughly square blobs of LEDs; drop their four corners
    function roundDots(k) {
      const seen = new Uint8Array(cols * rows);
      const stack = [];
      for (let s = 0; s < ink.length; s++) {
        if (!ink[s] || seen[s]) continue;
        const cells = [];
        stack.push(s); seen[s] = 1;
        let minI = 1e9, maxI = -1, minJ = 1e9, maxJ = -1;
        while (stack.length) {
          const c = stack.pop(); cells.push(c);
          const i = c % cols, j = (c - i) / cols;
          if (i < minI) minI = i; if (i > maxI) maxI = i; if (j < minJ) minJ = j; if (j > maxJ) maxJ = j;
          for (const n of [c - 1, c + 1, c - cols, c + cols]) {
            if (n >= 0 && n < ink.length && ink[n] && !seen[n] && Math.abs((n % cols) - i) <= 1) { seen[n] = 1; stack.push(n); }
          }
        }
        const w = maxI - minI + 1, h = maxJ - minJ + 1;
        if (w >= 3 && h >= 3 && w <= k + 2 && h <= k + 2 && cells.length >= 0.7 * w * h) {
          for (const [i, j] of [[minI, minJ], [maxI, minJ], [minI, maxJ], [maxI, maxJ]]) ink[j * cols + i] = 0;
        }
      }
    }

    /* ---- erosion: single LEDs come loose and step outward ---- */

    const rand = (a, b) => a + Math.random() * (b - a);
    const wall = { i0: 0, i1: 1e9, j0: 0, j1: 1e9 };   // the lamp matrix (halogen title): the panels around the logo
    const freeCell = (i, j) => i >= 0 && j >= 0 && i < cols && j < rows && !ink[j * cols + i]
      && (!lamps || (i >= wall.i0 && i <= wall.i1 && j >= wall.j0 && j <= wall.j1));

    function loosen(t) {
      if (!edges.length) return;
      const e = Math.floor(Math.random() * (edges.length / 4)) * 4;
      const i = edges[e], j = edges[e + 1];
      let fx = edges[e + 2], fy = edges[e + 3];
      const a = Math.atan2(fy, fx) + rand(-0.5, 0.5);
      fx = Math.cos(a); fy = Math.sin(a);
      // first free cell along the outward direction
      let ci = i, cj = j;
      for (let s = 1; s < 4; s++) {
        const ni = Math.round(i + fx * s), nj = Math.round(j + fy * s);
        if (freeCell(ni, nj)) { ci = ni; cj = nj; break; }
      }
      if (ci === i && cj === j) return;
      grains.push({ i: ci, j: cj, pi: ci, pj: cj, fx, fy, t, moved: t, step: rand(380, 650), left: Math.floor(rand(3, 9)), a: rand(0.45, 0.7) });
      worn.set(j * cols + i, { t, d: rand(2500, 4500) });

      // one or two companions come loose from the neighbouring edge LEDs, a beat later
      const extra = lamps ? 1 + Math.floor(Math.random() * 3) : Math.random() < 0.5 ? 1 : 2;
      for (let n = 0; n < extra; n++) {
        let ni = -1, nj = -1;
        for (let tries = 0; tries < 12; tries++) {
          const ti = i + Math.round(rand(-3, 3)), tj = j + Math.round(rand(-3, 3));
          if (tj < 1 || ti < 1 || tj >= rows - 1 || ti >= cols - 1 || !ink[tj * cols + ti]) continue;
          const c = tj * cols + ti;
          if (ink[c - 1] && ink[c + 1] && ink[c - cols] && ink[c + cols]) continue; // not an edge
          ni = ti; nj = tj; break;
        }
        if (ni < 0) continue;
        const b = Math.atan2(fy, fx) + rand(-0.35, 0.35);
        const gx = Math.cos(b), gy = Math.sin(b);
        let gi = -1, gj = -1;
        for (let s = 1; s < 4; s++) {
          const pi = Math.round(ni + gx * s), pj = Math.round(nj + gy * s);
          if (freeCell(pi, pj) && !grains.some((g) => g.i === pi && g.j === pj)) { gi = pi; gj = pj; break; }
        }
        if (gi < 0) continue;
        const delay = rand(150, 700);
        grains.push({ i: gi, j: gj, pi: gi, pj: gj, fx: gx, fy: gy, t: t + delay, moved: t + delay, step: rand(380, 650), left: Math.floor(rand(2, 7)), a: rand(0.35, 0.6) });
        worn.set(nj * cols + ni, { t: t + delay, d: rand(2500, 4500) });
      }
    }

    function advance(now) {
      for (let k = grains.length - 1; k >= 0; k--) {
        const g = grains[k];
        if (now < g.t || now - g.moved < g.step) continue;
        if (g.left-- <= 0) { grains.splice(k, 1); continue; }
        // next cell: mostly outward, now and then a sideways drift
        const a = Math.atan2(g.fy, g.fx) + rand(-0.7, 0.7);
        let ni = Math.round(g.i + Math.cos(a) * 1.2), nj = Math.round(g.j + Math.sin(a) * 1.2);
        if (ni === g.i && nj === g.j) ni += Math.sign(g.fx) || 1;
        if (!freeCell(ni, nj)) { grains.splice(k, 1); continue; }
        g.pi = g.i; g.pj = g.j; g.i = ni; g.j = nj; g.moved = now;
        g.a *= rand(0.72, 0.86);
      }
    }

    /* ---- halogen PAR lamps ---- */

    const LV = 40;                      // brightness steps of the lamp sprites
    let lampOff = null, lampOn = [], lampS = 0, lampGain = new Float32Array(0), level = new Float32Array(0), lastT = 0;
    // beams: only where the mouse passes over the lamp title (hx, hy: the mouse, or null)
    let beamLv = new Float32Array(0), hx = null, hy = null;
    // during the intro loader the lamps stay off; they strike up when it hands over
    // (Infinity: waiting for the loader; -Infinity: no loader, the lamps are simply on)
    let revealAt = document.documentElement.classList.contains("intro-playing") ? Infinity : -Infinity;
    window.addEventListener("parallaxe:intro", () => {
      if (revealAt !== Infinity) return;
      revealAt = performance.now();
      sparks.length = 0; grains.length = 0;   // none piled up unseen during the intro
    });
    /* After the intro loader (assets/js/loader.js): its solid word gives way to the same
       word as full squares, edge to edge, one per lamp; each square then shrinks and
       rounds into its lamp at its own moment, as if the word broke up into points. */
    const DISSOLVE = { fadeIn: 250, spread: 1100, shrink: 1000 };
    const REVEAL = DISSOLVE.spread + DISSOLVE.shrink;
    let revealDelay = new Float32Array(0), fine = new Float32Array(0);

    // colour of a glowing filament at T kelvin (Tanner Helland's fit of the black body)
    function kelvin(T) {
      const t = T / 100;
      const g = Math.max(0, Math.min(255, 99.47 * Math.log(t) - 161.12));
      const b = t <= 19 ? 0 : Math.max(0, Math.min(255, 138.52 * Math.log(t - 10) - 305.04));
      return [255, g, b];
    }

    // one sprite for the cold lamp, and one per brightness step for the lit lamp
    function makeLamps() {
      const R = pitch * dpr, rc = R * 0.32;   // cell and lamp radius, device px: small points, space around them
      lampS = Math.ceil(R * 1.9);
      const c = lampS / 2;
      const sprite = () => { const k = document.createElement("canvas"); k.width = k.height = lampS; return k; };
      const rgba = (x, a) => `rgba(${x[0] | 0},${x[1] | 0},${x[2] | 0},${Math.max(0, Math.min(1, a)).toFixed(3)})`;
      const disc = (g, r, fill) => { g.fillStyle = fill; g.beginPath(); g.arc(c, c, r, 0, 6.2832); g.fill(); };

      // cold: a dark reflector with a dull sheen and the bulb in its centre
      lampOff = sprite();
      let g = lampOff.getContext("2d"), gr;
      gr = g.createRadialGradient(c - rc * 0.2, c - rc * 0.25, 0, c, c, rc);
      gr.addColorStop(0, "rgba(34,32,30,1)");
      gr.addColorStop(0.55, "rgba(20,19,18,1)");
      gr.addColorStop(1, "rgba(11,11,11,1)");
      disc(g, rc, gr);
      g.strokeStyle = "rgba(255,255,255,0.035)";
      g.lineWidth = Math.max(0.6, R * 0.04);
      g.beginPath(); g.arc(c, c, rc * 0.96, 0, 6.2832); g.stroke();
      disc(g, rc * 0.18, "rgba(90,84,78,0.3)");

      // lit: pure white, like the letters of the intro loader
      lampOn = [];
      for (let i = 1; i <= LV; i++) {
        const a = i / LV;
        const glass = [255, 255, 255], fil = [255, 255, 255];
        const k = sprite();
        g = k.getContext("2d");
        // halo spilling around the can
        gr = g.createRadialGradient(c, c, rc * 0.5, c, c, c);
        gr.addColorStop(0, rgba(glass, 0.05 * a));
        gr.addColorStop(1, rgba(glass, 0));
        g.fillStyle = gr; g.fillRect(0, 0, lampS, lampS);
        // the lens: white almost to its rim, only the very edge softened
        gr = g.createRadialGradient(c, c, 0, c, c, rc * 0.9);
        gr.addColorStop(0, rgba(fil, a));
        gr.addColorStop(0.7, rgba(glass, a));
        gr.addColorStop(0.88, rgba(glass, 0.85 * a));
        gr.addColorStop(1, rgba(glass, 0.3 * a));
        disc(g, rc * 0.9, gr);
        // the stippled ring of the PAR lens
        g.strokeStyle = rgba(fil, 0.18 * a);
        g.lineWidth = Math.max(0.6, R * 0.04);
        g.beginPath(); g.arc(c, c, rc * 0.55, 0, 6.2832); g.stroke();
        lampOn.push(k);
      }
    }

    // single lamps striking up at random around the title, then cooling down
    const sparks = [];
    function spark(t) {
      for (let tries = 0; tries < 10; tries++) {
        const i = wall.i0 + Math.floor(Math.random() * (wall.i1 - wall.i0 + 1));
        const j = wall.j0 + Math.floor(Math.random() * (wall.j1 - wall.j0 + 1));
        if (ink[j * cols + i] || sparks.some((s) => s.i === i && s.j === j)) continue;
        sparks.push({ i, j, t, peak: rand(0.3, 1), d: rand(900, 2400) });
        return;
      }
    }


    function drawLamps(now) {
      const dt = lastT ? Math.min(100, now - lastT) : 16;
      lastT = now;
      // a filament heats in a blink and cools down a little slower
      const up = 1 - Math.exp(-dt / 22), down = 1 - Math.exp(-dt / 160);
      // the lit lamps go to their own layer: it is drawn on the wall, and it feeds the beams
      const L = lightLayer();
      L.lit.setTransform(1, 0, 0, 1, 0, 0);
      L.lit.globalCompositeOperation = "source-over";
      L.lit.clearRect(0, 0, canvas.width, canvas.height);
      L.lit.globalCompositeOperation = "lighter";
      const half = lampS / 2;
      const since = revealAt === Infinity ? -1 : now - revealAt;
      const r = since < 0 ? 0 : Math.min(1, since / REVEAL);
      const G = r * r * (3 - 2 * r);
      const dissolving = since >= 0 && since < REVEAL;
      const prog = dissolving ? new Float32Array(cols * rows).fill(1) : null;   // per cell: 0 whole pixels … 1 lamp
      const put = (x, y, v, g = G) => {
        const k = Math.round(v * g * LV);
        if (k >= 1) L.lit.drawImage(lampOn[Math.min(LV, k) - 1], x * dpr - half, y * dpr - half);
      };
      // the beams: one ray out of each lamp the mouse has passed over, pointing away
      // from the middle of the wall (the vanishing point), all the same length
      const Rc = L.rc;
      Rc.setTransform(1, 0, 0, 1, 0, 0);
      Rc.globalAlpha = 1;
      Rc.clearRect(0, 0, canvas.width, canvas.height);
      const vx = ox + (wall.i0 + wall.i1) / 2 * pitch, vy = oy + (wall.j0 + wall.j1) / 2 * pitch;
      const rayH = raySprite ? raySprite.height / 2 : 0;
      let anyBeam = false;
      const reach = (x, y) => {
        if (hx === null) return 0;
        const d = Math.hypot(x - hx, y - hy) / RAY.reach;
        return d >= 1 ? 0 : (1 - d * d) * (1 - d * d);
      };
      const feed = (x, y, v) => {
        v *= G;
        if (v < 0.01 || !raySprite) return;
        let dx = x - vx, dy = y - vy;
        const d = Math.hypot(dx, dy);
        if (d < 0.5) { dx = 0; dy = -1; } else { dx /= d; dy /= d; }
        Rc.setTransform(dx, dy, -dy, dx, x * dpr, y * dpr);
        Rc.globalAlpha = Math.min(1, v) * RAY.alpha;
        Rc.drawImage(raySprite, 0, -rayH);
        anyBeam = true;
      };
      const bUp = 1 - Math.exp(-dt / 120), bDown = 1 - Math.exp(-dt / 900);
      // every lamp of the matrix: the spot lights them all, like a real light passing
      // over the wall; the logo's lamps also keep their own glow when the spot is elsewhere
      for (let j = wall.j0, n = 0; j <= wall.j1; j++) for (let i = wall.i0; i <= wall.i1; i++, n++) {
        const c = j * cols + i, logo = ink[c] === 1;
        const x = ox + i * pitch, y = oy + j * pitch;
        let a = logo ? 1 : 0;   // the logo, steady and white
        const w = worn.size && worn.get(c);
        if (w) {
          const u = (now - w.t) / w.d;
          if (u >= 1) worn.delete(c);
          else a *= 0.2 + 0.8 * u * u;
        }
        a *= lampGain[n];
        let v = level[n];
        v = reduce ? a : v + (a - v) * (a > v ? up : down);
        level[n] = v;
        if (dissolving && logo) {
          // this lamp's pixels: whole until its moment, then gathering into the lamp
          const u = Math.max(0, Math.min(1, (since - revealDelay[n]) / DISSOLVE.shrink));
          prog[c] = u;
          put(x, y, v, u * u * (3 - 2 * u));
        } else put(x, y, v);
        // the beam of a lamp comes up under the mouse and lingers a little after it
        const want = v > 0.01 ? reach(x, y) : 0;
        let b = beamLv[n];
        b = reduce ? 0 : b + (want - b) * (want > b ? bUp : bDown);
        beamLv[n] = b;
        feed(x, y, v * b);
      }
      // loose lamps: the next one strikes up while the previous one cools down
      for (const g of grains) {
        if (now < g.t) continue;
        const u = Math.min(1, (now - g.moved) / 260);
        const glow = Math.min(1, (now - g.t) / 600);
        const cur = g.a * u * glow, prev = g.a * (1 - u) * (1 - u) * 1.1;
        if (prev > 0.02 && (g.pi !== g.i || g.pj !== g.j)) put(ox + g.pi * pitch, oy + g.pj * pitch, Math.min(1, prev));
        if (cur > 0.02) {
          const x = ox + g.i * pitch, y = oy + g.j * pitch;
          put(x, y, cur);
          feed(x, y, cur * reach(x, y));
        }
      }
      for (let k = sparks.length - 1; k >= 0; k--) {
        const sp = sparks[k], age = now - sp.t;
        if (age > sp.d) { sparks.splice(k, 1); continue; }
        const v = age < 90 ? sp.peak * age / 90 : sp.peak * Math.exp(-3.2 * (age - 90) / sp.d);
        const x = ox + sp.i * pitch, y = oy + sp.j * pitch;
        put(x, y, v);
        feed(x, y, v * reach(x, y));
      }

      // the wall, then the lamps, then the beams on top
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalCompositeOperation = "source-over";
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(board, 0, 0);
      ctx.globalCompositeOperation = "lighter";
      ctx.drawImage(L.litCanvas, 0, 0);
      if (dissolving) {
        // the word in fine square pixels, edge to edge; each one moves to the middle of its
        // lamp while it shrinks and rounds into the lamp's lit lens, then lets the lamp show
        ctx.globalCompositeOperation = "source-over";
        ctx.fillStyle = "#fff";
        const dot = pitch * 0.32 * 0.9 * 2, half = pitch / 2, fadeIn = Math.min(1, since / DISSOLVE.fadeIn);
        const whole = new Path2D(), add = (p, cx, cy, side, rr) => {
          if (p.roundRect && rr > 0.05) p.roundRect(cx - side / 2, cy - side / 2, side, side, rr);
          else p.rect(cx - side / 2, cy - side / 2, side, side);
        };
        for (let q = 0; q < fine.length; q += 3) {
          const c = fine[q], u = prog[c];
          if (u >= 1) continue;
          const i = c % cols, j = (c - i) / cols, e = u * u * (3 - 2 * u);
          const x = ox + (i + fine[q + 1] * (1 - e)) * pitch, y = oy + (j + fine[q + 2] * (1 - e)) * pitch;
          const side = (half + (dot - half) * e) * dpr, rr = side / 2 * e;
          if (u < 0.7) { add(whole, x * dpr, y * dpr, side, rr); continue; }
          ctx.globalAlpha = fadeIn * (1 - (u - 0.7) / 0.3);
          const one = new Path2D();
          add(one, x * dpr, y * dpr, side, rr);
          ctx.fill(one);
        }
        ctx.globalAlpha = fadeIn;
        ctx.fill(whole);
        ctx.globalAlpha = 1;
        ctx.globalCompositeOperation = "lighter";
      }
      // the rays pile up on their own layer (where they cross they get no brighter
      // than white), then the layer goes on at a fraction: the beams stay see-through
      if (anyBeam) {
        ctx.globalAlpha = RAY.mix;
        ctx.drawImage(L.rays, 0, 0);
        ctx.globalAlpha = 1;
      }
      ctx.globalCompositeOperation = "source-over";
    }

    /* Beams in the haze, as with the Halupix: where the mouse passes, every lamp
       throws its own ray, a soft shaft that widens and fades as it leaves the lamp,
       pointing away from the middle of the wall: from the front, rays coming
       towards the viewer. Lengths and widths in cells (pitch). */
    const RAY = { len: 6, w0: 0.28, w1: 0.6, alpha: 0.5, mix: 0.55, reach: 120 };
    let layer = null, raySprite = null;
    function makeRay() {
      const R = pitch * dpr;
      const len = Math.max(4, Math.round(RAY.len * R)), h = Math.max(3, Math.ceil(RAY.w1 * R * 2 + 2));
      const k = document.createElement("canvas");
      k.width = len; k.height = h;
      const g = k.getContext("2d"), img = g.createImageData(len, h), D = img.data;
      for (let x = 0; x < len; x++) {
        const t = x / len;
        // bright at the lamp, fading along the shaft; a short ramp so it starts under the lamp
        const along = Math.pow(1 - t, 1.7) * Math.min(1, 0.35 + t / 0.08);
        const hw = (RAY.w0 + (RAY.w1 - RAY.w0) * t) * R;   // half-width, widening
        for (let y = 0; y < h; y++) {
          const u = (y + 0.5 - h / 2) / hw;
          const a = along * Math.exp(-2.2 * u * u);
          const o = (y * len + x) * 4;
          D[o] = D[o + 1] = D[o + 2] = 255; D[o + 3] = Math.round(255 * a);
        }
      }
      g.putImageData(img, 0, 0);
      raySprite = k;
    }
    function lightLayer() {
      const w = canvas.width, h = canvas.height;
      if (!layer || layer.w !== w || layer.h !== h) {
        const mk = () => { const c = document.createElement("canvas"); c.width = w; c.height = h; return c; };
        const litCanvas = mk(), rays = mk();
        layer = { w, h, litCanvas, lit: litCanvas.getContext("2d"), rays, rc: rays.getContext("2d") };
      }
      return layer;
    }

    function draw(now) {
      if (lamps) return drawLamps(now);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(board, 0, 0);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const r = pitch * 0.34;
      const lit = !spot || (reduce && !manual);
      const R = Math.max(160, Math.min(W, 1200) * 0.24);

      // letters, bucketed by brightness so each level is one path
      const levels = 12, buckets = Array.from({ length: levels }, () => []);
      for (let n = 0; n < onIdx.length; n++) {
        const c = onIdx[n], i = c % cols, j = (c - i) / cols;
        const x = ox + i * pitch, y = oy + j * pitch;
        let a = 1;
        if (!lit) {
          const d = Math.hypot(x - sx, y - sy) / R;
          a = 0.2 + 0.8 * Math.max(0, 1 - d * d);
        }
        const w = worn.size && worn.get(c);
        if (w) {
          const u = (now - w.t) / w.d;
          if (u >= 1) worn.delete(c);
          else a *= 0.35 + 0.65 * u * u;
        }
        buckets[Math.min(levels - 1, Math.floor(a * levels))].push(x, y);
      }
      buckets.forEach((pts, k) => {
        if (!pts.length) return;
        ctx.fillStyle = `rgba(255,255,255,${((k + 1) / levels).toFixed(3)})`;
        ctx.beginPath();
        for (let i = 0; i < pts.length; i += 2) { ctx.moveTo(pts[i] + r, pts[i + 1]); ctx.arc(pts[i], pts[i + 1], r, 0, 6.2832); }
        ctx.fill();
      });

      // loose LEDs: the new cell fades in while the previous one fades out
      for (const g of grains) {
        if (now < g.t) continue;
        const u = Math.min(1, (now - g.moved) / 220);
        const glow = Math.min(1, (now - g.t) / 600);
        const cur = g.a * u * glow, prev = g.a * (1 - u) * 1.15;
        if (prev > 0.02 && (g.pi !== g.i || g.pj !== g.j)) {
          ctx.fillStyle = `rgba(255,255,255,${Math.min(1, prev).toFixed(3)})`;
          ctx.beginPath(); ctx.arc(ox + g.pi * pitch, oy + g.pj * pitch, r, 0, 6.2832); ctx.fill();
        }
        if (cur > 0.02) {
          ctx.fillStyle = `rgba(255,255,255,${cur.toFixed(3)})`;
          ctx.beginPath(); ctx.arc(ox + g.i * pitch, oy + g.j * pitch, r, 0, 6.2832); ctx.fill();
        }
      }
    }

    if (spot) {
      // The follow-spot answers the mouse and sweeps on its own (not on the lamp
      // title, which stays steady). The automatic sweep and the erosion only run
      // when the system allows motion.
      let raf = 0, next = performance.now() + 1200, nextSpark = performance.now() + 600;
      const frame = (t) => {
        raf = 0;
        if (!manual && !reduce && !lamps) {
          const k = (t - t0) / 4200;
          sx = W * (0.5 + 0.42 * Math.sin(k));
          sy = H * (0.45 + 0.18 * Math.sin(k * 1.6));
        }
        if (!reduce) {
          const waiting = lamps && revealAt === Infinity;   // the intro loader is still on
          if (!waiting && t > next && grains.length < (lamps ? 60 : 16)) { loosen(t); next = t + (lamps ? rand(200, 550) : rand(700, 1600)); }
          if (!waiting && lamps && t > nextSpark && sparks.length < 90) { spark(t); nextSpark = t + rand(50, 220); }
          advance(t);
        }
        draw(t);
        if (!reduce || manual) raf = requestAnimationFrame(frame);
      };
      if (!lamps) box.addEventListener("pointermove", (e) => {
        if (e.pointerType === "touch") return;
        const rc = canvas.getBoundingClientRect();
        manual = true; sx = e.clientX - rc.left; sy = e.clientY - rc.top;
        if (!raf) raf = requestAnimationFrame(frame);
      });
      if (!lamps) box.addEventListener("pointerleave", () => {
        manual = false; t0 = performance.now();
        if (reduce) { cancelAnimationFrame(raf); raf = 0; draw(performance.now()); }
      });
      if (lamps) {
        box.addEventListener("pointermove", (e) => {
          if (e.pointerType === "touch") return;
          const rc = canvas.getBoundingClientRect();
          hx = e.clientX - rc.left; hy = e.clientY - rc.top;
        });
        box.addEventListener("pointerleave", () => { hx = hy = null; });
      }
      if (!reduce) raf = requestAnimationFrame(frame);
    }

    let rt;
    new ResizeObserver(() => { clearTimeout(rt); rt = setTimeout(build, 80); }).observe(box);
    build();
  }

  /* Halupix-like beams: the light of a source image (small, a quarter of the
     resolution) is stretched outward from (cx, cy) in successive fainter copies
     (a zoom blur), plus a soft bloom, into the accumulation context ac. The
     copies are laid over each other, not added up: where they pile up they get
     no brighter than white. The beams die out before the edges of the frame
     instead of being cut there. */
  function zoomBeams(ac, src, rw, rh, cx, cy, B) {
    ac.imageSmoothingEnabled = true;
    ac.globalCompositeOperation = "source-over";
    ac.globalAlpha = 1;
    ac.clearRect(0, 0, rw, rh);
    ac.globalAlpha = B.bloom;
    ac.drawImage(src, 0, 0);
    for (let k = 1; k <= B.steps; k++) {
      const z = 1 + k * B.stretch;
      ac.globalAlpha = B.strength * Math.pow(B.decay, k);
      ac.drawImage(src, cx * (1 - z), cy * (1 - z), rw * z, rh * z);
    }
    ac.globalAlpha = 1;
    ac.globalCompositeOperation = "destination-in";
    for (const [x1, y1] of [[rw, 0], [0, rh]]) {
      const g = ac.createLinearGradient(0, 0, x1, y1), f = B.fade;
      g.addColorStop(0, "rgba(0,0,0,0)");
      g.addColorStop(f, "rgba(0,0,0,1)");
      g.addColorStop(1 - f, "rgba(0,0,0,1)");
      g.addColorStop(1, "rgba(0,0,0,0)");
      ac.fillStyle = g;
      ac.fillRect(0, 0, rw, rh);
    }
    ac.globalCompositeOperation = "source-over";
  }

  /* ------------------------------------------------------------------
     Page titles (About us, Equipment, Contact): the words in solid white.
     Under the mouse, the letters throw Halupix-like beams, like the lamp
     title of the home page. The canvas spills past the title box (CSS) so
     the beams have room to fade out.

     data-lines="About us"   data-lines-fr="Qui sommes-nous"
  ------------------------------------------------------------------ */
  function Glow(canvas) {
    const ds = canvas.dataset, box = canvas.parentElement, ctx = canvas.getContext("2d");
    // mix: the beams go on at that fraction, so they stay see-through
    // many close copies: laid over each other, fewer copies further apart show as steps
    const B = { scale: 4, steps: 30, stretch: 0.013, decay: 0.935, strength: 0.2, bloom: 0.25, fade: 0.12, reach: 110, mix: 0.55 };
    let W, H, dpr, M, text, half, hc, src, sc, acc, ac, rw, rh, cx, cy;
    let hx = null, hy = null, lastX = 0, lastY = 0, amt = 0, raf = 0, last = 0;

    function build() {
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      const bw = box.clientWidth, bh = box.clientHeight;
      W = canvas.clientWidth; H = canvas.clientHeight;
      M = (W - bw) / 2;    // how far the canvas spills past the title box, on each side
      canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
      const word = (fr && ds.linesFr) || ds.lines;
      // the largest size whose ink fits the title box
      const o = document.createElement("canvas").getContext("2d");
      let fs = 200, m;
      const fit = () => { o.font = `500 ${fs}px Geist`; m = o.measureText(word); };
      fit();
      while (fs > 10 && (m.actualBoundingBoxLeft + m.actualBoundingBoxRight > bw
        || m.actualBoundingBoxAscent + m.actualBoundingBoxDescent > bh)) { fs -= 1; fit(); }
      const inkH = m.actualBoundingBoxAscent + m.actualBoundingBoxDescent;
      const x = M + m.actualBoundingBoxLeft, y = (H - inkH) / 2 + m.actualBoundingBoxAscent;
      // the words, sharp, once
      text = document.createElement("canvas");
      text.width = canvas.width; text.height = canvas.height;
      const t = text.getContext("2d");
      t.setTransform(dpr, 0, 0, dpr, 0, 0);
      t.font = `500 ${fs}px Geist`; t.fillStyle = "#fff"; t.textBaseline = "alphabetic";
      t.fillText(word, x, y);
      rw = Math.max(1, Math.round(canvas.width / B.scale)); rh = Math.max(1, Math.round(canvas.height / B.scale));
      const mk = () => { const c = document.createElement("canvas"); c.width = rw; c.height = rh; return c; };
      src = mk(); sc = src.getContext("2d"); acc = mk(); ac = acc.getContext("2d");
      // the letters are shrunk in two halves: softer, and no stroke lost between samples
      half = document.createElement("canvas");
      half.width = Math.max(1, Math.round(canvas.width / 2)); half.height = Math.max(1, Math.round(canvas.height / 2));
      hc = half.getContext("2d");
      hc.drawImage(text, 0, 0, half.width, half.height);
      // the beams leave from the middle of the words
      cx = (M + (m.actualBoundingBoxRight - m.actualBoundingBoxLeft) / 2 + m.actualBoundingBoxLeft) * dpr / B.scale;
      cy = (H / 2) * dpr / B.scale;
      paint();
    }

    function paint() {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(text, 0, 0);
      if (amt < 0.005) return;
      // the letters near the mouse feed the beams
      sc.globalCompositeOperation = "source-over";
      sc.clearRect(0, 0, rw, rh);
      sc.drawImage(half, 0, 0, rw, rh);
      sc.globalCompositeOperation = "destination-in";
      const f = dpr / B.scale, px = (hx ?? lastX) * f, py = (hy ?? lastY) * f, r = B.reach * f;
      const g = sc.createRadialGradient(px, py, 0, px, py, r);
      g.addColorStop(0, `rgba(0,0,0,${amt})`);
      g.addColorStop(0.5, `rgba(0,0,0,${amt * 0.55})`);
      g.addColorStop(1, "rgba(0,0,0,0)");
      sc.fillStyle = g;
      sc.fillRect(0, 0, rw, rh);
      sc.globalCompositeOperation = "source-over";
      zoomBeams(ac, src, rw, rh, cx, cy, B);
      ctx.globalCompositeOperation = "lighter";
      ctx.globalAlpha = B.mix;
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(acc, 0, 0, canvas.width, canvas.height);
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = "source-over";
    }

    // the beams come up fast under the mouse and fade out slowly after it leaves
    const frame = (now) => {
      raf = 0;
      const dt = last ? Math.min(100, now - last) : 16;
      last = now;
      const want = hx === null ? 0 : 1;
      amt += (want - amt) * (1 - Math.exp(-dt / (want > amt ? 120 : 700)));
      paint();
      if (hx !== null || amt > 0.005) raf = requestAnimationFrame(frame);
      else { amt = 0; last = 0; paint(); }
    };
    const wake = () => { if (!raf) raf = requestAnimationFrame(frame); };
    if (!reduce) {
      box.addEventListener("pointermove", (e) => {
        if (e.pointerType === "touch") return;
        const rc = canvas.getBoundingClientRect();
        hx = lastX = e.clientX - rc.left; hy = lastY = e.clientY - rc.top;
        wake();
      });
      box.addEventListener("pointerleave", () => { hx = hy = null; wake(); });
    }
    let rt;
    new ResizeObserver(() => { clearTimeout(rt); rt = setTimeout(build, 80); }).observe(box);
    build();
  }

  // width of a vertical stroke of Geist 500 at a given size, measured on the ink of an "I"
  function stemWidth(fs) {
    const S = 4, s = Math.ceil(fs * 1.4 * S);
    const c = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
    c.canvas.width = s; c.canvas.height = Math.ceil(fs * 1.2 * S);
    c.setTransform(S, 0, 0, S, 0, 0);
    c.font = `500 ${fs}px Geist`;
    c.fillStyle = "#fff";
    c.textBaseline = "alphabetic";
    c.fillText("I", fs * 0.2, fs);
    const row = c.getImageData(0, Math.round(fs * 0.65 * S), s, 1).data;
    let ink = 0;
    for (let x = 0; x < s; x++) ink += row[x * 4 + 3] / 255;
    return ink / S;
  }

  /* ------------------------------------------------------------------
     Home: selected photos fade slowly one into the next behind the title.
  ------------------------------------------------------------------ */
  const heroBg = document.querySelector(".hero-bg");
  if (heroBg && window.HERO && window.HERO.length) {
    const H = window.HERO;
    heroBg.innerHTML = H.map((h, i) => `<img src="${h.src}" alt="" ${i ? 'loading="lazy"' : ""} decoding="async">`).join("");
    const imgs = heroBg.querySelectorAll("img");
    let cur = 0;
    imgs[0].classList.add("on");
    if (!reduce && imgs.length > 1) {
      setInterval(() => {
        imgs[cur].classList.remove("on");
        cur = (cur + 1) % imgs.length;
        imgs[cur].classList.add("on");
      }, 6000);
    }
  }

  const leds = document.querySelectorAll("canvas.led"), glows = document.querySelectorAll("canvas.glow");
  if (leds.length || glows.length) {
    (document.fonts ? document.fonts.load("500 100px Geist") : Promise.resolve())
      .catch(() => {})
      .then(() => { leds.forEach(LED); glows.forEach(Glow); });
  }

  /* ------------------------------------------------------------------
     Works : years on the left, wall of images in the middle, and one
     panel on the right that describes only the project under the mouse.
  ------------------------------------------------------------------ */
  const works = document.querySelector(".works");
  const panel = document.querySelector(".panel");
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  const place = (p) => { const f = p.facts; return f.Event || f["Événement"] || f.Location || f.Place || f.Lieu || f.Type || ""; };

  // the wall shows one tile per prestation: its cover (first file; for a video, its first frame)
  const stills = (p) => {
    const m = p.media[0];
    return m ? [m.type === "video" ? { ...m, type: "image", src: m.poster } : m] : [];
  };

  if (works) {
    const years = [...new Set(P.map((p) => p.year))];
    works.innerHTML = years.map((y) => `<div class="year-row">
        <span class="year mono">${y}</span>
        <div class="tiles">${P.filter((p) => p.year === y).map((p) => stills(p).map((m, k) => `
          <a class="tile${k ? " extra" : ""}" href="${link(p.slug)}" data-slug="${p.slug}"${k ? ' tabindex="-1" aria-hidden="true"' : ""}>
            <div class="frame marked"><i class="mk"></i><img src="${m.thumb}" alt="${k ? "" : esc(p.title)}" loading="lazy" decoding="async"></div>
            ${k ? "" : `<div class="cap"><span class="t">${esc(p.title)}</span><span class="mono">${esc(place(p))}</span></div>`}
          </a>`).join("")).join("")}
        </div>
      </div>`).join("");

    const counter = document.querySelector("[data-count]");
    if (counter) counter.textContent = T.projects(P.length);

    const empty = panel && panel.querySelector(".panel-empty");
    const info = panel && panel.querySelector(".panel-info");
    let leaveTimer;

    const count = (p) => {
      const n = p.media.filter((m) => m.type === "image").length, v = p.media.length - n;
      return [n && T.photos(n), v && T.videos(v)].filter(Boolean).join(", ");
    };
    const show = (slug) => {
      clearTimeout(leaveTimer);
      const p = P.find((x) => x.slug === slug);
      works.classList.add("hovering");
      works.querySelectorAll(".tile").forEach((el) => el.classList.toggle("on", el.dataset.slug === slug));
      if (!panel || !p) return;
      const facts = Object.entries(p.facts);
      info.innerHTML = `
        <span class="mono">${when(p)}</span>
        <h3>${esc(p.title)}</h3>
        ${facts.length ? `<dl class="facts">${facts.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join("")}</dl>` : ""}
        ${p.intent ? `<p class="clamp">${esc(p.intent.split(/\n{2,}/)[0])}</p>` : ""}
        <span class="mono">${count(p)}. ${T.open}</span>`;
      empty.hidden = true; info.hidden = false;
    };
    const clear = () => {
      leaveTimer = setTimeout(() => {
        works.classList.remove("hovering");
        works.querySelectorAll(".tile.on").forEach((el) => el.classList.remove("on"));
        if (panel) { empty.hidden = false; info.hidden = true; }
      }, 60);
    };
    works.querySelectorAll(".tile").forEach((el) => {
      el.addEventListener("pointerenter", () => show(el.dataset.slug));
      el.addEventListener("pointerleave", clear);
      el.addEventListener("focus", () => show(el.dataset.slug));
      el.addEventListener("blur", clear);
    });
  }

  /* ------------------------------------------------------------------
     Project page
  ------------------------------------------------------------------ */
  const mediaEl = (m, cls, eager) => m.type === "video"
    ? `<video class="${cls}" src="${m.src}" poster="${m.poster}" muted loop playsinline preload="${eager ? "auto" : "none"}"></video>`
    : `<img class="${cls}" src="${m.src}" alt="" ${eager ? "" : 'loading="lazy"'} decoding="async">`;

  /* Carousel: one photo at a time, swipe or arrows, thumbnails below.
     It moves on its own every few seconds until the visitor touches it. */
  function carousel(root, media) {
    const track = root.querySelector(".car-track");
    const thumbs = root.querySelector(".car-thumbs");
    const count = root.querySelector(".car-count");
    const full = root.querySelector(".car-full");
    const n = media.length;
    const pad = (x) => String(x).padStart(2, "0");
    track.innerHTML = media.map((m, k) =>
      `<figure class="car-slide" role="group" aria-roledescription="slide" aria-label="${k + 1} / ${n}">
        <div class="car-pic" style="--r:${m.w && m.h ? m.w / m.h : 1.5}">${mediaEl(m, "", k < 2)}${m.credit
          ? `<figcaption class="credit mono">© ${esc(m.credit)}</figcaption>` : ""}</div>
      </figure>`).join("");
    thumbs.innerHTML = n > 1 ? media.map((m, k) =>
      `<button type="button" aria-label="${T.photo} ${k + 1}"><img src="${m.thumb || m.poster}" alt="" loading="lazy" decoding="async"></button>`).join("") : "";
    root.classList.toggle("single", n < 2);
    let cur = -1, auto = 0;

    const mark = (i) => {
      if (i === cur) return;
      cur = i;
      count.textContent = `${pad(i + 1)} / ${pad(n)}`;
      [...thumbs.children].forEach((b, k) => {
        b.classList.toggle("on", k === i);
        if (k === i) b.setAttribute("aria-current", "true"); else b.removeAttribute("aria-current");
      });
      // only the video on screen plays
      track.querySelectorAll("video").forEach((v, k) => {
        if (v.closest(".car-slide") === track.children[i]) v.play().catch(() => {});
        else v.pause();
      });
      const b = thumbs.children[i];
      if (b) thumbs.scrollTo({ left: b.offsetLeft - (thumbs.clientWidth - b.offsetWidth) / 2, behavior: reduce ? "auto" : "smooth" });
    };
    const go = (i) => {
      i = (i + n) % n;
      const jump = Math.abs(i - cur) > 1; // wrapping around or far thumbnail: no long rewind
      track.scrollTo({ left: i * track.clientWidth, behavior: reduce || jump ? "auto" : "smooth" });
      mark(i);
    };
    const stop = () => { clearInterval(auto); auto = 0; };
    const user = (fn) => (e) => { stop(); fn(e); };

    root.querySelector(".prev").addEventListener("click", user(() => go(cur - 1)));
    root.querySelector(".next").addEventListener("click", user(() => go(cur + 1)));
    thumbs.addEventListener("click", user((e) => {
      const b = e.target.closest("button");
      if (b) go([...thumbs.children].indexOf(b));
    }));
    ["pointerdown", "wheel", "touchstart"].forEach((ev) => track.addEventListener(ev, stop, { passive: true }));
    document.addEventListener("keydown", (e) => {
      if (n < 2 || e.target.closest("input, textarea, select") || e.altKey || e.metaKey || e.ctrlKey) return;
      if (e.key === "ArrowLeft") { stop(); go(cur - 1); }
      if (e.key === "ArrowRight") { stop(); go(cur + 1); }
    });

    // follow swipes and native scrolling
    let raf = 0;
    track.addEventListener("scroll", () => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        mark(Math.min(n - 1, Math.max(0, Math.round(track.scrollLeft / track.clientWidth))));
      });
    }, { passive: true });
    // keep the current photo in place when the size changes (rotation, fullscreen)
    new ResizeObserver(() => { track.scrollLeft = cur * track.clientWidth; }).observe(track);

    if (full && document.fullscreenEnabled && root.requestFullscreen) {
      full.addEventListener("click", user(() => document.fullscreenElement ? document.exitFullscreen() : root.requestFullscreen()));
      document.addEventListener("fullscreenchange", () => {
        full.textContent = document.fullscreenElement === root ? T.exitFull : T.full;
      });
    } else if (full) full.hidden = true;

    mark(0);
    if (n > 1 && !reduce) {
      auto = setInterval(() => {
        if (document.hidden || root.matches(":hover")) return;
        go(cur + 1);
      }, 5000);
    }
  }

  const paras = (s) => s.split(/\n{2,}/).map((x) => `<p>${esc(x)}</p>`).join("");

  const proj = document.querySelector("[data-project]");
  if (proj && P.length) {
    const slug = new URLSearchParams(location.search).get("p") || P[0].slug;
    const i = Math.max(0, P.findIndex((p) => p.slug === slug));
    const p = P[i];
    document.title = p.title + " — Paralläxe";
    carousel(proj.querySelector(".carousel"), p.media);
    proj.querySelector("h1").textContent = p.title;
    proj.querySelector(".facts").innerHTML = [[p.month ? T.date : T.year, when(p)], ...Object.entries(p.facts)].map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join("");
    const body = proj.querySelector(".project-body");
    body.innerHTML = p.intent ? `<section><h2>${T.intent}</h2>${paras(p.intent)}</section>` : "";
    body.hidden = !p.intent;
    const older = P[i + 1], newer = P[i - 1];
    proj.querySelector("[data-newer]").innerHTML = newer ? `<a href="${link(newer.slug)}">${esc(newer.title)}</a>` : "";
    proj.querySelector("[data-older]").innerHTML = older ? `<a href="${link(older.slug)}">${esc(older.title)}</a>` : `<a href="index.html${fr ? "?lang=fr" : ""}#works">${T.all}</a>`;
  }
})();
