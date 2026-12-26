// Preview only. No deployment or credentials included.
export function recoveryDecision(updatedAt, now = Date.now()) {
  const stamp = Date.parse(updatedAt);
  if (!Number.isFinite(stamp) || stamp > now) return { action: "review", reason: "invalid_timestamp" };
  const ageMinutes = (now - stamp) / 60000;
  return { action: ageMinutes >= 30 ? "recovery_candidate" : "wait", ageMinutes };
}
// A recovery candidate is not permission to dispatch.
// Before activation: verify active workflow runs, enforce persistent cooldown,
// authenticate GitHub API calls with a repository-scoped secret,
// and confirm free-tier limits and user approval.
