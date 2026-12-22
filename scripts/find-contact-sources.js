'use strict';
// Internal source discovery. Search results are leads, never approved contact routes.
const fs = require('node:fs');
const {buildQueue} = require('./contact-review-queue');
const territory = require('../territory');
const clean = value => String(value || '').replace(/[^\p{L}\p{N} .&'-]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 100);

function httpsUrl(value) {
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' && !url.username && !url.password) return url;
  } catch {}
  return null;
}

function prioritize(queue) {
  // A finite search budget must finish partial profiles as well as find new
  // contacts. Keep recent evidence ahead of backfill in both lanes.
  return ['RECENT','BACKFILL'].flatMap(priority => {
    const rows=queue.filter(row=>row.priority===priority);
    const partial=rows.filter(row=>row.missing_fields.length===1);
    const untouched=rows.filter(row=>row.missing_fields.length===2);
    const ordered=[];
    for(let i=0;i<Math.max(partial.length,untouched.length);i++){
      if(partial[i]) ordered.push(partial[i]);
      if(untouched[i]) ordered.push(untouched[i]);
    }
    return ordered;
  });
}

async function discover(catalog, {limit=10, search, affiliations={}, zip, radius=50, recentOnly=false} = {}) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 50) throw Error('limit must be 1–50');
  if (!Number.isFinite(radius) || radius <= 0 || radius > 250) throw Error('radius must be greater than 0 and no more than 250 miles');
  const origin = zip === undefined ? null : territory.postalOrigin(zip, require('../postal-reference.json'));
  if (zip !== undefined && !origin) throw Error('ZIP not in bundled U.S. postal reference');
  const places = origin ? territory.index(require('../territories.json').places) : null;
  const records = new Map(catalog.records.map(p => [p.id,p]));
  const queue = buildQueue(catalog,new Date(catalog.validated_at),{includePartial:true}).queue
    .filter(row => !recentOnly || row.priority === 'RECENT').filter(row => {
      if (!origin) return true;
      const point = territory.resolve(records.get(row.id).location || {},places);
      const miles = point ? territory.distance(origin,point) : null;
      return miles !== null && miles <= radius;
    });
  const results = [];
  for (const row of prioritize(queue).slice(0,limit)) {
    const query = [clean(row.name), clean(row.company), clean(records.get(row.id).role),
      row.missing_fields.includes('EMAIL')?'work email':'',
      row.missing_fields.includes('PHONE')?'office phone':'',
      'official profile contact'].filter(Boolean).join(' ');
    // Follow a different employer only when a reviewer supplied a source for
    // the link to this exact catalog ID. Search hits never establish identity.
    const affiliation=Object.hasOwn(affiliations,row.id)?affiliations[row.id]:null;
    const affiliationName=clean(affiliation?.organization);
    const affiliationSource = affiliationName ? httpsUrl(affiliation?.source_url) : null;
    const targetFields=[row.missing_fields.includes('EMAIL')?'work email':'',
      row.missing_fields.includes('PHONE')?'office phone':''].filter(Boolean).join(' ');
    const followup=affiliationSource
      ? [clean(row.name),affiliationName,targetFields,'official staff profile'].join(' ')
      : [clean(row.name),clean(row.company),'current employer executive biography board affiliation'].join(' ');
    const organization = affiliationSource ? affiliationName : clean(row.company);
    const bioQuery=[clean(row.name),organization,'leadership biography contact filetype:pdf'].join(' ');
    const scoped = affiliationSource && [clean(row.name),organization,targetFields,'site:'+affiliationSource.hostname].join(' ');
    const cardQuery=row.missing_fields.includes('EMAIL') &&
      [clean(row.name),organization,'official profile virtual business card vCard'].join(' ');
    const queries = [...new Set([scoped,query,followup,cardQuery,bioQuery,...row.missing_fields.map(kind =>
      [clean(row.name), organization, kind==='EMAIL'?'work email':'direct office phone', 'official staff directory'].join(' ')
    )].filter(Boolean))];
    const outcomes = search ? await Promise.allSettled(queries.map(async q => {
      const hits=await search(q);
      if(!Array.isArray(hits)) throw Error('Invalid search result');
      return hits;
    })) : [];
    const matches=outcomes.filter(item=>item.status==='fulfilled').map(item=>item.value);
    const failed=outcomes.length-matches.length;
    // Give each query a chance to surface a candidate; don't let one broad
    // query take the entire review budget. Never consume snippet contact data.
    const candidates = new Set();
    for (let rank=0; rank<5 && candidates.size<5; rank++) {
      for (const items of matches) {
        const url=httpsUrl(items[rank]?.url);
        if (url) { url.hash=''; candidates.add(url.href); }
        if (candidates.size===5) break;
      }
    }
    const candidate_urls = [...candidates];
    results.push({id:row.id, issuer_cik:row.issuer_cik, priority:row.priority,
      trigger_date:row.trigger_date, trigger_source:row.trigger_source,
      ...(origin ? {market_zip:zip,radius_miles:radius} : {}),
      missing_fields:row.missing_fields, query, followup_query:followup, queries, candidate_urls,
      search_queries_succeeded:matches.length, search_queries_failed:failed,
      state:!search ? 'SEARCH_NOT_RUN' : failed===outcomes.length ? 'SEARCH_FAILED' :
        candidate_urls.length ? 'NEEDS_SOURCE_REVIEW' : failed ? 'SEARCH_INCOMPLETE' : 'NO_CANDIDATE_URL'});
    // Do not keep spending requests during a completely failed provider batch.
    // The CLI retains this row, stops, and returns a non-zero exit status.
    if(search && failed===outcomes.length) break;
  }
  return results;
}

