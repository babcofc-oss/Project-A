'use strict';
// Private benchmark planning. No provider requests, contact values, or catalog writes.
const fs=require('node:fs');
const {createHash}=require('node:crypto');
const {buildQueue}=require('./contact-review-queue');
const hash=id=>createHash('sha256').update('mocean-enrichment-v1:'+id).digest('hex');
function benchmark(catalog,limit=50){
  if(!Number.isInteger(limit)||limit<1||limit>50)throw Error('limit must be 1–50');
  const q=buildQueue(catalog,new Date(catalog.validated_at),{includePartial:true});
  const recent=q.queue.filter(row=>row.priority==='RECENT');
  const issuers=new Set();
  const sample=[];
  for(const row of [...recent].sort((a,b)=>hash(a.id).localeCompare(hash(b.id)))){
    const key=row.issuer_cik||row.id;
    if(issuers.has(key))continue;
    issuers.add(key);
    sample.push({id:row.id,name:row.name,company:row.company,issuer_cik:row.issuer_cik,
      missing_fields:row.missing_fields});
    if(sample.length===limit)break;
  }
  return {as_of:q.as_of,eligible_recent:recent.length,
    missing_email:recent.filter(x=>x.missing_fields.includes('EMAIL')).length,
    missing_phone:recent.filter(x=>x.missing_fields.includes('PHONE')).length,
    missing_both:recent.filter(x=>x.missing_fields.length===2).length,
    sample};
}
module.exports={benchmark};
if(require.main===module){
  const c=JSON.parse(fs.readFileSync(process.argv[2]||'catalog.json'));
  console.log(JSON.stringify(benchmark(c,Number(process.argv[3]||50)),null,2));
}
