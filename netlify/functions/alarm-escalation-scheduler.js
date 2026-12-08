import { createClient } from '@supabase/supabase-js';
import { processDueEscalations } from './ingest-device.js';

// Scheduled independently of incoming device data: alarms escalate even if a
// monitor stops sending readings. Enable only after the v2.35 SQL migration.
export const config = { schedule: '* * * * *' };
export async function handler() {
  if (process.env.ALARM_ESCALATION_SCHEDULER_ENABLED !== 'true')
    return { statusCode: 200, body: 'Alarm escalation scheduler disabled.' };
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY)
    return { statusCode: 503, body: 'Database credentials not configured.' };
  const db = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY,
    { auth: { persistSession: false, autoRefreshToken: false } });
  try {
    await processDueEscalations(db);
    return { statusCode: 200, body: 'Escalation batch processed.' };
  } catch (error) {
    console.error('Escalation worker error', error?.message || 'unknown');
    return { statusCode: 500, body: 'Escalation worker failed.' };
  }
}
