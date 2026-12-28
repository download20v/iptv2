// Isolated demonstration API: no provider requests, no production data.
const crypto=require('node:crypto');
const names=[
 ['Estação Azul S02E10','SÉRIES','episodio-1.mp4'],
 ['Estação Azul S01E10','SÉRIES','episodio-2.mp4'],
 ['Estação Azul S01E02','SÉRIES','episodio-3.mp4'],
 ['Estação Azul S02E01','SÉRIES','episodio-4.mp4'],
 ['Rota Verde 1x2','SÉRIES','episodio-5.mp4'],
 ['Rota Verde 1x1','SÉRIES','episodio-6.mp4'],
 ['Filme de demonstração','FILMES','filme.mp4'],
 ['Canal de demonstração','CANAIS','canal.m3u8']
];
function catalog(origin){return '#EXTM3U\n'+names.map(([title,group,file])=>'#EXTINF:-1 group-title="'+group+'" tvg-logo="'+origin+'/poster.jpg",'+title+'\n'+origin+'/demo/media/'+file).join('\n');}
function createDemoApi(origin,{now=Date.now}={}){
 const devices=new Map(),tokens=new Map(),day=24*3600000,ttl=10*60000;
 const fail=(status,error)=>({status,body:{success:false,error,message:error}});
 const ok=body=>({status:200,body:{success:true,...body}});
 const hash=s=>crypto.createHash('sha256').update(s).digest('hex');
 const stable=catalog(origin);
 function prune(){for(const [k,v] of devices)if(v.expires<=now())devices.delete(k);for(const [k,v] of tokens)if(v.expires<=now()||!devices.has(v.device))tokens.delete(k);}
 function identity(b){return typeof b.mac_address==='string'&&b.mac_address.length>=4&&b.mac_address.length<=100&&typeof b.device_key==='string'&&b.device_key.length>=10&&b.device_key.length<=128?hash(JSON.stringify([b.mac_address,b.device_key])):null;}
 function handle(route,b={}){
  prune();if(!b||typeof b!=='object'||Array.isArray(b))return fail(400,'Dados inválidos.');
  if(route==='m3u')return b.url===origin+'/demo/lista.m3u'?ok({playlist:stable}):fail(403,'Para testar, use somente a lista demonstrativa indicada abaixo. Nenhuma lista externa é consultada.');
  if(route==='xc'||route==='xc/check'){
   if(b.server!==origin||b.user!=='demo'||b.pass!=='demo-lumia')return fail(403,'Use somente a conta XC demonstrativa da homologação.');
   return route==='xc'?ok({playlist:stable}):ok({authorized:true,status:'active',activeConnections:0,maxConnections:1,formats:['m3u8','mpegts']});
  }
  if(route==='pairing/complete'){
   if(typeof b.token!=='string'||!/^[a-f0-9]{48}$/.test(b.token))return fail(400,'Código inválido.');
   const record=tokens.get(hash(b.token));if(!record)return fail(410,'Código expirado ou já utilizado. Gere outro no LumiaPlay.');
   const device=devices.get(record.device);if(!device)return fail(410,'Dispositivo indisponível.');
   tokens.delete(hash(b.token));device.paired=true;device.revision++;device.expires=now()+day;return ok({revision:device.revision});
  }
  if(!['portal/register','portal/revision','sync','pairing/create'].includes(route))return fail(404,'Rota indisponível.');
  const id=identity(b);if(!id)return fail(401,'Identificação de teste inválida.');
  let device=devices.get(id);
  if(!device){if(devices.size>=500)return fail(429,'Limite temporário de dispositivos de teste.');device={paired:false,revision:0,expires:now()+day};devices.set(id,device);}
  device.expires=now()+day;
  if(route==='pairing/create'){
   for(const [k,v] of tokens)if(v.device===id)tokens.delete(k);
   if(tokens.size>=500)return fail(429,'Limite temporário de códigos de teste.');
   const token=crypto.randomBytes(24).toString('hex');tokens.set(hash(token),{device:id,expires:now()+ttl});
   return ok({pairing_url:origin+'/demo/parear#'+token,expires_in:600});
  }
  if(route==='sync')return ok({revision:device.revision,playlists:device.paired?[{id:'demo-pareada',type:'m3u',name:'Lista pareada — demonstração',payload:stable}]:[]});
  return ok({revision:device.revision});
 }
 return {catalog:stable,handle};
}
module.exports={createDemoApi,catalog};
