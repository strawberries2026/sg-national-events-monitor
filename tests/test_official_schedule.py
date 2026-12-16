import unittest
import json
import tempfile
from pathlib import Path
from unittest.mock import patch
from scripts import collect_verified_events as collector
from datetime import date
from scripts.collect_verified_events import official_schedule_evidence, verified_lifecycle

class OfficialScheduleTests(unittest.TestCase):
    def record(self, title=None, **kw):
        return dict({"agency":"PMO","source_url":"https://www.pmo.gov.sg/newsroom/example/","title":title or "PM Lawrence Wong will visit Miami, the US, to attend the G20 Summit from 13 to 16 December 2026."}, **kw)
    def test_explicit_schedule(self):
        result=official_schedule_evidence(self.record())
        self.assertEqual(result["schedule_evidence"],"explicit_official_announcement")
        self.assertFalse(result["attendance_confirmed"])
    def test_publication_only(self):
        self.assertFalse(official_schedule_evidence(self.record("PM Lawrence Wong will visit Miami, the US, to attend the G20 Summit.", published_date="2026-12-13")))
    def test_untrusted_domain(self):
        self.assertFalse(official_schedule_evidence(self.record(source_url="https://www.pmo.gov.sg.example.org/newsroom/example/")))
    def test_cancelled(self):
        self.assertFalse(official_schedule_evidence(self.record("PM Lawrence Wong will visit Miami, the US, to attend the G20 Summit from 13 to 16 December 2026. Visit cancelled.")))
    def test_ambiguous_destination(self):
        self.assertFalse(official_schedule_evidence(self.record("PM Lawrence Wong will visit from 13 to 16 December 2026.")))
    def test_domestic(self):
        self.assertFalse(official_schedule_evidence(self.record("PM Lawrence Wong will visit Singapore from 13 to 16 December 2026.")))
    def test_wrong_agency(self):
        self.assertFalse(official_schedule_evidence(self.record(agency="MFA")))
    def test_reviewed_completion_on_final_day(self):
        event = {"start":"2026-12-13","end":"2026-12-16","lifecycle_status":"completed","verified_source":"https://www.mfa.gov.sg/newsroom/example/","verification_method":"Reviewed post-visit report"}
        self.assertEqual(verified_lifecycle(event,date(2026,12,16)),event)
    def test_ongoing_schedule(self):
        event = {"start":"2026-12-16","end":"2026-12-17","lifecycle_status":"upcoming"}
        self.assertEqual(verified_lifecycle(event,date(2026,12,16))["lifecycle_status"],"ongoing")
    def test_elapsed_schedule_not_completed(self):
        event = {"start":"2026-12-13","end":"2026-12-16","attendance_confirmed":False}
        self.assertEqual(verified_lifecycle(event,date(2026,12,17))["lifecycle_status"],"schedule_elapsed")
    def test_collector_promotes_only_explicit_schedule(self):
        from datetime import datetime, timedelta, timezone
        today = (datetime.now(timezone.utc)+timedelta(hours=8)).date()
        end = today+timedelta(days=1)
        title = "PM Lawrence Wong will visit Miami, the US, from "+today.strftime("%d %B %Y")+" to "+end.strftime("%d %B %Y")
        good = self.record(title)
        bad = self.record("PM Lawrence Wong will visit Ottawa.",source_url="https://www.pmo.gov.sg/newsroom/ambiguous/")
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp)
            source,target,history=(root/n for n in ("source.json","target.json","history.json"))
            source.write_text(json.dumps({"events":[good,bad]}))
            with patch.multiple(collector,SOURCE=source,TARGET=target,HISTORY=history), patch.object(collector,"official_article",return_value=""):
                collector.main()
                events=json.loads(target.read_text())["events"]
                self.assertEqual(len(events),1)
                self.assertEqual(events[0]["verification_status"],"verified")
                self.assertFalse(events[0]["attendance_confirmed"])
                source.write_text(json.dumps({"events":[]}))
                collector.main()
                self.assertEqual(json.loads(target.read_text())["events"][0]["source"],good["source_url"])
if __name__ == "__main__":
    unittest.main()
