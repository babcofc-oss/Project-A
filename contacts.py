"""Reviewed, fingerprinted public business routes. Never guess direct contacts.
Company channels are scoped to issuer / exact reviewed entity, independently of
financial scoring. Failed or expired evidence removes the route on refresh.
"""
import hashlib,json,re,html
from pathlib import Path
from datetime import date
from urllib.parse import urlparse
from transitions import text_content
from profile_contacts import extract as extract_profile_contacts
from profile_contacts import vcard_work_email
from retrieve_profile_contacts import retrieve as retrieve_reviewed_profile
ROOT=Path(__file__).resolve().parent
AUTHORITIES={'0001280058':{'www.blackbaud.com'},'0000918965':{'www.scansource.com'},'0000857855':{'www.ucbi.com'},'0001090009':{'ir.southernfirst.com'},'0000932781':{'www.firstcommunitybankers.com'},'0001653477':{'www.ingevity.com'},'0000910638':{'www.3dsystems.com'},'Charleston Grounds Management':{'charlestongroundsmanagement.com'},'Clear Lakes and Wetland Services':{'blandlandscaping.com'}}
NAMED_AUTHORITIES={
 'person-1243370-issuer-1090009':'https://www.southernfirst.com/contact/find-a-banker/art-seaver',
 'person-1601818-issuer-1280058':'https://www.blackbaud.com/company/executive-leadership/kevin-gregoire',
 'person-1492840-issuer-1280058':'https://www.blackbaud.com/company/executive-leadership/chad-anderson',
 'person-1436880-issuer-1653477':'https://www.ingevity.com/about/leadership/dave-li/',
 'person-2017486-issuer-1653477':'https://www.ingevity.com/about/leadership/ryan-fisher/'
}
FUSION_FOUNDER='reviewed-business-6c90c599e41eddbf0c7847ce'
NAMED_AUTHORITIES[FUSION_FOUNDER]='https://waverly-advisors.com/people/jonathan-blau/'
FUSION_WORK_CARD='https://waverly-advisors.com/wp-content/uploads/2026/12/Jonathan-Blau.vcf'
FTI_LINTON='person-1617579-issuer-887936'
NAMED_AUTHORITIES[FTI_LINTON]='https://www.fticonsulting.com/experts/paul-linton'
RFE_FOSTER='person-1145246-issuer-1492298'
NAMED_AUTHORITIES[RFE_FOSTER]='https://www.rfeip.com/peoples/michael-foster/'
ATLAS_BOOTH='person-1451612-issuer-1815442'
NAMED_AUTHORITIES[ATLAS_BOOTH]='https://www.forbes.com/sites/brucebooth/'
EPAM_SHEKHTER='person-1662857-issuer-1352010'
NAMED_AUTHORITIES[EPAM_SHEKHTER]='https://investors.epam.com/files/doc_downloads/2026/EPAM_Elaina-Shekhter-Bio-March_2026.pdf'
FIVE_STAR_PROFILES={
 'person-1856096-issuer-1275168':('james-beckwith','James Beckwith','Beckwith James Eugene','916.640.1502'),
 'person-2054695-issuer-1275168':('dj-kurtze','DJ Kurtze','Kurtze Don Justin','415.259.5478'),
 'person-1857830-issuer-1275168':('lydia-ramirez','Lydia Ramirez','Ramirez-Medina Lydia Ann','916.660.5759'),
}
NAMED_AUTHORITIES.update({person:f'https://www.fivestarbank.com/{profile[0]}' for person,profile in FIVE_STAR_PROFILES.items()})
AUTHORITIES.update({'0001140859':{'www.cencora.com'},'0000890926':{'www.radian.com'},'0000037785':{'www.fmc.com'},'0001166691':{'www.cmcsa.com'},'0000794170':{'investors.tollbrothers.com'},'0000059558':{'www.sec.gov'}})
def published_email(body,anchor):
 # Decode only an explicitly published email link, never infer a naming pattern.
 raw=body.decode('utf8')
 for href,label in re.findall(r'<a\b[^>]*href=["\']([^"\']+)["\'][^>]*>(.*?)</a>',raw,re.S|re.I):
  if norm(text_content(label.encode()))!=norm(anchor):continue
  href=html.unescape(href)
  if href.startswith('mailto:'):return href[7:].split('?')[0]
  if href.startswith('/cdn-cgi/l/email-protection#'):
   payload=bytes.fromhex(href.split('#',1)[1]);return bytes(b^payload[0] for b in payload[1:]).decode('utf8')
 raise ValueError('Named published email link missing')
