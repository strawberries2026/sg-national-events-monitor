// Pure decision helper; persistent atomic reservation is required before dispatch.
export function cooldownDecision(lastAttempt, now = Date.now()) {
  if (!Number.isFinite(now)) return {allowed:false,reason:'invalid_clock'};
  if (lastAttempt === null) return {allowed:true,reason:'no_prior_attempt'};
  if (typeof lastAttempt !== 'string') return {allowed:false,reason:'invalid_history'};
  const stamp = Date.parse(lastAttempt);
  if (!Number.isFinite(stamp) || stamp > now) return {allowed:false,reason:'invalid_history'};
  const remainingMs = Math.max(0, 30 * 60000 - (now - stamp));
  return {allowed:remainingMs === 0,reason:remainingMs ? 'cooldown' : 'elapsed',remainingMs};
}
