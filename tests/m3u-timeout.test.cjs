const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const {connectM3uCatalog}=require('../stream-proxy/catalog-connection.cjs');
const delay=async()=>{};
test('M3U transport timeout: exactly one retry within 35 second per-attempt inactivity limit',async()=>{
 let calls=0;const expected={res:{statusCode:200}};
 const result=await connectM3uCatalog(async ms=>{assert.equal(ms,35000);if(++calls===1)throw Error('Timeout');return expected;},undefined,{delay});
 assert.equal(calls,2);assert.equal(result,expected);
});
test('two transport timeouts produce clear diagnostic without retry loop',async()=>{
 let calls=0;await assert.rejects(connectM3uCatalog(async()=>{calls++;throw Error('Timeout')},undefined,{delay}),e=>e.code==='CATALOG_TIMEOUT');assert.equal(calls,2);
});
test('HTTP response (including 403/404/429) returned unchanged; no repeat',async()=>{
 for(const statusCode of [401,403,404,429,500]){let calls=0;const response=await connectM3uCatalog(async()=>{calls++;return {res:{statusCode}}},undefined,{delay});assert.equal(response.res.statusCode,statusCode);assert.equal(calls,1);}
});
test('abort and invalid address fail immediately without retry',async()=>{
 let calls=0;await assert.rejects(connectM3uCatalog(async()=>{calls++;throw Error('Destino não permitido')},undefined,{delay}),/Destino não permitido/);assert.equal(calls,1);
 const ac=new AbortController();calls=0;await assert.rejects(connectM3uCatalog(async()=>{calls++;ac.abort();throw Error('Timeout')},ac.signal,{delay}));assert.equal(calls,1);
});
test('timeout customization scoped to M3U catalog import, not media or XC',()=>{
 const server=fs.readFileSync('stream-proxy/server.cjs','utf8');
 assert.match(server,/path==='.m3u'\?await connectM3uCatalog/);
 assert.match(server,/function upstream\(raw,range,signal,accept,timeoutMs=20000\)/);
 assert.equal((server.match(/connectM3uCatalog\(/g)||[]).length,1);
});
