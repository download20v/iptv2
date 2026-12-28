// Dedicated public laboratory. The actual proxy handler is reused for the
// synthetic fixture only. No arbitrary-provider import, cloud or XC route is
// exposed; the production server and database are never contacted.
const http=require('node:http'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),crypto=require('node:crypto');
const root=path.join(__dirname,'..'),dir=path.join(__dirname,'media');
const {createDemoApi}=require('./demo-api.cjs');
const report=JSON.parse(fs.readFileSync(path.join(dir,'report.json'),'utf8'));
const started=Date.now(),cpuStart=process.cpuUsage();let requests=0,proxyRequests=0;
const fixture=http.createServer((req,res)=>{
 const rel=new URL(req.url,'http://localhost').pathname.slice(1);const source=/^episodio-[1-6]\.mp4$/.test(rel)?'filme.mp4':rel;
 if(!/^(?:filme\.mp4|episodio-[1-6]\.mp4|canal\d*\.ts|canal\.m3u8)$/.test(rel)){res.writeHead(404);return res.end();}
 const file=path.join(dir,source);if(!fs.existsSync(file)){res.writeHead(404);return res.end();}
 const length=fs.statSync(file).size,type=rel.endsWith('.ts')?'video/mp2t':rel.endsWith('.m3u8')?'application/vnd.apple.mpegurl':'video/mp4';
 const common={'Content-Type':type,'Accept-Ranges':'bytes'};
 const match=/^bytes=(\d+)-(\d*)$/.exec(req.headers.range||'');
 if(match){const start=Number(match[1]),end=match[2]?Math.min(Number(match[2]),length-1):length-1;
  if(start>=length||start>end){res.writeHead(416,{'Content-Range':'bytes */'+length});return res.end();}
  res.writeHead(206,{...common,'Content-Length':end-start+1,'Content-Range':'bytes '+start+'-'+end+'/'+length});return fs.createReadStream(file,{start,end}).pipe(res);
 }
 res.writeHead(200,{...common,'Content-Length':length});fs.createReadStream(file).pipe(res);
});
const allowedAssets=new Set(['/vendor/hls-1.7.4.js','/vendor/mpegts-1.7.3.js','/vendor/dash-4.7.4.js']);
function json(res,status,obj){res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(obj));}
function loadProxy(fixtureOrigin,externalOrigin){
 let proxyHandler;
 const env={...process.env,LUMIAPLAY_STAGING:'1',LUMIAPLAY_PLAYER_ORIGIN:externalOrigin,LUMIAPLAY_PROXY_ORIGIN:externalOrigin};
 const context={Buffer,URL,URLSearchParams,TextDecoder,AbortController,AbortSignal,console,process:{env},__dirname:root,setInterval,clearInterval,setTimeout,clearTimeout,
  fixtureTarget(raw){const u=new URL(raw);if(u.origin!==fixtureOrigin||!/^\/(?:filme\.mp4|episodio-[1-6]\.mp4|canal\d*\.ts|canal\.m3u8)$/.test(u.pathname)||u.search||u.username||u.password)throw Error('Destino não permitido');return {u,ip:{address:'127.0.0.1',family:4}};},
  require(name){if(name==='ipaddr.js')return {process(){throw Error('Fixture-only target validation');}};if(name==='http')return {...http,createServer(handler){proxyHandler=handler;return {listen(){}};}};
   return require(require.resolve(name,{paths:[root]}));}};
 const code=fs.readFileSync(path.join(root,'server.cjs'),'utf8').replace('http.createServer(async(req,res)=>','target=fixtureTarget;globalThis.lab={sessions,link};http.createServer(async(req,res)=>');
 vm.runInNewContext(code,context,{filename:path.join(root,'server.cjs')});
 if(!proxyHandler||!context.lab)throw Error('Unable to initialize test proxy');
 const session={id:crypto.randomBytes(24).toString('hex'),links:new Map(),exp:Date.now()+12*3600000,active:0};
 context.lab.sessions.set(session.id,session);
 const links={mp4:context.lab.link(session,fixtureOrigin+'/filme.mp4'),hls:context.lab.link(session,fixtureOrigin+'/canal.m3u8'),ts:context.lab.link(session,fixtureOrigin+'/canal.ts'),episodes:Array.from({length:6},(_,i)=>context.lab.link(session,fixtureOrigin+'/episodio-'+(i+1)+'.mp4'))};
 return {handler:proxyHandler,session,links};
}
fixture.listen(0,'127.0.0.1',()=>{
 const local='http://127.0.0.1:'+fixture.address().port;
 const external=process.env.RENDER_EXTERNAL_URL||process.env.LUMIAPLAY_LAB_ORIGIN||'http://localhost:10000';
 const {handler,session,links}=loadProxy(local,external);
 const demo=createDemoApi(external);
 const mediaPaths={'filme.mp4':links.mp4,'canal.m3u8':links.hls,'canal.ts':links.ts,...Object.fromEntries(links.episodes.map((link,i)=>['episodio-'+(i+1)+'.mp4',link]))};
 const site=http.createServer(async(req,res)=>{
  requests++;let pathname=new URL(req.url,'http://localhost').pathname.replace(/\/+$/,'')||'/';
  if(pathname==='/index.html'||pathname==='/home')pathname='/';
  if(pathname==='/app-test/index.html'||pathname==='/app')pathname='/app-test';
  if(pathname.startsWith('/demo/api/')){
   if(req.method!=='POST')return json(res,405,{error:'Método inválido'});
   if(req.headers.origin!==external||!/^application\/json(?:;|$)/i.test(req.headers['content-type']||''))return json(res,403,{error:'Origem inválida'});
   try{let size=0,parts=[];for await(const part of req){size+=part.length;if(size>8192)return json(res,413,{error:'Solicitação grande demais'});parts.push(part);}
    const result=demo.handle(pathname.slice('/demo/api/'.length),JSON.parse(Buffer.concat(parts).toString('utf8')));return json(res,result.status,result.body);
   }catch(_){return json(res,400,{error:'Solicitação inválida'});}
  }
  if(req.method!=='GET'&&req.method!=='HEAD')return json(res,405,{error:'Método indisponível no laboratório'});
  if(pathname==='/health')return json(res,200,{ok:true,environment:'staging',isolated:true,tests:report.passed,commit:process.env.RENDER_GIT_COMMIT||null});
  if(pathname==='/report'){const usage=process.memoryUsage(),cpu=process.cpuUsage(cpuStart),elapsed=Math.max(1,Date.now()-started);return json(res,200,{...report,requests,proxyRequests,uptimeSeconds:Math.floor(elapsed/1000),rssMiB:Math.round(usage.rss/1048576*10)/10,heapMiB:Math.round(usage.heapUsed/1048576*10)/10,averageProcessCpuPercent:Math.round((cpu.user+cpu.system)/elapsed*10)/100,environment:'staging'});}
  if(pathname==='/demo/lista.m3u'){res.writeHead(200,{'Content-Type':'application/vnd.apple.mpegurl; charset=utf-8','Cache-Control':'no-store'});return res.end(demo.catalog);}
  if(pathname==='/demo/mobile-preview'){res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','Content-Security-Policy':"default-src 'self'; style-src 'unsafe-inline'; frame-src 'self'"});return res.end('<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>LumiaPlay — Prévia móvel</title><style>body{margin:0;background:#080b18;display:flex;justify-content:center;align-items:flex-start;min-height:100vh}iframe{width:390px;height:740px;max-width:100%;border:0;display:block}</style><iframe title="LumiaPlay em formato móvel" src="/app-test"></iframe></html>');}
  if(pathname==='/demo/parear'){res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','Referrer-Policy':'no-referrer','Content-Security-Policy':"default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; form-action 'none'"});return res.end(fs.readFileSync(path.join(__dirname,'pair.html')));}
  if(pathname.startsWith('/demo/media/')){const link=Object.hasOwn(mediaPaths,pathname.slice('/demo/media/'.length))&&mediaPaths[pathname.slice('/demo/media/'.length)];if(!link)return json(res,404,{error:'Mídia de teste inexistente'});req.url=link;session.exp=Date.now()+12*3600000;proxyRequests++;return handler(req,res);}
  if(pathname==='/poster.jpg'){res.writeHead(200,{'Content-Type':'image/jpeg','Cache-Control':'public, max-age=86400'});return fs.createReadStream(path.join(dir,'poster.jpg')).pipe(res);}
  if(pathname==='/notifications.json')return json(res,200,[]);
  if(pathname==='/app-test'){
   const data={origin:external,playlist:demo.catalog};
   const script=fs.readFileSync(path.join(__dirname,'app-fixture.js'),'utf8').replace('__LUMIA_LAB_DATA__',JSON.stringify(data).replace(/</g,'\\u003c'));
   let html=fs.readFileSync(path.resolve(root,'../index.html'),'utf8')
    .replace('<title>LumiaPlay</title>','<title>LumiaPlay — Aplicativo de homologação</title>')
    .replace(/https:\/\/galaxstream-xc-proxy\.onrender\.com\/vendor\//g,'/vendor/')
    .replace(/https:\/\/lumiaplay-portal\.onrender\.com\//g,external+'/app-test')
    .replace('</body>','<script>'+script+'</script></body>');
   res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','Content-Security-Policy':"default-src 'self'; script-src 'self' 'unsafe-inline' 'unsafe-eval' https://cdn.tailwindcss.com https://cdn.jsdelivr.net https://cdnjs.cloudflare.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:; img-src 'self' data: https://placehold.co; connect-src 'self'; media-src 'self' blob:; worker-src 'self' blob:; frame-src 'none'; form-action 'none'; base-uri 'none'"});
   return res.end(html);
  }
  if(pathname==='/'){res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'});return res.end(fs.readFileSync(path.join(__dirname,'index.html'),'utf8').replaceAll('__REPORT_PASSED__',String(report.passed)).replaceAll('__MP4__',links.mp4).replaceAll('__HLS__',links.hls).replaceAll('__TS__',links.ts));}
  if(allowedAssets.has(pathname)||(pathname.startsWith('/stream/'+session.id+'/')&&session.links.has(pathname.split('/').pop()))){session.exp=Date.now()+12*3600000;proxyRequests++;return handler(req,res);}
  // A browser navigating to an old, mistyped or expired link should see
  // the lab, not a raw JSON response. API/asset requests still get a 404.
  if(req.headers['sec-fetch-dest']==='document'||String(req.headers.accept||'').includes('text/html')){
   res.writeHead(302,{'Location':'/','Cache-Control':'no-store'});return res.end();
  }
  return json(res,404,{error:'Somente o conteúdo sintético autorizado está disponível'});
 });
 // Keep the fixed fixture session valid across inactivity without making an
 // external request or keeping a free Render instance awake.
 setInterval(()=>{session.exp=Date.now()+12*3600000;},3600000).unref();
 site.listen(Number(process.env.PORT)||10000,'0.0.0.0',()=>console.log('LumiaPlay staging laboratory ready; tests:',report.passed));
 process.once('SIGTERM',()=>{site.close(()=>fixture.close(()=>process.exit(0)));setTimeout(()=>process.exit(0),5000).unref();});
});
