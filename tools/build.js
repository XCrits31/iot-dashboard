/**
 * build.js – pripraví súbory na nahratie do dosky (make build).
 *
 * Skopíruje data/ do dist/ a pridá build-info.json. Obsah dist/ je potom
 * pripravený na nahratie do LittleFS (PlatformIO: uploadfs).
 * Ešte skontroluje celkovú veľkosť, lebo pamäť ESP8266 je malá.
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const SRC = path.join(ROOT, 'data');
const DIST = path.join(ROOT, 'dist');
const MAX_TOTAL_BYTES = 512 * 1024; // limit veľkosti, aby sa to zmestilo do LittleFS na ESP8266

function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(function (entry) {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? walk(full) : [full];
  });
}

if (!fs.existsSync(path.join(SRC, 'index.html'))) {
  console.error('Chyba: data/index.html neexistuje, nie je čo zostaviť.');
  process.exit(1);
}

fs.rmSync(DIST, { recursive: true, force: true });
fs.cpSync(SRC, DIST, { recursive: true });

const files = walk(DIST).map(function (file) {
  return { path: path.relative(DIST, file).split(path.sep).join('/'), bytes: fs.statSync(file).size };
});
const total = files.reduce(function (sum, f) { return sum + f.bytes; }, 0);

const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const info = { name: pkg.name, version: pkg.version, builtAt: new Date().toISOString(), totalBytes: total, files: files };
fs.writeFileSync(path.join(DIST, 'build-info.json'), JSON.stringify(info, null, 2) + '\n');

files.forEach(function (f) { console.log('  ' + f.path.padEnd(20) + String(f.bytes).padStart(8) + ' B'); });
console.log('Spolu: ' + files.length + ' súborov, ' + (total / 1024).toFixed(1) + ' kB -> dist/');

if (total > MAX_TOTAL_BYTES) {
  console.error('Chyba: veľkosť ' + total + ' B presahuje limit ' + MAX_TOTAL_BYTES + ' B.');
  process.exit(1);
}
