'use strict';
// Fixed-origin, narrow relay. No administrative credentials or arbitrary URLs.
const fs=require('node:fs'),path=require('node:path'),{Readable,Transform}=require('node:stream'),{pipeline}=require('node:stream/promises');
const BRIDGE='https://lumiaplay-integracao-teste.doublelynx16.chatgpt.site';
const PUBLIC=new Set(['/management/publication','/management/announcements','/management/health','/isolado/nuvem/portal/config']);
const PORTAL=new Set(['/isolado/nuvem/portal/register','/isolado/nuvem/portal/revision','/isolado/nuvem/sync','/isolado/nuvem/pairing/create']);
const ASSETS=/^\/managed\/assets\/(?:serra\.webp|orbita\.webp|wallpapers\/[a-z-]{3,40}\.webp|icon-themes\/[a-z-]{3,25}\/(?:canais|filmes|series|listas|ajustes|avisos)\.svg)$/;
const MEDIA=/^\/api\/media\/[a-f0-9]{32}\.(?:png|jpg|webp|mp4|webm)$/;
const ID=/^[a-zA-Z0-9_-]{1,100}$/,TOKEN=/^[a-f0-9]{64}$/;
const MAC=/^02(?::[0-9A-F]{2}){5}$/,KEY=/^[a-f0-9]{32,64}$/i;
function json(res,status,data){res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(JSON.stringify(data));return true;}
async function bounded(input,max){let total=0,parts=[];for await(const b of input){const c=Buffer.from(b);total+=c.length;if(total>max)throw Error('Limite de tamanho');parts.push(c);}return Buffer.concat(parts).toString('utf8');}
function cleanDevice(raw,token){
 if(!raw||typeof raw!=='object'||Array.isArray(raw))return null;
 if(raw.kind==='pair')return /^[a-f0-9]{32}$/.test(raw.code||'')?{kind:'pair',code:raw.code}:null;
 if(!TOKEN.test(token||'')||!ID.test(raw.device||''))return null;
 if(raw.kind==='ack')return ID.test(raw.command||'')&&typeof raw.ok==='boolean'?{kind:'ack',device:raw.device,command:raw.command,ok:raw.ok}:null;
 if(raw.kind!=='poll')return null;
 const p=raw.appliedPublication;
 const receipt=p&&ID.test(p.id||'')&&Number.isSafeInteger(p.rev)&&p.rev>=0&&Number.isSafeInteger(p.syncAt)&&p.syncAt>=0?{id:p.id,rev:p.rev,syncAt:p.syncAt}:null;
 return {kind:'poll',device:raw.device,version:'V43.6',viewport:/^\d{1,5}x\d{1,5}$/.test(raw.viewport||'')?raw.viewport:'',appliedPublication:receipt};
}
function createManagement({origin,fetcher=global.fetch,qr=async value=>require('qrcode').toDataURL(value,{width:320,margin:2,errorCorrectionLevel:'M'})}){
 const cache=new Map(),inFlight=new Map(),rate=new Map();
 function allowRate(ip,kind,limit){const k=ip+':'+kind,now=Date.now(),r=rate.get(k);if(!r||r.until<=now){if(rate.size>1000)for(const [key,v] of rate)if(v.until<=now)rate.delete(key);if(rate.size>2000)return false;rate.set(k,{n:1,until:now+60000});return true;}if(r.n>=limit)return false;r.n++;return true;}
 async function remote(route,method,body,token){const headers={Accept:'application/json',...(body?{'Content-Type':'application/json'}:{}),...(token?{'X-Lumia-Token':token}:{})};const r=await fetcher(BRIDGE+route,{method,headers,redirect:'error',signal:AbortSignal.timeout(10000),...(body?{body:JSON.stringify(body)}:{})});if(!r.headers.get('content-type')?.includes('application/json'))throw Error('Resposta inválida');if(Number(r.headers.get('content-length'))>512000)throw Error('Limite de tamanho');const data=JSON.parse(await bounded(r.body,512000));return {status:r.status,data};}
 async function publicData(route){const hit=cache.get(route);if(hit&&Date.now()-hit.at<20000)return hit.value;if(inFlight.has(route))return inFlight.get(route);const task=remote(route,'GET').then(v=>{if(v.status===200)cache.set(route,{at:Date.now(),value:v});return v;}).finally(()=>inFlight.delete(route));inFlight.set(route,task);return task;}
 return async function managed(req,res){
  const route=req.url.split('?')[0];
  if(!PUBLIC.has(route)&&!PORTAL.has(route)&&route!=='/management/device'&&!MEDIA.test(route)&&!ASSETS.test(route)&&!['/managed/client.js','/managed/style.css'].includes(route))return false;
  const readOnly=PUBLIC.has(route)||MEDIA.test(route)||ASSETS.test(route)||route.startsWith('/managed/');
  if(readOnly?!['GET','HEAD'].includes(req.method):req.method!=='POST')return json(res,405,{error:'Método não permitido'});
  if(req.headers.origin&&req.headers.origin!==origin||req.headers['sec-fetch-site']==='cross-site'||!readOnly&&req.headers.origin!==origin)return json(res,403,{error:'Origem inválida'});
  try{
   if(route==='/managed/client.js'||route==='/managed/style.css'){
    const file=path.join(__dirname,'managed',route.endsWith('.js')?(fs.existsSync(path.join(__dirname,'managed/client.compat.js'))?'client.compat.js':'client.js'):'style.css'),data=fs.readFileSync(file);
    res.writeHead(200,{'Content-Type':route.endsWith('.js')?'application/javascript; charset=utf-8':'text/css; charset=utf-8','Content-Length':data.length,'Cache-Control':'no-cache','X-Content-Type-Options':'nosniff'});
    res.end(req.method==='HEAD'?undefined:data);return true;
   }
   if(PUBLIC.has(route)){const v=await publicData(route);return json(res,v.status,v.data);}
   if(MEDIA.test(route)||ASSETS.test(route)){
    const upstream=ASSETS.test(route)?'/player/assets/'+route.slice('/managed/assets/'.length):route;
    const range=req.headers.range&&/^bytes=\d*-\d*$/.test(req.headers.range)?req.headers.range:null;
    const r=await fetcher(BRIDGE+upstream,{method:req.method,redirect:'error',headers:{...(range?{Range:range}:{})},signal:AbortSignal.timeout(30000)});
    const mime=(r.headers.get('content-type')||'').split(';')[0];
    const expected=route.endsWith('.svg')?'image/svg+xml':route.endsWith('.png')?'image/png':route.endsWith('.jpg')?'image/jpeg':route.endsWith('.webp')?'image/webp':route.endsWith('.mp4')?'video/mp4':'video/webm';
    if(![200,206].includes(r.status)||mime!==expected||Number(r.headers.get('content-length'))>24*1024*1024){await r.body?.cancel();return json(res,r.status===404?404:502,{error:'Mídia indisponível'});}
    const headers={'Content-Type':mime,'Cache-Control':'public, max-age=300','X-Content-Type-Options':'nosniff'};
    for(const k of ['content-length','content-range','accept-ranges'])if(r.headers.get(k))headers[k]=r.headers.get(k);
    res.writeHead(r.status,headers);if(req.method==='HEAD'){res.end();return true;}
    let bytes=0;const limiter=new Transform({transform(chunk,enc,cb){bytes+=chunk.length;cb(bytes>24*1024*1024?Error('Limite de mídia'):null,chunk);}});
    await pipeline(Readable.fromWeb(r.body),limiter,res);return true;
   }
   if(!String(req.headers['content-type']||'').startsWith('application/json'))return json(res,415,{error:'Formato inválido'});
   const raw=JSON.parse(await bounded(req,4096));const ip=req.socket.remoteAddress||'unknown';
   if(route==='/management/device'){
    const token=String(req.headers['x-lumia-token']||''),body=cleanDevice(raw,token);
    if(!body)return json(res,400,{error:'Solicitação de vínculo inválida'});
    if(!allowRate(ip,body.kind==='pair'?'pair':'device',body.kind==='pair'?12:240))return json(res,429,{error:'Aguarde para tentar novamente'});
    const v=await remote(route,'POST',body,body.kind==='pair'?null:token);return json(res,v.status,v.data);
   }
   if(!raw||!MAC.test(raw.mac_address||'')||!KEY.test(raw.device_key||''))return json(res,400,{error:'Identificação inválida'});
   if(!allowRate(ip,'portal',120))return json(res,429,{error:'Aguarde para tentar novamente'});
   const v=await remote(route,'POST',{mac_address:raw.mac_address,device_key:raw.device_key});
   if(route.endsWith('/create')&&v.status===200&&v.data.success){
    const u=new URL(v.data.pairing_url);if(u.origin!==BRIDGE||u.pathname!=='/portal/'||!/^#token=[a-f0-9]{64}$/.test(u.hash))throw Error('QR inválido');
    v.data.qr_data_url=await qr(u.href);
   }
   return json(res,v.status,v.data);
  }catch(e){if(!res.headersSent)return json(res,503,{error:'Integração ADM temporariamente indisponível'});if(!res.destroyed)res.destroy();return true;}
 };
}
module.exports={createManagement,cleanDevice,BRIDGE};
