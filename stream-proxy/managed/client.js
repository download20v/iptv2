(function(root){
'use strict';
const version='V43';
const themes={'Aurora':'serra.webp','Órbita':'orbita.webp','Natal Encantado':'wallpapers/natal-encantado.webp','Natal Dourado':'wallpapers/natal-dourado.webp','Réveillon da Cidade':'wallpapers/reveillon-cidade.webp','Réveillon Tropical':'wallpapers/reveillon-tropical.webp','Floresta Tropical':'wallpapers/floresta-tropical.webp','Lago Alpino':'wallpapers/lago-alpino.webp','Praia ao Pôr do Sol':'wallpapers/praia-por-do-sol.webp','Cachoeira':'wallpapers/cachoeira.webp','Deserto Rosado':'wallpapers/deserto-rosado.webp','Outono Dourado':'wallpapers/outono-dourado.webp','Inverno Nevado':'wallpapers/inverno-nevado.webp','Primavera Florida':'wallpapers/primavera-florida.webp','Galáxia':'wallpapers/galaxia.webp','Lua Cheia':'wallpapers/lua-cheia.webp','Aurora Boreal':'wallpapers/aurora-boreal.webp','Oceano Profundo':'wallpapers/oceano-profundo.webp','Cidade Noturna':'wallpapers/cidade-noturna.webp','Brasil Tropical':'wallpapers/brasil-tropical.webp','Tecnologia Neon':'wallpapers/tecnologia-neon.webp','Ouro & Luz':'wallpapers/ouro-luz.webp'};
const names=['Canais','Filmes','Séries','Listas','Ajustes','Avisos'],icons=['minimalista','cinema','neon','dourado','cristal','colorido','retro','impacto','futurista','natal','reveillon'];
const color=x=>typeof x==='string'&&/^#[0-9a-f]{6}$/i.test(x);
const asset=x=>typeof x==='string'&&/^\/api\/media\/[a-f0-9]{32}\.(png|jpg|webp|mp4|webm)$/.test(x)?x:'';
const choice=(v,values,fallback)=>values.includes(v)?v:fallback;
const id=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,100}$/.test(x);
function validate(publication,now=Date.now()){
 if(publication===null)return null;
 if(!publication||!id(publication.id)||!Number.isSafeInteger(publication.rev)||publication.rev<0||!Number.isSafeInteger(publication.syncAt)||publication.syncAt<0)throw Error('Publicação inválida');
 const c=publication.config,v=c&&c.visual,a=c&&c.advanced,l=c&&c.layout,p=a&&a.player;
 if(!v||!a||!l||!p||!Array.isArray(c.menu)||typeof c.name!=='string'||!color(c.accent)||!color(v.textColor)||!color(v.buttonColor)||!color(p.accent)||!c.menu.some(m=>m&&m.visible&&names.includes(m.target)))throw Error('Configuração inválida');
 const md=new Date(now-10800000).toISOString().slice(5,10);
 const season=(Array.isArray(a.seasons)?a.seasons:[]).find(s=>s&&s.enabled&&typeof s.start==='string'&&typeof s.end==='string'&&(s.start<=s.end?md>=s.start&&md<=s.end:md>=s.start||md<=s.end));
 const menu=c.menu.slice(0,6).filter(m=>m&&names.includes(m.target)&&typeof m.label==='string').map(m=>({...m,label:a.language!=='pt-BR'&&a.translations&&a.translations[a.language]&&a.translations[a.language][m.target]||m.label}));
 return {...c,menu,theme:season?season.theme:c.theme,visual:{...v,wallpaper:season?'':asset(v.wallpaper),icon:asset(v.icon),opening:asset(v.opening),iconTheme:season?season.icons:v.iconTheme}};
}
function pref(config,key,local){
 if(!config)return local;
 if(key==='homeHighlight')return choice(config.homeHighlight,['football','upcoming','channels','movies','series','off'],local);
 if(key==='language')return choice(config.advanced.language,['pt-BR','en','es'],local);
 if(key==='livePlayer')return choice(config.livePlayer,['auto','native','ffmpeg'],local);
 if(key==='vodPlayer')return choice(config.vodPlayer,['auto','native'],local);
 if(key==='liveBuffer')return choice(config.liveBuffer,['fast','stable','large'],local);
 if(key==='streamFormat')return choice(config.streamFormat,['auto','hls','ts'],local);
 if(['autoNext','resume'].includes(key)&&typeof config[key]==='boolean')return config[key];
 return local;
}
function create(hooks,opt={}){
 const fetcher=opt.fetcher||root.fetch.bind(root),storage=opt.storage||root.localStorage,now=opt.now||Date.now;
 let link=null,config=null,publication=null,receipt=null,entitlement=null,lastSuccess=0,busy=false,lock='',state='Consultando ADM…',timer=null,started=false,personal=[],announcements=null;
 const handled=new Set();
 try{const saved=JSON.parse(storage.getItem('lumia-management-link-v43')||'null');if(saved&&id(saved.id)&&/^[a-f0-9]{64}$/.test(saved.credential))link=saved;}catch(_){}
 async function request(route,body,token){
  const ac=new AbortController(),timeout=setTimeout(()=>ac.abort(),12000);
  try{const r=await fetcher(route,{method:body?'POST':'GET',headers:{...(body?{'Content-Type':'application/json'}:{}),...(token?{'X-Lumia-Token':token}:{})},...(body?{body:JSON.stringify(body)}:{}),cache:'no-store',credentials:'same-origin',redirect:'error',signal:ac.signal});
   const data=await r.json();if(!r.ok){const e=Error(data.error||data.message||'Conexão indisponível');e.status=r.status;throw e;}return data;
  }finally{clearTimeout(timeout);}
 }
 function status(message){state=message;hooks.status&&hooks.status(state);}
 async function setLock(next){if(next!==lock){lock=next;await hooks.lock(lock);}}
 async function poll(){
  if(busy)return false;busy=true;
  const requestLink=link;
  try{
   const data=requestLink?await request('/management/device',{kind:'poll',device:requestLink.id,version,viewport:hooks.viewport(),appliedPublication:receipt},requestLink.credential):await request('/management/publication');
   if(link!==requestLink)return false;
   const next=validate(data.publication,now());
   const nextReceipt=data.publication?{id:data.publication.id,rev:data.publication.rev,syncAt:data.publication.syncAt}:null;
   if(JSON.stringify(next)!==JSON.stringify(config)||JSON.stringify(nextReceipt)!==JSON.stringify(receipt)){
    await hooks.update(next);config=next;publication=data.publication;receipt=nextReceipt;
   }
   entitlement=requestLink?(data.entitlement||{status:'unverified',expires:null}):null;
   personal=requestLink&&Array.isArray(data.notifications)?data.notifications:[];
   const reason=data.blocked||entitlement&&entitlement.status==='blocked'?'Dispositivo bloqueado pelo administrador.':next&&next.maintenance?String(next.notice||'Aplicativo em manutenção.').slice(0,350):'';
   await setLock(reason);
   lastSuccess=now();status(requestLink?'Vinculado ao ADM'+(receipt?' · revisão '+receipt.rev:''):'Conectado ao ADM'+(receipt?' · revisão '+receipt.rev:' · aguardando publicação'));
   hooks.personal&&hooks.personal(personal,entitlement);
   for(const cmd of requestLink&&Array.isArray(data.commands)?data.commands:[]){
    if(!id(cmd.id)||!['stop','sync','refresh'].includes(cmd.action))continue;
    let ok=true;
    try{if(!handled.has(cmd.id)){if(cmd.action==='stop')await hooks.stop();else if(cmd.action==='sync'){if(lock||await hooks.sync()===false)throw Error('Sincronização indisponível');}else await hooks.update(config);handled.add(cmd.id);if(handled.size>100)handled.delete(handled.values().next().value);}}catch(_){ok=false;}
    await request('/management/device',{kind:'ack',device:requestLink.id,command:cmd.id,ok},requestLink.credential).catch(()=>{});
   }
   return !lock;
  }catch(e){
   status('ADM temporariamente indisponível · usando última configuração');
   if(requestLink&&e.status===401){personal=[];entitlement=null;hooks.personal&&hooks.personal([],null);await setLock('Vínculo revogado ou inválido.');}
   else if(requestLink&&(!lastSuccess||now()-lastSuccess>180000))await setLock('Não foi possível verificar o vínculo. Tente novamente.');
   return false;
  }finally{busy=false;}
 }
 async function pair(code){
  code=String(code||'').trim().toLowerCase();
  if(!/^[a-f0-9]{32}$/.test(code))throw Error('Informe o código de vínculo de 32 caracteres gerado no ADM.');
  if(busy)throw Error('Sincronização em andamento. Tente novamente.');
  const data=await request('/management/device',{kind:'pair',code});
  if(!id(data.id)||!/^[a-f0-9]{64}$/.test(data.credential||''))throw Error('Resposta de vínculo inválida');
  const next={id:data.id,credential:data.credential};storage.setItem('lumia-management-link-v43',JSON.stringify(next));link=next;lastSuccess=0;receipt=null;handled.clear();await poll();return true;
 }
 async function feed(){try{const data=await request('/management/announcements');if(data.version!==1||!Array.isArray(data.notifications))throw Error('Avisos inválidos');announcements=data;return data;}catch(_){return announcements;}}
 function start(){if(started)return;started=true;if(link)setLock('Verificando vínculo de gerenciamento…').then(poll).catch(()=>{});else poll();timer=setInterval(()=>{if(!root.document||!root.document.hidden)poll();},30000);if(root.document)root.document.addEventListener('visibilitychange',()=>{if(!root.document.hidden)poll();});}
 function dispose(){if(timer)clearInterval(timer);}
 return {start,dispose,poll,pair,feed,request,get linked(){return !!link;},get config(){return config;},get state(){return state;},get locked(){return !!lock;},get entitlement(){return entitlement;},get receipt(){return receipt;}};
}
let originalBrand=null,originalIcon=null,openingShown=false;
function style(c){
 const d=root.document;if(!d||!c)return;
 const body=d.body,v=c.visual,a=c.advanced,l=c.layout,p=a.player;
 const wallpaper=asset(v.wallpaper)||(Object.prototype.hasOwnProperty.call(themes,c.theme)?'/managed/assets/'+themes[c.theme]:'');
 const vars={'--managed-accent':c.accent,'--managed-text':v.textColor,'--managed-button':v.buttonColor,'--managed-player-accent':p.accent,'--managed-overlay':String(Math.max(.2,Math.min(1,Number(p.overlay)/100)))};
 Object.keys(vars).forEach(k=>body.style.setProperty(k,vars[k]));
 Object.assign(body.dataset,{managed:'true',managedWallpaper:String(!!wallpaper),managedFont:v.font,managedLabel:l.labelSize,managedKey:l.keySize,managedControl:p.controlSize,managedSize:l.cardSize,managedShape:l.cardShape,managedStyle:l.cardStyle});
 ['showTitle','showAudio','showSkip','showVideoOptions','showTimeline'].forEach(k=>body.dataset[k]=String(p[k]!==false));
 body.style.background=wallpaper?'linear-gradient(#050e2444,#050b2066),url("'+wallpaper+'") center/cover':c.theme==='Escuro'?'#090d19':body.style.background;
 d.title=String(c.name).slice(0,25);
 const brand=d.querySelector('.lumia-brand-word'),icon=d.querySelector('.lumia-brand-icon'),favicon=d.querySelector('link[rel="icon"]');
 if(brand){if(!originalBrand)originalBrand=brand.cloneNode(true);brand.textContent='';if(typeof c.logo==='string'&&/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(c.logo)&&c.logo.length<=48000){const img=d.createElement('img');img.src=c.logo;img.alt=c.name;img.style.cssText='max-width:9rem;max-height:3rem;object-fit:contain';brand.appendChild(img);}else if(c.name==='LumiaPlay'){Array.from(originalBrand.childNodes).forEach(n=>brand.appendChild(n.cloneNode(true)));}else brand.textContent=c.name;}
 if(favicon){if(!originalIcon)originalIcon=favicon.getAttribute('href');favicon.setAttribute('href',asset(v.icon)||originalIcon||'/app-icons/icon-32.png');}
 if(icon){icon.style.backgroundImage=asset(v.icon)?'url("'+asset(v.icon)+'")':'';icon.style.backgroundSize='contain';icon.style.backgroundRepeat='no-repeat';const p=icon.querySelector('path');if(p)p.style.opacity=v.icon?'0':'1';}
 const head=d.getElementById('app-header');let clock=d.getElementById('managed-clock');if(head&&c.clock&&!clock){clock=d.createElement('span');clock.id='managed-clock';head.lastElementChild.appendChild(clock);}if(clock){clock.hidden=!c.clock;clock.textContent=new Date().toLocaleTimeString(pref(c,'language','pt-BR'),{hour:'2-digit',minute:'2-digit'});}
}
function clearStyle(){
 const d=root.document;if(!d)return;const b=d.body;Object.keys(b.dataset).filter(k=>k.startsWith('managed')||['showTitle','showAudio','showSkip','showVideoOptions','showTimeline'].includes(k)).forEach(k=>delete b.dataset[k]);['--managed-accent','--managed-text','--managed-button','--managed-player-accent','--managed-overlay'].forEach(k=>b.style.removeProperty(k));const brand=d.querySelector('.lumia-brand-word');if(brand&&originalBrand){brand.textContent='';Array.from(originalBrand.childNodes).forEach(n=>brand.appendChild(n.cloneNode(true)));}const icon=d.querySelector('.lumia-brand-icon');if(icon){icon.style.backgroundImage='';const p=icon.querySelector('path');if(p)p.style.opacity='';}const favicon=d.querySelector('link[rel="icon"]');if(favicon&&originalIcon)favicon.setAttribute('href',originalIcon);const clock=d.getElementById('managed-clock');if(clock)clock.remove();d.title='LumiaPlay';
}
const originalMenu=new WeakMap();
function menu(c,container,navigate){
 if(!c)return;const grid=container.querySelector('.grid.grid-cols-2.sm\\:grid-cols-4');if(!grid)return;
 if(!originalMenu.has(grid))originalMenu.set(grid,Array.from(grid.children).map(e=>e.cloneNode(true)));
 const original=originalMenu.get(grid),visible=c.menu.filter(m=>m.visible),a=c.advanced;
 grid.textContent='';
 const cols=root.innerWidth<640?2:a.columns==='auto'?4:Number(a.columns)||4;grid.style.gridTemplateColumns='repeat('+Math.max(1,Math.min(visible.length,cols))+',minmax(0,1fr))';grid.style.gap=({compact:'.6rem',normal:'1rem',wide:'1.7rem'})[a.spacing]||'1rem';grid.parentElement.style.alignItems=({top:'flex-start',center:'center',bottom:'flex-end'})[a.position]||'center';
 visible.forEach((m,i)=>{const ti=names.indexOf(m.target),ii=names.indexOf(m.icon),b=original[ti<4?ti:0].cloneNode(true);b.removeAttribute('onclick');b.onclick=()=>navigate(m.target);b.removeAttribute('data-default-focus');if(!i)b.setAttribute('data-default-focus','true');const label=b.querySelector('span');label.textContent=String(m.label).slice(0,22);const glyph=b.querySelector('svg');if(glyph&&icons.includes(c.visual.iconTheme)&&ii>=0){const img=root.document.createElement('img');img.alt='';img.src='/managed/assets/icon-themes/'+c.visual.iconTheme+'/'+['canais','filmes','series','listas','ajustes','avisos'][ii]+'.svg';glyph.replaceWith(img);}else if(glyph&&ii>=0&&ii<4)glyph.replaceWith(original[ii].querySelector('svg').cloneNode(true));else if(glyph&&ii>=4){const span=root.document.createElement('span');span.textContent=ii===4?'⚙':'♧';span.className='text-5xl';glyph.replaceWith(span);}b.style.transform=m.scale==='small'?'scale(.88)':m.scale==='large'?'scale(1.06)':'';if(a.labelPlacement==='inside'){label.style.marginTop='-2rem';label.style.zIndex='1';}grid.appendChild(b);});
}
function opening(c){
 if(openingShown||!c||!asset(c.visual.opening)||c.maintenance)return;openingShown=true;
 const d=root.document,v=c.visual,overlay=d.createElement('div'),isVideo=v.openingKind==='video',media=d.createElement(isVideo?'video':'img');
 overlay.className='managed-opening';overlay.dataset.effect=choice(v.effect,['fade','zoom','slide','blur','rotate'],'none');media.src=asset(v.opening);if(isVideo){media.muted=true;media.playsInline=true;media.autoplay=true;}else media.alt='';overlay.appendChild(media);d.body.appendChild(overlay);
 function close(){overlay.remove();if(isVideo){media.pause();media.removeAttribute('src');media.load();}}
 media.addEventListener('error',close,{once:true});overlay.addEventListener('click',close,{once:true});setTimeout(close,Math.max(1,Math.min(15,Number(v.seconds)||3))*1000);
}
const api={create,validate,pref,style,clearStyle,menu,opening};
if(typeof module==='object'&&module.exports)module.exports=api;else root.LumiaManaged=api;
})(typeof globalThis==='object'?globalThis:window);
