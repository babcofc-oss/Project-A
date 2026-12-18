const assert=require('node:assert/strict');const c=require('./catalog.json');const fixture=require('./fixture-catalog.json');const api=require('./contacts.js');const intel=require('./intelligence.js');const manifest=require('./reviewed-contacts.json');const now=new Date('2026-10-05T12:00:00Z');const later=new Date('2027-01-05T12:00:00Z');
const find=id=>fixture.records.find(p=>p.id===id);const seaver=find('person-1243370-issuer-1090009'),gregoire=find('person-1601818-issuer-1280058');
assert.equal(api.status(seaver,now),'named');assert.equal(api.status(gregoire,now),'profile');
assert.equal(fixture.records.filter(p=>api.matches(p,'named',now)).length,1);assert.equal(fixture.records.filter(p=>api.matches(p,'profile',now)).length,4);assert.equal(fixture.records.filter(p=>api.matches(p,'company',now)).length,65);
assert.equal(api.status(seaver,later),'unknown');assert.equal(api.routes(seaver,later).length,0);assert(!api.brief(seaver,later).includes('aseaver@'));
const asOf=new Date(c.validated_at);
assert(Number.isFinite(asOf.getTime()),'Catalog validation date is required');
// Preflight examines the previous snapshot, which may predate a manifest update.
// A newly generated snapshot must always run the default, strict comparison.
const args=process.argv.slice(2);
assert(args.length===0||(args.length===1&&args[0]==='--previous-snapshot'),'Unexpected contact validation mode');
const previousSnapshot=args.length===1;
const scopes=new Set(['NAMED_PROFESSIONAL','PROFESSIONAL_PROFILE']);
for(const p of c.records){
  const detached=structuredClone(p);delete detached.contacts;
  assert.deepEqual(intel.score(p,asOf),intel.score(detached,asOf));
  for(const r of p.contacts?.routes||[]){
    const named=scopes.has(r.scope);
    assert(api.current(r,asOf),`Invalid or expired contact at catalog validation: ${p.id}`);
    assert(/^[a-f0-9]{64}$/.test(r.sha256),`Missing source fingerprint: ${p.id}`);
    assert(named ? r.person_id===p.id : r.person_id==null,`Wrong scope or person binding: ${p.id}`);
    if(!previousSnapshot)assert(manifest.groups.some(g=>g.company===p.company&&(g.issuer_cik ? g.issuer_cik===p.issuer_cik : p.issuer_cik==null&&g.person_ids?.includes(p.id))
      &&g.scope===r.scope&&g.source_url===r.source_url&&g.raw_path===r.raw_path&&g.reviewed_at===r.reviewed_at&&g.sha256===r.sha256
      &&(!named||(g.person_ids?.includes(p.id)&&g.subject_name===r.subject_name))
      &&g.routes.some(x=>x.kind===r.kind&&x.target===r.target&&x.purpose===r.purpose)),`Route does not match reviewed evidence: ${p.id}`);
  }
}
const copy=structuredClone(seaver);copy.id='wrong-person';assert(!api.routes(copy,now).some(r=>r.scope==='NAMED_PROFESSIONAL'));
for(const patch of [{reviewed_at:'2026-10-06'},{source_url:'javascript:alert(1)'},{raw_path:'../secret.txt'},{scope:'DIRECT_PERSON'},{kind:'EMAIL',target:'a@example.com?subject=oops'}]){const r={...api.routes(seaver,now)[0],...patch};assert.equal(api.current(r,now),false);}
assert(api.brief(seaver,now).includes('aseaver@southernfirst.com'));assert(!api.brief(gregoire,now).includes('aseaver@'));
console.log(previousSnapshot?'Previous snapshot: contact invariants passed; manifest comparison required after refresh':'Contact invariants and catalog-to-manifest provenance passed');
