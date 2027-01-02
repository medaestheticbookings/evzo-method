/* EVZO, automatic guide delivery for the 7-day programme.
 * Run by GitHub Actions on a timer; replaces the old ebook-shop deliver.mjs.
 * ============================================================================
 *   1. Ask Stripe for Checkout Sessions completed in the last LOOKBACK_DAYS.
 *   2. Skip every one already listed in delivered.txt.
 *   3. Decide what the session bought from the amount paid:
 *        >= FULL_MIN    -> the whole programme: all four guides, attached.
 *        deposit band    -> a seat held: a welcome email, no guides yet.
 *      Anything else is not an EVZO course sale and is ignored.
 *   4. Email in the language of the payment link the buyer used.
 *   5. Append the session to delivered.txt; the workflow commits it.
 *
 * The repo is PUBLIC (GitHub Pages), so two rules hold:
 *   - Guides are only ever committed encrypted (encrypt-guides.mjs, AES-256-GCM).
 *     The key exists only in .dev.vars on Marco's PC and as a GitHub secret.
 *   - delivered.txt holds a salted hash of each session id, never an email
 *     address or the id itself.
 *
 * If the commit of delivered.txt ever fails after an email went out, the next
 * run would send again; Resend's Idempotency-Key (the session id) swallows that
 * repeat for 24 hours.
 *
 * Env: STRIPE_SECRET_KEY, RESEND_API_KEY, EVZO_PDF_KEY (all GitHub secrets)
 * Local dry run, sends nothing:  node deliver-course.mjs --dry-run
 */
import { readFileSync, appendFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createDecipheriv, createHash } from "node:crypto";

const HERE = dirname(fileURLToPath(import.meta.url));
const LOG = join(HERE, "delivered.txt");
const DRY = process.argv.includes("--dry-run");
const LOOKBACK_DAYS = 7;

const MAIL_FROM = "EVZO <guides@evzomethod.com>";
const SUPPORT_EMAIL = "evzomethod@outlook.com";
const SITE_URL = "https://evzomethod.com";

/* What counts as what, in cents. The deposit is EUR 50 and the programme
   EUR 497; the bands leave room to move either price without touching this. */
const FULL_MIN = 30000;          // EUR 300 and up: the whole programme
const DEPOSIT_MIN = 3000;        // EUR 30 to EUR 150: a seat held
const DEPOSIT_MAX = 15000;

/* The four guides, in the order the programme opens them. */
const GUIDES = [
  { file: "EVZO-01-klados-logariasmos.pdf",
    el: "Ενότητα 01 · Κλάδος και λογαριασμός",
    en: "Module 01 · Niche and ad account" },
  { file: "EVZO-02-diafimisi-forma.pdf",
    el: "Ενότητα 02 · Διαφήμιση και φόρμα",
    en: "Module 02 · The ad and the form" },
  { file: "EVZO-03-evresi-epixeiriseon.pdf",
    el: "Ενότητα 03 · Εύρεση επιχειρήσεων",
    en: "Module 03 · Finding businesses" },
  { file: "EVZO-04-xreosi-synergasia.pdf",
    el: "Ενότητα 04 · Χρέωση και συνεργασία",
    en: "Module 04 · Pricing and the client" }
];

/* The English payment links, by the slug at the end of their URL. Anything
   else, a link added later included, falls back to Greek: the site's default. */
const EN_LINKS = new Set(["aFa4gAahX7NQaOB8zq3ZK0m", "aFa00k9dT7NQbSF6ri3ZK0p"]);

loadDevVars();
const env = process.env;
for (const k of ["STRIPE_SECRET_KEY", "RESEND_API_KEY", "EVZO_PDF_KEY"])
  if (!env[k]) exit(`Missing ${k}.`);

const done = new Set(existsSync(LOG)
  ? readFileSync(LOG, "utf8").split("\n").map(s => s.trim()).filter(Boolean) : []);

let sent = 0, failed = 0, seen = 0;
for await (const session of completedSessions()) {
  seen++;
  const mark = hashId(session.id);
  if (done.has(mark)) continue;
  if (!isPaid(session)) continue;              // async payment, picked up once it clears

  const kind = kindOf(session);
  if (!kind) continue;                         // not an EVZO course sale

  const email = session.customer_details && session.customer_details.email;
  const name = (session.customer_details && session.customer_details.name) || "";
  if (!email) { console.error("No email on", session.id); failed++; continue; }

  try {
    const lang = await languageOf(session);
    if (DRY) {
      console.log(`[dry run] ${kind} / ${lang} / ${euro(session)} -> would email this buyer` +
                  (kind === "full" ? ` with ${GUIDES.length} guides attached` : " a welcome, no guides"));
    } else {
      if (kind === "full") await sendGuides(session.id, email, name, lang);
      else await sendWelcome(session.id, email, name, lang);
      appendFileSync(LOG, mark + "\n");
      done.add(mark);
      console.log("Delivered", kind, "for", session.id);
    }
    sent++;
  } catch (err) {
    // Leave it out of the log so the next run tries again.
    console.error("FAILED", session.id, err.message);
    failed++;
  }
}
console.log(`Done: ${seen} session(s) checked, ${sent} delivered, ${failed} failed.`);
if (failed) process.exit(1);                   // a red run in Actions, and GitHub emails Marco

