"""Replay approved employer snapshots into an internal contact-review queue.

No network calls or prospect publication. Default stdout is aggregate-only.
"""
import argparse
import hashlib
import json
import os
import re
from collections import Counter, defaultdict
from datetime import date
from pathlib import Path
from urllib.parse import urlsplit

from profile_contacts import PersonMarkup, linked_card_candidates
from retrieve_profile_contacts import PROFILES, retrieve

MAX_BYTES = 1_000_000
MAX_ROWS = 500
MAX_AGE = 30
GENERAL = 'GENERAL_PROFESSIONAL'
GENERIC = {'info', 'contact', 'hello', 'support', 'sales', 'office', 'reception',
           'admin', 'investors', 'investor', 'ir', 'press', 'media', 'help', 'team',
           'board', 'privacy', 'careers', 'legal', 'compliance', 'hr'}
EMAIL = re.compile(r'[a-z0-9][a-z0-9._%+-]*@([a-z0-9.-]+)', re.I | re.ASCII)
PHONE = re.compile(r'(?:(?:tel:)?\+1[ .-]*)?\(?([2-9]\d{2})\)?[ .-]*([2-9]\d{2})[ .-]*(\d{4})(?:[ ]*(?:;ext=|ext\.?[ ]*|x[ ]*)(\d{1,8}))?', re.I | re.ASCII)
KINDS = {'EMAIL', 'PHONE'}


def unique(rows, key):
    if not isinstance(rows, list) or len(rows) > MAX_ROWS:
        raise ValueError('Invalid batch size')
    indexed = {}
    for row in rows:
        value = row[key]
        if not isinstance(value, str) or not value or value in indexed:
            raise ValueError(f'Invalid or duplicate {key}')
        indexed[value] = row
    return indexed


def approved_url(value, host):
    url = urlsplit(value)
    return (url.scheme == 'https' and url.netloc == host and bool(url.path)
            and not url.query and not url.fragment and '\\' not in value
            and not any(c.isspace() for c in value))


def read_snapshot(root, relative):
    path = (root / relative).resolve()
    if not path.is_relative_to(root) or not path.is_file():
        raise ValueError('Snapshot must be a local file within the approved input directory')
    with path.open('rb') as handle:
        data = handle.read(MAX_BYTES + 1)
    if len(data) > MAX_BYTES:
        raise ValueError('Snapshot exceeds byte limit')
    return data


def nodes(data):
    parser = PersonMarkup()
    parser.feed(data.decode('utf-8-sig'))
    for payload in parser.payloads:
        obj = json.loads(payload)
        for item in obj if isinstance(obj, list) else [obj]:
            if not isinstance(item, dict):
                continue
            yield item
            if isinstance(item.get('@graph'), list):
                yield from (n for n in item['@graph'] if isinstance(n, dict))


def directory_candidates(index, row):
    hits = index.get(row['profile_url'], [])
    if len(hits) != 1:
        return {}, 'AMBIGUOUS_IDENTITY' if hits else 'NO_EXACT_PERSON'
    person = hits[0]
    employer = person.get('worksFor')
    if (person.get('name') != row['name'] or person.get('jobTitle') != row['title']
            or not isinstance(employer, dict) or employer.get('name') != row['employer']):
        return {}, 'IDENTITY_OR_ROLE_MISMATCH'
    candidates = {}
    if isinstance(person.get('email'), str):
        candidates['EMAIL'] = person['email'].removeprefix('mailto:')
    # A top-level telephone is untyped. Require a named Person contact point
    # expressly labelled direct work line/extension; never infer from digits.
    points = person.get('contactPoint', [])
    if isinstance(points, dict):
        points = [points]
    if isinstance(points, list):
        phones = {p['telephone'] for p in points if isinstance(p, dict)
                  and p.get('contactType') in ('Direct office', 'Named office extension')
                  and isinstance(p.get('telephone'), str)}
        if len(phones) > 1:
            return {}, 'CONFLICTING_PHONE'
        if phones:
            candidates['PHONE'] = phones.pop()
    return candidates, 'NO_QUALIFYING_CHANNEL'


def filter_candidates(candidates, source):
    result = {}
    for kind, target in candidates.items():
        if kind == 'EMAIL':
            match = EMAIL.fullmatch(target)
            if (match and match[1].lower() == source['domain']
                    and not set(re.split(r'[.+_-]', target.lower().split('@')[0])) & GENERIC):
                result[kind] = target.lower()
        elif kind == 'PHONE':
            match = PHONE.fullmatch(target.strip())
            if match:
                number = '+1' + ''.join(match.groups()[:3])
                extension = match[4]
                # An exact attributed extension can qualify; the bare line cannot.
                if extension or number not in source['main_lines']:
                    result[kind] = number + (';ext=' + extension if extension else '')
    return result


