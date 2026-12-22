'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {execFileSync} = require('node:child_process');
const api = require('../contacts');

function compare(afterPath='catalog.json') {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'mocean-provenance-'));
  const previousPath=path.join(dir,'previous.json');
  try {
    const fd=fs.openSync(previousPath,'wx',0o600);
    try {
      execFileSync('git',['show','HEAD:catalog.json'],{stdio:['ignore',fd,'inherit']});
    } finally { fs.closeSync(fd); }
    const before=JSON.parse(fs.readFileSync(previousPath,'utf8'));
    const after=JSON.parse(fs.readFileSync(afterPath,'utf8'));
    const asOf=new Date('2026-10-05T12:00:00Z'); // Preserve the legacy gate.
    const previous=new Set(before.records.filter(p=>api.matches(p,'company',asOf)).map(p=>p.id));
    const current=after.records.filter(p=>api.matches(p,'company',asOf));
    return {audit:{previous_bytes:fs.statSync(previousPath).size,candidate_bytes:fs.statSync(afterPath).size},
      before:previous.size,after:current.length,added:current.filter(p=>!previous.has(p.id)).map(p=>({
        id:p.id,issuer_cik:p.issuer_cik,routes:api.routes(p,asOf).map(r=>({
          scope:r.scope,kind:r.kind,organization:r.organization,source_url:r.source_url,
          raw_path:r.raw_path,reviewed_at:r.reviewed_at,sha256:r.sha256
        }))
      }))};
  } finally { fs.rmSync(dir,{recursive:true,force:true}); }
}

module.exports={compare};
if(require.main===module) console.log(JSON.stringify(compare(process.argv[2]),null,2));
