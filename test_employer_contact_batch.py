import hashlib
import json
import tempfile
import unittest
from datetime import date
from pathlib import Path

from employer_contact_batch import run, score


class EmployerBatchTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        self.day = date(2026, 12, 26)
        self.source = dict(source_id='s', url='https://example.org/team', host='example.org',
                           domain='example.org', employer='Example', purpose='GENERAL_PROFESSIONAL',
                           format='DIRECTORY_JSONLD', snapshot='team.html', captured_on='2026-12-25',
                           main_lines=['+12025550111'])
        self.manifest = dict(sources=[self.source], bindings=[])
        self.cohort = []
        self.nodes = []

    def add(self, key, email='', *, phones=(), title='Director'):
        url = 'https://example.org/team/' + key
        self.cohort.append(dict(id=key, issuer_cik='100'))
        row = dict(id=key, issuer_cik='100', source_id='s', name='Test ' + key, title=title,
                   employer='Example', profile_url=url, purpose='GENERAL_PROFESSIONAL',
                   reviewed_on='2026-12-26', reviewed_identity=True)
        self.manifest['bindings'].append(row)
        person = {'@type': 'Person', 'name': row['name'], 'jobTitle': title, 'url': url,
                  'worksFor': {'name': 'Example'}, 'email': email, 'telephone': '+12025550199',
                  'contactPoint': [{'contactType': 'Direct office', 'telephone': n} for n in phones]}
        self.nodes.append(person)
        return row, person

    def snapshot(self):
        body = ('<script type="application/ld+json">' + json.dumps({'@graph': self.nodes}) + '</script>').encode()
        (self.root / 'team.html').write_bytes(body)
        self.source['sha256'] = hashlib.sha256(body).hexdigest()

    def test_directory_reuse_and_unknowns(self):
        self.add('one', 'one@example.org', phones=['+1 202 555 0111 x 210'])
        self.add('two', 'two@example.org')
        self.add('three', 'office@example.org', phones=['+12025550111'])
        self.cohort.append(dict(id='missing', issuer_cik='100'))
        self.snapshot()
        summary, rows = run(self.cohort, self.manifest, self.root, self.day)
        self.assertEqual(summary['cohort_size'], 4)
        self.assertEqual(summary['snapshots_indexed'], 1)
        self.assertEqual(summary['candidate_any'], 2)
        self.assertEqual(summary['candidate_both'], 1)
        self.assertEqual(summary['independently_verified_added'], 0)
        self.assertEqual(rows[0]['candidates']['PHONE'], '+12025550111;ext=210')
        self.assertNotIn('PHONE', rows[1]['candidates'])
        self.assertEqual(rows[2]['state'], 'NO_QUALIFYING_CHANNEL')
        self.assertEqual(rows[3]['state'], 'NO_APPROVED_BINDING')
        self.assertNotIn('example.org', json.dumps(summary))

    def test_wrong_role_restricted_stale_wrong_host_and_suppression(self):
        _, person = self.add('one', 'one@example.org')
        person['jobTitle'] = 'Retired'
        row, _ = self.add('two', 'two@example.org')
        row['purpose'] = 'INVESTOR_RELATIONS'
        row, _ = self.add('three', 'three@example.org')
        row['reviewed_on'] = '2026-11-01'
        row, _ = self.add('four', 'four@example.org')
        row['profile_url'] = 'https://example.org.evil.test/profile'
        self.cohort.append(dict(id='five', issuer_cik='100'))
        self.manifest['suppressed_ids'] = ['five']
        self.snapshot()
        summary, rows = run(self.cohort, self.manifest, self.root, self.day)
        self.assertEqual(summary['candidate_any'], 0)
        self.assertEqual([row['state'] for row in rows], [
            'IDENTITY_OR_ROLE_MISMATCH', 'PURPOSE_RESTRICTED_OR_UNKNOWN', 'STALE_OR_FUTURE_EVIDENCE',
            'UNAPPROVED_IDENTITY_OR_SOURCE', 'SUPPRESSED'])

    def test_conflict_and_tampering(self):
        self.add('one', 'same@example.org')
        self.add('two', 'same@example.org')
        _, p = self.add('ambiguous', 'third@example.org')
        self.nodes.append(p)
        self.snapshot()
        _, rows = run(self.cohort, self.manifest, self.root, self.day)
        self.assertEqual([r['state'] for r in rows], ['CONFLICT_SHARED_ROUTE', 'CONFLICT_SHARED_ROUTE', 'AMBIGUOUS_IDENTITY'])
        self.source['sha256'] = '0' * 64
        _, rows = run(self.cohort, self.manifest, self.root, self.day)
        self.assertTrue(all(r['state'] == 'REJECTED_INPUT_OR_SOURCE' for r in rows))

    def test_path_escape_and_out_of_cohort_binding(self):
        self.add('one')
        self.snapshot()
        self.source['snapshot'] = '../team.html'
        _, rows = run(self.cohort, self.manifest, self.root, self.day)
        self.assertEqual(rows[0]['state'], 'REJECTED_INPUT_OR_SOURCE')
        self.manifest['bindings'][0]['id'] = 'other'
        with self.assertRaisesRegex(ValueError, 'outside frozen cohort'):
            run(self.cohort, self.manifest, self.root, self.day)

    def test_linked_vcard_retains_both_artifacts_and_rejects_bad_inputs(self):
        row, _ = self.add('one')
        self.source.update(format='EMPLOYER_LINKED_VCARD', url=row['profile_url'])
        card = b'BEGIN:VCARD\nFN:Test one\nORG:Example;Client Service\nTITLE:Director\nEMAIL:one@example.org\nTEL;TYPE=WORK:+12025550144\nTEL;TYPE=CELL:+12025550155\nEND:VCARD\n'
        profile = b'<h1>Test one</h1><a href="/team/one.vcf">Work card</a>'
        (self.root / 'team.html').write_bytes(profile)
        (self.root / 'one.vcf').write_bytes(card)
        self.source['sha256'] = hashlib.sha256(profile).hexdigest()
        row.update(card_url='https://example.org/team/one.vcf', card_snapshot='one.vcf',
                   card_sha256=hashlib.sha256(card).hexdigest(), card_captured_on='2026-12-26')
        summary, rows = run(self.cohort, self.manifest, self.root, self.day)
        self.assertEqual(summary['candidate_both'], 1)
        self.assertEqual(rows[0]['candidates']['PHONE'], '+12025550144')
        self.assertEqual(rows[0]['source_sha256'], self.source['sha256'])
        self.assertEqual(rows[0]['card_sha256'], row['card_sha256'])
        row['card_url'] = 'https://example.org/team/other.vcf'
        self.assertEqual(run(self.cohort, self.manifest, self.root, self.day)[1][0]['state'], 'REJECTED_INPUT_OR_SOURCE')
        row['card_url'] = 'https://example.org/team/one.vcf'
        row['card_captured_on'] = '2026-11-01'
        self.assertEqual(run(self.cohort, self.manifest, self.root, self.day)[1][0]['state'], 'STALE_OR_FUTURE_EVIDENCE')

    def test_frozen_score_distinguishes_controls_completion_and_unknowns(self):
        for i in range(50):
            key = f'M{i+1:03}'
            self.cohort.append(dict(id=key, issuer_cik='100', missing_fields=['EMAIL', 'PHONE']))
        self.cohort = self.cohort[3:]
        for key, fields in [('M001', []), ('M002', ['PHONE']), ('M003', ['EMAIL', 'PHONE'])]:
            self.add(key, f'{key.lower()}@example.org', phones=[f'+120255501{key[-2:]}'])
            self.cohort[-1]['missing_fields'] = fields
        self.snapshot()
        _, rows = run(self.cohort, self.manifest, self.root, self.day)
        receipts = {p['id']: p for p in rows}

        def confirm(key, kind):
            p = receipts[key]
            return dict(review_key=p['review_keys'][kind], status='CONFIRMED', reviewed_on='2026-12-26',
                        confirmed_identity_role_and_purpose=True, matched_target=p['candidates'][kind],
                        reviewed_source_sha256=p['source_sha256'])

        decisions = [confirm('M001', 'EMAIL'), confirm('M002', 'PHONE'), confirm('M003', 'EMAIL')]
        result = score(self.cohort, rows, decisions, self.day)
        self.assertEqual(result['before'], {'any': 2, 'both': 1})
        self.assertEqual(result['after'], {'any': 3, 'both': 2})
        self.assertEqual((result['incremental_any'], result['incremental_both']), (1, 1))
        self.assertEqual(result['pending_routes'], 3)
        self.assertNotIn('example.org', json.dumps(result))
        decisions[0]['matched_target'] = 'wrong@example.org'
        with self.assertRaisesRegex(ValueError, 'exact value'):
            score(self.cohort, rows, decisions, self.day)
        decisions[0] = confirm('M001', 'EMAIL')
        self.source['captured_on'] = '2026-12-26'
        with self.assertRaisesRegex(ValueError, 'stale review key'):
            score(self.cohort, run(self.cohort, self.manifest, self.root, self.day)[1], decisions, self.day)

    def test_multiple_sources_merge_channels_without_duplicate_credit(self):
        row, person = self.add('one', 'one@example.org')
        self.cohort[0]['missing_fields'] = ['EMAIL', 'PHONE']
        self.snapshot()
        self.manifest['sources'].append(dict(self.source, source_id='second',
            url='https://example.org/team-extended', snapshot='extended.html'))
        self.manifest['bindings'].append(dict(row, source_id='second'))
        source = self.manifest['sources'][-1]
        def second(email):
            node = dict(person, email=email,
                        contactPoint=[dict(contactType='Direct office', telephone='+12025550144')])
            body = ('<script type="application/ld+json">' + json.dumps(node) + '</script>').encode()
            (self.root / 'extended.html').write_bytes(body)
            source['sha256'] = hashlib.sha256(body).hexdigest()
        second('one@example.org')
        summary, rows = run(self.cohort, self.manifest, self.root, self.day)
        receipt = rows[0]
        self.assertEqual((summary['candidate_any'], summary['candidate_both']), (1, 1))
        self.assertEqual(len(receipt['route_sources']['EMAIL']), 2)
        self.assertEqual(len(receipt['route_sources']['PHONE']), 1)
        decisions = [dict(review_key=receipt['review_keys'][kind], status='CONFIRMED',
                          reviewed_on='2026-12-26', confirmed_identity_role_and_purpose=True,
                          matched_target=target, reviewed_source_sha256=source['sha256'])
                     for kind, target in receipt['candidates'].items()]
        result = score(self.cohort, rows, decisions, self.day)
        self.assertEqual((result['incremental_any'], result['incremental_both']), (1, 1))
        second('other@example.org')
        summary, rows = run(self.cohort, self.manifest, self.root, self.day)
        self.assertEqual(summary['people_with_source_disagreement'], 1)
        self.assertEqual(rows[0]['conflicting_channels'], ['EMAIL'])
        self.assertEqual(set(rows[0]['candidates']), {'PHONE'})


if __name__ == '__main__':
    unittest.main()
