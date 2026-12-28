// Executed only on the staging /app-test route, after the original app script.
// Do not forward production API requests or import external provider content.
(function(){
 var lab=__LUMIA_LAB_DATA__,nativeFetch=window.fetch.bind(window),origin=location.origin;
 window.fetch=function(input,options){var url;try{url=new URL(typeof input==='string'?input:input.url,location.href);}catch(e){return Promise.reject(e);}
  if(url.origin===origin)return nativeFetch(input,options);
  if(/\/portal\/revision$/.test(url.pathname))return Promise.resolve(new Response(JSON.stringify({success:true,revision:0}),{headers:{'Content-Type':'application/json'}}));
  if(/\/sync$/.test(url.pathname))return Promise.resolve(new Response(JSON.stringify({success:true,revision:0,playlists:[]}),{headers:{'Content-Type':'application/json'}}));
  if(/\/portal\/register$/.test(url.pathname))return Promise.resolve(new Response('{"success":true}',{headers:{'Content-Type':'application/json'}}));
  return Promise.resolve(new Response('{"error":"Acesso externo indisponível em homologação"}',{status:403,headers:{'Content-Type':'application/json'}}));
 };
 var originalRestore=restoreImportedLists;
 restoreImportedLists=async function(){
  await originalRestore();
  var old=(appState.playlists.find(function(p){return p.id==='pl-lab-fixture';})||{}).items||[];
  var input=[['Estação Azul S02E10','SÉRIES',lab.links.episodes[0]],['Estação Azul S01E10','SÉRIES',lab.links.episodes[1]],['Estação Azul S01E02','SÉRIES',lab.links.episodes[2]],['Estação Azul S02E01','SÉRIES',lab.links.episodes[3]],['Rota Verde 1x2','SÉRIES',lab.links.episodes[4]],['Rota Verde 1x1','SÉRIES',lab.links.episodes[5]],['Filme de demonstração','FILMES',lab.links.mp4],['Canal de demonstração','CANAIS',lab.links.hls]];
  var list='#EXTM3U\n'+input.map(function(item,i){return '#EXTINF:-1 group-title="'+item[1]+'" tvg-logo="'+origin+'/poster.jpg",'+item[0]+'\n'+origin+item[2]+'?format='+(i===7?'m3u8':'mp4');}).join('\n');
  var items=parseM3UText(list);
  items.forEach(function(x){var prior=old.find(function(v){return v.type===x.type&&v.name===x.name&&v.category===x.category;});if(prior)x.favorite=!!prior.favorite;});
  appState.playlists=[{id:'pl-lab-fixture',name:'Homologação — conteúdo sintético',type:'m3u',items:items,url:'',direct:false}];
  appState.activePlaylistId='pl-lab-fixture';appState.licenseStatus='Ambiente de homologação';
  tvPrefs.sports=false;tvPrefs.homeHighlight='off';await persistImportedLists();
 };
 document.addEventListener('click',function(event){var link=event.target.closest&&event.target.closest('a[href]');if(link&&new URL(link.href,location.href).origin!==origin){event.preventDefault();showToast('Link externo desativado em homologação.','info');}},true);
})();
