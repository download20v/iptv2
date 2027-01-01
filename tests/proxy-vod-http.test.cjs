// Local HTTP integration of the exact candidate proxy, replacing ONLY the
// upstream network transport and listener in the test copy. Never reaches a real provider.
const {test}=require('node:test'),assert=require('node:assert/strict'),http=require('node:http'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),{spawnSync}=require('node:child_process'),Module=require('node:module');
const origin='https://lumiaplay-v40-homologacao.onrender.com',provider='https://fixture.example';
const listen=s=>new Promise(resolve=>s.listen(0,'127.0.0.1',()=>resolve(s.address().port)));
test('HTTP XC catalog, seasons, MP4 Range, HLS and MPEG-TS live channels, supplier denial',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'lumia-vod-')),file=path.join(dir,'clip.mp4');
 const gen=spawnSync('ffmpeg',['-loglevel','error','-f','lavfi','-i','color=c=blue:s=320x180:r=24','-f','lavfi','-i','anullsrc=r=48000:cl=stereo','-t','2','-c:v','libx264','-pix_fmt','yuv420p','-c:a','aac','-movflags','+faststart',file]);assert.equal(gen.status,0,String(gen.stderr));
 const bytes=fs.readFileSync(file);let deny=false,originalMovies=false,explicitSources=false,denyCatalog=false;const actions=[],mediaRequests=[],catalogOutputs=[];
 const mkvFile=path.join(dir,'clip.mkv');const mkvGen=spawnSync('ffmpeg',['-loglevel','error','-i',file,'-c','copy',mkvFile]);assert.equal(mkvGen.status,0,String(mkvGen.stderr));const mkv=fs.readFileSync(mkvFile);
 const tsFile=path.join(dir,'clip.ts');const tsGen=spawnSync('ffmpeg',['-loglevel','error','-f','lavfi','-i','color=c=blue:s=320x180:r=24','-t','2','-c:v','libx264','-pix_fmt','yuv420p','-f','mpegts',tsFile]);assert.equal(tsGen.status,0);const ts=fs.readFileSync(tsFile);

 const supplier=http.createServer((req,res)=>{
   const u=new URL(req.url,provider);
   if(!['/catalog.m3u','/get.php','/player_api.php'].includes(u.pathname)&&req.headers.accept!=='*/*'){
     return res.writeHead(404).end('Fixture requires an explicit media Accept header');
   }
   if(u.pathname==='/catalog.m3u')return res.writeHead(200,{'content-type':'text/plain'}).end('#EXTM3U\n#EXTINF:-1,Canal HLS\n'+provider+'/live.m3u8\n#EXTINF:-1,Canal TS\n'+provider+'/clip.ts');
   if(u.pathname==='/live.m3u8')return res.writeHead(200,{'content-type':'application/vnd.apple.mpegurl'}).end('#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:2\n#EXTINF:2,\nclip.ts\n#EXT-X-ENDLIST');
   if(u.pathname==='/clip.ts')return res.writeHead(200,{'content-type':'video/mp2t','content-length':ts.length}).end(ts);
   if(u.pathname==='/get.php'){
    catalogOutputs.push(u.searchParams.get('output'));
    if(denyCatalog)return res.writeHead(403).end('Access denied');
    if(originalMovies)return res.writeHead(200,{'content-type':'text/plain'}).end('#EXTM3U\n#EXTINF:-1 group-title="FILMES",Filme demo\n'+provider+'/media/original.mp4?ticket=fixture\n#EXTINF:-1 group-title="CANAIS",Canal demo\n'+provider+'/live/fixture/fixture/1.ts\n#EXTINF:-1 group-title="SÉRIES",Série demo S01E01\n'+provider+'/series/fixture/fixture/11.mp4');
    return res.writeHead(200,{'content-type':'text/plain'}).end('#EXTM3U\n#EXT-X-VERSION:3\n#EXTINF:3,\nseg.ts');
   }
   if(u.pathname==='/player_api.php'){
     const action=u.searchParams.get('action');actions.push(action);let data;
     if(!action)data={user_info:{auth:1,status:'Active'}};
     else if(action.endsWith('_categories'))data=[{category_id:1,category_name:action.includes('series')?'SÉRIES':action.includes('vod')?'FILMES':'CANAIS'}];
     else if(action==='get_live_streams')data=[{stream_id:1,name:'Canal demo',category_id:1}];
     else if(action==='get_vod_streams')data=[{stream_id:2,name:'Filme demo',category_id:1,container_extension:'mp4',...(explicitSources?{direct_source:provider+'/media/api-film.mp4?ticket=fixture'}:{})},{stream_id:4,name:'Filme MKV demo',category_id:1,container_extension:'mkv'}];
     else if(action==='get_series')data=[{series_id:3,name:'Série demo',category_id:1}];
     else if(action==='get_series_info'){
       if(deny)return res.writeHead(403,{'content-type':'text/plain'}).end('Access denied');
       data={episodes:{'2':{'1':{id:21,episode_num:1,container_extension:'mp4',...(explicitSources?{direct_source:provider+'/media/api-episode.mp4?ticket=fixture'}:{})},'2':{id:22,episode_num:2,container_extension:'mp4'}},'1':[{id:11,episode_num:1,container_extension:'mp4'}]}};
     } else data=[];
     return res.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify(data));
   }
   if(u.pathname.startsWith('/movie/')||u.pathname.startsWith('/series/')||u.pathname.startsWith('/media/')){
     mediaRequests.push(u.pathname+u.search);
     if(deny)return res.writeHead(403,{'content-type':'text/plain'}).end('Access denied');
     if(u.pathname.endsWith('/4.mkv'))return res.writeHead(200,{'content-type':'video/x-matroska','content-length':mkv.length}).end(mkv);
     const range=/^bytes=(\d+)-(\d*)$/.exec(req.headers.range||'');
     const start=range?Number(range[1]):0,end=range&&range[2]?Math.min(Number(range[2]),bytes.length-1):bytes.length-1;
     const headers={'content-type':'video/mp4','content-length':end-start+1,'accept-ranges':'bytes'};
     if(range)headers['content-range']='bytes '+start+'-'+end+'/'+bytes.length;
     return res.writeHead(range?206:200,headers).end(bytes.subarray(start,end+1));
   }
   res.writeHead(404).end();
 });
 const port=await listen(supplier),srcFile=path.resolve(__dirname,'../stream-proxy/server.cjs'),source=fs.readFileSync(srcFile,'utf8');
 const original="async function follow(raw,range,signal,accept,timeoutMs=20000){";
 assert(source.includes(original));assert(source.includes('.listen(process.env.PORT||10000);'));
 const injected=source.replace("const {resolveXcCode,XcCodeError}=require('./xc-code.cjs');", "const {resolveXcCode:checkCode,XcCodeError}=require('./xc-code.cjs'); const resolveXcCode=b=>checkCode(b,async (url,opt)=>JSON.parse(opt.body).code==='012345'?Response.json({ok:true,server:'https://fixture.example'}):new Response(null,{status:403}));").replace("const staging=require('./staging.cjs').createStaging({origin});","const staging=async()=>false;").replace(original,`async function follow(raw,range,signal,accept,timeoutMs=20000){
 const u=new URL(raw);if(u.origin!==${JSON.stringify(provider)})throw Error('Test fixture target not allowed');
 return new Promise((resolve,reject)=>{const req=http.get({hostname:'127.0.0.1',port:${port},path:u.pathname+u.search,signal,headers:{...(range?{Range:range}:{}),...(accept?{Accept:accept}:{})}},res=>resolve({req,res,u}));req.on('error',reject);});
 } async function originalFollow(raw,range,signal,accept,timeoutMs=20000){`).replace('http.createServer(async(req,res)=>','module.exports=http.createServer(async(req,res)=>').replace('.listen(process.env.PORT||10000);','.listen(0,"127.0.0.1");');
 const mod=new Module(srcFile,module);mod.filename=srcFile;mod.paths=Module._nodeModulePaths(path.dirname(srcFile));let server;
 try{
   mod._compile(injected,srcFile);server=mod.exports;if(!server.listening)await new Promise(r=>server.once('listening',r));
   const base='http://127.0.0.1:'+server.address().port,headers={origin,'content-type':'application/json'};
   const alvesJs=await fetch(base+'/alves-vod/videojs-8.24.2.min.js');assert.equal(alvesJs.status,200);assert.match(alvesJs.headers.get('content-type'),/javascript/);assert.match(await alvesJs.text(),/Video\.js 8\.24\.2/);const alvesCss=await fetch(base+'/alves-vod/videojs-8.24.2.min.css');assert.equal(alvesCss.status,200);assert.match(alvesCss.headers.get('content-type'),/text\/css/);assert.match(await alvesCss.text(),/\.video-js/);assert.equal((await fetch(base+'/alves-vod/not-allowed')).status,404);
   const unsafe=await fetch(base+'/xc',{method:'POST',headers,body:JSON.stringify({server:provider,user:'fixture',pass:'fixture'})});assert.equal(unsafe.status,400);assert.equal(actions.length,0);
   const blockedCode=await fetch(base+'/xc/check',{method:'POST',headers,body:JSON.stringify({code:'999999',user:'fixture',pass:'fixture'})});assert.equal(blockedCode.status,403);assert.equal(actions.length,0);
   const verified=await fetch(base+'/xc/check',{method:'POST',headers,body:JSON.stringify({code:'012345',user:'fixture',pass:'fixture'})});assert.equal(verified.status,200);assert((await verified.json()).authorized);
   const cat=await fetch(base+'/xc',{method:'POST',headers,body:JSON.stringify({code:'012345',user:'fixture',pass:'fixture'})});assert.equal(cat.status,200);
   const playlist=(await cat.json()).playlist.split('\n');const film=playlist.find(l=>l.includes('kind=filmes')),series=playlist.find(l=>l.includes('catalog=1'));
   assert(film&&series);const local=u=>{const x=new URL(u);return base+x.pathname+x.search;};
   // Same-origin GET in Chrome/TV may omit Origin (and old TVs omit Fetch Metadata).
   const list=await fetch(local(series));assert.equal(list.status,200);
   const sameOriginHeaders={'sec-fetch-site':'same-origin',referer:origin+'/'};
   assert.equal((await fetch(local(series),{headers:sameOriginHeaders})).status,200);
   for(const headers of [{origin:'https://foreign.example'},{'sec-fetch-site':'cross-site'},{referer:'https://foreign.example/'},{origin:'null'}]){
     const rejected=await fetch(local(series),{headers});assert.equal(rejected.status,403);assert.equal((await rejected.json()).code,'INVALID_ORIGIN');
   }
   // Do not relax the strict Origin rule for credential-bearing catalog POST.
   assert.equal((await fetch(base+'/xc',{method:'POST',headers:{'content-type':'application/json'},body:'{}'})).status,403);const episodes=(await list.json()).playlist;assert.match(episodes,/S02E01/);assert.match(episodes,/S02E02/);assert.match(episodes,/S01E01/);assert.equal(episodes.split('\n').filter(l=>l.startsWith('https:')).length,3);
   for(const link of [film,episodes.split('\n').find(l=>l.startsWith('https:'))]){
     const range=await fetch(local(link),{headers:{...headers,Range:'bytes=0-127'}});assert.equal(range.status,206);assert.equal(range.headers.get('content-range'),'bytes 0-127/'+bytes.length);assert.deepEqual(Buffer.from(await range.arrayBuffer()),bytes.subarray(0,128));
     const full=await fetch(local(link),{headers});assert.equal(full.status,200);const content=Buffer.from(await full.arrayBuffer());assert.deepEqual(content,bytes);
     const probe=spawnSync('ffprobe',['-v','error','-show_entries','stream=codec_name,width,height','-of','json','-i','pipe:0'],{input:content});assert.equal(probe.status,0);assert.equal(JSON.parse(probe.stdout).streams[0].codec_name,'h264');
   }
   const mkvMovie=playlist.find(l=>l.includes('format=mkv')&&l.includes('kind=filmes'));assert(mkvMovie);
   const converted=await fetch(local(mkvMovie)+'&movieCompat=1',{headers:{...headers,Range:'bytes=0-'}});
   assert.equal(converted.status,200);assert.equal(converted.headers.get('content-type'),'video/mp4');assert.equal(converted.headers.get('accept-ranges'),'none');
   const remuxed=Buffer.from(await converted.arrayBuffer());assert(remuxed.length>0);
   const checked=spawnSync('ffprobe',['-v','error','-show_entries','stream=codec_name','-of','json','-i','pipe:0'],{input:remuxed});assert.equal(checked.status,0,String(checked.stderr));assert.deepEqual(JSON.parse(checked.stdout).streams.map(x=>x.codec_name),['h264','aac']);
   assert.equal((await fetch(local(episodes.split('\n').find(l=>l.startsWith('https:')))+'&movieCompat=1',{headers})).status,400);
   assert.equal((await fetch(local(mkvMovie)+'&movieCompat=1',{headers:{...headers,Range:'bytes=10-'}})).status,416);
   const channelList=await fetch(base+'/m3u',{method:'POST',headers,body:JSON.stringify({url:provider+'/catalog.m3u'})});assert.equal(channelList.status,200);
   const urls=(await channelList.json()).playlist.split('\n').filter(l=>l.startsWith('https:'));assert.equal(urls.length,2);
   const hls=await fetch(local(urls[0]),{headers});assert.equal(hls.status,200);const manifest=await hls.text();assert.match(manifest,/#EXTM3U/);const segment=manifest.split('\n').find(l=>l.startsWith('/stream/'));assert(segment);
   const seg=await fetch(base+segment,{headers});assert.equal(seg.status,200);assert.deepEqual(Buffer.from(await seg.arrayBuffer()),ts);
   const channel=await fetch(local(urls[1]),{headers});assert.equal(channel.status,200);assert.deepEqual(Buffer.from(await channel.arrayBuffer()),ts);
   const tsProbe=spawnSync('ffprobe',['-v','error','-show_entries','stream=codec_name','-of','json','pipe:0'],{input:ts});assert.equal(tsProbe.status,0);assert.equal(JSON.parse(tsProbe.stdout).streams[0].codec_name,'h264');
   const lost=local(series).replace(/\/series\/[a-f0-9]{48}\//,'/series/'+'f'.repeat(48)+'/');assert.equal((await fetch(lost,{headers})).status,410);
   // Targeted recovery must query only the selected authenticated catalogue.
   actions.length=0;
   const seriesRenew=await fetch(base+'/vod/renew',{method:'POST',headers,body:JSON.stringify({url:provider+'/get.php?username=fixture&password=fixture',scope:'series'})});
   assert.equal(seriesRenew.status,200);const seriesRenewed=(await seriesRenew.json()).playlist;
   assert.match(seriesRenewed,/catalog=1/);assert(!seriesRenewed.includes('kind=filmes'));
   assert.deepEqual(actions,[null,'get_series_categories','get_series']);
   actions.length=0;
   const movieRenew=await fetch(base+'/vod/renew',{method:'POST',headers,body:JSON.stringify({code:'012345',user:'fixture',pass:'fixture',scope:'movie'})});
   assert.equal(movieRenew.status,200);const movieRenewed=(await movieRenew.json()).playlist;
   assert.match(movieRenewed,/kind=filmes/);assert(!movieRenewed.includes('catalog=1'));
   assert.deepEqual(actions,[null,'get_vod_categories','get_vod_streams']);
   // A valid provider playlist takes precedence over invented XC media paths.
   originalMovies=true;actions.length=0;
   const originals=await fetch(base+'/vod/renew',{method:'POST',headers,body:JSON.stringify({url:provider+'/get.php?username=fixture&password=fixture&output=mpegts',scope:'movie'})});
   assert.equal(originals.status,200);const exact=(await originals.json()).playlist;assert.match(exact,/kind=filmes/);assert(!exact.includes('kind=series'));assert(!exact.includes('Canal demo'));assert.deepEqual(actions,[null]);assert.equal(catalogOutputs.at(-1),'mpegts');
   const exactUrl=exact.split('\n').find(l=>l.startsWith('https:'));const exactResponse=await fetch(local(exactUrl),{headers:{...headers,Range:'bytes=0-127'}});assert.equal(exactResponse.status,206);assert.deepEqual(Buffer.from(await exactResponse.arrayBuffer()),bytes.subarray(0,128));assert.equal(mediaRequests.at(-1),'/media/original.mp4?ticket=fixture');
   originalMovies=false;explicitSources=true;
   const apiMovie=await fetch(base+'/vod/renew',{method:'POST',headers,body:JSON.stringify({code:'012345',user:'fixture',pass:'fixture',scope:'movie'})});assert.equal(apiMovie.status,200);const apiFilm=(await apiMovie.json()).playlist.split('\n').find(l=>l.startsWith('https:'));const apiPlayback=await fetch(local(apiFilm),{headers});assert.equal(apiPlayback.status,200);await apiPlayback.arrayBuffer();assert.equal(mediaRequests.at(-1),'/media/api-film.mp4?ticket=fixture');
   const apiEpisodes=await fetch(local(series));assert.equal(apiEpisodes.status,200);const apiEpisodeLines=(await apiEpisodes.json()).playlist.split('\n');const apiEpisodeIndex=apiEpisodeLines.findIndex(l=>l.includes('S02E01'));const apiEp=apiEpisodeLines[apiEpisodeIndex+1];assert.match(apiEp,/kind=series/);const apiEpPlayback=await fetch(local(apiEp),{headers});assert.equal(apiEpPlayback.status,200);await apiEpPlayback.arrayBuffer();assert.equal(mediaRequests.at(-1),'/media/api-episode.mp4?ticket=fixture');
   // Denial is final for both the preferred catalog and media; no URL variants.
   denyCatalog=true;actions.length=0;
   const deniedRenew=await fetch(base+'/vod/renew',{method:'POST',headers,body:JSON.stringify({code:'012345',user:'fixture',pass:'fixture',scope:'movie'})});assert.equal(deniedRenew.status,403);assert.deepEqual(actions,[null]);denyCatalog=false;
   deny=true;const previous=mediaRequests.length;const deniedDirect=await fetch(local(apiEp),{headers});assert.equal(deniedDirect.status,403);assert.equal(mediaRequests.length,previous+1);deny=false;explicitSources=false;
   assert.equal((await fetch(base+'/vod/renew',{method:'POST',headers:{'content-type':'application/json'},body:'{}'})).status,403);
   const diagnostic=local(film).replace('/stream/','/stream-status/').split('?')[0];
   const info=await fetch(diagnostic);assert.equal(info.status,200);assert.equal((await info.json()).media.format,'mp4');
   for(const headers of [{origin:'https://foreign.example'},{'sec-fetch-site':'cross-site'}])assert.equal((await fetch(diagnostic,{headers})).status,403);
   deny=true;
   const blocked=await fetch(local(series));assert.equal(blocked.status,403);assert.equal((await blocked.json()).error,'Fornecedor retornou HTTP 403');
   assert.equal((await fetch(local(film),{headers})).status,403);
   assert.equal((await fetch(local(mkvMovie)+'&movieCompat=1',{headers})).status,403);
   const deniedInfo=await fetch(diagnostic);assert.equal(deniedInfo.status,200);assert.equal((await deniedInfo.json()).failure.status,403);
 }finally{server?.closeAllConnections();server?.close();supplier.closeAllConnections();supplier.close();fs.rmSync(dir,{recursive:true,force:true});}
});
