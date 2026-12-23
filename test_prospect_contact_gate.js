'use strict';
const assert=require('node:assert/strict');
const {prospectReady,profileStage}=require('./contacts');
const {actionable}=require('./triggers');
const now=new Date('2026-12-10T12:00:00Z'), sha='a'.repeat(64);
const person={id:'person-1',events:[{date:'2026-12-09',classification:'LIQUIDITY',source_url:'https://www.sec.gov/example',sha256:sha}]};
const route={kind:'EMAIL',scope:'NAMED_PROFESSIONAL',person_id:person.id,classification:'VERIFIED PUBLIC FACT',
  target:'alex@example.com',source_url:'https://example.com/alex',raw_path:'contact-source-alex.txt',reviewed_at:'2026-12-10',sha256:sha};
const check=(r,e=person.events)=>prospectReady({...person,events:e,contacts:{routes:r?[r]:[]}},actionable,now);
const phone={...route,kind:'PHONE',target:'+12025550123'};
assert.equal(check(route),false);
assert.equal(check(phone),false);
const classify=(routes,events=person.events)=>profileStage({...person,events,contacts:{routes}},actionable,now);
assert.equal(classify([route]),'ONE_VERIFIED_WORK_CHANNEL');
assert.equal(classify([phone]),'ONE_VERIFIED_WORK_CHANNEL');
assert.equal(classify([route,phone]),'COMPLETE');
assert.equal(classify([route,route]),'ONE_VERIFIED_WORK_CHANNEL');
assert.equal(classify([route,{...phone,scope:'COMPANY_CHANNEL'}]),'ONE_VERIFIED_WORK_CHANNEL');
assert.equal(classify([route,{...phone,reviewed_at:'2026-07-01'}]),'ONE_VERIFIED_WORK_CHANNEL');
assert.equal(classify([route,phone],[]),'RESEARCH_ONLY');
assert.equal(check(),false);
for(const change of [{person_id:'person-2'},{scope:'COMPANY_CHANNEL'},{reviewed_at:'2026-07-01'},{sha256:''}])
  assert.equal(classify([{...route,...change}]),'RESEARCH_ONLY');
assert.equal(check(route,[]),false);
assert.equal(check(route,[{...person.events[0],classification:'PROPOSED_SALE'}]),false);
assert.equal(check(route,[{...person.events[0],date:'2026-12-12'}]),false);
console.log('Complete, one-channel, and research-only gates verified');
