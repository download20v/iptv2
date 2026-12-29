// Local HTTP integration of the exact candidate proxy, replacing ONLY the
// upstream network transport and listener in the test copy. Never reaches a real provider.
const {test}=require('node:test'),assert=require('node:assert/strict'),http=require('node:http'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),{spawnSync}=require('node:child_process'),Module=require('node:module');
const origin='https://test-stage.example',provider='https://fixture.example';
const listen=s=>new Promise(resolve=>s.listen(0,'127.0.0.1',()=>resolve(s.address().port)));
test('HTTP XC catalog, seasons and episodes, MP4 Range and provider denial',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'lumia-vod-')),file=path.join(dir,'clip.mp4');
 const gen=spawnSync('ffmpeg',['-loglevel','error','-f','lavfi','-i','color=c=blue:s=320x180:r=24','-t','2','-c:v','libx264','-pix_fmt','yuv420p','-movflags','+faststart',file]);assert.equal(gen.status,0,String(gen.stderr));
 const bytes=fs.readFileSync(file);let deny=false,malformed=false,movieCalls=0;
 const supplier=http.createServer((req,res)=>{
   const u=new URL(req.url,provider);
   if(u.pathname==='/get.php')return res.writeHead(200,{'content-type':'text/plain'}).end('#EXTM3U\n#EXT-X-VERSION:3\n#EXTINF:3,\nseg.ts');
   if(u.pathname==='/player_api.php'){
     const action=u.searchParams.get('action');let data;
     if(!action)data={user_info:{auth:1,status:'Active'}};
     else if(action.endsWith('_categories'))data=[{category_id:1,category_name:action.includes('series')?'SÉRIES':action.includes('vod')?'FILMES':'CANAIS'}];
     else if(action==='get_live_streams')data=[{stream_id:1,name:'Canal demo',category_id:1}];
     else if(action==='get_vod_streams')data=[{stream_id:2,name:'Filme demo',category_id:1,container_extension:'mp4'}];
     else if(action==='get_series')data=[{series_id:3,name:'Série demo',category_id:1}];
     else if(action==='get_series_info'){
       if(deny)return res.writeHead(403,{'content-type':'text/plain'}).end('Access denied');
       data={episodes:{'2':{'1':{id:21,episode_num:1,container_extension:'mp4'},'2':{id:22,episode_num:2,container_extension:'mp4'}},'1':[{id:11,episode_num:1,container_extension:'mp4'}]}};
     } else data=[];
     return res.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify(data));
   }
   if(u.pathname.startsWith('/movie/')||u.pathname.startsWith('/series/')){
     if(u.pathname.startsWith('/movie/'))movieCalls++;
     if(deny)return res.writeHead(403,{'content-type':'text/plain'}).end('Access denied');
     const range=/^bytes=(\d+)-(\d*)$/.exec(req.headers.range||'');
     const start=range?Number(range[1]):0,end=range&&range[2]?Math.min(Number(range[2]),bytes.length-1):bytes.length-1;
     const headers={'content-type':'application/octet-stream','content-length':end-start+1,'accept-ranges':'bytes'};
     if(range)headers['content-range']='bytes '+(malformed?start+1:start)+'-'+end+'/'+bytes.length;
     return res.writeHead(range?206:200,headers).end(bytes.subarray(start,end+1));
   }
   res.writeHead(404).end();
 });
 const port=await listen(supplier),srcFile=path.resolve(__dirname,'./server.cjs'),source=fs.readFileSync(srcFile,'utf8');
 const original="async function follow(raw,range,signal,accept){";
 assert(source.includes(original));assert(source.includes('.listen(process.env.PORT||10000);'));
 const injected=source.replace(original,`async function follow(raw,range,signal,accept){
 const u=new URL(raw);if(u.origin!==${JSON.stringify(provider)})throw Error('Test fixture target not allowed');
 return new Promise((resolve,reject)=>{const req=http.get({hostname:'127.0.0.1',port:${port},path:u.pathname+u.search,signal,headers:{...(range?{Range:range}:{}),...(accept?{Accept:accept}:{})}},res=>resolve({req,res,u}));req.on('error',reject);});
 } async function originalFollow(raw,range,signal,accept){`).replace('http.createServer(async(req,res)=>','module.exports=http.createServer(async(req,res)=>').replace('.listen(process.env.PORT||10000);','.listen(0,"127.0.0.1");');
 const mod=new Module(srcFile,module);mod.filename=srcFile;mod.paths=Module._nodeModulePaths(path.dirname(srcFile));let server;
 try{
   process.env.RENDER_EXTERNAL_URL=origin;process.env.LUMIA_TEST_PIN='local-film-test-key';mod._compile(injected,srcFile);server=mod.exports;if(!server.listening)await new Promise(r=>server.once('listening',r));
   const base='http://127.0.0.1:'+server.address().port,headers={origin,'content-type':'application/json',cookie:'lumia_v37='+require('crypto').createHmac('sha256',process.env.LUMIA_TEST_PIN).update('lumia-v37-session').digest('hex')};
   const cat=await fetch(base+'/xc',{method:'POST',headers,body:JSON.stringify({server:provider,user:'fixture',pass:'fixture'})});assert.equal(cat.status,200);
   const playlist=(await cat.json()).playlist.split('\n');const film=playlist.find(l=>l.includes('kind=filmes')),series=playlist.find(l=>l.includes('catalog=1'));
   assert(film&&series);const local=u=>{const x=new URL(u);return base+x.pathname+x.search;};
   const list=await fetch(local(series),{headers});assert.equal(list.status,200);const episodes=(await list.json()).playlist;assert.match(episodes,/S02E01/);assert.match(episodes,/S02E02/);assert.match(episodes,/S01E01/);assert.equal(episodes.split('\n').filter(l=>l.startsWith('https:')).length,3);
   for(const link of [film,episodes.split('\n').find(l=>l.startsWith('https:'))]){
     const range=await fetch(local(link),{headers:{...headers,Range:'bytes=0-127'}});assert.equal(range.status,206);assert.equal(range.headers.get('content-type'),'video/mp4');assert.equal(range.headers.get('content-range'),'bytes 0-127/'+bytes.length);assert.deepEqual(Buffer.from(await range.arrayBuffer()),bytes.subarray(0,128));
     const full=await fetch(local(link),{headers});assert.equal(full.status,200);const content=Buffer.from(await full.arrayBuffer());assert.deepEqual(content,bytes);
     const probe=spawnSync('ffprobe',['-v','error','-show_entries','stream=codec_name,width,height','-of','json','-i','pipe:0'],{input:content});assert.equal(probe.status,0);assert.equal(JSON.parse(probe.stdout).streams[0].codec_name,'h264');
   }
   const lost=local(series).replace(/\/series\/[a-f0-9]{48}\//,'/series/'+'f'.repeat(48)+'/');assert.equal((await fetch(lost,{headers})).status,410);
   malformed=true;const malformedRange=await fetch(local(film),{headers:{...headers,Range:'bytes=0-127'}});assert.equal(malformedRange.status,502);assert.match((await malformedRange.json()).error,/intervalo/);malformed=false;
   deny=true;assert.equal((await fetch(local(series),{headers})).status,403);assert.equal((await fetch(local(film),{headers})).status,403);const calls=movieCalls;assert.equal((await fetch(local(film),{headers:{...headers,Range:'bytes=0-127'}})).status,403);assert.equal(movieCalls,calls);
 }finally{server?.closeAllConnections();server?.close();supplier.closeAllConnections();supplier.close();fs.rmSync(dir,{recursive:true,force:true});}
});