def norm(s):return ' '.join(s.split()).casefold()
def validate(g,root=ROOT,today=None):
 today=today or date.today();age=(today-date.fromisoformat(g['reviewed_at'])).days
 if not 0<=age<=90:raise ValueError('Contact evidence expired or future dated')
 if g['scope'] not in ('COMPANY_CHANNEL','ACQUIRER_CHANNEL','NAMED_PROFESSIONAL','PROFESSIONAL_PROFILE'):raise ValueError('Unsupported direct-person assertion')
 url=urlparse(g['source_url']);key=g['issuer_cik'] or g['company']
 named=g['scope'] in ('NAMED_PROFESSIONAL','PROFESSIONAL_PROFILE')
 is_fusion_card=(g['source_url']==FUSION_WORK_CARD and g.get('person_ids')==[FUSION_FOUNDER]
                 and g['scope']=='NAMED_PROFESSIONAL')
 if named:
  if not is_fusion_card and (len(g.get('person_ids',[]))!=1 or NAMED_AUTHORITIES.get(g['person_ids'][0])!=g['source_url']):raise ValueError('Unapproved person / primary profile binding')
 elif url.scheme!='https' or url.username or url.password or url.hostname not in AUTHORITIES.get(key,set()):raise ValueError('Wrong contact authority')
 if url.hostname=='www.sec.gov' and not url.path.startswith(f'/Archives/edgar/data/{int(g["issuer_cik"])}/'):raise ValueError('SEC contact disclosure issuer mismatch')
 path=(root/g['raw_path']).resolve()
 if path.parent!=root.resolve() or not path.name.startswith('contact-source-') or path.suffix!='.txt':raise ValueError('Unsafe evidence path')
 body=path.read_bytes()
 if hashlib.sha256(body).hexdigest()!=g['sha256']:raise ValueError('Contact source fingerprint mismatch')
 content=norm(text_content(body));raw=norm(body.decode())
 if norm(g['company_anchor']) not in content:raise ValueError('Company anchor missing')
 if named and (not g.get('subject_name') or len(g.get('identity_anchors',[]))<3 or not all(norm(a) in content for a in g['identity_anchors'])):raise ValueError('Named identity / role / company anchors missing')
 reviewed_profile=None
 if is_fusion_card:
  if (g['issuer_cik'] is not None or g['company']!='Fusion Family Wealth'
      or g['subject_name']!='Jonathan Blau' or g['organization']!='Waverly Advisors'
      or [r['kind'] for r in g['routes']]!=['EMAIL']):
   raise ValueError('Business card scope or exact identity mismatch')
  card=body.decode().split('BEGIN:VCARD',1)[1]
  reviewed_profile={'EMAIL':vcard_work_email('BEGIN:VCARD'+card,'waverly-advisors.com',
      'Jonathan Blau','Waverly Advisors;Client Service',
      'Partner, Director of Behavioral Investment Counseling, Regional Director, Wealth Advisor')}
 if named and g['person_ids'][0]==FTI_LINTON:
  if g['issuer_cik']!='0000887936' or norm(g['subject_name'])!='linton paul alderman':
   raise ValueError('FTI profile identity mismatch')
  reviewed_profile=extract_profile_contacts(body.decode(), 'fticonsulting.com')
 if named and g['person_ids'][0]==RFE_FOSTER:
  if g['issuer_cik']!='0001492298' or norm(g['subject_name'])!='foster michael j':
   raise ValueError('RFE profile identity mismatch')
  reviewed_profile=retrieve_reviewed_profile(RFE_FOSTER,body)['candidates']
 for r in g['routes']:
  if g['scope']=='PROFESSIONAL_PROFILE' and r['kind']!='WEBSITE':raise ValueError('A biography does not publish a contact')
  if norm(r['anchor']) not in content and norm(r['anchor']) not in raw:raise ValueError('Published route anchor missing')
  if r['kind']=='WEBSITE':
   if r['target']!=g['source_url'] or r['value']!=r['target']:raise ValueError('Unverified website')
  elif r['kind']=='PHONE':
   if named:
    person=g['person_ids'][0]
    if person==FUSION_FOUNDER:
     links=re.findall(r'<a\b[^>]*href=["\']tel:([0-9]+)["\'][^>]*>(.*?)</a>',body.decode('utf8'),re.S|re.I)
     if g['subject_name']!='Jonathan Blau' or g['company']!='Fusion Family Wealth' or not any(
         r['target']=='+1'+number and norm(r['anchor'])==norm(text_content(label.encode())) for number,label in links
     ):raise ValueError('Named phone not bound to primary profile telephone link')
    elif reviewed_profile is not None:
     if reviewed_profile.get('PHONE')!=r['target']:raise ValueError('Phone not in reviewed person contact block')
    elif person in FIVE_STAR_PROFILES:
     _,display,filing_name,phone=FIVE_STAR_PROFILES[person]
     if (g['issuer_cik']!='0001275168' or norm(g['subject_name'])!=norm(filing_name)
         or norm(display) not in content or r['anchor']!=phone):
      raise ValueError('Named phone not bound to Five Star profile')
    elif person!='person-1243370-issuer-1090009' or not norm(r['anchor']).startswith('call art '):raise ValueError('Named phone not bound to published person label')
   base,sep,extension=r['target'].partition(';ext=')
   if sep and (not named or g['person_ids'][0]!=RFE_FOSTER or not re.fullmatch(r'\d{1,8}',extension)):
    raise ValueError('Extension is not bound to a reviewed named profile')
   if not re.fullmatch(r'\+1\d{10}',base) or re.sub(r'\D','',r['value'])!=base[1:]+extension:
    raise ValueError('Invalid business phone')
   if not re.sub(r'\D','',r['anchor']).endswith(base[-10:]+extension):raise ValueError('Phone does not match evidence')
  elif r['kind']=='EMAIL':
   if reviewed_profile is not None:
    supported=reviewed_profile.get('EMAIL')==r['target']
   elif named and g['person_ids'][0]==ATLAS_BOOTH:
    supported=(g['issuer_cik']=='0001815442' and norm(g['subject_name'])=='booth bruce'
               and r['target']=='bruce@atlasventure.com'
               and r['anchor']=='Email me at bruce@atlasventure.com.'
               and 'https://atlasventure.com/team/bruce-booth-dphil/' in body.decode().splitlines()
               and r['anchor'] in body.decode().splitlines())
   elif named and g['person_ids'][0]=='person-2054695-issuer-1275168':
    expected='dkurtze@fivestarbank.com'
    supported=(g['issuer_cik']=='0001275168' and norm(g['subject_name'])=='kurtze don justin'
               and r['target']==r['anchor']==expected and expected in body.decode().splitlines())
   elif named and g['person_ids'][0]==EPAM_SHEKHTER:
    lines=body.decode().splitlines()
    expected='Elaina_Shekhter@epam.com'
    supported=(g['issuer_cik']=='0001352010' and g['company']=='EPAM Systems, Inc.'
               and norm(g['subject_name'])=='shekhter elaina' and r['target']==r['anchor']==expected
               and len(lines)>=8 and lines[4:8]==['Elaina Shekhter',
                    'Chief Strategy & Transformation Officer, SVP','CONTACT',expected])
   elif named:
    if g['person_ids'][0]!='person-1243370-issuer-1090009' or r['anchor']!='Email Art':raise ValueError('Named email not bound to published person label')
    supported=published_email(body,r['anchor']).casefold()==r['value'].casefold()
   else:
    supported=r['value'].casefold() in content
   if r['target']!=r['value'] or not supported or not re.fullmatch(r'[^\s@]+@[^\s@]+\.[^\s@]+',r['target']):raise ValueError('Unverified email')
  else:raise ValueError('Unsupported contact type')
  if not r['purpose']:raise ValueError('Missing contact purpose')
 return [{**r,'scope':g['scope'],'organization':g['organization'],'classification':'VERIFIED PUBLIC FACT','person_id':g['person_ids'][0] if named else None,'subject_name':g.get('subject_name'),'confidence':'HIGH — publication / identity verified; reachability UNKNOWN','reviewed_at':g['reviewed_at'],'source_url':g['source_url'],'raw_path':g['raw_path'],'sha256':g['sha256']} for r in g['routes']]
