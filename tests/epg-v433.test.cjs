const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const {xcGuideSource,xcGuideChannel,normalizeShortGuide}=require('../stream-proxy/epg.cjs');
const now=Date.parse('2026-12-31T23:30:00Z');
const fixture={base:'https://provider.example/base/',user:'test-user',pass:'test-pass'};
function listing(title,start,end,description='Descrição do programa'){return {title:Buffer.from(title).toString('base64'),description:Buffer.from(description).toString('base64'),start_timestamp:String(start/1000),stop_timestamp:String(end/1000)}}
test('XC EPG is bound to a source and exact live channel: no movie/series or arbitrary host',()=>{
 assert.deepEqual(xcGuideSource(fixture.base+'get.php?username=test-user&password=test-pass&type=m3u_plus'),fixture);
 for(const path of ['live/test-user/test-pass/123.ts','test-user/test-pass/123','live/test-user/test-pass/123.m3u8'])assert.equal(xcGuideChannel(fixture.base+path,fixture),'123');
 for(const url of [fixture.base+'movie/test-user/test-pass/123.mp4',fixture.base+'series/test-user/test-pass/123.mkv',fixture.base+'live/other/test-pass/123.ts','https://foreign.example/base/live/test-user/test-pass/123.ts',fixture.base+'live/test-user/test-pass/invalid.ts'])assert.equal(xcGuideChannel(url,fixture),null);
 assert.equal(xcGuideSource('https://provider.example/list.m3u'),null);
});
test('normalize real short EPG: base64 UTF-8, chronological, reject invalid, deduplicate',()=>{
 const current=listing('Programa atual',now-60000,now+60000),next=listing('Próximo programa',now+60000,now+3600000);
 const data=normalizeShortGuide({epg_listings:[next,current,current,{title:'invalid',start:'2026-12-31 23:00:00',end:'2026-12-31 24:00:00'},listing('old',now-2*86400000,now-86400000)]},now);
 assert.deepEqual(data.map(p=>p.title),['Programa atual','Próximo programa']);
 assert.equal(data[0].description,'Descrição do programa');assert.equal(data[0].startMs,now-60000);
 assert.deepEqual(normalizeShortGuide({},now),[]);
});
function setup(){
 const html=fs.readFileSync('index.html','utf8');
 const script=html.slice(html.indexOf('    const liveGuideCache=new Map();'),html.indexOf('    async function importXmltv('));
 const c=vm.createContext({Date,Intl,URL,Map,Set,Number,JSON,Array,Math,location:{origin:'https://app.example'},tvPrefs:{timeZone:'UTC'},selectedEpgDay:'2026-12-31',currentLocale:()=> 'pt-BR',sportsEscape:s=>String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')});
 vm.runInContext(script,c);return {c,html};
}
test('guide shows only actual current and future titles, descriptions, crossing midnight and escapes provider text',()=>{
 const {c}=setup(),programs=normalizeShortGuide({epg_listings:[listing('Atual <tag>',now-60000,now+60000),listing('Próximo',now+60000,now+2400000),listing('Madrugada',now+2400000,now+5000000),listing('Encerrado',now-3600000,now-60000)]},now);
 const markup=c.liveGuideMarkup({epg:[]},{programs,state:'ready'},now);
 assert.match(markup,/Agora/);assert.match(markup,/50%/);assert.match(markup,/Atual &lt;tag&gt;/);assert.match(markup,/Descrição do programa/);assert.match(markup,/Próximo/);assert.match(markup,/Madrugada/);assert.doesNotMatch(markup,/Encerrado|<tag>/);
 assert.match(c.liveGuideMarkup({}, {state:'denied'},now),/não autorizou/);
 c.tvPrefs.showFocusedEpg=false;assert.equal(c.liveGuideMarkup({},null,now),'');
});
test('manual XMLTV and advertised URL retained, capability constrained to app; guide update never recreates player',()=>{
 const {c,html}=setup();assert.equal(c.playlistGuideUrl('#EXTM3U x-tvg-url="guide.xml"\n#EXTINF:-1,Canal','https://provider.example/list.m3u'),'https://provider.example/guide.xml');
 assert.equal(c.playlistGuideUrl('#EXTM3U url-tvg="file:///test"','https://provider.example/list.m3u'),'');
 const path='/stream/'+'a'.repeat(48)+'/'+'b'.repeat(48);
 assert.equal(c.liveGuideKey('https://app.example'+path+'?format=ts'),path.replace('/stream/','/guide/'));
 assert.equal(c.liveGuideKey('https://other.example'+path),'');
 const update=html.slice(html.indexOf('    function refreshVisibleLiveGuide(){'),html.indexOf('    function xmltvTime('));
 assert.doesNotMatch(update,/renderLiveTvEpgScreen|attachStreamToVideo|miniHls/);
 assert.match(html,/description:\(p.getElementsByTagName\('desc'\)/);
});
test('proxy guide route enforces existing session, bounded requests and explicit denial',()=>{
 const server=fs.readFileSync('stream-proxy/server.cjs','utf8');
 const route=server.slice(server.indexOf('const guideMatch='),server.indexOf('const seriesMatch='));
 assert.match(route,/allowedCapabilityRead/);assert.match(route,/s\.links\.get\(key\)/);assert.match(route,/xcGuideChannel\(raw,source\)/);
 assert.match(route,/get_short_epg/);assert.match(route,/guideRequests>=3/);assert.match(route,/512\*1024/);assert.match(route,/status===401\|\|status===403\)s\.guideDenied=true/);
 assert.doesNotMatch(route,/attach|convert|\/vod\/renew/);
});
