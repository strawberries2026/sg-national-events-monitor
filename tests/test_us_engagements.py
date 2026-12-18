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

    def test_verified_history_survives_refresh(self):
        import json
        import tempfile
        from unittest.mock import patch
        import collect_verified_events as collector
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            source, target, history = [root / name for name in ("source.json", "target.json", "history.json")]
            source.write_text(json.dumps({"events": []}))
            past = {"source": "https://www.pmo.gov.sg/example", "start": "2020-01-01", "end": "2020-01-02", "verification_status": "verified", "lifecycle_status": "upcoming"}
            archived = {**past, "source": "https://www.pmo.gov.sg/archived"}
            target.write_text(json.dumps({"events": [past]}))
            history.write_text(json.dumps({"events": [archived]}))
            with patch.multiple(collector, SOURCE=source, TARGET=target, HISTORY=history):
                collector.main()
            events = json.loads(target.read_text())["events"]
            self.assertEqual(len(events), 2)
            self.assertTrue(all(e["lifecycle_status"] == "completed" for e in events))
            self.assertTrue(all(e["verification_status"] == "verified" for e in events))

    def test_actual_pmo_visit_ranges(self):
        from collect_verified_events import explicit_visit_dates
        cases = [["PM Lawrence Wong to Visit the United States of America (Dec 2026) People Prime Minister's Office Topics Foreign affairs Prime Minister and Minister for Finance Lawrence Wong will visit Miami, the US, to attend the G20 Summit from 13 to 16 December 2026. Press Release",["2026-12-13","2026-12-16"]],["PM Lawrence Wong to Visit Ipoh, Malaysia (Dec 2026) People Prime Minister's Office Topics Foreign affairs Prime Minister and Minister for Finance Lawrence Wong will visit Ipoh, Malaysia, to attend the Malaysia-Singapore Leaders' Retreat from 4 to 5 December 2026. Press Release",["2026-12-04","2026-12-05"]],["PM Lawrence Wong to Visit Ho Chi Minh City, Vietnam (Dec 2026) People Prime Minister's Office Topics Foreign affairs Prime Minister and Minister for Finance Lawrence Wong will make an Official Visit to Ho Chi Minh City, Vietnam on 3 December 2026. Press Release",["2026-12-03","2026-12-03"]]]
        for title, expected in cases:
            with self.subTest(title=title):
                self.assertEqual([d.isoformat() for d in explicit_visit_dates(title)], expected)

    def test_publication_date_alone_is_not_visit_date(self):
        from collect_verified_events import explicit_visit_dates
        self.assertEqual(explicit_visit_dates("Published 13 December 2026. PM to visit Miami."), [])

    def test_actual_pmo_destinations(self):
        from collect_verified_events import explicit_visit_destination
        for title, expected in [["PM Lawrence Wong to Visit the United States of America (Dec 2026) People Prime Minister's Office Topics Foreign affairs Prime Minister and Minister for Finance Lawrence Wong will visit Miami, the US, to attend the G20 Summit from 13 to 16 December 2026. Press Release","Miami, the US"],["PM Lawrence Wong to Visit Ipoh, Malaysia (Dec 2026) People Prime Minister's Office Topics Foreign affairs Prime Minister and Minister for Finance Lawrence Wong will visit Ipoh, Malaysia, to attend the Malaysia-Singapore Leaders' Retreat from 4 to 5 December 2026. Press Release","Ipoh, Malaysia"],["PM Lawrence Wong to Visit Ho Chi Minh City, Vietnam (Dec 2026) People Prime Minister's Office Topics Foreign affairs Prime Minister and Minister for Finance Lawrence Wong will make an Official Visit to Ho Chi Minh City, Vietnam on 3 December 2026. Press Release","Ho Chi Minh City, Vietnam"]]:
            with self.subTest(title=title):
                self.assertEqual(explicit_visit_destination(title), expected)
        self.assertEqual(explicit_visit_destination("PM will visit overseas."), "Not confirmed")

    def test_verified_lifecycle_boundaries(self):
        from datetime import date
        from collect_verified_events import verified_lifecycle
        event = {"start": "2026-12-13", "end": "2026-12-16", "verification_status": "verified"}
        for day, expected in [(12, "upcoming"), (13, "ongoing"), (16, "ongoing"), (17, "completed")]:
            self.assertEqual(verified_lifecycle(event, date(2026, 12, day))["lifecycle_status"], expected)
        for status in ("cancelled", "postponed", "superseded"):
            self.assertEqual(verified_lifecycle(dict(event, lifecycle_status=status), date(2026, 12, 17))["lifecycle_status"], status)

    def test_transient_retry(self):
        from unittest.mock import patch, MagicMock
        from urllib.error import HTTPError
        from collect_us_engagements import fetch_page
        response = MagicMock()
        response.__enter__.return_value.read.return_value = b"ok"
        with patch("collect_us_engagements.urlopen", side_effect=[HTTPError("https://ustr.gov", 503, "temporary", {}, None), response]) as fetch, patch("collect_us_engagements.time.sleep") as delay:
            self.assertEqual(fetch_page("https://ustr.gov"), "ok")
            self.assertEqual(fetch.call_count, 2)
            delay.assert_called_once_with(2)

    def test_access_restriction_not_retried(self):
        from unittest.mock import patch
        from urllib.error import HTTPError
        from collect_us_engagements import fetch_page
        for code in (401, 403, 429):
            with patch("collect_us_engagements.urlopen", side_effect=HTTPError("https://ustr.gov", code, "restricted", {}, None)) as fetch, patch("collect_us_engagements.time.sleep") as delay:
                with self.assertRaises(HTTPError):
                    fetch_page("https://ustr.gov")
                fetch.assert_called_once()
                delay.assert_not_called()

    def test_retry_exhaustion(self):
        from unittest.mock import patch
        from urllib.error import URLError
        from collect_us_engagements import fetch_page
        with patch("collect_us_engagements.urlopen", side_effect=URLError("temporary")) as fetch, patch("collect_us_engagements.time.sleep"):
            with self.assertRaises(URLError):
                fetch_page("https://ustr.gov")
            self.assertEqual(fetch.call_count, 2)

    def test_listing_validation(self):
        from collect_us_engagements import has_listing_links
        args = ("https://ustr.gov/press-releases/", "ustr.gov", "/press-releases/")
        for html in ("", "<html>Access denied</html>", '<a href="https://example.org/press-releases/item">Singapore trade announcement</a>', '<a href="/press-releases/">Official press releases</a>'):
            self.assertFalse(has_listing_links(html, *args))
        self.assertTrue(has_listing_links('<a href="/press-releases/item">Canada trade announcement</a>', *args))

    def test_invalid_listing_preserves_previous_records(self):
        import json
        import tempfile
        from unittest.mock import patch
        import collect_us_engagements as collector
        with tempfile.TemporaryDirectory() as directory:
            target = Path(directory) / "review.json"
            old = {"events": [{"agency": "USTR", "title": "Singapore trade announcement", "verification_status": "candidate_unverified"}], "source_health": {"USTR": {"last_success_at": "2026-12-15T00:00:00+00:00"}}}
            target.write_text(json.dumps(old))
            with patch.object(collector, "Path", return_value=target), patch.object(collector, "SOURCES", [("USTR", "https://ustr.gov/press-releases/", "ustr.gov", "/press-releases/")]), patch.object(collector, "fetch_page", return_value="<html>Access denied</html>"):
                collector.main()
            result = json.loads(target.read_text())
            self.assertTrue(result["events"][0]["carried_forward"])
            self.assertEqual(result["source_health"]["USTR"]["status"], "listing_unvalidated")
            self.assertEqual(result["source_health"]["USTR"]["last_success_at"], old["source_health"]["USTR"]["last_success_at"])

    def test_canadian_rss_summary_discovery(self):
        from collect_us_engagements import rss_as_listing
        xml = '<rss><channel><item><title>Prime Minister announces bilateral meeting</title><link>https://www.pm.gc.ca/en/news/news-releases/2026/12/09/meeting</link><description>Meeting with Singapore leadership</description></item></channel></rss>'
        items = discover(rss_as_listing(xml), "https://pm.gc.ca/en/news.rss", "pm.gc.ca", "/en/news/")
        self.assertEqual(len(items), 1)
        self.assertEqual(items[0]["verification_status"], "candidate_unverified")

    def test_invalid_rss_rejected(self):
        from collect_us_engagements import rss_as_listing
        from xml.etree.ElementTree import ParseError
        for xml in ("<html>Access denied</html>", "<rss/>", "<rss>"):
            with self.assertRaises((ValueError, ParseError)):
                rss_as_listing(xml)

    def test_consolidation_prefers_fresh_and_preserves_sources(self):
        from collect_us_engagements import consolidate_events
        old = {"source_url": "https://www.pm.gc.ca/en/news/readouts/example/", "agency": "Canadian PMO Readouts", "title": "Old title", "carried_forward": True}
        fresh = {"source_url": "https://pm.gc.ca/en/news/readouts/example", "agency": "Canadian PMO RSS", "title": "Official title", "verification_status": "candidate_unverified"}
        for records in ([old, fresh], [fresh, old]):
            result = consolidate_events(records)
            self.assertEqual(len(result), 1)
            self.assertEqual(result[0]["title"], "Official title")
            self.assertFalse(result[0].get("carried_forward", False))
            self.assertEqual(result[0]["discovery_sources"], ["Canadian PMO RSS", "Canadian PMO Readouts"])

    def test_consolidation_keeps_distinct_articles(self):
        from collect_us_engagements import consolidate_events
        records = [{"source_url": "https://pm.gc.ca/en/news/" + path, "agency": "Canadian PMO RSS"} for path in ("readouts/example", "news-releases/example")]
        self.assertEqual(len(consolidate_events(records)), 2)

    def test_review_category(self):
        from collect_us_engagements import review_category
        for title, expected in [
            ("Singapore visit postponed", "schedule_change_review"),
            ("Singapore visit cancelled", "schedule_change_review"),
            ("Readout of Singapore meeting", "engagement_evidence_review"),
            ("Prime Minister to visit Singapore", "announced_schedule_review"),
            ("Singapore trade negotiations", "trade_development_review"),
            ("Singapore delegation", "general_engagement_review"),
        ]:
            with self.subTest(title=title):
                self.assertEqual(review_category(title), expected)

    def test_cross_source_review_distinct_hosts(self):
        from collect_us_engagements import cross_source_review
        title = "Prime Minister meets Singapore leadership for bilateral discussions"
        a = {"title": title, "source_url": "https://pm.gc.ca/en/news/readouts/example", "verification_status": "candidate_unverified"}
        b = {"title": title.upper(), "source_url": "https://washington.mfa.gov.sg/mission-updates/example", "verification_status": "candidate_unverified"}
        result = cross_source_review([a, b])
        self.assertEqual(result[0]["cross_source_review_urls"], [b["source_url"]])
        self.assertEqual(result[1]["verification_status"], "candidate_unverified")

    def test_cross_source_review_excludes_stale_and_same_host(self):
        from collect_us_engagements import cross_source_review
        title = "Prime Minister meets Singapore leadership for bilateral discussions"
        records = [{"title": title, "source_url": url} for url in ["https://pm.gc.ca/en/news/a", "https://www.pm.gc.ca/en/news/b", "https://washington.mfa.gov.sg/mission-updates/a"]]
        records[2]["carried_forward"] = True
        self.assertTrue(all("cross_source_review_urls" not in e for e in cross_source_review(records)))

if __name__ == "__main__":
    unittest.main()
