'use strict';
// Optional, authenticated, persistent renewal reference. The stable server
// key never leaves the proxy. AEAD binds each reference to one device.
const crypto=require('node:crypto');
const {validDevice}=require('./security.cjs');
const MAX_TOKEN=12000, MAX_SOURCE=7500, TTL_MS=365*86400000, VERSION='r1';
function loadKey(value){
 if(!value)return null;
 if(!/^[a-f0-9]{64}$/i.test(value))throw Error('PLAYLIST_RENEWAL_KEY deve conter 64 caracteres hexadecimais');
 return Buffer.from(value,'hex');
}
function validToken(value){return typeof value==='string'&&value.length<=MAX_TOKEN&&/^r1\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{22}$/.test(value)}
function aad(device){if(!validDevice(device))throw Error('Identificação inválida');return Buffer.from('LumiaPlay-renewal-v1\0'+device.mac_address+'\0'+device.device_key);}
function cleanSource(kind,b){
 const output=['ts','mpegts','hls','m3u8'].includes(b.output)?b.output:'m3u8';
 const url=v=>{if(typeof v!=='string'||v.length>4096)throw Error('URL inválida');const u=new URL(v);if(!['https:','http:'].includes(u.protocol)||u.username||u.password||u.hash)throw Error('URL inválida');return u.href;};
 if(kind==='m3u')return {kind,url:url(b.url)};
 if(kind==='xc'){
  if(typeof b.user!=='string'||typeof b.pass!=='string'||!b.user||!b.pass||b.user.length>1024||b.pass.length>1024)throw Error('Credenciais necessárias');
  return {kind,server:url(b.server),user:b.user,pass:b.pass,output};
 }
 throw Error('Tipo de lista inválido');
}
function seal(key,device,kind,source,now=Date.now()){
 if(!key)return null;
 const payload=Buffer.from(JSON.stringify({source:cleanSource(kind,source),until:now+TTL_MS}));
 if(payload.length>MAX_SOURCE)throw Error('Fonte muito extensa para renovação');
 const iv=crypto.randomBytes(12),cipher=crypto.createCipheriv('aes-256-gcm',key,iv);cipher.setAAD(aad(device));
 const encrypted=Buffer.concat([cipher.update(payload),cipher.final()]);
 const token=[VERSION,iv.toString('base64url'),encrypted.toString('base64url'),cipher.getAuthTag().toString('base64url')].join('.');
 if(!validToken(token))throw Error('Referência de renovação inválida');return token;
}
function open(key,device,token,now=Date.now()){
 if(!key||!validToken(token))return null;
 try{const [,iv,encrypted,tag]=token.split('.'),decipher=crypto.createDecipheriv('aes-256-gcm',key,Buffer.from(iv,'base64url'));decipher.setAAD(aad(device));decipher.setAuthTag(Buffer.from(tag,'base64url'));
 const p=JSON.parse(Buffer.concat([decipher.update(Buffer.from(encrypted,'base64url')),decipher.final()]).toString('utf8'));
 if(!Number.isFinite(p.until)||now>=p.until)return null;return cleanSource(p.source.kind,p.source);
 }catch(_){return null;}
}
module.exports={loadKey,validToken,seal,open,cleanSource,TTL_MS};
