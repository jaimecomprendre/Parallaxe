/* Intro: the Paralläxe loader (the word drawn by two lights, then turning).
   Shown over the page on the first page of a visit (once per tab), played once
   until the word is formed, then faded out. A click or a key skips it. Not shown
   when the system asks for reduced motion, nor with ?nointro in the address.
   Loaded as the first element of <body>, so it covers the page before it paints.

   On the home page the word lands exactly on the lamp title (same width, same
   baseline): the black falls away around it, then the lamps strike up while the
   loader's word fades, as if it became the lamps. main.js waits for the
   "parallaxe:intro" event before lighting them. */
(function () {
  let seen = false;
  try { seen = sessionStorage.getItem("parallaxe-intro") === "1"; sessionStorage.setItem("parallaxe-intro", "1"); } catch (e) {}
  if (seen || /[?&]nointro\b/.test(location.search) || matchMedia("(prefers-reduced-motion: reduce)").matches) return;

  const box = document.createElement("div");
  box.className = "loader";
  box.setAttribute("aria-hidden", "true");
  box.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1280 720" role="img" aria-label="Parallaxe"><g fill="currentColor"><g id="left"><path d="M80 -150V530H158L160 410L148 416Q168 478 214.5 510.0Q261 542 322 542Q401 542 451.5 503.0Q502 464 526.0 401.0Q550 338 550 265Q550 192 526.0 129.0Q502 66 451.5 27.0Q401 -12 322 -12Q281 -12 245.5 2.0Q210 16 185.5 41.0Q161 66 152 100L164 114V-150ZM314 68Q383 68 422.5 120.0Q462 172 462 265Q462 358 422.5 410.0Q383 462 314 462Q268 462 234.5 440.0Q201 418 182.5 374.0Q164 330 164 265Q164 200 182.0 156.0Q200 112 234.0 90.0Q268 68 314 68Z" transform="translate(-468 410) scale(0.12 -0.12)"/><path d="M230 -12Q180 -12 140.0 6.0Q100 24 77.0 56.5Q54 89 54 132Q54 200 94.5 237.5Q135 275 222 292L400 328Q400 396 369.5 429.0Q339 462 282 462Q227 462 196.0 437.5Q165 413 153 367L64 374Q79 449 135.5 495.5Q192 542 282 542Q378 542 431.0 484.5Q484 427 484 326V106Q484 88 492.0 81.0Q500 74 516 74H550V0Q544 -1 531.0 -1.5Q518 -2 506 -2Q472 -2 448.5 9.0Q425 20 413.0 44.5Q401 69 400 108H416Q409 74 382.5 46.5Q356 19 316.0 3.5Q276 -12 230 -12ZM238 62Q292 62 328.0 80.5Q364 99 382.0 132.5Q400 166 400 210V256L238 224Q184 214 163.0 193.5Q142 173 142 140Q142 103 167.5 82.5Q193 62 238 62Z" transform="translate(-396 410) scale(0.12 -0.12)"/><path d="M90 0V74H269L228 34V497L269 456H90V530H298L306 388L298 394Q306 463 340.0 496.5Q374 530 431 530H540V454H432Q393 454 366.5 438.5Q340 423 326.0 393.5Q312 364 312 320V34L272 74H480V0Z" transform="translate(-324 410) scale(0.12 -0.12)"/><path d="M230 -12Q180 -12 140.0 6.0Q100 24 77.0 56.5Q54 89 54 132Q54 200 94.5 237.5Q135 275 222 292L400 328Q400 396 369.5 429.0Q339 462 282 462Q227 462 196.0 437.5Q165 413 153 367L64 374Q79 449 135.5 495.5Q192 542 282 542Q378 542 431.0 484.5Q484 427 484 326V106Q484 88 492.0 81.0Q500 74 516 74H550V0Q544 -1 531.0 -1.5Q518 -2 506 -2Q472 -2 448.5 9.0Q425 20 413.0 44.5Q401 69 400 108H416Q409 74 382.5 46.5Q356 19 316.0 3.5Q276 -12 230 -12ZM238 62Q292 62 328.0 80.5Q364 99 382.0 132.5Q400 166 400 210V256L238 224Q184 214 163.0 193.5Q142 173 142 140Q142 103 167.5 82.5Q193 62 238 62Z" transform="translate(-252 410) scale(0.12 -0.12)"/><path d="M273 30V568Q273 600 255.0 618.0Q237 636 205 636H80V710H209Q282 710 319.5 672.5Q357 635 357 562V30ZM60 0V74H540V0Z" transform="translate(-180 410) scale(0.12 -0.12)"/><path d="M273 30V568Q273 600 255.0 618.0Q237 636 205 636H80V710H209Q282 710 319.5 672.5Q357 635 357 562V30ZM60 0V74H540V0Z" transform="translate(-108 410) scale(0.12 -0.12)"/></g><g id="right"><path d="M54 0 249 272 64 530H162L301 330L437 530H537L353 270L546 0H448L301 214L154 0Z" transform="translate(36 410) scale(0.12 -0.12)"/><path d="M306 -12Q231 -12 176.5 22.0Q122 56 92.5 118.5Q63 181 63 265Q63 349 92.5 411.0Q122 473 175.5 507.5Q229 542 302 542Q371 542 424.0 509.5Q477 477 507.0 415.0Q537 353 537 264V239H151Q156 154 196.5 111.0Q237 68 306 68Q358 68 391.5 92.5Q425 117 438 157L528 150Q507 79 448.5 33.5Q390 -12 306 -12ZM151 313H445Q439 390 400.0 426.0Q361 462 302 462Q241 462 201.5 424.5Q162 387 151 313Z" transform="translate(108 410) scale(0.12 -0.12)"/></g><g id="pivot"><path d="M230 -12Q180 -12 140.0 6.0Q100 24 77.0 56.5Q54 89 54 132Q54 200 94.5 237.5Q135 275 222 292L400 328Q400 396 369.5 429.0Q339 462 282 462Q227 462 196.0 437.5Q165 413 153 367L64 374Q79 449 135.5 495.5Q192 542 282 542Q378 542 431.0 484.5Q484 427 484 326V106Q484 88 492.0 81.0Q500 74 516 74H550V0Q544 -1 531.0 -1.5Q518 -2 506 -2Q472 -2 448.5 9.0Q425 20 413.0 44.5Q401 69 400 108H416Q409 74 382.5 46.5Q356 19 316.0 3.5Q276 -12 230 -12ZM238 62Q292 62 328.0 80.5Q364 99 382.0 132.5Q400 166 400 210V256L238 224Q184 214 163.0 193.5Q142 173 142 140Q142 103 167.5 82.5Q193 62 238 62Z" transform="translate(-36 0) scale(0.12 -0.12)"/></g><rect id="edge" rx="2.5"/><rect id="floorLeft" rx="2.5"/><rect id="floorRight" rx="2.5"/><rect id="dot1" rx="5"/><rect id="dot2" rx="5"/></g></svg>`;
  document.body.appendChild(box);
  document.documentElement.classList.add("intro");   // no scrolling under it

  const root = box.querySelector("svg"), get = (id) => root.querySelector("#" + id);
  const pivot = get("pivot"), edge = get("edge"), left = get("left"), right = get("right");
  const ease = (x) => { x = Math.max(0, Math.min(1, x)); return x * x * (3 - 2 * x); };
  const cues = [[1.3, 1, 1], [1.35, 0, 0], [1.3833333333333333, 0, 1], [1.4166666666666667, 0, 0], [1.45, 1, 0], [1.4833333333333334, 0, 0], [1.5166666666666666, 0, 1], [1.55, 0, 0], [1.75, 1, 1], [1.9666666666666666, 0, 1], [2.0, 0, 0], [2.033333333333333, 1, 0], [2.066666666666667, 0, 0], [2.1, 1, 1], [2.1333333333333333, 0, 0], [2.1666666666666665, 0, 1], [2.2, 0, 0], [2.2333333333333334, 1, 0], [2.2666666666666666, 0, 0], [2.466666666666667, 1, 1]];
  function lights(t) { let state = [1, 1]; for (const [at, l, r] of cues) { if (t + 1e-8 < at) break; state = [l, r]; } return state; }
  function rect(el, x, y, w, h) { for (const [k, v] of Object.entries({ x, y, width: w, height: h })) el.setAttribute(k, v); }
  function render(t){
 const draw=ease(t/1.05),levels=lights(t),contact=t>=1.05?1:0,turn=ease((t-2.55)/1.8),arrival=ease((t-4.45)/1.05),angle=turn*Math.PI/2;
 const sy=Math.max(.075,Math.sin(angle)),cx=640+144*arrival,blend=ease(turn/.22),ground=contact*(1-blend);
 pivot.setAttribute('transform',`translate(${cx} 410) scale(1 ${sy})`);pivot.style.opacity=blend;
 rect(edge,cx-30,405,60,5);edge.style.opacity=Math.min(...levels)*ground;
 rect(get('floorLeft'),cx-30,405,30,5);get('floorLeft').style.opacity=levels[0]*(1-levels[1])*ground;
 rect(get('floorRight'),cx,405,30,5);get('floorRight').style.opacity=levels[1]*(1-levels[0])*ground;
 const bottom=410-65.04*sy-(10+8*turn),fullH=10+300*Math.cos(angle),h=fullH*draw,top=bottom-fullH;
 for(let i=1;i<=2;i++){const dot=get('dot'+i);rect(dot,cx+(i===1?-24:14),top,10,h);dot.setAttribute('fill','#fff');dot.style.opacity=draw>0?levels[i-1]:0}
 left.setAttribute('transform',`translate(${cx-90*(1-arrival)} 0)`);right.setAttribute('transform',`translate(${cx+90*(1-arrival)} 0)`);left.style.opacity=right.style.opacity=arrival;
}

  // On the home page: scale and move the loader so that its finished word covers
  // the lamp title, measured on the word as it is at the end of the animation.
  let aligned = false;
  function align(c) {
    render(FORMED);
    const word = [left, right, pivot].map((g) => g.getBoundingClientRect());
    const L = Math.min(...word.map((r) => r.left)), R = Math.max(...word.map((r) => r.right));
    const base = new DOMPoint(0, 410).matrixTransform(root.getScreenCTM()).y;   // the baseline in the drawing
    render(0);
    const svg = root.getBoundingClientRect(), cr = c.getBoundingClientRect(), b = c.inkBox;
    const s = (b.x1 - b.x0) / (R - L);
    const tx = cr.left + b.x0 - svg.left - s * (L - svg.left);
    const ty = cr.top + b.y1 - svg.top - s * (base - svg.top);   // "Paralläxe" has no descender: its bottom is its baseline
    root.style.transformOrigin = "0 0";
    root.style.transform = `translate(${tx}px, ${ty}px) scale(${s})`;
    aligned = true;
  }
  // wait (at most 1.5 s, the screen still black) for the lamp title to be laid out
  function ready(now) {
    const c = document.querySelector("canvas.led[data-lamp]");
    if (c && c.inkBox) { align(c); return true; }
    if (!c && document.readyState !== "loading") return true;   // not the home page
    return now - waitFrom > 1500;
  }

  // the word is formed at 5.5 s: hold it a moment, then hand over to the page
  const FORMED = 5.5, HOLD = 0.45;
  let start = null, waitFrom = null, done = false;
  const handOver = () => window.dispatchEvent(new Event("parallaxe:intro"));
  function finish() {
    if (done) return;
    done = true;
    document.documentElement.classList.remove("intro");
    if (aligned) {
      // the black falls away around the word, then the word gives way to the lamps
      render(FORMED);
      box.classList.add("clear");
      setTimeout(() => { handOver(); box.classList.add("out"); }, 700);
      setTimeout(() => box.remove(), 1700);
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
      if (!ready(now)) { requestAnimationFrame(tick); return; }
      start = now;
    }
    const t = (now - start) / 1000;
    render(Math.min(t, FORMED));
    if (t < FORMED + HOLD) requestAnimationFrame(tick); else finish();
  }
  render(0);
  requestAnimationFrame(tick);
  box.addEventListener("click", finish);
  window.addEventListener("keydown", finish, { once: true });
  setTimeout(finish, 10000);   // never longer than that, whatever happens
})();
