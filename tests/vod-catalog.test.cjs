const {test}=require('node:test');
const assert=require('node:assert/strict');
const C=require('../assets/vod-catalog.js');
const item=(name,category='CINEMA',tvgId='',type='filmes')=>({name,category,tvgId,type});
test('category counts match catalog filtering, deduplicate subcategories and count favorites',()=>{
 const a={...item('A'),subCategories:['CINEMA','cinema','Ação','Ação'],favorite:true,addedAt:12},b=item('B','SÉRIES','','series');
 const c=C.count([a,b]);
 assert.equal(C.categoryCount(c,'Todos'),2);
 assert.equal(C.categoryCount(c,'cinema'),1);
 assert.equal(C.categoryCount(c,'Ação'),1);
 assert.equal(C.categoryCount(c,'Favoritos'),1);
 assert.equal(C.categoryCount(c,'Adicionado recentemente'),1);
 assert.equal(C.categoryCount(c,'Continue assistindo',null,1),1);
 assert.equal(C.categoryCount(c,'@custom:x',{groups:['CINEMA','CINEMA','SÉRIES']}),2);
});
test('recent fallback counts all titles when timestamps are absent',()=>assert.equal(C.count([item('A'),item('B')]).recent,2));
test('large catalog counts without rescanning each category',()=>{
 const values=Array.from({length:25000},(_,i)=>item('Title '+i,'G'+i%125));
 const c=C.count(values);assert.equal(c.total,25000);assert.equal(C.categoryCount(c,'G124'),200);
});
test('unique renewal refuses wrong type, category, stable id or ambiguous title',()=>{
 const original=item('A','SÉRIES','id1','series');
 const other=item('A','SÉRIES','id2','series');
 const match={...original,url:'new'};
 assert.equal(C.matchItem([other,match],original),match);
 assert.equal(C.matchItem([other],original),null);
 assert.equal(C.matchItem([match,{...match}],original),null);
 assert.equal(C.matchItem([item('A','CINEMA','id1','series')],original),null);
 assert.equal(C.matchItem([item('A','SÉRIES','id1','filmes')],original),null);
});
test('episode renewal allows transient failures and refuses forbidden or missing content',()=>{
 ['Sessão expirada (HTTP 410)','Tempo excedido','Erro de mídia 2','Falha de rede','HTTP 503'].forEach(reason=>assert.equal(C.mayRenewEpisode(reason),true,reason));
 ['Fornecedor retornou HTTP 401','HTTP 403','HTTP 404','HTTP 429','Acesso negado','URL inválida','Falha na decodificação'].forEach(reason=>assert.equal(C.mayRenewEpisode(reason),false,reason));
});
