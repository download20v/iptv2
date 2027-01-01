// A guide request is bound to an existing catalog capability, never a
// client-supplied provider address, username, password or arbitrary stream ID.
function xcGuideSource(raw){
 try{
  const u=new URL(raw);
  if(!['http:','https:'].includes(u.protocol)||u.username||u.password||u.hash||!/\/get\.php$/i.test(u.pathname))return null;
  const user=u.searchParams.get('username'),pass=u.searchParams.get('password');
  if(!user||!pass)return null;
  u.search='';u.pathname=u.pathname.replace(/get\.php$/i,'');
  return {base:u.href,user,pass};
 }catch{return null;}
}
function xcGuideChannel(raw,source){
 if(!source)return null;
 try{
  const u=new URL(raw),base=new URL(source.base);
  if(u.origin!==base.origin||!u.pathname.startsWith(base.pathname))return null;
  let parts=u.pathname.slice(base.pathname.length).split('/').map(decodeURIComponent);
  if(parts.length===4&&parts[0]==='live')parts=parts.slice(1);
  if(parts.length!==3||parts[0]!==source.user||parts[1]!==source.pass)return null;
  return /^(\d{1,18})(?:\.(?:ts|m3u8))?$/i.exec(parts[2])?.[1]||null;
 }catch{return null;}
}
function textField(value,max){
 if(typeof value!=='string'||value.length>20000)return '';
 let s=value.trim();
 // XC short EPG commonly base64-encodes UTF-8 titles/descriptions.
 const encoded=s.replace(/\s/g,'');
 if(encoded.length>=4&&/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)&&encoded.length%4===0){
  try{const b=Buffer.from(encoded,'base64'),decoded=new TextDecoder('utf-8',{fatal:true}).decode(b);
   if(b.toString('base64')===encoded&&!/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(decoded))s=decoded;
  }catch{}
 }
 return s.replace(/[\u0000-\u001f\u007f]+/g,' ').trim().slice(0,max);
}
function timestamp(value,iso){
 const n=Number(value);
 if(value!==null&&value!==undefined&&value!==''&&Number.isFinite(n)&&n>0)return n<1e11?n*1000:n;
 // A wall-clock timestamp without a timezone must not be guessed.
 if(typeof iso==='string'&&/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2})?(?:Z|[+-]\d{2}:?\d{2})$/i.test(iso))return Date.parse(iso.replace(' ','T'));
 return NaN;
}
function normalizeShortGuide(data,now=Date.now()){
 const rows=Array.isArray(data?.epg_listings)?data.epg_listings:[];
 const seen=new Set(),out=[];
 for(const row of rows.slice(0,100)){
  if(!row||typeof row!=='object')continue;
  const startMs=timestamp(row.start_timestamp,row.start),endMs=timestamp(row.stop_timestamp??row.end_timestamp,row.end??row.stop);
  const title=textField(row.title,240),description=textField(row.description??row.desc,700);
  if(!title||!Number.isFinite(startMs)||!Number.isFinite(endMs)||endMs<=startMs||endMs<=now-86400000||startMs>now+8*86400000)continue;
  const key=JSON.stringify([startMs,endMs,title]);if(seen.has(key))continue;seen.add(key);
  out.push({startMs,endMs,title,description});
 }
 return out.sort((a,b)=>a.startMs-b.startMs||a.endMs-b.endMs).slice(0,24);
}
module.exports={xcGuideSource,xcGuideChannel,normalizeShortGuide};
