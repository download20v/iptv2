'use strict';
const http=require('node:http'), crypto=require('node:crypto'), fs=require('node:fs'), path=require('node:path');
const leagues=require('./leagues.json');
const defaults={enabled:true,maxMatches:8,showLogos:true,leagues:leagues.map(x=>x.id)};
const same=(a,b)=>{const x=Buffer.from(a||''),y=Buffer.from(b||'');return x.length===y.length&&crypto.timingSafeEqual(x,y)};
function validate(b){
 if(!b||typeof b.enabled!=='boolean'||typeof b.showLogos!=='boolean'||!Number.isInteger(b.maxMatches)||b.maxMatches<1||b.maxMatches>8||!Array.isArray(b.leagues)||b.leagues.length>24||!b.leagues.every(x=>leagues.some(l=>l.id===x))||new Set(b.leagues).size!==b.leagues.length)throw Error('Configuração inválida');
 return {enabled:b.enabled,maxMatches:b.maxMatches,showLogos:b.showLogos,leagues:b.leagues};
}
function dateKey(d){return new Date(d.getTime()-10800000).toISOString().slice(0,10).replace(/-/g,'')}
function createStaging({origin,password=process.env.STAGE_PASSWORD,fetcher=fetch,now=()=>new Date(),stateFile=process.env.STAGE_STATE_FILE||'/tmp/lumiaplay-v40-sports.json'}={}){
 if(!password||password.length<16)throw Error('STAGE_PASSWORD obrigatório (mínimo 16 caracteres)');
 let config=defaults;try{config=validate(JSON.parse(fs.readFileSync(stateFile,'utf8')))}catch{}
 const cache=new Map(), pending=new Map();let active=0;const queue=[];
 async function bounded(fn){if(active>=4)await new Promise(r=>queue.push(r));else active++;try{return await fn()}finally{if(queue.length)queue.shift()();else active--}}
 async function feed(id,dates,mode){
  const key=id+':'+dates+':'+mode,c=cache.get(key);if(c&&Date.now()-c.at<120000)return c.events;
  if(pending.has(key))return pending.get(key);
  const job=bounded(async()=>{for(const host of ['site.api.espn.com','site.api.espn.com.br']){try{
    const r=await fetcher('https://'+host+'/apis/site/v2/sports/soccer/'+id+'/scoreboard?'+(mode==='upcoming'?'':'dates='+dates.slice(0,8)+'&')+'limit=100',{signal:AbortSignal.timeout(4500),redirect:'error',headers:{Accept:'application/json','User-Agent':'LumiaPlay/40'}});
    if(!r.ok)continue;const d=await r.json();if(!Array.isArray(d.events))continue;
    const events=d.events.filter(e=>e&&typeof e.id==='string'&&!Number.isNaN(Date.parse(e.date))).slice(0,100);
    if(cache.size>=120)cache.delete(cache.keys().next().value);cache.set(key,{at:Date.now(),events});return events;
   }catch{}}
   throw Error('Feed indisponível');
  });pending.set(key,job);try{return await job}finally{pending.delete(key)}
 }
 const json=(res,status,data)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(JSON.stringify(data));return true};
 function html(res,file){res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','X-Frame-Options':'DENY'});res.end(fs.readFileSync(file));return true}
 const auth='Basic '+Buffer.from('lumiaplay:'+password).toString('base64');
 return async function handler(req,res){
  try{
   const url=new URL(req.url,origin),p=url.pathname;
   if(p==='/health')return json(res,200,{ok:true,version:'V40.2',environment:'homologacao',cloud:'isolated'});
   if(!same(req.headers.authorization,auth)){res.writeHead(401,{'WWW-Authenticate':'Basic realm="LumiaPlay homologacao"','Cache-Control':'no-store'});res.end('Acesso reservado aos proprietarios');return true}
   if(p.startsWith('/isolated-cloud')||p==='/cloud')return json(res,403,{error:'Nuvem de produção isolada'});
   if(p==='/'&&req.method==='GET')return html(res,path.join(__dirname,'../index.html'));
   if(p==='/adm'&&req.method==='GET')return html(res,path.join(__dirname,'sports-admin.html'));
   if(p==='/sports/config'&&req.method==='GET')return json(res,200,{...config,available:leagues});
   if(p==='/sports/config'&&req.method==='POST'){
    if(req.headers.origin!==origin||req.headers['x-lumiaplay-admin']!=='sports-v40')return json(res,403,{error:'Origem não autorizada'});
    let body='';for await(const chunk of req){body+=chunk;if(body.length>8192)return json(res,413,{error:'Limite excedido'})}
    let next;try{next=validate(JSON.parse(body))}catch{return json(res,400,{error:'Configuração inválida'})}
    fs.writeFileSync(stateFile+'.tmp',JSON.stringify(next),{mode:0o600});fs.renameSync(stateFile+'.tmp',stateFile);config=next;return json(res,200,config);
   }
   if(p==='/sports/today'&&req.method==='GET'){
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
}
module.exports={createStaging,dateKey,validate};
