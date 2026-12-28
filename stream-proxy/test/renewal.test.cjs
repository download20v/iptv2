const {test}=require('node:test'),assert=require('node:assert/strict');
const {createRenewal,TTL}=require('../renewal.cjs');
const secret='a'.repeat(64),device={mac_address:'02:AA:BB:CC:DD:EE',device_key:'b'.repeat(64)},other={...device,device_key:'c'.repeat(64)};
test('encrypted M3U grant survives process recreation without plaintext credentials',()=>{
 const source={url:'https://provider.example/get.php?username=synthetic&password=test-only-password'};
 const token=createRenewal(secret).seal('m3u',source,device);
 assert.match(token,/^v1\./);assert.ok(!token.includes('synthetic')&&!token.includes('test-only-password'));
 assert.deepEqual(createRenewal(secret).open('m3u',token,device),source);
 assert.equal(createRenewal(secret).open('m3u',token,other),null);
 assert.equal(createRenewal(secret).open('xc',token,device),null);
 assert.equal(createRenewal('d'.repeat(64)).open('m3u',token,device),null);
});
test('XC grant contains provider login only in encrypted form and is rejected after expiry',()=>{
 let now=1234;const api=createRenewal(secret,{now:()=>now}),source={server:'https://example.invalid',user:'fake-user',pass:'fake-pass',output:'m3u8'};
 const token=api.seal('xc',source,device);assert.deepEqual(api.open('xc',token,device),source);
 const i=20,tampered=token.slice(0,i)+(token[i]==='A'?'B':'A')+token.slice(i+1);
 assert.equal(api.open('xc',tampered,device),null);
 now+=TTL+1;assert.equal(api.open('xc',token,device),null);
});
test('no grant is issued without stable secret or a strong installation key',()=>{
 assert.equal(createRenewal('').seal('m3u',{url:'https://example.invalid'},device),null);
 assert.equal(createRenewal(secret).seal('m3u',{url:'https://example.invalid'}, {...device,device_key:'short'}),null);
 assert.equal(createRenewal(secret).seal('m3u',{url:'https://example.invalid/'+ 'x'.repeat(4000)},device),null);
});
