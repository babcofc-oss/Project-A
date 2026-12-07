import unittest
from geography_scope import partition_us_records

class GeographyScopeTests(unittest.TestCase):
    def test_keeps_us_and_territories_without_relabeling_other_locations(self):
        keep = [{'location': {'state': s}} for s in ('PA', 'DC', 'PR', 'AS', 'GU', 'MP', 'VI')]
        others = [{'location': {'state': s}} for s in ('MH', 'ON', 'AE', None, [])] + [{}]
        self.assertEqual(partition_us_records(keep + others), (keep, 6))
