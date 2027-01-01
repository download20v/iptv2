const {resolveXcCode,XcCodeError}=require('./xc-code.cjs');
const {xcGuideSource,xcGuideChannel,normalizeShortGuide}=require('./epg.cjs');
const {connectM3uCatalog}=require('./catalog-connection.cjs');
const {readCatalog,MAX_ITEMS,MAX_OUTPUT,LIMIT_WARNING}=require('./catalog-reader.cjs');
const http=require('http'),https=require('https'),dns=require('dns').promises,crypto=require('crypto'),ipaddr=require('ipaddr.js');
const origin=process.env.STAGE_ORIGIN||'https://lumiaplay-v40-homologacao.onrender.com',sessions=new Map(),limits=new Map();let active=0,converting=0,renewals=0,guideRequests=0;
const {spawn,spawnSync}=require('child_process');let ffmpegPath=null;try{ffmpegPath=require('ffmpeg-static');}catch(_){}ffmpegPath=[ffmpegPath,'ffmpeg'].filter(Boolean).find(f=>{try{return spawnSync(f,['-version'],{timeout:4000,stdio:'ignore'}).status===0;}catch{return false;}})||null;console.info('IPTV FFmpeg available:',!!ffmpegPath);
function publicIP(ip){try{return ipaddr.process(ip).range()==='unicast'}catch{return false}}
async function target(raw){const u=new URL(raw);if(!['http:','https:'].includes(u.protocol)||u.username||u.password||u.hash)throw Error('URL inválida');const host=u.hostname.replace(/^\[|\]$/g,'');let ips;try{ips=await dns.lookup(host,{all:true});}catch(first){if(!['ENOTFOUND','EAI_AGAIN'].includes(first.code))throw first;for(const server of ['1.1.1.1','8.8.8.8']){try{const resolver=new (require('dns').Resolver)();resolver.setServers([server]);const [v4,v6]=await Promise.all([resolver.resolve4(host).catch(()=>[]),resolver.resolve6(host).catch(()=>[])]);ips=[...v4.map(address=>({address,family:4})),...v6.map(address=>({address,family:6}))];if(ips.length)break;}catch(_){}}if(!ips?.length)throw first;}if(!ips.length||ips.some(x=>!publicIP(x.address)))throw Error('Destino não permitido');return {u,ip:ips.find(x=>x.family===4)||ips[0]}}
const catalogAccept='application/vnd.apple.mpegurl, application/x-mpegURL, text/plain, */*';
async function upstream(raw,range,signal,accept,timeoutMs=20000){const {u,ip}=await target(raw);return new Promise((resolve,reject)=>{const req=(u.protocol==='https:'?https:http).get(u,{signal,family:ip.family,autoSelectFamily:false,lookup:(h,o,cb)=>o.all?cb(null,[ip]):cb(null,ip.address,ip.family),headers:{'User-Agent':'LumiaPlay/1.0',...(accept?{Accept:accept}:{}),...(range?{Range:range}:{})}},res=>resolve({req,res,u}));req.setTimeout(timeoutMs,()=>req.destroy(Error('Timeout')));req.on('error',reject)})}
async function follow(raw,range,signal,accept,timeoutMs=20000){for(let i=0;i<5;i++){const x=await upstream(raw,range,signal,accept,timeoutMs);if(x.res.statusCode>=300&&x.res.statusCode<400&&x.res.headers.location){raw=new URL(x.res.headers.location,x.u).href;x.res.destroy();continue}return x}throw Error('Redirecionamentos excessivos')}
async function read(stream,max){let n=0,parts=[];for await(const chunk of stream){const c=Buffer.isBuffer(chunk)?chunk:Buffer.from(chunk);n+=c.length;if(n>max){if(typeof stream.destroy==='function')stream.destroy();throw Error('Limite excedido')}parts.push(c)}return Buffer.concat(parts).toString('utf8')}
function detectMediaBytes(prefix){const b=prefix||Buffer.alloc(0);const t=b.toString('utf8',0,Math.min(b.length,512)).replace(/^\uFEFF/,'').trimStart();if(/^#EXTM3U\b/i.test(t))return 'm3u8';if(/^<\?xml[\s\S]*?<MPD\b|^<MPD\b/i.test(t))return 'mpd';if(/^(?:<!doctype\s+html|<html\b|<head\b|<body\b|\{|\[\s*\{)/i.test(t))return 'document';if(b.length>=3&&b.toString('ascii',0,3)==='FLV')return 'flv';if(b.length>=8&&['ftyp','styp','moof'].includes(b.toString('ascii',4,8)))return 'mp4';if(b.length>=4&&b[0]===0x1a&&b[1]===0x45&&b[2]===0xdf&&b[3]===0xa3)return 'mkv';for(const stride of [188,192,204]){for(let off=0;off<Math.min(stride,b.length);off++){if(b[off]===0x47&&b[off+stride]===0x47&&b[off+2*stride]===0x47)return 'mpegts';}}return null;}
async function peekMedia(stream){const iterator=stream[Symbol.asyncIterator]();let chunks=[],size=0,done=false;while(size<4096){const first=await iterator.next();if(first.done){done=true;break;}const chunk=Buffer.from(first.value);chunks.push(chunk);size+=chunk.length;if(detectMediaBytes(Buffer.concat(chunks, size)))break;}const prefix=Buffer.concat(chunks,size);const payload=require('stream').Readable.from((async function*(){try{for(const chunk of chunks)yield chunk;while(!done){const item=await iterator.next();if(item.done)break;yield item.value;}}finally{if(!stream.destroyed)stream.destroy();}})());return {prefix,payload};}
function ffmpegFailure(raw){const t=String(raw||'');if(/unknown encoder|encoder .*not found|error selecting an encoder/i.test(t))return 'FFmpeg: codificador de saída indisponível';if(/unrecognized option|option .*not found|error parsing|error applying option|invalid argument.*option/i.test(t))return 'FFmpeg: configuração do conversor inválida';if(/matches no streams|does not contain any stream|could not find codec parameters/i.test(t))return 'FFmpeg: entrada sem faixa de vídeo reconhecível';if(/decoder .*not found|unknown decoder|unsupported codec/i.test(t))return 'FFmpeg: decodificador de entrada indisponível';if(/invalid data found|could not find sync|invalid input/i.test(t))return 'FFmpeg: dados de entrada inválidos';if(/error initializing output|error while opening encoder|error reinitializing filters|failed to configure output pad/i.test(t))return 'FFmpeg: falha ao configurar vídeo de saída';if(/permission denied|protocol .*not on whitelist/i.test(t))return 'FFmpeg: protocolo ou recurso não permitido';if(/end of file/i.test(t))return 'FFmpeg: fornecedor encerrou a transmissão';return 'FFmpeg: conversão encerrada sem vídeo de saída';}
function convertLive(input,res,session,key,format){
 if(!ffmpegPath){input.destroy();return json(res,503,{error:'FFmpeg indisponível neste servidor'});}
 if(converting>=1){input.destroy();session.failures.set(key,{status:429,message:'Conversor ocupado (HTTP 429)',at:Date.now()});return json(res,429,{error:'Conversor ocupado. Tente novamente.'});}
 converting++;let ended=false,started=false,stderr='',startTimer,limitTimer;
 const child=spawn(ffmpegPath,['-hide_banner','-loglevel','warning','-nostdin','-protocol_whitelist','pipe','-probesize','2000000','-analyzeduration','4000000','-threads','1','-f',format==='flv'?'flv':'mpegts','-i','pipe:0','-map','0:v:0','-map','0:a:0?','-filter_threads','1','-vf','scale=640:360:force_original_aspect_ratio=decrease:force_divisible_by=2','-c:v','libx264','-preset','ultrafast','-tune','zerolatency','-pix_fmt','yuv420p','-threads','1','-g','50','-b:v','900k','-maxrate','1200k','-bufsize','1800k','-c:a','aac','-b:a','96k','-ac','2','-f','mpegts','pipe:1'],{stdio:['pipe','pipe','pipe']});
 const cleanup=()=>{if(ended)return;ended=true;clearTimeout(startTimer);clearTimeout(limitTimer);input.destroy();child.stdin.destroy();if(child.exitCode===null)child.kill('SIGKILL');};
 const fail=message=>{if(ended)return;session.failures.set(key,{status:502,message,at:Date.now()});console.warn('IPTV conversion failure:',message);if(!res.headersSent&&!res.destroyed)json(res,502,{error:message});else if(!res.destroyed)res.destroy();cleanup();};
 startTimer=setTimeout(()=>fail('FFmpeg: tempo de conversão inicial excedido'),30000);limitTimer=setTimeout(()=>fail('FFmpeg: limite de 15 minutos do modo experimental'),900000);
 res.on('close',cleanup);child.stderr.on('data',b=>{stderr=(stderr+b.toString('utf8')).slice(-8192);});child.on('error',()=>fail('FFmpeg: não foi possível iniciar o conversor'));
 child.on('close',(code,signal)=>{converting--;if(!ended){if(!started)fail(ffmpegFailure(stderr));else if(code!==0)fail(ffmpegFailure(stderr));else{res.end();cleanup();}}});
 child.stdin.on('error',()=>{});input.on('error',()=>fail('FFmpeg: transmissão de entrada interrompida'));
 child.stdout.on('error',()=>fail('FFmpeg: erro no fluxo de saída'));
 child.stdout.once('readable',()=>{if(ended)return;started=true;clearTimeout(startTimer);res.writeHead(200,{'Content-Type':'video/mp2t'});child.stdout.pipe(res,{end:false});console.info('IPTV FFmpeg: conversion started');});input.pipe(child.stdin);
}
function convertMovie(input,res,session,key){
 if(!ffmpegPath){input.destroy();return json(res,503,{error:'Conversor de filmes indisponível'});}
 if(converting>=1){input.destroy();return json(res,429,{error:'Conversor ocupado (HTTP 429)'});}
 converting++;let ended=false,started=false,stderr='',timer,maxTimer;
 const child=spawn(ffmpegPath,['-hide_banner','-loglevel','warning','-nostdin','-protocol_whitelist','pipe','-probesize','2000000','-analyzeduration','4000000','-threads','1','-f','matroska','-i','pipe:0','-map','0:v:0','-map','0:a:0?','-c:v','copy','-tag:v','avc1','-c:a','aac','-ac','2','-b:a','96k','-threads','1','-movflags','+frag_keyframe+empty_moov+default_base_moof','-frag_duration','2000000','-f','mp4','pipe:1'],{stdio:['pipe','pipe','pipe']});
 const cleanup=()=>{if(ended)return;ended=true;clearTimeout(timer);clearTimeout(maxTimer);input.destroy();child.stdin.destroy();if(child.exitCode===null)child.kill('SIGKILL');};
 const fail=message=>{if(ended)return;session.failures.set(key,{status:415,message,at:Date.now()});console.warn('IPTV movie compatibility failure:',message);if(!res.headersSent&&!res.destroyed)json(res,415,{error:message});else if(!res.destroyed)res.destroy();cleanup();};
 timer=setTimeout(()=>fail('Modo compatível: tempo excedido ao iniciar filme'),25000);
 maxTimer=setTimeout(()=>fail('Modo compatível: limite de 3 horas atingido'),10800000);
 res.on('close',cleanup);child.stderr.on('data',b=>{stderr=(stderr+b.toString('utf8')).slice(-4096);});
 child.on('error',()=>fail('Modo compatível: conversor indisponível'));
 child.stdin.on('error',()=>{});child.stdout.on('error',()=>fail('Modo compatível: erro na saída'));input.on('error',()=>fail('Modo compatível: entrada interrompida'));
 child.on('close',code=>{converting--;if(!ended){if(code!==0||!started)fail('Modo compatível: filme MKV requer vídeo H.264 compatível');else{res.end();cleanup();}}});
 child.stdout.once('readable',()=>{if(ended)return;started=true;clearTimeout(timer);res.writeHead(200,{'Content-Type':'video/mp4','Accept-Ranges':'none'});child.stdout.pipe(res,{end:false});console.info('IPTV movie: lightweight MKV compatibility started');});
 input.pipe(child.stdin);
}
const fs=require('fs'),pathModule=require('path');
const alvesAssets=new Map([['/alves-vod/videojs-8.24.2.min.js','application/javascript; charset=utf-8'],['/alves-vod/videojs-8.24.2.min.css','text/css; charset=utf-8']]);
function serveAlvesAsset(req,res,route){const file=pathModule.join(__dirname,'alves-vod',pathModule.basename(route));if(!fs.existsSync(file))return json(res,404,{error:'Biblioteca VOD indisponível'});res.writeHead(200,{'Content-Type':alvesAssets.get(route),'Content-Length':fs.statSync(file).size,'Cache-Control':'public, max-age=86400','X-Content-Type-Options':'nosniff'});const stream=fs.createReadStream(file);stream.on('error',()=>res.destroy());res.on('close',()=>stream.destroy());stream.pipe(res);}

const vendorFiles=new Map([['/vendor/hls-1.7.4.js','hls.js/dist/hls.min.js'],['/vendor/mpegts-1.7.3.js','mpegts.js/dist/mpegts.js'],['/vendor/dash-4.7.4.js','dashjs/dist/dash.all.min.js']].map(([route,file])=>[route,pathModule.join(__dirname,'node_modules',file)]));
function serveVendor(req,res,route){let file=vendorFiles.get(route);if(route==='/vendor/mpegts-1.7.3.js'&&(!file||!fs.existsSync(file))){const alternatives=['mpegts.js/dist/mpegts.js','mpegts-legacy/dist/mpegts.min.js','mpegts-legacy/dist/mpegts.js'].map(v=>pathModule.join(__dirname,'node_modules',v));file=alternatives.find(v=>fs.existsSync(v));}if(!file||!fs.existsSync(file))return json(res,404,{error:'Biblioteca indisponível'});res.writeHead(200,{'Content-Type':'application/javascript; charset=utf-8','Cache-Control':'public, max-age=86400','X-Content-Type-Options':'nosniff'});const stream=fs.createReadStream(file);stream.on('error',()=>res.destroy());res.on('close',()=>stream.destroy());stream.pipe(res);}
console.info('IPTV MPEGTS legacy:',fs.existsSync(pathModule.join(__dirname,'node_modules/mpegts-legacy/dist/mpegts.min.js')));console.info('IPTV vendor libraries:',[...vendorFiles].map(([route,file])=>route+':'+fs.existsSync(file)).join(' '));
function json(res,status,obj){res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(obj))}
async function sendCatalog(res,lines,warnings){
 const {once}=require('node:events');
 res.writeHead(200,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});
 const write=async value=>{if(res.destroyed)throw Error('Conexão encerrada');if(!res.write(value)){const ctrl=new AbortController(),close=()=>ctrl.abort();res.once('close',close);try{if(res.destroyed)throw Error('Conexão encerrada');await once(res,'drain',{signal:ctrl.signal});}finally{res.removeListener('close',close);}}};
 let chunk='{"playlist":"';
 for(let i=0;i<lines.length;i++){
  if(i)chunk+='\\n';
  chunk+=JSON.stringify(lines[i]).slice(1,-1);
  if(chunk.length>=65536){await write(chunk);chunk='';}
 }
 await write(chunk+'","warnings":'+JSON.stringify(warnings)+'}');
 res.end();
}
function streamKind(raw){try{const p=new URL(raw).pathname;if(/\/(series|serie|tvshows?)\//i.test(p))return '&kind=series';if(/\/(movie|movies|filmes?|vod)\//i.test(p))return '&kind=filmes';if(/\/live\//i.test(p))return '&kind=canais';}catch(_){}return '';}
function xcBase(raw){const u=new URL(raw);if(!['http:','https:'].includes(u.protocol)||u.username||u.password)throw Error('URL inválida');u.search='';u.hash='';u.pathname=u.pathname.replace(/\/(get|player_api|xmltv)\.php$/i,'').replace(/\/+$/,'')+'/';return u;}
function xcEndpoint(base,credentials,action,extra={}){const u=new URL('player_api.php',base);u.search=new URLSearchParams({username:credentials.user,password:credentials.pass,...(action?{action}:{}),...extra});return u;}
async function xcJson(u,signal){const x=await follow(u.href,undefined,signal,'application/json');if(x.res.statusCode!==200){const status=x.res.statusCode;x.res.destroy();throw Error('Fornecedor retornou HTTP '+status);}return JSON.parse(await read(x.res,20*1024*1024));}
function xcStream(base,b,kind,id,ext){if(!/^\d+$/.test(String(id)))return null;const extension=String(ext||'').toLowerCase();if(!/^[a-z0-9]{1,8}$/.test(extension))return null;return new URL(kind+'/'+encodeURIComponent(b.user)+'/'+encodeURIComponent(b.pass)+'/'+id+'.'+extension,base).href;}
function formatHint(raw){const u=new URL(raw),p=u.pathname.toLowerCase(),f=(u.searchParams.get('format')||u.searchParams.get('output')||'').toLowerCase();if(/\.m3u8?$/.test(p)||['hls','m3u8'].includes(f))return 'm3u8';if(/\.mpd$/.test(p)||f==='mpd')return 'mpd';if(/\.flv$/.test(p)||f==='flv')return 'flv';if(/\.(mp4|m4v|mkv|webm|mov|avi|mp3|aac|m4a|ogg|ogv)$/.test(p))return p.split('.').pop();if(/\.ts$/.test(p)||['ts','mpegts'].includes(f)||/\/live\/[^/]+\/[^/]+\/\d+$/.test(p))return 'mpegts';return 'auto';}
function requestedOutputs(u){const f=u.searchParams.get('output');return /\/get\.php$/i.test(u.pathname)&&['ts','mpegts','hls','m3u8'].includes(f)?[...new Set([f,'m3u8','hls','ts','mpegts'])]:[null];}
function streamMime(ct){return /mpegurl/i.test(ct)?'m3u8':/dash\+xml/i.test(ct)?'mpd':/mp2t|mpegts/i.test(ct)?'mpegts':/flv/i.test(ct)?'flv':/video\/mp4|audio\/mp4/i.test(ct)?'mp4':/video\/webm/i.test(ct)?'webm':/matroska/i.test(ct)?'mkv':/audio\/mpeg/i.test(ct)?'mp3':/audio\/aac/i.test(ct)?'aac':null;}
function hlsManifest(raw,s,base){const rewrite=v=>{if(v.startsWith('data:'))return v;const u=new URL(v,base);if(!['http:','https:'].includes(u.protocol)||u.username||u.password||u.hash)throw Error('URL inválida');return link(s,u.href);};return raw.replace(/^\uFEFF/,'').split(/\r?\n/).map(l=>{const v=l.trim();return v.startsWith('#')?v.replace(/\bURI="([^"]+)"/g,(_,x)=>'URI="'+rewrite(x)+'"'):v?rewrite(v):'';}).join('\n');}
// Browser same-origin GET fetches normally omit Origin. Only permit this for
// capability-scoped reads; the administrative and catalog POST checks stay strict.
function allowedCapabilityRead(req){
 const h=req.headers;
 if(h.origin!==undefined&&h.origin!==origin)return false;
 if(h['sec-fetch-site']!==undefined&&h['sec-fetch-site']!=='same-origin')return false;
 if(h.referer){try{if(new URL(h.referer).origin!==origin)return false;}catch{return false;}}
 return true;
}
const proxyOrigin=origin;
function proxied(s,url,kind=''){const route=link(s,url),hint=kind==='movie'?'&kind=filmes':kind==='series'?'&kind=series':streamKind(url);if(kind&&hint!==streamKind(url)){if(!s.kinds)s.kinds=new Map();s.kinds.set(route.split('/').pop(),hint);}return proxyOrigin+route+'?format='+formatHint(url)+hint;}
// Use an explicit media address from the authenticated XC response before constructing
// the legacy route. Do not inject XC credentials into a supplied address or retry a denial.
function xcVodAddress(base,b,kind,id,item){
 if(!/^\d+$/.test(String(id)))return null;
 if(typeof item?.direct_source==='string'&&/^https?:\/\//i.test(item.direct_source.trim())){try{const u=new URL(item.direct_source.trim());if(['http:','https:'].includes(u.protocol)&&!u.username&&!u.password&&!u.hash&&u.href.length<=16384)return u.href;}catch(_){}}
 return xcStream(base,b,kind,id,item?.container_extension||'mp4');
}
// Recover the provider's original M3U movie addresses, as in V22.1. Read only movie
// entries into memory, not the full channel or series catalog. If the provider returns
// a media manifest or a non-M3U format, its authenticated XC VOD API remains supported.
async function renewMovieFromM3u(base,b,output,s,signal){
 const u=new URL('get.php',base);u.search=new URLSearchParams({username:b.user,password:b.pass,type:'m3u_plus',output:['ts','mpegts','hls','m3u8'].includes(output)?output:'m3u8'});
 const x=await follow(u.href,undefined,signal,catalogAccept);
 if(x.res.statusCode!==200){const status=x.res.statusCode;x.res.destroy();if([400,404,405,415,422].includes(status))return null;throw Error('Fornecedor retornou HTTP '+status);}
 try{const catalog=await readCatalog(x.res,x.u.href,url=>proxied(s,url,'movie'),{allowEmpty:true,include:(url,tags)=>streamKind(url)==='&kind=filmes'||(!streamKind(url)&&tags.some(v=>/^#EXTINF:/i.test(v)&&/group-title="(?:FILMES?|MOVIES?)(?:[\s·:|_-]|")/i.test(v)))});
  if(catalog.isHls||!catalog.count)return null;
  return {playlist:catalog.lines.join('\n'),warnings:catalog.warnings};
 }catch(e){if(e.message==='Lista inválida')return null;throw e;}
}
function m3uValue(v){return String(v??'').replace(/[\r\n\x00-\x1f]/g,' ').replace(/"/g,"'").slice(0,1500);}
function m3uEntry(title,group,logo,id,url){return ['#EXTINF:-1 tvg-id="'+m3uValue(id)+'" tvg-logo="'+m3uValue(logo)+'" group-title="'+m3uValue(group)+'",'+m3uValue(title),url];}
function accountSummary(data,now=Date.now()){const info=data?.user_info;if(!info||String(info.auth)!=='1')return {authorized:false,status:'unauthorized'};const status=String(info.status||'').toLowerCase();const expiry=Number(info.exp_date);const expiresAt=Number.isFinite(expiry)&&expiry>0?expiry*1000:null;const numberOrNull=v=>v!==null&&v!==undefined&&v!==''&&Number.isFinite(Number(v))&&Number(v)>=0?Number(v):null;return {authorized:(!status||status==='active')&&(!expiresAt||expiresAt>now),status:expiresAt&&expiresAt<=now?'expired':(['active','expired','disabled','banned'].includes(status)?status:status?'unknown':'active'),expiresAt,activeConnections:numberOrNull(info.active_cons),maxConnections:numberOrNull(info.max_connections),formats:Array.isArray(info.allowed_output_formats)?info.allowed_output_formats.filter(f=>['ts','mpegts','hls','m3u8'].includes(f)):[]};}
async function xcCatalog(base,b,s,scope=null,signal,alreadyAuthorized=false){
 if(!alreadyAuthorized){const auth=await xcJson(xcEndpoint(base,b),signal);if(!accountSummary(auth).authorized)throw Error('Conta XC não autorizada');}
 const out=['#EXTM3U'],warnings=[];let count=0,outputBytes=8,limited=false;
 s.series=new Map();s.xc={base:base.href,user:b.user,pass:b.pass};
 for(const [action,kind,defaultGroup] of [['get_live_streams','live','CANAIS'],['get_vod_streams','movie','FILMES'],['get_series','series','SÉRIES']]){
  if(scope&&scope!==kind)continue;
  if(limited)break;
  if(signal?.aborted)throw Error('Timeout');
  try{const categories=await xcJson(xcEndpoint(base,b,kind==='live'?'get_live_categories':kind==='movie'?'get_vod_categories':'get_series_categories'),signal).catch(e=>{if(/^Fornecedor retornou HTTP (401|403|429)$/.test(e.message))throw e;return [];});const names=new Map((Array.isArray(categories)?categories:[]).map(v=>[String(v.category_id),v.category_name]));const items=await xcJson(xcEndpoint(base,b,action),signal);if(!Array.isArray(items))throw Error('Catálogo inválido');
   for(const item of items){if(count>=MAX_ITEMS||outputBytes>=MAX_OUTPUT-8192){limited=true;break;}const id=kind==='series'?item.series_id:item.stream_id;if(!/^\d+$/.test(String(id)))continue;let address;
    if(kind==='series'){const key=crypto.createHash('sha256').update('series:'+id).digest('hex').slice(0,48);s.series.set(key,{id:String(id),name:item.name,group:names.get(String(item.category_id))||defaultGroup,logo:item.cover});address=proxyOrigin+'/series/'+s.id+'/'+key+'?kind=series&catalog=1';}
    else {const url=kind==='movie'?xcVodAddress(base,b,kind,id,item):xcStream(base,b,kind,id,'ts');if(!url)continue;address=proxied(s,url,kind==='movie'?'movie':'');}
    const entry=m3uEntry(item.name||defaultGroup,names.get(String(item.category_id))||defaultGroup,item.stream_icon||item.cover,item.epg_channel_id||'',address);const size=entry.reduce((n,v)=>n+Buffer.byteLength(v)+1,0);if(outputBytes+size>MAX_OUTPUT){limited=true;break;}out.push(...entry);outputBytes+=size;count++;
   }
  }catch(e){if(signal?.aborted||scope||/^Fornecedor retornou HTTP (401|403|429)$/.test(e.message))throw e;warnings.push(defaultGroup);}
 }
 if(!count)throw Error('Conta XC sem catálogo disponível');
 if(limited)warnings.push(LIMIT_WARNING);return {playlist:out.join('\n'),warnings};
}
async function registerCloudCatalog(input,session,maxItems=500000,maxBytes=110*1024*1024){
 const decoder=new TextDecoder();let buffer='',bytes=0,items=0,header=false,limited=false;
 function line(raw){const v=raw.trim().replace(/^\uFEFF/,'');if(!v)return;if(/^#EXTM3U\b|^#EXTINF:/i.test(v)){header=true;return;}if(v.startsWith('#')||!header||!/^https?:\/\//i.test(v))return;try{const u=new URL(v);if(u.username||u.password||u.hash)return;}catch(_){return;}link(session,v);items++;}
 for await(const chunk of input){const data=typeof chunk==='string'?Buffer.from(chunk):Buffer.from(chunk);bytes+=data.length;if(bytes>maxBytes)throw Error('Limite de leitura do catálogo');buffer+=decoder.decode(data,{stream:true});let end;while((end=buffer.indexOf('\n'))!==-1){line(buffer.slice(0,end));buffer=buffer.slice(end+1);if(items>=maxItems){limited=true;break;}}if(limited)break;if(buffer.length>65536)throw Error('Linha de catálogo inválida');}
 if(!limited){buffer+=decoder.decode();if(buffer)line(buffer);}
 if(!header)throw Error('Lista inválida');if(!session.links.size)throw Error('Lista sem transmissões');return {items,limited};
}
function sessionCost(s){return (s.linkCost||0)+(s.series?.size||0)*2048;}
function makeRoom(incoming){
 const budget=128*1024*1024;let cost=sessionCost(incoming||{});
 for(const s of sessions.values())cost+=sessionCost(s);
 while(sessions.size>=30||cost>budget){let oldest,exp=Infinity;for(const [k,s] of sessions)if(!s.active&&s.exp<exp){oldest=k;exp=s.exp;}if(!oldest)break;cost-=sessionCost(sessions.get(oldest));sessions.delete(oldest);}
 if(incoming&&cost>budget)throw Error('Limite temporário de memória do catálogo');
}
function token(){return crypto.randomBytes(24).toString('hex')}
function link(s,url){const k=crypto.createHash('sha256').update(url).digest('hex').slice(0,48);if(!s.links.has(k)){if(s.links.size>=500000)throw Error('Limite de links');const cost=220+url.length*2;if((s.linkCost||0)+cost>64*1024*1024)throw Error('Limite de links');s.linkCost=(s.linkCost||0)+cost;}s.links.set(k,url);return '/stream/'+s.id+'/'+k}
setInterval(()=>{for(const [k,s] of sessions)if(s.exp<Date.now())sessions.delete(k);limits.clear()},60000).unref();
const staging=require('./staging.cjs').createStaging({origin});
const {createManagement,BRIDGE}=require('./management.cjs');
const managed=createManagement({origin});
if(process.env.RENDER==='true'||process.env.RENDER_EXTERNAL_URL){(async()=>{try{const r=await fetch(BRIDGE+'/management/health',{redirect:'error',signal:AbortSignal.timeout(10000)});console.info('IPTV ADM bridge health:',r.status);if(r.ok){const p=await fetch(BRIDGE+'/management/publication',{redirect:'error',signal:AbortSignal.timeout(10000)});if(p.ok){const d=await p.json();console.info('IPTV ADM bridge publication:',d.publication?'available':'awaiting publication');}else console.info('IPTV ADM bridge publication HTTP:',p.status);}}catch(_){console.warn('IPTV ADM bridge temporarily unavailable');}})();}
http.createServer(async(req,res)=>{if(await staging(req,res))return;if(await managed(req,res))return;res.setHeader('Access-Control-Allow-Origin',origin);res.setHeader('Access-Control-Allow-Headers','Content-Type, Range');res.setHeader('Access-Control-Expose-Headers','Content-Range, Accept-Ranges, Content-Length');res.setHeader('Cache-Control','no-store');if(req.method==='OPTIONS'){res.writeHead(204,{'Access-Control-Allow-Methods':'GET, POST, OPTIONS'});return res.end()}const path=req.url.split('?')[0];let stage='request',streamSession=null,streamKey=null;if(req.method==='GET'&&alvesAssets.has(path))return serveAlvesAsset(req,res,path);if(req.method==='GET'&&vendorFiles.has(path))return serveVendor(req,res,path);if(path==='/health')return json(res,200,{ok:true,ffmpeg:!!ffmpegPath});if(path==='/sports'&&req.method==='GET'){const q=new URL(req.url,'http://localhost').searchParams;const league=q.get('league'),dates=q.get('dates');if(!['bra.1','bra.2','bra.copa_do_brazil','conmebol.libertadores','conmebol.sudamericana','uefa.champions','uefa.europa','eng.1','esp.1','ita.1','ger.1','fra.1','por.1','fifa.world','eng.fa','eng.league_cup','esp.copa_del_rey','ita.coppa_italia','ger.dfb_pokal','fra.coupe_de_france','arg.1','mex.1','usa.1','afc.cup'].includes(league)||!/^\d{8}-\d{8}$/.test(dates||''))return json(res,400,{error:'Consulta inválida'});for(const host of ['site.api.espn.com','site.api.espn.com.br']){try{const response=await fetch('https://'+host+'/apis/site/v2/sports/soccer/'+league+'/scoreboard?dates='+dates+'&limit=100',{signal:AbortSignal.timeout(12000),redirect:'error',headers:{Accept:'application/json','User-Agent':'Mozilla/5.0'}});if(!response.ok){console.warn('Sports HTTP',host,response.status);continue}const data=await response.json();if(!Array.isArray(data.events))throw Error('Invalid scoreboard');return json(res,200,{events:data.events})}catch(e){console.warn('Sports failure',host,e.cause?.code||e.name)}}return json(res,502,{error:'Calendário indisponível'})}try{
if(path==='/xc/check'&&req.method==='POST'){
if(req.headers.origin!==origin)return json(res,403,{error:'Origem inválida'});
const ip=req.socket.remoteAddress,n=(limits.get(ip)||0)+1;limits.set(ip,n);if(n>20)return json(res,429,{error:'Limite temporário'});
const b=JSON.parse(await read(req,8192));if(!b.user||!b.pass)throw Error('Credenciais necessárias');
const base=xcBase(await resolveXcCode(b));const data=await xcJson(xcEndpoint(base,b));return json(res,200,accountSummary(data));
}
if(path==='/epg'&&req.method==='POST'){
if(req.headers.origin!==origin)return json(res,403,{error:'Origem inválida'});
const ip=req.socket.remoteAddress,n=(limits.get(ip)||0)+1;limits.set(ip,n);if(n>20)return json(res,429,{error:'Limite temporário'});
const b=JSON.parse(await read(req,8192));let u;if(b.url){u=new URL(b.url);}else{if(!b.server||!b.user||!b.pass)throw Error('Credenciais necessárias');const base=new URL(b.server);if(base.username||base.password)throw Error('URL inválida');base.search='';base.hash='';base.pathname=base.pathname.replace(/\/(get|player_api|xmltv)\.php$/i,'').replace(/\/+$/,'')+'/xmltv.php';base.search=new URLSearchParams({username:b.user,password:b.pass});u=base;}
const x=await follow(u.href);if(x.res.statusCode!==200){const status=x.res.statusCode;x.res.destroy();throw Error('Fornecedor retornou HTTP '+status);}
let input=x.res;if(/gzip/i.test(x.res.headers['content-encoding']||'')||/\.gz$/i.test(x.u.pathname)){const gunzip=require('zlib').createGunzip();x.res.on('error',e=>gunzip.destroy(e));x.res.pipe(gunzip);gunzip.on('close',()=>x.res.destroy());input=gunzip;}
const xml=await read(input,20*1024*1024);if(!/<tv(?:\s|>)/i.test(xml)||/<!ENTITY\s/i.test(xml))return json(res,422,{error:'Guia XMLTV inválido'});
res.writeHead(200,{'Content-Type':'application/xml; charset=utf-8'});return res.end(xml);
}
if(path==='/cloud'&&req.method==='POST'){stage='cloud-auth';
if(req.headers.origin!==origin)return json(res,403,{error:'Origem inválida'});
const ip=req.socket.remoteAddress,n=(limits.get(ip)||0)+1;limits.set(ip,n);if(n>20)return json(res,429,{error:'Limite temporário'});makeRoom();
const b=JSON.parse(await read(req,8192));if(!b.mac_address||!b.device_key||!b.playlist_id)return json(res,400,{error:'Identificação necessária'});
let p;try{p=await staging.getPlaylist(b)}catch{return json(res,403,{error:'Lista não autorizada'});}
if(!p||typeof p.payload!=='string')return json(res,403,{error:'Lista não autorizada'});
let raw=p.payload;stage='cloud-catalog';
const session={id:token(),links:new Map(),exp:Date.now()+12*3600000,active:0,epgXc:xcGuideSource(raw)};
let input;
if(/^https?:\/\//i.test(raw)){stage='cloud-provider-request';const q=await follow(raw);if(q.res.statusCode!==200){const status=q.res.statusCode;q.res.destroy();return json(res,[401,403,429].includes(status)?status:502,{error:'Fornecedor retornou HTTP '+status});}input=q.res;}
else{input=[Buffer.from(raw)];}
stage='cloud-catalog-read';const registered=await registerCloudCatalog(input,session);
makeRoom(session);sessions.set(session.id,session);console.info('IPTV cloud catalog registered:',registered.items,'limited:',registered.limited);return json(res,200,{session:session.id,items:registered.items,limited:registered.limited});
}
if(path==='/vod/renew'&&req.method==='POST'){
 if(req.headers.origin!==origin)return json(res,403,{error:'Origem inválida'});
 const ip=req.socket.remoteAddress,n=(limits.get(ip)||0)+1;limits.set(ip,n);if(n>20)return json(res,429,{error:'Limite temporário'});
 const b=JSON.parse(await read(req,8192));if(!['movie','series'].includes(b.scope))return json(res,400,{error:'Categoria inválida'});
 let base,creds,renewalOutput=b.output;
 if((b.code||Object.hasOwn(b,'server'))&&b.user&&b.pass){base=xcBase(await resolveXcCode(b));creds={user:b.user,pass:b.pass};}
 else if(b.url){const u=new URL(b.url);if(!/\/get\.php$/i.test(u.pathname)||!u.searchParams.get('username')||!u.searchParams.get('password'))return json(res,422,{error:'Fonte sem catálogo XC'});base=xcBase(u.href);creds={user:u.searchParams.get('username'),pass:u.searchParams.get('password')};renewalOutput=u.searchParams.get('output')||renewalOutput;}
 else return json(res,400,{error:'Credenciais necessárias'});
 if(renewals>=1)return json(res,429,{error:'Renovação em andamento. Aguarde e tente novamente.'});
 renewals++;stage='vod-targeted-renew';const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),25000),cancel=()=>controller.abort();res.once('close',cancel);
 try{let s={id:token(),links:new Map(),exp:Date.now()+12*3600000,active:0};let result=null,source='xc-api';
 // Authorization is checked once, before reading the M3U. Explicit 401/403/429
 // from any request is final; an older address is never tried after refusal.
 if(b.scope==='movie'){const auth=await xcJson(xcEndpoint(base,creds),controller.signal);if(!accountSummary(auth).authorized)throw Error('Conta XC não autorizada');result=await renewMovieFromM3u(base,creds,renewalOutput,s,controller.signal);if(result)source='original-m3u';else s={id:token(),links:new Map(),exp:Date.now()+12*3600000,active:0};}
 if(!result)result=await xcCatalog(base,creds,s,b.scope,controller.signal,b.scope==='movie');
 makeRoom(s);sessions.set(s.id,s);console.info('IPTV VOD targeted renewal:',b.scope,'items:',s.links.size+(s.series?.size||0),'source:',source);return json(res,200,result);}
 catch(e){if(controller.signal.aborted){if(!res.destroyed)return json(res,504,{error:'Tempo excedido ao renovar catálogo VOD'});return;}throw e;}
 finally{renewals--;clearTimeout(timer);res.removeListener('close',cancel);}
}
if((path==='/xc'||path==='/m3u')&&req.method==='POST'){
 if(req.headers.origin!==origin)return json(res,403,{error:'Origem inválida'});
 const ip=req.socket.remoteAddress,n=(limits.get(ip)||0)+1;limits.set(ip,n);
 if(n>20)return json(res,429,{error:'Limite temporário'});
 if(renewals>=1)return json(res,429,{error:'Importação em andamento. Aguarde e tente novamente.'});
 renewals++;
 const controller=new AbortController(),cancel=()=>controller.abort(),timer=setTimeout(cancel,180000);res.on('close',cancel);
 try{
  makeRoom();const b=JSON.parse(await read(req,8192));let u,base;
  stage=path==='/m3u'?'m3u-catalog-request':'xc-catalog-request';
  if(path==='/m3u')u=new URL(b.url);
  else{
   if(!b.user||!b.pass)throw Error('Credenciais necessárias');
   base=xcBase(await resolveXcCode(b));u=new URL('get.php',base);
   u.search=new URLSearchParams({username:b.user,password:b.pass,type:'m3u_plus',output:['ts','mpegts','hls','m3u8'].includes(b.output)?b.output:'m3u8'});
  }
  let catalog,lastError,directFormat=null,s;
  for(const format of requestedOutputs(u)){
   s={id:token(),links:new Map(),exp:Date.now()+12*3600000,active:0};
   try{
    if(format)u.searchParams.set('output',format);
    // The timeout is scoped to the M3U import only. Never retry an HTTP denial.
    const x=path==='/m3u'?await connectM3uCatalog(timeout=>follow(u.href,undefined,controller.signal,catalogAccept,timeout),controller.signal):await follow(u.href,undefined,controller.signal,catalogAccept);
    if(x.res.statusCode!==200){
     const status=x.res.statusCode,contentType=String(x.res.headers['content-type']||'').split(';')[0];
     console.warn('IPTV catalog response:',status,'stage:',stage,'content:',/^[a-zA-Z0-9.+-]+\/[a-zA-Z0-9.+-]+$/.test(contentType)?contentType:'unknown','redirected:',x.u.href!==u.href);
     x.res.destroy();throw Error('Fornecedor retornou HTTP '+status);
    }
    const mime=streamMime(x.res.headers['content-type']||'');
    if(path==='/m3u'&&!/\/get\.php$/i.test(u.pathname)&&mime&&mime!=='m3u8'){directFormat=mime;x.res.destroy();lastError=null;break;}
    stage='catalog-stream-read';catalog=await readCatalog(x.res,x.u.href,url=>proxied(s,url));
    if(path==='/xc'&&catalog.isHls)throw Error('Lista inválida');
    lastError=null;break;
   }catch(e){lastError=e;catalog=null;s=null;if(controller.signal.aborted||(!/^Fornecedor retornou HTTP (400|404|415|422)$/.test(e.message)&&e.message!=='Lista inválida'))break;}
  }
  const fallback=async(base,credentials)=>{
   const session={id:token(),links:new Map(),exp:Date.now()+12*3600000,active:0};
   const data=await xcCatalog(base,credentials,session,null,controller.signal);
   makeRoom(session);sessions.set(session.id,session);return json(res,200,data);
  };
  if(controller.signal.aborted){if(res.destroyed)return;throw Error('Timeout');}
  if(lastError){if(path!=='/xc'||/^Fornecedor retornou HTTP (401|403|429)$/.test(lastError.message))throw lastError;return await fallback(base,b);}
  if(path==='/m3u'&&/\/get\.php$/i.test(u.pathname)&&catalog?.isHls){
   const user=u.searchParams.get('username'),pass=u.searchParams.get('password');
   if(user&&pass){console.info('IPTV M3U get.php returned a media manifest; XC catalog fallback used');return await fallback(xcBase(u.href),{user,pass});}
  }
  const lines=directFormat?['#EXTM3U','#EXTINF:-1,Transmissão direta',proxyOrigin+link(s,u.href)+'?format='+directFormat]:catalog?.isHls?['#EXTM3U','#EXTINF:-1,Transmissão HLS',proxyOrigin+link(s,u.href)+'?format=m3u8']:catalog.lines;
  if(!s.links.size)return json(res,422,{error:'Lista sem transmissões válidas'});
  s.epgXc=path==='/xc'?{base:base.href,user:b.user,pass:b.pass}:xcGuideSource(u.href);
  makeRoom(s);sessions.set(s.id,s);
  console.info('IPTV catalog imported:',catalog?.count??1,'bounded:',!!catalog?.limited,'output bytes:',catalog?.outputBytes??0);
  return await sendCatalog(res,lines,catalog?.warnings||[]);
 }finally{renewals--;clearTimeout(timer);res.removeListener('close',cancel);}
}
// Separate non-media EPG request: no additional playback connection and no
// alternate route when the supplier rejects the query.
const guideMatch=path.match(/^\/guide\/([a-f0-9]{48})\/([a-f0-9]{48})$/);
if(guideMatch&&req.method==='GET'){
 if(!allowedCapabilityRead(req))return json(res,403,{error:'Origem inválida',code:'INVALID_ORIGIN'});
 const s=sessions.get(guideMatch[1]),key=guideMatch[2];
 if(!s||s.exp<Date.now())return json(res,410,{error:'Sessão expirada'});
 const raw=s.links.get(key),source=s.epgXc||s.xc;
 if(!raw)return json(res,404,{error:'Canal não localizado no catálogo'});
 if(['&kind=series','&kind=filmes'].includes(s.kinds?.get(key)||streamKind(raw)))return json(res,422,{error:'Guia disponível somente para canais'});
 const id=xcGuideChannel(raw,source);
 if(!id)return json(res,200,{programs:[],available:false});
 const now=Date.now();
 if(!s.guideRate||now-s.guideRate.at>=60000)s.guideRate={at:now,count:0};
 if(s.guideDenied)return json(res,403,{error:'Fornecedor não autorizou o guia'});
 if(s.guideRate.count>=15||guideRequests>=3)return json(res,429,{error:'Guia temporariamente ocupado'});
 s.guideRate.count++;guideRequests++;
 const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),12000),cancel=()=>controller.abort();
 res.once('close',cancel);
 try{
  const u=xcEndpoint(new URL(source.base),source,'get_short_epg',{stream_id:id,limit:'16'});
  const x=await follow(u.href,undefined,controller.signal,'application/json');
  if(x.res.statusCode!==200){
   const status=x.res.statusCode;x.res.destroy();
   if(status===401||status===403)s.guideDenied=true;
   return json(res,[401,403,429].includes(status)?status:502,{error:'Guia do fornecedor indisponível',upstreamStatus:status});
  }
  const data=JSON.parse(await read(x.res,512*1024));
  const programs=normalizeShortGuide(data);
  return json(res,200,{programs,available:programs.length>0});
 }catch(e){if(!res.destroyed)return json(res,502,{error:'Guia do fornecedor indisponível'});}
 finally{guideRequests--;clearTimeout(timer);res.removeListener('close',cancel);}
}
const seriesMatch=path.match(/^\/series\/([a-f0-9]{48})\/([a-f0-9]{48})$/);
if(seriesMatch&&req.method==='GET'){
 if(!allowedCapabilityRead(req))return json(res,403,{error:'Origem inválida',code:'INVALID_ORIGIN'});
 const s=sessions.get(seriesMatch[1]),entry=s?.series?.get(seriesMatch[2]);
 if(!s||s.exp<Date.now())return json(res,410,{error:'Sessão expirada. Renove a lista IPTV.'});
 if(!entry)return json(res,404,{error:'Série não encontrada no catálogo autorizado.'});
 const ip=req.socket.remoteAddress,n=(limits.get(ip)||0)+1;limits.set(ip,n);if(n>20)return json(res,429,{error:'Limite temporário'});
 stage='series-catalog-request';console.info('IPTV series: loading episodes');
 const controller=new AbortController(),deadline=setTimeout(()=>controller.abort(),20000),cancel=()=>controller.abort();
 res.once('close',cancel);
 try{
   const base=new URL(s.xc.base),data=await xcJson(xcEndpoint(base,s.xc,'get_series_info',{series_id:entry.id}),controller.signal);
   const lines=['#EXTM3U'],seen=new Set();let count=0;
   const positive=(v,fallback)=>{const x=Number(v);return Number.isInteger(x)&&x>0?x:fallback;};
   // XC providers return seasons as arrays or objects keyed by season/episode.
   const groups=Array.isArray(data?.episodes)&&data.episodes.every(e=>e&&typeof e==='object'&&('id' in e||'episode_id' in e))?[['',data.episodes]]:Object.entries(data?.episodes||{});
   for(const [season,group] of groups){
     const episodes=Array.isArray(group)?group:Object.values(group&&typeof group==='object'?group:{});
     for(const episode of episodes){
       if(count>=1000)break;if(!episode||typeof episode!=='object')continue;
       const id=String(episode.id??episode.episode_id??'');if(seen.has(id))continue;
       const url=xcVodAddress(base,s.xc,'series',id,episode);if(!url)continue;
       const seasonNum=positive(episode.season,positive(episode.season_number,positive(season,0)));
       const episodeNum=positive(episode.episode_num,positive(episode.episode_number,0));
       const title=String(entry.name||'Série')+(seasonNum&&episodeNum?' S'+String(seasonNum).padStart(2,'0')+'E'+String(episodeNum).padStart(2,'0'):' — '+String(episode.title||'Episódio '+(count+1)));
       lines.push(...m3uEntry(title,entry.group,episode.info?.movie_image||entry.logo,'',proxied(s,url,'series')));seen.add(id);count++;
     }
   }
   if(!count)return json(res,422,{error:'Nenhum episódio disponível'});
   s.exp=Date.now()+12*3600000;console.info('IPTV series: episodes loaded',count);return json(res,200,{playlist:lines.join('\n')});
 }catch(e){
   if(res.destroyed)return;
   if(controller.signal.aborted){console.warn('IPTV series: upstream timeout');return json(res,504,{error:'Tempo excedido ao consultar episódios do fornecedor.'});}
   const match=/^Fornecedor retornou HTTP (\d{3})$/.exec(e.message);
   if(match){const status=Number(match[1]);if(status>=400&&status<=599){console.warn('IPTV series upstream status:',status);return json(res,status,{error:'Fornecedor retornou HTTP '+status});}}
   throw e;
 }finally{clearTimeout(deadline);res.removeListener('close',cancel);}
}

const diag=path.match(/^\/stream-status\/([a-f0-9]{48})\/([a-f0-9]{48})$/);if(diag&&req.method==='GET'){if(!allowedCapabilityRead(req))return json(res,403,{error:'Origem inválida',code:'INVALID_ORIGIN'});const s=sessions.get(diag[1]);if(!s||s.exp<Date.now())return json(res,410,{error:'Sessão expirada. Renove a lista.'});if(!s.links.has(diag[2]))return json(res,404,{error:'Transmissão não localizada no catálogo autorizado'});return json(res,200,{failure:s.failures?.get(diag[2])||null,media:s.mediaTypes?.get(diag[2])||null});}
const m=path.match(/^\/stream\/([a-f0-9]{48})\/([a-f0-9]{48})$/);if(!m||req.method!=='GET')return json(res,404,{error:'Não encontrado'});const s=sessions.get(m[1]),url=s?.links.get(m[2]);if(!s||s.exp<Date.now()){console.info('IPTV media: session expired');return json(res,410,{error:'Sessão expirada. Reimporte a lista IPTV para renovar o acesso.'});}if(!url){console.warn('IPTV media: item absent from authorized catalog');return json(res,404,{error:'Transmissão não localizada no catálogo autorizado'});}streamSession=s;streamKey=m[2];stage='live-media-connect';if(!s.failures)s.failures=new Map();s.failures.delete(streamKey);s.exp=Date.now()+12*3600000;if(active>=12||s.active>=6){s.failures.set(streamKey,{status:429,message:'Limite de conexões (HTTP 429)',at:Date.now()});return json(res,429,{error:'Limite de conexões'});}active++;s.active++;let released=false;const release=()=>{if(!released){released=true;active--;s.active--}};const controller=new AbortController();res.on('close',()=>{release();controller.abort();});const movieCompat=new URL(req.url,'http://localhost').searchParams.get('movieCompat')==='1';const mediaKind=s.kinds?.get(streamKey)||streamKind(url);const isMovie=mediaKind==='&kind=filmes';if(movieCompat&&!isMovie)return json(res,400,{error:'Modo compatível reservado a filmes'});if(movieCompat&&req.headers.range&&!/^bytes=0-\d*$/.test(req.headers.range))return json(res,416,{error:'Modo compatível sem avanço por bytes'});const x=await follow(url,movieCompat?undefined:req.headers.range,controller.signal,'*/*');if(res.destroyed){x.req.destroy();x.res.destroy();return;}res.on('close',()=>{x.req.destroy();x.res.destroy();});if(x.res.statusCode>=400){const status=x.res.statusCode;x.res.destroy();s.failures.set(streamKey,{status,message:'Fornecedor retornou HTTP '+status,at:Date.now()});console.warn('IPTV media status:',status,'kind:',isMovie?'movie':mediaKind==='&kind=series'?'series':'other','redirected:',x.u.href!==url,'range requested:',!!req.headers.range);return json(res,status,{error:'Fornecedor retornou HTTP '+status});}stage='live-media-body';const ct=x.res.headers['content-type']||'',hint=formatHint(x.u.href);let bodyStream=x.res,manifest=/mpegurl/i.test(ct),observed=null;
if(movieCompat||(!req.headers.range&&(manifest||hint==='m3u8'||hint==='mpegts'||hint==='auto'||!ct||/octet-stream|text\/plain|text\/html|application\/json|video\/mp2t/i.test(ct)))){const peek=await peekMedia(x.res);bodyStream=peek.payload;res.on('close',()=>bodyStream.destroy());observed=detectMediaBytes(peek.prefix);manifest=observed==='m3u8';if(observed==='document'||/text\/html|application\/json/i.test(ct)){bodyStream.destroy();const message='Fornecedor retornou uma página ou documento, não vídeo (HTTP 200)';s.failures.set(streamKey,{status:502,message,at:Date.now()});console.warn('IPTV media: non-media response');return json(res,502,{error:message});}if(!manifest&&/mpegurl/i.test(ct)&&!observed){bodyStream.destroy();const message='Manifesto HLS inválido';s.failures.set(streamKey,{status:502,message,at:Date.now()});return json(res,502,{error:message});}}
if(movieCompat){if(observed!=='mkv'){bodyStream.destroy();return json(res,415,{error:'Modo compatível requer filme MKV confirmado'});}return convertMovie(bodyStream,res,s,streamKey);}const actual=observed||streamMime(ct)||hint;const compat=new URL(req.url,'http://localhost').searchParams.get('compat')==='1';if(compat&&['mpegts','flv'].includes(observed)&&!req.headers.range){return convertLive(bodyStream,res,s,streamKey,observed);}if(compat&&['m3u8','mpd'].includes(observed)){console.info('IPTV compatibility mode bypassed: native manifest playback',observed);}else if(compat){bodyStream.destroy();const message='FFmpeg: entrada TS ou FLV não confirmada';s.failures.set(streamKey,{status:415,message,at:Date.now()});console.warn('IPTV conversion rejected: input signature',observed||'unknown');return json(res,415,{error:message});}if(!s.mediaTypes)s.mediaTypes=new Map();if(!s.mediaTypes.has(streamKey)&&s.mediaTypes.size<10000){s.mediaTypes.set(streamKey,{format:actual,at:Date.now()});if(s.mediaTypes.size<=20)console.info('IPTV media: accepted',x.res.statusCode,'format:',actual,'byte signature:',observed||'unconfirmed');}
if(manifest){const raw=await read(bodyStream,16*1024*1024);if(!/^\s*\uFEFF?#EXTM3U/i.test(raw))return json(res,502,{error:'Manifesto HLS inválido'});const body=hlsManifest(raw,s,x.u);res.writeHead(200,{'Content-Type':'application/vnd.apple.mpegurl'});return res.end(body)}const headers={};for(const k of ['content-type','content-length','content-range','accept-ranges'])if(x.res.headers[k])headers[k]=x.res.headers[k];if(observed||!headers['content-type']||/octet-stream|text\/plain/i.test(headers['content-type'])){const type=observed||formatHint(x.u.href);const mimes={mpegts:'video/mp2t',mp4:'video/mp4',m4v:'video/mp4',webm:'video/webm',mkv:'video/x-matroska',flv:'video/x-flv',mp3:'audio/mpeg',aac:'audio/aac',mpd:'application/dash+xml'};if(mimes[type])headers['content-type']=mimes[type];}res.writeHead(x.res.statusCode,headers);bodyStream.on('error',()=>{if(!res.destroyed){s.failures.set(streamKey,{status:502,message:'Transmissão interrompida pelo fornecedor',at:Date.now()});res.destroy();}});bodyStream.pipe(res);
}catch(e){if(res.destroyed||e.code==='ABORT_ERR')return;if(e instanceof XcCodeError&&!res.headersSent)return json(res,e.status,{error:e.message,stage:'xc-access-code'});const safe=['Destino não permitido','URL inválida','Credenciais necessárias','Conta XC não autorizada','Conta XC sem catálogo disponível','Lista inválida','Limite excedido','Limite de links','Limite temporário de memória do catálogo','Limite de leitura do catálogo','Linha de catálogo inválida','Corpo do catálogo indisponível','Lista sem transmissões','Timeout','Tempo de resposta do fornecedor excedido','Redirecionamentos excessivos'];const msg=safe.includes(e.message)||/^Fornecedor retornou HTTP \d{3}$/.test(e.message)?e.message:({ENOTFOUND:'Servidor não encontrado (DNS)',EAI_AGAIN:'DNS temporariamente indisponível',ECONNREFUSED:'Servidor recusou conexão',ECONNRESET:'Conexão interrompida pelo fornecedor',ETIMEDOUT:'Tempo de conexão excedido',ENETUNREACH:'Rede do fornecedor inacessível',EHOSTUNREACH:'Host do fornecedor inacessível',ERR_INVALID_IP_ADDRESS:'Falha na resolução do endereço IP',ERR_INVALID_ARG_TYPE:'Falha interna na conexão do proxy',UND_ERR_CONNECT_TIMEOUT:'Tempo de conexão da nuvem excedido',UND_ERR_SOCKET:'Conexão com a nuvem interrompida',ERR_STREAM_PREMATURE_CLOSE:'Transmissão encerrada antes do esperado'}[e.code||e.cause?.code]||(e.name==='TimeoutError'?'Tempo de resposta excedido':stage==='cloud-catalog-read'?'Falha ao ler o catálogo sincronizado':stage==='cloud-source-request'?'Falha ao solicitar o catálogo da nuvem':stage==='cloud-provider-request'?'Falha ao solicitar a lista ao fornecedor':'Falha na conexão com fornecedor'));if(streamSession&&streamKey){if(!streamSession.failures)streamSession.failures=new Map();streamSession.failures.set(streamKey,{status:502,message:msg,at:Date.now()});}console.warn('XC request failed:',msg,'stage:',stage,'code:',String(e.code||e.cause?.code||e.name||'unknown').replace(/[^a-zA-Z0-9_-]/g,''));if(!res.headersSent){const upstreamStatus=/^Fornecedor retornou HTTP (\d{3})$/.exec(msg);const code=upstreamStatus?Number(upstreamStatus[1]):null;json(res,code===401||code===403||code===429?code:502,{error:msg,stage,...(code?{upstreamStatus:code}:{})});}else res.destroy()}}).listen(process.env.PORT||10000);
