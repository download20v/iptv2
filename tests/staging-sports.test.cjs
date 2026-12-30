const {test}=require('node:test'),assert=require('node:assert/strict'),http=require('node:http'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {createStaging}=require('../stream-proxy/staging.cjs');
test('ADM e app compartilham configuração autenticada; rejeita origem externa; consulta e bloqueia nuvem',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'lumia-stage-')),password='test-only-strong-pass',origin='http://localhost:9999',auth='Basic '+Buffer.from('lumiaplay:'+password).toString('base64');let queries=0;
 const handler=createStaging({origin,password,stateFile:path.join(dir,'prefs.json'),now:()=>new Date('2026-12-29T15:00:00Z'),fetcher:async url=>{assert.match(url,/https:\/\/site\.api\.espn\.com\/.*bra\.1\/scoreboard/);assert.equal(new URL(url).searchParams.get('dates'),'20261229');queries++;return {ok:true,json:async()=>({events:[{id:'1',date:'2026-12-29T15:00:00Z'}]})}}});
 const server=http.createServer(async(req,res)=>{if(!await handler(req,res)){res.writeHead(404);res.end()}});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+server.address().port;const headers={authorization:auth};
 try{
 assert.equal((await fetch(base+'/sports/config')).status,401);
 assert.equal((await fetch(base+'/adm',{headers})).status,200);
 const config={enabled:true,showLogos:false,maxMatches:3,leagues:['bra.1']};
 const post=x=>fetch(base+'/sports/config',{method:'POST',headers:{...headers,origin,'x-lumiaplay-admin':'sports-v40','content-type':'application/json',...x},body:JSON.stringify(config)});
 assert.equal((await post({origin:'https://untrusted.example'})).status,403);
 assert.equal((await post({})).status,200);
 const actual=await (await fetch(base+'/sports/config',{headers})).json();assert.equal(actual.maxMatches,3);assert.equal(actual.showLogos,false);assert.deepEqual(actual.leagues,['bra.1']);
 const data=await (await fetch(base+'/sports/today',{headers})).json();assert.equal(data.matches.length,1);assert.equal(data.failed,0);assert.equal(data.dates,'20261229-20261229');
 await fetch(base+'/sports/today',{headers});assert.equal(queries,1);
 assert.equal((await fetch(base+'/isolated-cloud/register',{headers,method:'POST'})).status,403);
 assert.equal((await fetch(base+'/cloud',{headers,method:'POST'})).status,404);
 assert.equal((await fetch(base+'/health')).status,200);
 }finally{server.closeAllConnections();server.close();fs.rmSync(dir,{recursive:true,force:true})}
});

test('manifesto e ícones de instalação com dimensões corretas, sem liberar app ou ADM',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'lumia-icons-')),password='test-only-strong-pass',origin='http://localhost:9999';
 const handler=createStaging({origin,password,stateFile:path.join(dir,'state.json')});
 const server=http.createServer(async(req,res)=>{if(!await handler(req,res))res.writeHead(404).end()});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+server.address().port;
 try{
  const response=await fetch(base+'/app-icons/manifest.webmanifest');assert.equal(response.status,200);assert.equal(response.headers.get('content-type'),'application/manifest+json');
  const manifest=await response.json();assert.equal(manifest.name,'LumiaPlay');assert.equal(manifest.start_url,'/');assert.equal(manifest.display,'standalone');
  assert.equal(manifest.icons.length,3);assert(manifest.icons.some(x=>x.purpose==='maskable'&&x.sizes==='512x512'));
  for(const icon of [...manifest.icons,{src:'/app-icons/icon-32.png',sizes:'32x32'},{src:'/app-icons/icon-180.png',sizes:'180x180'}]){
   const r=await fetch(base+icon.src);assert.equal(r.status,200);assert.equal(r.headers.get('content-type'),'image/png');
   const b=Buffer.from(await r.arrayBuffer());assert.equal(b.subarray(0,8).toString('hex'),'89504e470d0a1a0a');const [w,h]=icon.sizes.split('x').map(Number);assert.equal(b.readUInt32BE(16),w);assert.equal(b.readUInt32BE(20),h);
   const head=await fetch(base+icon.src,{method:'HEAD'});assert.equal(head.status,200);assert.equal(Number(head.headers.get('content-length')),b.length);
  }
  assert.equal((await fetch(base+'/app-icons/icon.svg')).headers.get('content-type'),'image/svg+xml');
  for(const route of ['/','/adm','/adm/backup','/app-icons/unknown.png','/app-icons/../adm'])assert.equal((await fetch(base+route)).status,401);
  assert.equal((await fetch(base+'/app-icons/icon-512.png',{method:'POST'})).status,401);
  const auth='Basic '+Buffer.from('lumiaplay:'+password).toString('base64');
  const html=await (await fetch(base+'/',{headers:{authorization:auth}})).text();assert.match(html,/rel="manifest" href="\/app-icons\/manifest\.webmanifest"/);assert.match(html,/rel="apple-touch-icon" sizes="180x180"/);
 }finally{server.closeAllConnections();server.close();fs.rmSync(dir,{recursive:true,force:true})}
});
