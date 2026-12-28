'use strict';
// Disabled unless all three explicit staging settings are supplied. No production credentials are reused.
const crypto=require('node:crypto'),fs=require('node:fs'),path=require('node:path');
const hash=v=>crypto.createHash('sha256').update(v).digest('hex');
const equal=(a,b)=>typeof a==='string'&&typeof b==='string'&&crypto.timingSafeEqual(Buffer.from(hash(a)),Buffer.from(hash(b)));
const token=()=>crypto.randomBytes(32).toString('hex');
const safeId=v=>typeof v==='string'&&/^[a-zA-Z0-9_-]{1,100}$/.test(v)&&!['__proto__','constructor','prototype','toString','valueOf','hasOwnProperty'].includes(v);
const allowedActions=new Set(['stop','sync','refresh']);
const themeNames=['Aurora','Órbita','Original','Escuro','Natal Encantado','Natal Dourado','Réveillon da Cidade','Réveillon Tropical','Floresta Tropical','Lago Alpino','Praia ao Pôr do Sol','Cachoeira','Deserto Rosado','Outono Dourado','Inverno Nevado','Primavera Florida','Galáxia','Lua Cheia','Aurora Boreal','Oceano Profundo','Cidade Noturna','Brasil Tropical','Tecnologia Neon','Ouro & Luz'];
const iconNames=['original','minimalista','cinema','neon','dourado','cristal','colorido','retro','impacto','futurista','natal','reveillon'];
const targets=['Canais','Filmes','Séries','Listas','Ajustes','Avisos'];
const text=(v,max)=>typeof v==='string'?v.slice(0,max):'';
const color=(v,f)=>typeof v==='string'&&/^#[a-f0-9]{6}$/i.test(v)?v:f;
const choose=(v,values,def)=>values.includes(v)?v:def;
function manifest(raw){
 if(!raw||!safeId(raw.id)||!Number.isSafeInteger(raw.rev)||raw.rev<0||!raw.config)throw Error('Manifesto inválido');
 const c=raw.config,v=c.visual||{},a=c.advanced||{},l=c.layout||{},p=a.player||{};
 const menu=(Array.isArray(c.menu)?c.menu:[]).slice(0,6).filter(x=>targets.includes(x.target)&&targets.includes(x.icon)).map(x=>({target:x.target,icon:x.icon,label:text(x.label,22)||x.target,visible:x.visible===true,scale:choose(x.scale,['small','normal','large'],'normal')}));
 if(!menu.some(x=>x.visible)||new Set(menu.map(x=>x.target)).size!==menu.length)throw Error('Menu inválido');
 const seasons=(Array.isArray(a.seasons)?a.seasons:[]).slice(0,24).filter(x=>/^\d{2}-\d{2}$/.test(x.start)&&/^\d{2}-\d{2}$/.test(x.end)&&themeNames.includes(x.theme)&&iconNames.includes(x.icons)).map(x=>({start:x.start,end:x.end,theme:x.theme,icons:x.icons,enabled:x.enabled===true}));
 const lang=choose(a.language,['pt-BR','en','es'],'pt-BR'),translations={};for(const k of ['en','es']){translations[k]={};for(const t of targets)translations[k][t]=text(a.translations?.[k]?.[t],22)||t;}
 const logo=typeof c.logo==='string'&&/^data:image\/(png|jpeg|webp);base64,[a-zA-Z0-9+/=]+$/.test(c.logo)&&c.logo.length<=48000?c.logo:'';
 return {id:raw.id,rev:raw.rev,name:text(raw.name,80),config:{name:text(c.name,25)||'LumiaPlay',logo,theme:choose(c.theme,themeNames,'Original'),accent:color(c.accent,'#32e2f4'),clock:c.clock===true,menu,maintenance:c.maintenance===true,notice:text(c.notice,350),resume:c.resume!==false,autoNext:c.autoNext===true,livePlayer:choose(c.livePlayer,['auto','native','ffmpeg'],'auto'),vodPlayer:choose(c.vodPlayer,['auto','native'],'auto'),liveBuffer:choose(c.liveBuffer,['fast','stable','large'],'stable'),streamFormat:choose(c.streamFormat,['auto','hls','ts'],'auto'),visual:{iconTheme:choose(v.iconTheme,iconNames,'original'),textColor:color(v.textColor,'#ffffff'),buttonColor:color(v.buttonColor,'#283d68'),font:choose(v.font,['original','system','serif'],'original')},layout:{cardSize:choose(l.cardSize,['compact','normal','large'],'normal'),cardShape:choose(l.cardShape,['rounded','square','pill'],'rounded'),cardStyle:choose(l.cardStyle,['glass','solid','outline'],'glass'),footer:choose(l.footer,['home','all','hidden'],'home')},advanced:{language:lang,translations,seasons,position:choose(a.position,['top','center','bottom'],'center'),spacing:choose(a.spacing,['compact','normal','wide'],'normal'),columns:choose(a.columns,['auto','2','3','4'],'auto'),labelPlacement:choose(a.labelPlacement,['original','inside','below'],'original'),player:{accent:color(p.accent,'#32e2f4'),controlSize:choose(p.controlSize,['compact','normal','large'],'normal'),overlay:Number.isFinite(p.overlay)?Math.max(20,Math.min(100,p.overlay)):90,showTitle:p.showTitle!==false,showAudio:p.showAudio!==false,showSkip:p.showSkip!==false,showVideoOptions:p.showVideoOptions!==false,showTimeline:p.showTimeline!==false}}}};
}
function createManagement(env=process.env){
 const secret=env.LUMIA_MANAGEMENT_SECRET,origin=env.LUMIA_MANAGEMENT_PLAYER_ORIGIN,file=env.LUMIA_MANAGEMENT_STATE_FILE;
 const enabled=typeof secret==='string'&&secret.length>=32&&origin&&file;
 let state={publication:null,devices:{},pairs:{},commands:{}};
 if(enabled&&fs.existsSync(file))state=JSON.parse(fs.readFileSync(file,'utf8'));
 const persist=()=>{fs.mkdirSync(path.dirname(file),{recursive:true,mode:0o700});const tmp=file+'.tmp';fs.writeFileSync(tmp,JSON.stringify(state),{mode:0o600});fs.renameSync(tmp,file)};
 function response(res,status,obj){res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(JSON.stringify(obj))}
 async function body(req){if(!String(req.headers['content-type']).startsWith('application/json'))throw Error('Tipo inválido');let bytes=0,parts=[];for await(const chunk of req){bytes+=chunk.length;if(bytes>128000)throw Error('Limite excedido');parts.push(chunk)}return JSON.parse(Buffer.concat(parts).toString('utf8'))}
 function prune(now){for(const [k,p] of Object.entries(state.pairs))if(p.exp<=now)delete state.pairs[k];for(const [k,c] of Object.entries(state.commands))if(c.exp+86400000<now)delete state.commands[k]}
 const adminView=()=>({publication:state.publication&&{id:state.publication.id,rev:state.publication.rev,name:state.publication.name},devices:Object.values(state.devices).map(({digest,...d})=>({...d,online:!d.revoked&&Date.now()-d.seen<90000})),commands:Object.values(state.commands).slice(-100)});
 return async function route(req,res){
  const url=(req.url||'').split('?')[0];if(!url.startsWith('/management/'))return false;
  res.removeHeader('Access-Control-Allow-Origin');res.removeHeader('Access-Control-Allow-Headers');
  if(!enabled){response(res,503,{error:'Integração desativada'});return true;}
  const requestOrigin=req.headers.origin;if(requestOrigin&&requestOrigin!==origin){response(res,403,{error:'Origem recusada'});return true;}
  if(requestOrigin===origin){res.setHeader('Access-Control-Allow-Origin',origin);res.setHeader('Vary','Origin');res.setHeader('Access-Control-Allow-Headers','Content-Type, Authorization');res.setHeader('Access-Control-Allow-Methods','POST, OPTIONS')}
  if(req.method==='OPTIONS'){res.writeHead(204);res.end();return true;}
  if(req.method!=='POST'){response(res,405,{error:'Método inválido'});return true;}
  try{
   const admin=url==='/management/admin',device=url==='/management/device';if(!admin&&!device){response(res,404,{error:'Rota inválida'});return true;}
   const authorization=String(req.headers.authorization||'').replace(/^Bearer /,'');
   if(admin&&!equal(authorization,secret)){response(res,401,{error:'Acesso recusado'});return true;}
   const b=await body(req),now=Date.now();prune(now);
   if(admin){
    if(b.kind==='status'){response(res,200,adminView());return true;}
    if(b.kind==='publish'){state.publication=manifest(b.publication);persist();response(res,200,adminView());return true;}
    if(b.kind==='pair'){if(!safeId(b.device)||Object.keys(state.devices).length>=500||Object.keys(state.pairs).length>=100||state.devices[b.device]&&!state.devices[b.device].revoked){response(res,409,{error:'Dispositivo já vinculado ou limite atingido'});return true;}const code=token();state.pairs[hash(code)]={device:b.device,name:text(b.name,80),exp:now+600000};persist();response(res,201,{code,expires:now+600000});return true;}
    const d=safeId(b.device)&&Object.hasOwn(state.devices,b.device)?state.devices[b.device]:null;if(!d||d.revoked){response(res,404,{error:'Dispositivo não vinculado'});return true;}
    if(b.kind==='block'||b.kind==='unblock'){d.blocked=b.kind==='block';persist();response(res,200,adminView());return true;}
    if(b.kind==='revoke'){d.revoked=true;d.blocked=true;persist();response(res,200,adminView());return true;}
    if(b.kind==='command'&&allowedActions.has(b.action)){if(Object.values(state.commands).filter(c=>c.device===d.id&&c.status==='pending'&&c.exp>now).length>=10){response(res,429,{error:'Limite de comandos pendentes'});return true;}const id=crypto.randomUUID();state.commands[id]={id,device:d.id,action:b.action,created:now,exp:now+300000,status:'pending'};persist();response(res,201,adminView());return true;}
    response(res,400,{error:'Ação inválida'});return true;
   }
   if(b.kind==='pair'){const p=typeof b.code==='string'&&/^[a-f0-9]{64}$/.test(b.code)?state.pairs[hash(b.code)]:null;if(!p||p.exp<=now||state.devices[p.device]&&!state.devices[p.device].revoked){response(res,401,{error:'Código de vínculo inválido ou expirado'});return true;}const credential=token();delete state.pairs[hash(b.code)];state.devices[p.device]={id:p.device,name:p.name,digest:hash(credential),blocked:false,revoked:false,seen:now,version:'',viewport:''};persist();response(res,201,{id:p.device,credential});return true;}
   const d=safeId(b.device)&&Object.hasOwn(state.devices,b.device)?state.devices[b.device]:null;if(!d||d.revoked||!equal(hash(authorization),d.digest)){response(res,401,{error:'Vínculo não autorizado'});return true;}
   if(b.kind==='ack'){const c=safeId(b.command)&&Object.hasOwn(state.commands,b.command)?state.commands[b.command]:null;if(!c||c.device!==d.id||c.exp<=now||c.status!=='pending'){response(res,409,{error:'Comando não disponível'});return true;}c.status=b.ok===true?'applied':'failed';c.finished=now;persist();response(res,200,{ok:true});return true;}
   if(b.kind!=='poll'){response(res,400,{error:'Ação inválida'});return true;}
   d.seen=now;d.version=text(b.version,40);d.viewport=/^\d{1,5}x\d{1,5}$/.test(b.viewport)?b.viewport:'';
   const commands=Object.values(state.commands).filter(c=>c.device===d.id&&c.status==='pending'&&c.exp>now).map(({id,action})=>({id,action}));
   persist();response(res,200,{blocked:d.blocked,publication:state.publication,commands});return true;
  }catch(e){response(res,400,{error:'Solicitação de gerenciamento inválida ou indisponível'});return true;}
 }
}
module.exports={createManagement,manifest};
