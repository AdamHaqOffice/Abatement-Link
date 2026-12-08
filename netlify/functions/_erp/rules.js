export const FIELDS=['device_info','pressure','temperature','humidity','particles','velocity','ach','other','active_alarms','alarm_history','project_info'];
export function selection(fields){
  const cleaned=[...new Set(Array.isArray(fields)?fields.filter(x=>FIELDS.includes(x)):[])];
  if(!cleaned.length) throw new Error('Choose at least one type of information to share.');
  return cleaned;
}
export function scopeDevices(integration,devices){
  if(integration.device_scope==='all')return devices;
  return devices.filter(d=>d.id===integration.device_id);
}
export const frequencyMinutes={manual:null,m15:15,hourly:60,daily:1440};
export function nextSync(frequency,base=new Date()) {const minutes=frequencyMinutes[frequency];return minutes?new Date(base.getTime()+minutes*60000).toISOString():null;}

export function managerAccess(project,userId,membership=null) {
  if (!project || !userId) return false;
  if (project.owner_id===userId) return true;
  return Boolean(project.company_id && membership?.accepted_at && ['owner','admin'].includes(membership.role));
}
export function readerAccess(project,userId,membership=null) {
  return Boolean(project && userId && (project.owner_id===userId || project.company_id && membership?.accepted_at));
}
export function usableKey(credential,integration,now=new Date()) {
  return Boolean(credential && integration?.method==='pull' && integration?.status==='active' && !credential.revoked_at && (!credential.expires_at || new Date(credential.expires_at)>now));
}
export function nextRetry(attempt,base=new Date()) {
  if(attempt>3)return null;
  return new Date(base.getTime() + 2**(attempt-1)*60000).toISOString();
}
export function csvCell(value) {
  const s=String(value??'');
  const sanitized=(/^[\s]*[=+@]/.test(s) || /^-(?!\d+(?:\.\d+)?$)/.test(s))?"'"+s:s;
  return '"'+sanitized.replace(/"/g,'""')+'"';
}
