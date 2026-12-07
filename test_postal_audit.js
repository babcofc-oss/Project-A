const {test}=require('node:test');
const assert=require('node:assert/strict');
const {compare}=require('./scripts/audit-postal-reference');
test('keeps leading zeros and distinguishes missing, invalid, and excluded ZIPs',()=>{
 const r=compare('zip\tkind\n00901\tgeographic\n00001\tgeographic\n34002\tnon-geographic\n00003\treview\n00004\tgeographic\n',{places:{'00901':['San Juan','PR',18,-66,'PR'],'00004':['Bad','PA',100,0,'US'],'19063':['Media','PA',39,-75,'US']}});
 assert.deepEqual(r,{mapped:1,missing:['00001'],invalidReference:['00004'],nonGeographic:1,needsReview:['00003'],referenceOnly:['19063']});
});
test('rejects ambiguous or malformed input',()=>{
 for(const input of ['zip\tkind','zip\tkind\n0901\tgeographic','zip\tkind\n00901\tgeographic\n00901\treview'])assert.throws(()=>compare(input,{places:{}}));
});
