/* ES5: viewport adaptation without relying on CSS math or device model. */
(function(root, win){
  function update(){
    var w=root.clientWidth||win.innerWidth||1280, h=win.innerHeight||root.clientHeight||720;
    var tv=root.getAttribute('data-tv-device')==='true';
    var large=w>=901&&h>=500;
    root.style.fontSize=large?Math.max(14,Math.min(96,w/80,h/45))+'px':'';
    root.setAttribute('data-layout',large?'wide':(w<=700?'compact':'medium'));
    root.setAttribute('data-short',h<=500?'true':'false');
    root.setAttribute('data-legacy-grid',win.CSS&&win.CSS.supports&&win.CSS.supports('display','grid')?'false':'true');
    root.setAttribute('data-legacy-ratio',win.CSS&&win.CSS.supports&&win.CSS.supports('aspect-ratio','16 / 9')?'false':'true');
    if(document.body){document.body.style.height=h+'px';}
    var footer=document.getElementById('app-footer'), overlay=document.getElementById('video-player-overlay');
    if(footer&&overlay)overlay.style.bottom=footer.getBoundingClientRect().height+'px';
    var bar=document.getElementById('player-top-bar'), options=document.getElementById('player-options');
    if(bar&&options&&bar.offsetHeight){options.style.top=bar.offsetHeight+'px';options.style.maxHeight=Math.max(0,h-(footer?footer.offsetHeight:0)-bar.offsetHeight-8)+'px';}
  }
  var pending;
  function schedule(){win.clearTimeout(pending);pending=win.setTimeout(update,60);}
  win.addEventListener('resize',schedule);win.addEventListener('orientationchange',schedule);
  document.addEventListener('DOMContentLoaded',function(){update();if(win.ResizeObserver){var observer=new win.ResizeObserver(schedule);['app-footer','player-top-bar'].forEach(function(id){var el=document.getElementById(id);if(el)observer.observe(el);});}});
  update();
})(document.documentElement,window);
