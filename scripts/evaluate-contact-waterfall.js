'use strict';
// Offline, private benchmark: never sends lookups or changes reviewed-contacts.json.
const fs=require('node:fs');
const clean = value => typeof value==='string' ? value.normalize('NFKC').trim().toLowerCase().replace(/\s+/g,' ') : '';
const providerLabel = value => /^[a-z][a-z0-9_-]{0,31}$/.test(value||'');
const generic = /^(info|contact|hello|support|sales|office|reception|admin|investors|investorrelations|ir|press|media|team|help|legal|enquiries|inquiries)([+._-]|@)/;
const time = value => typeof value==='string' && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  Number.isFinite(Date.parse(value)) && new Date(value+'T00:00:00Z').toISOString().slice(0,10)===value ? Date.parse(value) : NaN;
const https = value => {
  try{const u=new URL(value);return u.protocol==='https:'&&!u.username&&!u.password?u:null;}catch{return null;}
};
function routeValue(kind,value,domain) {
  if(kind==='PHONE') return /^\+1[2-9]\d{2}[2-9]\d{6}$/.test(value||'') ? value : null;
  const address=clean(value);
  return kind==='EMAIL' && /^[a-z0-9][a-z0-9._%+-]*@[a-z0-9.-]+$/.test(address) &&
    !generic.test(address) && address.split('@')[1]===domain ? address : null;
}

function evaluate({cohort, bindings, providers, candidates, decisions, asOf}) {
  const date=time(asOf);
  if(!Number.isFinite(date)||!Array.isArray(cohort)||!cohort.length||cohort.length>200||
     !Array.isArray(bindings)||!Array.isArray(candidates)||!Array.isArray(decisions)||
     !Array.isArray(providers)||!providers.length||new Set(providers).size!==providers.length||
     !providers.every(providerLabel)) throw Error('Invalid bounded cohort, providers, or as-of date');
  const starts=new Map(cohort.map(p=>[p.id,p]));
  if(starts.size!==cohort.length||cohort.some(p=>typeof p.id!=='string'||!p.id||
      typeof p.name!=='string'||!p.name||!Array.isArray(p.missing_fields)||!p.missing_fields.length||
      p.missing_fields.some(x=>!['EMAIL','PHONE'].includes(x))||new Set(p.missing_fields).size!==p.missing_fields.length)) throw Error('Invalid cohort row');
  const profile=new Map(bindings.map(b=>[b.id,b]));
  if(profile.size!==bindings.length||bindings.some(b=>!starts.has(b.id))) throw Error('Unexpected or duplicate identity binding');
  const channels=new Map(), claims=new Map(), seen=new Set(), review=new Map();
  const rejected={}, stages=[];
  let invalid=0;
  for(const row of decisions) {
    if(typeof row.candidate_id!=='string'||!row.candidate_id||
       !['CONFIRMED','REJECTED','UNRESOLVED'].includes(row.status)||review.has(row.candidate_id))
      throw Error('Invalid or duplicate reviewer decision');
    review.set(row.candidate_id,row);
  }
  const addReject=reason=>{rejected[reason]=(rejected[reason]||0)+1;invalid++;};
  for(const row of candidates){
    if(!providerLabel(row.provider)||!providers.includes(row.provider)||
      typeof row.candidate_id!=='string'||!row.candidate_id||seen.has(row.candidate_id))
      throw Error('Unexpected provider or duplicate candidate ID');
    seen.add(row.candidate_id);
    const p=starts.get(row.id),b=profile.get(row.id), source=https(b?.identity_url);
    const reviewed=time(b?.reviewed_at), observed=time(row.observed_at);
    const age=(date-reviewable(reviewed,observed))/864e5;
    if(!p||!b||!source||!Number.isFinite(age)||age<0||age>90||reviewed>date||observed>date||
       clean(b.issuer_cik)!==clean(p.issuer_cik)||clean(b.issuer_name)!==clean(p.company)||
       clean(b.filing_name)!==clean(p.name)||!clean(b.employer)||!clean(b.role)||!clean(b.name)||
       !clean(b.domain)||clean(row.name)!==clean(b.name)||clean(row.employer)!==clean(b.employer)||
       clean(row.role)!==clean(b.role)||clean(row.employer_domain)!==clean(b.domain)){
      addReject('IDENTITY_OR_FRESHNESS');continue;
    }
    const target=routeValue(row.kind,row.target,clean(b.domain));
    if(row.scope!=='DIRECT_WORK'||!target||(row.kind==='PHONE'&&
       (row.mobile!==false||!Array.isArray(b.shared_numbers)||b.shared_numbers.includes(target)))){
      addReject('NOT_DIRECT_WORK');continue;
    }
    const key=row.kind+':'+target;
    if(!claims.has(key))claims.set(key,new Set());
    claims.get(key).add(p.id);
    if(!channels.has(row.provider))channels.set(row.provider,[]);
    channels.get(row.provider).push({row,key,target,b});
  }
  if([...review.keys()].some(id=>!seen.has(id)))throw Error('Reviewer decision refers to an unknown candidate');
  const filled=new Map();
  const counts=()=>({any:[...filled.values()].filter(set=>set.size).length,
    both:[...filled.values()].filter(set=>set.size===2).length});
  cohort.forEach(p=>filled.set(p.id,new Set(['EMAIL','PHONE'].filter(kind=>!p.missing_fields.includes(kind)))));
  const before=counts();
  for(const provider of providers){
    const start=counts(),confirmed=new Set(),pending=new Set();
    let independentRejections=0, conflicts=0;
    for(const {row,key,target,b} of channels.get(provider)||[]){
      if(claims.get(key).size>1){conflicts++;continue;}
      const d=review.get(row.candidate_id);
      if(d?.status==='REJECTED'){independentRejections++;continue;}
      if(!d||d.status!=='CONFIRMED'){pending.add(row.id);continue;}
      const source=https(d.source_url), identity=https(b.identity_url), confirmedDate=time(d.reviewed_at);
      if(!source||!(source.hostname===identity.hostname||source.hostname===clean(b.domain)||
          source.hostname==='www.'+clean(b.domain))||
         !Number.isFinite(confirmedDate)||confirmedDate>date||confirmedDate<time(row.observed_at)||
         !/^[a-f0-9]{64}$/.test(d.evidence_sha256||'')||d.matched_target!==target){
        pending.add(row.id);continue;
      }
      confirmed.add(row.id);
      filled.get(row.id).add(row.kind);
    }
    const end=counts();
    stages.push({provider,confirmed_profiles:confirmed.size,review_pending_profiles:pending.size,
      reviewer_rejections:independentRejections,cross_person_route_conflicts:conflicts,
      new_contactable:end.any-start.any,new_complete:end.both-start.both});
  }
  return {as_of:asOf,people:cohort.length,identity_bindings:profile.size,input_count:candidates.length,
    rejected_input_count:invalid,rejected,before,after:counts(),stages};
}
function reviewable(reviewed,observed){return Math.min(reviewed,observed);}
module.exports={evaluate};
if(require.main===module){
  try{
    const p=process.argv[2];if(!p||fs.statSync(p).size>10_000_000)throw Error('Expected bounded local input');
    console.log(JSON.stringify(evaluate(JSON.parse(fs.readFileSync(p,'utf8'))),null,2));
  }catch(error){console.error(error.message);process.exitCode=1;}
}
