const assert=require('node:assert/strict'),fs=require('node:fs'),T=require('./territory.js');
const data=JSON.parse(fs.readFileSync('territories.json')),lookup=T.index(data.places);
const find=(state,city)=>T.resolve({state,city},lookup);
const charleston=find('SC','CHARLESTON'),north=find('SC','NORTH CHARLESTON'),cincinnati=find('OH','CINCINNATI'),philadelphia=find('PA','PHILADELPHIA');
assert.equal(new Set(data.places.map(p=>p.state)).size,52);assert.equal(T.distance(charleston,charleston),0);assert(T.distance(charleston,north)>7&&T.distance(charleston,north)<10);assert(T.distance(cincinnati,philadelphia)>400);assert.equal(T.distance(cincinnati,philadelphia),T.distance(philadelphia,cincinnati));assert.equal(find('OH','UNKNOWN QA CITY'),null);assert.equal(T.distance(charleston,null),null);
assert.equal(T.resolve({state:'OH',city:'CINCINNATI',place_geoid:charleston.id},lookup).id,cincinnati.id);
const ambiguous=T.index([{id:'a',state:'QA',name:'Same city',lat:1,lon:2},{id:'b',state:'QA',name:'Same town',lat:2,lon:3}]);assert.equal(T.resolve({state:'QA',city:'SAME'},ambiguous),null);
console.log('National territory checks passed: 52 state/territory codes, known distances, cross-state resolution, unknown and ambiguous city exclusion.');
// Exercise the entire national reference and representative pilot markets.
for(const place of data.places){assert(Number.isFinite(place.lat)&&Number.isFinite(place.lon));assert.equal(T.distance(place,place),0);assert.equal(T.resolve({state:place.state,place_geoid:place.id},lookup).id,place.id);}
for(const [state,city] of [['NY','NEW YORK'],['CA','LOS ANGELES'],['TX','DALLAS'],['WA','SEATTLE'],['FL','MIAMI'],['AK','ANCHORAGE'],['HI','HONOLULU'],['PR','SAN JUAN']])assert.ok(find(state,city),`${city} resolves`);
assert.equal(T.distance({lat:NaN,lon:1},charleston),null);assert.equal(T.distance({lat:91,lon:1},charleston),null);
assert(T.distance({lat:0,lon:179},{lat:0,lon:-179})<140);assert(T.distance({lat:0,lon:0},{lat:0,lon:180})>12000);
const c=JSON.parse(fs.readFileSync('catalog.json')),triggers=require('./triggers.js');
const sc=T.coverage(c.records,charleston,'SC',lookup,triggers.actionable),oh=T.coverage(c.records,cincinnati,'SC',lookup,triggers.actionable),ca=T.coverage([],find('CA','LOS ANGELES'),'50',lookup,triggers.actionable);
assert(sc.people>0);assert(oh.people>0);assert.equal(ca.people,0);assert.equal(ca.planning,0);assert.equal(sc.states.reduce((n,s)=>n+s.people,0),c.records.length);
assert.equal(T.coverage(c.records,charleston,'all',lookup,triggers.actionable).people,c.records.length);
const pa=T.coverage(c.records,philadelphia,'50',lookup,triggers.actionable);
assert(pa.people>0,'Philadelphia radius must retain real covered records');
assert(pa.planning>0,'Philadelphia coverage must include source-backed planning triggers');
console.log(`Philadelphia 50-mile coverage: ${pa.people} people, ${pa.planning} planning-trigger records.`);
const unknown={location:{state:'SC',city:'Unknown'},events:[]};assert.equal(T.inMarket(unknown,charleston,'50',lookup),false);assert.equal(T.inMarket(unknown,charleston,'SC',lookup),true);
for(const [zip,country] of [['10001','US'],['00601','PR'],['00701','PR'],['00901','PR'],['00802','VI'],['96799','AS'],['96910','GU'],['96950','MP']])assert.equal(T.zipCountry(zip),country);
const postal={'post code':'02108','country abbreviation':'US',places:[{'place name':'Boston','state abbreviation':'MA',latitude:'42.35',longitude:'-71.06'}]},origin=T.zipOrigin('02108',postal);
assert.equal(origin.zip,'02108');assert.throws(()=>T.zipOrigin('02108',{...postal,'country abbreviation':'PR'}));assert.throws(()=>T.zipOrigin('02108',{...postal,places:[{...postal.places[0],latitude:''}]}));assert.throws(()=>T.zipOrigin('02108',{...postal,'post code':'2108'}));
for(const [o,mode] of [[origin,'75'],[cincinnati,'SC'],[charleston,'all']]){const restored=T.restorePreference(T.preference(o,mode),lookup);assert.deepEqual(restored.origin,o);assert.equal(restored.mode,mode);}
assert.equal(T.restorePreference({product:'Other',schema:1,origin,mode:'50'},lookup),null);assert.equal(T.restorePreference(T.preference(origin,'3001'),lookup),null);assert.equal(T.restorePreference(T.preference({...origin,lat:91},'50'),lookup),null);
console.log(`Full-reference geographic QA: ${data.places.length} places; 52 codes; mainland, Alaska, Hawaii, Puerto Rico; empty-market honesty, cached preferences, malformed postal response rejection.`);

