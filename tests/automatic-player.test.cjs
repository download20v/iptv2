'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const html=fs.readFileSync(path.join(__dirname,'../index.html'),'utf8');
const helper=html.slice(html.indexOf('    // Automatic player selection:'),html.indexOf('    async function readCatalogResponse('));
const hintCode=html.slice(html.indexOf('    function streamFormatHint('),html.indexOf('    // Automatic player selection:'));
const live=html.slice(html.indexOf('    function liveBufferedSeconds('),html.indexOf('    // VOD: independent'));
const vod=html.slice(html.indexOf('    // ALVES PLAY VOD:'),html.indexOf('    // 5. NAVEGAÇÃO ENTRE TELAS'));
const tick=()=>new Promise(r=>setImmediate(r));
const base='https://lumiaplay-v40-homologacao.onrender.com/stream/'+'a'.repeat(48)+'/'+'b'.repeat(48);
const store=()=>{const data=new Map();return {getItem:k=>data.get(k)||null,setItem:(k,v)=>data.set(k,v),removeItem:k=>data.delete(k)};};
function setup(storage=store(),extra={}){
 const env={URL,Date,Event,Promise,Map,Set,localStorage:storage,AbortController,setTimeout,clearTimeout,setInterval,clearInterval,location:{protocol:'https:'},document:{getElementById:()=>null},tvPrefs:{livePlayer:'auto',vodPlayer:'auto',liveBuffer:'fast'},managedPref:(_,v)=>v,vodProxyKey:()=>null,...extra};
 vm.createContext(env);vm.runInContext(hintCode+helper+live+vod+'\nthis.auto=playbackAuto;',env);return env;
}
const item=(name,type='canais')=>({type,name,category:'Teste',number:'1'});
const pl={id:'test-list-1'},pl2={id:'test-list-2'};
const ctx=(c,n,t,p=pl)=>c.auto.context(p,item(n,t));
const plan=()=>['hls','ts','native','dash'];
const choose=(c,k,kind,url,mode='auto',p=plan)=>c.auto.select(k,kind,url,mode,p);
test('selects format from the original catalogue URL without requesting media',()=>{
 const c=setup(),support={nativeHls:false,hls:true,ts:true,dash:true};
 for(const [url,kind,engine] of [['https://fixture.invalid/live.m3u8','hls','hls'],['https://fixture.invalid/live.ts','ts','ts'],['https://fixture.invalid/live.mpd','dash','dash'],[base+'?format=mp4','file','native'],[base+'?format=auto','auto','hls']]){
  assert.equal(c.streamFormatHint(url),kind);assert.equal(c.liveEnginePlan(kind,'auto','auto',support,true)[0],engine);
 }
 assert(c.liveEnginePlan('auto','auto','auto',support,true).includes('dash'));
});
test('successful engine remembered per content and list, persisted locally; no credentials or URLs',()=>{
 const storage=store(),c=setup(storage),url='https://fixture.invalid/user-secret/password-secret/file.ts';
 const first=ctx(c,'First'),second=ctx(c,'Second');
 assert.equal(choose(c,first,'ts',url).order[0],'hls');
 c.auto.remember(first,'ts',url,'auto','ts','ts');
 assert.equal(choose(c,first,'ts',url).order[0],'ts');
 assert.equal(choose(c,second,'ts',url).order[0],'ts');
 assert.equal(choose(c,ctx(c,'First','filmes'),'ts',url).order[0],'hls');
 assert.equal(choose(c,ctx(c,'First','canais',pl2),'ts',url).order[0],'hls');
 const raw=storage.getItem('lumia-auto-player-v1');assert.doesNotMatch(raw,/secret|https|First|test-list/);
 const reload=setup(storage);assert.equal(choose(reload,ctx(reload,'First'),'ts',url).order[0],'ts');
 assert.equal(choose(reload,ctx(reload,'First'),'ts',url,'native').order[0],'hls');
 assert.equal(choose(reload,ctx(reload,'First'),'ts',url,'auto',()=>['native']).order[0],'native');
 reload.auto.clear();assert.equal(storage.getItem('lumia-auto-player-v1'),null);
});
test('unknown or misleading format only learns on exact content, and known format is separated',()=>{
 const c=setup(),url=base+'?format=auto',a=ctx(c,'A'),b=ctx(c,'B');
 c.auto.remember(a,'auto',url,'auto','dash','dash');
 assert.equal(choose(c,a,'auto',url).hint,'dash');assert.equal(choose(c,a,'auto',url).order[0],'dash');
 assert.equal(choose(c,b,'auto',url).hint,'auto');assert.equal(choose(c,b,'auto',url).order[0],'hls');
 assert.equal(choose(c,a,'auto',url,'auto',()=>['native']).hint,'auto');
 c.auto.forget(a,'auto',url,'auto','dash');assert.equal(choose(c,a,'auto',url).hint,'auto');
 const movie=ctx(c,'A','filmes');
 c.auto.remember(movie,'file',base+'?format=mkv','auto','native','file');
 assert.equal(choose(c,movie,'file',base+'?format=mp4','auto',()=>['alves','native']).order[0],'alves');
});
test('memory bounded, stale or malformed rows ignored, storage denied does not break playback',()=>{
 const storage=store(),c=setup(storage),url=base+'?format=auto';
 for(let i=0;i<220;i++)c.auto.remember(ctx(c,'item'+i),'auto',url,'auto','ts','ts');
 const rows=JSON.parse(storage.getItem('lumia-auto-player-v1'));assert.equal(rows.length,180);
 for(const row of rows)row[1].at=Date.now()-15*86400000;
 storage.setItem('lumia-auto-player-v1',JSON.stringify(rows.concat([['bogus',{engine:'ts',format:'ts',at:Date.now()}]])));
 const reload=setup(storage);assert.equal(choose(reload,ctx(reload,'item219'),'auto',url).order[0],'hls');
 const blocked=setup({getItem(){throw Error('denied')},setItem(){throw Error('denied')},removeItem(){throw Error('denied')}});
 blocked.auto.remember(ctx(blocked,'A'),'auto',url,'auto','ts','ts');assert.equal(choose(blocked,ctx(blocked,'A'),'auto',url).order[0],'ts');blocked.auto.clear();
});
class Video extends EventTarget{
 constructor(){super();Object.assign(this,{isConnected:true,paused:true,muted:true,readyState:4,currentTime:0,buffered:null});}
 canPlayType(){return '';}load(){}pause(){this.paused=true;}removeAttribute(){delete this.src;}
 play(){this.paused=false;this.dispatchEvent(new Event('playing'));return Promise.resolve();}
}
function hlsFixture(calls,mode){
 class Hls{
  static isSupported(){return true;}
  static Events={MEDIA_ATTACHED:'attached',MANIFEST_PARSED:'manifest',ERROR:'error'};
  static ErrorTypes={MEDIA_ERROR:'media',NETWORK_ERROR:'network'};
  constructor(){this.handlers={};}
  on(e,f){this.handlers[e]=f;}
  attachMedia(){this.handlers.attached();}
  loadSource(url){calls.push(['hls',url]);queueMicrotask(()=>mode==='404'?this.handlers.error?.('',{fatal:true,type:'network',response:{code:404}}):this.handlers.error?.('',{fatal:true,type:'media',details:'codec'}));}
  destroy(){}
 }
 return Hls;
}
function tsFixture(calls){
 return {isSupported:()=>true,Events:{ERROR:'error'},createPlayer(o){calls.push(['ts',o.url]);return {on(){},attachMediaElement(){},load(){},destroy(){}};}};
}
test('live fallback learns working TS engine on playing and starts with it next time',async()=>{
 let calls=[],ready=0;const c=setup(store(),{Hls:hlsFixture(calls,'codec'),mpegts:tsFixture(calls)});
 c.liveSessionInfo=async()=>({media:{format:'mpegts'}});
 const key=ctx(c,'Live'),url=base+'?format=auto';
 const first=c.attachLiveStream(new Video(),url,()=>ready++,assert.fail,key);
 await new Promise(r=>setTimeout(r,700));first.destroy();assert.equal(ready,1);assert.deepEqual(calls,[['hls',url],['ts',url]]);
 calls.length=0;const second=c.attachLiveStream(new Video(),url,()=>ready++,assert.fail,key);
 await tick();assert.equal(ready,2);assert.deepEqual(calls,[['ts',url]]);second.destroy();
});
test('live HTTP 404 remains terminal and does not remember a failed player',async()=>{
 const calls=[];const c=setup(store(),{Hls:hlsFixture(calls,'404'),mpegts:tsFixture(calls)});
 const key=ctx(c,'Denied'),url=base+'?format=auto';let error;
 const h=c.attachLiveStream(new Video(),url,assert.fail,e=>error=e,key);
 await tick();assert.match(error,/404/);assert.deepEqual(calls,[['hls',url]]);assert.equal(choose(c,key,'auto',url).order[0],'hls');h.destroy();
});
test('VOD successful native playback learned without altering the input URL or live preference',async()=>{
 const c=setup(),v=new Video(),key=ctx(c,'Movie','filmes'),url=base+'?format=mp4';let ready=0;
 const h=c.attachLegacyVodStream(v,url,()=>ready++,assert.fail,{movie:true,autoContext:key});await tick();
 assert.equal(ready,1);assert.equal(v.src,url);assert.equal(choose(c,key,'file',url,'auto',()=>['alves','native']).order[0],'native');
 assert.equal(choose(c,ctx(c,'Movie'),'file',url,'auto',()=>['alves','native']).order[0],'alves');h.destroy();
});
