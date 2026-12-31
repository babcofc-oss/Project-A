'use strict';
const $=id=>document.getElementById(id);
const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const displayName=p=>{if(p.display_name)return p.display_name;const words=p.person_name.replaceAll(',',' ').trim().split(/\s+/);if(words.length<2)return p.person_name;const title=w=>/^(ii|iii|iv)$/i.test(w)?w.toUpperCase():w.length===1?w.toUpperCase()+'.':w[0].toUpperCase()+w.slice(1).toLowerCase();const suffixIndex=words.findIndex(w=>/^(jr\.?|sr\.?|ii|iii|iv)$/i.test(w));const suffix=suffixIndex>=0?words.splice(suffixIndex,1)[0]:null;return [...words.slice(1),words[0],...(suffix?[suffix]:[])].map(title).join(' ');};
const money=n=>n===null||n===undefined?'UNKNOWN':new Intl.NumberFormat('en-US',{style:'currency',currency:'USD',minimumFractionDigits:2,maximumFractionDigits:2}).format(n);
let feedback=[],reviewerId;
try{reviewerId=localStorage.getItem('project-a-reviewer-v1');if(!/^[a-zA-Z0-9_-]{8,80}$/.test(reviewerId||'')){reviewerId=crypto.randomUUID();localStorage.setItem('project-a-reviewer-v1',reviewerId);}}catch{reviewerId=crypto.randomUUID();}
try{const rawFeedback=JSON.parse(localStorage.getItem('project-a-pilot-feedback-v1')||'[]');if(Array.isArray(rawFeedback))feedback=rawFeedback.filter(x=>x&&typeof x.person_id==='string'&&['Useful','Needs evidence','Not useful'].includes(x.rating)&&typeof x.note==='string').slice(-1000);}catch{}
let territoryData=null,territoryIndex=null,territoryOrigin=null,postalReference=null,zipRequest=0,zipController=null;
let catalog=null, people=[], selected=null, watchOnly=false, saved=new Set(), storageOK=true;
let reviewBaseline,reviewBaselineMessage='';
try{const raw=JSON.parse(localStorage.getItem('project-a-watchlist-v1')||'[]');if(Array.isArray(raw))saved=new Set(raw.filter(x=>typeof x==='string'));}catch{storageOK=false;}
function eventMatches(e,type,asOf=new Date()){return type==='all'||(type==='Planning'?ProjectContacts.eligibleEvent(e,ProjectTriggers.actionable,asOf):type==='Transition'?e.classification==='EXECUTIVE_TRANSITION':type==='Liquidity'?e.classification==='LIQUIDITY':(e.code===type||e.trigger_type===type||e.classification===type));}
const ProjectAdvisor={guide(person){
  const questions={LIQUIDITY:['How are you thinking about taxes, diversification and near-term cash needs after the disclosed transaction?','What portion, if any, of the proceeds is actually available for planning?','Are there concentration, charitable or estate decisions that now deserve a coordinated review?'],EXECUTIVE_TRANSITION:['What decisions are still open around equity awards, benefits, deferred compensation and retirement timing?','Which announced dates are firm, and what remains conditional or subject to change?','Who should coordinate tax, legal and investment decisions before the transition?'],BUSINESS_EXIT:['What parts of the transaction are complete, and what ownership, proceeds or retained-equity facts still need verification?','What personal, tax, estate or family-governance decisions follow from the business transition?','What liquidity is actually available now versus subject to earn-outs, escrow or other restrictions?'],BOARD_APPOINTMENT:['Does the new board responsibility change compensation, equity exposure, benefits or time-horizon planning?','What compensation terms are documented, and which remain unknown?','Is this a monitoring event only, or does it create a current planning deadline?'],PROPOSED_SALE:['Has the proposed sale occurred, changed or expired?','What execution evidence would be required before treating this as realized liquidity?','Is the filing part of a pre-arranged plan or another constraint that changes the planning timeline?'],DEFAULT:['What changed, and which facts should be reconfirmed before treating it as a planning event?','What financial decisions, if any, are time-sensitive because of this event?','Which amounts, relationships and available-funds assumptions remain unknown?']};
  const types=[...new Set((person.events||[]).flatMap(event=>[event.classification,event.trigger_type,event.source_class==='FORM144'?'PROPOSED_SALE':null]).filter(Boolean))];
  const basis=['LIQUIDITY','EXECUTIVE_TRANSITION','BUSINESS_EXIT','BOARD_APPOINTMENT','PROPOSED_SALE'].find(type=>types.includes(type))||'DEFAULT';
  const event=(person.events||[]).find(item=>[item.classification,item.trigger_type,item.source_class==='FORM144'?'PROPOSED_SALE':null].includes(basis))||(person.events||[])[0];
  const date=event?.date||event?.filed_date||'the disclosed date',company=person.company||'the organization';
  return {basis,opener:`I noticed a public filing or announcement involving ${company} dated ${date}. I do not want to assume it created available funds or a planning need. Would it be useful to compare what is verified with the decisions that may still be open?`,questions:questions[basis],guardrail:'Do not claim net proceeds, investable assets, current role, advisor need or willingness to engage unless separately verified.'};
}};
// Planning eligibility and contact completeness are independent dimensions.
// Never hide a verified planning opportunity merely because enrichment is incomplete.
const DEFAULT_CONTACT_VIEW='ALL';
let contactView=DEFAULT_CONTACT_VIEW;
const hasPlanningTrigger=(p,asOf=new Date())=>(p.events||[]).some(e=>ProjectContacts.eligibleEvent(e,ProjectTriggers.actionable,asOf));
const contactViewStage=(p,asOf=new Date())=>hasPlanningTrigger(p,asOf)?ProjectContacts.profileStage(p,ProjectTriggers.actionable,asOf):'MONITORING';
const stageLabel={COMPLETE:'Complete profile',ONE_VERIFIED_WORK_CHANNEL:'One verified work channel',RESEARCH_ONLY:'Missing both verified work channels',MONITORING:'Monitoring only'};
function stageCounts(records,asOf=new Date()){
  const counts={COMPLETE:0,ONE_VERIFIED_WORK_CHANNEL:0,RESEARCH_ONLY:0,MONITORING:0};
  for(const p of records)counts[contactViewStage(p,asOf)]++;
  return {...counts,total:records.length,planning:records.length-counts.MONITORING};
}
function matchesContactView(p,asOf){
  return watchOnly||contactView==='ALL'||contactViewStage(p,asOf)===contactView;
}
function setContactView(mode){
  watchOnly=mode==='watchlist';
  if(!watchOnly){
    if(mode==='MONITORING')$('eventType').value='all';
    else if(contactView==='MONITORING')$('eventType').value='Planning';
    contactView=mode;
  }
  $('contactAvailability').value='all';
  render();
}
function rows({ignoreStage=false,asOf=new Date()}={}){
  const q=$('search').value.trim().toLowerCase(),territory=$('territory').value,type=$('eventType').value,min=Number($('minimumScore').value);
  return people.filter(p=>{
    const city=p.location||{};
    if(!ProjectTerritory.inMarket(p,territoryOrigin,territory,territoryIndex))return false;
    if(watchOnly&&!saved.has(p.id))return false;
    if(!ignoreStage&&!matchesContactView(p,asOf))return false;
    if(p.computed.value<min)return false;
    if(!ProjectContacts.matches(p,$('contactAvailability').value,asOf))return false;
    if(type==='Hot'&&(!p.priority.hot||!hasPlanningTrigger(p,asOf)))return false;
    if(type==='Converged'&&(!p.computed.converged||!hasPlanningTrigger(p,asOf)))return false;
    if(type!=='all'&&!['Converged','Hot'].includes(type)&&!p.events.some(e=>eventMatches(e,type,asOf)))return false;
    return !q||`${p.id} ${p.person_name} ${displayName(p)} ${p.company} ${p.role} ${city.city} ${p.events.map(e=>e.fact+' '+e.classification).join(' ')}`.toLowerCase().includes(q);
  }).sort((a,b)=>b.computed.value-a.computed.value||b.computed.total-a.computed.total);
}
let returnToProspect=null;
let prospectPage=0, prospectFilterKey='';
const PROSPECT_PAGE_SIZE=50;
function setSelected(next){
  if(selected?.id!==next?.id)clearIntegrationExport();
  selected=next;
}
function choose(id,scroll=false,fromList=false){
  setSelected(people.find(p=>p.id===id)||null);
  returnToProspect=fromList?id:null;
  render();
  if(scroll&&selected){$('name').focus({preventScroll:true});$('selected').scrollIntoView({block:'start'});}
}
function prospectListFacts(p,type){
  const matches=p.events.filter(e=>eventMatches(e,['Hot','Converged'].includes(type)?'Planning':type));
  const labels=new Set();
  let date='';
  for(const e of matches){
    const eventDate=e.date||e.filed_date||'';
    if(eventDate>date)date=eventDate;
    const label=ProjectTriggers.definition(e)?.label;
    if(label)labels.add(label);
  }
  return {date,labels:[...labels]};
}
function render(){
  if(!catalog)return;
  const asOf=new Date();
  const matching=rows({ignoreStage:true,asOf}),visible=matching.filter(p=>matchesContactView(p,asOf));
  const trigger=ProjectTriggers.byId[$('eventType').value];
  $('triggerHelp').textContent=trigger?`${trigger.label}: ${trigger.why} ${trigger.limit}`:$('eventType').value==='Planning'?'Verified planning triggers only. Proposed sales, ownership changes and registered offerings remain monitoring context until execution is evidenced.':$('eventType').value==='Transition'?ProjectTriggers.byId.EXECUTIVE_TRANSITION.why+' '+ProjectTriggers.byId.EXECUTIVE_TRANSITION.limit:'Audit / monitoring views include events that do not establish liquidity. Check each event’s evidence and stage.';
  renderTriggerGuide();
  renderMarketCoverage(asOf);
  if(!visible.some(p=>p.id===selected?.id))setSelected(visible[0]||null);
  $('territoryStatus').textContent=`Center: ${territoryOrigin.name}, ${territoryOrigin.state}${territoryOrigin.zip?` · ZIP ${territoryOrigin.zip}`:''}. ${visible.length} matching people in the validated snapshot (${catalog.issuer_count||7} issuers with Form 4 evidence + ${catalog.business_exits?.validated_people||0} business founders + ${catalog.leadership?.validated_people||0} reviewed leaders). Territory availability does not imply prospect coverage; empty markets need source discovery and validation.`;
  const stages=stageCounts(matching,asOf),national=stageCounts(people,asOf);
  const format=n=>n.toLocaleString('en-US');
  const breakdown=c=>`${format(c.COMPLETE)} complete · ${format(c.ONE_VERIFIED_WORK_CHANNEL)} one verified channel · ${format(c.RESEARCH_ONLY)} missing both`;
  $('catalogStatus').textContent=`Nationwide catalog: ${format(national.total)} in-scope records · ${format(national.planning)} verified planning opportunities · ${format(national.MONITORING)} monitoring only. Planning contact coverage: ${breakdown(national)}.`;
  $('contactStatus').textContent=`Matching current search and event filters, before contact-stage selection: ${format(stages.total)} records (${breakdown(stages)} · ${format(stages.MONITORING)} monitoring only). Showing ${format(visible.length)}. Reachability and consent are separate. ${catalog.contact_enrichment?.errors?.length||0} contact source(s) withheld after validation errors.`;
  $('mCount').textContent=format(visible.length);
  $('mValue').textContent=!visible.length?'—':!visible.some(p=>p.computed.sales)?'UNKNOWN':new Intl.NumberFormat('en-US',{style:'currency',currency:'USD',notation:'compact',maximumFractionDigits:2}).format(visible.reduce((n,p)=>n+p.computed.total,0));
  $('mHigh').textContent=visible.filter(p=>p.computed.value>=70).length;
  $('mFresh').textContent=visible.filter(p=>p.computed.age!==null&&p.computed.age<=30).length;
  const viewLabel=watchOnly?'saved records':{ALL:$('eventType').value==='Planning'?'planning opportunities':'matching records',RESEARCH_ONLY:'opportunities missing both channels',ONE_VERIFIED_WORK_CHANNEL:'one-channel profiles',COMPLETE:'complete prospects',MONITORING:'monitoring records'}[contactView];
  $('allView').textContent=$('eventType').value==='Planning'?'All planning opportunities':'All contact stages';
  $('visibleSummary').textContent=`${visible.length} ${viewLabel.toUpperCase()}`;
  for(const [id,active] of [['allView',!watchOnly&&contactView==='ALL'],['completeView',!watchOnly&&contactView==='COMPLETE'],['monitoringView',!watchOnly&&contactView==='MONITORING'],['partialView',!watchOnly&&contactView==='ONE_VERIFIED_WORK_CHANNEL'],['researchView',!watchOnly&&contactView==='RESEARCH_ONLY'],['watchView',watchOnly]]){
    $(id).classList.toggle('on',active);$(id).setAttribute('aria-pressed',String(active));
  }
  const wasOpen=$('leads').querySelector('details')?.open;
  const filterKey=JSON.stringify(['search','territory','eventType','minimumScore','contactAvailability'].map(id=>$(id).value).concat(watchOnly,contactView,territoryOrigin.zip||territoryOrigin.name,territoryOrigin.state));
  if(filterKey!==prospectFilterKey){prospectPage=0;prospectFilterKey=filterKey;}
  const pageCount=Math.max(1,Math.ceil(visible.length/PROSPECT_PAGE_SIZE));
  prospectPage=Math.max(0,Math.min(prospectPage,pageCount-1));
  const offset=prospectPage*PROSPECT_PAGE_SIZE;
  const pagePeople=visible.slice(offset,offset+PROSPECT_PAGE_SIZE);
  const cards=pagePeople.map(p=>{
    const {date,labels}=prospectListFacts(p,$('eventType').value);
    return `<button type="button" class="lead prospect-row ${selected?.id===p.id?'active':''}" data-person="${esc(p.id)}" aria-controls="detail" aria-pressed="${selected?.id===p.id}"><span class="prospect-ref"><span>Ref#</span> ${esc(p.id)}</span><span class="prospect-name">${esc(displayName(p))}${saved.has(p.id)?' <span aria-label="Saved">★</span>':''}</span><span class="prospect-date">${date?'<time datetime="'+esc(date)+'">'+esc(date)+'</time>':'Date unknown'}</span><span class="prospect-triggers">${esc(labels.join(' · ')||'Monitoring / audit only')}<br><span class="note">${esc(stageLabel[contactViewStage(p,asOf)])}</span></span></button>`;
  });
  $('leads').innerHTML=cards.length?cards.slice(0,5).join('')+(cards.length>5?`<details ${wasOpen?'open':''}><summary>Show ${cards.length-5} more records</summary>${cards.slice(5).join('')}</details>`:'')+`<nav aria-label="Result pages"><p class="note" role="status">Showing ${offset+1}–${offset+cards.length} of ${visible.length} ${viewLabel} · Page ${prospectPage+1} of ${pageCount}</p><div class="actions"><button type="button" class="cta secondary" data-prospect-page="-1" ${prospectPage===0?'disabled':''}>Previous</button><button type="button" class="cta secondary" data-prospect-page="1" ${prospectPage+1===pageCount?'disabled':''}>Next</button></div></nav>`:'<p class="empty" role="status">No records match these filters. Select All contact stages or reset controls to restore the verified planning view. Monitoring records remain available separately.</p>';
  const selectedType=$('eventType').value;
  const feed=visible.flatMap(p=>p.events.filter(e=>['Converged','Hot'].includes(selectedType)?eventMatches(e,'Planning'):eventMatches(e,selectedType)).map(e=>({p,e}))).sort((a,b)=>b.e.date.localeCompare(a.e.date)).slice(0,8);
  $('signalFeed').innerHTML=feed.map(({p,e})=>`<button class="signal" data-person="${esc(p.id)}"><i class="dot"></i><div><b>${esc(displayName(p))} · ${esc(e.classification.replaceAll('_',' '))}</b><p>${esc(e.date)} · ${esc(p.company)}<br>${e.code==='S'&&Number.isFinite(e.value)?money(e.value)+' gross calculated':e.status?esc(e.source_class||'Form 4')+' · '+esc(e.status):'Code '+esc(e.code)+' · no ordinary sale value'}${e.planned?' · 10b5-1':''}</p></div></button>`).join('')||'<p class="empty">No signals in this view.</p>';
  $('detail').hidden=!selected;
  if(selected)renderDetail();
}
document.addEventListener('click',event=>{
  const button=event.target.closest('[data-prospect-page]');
  if(!button||button.disabled)return;
  const delta=Number(button.dataset.prospectPage);
  if(delta!==1&&delta!==-1)return;
  prospectPage+=delta;
  const matching=rows();
  const next=matching[prospectPage*PROSPECT_PAGE_SIZE];
  if(next){setSelected(next);returnToProspect=null;}
  render();
  const first=$('leads').querySelector('[data-person]');
  if(first)first.focus();
});
function renderMarketCoverage(asOf=new Date()){
  const mode=$('territory').value,c=ProjectTerritory.coverage(people,territoryOrigin,mode,territoryIndex,e=>ProjectContacts.eligibleEvent(e,ProjectTriggers.actionable,asOf));
  const area=mode==='all'?'All sourced markets':mode==='SC'?territoryOrigin.state:`${mode} miles from ${territoryOrigin.name}, ${territoryOrigin.state}`;
  $('marketCoverageStatus').textContent=`${area}: ${c.people} sourced people; ${c.planning} with planning triggers before search, score, contact or watchlist filters. ${c.people===0?'This local market has no sourced records yet. It is not ready for a local-opportunity pilot.':c.planning===0?'Records here are monitoring context; no source-backed planning triggers are available.':'Research usefulness and current relevance still need advisor evaluation.'} ${c.unknown_geography} records have unresolved city references and are excluded from radius views. International prospect discovery is not connected.`;
  const stateButtons=c.states.filter(x=>x.state!=='UNKNOWN').map(x=>`<button class="cta secondary" data-market="${esc(x.state)}">${esc(x.state)} · ${x.planning} planning / ${x.people} people</button>`).join('');
  $('coveredMarkets').innerHTML='<button class="cta secondary" data-market="all">Explore all sourced markets</button>'+(c.states.length>12?`<details><summary>Browse ${c.states.length} covered state / territory areas</summary><div class="actions">${stateButtons}</div></details>`:stateButtons);
  renderNearby(c,asOf);
}
function renderNearby(coverage,asOf=new Date()){
  const host=$('nearbyEvidence');host.replaceChildren();
  if(!territoryOrigin||$('territory').value==='all'||coverage.planning)return;
  const nearby=ProjectTerritory.nearest(people,territoryOrigin,territoryIndex,e=>ProjectContacts.eligibleEvent(e,ProjectTriggers.actionable,asOf),5);
  if(!nearby.length)return;
  host.innerHTML='<h3>Nearest sourced alternatives</h3><p class="note">Outside the selected market coverage. Distances are approximate reference distances and do not indicate where someone lives.</p>'+nearby.map(n=>{
    const p=people.find(p=>p.id===n.person_id),{date,labels}=prospectListFacts(p,'Planning');
    return `<p class="note"><a class="source" href="?person=${encodeURIComponent(p.id)}">${esc(displayName(p))}</a> · ~${Math.round(n.distance)} mi<br>Ref# ${esc(p.id)} · ${esc(date||'Date unknown')} · ${esc(labels.join(' · ')||'Reviewed planning event')}</p>`;
  }).join('');
  const radius=Math.min(3000,Math.max(25,Math.ceil(nearby[0].distance/25)*25));
  if(nearby[0].distance<=3000)host.innerHTML+=`<button class="cta secondary" data-expand-radius="${radius}">Search ${radius} miles around this center</button>`;
}
document.addEventListener('click',event=>{const b=event.target.closest('[data-expand-radius]');if(!b)return;const radius=Number(b.dataset.expandRadius);if(!Number.isInteger(radius)||radius<1||radius>3000)return;setRadiusOption(radius,radius+' miles from current center');$('zipRadius').value=radius;watchOnly=false;contactView=DEFAULT_CONTACT_VIEW;$('eventType').value='Planning';$('search').value='';$('minimumScore').value='0';$('contactAvailability').value='all';persistMarket();render();const count=rows().length;$('zipStatus').textContent=`Expanded to ${radius} miles around ${territoryOrigin.name}, ${territoryOrigin.state}. ${count} matching verified planning ${count===1?'candidate':'candidates'}.`;});
function persistMarket(){try{localStorage.setItem('project-a-market-v1',JSON.stringify(ProjectTerritory.preference(territoryOrigin,$('territory').value)));$('marketPreferenceStatus').textContent='Market preference saved on this browser. Your office location is not detected or assumed.';}catch{$('marketPreferenceStatus').textContent='Market preference works for this session only; browser storage is unavailable.';}}
function setRadiusOption(radius,label){let option=$('territory').querySelector('[data-custom-radius]');if(!option){option=document.createElement('option');option.dataset.customRadius='true';$('territory').appendChild(option);}option.value=String(radius);option.textContent=label;$('territory').value=String(radius);}
document.addEventListener('click',event=>{const b=event.target.closest('[data-market]');if(!b||!catalog)return;if(b.dataset.market==='all')$('territory').value='all';else{setCenter(b.dataset.market);$('territory').value='SC';}watchOnly=false;contactView=DEFAULT_CONTACT_VIEW;$('search').value='';$('eventType').value='Planning';$('minimumScore').value='0';$('contactAvailability').value='all';persistMarket();render();});
function renderTriggerGuide(){
  $('triggerGuide').innerHTML=ProjectTriggers.definitions.map(d=>{const count=people.filter(p=>p.events.some(e=>ProjectTriggers.definition(e)?.id===d.id)).length;return `<article class="evidence"><b>${esc(d.label)} · ${count} people</b><p>${esc(d.why)} <span class="tag">MODEL INFERENCE</span></p><p class="note">Sources: ${esc(d.sources)}. ${esc(d.limit)}</p><button class="cta secondary" data-trigger="${esc(d.id)}">${count?'Open trigger':'Check territory · no validated records'}</button></article>`;}).join('');
}
document.addEventListener('click',event=>{const button=event.target.closest('[data-trigger]');if(!button)return;setRadarPanel('prospects');watchOnly=false;contactView=DEFAULT_CONTACT_VIEW;$('search').value='';$('minimumScore').value='0';$('contactAvailability').value='all';const type=button.dataset.trigger;$('eventType').value=type==='LIQUIDITY'?'Liquidity':type==='EXECUTIVE_TRANSITION'?'Transition':type;render();$('prospects').scrollIntoView({behavior:'smooth'});});
function renderDetail(){
  const p=selected,c=p.computed,sales=p.events.filter(e=>e.classification==='LIQUIDITY'),changes=ProjectIntelligence.transitions(p);
  const privateIdentity=p.identity_kind==='REVIEWED_BUSINESS_PERSON';
  const leadershipIdentity=p.identity_kind==='REVIEWED_LEADERSHIP_PERSON';
  const boardContext=p.events.some(e=>(e.trigger_type||e.classification)==='BOARD_APPOINTMENT');
  const context=p.events.filter(e=>e.source_class==='FORM144'||e.reviewed_trigger);
  const baseWhy=sales.length?`${sales.length} public stock-sale rows create a potential equity-planning research opportunity. ${c.planned?'The disclosed trading-plan context lowers inferred urgency. ':''}The score prioritizes investigation; it does not establish investable assets or an unmet planning need.`:changes.length?'A reviewed executive transition creates a potential compensation and benefits planning research opportunity. Completion and available funds remain UNKNOWN.':c.other?(privateIdentity?'A completed company acquisition involving its named founder may create business-transition planning decisions. Individual ownership, sale participation, proceeds and current role remain UNKNOWN.':'A reviewed public event may create a planning need. Review its status, identity relationship and amount limits.'):boardContext?'A reviewed board appointment is professional context for compensation research. It does not establish extra pay, a stock sale or an unmet planning need.':context.length?'A proposed stock sale is monitoring context. Execution and cash received remain UNKNOWN.':'This record is retained for monitoring and classification QA. Withholding, awards and exercise context do not establish ordinary sale liquidity.';
  const triggerDefinitions=ProjectTriggers.forPerson(p);
  const why=baseWhy+(changes.length?' '+changes.map(e=>`${e.date}: ${e.fact} ${e.status}`).join(' '):'');
  $('name').textContent=`${displayName(p)} · ${p.company}`;
  $('tags').innerHTML=[sales.length?'STOCK MONETIZATION':changes.length?'EXECUTIVE TRANSITION':c.other?(privateIdentity?'BUSINESS ACQUISITION':'REVIEWED PLANNING EVENT'):'MONITOR ONLY',c.converged?'CONVERGED SIGNALS':privateIdentity?'PRIMARY COMPANY ANNOUNCEMENTS':leadershipIdentity?'SEC FORM 8-K':changes.length?'FORM 4 + FORM 8-K':p.events.some(e=>e.source_class==='FORM144')?'FORM 4 + FORM 144':'SEC FORM 4',p.events.some(e=>e.planned)?'10b5-1 CONTEXT':'RETAINED PUBLIC EVIDENCE'].map(x=>`<span class="tag">${esc(x)}</span>`).join('');
  const recent=p.events.filter(ProjectTriggers.actionable).sort((a,b)=>String(b.date||'').localeCompare(String(a.date||'')))[0];
  const trigger=recent&&ProjectTriggers.definition(recent);
  const route={named:'Verified work contact available',profile:'Verified professional profile available',company:'Company contact route available',unknown:'No current verified work contact'}[ProjectContacts.status(p)];
  $('why').textContent=trigger?[trigger.label,recent.date,trigger.why,route].filter(Boolean).join(' · '):why+' '+route+'.';
  $('score').textContent=c.value;
  $('saveButton').textContent=saved.has(p.id)?'Remove from Watchlist':'Save Prospect';
  $('saveStatus').textContent=storageOK?'Watchlist saved on this browser. Use Back up / restore watchlist to move saves between devices.':'Browser storage unavailable; watchlist works for this session only.';
  const fields=[['Role as disclosed',p.role],['Gross stock-sale value',sales.length?money(c.total)+' · CALCULATED FROM VERIFIED FACT':'No completed stock-sale amount; business proceeds UNKNOWN'],['Latest stock sale',c.latest?`${c.latest} · ${c.age} days ago`:'UNKNOWN / no sale'],['Evidence strength','Retained primary disclosures · VERIFIED PUBLIC FACT'],...triggerDefinitions.map(d=>['Why '+d.label+' helps',d.why+' · MODEL INFERENCE']),...triggerDefinitions.map(d=>[d.label+' evidence limit',d.limit]),['Planning themes',[...new Set(triggerDefinitions.flatMap(d=>d.themes))].join(' / ')+' · MODEL INFERENCE'],[privateIdentity?'Company service market':leadershipIdentity?'Company headquarters':'Mailing city',`${p.location.city||'UNKNOWN'}, ${p.location.state||''} · ${privateIdentity?'company market; founder location UNKNOWN':leadershipIdentity?'company headquarters; personal location UNKNOWN':'source-disclosed; residence UNKNOWN'}`],['Radius estimate',p.location.distance_miles==null?'UNKNOWN':`~${Math.round(p.location.distance_miles)} miles · city reference points`],['Signal convergence',c.converged?'Sale + executive transition · distinct disclosure classes, same issuer':`${p.source_classes.length} disclosure class(es) · no convergence bonus`],...(changes.length?[['Transition status',changes.map(e=>e.status).join(' ')],['Transition amount context',changes.map(e=>e.amount_context).filter(Boolean).join(' ')]]:[]),...context.map(e=>[e.source_class+' status / amount',e.status+' '+e.amount_context]),['Available funds / wealth','UNKNOWN']];
  $('intelligence').innerHTML=fields.map(([key,value])=>`<div class="row"><span>${esc(key)}</span><b>${esc(value)}</b></div>`).join('');
  const sources=[...new Map(p.events.flatMap(e=>[{...e},...(e.evidence_sources||[]).map(source=>({...source,accession:e.accession,filed_date:e.filed_date}))]).map(e=>[e.source_url,e])).values()];
  $('sourceCount').textContent=`${sources.length} PRIMARY DISCLOSURES`;
  $('evidenceTrail').innerHTML=`<div class="evidence"><b>VERIFIED PUBLIC FACT</b><p>Disclosed identity and event facts are supported by ${sources.length} retained primary disclosure${sources.length===1?'':'s'}. Role reflects disclosure date; current role must be reconfirmed.</p></div><div class="evidence"><b>CALCULATED FROM VERIFIED FACT</b><p>${sales.length?money(c.total)+' gross sale value. Reported shares × reported prices; prices may be rounded weighted averages.':privateIdentity?'Company acquisition confirmed; price and individual proceeds UNKNOWN. No value added to completed-stock-sale totals.':'No ordinary sale value inferred from non-sale codes.'}</p></div><div class="evidence"><b>MODEL INFERENCE / UNKNOWN</b><p>${esc(why)} Current role, planning needs, existing advisor relationship, net proceeds, available funds and total wealth remain UNKNOWN.</p></div>`;
  $('evidenceDrawer').innerHTML=sources.map(e=>`<article class="evidence"><b>${esc(e.authority_domain||e.accession)} · VERIFIED PUBLIC FACT</b><p>${privateIdentity?'Published':'Filed'} ${esc(e.filed_date)} · source SHA-256 ${esc(e.sha256)}</p><a class="source" href="${esc(e.source_url)}" target="_blank" rel="noopener noreferrer">Open primary source ↗</a><button class="source retained-button" data-retained="${esc(e.raw_path)}" data-fingerprint="${esc(e.sha256)}">Inspect retained disclosure</button></article>`).join('')+`<a class="source" href="${esc(p.location.source_url)}" target="_blank" rel="noopener">Geography provenance ↗</a>${p.location.geo_source?`<a class="source" href="${esc(p.location.geo_source)}" target="_blank" rel="noopener">Census geography provenance ↗</a>`:''}`;
  $('evidenceDrawer').hidden=true;$('evidenceButton').setAttribute('aria-expanded','false');$('evidenceButton').textContent='Open evidence details';
  renderPriority(p);
  renderContacts(p);
  $('scoreRows').innerHTML=c.parts.map(part=>`<div><div class="row"><span>${esc(part.label)}</span><b>${part.points<0?'−'+Math.abs(part.points):part.points}${part.points<0?' adjustment':' / '+part.max}</b></div>${part.points>0?`<div class="bar"><i style="width:${100*part.points/part.max}%"></i></div>`:''}<p class="note" style="margin:6px 0 12px">${esc(part.reason)}</p></div>`).join('')+`<p class="note">Version ${esc(c.version)} · evaluated ${new Date().toISOString().slice(0,10)} · sum = ${c.value}</p>`;
  const b=ProjectIntelligence.brief(p,c),guide=ProjectAdvisor.guide(p);
  $('nextAction').innerHTML=`<b>Permission-based opener</b><br>${esc(guide.opener)}<br><br><b>Ask next</b><br>${guide.questions.map(question=>'• '+esc(question)).join('<br>')}<br><br><span class="note">${esc(guide.guardrail)}</span>`;
  $('eventCount').textContent=`${p.events.length} DEDUPLICATED ROWS`;
  $('eventTimeline').innerHTML=p.events.map(e=>`<article><h3>${esc(e.date)} · ${e.source_class==='8K'?'Form 8-K':e.source_class==='FORM144'?'Form 144':e.reviewed_trigger?esc(e.source_class):'Code '+esc(e.code)} · ${esc(e.classification.replaceAll('_',' '))}</h3><p><span class="tag">VERIFIED PUBLIC FACT</span> ${esc(e.fact)}</p><p>${e.classification==='LIQUIDITY'?`CALCULATED FROM VERIFIED FACT · ${money(e.value)} gross transaction value.`:e.status?esc(e.status)+' '+esc(e.amount_context||''):'Excluded from ordinary sale / liquidity total.'} ${e.planned?'Disclosed 10b5-1 context.':''}</p>${(e.footnotes||[]).map(f=>`<p class="status">Filing footnote: ${esc(f)}</p>`).join('')}<a class="source" href="${esc(e.source_url)}" target="_blank" rel="noopener noreferrer">Primary source · ${esc(e.accession)} ↗</a></article>`).join('');
  const share=new URL(location.pathname,location.origin);share.searchParams.set('person',p.id);
  $('saveStatus').innerHTML=esc($('saveStatus').textContent)+` <a class="source" href="${esc(share.href)}" target="_blank" rel="noopener">Open shareable prospect view ↗</a>`;
  $('brief').hidden=true;
  renderResearch();
}
function renderContacts(p){
  const routes=ProjectContacts.routes(p);
  const freshness=ProjectContacts.freshness(p);
  $('contactSummary').textContent=stageLabel[contactViewStage(p)].toUpperCase();
  const groups=[...new Map(routes.map(r=>[r.source_url+'|'+r.scope,r])).values()];
  $('contactRoutes').innerHTML=routes.length?groups.map(g=>{
    const rs=routes.filter(r=>r.source_url===g.source_url&&r.scope===g.scope);
    return `<article class="evidence contact-route"><span class="tag">${esc(g.scope.replaceAll('_',' '))} · VERIFIED PUBLIC FACT</span><h3>${esc(g.organization)}</h3>${rs.map(r=>{const href=r.kind==='PHONE'?'tel:'+r.target:r.kind==='EMAIL'?'mailto:'+r.target:r.target;return `<div class="contact-item"><span class="note">${esc(r.label)}</span><a class="source contact-value" href="${esc(href)}" ${r.kind==='WEBSITE'?'target="_blank" rel="noopener noreferrer"':''}>${r.kind==='WEBSITE'?(r.scope==='PROFESSIONAL_PROFILE'||r.scope==='NAMED_PROFESSIONAL'?'Open named professional profile ↗':'Open official company page ↗'):esc(r.value)}</a></div>`;}).join('')}${[...new Set(rs.map(r=>r.purpose))].map(purpose=>`<p>${esc(purpose)}</p>`).join('')}<p class="note">Reviewed ${esc(g.reviewed_at)} · Publication verified; reachability and consent UNKNOWN. Re-review within 90 days.</p><div class="actions"><a class="source" href="${esc(g.source_url)}" target="_blank" rel="noopener noreferrer">Verify contact source ↗</a><button class="source retained-button" data-retained="${esc(g.raw_path)}" data-fingerprint="${esc(g.sha256)}">Inspect retained source</button></div></article>`;
  }).join(''):'<p class="empty">No current verified professional route. Contact evidence is missing or due for re-review; email and phone UNKNOWN.</p>';
  $('contactRoutes').insertAdjacentHTML('afterbegin',`<p class="note" role="status">Contact evidence: ${freshness.current} current · ${freshness.expired} expired · ${freshness.withheld} withheld. Expired and withheld contact details are not displayed.</p>`);
}
let researchTask='brief',researchReport=null;
function renderResearch(){
  if(!selected)return;
  researchReport=ProjectResearch.build({...selected,display_name:displayName(selected)},selected.computed,catalog);
  const r=researchReport;
  $('researchDecision').innerHTML=`<div class="research-decision"><h3>${esc(r.verdict)}</h3><p>${esc(r.person)} · ${esc(r.company)}</p><p class="note">Prepared ${esc(r.asOf)} · source-linked decision support · score ${r.score} is a research heuristic</p></div>`;
  $('researchFacts').innerHTML=r.facts.slice(0,4).map(f=>{const source=r.sources.find(s=>s.id===f.source);return `<article class="research-fact"><span class="tag">VERIFIED PUBLIC FACT · ${esc(f.date)}</span><p>${esc(f.fact)}</p><p class="note">${esc(f.stage)}</p>${source?`<a class="source" href="${esc(source.url)}" target="_blank" rel="noopener noreferrer">[${esc(f.source)}] Open primary disclosure ↗</a>`:''}</article>`;}).join('')+(r.facts.length>4?`<p class="note">Showing 4 of ${r.facts.length} retained events. Full timeline and AI packet include all events.</p>`:'');
  $('researchChecks').innerHTML=r.checks.map(x=>`<li>${esc(x)}</li>`).join('');
  $('researchUnknowns').innerHTML=r.unknowns.map(x=>`<li>${esc(x)}</li>`).join('');
  $('researchMilestones').innerHTML=r.milestones.length?'<h3>Disclosed decision dates</h3>'+r.milestones.map(m=>`<div class="research-milestone"><b>${esc(m.date)} · ${esc(m.label)} [${esc(m.source)}]</b><p class="note">${esc(m.status)}</p></div>`).join(''):'';
  $('aiSourceNote').innerHTML=r.note?`<article class="ai-note"><span class="tag">AI-ASSISTED DRAFT · ${esc(r.note.prepared_at)}</span><h3>What the source actually changes</h3><p>${esc(r.note.summary)}</p><p><b>Planning hypothesis · MODEL INFERENCE:</b> ${esc(r.note.hypothesis)}</p><ul>${r.note.questions.map(q=>`<li>${esc(q)}</li>`).join('')}</ul><p class="note">Prepared during source research from ${r.note.source_accessions.map(esc).join(', ')}. This note is an interpretation; source facts and current conditions must be checked.</p></article>`:'';
  $('researchExport').hidden=true;
  updateAiPrompt();
}
function updateAiPrompt(){
  if(!researchReport)return;
  $('aiPrompt').value=ProjectResearch.prompt(researchReport,researchTask);
  document.querySelectorAll('[data-ai-task]').forEach(button=>button.setAttribute('aria-pressed',String(button.dataset.aiTask===researchTask)));
  $('aiPromptStatus').textContent='Ready: '+ProjectResearch.tasks[researchTask]+' Only public catalog evidence is included.';
}
document.addEventListener('click',event=>{const button=event.target.closest('[data-ai-task]');if(!button)return;researchTask=button.dataset.aiTask;updateAiPrompt();});
$('copyAiPrompt').onclick=async()=>{
  const text=$('aiPrompt').value;
  try{await navigator.clipboard.writeText(text);$('aiPromptStatus').textContent='AI research prompt copied. Paste into your assistant, then verify its answer against the cited sources.';}
  catch{$('aiPrompt').focus();$('aiPrompt').select();$('aiPromptStatus').textContent='Prompt selected. Use Copy in your browser, then paste into your assistant.';}
};
$('exportResearch').onclick=()=>{if(!researchReport)return;$('researchExportText').value=ProjectResearch.markdown(researchReport);$('researchExport').hidden=false;$('researchExport').scrollIntoView({behavior:'smooth',block:'nearest'});};
$('selectResearchExport').onclick=()=>{$('researchExportText').focus();$('researchExportText').select();};
$('demoResearch').onclick=()=>{if(!selected){$('territory').value='all';$('search').value='';$('eventType').value='Planning';$('minimumScore').value='0';$('contactAvailability').value='all';watchOnly=false;contactView=DEFAULT_CONTACT_VIEW;render();$('marketPreferenceStatus').textContent='Research example uses all sourced markets; it is not a local prospect recommendation. Your saved market is unchanged.';if(!selected)return;}$('research').scrollIntoView({behavior:'smooth',block:'start'});};
function generateBrief(){
  if(!selected)return;
  const b=ProjectIntelligence.brief(selected,selected.computed),guide=ProjectAdvisor.guide(selected);
  $('brief').innerHTML=`<h4>Advisor Brief · ${esc(displayName(selected))}</h4>`+[['Who',b.who],['What / when',b.happened],['Publicly associated amount',b.amount],['Verified',b.verified],['Inference / uncertainty',b.inferred],['Planned-sale context',b.planned],['Why these triggers help',b.triggerWhy],['Planning themes',b.themes.join(' · ')],['Professional contact routes',b.contacts],['Before outreach',b.diligence.join(' ')],['Permission-based opener',guide.opener],['Discovery questions',guide.questions.join(' ')],['Do not claim',guide.guardrail],['Next research action',b.next]].map(([key,value])=>`<p><b>${esc(key)}:</b> ${esc(value)}</p>`).join('');
  $('brief').innerHTML+=`<div class="actions"><button class="cta secondary" id="downloadBrief">Export Advisor Brief</button></div><h4>Pilot feedback</h4><p class="note">Does this evidence help you prioritize a legitimate planning conversation? Feedback is saved on this browser; export it to share with Project A.</p><label class="note">Usefulness<select id="feedbackRating" aria-label="Opportunity usefulness"><option>Useful</option><option>Needs evidence</option><option>Not useful</option></select></label><label class="note">Review purpose<select id="reviewKind" aria-label="Review purpose"><option value="UNCLASSIFIED">Unclassified / prefer not to say</option><option value="ADVISOR_SELF_REPORT">I am an advisor evaluating this research</option><option value="INTERNAL_QA">Internal testing / QA</option></select></label><label class="note">Would you consider a paid pilot?<select id="purchaseIntent" aria-label="Paid pilot interest"><option value="UNKNOWN">Not answered</option><option value="YES">Yes — interested in discussing</option><option value="MAYBE">Maybe — need more proof</option><option value="NO">No</option></select></label><p class="note">Interest is a self-report, not a purchase, commitment or proof of willingness to pay at a specific price.</p><label class="note">What would make this more useful? Avoid private client details.<textarea id="feedbackNote" aria-label="Pilot feedback note" maxlength="1000" rows="3" placeholder="Evidence gaps, relevance or planning themes…"></textarea></label><div class="actions"><button class="cta secondary" id="saveFeedback">Save feedback</button><button class="cta secondary" id="exportFeedback">Export pilot feedback</button></div><p class="note" id="feedbackStatus" role="status"></p>`;
  $('downloadBrief').onclick=()=>downloadFile(`project-a-${selected.id}-advisor-brief.txt`,$('brief').innerText.split('Export Advisor Brief')[0]+'\nEvidence\n'+[...new Set(selected.events.flatMap(e=>[e.source_url,...(e.evidence_sources||[]).map(s=>s.source_url)]))].join('\n')+'\nScoring version: '+selected.computed.version+'\nGenerated: '+new Date().toISOString()+'\nPublic-data research; gross transaction value is not available cash, net worth or investable assets.','text/plain');
  $('saveFeedback').onclick=saveFeedback;$('exportFeedback').onclick=()=>downloadFile('project-a-pilot-feedback.json',feedbackExport(),'application/json');
  const previous=feedback.find(r=>r.person_id===selected.id&&r.reviewer_id===reviewerId);if(previous){$('reviewKind').value=previous.review_kind||'UNCLASSIFIED';$('purchaseIntent').value=previous.purchase_intent||'UNKNOWN';$('feedbackRating').value=previous.rating;$('feedbackNote').value=previous.note;$('feedbackStatus').textContent='Your saved review is loaded. Save to update it.';}
  $('brief').hidden=false;$('brief').scrollIntoView({behavior:'smooth',block:'nearest'});
}
function downloadFile(name,text,type){
  let panel=$('textExport');
  if(!panel){panel=document.createElement('div');panel.id='textExport';panel.innerHTML='<h4>Text export</h4><p class="note">Copy this export to share it. It includes evidence sources and uncertainty labels.</p><textarea id="exportText" aria-label="Exported text" readonly rows="8"></textarea><button class="cta secondary" id="copyExport">Select exported text</button><p class="note" id="exportStatus" role="status"></p>';$('brief').appendChild(panel);}
  $('exportText').value=text;
  if(!$('downloadPreparedText')){
    const button=document.createElement('button');
    button.id='downloadPreparedText';button.type='button';button.className='cta secondary';button.textContent='Download prepared file';
    panel.appendChild(button);
  }
  $('downloadPreparedText').onclick=()=>savePreparedFile(name,text,type,$('exportStatus'));
  $('copyExport').onclick=()=>{$('exportText').focus();$('exportText').select();$('exportStatus').textContent='Text selected. Use Copy or Share in your browser to send this export.';};
  panel.scrollIntoView({behavior:'smooth',block:'nearest'});
}

