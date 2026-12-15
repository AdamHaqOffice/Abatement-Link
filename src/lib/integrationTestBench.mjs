// Client-side schema inspection only; not a network request or ingestion.
// This tool deliberately does not persist or route test data to device_readings.
export function inspectIntegrationJson(text){
  let value;
  try{value=JSON.parse(text);}catch{return {ok:false,status:400,message:'Invalid JSON syntax.'};}
  if(!value||Array.isArray(value)||typeof value!=='object')return {ok:false,status:400,message:'Expected a JSON object.'};
  if(value.schema_version!=='1.0')return {ok:false,status:422,message:'Expected integration schema_version 1.0.'};
  if(!Array.isArray(value.devices))return {ok:false,status:422,message:'Expected a devices array. Device-login or firmware telemetry payloads use a different API.'};
  if(value.devices.length>100)return {ok:false,status:413,message:'Limit the local preview to 100 devices.'};
  if(value.devices.some(d=>!d||typeof d!=='object'||typeof d.device_id!=='string'))return {ok:false,status:422,message:'Each device requires a device_id string.'};
  const simulated=value.simulated===true;
  return {ok:true,status:200,message:`Valid integration-shaped JSON (${value.devices.length} devices). Local validation only; nothing was sent, received, imported or stored.`,simulated};
}
