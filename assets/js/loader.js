/* Intro: the Paralläxe loader, written in Geist 500 like the lamp title.
   Two lights fall and flicker on the floor (the two dots of the ä), the a of
   the ä turns up from the floor between them while they shrink into its dots,
   then the rest of the word slides in around it.

   Shown over the page on the first page of a visit (once per tab), played once
   until the word is formed. A click or a key skips it. Not shown when the system
   asks for reduced motion, nor with ?nointro in the address. Loaded as the first
   element of <body>, so it covers the page before it paints.

   On the home page the word is written exactly where the lamp title is (same
   size, same place, from canvas.word set by main.js): the black falls away
   around it, then the lamps strike up while the loader's word fades. main.js
   waits for the "parallaxe:intro" event before lighting them. */
(function () {
  let seen = false;
  try { seen = sessionStorage.getItem("parallaxe-intro") === "1"; sessionStorage.setItem("parallaxe-intro", "1"); } catch (e) {}
  if (seen || /[?&]nointro\b/.test(location.search) || matchMedia("(prefers-reduced-motion: reduce)").matches) return;

  const NS = "http://www.w3.org/2000/svg";
  const html = document.documentElement;
  const box = document.createElement("div");
  box.className = "loader";
  box.setAttribute("aria-hidden", "true");
  const root = document.createElementNS(NS, "svg");
  box.appendChild(root);
  document.body.appendChild(box);
  html.classList.add("intro-playing");   // not "intro": that class styles the line of text on the home page
  // no scrolling under it, without hiding the scrollbar: hiding it would widen the
  // page, and the lamp title would move when it comes back
  const still = (e) => e.preventDefault();
  addEventListener("wheel", still, { passive: false });
  addEventListener("touchmove", still, { passive: false });

  const ease = (x) => { x = Math.max(0, Math.min(1, x)); return x * x * (3 - 2 * x); };
  // the two lights: [time (s), left on, right on]
  const cues = [[1.3, 1, 1], [1.35, 0, 0], [1.3833333333333333, 0, 1], [1.4166666666666667, 0, 0], [1.45, 1, 0], [1.4833333333333334, 0, 0], [1.5166666666666666, 0, 1], [1.55, 0, 0], [1.75, 1, 1], [1.9666666666666666, 0, 1], [2.0, 0, 0], [2.033333333333333, 1, 0], [2.066666666666667, 0, 0], [2.1, 1, 1], [2.1333333333333333, 0, 0], [2.1666666666666665, 0, 1], [2.2, 0, 0], [2.2333333333333334, 1, 0], [2.2666666666666666, 0, 0], [2.466666666666667, 1, 1]];
  function lights(t) { let state = [1, 1]; for (const [at, l, r] of cues) { if (t + 1e-8 < at) break; state = [l, r]; } return state; }
  const el = (tag, attrs, parent = root) => {
    const e = document.createElementNS(NS, tag);
    for (const k in attrs) e.setAttribute(k, attrs[k]);
    parent.appendChild(e);
    return e;
  };
  const rect = (e, x, y, w, h) => { e.setAttribute("x", x); e.setAttribute("y", y); e.setAttribute("width", Math.max(0, w)); e.setAttribute("height", Math.max(0, h)); };

  // the two dots of the ä in Geist: where "ä" has ink and "a" has none, in px at size fs
  function umlaut(fs) {
    const F = 200, c = document.createElement("canvas");
    c.width = 400; c.height = 320;
    const g = c.getContext("2d", { willReadFrequently: true });
    g.font = `500 ${F}px Geist`; g.fillStyle = "#fff"; g.textBaseline = "alphabetic";
    g.fillText("ä", 100, 260);
    const withDots = g.getImageData(0, 0, c.width, c.height).data;
    g.clearRect(0, 0, c.width, c.height);
    g.fillText("a", 100, 260);
    const plain = g.getImageData(0, 0, c.width, c.height).data;
    const pts = [];
    for (let y = 0; y < c.height; y++) for (let x = 0; x < c.width; x++) {
      const i = (y * c.width + x) * 4 + 3;
      if (withDots[i] > 128 && plain[i] < 40) pts.push(x, y);
    }
    if (pts.length < 8) return null;
    let mid = 0;
    for (let i = 0; i < pts.length; i += 2) mid += pts[i];
    mid /= pts.length / 2;
    const s = fs / F;
    return [(x) => x < mid, (x) => x >= mid].map((side) => {
      let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9, n = 0;
      for (let i = 0; i < pts.length; i += 2) {
        const x = pts[i], y = pts[i + 1];
        if (!side(x)) continue;
        n++; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      }
      const w = x1 - x0 + 1, h = y1 - y0 + 1;
      // round dots fill about 78% of their box, square ones all of it
      const round = n / (w * h) < 0.9;
      return { x: (x0 - 100) * s, y: (y0 - 260) * s, w: w * s, h: h * s, rx: round ? Math.min(w, h) * s / 2 : 0 };
    });
  }

  let render = null, laid = null;
  // lay the word out: on the home page where the lamp title is, elsewhere centred
  function layout(word) {
    // the size of the loader itself, not of the window: innerWidth counts the scrollbar,
    // and a drawing wider than its box would be shrunk to fit
    const W = box.clientWidth, H = box.clientHeight;
    root.textContent = "";
    laid = word && word.canvas.word;
    root.setAttribute("viewBox", `0 0 ${W} ${H}`);
    root.setAttribute("preserveAspectRatio", "none");
    const m = document.createElement("canvas").getContext("2d");
    const text = word ? word.text : "Paralläxe";
    const iA = text.indexOf("ä");
    if (iA < 0) return false;
    let fs, x0, Y;
    m.font = "500 100px Geist";
    if (word) ({ fs, x: x0, y: Y } = word);
    else {
      fs = Math.min(W * 0.72 / (m.measureText(text).width / 100), H * 0.2);
      x0 = (W - m.measureText(text).width * fs / 100) / 2;
      Y = H / 2 + fs * 0.36;
    }
    m.font = `500 ${fs}px Geist`;
    const pre = text.slice(0, iA), post = text.slice(iA + 1);
    const xA = x0 + m.measureText(pre).width, xPost = x0 + m.measureText(pre + "ä").width;
    const ma = m.measureText("a");
    const inkL = xA - ma.actualBoundingBoxLeft, inkR = xA + ma.actualBoundingBoxRight, xh = ma.actualBoundingBoxAscent;
    const dots = umlaut(fs);
    if (!dots) return false;
    const k = fs / 120;                                  // the original drawing: 120 px letters
    const cxEnd = (inkL + inkR) / 2, cxStart = x0 + m.measureText(text).width / 2;
    if (word) {   // the lamp title's canvas, on screen
      const r = word.canvas.getBoundingClientRect();
      x0 += r.left; Y += r.top;
    }
    const off = word ? word.canvas.getBoundingClientRect() : { left: 0, top: 0 };
    const X = (v) => v + off.left;                        // canvas px → screen px

    const font = { "font-family": "Geist, sans-serif", "font-weight": "500", "font-size": fs, fill: "currentColor" };
    const left = el("text", { ...font, x: x0 }); left.textContent = pre;
    const right = el("text", { ...font, x: X(xPost) }); right.textContent = post;
    const pivot = el("text", { ...font, x: X(xA) }); pivot.textContent = "a";
    [left, right, pivot].forEach((t) => t.setAttribute("y", Y));
    const edge = el("rect", { rx: 2.5 * k, fill: "currentColor" });
    const floorL = el("rect", { rx: 2.5 * k, fill: "currentColor" });
    const floorR = el("rect", { rx: 2.5 * k, fill: "currentColor" });
    const lamp = dots.map((d) => el("rect", { rx: d.rx, fill: "#fff" }));

    const aw = inkR - inkL, fh = 5 * k;
    render = (t) => {
      const draw = ease(t / 1.05), levels = lights(t), contact = t >= 1.05 ? 1 : 0;
      const turn = ease((t - 2.55) / 1.8), arrival = ease((t - 4.45) / 1.05), angle = turn * Math.PI / 2;
      const sy = Math.max(0.075, Math.sin(angle)), blend = ease(turn / 0.22), ground = contact * (1 - blend);
      const sh = (cxStart - cxEnd) * (1 - arrival);       // the ä starts in the middle of the word, then takes its place
      // the a turns up from the floor
      pivot.setAttribute("transform", `translate(${sh} ${Y}) scale(1 ${sy}) translate(0 ${-Y})`);
      pivot.style.opacity = blend;
      // the light on the floor, under each light that is on
      const fx = X(inkL) + sh;
      rect(edge, fx, Y - fh, aw, fh); edge.style.opacity = Math.min(...levels) * ground;
      rect(floorL, fx, Y - fh, aw / 2, fh); floorL.style.opacity = levels[0] * (1 - levels[1]) * ground;
      rect(floorR, fx + aw / 2, Y - fh, aw / 2, fh); floorR.style.opacity = levels[1] * (1 - levels[0]) * ground;
      // the lights: long shafts falling to the floor, then shrinking into the dots of the ä
      dots.forEach((d, i) => {
        const endBottom = Y + d.y + d.h, gapEnd = (Y - xh) - endBottom;
        const bottom = Y - xh * sy - (10 * k + (gapEnd - 10 * k) * turn);
        const full = d.h + 300 * k * Math.cos(angle);
        rect(lamp[i], X(xA + d.x) + sh, bottom - full, d.w, full * draw);
        lamp[i].style.opacity = draw > 0 ? levels[i] : 0;
      });
      // the rest of the word slides in around the ä
      left.setAttribute("transform", `translate(${sh - 90 * k * (1 - arrival)} 0)`);
      right.setAttribute("transform", `translate(${sh + 90 * k * (1 - arrival)} 0)`);
      left.style.opacity = right.style.opacity = arrival;
    };
    render(0);
    return true;
  }

  // wait (the screen black) for the font, and on the home page for the lamp title
  let fontReady = false;
  (document.fonts ? document.fonts.load("500 100px Geist") : Promise.resolve()).then(() => { fontReady = true; }, () => { fontReady = true; });
  // the lamp title laid out again (a resize…): the word follows it
  function follow(t) {
    const c = mode === "home" && document.querySelector("canvas.led[data-lamp]");
    if (c && c.word && c.word !== laid && layout({ ...c.word, canvas: c })) render(t);
  }
  function ready(now) {
    if (!fontReady && now - waitFrom < 2500) return false;
    const c = document.querySelector("canvas.led[data-lamp]");
    if (c && c.word) return layout({ ...c.word, canvas: c }) ? "home" : "none";
    if (c && now - waitFrom < 2500) return false;
    if (!c && document.readyState === "loading" && now - waitFrom < 2500) return false;
    return layout(null) ? "page" : "none";
  }

  // the word is formed at 5.5 s: hold it a moment, then hand over to the page
  const FORMED = 5.5, HOLD = 0.45;
  let start = null, waitFrom = null, mode = null, done = false;
  const handOver = () => window.dispatchEvent(new Event("parallaxe:intro"));
  function finish() {
    if (done) return;
    done = true;
    html.classList.remove("intro-playing");
    removeEventListener("wheel", still);
    removeEventListener("touchmove", still);
    if (mode === "home") {
      // the black falls away around the word; meanwhile the word hands over to the same
      // word in squares on the lamp grid (main.js), which then breaks up into the lamps
      follow(FORMED);
      render(FORMED);
      box.classList.add("clear");
      setTimeout(() => { follow(FORMED); handOver(); box.classList.add("out"); }, 450);
      setTimeout(() => box.remove(), 1200);   // once the black has fully gone (style.css: 1.1 s)
    } else {
      handOver();
      box.classList.add("out");
      setTimeout(() => box.remove(), 800);
    }
  }
  function tick(now) {
    if (done) return;
    if (start === null) {
      if (waitFrom === null) waitFrom = now;
      mode = ready(now);
      if (!mode) { requestAnimationFrame(tick); return; }
      if (mode === "none") return finish();
      start = now;
    }
    const t = (now - start) / 1000;
    follow(Math.min(t, FORMED));
    render(Math.min(t, FORMED));
    if (t < FORMED + HOLD) requestAnimationFrame(tick); else finish();
  }
  requestAnimationFrame(tick);
  box.addEventListener("click", finish);
  window.addEventListener("keydown", finish, { once: true });
  setTimeout(finish, 12000);   // never longer than that, whatever happens
})();
