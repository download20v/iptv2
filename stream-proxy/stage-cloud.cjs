'use strict';
const crypto=require('node:crypto');
const hash=s=>crypto.createHash('sha256').update(String(s)).digest('hex');
const keyOk=s=>typeof s==='string'&&/^[0-9a-f]{32,128}$/i.test(s);
const macOk=s=>typeof s==='string'&&/^(?:[0-9a-f]{2}:){5}[0-9a-f]{2}$/i.test(s);
function validateList(input){
 const name=String(input.name||'').trim(),payload=String(input.payload||'').trim();
 if(!name||name.length>100||!payload||Buffer.byteLength(payload)>1024*1024)throw Error('Nome ou lista inválida');
 if(/^https?:\/\//i.test(payload)){const u=new URL(payload);if(!['http:','https:'].includes(u.protocol)||u.username||u.password||u.hash)throw Error('URL inválida')}
 else if(!/^#EXTM3U\b/i.test(payload)||!/^\s*#EXTINF:/im.test(payload))throw Error('Lista M3U inválida');
 return {name,payload,type:'m3u'};
}
function createCloud({store,origin,now=Date.now}){
 const pairs=new Map();const cleanup=()=>{for(const [k,v] of pairs)if(v.expires<=now())pairs.delete(k)};
 const creds=b=>{if(!macOk(b.mac_address)||!keyOk(b.device_key))throw Error('Identificação inválida');return {mac:b.mac_address.toUpperCase(),key:hash(b.device_key.toLowerCase())}};
 async function register(b){const {mac,key}=creds(b);const snapshot=await store.read();if(snapshot.devices[mac]){if(snapshot.devices[mac].key!==key)throw Error('Dispositivo não autorizado');return snapshot.devices[mac]};return store.mutate(s=>{if(Object.keys(s.devices).length>=50)throw Error('Limite de dispositivos');if(s.devices[mac]&&s.devices[mac].key!==key)throw Error('Dispositivo não autorizado');if(!s.devices[mac])s.devices[mac]={key,revision:1,lists:[]};return s.devices[mac]})}
 async function device(b){const {mac,key}=creds(b);const s=await store.read();const d=s.devices[mac];if(!d||d.key!==key)throw Error('Dispositivo não autorizado');return d}
 async function pair(b){await register(b);cleanup();if(pairs.size>=100)throw Error('Limite temporário de vínculos');const {mac,key}=creds(b),token=crypto.randomBytes(24).toString('hex');pairs.set(hash(token),{mac,key,expires:now()+10*60000});return {success:true,pairing_url:origin+'/portal#'+token,expires_in:600}}
 async function submit(b){cleanup();if(typeof b.token!=='string'||!/^[a-f0-9]{48}$/.test(b.token))throw Error('Vínculo inválido');const h=hash(b.token),p=pairs.get(h);if(!p||p.busy)throw Error('Vínculo expirado ou utilizado');const list=validateList(b);p.busy=true;try{const r=await store.mutate(s=>{const d=s.devices[p.mac];if(!d||d.key!==p.key)throw Error('Vínculo inválido');if(d.lists.length>=10)throw Error('Limite de listas do laboratório');const id=crypto.randomBytes(12).toString('hex');d.lists.push({id,...list});d.revision++;return {success:true,id}});pairs.delete(h);return r}catch(e){p.busy=false;throw e}}
 async function getPlaylist(b){const d=await device(b);return d.lists.find(x=>x.id===String(b.playlist_id))||null}
 async function summary(){const s=await store.read();return Object.entries(s.devices).map(([mac,d])=>({mac,revision:d.revision,lists:d.lists.map(x=>({id:x.id,name:x.name}))}))}
 return {register,device,pair,submit,getPlaylist,summary};
}
module.exports={createCloud,validateList};
