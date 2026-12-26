const {test}=require('node:test');
const assert=require('node:assert/strict');
const V=require('../assets/vod-history.js');
function storage(initial={}){const map={...initial};return {getItem:k=>map[k]??null,setItem:(k,v)=>map[k]=v,removeItem:k=>delete map[k]};}
const movie={type:'filmes',name:'Filme de teste',category:'CINEMA',url:'https://example.invalid/private/token.mp4'};
const ep=(n,category='SERIES')=>({type:'series',name:'Série de teste S01E'+String(n).padStart(2,'0'),category});
const parent={type:'series',name:'Série de teste',category:'SERIES'};
function media(d=NaN,p=0,ranges=[]){return {duration:d,currentTime:p,readyState:0,seeking:false,seekable:{length:ranges.length,start:i=>ranges[i][0],end:i=>ranges[i][1]}};}
function ready(v,d=1200){v.duration=d;v.readyState=4;v.seekable={length:1,start:()=>0,end:()=>d};}
function session(v,saved,options={}){const writes=[];return {writes,s:V.createSession(v,saved,(...args)=>writes.push(args),options)};}
test('legacy history is retained and playlist/type/category are isolated',()=>{
 const k=V.key('a',movie),store=storage({galax_history:JSON.stringify({[k]:{at:10,position:123,finished:false}})});
 const h=V.load(store);assert.equal(V.entry(h,'a',movie).position,123);assert.deepEqual(V.entry(h,'b',movie),{});
 assert.deepEqual(V.entry(h,'a',{...movie,category:'OUTRA'}),{});assert.equal(V.resumable(V.entry(h,'a',movie)),true);
});
test('episode catalog matches latest unfinished episode even before episodes are fetched',()=>{
 const h={},st=storage();V.update(h,st,'a',ep(1),60,800,false,1);V.update(h,st,'a',ep(2),100,900,false,2);
 V.update(h,st,'a',ep(3),0,900,true,3);V.update(h,st,'b',ep(4),120,900,false,4);
 const index=V.index(h,'a');assert.equal(V.catalogEntry(h,'a',parent,index).name,ep(2).name);
 assert.equal(V.catalogEntry(h,'a',{...parent,category:'OUTRA'},index),null);
 assert.equal(V.catalogEntry(h,'a',parent,index,[ep(1),ep(3)]).name,ep(1).name);
 assert.equal(V.catalogEntry(h,'a',parent,index,[ep(3)]),null);
});
test('episode parsing handles season/episode and 1x02 notation',()=>{
 assert.deepEqual(V.episodeInfo('Série de teste S02E03'),{name:'Série de teste',season:2,episode:3});
 assert.deepEqual(V.episodeInfo('Série de teste - 2x03 - título'),{name:'Série de teste',season:2,episode:3});
 assert.equal(V.episodeInfo('Filme 2026'),null);
});
test('history saves duration and completion without URLs or credentials',()=>{
 const h={},st=storage();assert.equal(V.update(h,st,'a',movie,200,1000,false,1),true);
 assert.equal(V.percent(V.entry(h,'a',movie)),20);assert.equal(V.time(3723),'1:02:03');
 assert.ok(!st.getItem('galax_history').includes(movie.url));V.update(h,st,'a',movie,1000,1000,true,2);
 assert.equal(V.entry(h,'a',movie).position,0);assert.equal(V.resumable(V.entry(h,'a',movie)),false);
});
test('bounded history and corrupt or unavailable storage',()=>{
 const st=storage({galax_history:'[1,2]'});assert.deepEqual(V.load(st),{});
 const h={};for(let i=0;i<1500;i++)h[V.key('a',{...movie,name:String(i)})]={at:i,position:6};
 V.update(h,st,'a',movie,20,100,false,2000);assert.equal(Object.keys(h).length,1500);assert.ok(!h[V.key('a',{...movie,name:'0'})]);
 assert.equal(V.update(h,{setItem(){throw Error('quota');}},'a',movie,30,100,false),false);
});
test('resume waits for metadata and seekability, never saves zero while loading',()=>{
 const v=media();const {s,writes}=session(v,{position:321});s.apply();s.tick();s.save(true);assert.deepEqual(writes,[]);
 ready(v,1200);v.seekable={length:0};s.apply();assert.equal(v.currentTime,0);assert.equal(s.pending(),true);
 ready(v,1200);s.apply();assert.equal(v.currentTime,321);assert.equal(s.pending(),false);
 s.playing();v.currentTime=350;s.dispose();assert.deepEqual(writes,[[350,1200,false]]);
});
test('seek must be confirmed before old progress can be overwritten',()=>{
 const v=media(1200);ready(v);let p=0,requested=0;
 Object.defineProperty(v,'currentTime',{get:()=>p,set:n=>{requested=n;v.seeking=true;}});
 const {s,writes}=session(v,{position:300});s.apply();assert.equal(requested,300);s.playing();s.save(true);assert.equal(writes.length,0);
 p=300;v.seeking=false;s.apply();assert.equal(s.pending(),false);p=310;s.dispose();assert.deepEqual(writes,[[310,1200,false]]);
});
test('retry checkpoints the current item, ignores reset zero, and restores in next engine',()=>{
 const v=media(1200);ready(v);const {s,writes}=session(v,{position:100});s.apply();s.playing();v.currentTime=240;
 s.resetSource();assert.deepEqual(writes,[[240,1200,false]]);v.currentTime=0;v.duration=NaN;v.readyState=0;s.tick();assert.equal(writes.length,1);
 ready(v);s.apply();assert.equal(v.currentTime,240);s.playing();v.currentTime=260;s.dispose();assert.deepEqual(writes.at(-1),[260,1200,false]);
});
test('close or error before successful resume leaves saved point untouched',()=>{
 const v=media(600);ready(v,600);v.seekable={length:0};
 const {s,writes}=session(v,{position:200});s.playing();v.currentTime=10;s.tick();s.resetSource();s.dispose();assert.deepEqual(writes,[]);
});
test('different shorter media never silently replaces out-of-range checkpoint',()=>{
 const v=media(60);ready(v,60);const {s,writes}=session(v,{position:300});s.playing();v.currentTime=8;s.tick();s.dispose();assert.deepEqual(writes,[]);
});
test('restart is explicit and a backward seek persists the lower position',()=>{
 const v=media();ready(v);const {s,writes}=session(v,{position:800},{restart:true});s.apply();assert.equal(v.currentTime,0);
 s.playing();v.currentTime=25;s.save(true);assert.equal(s.manualSeek(0),true);s.dispose();assert.deepEqual(writes,[[25,1200,false],[0,1200,false]]);
});
test('end removes the title from resume and duplicate events cannot rewrite it',()=>{
 const v=media();ready(v);const {s,writes}=session(v,{});s.playing();v.currentTime=1200;
 assert.equal(s.ended(),true);assert.equal(s.ended(),false);s.dispose();assert.deepEqual(writes,[[0,1200,true]]);
});
test('progress throttled to five seconds, forced save works on pause or exit',()=>{
 let clock=10000;const v=media();ready(v);const {s,writes}=session(v,{}, {now:()=>clock});s.playing();v.currentTime=10;s.tick();
 clock=11000;v.currentTime=11;s.tick();assert.equal(writes.length,1);s.save(true);assert.equal(writes.length,2);
 clock=16000;v.currentTime=16;s.tick();assert.equal(writes.length,3);
});
test('cannot seek to a non-seekable position or a source of unknown duration',()=>{
 const v=media(Infinity);assert.equal(V.seek(v,10),false);ready(v);v.seekable={length:1,start:()=>100,end:()=>200};assert.equal(V.seek(v,10),false);assert.equal(V.seek(v,150),true);
});
