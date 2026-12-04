import { admin } from './_erp/core.js';
import { deliver } from './_erp/worker.js';
// Netlify cron is UTC. Processing is bounded to fit the 30-second scheduled-function limit.
export const config = { schedule: '* * * * *' };
export default async function () {
  const db = admin();
  const { data, error } = await db.rpc('erp_claim_due_jobs', { max_count: 2 });
  if (error) throw error;
  for (const integration of data || []) await deliver(db, integration);
  // Do not log credentials or payloads.
}
