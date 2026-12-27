/* Generates /en/index.html from index.html by baking in the EN dictionary,
   so Google can crawl the English page at its own URL. Run before every push. */
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, "$1"), "..");
const SRC = path.join(ROOT, "index.html");
const OUTDIR = path.join(ROOT, "en");
const OUT = path.join(OUTDIR, "index.html");

let h = fs.readFileSync(SRC, "utf8");

/* ---- 1. pull the EN dictionary ---- */
const m = h.match(/var EN = \{[\s\S]*?\r?\n\};/);
if (!m) { console.error("EN dictionary not found"); process.exit(1); }
const EN = new Function(m[0] + " return EN;")();

/* ---- 2. swap every [data-t] element's inner HTML ---- */
let swapped = 0, missed = [];
const re = /<([a-zA-Z0-9]+)((?:\s+[^<>]*?)?\sdata-t="([a-zA-Z0-9]+)"(?:\s+[^<>]*?)?)>/g;
let out = "", last = 0, mm;
while ((mm = re.exec(h)) !== null) {
  const [full, tag, attrs, key] = mm;
  const openEnd = mm.index + full.length;
  /* find the matching close tag, counting nesting */
  const scan = new RegExp("<" + tag + "\\b|</" + tag + "\\s*>", "gi");
  scan.lastIndex = openEnd;
  let depth = 1, close = -1, s;
  while ((s = scan.exec(h)) !== null) {
    if (s[0][1] === "/") { depth--; if (depth === 0) { close = s.index; break; } }
    else depth++;
  }
  if (close < 0) { missed.push(key); continue; }
  const val = EN[key];
  if (val === undefined) { missed.push(key); continue; }
  out += h.slice(last, openEnd) + val;
  last = close;
  swapped++;
  re.lastIndex = close;
}
out += h.slice(last);
h = out;

/* ---- 3. head: language, canonical, hreflang, meta ---- */
const S = (a, b) => { if (!h.includes(a)) { console.error("HEAD MISS: " + a.slice(0, 60)); process.exit(1); } h = h.split(a).join(b); };

S('<html lang="el">', '<html lang="en">');
S('<title>EVZO — Μάθε να φέρνεις leads σε επιχειρήσεις και να πληρώνεσαι γι\' αυτό</title>',
  '<title>EVZO — Learn to bring businesses leads and get paid for it</title>');
S('<link rel="canonical" href="https://evzomethod.com/">',
  '<link rel="canonical" href="https://evzomethod.com/en/">');
S('<meta name="language" content="el">', '<meta name="language" content="en">');
S('<meta property="og:url" content="https://evzomethod.com/">',
  '<meta property="og:url" content="https://evzomethod.com/en/">');
S('<meta property="og:locale" content="el_CY">', '<meta property="og:locale" content="en_GB">');
S('<meta property="og:locale:alternate" content="en_GB">', '<meta property="og:locale:alternate" content="el_GR">');

/* English head copy */
h = h.replace(/<meta name="description" content="[^"]*">/,
  '<meta name="description" content="A 7 day programme, 100% online: learn to run Facebook and Instagram ads, find businesses that need leads and sell them that service. 4 live one-to-one calls with Marco on Google Meet. EUR497 in total, reserve your place with EUR50.">');
h = h.replace(/<meta name="keywords" content="[^"]*">/,
  '<meta name="keywords" content="lead generation course, Facebook ads course, Instagram ads training, start a lead gen agency, media buyer training, social media marketing agency course, learn Meta ads">');
h = h.replace(/<meta property="og:title" content="[^"]*">/,
  '<meta property="og:title" content="Learn to bring businesses leads and get paid for it">');
h = h.replace(/<meta property="og:description" content="[^"]*">/,
  '<meta property="og:description" content="7 days, 100% online. Facebook and Instagram ads, finding businesses and the service you sell them. 4 live calls on Google Meet, up to 10 people.">');
h = h.replace(/<meta name="twitter:title" content="[^"]*">/,
  '<meta name="twitter:title" content="Learn to bring businesses leads and get paid for it">');
h = h.replace(/<meta name="twitter:description" content="[^"]*">/,
  '<meta name="twitter:description" content="7 days, 100% online. 4 live one-to-one calls on Google Meet, up to 10 people per group.">');
h = h.replace(/<meta property="og:image:alt" content="[^"]*">/,
  '<meta property="og:image:alt" content="EVZO — learn to bring businesses leads">');

