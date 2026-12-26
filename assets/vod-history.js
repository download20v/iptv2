/* Local VOD history and playback checkpoint lifecycle. No stream URLs or credentials. */
(function(root,factory){
  if(typeof module==='object'&&module.exports)module.exports=factory();
  else root.LumiaVod=factory();
})(typeof window!=='undefined'?window:this,function(){
  'use strict';
  var MIN_POSITION=5, MAX_ENTRIES=1500;
  function number(value){return typeof value==='number'&&isFinite(value)&&value>=0?value:0;}
  function duration(value){return number(value)>0?value:0;}
  function key(playlistId,item){return JSON.stringify([playlistId,item.type,item.name,item.category]);}
  function entry(history,playlistId,item){return history[key(playlistId,item)]||{};}
  function resumable(h){return !!h&&!h.finished&&number(h.position)>=MIN_POSITION;}
  function time(seconds){
    var s=Math.floor(number(seconds)), h=Math.floor(s/3600), m=Math.floor(s%3600/60), r=s%60;
    return (h?h+':':'')+(h&&m<10?'0':'')+m+':'+(r<10?'0':'')+r;
  }
  function percent(h){var d=duration(h&&h.duration);return d?Math.max(0,Math.min(100,100*number(h.position)/d)):0;}
  function episodeInfo(title){
    var match=/^(.*?)\s*(?:\bS(\d{1,3})\s*[-_. ]?\s*E(\d{1,4})\b|\b(\d{1,3})x(\d{1,4})\b)(?:\s*.*)?$/i.exec(String(title||''));
    if(!match||!match[1].trim())return null;
    return {name:match[1].replace(/[\s._-]+$/,'').trim(),season:Number(match[2]||match[4]),episode:Number(match[3]||match[5])};
  }
  function groupKey(name,category){return JSON.stringify([String(name).trim().toLowerCase(),String(category||'').trim().toUpperCase()]);}
  function index(history,playlistId){
    var series=Object.create(null);
    Object.keys(history).forEach(function(k){
      var parts;try{parts=JSON.parse(k);}catch(_){return;}
      if(!Array.isArray(parts)||parts[0]!==playlistId||parts[1]!=='series'||!resumable(history[k]))return;
      var info=episodeInfo(parts[2]);if(!info)return;
      var id=groupKey(info.name,parts[3]), value=history[k];
      if(!series[id]||number(value.at)>number(series[id].entry.at))series[id]={entry:value,name:parts[2],category:parts[3]};
    });
    return series;
  }
  function catalogEntry(history,playlistId,item,seriesIndex,episodes){
    if(Array.isArray(episodes)){
      var best=null;
      episodes.forEach(function(ep){
        var h=entry(history,playlistId,ep);
        if(resumable(h)&&(!best||number(h.at)>number(best.entry.at)))best={entry:h,name:ep.name,category:ep.category};
      });
      return best;
    }
    return seriesIndex[groupKey(item.name,item.category)]||null;
  }
  function load(storage){
    try{var parsed=JSON.parse(storage.getItem('galax_history')||'{}');return parsed&&typeof parsed==='object'&&!Array.isArray(parsed)?parsed:{};}catch(_){return {};}
  }
  function update(history,storage,playlistId,item,position,total,finished,at){
    var k=key(playlistId,item),old=history[k]||{},live=item.type==='canais';
    var h={at:at===undefined?Date.now():at,position:live||finished?0:number(position),finished:!!finished};
    if(live){h.channelId=item.id;h.channelNumber=item.number;}
    else if(duration(total)||duration(old.duration))h.duration=duration(total)||duration(old.duration);
    history[k]=h;
    var keys=Object.keys(history);
    if(keys.length>MAX_ENTRIES)keys.sort(function(a,b){return number(history[a]&&history[a].at)-number(history[b]&&history[b].at);}).slice(0,keys.length-MAX_ENTRIES).forEach(function(k){delete history[k];});
    try{storage.setItem('galax_history',JSON.stringify(history));return true;}catch(_){return false;}
  }
  function seekable(video,target){
    if(!duration(video.duration)||!isFinite(target)||target<0||target>video.duration)return false;
    try{for(var i=0;i<video.seekable.length;i++){if(target>=video.seekable.start(i)-.05&&target<=video.seekable.end(i)+.05)return true;}}catch(_){}
    return false;
  }
  function seek(video,target){
    var d=duration(video.duration);if(!d)return false;
    var t=Math.max(0,Math.min(d,target));if(!seekable(video,t))return false;
    try{video.currentTime=t;return true;}catch(_){return false;}
  }
  /* Keep the saved checkpoint until a seek is actually applied. Retrying an
     engine or closing while loading must never overwrite it with zero. */
  function createSession(video,saved,write,options){
    options=options||{};
    var target=!options.restart&&resumable(saved)?number(saved.position):null;
    var pending=target!==null,attempted=false,played=false,complete=false,disposed=false;
    var lastSaved=0,lastPosition=null, lastDuration=0;
    var report=options.report||function(){};
    var now=options.now||Date.now;
    function apply(){
      if(disposed||complete||!pending||!duration(video.duration))return;
      if(target>=video.duration){
        // Different/shorter version: leave the old history intact until
        // the viewer explicitly starts from the beginning.
        report('Posição salva fora da duração deste vídeo. Use Recomeçar.');
        return;
      }
      if(attempted&&video.seeking)return;
      if(attempted&&Math.abs(video.currentTime-target)<1.5){
        pending=false;lastPosition=target;lastDuration=video.duration;report('Retomado em '+time(target));return;
      }
      if(seekable(video,target)&&seek(video,target)){
        attempted=true;
        if(!video.seeking&&Math.abs(video.currentTime-target)<1.5){pending=false;lastPosition=target;lastDuration=video.duration;report('Retomado em '+time(target));}
      }
    }
    function save(force){
      if(disposed||complete||pending||!played||video.seeking||video.readyState<1||!duration(video.duration))return false;
      var p=number(video.currentTime);
      if(p<MIN_POSITION&&lastPosition===null&&!resumable(saved))return false;
      if(!force&&now()-lastSaved<5000)return false;
      if(p===lastPosition&&video.duration===lastDuration)return false;
      lastPosition=p;lastDuration=video.duration;lastSaved=now();write(p,lastDuration,false);return true;
    }
    function playing(){if(disposed)return;played=true;apply();}
    function tick(){apply();if(pending&&played&&number(video.currentTime)>MIN_POSITION&&!attempted)report('Aguardando suporte para retomar em '+time(target));save(false);}
    function resetSource(){
      if(disposed||complete)return;
      save(true);
      if(!pending&&lastPosition!==null){target=lastPosition;pending=target>0;}
      played=false;attempted=false;
    }
    function manualSeek(t){
      if(disposed||!seek(video,t))return false;
      target=null;pending=false;attempted=false;complete=false;
      // A deliberate seek is allowed to reduce the saved position.
      if(played&&!video.seeking)save(true);
      return true;
    }
    function ended(){
      if(disposed||complete||pending||!played)return false;
      complete=true;write(0,duration(video.duration),true);return true;
    }
    function dispose(){if(disposed)return;save(true);disposed=true;}
    return {apply:apply,playing:playing,tick:tick,save:save,resetSource:resetSource,manualSeek:manualSeek,ended:ended,dispose:dispose,pending:function(){return pending;}};
  }
  return {key:key,entry:entry,resumable:resumable,time:time,percent:percent,episodeInfo:episodeInfo,groupKey:groupKey,index:index,catalogEntry:catalogEntry,load:load,update:update,seekable:seekable,seek:seek,createSession:createSession};
});
