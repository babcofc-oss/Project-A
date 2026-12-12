import unittest
from datetime import date
import json
import contacts
from profile_contacts import extract

class ReviewedProfile(unittest.TestCase):
    def test_urbn_board_route_is_research_only(self):
        groups = json.loads((contacts.ROOT/'reviewed-contacts.json').read_text())['groups']
        self.assertFalse(any(contacts.URBN_ANTOIAN in g['person_ids'] for g in groups))
        self.assertTrue((contacts.ROOT/'contact-source-urbn-edward-antoian.txt').is_file())
        group = {'scope':'NAMED_PROFESSIONAL','person_ids':[contacts.URBN_ANTOIAN],
                 'reviewed_at':'2026-12-10','source_url':'https://www.urbn.com/contact-us',
                 'issuer_cik':'0000912615','company':'URBAN OUTFITTERS INC'}
        with self.assertRaisesRegex(ValueError, 'Board-duty route'):
            contacts.validate(group,today=date(2026,12,10))

    def test_booth_direct_email_requires_exact_issuer_and_route(self):
        groups = json.loads((contacts.ROOT/'reviewed-contacts.json').read_text())['groups']
        group = next(g for g in groups if contacts.ATLAS_BOOTH in g['person_ids'])
        route, = contacts.validate(group,today=date(2026,12,10))
        self.assertEqual((route['person_id'],route['kind']),(contacts.ATLAS_BOOTH,'EMAIL'))
        for changed in ({**group,'issuer_cik':'0000000123'},
                        {**group,'routes':[{**group['routes'][0],'target':'info@atlasventure.com','value':'info@atlasventure.com'}]}):
            with self.assertRaises(ValueError):
                contacts.validate(changed,today=date(2026,12,10))

    def test_foster_work_email_exact_issuer_and_source(self):
        groups = json.loads((contacts.ROOT/'reviewed-contacts.json').read_text())['groups']
        group = next(g for g in groups if contacts.RFE_FOSTER in g['person_ids'])
        route, = contacts.validate(group,today=date(2026,12,10))
        self.assertEqual((route['kind'],route['person_id']),('EMAIL',contacts.RFE_FOSTER))
        for changed in ({**group,'issuer_cik':'0000001111'},
                        {**group,'routes':[{**group['routes'][0],'target':'guess@rfeip.com','value':'guess@rfeip.com'}]}):
            with self.assertRaises(ValueError):
                contacts.validate(changed,today=date(2026,12,10))

    def test_exact_record_and_both_field_types(self):
        groups = json.loads((contacts.ROOT/'reviewed-contacts.json').read_text())['groups']
        group = next(g for g in groups if contacts.FTI_LINTON in g['person_ids'])
        routes = contacts.validate(group, today=date(2026,12,10))
        self.assertEqual({r['kind'] for r in routes}, {'PHONE','EMAIL'})
        self.assertTrue(all(r['person_id']==contacts.FTI_LINTON for r in routes))
        with self.assertRaises(ValueError):
            contacts.validate({**group, 'subject_name':'Another Person'}, today=date(2026,12,10))

    def test_rejects_ambiguous_or_mis_scoped_evidence(self):
        for block in ('Contact\nx@wrong.example', 'Contact\nx@fti.com\ny@fti.com',
                      'Contact\nFax: +1 202 555 0100', 'x@fti.com'):
            with self.assertRaises(ValueError):
                extract(block, 'fti.com')
