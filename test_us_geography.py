import unittest
from refresh import validate_us_geography

class USGeographyReleaseTest(unittest.TestCase):
    def test_us_geographies(self):
        validate_us_geography({'records': [{'location': {'state': state}} for state in ('AK', 'HI', 'DC', 'AS', 'GU', 'MP', 'PR', 'VI')]})
    def test_foreign_missing_and_military_geographies(self):
        for location in ({'state': 'MH'}, {'state': 'ON'}, {'state': 'AE'}, None, {}):
            with self.subTest(location=location), self.assertRaisesRegex(ValueError, '1 out-of-scope'):
                validate_us_geography({'records': [{'location': location}]})
