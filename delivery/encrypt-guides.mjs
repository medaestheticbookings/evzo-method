/* Encrypts the four EVZO course guides into delivery/books/<file>.enc, which is
 * what deliver-course.mjs attaches to a buyer's email. Re-run it whenever a
 * guide is rebuilt, then commit and push, so buyers get the current edition.
 *
 *   node encrypt-guides.mjs
 *
 * The repo is PUBLIC, so only the encrypted copies are ever committed. The
 * plaintext PDFs live outside the repo and never enter it. The key is
 * EVZO_PDF_KEY in .dev.vars (git-ignored); copy it to GitHub with
 * node set-secrets.mjs. Never change the key once live without re-running both.
 */
import { readFileSync, writeFileSync, existsSync, mkdirSync, appendFileSync } from "node:fs";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createCipheriv, randomBytes } from "node:crypto";

const HERE = dirname(fileURLToPath(import.meta.url));
const VARS = join(HERE, ".dev.vars");

// Where the plaintext guides are built. Outside the repo, deliberately.
const SRC = resolve(process.env.EVZO_GUIDE_SRC ||
  join(HERE, "..", "..", "evzo-pdf", "modules"));

const FILES = [
  "EVZO-01-klados-logariasmos.pdf",
  "EVZO-02-diafimisi-forma.pdf",
  "EVZO-03-evresi-epixeiriseon.pdf",
  "EVZO-04-xreosi-synergasia.pdf"
];

let key = (existsSync(VARS) ? readFileSync(VARS, "utf8") : "").match(/^EVZO_PDF_KEY=(.+)$/m);
key = key ? key[1].trim() : null;
if (!key) {
  key = randomBytes(32).toString("base64");
  appendFileSync(VARS, (existsSync(VARS) && !readFileSync(VARS, "utf8").endsWith("\n") ? "\n" : "") +
    "EVZO_PDF_KEY=" + key + "\n");
  console.log("Created a new EVZO_PDF_KEY in .dev.vars. Run node set-secrets.mjs to copy it to GitHub.");
}

const missing = FILES.filter(f => !existsSync(join(SRC, f)));
if (missing.length) {
  console.error("Not found in " + SRC + ":\n  " + missing.join("\n  "));
  process.exit(1);
}

mkdirSync(join(HERE, "books"), { recursive: true });
let total = 0;
for (const f of FILES) {
  const plain = readFileSync(join(SRC, f));
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", Buffer.from(key, "base64"), iv);
  const body = Buffer.concat([c.update(plain), c.final()]);
  const out = Buffer.concat([iv, c.getAuthTag(), body]);
  writeFileSync(join(HERE, "books", f + ".enc"), out);
  total += out.length;
  console.log("encrypted", f, "(" + Math.round(plain.length / 1024) + " KB)");
}
console.log(`\n${FILES.length} guides encrypted into delivery/books/, ` +
            `${Math.round(total / 1024)} KB in all. Commit and push them.`);
