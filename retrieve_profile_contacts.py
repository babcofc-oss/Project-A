"""Retrieve professional contact candidates from approved employer profiles.

Only explicitly reviewed person-to-profile bindings may be fetched. Output is
review-only and is never imported into the published catalog automatically.
"""
import argparse
import hashlib
import json
from html.parser import HTMLParser
from html import unescape
from pathlib import Path
import re
from urllib.request import Request, HTTPRedirectHandler, build_opener

from profile_contacts import extract
from transitions import text_content

MAX_BYTES = 1_000_000
PROFILES = {
    'person-1617579-issuer-887936': (
        'https://www.fticonsulting.com/experts/paul-linton', 'Paul Linton',
        'Chief Strategy and Transformation Officer', 'fticonsulting.com'),
    'person-1145246-issuer-1492298': (
        'https://www.rfeip.com/peoples/michael-foster/', 'Michael Foster',
        'Co-Chairman', 'rfeip.com'),
}

def rfe_candidates(raw,name,role,domain):
    # Bound contacts to the page's person section, not the firm-wide footer.
    sections=re.findall(r'<div class="people__left-description-position">(.*?)</div>\s*'
                        r'<div class="people__left-description-contact">(.*?)<ul class="stay-tuned">',
                        raw,re.S)
    if len(sections)!=1:
        raise ValueError('Expected one RFE person/contact section')
    identity,block=sections[0]
    heading=re.findall(r'<h4>\s*([^<]+?)\s*</h4>',identity)
    if heading!=[name] or role not in text_content(identity.encode()) or 'Director of Sabra Health Care REIT' not in text_content(raw.encode()):
        raise ValueError('RFE person, role or issuer relationship changed')
    result={}
    email=re.findall(r'href="/cdn-cgi/l/email-protection#([0-9a-f]+)"',block,re.I)
    labels=re.findall(r'data-cfemail="([0-9a-f]+)"',block,re.I)
    if email or labels:
        if len(email)!=1 or len(labels)!=1:
            raise ValueError('Ambiguous RFE email')
        def decode(value):
            data=bytes.fromhex(value)
            return bytes(x^data[0] for x in data[1:]).decode()
        address=decode(email[0]).lower()
        if address!=decode(labels[0]).lower() or not re.fullmatch(r'[a-z0-9._%+-]+@'+re.escape(domain),address):
            raise ValueError('Unverified RFE work email')
        result['EMAIL']=address
    phones=re.findall(r'href="tel:([0-9]+)">\s*([^<]+?)\s*</a>',block)
    if phones:
        if len(phones)!=1:
            raise ValueError('Ambiguous RFE office line')
        digits,label=phones[0]
        match=re.fullmatch(r'(\d{3})-(\d{3})-(\d{4})\s+x\s+(\d{1,8})',unescape(label))
        if not match or ''.join(match.groups())!=digits:
            raise ValueError('RFE office extension mismatch')
        result['PHONE']='+1'+''.join(match.groups()[:3])+';ext='+match[4]
    return result

class ContactPage(HTMLParser):
    def __init__(self):
        super().__init__()
        self.headings, self.blocks = [], []
        self.heading = self.block = None

    def handle_starttag(self, tag, attrs):
        if tag == 'h1':
            self.heading = []
        if tag == 'li' and self.block is None:
            self.block = []
        if tag == 'br' and self.block is not None:
            self.block.append('\n')

    def handle_endtag(self, tag):
        if tag == 'h1' and self.heading is not None:
            self.headings.append(' '.join(' '.join(self.heading).split()))
            self.heading = None
        if tag == 'li' and self.block is not None:
            self.blocks.append(''.join(self.block))
            self.block = None
        if tag == 'h3' and self.block is not None:
            self.block.append('\n')

    def handle_data(self, data):
        if self.heading is not None:
            self.heading.append(data)
        if self.block is not None:
            self.block.append(data)

def retrieve(person_id, body):
    source, name, role, domain = PROFILES[person_id]
    if len(body)>MAX_BYTES:
        raise ValueError('Profile exceeds byte limit')
    raw = body.decode('utf-8')
    if domain=='rfeip.com':
        candidates=rfe_candidates(raw,name,role,domain)
    else:
        page = ContactPage()
        page.feed(raw)
        if page.headings != [name] or role.casefold() not in raw.casefold():
            raise ValueError('Employer profile identity or role changed')
        blocks = [[line.strip() for line in block.splitlines() if line.strip()] for block in page.blocks]
        blocks = [block for block in blocks if block and block[0]=='Contact']
        if len(blocks)!=1:
            raise ValueError('Expected a unique person-specific contact section')
        lines=[' '.join(line.split()) for line in blocks[0]]
        candidates=extract('\n'.join(lines),domain)
    return {'person_id':person_id,'source_url':source,'source_sha256':hashlib.sha256(body).hexdigest(),
            'state':'NEEDS_SOURCE_REVIEW','candidates':candidates}

class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self,*args,**kwargs):
        return None

def fetch(person_id):
    url=PROFILES[person_id][0]
    with build_opener(NoRedirect()).open(Request(url,headers={'Accept':'text/html'}),timeout=15) as response:
        if response.headers.get_content_type()!='text/html':
            raise ValueError('Expected employer HTML')
        return response.read(MAX_BYTES+1)

if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('person_id',choices=sorted(PROFILES))
    parser.add_argument('--snapshot',type=Path,help='Replay a previously saved employer HTML file')
    args=parser.parse_args()
    if args.snapshot:
        with args.snapshot.open('rb') as f:
            body=f.read(MAX_BYTES+1)
    else:
        body=fetch(args.person_id)
    print(json.dumps(retrieve(args.person_id,body),indent=2))
