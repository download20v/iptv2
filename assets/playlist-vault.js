/* Local at-rest protection. A same-origin script can use the key; this is not an XSS defense. */
(function(root){
 'use strict';
 const enc=new TextEncoder(),dec=new TextDecoder();
 function request(r){return new Promise((resolve,reject)=>{r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error)})}
 function complete(tx){return new Promise((resolve,reject)=>{tx.oncomplete=resolve;tx.onabort=tx.onerror=()=>reject(tx.error)})}
 async function key(db,create){
  const stored=await request(db.transaction('state').objectStore('state').get('source-key-v1'));
  if(stored)return stored;if(!create)return null;
  if(!root.crypto?.subtle)throw Error('Proteção local indisponível');
  const candidate=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt']);
  const tx=db.transaction('state','readwrite'),end=complete(tx),store=tx.objectStore('state');
  // Recheck under the write transaction so two tabs cannot overwrite the key.
  const chosen=await request(store.get('source-key-v1'));if(!chosen)store.put(candidate,'source-key-v1');
  await end;return chosen||candidate;
 }
 function valid(source){if(typeof source==='string'){try{const u=new URL(source);return ['http:','https:'].includes(u.protocol)&&!u.username&&!u.password&&!u.hash&&source.length<=8192}catch{return false}}if(!source||typeof source!=='object')return false;if(source.direct===true)return typeof source.url==='string'&&valid(source.url)&&new URL(source.url).protocol==='https:';return typeof source.server==='string'&&valid(source.server)&&typeof source.user==='string'&&source.user.length<=1024&&typeof source.pass==='string'&&source.pass.length<=1024;}
 async function seal(k,id,source){if(!valid(source))throw Error('Fonte inválida');const iv=crypto.getRandomValues(new Uint8Array(12));const data=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:enc.encode(id)},k,enc.encode(JSON.stringify(source)));return {v:1,iv,data}}
 async function unseal(k,id,record){if(!k||record?.v!==1)return null;try{const source=JSON.parse(dec.decode(await crypto.subtle.decrypt({name:'AES-GCM',iv:record.iv,additionalData:enc.encode(id)},k,record.data)));return valid(source)?source:null}catch{return null}}
 function match(items,old){const candidates=items.filter(x=>x.name===old.name&&x.category===old.category&&x.type===old.type);return candidates.length===1?candidates[0]:candidates.find(x=>String(x.number)===String(old.number))||null}
 root.LumiaVault={key,seal,unseal,match,valid};
})(globalThis);
