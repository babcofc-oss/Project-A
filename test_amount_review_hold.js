const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const intelligence = require('./intelligence');
const integrations = require('./integrations');
const research = require('./research');
const priority = require('./priority');
const triggers = require('./triggers');

// Exercise the production parser against retained, unmodified Form 4s.
const [held, control] = JSON.parse(execFileSync('python3', ['-c', `
import json
from pathlib import Path
from ingest import parse_xml
def parse(issuer, accession, filed):
    url = f'https://www.sec.gov/Archives/edgar/data/{issuer}/{accession}.txt'
    return parse_xml(Path(accession + '.xml').read_bytes(), accession, url, filed)
print(json.dumps([parse(82473, '0001493152-26-054715', '2026-12-04'),
                  parse(1275168, '0001628280-26-072382', '2026-11-09')]))
`], {encoding:'utf8'}));
const event = held.events.find(e => e.id === '0001493152-26-054715:0');
assert.equal(held.id, 'person-1055365-issuer-82473');
assert.equal(event.shares, 25000);
assert.equal(event.price, 25015);
assert.equal(event.sha256, '6ffef89c872a6121104acf5ec0ad4c116fc26cd03af32c91cada70795a7696a4');
assert.equal(event.code, 'S');
assert.equal(event.planned, true);
assert.equal(event.value, null);
assert.equal(event.value_class, 'UNKNOWN');
assert.equal(triggers.actionable(event), false);
const now = new Date('2026-12-25T13:38:00Z');
const catalog = {validated_at:now.toISOString(), feed_health:{status:'OK',last_success_at:now.toISOString()}, records:[held,control]};
assert.equal(priority.evaluate(held,catalog,now).hot, false);
const scored = intelligence.score(held,now);
assert.equal(scored.total,0);
const brief = intelligence.brief(held,scored);
assert.match(brief.amount,/UNKNOWN pending corroboration/);
assert.match(brief.happened,/AMOUNT REVIEW HOLD/);
const facts = research.build(held,scored,catalog,now).facts;
assert.match(facts.find(f=>f.eventId===event.id).amount,/UNKNOWN pending corroboration/);
const packet = integrations.packet([held.id,control.id],catalog,now);
const exported = packet.records[0].source_events.find(e=>e.event_id===event.id);
assert.equal(exported.status,'AMOUNT REVIEW HOLD');
assert.equal(exported.reported_gross_value,null);
assert.equal(exported.value_class,'UNKNOWN');
assert.ok(exported.source_url && exported.sha256);
assert.equal(packet.records[1].source_events.find(e=>e.transaction_code==='S').reported_gross_value,13.79);
for(const output of [JSON.stringify(packet),integrations.csv(packet),JSON.stringify(brief)]) {
  assert.doesNotMatch(output,/625,?375,?000/);
  assert.match(output,/UNKNOWN/);
}
console.log('Exact Form 4 hold survives parsing and excludes disputed gross from score, brief and handoff; normal sale retained.');
