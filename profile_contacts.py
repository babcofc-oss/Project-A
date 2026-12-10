"""Extract candidates from a human-reviewed person-specific contact excerpt.

Input format: identity/role lines, then Contact, then contact lines only.
Do not pass chat, search snippets, full pages, or company directory headers.
"""
import re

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