/* ---- what was bought ----------------------------------------------------- */

function kindOf(s) {
  if ((s.currency || "eur").toLowerCase() !== "eur") return null;
  const cents = s.amount_total || 0;
  if (cents >= FULL_MIN) return "full";
  if (cents >= DEPOSIT_MIN && cents <= DEPOSIT_MAX) return "deposit";
  return null;
}

function euro(s) {
  return "EUR " + ((s.amount_total || 0) / 100).toFixed(2);
}

const linkCache = new Map();
async function languageOf(session) {
  if (!session.payment_link) return "el";
  if (!linkCache.has(session.payment_link)) {
    try {
      const link = await stripe("payment_links/" + encodeURIComponent(session.payment_link));
      const slug = String(link.url || "").split("/").pop();
      linkCache.set(session.payment_link, EN_LINKS.has(slug) ? "en" : "el");
    } catch {
      linkCache.set(session.payment_link, "el");
    }
  }
  return linkCache.get(session.payment_link);
}

/* ---- Stripe -------------------------------------------------------------- */

async function stripe(path) {
  const res = await fetch("https://api.stripe.com/v1/" + path, {
    headers: { Authorization: "Bearer " + env.STRIPE_SECRET_KEY }
  });
  if (!res.ok) throw new Error("Stripe " + path + " -> " + res.status + " " + await res.text());
  return res.json();
}

async function* completedSessions() {
  const since = Math.floor(Date.now() / 1000) - LOOKBACK_DAYS * 86400;
  let after = "";
  for (;;) {
    const page = await stripe(`checkout/sessions?status=complete&limit=100&created[gte]=${since}` +
      (after ? "&starting_after=" + after : ""));
    for (const s of page.data) yield s;
    if (!page.has_more || !page.data.length) return;
    after = page.data[page.data.length - 1].id;
  }
}

// A 100%-off promotion code completes with "no_payment_required", still a sale.
function isPaid(session) {
  return session.payment_status === "paid" || session.payment_status === "no_payment_required";
}

/* ---- PDFs ---------------------------------------------------------------- */

// books/<file>.enc = 12-byte IV | 16-byte GCM tag | ciphertext
function decryptPdf(file) {
  const path = join(HERE, "books", file + ".enc");
  if (!existsSync(path)) throw new Error("Missing " + path + ", run node encrypt-guides.mjs");
  const buf = readFileSync(path);
  const d = createDecipheriv("aes-256-gcm", Buffer.from(env.EVZO_PDF_KEY, "base64"), buf.subarray(0, 12));
  d.setAuthTag(buf.subarray(12, 28));
  return Buffer.concat([d.update(buf.subarray(28)), d.final()]);
}

/* ---- email ---------------------------------------------------------------- */

const SHELL = (inner) =>
  `<div style="background:#070B14;padding:34px 20px">
     <div style="max-width:560px;margin:0 auto;color:#F4F7FB;font:16px/1.6 Arial,Helvetica,sans-serif">
       <div style="font:900 26px Arial,sans-serif;letter-spacing:.14em;color:#1FD187">EVZO</div>
       ${inner}
       <p style="color:#6E7C8E;font-size:13px;margin-top:30px;border-top:1px solid #1F293B;padding-top:18px">
         EVZO · <a href="${SITE_URL}" style="color:#1FD187;text-decoration:none">evzomethod.com</a>
       </p>
     </div>
   </div>`;

