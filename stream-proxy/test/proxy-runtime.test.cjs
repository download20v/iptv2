const {test}=require('node:test'),assert=require('node:assert/strict'),http=require('node:http'),path=require('node:path'),crypto=require('node:crypto');
const {spawn}=require('node:child_process');
const R=require('../lib/renewal.cjs');
const root=path.resolve(__dirname,'..');
let installed=true;try{require.resolve('ipaddr.js',{paths:[root]});}catch(_){installed=false;}
const listen=server=>new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',()=>resolve(server.address().port));});
const close=server=>new Promise(resolve=>server.close(resolve));
async function getPort(){const s=http.createServer();const p=await listen(s);await close(s);return p;}
async function startup(port,env){
 const child=spawn(process.execPath,['server.cjs'],{cwd:root,env:{...process.env,...env,PORT:String(port)},stdio:['ignore','ignore','ignore']});
 try{for(let i=0;i<120;i++){if(child.exitCode!==null)throw Error('Local proxy exited during boot');try{const r=await fetch('http://127.0.0.1:'+port+'/health');if(r.ok)return child;}catch(_){}await new Promise(r=>setTimeout(r,50));}throw Error('Local proxy startup timed out');}
 catch(e){child.kill();throw e;}
}
const stop=child=>new Promise(resolve=>{if(child.exitCode!==null)return resolve();child.once('close',resolve);child.kill();});
test('running proxy serves actual vendor libraries and authenticates persistent renewal after restart',{skip:!installed?'Execute npm ci in stream-proxy first':false,timeout:25000},async()=>{
 const dev={mac_address:'test-installation',device_key:'a'.repeat(64)},secret=crypto.randomBytes(32);
 const origin='https://qa.invalid';
 const auth=http.createServer(async(req,res)=>{
  const chunks=[];for await(const c of req)chunks.push(c);let body;try{body=JSON.parse(Buffer.concat(chunks))}catch(_){}
  const ok=body?.mac_address===dev.mac_address&&body?.device_key===dev.device_key;
  res.writeHead(ok?200:403,{'Content-Type':'application/json'});res.end(JSON.stringify({success:ok}));
 });
 const authPort=await listen(auth),proxyPort=await getPort();
 const base='http://127.0.0.1:'+proxyPort;
 const env={PLAYER_ORIGIN:origin,PROXY_ORIGIN:base,SUPABASE_API_URL:'http://127.0.0.1:'+authPort,PLAYLIST_RENEWAL_KEY:secret.toString('hex')};
 const token=R.seal(secret,dev,'m3u',{url:'http://127.0.0.1:9/private'});
 const post=(body,from=origin)=>fetch(base+'/renew',{method:'POST',headers:{Origin:from,'Content-Type':'application/json'},body:JSON.stringify(body)});
 let child;
 try{
  child=await startup(proxyPort,env);
  const status=await (await fetch(base+'/health')).json();assert.equal(status.mpegts,true);assert.equal(status.hls,true);assert.equal(status.dash,true);assert.equal(status.renewal,true);
  for(const url of ['/vendor/mpegts-1.8.0.js','/vendor/mpegts-1.7.3.js','/vendor/hls-1.7.4.js','/vendor/dash-4.7.4.js']){
   const r=await fetch(base+url);assert.equal(r.status,200);assert.match(r.headers.get('content-type'),/javascript/);assert.ok((await r.arrayBuffer()).byteLength>10000);
  }
  assert.equal((await post({renewal:token})).status,401);
  assert.equal((await post({...dev,renewal:'invalid'})).status,401);
  assert.equal((await post({...dev,renewal:token},'https://wrong.invalid')).status,403);
  // A correctly authenticated reference decrypts, then the SSRF guard denies
  // the synthetic private address; it must never fetch private-network media.
  const verify=async()=>{const r=await post({...dev,renewal:token});assert.equal(r.status,502);assert.match((await r.json()).error,/Destino não permitido/);};
  await verify();await stop(child);child=null;
  child=await startup(proxyPort,env);await verify();
 }finally{if(child)await stop(child);await close(auth);}
});
