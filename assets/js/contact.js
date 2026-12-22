/* Formulaire de contact : envoyé au script Google (tools/contact-form.gs) dont
   l'adresse est dans data-endpoint (mise à la publication depuis la variable
   CONTACT_FORM_URL). Les pièces jointes partent en base64 dans le même envoi.
   Sans adresse (aperçu local), le formulaire ouvre la messagerie à la place. */
(function () {
  const form = document.querySelector(".contact-form");
  if (!form) return;
  const fr = window.LANG === "fr";
  const L = fr ? {
    sending: "Envoi…", sent: "Merci, votre message est bien parti. Nous vous répondons vite.",
    failed: "L'envoi a échoué. Réessayez, ou écrivez-nous sur Instagram.",
    invalid: "Vérifiez votre adresse e-mail et votre message.",
    tooBig: (mb) => `Les pièces jointes dépassent ${mb} Mo au total.`, tooMany: (n) => `${n} pièces jointes au plus.`,
    files: (n, mb) => `${n} fichier${n > 1 ? "s" : ""}, ${mb} Mo`, mail: "Votre messagerie s'ouvre : les pièces jointes sont à ajouter à la main.",
  } : {
    sending: "Sending…", sent: "Thank you, your message is on its way. We will get back to you soon.",
    failed: "Sending failed. Please try again, or message us on Instagram.",
    invalid: "Please check your email address and your message.",
    tooBig: (mb) => `The attachments exceed ${mb} MB in total.`, tooMany: (n) => `${n} attachments at most.`,
    files: (n, mb) => `${n} file${n > 1 ? "s" : ""}, ${mb} MB`, mail: "Your mail app is opening: please attach the files there.",
  };
  const MAX_MB = 20, MAX_FILES = 10;
  const endpoint = form.dataset.endpoint;
  const msg = form.querySelector(".cf-msg");
  const input = form.querySelector('input[type="file"]');
  const list = form.querySelector(".cf-files");
  const button = form.querySelector('button[type="submit"]');
  const opened = Date.now();
  const say = (t, err) => { msg.textContent = t; msg.classList.toggle("err", !!err); };
  const mb = (n) => (n / 1048576).toFixed(n < 1048576 ? 2 : 1);

  const check = () => {
    const fs = [...input.files], total = fs.reduce((a, f) => a + f.size, 0);
    list.textContent = fs.length ? L.files(fs.length, mb(total)) : "";
    if (fs.length > MAX_FILES) return L.tooMany(MAX_FILES);
    if (total > MAX_MB * 1048576) return L.tooBig(MAX_MB);
    return "";
  };
  input.addEventListener("change", () => { const e = check(); say(e, !!e); });

  const base64 = (file) => new Promise((ok, ko) => {
    const r = new FileReader();
    r.onload = () => ok(String(r.result).split(",")[1] || "");
    r.onerror = () => ko(r.error);
    r.readAsDataURL(file);
  });

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const err = check();
    if (err) return say(err, true);
    const v = (n) => (form.elements[n] ? form.elements[n].value : "").trim();

    if (!endpoint) {   // no script yet: the visitor's own mail app, without the attachments
      const body = `${v("message")}\n\n${v("name")}`;
      location.href = `mailto:${form.dataset.mail}?subject=${encodeURIComponent(v("subject"))}&body=${encodeURIComponent(body)}`;
      return say(L.mail);
    }

    button.disabled = true;
    say(L.sending);
    try {
      const files = await Promise.all([...input.files].map(async (f) => ({ name: f.name, type: f.type, data: await base64(f) })));
      // a plain-text body: the browser sends it to Google without asking first (no CORS preflight)
      const r = await fetch(endpoint, {
        method: "POST",
        body: JSON.stringify({ name: v("name"), email: v("email"), subject: v("subject"), message: v("message"),
          website: v("website"), elapsed: Date.now() - opened, files }),
      });
      const res = await r.json();
      if (!res.ok) throw Object.assign(new Error(), { code: res.error });
      form.reset();
      list.textContent = "";
      say(L.sent);
    } catch (x) {
      say(x.code === "invalid" ? L.invalid : x.code === "too_big" ? L.tooBig(MAX_MB) : L.failed, true);
    } finally {
      button.disabled = false;
    }
  });
})();
