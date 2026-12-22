'use strict';
const assert=require('node:assert/strict');
const {evaluate}=require('./scripts/evaluate-contact-waterfall');
const contacts=require('./contacts');
const a='2026-12-22', digest='a'.repeat(64);
const names=['Alex Example','Drew Example','Quinn Example','Sam Example','Rory Example','Casey Example'];
const people=names.map((name,i)=>({id:'p'+i,name,issuer_cik:'001',company:'Issuer',missing_fields:i===0?['PHONE']:['PHONE','EMAIL']}));
const bindings=people.map(p=>({id:p.id,name:p.name,filing_name:p.name,employer:'Test Company',
  issuer_cik:p.issuer_cik,issuer_name:p.company,role:'Director',domain:'example.com',
  identity_url:'https://example.com/team/'+p.id,reviewed_at:a,shared_numbers:['+12025550190']}));
const make=(i,provider,kind,target,patch={})=>({id:people[i].id,candidate_id:provider+'-'+i+'-'+kind,
  provider,name:names[i],employer:'Test Company',employer_domain:'example.com',role:'Director',
  kind,target,scope:'DIRECT_WORK',mobile:false,observed_at:a,...patch});
const rows=[
  make(0,'primary','PHONE','+12025550100'),
  make(1,'primary','EMAIL','drew@example.com'),
  make(1,'secondary','EMAIL','drew@example.com'),
  make(1,'secondary','PHONE','+12025550101'),
  make(2,'primary','EMAIL','quinn@example.com',{employer:'Wrong company'}),
  make(2,'secondary','EMAIL','quinn@example.com',{observed_at:'2026-08-01'}),
  make(2,'secondary','PHONE','+12025550190'),
  make(3,'primary','PHONE','+12025550102',{mobile:true}),
  make(3,'secondary','EMAIL','info@example.com'),
  make(4,'primary','PHONE','+12025550103'),
  make(5,'secondary','PHONE','+12025550103'),
  make(3,'primary','EMAIL','sam@example.com'),
  make(4,'secondary','EMAIL','rory@example.com'),
  make(5,'primary','EMAIL','casey@example.com')
];
const proof=(row,patch={})=>({candidate_id:row.candidate_id,status:'CONFIRMED',
  source_url:'https://example.com/team/'+row.id,reviewed_at:a,matched_target:row.target,evidence_sha256:digest,...patch});
const packets={cohort:people,bindings,providers:['primary','secondary'],asOf:a,candidates:rows,
  decisions:[...rows.slice(0,4).map(r=>proof(r)),proof(rows[9]),proof(rows[10]),
    proof(rows[11],{source_url:'https://broker.example/result'}),
    proof(rows[12],{matched_target:'wrong@example.com'}),
    proof(rows[13],{status:'REJECTED'})]};
const result=evaluate(packets);
assert.deepEqual(result.before,{any:1,both:0});
assert.deepEqual(result.after,{any:2,both:2});
assert.deepEqual(result.rejected,{IDENTITY_OR_FRESHNESS:2,NOT_DIRECT_WORK:3});
assert.deepEqual(result.stages.map(x=>[x.new_contactable,x.new_complete,x.review_pending_profiles,
  x.reviewer_rejections,x.cross_person_route_conflicts]),[[1,1,1,1,1],[0,1,1,0,1]]);
assert.doesNotMatch(JSON.stringify(result),/@example.com|1202555/);
assert.throws(()=>evaluate({...packets,decisions:[...packets.decisions,packets.decisions[0]]}),/duplicate/i);
assert.deepEqual(evaluate({...packets,decisions:[]}).after,result.before);
const route={target:'+12025550100;ext=6508',kind:'PHONE',scope:'NAMED_PROFESSIONAL',
  person_id:'p0',classification:'VERIFIED PUBLIC FACT',source_url:'https://example.com/team/p0',
  raw_path:'contact-source-example.txt',reviewed_at:a};
assert.equal(contacts.current(route,new Date(a)),true);
assert.equal(contacts.current({...route,scope:'COMPANY_CHANNEL'},new Date(a)),false);
assert.equal(contacts.current({...route,target:'+12025550100;ext=6508;phone-context=bad'},new Date(a)),false);
console.log('Waterfall: collisions, stale data, work-only routes, identity, independent review, and incremental yield passed');
