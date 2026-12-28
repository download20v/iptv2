const {test}=require('node:test'),assert=require('node:assert/strict'),http=require('node:http'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {createManagement}=require('../stream-proxy/management.cjs');
test('bridge: disabled by default, authenticated pairing, publication, command confirmation, device block and revocation, persisted state',async()=>{
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'lumia-test-')),secret='test-only-'+require('node:crypto').randomBytes(32).toString('hex'),file=path.join(directory,'state.json'),origin='https://player.example';
 let handler=createManagement({LUMIA_MANAGEMENT_SECRET:secret,LUMIA_MANAGEMENT_PLAYER_ORIGIN:origin,LUMIA_MANAGEMENT_STATE_FILE:file});
 const server=http.createServer(async(req,res)=>{if(!await handler(req,res)){res.statusCode=404;res.end()}});await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const base='http://127.0.0.1:'+server.address().port;
 async function call(endpoint,body,auth='',status=200,from){const response=await fetch(base+'/management/'+endpoint,{method:'POST',headers:{'Content-Type':'application/json',...(auth?{Authorization:'Bearer '+auth}:{}),...(from?{Origin:from}:{})},body:JSON.stringify(body)});const data=await response.json();assert.equal(response.status,status,JSON.stringify(data));return data}
 try{
  await call('admin',{kind:'status'},'',401);
  await call('admin',{kind:'status'},secret,403,'https://evil.example');
  const code=(await call('admin',{kind:'pair',device:'tv1',name:'TV teste'},secret,201)).code;
  await call('device',{kind:'pair',code:'invalid'},'',401,origin);
  const dev=await call('device',{kind:'pair',code},'',201,origin);
  await call('device',{kind:'pair',code},'',401,origin);
  await call('device',{kind:'poll',device:'tv1'},'incorrect',401,origin);
  const config={id:'v1',rev:1,name:'Natal',config:{theme:'Natal Encantado',menu:[{target:'Canais',icon:'Canais',visible:true,label:'Canais'}],visual:{iconTheme:'natal',wallpaper:'/api/media/private.png'},advanced:{},privateSecret:'never export'}};
  await call('admin',{kind:'publish',publication:config},secret);
  let poll=await call('device',{kind:'poll',device:dev.id,version:'test',viewport:'1920x1080'},dev.credential,200,origin);
  assert.equal(poll.publication.config.theme,'Natal Encantado');assert.equal(poll.publication.config.visual.iconTheme,'natal');assert(!JSON.stringify(poll).includes('privateSecret'));assert(!JSON.stringify(poll).includes('/api/media'));
  await call('admin',{kind:'command',device:'tv1',action:'arbitrary-script'},secret,400);
  await call('admin',{kind:'command',device:'tv1',action:'stop'},secret,201);
  poll=await call('device',{kind:'poll',device:dev.id},dev.credential,200,origin);assert.equal(poll.commands[0].action,'stop');
  const id=poll.commands[0].id;await call('device',{kind:'ack',device:dev.id,command:id,ok:true},dev.credential,200,origin);
  let status=await call('admin',{kind:'status'},secret);assert.equal(status.commands[0].status,'applied');assert(status.devices[0].online);assert(!JSON.stringify(status).includes('digest'));
  await call('admin',{kind:'block',device:'tv1'},secret);assert((await call('device',{kind:'poll',device:dev.id},dev.credential,200,origin)).blocked);
  await call('admin',{kind:'unblock',device:'tv1'},secret);assert(!(await call('device',{kind:'poll',device:dev.id},dev.credential,200,origin)).blocked);
  handler=createManagement({LUMIA_MANAGEMENT_SECRET:secret,LUMIA_MANAGEMENT_PLAYER_ORIGIN:origin,LUMIA_MANAGEMENT_STATE_FILE:file});assert.equal((await call('device',{kind:'poll',device:dev.id},dev.credential,200,origin)).publication.id,'v1');
  assert(!fs.readFileSync(file,'utf8').includes(dev.credential));
  await call('admin',{kind:'revoke',device:'tv1'},secret);await call('device',{kind:'poll',device:dev.id},dev.credential,401,origin);
  handler=createManagement({});await call('admin',{kind:'status'},secret,503);
 }finally{await new Promise(r=>server.close(r));fs.rmSync(directory,{recursive:true,force:true})}
});