/* ---- 4. JS starts in English on this page ---- */
S('var D = document, EL = {}, lang = "el", setLangHooks = [];',
  'var D = document, EL = {}, lang = "en", setLangHooks = [];');
S('try { if (localStorage.getItem("evzo_lang") === "en") setLang("en"); } catch(e){}',
  '/* this page is served in English */');

/* ---- 5. language switch becomes real links on both pages ---- */
S('<a class="lb" data-lang="el" href="/" aria-current="true">ΕΛ</a>',
  '<a class="lb" data-lang="el" href="/">ΕΛ</a>');
S('<a class="lb" data-lang="en" href="/en/">EN</a>',
  '<a class="lb" data-lang="en" href="/en/" aria-current="true">EN</a>');


/* ---- 6. remaining Greek strings that carry no data-t ---- */
const pairs = [
  ['aria-label="Γλώσσα / Language"', 'aria-label="Language"'],
  ['aria-label="Τηλέφωνο"', 'aria-label="Phone"'],
  ['aria-label="Ερωτήσεις"', 'aria-label="Questions"'],
  ['aria-label="Κλείσιμο"', 'aria-label="Close"'],
  ['placeholder="Το email σου"', 'placeholder="Your email"'],
  ['>Μαρία Κ.<', '>Maria K.<'],
  ['>Γιώργος Π.<', '>George P.<'],
  ['>Ελένη Δ.<', '>Helen D.<'],
  ['>ΜΚ<', '>MK<'], ['>ΓΠ<', '>GP<'], ['>ΕΔ<', '>HD<'],
  ['alt="Μάρκο Χριστοδούλου"', 'alt="Marco Christodoulou"'],
  ['<b>Μάρκο Χριστοδούλου</b>', '<b>Marco Christodoulou</b>'],
];
for (const [a, b] of pairs) h = h.split(a).join(b);

/* ---- 7. structured data in English, pointing at /en/ ---- */
const ld = h.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
if (ld) {
  const g = JSON.parse(ld[1])["@graph"];
  const strip = t => String(t).replace(/<[^>]*>/g, "").replace(/&mdash;/g, "\u2014")
    .replace(/&euro;/g, "\u20AC").replace(/&quot;/g, '"').replace(/&amp;/g, "&")
    .replace(/&middot;/g, "\u00B7").replace(/&rarr;/g, "").trim();
  for (const o of g) {
    if (o["@type"] === "Course") {
      o.name = "EVZO: lead generation for businesses";
      o.description = "A seven day programme: Facebook and Instagram ads for leads, finding businesses, pitching and running the service. Four live one-to-one calls on Google Meet and written support every day.";
      o.inLanguage = "en";
      o.teaches = ["Facebook and Instagram advertising", "Lead generation",
        "Finding business clients", "Pricing a service", "Managing the client relationship"];
      if (o.instructor) {
        o.instructor.name = "Marco Christodoulou";
        o.instructor.alternateName = "\u039C\u03AC\u03C1\u03BA\u03BF \u03A7\u03C1\u03B9\u03C3\u03C4\u03BF\u03B4\u03BF\u03CD\u03BB\u03BF\u03C5";
        if (o.instructor.address) o.instructor.address.addressLocality = "Paphos";
      }
      if (o.hasCourseInstance) {
        o.hasCourseInstance.inLanguage = "en";
        o.hasCourseInstance.location = { "@type": "VirtualLocation", url: "https://evzomethod.com/en/" };
      }
      if (o.offers) o.offers.url = "https://evzomethod.com/en/#offer";
    }
    if (o["@type"] === "FAQPage") {
      const qs = ["q1", "q2", "q3", "q4", "q5", "q6"];
      const as = ["a1x", "a2x", "a3x", "a4x", "a5x", "a6x"];
      o.mainEntity = qs.map((k, i) => ({
        "@type": "Question", name: strip(EN[k]),
        acceptedAnswer: { "@type": "Answer", text: strip(EN[as[i]]) }
      }));
    }
    if (o["@type"] === "Organization") {
      o.description = "Training people to build a lead generation service for businesses, online.";
    }
  }
  h = h.replace(ld[0], '<script type="application/ld+json">' +
    JSON.stringify({ "@context": "https://schema.org", "@graph": g }) + "</script>");
}

fs.mkdirSync(OUTDIR, { recursive: true });
fs.writeFileSync(OUT, h, "utf8");
console.log("en/index.html written \u2014 " + swapped + " strings swapped" +
  (missed.length ? ", no EN for: " + [...new Set(missed)].join(", ") : ""));
