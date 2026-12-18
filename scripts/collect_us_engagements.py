"""Supplementary discovery only; never confirms visits or modifies primary feeds."""
import json
import re
import time
import xml.etree.ElementTree as ET
from html import escape
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urljoin, urlparse
from collect import Links
from urllib.request import urlopen

def fetch_page(request, timeout=20):
    for attempt in range(2):
        try:
            with urlopen(request, timeout=timeout) as response:
                return response.read(1000000).decode('utf-8', 'replace')
        except HTTPError as exc:
            if attempt or exc.code not in (500, 502, 503, 504):
                raise
        except (URLError, TimeoutError):
            if attempt:
                raise
        time.sleep(2)
from urllib.request import Request
from urllib.error import HTTPError, URLError

SOURCES = [
    ("Singapore Embassy Washington", "https://washington.mfa.gov.sg/mission-updates/", "washington.mfa.gov.sg", "/mission-updates/"),
    ("USTR", "https://www.ustr.gov/about-us/policy-offices/press-office/press-releases", "ustr.gov", "/press-releases/"),
    ("US Department of State", "https://www.state.gov/releases/", "state.gov", "/releases/"),
    ("White House", "https://www.whitehouse.gov/briefings-statements/", "whitehouse.gov", "/briefings-statements/"),
    ("Canadian PMO RSS", "https://pm.gc.ca/en/news.rss", "pm.gc.ca", "/en/news/"),
    ("Canadian PMO", "https://www.pm.gc.ca/en/news/releases", "pm.gc.ca", "/en/news/news-releases/"),
    ("Canadian PMO Readouts", "https://www.pm.gc.ca/en/news/readouts", "pm.gc.ca", "/en/news/readouts/"),
    ("US Commerce", "https://www.commerce.gov/news/press-releases", "commerce.gov", "/news/press-releases/"),
]
def relevant(title):
    return bool(re.search(r"\bSingapore(?:an)?\b", title, re.I))

def review_category(title):
    """Review cues only, never verified lifecycle."""
    for pattern, category in [
        (r"\b(cancelled|canceled|cancellation|postponed|postponement|rescheduled|amended)\b", "schedule_change_review"),
        (r"\b(readout|joint statement|post-visit)\b", "engagement_evidence_review"),
        (r"\b(will visit|to visit|will welcome|to welcome|upcoming visit)\b", "announced_schedule_review"),
        (r"\b(tariffs?|trade talks|trade negotiations?|trade agreements?|economic cooperation)\b", "trade_development_review"),
    ]:
        if re.search(pattern, title, re.I):
            return category
    return "general_engagement_review"

def discover(html, url, host, prefix, article_loader=None):
    summaries = getattr(html, "summary_links", set())
    parser = Links()
    parser.feed(html)
    found = {}
    inspected = set()
    budget = 4
    for title, href in parser.links:
        full = urljoin(url, href)
        parsed = urlparse(full)
        if (parsed.scheme == "https" and parsed.hostname in (host, "www." + host)
                and not parsed.username and not parsed.password
                and prefix in parsed.path and parsed.path.rstrip("/") != prefix.rstrip("/")
                and parsed.path.rstrip("/") != urlparse(url).path.rstrip("/")
                and 15 <= len(title) <= 400):
            if full in inspected:
                continue
            inspected.add(full)
            summary_match = full in summaries
            if not relevant(title) and not summary_match:
                if not article_loader or budget <= 0 or not re.search(r'\b(?:tariffs?|section 301|trade negotiations?|trade agreements?|trade investigations?)\b', title, re.I):
                    continue
                budget -= 1
                try:
                    if not relevant(article_loader(full)):
                        continue
                except (HTTPError, URLError, TimeoutError):
                    continue
            found[full] = {"title": title, "source_url": full, "verification_status": "candidate_unverified", "review_category": review_category(title), "discovery_basis": "rss_summary" if summary_match else ("headline" if relevant(title) else "article_text")}
    return list(found.values())[:35]

class RSSListing(str):
    pass

def rss_as_listing(xml):
    root = ET.fromstring(xml)
    if root.tag != "rss" or root.find("channel") is None:
        raise ValueError("Invalid RSS channel")
    links = []
    summary_links = set()
    for item in root.findall("./channel/item")[:100]:
        title = item.findtext("title") or ""
        link = item.findtext("link") or ""
        description = item.findtext("description") or ""
        if relevant(description) and not relevant(title):
            summary_links.add(urljoin("https://pm.gc.ca/en/news.rss", link))
        links.append(f'<a href="{escape(link, quote=True)}">{escape(title)}</a>')
    listing = RSSListing("\n".join(links))
    listing.summary_links = summary_links
    return listing

