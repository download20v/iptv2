'use strict';
const http=require('node:http'), crypto=require('node:crypto'), fs=require('node:fs'), path=require('node:path');
const leagues=require('./leagues.json');
const {createStore,remoteAdapter}=require('./stage-store.cjs'),{createCloud}=require('./stage-cloud.cjs');
const defaults={enabled:true,maxMatches:8,showLogos:true,leagues:leagues.map(x=>x.id)};
const same=(a,b)=>{const x=Buffer.from(a||''),y=Buffer.from(b||'');return x.length===y.length&&crypto.timingSafeEqual(x,y)};
function validate(b){
 if(!b||typeof b.enabled!=='boolean'||typeof b.showLogos!=='boolean'||!Number.isInteger(b.maxMatches)||b.maxMatches<1||b.maxMatches>8||!Array.isArray(b.leagues)||b.leagues.length>leagues.length||!b.leagues.every(x=>leagues.some(l=>l.id===x))||new Set(b.leagues).size!==b.leagues.length)throw Error('Configuração inválida');
 return {enabled:b.enabled,maxMatches:b.maxMatches,showLogos:b.showLogos,leagues:b.leagues};
}
function dateKey(d){return new Date(d.getTime()-10800000).toISOString().slice(0,10).replace(/-/g,'')}
function createStaging({origin,password,loginUser,loginPassword,fetcher=fetch,now=()=>new Date(),stateFile=process.env.STAGE_STATE_FILE||'/tmp/lumiaplay-v41-encrypted.json',remote=null}={}){
 // Explicitly injected credentials isolate automated tests from deployed secrets and databases.
 const fromEnv=password===undefined;
 if(fromEnv){password=process.env.STAGE_PASSWORD;loginUser=loginUser??process.env.STAGE_LOGIN_USER;loginPassword=loginPassword??process.env.STAGE_LOGIN_PASSWORD;}
 if(!password||password.length<16)throw Error('STAGE_PASSWORD obrigatório (mínimo 16 caracteres)');
 let initial=defaults;try{const old=JSON.parse(process.env.STAGE_INITIAL_SPORTS||'null');if(old){initial=validate(old);if(initial.leagues.length===24)initial={...initial,leagues:leagues.map(x=>x.id)}}}catch{}
 const store=createStore({password,file:stateFile,remote:remote||(fromEnv?remoteAdapter(process.env.STAGE_DB_URL,process.env.STAGE_DB_TOKEN):null),initial:{sports:initial,devices:{}}});
 const cloud=createCloud({store,origin});
 async function sportsConfig(){let s=await store.read();return validate(s.sports||defaults)}
 async function readBody(req,max=2*1024*1024){let chunks=[],n=0;for await(const chunk of req){n+=chunk.length;if(n>max)throw Error('Limite excedido');chunks.push(chunk)}return JSON.parse(Buffer.concat(chunks).toString('utf8'))}
 const postAllowed=req=>req.headers.origin===origin&&req.headers['x-lumiaplay-stage']==='v41';

 const cache=new Map(), pending=new Map();let active=0;const queue=[];
 async function bounded(fn){if(active>=4)await new Promise(r=>queue.push(r));else active++;try{return await fn()}finally{if(queue.length)queue.shift()();else active--}}
 async function feed(id,dates,mode){
  const key=id+':'+dates+':'+mode,c=cache.get(key);if(c&&Date.now()-c.at<(c.events.some(e=>e.status?.type?.state==='in')?30000:120000))return c.events;
  if(pending.has(key))return pending.get(key);
  const job=bounded(async()=>{for(const host of ['site.api.espn.com','site.api.espn.com.br']){try{
    const r=await fetcher('https://'+host+'/apis/site/v2/sports/soccer/'+id+'/scoreboard?'+(mode==='upcoming'?'':'dates='+dates.slice(0,8)+'&')+'limit=100',{signal:AbortSignal.timeout(3500),redirect:'error',headers:{Accept:'application/json','User-Agent':'LumiaPlay/41'}});
    if(!r.ok)continue;const d=await r.json();if(!Array.isArray(d.events))continue;
    const events=d.events.filter(e=>e&&typeof e.id==='string'&&!Number.isNaN(Date.parse(e.date))).slice(0,100);
    if(cache.size>=120)cache.delete(cache.keys().next().value);cache.set(key,{at:Date.now(),events});return events;
   }catch{}}
   throw Error('Feed indisponível');
  });pending.set(key,job);try{return await job}finally{pending.delete(key)}
 }
 const json=(res,status,data)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(JSON.stringify(data));return true};
 function html(res,file){res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','X-Frame-Options':'DENY'});res.end(fs.readFileSync(file));return true}
 // STAGE_PASSWORD is the stable storage encryption key; login credentials can be rotated independently.
 if((loginUser!==undefined||loginPassword!==undefined)&&(!loginUser||loginUser.includes(':')||/[\r\n]/.test(loginUser)||!loginPassword||loginPassword.length<12||/[\r\n]/.test(loginPassword)))throw Error('Credenciais de homologação inválidas');
 const auth='Basic '+Buffer.from((loginUser||'lumiaplay')+':'+(loginPassword||password)).toString('base64');
 const handler=async function(req,res){
  try{
   const url=new URL(req.url,origin),p=url.pathname;
   if(p==='/health')return json(res,200,{ok:true,version:'V43.5',environment:'homologacao',cloud:'isolated',storage:store.mode});
   const icons=new Map([['manifest.webmanifest','application/manifest+json'],['icon.svg','image/svg+xml'],['icon-32.png','image/png'],['icon-180.png','image/png'],['icon-192.png','image/png'],['icon-512.png','image/png'],['icon-maskable-512.png','image/png']]);
   const iconName=p.startsWith('/app-icons/')?p.slice('/app-icons/'.length):'';
   if(icons.has(iconName)&&(req.method==='GET'||req.method==='HEAD')){
    const bytes=fs.readFileSync(path.join(__dirname,'app-icons',iconName));
    res.writeHead(200,{'Content-Type':icons.get(iconName),'Content-Length':bytes.length,'Cache-Control':'public, max-age=3600','X-Content-Type-Options':'nosniff'});
    res.end(req.method==='HEAD'?undefined:bytes);return true;
   }
   if(!same(req.headers.authorization,auth)){res.writeHead(401,{'WWW-Authenticate':'Basic realm="LumiaPlay homologacao"','Cache-Control':'no-store'});res.end('Acesso reservado aos proprietarios');return true}
   if(p==='/portal'&&req.method==='GET')return html(res,path.join(__dirname,'portal-stage.html'));
   if(p==='/adm/devices'&&req.method==='GET')return json(res,200,{devices:await cloud.summary(),storage:store.mode});
   if(p==='/adm/backup'&&req.method==='GET'){const backup=await store.export();res.writeHead(200,{'Content-Type':'application/json','Content-Disposition':'attachment; filename="lumiaplay-v41-backup.json"','Cache-Control':'no-store'});res.end(backup);return true}
   if(p==='/adm/backup'&&req.method==='POST'){
    if(!postAllowed(req))return json(res,403,{error:'Origem não autorizada'});
    const b=await readBody(req,16*1024*1024),backup=store.open(JSON.stringify(b));
    const count=await store.mutate(s=>{let n=0;for(const [mac,d] of Object.entries(backup.devices)){if(!s.devices[mac]){s.devices[mac]=d;n+=d.lists.length;continue}if(s.devices[mac].key!==d.key)continue;const ids=new Set(s.devices[mac].lists.map(x=>x.id));for(const l of d.lists)if(!ids.has(l.id)){s.devices[mac].lists.push(l);n++}s.devices[mac].revision++}s.sports=validate(backup.sports||defaults);return n});return json(res,200,{success:true,restored:count});
   }
   if(p.startsWith('/isolated-cloud/')){
    if(req.method!=='POST'||!postAllowed(req))return json(res,403,{error:'Origem não autorizada'});
    try{const b=await readBody(req);if(p.endsWith('/portal/register')){await cloud.register(b);return json(res,200,{success:true})}if(p.endsWith('/pairing/create')){const pair=await cloud.pair(b);try{pair.qr_data_url=await require('qrcode').toDataURL(pair.pairing_url,{width:320,margin:2,errorCorrectionLevel:'M'})}catch{}return json(res,200,pair);}if(p.endsWith('/pairing/submit'))return json(res,200,await cloud.submit(b));if(p.endsWith('/portal/revision'))return json(res,200,{success:true,revision:(await cloud.device(b)).revision});if(p.endsWith('/sync')){const d=await cloud.device(b);return json(res,200,{success:true,revision:d.revision,playlists:d.lists})}return json(res,404,{error:'Rota inválida'});}catch(e){return json(res,400,{error:e.message||'Falha de sincronização'});}
   }
   if(p==='/'&&req.method==='GET'){const compat=path.join(__dirname,'../index.compat.html');return html(res,fs.existsSync(compat)?compat:path.join(__dirname,'../index.html'))}
   if(p==='/adm'&&req.method==='GET')return html(res,path.join(__dirname,'sports-admin.html'));
   if(p==='/sports/config'&&req.method==='GET')return json(res,200,{...await sportsConfig(),available:leagues});
   if(p==='/sports/config'&&req.method==='POST'){
    if(req.headers.origin!==origin||req.headers['x-lumiaplay-admin']!=='sports-v40')return json(res,403,{error:'Origem não autorizada'});
    let body='';for await(const chunk of req){body+=chunk;if(body.length>8192)return json(res,413,{error:'Limite excedido'})}
    let next;try{next=validate(JSON.parse(body))}catch{return json(res,400,{error:'Configuração inválida'})}
    await store.mutate(s=>{s.sports=next});return json(res,200,next);
   }
   if(p==='/sports/today'&&req.method==='GET'){
    const config=await sportsConfig();
    const mode=url.searchParams.get('mode')==='upcoming'?'upcoming':'football';const start=now(),end=new Date(start.getTime()+(mode==='upcoming'?6:0)*86400000),dates=dateKey(start)+'-'+dateKey(end);
    if(!config.enabled||!config.leagues.length)return json(res,200,{matches:[],failed:0,queried:0,dates});
    const selected=leagues.filter(l=>config.leagues.includes(l.id)), results=await Promise.allSettled(selected.map(async l=>(await feed(l.id,dates,mode)).filter(event=>{const key=dateKey(new Date(event.date));return key>=dates.slice(0,8)&&key<=dates.slice(9)}).map(event=>({league:l.name,event}))));
    const failed=results.filter(x=>x.status==='rejected').length;
    if(failed===results.length)return json(res,502,{error:'Calendário indisponível',failed,queried:selected.length,dates});
    const unique=new Map();for(const r of results)if(r.status==='fulfilled')for(const m of r.value)unique.set(m.event.id,m);
    return json(res,200,{matches:[...unique.values()],failed,queried:selected.length,dates});
   }
   if(p==='/sports')return json(res,410,{error:'Use /sports/today'});
   return false;
  }catch{return json(res,500,{error:'Falha na homologação'})}
 }
 handler.getPlaylist=cloud.getPlaylist;return handler;
}
module.exports={createStaging,dateKey,validate};
