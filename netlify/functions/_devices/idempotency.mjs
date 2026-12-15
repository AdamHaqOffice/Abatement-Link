import { createHash } from 'node:crypto';

// Stable across HTTP retries of the same firmware event, but distinct for
// different sensors, event slots, values and timestamps.
export function sourceEventKey({ serial, jobNo, timestamp, index, reading }) {
  return createHash('sha256').update(JSON.stringify([
    'v1', String(serial || ''), String(jobNo || ''), String(timestamp || ''),
    Number(index || 0), reading.room_no, reading.sensor_no, reading.metric,
    reading.value, reading.event_text, reading.upper_limit, reading.lower_limit,
  ])).digest('hex');
}
