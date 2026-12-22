/* Formulaire de contact du site Paralläxe : reçoit le formulaire de contact.html
   et l'envoie par e-mail, pièces jointes comprises, depuis le compte Google qui
   déploie ce script. Installation : voir le README, « Formulaire de contact ».

   Le site envoie un JSON : { name, email, subject, message, files: [{ name, type, data (base64) }],
   website (champ piège, vide pour un humain), elapsed (ms passées sur la page) }. */

const TO = "contact.parallaxe.fr@gmail.com";
const MAX_BYTES = 20 * 1024 * 1024;   // pièces jointes : 20 Mo en tout (Gmail en accepte 25)
const MAX_FILES = 10;

function doPost(e) {
  try {
    const d = JSON.parse(e.postData.contents);
    // robots : le champ piège est rempli, ou le formulaire est envoyé en moins de 3 secondes
    if (d.website || (d.elapsed && d.elapsed < 3000)) return reply({ ok: true });

    const clip = (v, n) => String(v || "").trim().slice(0, n);
    const name = clip(d.name, 200), email = clip(d.email, 200);
    const subject = clip(d.subject, 200).replace(/[\r\n]+/g, " ");
    const message = clip(d.message, 20000);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !message) return reply({ ok: false, error: "invalid" });

    let total = 0;
    const files = (d.files || []).slice(0, MAX_FILES).map((f) => {
      const bytes = Utilities.base64Decode(String(f.data || ""));
      total += bytes.length;
      return Utilities.newBlob(bytes, f.type || "application/octet-stream", clip(f.name, 150) || "piece-jointe");
    });
    if (total > MAX_BYTES) return reply({ ok: false, error: "too_big" });

    MailApp.sendEmail({
      to: TO,
      replyTo: email,
      name: "Site Paralläxe",
      subject: "[Site] " + (subject || "Message de " + (name || email)),
      body: "De : " + (name || "—") + " <" + email + ">\n"
        + "Objet : " + (subject || "—") + "\n"
        + (files.length ? "Pièces jointes : " + files.length + "\n" : "")
        + "\n" + message + "\n\n— Envoyé depuis le formulaire de contact du site. Répondre à ce mail répond à l'expéditeur.",
      attachments: files,
    });
    return reply({ ok: true });
  } catch (err) {
    console.error(err);
    return reply({ ok: false, error: "server" });
  }
}

// ouvrir l'adresse du script dans un navigateur affiche ceci : c'est le signe que le déploiement marche
function doGet() {
  return ContentService.createTextOutput("Formulaire de contact Paralläxe : en service.");
}

function reply(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

// à lancer une fois depuis l'éditeur (bouton « Exécuter ») : autorise l'envoi d'e-mails et envoie un test
function test() {
  MailApp.sendEmail(TO, "[Site] Test du formulaire", "Le formulaire de contact peut envoyer des e-mails.");
}
