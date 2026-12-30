const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const {resolveXcCode,XcCodeError,RESOLVER}=require('../stream-proxy/xc-code.cjs');
const ok=(server)=>Response.json({ok:true,server});
test('resolver aceita HTTP e HTTPS, envia somente código',async()=>{
 for(const server of ['http://provider.example:8080','https://secure.example/base']){
  let calls=0;
  const result=await resolveXcCode({code:'012345',user:'fake-user',pass:'fake-pass'},async(url,opt)=>{calls++;assert.equal(url,RESOLVER);assert.equal(opt.redirect,'error');assert.deepEqual(JSON.parse(opt.body),{code:'012345'});return ok(server)});
  assert.equal(result,server);assert.equal(calls,1);
 }
});
test('rejeita código inválido, servidor escolhido pelo cliente e recusa do ADM',async()=>{
 for(const input of [{code:'123'},{code:'123456',server:'https://foreign.example'},{}]){
  await assert.rejects(resolveXcCode(input,()=>{throw Error('não deve executar')}),e=>e instanceof XcCodeError&&e.status===400);
 }
 for(const status of [403,429,503])await assert.rejects(resolveXcCode({code:'123456'},()=>new Response(null,{status})),e=>e.status===status);
 for(const endpoint of ['http://127.0.0.1','https://user:pass@provider.example','file:///tmp/a','https://provider.example?password=secret','http://private.local'])await assert.rejects(resolveXcCode({code:'123456'},()=>ok(endpoint)),e=>e.status===503);
 await assert.rejects(resolveXcCode({code:'123456'},()=>{throw Error('network')}),e=>e.status===503);
});
test('interface somente com código, usuário, senha; servidor exige validação nas três rotas XC',()=>{
 const html=fs.readFileSync('index.html','utf8'),server=fs.readFileSync('stream-proxy/server.cjs','utf8');
 assert(!html.includes('new-xc-url'));assert(html.includes('Código de acesso'));assert(html.includes('new-xc-code'));assert(html.includes('Mostrar senha'));
 assert(html.includes('temporarySource={code,user,pass}'));assert(!html.includes('temporarySource={server,user,pass}'));
 assert.equal((server.match(/await resolveXcCode\(b\)/g)||[]).length,3);assert(!server.includes('XC_FIXED_SERVER'));
 const scripts=[...html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi)].map(x=>x[1]).filter(x=>x.trim());
 for(const script of scripts)new vm.Script(script);
});