def combine_source_receipts(receipts):
    """Keep per-channel evidence; do not choose a winner between disputed routes."""
    if len(receipts) == 1:
        return receipts[0]
    if all(row['state'] == 'SUPPRESSED' for row in receipts):
        return {'id': receipts[0]['id'], 'state': 'SUPPRESSED'}
    output = {'id': receipts[0]['id'], 'state': 'NO_QUALIFYING_CHANNEL',
              'source_statuses': dict(Counter(row['state'] for row in receipts))}
    pending = [row for row in receipts if row['state'] == 'PENDING_INDEPENDENT_REVIEW']
    if not pending:
        return output
    if len({(row['employer'], row['title']) for row in pending}) != 1:
        output['state'] = 'CONFLICT_CURRENT_ROLE'
        return output
    candidates, source_by_kind, conflicts = {}, {}, []
    for kind in sorted(KINDS):
        matches = [row for row in pending if kind in row['candidates']]
        targets = {row['candidates'][kind] for row in matches}
        if len(targets) > 1:
            conflicts.append(kind)
        elif targets:
            candidates[kind] = targets.pop()
            source_by_kind[kind] = [{k: v for k, v in row.items() if k not in {'id', 'state', 'candidates'}}
                                    for row in sorted(matches, key=lambda row: row['source_url'])]
    return {**output, 'candidates': candidates, 'route_sources': source_by_kind,
            'conflicting_channels': conflicts,
            'state': 'PENDING_INDEPENDENT_REVIEW' if candidates else 'CONFLICT_SAME_CHANNEL'}


