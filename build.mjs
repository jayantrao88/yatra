#!/usr/bin/env node
// Usage:
//   node build.mjs                 copy the app shell (app/) into docs/; no password needed
//   node build.mjs <trip-id>       also encrypt trips/<trip-id>.json into docs/t/<slug>/index.html
// Trip files under trips/ are git-ignored; only the encrypted output in docs/ is published.
// The password is asked for on the terminal (or read from TRIP_PASSWORD) and is never written to disk.

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import zlib from "node:zlib";
import readline from "node:readline";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const APP = path.join(ROOT, "app");
const OUT = path.join(ROOT, "docs");
const ITERATIONS = 600000;
const SCHEMA = 1;
const STATUSES = ["booked", "todo", "arrange", "tbd", "optional", "cancelled"];

function copyShell() {
  fs.mkdirSync(path.join(OUT, "icons"), { recursive: true });
  for (const size of [180, 192, 512]) {
    const file = path.join(APP, "icons", `icon-${size}.png`);
    if (!fs.existsSync(file)) fs.writeFileSync(file, iconPng(size));
  }
  fs.cpSync(APP, OUT, { recursive: true });
  const tripsDir = path.join(OUT, "t");
  if (fs.existsSync(tripsDir)) {
    for (const slug of fs.readdirSync(tripsDir)) {
      if (fs.statSync(path.join(tripsDir, slug)).isDirectory()) {
        fs.writeFileSync(path.join(tripsDir, slug, "manifest.webmanifest"), tripManifest());
      }
    }
  }
  fs.writeFileSync(path.join(OUT, ".nojekyll"), "");
  fs.writeFileSync(path.join(OUT, "robots.txt"), "User-agent: *\nDisallow: /\n");
}

// Per-trip manifest: a home-screen icon added from a trip opens that trip, while the scope
// covers the whole site so "My trips" and other trips stay inside the installed app.
function tripManifest() {
  return JSON.stringify(
    {
      name: "Family Trips",
      short_name: "Trips",
      id: "./",
      start_url: "./",
      scope: "../../",
      display: "standalone",
      background_color: "#fffaf3",
      theme_color: "#9a3412",
      icons: [
        { src: "../../icons/icon-192.png", sizes: "192x192", type: "image/png" },
        { src: "../../icons/icon-512.png", sizes: "512x512", type: "image/png" },
      ],
    },
    null,
    2
  );
}

function validate(trip) {
  const problems = [];
  if (trip.schema !== SCHEMA) problems.push(`"schema" must be ${SCHEMA} (this app's trip format version)`);
  try {
    if (!trip.timezone) throw new Error();
    new Intl.DateTimeFormat("en", { timeZone: trip.timezone });
  } catch {
    problems.push(`"timezone" must be an IANA zone such as "Asia/Kolkata"`);
  }
  if (!/^[a-z0-9]{6,}$/.test(trip.slug || "")) {
    problems.push(`"slug" must be 6+ lowercase letters/digits, e.g. "${crypto.randomBytes(4).toString("hex")}"`);
  }
  const people = new Set((trip.people || []).map((p) => p.id));
  const groups = new Set((trip.groups || []).map((g) => g.id));
  const places = new Set(Object.keys(trip.places || {}));
  for (const g of trip.groups || []) {
    for (const m of g.members) if (!people.has(m)) problems.push(`group ${g.id}: unknown person "${m}"`);
  }
  const checkWho = (who, where) => {
    for (const w of who || []) if (!people.has(w) && !groups.has(w)) problems.push(`${where}: unknown person/group "${w}"`);
  };
  (trip.days || []).forEach((d) =>
    (d.items || []).forEach((it) => {
      checkWho(it.who, `${d.label} ${it.time}`);
      if (it.place && !places.has(it.place)) problems.push(`${d.label} ${it.time}: unknown place "${it.place}"`);
      if (it.status && !STATUSES.includes(it.status)) problems.push(`${d.label} ${it.time}: status must be one of ${STATUSES.join(", ")}`);
    })
  );
  (trip.bookings || []).forEach((b) => {
    checkWho(b.who, `booking "${b.title}"`);
    if (b.status && !STATUSES.includes(b.status)) problems.push(`booking "${b.title}": status must be one of ${STATUSES.join(", ")}`);
  });
  (trip.checklists || []).forEach((l) => l.items.forEach((it) => checkWho(it.who, `checklist "${it.text}"`)));

  const text = JSON.stringify(trip);
  if (/(?<![\d+])\d{4}[ -]?\d{4}[ -]?\d{4}(?!\d)/.test(text)) {
    problems.push("found a 12-digit number that looks like a full Aadhaar; mask it as XXXX XXXX 1234");
  }
  return problems;
}

function ask(question, hidden) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    process.stdout.write(question);
    if (hidden) rl._writeToOutput = () => {};
    rl.question("", (answer) => {
      rl.close();
      if (hidden) process.stdout.write("\n");
      resolve(answer);
    });
  });
}

