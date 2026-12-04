// Development-only mock ERP receiver.
// Run: node scripts/mock-erp-server.mjs
// Expose it via a trusted HTTPS tunnel with public DNS (for example Cloudflare Tunnel)
// because Abatement Link deliberately rejects HTTP, localhost and private networks.
import http from 'node:http';
const port=Number(process.env.MOCK_ERP_PORT||8787);
const received=[];
http.createServer(async(req,res)=>{
  res.setHeader('content-type','application/json');
  if(req.method==='GET'&&req.url==='/received') {
    res.end(JSON.stringify(received.slice(-20),null,2));return;
  }
  if(req.method!=='POST'){res.statusCode=405;res.end(JSON.stringify({error:'POST only'}));return;}
  let text='';
  for await(const buf of req){ text+=buf;if(text.length>2e6){res.statusCode=413;res.end('{}');return;} }
  try {
    const value=JSON.parse(text);
    received.push({at:new Date().toISOString(),type:value.type||'unknown',simulated:value.simulated===true,delivery_id:value.delivery_id||null,count:Array.isArray(value.devices)?value.devices.length:0});
    console.log(received[received.length-1]);
    res.statusCode=202;
    res.end(JSON.stringify({accepted:true,note:'Mock ERP recorded receipt only, not a real import.'}));
  }catch {res.statusCode=400;res.end(JSON.stringify({error:'Invalid JSON'}));}
}).listen(port,()=>console.log(`Mock ERP listening on http://localhost:${port}. Use an HTTPS tunnel for Abatement Link.`));
