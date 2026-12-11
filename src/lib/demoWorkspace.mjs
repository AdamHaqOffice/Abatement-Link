// Deliberately fictional, read-only examples. These are never persisted,
// included in real monitoring statistics, or used by compliance/report APIs.
export const DEMO_LOCATIONS = Object.freeze([
  {id:'demo-location-1',name:'Northlake Medical Centre',type:'Hospital',city:'Ontario (fictional)',building:'Surgical Wing'},
  {id:'demo-location-2',name:'Cedar Ridge Elementary',type:'School',city:'Ontario (fictional)',building:'North Classrooms'},
  {id:'demo-location-3',name:'Harbourview Research Campus',type:'Laboratory',city:'Ontario (fictional)',building:'Research Block C'},
  {id:'demo-location-4',name:'Westbrook Manufacturing',type:'Industrial',city:'Ontario (fictional)',building:'Production Hall'},
  {id:'demo-location-5',name:'Riverstone Commercial Tower',type:'Commercial',city:'Ontario (fictional)',building:'Floors 8–10'},
]);

export const DEMO_PROJECTS = Object.freeze([
  {id:'demo-project-1',name:'Operating Room Renovation',number:'DEMO-ICRA-001',location_id:'demo-location-1',status:'Monitoring',type:'Healthcare containment',devices:3,readings:2318,coverage:97.6,alarms:1,inspections:12,completedInspections:11,incidents:1,metric:'Pressure',value:'−0.014 inWC',responsible:'Site supervisor',lastEvent:'Containment alarm reviewed; follow-up inspection requested'},
  {id:'demo-project-2',name:'Classroom Air Quality Assessment',number:'DEMO-AIR-002',location_id:'demo-location-2',status:'Monitoring',type:'Indoor environmental',devices:2,readings:1064,coverage:99.2,alarms:0,inspections:5,completedInspections:5,incidents:0,metric:'Temperature / RH',value:'22.1°C / 43%',responsible:'Facilities coordinator',lastEvent:'Daily measurements reviewed'},
  {id:'demo-project-3',name:'Laboratory Negative Pressure Verification',number:'DEMO-LAB-003',location_id:'demo-location-3',status:'Setup',type:'Pressure monitoring',devices:2,readings:0,coverage:0,alarms:0,inspections:0,completedInspections:0,incidents:0,metric:'Pressure',value:'No readings yet',responsible:'Lab manager',lastEvent:'Two monitors assigned; awaiting first uploads'},
  {id:'demo-project-4',name:'Cleanroom Ventilation Validation',number:'DEMO-CLN-004',location_id:'demo-location-4',status:'Monitoring',type:'Clean environment',devices:3,readings:3910,coverage:94.1,alarms:2,inspections:17,completedInspections:15,incidents:2,metric:'Air velocity / ACH',value:'0.31 m/s',responsible:'Quality lead',lastEvent:'Two missing-data gaps flagged in report'},
  {id:'demo-project-5',name:'Flood Recovery Containment',number:'DEMO-REM-005',location_id:'demo-location-5',status:'Closed',type:'Remediation',devices:2,readings:6804,coverage:98.9,alarms:0,inspections:24,completedInspections:24,incidents:1,metric:'Pressure',value:'Project closed',responsible:'Restoration lead',lastEvent:'Closeout report archived for future reference'},
]);

export function demoLocation(project) {
  return DEMO_LOCATIONS.find(location=>location.id===project.location_id) || null;
}
export function demoReportRows(project) {
  const location=demoLocation(project);
  return [
    ['Field','Example value'],['Project',project.name],['Reference',project.number],
    ['Location',location?.name||'Unknown'],['Site',location?.building||''],
    ['Status',project.status],['Assigned devices',project.devices],['Example readings',project.readings],
    ['Example coverage %',project.readings?project.coverage:'No data'],
    ['Example alarms',project.alarms],['Inspections completed',`${project.completedInspections}/${project.inspections}`],
    ['Example incidents',project.incidents],['Evidence', 'Fictional demonstration only — not a compliance record'],
  ];
}
