'use strict';
const assert=require('node:assert/strict');
const {discover}=require('./scripts/find-contact-sources');
const catalog={validated_at:'2026-12-10T20:00:00Z',records:[{
  id:'person-1',person_name:'Alex Example',company:'Example Inc',role:'CFO',issuer_cik:'0001',
  events:[{date:'2026-12-09',classification:'LIQUIDITY',source_url:'https://www.sec.gov/example',sha256:'a'.repeat(64)}]
}]};
(async()=>{
  assert.equal((await discover(catalog))[0].state,'SEARCH_NOT_RUN');
  const rows=await discover(catalog,{search:async q=>{
    assert.match(q,/Alex Example Example Inc CFO/);
    return [{url:'https://example.com/people/alex',email:'unverified@example.com'},
      {url:'http://example.com'},{url:'https://user@example.com'}];
  }});
  assert.deepEqual(rows[0].candidate_urls,['https://example.com/people/alex']);
  assert.equal(rows[0].state,'NEEDS_SOURCE_REVIEW');
  assert.ok(!JSON.stringify(rows).includes('unverified@example.com'));
  await assert.rejects(discover(catalog,{search:async()=>{throw Error('HTTP 429');}}),/429/);
  console.log('Contact source discovery checks passed');
})().catch(e=>{console.error(e);process.exitCode=1;});
