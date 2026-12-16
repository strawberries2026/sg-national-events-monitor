import unittest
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
if __name__ == "__main__":
    unittest.main()
