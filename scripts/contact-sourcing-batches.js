'use strict';
// Internal worklist. Official sources are research leads, not verified contacts.
const fs = require('node:fs');
const {buildQueue} = require('./contact-review-queue');

function buildBatches(catalog) {
  const review = buildQueue(catalog);
  const buckets = new Map();
  for (const row of review.queue) {
    // Never group unrelated people on company display name alone.
    const key = row.issuer_cik ? `issuer:${row.issuer_cik}` : `record:${row.id}`;
    if (!buckets.has(key)) buckets.set(key, {
      key, issuer_cik: row.issuer_cik, company: row.company, recent: 0, backfill: 0, subjects: []
    });
    const batch = buckets.get(key);
    batch[row.priority === 'RECENT' ? 'recent' : 'backfill']++;
    batch.subjects.push(row);
  }
  const batches = [...buckets.values()].sort((a,b) => b.recent-a.recent ||
    b.backfill-a.backfill || a.key.localeCompare(b.key));
  return {as_of: review.as_of, recent_needing_contact: review.recent_needing_contact,
    backfill_needing_contact: review.backfill_needing_contact, batches};
}

module.exports = {buildBatches};
if (require.main === module) {
  const catalog = JSON.parse(fs.readFileSync(process.argv[2] || 'catalog.json'));
  console.log(JSON.stringify(buildBatches(catalog), null, 2));
}
