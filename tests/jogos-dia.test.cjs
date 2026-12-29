const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const html=fs.readFileSync('index.html','utf8');
const extract=(a,b)=>html.slice(html.indexOf(a),html.indexOf(b,html.indexOf(a)));
const list={},label={};const context={Date,URL, currentScreen:'home',isSportsHighlight:()=>true,homeHighlightMode:()=> 'football',document:{getElementById:id=>id==='sports-match-list'?list:label},sportsEscape:String,sportsMatchTime:()=> '12:00'};
vm.createContext(context);vm.runInContext(extract('    function sportsDateKey','    function safeArtwork')+extract('    function sportsTeamLogo','    async function refreshSportsTicker'),context);
test('data de Brasília na virada UTC',()=>assert.equal(context.sportsDateKey(new Date('2026-12-30T01:00:00Z')),'20261229'));
test('inclui jogos encerrados e ao vivo de hoje, máximo oito, exclui amanhã',()=>{const now=Date.now();const events=Array.from({length:12},(_,i)=>({league:'Liga',event:{date:new Date(now).toISOString(),status:{type:{state:i===0?'in':'post',completed:i!==0}}}}));events.push({league:'Amanhã',event:{date:new Date(now+86400000).toISOString()}});context.drawSportsHighlights(events);assert.equal(label.textContent,'8 partidas');assert.match(list.innerHTML,/AO VIVO/);assert.match(list.innerHTML,/ENCERRADO/);assert.doesNotMatch(list.innerHTML,/Amanhã/);});

test("escudos HTTPS ESPN e rejeição de origem desconhecida",()=>{assert.match(context.sportsTeamLogo({logo:"https://a.espncdn.com/i/team.png"}),/<img/);assert.equal(context.sportsTeamLogo({logo:"https://evil.example/a.png"}),"");});
