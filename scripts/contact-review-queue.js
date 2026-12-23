'use strict';
// Review worklist only: never publishes a contact or promotes a discovery candidate.
const fs = require('node:fs');
const {createHash} = require('node:crypto');
const contacts = require('../contacts');
const triggers = require('../triggers');

function buildQueue(catalog, asOf = new Date(catalog.validated_at), {includePartial=false} = {}) {
  if (!Number.isFinite(asOf.getTime()) || !Array.isArray(catalog.records)) {
    throw new Error('Expected a catalog with records and a valid review date');
  }
  const seen = new Set();
  const queue = [], researchOnly = [];
  const profile_stages={RESEARCH_ONLY:0,ONE_VERIFIED_WORK_CHANNEL:0,COMPLETE:0};
  let triggerBacked=0;
  for (const person of catalog.records) {
    if (!person.id || seen.has(person.id)) throw new Error('Missing or duplicate catalog person ID');
    seen.add(person.id);
    const qualifyingEvents = (person.events || []).filter(event => {
      return contacts.eligibleEvent(event,triggers.actionable,asOf);
    }).sort((a, b) => Date.parse(b.date) - Date.parse(a.date));
    if (!qualifyingEvents.length) {
      researchOnly.push(person.id);
      profile_stages.RESEARCH_ONLY++;
      continue;
    }
    triggerBacked++;
    const missing_fields=contacts.missingWorkFields(person,asOf);
    const profile_stage=missing_fields.length===0?'COMPLETE':missing_fields.length===1?
      'ONE_VERIFIED_WORK_CHANNEL':'RESEARCH_ONLY';
    profile_stages[profile_stage]++;
    if (missing_fields.length<2) {
      if(!includePartial||!missing_fields.length)continue;
    }
    const event = qualifyingEvents[0];
    queue.push({
      id: person.id, name: person.person_name, company: person.company,
      issuer_cik: person.issuer_cik || null, person_cik: person.person_cik || null,
      priority: (asOf - Date.parse(event.date)) / 864e5 <= 30 ? 'RECENT' : 'BACKFILL',
      trigger_date: event.date, trigger_source: event.source_url,
      trigger_type: event.trigger_type || event.classification,
      trigger_refs: qualifyingEvents.map(e=>({id:e.id??null,accession:e.accession??null,date:e.date,
        type:e.trigger_type||e.classification,source_url:e.source_url})),
      profile_stage,
      role_as_disclosed: person.role||null,
      // A filing issuer or old title is not proof of a current employer/role.
      current_employer: 'UNVERIFIED',
      current_role: 'UNVERIFIED',
      reviewed_employer_evidence: [...new Map(contacts.namedWorkRoutes(person,asOf)
        .map(r=>[r.source_url,{organization:r.organization||null,source_url:r.source_url,reviewed_at:r.reviewed_at}])).values()],
      missing_fields,
      contact_status: contacts.status(person, asOf),
      expired_routes: contacts.freshness(person, asOf).expired
    });
  }
  queue.sort((a, b) => (a.priority==='RECENT'?0:1)-(b.priority==='RECENT'?0:1) ||
    b.missing_fields.length-a.missing_fields.length ||
    Date.parse(b.trigger_date) - Date.parse(a.trigger_date) || a.id.localeCompare(b.id));
  return {as_of: asOf.toISOString(), total: seen.size, trigger_backed:triggerBacked,
    profile_stages, advisor_ready:profile_stages.COMPLETE,
    recent_needing_contact: queue.filter(row => row.priority === 'RECENT').length,
    backfill_needing_contact: queue.filter(row => row.priority === 'BACKFILL').length,
    research_only: researchOnly.length, queue, research_only_ids: researchOnly};
}

function measureLift(before, after, {recentOnly=false} = {}) {
  const baselineTime=new Date(before.validated_at), candidateTime=new Date(after.validated_at);
  if (!(candidateTime>=baselineTime)) throw Error('Candidate must have a valid timestamp at or after the baseline');
  const eligible=buildQueue(before,baselineTime,{includePartial:true});
  const rejected=new Set(eligible.research_only_ids);
  const incomplete=new Map(eligible.queue.map(row=>[row.id,row]));
  const latest=new Map(after.records.map(person=>[person.id,person]));
  if(latest.size!==after.records.length) throw Error('Duplicate candidate IDs');
  const candidateQueue=buildQueue(after,candidateTime,{includePartial:true});
  const candidateResearch=new Set(candidateQueue.research_only_ids);
  const recentIds=recentOnly?recentEligible(before,baselineTime):null;
  const result={cohort:0,retained:0,baseline:{any:0,both:0},candidate:{any:0,both:0}};
  for(const p of before.records){
    if(rejected.has(p.id)|| (recentIds&&!recentIds.has(p.id))) continue;
    result.cohort++;
    const start=incomplete.get(p.id)?.missing_fields.length??0;
    result.baseline.any+=Number(start<2);
    result.baseline.both+=Number(start===0);
    const next=latest.get(p.id);
    // A reused stable ID alone does not prove issuer/person continuity.
    if(!next||candidateResearch.has(p.id)||next.person_name!==p.person_name||
       next.issuer_cik!==p.issuer_cik||next.company!==p.company) continue;
    result.retained++;
    const end=2-contacts.missingWorkFields(next,candidateTime).length;
    result.candidate.any+=Number(end>0);
    result.candidate.both+=Number(end===2);
  }
  result.target={any:6*result.baseline.any,both:6*result.baseline.both};
  result.met={any:result.baseline.any>0&&result.candidate.any>=result.target.any,
    both:result.baseline.both>0&&result.candidate.both>=result.target.both};
  return result;
}

function recentEligible(catalog, asOf) {
  // Run the same source-backed event gate with contacts masked, so complete
  // people remain in the frozen recent cohort as well as incomplete people.
  const records=catalog.records.map(p=>({...p,contacts:undefined}));
  return new Set(buildQueue({...catalog,records},asOf).queue.filter(row=>row.priority==='RECENT').map(row=>row.id));
}

module.exports = {buildQueue,measureLift};
if (require.main === module) {
  if(process.argv[2]==='--compare'){
    const [before,after]=process.argv.slice(3,5).map(file=>JSON.parse(fs.readFileSync(file)));
    console.log(JSON.stringify(measureLift(before,after,{recentOnly:process.argv.includes('--recent-only')})));
  } else {
  const raw = fs.readFileSync(process.argv[2] || 'catalog.json');
  const catalog = JSON.parse(raw);
  const worklist=process.argv[3]==='--worklist';
  const report=buildQueue(catalog, !worklist&&process.argv[3] ?
    new Date(process.argv[3]) : undefined,{includePartial:worklist});
  if(worklist){
    report.catalog_sha256=createHash('sha256').update(raw).digest('hex');
    delete report.research_only_ids;
  }
  console.log(JSON.stringify(report));
  }
}
