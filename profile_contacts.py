"""Extract candidates from a human-reviewed person-specific contact excerpt.

Input format: identity/role lines, then Contact, then contact lines only.
Do not pass chat, search snippets, full pages, or company directory headers.
"""
import re
import json
from html.parser import HTMLParser
from urllib.parse import urljoin, urlsplit

class PersonMarkup(HTMLParser):
    def __init__(self):
        super().__init__()
        self.payloads=[]
        self.current=None

    def handle_starttag(self,tag,attrs):
        if tag=='script' and (dict(attrs).get('type') or '').lower()=='application/ld+json':
            self.current=[]

    def handle_data(self,data):
        if self.current is not None:self.current.append(data)

    def handle_endtag(self,tag):
        if tag=='script' and self.current is not None:
            self.payloads.append(''.join(self.current))
            self.current=None

def employer_markup_email(html, profile_url, *, name, employer, title, domain):
    """Read a named employer-profile JSON-LD Person email for manual review."""
    profile=urlsplit(profile_url)
    if (profile.scheme!='https' or profile.hostname not in {domain,'www.'+domain} or
        profile.username or profile.port or profile.fragment or profile.path in ('','/')):
        raise ValueError('Expected an approved employer profile URL')
    parser=PersonMarkup()
    parser.feed(html)
    nodes=[]
    for raw in parser.payloads:
        data=json.loads(raw)
        for item in data if isinstance(data,list) else [data]:
            if not isinstance(item,dict):continue
            nodes.append(item)
            if isinstance(item.get('@graph'),list):nodes.extend(item['@graph'])
    matches=[node for node in nodes if isinstance(node,dict) and
        (node.get('@type')=='Person' or isinstance(node.get('@type'),list) and 'Person' in node['@type']) and
        node.get('name')==name and node.get('url')==profile_url]
    if len(matches)!=1:raise ValueError('Expected one exact profile-bound Person node')
    person=matches[0]
    if (not isinstance(person.get('worksFor'),dict) or person['worksFor'].get('name')!=employer or
        person.get('jobTitle')!=title):raise ValueError('Person markup employer or role mismatch')
    email=person.get('email')
    if not email:return {}
    if not isinstance(email,str):raise ValueError('Ambiguous Person email')
    email=email.removeprefix('mailto:').lower()
    if not re.fullmatch(r'[a-z0-9._%+-]+@'+re.escape(domain),email):raise ValueError('Email not on employer domain')
    if re.split(r'[+._-]',email.split('@')[0])[0] in {
        'info','contact','hello','support','sales','office','reception','admin','investors','ir','press','media','help'}:
        return {}
    return {'EMAIL':email}

def card_fields(text, expected_name, expected_org, expected_title):
    lines = re.sub(r'\r?\n[ \t]', '', text).splitlines()
    if lines[:1] != ['BEGIN:VCARD'] or lines[-1:] != ['END:VCARD'] or lines.count('BEGIN:VCARD') != 1 or lines.count('END:VCARD') != 1:
        raise ValueError('Expected one reviewed business card')
    properties = {}
    for line in lines[1:-1]:
        key, separator, value = line.partition(':')
        if separator:
            properties.setdefault(key.split(';')[0].upper(), []).append(value)
    organizations = properties.get('ORG', [])
    # In a vCard, ORG can include organizational units after the company.
    # Fail closed on escaped organization fields instead of splitting them.
    org_matches = len(organizations) == 1 and (
        organizations[0] == expected_org
        or ('\\' not in organizations[0] and organizations[0].split(';', 1)[0] == expected_org))
    if not org_matches or any(properties.get(key) != [value] for key,value in
                             [('FN',expected_name),('TITLE',expected_title)]):
        raise ValueError('Business card identity or role differs from review')
    return lines,properties