def run(cohort, manifest, root, as_of):
    root = root.resolve()
    people = unique(cohort, 'id')
    if not people:
        raise ValueError('Frozen cohort cannot be empty')
    sources = unique(manifest['sources'], 'source_id')
    bindings = defaultdict(list)
    seen_bindings = set()
    if not isinstance(manifest['bindings'], list) or len(manifest['bindings']) > MAX_ROWS:
        raise ValueError('Invalid binding count')
    for row in manifest['bindings']:
        person_id, source_id = row['id'], row['source_id']
        if person_id not in people:
            raise ValueError('Binding outside frozen cohort')
        if (person_id, source_id) in seen_bindings:
            raise ValueError('Duplicate person–source binding')
        seen_bindings.add((person_id, source_id))
        bindings[person_id].append(row)
    if len({s['url'] for s in sources.values()}) != len(sources):
        raise ValueError('Duplicate source URL')
    prepared = {}
    source_receipts = defaultdict(list)
    work = ((person_id, person, row) for person_id, person in people.items()
            for row in bindings.get(person_id, [None]))
    for person_id, person, row in work:
        receipt = {'id': person_id, 'state': 'NO_APPROVED_BINDING'}
        source_receipts[person_id].append(receipt)
        if person_id in manifest.get('suppressed_ids', []):
            receipt['state'] = 'SUPPRESSED'
            continue
        if not row:
            continue
        try:
            source_id = row['source_id']
            source = sources[source_id]
            if source['purpose'] != GENERAL or row['purpose'] != GENERAL:
                receipt['state'] = 'PURPOSE_RESTRICTED_OR_UNKNOWN'
                continue
            age = (as_of - date.fromisoformat(source['captured_on'])).days
            binding_age = (as_of - date.fromisoformat(row['reviewed_on'])).days
            if not 0 <= age <= MAX_AGE or not 0 <= binding_age <= MAX_AGE:
                receipt['state'] = 'STALE_OR_FUTURE_EVIDENCE'
                continue
            host = source['host']
            if (not approved_url(source['url'], host) or not approved_url(row['profile_url'], host)
                    or host not in {source['domain'], 'www.' + source['domain']}
                    or row['issuer_cik'] != person['issuer_cik']
                    or row['employer'] != source['employer']
                    or row['reviewed_identity'] is not True):
                receipt['state'] = 'UNAPPROVED_IDENTITY_OR_SOURCE'
                continue
            if source_id not in prepared:
                data = read_snapshot(root, source['snapshot'])
                digest = hashlib.sha256(data).hexdigest()
                if digest != source['sha256']:
                    raise ValueError('Snapshot digest changed')
                index = defaultdict(list)
                if source['format'] == 'DIRECTORY_JSONLD':
                    for node in nodes(data):
                        kind = node.get('@type')
                        if (kind == 'Person' or isinstance(kind, list) and 'Person' in kind) and isinstance(node.get('url'), str):
                            index[node['url']].append(node)
                prepared[source_id] = (data, index, digest)
            data, index, digest = prepared[source_id]
            evidence = {}
            if source['format'] == 'DIRECTORY_JSONLD':
                candidates, miss = directory_candidates(index, row)
            elif source['format'] == 'KNOWN_EMPLOYER_PROFILE':
                if PROFILES.get(person_id) != (source['url'], row['name'], row['title'], source['domain']) or row['profile_url'] != source['url']:
                    raise ValueError('Known profile binding changed')
                candidates, miss = retrieve(person_id, data)['candidates'], 'NO_QUALIFYING_CHANNEL'
            elif source['format'] == 'EMPLOYER_LINKED_VCARD':
                card_url = row['card_url']
                if row['profile_url'] != source['url'] or not approved_url(card_url, host):
                    raise ValueError('Card or profile differs from approved source')
                card = read_snapshot(root, row['card_snapshot'])
                card_digest = hashlib.sha256(card).hexdigest()
                if card_digest != row['card_sha256']:
                    raise ValueError('Business card digest changed')
                card_age = (as_of - date.fromisoformat(row['card_captured_on'])).days
                if not 0 <= card_age <= MAX_AGE:
                    receipt['state'] = 'STALE_OR_FUTURE_EVIDENCE'
                    continue
                candidates = linked_card_candidates(
                    data.decode('utf-8-sig'), source['url'], card.decode('utf-8-sig'), card_url,
                    name=row['name'], organization=row['employer'], title=row['title'],
                    domain=source['domain'], company_phones=source['main_lines'])['candidates']
                evidence = {'card_url': card_url, 'card_sha256': card_digest,
                            'card_captured_on': row['card_captured_on']}
                miss = 'NO_QUALIFYING_CHANNEL'
            else:
                raise ValueError('Unsupported source format')
            if (not isinstance(source['main_lines'], list)
                    or any(not isinstance(v, str) or not re.fullmatch(r'\+1\d{10}', v)
                           for v in source['main_lines'])):
                raise ValueError('Main lines must be normalized, or explicitly empty')
            candidates = filter_candidates(candidates, source)
            receipt.update(state='PENDING_INDEPENDENT_REVIEW' if candidates else miss,
                           source_url=source['url'], source_sha256=digest, captured_on=source['captured_on'],
                           employer=row['employer'], title=row['title'], profile_url=row['profile_url'],
                           binding_reviewed_on=row['reviewed_on'], purpose=GENERAL, candidates=candidates, **evidence)
        except (ValueError, TypeError, AttributeError, OSError, KeyError, RecursionError):
            receipt['state'] = 'REJECTED_INPUT_OR_SOURCE'
    rows = [combine_source_receipts(receipts) for receipts in source_receipts.values()]
    owners = defaultdict(set)
    for receipts in source_receipts.values():
        for row in receipts:
            for item in row.get('candidates', {}).items():
                owners[item].add(row['id'])
    for row in rows:
        candidates = row.get('candidates', {})
        shared = [kind for kind, target in candidates.items() if len(owners[kind, target]) > 1]
        if shared:
            row['shared_channels'] = sorted(shared)
            for kind in shared:
                del candidates[kind]
                row.get('route_sources', {}).pop(kind, None)
            if not candidates:
                row['state'] = 'CONFLICT_SHARED_ROUTE'
        if candidates:
            row['review_keys'] = {
                kind: hashlib.sha256(json.dumps({
                    'version': 1, 'receipt': {k: v for k, v in row.items() if k != 'candidates'},
                    'kind': kind, 'target': target,
                }, sort_keys=True, separators=(',', ':')).encode()).hexdigest()
                for kind, target in candidates.items()
            }
    pending = [r['candidates'] for r in rows if r['state'] == 'PENDING_INDEPENDENT_REVIEW']
    return {'cohort_size': len(people), 'snapshots_indexed': len(prepared),
            'people_with_source_disagreement': sum(bool(r.get('conflicting_channels')) or
                                                   r['state'] == 'CONFLICT_CURRENT_ROLE' for r in rows),
            'statuses': dict(Counter(r['state'] for r in rows)),
            'candidate_any': len(pending), 'candidate_both': sum(len(c) == 2 for c in pending),
            'candidate_email': sum('EMAIL' in c for c in pending), 'candidate_phone': sum('PHONE' in c for c in pending),
            'independently_verified_added': 0}, rows


