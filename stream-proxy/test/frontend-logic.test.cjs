const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const html=fs.readFileSync(path.resolve(__dirname,'../../index.html'),'utf8');
function between(start,end){const a=html.indexOf(start),b=html.indexOf(end,a+start.length);assert.ok(a>=0&&b>a);return html.slice(a,b);}
function fixture(){
 const context={Date,URL,TextDecoder,Response,console,seriesCache:new Map(),playlist:{items:[]},isVisibleCategory:()=>true,isSeriesCatalog:()=>false,getActivePlaylist:()=>context.playlist};
 vm.createContext(context);
 vm.runInContext(between('function detectPlaylistItemType(','    // =========================================================================\n    // 2.')+between('function m3uTitleSeparator(','    async function fetchWithTimeout(')+between('function episodeNumbers(','    function renderVodDetailsModal(')+'\nglobalThis.api={parseM3UText,parseM3UResponse,episodeNumbers,seriesEpisodes,repairSavedCatalogTypes};',context);
 return context;
}
function line(name,group,url,meta=''){return '#EXTINF:-1 group-title="'+group+'"'+meta+','+name+'\n'+url;}
const catalog='#EXTM3U\n'+[
 line('Estação Azul S02E10','SÉRIES','https://example.invalid/2-10.mp4'),
 line('Estação Azul S01E10','SÉRIES','https://example.invalid/1-10.mp4'),
 line('Estação Azul S01E02','SÉRIES','https://example.invalid/1-2.mp4'),
 line('Estação Azul S02E01','SÉRIES','https://example.invalid/2-1.mp4'),
 line('Outra Série 1x2','SÉRIES','https://example.invalid/other.mp4'),
 line('Capítulo especial','DIVERSOS','https://example.invalid/meta.mp4',' series-name="Rota Verde" season-number="3" episode-number="7"')
].join('\n');
test('both M3U parsers classify episodes with explicit metadata',async()=>{
 const {api}=fixture();const a=api.parseM3UText(catalog),b=await api.parseM3UResponse(new Response(catalog));assert.equal(a.length,6);assert.ok(a.every(x=>x.type==='series'));assert.ok(b.every(x=>x.type==='series'));assert.equal(api.episodeNumbers(a[5]).title,'Rota Verde');
});
test('series grouping uses title and numeric season/episode order',()=>{
 const f=fixture(),items=f.api.parseM3UText(catalog);f.playlist.items=items;const ordered=Array.from(f.api.seriesEpisodes(items[0]),x=>x.name);assert.deepEqual(ordered,['Estação Azul S01E02','Estação Azul S01E10','Estação Azul S02E01','Estação Azul S02E10']);assert.equal(f.api.episodeNumbers(items[0]).title,'Estação Azul');
});
test('distinct episodes sharing URL remain visible, exact duplicates removed',()=>{
 const f=fixture(),items=f.api.parseM3UText(catalog);items[1].url=items[2].url;f.playlist.items=[...items,{...items[1]}];assert.equal(f.api.seriesEpisodes(items[0]).length,4);
});
test('explicit live URL still takes precedence over episode metadata',()=>{
 const f=fixture();const raw='#EXTM3U\n'+line('Canal 24','CANAIS','https://example.invalid/live/1/2/3.ts',' series-name="Série" season-number="1" episode-number="1"');assert.equal(f.api.parseM3UText(raw)[0].type,'canais');
});
test('previously misclassified stored metadata episode is repaired',()=>{
 const f=fixture(),items=f.api.parseM3UText(catalog);items[5].type='canais';assert.equal(f.api.repairSavedCatalogTypes(items),1);assert.equal(items[5].type,'series');
});
test('pagehide and visibility listeners save the correct playlist and item',()=>{
 let video={currentTime:4.5,readyState:4,ended:false};const events={},docEvents={},saves=[];
 const context={Number,window:{addEventListener:(k,f)=>events[k]=f},document:{hidden:true,getElementById:()=>video,addEventListener:(k,f)=>docEvents[k]=f},recordPlayback:(...a)=>saves.push(a)};
 vm.createContext(context);vm.runInContext(between('let fullPlaybackContext=null;','    function loadFullscreenIndex(')+'\nglobalThis.setContext=x=>{fullPlaybackContext=x;};',context);
 context.setContext({item:{name:'Episódio 2',type:'series'},playlistId:'series-source',ready:true});
 events.pagehide();docEvents.visibilitychange();assert.equal(saves.length,2);assert.equal(saves[0][0].name,'Episódio 2');assert.equal(saves[0][3],'series-source');assert.equal(saves[0][1].currentTime,4.5);
 video.ended=true;events.pagehide();assert.equal(saves.length,2);video.ended=false;context.setContext({item:{type:'canais'},ready:true});events.pagehide();assert.equal(saves.length,2);
});
test('portrait VOD rail overrides full-height utility and reserves space for the catalogue',()=>{
 const css=between('/* Dedicated VOD sizing:','@media(max-width:700px){#player-options');
 assert.match(css,/@media\(max-width:900px\) and \(orientation:portrait\)/);
 assert.match(css,/#app-main \.vod-screen>\.vod-layout\{[^}]*flex-direction:column;[^}]*height:0;[^}]*min-height:0/);
 assert.match(css,/#app-main \.vod-screen \.vod-categories\{[^}]*height:50px;min-height:50px;max-height:50px;flex:0 0 50px;overflow-x:auto;overflow-y:hidden/);
 assert.match(css,/#app-main \.vod-screen \.vod-categories>button\{[^}]*height:38px;min-height:38px;flex:0 0 auto/);
 assert.match(css,/#app-main \.vod-screen \.vod-content\{[^}]*height:0;[^}]*flex:1 1 0%;overflow-x:hidden;overflow-y:auto/);
 assert.match(between('function renderVodGridScreen(','const seriesCache='),/<div class="vod-screen /);
});
test('restored list renews with its opaque grant and saves the rotated grant',async()=>{
 const requests=[],pl={id:'local',type:'m3u',renewalToken:'v1.exampleGrant',url:''};let saved=0;
 const ctx={URL,temporaryPlaylistSources:new Map(),appState:{macAddress:'02:AA:BB:CC:DD:EE',deviceKey:'b'.repeat(64)},persistImportedLists:async()=>{saved++;},parseM3UText:x=>[x],fetch:async(url,options)=>{requests.push({url,body:JSON.parse(options.body)});return {ok:true,json:async()=>({playlist:'#EXTM3U',renewalToken:'v1.newGrant'})};},preferredXcOutput:()=> 'm3u8'};
 vm.createContext(ctx);vm.runInContext(between('function validRenewalToken(','    let refreshingPlaylistId=')+between('async function importPlaybackSource(','    function attachStreamToVideo(')+'\nglobalThis.api={renewalSource,importPlaybackSource};',ctx);
 const items=await ctx.api.importPlaybackSource(ctx.api.renewalSource(pl));assert.equal(items[0],'#EXTM3U');assert.equal(requests[0].body.renewal_token,'v1.exampleGrant');assert.equal(requests[0].body.url,undefined);assert.equal(requests[0].body.pass,undefined);assert.equal(pl.renewalToken,'v1.newGrant');assert.equal(saved,1);
});
