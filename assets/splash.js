
    (function(){var shown=Date.now(),ended=false,timer;
      window.finishLumiaSplash=function(){if(ended)return;ended=true;clearTimeout(timer);setTimeout(function(){var el=document.getElementById('lumia-splash');if(!el)return;el.classList.add('lumia-leave');setTimeout(function(){if(el.parentNode)el.parentNode.removeChild(el);},350);},Math.max(0,1800-(Date.now()-shown)));};
      timer=setTimeout(window.finishLumiaSplash,7000);
    })();
  