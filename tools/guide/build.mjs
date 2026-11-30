#!/usr/bin/env node
// Encrypts the Ultimate Guide page images for the code-locked reader at /guide.html.
//
// Usage:
//   node tools/guide/build.mjs --pages <dir of 001.webp..> --thumbs <dir of 001.webp..> --code <ACCESS-CODE>
//
// Output: assets/guide/book/meta.json, p001.bin.., t001.bin..
// Each .bin is a 12-byte IV followed by AES-256-GCM ciphertext. The key is derived
// from the access code with PBKDF2-SHA256, so the published files are unreadable
// without the code. Never commit the code or the unencrypted images.

import { webcrypto as crypto } from "node:crypto";
import { readFileSync, writeFileSync, readdirSync, mkdirSync, rmSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const args = Object.fromEntries(
  process.argv.slice(2).reduce((acc, a, i, all) => (a.startsWith("--") ? [...acc, [a.slice(2), all[i + 1]]] : acc), [])
);
if (!args.pages || !args.thumbs || !args.code) {
  console.error("Usage: node tools/guide/build.mjs --pages <dir> --thumbs <dir> --code <ACCESS-CODE>");
  process.exit(1);
}

const ITER = 600000;
const CHECK = "intuigence-guide-ok";
const normalize = c => c.toUpperCase().replace(/[^A-Z0-9]/g, "");
const b64 = u8 => Buffer.from(u8).toString("base64");

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const out = join(root, "assets", "guide", "book");
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

const salt = crypto.getRandomValues(new Uint8Array(16));
const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(normalize(args.code)), "PBKDF2", false, ["deriveKey"]);
const key = await crypto.subtle.deriveKey(
  { name: "PBKDF2", hash: "SHA-256", salt, iterations: ITER },
  base, { name: "AES-GCM", length: 256 }, false, ["encrypt"]
);

async function seal(bytes) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, bytes));
  const res = new Uint8Array(12 + ct.length);
  res.set(iv); res.set(ct, 12);
  return res;
}

const list = d => readdirSync(d).filter(f => /^\d{3}\.webp$/.test(f)).sort();
const pages = list(args.pages), thumbs = list(args.thumbs);
if (pages.length !== thumbs.length) throw new Error(`pages (${pages.length}) and thumbs (${thumbs.length}) differ`);

for (const f of pages) writeFileSync(join(out, "p" + f.replace(".webp", ".bin")), await seal(readFileSync(join(args.pages, f))));
for (const f of thumbs) writeFileSync(join(out, "t" + f.replace(".webp", ".bin")), await seal(readFileSync(join(args.thumbs, f))));

const check = await seal(new TextEncoder().encode(CHECK));
writeFileSync(join(out, "meta.json"), JSON.stringify({
  v: 1, pages: pages.length, kdf: { name: "PBKDF2-SHA256", iterations: ITER, salt: b64(salt) }, check: b64(check)
}, null, 2) + "\n");

console.log(`Encrypted ${pages.length} pages + thumbnails into assets/guide/book/`);