def merge(records,root=ROOT,today=None):
 errors=[];routes=0
 for p in records:p['contacts']={'direct_email':'UNKNOWN','direct_phone':'UNKNOWN','consent':'UNKNOWN','routes':[]}
 for g in json.loads((root/'reviewed-contacts.json').read_text())['groups']:
  try:
   validated=validate(g,root,today)
   matches=[p for p in records if p['company']==g['company'] and (not g.get('subject_name') or (p['id'] in g['person_ids'] and norm(p['person_name'])==norm(g['subject_name']))) and ((g['issuer_cik'] and p.get('issuer_cik')==g['issuer_cik']) or (not g['issuer_cik'] and p['id'] in g['person_ids'] and p.get('issuer_cik') is None))]
   if not matches:raise ValueError('No exact company / entity match')
   for p in matches:p['contacts']['routes'].extend(validated)
   routes+=len(validated)
  except Exception as e:errors.append({'company':g.get('company'),'error':str(e)})
 return {'version':'professional-contacts-v2','people_with_company_routes':sum(bool(p['contacts']['routes']) for p in records),'distinct_published_routes':routes,'people_with_named_contacts':sum(any(r['scope']=='NAMED_PROFESSIONAL' and r['kind'] in ('EMAIL','PHONE') for r in p['contacts']['routes']) for p in records),'people_with_named_profiles':sum(any(r['scope'] in ('NAMED_PROFESSIONAL','PROFESSIONAL_PROFILE') and r['kind']=='WEBSITE' for r in p['contacts']['routes']) for p in records),'direct_contacts':0,'refresh_window_days':90,'errors':errors}
if __name__=='__main__':
 c=json.loads((ROOT/'catalog.json').read_text());c['contact_enrichment']=merge(c['records'])
 if c['contact_enrichment']['errors']:raise RuntimeError(c['contact_enrichment']['errors'])
 (ROOT/'catalog.json').write_text(json.dumps(c,indent=2));print(json.dumps(c['contact_enrichment']))
