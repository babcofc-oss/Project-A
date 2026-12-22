"""Extract candidates from a human-reviewed person-specific contact excerpt.

Input format: identity/role lines, then Contact, then contact lines only.
Do not pass chat, search snippets, full pages, or company directory headers.
"""
import re

def vcard_work_email(text, expected_domain, expected_name, expected_org, expected_title):
    """Read one employer-published business card; ignore non-email fields."""
    lines = re.sub(r'\r?\n[ \t]', '', text).splitlines()
    if lines[:1] != ['BEGIN:VCARD'] or lines[-1:] != ['END:VCARD'] or lines.count('BEGIN:VCARD') != 1 or lines.count('END:VCARD') != 1:
        raise ValueError('Expected one reviewed business card')
    properties = {}
    for line in lines[1:-1]:
        key, separator, value = line.partition(':')
        if separator:
            properties.setdefault(key.split(';')[0].upper(), []).append(value)
    if any(properties.get(key) != [value] for key,value in
           [('FN',expected_name),('ORG',expected_org),('TITLE',expected_title)]):
        raise ValueError('Business card identity or role differs from review')
    emails=properties.get('EMAIL',[])
    if len(emails)!=1 or not re.fullmatch(r'[a-z0-9._%+-]+@'+re.escape(expected_domain), emails[0], re.I):
        raise ValueError('Expected one reviewed employer-domain email')
    return emails[0].lower()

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
