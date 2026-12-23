(function(root){
 'use strict';
 const scopes=new Set(['COMPANY_CHANNEL','ACQUIRER_CHANNEL','NAMED_PROFESSIONAL','PROFESSIONAL_PROFILE']);
 function safeHttps(value){try{const u=new URL(value);return u.protocol==='https:'&&!u.username&&!u.password;}catch{return false;}}
 function isWorkPhone(r){
  return /^\+1\d{10}$/.test(r.target)||r.scope==='NAMED_PROFESSIONAL'&&/^\+1\d{10};ext=\d{1,8}$/.test(r.target);
 }
 function reviewAge(r,asOf=new Date()){
  if(!r||!/^\d{4}-\d{2}-\d{2}$/.test(r.reviewed_at||''))return null;
  const parsed=Date.parse(r.reviewed_at);
  if(!Number.isFinite(parsed)||new Date(parsed).toISOString().slice(0,10)!==r.reviewed_at)return null;
  const age=Math.floor((Date.parse(asOf.toISOString().slice(0,10))-parsed)/86400000);
  return age>=0?age:null;
 }
 function current(r,asOf=new Date()){
  if(!r||!/^\d{4}-\d{2}-\d{2}$/.test(r.reviewed_at||''))return false;
  const age=reviewAge(r,asOf);
  return age!==null&&age<=90&&r.classification==='VERIFIED PUBLIC FACT'&&scopes.has(r.scope)&&safeHttps(r.source_url)&&/^contact-source-[a-z0-9-]+\.txt$/.test(r.raw_path||'')&&((r.kind==='WEBSITE'&&r.target===r.source_url)||(r.kind==='PHONE'&&isWorkPhone(r))||(r.kind==='EMAIL'&&/^[^\s@?&#]+@[^\s@?&#]+\.[^\s@?&#]+$/.test(r.target)))&&(!['NAMED_PROFESSIONAL','PROFESSIONAL_PROFILE'].includes(r.scope)||typeof r.person_id==='string');
 }
 function routes(person,asOf=new Date()){
  return (Array.isArray(person.contacts?.routes)?person.contacts.routes:[]).filter(r=>current(r,asOf)&&(!r.person_id||r.person_id===person.id)).sort((a,b)=>Number(['NAMED_PROFESSIONAL','PROFESSIONAL_PROFILE'].includes(b.scope))-Number(['NAMED_PROFESSIONAL','PROFESSIONAL_PROFILE'].includes(a.scope)));
 }
 function freshness(person,asOf=new Date()){
  const rs=Array.isArray(person.contacts?.routes)?person.contacts.routes:[];
  const valid=routes(person,asOf);
  const expired=rs.filter(r=>{const age=reviewAge(r,asOf);return age!==null&&age>90&&current(r,new Date(r.reviewed_at+'T00:00:00Z'))&&(!r.person_id||r.person_id===person.id);}).length;
  return {current:valid.length,expired,withheld:rs.length-valid.length-expired};
 }
 function status(person,asOf=new Date()){
  const rs=routes(person,asOf);
  return rs.some(r=>r.scope==='NAMED_PROFESSIONAL'&&['PHONE','EMAIL'].includes(r.kind))?'named':rs.some(r=>r.scope==='PROFESSIONAL_PROFILE')?'profile':rs.length?'company':'unknown';
 }
 function matches(person,filter,asOf=new Date()){return filter==='all'||status(person,asOf)===filter;}
 function brief(person,asOf=new Date()){
  const rs=routes(person,asOf);
  return (rs.length?rs.map(r=>`${r.organization} — ${r.label}: ${r.value}. ${r.scope}. ${r.purpose} Reviewed ${r.reviewed_at}; source ${r.source_url}.`).join(' '):'No current verified professional contact evidence.')+' Publication is verified; deliverability, reachability and consent UNKNOWN. Company channels and biographies do not establish direct person contact. No private email or phone is asserted.';
 }
 function eligibleEvent(e,actionable,asOf){
   const when=Date.parse(e.date);
   return Number.isFinite(when)&&when<=asOf.getTime()&&actionable(e)&&safeHttps(e.source_url)&&/^[a-f0-9]{64}$/.test(e.sha256||'');
 }
 function namedWorkRoutes(person,asOf=new Date()){
   return routes(person,asOf).filter(r=>r.person_id===person.id&&r.scope==='NAMED_PROFESSIONAL'&&
     ['PHONE','EMAIL'].includes(r.kind)&&/^[a-f0-9]{64}$/.test(r.sha256||''));
 }
 function missingWorkFields(person,asOf){
   const present=new Set(namedWorkRoutes(person,asOf).map(r=>r.kind));
   return ['EMAIL','PHONE'].filter(kind=>!present.has(kind));
 }
 function profileStage(person,actionable,asOf=new Date()){
   if(!(person.events||[]).some(e=>eligibleEvent(e,actionable,asOf)))return 'RESEARCH_ONLY';
   const missing=missingWorkFields(person,asOf).length;
   return missing===0?'COMPLETE':missing===1?'ONE_VERIFIED_WORK_CHANNEL':'RESEARCH_ONLY';
 }
 function prospectReady(person,actionable,asOf=new Date()){
   return profileStage(person,actionable,asOf)==='COMPLETE';
 }
 const api={current,routes,status,matches,brief,freshness,eligibleEvent,namedWorkRoutes,missingWorkFields,profileStage,prospectReady};
 if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.ProjectContacts=api;
})(typeof window!=='undefined'?window:globalThis);
