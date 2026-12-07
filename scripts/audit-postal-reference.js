'use strict';
// Input: an approved, normalized UTF-8 TSV with header zip<TAB>kind.
// One active ZIP per row. kind: geographic, non-geographic, or review.
// Do not commit restricted source data.
const fs = require('node:fs');
const territory = require('../territory.js');
function compare(input, reference) {
  const [header, ...rows] = input.replace(/^\uFEFF/, '').trimEnd().split(/\r?\n/);
  if (header !== 'zip\tkind' || !rows.length) throw Error('Expected zip<TAB>kind header and active ZIP rows');
  const seen = new Set();
  const result = {mapped: 0, missing: [], invalidReference: [], nonGeographic: 0, needsReview: [], referenceOnly: []};
  for (const line of rows) {
    const [zip, kind, extra] = line.split('\t');
    if (!/^\d{5}$/.test(zip) || !['geographic','non-geographic','review'].includes(kind) || extra !== undefined || seen.has(zip)) throw Error('Malformed or duplicate active ZIP row: ' + line);
    seen.add(zip);
    if (kind === 'non-geographic') { result.nonGeographic++; continue; }
    if (kind === 'review') { result.needsReview.push(zip); continue; }
    try {
      if (territory.postalOrigin(zip, reference)) result.mapped++;
      else result.missing.push(zip);
    } catch { result.invalidReference.push(zip); }
  }
  result.referenceOnly = Object.keys(reference.places).filter(zip => !seen.has(zip));
  return result;
}
if (require.main === module) {
  const source = process.argv[2];
  if (!source) throw Error('Usage: node scripts/audit-postal-reference.js ACTIVE_ZIPS.tsv');
  const r = compare(fs.readFileSync(source, 'utf8'), require('../postal-reference.json'));
  console.log(JSON.stringify(r, null, 2));
  process.exitCode = Number(Boolean(r.missing.length || r.invalidReference.length || r.needsReview.length));
}
module.exports = {compare};
