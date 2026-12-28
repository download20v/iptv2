// Run with: node stream-proxy/test/frontend-browser.cjs
// Requires Playwright, Chromium and synthetic media from staging/prepare.cjs.
// External HTTP(S) requests are blocked or mocked: never contact production.
const {chromium}=require('playwright');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),http=require('node:http');
const root=path.resolve(__dirname,'../..'),media=path.join(__dirname,'../staging/media/filme.mp4');
const html=fs.readFileSync(path.join(root,'index.html'));
const mp4=fs.readFileSync(media);
const server=http.createServer((req,res)=>{
 const pathname=new URL(req.url,'http://localhost').pathname;
 if(pathname==='/'){res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});return res.end(html);}
 if(pathname.startsWith('/fixture/')){const range=/^bytes=(\d+)-(\d*)$/.exec(req.headers.range||'');if(range){const a=Number(range[1]),b=range[2]?Math.min(Number(range[2]),mp4.length-1):mp4.length-1;res.writeHead(206,{'Content-Type':'video/mp4','Content-Range':'bytes '+a+'-'+b+'/'+mp4.length,'Content-Length':b-a+1,'Accept-Ranges':'bytes'});return res.end(mp4.subarray(a,b+1));}res.writeHead(200,{'Content-Type':'video/mp4','Content-Length':mp4.length,'Accept-Ranges':'bytes'});return res.end(mp4);}
 res.writeHead(200,{'Content-Type':'application/json'});res.end('[]');
});
(async()=>{let browser,context;let passed=0;
 try{
  await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+server.address().port;
  browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',headless:true,args:['--no-sandbox','--autoplay-policy=no-user-gesture-required']});
  context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
  await context.route('**/*',async route=>{const url=new URL(route.request().url());if(url.origin===origin)return route.continue();if(route.request().resourceType()==='fetch'||route.request().resourceType()==='xhr')return route.fulfill({status:200,contentType:'application/json',body:'{"success":true,"revision":0,"playlists":[]}'});return route.abort();});
  const page=await context.newPage();const fatal=[];page.on('pageerror',error=>fatal.push(error.message));
  await page.goto(origin);await page.waitForFunction(()=>typeof navigateTo==='function'&&document.getElementById('app-main').children.length>0);
  const result=await page.evaluate(async origin=>{
   const list='#EXTM3U\n'+[
     ['Estação Azul S02E10','SÉRIES','s2e10'],['Estação Azul S01E10','SÉRIES','s1e10'],['Estação Azul S01E02','SÉRIES','s1e02'],['Estação Azul S02E01','SÉRIES','s2e01'],
     ['Outra Série 1x2','SÉRIES','other'],['Especial','DIVERSOS','meta',' series-name="Rota Verde" season-number="3" episode-number="7"'],['Filme sintético','FILMES','movie']
   ].map(([name,group,url,meta])=>'#EXTINF:-1 group-title="'+group+'"'+(meta||'')+','+name+'\n'+origin+'/fixture/'+url+'.mp4').join('\n');
   const items=parseM3UText(list);const streamed=await parseM3UResponse(new Response(list));return {items,streamed:streamed.map(x=>x.type)};
  },origin);
  assert.deepEqual(result.items.map(i=>i.type),['series','series','series','series','series','series','filmes']);assert.deepEqual(result.streamed,result.items.map(i=>i.type));passed++;console.log('PASS metadata and streaming parser');
  await page.evaluate(items=>{appState.playlists=[{id:'fixture-local',name:'Homologação',type:'m3u',items,url:'',direct:false}];appState.activePlaylistId='fixture-local';navigateTo('catalog',{catalogType:'series'});},result.items);
  const names=await page.locator('.vod-poster-grid h3').allTextContents();assert.deepEqual(names.map(n=>n.trim()),['Estação Azul','Outra Série','Rota Verde']);passed++;console.log('PASS series card titles and deduplication');
  await page.evaluate(()=>selectVodTitle(0,'series'));
  const seasons=await page.locator('.vod-detail-panel button[aria-pressed]').allTextContents();assert.deepEqual(seasons,['Temporada 1','Temporada 2']);const episodes=await page.evaluate(()=>seriesEpisodes(selectedVodItem).map(x=>x.name));assert.deepEqual(episodes,['Estação Azul S01E02','Estação Azul S01E10','Estação Azul S02E01','Estação Azul S02E10']);passed++;console.log('PASS numeric season and episode order');
  await page.evaluate(()=>{selectedVodItem=null;renderVodGridScreen(document.getElementById('app-main'),'series');const utility=document.createElement('style');utility.textContent='.flex{display:flex}.h-full{height:100%}.w-full{width:100%}.w-52{width:13rem}.shrink-0{flex-shrink:0}.flex-1{flex:1 1 0%}.overflow-y-auto{overflow-y:auto}.overflow-hidden{overflow:hidden}.space-y-1\\.5>*+*{margin-top:.375rem}';document.head.appendChild(utility);});
  for(const size of [{width:320,height:568},{width:390,height:844},{width:430,height:932},{width:768,height:1024}]){
   await page.setViewportSize(size);const geometry=await page.evaluate(()=>{const r=s=>document.querySelector(s).getBoundingClientRect();return {direction:getComputedStyle(document.querySelector('.vod-layout')).flexDirection,rail:r('.vod-categories').height,content:r('.vod-content').height,railBottom:r('.vod-categories').bottom,contentTop:r('.vod-content').top,card:r('.vod-poster-grid button').width,viewport:innerWidth};});
   assert.equal(geometry.direction,'column');assert.ok(geometry.rail<=54&&geometry.content>180&&geometry.card>90&&geometry.contentTop>=geometry.railBottom-1,JSON.stringify(geometry));
  }
  await page.setViewportSize({width:390,height:844});passed++;console.log('PASS phone VOD rail and poster geometry after late utility styles');
  await page.evaluate(()=>{selectedVodItem=null;navigateTo('home');});assert.equal(await page.evaluate(()=>document.querySelector('#app-footer').style.display),'flex');await page.evaluate(()=>navigateTo('catalog',{catalogType:'filmes'}));assert.equal(await page.evaluate(()=>document.querySelector('#app-footer').style.display),'none');passed++;console.log('PASS footer visible on home only');
  await page.evaluate(async()=>{await persistImportedLists();openFullscreenPlayer(getActivePlaylist().items.filter(x=>x.type==='filmes'),0);});
  await page.waitForFunction(()=>document.querySelector('#tv-video-element').currentTime>0.75,{},{timeout:10000});
  // Seek, then trigger an ordinary pagehide via real browser reload. The
  // save interval has not elapsed, so lifecycle persistence must preserve it.
  await page.evaluate(()=>{const video=document.querySelector('#tv-video-element');video.currentTime=4;});
  await page.waitForFunction(()=>Math.abs(document.querySelector('#tv-video-element').currentTime-4)<1,{},{timeout:4000});
  await page.reload();await page.waitForFunction(()=>getActivePlaylist()?.id==='fixture-local');
  const saved=await page.evaluate(()=>historyEntry(getActivePlaylist().items.find(x=>x.type==='filmes')).position);
  assert.ok(saved>=3.5&&saved<8,'saved position '+saved);passed++;console.log('PASS pagehide persists position and IndexedDB restores list');
  await page.evaluate(()=>openFullscreenPlayer(getActivePlaylist().items.filter(x=>x.type==='filmes'),0));
  await page.waitForFunction(()=>document.querySelector('#tv-video-element').currentTime>=3.5,{},{timeout:10000});
  passed++;console.log('PASS resumed real video near saved position');
  await page.evaluate(()=>{closePlayer();navigateTo('catalog',{catalogType:'series'});});
  for(const size of [{width:320,height:568},{width:390,height:844},{width:768,height:1024},{width:1280,height:720},{width:1920,height:1080},{width:3840,height:2160}]){
   await page.setViewportSize(size);const check=await page.evaluate(()=>({viewport:innerWidth,scroll:document.documentElement.scrollWidth,footer:document.getElementById('app-footer').style.display}));
   assert.ok(check.scroll<=check.viewport+1,JSON.stringify(check));assert.equal(check.footer,'none');
  }
  passed++;console.log('PASS 6 viewport widths: no document horizontal overflow (offline CSS)');
  assert.deepEqual(fatal,[]);console.log('TOTAL '+passed+' passed, 0 page errors');
 }catch(e){console.error(e);process.exitCode=1;}finally{if(context)await context.close();if(browser)await browser.close();server.closeAllConnections();await new Promise(r=>server.close(r));}
})();
