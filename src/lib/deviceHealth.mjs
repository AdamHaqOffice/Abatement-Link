// Customer-facing connectivity is based on the *arrival* of authenticated data,
// not on whether an old reading is in range. Alarm state is separate.
// Expected interval is a customer-configured value, not a firmware guarantee.
export function deviceHealth(device, expectedIntervalSeconds = 60, now = Date.now()) {
  if (device?.retired_at) return { state: 'retired', label: 'Retired', ageSeconds: null };
  if (!device?.verified_at) return { state: 'not_verified', label: 'Awaiting verification', ageSeconds: null };
  if (!device?.last_seen_at) return { state: 'never_connected', label: 'No uploads yet', ageSeconds: null };
  const ts = Date.parse(device.last_seen_at);
  if (!Number.isFinite(ts)) return { state: 'unknown', label: 'Unknown (invalid timestamp)', ageSeconds: null };
  const seconds = Math.max(0, (now - ts) / 1000);
  const interval = Number.isFinite(Number(expectedIntervalSeconds)) ? Math.min(1800, Math.max(30, Number(expectedIntervalSeconds))) : 60;
  const liveWindow = Math.max(300, interval * 3);
  const staleWindow = Math.max(1800, interval * 10);
  if (seconds <= liveWindow) return { state: 'connected', label: 'Receiving data', ageSeconds: seconds };
  if (seconds <= staleWindow) return { state: 'stale', label: 'Data delayed', ageSeconds: seconds };
  return { state: 'disconnected', label: 'No recent uploads', ageSeconds: seconds };
}

export function expectedIntervalForDevice(deviceId, assignments = [], settings = [], fallback = 60) {
  const active = new Set(assignments.filter(row => row.device_id === deviceId && !row.removed_at).map(row => row.project_id));
  const values = settings.filter(row => active.has(row.project_id) && row.enabled)
    .map(row => Number(row.expected_interval_seconds)).filter(value => Number.isFinite(value) && value >= 10);
  return values.length ? Math.min(...values) : fallback;
}
