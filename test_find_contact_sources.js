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
    assert.match(q,/Alex Example Example Inc/);
    return [{url:'https://example.com/people/alex',email:'unverified@example.com'},
      {url:'http://example.com'},{url:'https://user@example.com'}];
  }});
  assert.deepEqual(rows[0].candidate_urls,['https://example.com/people/alex']);
  assert.equal(rows[0].state,'NEEDS_SOURCE_REVIEW');
  assert.ok(rows[0].queries.some(q=>/work email official staff directory/.test(q)));
  assert.ok(rows[0].queries.some(q=>/direct office phone official staff directory/.test(q)));
  assert.ok(rows[0].queries.some(q=>/leadership biography contact filetype:pdf/.test(q)));
  assert.ok(rows[0].queries.some(q=>/virtual business card vCard/.test(q)));
  assert.equal(rows[0].trigger_date,'2026-12-09');
  assert.ok(!JSON.stringify(rows).includes('unverified@example.com'));
  const verified=await discover(catalog,{affiliations:{'person-1':{
    organization:'Other Firm',source_url:'https://other.example/team/alex'}}});
  assert.match(verified[0].followup_query,/Alex Example Other Firm work email office phone/);
  assert.ok(verified[0].queries.some(q=>q.endsWith('site:other.example')));
  const unverified=await discover(catalog,{affiliations:{'person-1':{organization:'Guess'}}});
  assert.doesNotMatch(unverified[0].followup_query,/Guess/);
  const local={...catalog,records:[
    {...catalog.records[0],id:'local',location:{state:'PA',city:'Doylestown'}},
    {...catalog.records[0],id:'far',location:{state:'CA',city:'Los Angeles'}},
    {...catalog.records[0],id:'old',location:{state:'PA',city:'Doylestown'},
      events:[{...catalog.records[0].events[0],date:'2026-10-01'}]}
  ]};
  assert.deepEqual((await discover(local,{zip:'18901',radius:50,recentOnly:true})).map(r=>r.id),['local']);
  assert.deepEqual((await discover(local,{zip:'18901',radius:50})).map(r=>r.id),['local','old']);
  await assert.rejects(discover(local,{zip:'00000'}),/ZIP/);
  await assert.rejects(discover(local,{radius:-1}),/radius/);
  const fair=(await discover(catalog,{search:async q=>q.includes('direct office phone')
    ? [{url:'https://example.com/directory/phone'}]
    : Array.from({length:5},(_,i)=>({url:`https://example.com/p/${i}`}))}))[0];
  assert.ok(fair.candidate_urls.includes('https://example.com/directory/phone'));
  const outage=async()=>{throw Error('HTTP 429 details should not leak');};
  const failed=await discover(local,{search:outage});
  assert.equal(failed.length,1);
  assert.equal(failed[0].state,'SEARCH_FAILED');
  assert.equal(failed[0].search_queries_failed,failed[0].queries.length);
  assert.doesNotMatch(JSON.stringify(failed),/429/);
  const [recovered]=await discover(catalog,{search:async q=>{
    if(q.includes('filetype:pdf'))return outage();
    return [{url:'https://example.com/people/alex'}];
  }});
  assert.equal(recovered.state,'NEEDS_SOURCE_REVIEW');
  assert.equal(recovered.search_queries_failed,1);
  const [incomplete]=await discover(catalog,{search:async q=>q.includes('filetype:pdf')?outage():[]});
  assert.equal(incomplete.state,'SEARCH_INCOMPLETE');
  const [empty]=await discover(catalog,{search:async()=>[]});
  assert.equal(empty.state,'NO_CANDIDATE_URL');
  const base=catalog.records[0];
  const partial=id=>({...base,id,contacts:{routes:[{
    scope:'NAMED_PROFESSIONAL',kind:'PHONE',person_id:id,target:'+12025550123',
    classification:'VERIFIED PUBLIC FACT',source_url:'https://example.com/profile',
    raw_path:'contact-source-test.txt',reviewed_at:'2026-12-08',sha256:'a'.repeat(64)
  }]}});
  const mixed={...catalog,records:[base,partial('partial-b'),partial('partial-a'),
    {...base,id:'unstarted-2'}, {...partial('old-partial'),
      events:[{...base.events[0],date:'2026-10-09'}]}]};
  const ordered=await discover(mixed);
  assert.deepEqual(ordered.map(r=>r.id),['partial-a','person-1','partial-b','unstarted-2','old-partial']);
  assert.deepEqual(ordered[0].missing_fields,['EMAIL']);
  assert.ok(!ordered[0].queries.some(q=>q.includes('direct office phone')));
  console.log('Contact source discovery checks passed');
})().catch(e=>{console.error(e);process.exitCode=1;});
