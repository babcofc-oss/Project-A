'use strict';
const assert = require('node:assert/strict');
const {buildQueue,measureLift} = require('./scripts/contact-review-queue');
const event = date => ({date, classification: 'LIQUIDITY',
  source_url: 'https://www.sec.gov/example', sha256: 'a'.repeat(64)});
const row = (id, date) => ({id, events: [event(date)]});
const named = {scope: 'NAMED_PROFESSIONAL', kind: 'PHONE',
  target: '+12025550123', person_id: 'verified', classification: 'VERIFIED PUBLIC FACT',
  source_url: 'https://example.com/profile', raw_path: 'contact-source-test.txt',
  reviewed_at: '2026-12-08', sha256:'a'.repeat(64)};
const catalog = {validated_at: '2026-12-09T12:00:00Z', records: [
  row('old', '2026-05-01'), row('future', '2026-12-10'),
  {...row('verified', '2026-12-08'), contacts: {routes: [named]}},
  {...row('wrong-person', '2026-12-08'), contacts: {routes: [named]}},
  {...row('expired', '2026-12-07'), contacts: {routes: [
    {...named, person_id: 'expired', reviewed_at: '2026-01-01'}]}}
]};
const result = buildQueue(catalog);
assert.equal(result.advisor_ready, 0);
assert.deepEqual(result.profile_stages,{RESEARCH_ONLY:4,ONE_VERIFIED_WORK_CHANNEL:1,COMPLETE:0});
assert.deepEqual(result.queue.map(r => [r.id, r.priority, r.expired_routes]), [
  ['wrong-person', 'RECENT', 0], ['expired', 'RECENT', 1], ['old', 'BACKFILL', 0]]);
assert.deepEqual(result.research_only_ids, ['future']);
const partial=buildQueue(catalog,new Date(catalog.validated_at),{includePartial:true});
assert.deepEqual(partial.queue.find(x=>x.id==='verified').missing_fields,['EMAIL']);
assert.equal(partial.queue.find(x=>x.id==='verified').current_employer,'UNVERIFIED');
assert.equal(partial.queue.find(x=>x.id==='verified').trigger_refs[0].source_url,'https://www.sec.gov/example');
assert.doesNotMatch(JSON.stringify(partial),/12025550123/);
assert.deepEqual(partial.queue.find(x=>x.id==='wrong-person').missing_fields,['EMAIL','PHONE']);
assert.throws(() => buildQueue({...catalog, records: [catalog.records[0], catalog.records[0]]}), /duplicate/);
const workEmail={...named,kind:'EMAIL',target:'work@example.com'};
const withBoth=structuredClone(catalog);
withBoth.records.find(p=>p.id==='verified').contacts.routes.push(workEmail);
withBoth.records.find(p=>p.id==='wrong-person').contacts.routes.push({...workEmail,person_id:'wrong-person'});
withBoth.records.push({...row('new', '2026-12-08'),contacts:{routes:[{...workEmail,person_id:'new'}]}});
const lift=measureLift(catalog,withBoth,{recentOnly:true});
assert.equal(lift.cohort,3);
assert.deepEqual(lift.baseline,{any:1,both:0});
assert.deepEqual(lift.candidate,{any:2,both:1});
assert.deepEqual(lift.met,{any:false,both:false});
withBoth.records.find(p=>p.id==='verified').issuer_cik='wrong-issuer';
assert.deepEqual(measureLift(catalog,withBoth).candidate,{any:1,both:0});
withBoth.validated_at='2026-01-01';
assert.throws(()=>measureLift(catalog,withBoth),/timestamp/);
console.log('Contact review queue checks passed');
