const test=require('node:test'),assert=require('node:assert/strict');
const {authorize,gate,validDevice,digest}=require('../lib/security.cjs');
const device={mac_address:'test',device_key:'a'.repeat(64)};
test('invalid credentials rejected without network',async()=>{assert.equal(await authorize({},'','',()=>{throw Error('unexpected')}),false);assert.equal(validDevice({...device,device_key:'bad'}),false)});
test('positive authorization requires explicit success',async()=>{for(const [status,success,expected] of [[200,true,true],[200,false,false],[403,true,false]])assert.equal(await authorize(device,'https://example.com','public',async()=>new Response(JSON.stringify({success}),{status})),expected)});
test('oversized auth response rejected',async()=>assert.equal(await authorize(device,'https://example.com','public',async()=>new Response('x'.repeat(70000))),false));
test('gate rejects overflow and releases only once',()=>{const enter=gate(1),release=enter();assert.equal(enter(),null);release();release();assert.ok(enter());assert.equal(enter(),null)});
test('hash matches frontend format',()=>assert.match(digest('test'),/^[a-f0-9]{48}$/));
