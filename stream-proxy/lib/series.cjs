'use strict';
// Supports both grouped seasons and flat episode arrays returned by XC.
// Refuse malformed/oversize results rather than silently losing episodes.
function normalizeEpisodes(data,max=10000){
 const source=data?.episodes;
 if(!source||typeof source!=='object')throw Error('Catálogo de episódios inválido');
 const out=[],seen=new Set();
 const append=(ep,season)=>{
  if(!ep||typeof ep!=='object'||!/^\d+$/.test(String(ep.id)))throw Error('Catálogo de episódios inválido');
  const id=String(ep.id),s=Number(ep.season??season),e=Number(ep.episode_num??ep.episode_number??out.length+1);
  if(!Number.isSafeInteger(s)||s<0||!Number.isSafeInteger(e)||e<1)throw Error('Catálogo de episódios inválido');
  if(seen.has(id))return;
  if(out.length>=max)throw Error('Limite de episódios excedido');
  seen.add(id);out.push({id,season:s,episode:e,extension:ep.container_extension||'mp4',logo:ep.info?.movie_image||''});
 };
 for(const [season,value] of Object.entries(source)){
  if(Array.isArray(value)){for(const ep of value)append(ep,season);}
  else if(value&&typeof value==='object'&&value.id!==undefined)append(value,value.season??1);
  else throw Error('Catálogo de episódios inválido');
 }
 return out.sort((a,b)=>a.season-b.season||a.episode-b.episode);
}
module.exports={normalizeEpisodes};
