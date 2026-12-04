// Project authorization shared by reporting and integration services.
// This module deliberately has no network/client dependencies, to make access checks testable.
import {managerAccess,readerAccess} from './rules.js';
export async function canManage(db, projectId, userId) {
  const { data: p, error } = await db.from('projects').select('id,company_id,owner_id,project_name').eq('id', projectId).maybeSingle();
  if (error || !p) return null;
  if (managerAccess(p,userId)) return p;
  if(p.company_id){
    const {data:c,error:ce}=await db.from('company_members').select('role,accepted_at').eq('company_id',p.company_id).eq('user_id',userId).maybeSingle();
    if(ce)throw ce;
    if(managerAccess(p,userId,c))return p;
  }
  const {data:grant,error:ge}=await db.from('project_access_grants').select('role,active').eq('project_id',projectId).eq('user_id',userId).eq('active',true).maybeSingle();
  if(ge)throw ge;
  return grant?.role==='project_manager'?p:null;
}
export async function canRead(db, projectId, userId) {
  const { data: p } = await db.from('projects').select('id,company_id,owner_id,project_name,project_number,facility,building,floor,room_area').eq('id', projectId).maybeSingle();
  if (!p) return null;
  if (readerAccess(p,userId)) return p;
  if(p.company_id){
    const {data:c,error:ce}=await db.from('company_members').select('accepted_at').eq('company_id',p.company_id).eq('user_id',userId).maybeSingle();
    if(ce)throw ce;
    if(readerAccess(p,userId,c))return p;
  }
  const {data:grant,error:ge}=await db.from('project_access_grants').select('active').eq('project_id',projectId).eq('user_id',userId).eq('active',true).maybeSingle();
  if(ge)throw ge;
  return grant?.active?p:null;
}
