// Independent of the network and session store, so the actual proxy catalog
// validation/rewrite can be exercised with synthetic fixtures.
function isHlsCatalogText(text){
 const hls=/(?:^|[\r\n])\s*#EXT-X-(?:STREAM-INF|I-FRAME-STREAM-INF|TARGETDURATION|MEDIA-SEQUENCE|ENDLIST|PLAYLIST-TYPE|PART|MAP|KEY)(?=[:\s]|$)/i.test(text);
 const iptv=/(?:^|[\r\n])\s*#EXTINF:\s*(?:-1|0)(?=[\s,])|(?:^|[\r\n])\s*#EXTINF:[^\r\n]*(?:tvg-id|tvg-name|group-title)\s*=/i.test(text);
 return hls&&!iptv;
}
function isCatalogHeader(text){return /^\s*\uFEFF?#EXTM3U\b/i.test(text)||/^\s*#EXTINF:/i.test(text);}
function createCatalogValidator({maxItems,base,rewrite,collect=true}){
 let itemCount=0,pending=false,header=false;
 const lines=[];
 function consume(raw){
  const v=raw.trim().replace(/^\uFEFF/,'');if(!v)return;
  if(v.length>1024*1024)throw Error('Linha de catálogo inválida');
  if(/^#EXTM3U\b/i.test(v)){header=true;if(collect)lines.push(v);return;}
  if(/^#EXTINF:/i.test(v)){if(pending)throw Error('Lista M3U incompleta: item sem URL');pending=true;header=true;if(collect)lines.push(v);return;}
  if(v.startsWith('#')){if(collect)lines.push(v);return;}
  if(!header||/^[<{\[]/.test(v))throw Error('Lista inválida');
  let u;try{u=new URL(v,base);}catch(_){throw Error('Lista M3U contém URL inválida');}
  if(!['http:','https:'].includes(u.protocol)||u.username||u.password||u.hash||u.href.length>4096)throw Error('Lista M3U contém URL inválida');
  if(itemCount>=maxItems)throw Error('Limite de itens do catálogo excedido');
  // Keep the original absolute URL for cloud digest matching; resolve relative URLs for proxy rewriting.
  const rewritten=rewrite(base?u.href:v);if(collect)lines.push(rewritten);itemCount++;pending=false;
 }
 function finish(){if(pending)throw Error('Lista M3U incompleta: item sem URL');if(!header)throw Error('Lista inválida');if(!itemCount)throw Error('Lista sem transmissões');return {playlist:lines.join('\n'),itemCount};}
 return {consume,finish};
}
function rewriteCatalog(raw,base,maxItems,rewrite){
 if(!isCatalogHeader(raw)||isHlsCatalogText(raw))throw Error('Lista inválida');
 const v=createCatalogValidator({maxItems,base,rewrite});
 for(const line of raw.split(/\r\n|\n|\r/))v.consume(line);
 return v.finish();
}
module.exports={isHlsCatalogText,isCatalogHeader,createCatalogValidator,rewriteCatalog};
