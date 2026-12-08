#!/usr/bin/env node
/**
 * Offline sanitizer for a manually provided firmware HTTP exchange.
 * NEVER sends network requests, writes raw payload, or echoes credentials.
 * Inputs can be sensitive: keep originals out of GitHub / support tickets.
 */
import { readFileSync, writeFileSync } from 'node:fs';

function toObject(value) {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  if (typeof value !== 'string' || value.length > 1_000_000) return {};
  try { const out = JSON.parse(value); return out && typeof out === 'object' && !Array.isArray(out) ? out : {}; }
  catch { return {}; }
}
function namesPresent(obj, names) { return names.filter(k=>Object.prototype.hasOwnProperty.call(obj,k)); }
function canonicalRoute(raw) {
  let path;
  try {path = new URL(String(raw || ''), 'https://unknown.invalid').pathname;} catch{return 'unrecognized-path';}
  const allowed = ['/api/v1/devices/login','/qa/login','/prod/login','/.netlify/functions/ingest-device'];
  return allowed.includes(path) ? path : 'unrecognized-path';
}
function contentType(headers) {
  const entries=Object.entries(toObject(headers));
  const item=entries.find(([k])=>k.toLowerCase()==='content-type');
  const raw=String(item?.[1]??'').toLowerCase().split(';')[0].trim();
  return ['application/json','text/plain','application/x-www-form-urlencoded'].includes(raw)?raw:'other-or-missing';
}
function hasHeader(headers, name) {return Object.keys(toObject(headers)).some(x=>x.toLowerCase()===name);}
function boundedStatus(value) {const n=Number(value);return Number.isInteger(n)&&n>=100&&n<=599?n:null;}
function methodLabel(raw) {const method=String(raw??'').toUpperCase();return ['POST','GET','OPTIONS'].includes(method)?method:'other';}
function countEvents(body) {
  const count = Math.min(100,Math.max(0,Number(body.Count)||0));
  let interval=0,alarm=0,other=0;
  for(let i=1;i<=count;i++) {
    const value=body[`Event${i}`];
    if(typeof value !== 'string')continue;
    const u=value.toUpperCase();
    if(u.includes('ALARM'))alarm++;
    else if(u.includes('INTERVAL'))interval++;
    else other++;
  }
  return {declaredCount:count,interval,alarm,other};
}
export function summarizeFirmwareCapture(exchange) {
  const root=toObject(exchange), req=toObject(root.request), res=toObject(root.response);
  const reqBody=toObject(req.body), resBody=toObject(res.body), route=canonicalRoute(req.url??req.path);
  return {
    reportVersion:'v2.36-offline-metadata-1',
    request: {
      method:methodLabel(req.method),route,contentType:contentType(req.headers),
      hasAuthorizationHeader:hasHeader(req.headers,'authorization'),
      hasLegacyIngestSecretHeader:hasHeader(req.headers,'x-ingest-secret'),
      loginFieldsPresent:namesPresent(reqBody,['email','password','only_token','unique_id']),
      telemetryFieldsPresent:namesPresent(reqBody,['unique_id','JobNo','TS','Count','RoomNo1','Event1','UpLim1','LowLim1']),
      eventCounts:countEvents(reqBody),
    },
    response: {
      statusCode:boundedStatus(res.statusCode??res.status),
      contentType:contentType(res.headers),
      recognizedResponseFieldsPresent:namesPresent(resBody,['ok','status','unique_id','only_token','token_type','token','expires_at','ingest_endpoint','error','message']),
    },
    compatibility:'unconfirmed — verify against actual Abatement Connect success/error responses and subsequent upload contract',
    caveat:'Presence of a field or HTTP 200 alone does not prove hardware compatibility. Do not expose this tool to the public internet.',
  };
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  const [input, output] = process.argv.slice(2);
  if(!input||!output) {process.stderr.write('Usage: node tools/inspect-firmware-capture.mjs INPUT.json SAFE_OUTPUT.json\n');process.exitCode=2;}
  else {
    try {
      const raw=JSON.parse(readFileSync(input,'utf8'));
      const summary=summarizeFirmwareCapture(raw);
      writeFileSync(output,JSON.stringify(summary,null,2)+'\n',{flag:'wx',mode:0o600});
      process.stdout.write('Sanitized firmware metadata report created. No raw credentials or sensor values copied.\n');
    } catch(err) {
      // Do not leak input content or path in an exception message.
      process.stderr.write('Could not create report. Check input JSON and that output does not already exist.\n');process.exitCode=1;
    }
  }
}
