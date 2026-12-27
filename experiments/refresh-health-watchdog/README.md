# SG National Events — Refresh Health Watchdog (Phase 6B.1)

**Synthetic-only, read-only rehearsal.** Separate from SG National Events & Leadership Monitor production and the Version 4.11.1 UI draft PR #33. This directory does not alter the existing collector, production PWA, report data, deployed Cloudflare Worker, credentials, or 15-minute schedule.

## Why

A read-only repository Actions review on 27 Dec 2026 found ten completed successful scheduled jobs, but nine observed start-to-start gaps of approximately 195–446 minutes (median 334 minutes) against the configured 15-minute cadence. The most recent 9:52 pm SGT collection and Pages publication succeeded. This is evidence of irregular observed dispatch frequency, **not a demonstrated root cause**. Freshness, job outcome and publication consistency have to be assessed independently; a successful run does not imply that data is current.

## What this candidate does

- Uses fixed synthetic timestamp-only fixtures; never reads actual event content, people, devices, source feeds or credentials.
- Separately classifies published snapshot age (recent through 30 min, delayed through 60 min, overdue thereafter), observed scheduled-job dispatch age and latest outcome.
- Compares an explicitly supplied repository snapshot timestamp with the public timestamp. A newer repository snapshot beyond a provisional 10-minute grace indicates **possible** publication lag; it does not establish the cause or actual deployment status. An unavailable/invalid/clock-mismatched input cannot be labelled current.
- Provides ten selectable synthetic scenarios and a JSON result at `/health?scenario=normal`. App displays Singapore time; observation clock stays fixed regardless of when the page is opened.
- Uses one self-contained standards-based Worker module. Inbound GET is the only handler: **no outbound requests, scheduled handler, KV/D1, credentials, storage, notifications or automatic remediation**. Unknown routes, inputs and methods are rejected. No external browser assets.

## Local validation

Run `node --test worker.test.mjs` in this directory (Node 22 or newer). No npm dependencies, credentials, deployment or network access required. Tests include deterministic scenarios, thresholds, unavailable/invalid/future evidence, publication ambiguity, URL allowlist, headers, and blocked outbound network.

The PR-only CI runs the same local tests. This is not a running watchdog and creates no scheduled job.

## Later gates (not enabled)

1. Review Android-facing synthetic page in an explicitly isolated preview only, after separate approval. Do not replace or activate an existing Cloudflare Worker as part of this test.
2. Approve a narrow read-only metadata contract and provider access. Prefer timestamps/status from already-published reports and authorised repository workflow evidence, not leadership/event records; independently validate semantics and avoid exposing credentials.
3. Agree on bounded check cadence, provider quota and free-tier limits before enabling any recurring job. A watchdog can detect a gap but cannot guarantee better scheduling. No auto-triggering of the collector or change of official-source acquisition is designed into this candidate.
4. Review privacy, output access, false alarms, timeouts, clock skew and retention before any operational rollout. Preserve last-known reports and show unknowns honestly.
