const test=require('node:test'),assert=require('node:assert/strict');
const {Readable}=require('node:stream');
const {readCatalog}=require('../stream-proxy/catalog-reader.cjs');
const base='http://provider.invalid/playlist';
const register=url=>'https://app.invalid/stream/'+Buffer.from(new URL(url).pathname).toString('hex');
test('streaming catalog preserves metadata, UTF-8, relative and HTTP/HTTPS URLs',async()=>{
 const raw=Buffer.from('\uFEFF#EXTM3U\r\n#EXTINF:-1 group-title="Séries",Ação\r\n#EXTVLCOPT:http-user-agent=test\r\n/series/1.mp4\r\n#EXTINF:-1,Canal\nhttps://another.invalid/live/2.ts');
 const data=await readCatalog(Readable.from([...raw].map(v=>Buffer.from([v]))),base,register);
 assert.equal(data.count,2);assert.equal(data.limited,false);assert.equal(data.lines[1],'#EXTINF:-1 group-title="Séries",Ação');assert.equal(data.lines[2],'#EXTVLCOPT:http-user-agent=test');assert.equal(data.lines[3],register('http://provider.invalid/series/1.mp4'));assert.equal(data.lines[5],register('https://another.invalid/live/2.ts'));
});
test('HLS recognized without registering segments',async()=>{
 let calls=0;const data=await readCatalog(Readable.from(['#EXTM3U\n#EXT-X-TARGETDURATION:5\n#EXTINF:5,\nseg.ts\n']),base,()=>{calls++;});
 assert.equal(data.isHls,true);assert.equal(calls,0);
});
test('large provider input is never buffered; bounded output with explicit warning',async()=>{
 let generated=0,closed=false;
 const source=Readable.from((async function*(){try{yield '#EXTM3U\n';for(let i=0;i<125000;i++){generated++;yield '#EXTINF:-1 group-title="Filmes",'+('x'.repeat(2000))+i+'\n/movie/'+i+'.mp4\n';}}finally{closed=true;}})());
 const data=await readCatalog(source,base,register,{maxOutput:8*1024*1024});
 assert.ok(data.count>3000);assert.ok(data.count<6000);assert.ok(data.outputBytes<=8*1024*1024);assert.equal(data.limited,true);assert.equal(data.warnings.length,1);assert.ok(generated<125000);assert.ok(closed);
});
test('100000-entry cap handles a real-sized synthetic catalog under a constrained heap',async()=>{
 const source=Readable.from((function*(){yield '#EXTM3U\n';for(let i=0;i<100005;i++)yield '#EXTINF:-1 group-title="Canais",Canal '+i+'\n/live/'+i+'.ts\n';})());
 const data=await readCatalog(source,base,register);
 assert.equal(data.count,100000);assert.equal(data.limited,true);assert.equal(data.lines.length,200001);
});
test('recognizes malformed playlist and incomplete URL, with no false success',async()=>{
 await assert.rejects(readCatalog(Readable.from(['<html>oops']),base,register),/Lista inválida/);
 await assert.rejects(readCatalog(Readable.from(['#EXTM3U\n#EXTINF:-1,A\n']),base,register),/Lista inválida/);
});
