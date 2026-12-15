// Pure authorization reduction; used by the ingest worker and regression tests.
// The caller must supply only projects with CURRENT device assignments.
export function authorizedProjectPreferences({projects = [], subscriptions = [], grants = [], members = []}) {
  const activeProjects = projects.filter(p => !['archived','completed'].includes(p.status));
  const byId = new Map(activeProjects.map(p => [p.id,p]));
  const accepted = new Set(members.filter(m => m.accepted_at !== null && m.accepted_at !== undefined)
    .map(m => `${m.company_id}:${m.user_id}`));
  const granted = new Set(grants.filter(g => g.active === true).map(g => `${g.project_id}:${g.user_id}`));
  const prefs = new Map();
  for (const sub of subscriptions) {
    const project = byId.get(sub.project_id);
    if (!project || !sub.user_id) continue;
    const authorized = project.owner_id === sub.user_id || granted.has(`${project.id}:${sub.user_id}`)
      || (project.company_id && accepted.has(`${project.company_id}:${sub.user_id}`));
    if (!authorized) continue;
    const merged = prefs.get(sub.user_id) || {};
    for (const channel of ['push_high','push_low','push_ok','email_high','email_low','email_ok']) {
      merged[channel] = !!(merged[channel] || sub[channel]);
    }
    prefs.set(sub.user_id,merged);
  }
  return prefs;
}
