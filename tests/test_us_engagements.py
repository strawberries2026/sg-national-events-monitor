import sys
import unittest
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from collect_us_engagements import discover, relevant

class USDiscoveryTests(unittest.TestCase):
    def test_singapore_filter(self):
        self.assertTrue(relevant("Singapore and United States trade discussions"))
        self.assertFalse(relevant("United States trade discussions with Canada"))
    def test_domain_and_duplicate_filter(self):
        html = """
        <a href="/news/press-releases/trade">Singapore trade discussions</a>
        <a href="/news/press-releases/trade">Singapore trade discussions</a>
        <a href="https://commerce.gov.example.org/news/press-releases/fake">Singapore trade announcement</a>
        <a href="http://commerce.gov/news/press-releases/insecure">Singapore trade announcement</a>
        <a href="/news/press-releases/canada">Canada trade announcement</a>
        """
        items = discover(html, "https://www.commerce.gov/news/press-releases", "commerce.gov", "/news/press-releases/")
        self.assertEqual(len(items), 1)
        self.assertEqual(items[0]["verification_status"], "candidate_unverified")
        self.assertNotIn("date", items[0])
    def test_empty_page(self):
        self.assertEqual(discover("", "https://ustr.gov/", "ustr.gov", "/press-releases/"), [])

    def test_article_content_and_budget(self):
        html = "".join(f'<a href="/press-releases/item-{i}">Section 301 trade investigation {i}</a>' for i in range(6))
        calls = []
        def load(url):
            calls.append(url)
            return "Singapore is included." if url.endswith("item-0") else "Canada is included."
        items = discover(html, "https://ustr.gov/", "ustr.gov", "/press-releases/", article_loader=load)
        self.assertEqual(len(calls), 4)
        self.assertEqual(len(items), 1)
        self.assertEqual(items[0]["verification_status"], "candidate_unverified")
        self.assertNotIn("date", items[0])

    def test_unrelated_headline_not_fetched(self):
        html = '<a href="/press-releases/other">Domestic agriculture announcement</a>'
        def load(url):
            self.fail("Unrelated article must not be fetched")
        self.assertEqual(discover(html, "https://ustr.gov/", "ustr.gov", "/press-releases/", article_loader=load), [])

if __name__ == "__main__":
    unittest.main()