const postalRef=JSON.parse(fs.readFileSync('postal-reference.json'));
for(const zip of ['19103','29412','10001','94103','60601','02108','98101','96813','00901'])assert.ok(T.postalOrigin(zip,postalRef),zip+' resolves from bundled reference');
assert.equal(T.postalOrigin('00000',postalRef),null);assert.throws(()=>T.postalOrigin('19103',{places:{'19103':['Bad','PA',91,0,'US']}}));
const near=T.nearest(c.records,philadelphia,lookup,triggers.actionable,5);assert(near.length>0);assert(near.every((x,i)=>!i||x.distance>=near[i-1].distance));assert(near.every(x=>c.records.find(p=>p.id===x.person_id).events.some(triggers.actionable)));
assert(!T.nearest([{id:'no-trigger',location:{city:'PHILADELPHIA',state:'PA'},events:[]}],philadelphia,lookup,triggers.actionable).length);
console.log(`Bundled postal lookup: ${Object.keys(postalRef.places).length} ZIPs; invalid points and nearest-trigger ordering verified.`);
if(c.national_discovery){
 const nationalMarkets=['10001','94103','90012','60601','75201','33101','02108','98101','80202'];
 for(const zip of nationalMarkets){
  const center=T.postalOrigin(zip,postalRef),local=c.records.filter(p=>T.inMarket(p,center,'50',lookup)&&p.events.some(triggers.actionable));
  assert(local.length>0,zip+' must contain primary-sourced planning triggers within 50 reference miles');
  for(const p of local)assert(p.events.filter(triggers.actionable).every(e=>e.raw_path&&e.sha256&&e.source_url&&e.date));
  console.log(`National market ${zip}: ${local.length} sourced planning-trigger records within 50 reference miles.`);
 }
}

// Every bundled ZIP must either resolve or be explicitly mail-only.
for(const [zip,entry] of Object.entries(postalRef.places)){
  if(entry[1]===''&&entry[4]==='US'&&/^(?:APO|FPO) (?:AA|AE|AP|STA)$/.test(entry[0])){
    assert.throws(()=>T.postalOrigin(zip,postalRef),/Military mail ZIP codes/);
  } else if(entry[1]==='MH')assert.throws(()=>T.postalOrigin(zip,postalRef),/outside MOCEAN/);
  else assert.equal(T.postalOrigin(zip,postalRef)?.zip,zip);
}

for(const state of ['AS','GU','MP','PR','VI','DC','PA'])assert.equal(T.supportedState(state),true);
for(const state of ['MH','FM','PW','ON','AE','UNKNOWN'])assert.equal(T.supportedState(state),false);
assert.throws(()=>T.zipOrigin('02108',{...postal,places:[{...postal.places[0],'state abbreviation':'ON'}]}),/invalid coordinates or state/);
