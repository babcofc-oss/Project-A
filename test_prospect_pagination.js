'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const source=fs.readFileSync(require('node:path').join(__dirname,'app.js'),'utf8');
new vm.Script(source);
const start=source.indexOf('  const filterKey=JSON.stringify(');
const end=source.indexOf('  const cards=pagePeople.map',start);
assert.ok(start>=0&&end>start);
const controls={search:{value:''},territory:{value:'all'},eventType:{value:'Planning'},minimumScore:{value:'0'},contactAvailability:{value:'all'}};
const ctx=vm.createContext({$:id=>controls[id],watchOnly:false,contactView:'COMPLETE',territoryOrigin:{zip:'29412',state:'SC'},prospectPage:0,prospectFilterKey:'',PROSPECT_PAGE_SIZE:50,visible:Array.from({length:123},(_,id)=>({id}))});
const run=()=>vm.runInContext('(()=>{'+source.slice(start,end)+';return {offset,pageCount,ids:pagePeople.map(p=>p.id)};})()',ctx);
assert.equal(run().ids.length,50);
ctx.prospectPage=1;assert.equal(run().ids[0],50);
ctx.prospectPage=2;assert.equal(run().ids.length,23);assert.equal(run().ids[22],122);
ctx.prospectPage=99;assert.equal(run().offset,100);
ctx.prospectPage=-1;assert.equal(run().offset,0);
ctx.prospectPage=2;controls.search.value='new';assert.equal(run().offset,0);
ctx.prospectPage=2;ctx.contactView='ONE_VERIFIED_WORK_CHANNEL';assert.equal(run().offset,0);
ctx.visible=[];assert.equal(run().ids.length,0);assert.equal(run().pageCount,1);
assert.ok(!source.includes('visible.slice(0,100)'));
console.log('Prospect pagination regression checks passed');

 
// Catalog visibility is not a contact-readiness gate. Exercise the exact app
// selection, stage partition, and filter handlers against fixtures and the
// current validated catalog, rather than hardcoding historical record counts.
{
  const ProjectContacts=require('./contacts'),ProjectTriggers=require('./triggers'),ProjectTerritory=require('./territory');
  const {buildQueue}=require('./scripts/contact-review-queue');
  const section=(from,to)=>{
    const first=source.indexOf(from),last=source.indexOf(to,first+from.length);
    assert.ok(first>=0&&last>first,from);
    return source.slice(first,last);
  };
  const at=new Date('2026-12-27T12:00:00Z');
  const valid={classification:'LIQUIDITY',date:'2026-12-01',source_url:'https://example.com/evidence',sha256:'a'.repeat(64),fact:'synthetic sale'};
  const work=(id,kind)=>({person_id:id,kind,target:kind==='EMAIL'?'fixture@example.com':'+12025550123',scope:'NAMED_PROFESSIONAL',classification:'VERIFIED PUBLIC FACT',source_url:'https://example.com/contact',raw_path:'contact-source-fixture.txt',sha256:'b'.repeat(64),reviewed_at:'2026-12-01'});
  const p=(id,events,channels=[])=>({id,events,location:{state:'SC'},computed:{value:10,total:0,converged:true},priority:{hot:true},contacts:{routes:channels.map(kind=>work(id,kind))}});
  const fixtures=[
    p('complete',[valid],['EMAIL','PHONE']),
    p('partial',[valid],['PHONE']),
    p('missing',[valid]),
    p('monitoring',[{...valid,classification:'OWNERSHIP'}],['EMAIL','PHONE']),
    p('unverified',[{...valid,sha256:''}],['EMAIL','PHONE']),
    p('future',[{...valid,date:'2026-12-28'}]),
    p('unsafe',[{...valid,source_url:'http://example.com'}]),
    p('no-events',[])
  ];
  let renders=0;
  const viewControls=Object.fromEntries(Object.entries({search:'',territory:'all',eventType:'Planning',minimumScore:'0',contactAvailability:'all'}).map(([id,value])=>[id,{value}]));
  const context=vm.createContext({ProjectContacts,ProjectTriggers,ProjectTerritory,people:fixtures,watchOnly:false,saved:new Set(['monitoring','complete']),territoryOrigin:{state:'SC'},territoryIndex:null,asOf:at,$:id=>viewControls[id],displayName:r=>r.id,render(){renders++;}});
  vm.runInContext(section('function eventMatches(','const ProjectAdvisor=')+section('const DEFAULT_CONTACT_VIEW=','let returnToProspect='),context);
  const evalIn=code=>vm.runInContext(code,context);
  const ids=()=>Array.from(evalIn('rows({asOf}).map(p=>p.id)'));
  const counts=()=>JSON.parse(evalIn('JSON.stringify(stageCounts(people,asOf))'));
  assert.equal(evalIn('contactView'),'ALL');
  assert.deepEqual(ids(),['complete','partial','missing']);
  assert.deepEqual(counts(),{COMPLETE:1,ONE_VERIFIED_WORK_CHANNEL:1,RESEARCH_ONLY:1,MONITORING:5,total:8,planning:3});
  for(const [view,expected] of [['COMPLETE',['complete']],['ONE_VERIFIED_WORK_CHANNEL',['partial']],['RESEARCH_ONLY',['missing']],['MONITORING',['monitoring','unverified','future','unsafe','no-events']],['ALL',['complete','partial','missing']]]){
    evalIn('setContactView('+JSON.stringify(view)+')');
    assert.deepEqual(ids(),expected);
    assert.equal(evalIn('rows({ignoreStage:true,asOf}).length'),view==='MONITORING'?8:3);
  }
  viewControls.eventType.value='all';assert.equal(ids().length,8);
  evalIn("setContactView('watchlist')");assert.deepEqual(ids(),['complete','monitoring']);
  evalIn("setContactView('ALL')");viewControls.eventType.value='Planning';
  assert.deepEqual(ids(),['complete','partial','missing']);
  viewControls.eventType.value='Hot';assert.deepEqual(ids(),['complete','partial','missing']);
  viewControls.eventType.value='Converged';assert.deepEqual(ids(),['complete','partial','missing']);
  viewControls.eventType.value='Planning';viewControls.territory.value='SC';context.territoryOrigin={state:'PA'};assert.equal(ids().length,0);
  assert.equal(counts().planning,3); // nationwide total remains available in an empty market
  viewControls.territory.value='all';context.territoryOrigin={state:'SC'};
  const catalog=JSON.parse(fs.readFileSync(require('node:path').join(__dirname,'catalog.json'),'utf8'));
  const eligibleScope=catalog.records.filter(p=>ProjectTerritory.supportedState(p.location?.state));
  context.people=eligibleScope.map(p=>({...p,computed:{value:0,total:0},priority:{}}));
  context.asOf=new Date(catalog.validated_at);
  const queue=buildQueue({...catalog,records:eligibleScope},context.asOf,{includePartial:true});
  const national=counts();
  assert.equal(national.total,queue.total);
  assert.equal(national.planning,queue.trigger_backed);
  assert.equal(national.MONITORING,queue.research_only);
  assert.equal(national.COMPLETE,queue.profile_stages.COMPLETE);
  assert.equal(national.ONE_VERIFIED_WORK_CHANNEL,queue.profile_stages.ONE_VERIFIED_WORK_CHANNEL);
  assert.equal(national.RESEARCH_ONLY,queue.profile_stages.RESEARCH_ONLY-queue.research_only);
  assert.ok(national.planning>0);
  assert.equal(ids().length,national.planning);
  assert.equal(new Set(ids()).size,national.planning);
  for(const stage of ['COMPLETE','ONE_VERIFIED_WORK_CHANNEL','RESEARCH_ONLY']){
    evalIn('setContactView('+JSON.stringify(stage)+')');assert.equal(ids().length,national[stage]);
    assert.equal(evalIn('rows({ignoreStage:true,asOf}).length'),national.planning);
  }
  evalIn("setContactView('MONITORING')");assert.equal(ids().length,national.MONITORING);
  evalIn("setContactView('ALL')");viewControls.eventType.value='all';assert.equal(ids().length,national.total);
  viewControls.eventType.value='Planning';assert.equal(ids().length,national.planning);
  const html=fs.readFileSync(require('node:path').join(__dirname,'index.html'),'utf8');
  assert.match(html,/<option value="Planning" selected>/);
  assert.match(html,/id="allView" class="filter on" aria-pressed="true">All planning opportunities/);
  for(const id of ['completeView','partialView','researchView','monitoringView','catalogStatus','contactStatus'])assert.ok(html.includes('id="'+id+'"'));
  assert.match(source,/function reset\(\)\{contactView=DEFAULT_CONTACT_VIEW;/);
  assert.match(source,/\$\('allView'\)\.onclick=\(\)=>setContactView\(DEFAULT_CONTACT_VIEW\)/);
  console.log('Planning visibility and catalog reconciliation:',JSON.stringify(national));
}
