import unittest
from verify_publication import digest, verify

class PublicationTests(unittest.TestCase):
    def test_exact_match(self):
        self.assertTrue(verify(digest(b"current"), lambda: b"current", sleep=lambda _: self.fail("unexpected sleep")))

    def test_stale_then_current(self):
        values = iter([b"stale", b"current"])
        waits = []
        self.assertTrue(verify(digest(b"current"), lambda: next(values), attempts=2, sleep=waits.append))
        self.assertEqual(waits, [15])

    def test_persistent_mismatch(self):
        waits = []
        self.assertFalse(verify(digest(b"current"), lambda: b"stale", attempts=2, sleep=waits.append))
        self.assertEqual(waits, [15])

    def test_network_failure(self):
        def fail():
            raise OSError("offline")
        self.assertFalse(verify(digest(b"current"), fail, attempts=1, sleep=lambda _: self.fail("unexpected sleep")))

if __name__ == "__main__":
    unittest.main()
