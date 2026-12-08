import PDFDocument from 'pdfkit';
function fmt(n,digits=1) {return n===null||n===undefined?'—':Number(n).toFixed(digits);}
function datetime(d) {return d?new Date(d).toISOString().replace('T',' ').slice(0,16)+' UTC':'—';}
export async function renderMonitoringPdf(report) {
 const pdf=new PDFDocument({size:'A4',margin:44,info:{Title:`Abatement Link — ${report.project.project_name} monitoring report`,Author:'Abatement Link'}});
 const chunks=[];
 pdf.on('data',c=>chunks.push(c));
 const done=new Promise((resolve,reject)=>{pdf.on('end',()=>resolve(Buffer.concat(chunks)));pdf.on('error',reject);});
 const blue=report.branding?.accent_hex||'#0B6FC6',ink='#142438';
 function header(text){if(pdf.y>710)pdf.addPage();pdf.fillColor(blue).fontSize(12).font('Helvetica-Bold').text(text);pdf.moveDown(.4);}
 function text(t,size=9){if(pdf.y>727)pdf.addPage();pdf.fillColor(ink).font('Helvetica').fontSize(size).text(String(t),{lineGap:2});}
 function coverageBar(point){
  if(pdf.y>718)pdf.addPage();
  const x=pdf.x,y=pdf.y+3,w=450,h=8;
  const sum=point.within_ms+point.outside_ms+point.unclassified_ms+point.missing_ms;
  if(!sum)return;
  let left=x;
  for(const [value,color] of [[point.within_ms,'#1E8E64'],[point.outside_ms,'#C33B43'],[point.unclassified_ms,'#D7A13B'],[point.missing_ms,'#B7C0CA']]){
   const span=w*value/sum;
   if(span>0.1){pdf.rect(left,y,span,h).fill(color);left+=span;}
  }
  pdf.fillColor(ink);pdf.y=y+h+5;
 }
 pdf.fillColor(blue).fontSize(11).font('Helvetica-Bold').text(`${report.branding?.report_header||report.branding?.display_name||'ABATEMENT LINK'}   /   MONITORING REPORT`);pdf.moveDown(.65);
 pdf.fillColor(ink).fontSize(19).text(report.project.project_name||'Project');pdf.moveDown(.5);
 text(`Project # ${report.project.project_number||'—'}    Facility: ${report.project.facility||'Not specified'}`);
 text(`Reporting: ${datetime(report.period.from)} to ${datetime(report.period.to)}`);
 text(`Generated: ${datetime(report.generated_at)}`);
 pdf.moveDown();
 header('Data integrity');
 text(report.disclaimer);
 text(`Readings: ${report.monitoring.readings}   Assigned equipment periods: ${report.monitoring.assigned_equipment}`);
 text(`Expected sample interval: ${report.methodology.expected_interval_seconds} seconds. Missing data is never treated as acceptable.`);
 pdf.moveDown();
 header('Monitoring by equipment and sensor');
 text('Time allocation bars: green = within configured limits, red = outside, amber = unclassified, grey = missing. Each bar spans the reporting interval.',8);
 pdf.moveDown(.5);
 if(!report.monitoring.devices.length)text('No authorized equipment assignment overlapped this reporting window.');
 for(const device of report.monitoring.devices){
  if(pdf.y>650)pdf.addPage();
  pdf.fillColor(ink).font('Helvetica-Bold').fontSize(10).text(`${device.device_name||device.serial_number}   ${device.model||''}`);
  text(`Serial ${device.serial_number} | Assigned: ${datetime(device.assignment_start)} – ${datetime(device.assignment_end)}`,8);
  if(!device.points.length){text('No usable readings — data unavailable during this assignment.',9);pdf.moveDown(.6);continue;}
  for(const p of device.points){
   if(pdf.y>726)pdf.addPage();
   text(`${p.metric.toUpperCase()} R${p.room_no}S${p.sensor_no}  |  ${p.reading_count} readings  |  min ${fmt(p.min,3)} / avg ${fmt(p.avg,3)} / max ${fmt(p.max,3)} ${p.units||''}`,8);
   text(`Coverage ${fmt(p.coverage_pct)}%  | Within observed ${fmt(p.within_observed_pct)}% | Outside observed ${fmt(p.outside_observed_pct)}% | Missing ${fmt(p.missing_ms/60000)} min | Unclassified ${fmt(p.unclassified_ms/60000)} min`,8);
   coverageBar(p);
  }
  pdf.moveDown(.65);
 }
 header('Inspections and incidents');
 text(`Inspections in period: ${report.inspections.length} | Incidents in period: ${report.incidents.length}`);
 for(const item of report.incidents.slice(0,30))text(`${item.status.toUpperCase()} · ${item.title} (${datetime(item.detected_at)})`,8);
 pdf.moveDown();
 header('Calculation notes');text(report.methodology.notes,8);
 text('This document is a factual monitoring summary and is not a claim of ICRA, ILSM, CSA or regulatory certification.',8);
 if(report.branding?.report_footer)text(report.branding.report_footer.slice(0,300),8);
 pdf.end();return done;
}
