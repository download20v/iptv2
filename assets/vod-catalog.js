/* Catalog-only helpers: no network, playback tokens or credential persistence. */
(function(root,factory){
  if(typeof module==='object'&&module.exports)module.exports=factory();
  else root.LumiaCatalog=factory();
})(typeof window!=='undefined'?window:this,function(){
  'use strict';
  function value(s){return String(s||'').trim();}
  function group(s){return (value(s)||'ABERTOS').toUpperCase();}
  function category(s){return String(s||'').toLowerCase();}
  function count(items){
    var byCategory=Object.create(null),byGroup=Object.create(null),favorites=0,dated=0;
    items.forEach(function(item){
      if(item.favorite)favorites++;
      if(Number(item.addedAt)>0)dated++;
      var g=group(item.category);byGroup[g]=(byGroup[g]||0)+1;
      var categories=Object.create(null);
      categories[category(item.category)]=true;
      (Array.isArray(item.subCategories)?item.subCategories:[]).forEach(function(s){categories[category(s)]=true;});
      Object.keys(categories).forEach(function(k){byCategory[k]=(byCategory[k]||0)+1;});
    });
    return {total:items.length,favorites:favorites,recent:dated||items.length,byCategory:byCategory,byGroup:byGroup};
  }
  function categoryCount(counts,id,custom,continuing){
    if(id==='Todos')return counts.total;
    if(id==='Favoritos')return counts.favorites;
    if(id==='Adicionado recentemente')return counts.recent;
    if(id==='Continue assistindo')return continuing;
    if(custom){
      var seen=Object.create(null),n=0;
      (custom.groups||[]).forEach(function(g){if(!seen[g]){seen[g]=true;n+=counts.byGroup[g]||0;}});
      return n;
    }
    return counts.byCategory[category(id)]||0;
  }
  // Only renew an item when it can be matched without ambiguity. A stable
  // provider ID disambiguates same-name titles; no URL or token comparison.
  function matchItem(items,old){
    var exact=items.filter(function(x){return x.type===old.type&&x.name===old.name&&x.category===old.category;});
    var id=value(old.tvgId);
    if(id){
      var matches=exact.filter(function(x){return value(x.tvgId)===id;});
      if(matches.length===1)return matches[0];
      if(matches.length>1)return null;
      // A server that does not provide IDs may still have a unique exact name.
      if(exact.length===1&&!value(exact[0].tvgId))return exact[0];
      return null;
    }
    return exact.length===1?exact[0]:null;
  }
  function mayRenewEpisode(reason){
    var s=String(reason||'');
    if(/HTTP\s*(?:401|403|404|429)\b|acesso negado|não autorizad/i.test(s))return false;
    return /sessão expirada|HTTP\s*(?:410|500|502|503|504)\b|tempo.*exced|timeout|sem resposta|rede|conexão|network|erro de mídia|interromp/i.test(s);
  }
  return {count:count,categoryCount:categoryCount,matchItem:matchItem,mayRenewEpisode:mayRenewEpisode};
});
