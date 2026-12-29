const {test}=require('node:test'),assert=require('node:assert/strict'),http=require('node:http'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {createStaging}=require('../stream-proxy/staging.cjs');
test('QR de uso único, sincronização por chave, backup e reinício local sem perda',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'lumia-v41-')),password='test-only-strong-pass',origin='http://localhost:9999',stateFile=path.join(dir,'secure.json'),auth='Basic '+Buffer.from('lumiaplay:'+password).toString('base64');
 const create=()=>createStaging({origin,password,stateFile});let handler=create();const server=http.createServer(async(req,res)=>{if(!await handler(req,res)){res.writeHead(404);res.end()}});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+server.address().port;
 const credentials={mac_address:'02:00:00:00:00:01',device_key:'a'.repeat(32)};
 const call=(route,body,more={})=>fetch(base+route,{method:body===undefined?'GET':'POST',headers:{authorization:auth,origin,'x-lumiaplay-stage':'v41','content-type':'application/json',...more},body:body===undefined?undefined:JSON.stringify(body)});
 try{
 assert.equal((await call('/isolated-cloud/portal/register',credentials)).status,200);
 let r=await call('/isolated-cloud/pairing/create',credentials);assert.equal(r.status,200);const pair=await r.json();if(require.resolve('../stream-proxy/node_modules/qrcode'))assert.match(pair.qr_data_url,/^data:image\/png;base64,/);const token=new URL(pair.pairing_url).hash.slice(1);
 const body={token,name:'Lista fixture',payload:'#EXTM3U\n#EXTINF:-1,Demo\nhttps://example.test/demo.m3u8'};
 assert.equal((await call('/isolated-cloud/pairing/submit',body,{origin:'https://wrong.test'})).status,403);
 assert.equal((await call('/isolated-cloud/pairing/submit',body)).status,200);
 assert.equal((await call('/isolated-cloud/pairing/submit',body)).status,400);
 assert.equal((await call('/isolated-cloud/sync',{...credentials,device_key:'b'.repeat(32)})).status,400);
 let data=await (await call('/isolated-cloud/sync',credentials)).json();assert.equal(data.playlists.length,1);assert.equal(data.playlists[0].name,'Lista fixture');assert(!fs.readFileSync(stateFile,'utf8').includes('Lista fixture'));
 const backup=await (await call('/adm/backup')).json();assert.equal(backup.v,1);
 const old=data.playlists[0];assert.equal((await handler.getPlaylist({...credentials,playlist_id:old.id})).payload,body.payload);
 handler=create();data=await (await call('/isolated-cloud/sync',credentials)).json();assert.equal(data.playlists.length,1);
 assert.equal((await call('/adm/backup',backup)).status,200);
 assert.equal((await (await call('/isolated-cloud/sync',credentials)).json()).playlists.length,1);
 assert.equal((await call('/adm/devices')).status,200);
 }finally{server.closeAllConnections();server.close();fs.rmSync(dir,{recursive:true,force:true})}
});
