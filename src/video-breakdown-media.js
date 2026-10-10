function safeOwnerId(ownerId) {
  return String(ownerId || "unbound").slice(0, 120);
}

export function scopedBreakdownMediaKey(stableKey, ownerId) {
  return `${safeOwnerId(ownerId)}:${String(stableKey || "").slice(0, 700)}`;
}

// The first breakdown prototype stored IndexedDB videos directly under the
// stable record key. Account isolation later added an owner prefix but did
// not migrate those bytes, making old videos appear to disappear. Read the
// current key first, then the two legacy shapes, and migrate any hit forward.
export function breakdownMediaKeyCandidates(stableKey, ownerId) {
  const sourceKey = String(stableKey || "").slice(0, 700);
  if (!sourceKey) return [];
  const originalKey = sourceKey.replace(/:revision:[^:]+$/u, "");
  return [...new Set([sourceKey, originalKey].flatMap(key => [
    scopedBreakdownMediaKey(key, ownerId), key, scopedBreakdownMediaKey(key, "unbound"),
  ]))];
}

export function breakdownMediaLastModified(stableKey, fallback = Date.now()) {
  const match = String(stableKey || "").match(/:(\d+)(?::revision:[^:]+)?$/u);
  const value = Number(match?.[1]);
  return Number.isFinite(value) && value >= 0 ? value : Number(fallback) || Date.now();
}
