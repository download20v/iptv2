const {test}=require('node:test'), assert=require('node:assert/strict'), fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const html=fs.readFileSync(path.join(__dirname,'../index.html'),'utf8'),base='https://lumiaplay-v40-homologacao.onrender.com';
const id='a'.repeat(48),key='b'.repeat(48),newid='c'.repeat(48);
const addr=(r='stream',session=id,k=key)=>base+'/'+r+'/'+session+'/'+k+'?kind=series&catalog=1';
const tick=()=>new Promise(r=>setImmediate(r));
function setup(extra={}){
 const items=[],pl={id:'pl-test',type:'m3u',items,url:'https://fixture.example/list.m3u'};
 const prompt={classList:{add(){prompt.visible=false},remove(){prompt.visible=true}},visible:false};
 const spinner={visible:true,classList:{add(){spinner.visible=false},remove(){spinner.visible=true}}};
 const context={URL,Date,Error,Promise,Map,Set,AbortController,Response,TextEncoder,crypto:require('node:crypto').webcrypto,Event,setTimeout:(f,t)=>setTimeout(f,t>=20000?40:t),clearTimeout,location:{protocol:'https:'},document:{getElementById:id=>id==='player-loading'?spinner:prompt},tvPrefs:{vodPlayer:'auto'},managedPref:(_key,value)=>value,managedLocked:()=>false,getActivePlaylist:()=>pl,temporaryPlaylistSources:new Map(),playbackImports:new Map(),seriesCache:new Map(),appState:{},preferredXcOutput:()=> 'mpegts',streamFormatHint:()=> 'file',parseM3UText:s=>JSON.parse(s),liveSessionInfo:async()=>null,...extra};
 vm.createContext(context);
 vm.runInContext(html.slice(html.indexOf('    // Automatic player selection:'),html.indexOf('    async function readCatalogResponse('))+html.slice(html.indexOf('    function vodError('),html.indexOf('    function attachResolvedStream('))+html.slice(html.indexOf('    // ALVES PLAY VOD:'),html.indexOf('    // 5. NAVEGAÇÃO ENTRE TELAS'))+html.slice(html.indexOf('    function isSeriesCatalog('),html.indexOf('    function episodeNumbers(')),context);
 return {c:context,pl,prompt,spinner};
}
function response(data,status=200){return new Response(JSON.stringify(data),{status,headers:{'Content-Type':'application/json'}});}
class Video extends EventTarget{
 constructor(play){super();this.isConnected=true;this.paused=true;this.muted=false;this._play=play;this.calls=0;}
 canPlayType(){return '';}load(){} pause(){this.paused=true;}removeAttribute(){delete this.src;}play(){this.calls++;return this._play(this);}
}
test('recognizes series even if query order changes; rejects unknown host',()=>{const {c}=setup();assert(c.isSeriesCatalog({type:'series',url:base+'/series/'+id+'/'+key+'?catalog=1&kind=series'}));assert(!c.isSeriesCatalog({type:'series',url:'https://other.example/series/'+id+'/'+key+'?catalog=1'}));});
test('series expired: renew once, match stable hash, return episodes tagged to parent',async()=>{const {c,pl}=setup();const parent={id:'parent',type:'series',name:'Série',category:'SÉRIES',url:addr('series')},fresh={...parent,url:addr('series',newid)},ep={id:'ep',type:'series',name:'Série S02E01',category:'SÉRIES',url:addr('stream',newid)};
let calls=[];c.fetch=async url=>{calls.push(url);if(url===parent.url&&calls.length===1)return response({error:'Sessão expirada'},410);if(url.endsWith('/m3u'))return response({playlist:JSON.stringify([fresh])});return response({playlist:JSON.stringify([ep])});};const result=await c.fetchSeriesEpisodes(parent,pl);assert.equal(result.length,1);assert.equal(result[0]._seriesParentId,'parent');assert.equal(parent.url,fresh.url);assert.equal(calls.length,3);});
test('403 supplier: do not refresh or bypass access denial',async()=>{const {c,pl}=setup();let count=0;c.fetch=async()=>{count++;return response({error:'Fornecedor retornou HTTP 403'},403);};await assert.rejects(c.fetchSeriesEpisodes({type:'series',url:addr('series')},pl),/403/);assert.equal(count,1);});
test('timeout terminates loading',async()=>{const {c}=setup();c.fetch=async(_,o)=>new Promise((_,reject)=>o.signal.addEventListener('abort',()=>reject(Object.assign(Error('abort'),{name:'AbortError'}))));await assert.rejects(c.vodJson(base+'/test'),/Tempo excedido/);});
test('native autoplay muted fallback starts movie, releases player',async()=>{const {c,prompt}=setup();const video=new Video(v=>{if(!v.muted)return Promise.reject(Object.assign(Error(),{name:'NotAllowedError'}));v.paused=false;v.dispatchEvent(new Event('playing'));return Promise.resolve();});let ready=0;const h=c.attachLegacyVodStream(video,base+'/movie.mp4',()=>ready++,assert.fail);await tick();assert.equal(ready,1);assert.equal(video.calls,2);assert.equal(video.muted,true);assert(prompt.visible);h.destroy();assert.equal(video.src,undefined);assert(video.paused);});
test('autoplay completely denied: explicit gesture, no infinite spinner',async()=>{const {c,prompt,spinner}=setup();const video=new Video(()=>Promise.reject(Object.assign(Error(),{name:'NotAllowedError'})));let error=null;const h=c.attachLegacyVodStream(video,base+'/movie.mp4',()=>{},e=>error=e);await tick();assert(prompt.visible);assert.equal(spinner.visible,false);
assert.equal(video.calls,2);await new Promise(r=>setTimeout(r,60));assert.equal(error,null);h.destroy();});
test('native provider refusal detected by status and no alternative requests',async()=>{const {c}=setup({liveSessionInfo:async()=>({failure:{status:403,message:'Fornecedor retornou HTTP 403',at:Date.now()}})});const v=new Video(()=>Promise.reject(Object.assign(Error(),{name:'NotSupportedError'})));let error;const h=c.attachLegacyVodStream(v,addr(),()=>{},e=>error=e);await tick();assert.match(error,/403/);assert.equal(v.calls,1);h.destroy();});
test('VOD renews expired session exactly once and keeps original content identity',async()=>{const {c,pl}=setup();const old={type:'filmes',name:'Filme',category:'FILMES',url:addr()},fresh={...old,url:addr('stream',newid)};let urls=[],error;c.fetch=async()=>response({playlist:JSON.stringify([fresh])});c.attachLegacyVodStream=(v,u,ok,fail)=>{urls.push(u);if(urls.length===1)queueMicrotask(()=>fail('Sessão expirada (HTTP 410)'));return {destroy(){}};};const h=c.attachVodPlayback({isConnected:true},old,pl,()=>{},e=>error=e);await tick();await tick();assert.deepEqual(urls,[addr(),fresh.url]);assert.equal(error,undefined);h.destroy();});
test('proxy origin error is distinguished from a provider refusal',async()=>{
 const {c}=setup({liveSessionInfo:async()=>({status:403,code:'INVALID_ORIGIN',error:'Origem inválida'})});
 const v=new Video(()=>Promise.reject(Object.assign(Error(),{name:'NotSupportedError'})));
 let error;const h=c.attachLegacyVodStream(v,addr(),()=>{},e=>error=e);await tick();
 assert.match(error,/Origem do aplicativo não autorizada/);assert.doesNotMatch(error,/Fornecedor/);assert.equal(v.calls,1);h.destroy();
});
test('concurrent expired series share one targeted import; cached new session rescues another stale item',async()=>{
 const {c,pl}=setup();pl.url='https://fixture.example/get.php?username=fixture&password=fixture';
 const first={id:'one',type:'series',name:'One',url:addr('series')},second={id:'two',type:'series',name:'Two',url:addr('series',id,'d'.repeat(48))};
 const fresh=[{...first,url:addr('series',newid)},{...second,url:addr('series',newid,'d'.repeat(48))}];
 let calls=0,release;c.fetch=async(url,o)=>{assert.equal(url,base+'/vod/renew');assert.equal(JSON.parse(o.body).scope,'series');calls++;await new Promise(r=>release=r);return response({playlist:JSON.stringify(fresh)});};
 const p=c.refreshVodItems(pl,true,first,'series'),q=c.refreshVodItems(pl,true,second,'series');
 await tick();assert.equal(calls,1);release();await Promise.all([p,q]);
 await c.refreshVodItems(pl,true,second,'series');assert.equal(calls,1);
});
test('known expired movie session renews before touching media player',async()=>{
 const old={type:'filmes',name:'Filme',category:'FILMES',url:addr()},fresh={...old,url:addr('stream',newid)};
 const {c,pl}=setup({liveSessionInfo:async()=>({status:410})});pl.url='https://fixture.example/get.php?username=fixture&password=fixture';
 let calls=0,played=[];c.fetch=async(url,o)=>{assert.equal(url,base+'/vod/renew');assert.equal(JSON.parse(o.body).scope,'movie');calls++;return response({playlist:JSON.stringify([fresh])});};
 c.attachLegacyVodStream=(v,u)=>{played.push(u);return {destroy(){}};};
 const h=c.attachVodPlayback({isConnected:true},old,pl,()=>{},assert.fail);
 await tick();await tick();assert.deepEqual(played,[fresh.url]);assert.equal(calls,1);h.destroy();
});
test('movie MKV auto mode uses one lightweight compatibility fallback on codec error',async()=>{
 const {c}=setup({liveSessionInfo:async()=>({media:{format:'mkv'}}),setTimeout});
 const url=base+'/stream/'+id+'/'+key+'?format=mkv&kind=filmes';
 let played=[],ready=0,error;
 const v=new Video(video=>{played.push(video.src);if(played.length===1)return Promise.reject(Object.assign(Error(),{name:'NotSupportedError'}));video.paused=false;video.dispatchEvent(new Event('playing'));return Promise.resolve();});
 const h=c.attachLegacyVodStream(v,url,()=>ready++,e=>error=e,{movie:true});await new Promise(r=>setTimeout(r,420));
 assert.equal(played.length,2);assert.equal(new URL(played[1]).searchParams.get('movieCompat'),'1');assert.equal(ready,1);assert.equal(error,undefined);h.destroy();
});
test('film HTTP 403 does not trigger fallback or additional provider attempts',async()=>{
 const {c}=setup({liveSessionInfo:async()=>({media:{format:'mkv'},failure:{status:403,message:'Fornecedor retornou HTTP 403',at:Date.now()}})});
 const v=new Video(()=>Promise.reject(Object.assign(Error(),{name:'NotSupportedError'})));let error;
 const h=c.attachLegacyVodStream(v,base+'/stream/'+id+'/'+key+'?format=mkv&kind=filmes',()=>{},e=>error=e,{movie:true});
 await tick();assert.match(error,/Fornecedor recusou acesso ao filme \(HTTP 403\)/);assert.equal(v.calls,1);h.destroy();
});