def score(cohort, rows, decisions, as_of):
    """Score reviewer decisions on a fresh replay; never read user-provided receipts."""
    people = unique(cohort, 'id')
    replay = unique(rows, 'id')
    if not people or replay.keys() != people.keys():
        raise ValueError('Replay must match exact frozen cohort')
    reviewed = unique(decisions, 'review_key')
    missing = {}
    for person_id, person in people.items():
        fields = person['missing_fields']
        if (not isinstance(fields, list) or not all(isinstance(k, str) and k in KINDS for k in fields)
                or len(fields) != len(set(fields))):
            raise ValueError('Invalid frozen missing fields')
        missing[person_id] = set(fields)
    filled = {p: KINDS - fields for p, fields in missing.items()}
    before = {key: sum(len(c) >= n for c in filled.values()) for key, n in [('any', 1), ('both', 2)]}
    known = set()
    pending, confirmed, rejected = 0, 0, Counter()
    for row in replay.values():
        if row['state'] != 'PENDING_INDEPENDENT_REVIEW':
            continue
        for kind, key in row['review_keys'].items():
            known.add(key)
            decision = reviewed.get(key)
            if not decision or decision['status'] == 'UNRESOLVED':
                pending += 1
                continue
            if decision['status'] == 'REJECTED' and decision.get('reason') in {
                'WRONG_IDENTITY', 'STALE_ROLE', 'RESTRICTED_PURPOSE',
                'UNVERIFIABLE', 'GENERIC_OR_PERSONAL', 'SUPPRESSED', 'OTHER',
            }:
                rejected[decision['reason']] += 1
                continue
            sources = row.get('route_sources', {}).get(kind, [row])
            matching = [source for source in sources if decision.get('reviewed_source_sha256') in
                        {source['source_sha256'], source.get('card_sha256')} - {None}]
            if (decision['status'] != 'CONFIRMED' or decision.get('confirmed_identity_role_and_purpose') is not True
                    or decision.get('matched_target') != row['candidates'][kind] or not matching):
                raise ValueError('Confirmation must attest to identity, role, purpose, exact value and reviewed evidence')
            latest_capture = max(max(source['captured_on'], source['binding_reviewed_on'],
                                     source.get('card_captured_on', source['captured_on'])) for source in matching)
            if not date.fromisoformat(latest_capture) <= date.fromisoformat(decision['reviewed_on']) <= as_of:
                raise ValueError('Confirmation date is outside the source review window')
            confirmed += 1
            filled[row['id']].add(kind)
    if reviewed.keys() - known:
        raise ValueError('Unknown or stale review key: replay current evidence before scoring')
    after = {key: sum(len(c) >= n for c in filled.values()) for key, n in [('any', 1), ('both', 2)]}
    return {'before': before, 'after': after,
            'incremental_any': after['any'] - before['any'],
            'incremental_both': after['both'] - before['both'],
            'confirmed_routes': confirmed, 'pending_routes': pending, 'rejected_routes': dict(rejected)}


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument('cohort', type=Path)
    cli.add_argument('manifest', type=Path)
    cli.add_argument('--as-of', type=date.fromisoformat, default=date.today())
    cli.add_argument('--review-output', type=Path, help='Optional new private file outside Git; contains work contacts')
    cli.add_argument('--decisions', type=Path, help='Optional private independent reviewer decisions, scored on replay')
    args = cli.parse_args()
    cohort = json.loads(args.cohort.read_text(encoding='utf-8'))['cohort']
    manifest = json.loads(args.manifest.read_text(encoding='utf-8'))
    summary, rows = run(cohort, manifest, args.manifest.parent, args.as_of)
    if args.decisions:
        summary.pop('independently_verified_added')
        summary['review_score'] = score(cohort, rows, json.loads(args.decisions.read_text(encoding='utf-8')), args.as_of)
    if args.review_output:
        path = args.review_output.resolve()
        if any((directory / '.git').exists() for directory in path.parents):
            cli.error('Write private reviews outside any Git worktree')
        with os.fdopen(os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), 'w', encoding='utf-8') as handle:
            json.dump(rows, handle, indent=2)
    print(json.dumps(summary, indent=2))


if __name__ == '__main__':
    main()
