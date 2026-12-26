const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const {Readable}=require('node:stream');
const {rewriteCatalog,isHlsCatalogText}=require('../stream-proxy/lib/m3u.cjs');
const app=fs.readFileSync(path.join(__dirname,'../assets/app.js'),'utf8');
function fixture(){
 const nodes={},events=[],saved={};const node=id=>nodes[id]||(nodes[id]={value:'',textContent:'',addEventListener(){},classList:{add(){},remove(){},contains(){return true;}}});
 const document={getElementById:node,addEventListener(){},querySelectorAll(){return []}};
 const window={addEventListener(){}};
 const localStorage={getItem:()=>null,setItem(){},removeItem(){}};
 // IndexedDB transaction model with asynchronous commit, using production persist/restore functions.
 const indexedDB={open(){const request={result:{close(){},transaction(){
   const tx={objectStore(){return {put(data,key){saved[key]=structuredClone(data);queueMicrotask(()=>tx.oncomplete());},get(key){const r={result:saved[key]};queueMicrotask(()=>r.onsuccess());return r;}};}};return tx;
 }}};queueMicrotask(()=>request.onsuccess());return request;}};
 const ctx=vm.createContext({document,window,localStorage,indexedDB,LumiaVod:require('../assets/vod-history.js'),LumiaCatalog:require('../assets/vod-catalog.js'),LumiaRecovery:require('../assets/playlist-recovery.js'),AbortController,URL,TextDecoder,TextEncoder,console:{warn(){},log(){}},setTimeout:()=>1,clearTimeout(){},setInterval:()=>1,clearInterval(){}});
 const run=source=>vm.runInContext(source,ctx);
 run(app);ctx.events=events;run("showToast=(msg,type)=>events.push({msg,type});navigateTo=()=>{};");
 return {run,ctx,node,events,saved};
}
const catalog='\uFEFF#EXTM3U\r\n#EXTINF:-1 tvg-id="same" group-title="ABERTOS, HD",Canal 1\r\nhttps://example.invalid/live/u/p/1.ts\r\n#extinf:-1 tvg-id="same" group-title=\'Notícias\',Canal 2\r\n#EXTVLCOPT:http-user-agent=test\r\nhttps://example.invalid/live/u/p/2.m3u8\r\n#EXTINF:-1 group-title="FILMES",Filme\r\nhttps://example.invalid/movie/u/p/3.mp4\r\n#EXTINF:-1,Série S01E01\r\n#EXTGRP:Séries\r\nhttps://example.invalid/series/u/p/4.mp4';
const hls='#EXTM3U\n#EXT-X-TARGETDURATION:10\n#EXTINF:10,\nhttps://example.invalid/segment1.ts\n#EXTINF:10,\nhttps://example.invalid/segment2.ts\n#EXT-X-ENDLIST';
const many=n=>'#EXTM3U\n'+Array.from({length:n},(_,i)=>'#EXTINF:-1,Canal '+(i+1)+'\nhttps://example.invalid/live/'+(i+1)).join('\n');
function parse(f,raw){f.ctx.raw=raw;return f.run('parseM3UText(raw)');}
function counts(f,items){f.ctx.items=items;return JSON.parse(f.run('JSON.stringify(playlistCounts({items}))'));}
test('mixed channels, movies, series, duplicated tvg-id, quote/comma, CRLF and final line are all preserved',()=>{
 const f=fixture(),items=parse(f,catalog);
 assert.deepEqual(counts(f,items),{total:4,canais:2,filmes:1,series:1});
 assert.equal(items[0].category,'ABERTOS, HD');assert.equal(items[1].category,'NOTÍCIAS');assert.equal(items[3].category,'SÉRIES');assert.equal(new Set(items.map(i=>i.id)).size,4);
 assert.equal(items[3].url,'https://example.invalid/series/u/p/4.mp4');
});
test('streams fragmented across UTF-8 and CRLF boundaries match text parser',async()=>{
 const f=fixture(),bytes=Buffer.from(catalog);
 const fragments=Array.from(bytes,b=>Uint8Array.of(b));f.ctx.response=new Response(Readable.toWeb(Readable.from(fragments)));
 const items=await f.run('parseM3UResponse(response)');
 assert.deepEqual(counts(f,items),{total:4,canais:2,filmes:1,series:1});
 assert.equal(items[1].category,'NOTÍCIAS');assert.equal(items[3].name,'Série S01E01');
});
test('older browser response without streaming reader uses the same complete parser',async()=>{
 const f=fixture();f.ctx.response={ok:true,text:async()=>catalog};
 assert.equal((await f.run('parseM3UResponse(response)')).length,4);
});
test('100,000 entries reach the last channel and 100,001 are rejected rather than truncated',()=>{
 const f=fixture();let items=parse(f,many(100000));assert.equal(items.length,100000);assert.equal(items.at(-1).name,'Canal 100000');items=null;
 assert.throws(()=>parse(f,many(100001)),/100000 itens/);
});
test('10,000-item proxy rewrite and app import retain all channels, last entry reachable by name',()=>{
 const f=fixture(),data=rewriteCatalog(many(10000),'https://example.invalid/list.m3u',100000,(u)=>u);
 f.ctx.data=data;const items=f.run('parseCompleteProxyCatalog(data)');
 assert.equal(data.itemCount,10000);assert.equal(items.length,10000);assert.equal(items.find(x=>x.name==='Canal 10000').url,'https://example.invalid/live/10000');
});
test('streaming limit checks exact boundary and rejects one extra item',async()=>{
 const f=fixture();f.ctx.response=new Response(many(3));assert.equal((await f.run('parseM3UResponse(response,3)')).length,3);
 f.ctx.response=new Response(many(4));await assert.rejects(f.run('parseM3UResponse(response,3)'),/3 itens/);
});
test('provider mismatch, partial warnings, absent count, missing URL, HTML, unsupported protocol are errors',()=>{
 const f=fixture(),payload={playlist:catalog,itemCount:4};
 for(const data of [{...payload,itemCount:1},{...payload,warnings:['FILMES']},{...payload,limited:true},{playlist:catalog}]){
  f.ctx.data=data;assert.throws(()=>f.run('parseCompleteProxyCatalog(data)'));
 }
 for(const text of ['<html>erro</html>','#EXTM3U\n#EXTINF:-1,a\n#EXTINF:-1,b\nhttps://example.invalid/b','#EXTM3U\n#EXTINF:-1,a\nftp://example.invalid/a','#EXTM3U\n#EXTINF:-1,a'])assert.throws(()=>parse(f,text));
});
test('HLS segments never become channels; IPTV with generic EXT-X metadata remains a full catalog',()=>{
 const f=fixture();assert.equal(isHlsCatalogText(hls),true);assert.throws(()=>parse(f,hls),/manifesto HLS/);
 const mixed='#EXTM3U\n#EXT-X-VERSION:3\n'+catalog.split('\r\n').slice(1).join('\n');
 assert.equal(isHlsCatalogText(mixed),false);assert.equal(parse(f,mixed).length,4);
 f.ctx.raw=hls;assert.match(f.run("directCatalogText(raw,'https://example.invalid/live.m3u8')"),/Transmissão HLS/);
});
test('actual add-list form saves all counts and restores them after reopening, including last channel',async()=>{
 const f=fixture();f.node('new-pl-name').value='Teste autorizado';f.node('new-pl-url').value='https://example.invalid/list.m3u';f.ctx.fetch=async()=>new Response(JSON.stringify({playlist:many(500),itemCount:500}));
 await f.run('handleAddNewPlaylistForm({preventDefault(){}})');
 assert.equal(f.run('getActivePlaylist().items.length'),500);assert.equal(f.saved.catalog.lists[0].items.length,500);
 assert.match(f.events.at(-1).msg,/500 canais/);
 f.run('appState.playlists=[];appState.activePlaylistId=null;');await f.run('restoreImportedLists()');
 assert.equal(f.run('getActivePlaylist().items.at(-1).name'),'Canal 500');
});
test('failed renewal keeps old catalog and cannot display a false success',async()=>{
 const f=fixture();f.node('new-pl-name').value='Original';f.node('new-pl-url').value='https://example.invalid/list.m3u';
 f.ctx.raw=many(3);f.run("appState.playlists=[{id:'old',name:'Original',type:'m3u',items:parseM3UText(raw)}];appState.activePlaylistId='old';refreshingPlaylistId='old'");
 f.ctx.fetch=async()=>new Response(JSON.stringify({playlist:many(1),itemCount:3}));
 await f.run('handleAddNewPlaylistForm({preventDefault(){}})');
 assert.equal(f.run('getActivePlaylist().items.length'),3);assert.equal(f.events.at(-1).type,'error');assert.match(f.node('playlist-import-error').textContent,/Contagem divergente/);
});
test('single-entry genuine catalog is accepted and a source containing only one item is disclosed',()=>{
 const f=fixture();f.ctx.data={playlist:many(1),itemCount:1};
 assert.match(f.run('importedCatalogSummary(parseCompleteProxyCatalog(data))'),/apenas um item/);
});
test('relative stream URLs resolved on proxy; no dropped entries or deduplication by URL',()=>{
 const data=rewriteCatalog('#EXTM3U\r#EXTINF:-1,A\r../a.ts\r#EXTINF:-1,B\r../a.ts','https://example.invalid/dir/list.m3u',2,u=>u);
 assert.equal(data.itemCount,2);assert.equal((data.playlist.match(/https:\/\/example.invalid\/a.ts/g)||[]).length,2);
 assert.throws(()=>rewriteCatalog(many(3),'https://example.invalid/list.m3u',2,u=>u),/Limite/);
});
test('byte budget rejects a catalog too large before falsely claiming success',()=>{
 const f=fixture();assert.throws(()=>parse(f,'#EXTM3U\n#'+'a'.repeat(24*1024*1024)),/24 MiB/);
});
test('manual cloud sync reimports the same source and replaces a cached one-item catalogue',async()=>{
 const f=fixture();f.ctx.raw=many(3);
 f.run("appState.macAddress='fake';appState.deviceKey='fake';appState.playlists=[{id:'cloud-1',name:'Nuvem',type:'m3u',url:'https://example.invalid/list',items:parseM3UText(raw).slice(0,1),importValidated:true}];appState.activePlaylistId='cloud-1'");
 f.ctx.fetch=async url=>url.endsWith('/sync')?new Response(JSON.stringify({success:true,revision:1,playlists:[{id:'1',name:'Nuvem',type:'m3u',payload:'https://example.invalid/list'}]})):new Response(JSON.stringify({playlist:many(3),itemCount:3}));
 await f.run('syncActivePlaylist(false)');assert.equal(f.run('getActivePlaylist().items.length'),3);
});
