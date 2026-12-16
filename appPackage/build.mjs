// Erzeugt appPackage/build/pennywise-teams.zip aus manifest.template.json.
// Verwendung: CLIENT_ID=... APP_HOST=pennywise.azurewebsites.net COMPANY_NAME="Firma AG" npm run package:teams
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const out = path.join(here, "build");
fs.mkdirSync(out, { recursive: true });

const vars = { CLIENT_ID: process.env.CLIENT_ID, APP_HOST: process.env.APP_HOST, COMPANY_NAME: process.env.COMPANY_NAME ?? "Unternehmen" };
for (const [k, v] of Object.entries(vars)) if (!v) throw new Error(`Umgebungsvariable ${k} fehlt`);
const manifest = fs.readFileSync(path.join(here, "manifest.template.json"), "utf8").replace(/\$\{(\w+)\}/g, (_, k) => vars[k]);
JSON.parse(manifest); // Validierung

// --- einfache einfarbige PNG-Icons (falls keine eigenen vorhanden) ---
const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = (buf) => { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function png(size, [r, g, b, a]) {
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td)); return Buffer.concat([len, td, crc]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 6;
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array(size).fill([r, g, b, a]).flat())]);
  const raw = Buffer.concat(Array(size).fill(row));
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}
const icon = (name, gen) => (fs.existsSync(path.join(here, name)) ? fs.readFileSync(path.join(here, name)) : gen());
const files = {
  "manifest.json": Buffer.from(manifest),
  "color.png": icon("color.png", () => png(192, [15, 76, 129, 255])),
  "outline.png": icon("outline.png", () => png(32, [255, 255, 255, 255])),
};

// --- minimaler ZIP-Writer (Deflate) ---
const local = [], central = []; let offset = 0;
for (const [name, data] of Object.entries(files)) {
  const comp = zlib.deflateRawSync(data); const crc = crc32(data); const nameBuf = Buffer.from(name);
  const h = Buffer.alloc(30); h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(8, 8); h.writeUInt32LE(crc, 14); h.writeUInt32LE(comp.length, 18); h.writeUInt32LE(data.length, 22); h.writeUInt16LE(nameBuf.length, 26);
  local.push(h, nameBuf, comp);
  const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(8, 10); c.writeUInt32LE(crc, 16); c.writeUInt32LE(comp.length, 20); c.writeUInt32LE(data.length, 24); c.writeUInt16LE(nameBuf.length, 28); c.writeUInt32LE(offset, 42);
  central.push(c, nameBuf);
  offset += 30 + nameBuf.length + comp.length;
}
const cd = Buffer.concat(central);
const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(Object.keys(files).length, 8); end.writeUInt16LE(Object.keys(files).length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
const zipPath = path.join(out, "pennywise-teams.zip");
fs.writeFileSync(zipPath, Buffer.concat([...local, cd, end]));
console.log(`Teams-App-Paket erstellt: ${zipPath}`);
