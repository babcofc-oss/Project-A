import unittest
from retrieve_profile_contacts import retrieve

ID='person-1617579-issuer-887936'
PROFILE=b'<h1>Paul Linton</h1><h2>Chief Strategy and Transformation Officer</h2>'
CONTACT=b'<li><h3>Contact</h3>T: +1 202 555 0123<br>alex@fticonsulting.com</li>'

class Retrieval(unittest.TestCase):
    def test_extracts_only_scoped_work_candidates(self):
        result=retrieve(ID,PROFILE+CONTACT+b'<footer>help@fticonsulting.com</footer>')
        self.assertEqual(result['state'],'NEEDS_SOURCE_REVIEW')
        self.assertEqual(result['candidates'],{'PHONE':'+12025550123','EMAIL':'alex@fticonsulting.com'})

    def test_fails_closed(self):
        for html in (CONTACT, PROFILE+CONTACT+CONTACT,
                     PROFILE+CONTACT.replace(b'fticonsulting.com',b'example.net')):
            with self.assertRaises(ValueError):
                retrieve(ID,html)
        with self.assertRaises(KeyError):
            retrieve('unknown-id',PROFILE+CONTACT)