function readPayload(file) {
  if (!fs.existsSync(file)) return null;
  const m = fs.readFileSync(file, "utf8").match(/<script id="payload" type="application\/json">([^<]+)<\/script>/);
  return m ? JSON.parse(m[1]) : null;
}

function deriveKey(password, salt, iterations) {
  return crypto.pbkdf2Sync(password, salt, iterations, 32, "sha256");
}

function tryDecrypt(payload, password) {
  try {
    const key = deriveKey(password, Buffer.from(payload.salt, "base64"), payload.iter);
    const data = Buffer.from(payload.ct, "base64");
    const decipher = crypto.createDecipheriv("aes-256-gcm", key, Buffer.from(payload.iv, "base64"));
    decipher.setAuthTag(data.subarray(data.length - 16));
    decipher.update(data.subarray(0, data.length - 16));
    decipher.final();
    return true;
  } catch {
    return false;
  }
}

function encrypt(plaintext, password, salt) {
  const key = deriveKey(password, salt, ITERATIONS);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const ct = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final(), cipher.getAuthTag()]);
  return { v: 1, iter: ITERATIONS, salt: salt.toString("base64"), iv: iv.toString("base64"), ct: ct.toString("base64") };
}

function tripHtml(payload) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="robots" content="noindex, nofollow">
<title>Trip</title>
<link rel="manifest" href="manifest.webmanifest">
<link rel="icon" href="../../icons/icon-192.png">
<link rel="apple-touch-icon" href="../../icons/icon-180.png">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-title" content="Trips">
<meta name="theme-color" content="#9a3412">
<link rel="stylesheet" href="../../app.css">
</head>
<body data-root="../../">
<div id="app"></div>
<script id="payload" type="application/json">${JSON.stringify(payload)}</script>
<script src="../../app.js"></script>
</body>
</html>
`;
}

async function buildTrip(tripId) {
  const src = path.join(ROOT, "trips", `${tripId}.json`);
  if (!fs.existsSync(src)) throw new Error(`no such file: ${src}`);
  const trip = JSON.parse(fs.readFileSync(src, "utf8"));
  const problems = validate(trip);
  if (problems.length) throw new Error("fix these in the trip file first:\n  - " + problems.join("\n  - "));

  const outFile = path.join(OUT, "t", trip.slug, "index.html");
  const previous = readPayload(outFile);

  let password = process.env.TRIP_PASSWORD;
  if (!password) {
    password = await ask(`Password for "${trip.title}": `, true);
    if (!previous || !tryDecrypt(previous, password)) {
      const again = await ask("Type it again: ", true);
      if (again !== password) throw new Error("passwords did not match");
    }
  }
  if (password.length < 10) throw new Error("use at least 10 characters (a short phrase is easiest to share)");

  let salt;
  if (previous && tryDecrypt(previous, password)) {
    salt = Buffer.from(previous.salt, "base64"); // same password + salt: phones that remembered it stay unlocked
  } else {
    if (previous && !process.env.TRIP_PASSWORD) {
      const ok = await ask("This is a different password from the last build. Everyone will need the new one. Continue? (y/N) ", false);
      if (ok.trim().toLowerCase() !== "y") throw new Error("stopped; nothing changed");
    }
    salt = crypto.randomBytes(16);
  }

  const payload = { slug: trip.slug, ...encrypt(JSON.stringify(trip), password, salt) };
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(outFile, tripHtml(payload));
  fs.writeFileSync(path.join(path.dirname(outFile), "manifest.webmanifest"), tripManifest());
  console.log(`Built ${path.relative(ROOT, outFile)} (link: <site>/t/${trip.slug}/)`);
}

// Minimal PNG writer for the home-screen icon: a white map pin on saffron.
function iconPng(size) {
  const bg = [0xc2, 0x41, 0x0c];
  const fg = [0xff, 0xff, 0xff];
  const cx = 0.5, cy = 0.42, r = 0.2, tip = 0.8;
  const rows = [];
  for (let y = 0; y < size; y++) {
    const row = Buffer.alloc(1 + size * 3);
    for (let x = 0; x < size; x++) {
      const u = (x + 0.5) / size, v = (y + 0.5) / size;
      const d = Math.hypot(u - cx, v - cy);
      const inPin = d < r || (v > cy && v < tip && Math.abs(u - cx) < r * (tip - v) / (tip - cy));
      const c = inPin && d >= r * 0.42 ? fg : bg;
      row.set(c, 1 + x * 3);
    }
    rows.push(row);
  }
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (buf) => {
    let c = 0xffffffff;
    for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type), data]);
    const sum = Buffer.alloc(4);
    sum.writeUInt32BE(crc(body));
    return Buffer.concat([len, body, sum]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", zlib.deflateSync(Buffer.concat(rows))),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

try {
  copyShell();
  const tripId = process.argv[2];
  if (tripId) await buildTrip(tripId);
  else console.log("Copied the app shell to docs/. Pass a trip id to build a trip, e.g. node build.mjs example");
} catch (err) {
  console.error("Error: " + err.message);
  process.exit(1);
}
