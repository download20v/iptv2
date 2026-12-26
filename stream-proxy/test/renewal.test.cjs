const {test}=require('node:test'),assert=require('node:assert/strict');
const R=require('../lib/renewal.cjs'),crypto=require('node:crypto');
const key=crypto.randomBytes(32),device={mac_address:'test-mac',device_key:'a'.repeat(64)};
test('reference survives process reconstruction with same server key; no clear credentials',()=>{
 const source={server:'https://example.invalid',user:'private-test-user',pass:'private-test-password',output:'m3u8'};
 const token=R.seal(key,device,'xc',source,1000);
 assert.ok(R.validToken(token));assert.ok(!token.includes(source.pass));assert.ok(!token.includes(source.user));
 assert.deepEqual(R.open(Buffer.from(key.toString('hex'),'hex'),device,token,2000),{kind:'xc',...source,server:'https://example.invalid/'});
});
test('reference is bound to exact authorized device and encrypted key',()=>{
 const t=R.seal(key,device,'m3u',{url:'https://example.invalid/m3u?password=test'});
 assert.equal(R.open(key,{...device,mac_address:'other'},t),null);
 assert.equal(R.open(key,{...device,device_key:'b'.repeat(64)},t),null);
 assert.equal(R.open(crypto.randomBytes(32),device,t),null);
 const fields=t.split('.');fields[2]=(fields[2][0]==='A'?'B':'A')+fields[2].slice(1);assert.equal(R.open(key,device,fields.join('.')),null);
});
test('expiry and disabled feature fail closed',()=>{
 const t=R.seal(key,device,'m3u',{url:'https://example.invalid/a'},1);
 assert.equal(R.open(key,device,t,1+R.TTL_MS),null);
 assert.equal(R.open(null,device,t),null);
 assert.equal(R.seal(null,device,'m3u',{url:'https://example.invalid/a'}),null);
 assert.throws(()=>R.loadKey('unsafe'));
});
test('reference rejects invalid URL and source kinds',()=>{
 for(const url of ['file:///tmp/catalog','https://a:b@example.invalid/file','https://example.invalid/#fragment'])assert.throws(()=>R.seal(key,device,'m3u',{url}));
 assert.throws(()=>R.seal(key,device,'other',{url:'https://example.invalid'}));
});
