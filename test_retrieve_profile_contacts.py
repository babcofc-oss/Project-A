import unittest
from retrieve_profile_contacts import retrieve

ID='person-1617579-issuer-887936'
PROFILE=b'<h1>Paul Linton</h1><h2>Chief Strategy and Transformation Officer</h2>'
CONTACT=b'<li><h3>Contact</h3>T: +1 202 555 0123<br>alex@fticonsulting.com</li>'

class Retrieval(unittest.TestCase):
    def test_rfe_binds_encoded_work_email_and_extension(self):
        def encoded(s,key):
            return bytes([key]+[b^key for b in s.encode()]).hex().encode()
        email='alex@rfeip.com'
        source=(b'<div class="people__left-description-position"><p>Co-Chairman</p><h4>Michael Foster</h4></div>'
                b'<div class="people__left-description-contact"><a href="/cdn-cgi/l/email-protection#'+encoded(email,18)+
                b'"><span data-cfemail="'+encoded(email,35)+b'">[email protected]</span></a>'
                b'<a href="tel:20355501006508">203-555-0100 x 6508</a><ul class="stay-tuned">'
                b'<p>Director of Sabra Health Care REIT</p>')
        person='person-1145246-issuer-1492298'
        self.assertEqual(retrieve(person,source)['candidates'],
                         {'EMAIL':email,'PHONE':'+12035550100;ext=6508'})
        for wrong in (source.replace(b'Sabra',b'Other'),source.replace(b'x 6508',b'x 6509'),
                      source.replace(encoded(email,35),encoded('other@rfeip.com',35))):
            with self.assertRaises(ValueError):
                retrieve(person,wrong)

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
