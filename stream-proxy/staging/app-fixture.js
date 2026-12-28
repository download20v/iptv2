// Only runs in the isolated /app-test page. Never forwards credentials or
// media requests to an external service. Stable demo URLs survive redeploys.
(function(){
 var lab=__LUMIA_LAB_DATA__,nativeFetch=window.fetch.bind(window),origin=location.origin;
 var demoUrl=origin+'/demo/lista.m3u';
 function denied(message){return Promise.resolve(new Response(JSON.stringify({error:message,message:message}),{status:403,headers:{'Content-Type':'application/json'}}));}
 window.fetch=function(input,options){var url;try{url=new URL(typeof input==='string'?input:input.url,location.href);}catch(e){return Promise.reject(e);}
  if(url.origin===origin)return nativeFetch(input,options);
  var route=null,body={};try{body=JSON.parse(options&&options.body||'{}');}catch(e){return denied('Solicitação de teste inválida.');}
  if(url.origin==='https://galaxstream-xc-proxy.onrender.com'){
   if(url.pathname==='/m3u'){if(body.url!==demoUrl)return denied('Use a lista demonstrativa: '+demoUrl);route='m3u';}
   if(url.pathname==='/xc'||url.pathname==='/xc/check'){if(body.server!==origin||body.user!=='demo'||body.pass!=='demo-lumia')return denied('Use a conta XC demonstrativa indicada abaixo.');route=url.pathname.slice(1);}
  }else if(url.origin==='https://becjnlcjrodcznucnaeg.supabase.co'){
   var p=url.pathname.replace('/functions/v1/galaxstream-api/','');
   if(['portal/revision','sync','portal/register','pairing/create'].includes(p)){route=p;body={mac_address:body.mac_address,device_key:body.device_key};}
  }
  if(route)return nativeFetch('/demo/api/'+route,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  return denied('Acesso externo indisponível em homologação.');
 };
 var originalRestore=restoreImportedLists;
 restoreImportedLists=async function(){
  await originalRestore();
  var old=appState.playlists.find(function(p){return p.id==='pl-lab-fixture';});
  var items=parseM3UText(lab.playlist);
  var safeList=function(p){return p&&p.items&&p.items.length&&p.items.every(function(i){return items.some(function(d){return d.name===i.name&&d.url===i.url;});});};
  appState.playlists=appState.playlists.filter(function(p){return p.id!=='pl-lab-fixture'&&safeList(p);});
  items.forEach(function(x){var prior=(old&&old.items||[]).find(function(v){return v.type===x.type&&v.name===x.name&&v.category===x.category;});if(prior)x.favorite=!!prior.favorite;});
  appState.playlists.push({id:'pl-lab-fixture',name:'Homologação — conteúdo sintético',type:'m3u',items:items,url:'',direct:false});
  if(!appState.playlists.some(function(p){return p.id===appState.activePlaylistId;}))appState.activePlaylistId='pl-lab-fixture';
  appState.licenseStatus='Ambiente de homologação';
  tvPrefs.sports=false;tvPrefs.homeHighlight='off';await persistImportedLists();
 };
 var originalRender=renderAddPlaylistScreen;
 renderAddPlaylistScreen=function(container){
  originalRender(container);
  var form=container.querySelector('form');if(!form)return;
  var hint=document.createElement('div');hint.className='rounded-xl border border-sky-300/30 bg-sky-950/50 px-3 py-3 text-sm text-white';
  var text=document.createElement('p');text.textContent='Homologação: use somente os dados de demonstração. Listas externas não são acessadas.';hint.appendChild(text);
  var button=document.createElement('button');button.type='button';button.className='tv-focusable mt-2 w-full rounded-xl border border-sky-300/50 px-3 py-2 font-bold';button.textContent='Preencher dados de demonstração';
  button.onclick=function(){document.getElementById('new-pl-name').value='Lista de teste';if(addPlaylistMode==='xc'){document.getElementById('new-xc-url').value=origin;document.getElementById('new-xc-user').value='demo';document.getElementById('new-xc-pass').value='demo-lumia';}else{document.getElementById('new-pl-url').value=demoUrl;}};
  hint.appendChild(button);form.prepend(hint);
  var link=container.querySelector('.pairing-link');if(link){link.textContent='Use o QR temporário abaixo para o pareamento de demonstração.';link.removeAttribute('href');link.removeAttribute('target');}
  var copy=container.querySelector('.pairing-copy');if(copy){var p=copy.querySelectorAll('p');if(p.length>2)p[p.length-1].textContent='Somente a lista de teste será vinculada. Nenhum dado de produção é utilizado.';}
 };
 document.addEventListener('click',function(event){var link=event.target.closest&&event.target.closest('a[href]');if(link&&new URL(link.href,location.href).origin!==origin){event.preventDefault();showToast('Link externo desativado em homologação.','info');}},true);
})();
