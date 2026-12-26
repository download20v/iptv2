const {test}=require('node:test'),assert=require('node:assert/strict');
const {normalizeEpisodes}=require('../lib/series.cjs');
test('grouped season response normalized without dropping episodes',()=>{const r=normalizeEpisodes({episodes:{2:[{id:3,episode_num:1}],1:[{id:2,episode_num:2},{id:1,episode_num:1}]}});assert.deepEqual(r.map(x=>x.id),['1','2','3']);});
test('episode cap and malformed IDs fail explicitly',()=>{assert.throws(()=>normalizeEpisodes({episodes:[{id:1},{id:2}]},1),/Limite/);assert.throws(()=>normalizeEpisodes({episodes:[{id:'bad'}]}),/inválido/);});
