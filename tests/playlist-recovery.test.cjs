const {test}=require('node:test'),assert=require('node:assert/strict');
const R=require('../assets/playlist-recovery.js');
const mk=(name,url,tvgId='')=>({name,type:'filmes',category:'CINEMA',url,tvgId,favorite:true,id:'keep-id'});
test('updates only address, preserves ID/favorite, refuses ambiguous titles',()=>{
 const items=[mk('One','old','1'),mk('Duplicate','old2'),mk('Duplicate','old3')];
 const fresh=[mk('One','new','1'),mk('Duplicate','arbitrary')];
 assert.equal(R.mergeUrls(items,fresh),1);assert.equal(items[0].url,'new');assert.equal(items[0].id,'keep-id');assert.equal(items[0].favorite,true);assert.equal(items[1].url,'old2');
});
test('does not update wrong stable ID even when title matches',()=>{const a=mk('One','old','1');assert.equal(R.mergeUrls([a],[mk('One','new','2')]),0);assert.equal(a.url,'old');});
test('favorites retain only metadata and restore to correct title',()=>{
 const records=R.favorites([mk('One','https://example.invalid/?secret=x','1')]);assert.ok(!JSON.stringify(records).includes('secret'));
 const future=[{...mk('One','https://example.invalid/new','1'),favorite:false},{...mk('One','wrong','2'),favorite:false}];
 R.applyFavorites(future,records);assert.equal(future[0].favorite,true);assert.equal(future[1].favorite,false);
});
test('renew only transient errors; never retry forbidden or missing media',()=>{
 for(const r of ['HTTP 410','Sessão expirada','HTTP 502','Tempo excedido','Falha de conexão'])assert.ok(R.mayRenew(r));
 for(const r of ['HTTP 401','HTTP 403','HTTP 404','HTTP 429','codec não suportado','Renove a lista manualmente'])assert.equal(R.mayRenew(r),false,r);
});
test('reference validator rejects raw credentials and invalid format',()=>{
 assert.equal(R.validRef('https://example.invalid?password=x'),false);assert.equal(R.validRef('r1.invalid'),false);
 assert.equal(R.validRef('r1.'+'a'.repeat(16)+'.abc.'+'b'.repeat(22)),true);
});