function savePreparedFile(name,text,type,status){
  let url,link;
  try{
    url=URL.createObjectURL(new Blob([text],{type}));
    link=document.createElement('a');link.href=url;link.download=name;link.hidden=true;
    document.body.appendChild(link);link.click();
    status.textContent='Download requested. If your browser does not save the file, copy the prepared text.';
  }catch{
    status.textContent='Download not available in this browser. Copy the prepared text instead.';
  }finally{
    if(link)link.remove();
    if(url)setTimeout(()=>URL.revokeObjectURL(url),30000);
  }
}

function saveFeedback(){
  if(!selected)return;
  const item={reviewer_id:reviewerId,review_kind:$('reviewKind').value,purchase_intent:$('purchaseIntent').value,person_id:selected.id,person_name:displayName(selected),company:selected.company,rating:$('feedbackRating').value,note:$('feedbackNote').value.trim(),recorded_at:new Date().toISOString(),score:selected.computed.value,scoring_version:selected.computed.version,source_accessions:[...new Set(selected.events.map(e=>e.accession))]};
  try{feedback=ProjectPilot.merge(feedback,[item]);}catch(error){$('feedbackStatus').textContent=error.message;return;}
  renderPilot();
  try{localStorage.setItem('project-a-pilot-feedback-v1',JSON.stringify(feedback));$('feedbackStatus').textContent='Feedback saved on this browser. Export to share your review.';}catch{$('feedbackStatus').textContent='Browser storage unavailable. Feedback is held for this session; export before closing.';}
}
function feedbackExport(){return JSON.stringify({product:'Project A',schema_version:3,exported_at:new Date().toISOString(),feedback},null,2);}
function renderPilot(){
  const known=new Set(people.map(p=>p.id));
  const visible=feedback.filter(r=>known.has(r.person_id));
  $('pilotSummary').textContent=`${visible.length} reviews · ${new Set(visible.map(r=>r.reviewer_id||'legacy-unknown')).size} anonymous browser IDs · `+ProjectPilot.ratings.map(r=>`${visible.filter(x=>x.rating===r).length} ${r}`).join(' · ')+'. Browser IDs are not verified advisor identities.';
  const stats=ProjectPilot.summary(visible);
  $('pilotOutcomes').textContent=`Self-reported advisor research: ${stats.reviews} reviews across ${stats.people} prospects; ${stats.browser_ids} browser IDs (${stats.browsers_with_five} reviewed at least five prospects). Useful: ${stats.useful_pct===null?'UNKNOWN — no eligible reviews':stats.useful_pct+'% ('+stats.useful+'/'+stats.reviews+')'}. Paid-pilot interest: ${stats.purchase_intent.YES} Yes, ${stats.purchase_intent.MAYBE} Maybe, ${stats.purchase_intent.NO} No, ${stats.purchase_intent.UNKNOWN} unanswered. Excluded from these metrics: ${stats.qa} internal QA and ${stats.unclassified} unclassified reviews. Browser IDs and advisor status are unverified; repeat devices may represent the same person. Interest is not revenue.`;
  $('pilotReviews').innerHTML=visible.map(r=>{const p=people.find(p=>p.id===r.person_id);return `<article class="evidence"><b>${esc(displayName(p))} · ${esc(r.rating)}</b><p>${esc(r.note||'No note provided.')}</p><p class="note">SELF-REPORTED REVIEW · ${esc(r.review_kind||'UNCLASSIFIED')} · pilot interest ${esc(r.purchase_intent||'UNKNOWN')} · ${esc(r.recorded_at)} · reviewer ${esc((r.reviewer_id||'legacy-unknown').slice(0,8))} · score at review ${esc(r.score)} / ${esc(r.scoring_version)}</p><button class="cta secondary" data-review-person="${esc(r.person_id)}">Open reviewed prospect</button></article>`;}).join('')||'<p class="empty">No advisor reviews on this browser yet. Generate an advisor brief to review an opportunity.</p>';
}
function importReviews(){
  try{
    const text=$('importFeedbackText').value;if(text.length>1500000)throw new Error('Export exceeds the import size limit.');
    const incoming=ProjectPilot.validate(JSON.parse(text),people),merged=ProjectPilot.merge(feedback,incoming),added=merged.length-feedback.length;
    feedback=merged;renderPilot();
    try{localStorage.setItem('project-a-pilot-feedback-v1',JSON.stringify(feedback));$('pilotStatus').textContent=`Import complete: ${incoming.length} valid reviews checked, ${added} new reviews added. Duplicate or older reviews do not overwrite newer reviews. Saved on this browser.`;}catch{$('pilotStatus').textContent='Import complete for this session. Browser storage unavailable; export before closing.';}
  }catch(error){$('pilotStatus').textContent=`Import rejected: ${error.message}`;}
}
$('importFeedback').onclick=importReviews;
$('exportAllFeedback').onclick=()=>{$('pilotExport').hidden=false;$('pilotExportText').value=feedbackExport();$('pilotStatus').textContent='Export ready. Select the text and copy it to back up or share your reviews.';};
$('selectPilotExport').onclick=()=>{$('pilotExportText').focus();$('pilotExportText').select();$('pilotStatus').textContent='Review export selected. Use Copy or Share in your browser.';};
function openReviewedProspect(id){
  const person=people.find(p=>p.id===id);if(!person)return;
  setRadarPanel('prospects');watchOnly=false;contactView=contactViewStage(person);
  $('search').value='';$('territory').value='all';$('eventType').value='all';$('minimumScore').value='0';$('contactAvailability').value='all';
  choose(id);$('selected').scrollIntoView({behavior:'smooth'});
}
document.addEventListener('click',event=>{const b=event.target.closest('[data-review-person]');if(b)openReviewedProspect(b.dataset.reviewPerson);});
function clearIntegrationExport(){
  $('integrationText').value='';
  $('integrationTextLabel').hidden=true;
  $('selectIntegrationExport').hidden=true;
  $('downloadIntegration').hidden=true;
  $('downloadIntegration').onclick=null;
  $('integrationStatus').textContent='';
}
function integrationExport(ids){
  clearIntegrationExport();
  if(!catalog)return;
  try{
    const packet=ProjectIntegrations.packet(ids,catalog),format=$('integrationFormat').value;
    const csv=format==='CSV',text=csv?ProjectIntegrations.csv(packet):JSON.stringify(packet,null,2);
    $('integrationText').value=text;
    $('integrationTextLabel').hidden=false;$('selectIntegrationExport').hidden=false;
    $('downloadIntegration').hidden=false;
    $('downloadIntegration').onclick=()=>savePreparedFile(csv?'mocean-research.csv':'mocean-research.json',text,csv?'text/csv;charset=utf-8':'application/json',$('integrationStatus'));
    $('integrationStatus').textContent=`${format} ready: ${packet.records.length} prospects; ${packet.skipped_unavailable_ids.length} unavailable IDs skipped. Download the file or copy the export text. Research hypotheses and UNKNOWN values remain labeled; no account is connected.`;
  }catch(error){$('integrationText').value='';$('integrationStatus').textContent=`Export unavailable: ${error.message}`;}
}
$('integrationFormat').onchange=clearIntegrationExport;
$('exportSelectedIntegration').onclick=()=>{if(selected)integrationExport([selected.id]);};
$('exportSavedIntegration').onclick=()=>integrationExport([...saved]);
$('selectIntegrationExport').onclick=()=>{$('integrationText').focus();$('integrationText').select();$('integrationStatus').textContent+=' Export text selected; use Copy.';};
function watchlistExport(){return ProjectWatchlist.backup(saved);}
$('exportWatchlist').onclick=()=>{$('watchlistExportText').value=watchlistExport();$('watchlistExport').hidden=false;$('watchlistStatus').textContent=`Backup ready: ${saved.size} saved prospect IDs. Copy and keep this text before switching devices.`;};
$('selectWatchlistExport').onclick=()=>{$('watchlistExportText').focus();$('watchlistExportText').select();$('watchlistStatus').textContent='Backup selected. Use Copy in your browser.';};
$('importWatchlist').onclick=()=>{
  if(!catalog)return;
  try{
    const text=$('watchlistImportText').value;if(text.length>250000)throw new Error('Backup exceeds the import size limit.');
    const result=ProjectWatchlist.validate(JSON.parse(text),people),before=saved.size,next=new Set([...saved,...result.matched]);
    if(next.size>1000)throw new Error('Watchlist limit is 1,000 people. No saved prospects changed.');
    let persisted=true;try{localStorage.setItem('project-a-watchlist-v1',JSON.stringify([...next]));storageOK=true;}catch{storageOK=false;persisted=false;}
    if(next.size!==before)clearIntegrationExport();
    saved=next;render();
    $('watchlistStatus').textContent=`Restore complete: ${next.size-before} new saves; ${result.matched.length} available IDs checked; ${result.unavailable.length} unavailable IDs skipped. Existing saves preserved. ${persisted?'Saved on this browser.':'Session only: browser storage unavailable. Keep your backup before closing.'}`;
  }catch(error){$('watchlistStatus').textContent=`Restore rejected: ${error.message} Existing saves preserved.`;}
};
function save(){if(!selected)return; if(!saved.has(selected.id)&&saved.size>=1000){$('saveStatus').textContent='Watchlist limit is 1,000 people. Remove a saved record before adding another.';return;} clearIntegrationExport();saved.has(selected.id)?saved.delete(selected.id):saved.add(selected.id);try{localStorage.setItem('project-a-watchlist-v1',JSON.stringify([...saved]));}catch{storageOK=false;}render();}
function setCenter(state,placeId){
  cancelZipSearch();
  $('centerState').value=state;
  const places=territoryData.places.filter(p=>p.state===state).sort((a,b)=>a.name.localeCompare(b.name));
  $('centerPlace').innerHTML=places.map(p=>`<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('');
  if(places.some(p=>p.id===placeId))$('centerPlace').value=placeId;
  updateCenter();
}
function showPostalCenter(origin){
  const places=territoryData.places.filter(p=>p.state===origin.state).sort((a,b)=>a.name.localeCompare(b.name));
  $('centerState').value=origin.state;
  const resolved=ProjectTerritory.resolve({state:origin.state,city:origin.name},territoryIndex);
  $('centerPlace').innerHTML=(resolved?'':`<option value="">${esc(origin.name)} · ZIP reference</option>`)+places.map(p=>`<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('');
  $('centerPlace').value=resolved?.id||'';
}
function updateCenter(){
  cancelZipSearch();
  const nextOrigin=territoryIndex.ids.get($('centerPlace').value);if(!nextOrigin)return;territoryOrigin=nextOrigin;
  const custom=$('territory').querySelector('[data-custom-radius]');if(custom)custom.textContent=custom.value+' miles from '+territoryOrigin.name;
  $('zipCode').value='';$('zipStatus').textContent='Census place center selected. ZIP lookup is optional; only reviewed coverage can produce results.';
  applyDistances();
}
function applyDistances(){
  for(const p of people){const place=ProjectTerritory.resolve(p.location,territoryIndex);p.location.distance_miles=ProjectTerritory.distance(territoryOrigin,place);if(place){p.location.geo_source=territoryData.source;p.location.geo_class='CALCULATED FROM VERIFIED FACT';}}
}
$('centerState').onchange=()=>{if(!territoryData)return;setCenter($('centerState').value);persistMarket();render();};
$('centerPlace').onchange=()=>{if(!territoryData)return;updateCenter();persistMarket();render();};
function reset(){contactView=DEFAULT_CONTACT_VIEW;$('zipCode').value='';$('zipRadius').value='50';$('zipStatus').textContent='Search a U.S. ZIP code with a 1–3,000 mile radius. Only verified records in our current coverage appear.';setRadarPanel('prospects');if(territoryData)setCenter('SC','4513330');watchOnly=false;$('search').value='';$('territory').value='all';$('eventType').value='Planning';$('minimumScore').value='0';$('contactAvailability').value='all';persistMarket();render();}
document.addEventListener('click',event=>{
  const button=event.target.closest('[data-person]');if(button)choose(button.dataset.person,true,!!button.closest('#leads'));
});
for(const id of ['search','territory','eventType','minimumScore','contactAvailability'])$(id).addEventListener(id==='search'?'input':'change',()=>{if(id==='territory')persistMarket();if(id==='eventType'&&contactView==='MONITORING'&&$('eventType').value!=='all')contactView=DEFAULT_CONTACT_VIEW;render();});
$('allView').onclick=()=>setContactView(DEFAULT_CONTACT_VIEW);$('completeView').onclick=()=>setContactView('COMPLETE');$('monitoringView').onclick=()=>setContactView('MONITORING');$('partialView').onclick=()=>setContactView('ONE_VERIFIED_WORK_CHANNEL');$('researchView').onclick=()=>setContactView('RESEARCH_ONLY');$('watchView').onclick=()=>setContactView('watchlist');$('reset').onclick=reset;
$('contactButton').onclick=()=>{$('contacts').scrollIntoView({behavior:'smooth',block:'start'});};
$('briefButton').onclick=generateBrief;$('saveButton').onclick=save;$('backButton').onclick=()=>{setRadarPanel('prospects');const row=[...$('leads').querySelectorAll('[data-person]')].find(b=>b.dataset.person===returnToProspect); if(row){const group=row.closest('details');if(group)group.open=true;row.focus();}else $('prospects').scrollIntoView({block:'start'});};
$('evidenceButton').onclick=()=>{const open=$('evidenceDrawer').hidden;$('evidenceDrawer').hidden=!open;$('evidenceButton').setAttribute('aria-expanded',String(open));$('evidenceButton').textContent=open?'Close evidence details':'Open evidence details';};
document.querySelectorAll('[data-nav]').forEach(button=>button.onclick=()=>{
  document.querySelectorAll('[data-nav]').forEach(b=>b.classList.toggle('active',b===button));
  let target=button.dataset.nav;
  if(target==='signals')setRadarPanel('signals');else if(['radar','prospects','territories','watchlist'].includes(target))setRadarPanel('prospects');
  if(target==='territories')$('filterDrawer').open=true;
  document.querySelector('.side').classList.remove('nav-open');$('menuToggle').setAttribute('aria-expanded','false');
  if(target==='watchlist'){watchOnly=true;render();target='prospects';}
  if(target==='evidence'&&selected){$('evidenceDrawer').hidden=false;$('evidenceButton').setAttribute('aria-expanded','true');$('evidenceButton').textContent='Close evidence details';}
  $(target)?.scrollIntoView({behavior:'smooth',block:'start'});
});
function setRadarPanel(panel){
  $('radarGrid').dataset.mobilePanel=panel;
  for(const [id,value] of [['prospectPanelButton','prospects'],['signalPanelButton','signals']]){$(id).classList.toggle('on',value===panel);$(id).setAttribute('aria-pressed',String(value===panel));}
}
$('prospectPanelButton').onclick=()=>setRadarPanel('prospects');$('signalPanelButton').onclick=()=>setRadarPanel('signals');
$('menuToggle').onclick=()=>{const open=document.querySelector('.side').classList.toggle('nav-open');$('menuToggle').setAttribute('aria-expanded',String(open));};
const mobileLayout=matchMedia('(max-width:850px)');
$('filterDrawer').open=!mobileLayout.matches;
mobileLayout.addEventListener('change',event=>{$('filterDrawer').open=!event.matches;});
async function load(){
  try{
    const catalogPath=new URLSearchParams(location.search).get('qa')==='missing-catalog'?'missing-catalog.json':'catalog.json';
    const response=await fetch(catalogPath,{cache:'no-cache'});
    if(!response.ok)throw new Error(`Evidence catalog returned HTTP ${response.status}`);
    catalog=await response.json();
    if(!Array.isArray(catalog.records))throw new Error('Evidence catalog has an invalid schema');
    const geographyResponse=await fetch('territories.json',{cache:'no-cache'});if(!geographyResponse.ok)throw new Error('Territory reference unavailable');territoryData=await geographyResponse.json();if(!Array.isArray(territoryData.places)||!territoryData.places.length)throw new Error('Territory reference has an invalid schema');territoryIndex=ProjectTerritory.index(territoryData.places);try{const postal=await fetch('postal-reference.json');if(postal.ok)postalReference=await postal.json();}catch{};
    people=catalog.records.filter(p=>ProjectTerritory.supportedState(p.location?.state)).map(p=>({...p,computed:ProjectIntelligence.score(p),priority:ProjectPriority.evaluate(p,catalog)}));
    $('centerState').innerHTML=[...new Set(territoryData.places.map(p=>p.state).filter(ProjectTerritory.supportedState))].sort().map(state=>`<option value="${esc(state)}">${esc(state)}</option>`).join('');$('centerState').disabled=false;$('centerPlace').disabled=false;$('zipSearch').disabled=false;setCenter('SC','4513330');
    $('territory').value='all';
    try{const market=ProjectTerritory.restorePreference(JSON.parse(localStorage.getItem('project-a-market-v1')||'null'),territoryIndex);if(market){if(market.origin.id)setCenter(market.origin.state,market.origin.id);else{territoryOrigin=market.origin;showPostalCenter(territoryOrigin);applyDistances();$('zipCode').value=market.origin.zip;$('zipRadius').value=!['all','SC'].includes(market.mode)?market.mode:'50';$('zipStatus').textContent='Restored ZIP reference coordinates from this browser. Search again to refresh the postal lookup.';}if(!['all','SC','10','25','50'].includes(market.mode))setRadiusOption(market.mode,market.mode+' miles from saved center');$('territory').value=market.mode;$('marketPreferenceStatus').textContent='Restored your prospect market from this browser.';}else $('marketPreferenceStatus').textContent='First visit: showing all sourced markets. Choose your local prospect market above.';}catch{$('marketPreferenceStatus').textContent='Saved market unavailable; showing all sourced markets.';}
    $('systemStatus').textContent=`Validated public snapshot · ${people.length} people`;
    $('coverage').textContent=`${catalog.validated_filings} Form 4 + ${(catalog.transition_filings||0)+(catalog.leadership?.validated_filings||0)} reviewed 8-K + ${catalog.form144?.validated||0} Form 144 filings · filings since ${catalog.coverage_start} · ${people.filter(p=>p.computed.sales).length} people with sale signals · ${catalog.issuer_count||3} issuers with Form 4 evidence + ${catalog.business_exits?.validated_people||0} business founders + ${catalog.leadership?.validated_people||0} reviewed leaders`;
    renderHealth();
    $('feedDate').textContent=`Validated ${new Date(catalog.validated_at).toLocaleString()}. Validated snapshot; not a live stream. ${catalog.errors.length+(catalog.configured_held_filings||[]).length+(catalog.transition_errors||[]).length+(catalog.form144?.errors||[]).length+(catalog.reviewed_triggers?.errors||[]).length+(catalog.business_exits?.errors||[]).length+(catalog.national_discovery?.held_filings||[]).length} filing(s) held after fetch or validation checks.${catalog.leadership?.reviewed_at?' Leadership evidence separately reviewed '+catalog.leadership.reviewed_at+'; this does not refresh the original stock-sale snapshot.':''}`;
    try{feedback=ProjectPilot.validate({product:'Project A',feedback},people);}catch{feedback=[];$('pilotStatus').textContent='Saved reviews could not be validated against this catalog. Original browser storage is unchanged; import a valid export to recover reviews.';}
    const linkedId=new URLSearchParams(location.search).get('person');
    if(linkedId){const linked=people.find(p=>p.id===linkedId);if(linked){selected=linked;contactView=contactViewStage(linked);$('territory').value='all';$('eventType').value='all';}else{$('error').hidden=false;$('error').textContent='The linked prospect is unavailable in this evidence snapshot. Showing the current territory instead.';}}
    $('exportWatchlist').disabled=false;$('importWatchlist').disabled=false;render();renderPilot();
    if(linkedId&&selected?.id===linkedId)$('selected').scrollIntoView({block:'start'});
  }catch(error){catalog=null;people=[];selected=null;$('detail').hidden=true;$('error').hidden=false;$('error').textContent=`Could not load evidence: ${error.message}. No opportunities or scores are asserted. Reload to retry.`;$('leads').innerHTML='<p class="empty">Evidence unavailable. No records released.</p>';$('catalogStatus').textContent='Nationwide catalog unavailable.';$('contactStatus').textContent='No contact counts asserted.';$('mCount').textContent='—';$('coverage').textContent='Source coverage unavailable';$('systemStatus').textContent='Evidence unavailable';for(const id of ['mCount','mValue','mHigh','mFresh'])$(id).textContent='UNKNOWN';}
}
function cancelZipSearch(){zipRequest++;zipController?.abort();zipController=null;if($('zipSearch'))$('zipSearch').disabled=!catalog;}
async function searchZip(){
  if(!catalog||!territoryIndex)return;
  cancelZipSearch();
  const zip=$('zipCode').value.trim(),radius=Number($('zipRadius').value);
  if(!/^\d{5}$/.test(zip)){ $('zipStatus').textContent='Enter a five-digit U.S. ZIP code, including leading zeros. Previous results are unchanged.';return; }
  if(!Number.isInteger(radius)||radius<1||radius>3000){$('zipStatus').textContent='Enter a whole-mile radius from 1 to 3,000. Previous results are unchanged.';return;}
  const request=++zipRequest,controller=new AbortController();zipController=controller;$('zipSearch').disabled=true;
  $('zipStatus').textContent='Looking up ZIP '+zip+'… Previous results remain until the new area is resolved.';
  const timeout=setTimeout(()=>controller.abort(),10000);
  try{
    let origin=ProjectTerritory.postalOrigin(zip,postalReference);
    if(!origin){
    const country=ProjectTerritory.zipCountry(zip).toLowerCase();
    const response=await fetch('https://api.zippopotam.us/'+country+'/'+zip,{signal:controller.signal,credentials:'omit',referrerPolicy:'no-referrer'});
    if(response.status===404)throw new Error('ZIP code not found in the postal reference');
    if(!response.ok)throw new Error('ZIP lookup is temporarily unavailable');
    origin=ProjectTerritory.zipOrigin(zip,await response.json());
    }
    if(request!==zipRequest)return;
    territoryOrigin=origin;
    showPostalCenter(origin);
    applyDistances();
    setRadiusOption(radius,radius+' miles from ZIP '+zip);
    persistMarket();
    setRadarPanel('prospects');
    render();
    const matchCount=rows().length;
    const coverageNote=matchCount
      ?'Coverage varies by market.'
      :(document.querySelector('#nearbyEvidence [data-expand-radius]') ? 'No verified matches in this snapshot. Expand your radius to see nearby prospects.' : 'No verified matches in this snapshot with the current search and filters.');
    $('zipStatus').textContent='Searched ZIP '+zip+' within '+radius+' miles. '+matchCount+' matching records in the current view. '+coverageNote+' Distances are approximate.';
  }catch(error){if(request===zipRequest)$('zipStatus').textContent=(error.name==='AbortError'?'ZIP lookup timed out. Please retry.':error.message)+'. Previous results are unchanged.';}
  finally{clearTimeout(timeout);if(request===zipRequest){$('zipSearch').disabled=false;zipController=null;}}
}
$('zipSearch').onclick=searchZip;
for(const id of ['zipCode','zipRadius']){
  $(id).addEventListener('input',()=>{
    if(!zipController)return;
    cancelZipSearch();
    $('zipStatus').textContent='Search inputs changed. Search again to apply them. Previous results are unchanged.';
  });
  $(id).addEventListener('keydown',event=>{if(event.key==='Enter'){event.preventDefault();searchZip();}});
}
load();

let evidenceRequest=0,evidenceReturnFocus=null,evidenceOriginal="",evidenceReading="";
document.addEventListener('click',async event=>{
  const button=event.target.closest('[data-retained]');if(!button)return;
  const request=++evidenceRequest;evidenceReturnFocus=button;
  $('sourceViewer').showModal();$('sourceTitle').textContent='Retained evidence · '+button.dataset.retained;
  $('sourceStatus').textContent='Loading retained source and checking its SHA-256 fingerprint…';
  $('sourceText').value='';$('selectSourceText').disabled=true;$('toggleSourceView').disabled=true;$('sourceViewLabel').textContent='Original source text';
  try{
    const result=await ProjectEvidence.load({path:button.dataset.retained,sha256:button.dataset.fingerprint});
    if(request!==evidenceRequest)return;
    $('sourceStatus').textContent='FINGERPRINT MATCH · Retained bytes match the reviewed evidence ledger. This checks archive integrity, not current website content or a new verification of the underlying assertion.';
    evidenceOriginal=result.text;evidenceReading=result.text;
    if(/<(?:!doctype html|html)[\s>]/i.test(result.text)){
      const archive=document.createElement('template');archive.innerHTML=result.text;
      archive.content.querySelectorAll('script,style,noscript,template,svg,iframe,object,embed,link,meta,img,input,button,nav,header,footer').forEach(node=>node.remove());
      archive.content.querySelectorAll('p,h1,h2,h3,h4,div,li,section,article,br,tr').forEach(node=>node.appendChild(document.createTextNode('\n')));
      evidenceReading=archive.content.textContent.replace(/[ \t]+/g,' ').replace(/ *\n */g,'\n').replace(/\n{3,}/g,'\n\n').trim();
    }
    $('sourceText').value=evidenceReading;$('sourceText').wrap='soft';$('selectSourceText').disabled=false;$('toggleSourceView').disabled=evidenceReading===evidenceOriginal;
    $('sourceViewLabel').textContent=evidenceReading===evidenceOriginal?'Original source text':'Reading view · extracted from fingerprint-matched archive';$('toggleSourceView').textContent='Show original markup';
  }catch(error){
    if(request!==evidenceRequest)return;
    $('sourceStatus').textContent='Evidence preview unavailable: '+error.message+' Use the official primary-source link to investigate. Unverified archive content is withheld.';
  }
});
function closeSourceViewer(){evidenceRequest++;$('sourceViewer').close();$('sourceText').value='';evidenceReturnFocus?.focus();}
$('closeSourceViewer').onclick=closeSourceViewer;
$('sourceViewer').addEventListener('cancel',event=>{event.preventDefault();closeSourceViewer();});
$('selectSourceText').onclick=()=>{$('sourceText').focus();$('sourceText').select();};

$('toggleSourceView').onclick=()=>{const raw=$('toggleSourceView').textContent==='Show original markup';$('sourceText').value=raw?evidenceOriginal:evidenceReading;$('sourceViewLabel').textContent=raw?'Original source text':'Reading view · extracted from fingerprint-matched archive';$('toggleSourceView').textContent=raw?'Show reading view':'Show original markup';};

function renderHealth(){
  $('leadershipQueue').innerHTML=(catalog.leadership_review_queue||[]).slice(0,20).map(e=>`<article class="evidence"><b>${esc(e.company)} · ${esc(e.filed_date)}</b><p class="note">${esc(e.status)}</p><a class="source" href="${esc(e.source_url)}" target="_blank" rel="noopener">${esc(e.accession)} · Item 5.02 ↗</a></article>`).join('')||'<p class="note">No unreviewed Item 5.02 filings in configured issuer discovery.</p>';
  const h=catalog.feed_health||{},state=ProjectPriority.health(catalog);
  $('healthBadge').textContent=state.status+' · SEC DISCOVERY';
  $('healthSummary').textContent=`Last successful SEC discovery: ${h.last_success_at||catalog.validated_at}. Latest attempt: ${h.last_attempt_at||'not monitored'}. Target: check every 6 hours; stale after 48 hours. ${h.errors?.length?'Latest refresh failed; last good records retained. '+h.errors.join(' '):''}`;
  const rows=[['National Form 4 discovery',catalog.national_discovery?`${state.status} · latest published daily index ${catalog.national_discovery.index_date} · ${catalog.national_discovery.validated_filings} validated filings · ${catalog.national_discovery.held_filings.length} held for review`:'Not connected'],['Form 144 / configured issuer discovery',`${state.status} · ${catalog.configured_issuer_count||13} configured issuers · ${catalog.configured_held_filings?.length||0} joint filings held for identity review · ${catalog.form144?.errors?.length||0} proposals held for identity review · ${catalog.amendment_review?.length||0} amendments awaiting reconciliation`],['Executive / board disclosures',`MANUAL REVIEW · ${catalog.transition_filings+(catalog.leadership?.validated_filings||0)} retained filings; ${catalog.leadership_review_queue?.length||0} new filings queued for named-person review. Latest leadership review ${catalog.leadership?.reviewed_at||'UNKNOWN'}`],['Private-company acquisitions','MANUAL REVIEW · '+(catalog.business_exits?.validated_people||0)+' named founders; no continuous acquisition feed'],['Professional contacts','MANUAL REVIEW · published routes expire after 90 days; current reachability UNKNOWN'],['Other trigger categories','NOT CONNECTED · IPO / lockup, property, inheritance, lottery and ownership changes'],['Hot combinations',people.filter(p=>p.priority.hot).length+' across current coverage · exact person + issuer, recent sale and distinct leadership event required']];
  if(Number.isSafeInteger(catalog.geography_withheld)&&catalog.geography_withheld>=0){
    rows.push(['U.S. geography scope',catalog.geography_withheld+' candidates withheld because their location was outside U.S. scope or could not be classified.']);
  }
  renderUpdates();
  $('feedHealthRows').innerHTML=rows.map(([k,v])=>`<div class="row"><span>${esc(k)}</span><b>${esc(v)}</b></div>`).join('');
}
function renderUpdates(){
  if(!catalog)return;
  if(reviewBaseline===undefined){
    try{const raw=localStorage.getItem('mocean-evidence-review-v1');reviewBaseline=raw?MoceanUpdates.validate(JSON.parse(raw)):null;}
    catch{reviewBaseline=null;reviewBaselineMessage='Stored baseline is unavailable. Start a new baseline to track future evidence changes.';}
  }
  const fresh=ProjectPriority.health(catalog).current;
  $('markEvidenceReviewed').disabled=!fresh;
  $('markEvidenceReviewed').textContent=reviewBaseline?'Mark whole snapshot reviewed':'Start tracking this snapshot';
  if(!fresh){$('updatesBadge').textContent='REFRESH REQUIRED';$('updatesSummary').textContent='The source refresh is not current. Check the data-health panel before reviewing evidence changes.';$('updatesList').replaceChildren();return;}
  const d=MoceanUpdates.diff(catalog,reviewBaseline);
  $('updatesBadge').textContent=d.baseline?`${d.new_events} NEW · ${d.changed_events} CHANGED`:'NO BASELINE YET';
  $('updatesSummary').textContent=(d.baseline?`Compared with your review baseline from ${new Date(d.reviewed_at).toLocaleString()}: ${d.new_events} newly observed event rows, ${d.changed_events} changed rows and ${d.removed_events} rows no longer present. Changes cover the full catalog; removals require source review.`:'Set a baseline after reviewing this snapshot. Your next visit can identify exact event rows added or changed since then.')+(reviewBaselineMessage?' '+reviewBaselineMessage:'');
  const items=d.people.filter(x=>!$('updatesWatchOnly').checked||saved.has(x.person_id));
  $('updatesList').innerHTML=items.slice(0,8).map(x=>{const p=people.find(p=>p.id===x.person_id);return `<article class="research-milestone"><a class="source" href="?person=${encodeURIComponent(p.id)}">${esc(displayName(p))} · ${esc(p.company)} ↗</a><p class="note">${x.events.length} new or changed row(s) · disclosed event date(s): ${esc([...new Set(x.events.map(e=>e.date))].join(', '))}. Open the record to inspect sources and classifications.</p></article>`;}).join('')+(items.length>8?`<p class="note">Showing 8 of ${items.length} changed records.</p>`:'')+(d.baseline&&!items.length?'<p class="note">No new or changed event rows in this view. This does not establish that no real-world events occurred.</p>':'');
}
$('updatesWatchOnly').onchange=renderUpdates;
$('markEvidenceReviewed').onclick=()=>{
  if(!catalog||!ProjectPriority.health(catalog).current)return;
  try{reviewBaseline=MoceanUpdates.snapshot(catalog);}catch(error){reviewBaselineMessage=error.message+'. Your previous baseline is unchanged.';renderUpdates();return;}reviewBaselineMessage='Review baseline saved on this browser.';
  try{localStorage.setItem('mocean-evidence-review-v1',JSON.stringify(reviewBaseline));}catch{reviewBaselineMessage='Browser storage is unavailable. This review baseline works for this session only.';}
  renderUpdates();
};
function renderPriority(p){
  const r=p.priority;
  $('priorityBadge').textContent=r.label;
  $('priorityDetails').innerHTML=r.pairs.map(pair=>`<article class="evidence"><h3>${esc(pair.label)}</h3><p>${esc(pair.reason)}</p><p>${money(pair.gross)} gross calculated · ${pair.accessions.map(esc).join(' + ')}</p>${pair.eventIds.map(id=>p.events.find(e=>e.id===id)).filter(Boolean).map(e=>`<a class="source" href="${esc(e.source_url)}" target="_blank" rel="noopener">${esc(e.date)} · ${esc(e.accession)} ↗</a>`).join('<br>')}</article>`).join('')||'<p>No qualifying same-person combination. No hot label is inferred from a board position, proposed sale or score alone.</p>';
  if(r.blocks.length)$('priorityDetails').innerHTML+='<p class="note">Highest-priority gate: '+r.blocks.map(esc).join('; ')+'.</p>';
  $('priorityDetails').innerHTML+='<p class="note">'+esc(r.limit)+'</p>';
}

$('checkData').onclick=()=>location.reload();
setInterval(()=>{
  if(!catalog)return;
  let changed=false;
  for(const p of people){const next=ProjectPriority.evaluate(p,catalog);if(next.hot!==p.priority.hot)changed=true;p.priority=next;}
  renderHealth();if(changed)render();else if(selected)renderPriority(selected);
},60000);
