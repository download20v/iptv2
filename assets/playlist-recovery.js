/* Playlist refresh helpers. Only encrypted references are persisted; no credentials. */
(function(root,factory){if(typeof module==='object'&&module.exports)module.exports=factory();else root.LumiaRecovery=factory();})(typeof window!=='undefined'?window:this,function(){
 'use strict';
 function validRef(s){return typeof s==='string'&&s.length<=12000&&/^r1\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{22}$/.test(s);}
 function mayRenew(reason){
  var s=String(reason||'');
  if(/HTTP\s*(?:401|403|404|429)\b|acesso negado|não autorizad|renove.*manualmente/i.test(s))return false;
  return /sessão expirada|HTTP\s*410\b|HTTP\s*50[0234]\b|timeout|tempo.*exced|interromp|network|conexão|rede|erro de mídia|sem resposta/i.test(s);
 }
 function key(item){return JSON.stringify([item.type,item.category,item.name]);}
 function index(items){var m=new Map();items.forEach(function(i){var k=key(i),a=m.get(k);if(a)a.push(i);else m.set(k,[i]);});return m;}
 function matching(map,old){var exact=map.get(key(old))||[],id=String(old.tvgId||'').trim();
  if(id){var same=exact.filter(function(x){return String(x.tvgId||'').trim()===id;});if(same.length===1)return same[0];if(same.length>1)return null;return exact.length===1&&!String(exact[0].tvgId||'').trim()?exact[0]:null;}
  return exact.length===1?exact[0]:null;
 }
 function mergeUrls(oldItems,fresh){
  var m=index(fresh),old=index(oldItems),updated=0;
  oldItems.forEach(function(item){
   // No ambiguous IDs/names even if the new list contains one match.
   if(matching(old,item)!==item)return;
   var match=matching(m,item);
   if(match&&match.url){item.url=match.url;updated++;}
  });return updated;
 }
 function favorites(items){return items.filter(function(x){return x.favorite;}).map(function(x){return {type:x.type,category:x.category,name:x.name,tvgId:x.tvgId||''};});}
 function applyFavorites(items,records){var i=index(items);(Array.isArray(records)?records:[]).forEach(function(old){var match=matching(i,old);if(match)match.favorite=true;});}
 function expired(status){return Number(status)===410;}
 return {validRef:validRef,mayRenew:mayRenew,index:index,matching:matching,mergeUrls:mergeUrls,favorites:favorites,applyFavorites:applyFavorites,expired:expired};
});