async function sendGuides(sessionId, to, name, lang) {
  const first = esc((name || "").split(" ")[0]);
  const rows = GUIDES.map(g =>
    `<tr>
       <td style="padding:12px 0;border-bottom:1px solid #1F293B;color:#F4F7FB;font:600 15px Arial,sans-serif">${esc(g[lang])}</td>
       <td style="padding:12px 0;border-bottom:1px solid #1F293B;text-align:right;color:#1FD187;font:700 12px Arial,sans-serif">PDF</td>
     </tr>`).join("");

  const copy = lang === "en" ? {
    subject: "Your four EVZO guides are here",
    h1: first ? `Welcome, ${first}.` : "Welcome.",
    p1: "All four guides are attached to this email. Save them to your phone and your computer: they are yours to keep, and you will open them again every time you take on a new client.",
    p2: "Start with Module 01 today. It ends with a checklist, and what you write down there is what we go through on our first call.",
    p3: "Any question at all, on any day, just reply to this email.",
    sig: "Markos"
  } : {
    subject: "Οι τέσσερις οδηγοί σου είναι εδώ",
    h1: first ? `Καλώς ήρθες, ${first}.` : "Καλώς ήρθες.",
    p1: "Και οι τέσσερις οδηγοί είναι συνημμένοι σε αυτό το email. Αποθήκευσέ τους στο κινητό και στον υπολογιστή σου: είναι δικοί σου και θα τους ανοίγεις ξανά κάθε φορά που πιάνεις καινούριο πελάτη.",
    p2: "Ξεκίνα σήμερα από την Ενότητα 01. Κλείνει με ένα checklist, και αυτά που θα γράψεις εκεί είναι όσα θα δούμε μαζί στην πρώτη μας κλήση.",
    p3: "Ό,τι και αν χρειαστείς, οποιαδήποτε μέρα, απάντησε απλώς σε αυτό το email.",
    sig: "Μάρκος"
  };

  const html = SHELL(
    `<h1 style="font:800 25px Arial,sans-serif;margin:26px 0 10px">${copy.h1}</h1>
     <p style="color:#96A3B4;margin:0 0 22px">${copy.p1}</p>
     <table style="width:100%;border-collapse:collapse">${rows}</table>
     <p style="color:#96A3B4;margin:22px 0 0">${copy.p2}</p>
     <p style="color:#96A3B4;margin:16px 0 0">${copy.p3}</p>
     <p style="color:#F4F7FB;margin:22px 0 0;font-weight:600">${copy.sig}</p>`);

  const text = `${copy.h1}\n\n${copy.p1}\n\n` +
    GUIDES.map(g => "- " + g[lang]).join("\n") +
    `\n\n${copy.p2}\n\n${copy.p3}\n\n${copy.sig}\n${SITE_URL}`;

  await resend(sessionId, to, copy.subject, html, text,
    GUIDES.map(g => ({ filename: g.file, content: decryptPdf(g.file).toString("base64") })));
}

async function sendWelcome(sessionId, to, name, lang) {
  const first = esc((name || "").split(" ")[0]);
  const copy = lang === "en" ? {
    subject: "Your seat is held",
    h1: first ? `Got it, ${first}.` : "Got it.",
    p1: "Your EUR 50 deposit is in and your seat is held in your name. It comes off the EUR 497, and if you change your mind before we start you get it back, no questions asked.",
    p2: "Next step: reply to this email with the days and hours that suit you, and we set the start date. The balance is due before Day 1 and I send it to you as a link.",
    p3: "The four guides reach you the moment we set that date, so you can start reading before the first call.",
    sig: "Markos"
  } : {
    subject: "Η θέση σου κρατήθηκε",
    h1: first ? `Έγινε, ${first}.` : "Έγινε.",
    p1: "Η προκαταβολή των €50 μπήκε και η θέση σου κρατήθηκε στο όνομά σου. Αφαιρείται από τα €497, και αν αλλάξεις γνώμη πριν ξεκινήσουμε σου επιστρέφεται, χωρίς ερωτήσεις.",
    p2: "Επόμενο βήμα: απάντησε σε αυτό το email με τις μέρες και τις ώρες που σε βολεύουν, και κλείνουμε ημερομηνία έναρξης. Το υπόλοιπο πληρώνεται πριν τη Μέρα 1 και σου το στέλνω ως σύνδεσμο.",
    p3: "Οι τέσσερις οδηγοί σου έρχονται μόλις κλείσουμε την ημερομηνία, ώστε να προλάβεις να διαβάσεις πριν την πρώτη κλήση.",
    sig: "Μάρκος"
  };

  const html = SHELL(
    `<h1 style="font:800 25px Arial,sans-serif;margin:26px 0 10px">${copy.h1}</h1>
     <p style="color:#96A3B4;margin:0 0 18px">${copy.p1}</p>
     <p style="color:#96A3B4;margin:0 0 18px">${copy.p2}</p>
     <p style="color:#96A3B4;margin:0 0 18px">${copy.p3}</p>
     <p style="color:#F4F7FB;margin:22px 0 0;font-weight:600">${copy.sig}</p>`);

  const text = `${copy.h1}\n\n${copy.p1}\n\n${copy.p2}\n\n${copy.p3}\n\n${copy.sig}\n${SITE_URL}`;
  await resend(sessionId, to, copy.subject, html, text, []);
}

async function resend(sessionId, to, subject, html, text, attachments) {
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: "Bearer " + env.RESEND_API_KEY,
      "Content-Type": "application/json",
      "Idempotency-Key": "evzo-" + sessionId
    },
    body: JSON.stringify({
      from: MAIL_FROM, to: [to], reply_to: SUPPORT_EMAIL,
      subject, html, text, attachments
    })
  });
  if (!res.ok) throw new Error("Resend " + res.status + " " + await res.text());
}

/* ---- helpers -------------------------------------------------------------- */

// Salted with the PDF key so the public log cannot be matched to session ids.
function hashId(id) {
  return createHash("sha256").update(env.EVZO_PDF_KEY + "|" + id).digest("hex").slice(0, 32);
}

function esc(s) {
  return String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

// Local runs read secrets from .dev.vars; in Actions they come from the env.
function loadDevVars() {
  const p = join(HERE, ".dev.vars");
  if (!existsSync(p)) return;
  for (const line of readFileSync(p, "utf8").split(/\r?\n/)) {
    const m = line.match(/^([A-Z_]+)=(.*)$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].trim();
  }
}

function exit(msg) {
  console.error(msg);
  process.exit(1);
}
