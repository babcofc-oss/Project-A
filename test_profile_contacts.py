import unittest
from profile_contacts import linked_card_candidates, employer_markup_email

class EmployerCardIntegrity(unittest.TestCase):
 def test_profile_link_identity_and_contact_scope(self):
  profile='https://firm.example/people/alex'
  card='https://firm.example/cards/alex.vcf'
  html='<h1>Alex Example</h1><a href="/cards/alex.vcf">Business card</a>'
  text=('BEGIN:VCARD\r\nFN:Alex Example\r\nORG:Example LLC\r\nTITLE:Partner\r\n'
        'EMAIL;TYPE=WORK:alex@firm.example\r\nTEL;TYPE=WORK,VOICE:+1 202 555 0100\r\n'
        'TEL;TYPE=WORK,CELL:+1 202 555 0101\r\nTEL;HOME:+1 202 555 0102\r\nEND:VCARD')
  def check(page=html,body=text,url=card):
   return linked_card_candidates(page,profile,body,url,name='Alex Example',organization='Example LLC',
                                 title='Partner',domain='firm.example',company_phones=['202-555-0100'])
  self.assertEqual(check()['candidates'],{'EMAIL':'alex@firm.example'})
  self.assertEqual(check(body=text.replace('alex@firm.example','info@firm.example'))['candidates'],{})
  for patch in ({'page':html.replace('/cards/alex.vcf','/cards/other.vcf')},
                {'page':html.replace('Alex Example','Alex Other')},
                {'body':text.replace('Partner','Retired')},
                {'body':text.replace('alex@firm.example','alex@personal.example')},
                {'body':text.replace('END:VCARD','EMAIL;TYPE=WORK:other@firm.example\r\nEND:VCARD')},
                {'url':'https://other.example/cards/alex.vcf'}):
   with self.subTest(patch=patch),self.assertRaises(ValueError):check(**patch)

class EmployerMarkupIntegrity(unittest.TestCase):
 def test_exact_person_on_multi_person_profile(self):
  import json
  profile='https://firm.example/people/alex'
  person={'@type':'Person','name':'Alex Example','url':profile,'worksFor':{'name':'Employer Inc'},
          'jobTitle':'Partner','email':'mailto:alex@firm.example'}
  organization={'@type':'Organization','name':'Employer Inc','email':'support@firm.example'}
  other={**person,'name':'Alex Different','email':'other@firm.example'}
  def check(*nodes):
   data='<script type="application/ld+json">'+json.dumps({'@graph':nodes})+'</script>'
   return employer_markup_email(data,profile,name='Alex Example',employer='Employer Inc',
                                title='Partner',domain='firm.example')
  self.assertEqual(check(person,organization,other),{'EMAIL':'alex@firm.example'})
  self.assertEqual(check({**person,'email':None},organization),{})
  self.assertEqual(check({**person,'email':'sales@firm.example'}),{})
  for nodes in [(other,organization),(person,person),({**person,'url':profile+'-other'},),
                ({**person,'jobTitle':'Retired'},),({**person,'email':'alex@gmail.com'},)]:
   with self.assertRaises(ValueError):check(*nodes)
from datetime import date
import json
import contacts
from profile_contacts import extract

class ReviewedProfile(unittest.TestCase):
    def test_epam_bio_binds_email_but_not_headquarters_phone(self):
        groups = json.loads((contacts.ROOT/'reviewed-contacts.json').read_text())['groups']
        group = next(g for g in groups if contacts.EPAM_SHEKHTER in g['person_ids'])
        reviewed = date(2026,12,22)
        route, = contacts.validate(group,today=reviewed)
        self.assertEqual((route['person_id'],route['kind']), (contacts.EPAM_SHEKHTER,'EMAIL'))
        for changed in (
            {**group,'issuer_cik':'0000000123'},
            {**group,'subject_name':'Another Person'},
            {**group,'routes':[{**group['routes'][0],'target':'guessed@epam.com',
                               'value':'guessed@epam.com'}]},
            {**group,'routes':[{**group['routes'][0],'kind':'PHONE','target':'+12677599000',
                               'value':'(267) 759-9000','anchor':'headquarters number'}]},
        ):
            with self.assertRaises(ValueError):
                contacts.validate(changed,today=reviewed)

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
        route,phone = contacts.validate(group,today=date(2026,12,10))
        self.assertEqual((route['kind'],route['person_id']),('EMAIL',contacts.RFE_FOSTER))
        self.assertEqual(phone['target'],'+12039662800;ext=6508')
        for changed in ({**group,'issuer_cik':'0000001111'},
                        {**group,'routes':[{**group['routes'][1],'target':'+12039662800'}]},
                        {**group,'routes':[{**group['routes'][1],'target':'+12039662800;ext=6509'}]},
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