def vcard_work_email(text, expected_domain, expected_name, expected_org, expected_title):
    """Read one employer-published business card; ignore non-email fields."""
    _,properties=card_fields(text,expected_name,expected_org,expected_title)
    emails=properties.get('EMAIL',[])
    if len(emails)!=1 or not re.fullmatch(r'[a-z0-9._%+-]+@'+re.escape(expected_domain), emails[0], re.I):
        raise ValueError('Expected one reviewed employer-domain email')
    return emails[0].lower()

class CardLinks(HTMLParser):
    def __init__(self):
        super().__init__()
        self.links=set()
        self.headings=[]
        self.heading=None

    def handle_starttag(self,tag,attrs):
        if tag=='a':
            href=dict(attrs).get('href')
            if href: self.links.add(href)
        elif tag=='h1':
            self.heading=[]

    def handle_data(self,data):
        if self.heading is not None: self.heading.append(data)

    def handle_endtag(self,tag):
        if tag=='h1' and self.heading is not None:
            self.headings.append(' '.join(''.join(self.heading).split()))
            self.heading=None

def linked_card_candidates(profile_html, profile_url, card_text, card_url, *,
                           name, organization, title, domain, company_phones=()):
    """Offline review-only extraction. Never downloads or publishes a route."""
    profile,card=urlsplit(profile_url),urlsplit(card_url)
    if (profile.scheme!='https' or card.scheme!='https' or profile.hostname!=card.hostname or
        profile.hostname not in {domain,'www.'+domain} or profile.username or card.username or
        profile.netloc.lower()!=card.netloc.lower() or profile.port or card.port or
        not card.path.lower().endswith('.vcf') or card.fragment):
        raise ValueError('Card must be on the exact approved employer profile host')
    parsed=CardLinks()
    parsed.feed(profile_html)
    if parsed.headings.count(name)!=1 or card_url not in {urljoin(profile_url,link) for link in parsed.links}:
        raise ValueError('No exact named profile links to this card')
    lines,fields=card_fields(card_text,name,organization,title)
    candidates={}
    if fields.get('EMAIL'):
        email=vcard_work_email(card_text,domain,name,organization,title)
        raw_local=email.split('@')[0]
        if re.split(r'[.+_-]',raw_local)[0] not in {
          'info','contact','help','support','office','investors','ir','press','media','sales','admin','reception'}:
            candidates['EMAIL']=email
    work=set()
    deny={re.sub(r'\D','',p)[-10:] for p in company_phones}
    for line in lines:
        key,sep,value=line.partition(':')
        parts=key.upper().replace('TYPE=','').replace(',',';').split(';')
        if sep and parts[0]=='TEL' and 'WORK' in parts and not {'CELL','HOME','FAX','PAGER'}&set(parts):
            phone=re.fullmatch(r'(?:\+1[ -]*)?\(?([2-9]\d{2})\)?[ .-]*([2-9]\d{2})[ .-]*(\d{4})',value.strip())
            if phone and ''.join(phone.groups()) not in deny:
                work.add('+1'+''.join(phone.groups()))
    if len(work)>1: raise ValueError('Ambiguous employer card work phones')
    if work: candidates['PHONE']=work.pop()
    return {'state':'NEEDS_SOURCE_REVIEW','source_url':card_url,'profile_url':profile_url,'candidates':candidates}

def extract(text, expected_domain):
    parts = re.split(r'^Contact\s*$', text, flags=re.M)
    if len(parts) != 2:
        raise ValueError('Expected exactly one reviewed contact block')
    result = {}
    for line in parts[1].strip().splitlines():
        line = line.strip()
        if re.fullmatch(r'T: \+1 \d{3} \d{3} \d{4}', line):
            kind, target = 'PHONE', re.sub(r'[^+\d]', '', line)
        elif re.fullmatch(r'[a-z0-9._%+-]+@'+re.escape(expected_domain), line, re.I):
            kind, target = 'EMAIL', line.lower()
        else:
            raise ValueError('Unrecognized or out-of-domain contact line')
        if kind in result:
            raise ValueError('Ambiguous duplicate contact type')
        result[kind] = target
    return result
