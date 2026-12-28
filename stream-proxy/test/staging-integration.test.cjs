const {test,before,after}=require('node:test');
const assert=require('node:assert/strict');
const {spawnSync}=require('node:child_process');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const http=require('node:http'),vm=require('node:vm');
const source=fs.readFileSync(path.join(__dirname,'../server.cjs'),'utf8');
const playerOrigin='http://localhost:8080',proxyOrigin='http://localhost:10000';
const env={PORT:0,LUMIAPLAY_STAGING:'1',LUMIAPLAY_PLAYER_ORIGIN:playerOrigin,LUMIAPLAY_PROXY_ORIGIN:proxyOrigin};
const ffmpegBinary=process.env.FFMPEG_BINARY||'ffmpeg';
const mediaAvailable=spawnSync(ffmpegBinary,['-version'],{stdio:'ignore'}).status===0;
let folder;
function ffmpeg(args,options={}){
 const run=spawnSync(ffmpegBinary,['-hide_banner','-loglevel','error',...args],{timeout:20000,...options});
 assert.equal(run.status,0,String(run.stderr||run.error||''));
 return run;
}
before(()=>{
 if(!mediaAvailable)return;
 folder=fs.mkdtempSync(path.join(os.tmpdir(),'lumiaplay-staging-'));
 ffmpeg(['-f','lavfi','-i','testsrc2=size=160x90:rate=10','-t','4','-an','-c:v','libx264','-threads','1','-g','10','-sc_threshold','0','-pix_fmt','yuv420p',path.join(folder,'movie.mp4')]);
 ffmpeg(['-i',path.join(folder,'movie.mp4'),'-c','copy','-f','mpegts',path.join(folder,'channel.ts')]);
 ffmpeg(['-i',path.join(folder,'movie.mp4'),'-c','copy','-f','hls','-hls_time','1','-hls_list_size','0',path.join(folder,'channel.m3u8')]);
});
after(()=>{if(folder)fs.rmSync(folder,{recursive:true,force:true});});
function stop(server){server.closeAllConnections();return new Promise(resolve=>server.close(resolve));}
async function listen(server){server.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));return 'http://127.0.0.1:'+server.address().port;}
function boot(t,providerOrigin,environment=env){
 let server;
 const context={Buffer,URL,URLSearchParams,TextDecoder,AbortController,AbortSignal,console:{warn(){},info(){}},process:{env:environment},__dirname:path.join(__dirname,'..'),setInterval:()=>({unref(){}}),setTimeout,clearTimeout,
  // Only target resolution is overridden. Actual HTTP, redirect, pipe, stream,
  // range, connection cleanup and all request routing execute unmodified.
  fixtureTarget(raw){const u=new URL(raw);assert.equal(u.origin,providerOrigin);return {u,ip:{address:'127.0.0.1',family:4}};},
  require(name){if(name==='http')return {...http,createServer(handler){server=http.createServer(handler);return server;}};
   if(name==='ipaddr.js')return {process(){throw Error('IP validation must not be called in fixture');}};
   if(name==='ffmpeg-static')throw Error('use local ffmpeg');
   return require(name);
  }};
 const hook="target=fixtureTarget;globalThis.hooks={sessions,link};";
 vm.runInNewContext(source.replace('http.createServer(async(req,res)=>',hook+'http.createServer(async(req,res)=>'),context);
 t.after(()=>stop(server));return {server,hooks:context.hooks};
}
async function fixture(t){
 let hits=0;
 const provider=http.createServer((req,res)=>{
  hits++;
  const name=new URL(req.url,'http://localhost').pathname;
  if(name==='/list.m3u'){res.writeHead(200,{'Content-Type':'application/vnd.apple.mpegurl'});return res.end('#EXTM3U\n#EXTINF:-1,Canal TS\nchannel.ts\n#EXTINF:-1,Canal HLS\nchannel.m3u8\n#EXTINF:-1,Filme\nmovie.mp4\n');}
  if(name==='/redirect'){res.writeHead(302,{Location:'/channel.ts'});return res.end();}
  if(!folder||!/^\/(?:channel\d*\.(?:ts|m3u8)|movie\.mp4)$/.test(name)){res.writeHead(404);return res.end();}
  const data=fs.readFileSync(path.join(folder,name.slice(1))),type=name.endsWith('.ts')?'video/mp2t':name.endsWith('.m3u8')?'application/vnd.apple.mpegurl':'video/mp4';
  const range=/^bytes=(\d+)-(\d+)$/.exec(req.headers.range||'');
  if(range){const start=Number(range[1]),end=Math.min(Number(range[2]),data.length-1);res.writeHead(206,{'Content-Type':type,'Content-Length':end-start+1,'Content-Range':'bytes '+start+'-'+end+'/'+data.length,'Accept-Ranges':'bytes'});return res.end(data.subarray(start,end+1));}
  res.writeHead(200,{'Content-Type':type,'Content-Length':data.length});res.end(data);
 });
 const providerOrigin=await listen(provider);t.after(()=>stop(provider));
 const {server,hooks}=boot(t,providerOrigin);
 if(!server.listening)await new Promise(resolve=>server.once('listening',resolve));
 const base='http://127.0.0.1:'+server.address().port;
 const request=(url,options={})=>fetch(base+url,{...options,headers:{Connection:'close',...options.headers}});
 const post=(url,body,origin=playerOrigin)=>request(url,{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify(body)});
 async function catalog(){const res=await post('/m3u',{url:providerOrigin+'/list.m3u'});assert.equal(res.status,200);const body=await res.json();const urls=body.playlist.split('\n').filter(line=>line.startsWith('http'));assert.equal(urls.length,3);for(const url of urls)assert.equal(new URL(url).origin,proxyOrigin);return urls.map(url=>{const u=new URL(url);return u.pathname+u.search;});}
 return {request,post,catalog,hooks,providerOrigin,hits:()=>hits};
}
test('staging health, CORS and cloud isolation',async t=>{
 const f=await fixture(t);let res=await f.request('/health');assert.equal(res.status,200);assert.equal((await res.json()).environment,'staging');assert.equal(res.headers.get('access-control-allow-origin'),playerOrigin);
 res=await f.post('/cloud',{mac_address:'test',device_key:'test',playlist_id:'test'});assert.equal(res.status,503);assert.match((await res.json()).error,/produção desativada/);assert.equal(f.hits(),0);
 res=await f.post('/m3u',{url:f.providerOrigin+'/list.m3u'},'https://galaxstream-player.onrender.com');assert.equal(res.status,403);await res.text();assert.equal(f.hits(),0);
 await f.catalog();assert.equal(f.hits(),1);
});
test('staging rejects production origins and missing configuration',t=>{
 assert.throws(()=>boot(t,'http://127.0.0.1:1',{...env,LUMIAPLAY_PROXY_ORIGIN:'https://galaxstream-xc-proxy.onrender.com'}),/origem exclusiva/);
 assert.throws(()=>boot(t,'http://127.0.0.1:1',{...env,LUMIAPLAY_PLAYER_ORIGIN:undefined}),/obrigatório/);
});
test('real synthetic TS is fetched through two actual HTTP servers and decodes', {skip:!mediaAvailable},async t=>{
 const f=await fixture(t),[ts]=await f.catalog();
 const res=await f.request(ts);assert.equal(res.status,200);assert.equal(res.headers.get('content-type'),'video/mp2t');
 const bytes=Buffer.from(await res.arrayBuffer());assert.deepEqual(bytes,fs.readFileSync(path.join(folder,'channel.ts')));
 ffmpeg(['-f','mpegts','-i','pipe:0','-f','null','-'],{input:bytes});
});
test('real HLS manifest and all segments are proxied without referring to production', {skip:!mediaAvailable},async t=>{
 const f=await fixture(t),[,hls]=await f.catalog();
 const res=await f.request(hls);assert.equal(res.status,200);
 const manifest=await res.text(),links=manifest.split('\n').filter(line=>line&&!line.startsWith('#'));assert.ok(links.length>=3);
 assert.ok(links.every(link=>link.startsWith('/stream/')));assert.doesNotMatch(manifest,/onrender\.com/);
 const chunks=[];for(const link of links){const segment=await f.request(link);assert.equal(segment.status,200);chunks.push(Buffer.from(await segment.arrayBuffer()));}
 const bytes=Buffer.concat(chunks);assert.ok(bytes.length>1000);ffmpeg(['-f','mpegts','-i','pipe:0','-f','null','-'],{input:bytes});
});
test('actual MP4 VOD supports byte-range requests and full file decodes', {skip:!mediaAvailable},async t=>{
 const f=await fixture(t),[,,movie]=await f.catalog();
 const res=await f.request(movie,{headers:{Range:'bytes=100-199'}});assert.equal(res.status,206);assert.match(res.headers.get('content-range'),/^bytes 100-199\//);
 const original=fs.readFileSync(path.join(folder,'movie.mp4'));assert.deepEqual(Buffer.from(await res.arrayBuffer()),original.subarray(100,200));
 const full=await f.request(movie);assert.equal(full.status,200);const bytes=Buffer.from(await full.arrayBuffer());assert.deepEqual(bytes,original);
 const received=path.join(folder,'received.mp4');fs.writeFileSync(received,bytes);ffmpeg(['-i',received,'-f','null','-']);
});
test('provider redirects are followed through the real upstream transport', {skip:!mediaAvailable},async t=>{
 const f=await fixture(t);const s={id:'c'.repeat(48),links:new Map(),exp:Date.now()+3600000,active:0};f.hooks.sessions.set(s.id,s);
 const link=f.hooks.link(s,f.providerOrigin+'/redirect');const res=await f.request(link);
 assert.equal(res.status,200);assert.deepEqual(Buffer.from(await res.arrayBuffer()),fs.readFileSync(path.join(folder,'channel.ts')));assert.equal(f.hits(),2);
});
