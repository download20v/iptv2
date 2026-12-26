/* Executes the real app in a simulated DOM/media environment. No remote
   catalogs, provider requests, TV firmware or real video decoding. */
const {test}=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const path=require('node:path');
const V=require('../assets/vod-history.js');
const C=require('../assets/vod-catalog.js');
const R=require('../assets/playlist-recovery.js');
const {webcrypto}=require('node:crypto');
const app=fs.readFileSync(path.join(__dirname,'../assets/app.js'),'utf8');
const html=fs.readFileSync(path.join(__dirname,'../index.html'),'utf8');
function storage(seed={}){return {getItem:k=>seed[k]??null,setItem:(k,v)=>seed[k]=v,removeItem:k=>delete seed[k]};}
function fixture(store=storage()){
 const nodes={},listeners={},timers=new Map();let timerId=0;
 function node(id){
   if(nodes[id])return nodes[id];
   const attrs={},classes=new Set(),events={};
   const x={id,isConnected:true,hidden:['player-options','vod-controls','player-retry','lumia-notifications','vod-reconnect'].includes(id),disabled:false,
     textContent:'',innerHTML:'',style:{},dataset:{},classList:{contains:k=>classes.has(k),add:(...names)=>names.forEach(k=>classes.add(k)),remove:(...names)=>names.forEach(k=>classes.delete(k)),toggle:(k,b)=>b?classes.add(k):classes.delete(k)},
     querySelector:k=>node(id+':'+k),querySelectorAll:()=>[],setAttribute:(k,v)=>attrs[k]=String(v),getAttribute:k=>attrs[k]??null,removeAttribute:k=>delete attrs[k],
     addEventListener:(k,v)=>events[k]=v,removeEventListener:k=>delete events[k],dispatchEvent:e=>events[e.type]?.(e),getBoundingClientRect:()=>({width:100,height:20}),
     focus(){},scrollIntoView(){},closest(){return null;}};
   nodes[id]=x;return x;
 }
 const v=node('tv-video-element');
 Object.assign(v,{currentTime:0,duration:NaN,paused:true,ended:false,readyState:0,seeking:false,seekable:{length:0},
   play(){this.paused=false;this.onplaying?.();return Promise.resolve();},pause(){if(!this.paused){this.paused=true;this.onpause?.();}},
   load(){this.currentTime=0;this.duration=NaN;this.readyState=0;this.seekable={length:0};this.ended=false;this.paused=true;}});
 const document={getElementById:node,querySelector:()=>null,querySelectorAll:()=>[],addEventListener:(k,fn)=>listeners[k]=fn,hidden:false,body:{style:{}}};
 const window={addEventListener:(k,fn)=>listeners[k]=fn};
 const c=vm.createContext({window,document,localStorage:store,LumiaVod:V,LumiaCatalog:C,LumiaRecovery:R,URL,Event,AbortController,crypto:webcrypto,TextEncoder,console,setInterval:()=>1,clearInterval(){},setTimeout:(fn,ms)=>{const id=++timerId;timers.set(id,{fn,ms});return id;},clearTimeout:id=>timers.delete(id),getComputedStyle:()=>({visibility:'visible'})});
 const run=code=>vm.runInContext(code,c);
 run(app);
 run('const actualAttachStream=attachStreamToVideo;');
 // Replace only external playback binding / focus: retain production app lifecycle and catalog rendering.
 run(`
   setFocusedElement=()=>{};
   showToast=()=>{};
   attachStreamToVideo=(video,url,ready,error)=>{
     window.lastURL=url;window.mediaReady=ready;window.mediaError=error;
     return {destroy(){video.pause();video.load();}};
   };
   const movie={id:'m1',type:'filmes',name:'Filme teste',category:'CINEMA',url:'https://example.invalid/movie.mp4'};
   const second={id:'m2',type:'filmes',name:'Outro filme',category:'CINEMA',url:'https://example.invalid/other.mp4'};
   const parent={id:'p',type:'series',name:'Série teste',category:'SERIES',url:'https://galaxstream-xc-proxy.onrender.com/series/'+ 'a'.repeat(48)+'/'+ 'b'.repeat(48)+'?kind=series&catalog=1'};
   const ep1={id:'e1',type:'series',name:'Série teste S01E01',category:'SERIES',url:'https://example.invalid/ep1.mp4'};
   const ep2={id:'e2',type:'series',name:'Série teste S01E02',category:'SERIES',url:'https://example.invalid/ep2.mp4'};
   const channel={id:'c1',type:'canais',name:'Canal teste',category:'TV',url:'https://example.invalid/live.m3u8'};
   appState.playlists=[{id:'pl-a',items:[movie,second,parent,channel]}];appState.activePlaylistId='pl-a';
   currentScreen='catalog';catalogType='filmes';selectedCategory='Todos';
   function setProgress(item,pos,at=1,finished=false){LumiaVod.update(playbackHistory,localStorage,'pl-a',item,pos,1000,finished,at);}
 `);
 function metadata(d=1000){v.duration=d;v.readyState=4;v.seekable={length:1,start:()=>0,end:()=>d};v.onloadedmetadata?.();v.play();}
 return {run,v,node,window,metadata,listeners,store,timers,fire(ms){for(const [id,t] of Array.from(timers))if(t.ms===ms){timers.delete(id);t.fn();}}};
}
test('all VOD controls declared in HTML and history is loaded before application',()=>{
 for(const id of ['vod-controls','vod-seek','vod-play','vod-back','vod-forward','vod-restart','vod-reconnect','player-prev-item','player-next-item'])assert.match(html,new RegExp('id="'+id+'"'));
 assert.ok(html.indexOf('assets/vod-history.js')<html.indexOf('assets/app.js'));
 assert.match(html,/assets\/vod-player\.css/);
});
test('film catalog counts partial history, sorts by recency, and offers resume + restart',()=>{
 const f=fixture();f.run("setProgress(movie,125,10);setProgress(second,240,20);selectedCategory='Continue assistindo';renderVodGridScreen(document.getElementById('app-main'),'filmes')");
 assert.equal(f.window._vodList[0].id,'m2');assert.equal(f.window._vodList.length,2);
 const grid=f.node('app-main').innerHTML;assert.match(grid,/vod-poster-progress/);assert.match(grid,/4:00/);
 f.run("selectedVodItem=movie;renderVodGridScreen(document.getElementById('app-main'),'filmes')");
 assert.match(f.node('app-main').innerHTML,/Continuar assistindo/);assert.match(f.node('app-main').innerHTML,/Recomeçar/);
 assert.match(f.run("renderContinueHome()"),/Continuar assistindo/);
});
test('film closes, writes latest point, and resumes after a simulated app reload',()=>{
 const st=storage(),f=fixture(st);f.run("setProgress(movie,150);openFullscreenPlayer([movie],0)");assert.equal(f.v.controls,false);
 f.metadata();assert.equal(f.v.currentTime,150);
 f.run("seekVodBy(10)");assert.equal(f.v.currentTime,160);
 f.v.currentTime=193;f.run("closePlayer()");
 assert.equal(f.run("historyEntry(movie).position"),193);assert.equal(f.v.controls,true);
 const g=fixture(st);g.run("openFullscreenPlayer([movie],0)");g.metadata();assert.equal(g.v.currentTime,193);
});
test('XC series parent appears before loading; detail resumes correct sorted episode',()=>{
 const f=fixture();f.run("setProgress(ep2,210);catalogType='series';selectedCategory='Continue assistindo';renderVodGridScreen(document.getElementById('app-main'),'series')");
 assert.equal(f.window._vodList[0].id,'p');assert.match(f.node('app-main').innerHTML,/T1 • E2/);
 f.run("seriesCache.set(parent.id,{episodes:[ep2,ep1]});selectedVodItem=parent;playSelectedVod(false)");
 assert.equal(f.window.lastURL,'https://example.invalid/ep2.mp4');assert.equal(f.node('player-next-item').disabled,true);
 f.metadata();assert.equal(f.v.currentTime,210);
 f.v.currentTime=293;f.run("playAdjacentChannel(-1)");
 assert.equal(f.run("historyEntry(ep2).position"),293);assert.equal(f.window.lastURL,'https://example.invalid/ep1.mp4');
 f.metadata();assert.equal(f.v.currentTime,0);f.run("playAdjacentChannel(-1)");assert.equal(f.run('fullPlaylistIndex'),0);
});
test('auto-next completes current episode; manual restart uses zero',()=>{
 const f=fixture();f.run("tvPrefs.autoNext=true;setProgress(ep1,250);openFullscreenPlayer([ep1,ep2],0,{restart:true})");
 f.metadata();assert.equal(f.v.currentTime,0);f.v.currentTime=1000;f.v.ended=true;f.v.onended();
 assert.equal(f.run('historyEntry(ep1).finished'),true);assert.equal(f.window.lastURL,'https://example.invalid/ep2.mp4');
});
test('retry on connection failure preserves checkpoint and reattempts at saved point',()=>{
 const f=fixture();f.run("setProgress(movie,200);openFullscreenPlayer([movie],0)");
 f.window.mediaError('Falha de conexão');assert.equal(f.node('player-retry').hidden,false);assert.equal(f.run('historyEntry(movie).position'),200);
 f.run("retryFullscreenPlayback()");f.metadata();assert.equal(f.v.currentTime,200);
});
test('channel mode retains native controls, no VOD session or episode labels',()=>{
 const f=fixture();f.run("openFullscreenPlayer([channel],0)");
 assert.equal(f.v.controls,true);assert.equal(f.node('vod-controls').hidden,true);assert.equal(f.node('vod-reconnect').hidden,true);
 assert.equal(f.run('fullVodSession'),null);assert.match(f.node('player-next-item').textContent,/Próximo/);assert.equal(f.node('player-next-item').disabled,false);
});
test('hidden or PIN blocked category never appears in continue section or episode queue',()=>{
 const f=fixture();f.run("setProgress(movie,120);tvPrefs.hiddenGroups={'pl-a':['CINEMA']};selectedCategory='Continue assistindo';renderVodGridScreen(document.getElementById('app-main'),'filmes')");
 assert.equal(f.window._vodList.length,0);assert.equal(f.run("renderContinueHome()"),'');
 f.run("tvPrefs.pinHash='hash';tvPrefs.lockedGroups=['SERIES'];seriesCache.set(parent.id,{episodes:[ep1,ep2]});");
 assert.equal(f.run('seriesEpisodes(parent).length'),0);
});
test('visibilitychange and pagehide flush latest time instead of losing last seconds',()=>{
 const f=fixture();f.run("openFullscreenPlayer([movie],0)");f.metadata();f.v.currentTime=48;f.listeners.pagehide();
 assert.equal(f.run('historyEntry(movie).position'),48);
});

