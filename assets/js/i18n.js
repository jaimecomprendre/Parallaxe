// French version. The site is written in English; this file holds the French
// texts. Static page texts use data-fr attributes in the HTML.
window.FR = {
  ui: {
    projects: (n) => n + " prestation" + (n > 1 ? "s" : ""),
    photos: (n) => n + " photo" + (n > 1 ? "s" : ""),
    videos: (n) => n + " vidéo" + (n > 1 ? "s" : ""),
    open: "Cliquez pour ouvrir la prestation",
    year: "Année",
    date: "Date",
    intent: "La soirée",
    all: "Toutes les prestations",
    photo: "Photo",
    full: "Plein écran",
    exitFull: "Quitter le plein écran",
  },
  projects: {},  // traductions éventuelles des prestations, par slug : { title, facts, intent },
};

// Current language: ?lang=fr|en in the address wins, then the visitor's last choice.
window.LANG = (function () {
  const q = new URLSearchParams(location.search).get("lang");
  let l = q === "fr" || q === "en" ? q : null;
  try {
    if (l) localStorage.setItem("lang", l);
    else l = localStorage.getItem("lang");
  } catch (e) {}
  return l === "fr" ? "fr" : "en";
})();

// Projects in the current language (same shape as PROJECTS)
if (window.LANG === "fr" && window.PROJECTS) {
  window.PROJECTS = window.PROJECTS.map((p) => {
    const f = window.FR.projects[p.slug];
    return f ? { ...p, title: f.title || p.title, facts: f.facts || p.facts, intent: f.intent !== undefined ? f.intent : p.intent } : p;
  });
}
