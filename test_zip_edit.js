'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = readFileSync(path.join(__dirname, 'app.js'), 'utf8');
const start = source.indexOf('function cancelZipSearch()');
const end = source.indexOf('\nload();', start);
assert(start >= 0 && end > start, 'ZIP search integration must exist');

for (const [control, value] of [['zipCode', '10001'], ['zipRadius', '25']]) {
  test('editing ' + control + ' prevents a late response replacing results', async () => {
    const nodes = Object.fromEntries(['zipCode', 'zipRadius', 'zipSearch', 'zipStatus'].map(id => [id, {
      handlers: {},
      addEventListener(type, handler) { this.handlers[type] = handler; },
    }]));
    nodes.zipCode.value = '02108';
    nodes.zipRadius.value = '50';
    const previous = {zip: '29412'};
    let respond, signal, applied = 0;
    const context = {
      $: id => nodes[id], catalog: {}, territoryIndex: {}, territoryOrigin: previous,
      zipRequest: 0, zipController: null, postalReference: {},
      AbortController, setTimeout, clearTimeout,
      fetch: (_url, options) => {
        signal = options.signal;
        // Deliberately model a provider that resolves despite cancellation.
        return new Promise(resolve => { respond = resolve; });
      },
      ProjectTerritory: {postalOrigin: () => null, zipCountry: () => 'US', zipOrigin: () => ({zip: '02108'})},
      showPostalCenter: () => { applied++; },
    };
    vm.runInNewContext(source.slice(start, end), context);
    const pending = nodes.zipSearch.onclick();
    assert.equal(nodes.zipSearch.disabled, true);
    nodes[control].value = value;
    nodes[control].handlers.input();
    respond({ok: true, json: async () => ({})});
    await pending;
    assert.equal(signal.aborted, true);
    assert.equal(nodes.zipSearch.disabled, false);
    assert.equal(context.territoryOrigin, previous);
    assert.equal(applied, 0);
    assert.match(nodes.zipStatus.textContent, /Previous results are unchanged/);
  });
}
