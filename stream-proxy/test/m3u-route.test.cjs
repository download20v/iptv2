const {test}=require('node:test');
const assert=require('node:assert/strict');
const {Readable}=require('node:stream'),{EventEmitter}=require('node:events'),{gzipSync}=require('node:zlib');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {createRequire}=require('node:module');
const serverFile=path.join(__dirname,'../server.cjs'),source=fs.readFileSync(serverFile,'utf8'),realRequire=createRequire(serverFile);
const security=realRequire('./lib/security.cjs');
const live='https://example.invalid/live/u/p/1.ts',movie='https://example.invalid/movie/u/p/2.mp4';
const catalog='#EXTM3U\n#EXT-X-VERSION:3\n#EXTINF:-1 group-title="CANAIS",A\n'+live+'\n#EXTINF:-1 group-title="FILMES",B\n'+movie;
const hls='#EXTM3U\n#EXT-X-TARGETDURATION:5\n#EXTINF:5,\nsegment.ts\n#EXT-X-ENDLIST';
const origin=security.config.origin;
function fixture(provider,{maxLinks=100000,authorize=true,cloudPayload}={}){
 let handler;const requests=[];
 function get(url,opts,cb){
  const req=new EventEmitter();req.setTimeout=()=>{};req.destroy=e=>req.emit('error',e);
  requests.push(url.href);const answer=provider(url);
  const response=Readable.from([Buffer.from(answer.body)]);response.statusCode=answer.status||200;response.headers={'content-type':answer.type||'application/vnd.apple.mpegurl',...answer.headers};
  queueMicrotask(()=>cb(response));return req;
 }
 const custom={
  http:{get,createServer:fn=>(handler=fn,{listen(){}})},https:{get},
  dns:{promises:{lookup:async()=>[{address:'203.0.113.1',family:4}]}},
  'ipaddr.js':{process:()=>({range:()=> 'unicast'})},
  './lib/security.cjs':{...security,config:{...security.config,maxLinks},authorize:async()=>authorize},
  'child_process':{spawn(){throw Error('Not part of import test');},spawnSync:()=>({status:1})}
 };
 const ctx=vm.createContext({require:k=>Object.hasOwn(custom,k)?custom[k]:realRequire(k),__dirname:path.dirname(serverFile),process:{env:{}},Buffer,URL,URLSearchParams,TextDecoder,AbortSignal,console:{info(){},warn(){}},setInterval:()=>({unref(){}}),setTimeout,clearTimeout,
  fetch:async()=>new Response(JSON.stringify({success:true,playlists:[{id:'1',payload:cloudPayload}]}))});
 vm.runInContext(source,ctx);
 async function post(route,body,method='POST'){
  const req=Readable.from([Buffer.from(JSON.stringify(body))]);Object.assign(req,{method,url:route,headers:{origin},socket:{remoteAddress:'mock'}});
  const res=new EventEmitter();Object.assign(res,{setHeader(){},writeHead(status){this.status=status;this.headersSent=true;},end(raw){this.data=JSON.parse(raw);this.emit('close');}});
  await handler(req,res);return {status:res.status,data:res.data};
 }
 return {post,requests};
}
const response=body=>({body});
function xc(u){const action=u.searchParams.get('action');const data={
 get_live_categories:[{category_id:1,category_name:'CANAIS'}],get_vod_categories:[{category_id:2,category_name:'FILMES'}],get_series_categories:[{category_id:3,category_name:'SÉRIES'}],
 get_live_streams:[{stream_id:1,name:'A',category_id:1},{stream_id:2,name:'B',category_id:1}],
 get_vod_streams:[{stream_id:3,name:'Filme',category_id:2,container_extension:'mp4'}],get_series:[{series_id:4,name:'Série',category_id:3}]
 };return response(JSON.stringify(action?data[action]:{user_info:{auth:1,status:'Active'}}));}
