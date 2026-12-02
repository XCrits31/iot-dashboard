/**
 * check.js – skontroluje kód (make check).
 *
 *  1. či sa dajú všetky JS súbory prečítať bez syntaktickej chyby (node --check),
 *  2. či súbory, na ktoré odkazuje index.html, naozaj existujú,
 *  3. či má index.html základné veci a žiadne id sa neopakuje,
 *  4. či každé id, ktoré používa app.js, je aj v HTML.
 *
 * Ak nájde chybu, skončí s kódom 1 (vtedy zlyhá aj CI).
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
const errors = [];

function fail(message) {
  errors.push(message);
  console.error('  ✗ ' + message);
}

function ok(message) {
  console.log('  ✓ ' + message);
}

function listFiles(dir, extension) {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .flatMap(function (entry) {
      const full = path.join(dir, entry.name);
      return entry.isDirectory() ? listFiles(full, extension) : [full];
    })
    .filter(function (file) { return file.endsWith(extension); });
}

// 1) Syntax JavaScriptu
console.log('Kontrola syntaxe JavaScriptu:');
['data', 'tests', 'tools'].forEach(function (dir) {
  listFiles(path.join(ROOT, dir), '.js').forEach(function (file) {
    const result = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
    const name = path.relative(ROOT, file);
    if (result.status === 0) ok(name);
    else fail(name + '\n' + result.stderr);
  });
});

// 2 a 3) index.html
console.log('Kontrola index.html:');
const htmlPath = path.join(ROOT, 'data', 'index.html');
const html = fs.existsSync(htmlPath) ? fs.readFileSync(htmlPath, 'utf8') : '';
if (!html) {
  fail('data/index.html neexistuje');
} else {
  if (!/^<!DOCTYPE html>/i.test(html.trim())) fail('chýba <!DOCTYPE html>');
  if (!/<html[^>]*\slang=/.test(html)) fail('prvok <html> nemá atribút lang');
  if (!/<meta[^>]*name="viewport"/.test(html)) fail('chýba meta viewport (responzívnosť)');
  if (!/<title>[^<]+<\/title>/.test(html)) fail('chýba <title>');

  const refs = [];
  html.replace(/(?:src|href)="([^"#?]+\.(?:js|css))"/g, function (_, ref) { refs.push(ref); });
  refs.forEach(function (ref) {
    if (fs.existsSync(path.join(ROOT, 'data', ref))) ok('odkaz ' + ref);
    else fail('index.html odkazuje na neexistujúci súbor: ' + ref);
  });

  const ids = [];
  html.replace(/\sid="([^"]+)"/g, function (_, id) { ids.push(id); });
  const duplicates = ids.filter(function (id, i) { return ids.indexOf(id) !== i; });
  if (duplicates.length) fail('duplicitné id: ' + duplicates.join(', '));
  else ok('všetky id sú jedinečné (' + ids.length + ')');

  // 4) id, ktoré používa app.js
  const appPath = path.join(ROOT, 'data', 'js', 'app.js');
  if (fs.existsSync(appPath)) {
    const used = new Set();
    fs.readFileSync(appPath, 'utf8').replace(/['"`][^'"`\n]*#([A-Za-z][\w-]*)/g, function (_, id) { used.add(id); });
    const missing = Array.from(used).filter(function (id) { return ids.indexOf(id) === -1; });
    if (missing.length) fail('app.js používa id, ktoré nie je v HTML: ' + missing.join(', '));
    else ok('app.js používa len existujúce id (' + used.size + ')');
  }
}

console.log('');
if (errors.length) {
  console.error('Kontrola zlyhala: ' + errors.length + ' chýb.');
  process.exit(1);
}
console.log('Kontrola prebehla úspešne.');