def has_listing_links(html, url, host, prefix):
    parser = Links()
    parser.feed(html)
    for title, href in parser.links:
        p = urlparse(urljoin(url, href))
        if (p.scheme == "https" and p.hostname in (host, "www." + host)
                and not p.username and not p.password and (p.path.startswith(prefix) or (host == "ustr.gov" and p.path.startswith(("/about-us/policy-offices/press-office/press-releases/", "/about/policy-offices/press-office/press-releases/"))))
                and p.path.rstrip("/") not in (prefix.rstrip("/"), urlparse(url).path.rstrip("/"))
                and 15 <= len(title) <= 400):
            return True
    return False

def article_text(url):
    from collect_verified_events import ArticleText
    parser = ArticleText()
    parser.feed(fetch_page(Request(url, headers={"User-Agent": "SGNationalEventsMonitor/1.0"}), timeout=8))
    return " ".join(parser.parts)

def consolidate_events(events):
    """Merge identical official article URLs, preferring fresh observations."""
    unique = {}
    unkeyed = []
    for event in events:
        url = event.get("source_url")
        if not url:
            unkeyed.append(event)
            continue
        p = urlparse(url)
        key = (p.scheme, (p.hostname or "").removeprefix("www."), p.path.rstrip("/"), p.query)
        previous = unique.get(key)
        agencies = set((previous or {}).get("discovery_sources", []))
        agencies.update(event.get("discovery_sources", []))
        if event.get("agency"):
            agencies.add(event["agency"])
        chosen = event if previous is None or (previous.get("carried_forward") and not event.get("carried_forward")) else previous
        unique[key] = {**chosen, "discovery_sources": sorted(agencies)}
    return list(unique.values()) + unkeyed

def cross_source_review(events):
    """Flag exact shared headline wording across distinct official hosts for review."""
    groups = {}
    for event in events:
        if event.get("carried_forward"):
            continue
        title = re.sub(r"[^\w]+", " ", event.get("title", "").casefold()).strip()
        host = (urlparse(event.get("source_url", "")).hostname or "").removeprefix("www.")
        if host and len(title.split()) >= 6:
            groups.setdefault(title, []).append((host, event))
    for group in groups.values():
        if len({host for host, _ in group}) < 2:
            continue
        for host, event in group:
            event["cross_source_review_urls"] = sorted({other["source_url"] for other_host, other in group if other_host != host})
    return events

def main():
    target = Path("data/us-engagement-review.json")
    old = json.loads(target.read_text()) if target.exists() else {}
    events, health = [], {}
    for agency, url, host, prefix in SOURCES:
        now = datetime.now(timezone.utc).isoformat()
        if agency == "US Commerce":
            health[agency] = {"status": "manual_reference", "checked_at": now, "manual_reference": url, "note": "Previous automated access refused (HTTP 403); no automated requests until authorised access is established."}
            events.extend(dict(e, carried_forward=True) for e in old.get("events", []) if e.get("agency") == agency)
            continue
        try:
            html = fetch_page(Request(url, headers={"User-Agent": "SGNationalEventsMonitor/1.0"}))
            if agency == "Canadian PMO RSS":
                html = rss_as_listing(html)
            if not has_listing_links(html, url, host, prefix):
                health[agency] = {"status": "listing_unvalidated", "checked_at": now, "note": "No recognisable article links; absence of announcements cannot be inferred."}
                events.extend(dict(e, carried_forward=True) for e in old.get("events", []) if e.get("agency") == agency)
                continue
            found = discover(html, url, host, prefix, article_loader=article_text)
            events.extend(dict(item, agency=agency) for item in found)
            health[agency] = {"status": "retrieved_unvalidated", "checked_at": now, "matches": len(found)}
        except Exception as exc:
            health[agency] = {"status": "failed", "checked_at": now,
                              "error_type": type(exc).__name__}
            if isinstance(exc, HTTPError):
                health[agency]["http_status"] = exc.code
                if exc.code in (401, 403):
                    health[agency]["status"] = "access_restricted"
                    health[agency]["manual_reference"] = url
                    health[agency]["note"] = "Automated access refused; use official manual reference."
            elif isinstance(exc, URLError):
                health[agency]["reason_type"] = type(exc.reason).__name__
            events.extend(dict(e, carried_forward=True) for e in old.get("events", []) if e.get("agency") == agency)
    for agency, status in health.items():
        previous = old.get("source_health", {}).get(agency, {})
        status["last_success_at"] = (datetime.now(timezone.utc).isoformat() if status["status"] == "retrieved_unvalidated" else previous.get("last_success_at"))
    events = cross_source_review(consolidate_events(events))
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(json.dumps({"events": events, "source_health": health, "note": "Supplementary headline discovery only; no confirmed visits or event dates."}, indent=2)+"\n")
if __name__ == "__main__":
    main()