async function brave(query, key) {
  const url = new URL('https://api.search.brave.com/res/v1/web/search');
  url.search = new URLSearchParams({q:query,count:'5',country:'US'});
  const response = await fetch(url, {headers:{'Accept':'application/json','X-Subscription-Token':key},
    redirect:'error', signal:AbortSignal.timeout(10000)});
  if (!response.ok) throw Error(`Search API HTTP ${response.status}; no source approvals made`);
  return (await response.json()).web?.results || [];
}

module.exports = {discover};
if (require.main === module) {
  (async()=>{
    const args = process.argv.slice(2);
    const options = {}, positional = [];
    let live = false;
    for (let i=0; i<args.length; i++) {
      const arg=args[i];
      if (arg==='--search') live=true;
      else if (arg==='--recent-only') options.recentOnly=true;
      else if (['--zip','--radius','--affiliations'].includes(arg)) {
        const value=args[++i];
        if (!value || value.startsWith('--')) throw Error(`${arg} needs a value`);
        if (arg==='--zip') options.zip=value;
        else if (arg==='--radius') options.radius=Number(value);
        else options.affiliations=JSON.parse(fs.readFileSync(value));
      } else if (arg.startsWith('--')) throw Error(`Unknown option: ${arg}`);
      else positional.push(arg);
    }
    if (positional.length>2) throw Error('Expected catalog path and optional limit');
    if (options.radius!==undefined && options.zip===undefined) throw Error('--radius requires --zip');
    const key = process.env.MOCEAN_BRAVE_SEARCH_KEY;
    if (live && !key) throw Error('MOCEAN_BRAVE_SEARCH_KEY required for --search');
    const catalog = JSON.parse(fs.readFileSync(positional[0] || 'catalog.json'));
    const results = await discover(catalog, {limit:Number(positional[1] || 10),
      ...options,search:live ? q=>brave(q,key) : undefined});
    console.log(JSON.stringify(results,null,2));
    if(results.some(row=>row.state==='SEARCH_FAILED')) process.exitCode=1;
  })().catch(error=>{console.error(error.message);process.exitCode=1;});
}
