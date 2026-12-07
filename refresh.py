"""Atomic refresh with last-good retention and explicit source coverage.

Run python refresh.py. Discovery is fetched anew; immutable archives are cached.
Manual manifests are revalidated, never assigned a new human review date.
"""
import hashlib, json, sys, os
from datetime import datetime, timezone
from pathlib import Path
import ingest

ROOT = Path(__file__).resolve().parent

def publish(catalog):
    pending = ROOT/'catalog.json.tmp'
    pending.write_text(json.dumps(catalog, indent=2))
    pending.replace(ROOT/'catalog.json')

def validate_archives(catalog):
    for source in catalog.get('configured_held_filings', []):
        path=(ROOT/source['raw_path']).resolve()
        if not path.is_relative_to(ROOT) or hashlib.sha256(path.read_bytes()).hexdigest()!=source['sha256']:
            raise ValueError('Held evidence fingerprint mismatch')
    for person in catalog['records']:
        for source in [*(person.get('contacts', {}).get('routes', [])), *person['events'], *[s for e in person['events'] for s in e.get('evidence_sources', [])]]:
            path=(ROOT/source['raw_path']).resolve()
            if not path.is_relative_to(ROOT) or hashlib.sha256(path.read_bytes()).hexdigest()!=source['sha256']:
                raise ValueError('Retained evidence fingerprint mismatch')

US_RESEARCH_JURISDICTIONS = frozenset(
    'AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN '
    'MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VA WA WV '
    'WI WY AS GU MP PR VI'.split()
)

def validate_us_geography(catalog):
    outside = sum(
        1 for person in catalog['records']
        if (person.get('location') or {}).get('state') not in US_RESEARCH_JURISDICTIONS
    )
    if outside:
        raise ValueError(f'U.S. geography release gate withheld candidate snapshot: {outside} out-of-scope or unknown records')

def run():
    old=json.loads((ROOT/'catalog.json').read_text())
    attempted=datetime.now(timezone.utc).isoformat()
    try:
        ingest.run()
        current=json.loads((ROOT/'catalog.json').read_text())
        if any(e.get('kind')=='FETCH_FAILURE' for e in current.get('form144',{}).get('errors',[])):
            raise RuntimeError('Form 144 fetch incomplete; retaining last good catalog')
        validate_archives(current)
        reviewed={e['accession'] for p in current['records'] for e in p['events'] if e.get('source_class')=='8K'}
        queue=[]
        for cik in ingest.ISSUERS:
            cache=ingest.INPUTS/('submissions-'+cik+'-'+ingest.TODAY.isoformat()+'.json')
            submission=json.loads(cache.read_text()); recent=submission['filings']['recent']
            for i,form in enumerate(recent['form']):
                accession=recent['accessionNumber'][i]
                if form in ('8-K','8-K/A') and recent['filingDate'][i]>='2026-06-01' and '5.02' in recent['items'][i] and accession not in reviewed:
                    queue.append(dict(accession=accession,issuer_cik=cik,company=submission['name'],filed_date=recent['filingDate'][i],items=recent['items'][i],source_url=f'https://www.sec.gov/Archives/edgar/data/{int(cik)}/{accession.replace("-", "")}/{recent["primaryDocument"][i]}',status='DISCOVERED — named subject, event and completion require review; not a prospect'))
        current['leadership_review_queue']=sorted(queue,key=lambda x:x['filed_date'],reverse=True)
        current['feed_health']={
            'last_attempt_at':attempted, 'last_success_at':current['validated_at'],
            'status':'OK', 'freshness_target_hours':48,
            'pipeline_version':'release-gates-v2',
            'workflow_run_url':('https://github.com/'+os.environ['GITHUB_REPOSITORY']+'/actions/runs/'+os.environ['GITHUB_RUN_ID']) if os.getenv('GITHUB_RUN_ID') and os.getenv('GITHUB_REPOSITORY') else None,
            'automatic_scope':'Nationwide SEC daily-index Form 4 discovery; Form 144 and 8-K metadata for configured issuers',
            'issuer_ciks':ingest.ISSUERS,
            'manual_review':'Executive / board events, private acquisitions and contacts require reviewed primary evidence; a successful SEC fetch does not refresh them.',
            'unconnected':['IPO / lockup','Property sales','Inheritance','Lottery awards','Ownership changes'],
            'errors':[],
            'configured_form4_held':len(current.get('configured_held_filings',[])),
            'held_form144':len(current.get('form144',{}).get('errors',[])),
            'amendments_pending':len(current.get('amendment_review',[])),
            'leadership_pending':len(queue)}
        validate_us_geography(current)
        publish(current)
        print('REFRESH SUCCESS', current['validated_at'])
        return True
    except Exception as error:
        previous=old.get('feed_health',{})
        old['feed_health']={**previous, 'status':'FAILED', 'last_attempt_at':attempted,
            'last_success_at':previous.get('last_success_at',old['validated_at']),
            'freshness_target_hours':48, 'errors':[str(error)]}
        publish(old)
        print('REFRESH FAILED; last good evidence retained:',str(error),file=sys.stderr)
        return False

if __name__=='__main__': sys.exit(0 if run() else 1)
