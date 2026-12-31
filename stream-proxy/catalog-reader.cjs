// Parse provider playlists incrementally. Never retain the upstream body.
const {StringDecoder}=require('node:string_decoder');
const MAX_ITEMS=100000, MAX_INPUT=110*1024*1024, MAX_OUTPUT=48*1024*1024;
const MAX_LINE=64*1024, MAX_URL=16*1024;
const LIMIT_WARNING='Limite de segurança do catálogo atingido; parte da lista foi importada';
async function readCatalog(stream,base,register,opts={}){
 const maxItems=opts.maxItems??MAX_ITEMS,maxBytes=opts.maxBytes??MAX_INPUT,maxOutput=opts.maxOutput??MAX_OUTPUT;
 const decoder=new StringDecoder('utf8');
 let pending='',header=false,isHls=false,limited=false,stop=false,bytes=0,count=0,outputBytes=0,metadata=[],metadataBytes=0;
 const lines=[];
 function line(raw){
  const v=raw.trim().replace(/^\uFEFF/,'');
  if(!v)return;
  if(!header){
   if(!/^#EXTM3U\b/i.test(v))throw Error('Lista inválida');
   const size=Buffer.byteLength(v)+1;if(size>maxOutput)throw Error('Limite excedido');
   lines.push(v);outputBytes=size;header=true;return;
  }
  if(/^#EXT-X-/i.test(v)){isHls=true;stop=true;return;}
  if(v.startsWith('#')){
   if(/^#EXTINF:/i.test(v)){metadata=[v];metadataBytes=Buffer.byteLength(v)+1;}
   else if(metadata.length&&metadataBytes+Buffer.byteLength(v)+1<=MAX_LINE){metadata.push(v);metadataBytes+=Buffer.byteLength(v)+1;}
   return;
  }
  if(!metadata.length)return;
  const tags=metadata,tagBytes=metadataBytes;metadata=[];metadataBytes=0;
  let u;
  try{u=new URL(v,base);if(!['http:','https:'].includes(u.protocol)||u.username||u.password||u.hash||u.href.length>MAX_URL)return;}catch{return;}
  if(opts.include&&!opts.include(u.href,tags))return;
  if(count>=maxItems){limited=true;stop=true;return;}
  // The proxy URL is short and stable. A conservative pre-check avoids registering
  // media that cannot fit in the response.
  if(outputBytes+tagBytes+1024>maxOutput){limited=true;stop=true;return;}
  const address=register(u.href);
  const size=tagBytes+Buffer.byteLength(address)+1;
  if(outputBytes+size>maxOutput){limited=true;stop=true;return;}
  lines.push(...tags,address);outputBytes+=size;count++;
 }
 function feed(text){
  let start=0;
  while(!stop){
   const end=text.indexOf('\n',start);
   if(end<0){
    if(pending.length+text.length-start>MAX_LINE)throw Error('Linha de catálogo inválida');
    pending+=text.slice(start);break;
   }
   if(pending.length+end-start>MAX_LINE)throw Error('Linha de catálogo inválida');
   line(pending+text.slice(start,end));pending='';start=end+1;
  }
 }
 for await(const chunk of stream){
  const data=Buffer.isBuffer(chunk)?chunk:Buffer.from(chunk);
  const remainder=maxBytes-bytes;
  if(data.length>remainder){
   if(remainder>0)feed(decoder.write(data.subarray(0,remainder)));
   if(!isHls){limited=true;stop=true;}break;
  }
  bytes+=data.length;feed(decoder.write(data));
  if(stop)break;
 }
 if(!stop){feed(decoder.end());if(pending&&!stop)line(pending);}
 if(!header||(!isHls&&!count&&!opts.allowEmpty))throw Error('Lista inválida');
 return {lines,count,isHls,limited,outputBytes,warnings:limited?[LIMIT_WARNING]:[]};
}
module.exports={readCatalog,MAX_ITEMS,MAX_OUTPUT,LIMIT_WARNING};
