'use strict';
// Read-only verifier: node scripts/buyer-proof.js [catalog.json]
const fs = require('node:fs');
const path = require('node:path');
const {createHash} = require('node:crypto');
const contacts = require('../contacts');
const triggers = require('../triggers');
const territory = require('../territory');

const bytes = fs.readFileSync(process.argv[2] || path.join(__dirname, '..', 'catalog.json'));
const catalog = JSON.parse(bytes);
const asOf = new Date(catalog.validated_at);
if (!Number.isFinite(asOf.getTime()) || !Array.isArray(catalog.records)) {
  throw new Error('Expected a validated MOCEAN catalog');
}
const recent = catalog.records.filter(person => person.events.some(event => {
  const days = (asOf - new Date(event.date)) / 864e5;
  return days >= 0 && days <= 30 && triggers.actionable(event) &&
    /^https:\/\//.test(event.source_url || '') && /^[0-9a-f]{64}$/.test(event.sha256 || '');
}));
const qualified = recent.filter(person => contacts.matches(person, 'named', asOf));
const reference = require('../postal-reference.json');
const lookup = territory.index(require('../territories.json').places);
const qualifiedPoints = qualified.map(person => territory.resolve(person.location || {}, lookup)).filter(Boolean);
let tested = 0, hits = 0;
const states = new Set();
for (const zip of Object.keys(reference.places)) {
  let origin;
  try { origin = territory.postalOrigin(zip, reference); } catch { continue; }
  if (!origin) continue;
  tested++;
  if (qualifiedPoints.some(point => {
    const miles = territory.distance(origin, point);
    return miles !== null && miles <= 50;
  })) {
    hits++;
    states.add(origin.state);
  }
}
console.log(JSON.stringify({
  catalog_sha256: createHash('sha256').update(bytes).digest('hex'),
  validated_at: asOf.toISOString(),
  records: catalog.records.length,
  recent_source_backed_actionable_records: recent.length,
  current_named_routes_on_same_recent_record: qualified.length,
  qualified_ids: qualified.map(person => person.id).sort(),
  qualified_with_resolved_geography: qualifiedPoints.length,
  bundled_zip_reference_50_miles: {tested, hits, states: [...states].sort()},
  limits: 'As of catalog validation. Bundled ZIP centers only; no fallback resolver or residential inference. Contact publication is not reachability or consent.'
}, null, 2));
