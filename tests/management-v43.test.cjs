const test=require('node:test'),assert=require('node:assert/strict'),http=require('node:http');
const {createManagement,BRIDGE,cleanDevice}=require('../stream-proxy/management.cjs');
const {create,validate,pref}=require('../stream-proxy/managed/client.js');
const token='a'.repeat(64),code='b'.repeat(32),device='tv-fixture';
const publication=(rev=1,extra={})=>({id:'release-'+rev,rev,syncAt:rev,config:{name:'LumiaPlay',theme:'Aurora',accent:'#32e2f4',visual:{wallpaper:'',icon:'',opening:'',textColor:'#ffffff',buttonColor:'#283d68'},advanced:{language:'pt-BR',player:{accent:'#32e2f4'},seasons:[]},layout:{footer:'home'},menu:[{target:'Canais',label:'Canais',visible:true}],...extra}});
const response=(data,status=200)=>Response.json(data,{status});
const storage=()=>{const s=new Map();return {getItem:k=>s.get(k)||null,setItem:(k,v)=>s.set(k,v)};};
test('public publication, revision changes and offline preserve last valid config; local prefs unchanged',async()=>{
 let current=publication(),offline=false,updates=[],locks=[];
 const c=create({viewport:()=> '640x360',update:async p=>updates.push(p),lock:async l=>locks.push(l),status:()=>{}},{storage:storage(),fetcher:async url=>{assert.equal(url,'/management/publication');if(offline)throw Error('offline');return response({publication:current});}});
 assert.equal(await c.poll(),true);assert.equal(c.receipt.rev,1);assert.equal(updates.length,1);
 await c.poll();assert.equal(updates.length,1);
 current=publication(2,{accent:'#123456',livePlayer:'native'});await c.poll();assert.equal(c.receipt.rev,2);assert.equal(pref(c.config,'livePlayer','auto'),'native');assert.equal(pref(null,'livePlayer','auto'),'auto');
 offline=true;assert.equal(await c.poll(),false);assert.equal(c.receipt.rev,2);assert.equal(c.locked,false);assert.equal(locks.length,0);
});
test('pair, device token, revision confirmation, private alerts, block and remote command acknowledgement',async()=>{
 let blocked=false,acks=[],polls=[],locks=[],personal=[],stopped=0;const s=storage();
 const c=create({viewport:()=> '1920x1080',update:async()=>{},lock:async x=>locks.push(x),stop:async()=>stopped++,sync:async()=>true,personal:(n,e)=>personal.push([n,e])},{storage:s,fetcher:async (url,options)=>{
   const b=JSON.parse(options.body);assert.equal(url,'/management/device');
   if(b.kind==='pair'){assert.equal(b.code,code);assert.equal(options.headers['X-Lumia-Token'],undefined);return response({id:device,credential:token},201);}
   assert.equal(options.headers['X-Lumia-Token'],token);assert.equal(b.device,device);
   if(b.kind==='ack'){acks.push(b);return response({ok:true});}
   polls.push(b);return response({publication:publication(2),blocked,entitlement:{status:'pending',expires:null},notifications:[{id:'personal'}],commands:[{id:'stop-fixture',action:'stop'}]});
 }});
 assert.equal(await c.pair(code),true);assert.equal(c.linked,true);assert.equal(c.locked,false);assert.equal(stopped,1);assert.equal(acks[0].ok,true);
 await c.poll();assert.equal(stopped,1);assert.equal(polls[1].appliedPublication.rev,2);
 blocked=true;await c.poll();assert.equal(c.locked,true);assert.match(locks.at(-1),/bloqueado/);assert.equal(personal.at(-1)[1].status,'pending');
 blocked=false;await c.poll();assert.equal(c.locked,false);assert.equal(locks.at(-1),'');
});
test('rejected publication cannot inject arbitrary media and invalid config is rejected',()=>{
 const p=publication();p.config.visual.wallpaper='https://attacker.invalid/a.png';assert.equal(validate(p).visual.wallpaper,'');p.config.accent='url(evil)';assert.throws(()=>validate(p),/inválida/);
});
test('fixed relay accepts only public, secure device and scoped portal operations',async t=>{
 let calls=[];const origin='http://fixture.local';
 const handler=createManagement({origin,qr:async()=> 'data:image/png;base64,fixture',fetcher:async (url,o)=>{calls.push([url,o]);assert.ok(url.startsWith(BRIDGE+'/'));return url.endsWith('/create')?response({success:true,pairing_url:BRIDGE+'/portal/#token='+token}):response({publication:null,ok:true});}});
 const srv=http.createServer(async(req,res)=>{if(!await handler(req,res)){res.writeHead(404);res.end();}});await new Promise(r=>srv.listen(0,'127.0.0.1',r));t.after(()=>srv.close());
 const base='http://127.0.0.1:'+srv.address().port;
 const post=(path,body,headers={})=>fetch(base+path,{method:'POST',headers:{'Content-Type':'application/json',Origin:origin,...headers},body:JSON.stringify(body)});
 assert.equal((await fetch(base+'/management/publication')).status,200);assert.equal((await fetch(base+'/management/publication')).status,200);assert.equal(calls.length,1);
 assert.equal((await post('/management/admin',{kind:'status'})).status,404);
 assert.equal((await post('/management/device',{kind:'pair',code},{Origin:'https://evil.invalid'})).status,403);
 assert.equal((await post('/management/device',{kind:'poll',device})).status,400);
 assert.equal((await post('/management/device',{kind:'poll',device,viewport:'800x600',url:'https://evil.invalid'},{'X-Lumia-Token':token})).status,200);
 assert.deepEqual(JSON.parse(calls.at(-1)[1].body),{kind:'poll',device,version:'V43.5',viewport:'800x600',appliedPublication:null});
 assert.equal(calls.at(-1)[1].headers['X-Lumia-Token'],token);
 const r=await post('/isolado/nuvem/pairing/create',{mac_address:'02:12:34:56:78:90',device_key:token});assert.equal(r.status,200);assert.match((await r.json()).qr_data_url,/^data:image\/png/);
 assert.equal((await post('/isolado/nuvem/portal/access',{token,kind:'remove'})).status,404);
 assert.equal(cleanDevice({kind:'command',device,action:'block'},token),null);
});
