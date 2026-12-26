const http=require('http'),https=require('https'),dns=require('dns').promises,crypto=require('crypto'),ipaddr=require('ipaddr.js');
const {config,authorize,gate}=require('./lib/security.cjs');
const {isHlsCatalogText,isCatalogHeader,createCatalogValidator,rewriteCatalog}=require('./lib/m3u.cjs');
const {normalizeEpisodes}=require('./lib/series.cjs');
const renewal=require('./lib/renewal.cjs'),renewalKey=renewal.loadKey(process.env.PLAYLIST_RENEWAL_KEY);
const api=process.env.SUPABASE_API_URL||'https://becjnlcjrodcznucnaeg.supabase.co/functions/v1/galaxstream-api', apiKey=process.env.SUPABASE_PUBLISHABLE_KEY||'sb_publishable_xKGmWjayJ1aYXhb1YK15Gw_vOJCnCpN';
const requestGate=gate(config.maxRequests),importGate=gate(config.maxImports);
const origin=config.origin,sessions=new Map(),limits=new Map();let active=0,converting=0;
const {spawn}=require('child_process'),mediaRuntime=require('./lib/media-runtime.cjs');
let staticFFmpeg=null;try{staticFFmpeg=require('ffmpeg-static');}catch(_){}
const ffmpegPath=mediaRuntime.findFFmpeg([process.env.FFMPEG_PATH,staticFFmpeg,'ffmpeg']);
console.info('IPTV FFmpeg H264/AAC available:',!!ffmpegPath);
function publicIP(ip){try{return ipaddr.process(ip).range()==='unicast'}catch{return false}}
async function target(raw){const u=new URL(raw);if(!['http:','https:'].includes(u.protocol)||u.username||u.password||u.hash)throw Error('URL inválida');const host=u.hostname.replace(/^\[|\]$/g,'');let ips;try{ips=await dns.lookup(host,{all:true});}catch(first){if(!['ENOTFOUND','EAI_AGAIN'].includes(first.code))throw first;for(const server of ['1.1.1.1','8.8.8.8']){try{const resolver=new (require('dns').Resolver)();resolver.setServers([server]);const [v4,v6]=await Promise.all([resolver.resolve4(host).catch(()=>[]),resolver.resolve6(host).catch(()=>[])]);ips=[...v4.map(address=>({address,family:4})),...v6.map(address=>({address,family:6}))];if(ips.length)break;}catch(_){}}if(!ips?.length)throw first;}if(!ips.length||ips.some(x=>!publicIP(x.address)))throw Error('Destino não permitido');return {u,ip:ips.find(x=>x.family===4)||ips[0]}}
const catalogAccept='application/vnd.apple.mpegurl, application/x-mpegURL, text/plain, */*';
async function upstream(raw,range,signal,accept){const {u,ip}=await target(raw);return new Promise((resolve,reject)=>{const req=(u.protocol==='https:'?https:http).get(u,{signal,family:ip.family,autoSelectFamily:false,lookup:(h,o,cb)=>o.all?cb(null,[ip]):cb(null,ip.address,ip.family),headers:{'User-Agent':'LumiaPlay/1.0',...(accept?{Accept:accept}:{}),...(range?{Range:range}:{})}},res=>resolve({req,res,u}));req.setTimeout(20000,()=>req.destroy(Error('Timeout')));req.on('error',reject)})}
async function follow(raw,range,signal,accept){for(let i=0;i<5;i++){const x=await upstream(raw,range,signal,accept);if(x.res.statusCode>=300&&x.res.statusCode<400&&x.res.headers.location){raw=new URL(x.res.headers.location,x.u).href;x.res.destroy();continue}return x}throw Error('Redirecionamentos excessivos')}
async function read(stream,max){let n=0,parts=[];for await(const chunk of stream){const c=Buffer.isBuffer(chunk)?chunk:Buffer.from(chunk);n+=c.length;if(n>max){if(typeof stream.destroy==='function')stream.destroy();throw Error('Limite excedido')}parts.push(c)}return Buffer.concat(parts).toString('utf8')}
function detectMediaBytes(prefix){const b=prefix||Buffer.alloc(0);const t=b.toString('utf8',0,Math.min(b.length,512)).replace(/^\uFEFF/,'').trimStart();if(/^#EXTM3U\b/i.test(t))return 'm3u8';if(/^<\?xml[\s\S]*?<MPD\b|^<MPD\b/i.test(t))return 'mpd';if(/^(?:<!doctype\s+html|<html\b|<head\b|<body\b|\{|\[\s*\{)/i.test(t))return 'document';if(b.length>=3&&b.toString('ascii',0,3)==='FLV')return 'flv';if(b.length>=8&&['ftyp','styp','moof'].includes(b.toString('ascii',4,8)))return 'mp4';if(b.length>=4&&b[0]===0x1a&&b[1]===0x45&&b[2]===0xdf&&b[3]===0xa3)return 'mkv';for(const stride of [188,192,204]){for(let off=0;off<Math.min(stride,b.length);off++){if(b[off]===0x47&&b[off+stride]===0x47&&b[off+2*stride]===0x47)return 'mpegts';}}return null;}
async function peekMedia(stream){const iterator=stream[Symbol.asyncIterator]();let chunks=[],size=0,done=false;while(size<4096){const first=await iterator.next();if(first.done){done=true;break;}const chunk=Buffer.from(first.value);chunks.push(chunk);size+=chunk.length;if(detectMediaBytes(Buffer.concat(chunks, size)))break;}const prefix=Buffer.concat(chunks,size);const payload=require('stream').Readable.from((async function*(){try{for(const chunk of chunks)yield chunk;while(!done){const item=await iterator.next();if(item.done)break;yield item.value;}}finally{if(!stream.destroyed)stream.destroy();}})());return {prefix,payload};}
function convertLive(input,res,session,key,format){
 if(!ffmpegPath){input.destroy();return json(res,503,{error:'FFmpeg indisponível neste servidor'});}
 if(converting>=1){input.destroy();session.failures.set(key,{status:429,message:'Conversor ocupado (HTTP 429)',at:Date.now()});return json(res,429,{error:'Conversor ocupado. Tente novamente.'});}
 converting++;let ended=false,started=false,stderr='',startTimer,limitTimer;
 let child;try{child=spawn(ffmpegPath,mediaRuntime.ffmpegArgs(format),{stdio:['pipe','pipe','pipe']});}
 catch(_){converting--;input.destroy();return json(res,503,{error:'FFmpeg: não foi possível iniciar o conversor'});}

 const cleanup=()=>{if(ended)return;ended=true;clearTimeout(startTimer);clearTimeout(limitTimer);input.unpipe(child.stdin);input.destroy();child.stdin.destroy();if(child.exitCode===null&&child.signalCode===null)child.kill('SIGKILL');};
 const fail=message=>{if(ended)return;session.failures.set(key,{status:502,message,at:Date.now()});console.warn('IPTV conversion failure:',message);if(!res.headersSent&&!res.destroyed)json(res,502,{error:message});else if(!res.destroyed)res.destroy();cleanup();};
 startTimer=setTimeout(()=>fail('FFmpeg: tempo de conversão inicial excedido'),30000);limitTimer=setTimeout(()=>fail('FFmpeg: limite de 15 minutos do modo experimental'),900000);
 res.on('close',cleanup);child.stderr.on('data',b=>{stderr=(stderr+b.toString('utf8')).slice(-8192);});child.on('error',()=>fail('FFmpeg: não foi possível iniciar o conversor'));
 child.on('close',(code,signal)=>{converting--;if(!ended){if(!started)fail(mediaRuntime.ffmpegFailure(stderr,code,signal));else if(code!==0)fail(mediaRuntime.ffmpegFailure(stderr,code,signal));else{res.end();cleanup();}}});
 child.stdin.on('error',e=>{if(!ended&&e.code!=='EPIPE')fail('FFmpeg: falha na entrada do conversor');});input.on('error',()=>fail('FFmpeg: transmissão de entrada interrompida'));
 child.stdout.on('error',()=>fail('FFmpeg: erro no fluxo de saída'));
 child.stdout.once('data',chunk=>{if(ended)return;started=true;clearTimeout(startTimer);res.writeHead(200,{'Content-Type':'video/mp2t'});if(!res.write(chunk)){child.stdout.pause();res.once('drain',()=>child.stdout.resume());}child.stdout.pipe(res,{end:false});console.info('IPTV FFmpeg: conversion started');});input.pipe(child.stdin);
}
const fs=require('fs');
const vendorFiles=mediaRuntime.vendorMap(__dirname);
function serveVendor(req,res,route){
 const file=vendorFiles.get(route);
 if(!file)return json(res,503,{error:'Biblioteca indisponível'});
 res.writeHead(200,{'Content-Type':'application/javascript; charset=utf-8','Cache-Control':'public, max-age=86400','X-Content-Type-Options':'nosniff'});
 const stream=fs.createReadStream(file);stream.on('error',()=>res.destroy());res.on('close',()=>stream.destroy());stream.pipe(res);
}
console.info('IPTV vendor libraries:',[...vendorFiles].map(([route,file])=>route+':'+!!file).join(' '));
function json(res,status,obj){res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(obj))}
function streamKind(raw){try{const p=new URL(raw).pathname;if(/\/(series|serie|tvshows?)\//i.test(p))return '&kind=series';if(/\/(movie|movies|filmes?|vod)\//i.test(p))return '&kind=filmes';if(/\/live\//i.test(p))return '&kind=canais';}catch(_){}return '';}
function xcBase(raw){const u=new URL(raw);if(!['http:','https:'].includes(u.protocol)||u.username||u.password)throw Error('URL inválida');u.search='';u.hash='';u.pathname=u.pathname.replace(/\/(get|player_api|xmltv)\.php$/i,'').replace(/\/+$/,'')+'/';return u;}
function xcEndpoint(base,credentials,action,extra={}){const u=new URL('player_api.php',base);u.search=new URLSearchParams({username:credentials.user,password:credentials.pass,...(action?{action}:{}),...extra});return u;}
async function xcJson(u){const x=await follow(u.href,undefined,undefined,'application/json');if(x.res.statusCode!==200){const status=x.res.statusCode;x.res.destroy();throw Error('Fornecedor retornou HTTP '+status);}return JSON.parse(await read(x.res,20*1024*1024));}
function xcStream(base,b,kind,id,ext){if(!/^\d+$/.test(String(id)))return null;const extension=String(ext||'').toLowerCase();if(!/^[a-z0-9]{1,8}$/.test(extension))return null;return new URL(kind+'/'+encodeURIComponent(b.user)+'/'+encodeURIComponent(b.pass)+'/'+id+'.'+extension,base).href;}
function formatHint(raw){const u=new URL(raw),p=u.pathname.toLowerCase(),f=(u.searchParams.get('format')||u.searchParams.get('output')||'').toLowerCase();if(/\.m3u8?$/.test(p)||['hls','m3u8'].includes(f))return 'm3u8';if(/\.mpd$/.test(p)||f==='mpd')return 'mpd';if(/\.flv$/.test(p)||f==='flv')return 'flv';if(/\.(mp4|m4v|mkv|webm|mov|avi|mp3|aac|m4a|ogg|ogv)$/.test(p))return p.split('.').pop();if(/\.ts$/.test(p)||['ts','mpegts'].includes(f)||/\/live\/[^/]+\/[^/]+\/\d+$/.test(p))return 'mpegts';return 'auto';}
function requestedOutputs(u){const f=u.searchParams.get('output');return /\/get\.php$/i.test(u.pathname)&&['ts','mpegts','hls','m3u8'].includes(f)?[...new Set([f,'m3u8','hls','ts','mpegts'])]:[null];}
function streamMime(ct){return /mpegurl/i.test(ct)?'m3u8':/dash\+xml/i.test(ct)?'mpd':/mp2t|mpegts/i.test(ct)?'mpegts':/flv/i.test(ct)?'flv':/video\/mp4|audio\/mp4/i.test(ct)?'mp4':/video\/webm/i.test(ct)?'webm':/matroska/i.test(ct)?'mkv':/audio\/mpeg/i.test(ct)?'mp3':/audio\/aac/i.test(ct)?'aac':null;}
function hlsManifest(raw,s,base){const rewrite=v=>{if(v.startsWith('data:'))return v;const u=new URL(v,base);if(!['http:','https:'].includes(u.protocol)||u.username||u.password||u.hash)throw Error('URL inválida');return link(s,u.href);};return raw.replace(/^\uFEFF/,'').split(/\r?\n/).map(l=>{const v=l.trim();return v.startsWith('#')?v.replace(/\bURI="([^"]+)"/g,(_,x)=>'URI="'+rewrite(x)+'"'):v?rewrite(v):'';}).join('\n');}
const proxyOrigin=config.proxyOrigin;
function proxied(s,url){return proxyOrigin+link(s,url)+'?format='+formatHint(url)+streamKind(url);}
function m3uValue(v){return String(v??'').replace(/[\r\n\x00-\x1f]/g,' ').replace(/"/g,"'").slice(0,1500);}
function m3uEntry(title,group,logo,id,url){return ['#EXTINF:-1 tvg-id="'+m3uValue(id)+'" tvg-logo="'+m3uValue(logo)+'" group-title="'+m3uValue(group)+'",'+m3uValue(title),url];}
function accountSummary(data,now=Date.now()){const info=data?.user_info;if(!info||String(info.auth)!=='1')return {authorized:false,status:'unauthorized'};const status=String(info.status||'').toLowerCase();const expiry=Number(info.exp_date);const expiresAt=Number.isFinite(expiry)&&expiry>0?expiry*1000:null;const numberOrNull=v=>v!==null&&v!==undefined&&v!==''&&Number.isFinite(Number(v))&&Number(v)>=0?Number(v):null;return {authorized:(!status||status==='active')&&(!expiresAt||expiresAt>now),status:expiresAt&&expiresAt<=now?'expired':(['active','expired','disabled','banned'].includes(status)?status:status?'unknown':'active'),expiresAt,activeConnections:numberOrNull(info.active_cons),maxConnections:numberOrNull(info.max_connections),formats:Array.isArray(info.allowed_output_formats)?info.allowed_output_formats.filter(f=>['ts','mpegts','hls','m3u8'].includes(f)):[]};}
async function xcCatalog(base,b,s){
 const auth=await xcJson(xcEndpoint(base,b));if(!accountSummary(auth).authorized)throw Error('Conta XC não autorizada');
 const out=['#EXTM3U'],warnings=[];let count=0;
 s.series=new Map();s.xc={base:base.href,user:b.user,pass:b.pass};
 for(const [action,kind,defaultGroup] of [['get_live_streams','live','CANAIS'],['get_vod_streams','movie','FILMES'],['get_series','series','SÉRIES']]){
  try{const categories=await xcJson(xcEndpoint(base,b,kind==='live'?'get_live_categories':kind==='movie'?'get_vod_categories':'get_series_categories'));if(!Array.isArray(categories))throw Error('Catálogo inválido');const names=new Map((Array.isArray(categories)?categories:[]).map(v=>[String(v.category_id),v.category_name]));const items=await xcJson(xcEndpoint(base,b,action));if(!Array.isArray(items))throw Error('Catálogo inválido');
   for(const item of items){if(count>=Math.min(config.maxLinks,100000))throw Error('Limite de itens do catálogo excedido');const id=kind==='series'?item.series_id:item.stream_id;if(!/^\d+$/.test(String(id)))throw Error('Catálogo parcial');let address;
    if(kind==='series'){const key=crypto.createHash('sha256').update('series:'+id).digest('hex').slice(0,48);s.series.set(key,{id:String(id),name:item.name,group:names.get(String(item.category_id))||defaultGroup,logo:item.cover});address=proxyOrigin+'/series/'+s.id+'/'+key+'?kind=series&catalog=1';}
    else {const url=xcStream(base,b,kind,id,kind==='live'?'ts':item.container_extension||'mp4');if(!url)throw Error('Catálogo parcial');address=proxied(s,url);}
    out.push(...m3uEntry(item.name||defaultGroup,names.get(String(item.category_id))||defaultGroup,item.stream_icon||item.cover,item.epg_channel_id||'',address));count++;
   }
  }catch(e){if(/^Fornecedor retornou HTTP (401|403|429)$/.test(e.message)||e.message==='Limite de itens do catálogo excedido'||e.message==='Limite de links')throw e;warnings.push(defaultGroup);}
 }
 if(warnings.length)throw Error('Catálogo parcial: fornecedor não disponibilizou todas as seções');
 if(!count)throw Error('Conta XC sem catálogo disponível');
 return {playlist:out.join('\n'),itemCount:count,warnings};
}
async function registerCloudCatalog(input,session,maxItems=Math.min(config.maxLinks,100000),maxBytes=config.maxCatalog){
 const decoder=new TextDecoder();let buffer='',bytes=0,hls=false,iptv=false;
 const validator=createCatalogValidator({maxItems,collect:false,rewrite:v=>{link(session,v);return v;}});
 function line(v){if(isHlsCatalogText(v))hls=true;if(/^\s*#EXTINF:\s*(?:-1|0)(?=[\s,])|^\s*#EXTINF:.*(?:tvg-id|tvg-name|group-title)\s*=/i.test(v))iptv=true;validator.consume(v);}
 for await(const chunk of input){const data=Buffer.from(chunk);bytes+=data.length;if(bytes>maxBytes)throw Error('Limite de leitura do catálogo');buffer+=decoder.decode(data,{stream:true});const lines=buffer.split(/\r\n|\n|\r/);buffer=lines.pop();for(const v of lines)line(v);if(buffer.length>1024*1024)throw Error('Linha de catálogo inválida');}
 buffer+=decoder.decode();if(buffer)line(buffer);
 if(hls&&!iptv)throw Error('Manifesto HLS não é um catálogo completo');
 const result=validator.finish();return {items:result.itemCount,limited:false};
}
function reapSessions(){for(const [k,s] of sessions)if(s.exp<Date.now()&&!s.active)sessions.delete(k);}
function saveSession(s){reapSessions();if(sessions.size>=config.maxSessions)throw Error("Limite de sessões");sessions.set(s.id,s)}
function token(){return crypto.randomBytes(24).toString('hex')}
function link(s,url){const k=crypto.createHash('sha256').update(url).digest('hex').slice(0,48);if(url.length>4096)throw Error('URL inválida');if(!s.links.has(k)&&s.links.size>=config.maxLinks)throw Error('Limite de links');s.links.set(k,url);return '/stream/'+s.id+'/'+k}
setInterval(()=>{reapSessions();limits.clear()},60000).unref();
http.createServer(async(req,res)=>{res.setHeader('Access-Control-Allow-Origin',origin);res.setHeader('Access-Control-Allow-Headers','Content-Type, Range');res.setHeader('Access-Control-Expose-Headers','Content-Range, Accept-Ranges, Content-Length');res.setHeader('Cache-Control','no-store');if(req.method==='OPTIONS'){res.writeHead(204,{'Access-Control-Allow-Methods':'GET, POST, OPTIONS'});return res.end()}const path=req.url.split('?')[0];res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Referrer-Policy','no-referrer');const releaseRequest=requestGate();if(!releaseRequest)return json(res,429,{error:'Servidor ocupado'});res.once('close',releaseRequest);let stage='request',streamSession=null,streamKey=null;if(req.method==='GET'&&vendorFiles.has(path))return serveVendor(req,res,path);if(path==='/health')return json(res,200,{ok:true,ffmpeg:!!ffmpegPath,mpegts:!!vendorFiles.get('/vendor/mpegts-1.8.0.js'),hls:!!vendorFiles.get('/vendor/hls-1.7.4.js'),dash:!!vendorFiles.get('/vendor/dash-4.7.4.js'),renewal:!!renewalKey});if(path==='/sports'&&req.method==='GET'){const q=new URL(req.url,'http://localhost').searchParams;const league=q.get('league'),dates=q.get('dates');if(!['bra.1','bra.2','bra.copa_do_brasil','conmebol.libertadores','conmebol.sudamericana','uefa.champions','uefa.europa','eng.1','esp.1','ita.1','ger.1','fra.1','por.1','fifa.world'].includes(league)||!/^\d{8}-\d{8}$/.test(dates||''))return json(res,400,{error:'Consulta inválida'});for(const host of ['site.api.espn.com','site.api.espn.com.br']){try{const response=await fetch('https://'+host+'/apis/site/v2/sports/soccer/'+league+'/scoreboard?dates='+dates+'&limit=100',{signal:AbortSignal.timeout(12000),redirect:'error',headers:{Accept:'application/json','User-Agent':'Mozilla/5.0'}});if(!response.ok){console.warn('Sports HTTP',host,response.status);continue}const data=JSON.parse(await read(response.body,2*1024*1024));if(!Array.isArray(data.events))throw Error('Invalid scoreboard');return json(res,200,{events:data.events})}catch(e){console.warn('Sports failure',host,e.cause?.code||e.name)}}return json(res,502,{error:'Calendário indisponível'})}let releaseImport;try{
if(req.method==='POST'&&['/xc','/m3u','/renew','/xc/check','/epg','/cloud'].includes(path)){reapSessions();releaseImport=importGate();if(!releaseImport)return json(res,429,{error:'Importações ocupadas'});}
if(path==='/xc/check'&&req.method==='POST'){
if(req.headers.origin!==origin)return json(res,403,{error:'Origem inválida'});
const ip=req.socket.remoteAddress,n=(limits.get(ip)||0)+1;limits.set(ip,n);if(n>20||limits.size>4096)return json(res,429,{error:'Limite temporário'});
const b=JSON.parse(await read(req,8192));if(path!=='/cloud'&&!await authorize(b,api,apiKey))return json(res,401,{error:"Dispositivo não autorizado"});if(!b.server||!b.user||!b.pass)throw Error('Credenciais necessárias');
const base=xcBase(b.server);const data=await xcJson(xcEndpoint(base,b));return json(res,200,accountSummary(data));
}
if(path==='/epg'&&req.method==='POST'){
if(req.headers.origin!==origin)return json(res,403,{error:'Origem inválida'});
const ip=req.socket.remoteAddress,n=(limits.get(ip)||0)+1;limits.set(ip,n);if(n>20||limits.size>4096)return json(res,429,{error:'Limite temporário'});
const b=JSON.parse(await read(req,8192));if(path!=='/cloud'&&!await authorize(b,api,apiKey))return json(res,401,{error:"Dispositivo não autorizado"});let u;if(b.url){u=new URL(b.url);}else{if(!b.server||!b.user||!b.pass)throw Error('Credenciais necessárias');const base=new URL(b.server);if(base.username||base.password)throw Error('URL inválida');base.search='';base.hash='';base.pathname=base.pathname.replace(/\/(get|player_api|xmltv)\.php$/i,'').replace(/\/+$/,'')+'/xmltv.php';base.search=new URLSearchParams({username:b.user,password:b.pass});u=base;}
const x=await follow(u.href);if(x.res.statusCode!==200){const status=x.res.statusCode;x.res.destroy();throw Error('Fornecedor retornou HTTP '+status);}
let input=x.res;if(/gzip/i.test(x.res.headers['content-encoding']||'')||/\.gz$/i.test(x.u.pathname)){const gunzip=require('zlib').createGunzip();x.res.on('error',e=>gunzip.destroy(e));x.res.pipe(gunzip);gunzip.on('close',()=>x.res.destroy());input=gunzip;}
const xml=await read(input,20*1024*1024);if(!/<tv(?:\s|>)/i.test(xml)||/<!ENTITY\s/i.test(xml))return json(res,422,{error:'Guia XMLTV inválido'});
res.writeHead(200,{'Content-Type':'application/xml; charset=utf-8'});return res.end(xml);
}
if(path==='/cloud'&&req.method==='POST'){stage='cloud-auth';
if(req.headers.origin!==origin)return json(res,403,{error:'Origem inválida'});
const ip=req.socket.remoteAddress,n=(limits.get(ip)||0)+1;limits.set(ip,n);if(n>20||limits.size>4096||sessions.size>=config.maxSessions)return json(res,429,{error:'Limite temporário'});
const b=JSON.parse(await read(req,8192));if(path!=='/cloud'&&!await authorize(b,api,apiKey))return json(res,401,{error:"Dispositivo não autorizado"});if(!b.mac_address||!b.device_key||!b.playlist_id)return json(res,400,{error:'Identificação necessária'});

const headers={'Content-Type':'application/json',apikey:apiKey};
const auth={mac_address:b.mac_address,device_key:b.device_key};
const response=await fetch(api+'/sync',{method:'POST',headers,body:JSON.stringify(auth),redirect:'error',signal:AbortSignal.timeout(30000)});
if(!response.ok)return json(res,[401,403,429].includes(response.status)?response.status:502,{error:'Falha na autorização da nuvem (HTTP '+response.status+')'});
const data=JSON.parse(await read(response.body,config.maxCatalog));
const p=data.success&&Array.isArray(data.playlists)&&data.playlists.find(v=>String(v.id)===String(b.playlist_id));
if(!p||typeof p.payload!=='string')return json(res,403,{error:'Lista não autorizada'});
let raw=p.payload;stage='cloud-catalog';
const session={id:token(),createdAt:Date.now(),links:new Map(),exp:Date.now()+config.ttl,active:0};
let input;
if(raw.startsWith('#GALAXSTREAM_SOURCE:')){stage='cloud-source-request';const q=await fetch(api+'/playlists/stream',{method:'POST',headers,body:JSON.stringify({...auth,playlist_id:String(p.id)}),redirect:'error',signal:AbortSignal.timeout(90000)});if(!q.ok)return json(res,[401,403,429].includes(q.status)?q.status:502,{error:'Catálogo da nuvem indisponível (HTTP '+q.status+')'});if(!q.body)throw Error('Corpo do catálogo indisponível');input=q.body;}
else if(/^https?:\/\//i.test(raw)){stage='cloud-provider-request';const q=await follow(raw);if(q.res.statusCode!==200){const status=q.res.statusCode;q.res.destroy();return json(res,[401,403,429].includes(status)?status:502,{error:'Fornecedor retornou HTTP '+status});}input=q.res;}
else{input=[Buffer.from(raw)];}
stage='cloud-catalog-read';const registered=await registerCloudCatalog(input,session);
saveSession(session);console.info('IPTV cloud catalog registered:',registered.items,'limited:',registered.limited);return json(res,200,{session:session.id,items:registered.items,limited:registered.limited});
}
if(['/xc','/m3u','/renew'].includes(path)&&req.method==='POST'){if(req.headers.origin!==origin)return json(res,403,{error:'Origem inválida'});const ip=req.socket.remoteAddress;const n=(limits.get(ip)||0)+1;limits.set(ip,n);if(n>20||limits.size>4096||sessions.size>=config.maxSessions)return json(res,429,{error:'Limite temporário'});const auth=JSON.parse(await read(req,16384));if(!await authorize(auth,api,apiKey))return json(res,401,{error:'Dispositivo não autorizado'});
let b=auth,kind=path;
if(path==='/renew'){
 if(!renewalKey)return json(res,503,{error:'Renovação automática não configurada no servidor'});
 const source=renewal.open(renewalKey,auth,auth.renewal);
 if(!source)return json(res,401,{error:'Referência de renovação inválida ou expirada. Renove a lista manualmente.'});
 kind='/'+source.kind;b={...source,output:['ts','mpegts','hls','m3u8'].includes(auth.output)?auth.output:source.output};
}
let refreshRef=null;
if(renewalKey)try{refreshRef=renewal.seal(renewalKey,auth,kind.slice(1),{...b,server:b.server||process.env.XC_FIXED_SERVER});}catch(_){console.warn('IPTV: referência automática indisponível para esta lista');}
const reply=data=>json(res,200,{...data,...(refreshRef?{renewal:refreshRef}:{})});
 let u,base,credentials;
 stage=kind==='/m3u'?'m3u-catalog-request':'xc-catalog-request';
 if(kind==='/m3u'){
  u=new URL(b.url);
  if(/\/get\.php$/i.test(u.pathname)){
   const user=u.searchParams.get('username'),pass=u.searchParams.get('password');
   if(user&&pass){base=xcBase(u.href);credentials={user,pass};}
  }
 }else{
  base=xcBase(b.server||process.env.XC_FIXED_SERVER||'');if(!b.user||!b.pass)throw Error('Credenciais necessárias');
  credentials=b;u=new URL('get.php',base);
  u.search=new URLSearchParams({username:b.user,password:b.pass,type:'m3u_plus',output:['ts','mpegts','hls','m3u8'].includes(b.output)?b.output:'m3u8'});
 }
 let raw='',lastError,finalUrl=u.href,directFormat=null;
 for(const format of requestedOutputs(u)){
  try{
   if(format)u.searchParams.set('output',format);
   const x=await follow(u.href,undefined,undefined,catalogAccept);
   if(x.res.statusCode!==200){const status=x.res.statusCode;x.res.destroy();throw Error('Fornecedor retornou HTTP '+status);}
   finalUrl=x.u.href;const mime=streamMime(x.res.headers['content-type']||'');
   let input=x.res;
   if(/gzip/i.test(x.res.headers['content-encoding']||'')||/\.gz$/i.test(x.u.pathname)){
    const gunzip=require('zlib').createGunzip();x.res.on('error',e=>gunzip.destroy(e));x.res.pipe(gunzip);gunzip.on('close',()=>x.res.destroy());input=gunzip;
   }
   if(mime&&mime!=='m3u8'){
    const peek=await peekMedia(input),observed=detectMediaBytes(peek.prefix);input=peek.payload;
    // Content-Type alone can be wrong. Inspect bytes before collapsing to one stream.
    if(observed!=='m3u8'&&!isCatalogHeader(peek.prefix.toString('utf8'))){
     input.destroy();x.res.destroy();
     if(credentials||/\/get\.php$/i.test(u.pathname))throw Error('Lista inválida');
     if(observed==='document'||!observed&&!peek.prefix.some(b=>b===0||b>127))throw Error('Lista inválida');
     directFormat=observed||mime;lastError=null;break;
    }
   }
   raw=(await read(input,config.maxCatalog)).replace(/^\uFEFF/,'');
   if(!isCatalogHeader(raw))throw Error('Lista inválida');
   // get.php must return a catalog, not a single HLS media/master manifest.
   if(isHlsCatalogText(raw)&&(credentials||/\/get\.php$/i.test(u.pathname)))throw Error('Lista inválida');
   lastError=null;break;
  }catch(e){lastError=e;if(!/^Fornecedor retornou HTTP (400|404|415|422)$/.test(e.message)&&e.message!=='Lista inválida')break;}
 }
 let session={id:token(),createdAt:Date.now(),links:new Map(),exp:Date.now()+config.ttl,active:0};
 let result;
 if(lastError){
  if(!credentials||!(/^Fornecedor retornou HTTP (400|404|415|422)$/.test(lastError.message)||lastError.message==='Lista inválida'))throw lastError;
  result=await xcCatalog(base,credentials,session);
 }else if(directFormat||isHlsCatalogText(raw)){
  const format=directFormat||'m3u8',title=directFormat?'Transmissão direta':'Transmissão HLS';
  result={playlist:['#EXTM3U','#EXTINF:-1,'+title,proxyOrigin+link(session,finalUrl)+'?format='+format].join('\n'),itemCount:1};
 }else{
  result=rewriteCatalog(raw,finalUrl,Math.min(config.maxLinks,100000),url=>proxied(session,url));
  // A get.php returning one catalog item is suspicious, but a one-item list
  // can be legitimate. Confirm against the same authorized account's XC catalog.
  if(credentials&&result.itemCount===1){
   const verifiedSession={id:token(),createdAt:Date.now(),links:new Map(),exp:Date.now()+config.ttl,active:0};
   try{const verified=await xcCatalog(base,credentials,verifiedSession);if(verified.itemCount>1){session=verifiedSession;result=verified;}}
   catch(e){if(/^Fornecedor retornou HTTP (401|403|429)$/.test(e.message))throw e;throw Error('Fornecedor entregou um único item; catálogo completo não confirmado');}
  }
 }
 // Guarantee that the rewritten catalog can be parsed within the frontend's safety limit.
 if(Buffer.byteLength(result.playlist)>24*1024*1024)throw Error('Limite de leitura do catálogo');
 saveSession(session);return reply(result);
}
const seriesMatch=path.match(/^\/series\/([a-f0-9]{48})\/([a-f0-9]{48})$/);
if(seriesMatch&&req.method==='GET'){
 stage='series-catalog';
 if(req.headers.origin!==origin)return json(res,403,{error:'Origem inválida'});
 const s=sessions.get(seriesMatch[1]);if(!s||s.exp<Date.now())return json(res,410,{error:'Sessão expirada. Renove a lista IPTV.'});
 const entry=s.series?.get(seriesMatch[2]);if(!entry)return json(res,404,{error:'Série não encontrada no catálogo autorizado'});
 if(!s.episodeLoads)s.episodeLoads=new Map();
 const key=seriesMatch[2],cached=s.episodeLoads.get(key);
 if(cached&&(cached.pending||Date.now()-cached.at<5*60000)){const result=await cached.promise;return json(res,200,result);}
 const ip=req.socket.remoteAddress,n=(limits.get(ip)||0)+1;limits.set(ip,n);if(n>20||limits.size>4096)return json(res,429,{error:'Limite temporário'});
 releaseImport=importGate();if(!releaseImport)return json(res,429,{error:'Importações ocupadas'});
 const record={at:Date.now(),pending:true,promise:null};
 record.promise=(async()=>{
  const base=new URL(s.xc.base),data=await xcJson(xcEndpoint(base,s.xc,'get_series_info',{series_id:entry.id}));
  const episodes=normalizeEpisodes(data),lines=['#EXTM3U'];
  if(!episodes.length)throw Error('Nenhum episódio disponível');
  for(const ep of episodes){
   const url=xcStream(base,s.xc,'series',ep.id,ep.extension);
   if(!url)throw Error('Catálogo de episódios inválido');
   const title=String(entry.name||'Série')+' S'+String(ep.season).padStart(2,'0')+'E'+String(ep.episode).padStart(2,'0');
   lines.push(...m3uEntry(title,entry.group,ep.logo||entry.logo,ep.id,proxied(s,url)));
  }
  s.exp=Math.min(s.createdAt+config.ttl*6,Date.now()+config.ttl);
  return {playlist:lines.join('\n'),itemCount:episodes.length};
 })().catch(e=>{if(s.episodeLoads.get(key)===record)s.episodeLoads.delete(key);throw e;}).finally(()=>{record.pending=false;});
 s.episodeLoads.set(key,record);
 if(s.episodeLoads.size>40){for(const [k,v] of s.episodeLoads){if(!v.pending&&k!==key){s.episodeLoads.delete(k);break;}}}
 return json(res,200,await record.promise);
}

const diag=path.match(/^\/stream-status\/([a-f0-9]{48})\/([a-f0-9]{48})$/);if(diag&&req.method==='GET'){if(req.headers.origin!==origin)return json(res,403,{error:'Origem inválida'});const s=sessions.get(diag[1]);if(!s||s.exp<Date.now())return json(res,410,{error:'Sessão expirada. Renove a lista.'});if(!s.links.has(diag[2]))return json(res,404,{error:'Transmissão não localizada no catálogo autorizado'});return json(res,200,{failure:s.failures?.get(diag[2])||null,media:s.mediaTypes?.get(diag[2])||null});}
const m=path.match(/^\/stream\/([a-f0-9]{48})\/([a-f0-9]{48})$/);if(!m||req.method!=='GET')return json(res,404,{error:'Não encontrado'});const s=sessions.get(m[1]),url=s?.links.get(m[2]);if(!s||s.exp<Date.now()){console.info('IPTV media: session expired');return json(res,410,{error:'Sessão expirada. Reimporte a lista IPTV para renovar o acesso.'});}if(!url){console.warn('IPTV media: item absent from authorized catalog');return json(res,404,{error:'Transmissão não localizada no catálogo autorizado'});}streamSession=s;streamKey=m[2];stage='live-media-connect';if(!s.failures)s.failures=new Map();s.failures.delete(streamKey);s.exp=Math.min(s.createdAt+config.ttl*6,Date.now()+config.ttl);if(active>=config.maxStreams||s.active>=config.perSession){s.failures.set(streamKey,{status:429,message:'Limite de conexões (HTTP 429)',at:Date.now()});return json(res,429,{error:'Limite de conexões'});}active++;s.active++;let released=false;const release=()=>{if(!released){released=true;active--;s.active--}};const controller=new AbortController();res.on('close',()=>{release();controller.abort();});const mediaRange=formatHint(url)==='m3u8'?undefined:req.headers.range;const x=await follow(url,mediaRange,controller.signal);if(res.destroyed){x.req.destroy();x.res.destroy();return;}res.on('close',()=>{x.req.destroy();x.res.destroy();});if(x.res.statusCode>=400){const status=x.res.statusCode;x.res.destroy();s.failures.set(streamKey,{status,message:'Fornecedor retornou HTTP '+status,at:Date.now()});console.warn('IPTV media status:',status);return json(res,status,{error:'Fornecedor retornou HTTP '+status});}stage='live-media-body';const ct=x.res.headers['content-type']||'',hint=formatHint(x.u.href);let bodyStream=x.res,manifest=/mpegurl/i.test(ct),observed=null;
if(/text\/html|application\/json/i.test(ct)){x.res.destroy();const message='Fornecedor retornou uma página ou documento, não vídeo (HTTP 200)';s.failures.set(streamKey,{status:502,message,at:Date.now()});return json(res,502,{error:message});}
if((!mediaRange||(/^bytes=0-/.test(mediaRange)&&x.res.statusCode===200))&&(manifest||hint==='m3u8'||hint==='mpegts'||hint==='auto'||!ct||/octet-stream|text\/plain|text\/html|application\/json|video\/mp2t/i.test(ct))){const peek=await peekMedia(x.res);bodyStream=peek.payload;res.on('close',()=>bodyStream.destroy());observed=detectMediaBytes(peek.prefix);manifest=observed==='m3u8';if(observed==='document'||/text\/html|application\/json/i.test(ct)){bodyStream.destroy();const message='Fornecedor retornou uma página ou documento, não vídeo (HTTP 200)';s.failures.set(streamKey,{status:502,message,at:Date.now()});console.warn('IPTV media: non-media response');return json(res,502,{error:message});}if(!manifest&&/mpegurl/i.test(ct)&&!observed){bodyStream.destroy();const message='Manifesto HLS inválido';s.failures.set(streamKey,{status:502,message,at:Date.now()});return json(res,502,{error:message});}}
const actual=observed||streamMime(ct)||hint;const compat=new URL(req.url,'http://localhost').searchParams.get('compat')==='1';if(compat&&['mpegts','flv'].includes(observed)&&!req.headers.range){return convertLive(bodyStream,res,s,streamKey,observed);}if(compat&&['m3u8','mpd'].includes(actual)){console.info('IPTV compatibility mode bypassed: native manifest playback',observed);}else if(compat){bodyStream.destroy();const message='FFmpeg: entrada TS ou FLV não confirmada';s.failures.set(streamKey,{status:415,message,at:Date.now()});console.warn('IPTV conversion rejected: input signature',observed||'unknown');return json(res,415,{error:message});}if(!s.mediaTypes)s.mediaTypes=new Map();if(!s.mediaTypes.has(streamKey)&&s.mediaTypes.size<10000){s.mediaTypes.set(streamKey,{format:actual,at:Date.now()});if(s.mediaTypes.size<=20)console.info('IPTV media: accepted',x.res.statusCode,'format:',actual,'byte signature:',observed||'unconfirmed');}
if(manifest){if(x.res.statusCode===206){bodyStream.destroy();return json(res,502,{error:'Fornecedor entregou manifesto HLS parcial'});}const raw=await read(bodyStream,2*1024*1024);if(!/^\s*\uFEFF?#EXTM3U/i.test(raw))return json(res,502,{error:'Manifesto HLS inválido'});const body=hlsManifest(raw,s,x.u);res.writeHead(200,{'Content-Type':'application/vnd.apple.mpegurl'});return res.end(body)}const headers={};for(const k of ['content-type','content-length','content-range','accept-ranges'])if(x.res.headers[k])headers[k]=x.res.headers[k];if(observed||!headers['content-type']||/octet-stream|text\/plain/i.test(headers['content-type'])){const type=observed||formatHint(x.u.href);const mimes={mpegts:'video/mp2t',mp4:'video/mp4',m4v:'video/mp4',webm:'video/webm',mkv:'video/x-matroska',flv:'video/x-flv',mp3:'audio/mpeg',aac:'audio/aac',mpd:'application/dash+xml'};if(mimes[type])headers['content-type']=mimes[type];}res.writeHead(x.res.statusCode,headers);bodyStream.on('error',()=>{if(!res.destroyed){s.failures.set(streamKey,{status:502,message:'Transmissão interrompida pelo fornecedor',at:Date.now()});res.destroy();}});bodyStream.pipe(res);
}catch(e){if(res.destroyed||e.code==='ABORT_ERR')return;const safe=['Destino não permitido','URL inválida','Credenciais necessárias','Conta XC não autorizada','Conta XC sem catálogo disponível','Lista inválida','Limite excedido','Limite de links','Limite de itens do catálogo excedido','Lista M3U incompleta: item sem URL','Lista M3U contém URL inválida','Manifesto HLS não é um catálogo completo','Catálogo parcial: fornecedor não disponibilizou todas as seções','Fornecedor entregou um único item; catálogo completo não confirmado','Limite de sessões','Catálogo de episódios inválido','Nenhum episódio disponível','Limite de episódios excedido','Limite de leitura do catálogo','Linha de catálogo inválida','Corpo do catálogo indisponível','Lista sem transmissões','Timeout','Redirecionamentos excessivos'];const msg=safe.includes(e.message)||/^Fornecedor retornou HTTP \d{3}$/.test(e.message)?e.message:({ENOTFOUND:'Servidor não encontrado (DNS)',EAI_AGAIN:'DNS temporariamente indisponível',ECONNREFUSED:'Servidor recusou conexão',ECONNRESET:'Conexão interrompida pelo fornecedor',ETIMEDOUT:'Tempo de conexão excedido',ENETUNREACH:'Rede do fornecedor inacessível',EHOSTUNREACH:'Host do fornecedor inacessível',ERR_INVALID_IP_ADDRESS:'Falha na resolução do endereço IP',ERR_INVALID_ARG_TYPE:'Falha interna na conexão do proxy',UND_ERR_CONNECT_TIMEOUT:'Tempo de conexão da nuvem excedido',UND_ERR_SOCKET:'Conexão com a nuvem interrompida',ERR_STREAM_PREMATURE_CLOSE:'Transmissão encerrada antes do esperado'}[e.code||e.cause?.code]||(e.name==='TimeoutError'?'Tempo de resposta excedido':stage==='cloud-catalog-read'?'Falha ao ler o catálogo sincronizado':stage==='cloud-source-request'?'Falha ao solicitar o catálogo da nuvem':stage==='cloud-provider-request'?'Falha ao solicitar a lista ao fornecedor':'Falha na conexão com fornecedor'));if(streamSession&&streamKey){if(!streamSession.failures)streamSession.failures=new Map();streamSession.failures.set(streamKey,{status:502,message:msg,at:Date.now()});}console.warn('XC request failed:',msg,'stage:',stage,'code:',String(e.code||e.cause?.code||e.name||'unknown').replace(/[^a-zA-Z0-9_-]/g,''));if(!res.headersSent){const upstreamStatus=/^Fornecedor retornou HTTP (\d{3})$/.exec(msg);const code=upstreamStatus?Number(upstreamStatus[1]):null;json(res,code===401||code===403||code===429?code:502,{error:msg,stage,...(code?{upstreamStatus:code}:{})});}else res.destroy()}finally{if(releaseImport)releaseImport()}}).listen(process.env.PORT||10000);