test('catalog selects next unfinished episode if earlier episode is completed',()=>{
 const f=fixture();f.run("setProgress(ep1,0,10,true);seriesCache.set(parent.id,{episodes:[ep2,ep1]});selectedVodItem=parent;playSelectedVod(false)");
 assert.equal(f.window.lastURL,'https://example.invalid/ep2.mp4');
});
test('long buffering exposes retry, saves position and dismisses retry on recovery',()=>{
 const f=fixture();f.run("openFullscreenPlayer([movie],0)");f.metadata();f.v.currentTime=52;f.v.onwaiting();
 f.fire(20000);assert.equal(f.node('player-retry').hidden,false);assert.match(f.node('vod-status').textContent,/interrompida/);assert.equal(f.run('historyEntry(movie).position'),52);
 f.v.currentTime=53;f.v.ontimeupdate();assert.equal(f.node('player-retry').hidden,true);
 f.v.onstalled();f.run('closePlayer()');f.fire(20000);assert.equal(f.node('player-retry').hidden,true);
});
test('closing details returns focus to selected title',()=>{
 const f=fixture();f.run("renderVodGridScreen(document.getElementById('app-main'),'filmes'); selectedVodItem=second;document.querySelector=q=>({q});setFocusedElement=x=>window.focused=x;closeVodDetails('filmes')");
 assert.equal(f.window.focused.q,'[data-vod-item="1"]');
});
test('series catalog deduplicates requests and refreshes a single expired episode preserving checkpoint',async()=>{
 const f=fixture();
 f.run(`
    const calls=[];
    const makeCatalog=url=>'#EXTM3U\\n#EXTINF:-1 tvg-id="episode-1" group-title="SERIES",Série teste S01E01\\n'+url;
    const newParent={...parent,url:parent.url.replace('a'.repeat(48),'c'.repeat(48))};
    temporaryPlaylistSources.set('pl-a',{server:'https://example.invalid',username:'test',password:'test'});
    importPlaybackSource=async()=>{calls.push('refresh');return [newParent];};
    fetch=async url=>{calls.push(url);return {ok:true,status:200,json:async()=>({itemCount:1,playlist:makeCatalog(url===newParent.url?'https://example.invalid/new.mp4':'https://example.invalid/old.mp4')})};};
    attachResolvedStream=(video,url,ready,error)=>{
      window.streamURL=url;window.streamError=error;
      return {destroy(){video._vodSession?.resetSource();video.load();}};
    };
    attachStreamToVideo=actualAttachStream;
    window.requests=Promise.all([fetchSeriesEpisodes(parent,getActivePlaylist()),fetchSeriesEpisodes(parent,getActivePlaylist())]);
 `);
 await f.window.requests;
 assert.equal(f.run('calls.length'),1);
 f.run("selectedVodItem=parent;playSelectedVod(false)");f.metadata();f.v.currentTime=83;
 assert.equal(f.window.streamURL,'https://example.invalid/old.mp4');f.window.streamError('Sessão expirada (HTTP 410)');
 await new Promise(r=>setImmediate(r));
 assert.equal(f.window.streamURL,'https://example.invalid/new.mp4');f.metadata();assert.equal(f.v.currentTime,83);
 assert.equal(f.run("calls.filter(x=>x==='refresh').length"),1);
 f.window.streamError('HTTP 410');await new Promise(r=>setImmediate(r));assert.equal(f.run("calls.filter(x=>x==='refresh').length"),1);
});
test('catalog fetch retries HTTP 410 once and caches renewed episodes, never retries HTTP 403',async()=>{
 const f=fixture();
 f.run(`
   let fetchCount=0,refreshCount=0,status=410;
   const replacement={...parent,url:parent.url.replace('a'.repeat(48),'c'.repeat(48))};
   temporaryPlaylistSources.set('pl-a',{server:'https://example.invalid'});
   importPlaybackSource=async()=>{refreshCount++;return [replacement];};
   fetch=async()=>{fetchCount++;if(fetchCount===1||status===403)return {ok:false,status};return {ok:true,status:200,json:async()=>({itemCount:1,playlist:'#EXTM3U\\n#EXTINF:-1 group-title="SERIES",Série teste S01E01\\nhttps://example.invalid/e.mp4'})};};
   window.request=fetchSeriesEpisodes(parent,getActivePlaylist());
 `);
 await f.window.request;
 assert.equal(f.run('fetchCount'),2);assert.equal(f.run('refreshCount'),1);
 await f.run('fetchSeriesEpisodes(parent,getActivePlaylist())');assert.equal(f.run('fetchCount'),2);
 f.run("status=403;seriesCache.clear();window.request=fetchSeriesEpisodes(parent,getActivePlaylist())");
 await assert.rejects(f.window.request,/403/);assert.equal(f.run('refreshCount'),1);
});
test('series catalog expiry does not replace URL or cache after switching playlist',async()=>{
 const f=fixture();
 f.run(`
    let deliver;
    fetch=()=>new Promise(resolve=>{deliver=resolve;});
    window.request=fetchSeriesEpisodes(parent,getActivePlaylist());
    appState.playlists.push({id:'pl-b',items:[]});appState.activePlaylistId='pl-b';
    deliver({ok:true,status:200,json:async()=>({itemCount:1,playlist:'#EXTM3U\\n#EXTINF:-1 group-title="SERIES",Série teste S01E01\\nhttps://example.invalid/e.mp4'})});
 `);
 await assert.rejects(f.window.request,/lista ativa mudou/);
 assert.equal(f.run('seriesCache.has(parent.id)'),false);
});
test('episode catalog cache is bounded',()=>{
 const f=fixture();f.run("for(let i=0;i<42;i++)setSeriesCache('new'+i,{episodes:[]})");
 assert.equal(f.run('seriesCache.size'),40);assert.equal(f.run("seriesCache.has('new0')"),false);
});
const idle=()=>new Promise(resolve=>setImmediate(resolve));
async function until(check){for(let i=0;i<80;i++){if(check())return;await new Promise(r=>setTimeout(r,5));}throw Error('Timed out waiting for mocked playback');}
test('local saved list plays via renewed authenticated reference when proxy rebooted',async()=>{
 const f=fixture();f.run(`
   const proxy='https://galaxstream-xc-proxy.onrender.com/stream/';
   movie.url=proxy+'a'.repeat(48)+'/'+'b'.repeat(48)+'?format=mp4';
   const ref='r1.'+'a'.repeat(16)+'.abc.'+'b'.repeat(22);
   getActivePlaylist().renewal=ref;movie.favorite=true;
   setProgress(movie,150);
   let calls=0;
   liveSessionInfo=async()=>({status:410});
   persistImportedLists=async()=>{};
   fetch=async(url,opts)=>{
     calls++;window.renewPath=url;window.body=JSON.parse(opts.body);
     return {ok:true,status:200,json:async()=>({itemCount:1,renewal:ref,playlist:'#EXTM3U\\n#EXTINF:-1 group-title="CINEMA",Filme teste\\n'+proxy+'c'.repeat(48)+'/'+'b'.repeat(48)+'?format=mp4'})};
   };
   attachResolvedStream=(video,url,ready,error)=>{window.streamURL=url;window.streamError=error;return {destroy(){video._vodSession?.resetSource();video.load();}};};
   attachStreamToVideo=actualAttachStream;
   openFullscreenPlayer([movie],0);
 `);
 await until(()=>!!f.window.streamURL);
 assert.match(f.window.renewPath,/\/renew$/);assert.ok(f.window.body.renewal);assert.equal(f.window.body.url,undefined);
 assert.match(f.window.streamURL,/c{48}/);assert.equal(f.run('movie.url'),f.window.streamURL);assert.equal(f.run('movie.favorite'),true);assert.equal(f.run('movie.id'),'m1');
 f.metadata();assert.equal(f.v.currentTime,150);
 f.window.streamError('HTTP 410');await idle();assert.equal(f.run('calls'),1);
});
test('valid local proxy session does not renew a catalog unnecessarily or retry 403',async()=>{
 const f=fixture();f.run(`
   movie.url='https://galaxstream-xc-proxy.onrender.com/stream/'+'a'.repeat(48)+'/'+'b'.repeat(48)+'?format=mp4';
   getActivePlaylist().renewal='r1.'+'a'.repeat(16)+'.abc.'+'b'.repeat(22);
   liveSessionInfo=async()=>({status:200});
   importPlaybackSource=async()=>{throw Error('Unexpected import');};
   attachResolvedStream=(video,url,ready,error)=>{window.streamURL=url;window.streamError=error;return {destroy(){}};};
   attachStreamToVideo=actualAttachStream;openFullscreenPlayer([movie],0);
 `);
 await until(()=>!!f.window.streamURL);
 f.window.streamError('Fornecedor retornou HTTP 403');await idle();
 assert.match(f.node('vod-status').textContent,/403/);assert.equal(f.node('player-retry').hidden,true);
});
test('cloud HTTPS video obtains a new authorized session after server restart',async()=>{
 const f=fixture();f.run(`
   getActivePlaylist().id='cloud-test-id';appState.activePlaylistId='cloud-test-id';
   let registrations=0;fetch=async(url,opts)=>{registrations++;window.requestURL=url;return {ok:true,status:200,json:async()=>({session:(registrations===1?'a':'b').repeat(48)})};};
   attachResolvedStream=(video,url,ready,error)=>{window.streamURL=url;window.streamError=error;return {destroy(){video._vodSession?.resetSource();video.load();}};};
   attachStreamToVideo=actualAttachStream;openFullscreenPlayer([movie],0);
 `);
 await until(()=>!!f.window.streamURL);
 assert.match(f.window.requestURL,/\/cloud$/);assert.match(f.window.streamURL,/stream\/a{48}\//);
 f.metadata();f.v.currentTime=122;f.window.streamError('Sessão expirada (HTTP 410)');
 await until(()=>/stream\/b{48}\//.test(f.window.streamURL));
 f.metadata();assert.equal(f.v.currentTime,122);
 assert.equal(f.run('registrations'),2);
 f.window.streamError('HTTP 410');await idle();assert.equal(f.run('registrations'),2);
});
test('legacy expired local list without reference requests renewal instead of deleting catalog',()=>{
 const f=fixture();f.run(`
   movie.url='https://galaxstream-xc-proxy.onrender.com/stream/'+'a'.repeat(48)+'/'+'b'.repeat(48)+'?format=mp4';
   attachResolvedStream=(video,url,ready,error)=>{window.streamError=error;return {destroy(){}};};
   attachStreamToVideo=actualAttachStream;openFullscreenPlayer([movie],0);
 `);
 f.window.streamError('HTTP 410');
 assert.match(f.node('vod-status').textContent,/Renovar acesso/);assert.equal(f.run('getActivePlaylist().items.length'),4);
});
test('saved local catalog persists only encrypted reference, not original URL or temporary credentials',async()=>{
 const f=fixture();f.run(`
   let persisted=null;
   playlistDatabase=async()=>({close(){},transaction(){
      const tx={objectStore(){return {put(value){persisted=value;Promise.resolve().then(()=>tx.oncomplete());}};}};return tx;
   }});
   const pl=getActivePlaylist();pl.url='https://example.invalid/m3u?username=private&password=secret';
   pl.renewal='r1.'+'a'.repeat(16)+'.abc.'+'b'.repeat(22);
   temporaryPlaylistSources.set(pl.id,{server:'https://example.invalid',user:'myuser',pass:'secret'});
   movie.favorite=true;window.write=persistImportedLists();
 `);
 await f.window.write;
 const data=f.run('JSON.stringify(persisted)');
 assert.doesNotMatch(data,/password=secret|myuser/);
 assert.match(data,/r1\./);assert.equal(f.run('persisted.lists[0].items[0].favorite'),true);
 assert.equal(f.run('persisted.lists[0].id'),'pl-a');
});
test('series transport failure retries one time, then presents both seasons and opens an episode',async()=>{
 const f=fixture();f.run(`
   let attempts=0;fetch=async()=>{attempts++;if(attempts===1)throw TypeError('Failed to fetch');return {ok:true,status:200,json:async()=>({itemCount:2,playlist:'#EXTM3U\\n#EXTINF:-1 group-title="SERIES",Série teste S01E01\\nhttps://example.invalid/first.mp4\\n#EXTINF:-1 group-title="SERIES",Série teste S02E01\\nhttps://example.invalid/second.mp4'})};};
   selectedVodItem=parent;catalogType='series';window.request=fetchSeriesEpisodes(parent,getActivePlaylist());
 `);
 await f.window.request;assert.equal(f.run('attempts'),2);
 f.run("renderVodGridScreen(document.getElementById('app-main'),'series')");
 assert.match(f.node('app-main').innerHTML,/Temporada 1/);assert.match(f.node('app-main').innerHTML,/Temporada 2/);
 f.run('selectVodSeason(2)');assert.match(f.node('app-main').innerHTML,/S02E01/);
 await f.run('playSelectedVod(false)');assert.equal(f.window.lastURL,'https://example.invalid/first.mp4');
});
test('HTTP 429 is not retried or treated as missing sessions',async()=>{
 const f=fixture();f.run(`let attempts=0;fetch=async()=>{attempts++;return {ok:false,status:429,json:async()=>({error:'Limite'})};};window.request=fetchSeriesEpisodes(parent,getActivePlaylist());`);
 await assert.rejects(f.window.request,/429/);assert.equal(f.run('attempts'),1);
});
test('native VOD rejected play reports an actionable error instead of hanging at 0:00',async()=>{
 const f=fixture();f.run(`
  location={protocol:'https:'};const v=fullVideo();v.canPlayType=()=>'';v.play=()=>Promise.reject(Object.assign(Error('unsupported'),{name:'NotSupportedError'}));
  window.actualError='';window.engine=attachLegacyVodStream(v,'https://example.invalid/movie.mp4',()=>{},reason=>{window.actualError=reason});
 `);
 await new Promise(r=>setImmediate(r));assert.match(f.window.actualError,/codec não suportado/);
});
test('VOD uses observed HLS format after failed MP4 startup and stops on provider HTTP 403',async()=>{
 const f=fixture();f.run(`
  location={protocol:'https:'};const v=fullVideo();v.canPlayType=()=>'';v.play=()=>Promise.reject(Object.assign(Error('unsupported'),{name:'NotSupportedError'}));
  let hlsStarts=0;
  Hls=class{static isSupported(){return true;}static Events={MEDIA_ATTACHED:'a',MANIFEST_PARSED:'b',ERROR:'c'};on(){}attachMedia(){hlsStarts++}destroy(){}};
  liveSessionInfo=async()=>({media:{format:'m3u8'}});
  window.engine=attachLegacyVodStream(v,'https://galaxstream-xc-proxy.onrender.com/stream/'+'a'.repeat(48)+'/'+'b'.repeat(48)+'?format=mp4',()=>{},()=>{});
 `);
 await new Promise(r=>setImmediate(r));f.fire(100);assert.equal(f.run('hlsStarts'),1);
 const g=fixture();g.run(`
  location={protocol:'https:'};const v=fullVideo();v.canPlayType=()=>'';v.play=()=>Promise.reject(Object.assign(Error('unsupported'),{name:'NotSupportedError'}));liveSessionInfo=async()=>({failure:{status:403}});
  window.actualError='';window.engine=attachLegacyVodStream(v,'https://galaxstream-xc-proxy.onrender.com/stream/'+'a'.repeat(48)+'/'+'b'.repeat(48)+'?format=mp4',()=>{},reason=>window.actualError=reason);
 `);
 await new Promise(r=>setImmediate(r));assert.match(g.window.actualError,/403/);
});
