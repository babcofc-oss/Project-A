import json, tempfile, unittest
from pathlib import Path
from unittest.mock import patch
import refresh

class RefreshTests(unittest.TestCase):
    def test_failed_attempt_retains_evidence_and_success_date(self):
        with tempfile.TemporaryDirectory() as folder:
            root=Path(folder)
            original={'validated_at':'2026-10-01T12:00:00Z','records':[{'id':'last-good'}]}
            (root/'catalog.json').write_text(json.dumps(original))
            with patch.object(refresh,'ROOT',root),patch.object(refresh.ingest,'run',side_effect=TimeoutError('SEC unavailable')):
                self.assertFalse(refresh.run())
            result=json.loads((root/'catalog.json').read_text())
            self.assertEqual(result['records'],original['records'])
            self.assertEqual(result['feed_health']['status'],'FAILED')
            self.assertEqual(result['feed_health']['last_success_at'],original['validated_at'])
    def test_revalidation_failure_rolls_back_new_catalog(self):
        with tempfile.TemporaryDirectory() as folder:
            root=Path(folder); original={'validated_at':'2026-10-01','records':[]}
            (root/'catalog.json').write_text(json.dumps(original))
            def overwrite(): (root/'catalog.json').write_text(json.dumps({'validated_at':'2026-10-08','records':[{'events':[]}]}))
            with patch.object(refresh,'ROOT',root),patch.object(refresh.ingest,'run',side_effect=overwrite),patch.object(refresh,'validate_archives',side_effect=ValueError('changed source')):
                self.assertFalse(refresh.run())
            result=json.loads((root/'catalog.json').read_text())
            self.assertEqual(result['records'],[])
            self.assertEqual(result['validated_at'],original['validated_at'])

    def test_failed_sec_request_publishes_actionable_endpoint_without_losing_catalog(self):
        with tempfile.TemporaryDirectory() as folder:
            root=Path(folder)
            original={'validated_at':'2026-11-02T15:42:14Z','records':[{'id':'retained-person'}]}
            (root/'catalog.json').write_text(json.dumps(original))
            failure=RuntimeError('SEC request failed after 4 attempts: HTTP 403 Forbidden; url=https://data.sec.gov/submissions/CIK0000037785.json')
            with patch.object(refresh,'ROOT',root),patch.object(refresh.ingest,'run',side_effect=failure):
                self.assertFalse(refresh.run())
            result=json.loads((root/'catalog.json').read_text())
            self.assertEqual(result['records'],original['records'])
            self.assertEqual(result['feed_health']['last_success_at'],original['validated_at'])
            self.assertEqual(result['feed_health']['errors'],[str(failure)])

    def test_out_of_scope_candidate_is_not_published(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            original = {'validated_at': '2026-12-06T00:00:00Z', 'records': [
                {'id': 'last-good', 'location': {'state': 'SC'}, 'events': []}
            ]}
            (root / 'catalog.json').write_text(json.dumps(original))
            candidate = {'validated_at': '2026-12-07T00:00:00Z', 'records': [
                {'id': 'foreign', 'location': {'state': 'MH'}, 'events': []}
            ]}
            def ingest_candidate():
                (root / 'catalog.json').write_text(json.dumps(candidate))
            with patch.object(refresh,'ROOT',root), patch.object(refresh.ingest,'run',side_effect=ingest_candidate), patch.object(refresh.ingest,'ISSUERS',[]), patch.object(refresh,'validate_archives'):
                self.assertFalse(refresh.run())
            current = json.loads((root / 'catalog.json').read_text())
            self.assertEqual(current['records'], original['records'])
            self.assertEqual(current['validated_at'], original['validated_at'])
            self.assertEqual(current['feed_health']['last_success_at'], original['validated_at'])
            self.assertEqual(current['feed_health']['status'], 'FAILED')
            self.assertIn('1 out-of-scope', current['feed_health']['errors'][0])

if __name__=='__main__': unittest.main()
