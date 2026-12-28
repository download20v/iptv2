const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const http=require('node:http'),{Readable}=require('node:stream');
const source=fs.readFileSync(path.join(__dirname,'../server.cjs'),'utf8');
const origin='https://galaxstream-player.onrender.com';

// The real HTTP handler runs locally; network, FFmpeg and IP validation are mocked.
// Only synthetic provider payloads are used; no IPTV credentials or live services.
async function fixture(t){
 let server,provider;
 const quiet={info(){},warn(){}};
 const context={Buffer,URL,URLSearchParams,TextDecoder,AbortController,AbortSignal,console:quiet,
  process:{env:{PORT:0}},__dirname:path.join(__dirname,'..'),setInterval:()=>({unref(){}}),
  setTimeout,clearTimeout,
  require(name){
   if(name==='http')return {...http,createServer(handler){server=http.createServer(handler);return server;}};
   if(name==='ipaddr.js')return {process(){return {range:()=> 'unicast'}}};
   if(name==='ffmpeg-static')throw Error('mock');
   if(name==='child_process')return {spawnSync:()=>({status:1})};
   if(name==='./renewal.cjs')return require('../renewal.cjs');return require(name);
  },mockFollow:(...args)=>provider(...args)};
 const hook="follow=mockFollow;globalThis.hooks={sessions,link,readHlsManifest,retryDelay,catalogIdentity,cooldownRemaining,rememberCooldown};";
 vm.runInNewContext(source.replace('http.createServer(async(req,res)=>',hook+'http.createServer(async(req,res)=>'),context);
 if(!server.listening)await new Promise(resolve=>server.once('listening',resolve));
 t.after(()=>{server.closeAllConnections();return new Promise(resolve=>server.close(resolve));});
 const base='http://127.0.0.1:'+server.address().port;
 function stream(url){const s={id:'a'.repeat(48),links:new Map(),exp:Date.now()+3600000,active:0};context.hooks.sessions.set(s.id,s);return context.hooks.link(s,url);}
 function body(raw,headers={},statusCode=200){const res=Readable.from(Array.isArray(raw)?raw:[Buffer.from(raw)],{objectMode:false});res.headers=headers;res.statusCode=statusCode;return {req:{destroy(){}},res,u:new URL('https://provider.example/live/test.ts')};}
 function post(url){return fetch(base+'/m3u',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json',Connection:'close'},body:JSON.stringify({url})});}
 return {base,stream,body,post,context,setProvider(fn){provider=fn;}};
}
test('valid HLS is rewritten and returned',async t=>{
 const f=await fixture(t),url=f.stream('https://provider.example/live/test.m3u8');
 f.setProvider(async()=>f.body('#EXTM3U\n#EXT-X-TARGETDURATION:6\n#EXTINF:6,\nsegment.ts\n',{'content-type':'application/vnd.apple.mpegurl'}));
 const res=await fetch(f.base+url);assert.equal(res.status,200);assert.match(await res.text(),/\/stream\/[a-f0-9]{48}\/[a-f0-9]{48}/);
});
test('large channel catalog is rejected early and source is closed',async t=>{
 const f=await fixture(t),url=f.stream('https://provider.example/live/test.m3u8');let emitted=0;
 const res=Readable.from((async function*(){yield Buffer.from('#EXTM3U\n#EXTINF:-1 tvg-id="1",Channel\nhttps://provider.example/test.ts\n');for(let i=0;i<1000;i++){emitted++;yield Buffer.alloc(65536,65);}})(),{objectMode:false});
 res.headers={'content-type':'application/vnd.apple.mpegurl'};res.statusCode=200;
 f.setProvider(async()=>({res,req:{destroy(){}},u:new URL('https://provider.example/live/test.m3u8')}));
 const response=await fetch(f.base+url);assert.equal(response.status,502);assert.match((await response.json()).error,/catálogo IPTV/);assert.ok(emitted<100);assert.equal(res.destroyed,true);
});
test('MPEG-TS over 16 MiB is streamed even with an incorrect manifest MIME',async t=>{
 const f=await fixture(t),url=f.stream('https://provider.example/test.ts');
 const packet=Buffer.alloc(188*256);for(let i=0;i<packet.length;i+=188)packet[i]=0x47;
 const chunks=Array(400).fill(packet);f.setProvider(async()=>f.body(chunks,{'content-type':'application/vnd.apple.mpegurl'}));
 const res=await fetch(f.base+url);assert.equal(res.status,200);assert.equal(res.headers.get('content-type'),'video/mp2t');assert.equal((await res.arrayBuffer()).byteLength,packet.length*400);
});
test('partial media response preserves 206 and original bytes',async t=>{
 const f=await fixture(t),url=f.stream('https://provider.example/test.mp4');
 f.setProvider(async()=>f.body('1234',{'content-type':'video/mp4','content-range':'bytes 0-3/8','content-length':'4'},206));
 const res=await fetch(f.base+url,{headers:{Range:'bytes=0-3'}});assert.equal(res.status,206);assert.equal(res.headers.get('content-range'),'bytes 0-3/8');assert.equal(await res.text(),'1234');
});
test('429 is propagated with Retry-After and immediate repeated import avoids provider',async t=>{
 const f=await fixture(t);let calls=0;f.setProvider(async()=>{calls++;return f.body('',{'retry-after':'45'},429);});
 const u='https://provider.example/get.php?username=demo&password=demo&output=ts';
 let res=await f.post(u);assert.equal(res.status,429);assert.equal(res.headers.get('retry-after'),'45');await res.text();
 res=await f.post(u.replace('output=ts','output=m3u8'));assert.equal(res.status,429);assert.ok(Number(res.headers.get('retry-after'))>=40);await res.text();assert.equal(calls,1);
});
test('simultaneous imports are bounded; slot is released after failure',async t=>{
 const f=await fixture(t);let release,entered;const ready=new Promise(r=>entered=r),gate=new Promise(r=>release=r);
 f.setProvider(async()=>{entered();await gate;return f.body('',{},503);});
 const first=f.post('https://provider.example/a.m3u');await ready;
 let res=await f.post('https://provider.example/b.m3u');assert.equal(res.status,429);assert.equal(res.headers.get('retry-after'),'5');await res.text();
 release();res=await first;assert.equal(res.status,502);await res.text();
 f.setProvider(async()=>f.body('#EXTM3U\n#EXTINF:-1,Canal\nhttps://provider.example/test.ts\n',{'content-type':'application/vnd.apple.mpegurl'}));
 res=await f.post('https://provider.example/b.m3u');assert.equal(res.status,200);assert.match((await res.json()).playlist,/Canal/);
});
test('manifest limit remains enforced and malformed manifests fail',async t=>{
 const f=await fixture(t);const {readHlsManifest}=f.context.hooks;
 await assert.rejects(readHlsManifest(Readable.from([Buffer.from('#EXTM3U\n#EXT-X-VERSION:3\n')]),10),/limite de segurança/);
 await assert.rejects(readHlsManifest(Readable.from([Buffer.from('not a playlist')])),/inválido/);
});
test('cooldown expires and does not share identities across accounts',async t=>{
 const f=await fixture(t);const {catalogIdentity,rememberCooldown,cooldownRemaining,retryDelay}=f.context.hooks;
 const a=catalogIdentity('https://provider.example/get.php?username=a&output=ts'),b=catalogIdentity('https://provider.example/get.php?username=b&output=ts');assert.notEqual(a,b);rememberCooldown(a,10,1000);assert.equal(cooldownRemaining(a,6000),5);assert.equal(cooldownRemaining(a,11000),0);assert.equal(cooldownRemaining(b,1000),0);assert.equal(retryDelay(''),30);
});
