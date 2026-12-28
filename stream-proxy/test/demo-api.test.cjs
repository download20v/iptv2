const {test}=require('node:test'),assert=require('node:assert/strict');
const {createDemoApi}=require('../staging/demo-api.cjs');
const origin='https://homologacao.example.invalid';
const device={mac_address:'AA:BB:CC:DD:EE:FF',device_key:'sample-device-key-001'};
const other={mac_address:'AA:BB:CC:DD:EE:00',device_key:'sample-device-key-002'};
test('demo M3U imports only a fixed allowlisted playlist',()=>{
 const api=createDemoApi(origin);const res=api.handle('m3u',{url:origin+'/demo/lista.m3u'});
 assert.equal(res.status,200);const urls=res.body.playlist.split('\n').filter(s=>s.startsWith('https:'));
 assert.equal(urls.length,8);assert.ok(urls.every(s=>s.startsWith(origin+'/demo/media/')));
 assert.equal(api.handle('m3u',{url:'https://external.example.invalid/list'}).status,403);
 assert.equal(api.handle('m3u',{url:origin+'/demo/lista.m3u?credential=1'}).status,403);
 assert.equal(createDemoApi(origin).catalog,res.body.playlist);
});
test('XC verifies only the synthetic account and imports the same catalog',()=>{
 const api=createDemoApi(origin),b={server:origin,user:'demo',pass:'demo-lumia'};
 assert.equal(api.handle('xc/check',b).body.authorized,true);
 assert.equal(api.handle('xc',b).body.playlist,api.catalog);
 assert.equal(api.handle('xc',{...b,server:'https://external.example.invalid'}).status,403);
 assert.equal(api.handle('xc/check',{...b,pass:'wrong'}).status,403);
});
test('QR uses a one-time temporary token and syncs only the paired device',()=>{
 const api=createDemoApi(origin);const qr=api.handle('pairing/create',device);assert.equal(qr.status,200);
 assert.ok(qr.body.pairing_url.startsWith(origin+'/demo/parear#'));
 assert.ok(!qr.body.pairing_url.includes(device.device_key));
 const token=qr.body.pairing_url.split('#')[1];assert.equal(token.length,48);
 assert.deepEqual(api.handle('sync',device).body.playlists,[]);
 assert.equal(api.handle('pairing/complete',{token}).status,200);
 assert.equal(api.handle('pairing/complete',{token}).status,410);
 const sync=api.handle('sync',device).body;assert.equal(sync.revision,1);assert.equal(sync.playlists[0].payload,api.catalog);
 assert.deepEqual(api.handle('sync',other).body.playlists,[]);
 assert.equal(api.handle('portal/revision',device).body.revision,1);
 assert.equal(api.handle('sync',{}).status,401);
});
test('QR expires and is invalidated when regenerated',()=>{
 let time=1000;const api=createDemoApi(origin,{now:()=>time});
 const token=()=>api.handle('pairing/create',device).body.pairing_url.split('#')[1];
 const first=token(),second=token();assert.equal(api.handle('pairing/complete',{token:first}).status,410);
 time+=600001;assert.equal(api.handle('pairing/complete',{token:second}).status,410);
});
