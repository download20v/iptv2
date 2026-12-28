// Stateless, short-lived renewal grants for a single installation. The server
// key is configured via Render secrets; raw provider credentials never enter
// browser persistent storage. No token is emitted unless configuration exists.
const crypto=require('node:crypto');
const TTL=30*24*60*60*1000;
function createRenewal(secret,{now=Date.now}={}){
 const key=typeof secret==='string'&&/^[0-9a-f]{64}$/i.test(secret)?Buffer.from(secret,'hex'):null;
 function aad(route,device){
  if(!['m3u','xc'].includes(route)||!device||typeof device.mac_address!=='string'||!/^([0-9a-f]{2}:){5}[0-9a-f]{2}$/i.test(device.mac_address)||typeof device.device_key!=='string'||!/^[0-9a-f]{64}$/i.test(device.device_key))return null;
  return Buffer.from('lumia-renewal-v1:'+route+':'+crypto.createHash('sha256').update(device.mac_address.toUpperCase()+':'+device.device_key.toLowerCase()).digest('hex'));
 }
 function seal(route,source,device){
  const context=aad(route,device);if(!key||!context)return null;
  const data=route==='m3u'?{url:source.url}:{server:source.server,user:source.user,pass:source.pass,output:source.output};
  if(Object.values(data).some(v=>v!==undefined&&typeof v!=='string'))return null;
  const raw=Buffer.from(JSON.stringify({data,exp:now()+TTL}));if(raw.length>3500)return null;
  const iv=crypto.randomBytes(12),cipher=crypto.createCipheriv('aes-256-gcm',key,iv);cipher.setAAD(context);
  const ciphertext=Buffer.concat([cipher.update(raw),cipher.final()]);
  return 'v1.'+Buffer.concat([iv,cipher.getAuthTag(),ciphertext]).toString('base64url');
 }
 function open(route,value,device){
  const context=aad(route,device);if(!key||!context||typeof value!=='string'||value.length>5000||!/^v1\.[A-Za-z0-9_-]+$/.test(value))return null;
  try{const packed=Buffer.from(value.slice(3),'base64url');if(packed.length<29)return null;
   const decipher=crypto.createDecipheriv('aes-256-gcm',key,packed.subarray(0,12));decipher.setAAD(context);decipher.setAuthTag(packed.subarray(12,28));
   const {data,exp}=JSON.parse(Buffer.concat([decipher.update(packed.subarray(28)),decipher.final()]).toString('utf8'));
   if(!Number.isFinite(exp)||exp<=now()||!data||typeof data!=='object')return null;
   if(route==='m3u'&&typeof data.url==='string')return {url:data.url};
   if(route==='xc'&&['server','user','pass'].every(k=>typeof data[k]==='string'&&data[k]))return {server:data.server,user:data.user,pass:data.pass,output:data.output};
  }catch(_){}
  return null;
 }
 return {available:!!key,seal,open};
}
module.exports={createRenewal,TTL};
