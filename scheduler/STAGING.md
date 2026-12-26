# Read-only Cloudflare staging trial (not activated)

Purpose: observe data freshness and the active GitHub refresh workflow without dispatching anything or modifying the production repository. All candidate outcomes are simulated.

## Required approval and controls

- Confirm the account is on Workers Free and has room for one additional Cron Trigger and Worker. Do not upgrade the plan.
- Use the separate Worker `sg-national-events-watchdog-preview` and its own SQLite Durable Object. Do not reuse a production namespace or existing app credentials.
- If an appropriate existing fine-grained GitHub token is available, use only repository-scoped Actions read permission for this repository, and store it as a Cloudflare secret named `GITHUB_READ_TOKEN`. Never commit or paste its value into chat. No Actions write permission.
- Initial configuration has no cron, no public URL, and `WATCHDOG_PREVIEW_ENABLED=false`. No deployment until explicitly authorized.
- After approval, choose UTC timestamps in unambiguous ISO form with seconds or exactly three millisecond digits (for example, 2026-12-19T04:00:00Z or 2026-12-19T04:00:00.000Z), up to 24 hours apart. Set `WATCHDOG_TRIAL_START_UTC` and `WATCHDOG_TRIAL_END_UTC`. Set `WATCHDOG_PREVIEW_ENABLED=true` only for the approved trial and install one proposed UTC cron `14,29,44,59 * * * *`.
- Outside that window the Worker and Durable Object refuse new monitoring attempts. In-flight reads may finish; the trigger itself remains installed until manually removed.
- Keep public routes and preview URLs disabled. Do not enable live recovery dispatch.

## Observations and completion

At a 15-minute cadence, a full 24-hour trial has approximately 96 scheduled ticks, up to 96 Durable Object invocations and up to 48 cooldown reservations. Account-wide usage and real CPU/network performance must still be checked. Logs contain the component, result action, reason, reserved flag and dispatchPerformed=false; invalid trial windows additionally report a fixed trialIssue code and gateStage (worker or durable_object). No raw timestamp inputs, credentials or API bodies are logged.

If invalid_trial_window occurs, inspect trialIssue: start_/end_ missing, not_text, whitespace, format, invalid_date; end_not_after_start; or duration_exceeds_24h. Correct only the reported field while the preview is disabled. Whitespace (including common invisible characters) is rejected, not silently removed. A valid window does not by itself prove GitHub access. If gateStage is durable_object, inspect binding/deployment consistency before changing settings.

Record scheduled tick coverage, fresh/stale outcomes, active workflow protections, unknown/failed requests, simulated candidates, and measured resource consumption. Confirm production workflow runs have not been triggered by the preview. At expiry explicitly remove the cron, disable the Worker, and remove temporary credentials if dedicated to the trial. Do not delete shared credentials or resources.

The trial is not proof of future production recovery. Any live dispatch mechanism and production activation require separate assessment and approval.

References: https://developers.cloudflare.com/workers/platform/limits/ ; https://developers.cloudflare.com/workers/platform/pricing/ ; https://docs.github.com/en/rest/actions/workflow-runs
