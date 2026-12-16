"""Conservative future-event extraction from official announcement titles.

Never infer an event date from an article's publication date.
"""
import json
import re
import urllib.request
from html.parser import HTMLParser
from urllib.parse import urlparse
from datetime import datetime, timedelta, timezone
from pathlib import Path

SOURCE = Path("data/events.json")
TARGET = Path("data/verified-events.json")
HISTORY = Path("data/event-history.json")
PATTERN = re.compile(r"(?<!\d)(\d{1,2})\s+(January|February|March|April|May|June|July|August|September|October|November|December)\s+(20\d{2})(?!\d)", re.I)
EVENT_TERMS = {
    "VIP visit": ("official visit", "state visit", "working visit", "visit by", "visiting", "to visit", "will visit", "travels to", "travel to", "to attend", "attends", "attend the", "overseas visit"),
    "International summit": ("summit", "ministerial meeting", "leaders' meeting"),
    "National event": ("national day parade", "national day rally", "state ceremony"),
    "Major public event": ("grand prix", "fintech festival", "international conference"),
}
# Prioritise publicly announced senior-leadership engagements for review.
# These matches are discovery hints, never proof of identity, dates or attendance.
LEADERSHIP_TERMS = (
    "lawrence wong", "tharman shanmugaratnam", "gan kim yong",
    "prime minister", "deputy prime minister", "president of singapore",
    "president tharman", "dpm gan", "pm wong",
)
TRAVEL_TERMS = (
    "visit", "travel", "attend", "summit", "meeting", "overseas",
    "china", "apec", "asean", "bilateral",
)

def leadership_visit_candidate(record):
    title = record.get("title", "").lower()
    return (
        record.get("agency") in ("PMO", "Istana", "MFA")
        and any(term in title for term in LEADERSHIP_TERMS)
        and any(term in title for term in TRAVEL_TERMS)
    )

class ArticleText(HTMLParser):
    def __init__(self):
        super().__init__()
        self.parts = []
        self.skip = 0
    def handle_starttag(self, tag, attrs):
        if tag in ("script", "style", "nav", "footer"):
            self.skip += 1
    def handle_endtag(self, tag):
        if tag in ("script", "style", "nav", "footer") and self.skip:
            self.skip -= 1
    def handle_data(self, data):
        if not self.skip:
            self.parts.append(data)

def official_article(url):
    parsed = urlparse(url)
    hosts = ("mha.gov.sg", "mof.gov.sg", "mfa.gov.sg", "mindef.gov.sg",
             "meti.gov.sg", "pmo.gov.sg", "istana.gov.sg")
    if parsed.scheme != "https" or not any(parsed.hostname == h or parsed.hostname == "www." + h for h in hosts):
        return ""
    request = urllib.request.Request(url, headers={"User-Agent": "SGNationalEventsMonitor/1.0"})
    with urllib.request.urlopen(request, timeout=8) as response:
        if "text/html" not in response.headers.get("Content-Type", ""):
            return ""
        page = response.read(500000).decode("utf-8", "replace")
    parser = ArticleText()
    parser.feed(page)
    return " ".join(" ".join(parser.parts).split())[:20000]

def explicit_visit_dates(text):
    anchor = r"\b(?:will visit|will make an official visit|official visit|state visit|working visit|to visit|to attend)\b[^.!?;]{0,220}?"
    month = r"(January|February|March|April|May|June|July|August|September|October|November|December)"
    patterns = [
        (anchor + r"\bfrom\s+(\d{1,2})(?:\s+" + month + r"(?:\s+(20\d{2}))?)?\s*(?:to|–|-)\s*(\d{1,2})\s+" + month + r"\s+(20\d{2})\b", True),
        (anchor + r"\bon\s+(\d{1,2})\s+" + month + r"\s+(20\d{2})\b", False),
    ]
    for pattern, is_range in patterns:
        for m in re.finditer(pattern, text, re.I):
            try:
                if is_range:
                    day, mon, year, end_day, end_mon, end_year = m.groups()
                    start = datetime.strptime(f"{day} {mon or end_mon} {year or end_year}", "%d %B %Y").date()
                    end = datetime.strptime(f"{end_day} {end_mon} {end_year}", "%d %B %Y").date()
                else:
                    start = end = datetime.strptime(" ".join(m.groups()), "%d %B %Y").date()
                if start <= end and (end-start).days <= 30:
                    return [start, end]
            except ValueError:
                continue
    return []

def explicit_visit_destination(text):
    pattern = r"\b(?:will visit|will make an official visit to|will make a state visit to|will make a working visit to)\s+([A-Za-z][A-Za-z .,'’()-]{1,100}?)(?=,\s*to attend\b|\s+to attend\b|\s+(?:on|from)\s+\d|\s+for\s+(?:the|a)\b)"
    match = re.search(pattern, text, re.I)
    return match.group(1).strip(" ,") if match else "Not confirmed"

def official_schedule_evidence(record):
    """Recognise explicit first-party schedules without asserting attendance."""
    title = record.get("title", "")
    url = urlparse(record.get("source_url", ""))
    if record.get("agency") != "PMO" or url.scheme != "https" or url.hostname not in ("pmo.gov.sg", "www.pmo.gov.sg") or not url.path.startswith("/newsroom/") or url.username or url.password:
        return {}
    if re.search(r"\b(cancelled|canceled|postponed|rescheduled|amended|not travel|not visit)\b", title, re.I):
        return {}
    if not re.match(r"^(?:PM Lawrence Wong|Prime Minister Lawrence Wong|President Tharman Shanmugaratnam|DPM Gan Kim Yong|Deputy Prime Minister Gan Kim Yong)\s+will visit\b", title, re.I):
        return {}
    dates = explicit_visit_dates(title)
    venue = explicit_visit_destination(title)
    if not dates or venue == "Not confirmed" or re.search(r"\bSingapore\b", venue, re.I):
        return {}
    return {"schedule_evidence": "explicit_official_announcement", "schedule_source": record["source_url"], "attendance_confirmed": False}

