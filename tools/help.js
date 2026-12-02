/**
 * help.js – vypíše zoznam príkazov z Makefile (make help).
 * Číta popisy za "##" priamo z Makefile. Nepoužíva grep ani awk,
 * lebo tie na Windows nemusia byť, takže to ide v bash, PowerShell aj cmd.
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');

const makefile = fs.readFileSync(path.join(__dirname, '..', 'Makefile'), 'utf8');
const rows = [];
makefile.split(/\r?\n/).forEach(function (line) {
  const match = /^([a-z]+):.*?##\s*(.+)$/.exec(line);
  if (match) rows.push({ name: match[1], text: match[2] });
});

console.log('Dostupné príkazy:');
rows.forEach(function (row) {
  console.log('  make ' + row.name.padEnd(8) + row.text);
});
