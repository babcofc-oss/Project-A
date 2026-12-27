const assert=require('node:assert/strict'),fs=require('node:fs'),I=require('./integrations.js');
const c=JSON.parse(fs.readFileSync('fixture-catalog.json')),now=new Date('2026-10-08T05:00:00Z'),graves=c.records.find(p=>p.person_cik==='0001251036');
c.feed_health={...(c.feed_health||{}),status:'OK',last_success_at:'2026-10-08T04:46:53Z'};
const p=I.packet([graves.id,graves.id,'unavailable'],c,now),r=p.records[0];
assert.equal(p.records.length,1);assert.deepEqual(p.skipped_unavailable_ids,['unavailable']);assert.equal(r.reporting_person_cik,'0001251036');assert.equal(r.issuer_cik,'0000910638');assert.equal(r.research_priority.hot,true);assert.equal(r.research_priority.unplanned_recent_gross_sales,151535.3);assert.equal(r.research_priority.available_funds,'UNKNOWN');assert.ok(r.source_events.every(e=>e.source_url&&e.retained_path&&e.sha256));
assert.equal(I.packet([graves.id],c,new Date('2026-10-12')).records[0].research_priority.hot,false);
assert.equal(I.packet([graves.id],{...c,feed_health:{...c.feed_health,status:'FAILED'}},now).records[0].research_priority.hot,false);
assert.equal(I.packet([],c,now).records.length,0);assert.throws(()=>I.packet([null],c,now));assert.throws(()=>I.packet(Array(1001).fill(graves.id),c,now));
for(const x of ['=SUM(A1)','+1','@HYPERLINK','-1',' \t=evil'])assert.ok(I.cell(x).startsWith('"\''));
assert.equal(I.cell('a"b,c\nline'),'"a""b,c\nline"');const named={...graves,id:'named-leader',person_cik:null};assert.equal(I.packet([named.id],{...c,records:[named]},now).records[0].identity_kind,'REVIEWED_NAMED_PERSON');
const csv=I.csv(p);assert.ok(csv.includes('151535.3'));assert.ok(csv.includes('UNKNOWN'));assert.ok(csv.includes('0001628280-26-062712'));assert.ok(csv.includes('Last successful SEC discovery'));
console.log('Integration handoff checks passed: exact IDs, primary evidence, current priority, stale/failed suppression, deduplication, unknowns and CSV formula protection.');

const current=JSON.parse(fs.readFileSync('catalog.json')),n=current.records.find(p=>p.person_name==='J. Ted Nissen');
assert.ok(n,'Reviewed retirement prospect retained');const nr=I.packet([n.id],current,now).records[0];
assert.equal(nr.reporting_person_cik,null);assert.equal(nr.research_priority.hot,false);assert.equal(nr.research_priority.unplanned_recent_gross_sales,null);
assert.equal(nr.research_priority.available_funds,'UNKNOWN');assert.equal(nr.source_events[0].reported_gross_value,null);assert.equal(nr.source_events[0].effective_date,'2026-12-31');assert.equal(nr.source_events[0].cash_received,'UNKNOWN');assert.ok(nr.source_events[0].amount_context.includes('$255,000'));assert.ok(nr.source_events[0].amount_context.includes('conditional'));
console.log('Retirement compensation exports preserve future dates and conditions without counting scheduled compensation as stock sales or available funds.');

const route={reviewed_at:'2026-10-01',classification:'VERIFIED PUBLIC FACT',scope:'NAMED_PROFESSIONAL',source_url:'https://example.com/contact',raw_path:'contact-source-example.txt',kind:'EMAIL',target:'test@example.com',person_id:graves.id,sha256:'a'.repeat(64)};
const contactPerson={...graves,contacts:{routes:[route,{...route,target:'expired@example.com',reviewed_at:'2026-01-01'},{...route,target:'wrong@example.com',person_id:'other'},{...route,scope:'COMPANY_CHANNEL',person_id:undefined,target:'office@example.com'}]}};
const handoff=I.packet([graves.id],{...c,records:[contactPerson]},now),contactCsv=I.csv(handoff);
assert.equal(handoff.schema_version,2);assert.equal(handoff.records[0].professional_contacts.routes.length,2);assert.ok(contactCsv.includes('test@example.com'));assert.ok(contactCsv.includes('office@example.com'));assert.ok(!contactCsv.includes('expired@example.com'));assert.ok(!contactCsv.includes('wrong@example.com'));assert.equal(handoff.records[0].professional_contacts.consent,'UNKNOWN');
assert.equal(r.professional_contacts.profile_stage,'RESEARCH_ONLY');
assert.equal(handoff.records[0].professional_contacts.profile_stage,'ONE_VERIFIED_WORK_CHANNEL');
assert.deepEqual(handoff.records[0].professional_contacts.missing_work_fields,['PHONE']);
assert.ok(contactCsv.includes('"Contact profile stage","Missing verified work fields"'));
assert.ok(contactCsv.includes('"ONE_VERIFIED_WORK_CHANNEL","PHONE"'));
const complete={...contactPerson,contacts:{routes:[route,{...route,kind:'PHONE',target:'+12025550123'}]}};
assert.equal(I.packet([graves.id],{...c,records:[complete]},now).records[0].professional_contacts.profile_stage,'COMPLETE');

