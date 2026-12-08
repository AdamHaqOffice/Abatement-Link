import { UNITS } from './performance.js';
export function authorizedAssignment(project,device,companyLink,snapshot){
 if(!project||!device)return false;
 if(!project.company_id)return project.owner_id===device.owner_id;
 return !!companyLink || !!(snapshot?.authorization_verified===true && snapshot?.authorized_company_id===project.company_id);
}
export function monitoringCsv(report) {
 const cell=(v)=>{const t=String(v??'');return '"'+(/^[=+@\t\r]/.test(t)?'\''+t:t).replaceAll('"','""')+'"';};
 const header=['project_id','assignment_id','device_id','serial','device','metric','room','sensor','unit','readings','min','max','average','coverage_percent','within_observed_percent','outside_observed_percent','within_minutes','outside_minutes','missing_minutes','unclassified_minutes','excursions'];
 const out=[header.join(',')];
 for(const d of report.monitoring.devices) {
  if(!d.points.length)out.push([report.project.id,d.assignment_id,d.device_id,d.serial_number,d.device_name,'No data',...Array(15).fill('')].map(cell).join(','));
  for(const p of d.points)out.push([report.project.id,d.assignment_id,d.device_id,d.serial_number,d.device_name,p.metric,p.room_no,p.sensor_no,UNITS[p.metric]||'',p.reading_count,p.min,p.max,p.avg,p.coverage_pct,p.within_observed_pct,p.outside_observed_pct,p.within_ms/60000,p.outside_ms/60000,p.missing_ms/60000,p.unclassified_ms/60000,p.excursions].map(cell).join(','));
 }
 return '\ufeff'+out.join('\r\n');
}
