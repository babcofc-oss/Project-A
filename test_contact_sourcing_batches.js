'use strict';
const assert = require('node:assert/strict');
const {buildBatches} = require('./scripts/contact-sourcing-batches');
const make = (id, issuer_cik, date) => ({id, issuer_cik, company:'Shared display name',
  events:[{date, classification:'LIQUIDITY', source_url:'https://www.sec.gov/example', sha256:'a'.repeat(64)}]});
const result = buildBatches({validated_at:'2026-12-10T12:00:00Z', records:[
  make('a','123','2026-12-08'),make('b','123','2026-12-09'),make('c','123','2026-05-01'),
  make('d','456','2026-12-08'),make('e',null,'2026-12-08'),make('f',null,'2026-12-08')
]});
assert.deepEqual(result.batches.map(x=>[x.key,x.recent,x.backfill]),[
  ['issuer:123',2,1],['issuer:456',1,0],['record:e',1,0],['record:f',1,0]]);
assert.equal(result.recent_needing_contact,5);
assert.equal(result.backfill_needing_contact,1);
console.log('Contact sourcing batches verified');