def verified_lifecycle(event, today):
    if event.get("lifecycle_status") in ("cancelled", "canceled", "postponed", "superseded"):
        return event
    # Preserve explicitly reviewed completion evidence, including on the end date.
    if event.get("lifecycle_status") == "completed" and event.get("verified_source") and event.get("verification_method"):
        return event
    try:
        start = datetime.strptime(event["start"], "%Y-%m-%d").date()
        end = datetime.strptime(event["end"], "%Y-%m-%d").date()
    except (KeyError, ValueError, TypeError):
        return event
    if end < start:
        return event
    status = ("schedule_elapsed" if event.get("attendance_confirmed") is False else "completed") if end < today else "ongoing" if start <= today else "upcoming"
    return {**event, "lifecycle_status": status}

def main():
    feed = json.loads(SOURCE.read_text(encoding="utf-8"))
    today = (datetime.now(timezone.utc) + timedelta(hours=8)).date()
    output = []
    old = json.loads(TARGET.read_text(encoding="utf-8")) if TARGET.exists() else {}
    history = json.loads(HISTORY.read_text(encoding="utf-8")) if HISTORY.exists() else {"events": []}
    archived = {e.get("source"): e for e in history.get("events", []) if e.get("source")}
    previous = {e.get("source"): e for e in old.get("events", []) if e.get("source")}
    for source, e in previous.items():
        if e.get("end") and e["end"] < today.isoformat():
            archived[source] = verified_lifecycle(e, today) if e.get("verification_status") == "verified" else {**e, "lifecycle_status": "elapsed_candidate"}
    inspected = 0
    failures = 0
    # Inspect leadership headlines first, even if ministry feeds are long.
    records = sorted(feed.get("events", []), key=lambda r: not leadership_visit_candidate(r))
    for record in records:
        title = record.get("title", "")
        lower = title.lower()
        kind = "VIP visit" if leadership_visit_candidate(record) else next((kind for kind, terms in EVENT_TERMS.items() if any(t in lower for t in terms)), None)
        if not kind or record.get("type") == "Official reference":
            continue
        url = record.get("source_url", "")
        if not url.startswith("https://"):
            continue
        article_text = title
        if inspected < 24:
            inspected += 1
            try:
                article_text += " " + official_article(url)
            except Exception:
                failures += 1
        dates = []
        for day, month, year in PATTERN.findall(article_text):
            try:
                from datetime import datetime as dt
                dates.append(dt.strptime(f"{day} {month} {year}", "%d %B %Y").date())
            except ValueError:
                pass
        # Candidate dates from article text require human verification.
        future = sorted({d for d in dates if today <= d <= today + timedelta(days=365)})
        if kind == "VIP visit":
            explicit = explicit_visit_dates(title) or explicit_visit_dates(article_text)
            future = explicit if explicit and today - timedelta(days=30) <= explicit[-1] <= today + timedelta(days=365) else []
        if not future:
            continue
        schedule = official_schedule_evidence(record) if kind == "VIP visit" else {}
        # Verify the announced schedule only; never infer attendance.
        output.append({
            **schedule,
            "title": title, "type": kind, "start": future[0].isoformat(),
            "end": future[-1].isoformat(), "venue": explicit_visit_destination(title) if kind == "VIP visit" else "Not confirmed",
            "source": url, "date_evidence": "Explicit visit dates in official PMO headline; attendance not verified" if schedule else "Date in official headline or article; event relationship unverified",
            "verification_status": "verified" if schedule else "candidate_unverified",
            "lifecycle_status": ("schedule_elapsed" if future[-1] < today else "ongoing" if future[0] <= today else "upcoming") if schedule else ("elapsed_candidate" if future[-1] < today else "ongoing_candidate" if future[0] <= today else "upcoming_candidate"),
            "agency": record.get("agency", ""),
            "review_priority": "senior_leadership" if leadership_visit_candidate(record) else "standard",
            "review_note": "Official schedule verified; monitor for amendments and attendance evidence" if schedule else ("Confirm leader identity, overseas destination, event dates and official article before promotion" if leadership_visit_candidate(record) else "Verify event relationship and dates")
        })
    unique = {e["source"]: e for e in output}
    # Preserve verified records across feed rotation. Explicit schedule evidence
    # does not establish attendance or override a reviewed record.
    for source, e in {**archived, **previous}.items():
        if e.get("verification_status") == "verified":
            unique[source] = verified_lifecycle(e, today)
    result = {"updated_at": datetime.now(timezone.utc).isoformat(),
              "events": list(unique.values()),
              "note": "Candidate dates extracted from official headlines; verify original article before operational use."}
    TARGET.parent.mkdir(parents=True, exist_ok=True)
    TARGET.write_text(json.dumps(result, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    HISTORY.write_text(json.dumps({"updated_at": result["updated_at"], "events": list(archived.values()), "note": "Historical candidates are not automatically verified."}, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print("Saved", len(unique), "event records; verified schedules or reviewed records:", sum(e.get("verification_status") == "verified" for e in unique.values()), "; inspected", inspected, "fetch failures", failures)
if __name__ == "__main__":
    main()
