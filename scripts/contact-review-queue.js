'use strict';
// Review worklist only: never publishes a contact or promotes a discovery candidate.
const fs = require('node:fs');
const contacts = require('../contacts');
const triggers = require('../triggers');

function buildQueue(catalog, asOf = new Date(catalog.validated_at)) {
  if (!Number.isFinite(asOf.getTime()) || !Array.isArray(catalog.records)) {
    throw new Error('Expected a catalog with records and a valid review date');
  }
  const seen = new Set();
  const queue = [], researchOnly = [];
  let advisorReady = 0;
  for (const person of catalog.records) {
    if (!person.id || seen.has(person.id)) throw new Error('Missing or duplicate catalog person ID');
    seen.add(person.id);
    const qualifyingEvents = (person.events || []).filter(event => {
      const date = new Date(event.date);
      return event.date && date <= asOf && triggers.actionable(event) &&
        /^https:\/\//.test(event.source_url || '') && /^[a-f0-9]{64}$/.test(event.sha256 || '');
    }).sort((a, b) => Date.parse(b.date) - Date.parse(a.date));
    if (!qualifyingEvents.length) {
      researchOnly.push(person.id);
      continue;
    }
    if (contacts.status(person, asOf) === 'named') {
      advisorReady++;
      continue;
    }
    const event = qualifyingEvents[0];
    queue.push({
      id: person.id, name: person.person_name, company: person.company,
      issuer_cik: person.issuer_cik || null, person_cik: person.person_cik || null,
      priority: (asOf - Date.parse(event.date)) / 864e5 <= 30 ? 'RECENT' : 'BACKFILL',
      trigger_date: event.date, trigger_source: event.source_url,
      trigger_type: event.trigger_type || event.classification,
      contact_status: contacts.status(person, asOf),
      expired_routes: contacts.freshness(person, asOf).expired
    });
  }
  queue.sort((a, b) => Date.parse(b.trigger_date) - Date.parse(a.trigger_date) || a.id.localeCompare(b.id));
  return {as_of: asOf.toISOString(), total: seen.size, advisor_ready: advisorReady,
    recent_needing_contact: queue.filter(row => row.priority === 'RECENT').length,
    backfill_needing_contact: queue.filter(row => row.priority === 'BACKFILL').length,
    research_only: researchOnly.length, queue, research_only_ids: researchOnly};
}

module.exports = {buildQueue};
if (require.main === module) {
  const catalog = JSON.parse(fs.readFileSync(process.argv[2] || 'catalog.json'));
  console.log(JSON.stringify(buildQueue(catalog, process.argv[3] ? new Date(process.argv[3]) : undefined)));
}
