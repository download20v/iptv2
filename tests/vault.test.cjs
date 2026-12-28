const {test}=require('node:test'),assert=require('node:assert/strict');
require('../assets/playlist-vault.js');
test('encrypted source survives serialization, cannot be decrypted with another record id or key',async()=>{
 const key=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt']),source={server:'https://provider.example',user:'viewer',pass:'secret-test'};
 const sealed=await LumiaVault.seal(key,'pl-1',source);
 assert.equal(key.extractable,false);assert(!Buffer.from(sealed.data).includes(Buffer.from(source.pass)));assert.deepEqual(await LumiaVault.unseal(structuredClone(key),'pl-1',structuredClone(sealed)),source);
 assert.equal(await LumiaVault.unseal(key,'pl-2',sealed),null);
 const wrong=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt']);assert.equal(await LumiaVault.unseal(wrong,'pl-1',sealed),null);
 assert.equal(LumiaVault.match([{name:'Show',category:'Drama',type:'series',number:'1',url:'new'},{name:'Show',category:'Drama',type:'series',number:'2',url:'different'}],{name:'Show',category:'Drama',type:'series',number:'1',url:'expired'}).url,'new');
});
test('rehydration regression checks in player',()=>{const html=require('node:fs').readFileSync(require('node:path').join(__dirname,'../index.html'),'utf8');assert.match(html,/await LumiaVault\.unseal/);assert.match(html,/restoredPlaylistIds\.has\(pl\.id\)/);assert.match(html,/item\.url\.startsWith\('lumia-restore:'\)\?await refreshSeries/);assert.match(html,/syncActivePlaylist\(true\);setInterval\(pollCloudRevision/);assert.match(html,/pagehide',savePosition/);});
test('home highlights show at most eight artworks and sports matches',()=>{const html=require('node:fs').readFileSync(require('node:path').join(__dirname,'../index.html'),'utf8');const extract=(name,next)=>html.slice(html.indexOf('function '+name),html.indexOf('function '+next));assert.match(extract('homeArtworkItems','openHomeArtwork'),/out\.length>=8/);assert.match(extract('drawSportsHighlights','refreshSportsTicker'),/\.slice\(0,8\)/);});