async function checkDownload(){
  const app=fs.readFileSync('app.js','utf8'),vm=require('node:vm');
  const helper=app.slice(app.indexOf('function savePreparedFile('),app.indexOf('function saveFeedback('));
  const controls=app.slice(app.indexOf('function clearIntegrationExport('),app.indexOf('function watchlistExport('));
  const nodes=Object.fromEntries(['integrationText','integrationTextLabel','selectIntegrationExport','downloadIntegration','integrationStatus','integrationFormat','exportSelectedIntegration','exportSavedIntegration'].map(id=>[id,{}]));
  const subject={...graves,id:'synthetic-crm-1',person_name:'Demo Person'};
  const source={...c,records:[subject]};
  let blob,filename,removed,revoked;
  const context={$:id=>nodes[id],ProjectIntegrations:I,catalog:source,selected:subject,
    saved:new Set([subject.id]),Blob,URL:{createObjectURL(b){blob=b;return 'blob:synthetic';},revokeObjectURL(url){revoked=url;}},
    document:{body:{appendChild(){}},createElement(){return {click(){filename=this.download;},remove(){removed=true;}};}},
    setTimeout(fn){fn();}};
  vm.runInNewContext(helper+controls,context);
  for(const format of ['CSV','JSON']){
    nodes.integrationFormat.value=format;
    nodes.integrationFormat.onchange();
    assert.equal(nodes.downloadIntegration.hidden,true);
    assert.equal(nodes.downloadIntegration.onclick,null);
    nodes.exportSelectedIntegration.onclick();
    nodes.downloadIntegration.onclick();
    assert.equal(filename,'mocean-research.'+format.toLowerCase());
    assert.equal(await blob.text(),nodes.integrationText.value);
    assert.ok(removed&&revoked==='blob:synthetic');
    assert.match(nodes.integrationStatus.textContent,/Download requested/);
    if(format==='JSON'){
      const packet=JSON.parse(await blob.text()),target=new Map();
      for(const row of [...packet.records,...packet.records])target.set(row.person_id,row);
      assert.equal(target.size,1);
      const imported=target.get(subject.id);
      assert.equal(imported.research_priority.available_funds,'UNKNOWN');
      assert.ok(imported.source_events.every(e=>e.source_url.startsWith('https://')));
    }
  }
}
checkDownload().catch(error=>{console.error(error);process.exitCode=1;});

 // Audit regression: unknown/invalid status must not advertise a current feed,
 // and implicit selection changes must not leave a prepared export attached
 // to the previously selected person.
(function checkFeedAndNavigation(){
  const P=require('./priority.js'), vm=require('node:vm');
  const at=new Date('2026-12-27T13:00:00Z');
  for(const [feed_health,expected] of [
    [null,'UNMONITORED'],
    [{status:'PENDING',last_success_at:'2026-12-27T12:00:00Z'},'UNKNOWN'],
    [{status:'OK',last_success_at:null},'UNKNOWN'],
    [{status:'OK',last_success_at:'invalid'},'UNKNOWN'],
    [{status:'OK',last_success_at:'2026-12-27T14:00:00Z'},'UNKNOWN'],
    [{status:'OK',last_success_at:'2026-12-27T12:00:00Z'},'CURRENT'],
    [{status:'OK',last_success_at:'2026-12-25T12:59:00Z'},'STALE'],
    [{status:'FAILED',last_success_at:'2026-12-27T12:00:00Z'},'FAILED']
  ]){
    const state=P.health({feed_health},at);
    assert.equal(state.status,expected);
    assert.equal(state.current,expected==='CURRENT');
  }
  const app=fs.readFileSync('app.js','utf8');
  const section=(from,to)=>{
    const start=app.indexOf(from),end=app.indexOf(to,start+from.length);
    assert.ok(start>=0&&end>start,from);
    return app.slice(start,end);
  };
  const records=[{id:'first',stage:'COMPLETE'},{id:'second',stage:'RESEARCH_ONLY'}];
  const controls=Object.fromEntries(['search','territory','eventType','minimumScore','contactAvailability','selected','saveStatus'].map(id=>[id,{value:'old',scrollIntoView(){}}]));
  let clears=0;
  const context=vm.createContext({selected:records[0],people:records,visible:[records[1]],next:records[0],returnToProspect:null,watchOnly:true,contactView:'COMPLETE',saved:new Set(),storageOK:true,
    $:id=>controls[id],clearIntegrationExport(){clears++;},contactViewStage:p=>p.stage,setRadarPanel(){},render(){},localStorage:{setItem(){}},document:{}});
  vm.runInContext(section('function setSelected(','function prospectListFacts(')+section('function openReviewedProspect(','document.addEventListener'),context);
  vm.runInContext('setSelected(people[0])',context);assert.equal(clears,0);
  vm.runInContext(section('  if(!visible.some(p=>p.id===selected?.id))','  $(\'territoryStatus\')'),context);
  assert.equal(context.selected.id,'second');assert.equal(clears,1);
  vm.runInContext(section('  if(next){setSelected(next);','  render();'),context);
  assert.equal(context.selected.id,'first');assert.equal(clears,2);
  vm.runInContext('openReviewedProspect("second")',context);
  assert.equal(context.contactView,'RESEARCH_ONLY');assert.equal(context.selected.id,'second');assert.equal(context.watchOnly,false);assert.equal(clears,3);
  assert.equal(controls.eventType.value,'all');assert.equal(controls.territory.value,'all');
  vm.runInContext('openReviewedProspect("unavailable")',context);
  assert.equal(context.selected.id,'second');assert.equal(clears,3);
  vm.runInContext(section('function save(){','function setCenter('),context);
  vm.runInContext('save()',context);assert.equal(clears,4);assert.ok(context.saved.has('second'));
  vm.runInContext('save()',context);assert.equal(clears,5);assert.ok(!context.saved.has('second'));
  context.saved=new Set(Array.from({length:1000},(_,i)=>'saved-'+i));
  vm.runInContext('save()',context);assert.equal(context.saved.size,1000);assert.equal(clears,5);assert.match(controls.saveStatus.textContent,/limit is 1,000/);
  console.log('Feed status and prospect export/navigation regressions passed.');
})();
