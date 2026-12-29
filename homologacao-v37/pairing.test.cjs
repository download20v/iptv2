const {test}=require('node:test'),assert=require('node:assert/strict'),http=require('http'),{createPairing}=require('./pairing.cjs');
test('pareamento QR, manual, envio XC/M3U, isolamento, confirmação, expiração',async()=>{
 let clock=Date.now(); const key='a'.repeat(64),device={mac_address:'02:00:11:22:33:44',device_key:key},other={mac_address:'02:00:11:22:33:45',device_key:'b'.repeat(64)};
 const json=(r,s,d)=>{r.writeHead(s,{'Content-Type':'application/json'});r.end(JSON.stringify(d));};
 const read=async(req,m)=>{let parts=[],len=0;for await(const c of req){len+=c.length;if(len>m)throw Error('limit');parts.push(c);}return Buffer.concat(parts).toString();};
 let qrUrl;let route;const server=http.createServer(async(req,res)=>{if(!await route(req,res,new URL(req.url,'http://localhost').pathname))json(res,404,{});});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+server.address().port;
 route=createPairing({origin,secret:'test-secret',authorize:req=>req.headers.cookie==='private=yes',read,json,now:()=>clock,qr:async(u)=>{qrUrl=u;return 'data:image/png;base64,AA==';}});
 const post=async(action,body,auth=false,from=origin)=>{const r=await fetch(origin+'/homologacao/pairing/'+action,{method:'POST',headers:{'Content-Type':'application/json',Origin:from,...(auth?{Cookie:'private=yes'}:{})},body:JSON.stringify(body)});return {code:r.status,data:await r.json()};};
 try{
 assert.equal((await post('create',device)).code,401);
 assert.equal((await post('create',device,true,'https://foreign.example')).code,403);
 const pair=await post('create',device,true);assert.equal(pair.code,200);assert.equal(pair.data.pairing_url,qrUrl);assert.ok(!qrUrl.includes(key));
 const token=new URL(qrUrl).hash.slice(3);assert.match(token,/^[a-f0-9]{48}$/);
 assert.equal((await post('manual',{mac_address:device.mac_address,key:'f'.repeat(10)})).code,404);
 assert.equal((await post('manual',{mac_address:device.mac_address,key:key.slice(-10)})).data.token,token);
 assert.equal((await fetch(origin+'/homologacao/portal')).status,200);
 assert.equal((await post('submit',{token,name:'Lista',url:'file:///etc/passwd'})).code,400);
 assert.equal((await post('submit',{token,name:'Lista',url:'https://example.test/authorized.m3u'})).code,202);
 assert.equal((await post('submit',{token,name:'Outra',url:'https://example.test/another.m3u'})).code,409);
 assert.equal((await post('poll',other,true)).data.request,null);
 assert.equal((await post('poll',device)).code,401);
 const delivery=(await post('poll',device,true)).data.request;assert.equal(delivery.source,'https://example.test/authorized.m3u');
 assert.equal((await post('ack',{...device,id:delivery.id,ok:true,count:3},true)).code,200);
 assert.equal((await post('status',{token})).data.state,'done');
 assert.equal((await post('poll',device,true)).data.request,null);
 const next=(await post('create',device,true)).data;const token2=new URL(next.pairing_url).hash.slice(3);assert.notEqual(token2,token);
 assert.equal((await post('status',{token})).code,410);
 assert.equal((await post('submit',{token:token2,name:'XC',type:'xc',server:'https://example.test',user:'u',pass:'p'})).code,202);
 assert.deepEqual((await post('poll',device,true)).data.request.source,{server:'https://example.test/',user:'u',pass:'p'});
 clock+=16*60*1000;assert.equal((await post('status',{token:token2})).code,410);
 assert.equal((await post('poll',device,true)).data.request,null);
 }finally{server.closeAllConnections();await new Promise(r=>server.close(r));}
});
