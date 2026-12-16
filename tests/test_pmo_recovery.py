import sys
import unittest
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))

class PMORecoveryTests(unittest.TestCase):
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


    def test_historical_records_survive_refresh(self):
        import json
        import tempfile
        from unittest.mock import patch
        import collect_verified_events as collector
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            source, target, history = [root / name for name in ("source.json", "target.json", "history.json")]
            source.write_text(json.dumps({"events": []}))
            past = {"source": "https://www.pmo.gov.sg/newsroom/test-past/", "start": "2020-01-01", "end": "2020-01-02", "verification_status": "verified"}
            cancelled = dict(past, source="https://www.pmo.gov.sg/newsroom/test-cancelled/", lifecycle_status="cancelled")
            target.write_text(json.dumps({"events": [past]}))
            history.write_text(json.dumps({"events": [cancelled]}))
            with patch.multiple(collector, SOURCE=source, TARGET=target, HISTORY=history):
                collector.main()
            records = {e["source"]: e for e in json.loads(target.read_text())["events"]}
            self.assertEqual(records[past["source"]]["lifecycle_status"], "completed")
            self.assertEqual(records[cancelled["source"]]["lifecycle_status"], "cancelled")

if __name__ == "__main__":
    unittest.main()