test('actual /m3u route retains all entries when EXT-X is present or Content-Type says video',async()=>{
 for(const type of ['application/vnd.apple.mpegurl','video/mp2t']){
  const f=fixture(()=>({body:catalog,type})),r=await f.post('/m3u',{url:'https://example.invalid/list'});
  assert.equal(r.status,200);assert.equal(r.data.itemCount,2);assert.match(r.data.playlist,/kind=canais/);assert.match(r.data.playlist,/kind=filmes/);
 }
});
test('gzip catalog is decompressed and count is retained',async()=>{
 const f=fixture(()=>({body:gzipSync(catalog),headers:{'content-encoding':'gzip'}}));
 const r=await f.post('/m3u',{url:'https://example.invalid/list.m3u.gz'});assert.equal(r.status,200);assert.equal(r.data.itemCount,2);
});
test('actual /m3u HLS URL gives a single stream, not segment entries',async()=>{
 const f=fixture(()=>response(hls)),r=await f.post('/m3u',{url:'https://example.invalid/hls.m3u8'});
 assert.equal(r.status,200);assert.equal(r.data.itemCount,1);assert.match(r.data.playlist,/Transmissão HLS/);assert.doesNotMatch(r.data.playlist,/segment\.ts/);
});
test('get.php HLS response triggers XC fallback using same credentials and all three sections',async()=>{
 const f=fixture(u=>u.pathname.endsWith('get.php')?response(hls):xc(u));
 const r=await f.post('/m3u',{url:'https://example.invalid/get.php?username=fake&password=fake&type=m3u_plus&output=ts'});
 assert.equal(r.status,200);assert.equal(r.data.itemCount,4);assert.match(r.data.playlist,/kind=series/);
});
test('get.php returning an apparent one-channel catalog is checked against XC and replaced by full catalog',async()=>{
 const f=fixture(u=>u.pathname.endsWith('get.php')?response('#EXTM3U\n#EXTINF:-1,A\n'+live):xc(u));
 const r=await f.post('/m3u',{url:'https://example.invalid/get.php?username=fake&password=fake'});
 assert.equal(r.status,200);assert.equal(r.data.itemCount,4);
});
test('get.php single item cannot be certified when provider catalogue API fails',async()=>{
 const f=fixture(u=>u.pathname.endsWith('get.php')?response('#EXTM3U\n#EXTINF:-1,A\n'+live):{status:500,body:'error'});
 const r=await f.post('/m3u',{url:'https://example.invalid/get.php?username=fake&password=fake'});
 assert.equal(r.status,502);assert.match(r.data.error,/único item/);assert.equal(r.data.playlist,undefined);
});
test('proxy item limit and failed XC section return explicit rejection, no partial playlist',async()=>{
 let f=fixture(()=>response(catalog),{maxLinks:1}),r=await f.post('/m3u',{url:'https://example.invalid/list'});
 assert.equal(r.status,502);assert.match(r.data.error,/Limite de itens/);assert.equal(r.data.playlist,undefined);
 f=fixture(u=>u.pathname.endsWith('get.php')?response(hls):u.searchParams.get('action')==='get_vod_streams'?{status:500,body:'error'}:xc(u));
 r=await f.post('/xc',{server:'https://example.invalid',user:'fake',pass:'fake'});assert.equal(r.status,502);assert.match(r.data.error,/Catálogo parcial/);
});
test('authorization denial does not try alternate formats or provider APIs',async()=>{
 let f=fixture(()=>({status:403,body:'error'})),r=await f.post('/m3u',{url:'https://example.invalid/get.php?username=fake&password=fake&output=ts'});
 assert.equal(r.status,403);assert.equal(f.requests.length,1);
 f=fixture(()=>response(catalog),{authorize:false});r=await f.post('/m3u',{url:'https://example.invalid/list'});assert.equal(r.status,401);assert.equal(f.requests.length,0);
});
test('cloud session registration checks complete count instead of limiting silently',async()=>{
 let f=fixture(()=>response(catalog),{cloudPayload:catalog,maxLinks:2}),r=await f.post('/cloud',{mac_address:'fake',device_key:'fake',playlist_id:'1'});
 assert.equal(r.status,200);assert.equal(r.data.items,2);assert.equal(r.data.limited,false);
 f=fixture(()=>response(catalog),{cloudPayload:catalog,maxLinks:1});r=await f.post('/cloud',{mac_address:'fake',device_key:'fake',playlist_id:'1'});assert.equal(r.status,502);assert.match(r.data.error,/Limite de itens/);
});
test('10,000-entry input survives the real route rewrite including the last channel',async()=>{
 const large='#EXTM3U\n'+Array.from({length:10000},(_,i)=>'#EXTINF:-1,Canal '+(i+1)+'\nhttps://example.invalid/live/u/p/'+(i+1)+'.ts').join('\n');
 const f=fixture(()=>response(large)),r=await f.post('/m3u',{url:'https://example.invalid/full'});
 assert.equal(r.status,200);assert.equal(r.data.itemCount,10000);assert.equal((r.data.playlist.match(/#EXTINF:/g)||[]).length,10000);assert.match(r.data.playlist,/#EXTINF:-1,Canal 10000\n/);
});
test('series catalog endpoint loads flat episodes, sorts seasons, caches duplicate requests and exposes 410 for stale sessions',async()=>{
 let calls=0;
 const f=fixture(u=>{
  if(u.pathname.endsWith('get.php'))return response(hls);
  if(u.searchParams.get('action')==='get_series_info'){calls++;return response(JSON.stringify({episodes:[{id:92,season:2,episode_num:2},{id:91,season:1,episode_num:1}]}));}
  return xc(u);
 });
 const r=await f.post('/m3u',{url:'https://example.invalid/get.php?username=fake&password=fake'});assert.equal(r.status,200);
 const parent=r.data.playlist.split('\n').find(x=>x.includes('catalog=1'));assert.ok(parent);
 const route=new URL(parent).pathname;
 const first=await f.post(route,{},'GET');assert.equal(first.status,200);assert.equal(first.data.itemCount,2);assert.ok(first.data.playlist.indexOf('S01E01')<first.data.playlist.indexOf('S02E02'));
 await f.post(route,{},'GET');assert.equal(calls,1);
 const missing=await f.post(route.replace(/\/series\/[a-f0-9]{48}\//,'/series/'+'f'.repeat(48)+'/'),{},'GET');assert.equal(missing.status,410);
});
