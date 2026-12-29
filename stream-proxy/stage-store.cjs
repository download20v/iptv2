'use strict';
const fs=require('node:fs'),crypto=require('node:crypto');
const LIMIT=8*1024*1024;
function createStore({password,file,remote=null,initial={sports:null,devices:{}}}){
 const key=crypto.scryptSync(password,'LumiaPlay-V41-stage-storage',32);let state=initial,loaded=false,chain=Promise.resolve();
 function seal(data){const plain=Buffer.from(JSON.stringify(data));if(plain.length>LIMIT)throw Error('Limite de armazenamento excedido');const iv=crypto.randomBytes(12),c=crypto.createCipheriv('aes-256-gcm',key,iv);const enc=Buffer.concat([c.update(plain),c.final()]);return JSON.stringify({v:1,iv:iv.toString('base64'),tag:c.getAuthTag().toString('base64'),data:enc.toString('base64')})}
 function open(s){if(typeof s!=='string'||s.length>LIMIT*2)throw Error('Backup inválido');const v=JSON.parse(s);if(v.v!==1)throw Error('Backup inválido');const d=crypto.createDecipheriv('aes-256-gcm',key,Buffer.from(v.iv,'base64'));d.setAuthTag(Buffer.from(v.tag,'base64'));const o=JSON.parse(Buffer.concat([d.update(Buffer.from(v.data,'base64')),d.final()]));if(!o||typeof o.devices!=='object'||Array.isArray(o.devices)||!Object.prototype.hasOwnProperty.call(o,'sports'))throw Error('Backup inválido');return o}
 async function load(){if(loaded)return state;if(remote){const raw=await remote.read();if(raw)state=open(raw)}else if(fs.existsSync(file)){state=open(fs.readFileSync(file,'utf8'))}loaded=true;return state}
 async function save(next){const data=seal(next);if(remote)await remote.write(data);else{fs.writeFileSync(file+'.tmp',data,{mode:0o600});fs.renameSync(file+'.tmp',file)}state=next}
 function mutate(fn){const p=chain.then(async()=>{const before=await load(),next=JSON.parse(JSON.stringify(before));const result=await fn(next);await save(next);return result});chain=p.catch(()=>{});return p}
 return {read:async()=>{await chain;return JSON.parse(JSON.stringify(await load()))},mutate,export:async()=>seal(await load()),open,mode:remote?'remote':'local-encrypted'};
}
function remoteAdapter(url,token){
 if(!url||!token)return null;
 const endpoint=new URL(url);if(endpoint.protocol!=='https:'||!endpoint.hostname.endsWith('.supabase.co')||!endpoint.pathname.startsWith('/functions/v1/'))throw Error('Endpoint de dados de homologação inválido');
 async function request(method,body){const r=await fetch(endpoint,{method,headers:{'Content-Type':'application/json','X-Stage-Token':token},body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(10000),redirect:'error'});if(!r.ok)throw Error('Dados persistentes indisponíveis');return r.json()}
 return {read:async()=>{const d=await request('GET');return d.data||null},write:async data=>{await request('POST',{data})}};
}
module.exports={createStore,remoteAdapter};
