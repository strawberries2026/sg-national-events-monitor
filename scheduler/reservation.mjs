import { cooldownDecision } from './cooldown.mjs';
// Durable Object storage transaction; reserve before any external side effect.
// All callers must use the same Durable Object ID. No dispatch here.
export async function reserveRecovery(storage, now = Date.now()) {
  if (!Number.isFinite(now) || !Number.isFinite(new Date(now).getTime())) return {allowed:false,reason:'invalid_clock'};
  try {
    return await storage.transaction(async txn => {
      const stored = await txn.get('lastAttempt');
      if (stored === null) return {allowed:false,reason:'invalid_history'};
      const decision = cooldownDecision(stored === undefined ? null : stored, now);
      if (!decision.allowed) return decision;
      await txn.put('lastAttempt', new Date(now).toISOString());
      return {allowed:true,reason:'reserved'};
    });
  } catch {
    return {allowed:false,reason:'storage_failure'};
  }
}
