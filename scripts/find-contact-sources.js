'use strict';
// Internal source discovery. Search results are leads, never approved contact routes.
const fs = require('node:fs');
const {buildQueue} = require('./contact-review-queue');
const clean = value => String(value || '').replace(/[^\p{L}\p{N} .&'-]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 100);

async function discover(catalog, {limit=10, search} = {}) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 50) throw Error('limit must be 1–50');
  const records = new Map(catalog.records.map(p => [p.id,p]));
  const results = [];
  for (const row of buildQueue(catalog,new Date(catalog.validated_at),{includePartial:true}).queue.slice(0,limit)) {
    const query = [clean(row.name), clean(row.company), clean(records.get(row.id).role),
      row.missing_fields.includes('EMAIL')?'work email':'',
      row.missing_fields.includes('PHONE')?'office phone':'',
      'official profile contact'].filter(Boolean).join(' ');
    const matches = search ? await search(query) : [];
    const candidate_urls = [...new Set(matches.flatMap(match => {
      try {
        const url = new URL(match.url);
        return url.protocol === 'https:' && !url.username && !url.password ? [url.href] : [];
      } catch { return []; }
    }))].slice(0,5);
    results.push({id:row.id, issuer_cik:row.issuer_cik, priority:row.priority,
      missing_fields:row.missing_fields, query, candidate_urls, state:!search ? 'SEARCH_NOT_RUN' :
        candidate_urls.length ? 'NEEDS_SOURCE_REVIEW' : 'NO_CANDIDATE_URL'});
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
    const live = process.argv.includes('--search');
    const key = process.env.MOCEAN_BRAVE_SEARCH_KEY;
    if (live && !key) throw Error('MOCEAN_BRAVE_SEARCH_KEY required for --search');
    const catalog = JSON.parse(fs.readFileSync(process.argv[2] || 'catalog.json'));
    const results = await discover(catalog, {limit:Number(process.argv[3] || 10),
      search:live ? q=>brave(q,key) : undefined});
    console.log(JSON.stringify(results,null,2));
  })().catch(error=>{console.error(error.message);process.exitCode=1;});
}
