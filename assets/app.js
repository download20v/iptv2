
    const MOVIES_CATEGORIES = [
      { id: 'Continue assistindo', label: 'Continuar assistindo', hasArrow: false },
      { id: 'Favoritos', label: 'Favoritos', hasArrow: false },
      { id: 'Todos', label: 'Todos', hasArrow: false },
      { id: 'Adicionado recentemente', label: 'Adicionado recentemente', hasArrow: false },
      { id: 'Lançamentos', label: 'Lançamentos', hasArrow: true },
      { id: 'Cinema', label: 'Cinema', hasArrow: true },
      { id: '4K', label: '4K', hasArrow: true },
      { id: 'Ação', label: 'Ação', hasArrow: true },
      { id: 'Crime', label: 'Crime', hasArrow: true },
      { id: 'Drama', label: 'Drama', hasArrow: true }
    ];

    const SERIES_CATEGORIES = [
      { id: 'Continue assistindo', label: 'Continuar assistindo', hasArrow: false },
      { id: 'Favoritos', label: 'Favoritos', hasArrow: false },
      { id: 'Todos', label: 'Todos', hasArrow: false },
      { id: 'Adicionado recentemente', label: 'Adicionado recentemente', hasArrow: false },
      { id: 'Dorama', label: 'Dorama', hasArrow: true },
      { id: 'Turcas', label: 'Turcas', hasArrow: true },
      { id: 'Novelas', label: 'Novelas', hasArrow: true },
      { id: 'Netflix', label: 'Netflix', hasArrow: true },
      { id: 'Globoplay', label: 'Globoplay', hasArrow: true },
      { id: 'Amazon Prime Video', label: 'Amazon Prime Video', hasArrow: true }
    ];

    // Classifica itens VOD usando grupo, título e caminho real do stream (Xtream Codes).
    function detectPlaylistItemType(group='',title='',url='',logo='',previous=''){
      const normalize=v=>String(v||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
      const g=normalize(group),t=normalize(title);
      // Inspect pathname, never credentials or arbitrary query text as category labels.
      const raw=String(url||''),parts=/^https?:\/\/([^/?#]+)(\/[^?#]*)?(?:\?([^#]*))?/i.exec(raw),path=normalize(parts?.[2]||'');
      const host=(parts?.[1]||'').toLowerCase(),query=parts?.[3]||'';
      const ownProxy=host==='galaxstream-xc-proxy.onrender.com'&&/^\/(?:stream|series)\/[a-f0-9]{48}\/[a-f0-9]{48}$/.test(path);
      if(ownProxy){const kind=query.match(/(?:^|&)kind=(canais|filmes|series)(?:&|$)/);if(kind)return kind[1];}
      // XC route is immediately before user/password/stream ID, even with a base path.
      const route=path.match(/\/(live|series|serie|tvshows?|movie|movies|filmes?|vod)\/[^/]+\/[^/]+\/[^/]+\/?$/);
      if(route){if(route[1]==='live')return 'canais';return /^(series|serie|tvshows?)$/.test(route[1])?'series':'filmes';}
      // A conventional live path overrides category/title heuristics.
      if(/\/(?:live|channels?|canais)\//.test(path))return 'canais';
      if(/\/(?:series|serie|tvshows?)\//.test(path))return 'series';
      if(/\/(?:movie|movies|filmes?|vod)\//.test(path))return 'filmes';
      const episode=/\bs\d{1,3}\s*[-_. ]?\s*e\d{1,4}\b|\b\d{1,2}x\d{1,3}\b|\btemporada\s*\d+|\b(?:episodio|episode|ep)\s*\.?\s*\d+/i.test(t);
      const nonstop=/(?:^|[^a-z0-9])24\s*(?:h(?:oras?|ours?)?|\/\s*7|x\s*7)(?=$|[^a-z0-9])/i;
      const liveGroup=nonstop.test(g)||/\b(?:tv\s+ao\s+vivo|canais?\s+ao\s+vivo|live\s+tv|canais?|ao\s+vivo)\b/.test(g);
      const liveTitle=/\b(?:ao\s+vivo|live\s+tv|canal\s+24)\b/.test(t)||nonstop.test(t)&&!episode&&!/^\s*24\s*horas?\s*$/.test(t);
      const logoPath=normalize(String(logo||'').split(/[?#]/)[0].split('/').pop()||'').replace(/[_-]/g,' ');
      const liveLogo=nonstop.test(logoPath)&&!episode;
      if(liveGroup||liveTitle||liveLogo)return 'canais';
      if(episode)return 'series';
      // TS and extensionless numeric XC live URLs are useful evidence when metadata is ambiguous.
      if(/\.ts$/.test(path)||/^(?:\/[^/]+){2}\/\d+$/.test(path))return 'canais';
      if(/\b(?:serie|series|novela|novelas|dorama|doramas|turca|turcas|tv show|tvshow|temporada|episodio|anime|animes)\b/.test(g))return 'series';
      if(/\b(?:filme|filmes|movie|movies|cinema|lancamento|lancamentos|longa metragem)\b/.test(g))return 'filmes';
      if(['canais','filmes','series'].includes(previous))return previous;
      return 'canais';
    }
    function repairSavedCatalogTypes(items){
      let changed=0;
      for(const item of items||[]){if(!item||!['canais','filmes','series'].includes(item.type))continue;
        const type=detectPlaylistItemType(item.category,item.name,item.url,item.logo,item.type);
        if(type!==item.type){item.type=type;changed++;}
      }
      return changed;
    }

    // =========================================================================
    // 2. PARSER M3U/M3U8 COMPLETO + CARREGAMENTO COM MÚLTIPLOS PROXIES CORS
    // =========================================================================
    const M3U_MAX_ITEMS = 100000, M3U_MAX_BYTES = 24 * 1024 * 1024;
    function m3uTitleSeparator(line){let quote='';for(let i=0;i<line.length;i++){const c=line[i];if(quote){if(c===quote)quote='';}else if(c==='"'||c==="'")quote=c;else if(c===',')return i;}return -1;}
    function m3uAttributes(meta){const attrs=Object.create(null);const re=/(?:^|\s)([\w-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s]+))/g;let m;while((m=re.exec(meta)))attrs[m[1].toLowerCase()]=m[2]??m[3]??m[4];return attrs;}
    function isHlsCatalogText(text){const hls=/(?:^|[\r\n])\s*#EXT-X-(?:STREAM-INF|I-FRAME-STREAM-INF|TARGETDURATION|MEDIA-SEQUENCE|ENDLIST|PLAYLIST-TYPE|PART|MAP|KEY)(?=[:\s]|$)/i.test(text);const iptv=/(?:^|[\r\n])\s*#EXTINF:\s*(?:-1|0)(?=[\s,])|(?:^|[\r\n])\s*#EXTINF:[^\r\n]*(?:tvg-id|tvg-name|group-title)\s*=/i.test(text);return hls&&!iptv;}
    function catalogAddedTimestamp(value){
      if(value==null||value==='')return 0;
      const raw=String(value).trim();if(!raw)return 0;
      const n=/^\d{10,13}$/.test(raw)?Number(raw)*(raw.length===10?1000:1):/^\d{4}-\d{2}-\d{2}/.test(raw)?Date.parse(raw):0;
      return Number.isFinite(n)&&n>0&&n<=Date.now()+86400000?n:0;
    }
    function catalogAddedFromMeta(line){const m=line.match(/(?:^|\s)(?:added|added-at|added_at|date-added|tvg-added)="([^"]*)"/i);return catalogAddedTimestamp(m?.[1]);}
    // Um único parser para texto, resposta incremental e sincronização.
    // Nunca devolve sucesso parcial: limites e entradas incompletas são erros.
    function createM3UParser(maxItems=M3U_MAX_ITEMS){
      const items=[];let pending=null,lineIndex=0,sawContent=false,iptv=false,hls=false;
      function consume(raw){
        const line=raw.trim().replace(/^\uFEFF/,'');lineIndex++;
        if(!line)return;
        if(line.length>1024*1024)throw Error('Linha M3U excessivamente grande; arquivo inválido.');
        if(!sawContent){sawContent=true;if(/^(?:<|\{|\[)/.test(line))throw Error('O servidor retornou uma página ou resposta inválida, não uma lista M3U.');}
        if(/^#EXTM3U\b/i.test(line))return;
        if(/^#EXT-X-(?:STREAM-INF|I-FRAME-STREAM-INF|TARGETDURATION|MEDIA-SEQUENCE|ENDLIST|PLAYLIST-TYPE|PART|MAP|KEY)(?=[:\s]|$)/i.test(line))hls=true;
        if(/^#EXTINF:/i.test(line)){
          if(pending)throw Error('Lista M3U incompleta: item sem URL.');
          const comma=m3uTitleSeparator(line),meta=comma<0?line:line.slice(0,comma),attrs=m3uAttributes(meta);
          const title=(comma<0?'':line.slice(comma+1).trim())||attrs['tvg-name']||'Canal '+(items.length+1);
          const group=(attrs['group-title']||'ABERTOS').trim().toUpperCase()||'ABERTOS';
          if(/^#EXTINF:\s*(?:-1|0)(?=[\s,])/i.test(line)||attrs['tvg-id']!==undefined||attrs['tvg-name']!==undefined||attrs['group-title']!==undefined)iptv=true;
          pending={id:(attrs['tvg-id']?attrs['tvg-id']+'-':'m3u-')+lineIndex+'-'+Math.random().toString(36).slice(2,6),
            type:detectPlaylistItemType(group,title),number:attrs['tvg-number']||String(100+items.length).padStart(3,'0'),
            category:group,subCategories:['Todos',group],name:title,year:'',rating:'',seasons:1,recent:false,favorite:false,continueWatching:false,
            logo:attrs['tvg-logo']||'https://placehold.co/160x160/4c1d95/ffffff?text='+encodeURIComponent(title.slice(0,10)),
            addedAt:catalogAddedFromMeta(meta),tvgId:attrs['tvg-id']||'',epg:[]};
          return;
        }
        if(/^#EXTGRP:/i.test(line)&&pending){const group=line.slice(8).trim().toUpperCase();if(group&&pending.category==='ABERTOS'){pending.category=group;pending.subCategories=['Todos',group];}return;}
        if(line.startsWith('#'))return;
        // O proxy resolve URLs relativas; listas inline precisam conter URLs absolutas.
        let u;try{u=new URL(line);}catch(_){}
        if(!u||!/^https?:\/\//i.test(line)||u.username||u.password||u.hash)throw Error('Lista M3U contém URL não reconhecida ou não permitida.');
        if(items.length>=maxItems)throw Error('Lista excede o limite de '+maxItems+' itens; nenhuma importação parcial foi salva.');
        let item=pending;
        if(!item)item={id:'m3u-direct-'+lineIndex,type:'canais',number:String(200+items.length),category:'ABERTOS',subCategories:['Todos','ABERTOS'],name:'Stream M3U #'+(items.length+1),logo:'https://placehold.co/160x160/312e81/ffffff?text=LIVE',epg:[]};
        item.url=line;item.type=detectPlaylistItemType(item.category,item.name,line,item.logo,item.type);items.push(item);pending=null;
      }
      function finish(){
        if(hls&&!iptv)throw Error('A resposta é um manifesto HLS, não um catálogo M3U; informe a URL do catálogo completo.');
        if(pending)throw Error('Lista M3U incompleta: item sem URL.');
        if(!items.length)throw Error('A resposta chegou, mas não contém itens M3U reconhecíveis.');
        return items;
      }
      return {consume,finish};
    }
    function parseM3UText(rawText,maxItems=M3U_MAX_ITEMS){
      if(typeof rawText!=='string'||!rawText.trim())throw Error('Lista M3U vazia.');
      if(rawText.length>M3U_MAX_BYTES||typeof TextEncoder!=='undefined'&&new TextEncoder().encode(rawText).byteLength>M3U_MAX_BYTES)throw Error('Lista excede 24 MiB; nenhuma importação parcial foi salva.');
      const parser=createM3UParser(maxItems);
      for(const line of rawText.split(/\r\n|\n|\r/))parser.consume(line);
      return parser.finish();
    }
    async function parseM3UResponse(response,maxItems=M3U_MAX_ITEMS){
      if(!response||!response.ok)throw Error('O servidor não disponibilizou a transmissão da lista.');
      if(!response.body||!response.body.getReader||typeof TextDecoder==='undefined')return parseM3UText(await response.text(),maxItems);
      const reader=response.body.getReader(),decoder=new TextDecoder('utf-8'),parser=createM3UParser(maxItems);
      let buffer='',bytes=0;
      try{
        for(;;){const {value,done}=await reader.read();if(done)break;bytes+=value.byteLength;
          if(bytes>M3U_MAX_BYTES)throw Error('Lista excede 24 MiB; nenhuma importação parcial foi salva.');
          buffer+=decoder.decode(value,{stream:true});const lines=buffer.split(/\r\n|\n|\r/);buffer=lines.pop();
          for(const line of lines)parser.consume(line);
          if(buffer.length>1024*1024)throw Error('Linha M3U excessivamente grande; arquivo inválido.');
        }
        buffer+=decoder.decode();if(buffer)parser.consume(buffer);
        return parser.finish();
      }finally{try{await reader.cancel();}catch(_){}}
    }
    // O proxy informa quantos itens gerou; uma lista parcial não substitui a anterior.
    function parseCompleteProxyCatalog(data){
      if(!data||!data.playlist)throw Error('Catálogo indisponível.');
      if(data.limited||data.warnings?.length||data.skipped>0)throw Error('Catálogo parcial: o fornecedor não disponibilizou todos os itens. A lista anterior foi preservada.');
      const items=parseM3UText(data.playlist);
      if(!Number.isSafeInteger(data.itemCount)||items.length!==data.itemCount)throw Error('Contagem divergente entre servidor e aplicativo. A lista não foi salva.');
      return items;
    }
    function importedCatalogSummary(items){const c=playlistCounts({items});return c.total+' itens: '+c.canais+' canais, '+c.filmes+' filmes e '+c.series+' séries'+(c.total===1?' (confira se a fonte contém apenas um item)':'');}
    async function fetchWithTimeout(url, timeoutMs = 8000) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const res = await fetch(url, { signal: controller.signal });
        clearTimeout(timer);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const body = await res.text();
        clearTimeout(timer);
        return body;
      } catch (err) {
        clearTimeout(timer);
        throw err;
      }
    }

    // Busca a lista diretamente. Não encaminha URLs/credenciais IPTV a proxies públicos.
    // Se o servidor bloquear CORS, a solução correta é um proxy próprio com proteção SSRF.
    async function fetchM3UWithCorsFallback(targetUrl, onProgress) {
      if (onProgress) onProgress('Conectando diretamente ao servidor da lista…');
      const text = await fetchWithTimeout(targetUrl, 15000);
      if (!text || !(text.includes('#EXTM3U') || text.includes('#EXTINF') || /^https?:\/\//im.test(text))) {
        throw new Error('O servidor respondeu, mas não entregou M3U válida. Verifique usuário/senha, validade do acesso e formato do link.');
      }
      return text;
    }

    // =========================================================================
    // 3. ESTADO GLOBAL DO APLICATIVO LumiaPlay
    // =========================================================================

    let appState = {
      deviceKey: localStorage.getItem('galax_device_key') || '',
      macAddress: localStorage.getItem('galax_mac_address') || '',
      webPortal: 'Portal LumiaPlay',
      licenseStatus: 'Não verificado',
      activePlaylistId: null,
      playlists: [],
      showMatches: false
    };

    // Cada instalação recebe um ID virtual local (não é o MAC físico) e uma chave própria.
    // Browsers de Smart TV, celular e desktop não expõem o MAC físico por segurança.
    if (!appState.macAddress && window.crypto && crypto.getRandomValues) {
      const idBytes = new Uint8Array(6); crypto.getRandomValues(idBytes); idBytes[0] = 0x02;
      appState.macAddress = Array.from(idBytes, b => b.toString(16).padStart(2, '0')).join(':').toUpperCase();
      localStorage.setItem('galax_mac_address', appState.macAddress);
    }
    if ((!appState.deviceKey || appState.deviceKey.length < 32) && window.crypto && crypto.getRandomValues) {
      const initialKeyBytes = new Uint8Array(32);
      crypto.getRandomValues(initialKeyBytes);
      appState.deviceKey = Array.from(initialKeyBytes, b => b.toString(16).padStart(2, '0')).join('');
      localStorage.setItem('galax_device_key', appState.deviceKey);
    }

    let currentScreen = 'home';
    let catalogType = 'canais';
    let selectedCategory = 'TODOS';
    let selectedEpgDay = '';
    let activeLiveChannelId = null;
    let isMiniMuted = false;
    let vodSearchQuery = '';
    let vodSearchTimer=null;
    let vodSortOrder = 'default';
    let selectedVodItem = null;
    let selectedSeason = 1;
    let addPlaylistMode = 'm3u'; // 'm3u' | 'xc'
    let portalTab = 'send'; // 'send' | 'lists' | 'license'

    let miniHls = null;
    let fullHls = null;
    let fullPlaylistQueue = [];
    let fullPlaylistIndex = 0;

    // =========================================================================
    // 4. UTILITÁRIOS E MOTOR DE VÍDEO (HTML5 + HLS.JS)
    // =========================================================================
    function showToast(msg, type = 'success') {
      const toast = document.getElementById('tv-toast');
      const text = document.getElementById('tv-toast-msg');
      const dot = document.getElementById('tv-toast-dot');
      text.textContent = msg;
      dot.className = `w-3 h-3 rounded-full ${
        type === 'error' ? 'bg-rose-500' : type === 'info' ? 'bg-sky-400' : 'bg-emerald-400 animate-pulse'
      }`;
      toast.classList.remove('opacity-0', '-translate-y-4');
      toast.classList.add('opacity-100', 'translate-y-0');
      clearTimeout(toast._t);
      toast._t = setTimeout(() => {
        toast.classList.remove('opacity-100', 'translate-y-0');
        toast.classList.add('opacity-0', '-translate-y-4');
      }, 3400);
    }

    function getActivePlaylist() {
      return appState.playlists.find(p => p.id === appState.activePlaylistId) || appState.playlists[0] || null;
    }

    let cloudSyncBusy=false, cloudRevision=null, cloudPollBusy=false, preferredCloudList=null, cloudFavoriteRecords=Object.create(null);
    async function syncActivePlaylist(automatic=false) {
      if(cloudSyncBusy)return;
      cloudSyncBusy=true;const ac=new AbortController(),timer=setTimeout(()=>ac.abort(),150000);
      try{
      const pl = getActivePlaylist();
      if (!appState.macAddress || !appState.deviceKey) {
        showToast('Identificação automática do dispositivo ainda não está pronta. Atualize o aplicativo e tente novamente.', 'error');
        if(!automatic)navigateTo('settings');
        return;
      }
      if(!automatic)showToast('Sincronizando listas da nuvem…', 'info');
      try {
        const response = await fetch('https://becjnlcjrodcznucnaeg.supabase.co/functions/v1/galaxstream-api/sync', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'apikey': 'sb_publishable_xKGmWjayJ1aYXhb1YK15Gw_vOJCnCpN' },
          body: JSON.stringify({ mac_address: appState.macAddress, device_key: appState.deviceKey }),signal:ac.signal
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok || !data.success) throw new Error(data.message || 'Sincronização indisponível.');
        if(!Array.isArray(data.playlists))throw Error('Resposta de sincronização inválida');
        const remoteIds=new Set(data.playlists.map(p=>'cloud-'+p.id));
        const previousCount=appState.playlists.length;
        appState.playlists=appState.playlists.filter(p=>!p.id.startsWith('cloud-')||remoteIds.has(p.id));
        const removed=previousCount-appState.playlists.length;
        if(!appState.playlists.some(p=>p.id===appState.activePlaylistId))appState.activePlaylistId=appState.playlists[0]?.id||null;
        let imported = 0, failed=0;
        for (const remote of data.playlists) {
          const cached=appState.playlists.find(p=>p.id==='cloud-'+remote.id);
          if(automatic&&Number(data.revision)===cloudRevision&&cached&&cached.url===remote.payload&&cached.type===remote.type){cached.name=remote.name||cached.name;imported++;continue;}
          try{
          if (!remote.payload){failed++;continue;}
          let items;
          if (remote.payload.startsWith('#GALAXSTREAM_SOURCE:')) {
            const streamed = await fetch('https://becjnlcjrodcznucnaeg.supabase.co/functions/v1/galaxstream-api/playlists/stream', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', 'apikey': 'sb_publishable_xKGmWjayJ1aYXhb1YK15Gw_vOJCnCpN' },
              body: JSON.stringify({ mac_address: appState.macAddress, device_key: appState.deviceKey, playlist_id: String(remote.id) }),signal:ac.signal
            });
            if (!streamed.ok) throw new Error('Falha ao transmitir a lista: ' + (await streamed.text()).slice(0, 180));
            items = await parseM3UResponse(streamed, 100000);
          } else {
            const raw = /^\s*#EXTM3U/i.test(remote.payload) || /^\s*#EXTINF:/im.test(remote.payload)
              ? remote.payload
              : null;
            items = raw===null ? await importPlaybackSource(remote.payload,undefined,ac.signal) : parseM3UText(raw);
          }
          if (!items.length){failed++;continue;}
          const id = 'cloud-' + remote.id;
          playbackImports.delete('cloud-session:'+id);
          const existing = appState.playlists.findIndex(x => x.id === id);
          LumiaRecovery.applyFavorites(items,cached?LumiaRecovery.favorites(cached.items):cloudFavoriteRecords[id]);
          const cloudPlaylist = { id, name: remote.name || 'Lista sincronizada', type: remote.type || 'm3u', url: remote.payload, items };
          if (existing >= 0) appState.playlists[existing] = cloudPlaylist;
          else appState.playlists.unshift(cloudPlaylist);
          imported++;
          }catch(error){failed++;console.warn('Falha ao importar lista remota',error.message);}
        }
        const complete=data.playlists.every(p=>appState.playlists.some(x=>x.id==='cloud-'+p.id&&x.url===p.payload));
        if(complete&&!failed)cloudRevision=Number(data.revision);
        for(const id of Object.keys(cloudFavoriteRecords))if(!remoteIds.has(id))delete cloudFavoriteRecords[id];
        if (imported||removed) {
          if(preferredCloudList&&appState.playlists.some(x=>x.id===preferredCloudList)){appState.activePlaylistId=preferredCloudList;preferredCloudList=null;}
          if(!appState.activePlaylistId)appState.activePlaylistId=appState.playlists[0]?.id||null;
          if(['home','lists'].includes(currentScreen)&&document.getElementById('video-player-overlay').classList.contains('hidden'))navigateTo(currentScreen);
          else if(!pl&&currentScreen==='catalog'&&document.getElementById('video-player-overlay').classList.contains('hidden'))navigateTo('catalog',{catalogType});
          await persistImportedLists();
          if(!automatic)showToast(`${imported} lista(s) sincronizada(s); ${removed} removida(s).`);
        } else {
          if(!automatic)showToast(failed?'Falha ao carregar lista da nuvem. Catálogo anterior preservado.':'Conectado à nuvem. Nenhuma lista remota encontrada.',failed?'error':'info');
        }
      } catch (err) {
        console.warn('Sincronização remota indisponível:', err);
        if(!automatic)showToast('Não foi possível sincronizar com a nuvem: ' + err.message, 'error');
      }
      }finally{clearTimeout(timer);cloudSyncBusy=false;}
    }
    async function pollCloudRevision(){
      if(cloudPollBusy||cloudSyncBusy||document.hidden||!appState.macAddress||!appState.deviceKey||!['home','lists','add-playlist'].includes(currentScreen)||!document.getElementById('video-player-overlay').classList.contains('hidden'))return;
      cloudPollBusy=true;
      try{const r=await fetch('https://becjnlcjrodcznucnaeg.supabase.co/functions/v1/galaxstream-api/portal/revision',{method:'POST',headers:{'Content-Type':'application/json','apikey':'sb_publishable_xKGmWjayJ1aYXhb1YK15Gw_vOJCnCpN'},body:JSON.stringify({mac_address:appState.macAddress,device_key:appState.deviceKey})});const d=await r.json();if(r.ok&&d.success&&Number.isFinite(Number(d.revision))&&Number(d.revision)!==cloudRevision)await syncActivePlaylist(true);}catch(_){}finally{cloudPollBusy=false;}
    }

    const playbackImports = new Map();
    const temporaryPlaylistSources = new Map();
    let refreshingPlaylistId=null;
    function beginPlaylistRefresh(index){const pl=appState.playlists[index];if(!pl||pl.id.startsWith('cloud-')||pl.id==='pl-demo-m3u')return;refreshingPlaylistId=pl.id;addPlaylistMode=pl.type==='xc'?'xc':'m3u';navigateTo('add-playlist');const name=document.getElementById('new-pl-name');if(name)name.value=pl.name;}
    function preferredXcOutput(){return tvPrefs.streamFormat==='ts'?'mpegts':'m3u8';}
    function streamFormatHint(raw){try{const u=new URL(raw),p=u.pathname.toLowerCase(),f=(u.searchParams.get('format')||u.searchParams.get('output')||'').toLowerCase();if(/\.m3u8?$/.test(p)||['hls','m3u8'].includes(f))return 'hls';if(/\.mpd$/.test(p)||f==='mpd')return 'dash';if(/\.flv$/.test(p)||f==='flv')return 'flv';if(/\.(mp4|m4v|mkv|webm|mov|avi|mp3|aac|m4a|ogg|ogv)$/.test(p)||['mp4','m4v','mkv','webm','mov','avi','mp3','aac','m4a','ogg','ogv'].includes(f))return 'file';if(/\.ts$/.test(p)||['ts','mpegts'].includes(f)||/\/live\/[^/]+\/[^/]+\/\d+$/.test(p))return 'ts';}catch(_){}return 'auto';}
    function streamEngineOrder(hint,mode,preference,supported){if(mode==='native')return ['native'];let order=hint==='dash'?['dash','native']:hint==='file'?['native']:hint==='hls'?(supported.nativeHls?['native','hls','ts']:['hls','native','ts']):hint==='ts'||hint==='flv'?['ts','native','hls']:['hls','ts','native'];if(hint==='auto'&&['hls','ts'].includes(preference))order=[preference,...order.filter(x=>x!==preference)];return order.filter(x=>x==='native'||!!supported[x]);}
    function importHttpError(status){const e=Error('Fornecedor retornou HTTP '+status);e.status=status;return e;}
    function directCatalogText(raw,base){if(!/^\s*\uFEFF?#EXTM3U/i.test(raw))throw Error('Lista M3U inválida');if(isHlsCatalogText(raw))return '#EXTM3U\n#EXTINF:-1,Transmissão HLS\n'+base;let skipped=0;const lines=raw.split(/\r?\n/).map(line=>{const v=line.trim();if(!v||v.startsWith('#'))return line;try{const u=new URL(v,base);if(u.protocol==='https:'&&!u.username&&!u.password&&!u.hash)return u.href;}catch(_){}skipped++;return '# URL omitida';});return {text:lines.join('\n'),skipped};}
    async function importDirectHttps(rawUrl){const u=new URL(rawUrl);if(u.protocol!=='https:'||u.username||u.password||u.hash)throw Error('A conexão direta requer uma URL HTTPS válida autorizada pelo fornecedor.');const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),60000);try{const response=await fetch(u.href,{mode:'cors',credentials:'omit',redirect:'error',cache:'no-store',referrerPolicy:'no-referrer',signal:controller.signal});if(!response.ok)throw importHttpError(response.status);const max=24*1024*1024;if(Number(response.headers.get('content-length'))>max)throw Error('Lista direta excede o limite de 24 MB.');let raw;if(response.body?.getReader){const reader=response.body.getReader(),decoder=new TextDecoder();let total=0;const chunks=[];for(;;){const {value,done}=await reader.read();if(done)break;total+=value.byteLength;if(total>max){await reader.cancel();throw Error('Lista direta excede o limite de 24 MB.');}chunks.push(decoder.decode(value,{stream:true}));}raw=chunks.join('')+decoder.decode();}else{raw=await response.text();if(raw.length>max)throw Error('Lista direta excede o limite de 24 MB.');}const result=directCatalogText(raw,response.url||u.href);if(result.skipped)throw Error('Lista contém URLs não permitidas na conexão direta.');const items=parseM3UText(typeof result==='string'?result:result.text);if(!items.length)throw Error('Nenhuma transmissão HTTPS válida na lista.');return {items,skipped:result.skipped||0};}catch(e){if(e.name==='AbortError')throw Error('Tempo de resposta da conexão direta excedido.');if(e instanceof TypeError)throw Error('Conexão direta indisponível: confira HTTPS, CORS e redirecionamentos com o fornecedor.');throw e;}finally{clearTimeout(timer);}}
    function authenticatedProxyFetch(url,options){
      const payload=JSON.parse(options.body||'{}');
      return fetch(url,{...options,referrerPolicy:'no-referrer',body:JSON.stringify({...payload,mac_address:appState.macAddress,device_key:appState.deviceKey})});
    }
    async function importPlaybackSource(source,output,signal,playlist) {
      if(source?.direct)return (await importDirectHttps(source.url)).items;
      const sealed=LumiaRecovery.validRef(source?.renewal),xc=source&&typeof source==='object'&&source.server;
      let payload=sealed?{renewal:source.renewal,...(output?{output}:{})}:xc?{...source,output:output||preferredXcOutput()}:{url:source};if(!sealed&&!xc&&output){const u=new URL(source);if(/\/get\.php$/i.test(u.pathname)&&['ts','mpegts','hls','m3u8'].includes(u.searchParams.get('output'))){u.searchParams.set('output',output);payload={url:u.href};}}
      const response = await authenticatedProxyFetch('https://galaxstream-xc-proxy.onrender.com/'+(sealed?'renew':xc?'xc':'m3u'), {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload),signal});
      const data=await response.json();
      if(!response.ok||!data.playlist)throw Error(data.error||'Falha ao atualizar transmissão (HTTP '+response.status+')');
      const items=parseCompleteProxyCatalog(data);
      if(playlist&&appState.playlists.includes(playlist)&&items.length){
        if(LumiaRecovery.validRef(data.renewal))playlist.renewal=data.renewal;
        LumiaRecovery.mergeUrls(playlist.items||[],items);await persistImportedLists();
      }
      return items;
    }
    function getPlaylistSource(pl){
      if(!pl||pl.direct)return null;
      const source=temporaryPlaylistSources.get(pl.id);
      if(source)return source;
      if(LumiaRecovery.validRef(pl.renewal))return {renewal:pl.renewal};
      if(typeof pl.url==='string'&&/^https?:\/\//i.test(pl.url)&&(pl.type!=='xc'||/get\.php/i.test(pl.url)))return pl.url;
      return null;
    }
    function renewPlaylistForPlayback(pl,output,force=false){
      const key=pl.id;let cached=playbackImports.get(key);
      if(cached&&(cached.pending||(!force&&cached.output===output&&Date.now()-cached.time<30*60000)))return cached.promise;
      const source=getPlaylistSource(pl);
      if(!source)return Promise.reject(Error('Sessão expirada. Use Renovar acesso no menu Listas.'));
      const ac=new AbortController(),timer=setTimeout(()=>ac.abort(),90000);
      cached={time:Date.now(),output,pending:true,promise:null};
      cached.promise=importPlaybackSource(source,output,ac.signal,pl).then(items=>{
        if(!items.length)throw Error('A lista atualizada está vazia. A lista salva foi preservada.');
        return items;
      }).catch(e=>{if(playbackImports.get(key)===cached)playbackImports.delete(key);throw e;}).finally(()=>{cached.pending=false;clearTimeout(timer);});
      playbackImports.set(key,cached);return cached.promise;
    }
    function attachStreamToVideo(videoEl, url, onReady, onError, item) {
      if(!videoEl)return null;
      if(!url){onError?.('Renove o acesso à lista para reproduzir.');return null;}
      const pl=getActivePlaylist();
      if(pl?.direct)return attachResolvedStream(videoEl,url,onReady,onError);
      if(item&&seriesEpisodeParents.has(item))return attachSeriesEpisodeStream(videoEl,item,pl,onReady,onError);
      const old=pl?.items?.find(x=>x===item||x.url===url);
      let parsed;try{parsed=new URL(url);}catch(_){return attachResolvedStream(videoEl,url,onReady,onError);}
      const activePlaylist=()=>getActivePlaylist()===pl;
      if(old&&pl.id.startsWith('cloud-')&&['http:','https:'].includes(parsed.protocol)&&parsed.origin!=='https://galaxstream-xc-proxy.onrender.com'){
        let stopped=false,engine=null,renewed=false,epoch=0;
        const key='cloud-session:'+pl.id,active=()=>!stopped&&videoEl.isConnected&&activePlaylist();
        const fail=e=>{if(active())onError?.(e.message||'Falha na sessão da nuvem');};
        const resolve=async(force=false)=>{
          let cached=playbackImports.get(key);
          if(!cached||(!cached.pending&&(force||Date.now()-cached.time>30*60000))){
            const ac=new AbortController(),timer=setTimeout(()=>ac.abort(),90000);
            cached={time:Date.now(),pending:true,promise:null};
            const record=cached;
            cached.promise=(async()=>{const response=await authenticatedProxyFetch('https://galaxstream-xc-proxy.onrender.com/cloud',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({playlist_id:pl.id.slice(6)}),signal:ac.signal});const data=await response.json().catch(()=>({}));if(!response.ok||!data.session||data.limited)throw Error(data.error||'Sessão da nuvem indisponível (HTTP '+response.status+')');return data.session;})().catch(e=>{if(playbackImports.get(key)===record)playbackImports.delete(key);throw e;}).finally(()=>{clearTimeout(timer);record.pending=false;});
            playbackImports.set(key,cached);
          }
          const session=await cached.promise;
          if(!active())return;
          const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(url.trim()));
          const hash=Array.from(new Uint8Array(digest),v=>v.toString(16).padStart(2,'0')).join('').slice(0,48);
          const hint=streamFormatHint(url);const format=hint==='hls'?'m3u8':hint==='dash'?'mpd':hint==='ts'?'mpegts':hint==='file'?((parsed.pathname.match(/\.([a-z0-9]+)$/i)||[])[1]||'mp4'):hint;
          if(!active())return;
          const token=++epoch;
          const address='https://galaxstream-xc-proxy.onrender.com/stream/'+session+'/'+hash+'?format='+encodeURIComponent(format);
          engine=attachResolvedStream(videoEl,address,()=>{if(active()&&token===epoch)onReady?.();},reason=>{
            if(!active()||token!==epoch)return;
            if(!renewed&&/HTTP\s*410\b|sessão expirada/i.test(reason)){
              renewed=true;epoch++;Promise.resolve().then(()=>{if(!active())return;if(engine){engine.destroy();engine=null;}return resolve(true);}).catch(fail);return;
            }
            fail(Error(reason));
          });
        };
        resolve().catch(fail);
        return {destroy(){stopped=true;epoch++;if(engine){engine.destroy();engine=null;}}};
      }
      const canRefresh=old&&getPlaylistSource(pl)&&(/^http:/i.test(url)||isAuthorizedProxyMedia(parsed));
      if(!canRefresh){
        return attachResolvedStream(videoEl,url,onReady,reason=>{
          if(isAuthorizedProxyMedia(parsed)&&/HTTP\s*410\b|sessão expirada/i.test(String(reason)))onError?.(pl?.id.startsWith('cloud-')?'Sessão da lista sincronizada expirada. Sincronize a fonte no Portal LumiaPlay.':'Sessão expirada. Use Renovar acesso no menu Listas.');
          else onError?.(reason);
        });
      }
      let stopped=false,engine=null,retried=false,epoch=0;
      const active=()=>!stopped&&videoEl.isConnected&&activePlaylist(),fail=e=>{if(active())onError?.(e.message||'Falha ao atualizar lista');};
      const refresh=async(force)=>{try{
        if(videoEl._vodSession)setVodStatus('Renovando o acesso à lista…');else if(videoEl._audioStatus)videoEl._audioStatus.textContent='Renovando o acesso à lista…';
        const items=await renewPlaylistForPlayback(pl,undefined,force);
        if(!active())return;
        const match=LumiaCatalog.matchItem(items,old);
        if(!match)throw Error('Conteúdo não encontrado ou duplicado na lista atualizada');
        play(match.url);
      }catch(e){fail(e);}};
      const play=address=>{
        if(!active())return;
        const token=++epoch;
        engine=attachResolvedStream(videoEl,address,()=>{if(active()&&token===epoch)onReady?.();},reason=>{
          if(!active()||token!==epoch)return;
          if(retried||!LumiaRecovery.mayRenew(reason)){fail(Error(reason));return;}
          retried=true;epoch++;
          Promise.resolve().then(()=>{if(!active())return;if(engine){engine.destroy();engine=null;}return refresh(true);}).catch(fail);
        });
      };
      // A saved URL may still be valid. Check its session before downloading
      // any media. Reimport only if the proxy explicitly says it expired.
      (async()=>{
        if(isAuthorizedProxyMedia(parsed)){
          const info=await liveSessionInfo(url);
          if(!active())return;
          if(LumiaRecovery.expired(info?.status)){retried=true;await refresh(true);return;}if(liveAccessFailure(info?.status)){fail(Error(liveAccessFailure(info.status)));return;}
        }
        if(active())play(url);
      })().catch(fail);
      return {destroy(){stopped=true;epoch++;if(engine){engine.destroy();engine=null;}}};
    }
    async function liveProxyDiagnosis(url,fallback){try{const u=new URL(url);if(u.origin!=='https://galaxstream-xc-proxy.onrender.com'||!/^\/stream\/[a-f0-9]{48}\/[a-f0-9]{48}$/.test(u.pathname))return fallback;u.pathname=u.pathname.replace('/stream/','/stream-status/');u.search='';const controller=new AbortController();const timer=setTimeout(()=>controller.abort(),4000);try{const response=await fetch(u.href,{cache:'no-store',signal:controller.signal});if(liveAccessFailure(response.status))return liveAccessFailure(response.status);if(!response.ok)return fallback;const data=await response.json();if(data.failure&&Date.now()-data.failure.at<120000&&typeof data.failure.message==='string')return data.failure.message;}finally{clearTimeout(timer);}}catch(_){}return fallback;}
    async function liveProxyObservedFormat(url){try{const u=new URL(url);if(u.origin!=='https://galaxstream-xc-proxy.onrender.com'||!/^\/stream\/[a-f0-9]{48}\/[a-f0-9]{48}$/.test(u.pathname))return null;u.pathname=u.pathname.replace('/stream/','/stream-status/');u.search='';const controller=new AbortController();const timer=setTimeout(()=>controller.abort(),2500);try{const res=await fetch(u.href,{cache:'no-store',signal:controller.signal});if(!res.ok)return null;const data=await res.json();return data.media?.format||null;}finally{clearTimeout(timer);}}catch(_){return null;}}
    function liveBufferedSeconds(ranges,time){if(!ranges)return 0;for(let i=0;i<ranges.length;i++){const start=ranges.start(i),end=ranges.end(i);if(time>=start-0.25&&time<end)return Math.max(0,end-Math.max(time,start));}return 0;}
    function liveBufferProfile(value){return value==='fast'?{seconds:0,max:20,stash:384,timeout:18000}:value==='large'?{seconds:8,max:45,stash:1536,timeout:40000}:{seconds:4,max:30,stash:768,timeout:30000};}
    function isAuthorizedProxyMedia(u){return u.origin==='https://galaxstream-xc-proxy.onrender.com'&&/^\/stream\/[a-f0-9]{48}\/[a-f0-9]{48}$/.test(u.pathname);}
    function openCurrentChannelVlc(){const v=document.getElementById('epg-mini-player');if(!/Android/i.test(navigator.userAgent)){showToast('A abertura externa do VLC está disponível no Android.','info');return;}let u;try{u=new URL(v?._authorizedMediaUrl||'');if(!isAuthorizedProxyMedia(u))throw Error();}catch(_){showToast('Aguarde a autorização do canal ou renove a lista.','error');return;}u.search='';u.hash='';const fallback=encodeURIComponent('https://play.google.com/store/apps/details?id=org.videolan.vlc');if(miniHls){miniHls.destroy();miniHls=null;}const status=document.getElementById('mini-status-label');if(status)status.textContent='Reprodução externa VLC';document.getElementById('mini-retry-channel')?.classList.remove('hidden');location.href='intent://'+u.host+u.pathname+'#Intent;scheme=https;action=android.intent.action.VIEW;type=video/*;package=org.videolan.vlc;S.browser_fallback_url='+fallback+';end';}
    function liveEnginePlan(hint,mode,preference,supported,proxy){
      const primary=hint==='hls'?(supported.nativeHls?['native','hls']:['hls','native']):hint==='ts'||hint==='flv'?['ts','hls','native']:hint==='dash'?['dash','native']:hint==='file'?['native']:preference==='ts'?['ts','hls','native']:['hls','ts','native'];
      const order=mode==='native'?['native',...primary]:mode==='ffmpeg'&&proxy&&['ts','flv'].includes(hint)?['ffmpeg',...primary]:primary;
      return [...new Set(order)].filter(k=>k==='native'||(k==='ffmpeg'?proxy&&supported.ts:supported[k]));
    }
    async function liveSessionInfo(url){
      try{const u=new URL(url);if(!isAuthorizedProxyMedia(u))return null;u.pathname=u.pathname.replace('/stream/','/stream-status/');u.search='';const ac=new AbortController(),timer=setTimeout(()=>ac.abort(),3500);
        try{const r=await fetch(u.href,{cache:'no-store',signal:ac.signal});if([401,403,404,410,429].includes(r.status))return {status:r.status};if(!r.ok)return null;return await r.json();}finally{clearTimeout(timer);}
      }catch(_){return null;}
    }
    function liveAccessFailure(status){return ({401:'Fornecedor retornou HTTP 401',403:'Fornecedor retornou HTTP 403',404:'Transmissão não encontrada (HTTP 404)',410:'Sessão expirada (HTTP 410)',429:'Limite de conexões (HTTP 429)'})[Number(status)]||null;}
    function attachLiveStream(video,url,onReady,onError){
      let source;try{source=new URL(String(url).trim());if(source.protocol!=='https:'&&!(source.protocol==='http:'&&location.protocol==='http:'))throw Error();}catch(_){onError?.('Endereço de transmissão inválido ou HTTP sem proxy HTTPS.');return null;}
      const original=source.href,proxy=isAuthorizedProxyMedia(source),mode=tvPrefs.livePlayer||'auto',profile=liveBufferProfile(tvPrefs.liveBuffer);
      video._authorizedMediaUrl=proxy?original:'';
      const supported={hls:typeof Hls!=='undefined'&&Hls.isSupported(),ts:typeof mpegts!=='undefined'&&mpegts.isSupported(),dash:typeof dashjs!=='undefined',nativeHls:!!video.canPlayType('application/vnd.apple.mpegurl')};
      let hint=streamFormatHint(original),queue=liveEnginePlan(hint,mode,tvPrefs.streamFormat,supported,proxy),attempted=new Set(),engine=null,epoch=0,timer=null,poll=null,waiting=false,disposed=false,finished=false,ready=false,gesture=false,pending=false,startedAt=0,progressAt=0,lastBuffer=0,lastTime=0,reconnects=0,errors=[];
      const status=t=>{if(video._audioStatus)video._audioStatus.textContent=t;};
      let listeners=[];
      function listen(name,fn){video.addEventListener(name,fn);listeners.push([name,fn]);}
      function cleanup(){epoch++;clearTimeout(timer);clearInterval(poll);for(const [name,fn] of listeners)video.removeEventListener(name,fn);listeners=[];if(engine){try{engine.destroy();}catch(_){}engine=null;}try{video.pause();video.removeAttribute('src');video.load();}catch(_){}}
      function finish(message){if(disposed||finished)return;finished=true;cleanup();onError?.(message);}
      function play(force=false){if(disposed||finished||pending||gesture||!video.paused)return;const elapsed=Date.now()-startedAt,buffer=liveBufferedSeconds(video.buffered,video.currentTime);if(!force&&profile.seconds&&buffer>0&&buffer<profile.seconds&&elapsed<6000){status('Carregando buffer '+Math.floor(buffer)+'/'+profile.seconds+' s');return;}if(!force&&video.readyState<2&&elapsed<2000)return;const token=epoch;pending=true;try{Promise.resolve(video.play()).then(()=>{if(token===epoch)pending=false;},e=>{if(token!==epoch||disposed)return;pending=false;if(e.name==='NotAllowedError'){gesture=true;video.dispatchEvent(new Event('galax-audio-blocked'));}else if(e.name==='NotSupportedError')fail('Formato ou codec não suportado',null);});}catch(_){pending=false;}}
      async function fail(message,httpStatus,temporary=false){
        if(disposed||finished||waiting)return;
        waiting=true;const kind=current;errors.push(message);cleanup();const token=epoch;
        const directDenial=liveAccessFailure(httpStatus);if(directDenial){waiting=false;finish(directDenial);return;}
        const info=proxy?await liveSessionInfo(original):null;if(disposed||finished||epoch!==token)return;
        const fresh=info?.failure&&Date.now()-info.failure.at<120000?info.failure:null;
        const denial=liveAccessFailure(info?.status)||liveAccessFailure(fresh?.status);if(denial){waiting=false;finish(denial);return;}
        if(fresh?.message){errors.push(fresh.message);if(/página ou documento|não vídeo/i.test(fresh.message)){waiting=false;finish(fresh.message);return;}}
        const detected=info?.media?.format;
        if(detected==='m3u8')hint='hls';else if(['mpegts','flv','mpd','mp4','mkv','webm'].includes(detected))hint=detected==='mpegts'?'ts':detected==='mpd'?'dash':['mp4','mkv','webm'].includes(detected)?'file':detected;
        
        const nextPlan=liveEnginePlan(hint,mode,tvPrefs.streamFormat,supported,proxy);
        queue=[...new Set([...nextPlan,...queue])].filter(k=>!attempted.has(k));
        if(temporary&&reconnects<1&&kind!=='ffmpeg'&&kind&&!/codec|decodifica|não suportad/i.test(message)){reconnects++;queue.unshift(kind);}
        waiting=false;if(!queue.length){finish((fresh?.message||errors.slice(-3).join(' • ')).slice(0,220));return;}
        status('Tentando outro mecanismo…');timer=setTimeout(start,600);
      }
      let current='';
      function start(){
        if(disposed||finished||!video.isConnected)return;
        current=queue.shift();if(!current){finish('Nenhum mecanismo de reprodução disponível');return;}attempted.add(current);const kind=current,token=++epoch;
        ready=false;gesture=false;pending=false;startedAt=progressAt=Date.now();lastBuffer=0;lastTime=0;
        const valid=()=>!disposed&&!finished&&token===epoch;
        const label={hls:'HLS',ts:'MPEG-TS',native:'HTML5',dash:'DASH',ffmpeg:'FFmpeg'}[kind];status('Conectando '+label+'…');video.preload='auto';
        listen('playing',()=>{if(!valid())return;gesture=false;progressAt=Date.now();if(!ready){ready=true;onReady?.();}status('AO VIVO');});
        listen('loadeddata',()=>{if(valid())play();});
        listen('canplay',()=>{if(valid())play();});
        listen('error',()=>{if(!valid())return;const code=video.error?.code;fail(label+': '+(code===4?'fonte não suportada':code===3?'falha de decodificação':'erro de mídia '+(code||'?')),null,code===2);});
        listen('ended',()=>{if(valid())fail(label+': transmissão encerrada',null,true);});
        poll=setInterval(()=>{if(!valid())return;const b=liveBufferedSeconds(video.buffered,video.currentTime),t=video.currentTime,now=Date.now();if(b>lastBuffer+.2||Math.abs(t-lastTime)>.1)progressAt=now;lastBuffer=b;lastTime=t;if(!ready&&!gesture){play();if(now-progressAt>Math.max(15000,kind==='ffmpeg'?30000:profile.timeout/2)&&now-startedAt>(kind==='ffmpeg'?35000:20000))fail(label+': sem dados decodificados',null,true);else if(now-startedAt>60000)fail(label+': limite de inicialização',null,true);}else if(ready&&!video.paused&&now-progressAt>30000)fail(label+': transmissão interrompida',null,true);},500);
        try{
          if(kind==='hls'){const p=new Hls({enableWorker:true,lowLatencyMode:false,maxBufferLength:profile.max,maxMaxBufferLength:profile.max*2,backBufferLength:15});engine=p;let recovered=false;
            p.on(Hls.Events.MEDIA_ATTACHED,()=>{if(valid())p.loadSource(original);});
            p.on(Hls.Events.MANIFEST_PARSED,()=>{if(valid())play();});
            p.on(Hls.Events.ERROR,(_,d)=>{if(!valid())return;const code=d.response?.code||d.networkDetails?.status;if(liveAccessFailure(code)){fail(label,code);return;}if(!d.fatal)return;if(d.type===Hls.ErrorTypes.MEDIA_ERROR&&!recovered){recovered=true;try{p.recoverMediaError();return;}catch(_){}}fail('HLS: '+(d.details||d.type||'erro'),code,d.type===Hls.ErrorTypes.NETWORK_ERROR);});
            p.attachMedia(video);
          }else if(kind==='ts'||kind==='ffmpeg'){let address=original;if(kind==='ffmpeg'){const u=new URL(original);u.searchParams.set('compat','1');u.searchParams.set('format','mpegts');address=u.href;}
            const p=mpegts.createPlayer({type:kind==='ts'&&hint==='flv'?'flv':'mpegts',url:address,isLive:true,hasAudio:true,hasVideo:true},{enableWorker:true,lazyLoad:false,enableStashBuffer:true,stashInitialSize:512,liveBufferLatencyChasing:true,liveBufferLatencyMaxLatency:8,liveBufferLatencyMinRemain:2,autoCleanupSourceBuffer:true,autoCleanupMaxBackwardDuration:45,autoCleanupMinBackwardDuration:15});engine=p;
            p.on(mpegts.Events.ERROR,(type,detail,info)=>{if(valid())fail(label+': '+String(detail||type||'erro'),info?.code||info?.status,/network/i.test(String(type)));});p.attachMediaElement(video);p.load();play(true);
          }else if(kind==='dash'){const p=dashjs.MediaPlayer().create();engine={destroy:()=>p.reset()};p.on(dashjs.MediaPlayer.events.ERROR,e=>{if(valid())fail('DASH: erro de reprodução',e?.error?.data?.response?.status);});p.initialize(video,original,false);}
          else{video.src=original;video.load();}
        }catch(_){if(valid())fail(label+': mecanismo indisponível',null);}
      }
      
      if(!queue.length){finish('Nenhum mecanismo de reprodução disponível neste aparelho');return null;}
      start();return {destroy(){if(disposed)return;disposed=true;cleanup();}};
    }
    function attachResolvedStream(videoEl,url,onReady,onError){
      const live=videoEl&&(videoEl.id==='epg-mini-player'||fullPlaylistQueue[fullPlaylistIndex]?.type==='canais');
      return live?attachLiveStream(videoEl,url,onReady,onError):attachLegacyVodStream(videoEl,url,onReady,onError);
    }
    function attachLegacyVodStream(videoEl, url, onReady, onError) {
      if (!videoEl || !url) return null;
      // Xtream M3U Plus streams can use a plain HTTP origin.
      let source;
      try { source = new URL(url.trim()); } catch (_) { if(onError)onError('URL de transmissão inválida'); return null; }
      const insecure = location.protocol === 'https:' && source.protocol === 'http:';
      if(insecure){if(onError)onError('Esta lista precisa ser reimportada pelo servidor HTTPS. Use a URL original ou a Conta XC.');return null;}
      url=source.href;
      const live=videoEl.id==='epg-mini-player'||fullPlaylistQueue[fullPlaylistIndex]?.type==='canais';
      const mode=live?tvPrefs.livePlayer:tvPrefs.vodPlayer;
      const compatibility=live&&mode==='ffmpeg';
      if(live&&isAuthorizedProxyMedia(source))videoEl._authorizedMediaUrl=source.href;
      if(compatibility){if(!isAuthorizedProxyMedia(source)){onError?.('FFmpeg: use uma lista autorizada pelo proxy.');return null;}source.searchParams.set('compat','1');source.searchParams.set('format','mpegts');url=source.href;}
      const profile=liveBufferProfile(live?tvPrefs.liveBuffer:'fast');
      const hint=streamFormatHint(url),hintFlv=hint==='flv';
      const supported={hls:typeof Hls!=='undefined'&&Hls.isSupported(),ts:typeof mpegts!=='undefined'&&mpegts.isSupported(),dash:typeof dashjs!=='undefined',nativeHls:!!videoEl.canPlayType('application/vnd.apple.mpegurl')};
      let order=compatibility?(supported.ts?['ts']:[]):streamEngineOrder(hint,mode,live?tvPrefs.streamFormat:'auto',supported);let activeFlv=hintFlv;
      if(live&&mode!=='native'&&hint!=='file'&&hint!=='dash'&&!supported.nativeHls)order=[...order.filter(x=>x!=='native'),...order.filter(x=>x==='native')];
      let engine=null, timer=null, watchdog=null, generation=0, stopped=false, index=0, round=0, ready=false, lastTime=-1, stalled=0, recovery=0;
      let reason='Sem resposta da transmissão';let disposed=false,diagnosing=false,bufferTimer=null,bufferStartedAt=0,bufferReleased=false,engineKind='',engineFailure='',formatAdjusted=false;
      let playPending=false,awaitingGesture=false;
      const play=()=>{if(stopped||playPending||awaitingGesture||!videoEl.paused)return;if(live&&profile.seconds&&!bufferReleased){const seconds=liveBufferedSeconds(videoEl.buffered,videoEl.currentTime);const waited=Date.now()-bufferStartedAt;if(seconds<profile.seconds&&!(waited>=10000&&videoEl.readyState>=3)){if(videoEl._audioStatus)videoEl._audioStatus.textContent=tr('Carregando buffer')+' '+Math.floor(seconds)+'/'+profile.seconds+' s';return;}bufferReleased=true;}const attempt=generation;try{const p=videoEl.play();if(p&&p.then){playPending=true;p.then(()=>{if(attempt===generation)playPending=false;},e=>{if(attempt!==generation||stopped)return;playPending=false;if(e.name==='NotAllowedError'){if(live){awaitingGesture=true;clearTimeout(timer);videoEl.dispatchEvent(new Event('galax-audio-blocked'));}else{awaitingGesture=true;clearTimeout(timer);videoEl.dispatchEvent(new Event('galax-vod-blocked'));}}else if(e.name!=='AbortError'){reason=e.name==='NotSupportedError'?'Formato ou codec não suportado pelo navegador':'Não foi possível iniciar o vídeo';advance();}});}}catch(e){reason='Não foi possível iniciar o vídeo';advance();}};
      const clean=()=>{
        if(!live&&videoEl._vodSession)videoEl._vodSession.resetSource();
        if(!live)videoEl._vodEngine=null;
        generation++; clearTimeout(timer); clearInterval(watchdog);clearInterval(bufferTimer);
        videoEl.removeEventListener('playing',playing); videoEl.removeEventListener('loadeddata',loaded); videoEl.removeEventListener('error',failed);
        if(engine){try{engine.destroy();}catch(_){} engine=null;}
        try{videoEl.pause();videoEl.removeAttribute('src');videoEl.load();}catch(_){}
      };
      function playing(){if(stopped)return;bufferReleased=true;awaitingGesture=false;clearInterval(bufferTimer);clearTimeout(timer);if(!ready){ready=true;if(onReady)onReady();}}
      function loaded(){if(!stopped)play();}
      function failed(){const code=videoEl.error?.code;reason=code===4?'Formato ou codec não suportado pelo navegador':code===3?'Falha na decodificação do vídeo':'Erro de mídia '+(code||'desconhecido');if(engineKind!=='native'||!engineFailure)engineFailure=reason;advance();}
      function stopForStatus(status){if(![401,403,404,410,429].includes(Number(status)))return false;stopped=true;clean();if(onError)onError(Number(status)===410?'Sessão expirada (HTTP 410)':'Fornecedor retornou HTTP '+status);return true;}
      function advance(){
        if(stopped||diagnosing)return;
        clean();
        if(!videoEl.isConnected){stopped=true;return;}
        if(!live&&!formatAdjusted&&isAuthorizedProxyMedia(source)&&mode!=='native'){
          formatAdjusted=true;diagnosing=true;const token=generation;
          liveSessionInfo(url).then(info=>{
            if(stopped||disposed||token!==generation)return;diagnosing=false;
            const access=liveAccessFailure(info?.status||info?.failure?.status);
            if(access){stopped=true;onError?.(access);return;}
            const actual=info?.media?.format;
            const kind=actual==='m3u8'?(supported.hls?'hls':'native'):actual==='mpegts'||actual==='flv'?'ts':actual==='mpd'?'dash':null;
            if(kind==='ts')activeFlv=actual==='flv';
            if(kind&&kind!==engineKind&&(kind==='native'||supported[kind]))order=[...order.slice(0,index),kind,...order.slice(index).filter(x=>x!==kind)];
            advance();
          }).catch(()=>{if(!stopped&&!disposed&&token===generation){diagnosing=false;advance();}});return;
        }
        if(index>=order.length){if(compatibility||!live || round++>=1){stopped=true;if(live){diagnosing=true;liveProxyDiagnosis(url,engineFailure||reason).then(detail=>{if(!disposed&&videoEl.isConnected&&onError)onError(detail);});}else if(isAuthorizedProxyMedia(source)){diagnosing=true;liveProxyDiagnosis(url,reason).then(detail=>{if(!disposed&&videoEl.isConnected&&onError)onError(detail);});}else if(onError)onError(reason);return;}index=0;}
        const token=generation;
        if(live&&!compatibility&&mode!=='native'&&!formatAdjusted&&index>0){formatAdjusted=true;liveProxyObservedFormat(url).then(actual=>{if(stopped||token!==generation)return;if(actual==='flv')activeFlv=true;else if(actual==='mpegts')activeFlv=false;const kind=actual==='m3u8'?'hls':actual==='mpegts'||actual==='flv'?'ts':actual==='mpd'?'dash':actual==='mp4'||actual==='mkv'?'native':null;if(kind&&(kind==='native'||supported[kind])&&kind!==engineKind){const remaining=order.slice(index).filter(x=>x!==kind);order=[...order.slice(0,index),kind,...remaining];}timer=setTimeout(()=>{if(!stopped&&token===generation)start();},350);});return;}
        timer=setTimeout(()=>{if(!stopped&&token===generation)start();},round?1200:100);
      }
      function start(){
        if(stopped)return;
        if(!videoEl.isConnected){stopped=true;return;}
        const kind=order[index++], token=++generation;engineKind=kind;if(live&&videoEl._audioStatus)videoEl._audioStatus.textContent='Conectando '+({hls:'HLS',ts:'MPEG-TS',dash:'DASH',native:'HTML5'}[kind]||'transmissão')+'…';
        ready=false;lastTime=-1;stalled=0;recovery=0;playPending=false;awaitingGesture=false;bufferReleased=!live||!profile.seconds;bufferStartedAt=Date.now();
        const valid=()=>!stopped&&generation===token;
        videoEl.addEventListener('playing',playing);videoEl.addEventListener('loadeddata',loaded);videoEl.addEventListener('error',failed);
        timer=setTimeout(()=>{if(valid()&&!ready){reason=live?'Tempo excedido ao carregar a transmissão ao vivo':'Tempo excedido ao carregar o vídeo';advance();}},compatibility?45000:live?profile.timeout:18000);
        if(live&&profile.seconds){videoEl.preload='auto';bufferTimer=setInterval(()=>{if(valid()&&!ready)play();},400);}
        if(live)watchdog=setInterval(()=>{if(!valid()||!ready||videoEl.paused)return;const t=videoEl.currentTime;if(Math.abs(t-lastTime)<0.05)stalled++;else stalled=0;lastTime=t;if(stalled>=4)advance();},4000);
        try{
          if(kind==='dash'){
            const p=dashjs.MediaPlayer().create(); engine={destroy:()=>p.reset()};
            p.on(dashjs.MediaPlayer.events.ERROR,e=>{if(valid()){if(stopForStatus(e?.error?.data?.response?.status||e?.error?.data?.status))return;reason='DASH: erro de reprodução';advance();}});
            p.initialize(videoEl,url,!live||!profile.seconds);
          }else if(kind==='hls'){
            const p=new Hls({enableWorker:true,lowLatencyMode:false,maxBufferLength:live?profile.max:25,maxMaxBufferLength:live?profile.max*2:60,backBufferLength:live?15:15,manifestLoadingMaxRetry:2,fragLoadingMaxRetry:3,...(live&&profile.seconds?{liveSyncDurationCount:4,liveMaxLatencyDurationCount:10}:{})});
            engine=p;if(!live)videoEl._vodEngine=p;
            p.on(Hls.Events.MEDIA_ATTACHED,()=>{if(valid())p.loadSource(url);});
            p.on(Hls.Events.MANIFEST_PARSED,()=>{if(valid())play();});
            p.on(Hls.Events.ERROR,(_,d)=>{if(!valid())return;if(stopForStatus(d.response?.code||d.networkDetails?.status))return;if(!d.fatal)return;reason='HLS: '+(d.details||d.type||'erro');engineFailure=reason;if(d.type===Hls.ErrorTypes.MEDIA_ERROR&&recovery++<1){try{p.recoverMediaError();return;}catch(_){}}advance();});
            p.attachMedia(videoEl);
          }else if(kind==='ts'){
            const p=mpegts.createPlayer({type:activeFlv?'flv':'mpegts',url,isLive:live},{enableStashBuffer:true,stashInitialSize:live?profile.stash:384,liveBufferLatencyChasing:live&&!profile.seconds,autoCleanupSourceBuffer:true,autoCleanupMaxBackwardDuration:45,autoCleanupMinBackwardDuration:15});
            engine=p;p.on(mpegts.Events.ERROR,(type,detail,info)=>{if(valid()){if(stopForStatus(info?.code||info?.status))return;if(compatibility){reason='FFmpeg: '+String(detail||type||'erro');engineFailure=reason;}else reason='MPEG-TS: '+String(detail||type||'erro');engineFailure=reason;advance();}});p.attachMediaElement(videoEl);p.load();play();
          }else{videoEl.src=url;videoEl.load();play();}
        }catch(_){if(valid())advance();}
      }
      if(!order.length){if(onError)onError('Formato não suportado por este aparelho');return null;}
      start();
      return {destroy(){disposed=true;if(!stopped){stopped=true;clean();}}};
    }

    // =========================================================================
    // 5. NAVEGAÇÃO ENTRE TELAS
    // =========================================================================
    function renderNoPlaylist(container){container.innerHTML='<div class="w-full h-full flex flex-col items-center justify-center gap-4 p-6 text-center"><h2 class="text-xl font-black" id="empty-catalog-title"></h2><p class="text-sm text-white/75" id="empty-catalog-note"></p><button class="tv-focusable px-5 py-3 rounded-xl bg-white text-slate-950 font-bold" data-default-focus="true" onclick="refreshingPlaylistId=null;addPlaylistMode=\'m3u\';navigateTo(\'add-playlist\')"></button><button class="tv-focusable px-5 py-3 rounded-xl border border-white/25" onclick="navigateTo(\'lists\')"></button><button class="tv-focusable px-5 py-3 rounded-xl border border-white/25" onclick="navigateTo(\'home\')"></button></div>';container.querySelector('#empty-catalog-title').textContent=tr('Nenhuma lista ativa');container.querySelector('#empty-catalog-note').textContent=tr('Nenhuma lista cadastrada. Adicione uma lista ou sincronize com a nuvem.');const buttons=container.querySelectorAll('button');['Adicionar lista','Minhas listas','Voltar'].forEach((s,i)=>buttons[i].textContent=tr(s));}
    function navigateTo(screen, opts = {}) {
      clearTimeout(vodSearchTimer);vodSearchTimer=null;
      if(notificationsOpen())closeNotifications(false);
      cancelLivePreviewFocus();
      if (miniHls) {
        miniHls.destroy();
        miniHls = null;
      }

      currentScreen = screen;
      vodSearchQuery = '';
      selectedVodItem = null;

      if (opts.catalogType) {
        catalogType = opts.catalogType;
        selectedCategory = catalogType === 'canais' ? 'TODOS' : (opts.selectedCategory || 'Todos');window._vodVisibleLimit=120;
      }
      if(screen==='catalog'&&catalogType==='canais'){isMiniMuted=false;const last=lastWatchedLiveChannel();activeLiveChannelId=last?.id||null;selectedCategory=last?categoryKey(last):'TODOS';window._liveVisibleLimit=80;}

      const isCatalog = screen === 'catalog';
      document.getElementById('app-header').style.display = isCatalog ? 'none' : 'flex';
      document.getElementById('app-footer').style.display = 'flex';
      document.body.className = `${isCatalog ? 'galax-catalog-bg' : 'galax-home-bg'} w-screen h-screen flex flex-col justify-between overflow-hidden`;

      applyTvPrefs();
      const pl = getActivePlaylist();
      const headerPl = document.getElementById('header-active-playlist');
      if (headerPl) headerPl.textContent = pl?pl.name:tr('Nenhuma lista ativa');

      const footerStatus = document.getElementById('footer-license-status');
      if (footerStatus) footerStatus.textContent = appState.licenseStatus;

      const main = document.getElementById('app-main');
      main.innerHTML = '';

      if (screen === 'home') {renderHomeScreen(main);renderHomeHighlights();}
      else if (screen === 'lists') renderListsScreen(main);
      else if (screen === 'add-playlist') renderAddPlaylistScreen(main);
      else if (screen === 'catalog') {
        if (!pl) renderNoPlaylist(main);
        else if (catalogType === 'canais') renderLiveTvEpgScreen(main);
        else renderVodGridScreen(main, catalogType);
      } else if (screen === 'settings') renderSettingsScreen(main);

      requestAnimationFrame(() => {
        const firstFocus = (screen==='catalog'&&catalogType==='canais'?main.querySelector('.live-channel-row[aria-current="true"]'):null)||main.querySelector('[data-default-focus="true"]') || main.querySelector('.tv-focusable');
        if (firstFocus) setFocusedElement(firstFocus);
      });
    }

    // -------------------------------------------------------------------------
    // TELA 1: HOME (4 Cartões Principais + Próximos Jogos)
    // -------------------------------------------------------------------------
    function renderHomeScreen(container) {
      container.innerHTML = `
        <div class="w-full h-full flex flex-col justify-between screen-animate">
          <!-- 4 Cartões Principais: Canais, Filmes, Séries, Listas -->
          <div class="home-card-area flex-1 flex items-center justify-center px-4 md:px-12 py-2">
            <div class="home-card-grid grid grid-cols-2 sm:grid-cols-4 gap-4 sm:gap-6 md:gap-7 max-w-4xl w-full">
              <!-- CANAIS -->
              <button
                data-default-focus="true"
                tabindex="0"
                onclick="navigateTo('catalog', { catalogType: 'canais' })"
                class="tv-focusable flex flex-col items-center group">
                <div class="home-main-card w-full aspect-square max-w-[165px] rounded-3xl flex items-center justify-center shadow-2xl">
                  <svg class="w-16 h-16 md:w-20 md:h-20 text-amber-50 icon-glow" viewBox="0 0 64 64" fill="currentColor">
                    <path d="M22 10l10 10 10-10" stroke="currentColor" stroke-width="4" stroke-linecap="round" stroke-linejoin="round" fill="none"/>
                    <rect x="10" y="20" width="44" height="30" rx="7" />
                    <rect x="16" y="26" width="24" height="18" rx="3" fill="#2a0845" />
                    <circle cx="46" cy="30" r="2.5" fill="#2a0845" />
                    <circle cx="46" cy="38" r="2.5" fill="#2a0845" />
                    <path d="M18 50l-3 5M46 50l3 5" stroke="currentColor" stroke-width="4" stroke-linecap="round"/>
                  </svg>
                </div>
                <span class="mt-2.5 text-base md:text-lg font-extrabold text-white tracking-wide drop-shadow">Canais</span>
              </button>

              <!-- FILMES -->
              <button
                tabindex="0"
                onclick="navigateTo('catalog', { catalogType: 'filmes' })"
                class="tv-focusable flex flex-col items-center group">
                <div class="home-main-card w-full aspect-square max-w-[165px] rounded-3xl flex items-center justify-center shadow-2xl">
                  <svg class="w-16 h-16 md:w-20 md:h-20 text-amber-50 icon-glow" viewBox="0 0 64 64" fill="currentColor">
                    <circle cx="30" cy="32" r="18" />
                    <circle cx="30" cy="22" r="3.2" fill="#2a0845" />
                    <circle cx="30" cy="42" r="3.2" fill="#2a0845" />
                    <circle cx="20" cy="32" r="3.2" fill="#2a0845" />
                    <circle cx="40" cy="32" r="3.2" fill="#2a0845" />
                    <circle cx="30" cy="32" r="2.5" fill="#2a0845" />
                    <path d="M32 50h22" stroke="currentColor" stroke-width="5" stroke-linecap="round"/>
                  </svg>
                </div>
                <span class="mt-2.5 text-base md:text-lg font-extrabold text-white tracking-wide drop-shadow">Filmes</span>
              </button>

              <!-- SÉRIES -->
              <button
                tabindex="0"
                onclick="navigateTo('catalog', { catalogType: 'series' })"
                class="tv-focusable flex flex-col items-center group">
                <div class="home-main-card w-full aspect-square max-w-[165px] rounded-3xl flex items-center justify-center shadow-2xl">
                  <svg class="w-16 h-16 md:w-20 md:h-20 text-amber-50 icon-glow" viewBox="0 0 64 64" fill="currentColor">
                    <path d="M12 22l38-8 2 8-38 8z" />
                    <rect x="12" y="28" width="40" height="24" rx="5" />
                    <path d="M27 34l12 6-12 6z" fill="#2a0845" />
                  </svg>
                </div>
                <span class="mt-2.5 text-base md:text-lg font-extrabold text-white tracking-wide drop-shadow">Séries</span>
              </button>

              <!-- LISTAS -->
              <button
                tabindex="0"
                onclick="navigateTo('lists')"
                class="tv-focusable flex flex-col items-center group">
                <div class="home-main-card w-full aspect-square max-w-[165px] rounded-3xl flex items-center justify-center shadow-2xl">
                  <svg class="w-16 h-16 md:w-20 md:h-20 text-amber-50 icon-glow" viewBox="0 0 64 64" fill="currentColor">
                    <rect x="14" y="16" width="32" height="6" rx="3" />
                    <rect x="14" y="28" width="24" height="6" rx="3" />
                    <rect x="14" y="40" width="20" height="6" rx="3" />
                    <circle cx="44" cy="40" r="11" fill="#fef08a" />
                  </svg>
                </div>
                <span class="mt-2.5 text-base md:text-lg font-extrabold text-white tracking-wide drop-shadow">Listas</span>
              </button>
            </div>
          </div>
          ${renderContinueHome()}
        </div>
      `;
    }

    function renderContinueHome(){
      const pl=getActivePlaylist();if(!pl)return '';
      const index=LumiaVod.index(playbackHistory,pl.id);
      const types=['filmes','series'].filter(type=>(pl.items||[]).some(item=>item.type===type&&isVisibleCategory(item)&&vodContinueEntry(item,index)));
      if(!types.length)return '';
      return `<section class="vod-home-resume" aria-label="Continuar assistindo"><strong>Continuar assistindo</strong><div>${types.map(type=>`<button class="tv-focusable vod-home-button" onclick="navigateTo('catalog',{catalogType:'${type}',selectedCategory:'Continue assistindo'})">▶ ${type==='filmes'?'Filmes':'Séries'}</button>`).join('')}</div></section>`;
    }

    // -------------------------------------------------------------------------
    // TELA 2: CANAIS AO VIVO COM EPG EM 3 COLUNAS + PLAYER INTEGRADO
    // -------------------------------------------------------------------------
    function renderLiveTvEpgScreen(container,previewOnly=false) {
      cancelLivePreviewFocus();
      const pl = getActivePlaylist();
      if(miniHls){miniHls.destroy();miniHls=null;}
      const allChannels = (pl?.items || []).filter(i => i.type === 'canais');
      allChannels.forEach(i=>{i.recent=!!historyEntry(i).at;});
      const channels = allChannels.filter(isVisibleCategory);
      if (!channels.length) { container.innerHTML = '<div class="p-8 text-white"><h2 class="text-xl font-bold">Nenhum canal na lista ativa</h2><button class="tv-focusable p-4" onclick="navigateTo(\'lists\')">Gerenciar listas</button><button class="tv-focusable p-4" onclick="navigateTo(\'home\')">Voltar</button></div>'; return; }

      // Gera categorias dinamicamente a partir da playlist ativa + categorias principais
      const dynamicGroupsMap = new Map();
      // Exibir somente grupos presentes na lista ativa.
      channels.forEach(ch => {
        const g = categoryKey(ch);
        dynamicGroupsMap.set(g, (dynamicGroupsMap.get(g) || 0) + 1);
      });

      const categoriesList = [
        { id: 'TODOS', label: 'TODOS', count: channels.length, hasArrow: false },
        { id: 'ASSISTIDOS RECENTEMENTE', label: 'Assistidos recentemente', count: channels.filter(c => c.recent).length, hasArrow: false },
        { id: 'FAVORITOS', label: 'Favoritos', count: channels.filter(c => c.favorite).length, hasArrow: false },
        ...customCollections().map(g=>({id:'@custom:'+g.id,label:g.name,count:channels.filter(i=>g.groups.includes(categoryKey(i))).length,hasArrow:true})),
        ...Array.from(dynamicGroupsMap.entries()).sort((a,b)=>Number((tvPrefs.pinnedGroups||[]).includes(b[0]))-Number((tvPrefs.pinnedGroups||[]).includes(a[0]))).map(([grp, cnt]) => ({
          id: grp,
          label: categoryLabel(grp),
          count: cnt,
          hasArrow: grp !== 'AGENDA ESPORTIVA',
          icon: grp === 'AGENDA ESPORTIVA' ? '⚽' : ''
        }))
      ];

      let filtered = channels;
      if (selectedCategory === 'ASSISTIDOS RECENTEMENTE') {
        filtered = channels.filter(c => c.recent);
      } else if (selectedCategory === 'FAVORITOS') {
        filtered = channels.filter(c => c.favorite);
      } else if (selectedCategory !== 'TODOS') {
        const custom=customCollection(selectedCategory);
        const byCat = channels.filter(c => custom?custom.groups.includes(categoryKey(c)):categoryKey(c)===selectedCategory.toUpperCase());
        filtered = byCat;
      }
      if (!filtered.length) { container.innerHTML = '<div class="p-8 text-white"><p>Nenhum canal nesta categoria.</p><button class="tv-focusable p-4" onclick="navigateTo(\'catalog\',{catalogType:\'canais\'})">Ver todos os canais</button><button class="tv-focusable p-4" onclick="navigateTo(\'home\')">Voltar</button></div>'; return; }

      const currentChannel = filtered.find(c => c.id === activeLiveChannelId) || filtered[0];
      const previousFocus = document.activeElement?.dataset?.liveFocus;
      const previousCategory=container.querySelector('.live-channel-scroll')?.dataset.category;
      const categoryScroll=container.querySelector('.live-category-scroll')?.scrollTop||0;
      const channelScroll=previousCategory===selectedCategory?(container.querySelector('.live-channel-scroll')?.scrollTop||0):0;
      const activeIndex = filtered.indexOf(currentChannel);
      window._liveVisibleLimit = Math.max(80,window._liveVisibleLimit||80,activeIndex+1);
      activeLiveChannelId = currentChannel.id;

      const allEpg=(currentChannel.epg||[]).filter(p=>Number.isFinite(p.startMs)&&Number.isFinite(p.endMs));
      const offset=allEpg[0]?.offset,days=epgDays(offset);
      if(!days.some(d=>d.key===selectedEpgDay))selectedEpgDay=days[0].key;
      const now=Date.now(),formatProgram=p=>({...p,start:epgClock(p.startMs,p.offset),end:epgClock(p.endMs,p.endOffset),live:p.startMs<=now&&p.endMs>now});
      const epgList=allEpg.filter(p=>epgDateKey(p.startMs,p.offset)<=selectedEpgDay&&epgDateKey(p.endMs-1,p.endOffset)>=selectedEpgDay).map(formatProgram);
      const liveProgram=allEpg.find(p=>p.startMs<=now&&p.endMs>now);
      const currentShow=liveProgram?formatProgram(liveProgram):{start:'—',end:'—',title:'Programação não fornecida'};
      const nowTime = epgClock(now,offset);

      const markup = `
        <div class="w-full h-full flex flex-col overflow-hidden relative screen-animate">
          <div class="festive-snow absolute inset-0 z-0"></div>
          <div class="festive-lights w-full absolute top-0 left-0 z-10"></div>

          <div class="live-layout relative z-10 flex-1 h-full">
            <!-- COLUNA 1: CATEGORIAS -->
            <aside class="live-categories bg-black/55 border-r border-white/10 flex flex-col p-3 overflow-hidden backdrop-blur-md">
              <div class="flex items-center justify-between px-1.5 pb-2.5 mb-2 border-b border-white/10">
                <div class="flex items-center gap-2 min-w-0">
                  <button
                    tabindex="0"
                    onclick="navigateTo('home')"
                    class="tv-focusable w-8 h-8 rounded-lg bg-white/10 hover:bg-white/20 border border-white/20 flex items-center justify-center text-white shrink-0">
                    ←
                  </button>
                  <span class="font-extrabold text-xs md:text-sm text-white truncate">${sportsEscape(selectedCategory)}</span>
                </div>
                <span class="text-xs font-extrabold text-white/85">${channels.length}</span>
              </div>

              <div class="live-category-scroll flex-1 space-y-1.5 pr-0.5" data-tv-scroll>
                ${categoriesList.map((cat, idx) => {
                  const active = selectedCategory.toUpperCase() === cat.id.toUpperCase();
                  return `
                    <button
                      ${idx === 0 ? 'data-default-focus="true"' : ''}
                      tabindex="0"
                      data-live-focus="category-${idx}"
                      onclick="selectedCategory = window._liveCategories[${idx}]; window._liveVisibleLimit=80; renderLiveTvEpgScreen(document.getElementById('app-main'))"
                      class="tv-focusable w-full px-3 py-2 rounded-xl flex items-center justify-between text-left border-2 ${
                        active ? 'cat-pill-active border-white font-black' : 'bg-white/[0.04] hover:bg-white/10 border-transparent text-white/90 font-bold'
                      }">
                      <span class="text-xs truncate flex items-center gap-1.5">
                        ${cat.icon ? `<span>${cat.icon}</span>` : ''}
                        ${cat.hasArrow ? `<span class="text-[10px] opacity-80">▶</span>` : ''}
                        <span class="truncate">${sportsEscape(cat.label)}</span>
                      </span>
                      <span class="text-xs font-extrabold ml-1">${cat.count}</span>
                    </button>
                  `;
                }).join('')}
              </div>
            </aside>

            <!-- COLUNA 2: CANAIS DA CATEGORIA, AO LADO DO PLAYER -->
            <aside class="live-channels bg-slate-950/65 border-r border-white/10 flex flex-col p-3 overflow-hidden">
              <div class="flex items-center justify-between gap-2 pb-2 mb-2 border-b border-white/10">
                <h2 class="text-xs md:text-sm font-black truncate">${tr('Canais')}</h2>
                <span class="text-xs text-white/70 font-bold">${filtered.length}</span>
              </div>
              <div class="live-channel-scroll flex-1 space-y-1 p-0.5" data-tv-scroll data-category="${sportsEscape(selectedCategory)}">
                ${filtered.slice(0,Math.max(80,window._liveVisibleLimit||80)).map((ch,idx)=>`
                  <button tabindex="0" data-live-focus="channel-${idx}" data-live-channel-index="${idx}" onclick="activateLiveChannelFullscreen(${idx})" aria-current="${ch.id===currentChannel.id?'true':'false'}" class="live-channel-row tv-focusable px-2 py-2 rounded-lg border text-xs font-bold ${ch.id===currentChannel.id?'bg-white text-slate-950 border-white':'bg-white/5 text-white border-transparent hover:bg-white/15'}">
                    <span class="live-channel-number opacity-75">${sportsEscape(ch.number)}</span>
                    <img class="live-channel-logo w-7 h-7 object-contain shrink-0 rounded bg-slate-900/25" src="${safeArtwork(ch.logo)}" alt="" loading="lazy" onerror="this.style.display='none'"/>
                    <span class="live-channel-name" title="${sportsEscape(ch.name)}">${sportsEscape(ch.name)}</span>
                  </button>`).join('')}
                ${filtered.length>Math.max(80,window._liveVisibleLimit||80)?`<button tabindex="0" data-live-focus="more-channels" onclick="window._liveVisibleLimit=(window._liveVisibleLimit||80)+80;renderLiveTvEpgScreen(document.getElementById('app-main'))" class="tv-focusable block w-full py-3 px-2 rounded-lg text-xs font-bold bg-purple-600">+ ${filtered.length-Math.max(80,window._liveVisibleLimit||80)} ${tr('Canais')}</button>`:''}
              </div>
            </aside>

            <!-- COLUNA 3: PLAYER E GUIA -->
            <section class="live-player-panel flex flex-col p-3 overflow-hidden">
              <div class="live-controls flex items-center justify-end gap-2 mb-2 shrink-0">
                <div class="flex flex-wrap items-center gap-1.5 shrink-0">
                  <button
                    tabindex="0"
                    id="btn-mini-mute" onclick="toggleMiniMute()"
                    class="tv-focusable px-2.5 py-1.5 rounded-xl bg-white/10 hover:bg-white/20 border border-white/25 text-xs font-extrabold text-white">
                    ${isMiniMuted ? '🔇 Som' : '🔊 Som'}
                  </button>
                  <button
                    tabindex="0"
                    onclick="openFullscreenPlayer(window._liveQueue, ${activeIndex})"
                    class="tv-focusable px-3.5 py-1.5 rounded-xl bg-purple-600/85 hover:bg-purple-500 border border-white/30 text-xs font-extrabold text-white">
                    ⛶ Tela Cheia
                  </button>
                  <button type="button" onclick="openCurrentChannelVlc()" class="tv-focusable px-2.5 py-1.5 rounded-xl bg-orange-700/80 border border-white/25 text-xs font-extrabold text-white">VLC</button>
                </div>
              </div>

              <!-- Player de Vídeo Integrado -->
              <div
                tabindex="0"
                onclick="openFullscreenPlayer(window._liveQueue, ${activeIndex})"
                class="live-preview tv-focusable relative rounded-xl overflow-hidden bg-slate-950 border-2 border-white/25 shadow-2xl">
                <video id="epg-mini-player" class="w-full h-full object-cover" ${isMiniMuted ? 'muted' : ''} playsinline></video>
                <button id="mini-retry-channel" type="button" onclick="event.stopPropagation();renderLiveTvEpgScreen(document.getElementById('app-main'))" class="tv-focusable hidden absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 z-20 px-3 py-2 rounded-xl bg-white text-slate-950 font-bold text-xs">↻ Tentar novamente</button>
                <button id="mini-start-audio" type="button" onclick="event.stopPropagation();startLiveWithAudio('epg-mini-player')" class="tv-focusable hidden absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 z-20 px-3 py-2 rounded-xl bg-white text-slate-950 font-bold text-xs whitespace-nowrap">▶ ${tr('Reproduzir com som')}</button>

                <!-- Status de Carregamento do Mini-Player -->
                <div id="mini-player-status" class="absolute top-3 right-3 px-3 py-1 rounded-full bg-black/75 border border-white/20 text-[11px] font-extrabold text-emerald-300 flex items-center gap-1.5">
                  <span class="w-2 h-2 rounded-full bg-emerald-400 animate-ping"></span>
                  <span id="mini-status-label">Conectando transmissão...</span>
                </div>

                <div class="live-current-info absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/95 via-black/75 to-transparent p-3 flex items-end justify-between">
                  <div class="flex items-center gap-3 min-w-0">
                    <span class="text-lg md:text-2xl font-black text-white">${sportsEscape(currentChannel.number)}</span>
                    <img
                      src="${safeArtwork(currentChannel.logo)}"
                      onerror="this.src='https://placehold.co/80x80/0284c7/ffffff?text=TV'"
                      class="w-10 h-10 md:w-12 md:h-12 rounded-xl object-cover border border-white/30 shrink-0"
                    />
                    <div class="min-w-0">
                      <h2 class="text-sm md:text-lg font-black text-white uppercase truncate">${sportsEscape(currentChannel.name)}</h2>
                      <p class="text-xs text-white/85 font-semibold truncate">${currentShow.start} - ${currentShow.end} ${sportsEscape(currentShow.title)}</p>
                    </div>
                  </div>

                  <button
                    type="button"
                    onclick="event.stopPropagation(); toggleLiveFav(window._liveQueue[${activeIndex}].id)"
                    class="tv-focusable px-3 py-1.5 rounded-lg bg-white/15 hover:bg-white/25 text-xs font-extrabold text-white border border-white/25 shrink-0">
                    ${currentChannel.favorite ? '★ Favorito' : '☆ Favoritar'}
                  </button>
                </div>
              </div>

              <!-- Lista EPG Inferior -->
              <div class="flex-1 mt-3 overflow-y-auto no-scrollbar space-y-2 pr-0.5">
                ${(tvPrefs.showFocusedEpg===false?[]:epgList).map(prog => `
                  <button
                    tabindex="0"
                    onclick="openFullscreenPlayer(window._liveQueue, ${activeIndex})"
                    class="tv-focusable w-full px-4 py-2.5 rounded-xl flex items-center justify-between text-left border-2 ${
                      prog.live ? 'bg-slate-900/95 border-white text-white shadow-lg' : 'bg-white/[0.05] hover:bg-white/10 border-white/10 text-white/85'
                    }">
                    <div class="flex items-center gap-3 min-w-0 pr-3">
                      <span class="w-3 h-3 rounded-full shrink-0 ${prog.live ? 'bg-emerald-400 shadow-[0_0_8px_#34d399]' : 'bg-slate-400/50'}"></span>
                      <span class="text-xs md:text-sm font-extrabold truncate">${sportsEscape(prog.title)}</span>
                    </div>
                    <span class="text-xs font-bold font-mono text-white/90 shrink-0">${prog.start} : ${prog.end}</span>
                  </button>
                `).join('')}
              </div>
            </section>

            <!-- COLUNA 3: RELÓGIO DIGITAL E SELETOR VERTICAL DE DIAS -->
            <aside class="live-days bg-black/55 border-l border-white/10 flex flex-col items-center py-3 px-1 justify-between backdrop-blur-md">
              <div id="epg-digital-clock" class="text-xs font-black text-white py-1">${nowTime}</div>
              <div class="flex-1 w-full flex flex-col items-center justify-center gap-1.5 overflow-y-auto no-scrollbar">
                ${days.map(d => `
                  <button
                    tabindex="0"
                    onclick="selectedEpgDay = '${d.key}'; renderLiveTvEpgScreen(document.getElementById('app-main'))"
                    class="tv-focusable w-full max-w-[50px] py-2 rounded-xl flex flex-col items-center border-2 ${
                      selectedEpgDay === d.key ? 'bg-white/15 border-white text-white' : 'border-transparent text-white/70 hover:bg-white/10'
                    }">
                    <span class="text-xs md:text-sm font-black leading-none">${d.day}</span>
                    <span class="text-[10px] font-bold mt-1">${d.name}</span>
                  </button>
                `).join('')}
              </div>
            </aside>
          </div>
        </div>
      `;

      // Keep the actual channel button nodes alive during a focus preview.
      // Replacing a focused button between pointer-down and click loses the activation.
      const previousQueue=window._liveQueue||[];
      const sameQueue=previousQueue.length===filtered.length&&previousQueue.every((ch,i)=>ch.id===filtered[i].id);
      const oldPanel=container.querySelector('.live-player-panel'),oldDays=container.querySelector('.live-days');
      const keepChannelNodes=previewOnly&&sameQueue&&previousCategory===selectedCategory&&oldPanel&&oldDays;
      if(keepChannelNodes){
        const fragment=document.createElement('template');fragment.innerHTML=markup;
        const panel=fragment.content.querySelector('.live-player-panel'),daysPanel=fragment.content.querySelector('.live-days');
        oldPanel.replaceWith(panel);oldDays.replaceWith(daysPanel);
        for(const row of container.querySelectorAll('[data-live-channel-index]')){
          const selected=Number(row.dataset.liveChannelIndex)===activeIndex;
          row.setAttribute('aria-current',String(selected));
          for(const name of ['bg-white','text-slate-950','border-white'])row.classList.toggle(name,selected);
          for(const name of ['bg-white/5','text-white','border-transparent','hover:bg-white/15'])row.classList.toggle(name,!selected);
        }
      }else container.innerHTML=markup;
      const catsScroller=container.querySelector('.live-category-scroll'),channelsScroller=container.querySelector('.live-channel-scroll');
      if(catsScroller)catsScroller.scrollTop=categoryScroll;if(channelsScroller)channelsScroller.scrollTop=channelScroll;
      window._liveQueue = filtered;
      window._liveCategories=categoriesList.map(cat=>cat.id);
      if(!keepChannelNodes)requestAnimationFrame(()=>{if(!container.isConnected||currentScreen!=='catalog'||catalogType!=='canais'||!document.getElementById('video-player-overlay').classList.contains('hidden'))return;const nodes=Array.from(container.querySelectorAll('[data-live-focus]'));const target=nodes.find(el=>el.dataset.liveFocus===previousFocus)||nodes.find(el=>el.dataset.liveFocus==='channel-'+activeIndex);if(target)setFocusedElement(target);});
      if (miniHls) {
        miniHls.destroy();
        miniHls = null;
      }
      const miniVideo = document.getElementById('epg-mini-player');
      const statusLabel = document.getElementById('mini-status-label');
      if(miniVideo){miniVideo.muted=isMiniMuted;miniVideo.volume=1;bindLiveAudioPrompt(miniVideo,'mini-start-audio',statusLabel);miniVideo.addEventListener('playing',()=>{if(getActivePlaylist()?.id===pl?.id&&miniVideo.isConnected)recordPlayback(currentChannel,miniVideo);},{once:true});miniVideo.addEventListener('volumechange',()=>{isMiniMuted=miniVideo.muted;const btn=document.getElementById('btn-mini-mute');if(btn)btn.textContent=miniVideo.muted?'🔇 Som':'🔊 Som';});}
      let cancelled=false,liveEngine=null;const startTimer=setTimeout(()=>{if(cancelled||!miniVideo?.isConnected)return;liveEngine=attachStreamToVideo(
        miniVideo,
        currentChannel.url,
        () => {
          if (statusLabel) statusLabel.textContent = 'AO VIVO';
        },
        (reason) => {
          if (statusLabel) statusLabel.textContent = reason || 'Stream Indisponível';
          document.getElementById('mini-retry-channel')?.classList.remove('hidden');
        }
      );},350);miniHls={destroy(){cancelled=true;clearTimeout(startTimer);if(liveEngine)liveEngine.destroy();}};
    }

    function bindLiveAudioPrompt(video,buttonId,status){const prompt=document.getElementById(buttonId);video.onplaying=()=>{if(prompt)prompt.classList.add('hidden');if(status)status.textContent='AO VIVO';};video.onpause=null;video.onvolumechange=null;video._audioPrompt=prompt;video._audioStatus=status;video._audioBlocked=()=>{if(!video.isConnected)return;prompt?.classList.remove('hidden');if(status)status.textContent=tr('Toque para reproduzir com som');};video.addEventListener('galax-audio-blocked',video._audioBlocked);}
    function startLiveWithAudio(id){const v=document.getElementById(id);if(!v)return;v.muted=false;if(v.volume===0)v.volume=1;if(id==='epg-mini-player')isMiniMuted=false;try{const p=v.play();if(p&&p.catch)p.catch(()=>{v._audioPrompt?.classList.remove('hidden');});}catch(_){v._audioPrompt?.classList.remove('hidden');}}
    function toggleMiniMute() {
      const v=document.getElementById('epg-mini-player');if(!v)return;
      if(v.paused){startLiveWithAudio(v.id);return;}
      v.muted=!v.muted;isMiniMuted=v.muted;const btn=document.getElementById('btn-mini-mute');if(btn)btn.textContent=v.muted?'🔇 Som':'🔊 Som';
    }

    function toggleLiveFav(id) {
      const pl = getActivePlaylist();
      const target = pl?.items?.find(i => i.id === id);
      if (target) {
        target.favorite = !target.favorite;
        persistImportedLists();
        showToast(target.favorite ? `${target.name} adicionado aos Favoritos!` : 'Removido dos Favoritos.');
        renderLiveTvEpgScreen(document.getElementById('app-main'));
      }
    }

    // -------------------------------------------------------------------------
    // TELA 3 & 4: FILMES & SÉRIES (VOD)
    // -------------------------------------------------------------------------
    function recentCatalogItems(items){const dated=items.filter(i=>Number(i.addedAt)>0);return dated.length?dated.slice().sort((a,b)=>Number(b.addedAt)-Number(a.addedAt)):items.slice();}
    function renderVodGridScreen(container, type, resetScroll=false) {
      const oldCategories=container.querySelector('.vod-categories'),oldResults=container.querySelector('.vod-results');
      const categoryTop=oldCategories?.scrollTop||0,categoryLeft=oldCategories?.scrollLeft||0,resultsTop=resetScroll?0:oldResults?.scrollTop||0;
      const isMovies = type === 'filmes';
      const pl = getActivePlaylist();
      const baseList = (pl?.items || []).filter(i => i.type === type && isVisibleCategory(i));
      // As categorias vêm da lista ativa. Não exibir catálogos de demonstração
      // quando a lista sincronizada não contém filmes ou séries.
      const preset = isMovies ? MOVIES_CATEGORIES : SERIES_CATEGORIES;
      const quickCats = preset.slice(0, 4);
      const seen = new Set(quickCats.map(c => c.id.toLocaleLowerCase('pt-BR')));
      const groupCounts = new Map();
      for (const item of baseList) {
        const group = String(item.category || '').trim();
        if (group && group.toUpperCase() !== 'ABERTOS') groupCounts.set(group, (groupCounts.get(group) || 0) + 1);
      }
      const groupCats = [...groupCounts.entries()].sort((a, b) => Number((tvPrefs.pinnedGroups||[]).includes(b[0].toUpperCase()))-Number((tvPrefs.pinnedGroups||[]).includes(a[0].toUpperCase())) || b[1] - a[1]).slice(0, 120)
        .filter(([group]) => !seen.has(group.toLocaleLowerCase('pt-BR')))
        .map(([group]) => ({ id: group, label: categoryLabel(group.toUpperCase()), hasArrow: true }));
      const counts=LumiaCatalog.count(baseList);
      const cats = [...quickCats, ...customCollections().map(g=>({id:'@custom:'+g.id,label:g.name,hasArrow:true})), ...groupCats];
      window._vodCategories = cats.map(c => c.id);

      const seriesHistory=LumiaVod.index(playbackHistory,pl?.id);
      const continuing=new Map();
      for(const item of baseList){const h=vodContinueEntry(item,seriesHistory);if(h)continuing.set(item,h);}
      let filtered = baseList;
      if (selectedCategory === 'Continue assistindo') {
        filtered = baseList.filter(i => continuing.has(i));
      } else if (selectedCategory === 'Favoritos') {
        filtered = baseList.filter(i => i.favorite);
      } else if (selectedCategory !== 'Todos' && selectedCategory !== 'Adicionado recentemente') {
        const custom=customCollection(selectedCategory);
        const byCat = baseList.filter(i => custom?custom.groups.includes(categoryKey(i)):
          (i.category || '').toLowerCase() === selectedCategory.toLowerCase() ||
          (i.subCategories || []).some(s => s.toLowerCase() === selectedCategory.toLowerCase())
        );
        filtered = byCat;
      }

      if (vodSearchQuery.trim()) {
        filtered = filtered.filter(i => i.name.toLowerCase().includes(vodSearchQuery.toLowerCase()));
      }

      filtered = selectedCategory==='Continue assistindo'?[...filtered].sort((a,b)=>continuing.get(b).entry.at-continuing.get(a).entry.at):selectedCategory==='Adicionado recentemente'?recentCatalogItems(filtered):[...filtered].sort((a, b) => {
        const favoriteOrder = Number(!!b.favorite) - Number(!!a.favorite);
        if (favoriteOrder) return favoriteOrder;
        if (vodSortOrder === 'az') return a.name.localeCompare(b.name);
        if (vodSortOrder === 'year') return Number(b.year || 0) - Number(a.year || 0);
        return 0;
      });

      const now = new Date();
      const dateStr = now.toLocaleDateString(currentLocale(), { weekday: 'short', day: '2-digit', month: 'short' });
      const timeStr = formatAppClock(now);

      container.innerHTML = `
        <div class="vod-catalog w-full h-full flex flex-col overflow-hidden relative screen-animate">
          <div class="festive-snow absolute inset-0 z-0"></div>
          <div class="festive-lights w-full absolute top-0 left-0 z-10"></div>

          <!-- Topo VOD -->
          <header class="vod-catalog-header relative z-10 w-full px-5 md:px-8 pt-4 pb-2 flex items-center justify-between gap-3">
            <div class="vod-catalog-brand flex items-center gap-3">
              <button
                tabindex="0"
                onclick="navigateTo('home')"
                class="tv-focusable w-9 h-9 rounded-xl bg-white/10 hover:bg-white/20 border-2 border-white/25 flex items-center justify-center text-white font-bold">
                ←
              </button>
              <div class="leading-none">
                <span class="lumia-brand lumia-brand-small flex items-center gap-1.5"><svg class="lumia-brand-icon" viewBox="0 0 64 64" aria-hidden="true" focusable="false"><defs><linearGradient id="lumia-vod-gradient" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#76eaff"/><stop offset=".53" stop-color="#94b9ff"/><stop offset="1" stop-color="#c582ff"/></linearGradient></defs><path d="M19 13 Q15 10 15 17 V47 Q15 53 21 50 L48 35 Q54 32 48 29 Z" fill="none" stroke="url(#lumia-vod-gradient)" stroke-width="5" stroke-linejoin="round" stroke-linecap="round"/></svg><span class="lumia-brand-word text-lg"><span class="lumia-white">Lumia</span><span class="lumia-play">Play</span></span></span>
                <span class="block text-[10px] font-bold uppercase tracking-widest text-white/60">${isMovies ? 'Filmes' : 'Séries'}</span>
              </div>
            </div>

            <div class="vod-catalog-search flex items-center gap-2 flex-1 max-w-lg justify-center">
              <input
                id="vod-search"
                type="text"
                value="${sportsEscape(vodSearchQuery)}"
                oninput="queueVodSearch(this,'${type}')"
                placeholder="🔍 Pesquisar título..."
                class="tv-focusable w-full max-w-xs px-4 py-1.5 rounded-xl bg-white/10 border border-white/20 text-white placeholder-white/75 text-xs md:text-sm font-bold"
              />
              <button
                tabindex="0"
                id="vod-sort" onclick="sortVodCatalog('${type}')"
                class="tv-focusable px-3.5 py-1.5 rounded-xl bg-white/10 hover:bg-white/20 border border-white/20 text-xs font-extrabold text-white shrink-0">
                ⇅ Organizar (${vodSortOrder === 'default' ? 'Favoritos primeiro' : vodSortOrder === 'az' ? 'Favoritos + A-Z' : 'Favoritos + Ano'})
              </button>
            </div>

            <div class="vod-catalog-clock hidden sm:flex items-center gap-2 text-right">
              <span class="text-[11px] text-white/75 font-bold capitalize">${dateStr}</span>
              <span class="text-lg md:text-xl font-black text-white">${timeStr}</span>
            </div>
          </header>

          <!-- Corpo VOD -->
          <div class="vod-catalog-body relative z-10 flex-1 flex gap-4 px-5 md:px-8 pb-4 pt-1 overflow-hidden">
            <aside data-tv-scroll class="vod-categories w-52 md:w-60 shrink-0 h-full overflow-y-auto no-scrollbar space-y-1.5 pr-1">
              ${cats.map((cat, categoryIndex) => {
                const active = selectedCategory === cat.id;
                const count=LumiaCatalog.categoryCount(counts,cat.id,customCollection(cat.id),continuing.size);
                return `
                  <button
                    tabindex="0"
                    data-vod-category="${categoryIndex}" aria-pressed="${active}" onclick="chooseVodCategory(${categoryIndex},'${type}')"
                    class="tv-focusable w-full px-3.5 py-2 rounded-xl flex items-center justify-between text-left border-2 ${
                      active ? 'cat-pill-active border-white font-black' : 'bg-white/[0.04] hover:bg-white/10 border-transparent text-white/90 font-bold'
                    }">
                    <span class="text-xs truncate flex items-center gap-1.5">
                      ${cat.hasArrow ? `<span class="text-[10px] opacity-80">▶</span>` : ''}
                      <span class="truncate">${sportsEscape(cat.label)}</span>
                    </span>
                    <span class="text-xs font-extrabold ml-2">${count}</span>
                  </button>
                `;
              }).join('')}
            </aside>

            <section data-tv-scroll class="vod-results flex-1 h-full overflow-y-auto no-scrollbar pr-1">
              ${filtered.length === 0 ? `
                <div class="w-full h-56 rounded-2xl bg-white/5 border border-white/10 flex flex-col items-center justify-center text-center p-6">
                  <p class="text-base font-extrabold text-white">${baseList.length ? (selectedCategory==='Continue assistindo'?'Nenhum conteúdo em andamento. Seu progresso aparecerá aqui.':'Nenhum título encontrado nesta categoria') : 'Esta lista não contém ' + (isMovies ? 'filmes' : 'séries') + ' identificados. Verifique as categorias e sincronize a lista.'}</p>
                  <button onclick="showAllVodTitles('${type}')" class="tv-focusable mt-3 px-4 py-2 rounded-xl bg-white text-slate-950 text-xs font-black cursor-pointer">Ver Todos</button>
                </div>
              ` : `
                <div class="vod-title-grid grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4 p-1">
                  ${filtered.slice(0, Math.max(120, window._vodVisibleLimit || 120)).map((item, idx) => `
                    <button
                      ${idx === 0 ? 'data-default-focus="true"' : ''}
                      tabindex="0"
                      data-vod-item="${idx}" title="${sportsEscape(item.name)}" onclick="selectVodTitle(${idx}, '${type}')"
                      class="vod-title-card tv-focusable flex flex-col text-left group rounded-xl p-1 border-2 border-transparent">
                      <div class="vod-title-poster relative w-full aspect-[2/3] rounded-xl overflow-hidden bg-slate-900 shadow-xl border border-white/20">
                        <img loading="lazy" decoding="async" alt="" src="${safeArtwork(item.logo)||'assets/poster-placeholder.png'}" onerror="this.onerror=null;this.src='assets/poster-placeholder.png'" class="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300" />
                        ${item.favorite ? `<span class="absolute top-2 right-2 px-2 py-0.5 rounded-md bg-amber-400 text-slate-950 text-[10px] font-black">★</span>` : ''}
                        ${continuing.has(item)?vodProgressMarkup(continuing.get(item),item):''}
                      </div>
                      <h3 class="vod-title-name mt-2 text-xs md:text-sm font-extrabold text-white truncate px-0.5">${sportsEscape(item.name)}</h3>
                    </button>
                  `).join('')}
                </div>
                ${filtered.length > Math.max(120, window._vodVisibleLimit || 120) ? `<button onclick="loadMoreVodTitles('${type}')" class="tv-focusable w-full my-4 py-3 rounded-xl bg-purple-600 text-white font-black text-sm">Carregar mais títulos (${Math.max(0, filtered.length - Math.max(120, window._vodVisibleLimit || 120))} restantes)</button>` : ''}
              `}
            </section>
          </div>

          ${selectedVodItem ? renderVodDetailsModal(selectedVodItem, type) : ''}
        </div>
      `;

      window._vodList = filtered;
      const nextCategories=container.querySelector('.vod-categories'),nextResults=container.querySelector('.vod-results');
      if(nextCategories){nextCategories.scrollTop=categoryTop;nextCategories.scrollLeft=categoryLeft;}
      if(nextResults)nextResults.scrollTop=resultsTop;
    }

    function cancelVodSearch(){clearTimeout(vodSearchTimer);vodSearchTimer=null;}
    function queueVodSearch(input,type){
      vodSearchQuery=input.value;cancelVodSearch();
      const start=input.selectionStart,end=input.selectionEnd;
      vodSearchTimer=setTimeout(()=>{
        vodSearchTimer=null;if(currentScreen!=='catalog'||catalogType!==type||selectedVodItem)return;
        const focused=document.activeElement===input;
        renderVodGridScreen(document.getElementById('app-main'),type,true);
        const next=document.getElementById('vod-search');if(next&&focused){next.focus();try{next.setSelectionRange(start,end);}catch(_){}}
      },150);
    }
    function chooseVodCategory(index,type){
      if(!window._vodCategories[index])return;cancelVodSearch();selectedCategory=window._vodCategories[index];window._vodVisibleLimit=120;
      renderVodGridScreen(document.getElementById('app-main'),type,true);setFocusedElement(document.querySelector('[data-vod-category="'+index+'"]'));
    }
    function sortVodCatalog(type){
      cancelVodSearch();vodSortOrder=vodSortOrder==='default'?'az':vodSortOrder==='az'?'year':'default';
      renderVodGridScreen(document.getElementById('app-main'),type,true);setFocusedElement(document.getElementById('vod-sort'));
    }
    function showAllVodTitles(type){vodSearchQuery='';chooseVodCategory(window._vodCategories.indexOf('Todos'),type);}
    function loadMoreVodTitles(type){const before=Math.max(120,window._vodVisibleLimit||120);window._vodVisibleLimit=before+120;renderVodGridScreen(document.getElementById('app-main'),type);setFocusedElement(document.querySelector('[data-vod-item="'+before+'"]'));}
    function closeVodDetails(type){
      const item=selectedVodItem;selectedVodItem=null;
      renderVodGridScreen(document.getElementById('app-main'),type);
      const index=(window._vodList||[]).indexOf(item),target=index>=0?document.querySelector('[data-vod-item="'+index+'"]'):null;
      setFocusedElement(target||document.querySelector('[data-vod-item="0"]')||document.querySelector('.vod-categories [aria-pressed="true"]')||document.getElementById('vod-search'));
    }
    function toggleVodFavorite(type){
      if(!selectedVodItem)return;
      selectedVodItem.favorite=!selectedVodItem.favorite;persistImportedLists();showToast(selectedVodItem.favorite?'Adicionado aos Favoritos!':'Removido dos Favoritos.');
      renderVodGridScreen(document.getElementById('app-main'),type);setFocusedElement(document.querySelector('[data-vod-favorite]'));
    }
    function focusVodDialog(){const root=document.querySelector('[data-vod-dialog]');if(root){const el=root.querySelector('[data-vod-primary]:not(:disabled)')||root.querySelector('button:not(:disabled)');if(el)setFocusedElement(el);}}
    function vodContinueEntry(item,index){
      const pl=getActivePlaylist();if(!pl)return null;
      if(isSeriesCatalog(item)){
        const cached=seriesCache.get(item.id);
        return LumiaVod.catalogEntry(playbackHistory,pl.id,item,index,cached?.episodes?.filter(isVisibleCategory));
      }
      const h=historyEntry(item);
      return LumiaVod.resumable(h)?{entry:h,name:item.name,category:item.category}:null;
    }
    function vodProgressMarkup(record,item){
      const h=record.entry,ep=record.name!==item.name?LumiaVod.episodeInfo(record.name):null;
      return `<div class="vod-poster-progress"><span>${ep?'T'+ep.season+' • E'+ep.episode+' — ':''}${LumiaVod.time(h.position)}${h.duration?' / '+LumiaVod.time(h.duration):''}</span>${h.duration?`<div class="vod-progress-track"><i style="width:${LumiaVod.percent(h)}%"></i></div>`:''}</div>`;
    }
    const seriesCache=new Map(),seriesLoads=new Map(),seriesEpisodeParents=new WeakMap();
    const SERIES_CACHE_LIMIT=40,SERIES_CACHE_MS=5*60000;
    function isSeriesCatalog(item){return item?.type==='series'&&/^https:\/\/galaxstream-xc-proxy\.onrender\.com\/series\/[a-f0-9]{48}\/[a-f0-9]{48}\?kind=series&catalog=1$/.test(item.url||'');}
    async function selectVodTitle(index,type){const item=window._vodList[index];if(!item)return;cancelVodSearch();selectedVodItem=item;selectedSeason=1;renderVodGridScreen(document.getElementById('app-main'),type);focusVodDialog();if(isSeriesCatalog(item))await loadSeriesCatalog(item,type);}
    function setSeriesCache(key,state){
      seriesCache.delete(key);seriesCache.set(key,state);
      while(seriesCache.size>SERIES_CACHE_LIMIT)seriesCache.delete(seriesCache.keys().next().value);
    }
    function fetchSeriesEpisodes(item,pl,force=false){
      if(!pl||!isSeriesCatalog(item))return Promise.reject(Error('Série indisponível.'));
      const key=pl.id+':'+item.id,active=()=>getActivePlaylist()?.id===pl.id&&isVisibleCategory(item);
      if(!active())return Promise.reject(Error('A lista ativa mudou ou a categoria foi bloqueada.'));
      if(seriesLoads.has(key))return seriesLoads.get(key);
      const previous=seriesCache.get(item.id);
      if(!force&&previous?.episodes&&Date.now()-previous.loadedAt<SERIES_CACHE_MS)return Promise.resolve(previous.episodes);
      const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),90000);
      const task=(async()=>{
        try{
          const refreshParent=async()=>{
            const source=getPlaylistSource(pl);
            if(!source)throw Error('Renove o acesso da lista no menu Listas.');
            const items=await renewPlaylistForPlayback(pl,undefined,true);
            if(!active())throw Error('A lista ativa mudou ou a categoria foi bloqueada.');
            const match=LumiaCatalog.matchItem(items.filter(isSeriesCatalog),item);
            if(!match)throw Error('Série indisponível ou duplicada na lista atualizada.');
            return match.url;
          };
          let url=force?await refreshParent():item.url;
          async function request(address,retryNetwork){
            try{return await fetch(address,{cache:'no-store',signal:controller.signal});}
            catch(e){if(!retryNetwork||e.name==='AbortError'||!active())throw e;return fetch(address,{cache:'no-store',signal:controller.signal});}
          }
          let response=await request(url,true);
          let data=response.json?await response.json().catch(()=>({})):{};
          if(!force&&(response.status===410||response.status===401&&/sessão expirada/i.test(data.error||''))){
            url=await refreshParent();response=await request(url,false);data=await response.json().catch(()=>({}));
          }
          if(!response.ok)throw Error(response.status===429?'Fornecedor limitou as consultas (HTTP 429). Aguarde antes de tentar novamente.':response.status===403?'Fornecedor recusou o acesso aos episódios (HTTP 403).':'Episódios indisponíveis (HTTP '+response.status+'). '+(data.error||''));
          const episodes=parseCompleteProxyCatalog(data).filter(x=>x.type==='series'&&!isSeriesCatalog(x));
          if(!episodes.length)throw Error('Nenhum episódio disponível');
          if(!active())throw Error('A lista ativa mudou ou a categoria foi bloqueada.');
          item.url=url;
          episodes.forEach(ep=>seriesEpisodeParents.set(ep,{parent:item,playlistId:pl.id}));
          setSeriesCache(item.id,{episodes,loadedAt:Date.now()});
          return episodes;
        }catch(e){
          const error=e.name==='AbortError'?'Tempo de resposta dos episódios excedido.':/failed to fetch|networkerror|load failed/i.test(e.message||'')?'Não foi possível conectar ao proxy de episódios. Verifique a conexão e tente novamente.':e.message||'Falha ao carregar episódios';
          if(active())setSeriesCache(item.id,{error});
          throw Error(error);
        }finally{clearTimeout(timer);seriesLoads.delete(key);}
      })();
      seriesLoads.set(key,task);return task;
    }
    async function loadSeriesCatalog(item,type){
      if(!isSeriesCatalog(item))return;
      const pl=getActivePlaylist(),key=pl?.id+':'+item.id,state=seriesCache.get(item.id);
      if(!seriesLoads.has(key)&&!(state?.episodes&&Date.now()-state.loadedAt<SERIES_CACHE_MS))setSeriesCache(item.id,{loading:true});
      const update=()=>{if(selectedVodItem===item&&getActivePlaylist()?.id===pl?.id&&currentScreen==='catalog'&&catalogType===type){renderVodGridScreen(document.getElementById('app-main'),type);focusVodDialog();}};
      update();
      try{await fetchSeriesEpisodes(item,pl);}catch(_){}finally{update();}
    }
    function attachSeriesEpisodeStream(video,item,pl,onReady,onError){
      const relation=seriesEpisodeParents.get(item);
      let stopped=false,renewed=false,engine=null,attempt=0,localUrl=item.url;
      const active=()=>!stopped&&video.isConnected&&pl?.id===relation.playlistId&&getActivePlaylist()?.id===pl.id&&isVisibleCategory(item)&&isVisibleCategory(relation.parent);
      const fail=reason=>{if(active())onError?.(reason);};
      const play=address=>{
        if(!active())return;
        const token=++attempt;
        engine=attachResolvedStream(video,address,()=>{if(active()&&token===attempt)onReady?.();},reason=>{
          if(!active()||token!==attempt)return;
          if(renewed||!getPlaylistSource(pl)||!LumiaCatalog.mayRenewEpisode(reason)){fail(reason);return;}
          renewed=true;attempt++;setVodStatus('Renovando acesso ao episódio…');
          Promise.resolve().then(async()=>{
            if(!active())return;
            if(engine){engine.destroy();engine=null;}
            const episodes=await fetchSeriesEpisodes(relation.parent,pl,true);
            if(!active())return;
            const match=LumiaCatalog.matchItem(episodes,item);
            if(!match||!isVisibleCategory(match))throw Error('Episódio indisponível ou duplicado na lista atualizada.');
            localUrl=match.url;item.url=localUrl;play(localUrl);
          }).catch(e=>fail(e.message||'Falha ao renovar episódio.'));
        });
      };
      play(localUrl);
      return {destroy(){stopped=true;attempt++;if(engine){engine.destroy();engine=null;}}};
    }
    function seriesEpisodes(item){
      if(!item||!isVisibleCategory(item))return [];
      const sortEpisodes=(a,b)=>{const x=LumiaVod.episodeInfo(a.name),y=LumiaVod.episodeInfo(b.name);return x&&y?x.season-y.season||x.episode-y.episode:0;};
      if(isSeriesCatalog(item))return (seriesCache.get(item.id)?.episodes||[]).filter(isVisibleCategory).slice().sort(sortEpisodes);
      const info=LumiaVod.episodeInfo(item.name);if(!info)return [item];
      const group=LumiaVod.groupKey(info.name,item.category);
      return ((getActivePlaylist()||{}).items||[]).filter(x=>{if(x.type!=='series'||isSeriesCatalog(x)||!isVisibleCategory(x))return false;const ep=LumiaVod.episodeInfo(x.name);return ep&&LumiaVod.groupKey(ep.name,x.category)===group;}).sort(sortEpisodes);
    }
    function vodDetailPlayback(item){
      const list=item.type==='series'?seriesEpisodes(item):[item];
      let index=Math.max(0,list.indexOf(item));
      if(isSeriesCatalog(item)){
        let latest=-1;
        list.forEach((ep,i)=>{const h=historyEntry(ep);if(LumiaVod.resumable(h)&&(latest<0||h.at>historyEntry(list[latest]).at))latest=i;});
        if(latest>=0)index=latest;
        else {const next=list.findIndex(ep=>!historyEntry(ep).finished);if(next>=0)index=next;}
      }
      return {list,index,entry:list[index]?historyEntry(list[index]):{}};
    }
    async function playSelectedVod(restart){
      const item=selectedVodItem;if(!item)return;
      const pl=getActivePlaylist(),type=catalogType;
      let target=vodDetailPlayback(item);
      if(!target.list.length&&isSeriesCatalog(item)){
        await loadSeriesCatalog(item,type);
        if(selectedVodItem!==item||getActivePlaylist()!==pl)return;
        target=vodDetailPlayback(item);
      }
      if(target.list.length)openFullscreenPlayer(target.list,target.index,{restart:!!restart});
    }
    function episodeSeason(ep){return LumiaVod.episodeInfo(ep.name)?.season||1;}
    function selectVodSeason(n){selectedSeason=n;renderVodGridScreen(document.getElementById('app-main'),catalogType);focusVodDialog();}

    function renderVodDetailsModal(item, type) {
      const isSeries = item.type === 'series';
      const state=seriesCache.get(item.id),episodes=isSeries?seriesEpisodes(item):[];
      const target=vodDetailPlayback(item),resume=LumiaVod.resumable(target.entry);const seasons=[...new Set(episodes.map(episodeSeason))].sort((a,b)=>a-b);const season=seasons.includes(selectedSeason)?selectedSeason:seasons[0];
      return `
        <div data-vod-dialog="true" role="dialog" aria-modal="true" aria-label="Detalhes do título" class="fixed inset-0 z-40 bg-black/85 backdrop-blur-xl flex items-center justify-center p-4 md:p-8">
          <div data-tv-scroll class="vod-dialog-panel w-full max-w-3xl bg-slate-950/95 border-2 border-white/30 rounded-3xl p-6 shadow-2xl flex flex-col md:flex-row gap-6 max-h-[90vh] overflow-y-auto no-scrollbar">
            <img alt="" src="${safeArtwork(item.logo)||'assets/poster-placeholder.png'}" onerror="this.onerror=null;this.src='assets/poster-placeholder.png'" class="w-40 md:w-48 aspect-[2/3] rounded-2xl object-cover border-2 border-white/20 mx-auto md:mx-0 shrink-0" />
            <div class="flex-1 flex flex-col justify-between">
              <div>
                <span class="px-3 py-1 rounded-full bg-purple-600/40 text-purple-200 text-xs font-extrabold uppercase">${sportsEscape(item.category)} • ${sportsEscape(item.year || 'Ano não informado')} • ★ ${sportsEscape(item.rating || 'Sem avaliação')}</span>
                <h2 class="text-2xl font-black text-white mt-2">${sportsEscape(item.name)}</h2>
                <p class="text-xs md:text-sm text-white/80 mt-2 leading-relaxed">${sportsEscape(item.synopsis || 'Título disponível no catálogo LumiaPlay.')}</p>

                ${isSeries ? `
                  <div class="mt-4 space-y-2">
                    <div class="flex gap-2 overflow-x-auto no-scrollbar">
                      ${seasons.map(n=>`<button type="button" class="tv-focusable p-2 rounded ${n===season?'bg-white text-slate-950':'bg-white/10'}" aria-pressed="${n===season}" onclick="selectVodSeason(${n})">Temporada ${n}</button>`).join('')}
                    </div>
                    <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      ${episodes.map((ep,i)=>{if(episodeSeason(ep)!==season)return '';const h=historyEntry(ep);return `<button class="tv-focusable p-3 rounded bg-white/10 text-left" onclick="openFullscreenPlayer(seriesEpisodes(selectedVodItem),${i})">▶ ${sportsEscape(ep.name)}${h.finished?'<span class="vod-episode-status">✓ Assistido</span>':LumiaVod.resumable(h)?`<span class="vod-episode-status">Continuar em ${LumiaVod.time(h.position)}</span>`:''}</button>`;}).join('')}
                      ${isSeriesCatalog(item)&&!episodes.length?`<div class="text-xs text-white/80">${state?.loading?'Carregando episódios…':sportsEscape(state?.error||'Episódios ainda não carregados')} ${state?.loading?'':`<button class="tv-focusable p-2 bg-white/10" onclick="loadSeriesCatalog(selectedVodItem,'${type}')">Tentar novamente</button>`}</div>`:''}
                    </div>
                  </div>
                ` : ''}
              </div>

              ${resume?`<div class="vod-resume-detail"><strong>${isSeries?sportsEscape(target.list[target.index].name):'Progresso salvo'}</strong><span>${LumiaVod.time(target.entry.position)}${target.entry.duration?' de '+LumiaVod.time(target.entry.duration):''}</span>${target.entry.duration?`<div class="vod-progress-track"><i style="width:${LumiaVod.percent(target.entry)}%"></i></div>`:''}</div>`:''}
              <div class="flex flex-wrap items-center gap-3 mt-6 pt-4 border-t border-white/15">
                <button
                  data-vod-primary="true" ${isSeries&&!episodes.length&&state?.loading?'disabled aria-disabled="true"':''} onclick="playSelectedVod(false)"
                  class="tv-focusable px-6 py-3 rounded-2xl bg-white text-slate-950 font-black text-sm cursor-pointer shadow-lg">
                  ▶ ${isSeries&&!episodes.length?'Carregar episódios':resume?'Continuar assistindo':'Assistir agora'}
                </button>
                ${resume?`<button class="tv-focusable px-4 py-3 rounded-2xl bg-white/10 text-white font-extrabold text-sm" onclick="playSelectedVod(true)">↺ Recomeçar</button>`:''}
                <button
                  data-vod-favorite="true" onclick="toggleVodFavorite('${type}')"
                  class="tv-focusable px-4 py-3 rounded-2xl bg-white/10 text-white font-extrabold text-sm cursor-pointer">
                  ${item.favorite ? '★ Favorito' : '☆ Favoritar'}
                </button>
                <button
                  onclick="closeVodDetails('${type}')"
                  class="tv-focusable px-4 py-3 rounded-2xl bg-rose-900/70 text-white font-extrabold text-sm ml-auto cursor-pointer">
                  Fechar
                </button>
              </div>
            </div>
          </div>
        </div>
      `;
    }

    // -------------------------------------------------------------------------
    // TELA 5: LISTAS & ADICIONAR LISTA DE REPRODUÇÃO (URL, ARQUIVO, #EXTM3U, XC)
    // -------------------------------------------------------------------------
    let listSyncBusy=false;
    function playlistKind(pl){return pl.id.startsWith('cloud-')?'cloud':pl.type==='xc'?'xc':'m3u';}
    function playlistCounts(pl){const counts={canais:0,filmes:0,series:0,total:0};for(const i of pl.items||[]){counts.total++;if(['canais','filmes','series'].includes(i.type))counts[i.type]++;}return counts;}
    function visiblePlaylistRows(lists,query,filter,sort,active){const q=String(query||'').trim().toLocaleLowerCase(currentLocale());return lists.map((pl,index)=>({pl,index,kind:playlistKind(pl),counts:playlistCounts(pl)})).filter(x=>(filter==='all'||x.kind===filter)&&(!q||String(x.pl.name||'').toLocaleLowerCase(currentLocale()).includes(q))).sort((a,b)=>Number(b.pl.id===active)-Number(a.pl.id===active)|| (sort==='name'?String(a.pl.name).localeCompare(String(b.pl.name),currentLocale()):sort==='size'?b.counts.total-a.counts.total:a.index-b.index));}
    function renderListsScreen(container) {
      container.innerHTML=`
        <div class="w-full h-full min-h-0 overflow-y-auto flex flex-col px-3 sm:px-6 lg:px-10 py-3 screen-animate" data-tv-scroll>
          <div class="w-full max-w-6xl mx-auto space-y-4 pb-6">
            <header class="flex items-center gap-3">
              <button id="lists-back" class="tv-focusable w-11 h-11 shrink-0 rounded-xl bg-white/10 border border-white/20 font-bold" aria-label="Voltar">←</button>
              <div class="min-w-0 flex-1"><h1 class="text-2xl md:text-3xl font-black" id="lists-title"></h1><p class="text-xs text-white/70 mt-1" id="lists-subtitle"></p></div>
            </header>
            <div class="grid grid-cols-2 sm:grid-cols-3 gap-2">
              <button id="list-add" data-default-focus="true" class="tv-focusable min-h-[52px] rounded-xl bg-white text-slate-950 font-black px-3 py-3 text-sm"></button>
              <button id="list-sync" class="tv-focusable min-h-[52px] rounded-xl bg-purple-600 border border-white/20 font-bold px-3 py-3 text-sm"></button>
              <button id="list-pair" class="tv-focusable col-span-2 sm:col-span-1 min-h-[52px] rounded-xl bg-white/10 border border-white/20 font-bold px-3 py-3 text-sm"></button>
            </div>
            <section class="rounded-2xl bg-slate-950/55 border border-white/15 p-3 space-y-3">
              <p id="list-result" class="text-xs text-white/70" role="status" aria-live="polite"></p>
              <div id="list-cards" class="space-y-3"></div>
            </section>
            <section class="rounded-2xl bg-slate-950/75 border border-white/15 p-4 flex flex-wrap items-center justify-between gap-3">
              <div class="min-w-0"><h2 id="list-device-title" class="text-sm font-bold"></h2><p class="text-xs text-white/70 mt-1 font-mono break-all" id="list-device-id"></p></div>
              <button id="list-device-settings" class="tv-focusable rounded-xl bg-white/10 border border-white/20 px-4 py-3 text-xs font-bold"></button>
            </section>
          </div>
        </div>`;
      const $=id=>container.querySelector('#'+id);
      container.querySelector('#lists-back').setAttribute('aria-label',tr('Voltar'));
      const put=(id,value)=>{$(id).textContent=value;};
      const node=(tag,cls,value)=>{const el=document.createElement(tag);el.className=cls;if(value!==undefined)el.textContent=value;return el;};
      const labels={xc:'Conta XC',m3u:'M3U',cloud:'Nuvem'};
      const action=(label,fn,cls='bg-white/10 border-white/15')=>{const b=node('button','tv-focusable min-h-[42px] px-3 py-2 rounded-lg border font-bold text-xs '+cls,tr(label));b.type='button';b.onclick=fn;return b;};
      put('lists-title',tr('Minhas listas'));put('lists-subtitle',tr('Organize suas listas e escolha o conteúdo que deseja assistir.'));
      put('list-add','＋ '+tr('Adicionar lista'));put('list-sync','↻ '+tr(listSyncBusy?'Sincronizando…':'Sincronizar'));put('list-pair','▣ '+tr('Vincular pelo celular'));
      put('list-device-title',tr('Este dispositivo'));put('list-device-id',appState.macAddress||'—');put('list-device-settings',tr('Identificação'));
      $('lists-back').onclick=()=>navigateTo('home');
      $('list-add').onclick=()=>{refreshingPlaylistId=null;addPlaylistMode='m3u';navigateTo('add-playlist');};
      $('list-pair').onclick=()=>{refreshingPlaylistId=null;navigateTo('add-playlist');requestAnimationFrame(()=>document.getElementById('tv-pairing-qr')?.scrollIntoView({block:'center'}));};
      $('list-device-settings').onclick=()=>{settingsSection=0;navigateTo('settings');};
      $('list-sync').disabled=listSyncBusy;$('list-sync').onclick=async()=>{if(listSyncBusy)return;listSyncBusy=true;$('list-sync').disabled=true;put('list-sync',tr('Sincronizando…'));try{await syncActivePlaylist();}finally{listSyncBusy=false;if(currentScreen==='lists')renderListsScreen(document.getElementById('app-main'));}};
      const cards=$('list-cards');
      function drawCards(){
        const rows=visiblePlaylistRows(appState.playlists,'','all','active',appState.activePlaylistId);
        cards.replaceChildren();put('list-result',rows.length.toLocaleString(currentLocale())+' '+tr('listas'));
        if(!appState.playlists.length){const empty=node('div','p-6 text-center rounded-xl border border-dashed border-white/20 text-white/70',tr('Nenhuma lista cadastrada. Adicione uma lista ou sincronize com a nuvem.'));cards.appendChild(empty);empty.appendChild(action('Adicionar lista',()=>{refreshingPlaylistId=null;addPlaylistMode='m3u';navigateTo('add-playlist');},'bg-white text-slate-950 border-white mt-3 block mx-auto'));return;}
        for(const {pl,index,kind,counts} of rows){
          const active=pl.id===appState.activePlaylistId,local=kind==='xc'||kind==='m3u';
          const card=node('article','rounded-xl p-3 sm:p-4 border '+(active?'border-emerald-400/70 bg-emerald-950/30':'border-white/15 bg-slate-950/65'));
          const top=node('div','flex items-start justify-between gap-2');const title=node('div','min-w-0 flex-1');title.appendChild(node('h2','font-black text-base sm:text-lg break-words',pl.name||tr('Sem nome')));
          const tags=node('div','flex flex-wrap gap-2 mt-2');tags.appendChild(node('span','rounded-md bg-purple-500/20 px-2 py-1 text-xs font-bold',tr(labels[kind])));
          if(active)tags.appendChild(node('span','rounded-md bg-emerald-500/20 text-emerald-200 px-2 py-1 text-xs font-bold',tr('ATIVA')));
          title.appendChild(tags);top.appendChild(title);top.appendChild(node('span','text-xs text-white/70 shrink-0',counts.total.toLocaleString(currentLocale())+' '+tr('itens')));card.appendChild(top);
          const metrics=node('div','grid grid-cols-3 gap-2 my-3');for(const [key,label] of [['canais','Canais'],['filmes','Filmes'],['series','Séries']]){const m=node('div','rounded-lg bg-white/5 p-2 min-w-0');m.append(node('div','font-bold text-sm',counts[key].toLocaleString(currentLocale())),node('div','text-[10px] text-white/65',tr(label)));metrics.appendChild(m);}card.appendChild(metrics);
          const hint=kind==='cloud'?'Lista vinculada à nuvem.':pl.direct?'Conexão direta HTTPS. Após reiniciar, renove o acesso.':'Catálogo local. Renove o acesso se a reprodução expirar.';
          card.appendChild(node('p','text-xs text-white/60 mb-3',tr(hint)));
          const actions=node('div','flex flex-wrap gap-2');actions.appendChild(action(active?'Abrir lista':'Ativar e abrir',()=>activateAndOpenPlaylist(pl.id),'bg-white text-slate-950 border-white'));
          if(local){actions.appendChild(action('Renovar acesso',()=>beginPlaylistRefresh(index)));actions.appendChild(action('Renomear',()=>{details.replaceChildren();details.classList.remove('hidden');const input=node('input','tv-focusable bg-slate-900 border border-white/25 rounded-lg p-3 w-full text-sm');input.value=pl.name||'';input.maxLength=100;input.setAttribute('aria-label',tr('Nome da lista'));const line=node('div','flex flex-wrap gap-2 mt-2');line.append(action('Salvar',async()=>{const name=input.value.trim();if(!name){showToast(tr('Informe o nome da lista.'),'error');return;}pl.name=name;await persistImportedLists();if(currentScreen==='lists')renderListsScreen(container);showToast(tr('Nome atualizado.'));}),action('Cancelar',()=>{details.classList.add('hidden');details.replaceChildren();}));details.append(input,line);setFocusedElement(input);}));}
          {actions.appendChild(action('Remover da TV',()=>{details.replaceChildren();details.classList.remove('hidden');details.appendChild(node('p','text-sm text-rose-200 mb-2',tr(kind==='cloud'?'Remover a cópia desta TV? A lista poderá voltar na sincronização.':'Remover esta lista da TV?')));const line=node('div','flex flex-wrap gap-2');line.append(action('Confirmar remoção',()=>deletePlaylistById(pl.id),'bg-rose-900/70 border-rose-400/30'),action('Cancelar',()=>{details.classList.add('hidden');details.replaceChildren();}));details.appendChild(line);setFocusedElement(line.lastChild);},'bg-rose-950/50 text-rose-200 border-rose-400/25'));}
          const details=node('div','hidden mt-3 pt-3 border-t border-white/15');card.append(actions,details);cards.appendChild(card);
        }
      }
      drawCards();
    }

    function playlistDatabase(){return new Promise((resolve,reject)=>{const req=indexedDB.open('galax-playlists',1);req.onupgradeneeded=()=>req.result.createObjectStore('state');req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);});}
    async function persistImportedLists(){try{const db=await playlistDatabase();await new Promise((resolve,reject)=>{const tx=db.transaction('state','readwrite');const lists=appState.playlists.filter(p=>p.id!=='pl-demo-m3u'&&!p.id.startsWith('cloud-')).map(p=>({id:p.id,name:p.name,type:p.type,url:'',renewal:LumiaRecovery.validRef(p.renewal)?p.renewal:undefined,direct:!!p.direct,items:p.direct?p.items.map(i=>({...i,url:'',logo:''})):p.items}));for(const pl of appState.playlists)if(pl.id.startsWith('cloud-'))cloudFavoriteRecords[pl.id]=LumiaRecovery.favorites(pl.items||[]);tx.objectStore('state').put({lists,cloudFavorites:cloudFavoriteRecords,active:preferredCloudList||appState.activePlaylistId},'catalog');tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error);});db.close();}catch(e){showToast('Não foi possível salvar as listas neste dispositivo.','error');}}
    async function restoreImportedLists(){try{const db=await playlistDatabase();const saved=await new Promise((resolve,reject)=>{const req=db.transaction('state').objectStore('state').get('catalog');req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);});db.close();if(saved&&Array.isArray(saved.lists)){if(saved.cloudFavorites&&typeof saved.cloudFavorites==='object')for(const [id,records] of Object.entries(saved.cloudFavorites))if(id.startsWith('cloud-')&&Array.isArray(records))cloudFavoriteRecords[id]=records.filter(x=>x&&typeof x.name==='string'&&typeof x.type==='string');if(typeof saved.active==='string'&&saved.active.startsWith('cloud-'))preferredCloudList=saved.active;const lists=saved.lists.filter(p=>p&&Array.isArray(p.items)&&typeof p.id==='string'&&p.id!=='pl-demo-m3u');let repaired=0;for(const p of lists)repaired+=repairSavedCatalogTypes(p.items);appState.playlists=[...lists,...appState.playlists];appState.activePlaylistId=appState.playlists.some(p=>p.id===saved.active)?saved.active:appState.playlists[0]?.id||null;if(repaired||lists.length!==saved.lists.length||(saved.active!==appState.activePlaylistId&&!preferredCloudList))await persistImportedLists();}}catch(e){console.warn('Local playlist restore unavailable');}}
    function activateAndOpenPlaylist(plId) {
      preferredCloudList=null;appState.activePlaylistId = plId;
      persistImportedLists();
      const pl = getActivePlaylist();
      if(!pl)return;
      if(pl.direct&&!temporaryPlaylistSources.has(pl.id)){showToast('Renove o acesso direto. A URL não é salva neste dispositivo.','info');beginPlaylistRefresh(appState.playlists.indexOf(pl));return;}
      selectedCategory='TODOS';activeLiveChannelId=null;
      const items=pl.items||[];
      showToast(`Lista "${pl.name}" ativada (${items.length} itens)!`);
      navigateTo('catalog', { catalogType: items.some(i=>i.type==='canais')?'canais':items.some(i=>i.type==='filmes')?'filmes':'series' });
    }

    function deletePlaylistById(plId) {
      appState.playlists = appState.playlists.filter(p => p.id !== plId);
      temporaryPlaylistSources.delete(plId);playbackImports.delete(plId);
      if (appState.activePlaylistId === plId) {
        appState.activePlaylistId = appState.playlists[0]?.id||null;
      }
      persistImportedLists();
      showToast(tr('Lista removida.'), 'info');
      renderListsScreen(document.getElementById('app-main'));
    }

    function renderAddPlaylistScreen(container) {
      container.innerHTML = `
        <div class="w-full min-w-0 h-full flex flex-col px-3 sm:px-5 md:px-14 pt-2 pb-2 overflow-y-auto overflow-x-hidden no-scrollbar screen-animate" data-tv-scroll>
          <div class="w-full min-w-0 max-w-2xl mx-auto flex flex-col items-center">
            <h1 class="text-2xl md:text-3xl font-black text-white text-center mb-3">Adicionar lista de reprodução</h1>

            <!-- Abas: URL M3U / M3U8 | Conta XC -->
            <div class="flex flex-wrap items-center justify-center gap-2 mb-3">
              <button type="button" onclick="addPlaylistMode = 'm3u'; renderAddPlaylistScreen(document.getElementById('app-main'))" class="tv-focusable px-4 py-1.5 rounded-full font-extrabold text-xs border-2 ${addPlaylistMode === 'm3u' ? 'bg-white text-purple-950 border-white' : 'bg-purple-950/70 text-white border-white/20'}">
                URL M3U / M3U8
              </button>
              <button type="button" onclick="addPlaylistMode = 'xc'; renderAddPlaylistScreen(document.getElementById('app-main'))" class="tv-focusable px-4 py-1.5 rounded-full font-extrabold text-xs border-2 ${addPlaylistMode === 'xc' ? 'bg-white text-purple-950 border-white' : 'bg-purple-950/70 text-white border-white/20'}">
                Conta XC
              </button>
            </div>

            <form onsubmit="handleAddNewPlaylistForm(event)" class="w-full min-w-0 space-y-2.5">
              <input id="new-pl-name" data-default-focus="true" type="text" placeholder="Nome da Lista (ex: Minha Lista IPTV)" required class="tv-focusable w-full px-4 py-2.5 rounded-xl bg-white/15 text-white placeholder-white/75 font-bold text-sm border-2 border-white/20" />

              ${addPlaylistMode === 'm3u' ? `
                <input id="new-pl-url" autocomplete="off" autocapitalize="none" spellcheck="false" type="url" placeholder="URL M3U / M3U8 (ex: https://iptv-org.github.io/iptv/countries/br.m3u)" required class="tv-focusable w-full px-4 py-2.5 rounded-xl bg-white/15 text-white placeholder-white/75 font-mono text-xs md:text-sm border-2 border-white/20" />
                <input id="new-pl-epg" type="url" placeholder="URL EPG Externo (Opcional)" class="tv-focusable w-full px-4 py-2 rounded-xl bg-white/15 text-white placeholder-white/75 font-mono text-xs border-2 border-white/20" />

              ` : addPlaylistMode === 'file' ? `
                <div class="p-4 rounded-xl bg-white/10 border-2 border-dashed border-white/35 text-center space-y-2">
                  <p class="text-xs font-bold text-purple-100">Selecione um arquivo <strong>.m3u</strong>, <strong>.m3u8</strong> ou <strong>.txt</strong> do seu computador/celular (lê instantaneamente sem erro de CORS):</p>
                  <input id="new-pl-file" type="file" accept=".m3u,.m3u8,.txt" required class="block w-full text-xs text-white file:mr-3 file:py-2 file:px-4 file:rounded-full file:border-0 file:text-xs file:font-black file:bg-white file:text-purple-950 hover:file:bg-purple-100 cursor-pointer" />
                </div>
              ` : addPlaylistMode === 'raw' ? `
                <textarea id="new-pl-raw" rows="4" placeholder="#EXTM3U&#10;#EXTINF:-1 group-title=&quot;ABERTOS&quot;,Canal Teste HD&#10;https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8" required class="tv-focusable w-full px-4 py-2 rounded-xl bg-white/15 text-white placeholder-white/65 font-mono text-xs border-2 border-white/20"></textarea>
              ` : `
                <input id="new-xc-url" type="url" placeholder="URL do Servidor (ex: http://servidor.com:8080)" required class="tv-focusable w-full px-4 py-2 rounded-xl bg-white/15 text-white placeholder-white/75 font-mono text-xs border-2 border-white/20" />
                <div class="grid grid-cols-2 gap-2.5">
                  <input id="new-xc-user" type="text" placeholder="Usuário" required class="tv-focusable w-full px-4 py-2 rounded-xl bg-white/15 text-white placeholder-white/75 text-sm border-2 border-white/20" />
                  <input id="new-xc-pass" type="password" placeholder="Senha" required class="tv-focusable w-full px-4 py-2 rounded-xl bg-white/15 text-white placeholder-white/75 text-sm border-2 border-white/20" />
                </div>
                <button id="xc-check-button" type="button" onclick="checkXcAccount()" class="tv-focusable w-full py-2.5 rounded-xl bg-white/10 border border-white/20 text-sm font-bold">Verificar conta XC</button>
                <div id="xc-check-result" role="status" aria-live="polite" class="hidden text-xs rounded-xl bg-slate-950/70 p-3 whitespace-pre-line"></div>
              `}

              <div id="m3u-loader-status" role="status" aria-live="polite" class="text-center text-xs font-bold text-amber-300 hidden"></div>
              <div id="playlist-import-error" role="alert" class="hidden w-full min-w-0 rounded-xl border border-rose-400/40 bg-rose-950/60 px-3 py-3 text-sm text-rose-100 break-words"></div>

              <div class="flex items-center justify-center gap-4 pt-1">
                <button type="button" onclick="refreshingPlaylistId=null; navigateTo('lists')" class="tv-focusable px-8 py-2 rounded-full bg-purple-950/80 text-white font-extrabold text-sm border-2 border-white/25">Cancelar</button>
                <button id="btn-submit-playlist" type="submit" class="tv-focusable px-10 py-2 rounded-full bg-white text-purple-950 font-black text-sm border-2 border-white shadow-lg">Ok</button>
              </div>
            </form>
          </div>

          <section class="pairing-panel" aria-labelledby="pairing-heading">
            <div class="pairing-copy text-left">
              <h2 id="pairing-heading" class="pairing-heading">Adicionar lista pelo celular</h2>
              <p class="text-sm text-sky-100/90">Escaneie o QR Code com a câmera do celular para conectar esta TV automaticamente.</p>
              <div>
                <p class="pairing-method mb-1">OU ACESSE PELO NAVEGADOR</p>
                <a class="tv-focusable pairing-link" href="https://lumiaplay-portal.onrender.com/" target="_blank" rel="noopener noreferrer">https://lumiaplay-portal.onrender.com/</a>
              </div>
              <p class="text-xs md:text-sm text-white/80">Informe o endereço MAC e a chave do dispositivo exibidos no aplicativo.</p>
              <div id="tv-pairing-status" role="status" aria-live="polite" class="text-xs font-bold text-amber-300">Preparando solicitação de pareamento seguro…</div>
            </div>
            <div class="pairing-qr-frame">
              <div id="tv-pairing-qr" class="flex items-center justify-center text-center text-slate-700 text-xs font-bold">Gerando QR automaticamente…</div>
            </div>
          </section>
        </div>
      `;
      createTvPairingQR();
    }

    // Pareamento: o QR só é exibido quando o backend devolver uma URL temporária.
    // Nunca colocar a chave permanente do dispositivo na URL ou no QR.
    async function loadQrLibrary() {
      if (window.QRCode) return true;
      const sources = [
        'https://cdn.jsdelivr.net/npm/qrcodejs@1.0.0/qrcode.min.js',
        'https://unpkg.com/qrcodejs@1.0.0/qrcode.min.js'
      ];
      for (const src of sources) {
        try {
          await new Promise((resolve, reject) => {
            const script = document.createElement('script');
            script.src = src; script.async = true;
            script.onload = resolve; script.onerror = reject;
            document.head.appendChild(script);
          });
          if (window.QRCode) return true;
        } catch (_) {}
      }
      return false;
    }

    async function createTvPairingQR() {
      const status = document.getElementById('tv-pairing-status');
      const qrBox = document.getElementById('tv-pairing-qr');
      if (!status || !qrBox) return;
      if (!appState.macAddress || !appState.deviceKey) {
        status.textContent = 'Preparando a identificação automática deste dispositivo…';
        status.className = 'text-xs font-bold text-amber-300';
        qrBox.innerHTML = '<div class="p-2 text-center text-slate-700 text-xs font-bold">Identificando dispositivo automaticamente…</div>';
        return;
      }
      status.textContent = 'Solicitando um código temporário e seguro ao servidor…';
      status.className = 'text-xs font-bold text-amber-300';
      qrBox.textContent = 'Gerando QR…';
      try {
        const response = await fetch('https://becjnlcjrodcznucnaeg.supabase.co/functions/v1/galaxstream-api/pairing/create', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'apikey': 'sb_publishable_xKGmWjayJ1aYXhb1YK15Gw_vOJCnCpN' },
          body: JSON.stringify({ mac_address: appState.macAddress, device_key: appState.deviceKey, device_label: 'LumiaPlay Smart TV' })
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok || !data.success || !data.pairing_url) throw new Error(data.message || `API indisponível (HTTP ${response.status}).`);
        const libraryReady = await loadQrLibrary();
        if (!libraryReady) {
          qrBox.innerHTML = '<div class="p-2 text-center text-slate-800 text-xs font-bold">Não foi possível carregar o gerador local do QR. Verifique a conexão da TV e tente novamente.</div>';
          status.textContent = 'A API respondeu, mas a biblioteca de QR não carregou. Tente novamente com a TV conectada à internet.';
          status.className = 'text-xs font-bold text-amber-300';
          return;
        }
        qrBox.replaceChildren();
        let pairingUrl = data.pairing_url;
        try { const u = new URL(pairingUrl); if (['https://galaxstream-portal.onrender.com','https://lumiaplay-portal.onrender.com'].includes(u.origin) && /^[a-f0-9]{32,}$/i.test(appState.deviceKey)) { const fragment = new URLSearchParams(u.hash.slice(1)); fragment.set('key_hint', appState.deviceKey.slice(-4)); u.hash = fragment.toString(); pairingUrl = u.toString(); } } catch (_) { /* Keep the existing server-provided QR URL. */ }
        new QRCode(qrBox, { text: pairingUrl, width: 320, height: 320, colorDark: '#080b18', colorLight: '#ffffff', correctLevel: QRCode.CorrectLevel.M });
        const qrImage = qrBox.querySelector('img');
        if (qrImage) { qrImage.alt = 'QR Code temporário para vincular esta Smart TV'; qrImage.style.width = '100%'; qrImage.style.height = '100%'; qrImage.style.display = 'block'; }
        const qrCanvas = qrBox.querySelector('canvas');
        if (qrCanvas) { qrCanvas.style.width = '100%'; qrCanvas.style.height = '100%'; qrCanvas.style.display = 'block'; }
        status.textContent = 'QR Code gerado. Escaneie com o celular para vincular esta TV.';
        status.className = 'text-xs font-bold text-emerald-300';
      } catch (err) {
        qrBox.innerHTML = '<div class="p-2 text-center text-slate-800 text-xs font-bold">QR aguardando conexão com o servidor</div>';
        status.textContent = 'Não foi possível gerar o QR: ' + (err.message || 'falha de comunicação com a API.');
        status.className = 'text-xs font-bold text-rose-300';
        console.warn('Falha ao gerar QR de pareamento:', err);
      }
    }

    async function checkXcAccount(){const server=document.getElementById('new-xc-url')?.value.trim(),user=document.getElementById('new-xc-user')?.value.trim(),pass=document.getElementById('new-xc-pass')?.value;const b=document.getElementById('xc-check-button'),out=document.getElementById('xc-check-result');if(!b||!out)return;out.classList.remove('hidden');if(!server||!user||!pass){out.textContent='Preencha servidor, usuário e senha.';return;}b.disabled=true;out.textContent='Verificando com o fornecedor…';try{const res=await authenticatedProxyFetch('https://galaxstream-xc-proxy.onrender.com/xc/check',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({server,user,pass})});const data=await res.json();if(!res.ok)throw Error(data.error||'Consulta indisponível');const status={active:'Ativa',expired:'Expirada',disabled:'Desativada',banned:'Bloqueada',unauthorized:'Não autorizada',unknown:'Não reconhecida'};const lines=['Conta: '+(status[data.status]||'Não verificada'),'Autorização: '+(data.authorized?'Confirmada':'Recusada')];if(data.expiresAt)lines.push('Vencimento: '+new Date(data.expiresAt).toLocaleString(currentLocale()));if(data.activeConnections!==null&&data.maxConnections!==null)lines.push('Conexões informadas pelo fornecedor: '+data.activeConnections+' / '+data.maxConnections);if(data.formats?.length)lines.push('Formatos permitidos: '+data.formats.join(', '));out.textContent=lines.join('\n');}catch(e){out.textContent='Não foi possível verificar: '+(e.message==='Failed to fetch'?'conexão indisponível':e.message);}finally{b.disabled=false;}}
    async function handleAddNewPlaylistForm(e) {
      e.preventDefault();
      const name = document.getElementById('new-pl-name').value.trim() || 'Nova Lista M3U';
      const statusEl = document.getElementById('m3u-loader-status');
      const submitBtn = document.getElementById('btn-submit-playlist');

      const setLoaderStatus = (msg) => {
        if (statusEl) {
          statusEl.textContent = msg;
          statusEl.classList.remove('hidden');
        }
      };

      if (submitBtn) submitBtn.disabled = true;
      const errorEl=document.getElementById('playlist-import-error');if(errorEl){errorEl.textContent='';errorEl.classList.add('hidden');}

      try {
        let parsedItems = [];
        let urlLabel = '', temporarySource=null,direct=false,renewalRef=null;

        if (addPlaylistMode === 'm3u') {
          urlLabel = document.getElementById('new-pl-url').value.trim();
          direct=false;
          temporarySource=urlLabel;
          setLoaderStatus('Importando lista pelo servidor seguro…');
          const response=await authenticatedProxyFetch('https://galaxstream-xc-proxy.onrender.com/m3u',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({url:urlLabel})});
          const result=await response.json();
          if(!response.ok||!result.playlist)throw Error(result.error||'Falha na importação');
          parsedItems=parseCompleteProxyCatalog(result);renewalRef=LumiaRecovery.validRef(result.renewal)?result.renewal:null;
        } else if (addPlaylistMode === 'xc') {
          const server = document.getElementById('new-xc-url').value.trim().replace(/\/+$/, '');
          const user = document.getElementById('new-xc-user').value.trim();
          const pass = document.getElementById('new-xc-pass').value;
          temporarySource={server,user,pass};
          urlLabel=server;
          setLoaderStatus('Conectando à Conta XC pelo servidor seguro…');
          const response = await authenticatedProxyFetch('https://galaxstream-xc-proxy.onrender.com/xc',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({server,user,pass,output:preferredXcOutput()})});
          const result=await response.json();
          if(!response.ok || !result.playlist)throw Error(result.error||'Falha na Conta XC');
          parsedItems = parseCompleteProxyCatalog(result);renewalRef=LumiaRecovery.validRef(result.renewal)?result.renewal:null;
          urlLabel=server;
        }

        if (parsedItems.length === 0) {
          showToast('Nenhum stream válido encontrado na lista informada.', 'error');
          if (statusEl) statusEl.classList.add('hidden');
          if (submitBtn) submitBtn.disabled = false;
          return;
        }

        const finalItems = parsedItems;
        const firstCatalog = finalItems.some(i=>i.type==='canais')?'canais':finalItems.some(i=>i.type==='filmes')?'filmes':'series';

        const previous=appState.playlists.find(p=>p.id===refreshingPlaylistId);
        if(previous){const saved=new Map((previous.items||[]).map(i=>[JSON.stringify([i.type,i.category,i.name,i.number]),i]));for(const item of finalItems){const old=saved.get(JSON.stringify([item.type,item.category,item.name,item.number]));if(old){item.favorite=!!old.favorite;item.epg=old.epg||[];}}}
        const newPl = {
          id: previous?.id || 'pl-' + Date.now(),
          name,
          type: addPlaylistMode === 'xc' ? 'xc' : 'm3u',
          url: direct?'':urlLabel,
          renewal:renewalRef,
          direct,
          items: finalItems
        };

        if(previous){appState.playlists[appState.playlists.indexOf(previous)]=newPl;playbackImports.delete(previous.id);}else appState.playlists.unshift(newPl);
        refreshingPlaylistId=null;
        if(temporarySource)temporaryPlaylistSources.set(newPl.id,temporarySource);
        preferredCloudList=null;appState.activePlaylistId = newPl.id;
        await persistImportedLists();
        const epgSource=document.getElementById('new-pl-epg')?.value.trim();
        if(epgSource)importXmltv(newPl,epgSource).then(n=>showToast(n+' programas importados.')).catch(e=>showToast('EPG: '+e.message,'error'));
        selectedCategory = 'TODOS';
        activeLiveChannelId = null;
        showToast(`"${name}" carregada: ${importedCatalogSummary(finalItems)}!`);
        navigateTo('catalog', { catalogType: firstCatalog });
      } catch (err) {
        const reason=String(err?.message||'Falha na importação');const denied=/Fornecedor retornou HTTP (401|403)/.test(reason);const limited=/HTTP 429|Limite temporário/i.test(reason);const status=denied?reason.match(/(401|403)/)[1]:null;const detail=status==='403'?'O fornecedor recusou a solicitação de catálogo (HTTP 403). Se a lista funciona em outro aplicativo, confirme com o fornecedor se o acesso pelo servidor Render e pelo LumiaPlay é autorizado. A causa exata da recusa não foi informada. Nenhuma troca automática de rota foi realizada.':status==='401'?'O fornecedor não autorizou a conta (HTTP 401). Confira usuário, senha e validade do acesso.':limited?'Limite temporário de solicitações. Tente novamente mais tarde.':reason==='Failed to fetch'?'Servidor intermediário inacessível. Tente novamente.':reason;
        if(errorEl){errorEl.textContent=detail;errorEl.classList.remove('hidden');}showToast(denied?'Fornecedor recusou o acesso à lista.':limited?'Limite temporário de solicitações.':'Não foi possível importar a lista.', 'error');
        if (statusEl) statusEl.classList.add('hidden');
      } finally {
        if (submitBtn) submitBtn.disabled = false;
      }
    }

    // -------------------------------------------------------------------------
    // TELA 6: CONFIGURAÇÕES & MODAL INTEGRADO DO PORTAL WEB (Portal LumiaPlay)
    // -------------------------------------------------------------------------
    function updateDeviceFooterHeight(){const footer=document.getElementById('app-footer');if(footer)document.documentElement.style.setProperty('--device-footer-height',footer.getBoundingClientRect().height+'px');}
    function refreshDeviceFooter() {
      const keyEl = document.getElementById('footer-device-key');
      const macEl = document.getElementById('footer-mac-address');
      if (keyEl) keyEl.textContent = appState.deviceKey ? String(appState.deviceKey).slice(-10) : 'Não configurada';
      if (macEl) macEl.textContent = appState.macAddress || 'Não configurado';
      updateDeviceFooterHeight();
    }

    const tvPrefs = (() => { try { return Object.assign({ language:'pt-BR', theme:'original', sports:true, rtl:false, livePlayer:'auto', liveBuffer:'stable', vodPlayer:'auto' }, JSON.parse(localStorage.getItem('galax_preferences') || '{}')); } catch (_) { return {theme:'original',sports:true,rtl:false,livePlayer:'auto',liveBuffer:'stable',vodPlayer:'auto'}; } })();
    let settingsSection = 0;
    const settingsLabels = ['Informação geral','Alterar imagem de fundo','Mudar idioma','Alterar formato de fluxo','Gerenciar categorias','Categorias rápidas','Categorias personalizadas','Alterar código PIN','Limpar armazenamento','Ajustes de tempo','Destaques da página inicial','EPG do canal focado','EPG no horário do servidor','Próximo episódio automático','Modo RTL (para árabe)','Cancelar assinatura','Ajuste do player'];
    const languageNames={"pt-BR":"Português (Brasil)","pt-PT":"Português (Portugal)","en":"English","es":"Español","fr":"Français","it":"Italiano","de":"Deutsch","ar":"العربية"};
    const languageTitles={"pt-BR":"Ajustes","pt-PT":"Definições","en":"Settings","es":"Configuración","fr":"Paramètres","it":"Impostazioni","de":"Einstellungen","ar":"الإعدادات"};
    const languageLabels={"pt-PT":["Informação geral","Alterar imagem de fundo","Alterar idioma","Alterar formato de transmissão","Gerir categorias","Categorias rápidas","Categorias personalizadas","Alterar PIN","Limpar armazenamento","Definições de hora","Destaques da página inicial","EPG do canal selecionado","EPG na hora do servidor","Próximo episódio automático","Modo RTL","Cancelar subscrição","Definições do leitor"],"en":["General information","Change background","Change language","Stream format","Manage categories","Quick categories","Custom categories","Change PIN","Clear storage","Time settings","Home highlights","Focused channel EPG","Server time EPG","Auto next episode","RTL mode","Cancel subscription","Player settings"],"es":["Información general","Cambiar fondo","Cambiar idioma","Formato de transmisión","Gestionar categorías","Categorías rápidas","Categorías personalizadas","Cambiar PIN","Borrar almacenamiento","Ajustes de hora","Destacados de inicio","EPG del canal seleccionado","EPG en hora del servidor","Siguiente episodio automático","Modo RTL","Cancelar suscripción","Ajustes del reproductor"],"fr":["Informations générales","Changer le fond","Changer la langue","Format du flux","Gérer les catégories","Catégories rapides","Catégories personnalisées","Modifier le PIN","Vider le stockage","Réglages horaires","Accueil à la une","EPG de la chaîne sélectionnée","EPG à l’heure du serveur","Épisode suivant automatique","Mode RTL","Annuler abonnement","Réglages du lecteur"],"it":["Informazioni generali","Cambia sfondo","Cambia lingua","Formato flusso","Gestisci categorie","Categorie rapide","Categorie personalizzate","Cambia PIN","Cancella memoria","Impostazioni orario","In evidenza","EPG canale selezionato","EPG ora server","Prossimo episodio automatico","Modalità RTL","Annulla abbonamento","Impostazioni lettore"],"de":["Allgemeine Informationen","Hintergrund ändern","Sprache ändern","Streamformat","Kategorien verwalten","Schnellkategorien","Eigene Kategorien","PIN ändern","Speicher leeren","Zeiteinstellungen","Startseiten-Highlights","EPG des gewählten Senders","EPG in Serverzeit","Nächste Folge automatisch","RTL-Modus","Abo kündigen","Player-Einstellungen"],"ar":["معلومات عامة","تغيير الخلفية","تغيير اللغة","صيغة البث","إدارة الفئات","فئات سريعة","فئات مخصصة","تغيير الرمز","مسح التخزين","إعدادات الوقت","أبرز محتويات الرئيسية","دليل القناة المحددة","دليل بتوقيت الخادم","الحلقة التالية تلقائياً","وضع RTL","إلغاء الاشتراك","إعدادات المشغل"]};
    const settingText={"Original":["Original","Original","Original","Original","Originale","Original","أصلي"],"Escuro":["Escuro","Dark","Oscuro","Sombre","Scuro","Dunkel","داكن"],"Azul":["Azul","Blue","Azul","Bleu","Blu","Blau","أزرق"],"Mostrar barra de jogos":["Mostrar barra de jogos","Show sports bar","Mostrar barra de partidos","Afficher les matchs","Mostra barra partite","Sportleiste anzeigen","إظهار شريط المباريات"],"Ocultar barra de jogos":["Ocultar barra de jogos","Hide sports bar","Ocultar barra de partidos","Masquer les matchs","Nascondi barra partite","Sportleiste ausblenden","إخفاء شريط المباريات"],"Esquerda para direita":["Esquerda para direita","Left to right","Izquierda a derecha","Gauche à droite","Da sinistra a destra","Links nach rechts","من اليسار إلى اليمين"],"Direita para esquerda":["Direita para esquerda","Right to left","Derecha a izquierda","Droite à gauche","Da destra a sinistra","Rechts nach links","من اليمين إلى اليسار"],"Player de canal:":["Leitor de canais:","Live player:","Reproductor en directo:","Lecteur en direct :","Lettore in diretta:","Live-Player:","مشغل البث المباشر:"],"Player VOD:":["Leitor VOD:","VOD player:","Reproductor VOD:","Lecteur VOD :","Lettore VOD:","VOD-Player:","مشغل الفيديو حسب الطلب:"],"Player HTML5":["Leitor HTML5","HTML5 player","Reproductor HTML5","Lecteur HTML5","Lettore HTML5","HTML5-Player","مشغل HTML5"],"Player nativo":["Leitor nativo","Native player","Reproductor nativo","Lecteur natif","Lettore nativo","Nativer Player","المشغل الأصلي"],"O modo nativo utiliza a reprodução direta do navegador da TV. A integração com o player do sistema depende do fabricante.":["O modo nativo utiliza a reprodução direta do navegador da TV. A integração com o leitor do sistema depende do fabricante.","Native mode uses the TV browser's built-in playback. System player integration depends on the manufacturer.","El modo nativo utiliza la reproducción del navegador del televisor. La integración con el reproductor del sistema depende del fabricante.","Le mode natif utilise la lecture du navigateur du téléviseur. L’intégration au lecteur système dépend du fabricant.","La modalità nativa usa la riproduzione del browser TV. L’integrazione con il lettore di sistema dipende dal produttore.","Der native Modus nutzt die Wiedergabe des TV-Browsers. Die Integration des Systemplayers hängt vom Hersteller ab.","يستخدم الوضع الأصلي تشغيل متصفح التلفاز. يعتمد التكامل مع مشغل النظام على الشركة المصنعة."],"Exiba ou oculte categorias da lista ativa. Esta opção não é controle parental.":["Mostre ou oculte categorias da lista ativa. Esta opção não é controlo parental.","Show or hide categories in the active list. This is not parental control.","Muestra u oculta categorías de la lista activa. No es control parental.","Affichez ou masquez les catégories de la liste active. Ce n’est pas un contrôle parental.","Mostra o nascondi categorie della lista attiva. Non è controllo parentale.","Kategorien der aktiven Liste ein- oder ausblenden. Dies ist keine Kindersicherung.","إظهار أو إخفاء فئات القائمة النشطة. هذا ليس رقابة أبوية."],"Nenhuma categoria disponível.":["Nenhuma categoria disponível.","No categories available.","No hay categorías disponibles.","Aucune catégorie disponible.","Nessuna categoria disponibile.","Keine Kategorien verfügbar.","لا توجد فئات متاحة."],"Buscar categoria":["Procurar categoria","Search categories","Buscar categoría","Rechercher une catégorie","Cerca categoria","Kategorie suchen","البحث عن فئة"],"Oculta — ":["Oculta — ","Hidden — ","Oculta — ","Masquée — ","Nascosta — ","Ausgeblendet — ","مخفية — "],"Visível — ":["Visível — ","Visible — ","Visible — ","Visible — ","Visibile — ","Sichtbar — ","مرئية — "],"Proteção local nesta instalação. Categorias bloqueadas ficam ocultas até desbloquear com PIN.":["Proteção local nesta instalação. As categorias bloqueadas ficam ocultas até serem desbloqueadas com PIN.","Local protection on this installation. Locked categories are hidden until unlocked with the PIN.","Protección local en esta instalación. Las categorías bloqueadas se ocultan hasta introducir el PIN.","Protection locale sur cette installation. Les catégories verrouillées sont masquées jusqu’à la saisie du PIN.","Protezione locale. Le categorie bloccate sono nascoste finché non vengono sbloccate con il PIN.","Lokaler Schutz. Gesperrte Kategorien bleiben bis zur PIN-Entsperrung verborgen.","حماية محلية. تبقى الفئات المقفلة مخفية حتى إدخال رمز PIN."],"PIN atual":["PIN atual","Current PIN","PIN actual","PIN actuel","PIN attuale","Aktuelle PIN","الرمز الحالي"],"Novo PIN (4 a 6 dígitos)":["Novo PIN (4 a 6 dígitos)","New PIN (4–6 digits)","Nuevo PIN (4–6 dígitos)","Nouveau PIN (4 à 6 chiffres)","Nuovo PIN (4–6 cifre)","Neue PIN (4–6 Ziffern)","رمز جديد (4–6 أرقام)"],"Novo PIN (para alterar)":["Novo PIN (para alterar)","New PIN (to change)","Nuevo PIN (para cambiar)","Nouveau PIN (à modifier)","Nuovo PIN (da modificare)","Neue PIN (zum Ändern)","الرمز الجديد للتغيير"],"Confirme o PIN":["Confirme o PIN","Confirm PIN","Confirmar PIN","Confirmer le PIN","Conferma PIN","PIN bestätigen","تأكيد الرمز"],"Alterar PIN":["Alterar PIN","Change PIN","Cambiar PIN","Modifier le PIN","Cambia PIN","PIN ändern","تغيير الرمز"],"Criar PIN":["Criar PIN","Create PIN","Crear PIN","Créer un PIN","Crea PIN","PIN erstellen","إنشاء رمز"],"Desbloquear categorias":["Desbloquear categorias","Unlock categories","Desbloquear categorías","Déverrouiller les catégories","Sblocca categorie","Kategorien entsperren","فتح الفئات"],"Bloquear agora":["Bloquear agora","Lock now","Bloquear ahora","Verrouiller maintenant","Blocca ora","Jetzt sperren","قفل الآن"],"Buscar categoria para bloquear":["Procurar categoria para bloquear","Find category to lock","Buscar categoría para bloquear","Rechercher une catégorie à verrouiller","Cerca categoria da bloccare","Kategorie zum Sperren suchen","البحث عن فئة لقفلها"],"Bloqueada: ":["Bloqueada: ","Locked: ","Bloqueada: ","Verrouillée : ","Bloccata: ","Gesperrt: ","مقفلة: "],"Liberada: ":["Desbloqueada: ","Unlocked: ","Desbloqueada: ","Déverrouillée : ","Sbloccata: ","Entsperrt: ","مفتوحة: "],"Operação indisponível ou PIN inválido.":["Operação indisponível ou PIN inválido.","Operation unavailable or invalid PIN.","Operación no disponible o PIN no válido.","Opération indisponible ou PIN invalide.","Operazione non disponibile o PIN non valido.","Vorgang nicht verfügbar oder ungültige PIN.","العملية غير متاحة أو الرمز غير صالح."],"Fixe categorias no início do catálogo.":["Fixe categorias no início do catálogo.","Pin categories at the top of the catalog.","Fija categorías al inicio del catálogo.","Épinglez des catégories en haut du catalogue.","Fissa categorie all’inizio del catalogo.","Kategorien oben im Katalog anheften.","تثبيت الفئات في أعلى الكتالوج."],"Importe uma lista primeiro.":["Importe uma lista primeiro.","Import a playlist first.","Importa una lista primero.","Importez d’abord une liste.","Importa prima una lista.","Zuerst eine Liste importieren.","استورد قائمة أولاً."],"Renomeie categorias nesta lista sem alterar os dados do fornecedor.":["Mude o nome das categorias desta lista sem alterar os dados do fornecedor.","Rename categories in this list without changing provider data.","Renombra las categorías sin modificar los datos del proveedor.","Renommez les catégories sans modifier les données du fournisseur.","Rinomina le categorie senza modificare i dati del fornitore.","Kategorien umbenennen, ohne Anbieterdaten zu ändern.","إعادة تسمية الفئات دون تغيير بيانات المزود."],"Nome personalizado":["Nome personalizado","Custom name","Nombre personalizado","Nom personnalisé","Nome personalizzato","Benutzerdefinierter Name","اسم مخصص"],"Salvar nome personalizado":["Guardar nome personalizado","Save custom name","Guardar nombre personalizado","Enregistrer le nom personnalisé","Salva nome personalizzato","Benutzerdefinierten Namen speichern","حفظ الاسم المخصص"],"Restaurar nomes originais":["Restaurar nomes originais","Restore original names","Restaurar nombres originales","Restaurer les noms d’origine","Ripristina nomi originali","Originalnamen wiederherstellen","استعادة الأسماء الأصلية"],"Nome inválido.":["Nome inválido.","Invalid name.","Nombre no válido.","Nom invalide.","Nome non valido.","Ungültiger Name.","اسم غير صالح."],"Grupos personalizados":["Grupos personalizados","Custom groups","Grupos personalizados","Groupes personnalisés","Gruppi personalizzati","Benutzerdefinierte Gruppen","مجموعات مخصصة"],"Crie grupos com uma ou mais categorias existentes. As restrições de visibilidade e PIN continuam válidas.":["Crie grupos com uma ou mais categorias existentes. As restrições de visibilidade e PIN mantêm-se.","Create groups from existing categories. Visibility and PIN restrictions still apply.","Crea grupos con categorías existentes. Se mantienen las restricciones de visibilidad y PIN.","Créez des groupes à partir de catégories existantes. Les restrictions de visibilité et de PIN restent valables.","Crea gruppi da categorie esistenti. Restano valide le restrizioni di visibilità e PIN.","Gruppen aus vorhandenen Kategorien erstellen. Sichtbarkeits- und PIN-Regeln bleiben bestehen.","أنشئ مجموعات من الفئات الحالية. تظل قيود الرؤية والرمز سارية."],"Novo grupo":["Novo grupo","New group","Nuevo grupo","Nouveau groupe","Nuovo gruppo","Neue Gruppe","مجموعة جديدة"],"Nome do grupo":["Nome do grupo","Group name","Nombre del grupo","Nom du groupe","Nome gruppo","Gruppenname","اسم المجموعة"],"Salvar grupo":["Guardar grupo","Save group","Guardar grupo","Enregistrer le groupe","Salva gruppo","Gruppe speichern","حفظ المجموعة"],"Excluir grupo":["Eliminar grupo","Delete group","Eliminar grupo","Supprimer le groupe","Elimina gruppo","Gruppe löschen","حذف المجموعة"],"Mover grupo para cima":["Mover grupo para cima","Move group up","Subir grupo","Monter le groupe","Sposta gruppo in alto","Gruppe nach oben","نقل المجموعة لأعلى"],"Mover grupo para baixo":["Mover grupo para baixo","Move group down","Bajar grupo","Descendre le groupe","Sposta gruppo in basso","Gruppe nach unten","نقل المجموعة لأسفل"],"Informe um nome válido e selecione categorias.":["Introduza um nome válido e selecione categorias.","Enter a valid name and select categories.","Introduce un nombre válido y selecciona categorías.","Saisissez un nom valide et sélectionnez des catégories.","Inserisci un nome valido e seleziona categorie.","Gültigen Namen eingeben und Kategorien auswählen.","أدخل اسماً صالحاً واختر الفئات."],"Excluir somente o grupo personalizado?":["Eliminar apenas o grupo personalizado?","Delete only the custom group?","¿Eliminar solo el grupo personalizado?","Supprimer uniquement le groupe personnalisé ?","Eliminare solo il gruppo personalizzato?","Nur die benutzerdefinierte Gruppe löschen?","حذف المجموعة المخصصة فقط؟"],"Ativar próximo episódio":["Ativar próximo episódio","Enable next episode","Activar siguiente episodio","Activer l’épisode suivant","Attiva episodio successivo","Nächste Folge aktivieren","تفعيل الحلقة التالية"],"Desativar próximo episódio":["Desativar próximo episódio","Disable next episode","Desactivar siguiente episodio","Désactiver l’épisode suivant","Disattiva episodio successivo","Nächste Folge deaktivieren","تعطيل الحلقة التالية"],"Horário: ":["Hora: ","Time: ","Hora: ","Heure : ","Ora: ","Uhrzeit: ","الوقت: "],"Formato de 24 horas":["Formato de 24 horas","24-hour format","Formato de 24 horas","Format 24 heures","Formato 24 ore","24-Stunden-Format","نظام 24 ساعة"],"Formato de 12 horas":["Formato de 12 horas","12-hour format","Formato de 12 horas","Format 12 heures","Formato 12 ore","12-Stunden-Format","نظام 12 ساعة"],"Fuso do dispositivo":["Fuso horário do dispositivo","Device time zone","Zona horaria del dispositivo","Fuseau horaire de l’appareil","Fuso orario del dispositivo","Gerätezeitzone","المنطقة الزمنية للجهاز"],"Apagar histórico de reprodução":["Apagar histórico de reprodução","Clear playback history","Borrar historial de reproducción","Effacer l’historique de lecture","Cancella cronologia di riproduzione","Wiedergabeverlauf löschen","مسح سجل التشغيل"],"Apagar todo o histórico de reprodução deste dispositivo?":["Apagar todo o histórico de reprodução deste dispositivo?","Clear all playback history on this device?","¿Borrar todo el historial de este dispositivo?","Effacer tout l’historique de lecture de cet appareil ?","Cancellare tutta la cronologia di questo dispositivo?","Gesamten Wiedergabeverlauf dieses Geräts löschen?","مسح سجل التشغيل بالكامل على هذا الجهاز؟"],"Histórico apagado.":["Histórico apagado.","History cleared.","Historial borrado.","Historique effacé.","Cronologia cancellata.","Verlauf gelöscht.","تم مسح السجل."],"Não foi possível apagar o histórico.":["Não foi possível apagar o histórico.","Could not clear history.","No se pudo borrar el historial.","Impossible d’effacer l’historique.","Impossibile cancellare la cronologia.","Verlauf konnte nicht gelöscht werden.","تعذر مسح السجل."],"Limpa somente o cache HTTP gerenciado pelo aplicativo, quando disponível. Não apaga listas, identificação ou licenças.":["Limpa apenas a cache HTTP gerida pela aplicação, quando disponível. Não elimina listas, identificação ou licenças.","Clears only the app-managed HTTP cache when available. Lists, identity and licenses are retained.","Borra solo la caché HTTP gestionada por la aplicación, cuando esté disponible. No borra listas, identidad ni licencias.","Efface uniquement le cache HTTP géré par l’application, si disponible. Les listes, l’identité et les licences sont conservées.","Cancella solo la cache HTTP gestita dall’app, quando disponibile. Liste, identità e licenze restano.","Löscht nur den von der App verwalteten HTTP-Cache, falls verfügbar. Listen, Identität und Lizenzen bleiben erhalten.","يمسح ذاكرة HTTP المؤقتة للتطبيق فقط إن توفرت. تبقى القوائم والهوية والتراخيص."],"Limpar cache do aplicativo":["Limpar cache da aplicação","Clear app cache","Borrar caché de la aplicación","Vider le cache de l’application","Cancella cache dell’app","App-Cache leeren","مسح ذاكرة التطبيق المؤقتة"],"Cache gerenciado indisponível neste navegador.":["Cache gerida indisponível neste navegador.","Managed cache unavailable in this browser.","Caché gestionada no disponible en este navegador.","Cache géré indisponible dans ce navigateur.","Cache gestita non disponibile in questo browser.","Verwalteter Cache in diesem Browser nicht verfügbar.","ذاكرة التخزين المؤقت المُدارة غير متاحة في هذا المتصفح."],"Cache limpo.":["Cache limpa.","Cache cleared.","Caché borrada.","Cache vidé.","Cache cancellata.","Cache geleert.","تم مسح الذاكرة المؤقتة."],"Nenhum cache gerenciado encontrado.":["Nenhuma cache gerida encontrada.","No managed cache found.","No se encontró caché gestionada.","Aucun cache géré trouvé.","Nessuna cache gestita trovata.","Kein verwalteter Cache gefunden.","لم يتم العثور على ذاكرة مؤقتة مُدارة."],"Não foi possível limpar o cache.":["Não foi possível limpar a cache.","Could not clear cache.","No se pudo borrar la caché.","Impossible de vider le cache.","Impossibile cancellare la cache.","Cache konnte nicht geleert werden.","تعذر مسح الذاكرة المؤقتة."],"Preferência de mecanismo para canais ao vivo. Não converte o formato fornecido pelo servidor.":["Preferência de mecanismo para canais em direto. Não converte o formato fornecido pelo servidor.","Engine preference for live channels. It does not convert the format supplied by the server.","Preferencia de motor para canales en directo. No convierte el formato del servidor.","Préférence de moteur pour les chaînes en direct. Ne convertit pas le format fourni par le serveur.","Preferenza del motore per i canali in diretta. Non converte il formato del server.","Engine-Auswahl für Live-Sender. Das Serverformat wird nicht konvertiert.","تفضيل محرك القنوات المباشرة. لا يحول صيغة الخادم."],"Automático":["Automático","Automatic","Automático","Automatique","Automatico","Automatisch","تلقائي"],"Priorizar HLS":["Dar prioridade a HLS","Prefer HLS","Priorizar HLS","Privilégier HLS","Preferisci HLS","HLS bevorzugen","تفضيل HLS"],"Priorizar MPEG-TS":["Dar prioridade a MPEG-TS","Prefer MPEG-TS","Priorizar MPEG-TS","Privilégier MPEG-TS","Preferisci MPEG-TS","MPEG-TS bevorzugen","تفضيل MPEG-TS"],"Mostrar guia do canal":["Mostrar guia do canal","Show channel guide","Mostrar guía del canal","Afficher le guide de la chaîne","Mostra guida del canale","Senderprogramm anzeigen","إظهار دليل القناة"],"Ocultar guia do canal":["Ocultar guia do canal","Hide channel guide","Ocultar guía del canal","Masquer le guide de la chaîne","Nascondi guida del canale","Senderprogramm ausblenden","إخفاء دليل القناة"],"Importe um guia XMLTV do fornecedor. Os canais precisam de tvg-id correspondente.":["Importe um guia XMLTV do fornecedor. Os canais precisam de tvg-id correspondente.","Import the provider's XMLTV guide. Channels need matching tvg-id values.","Importa la guía XMLTV del proveedor. Los canales necesitan un tvg-id coincidente.","Importez le guide XMLTV du fournisseur. Les chaînes doivent avoir un tvg-id correspondant.","Importa la guida XMLTV del fornitore. I canali devono avere un tvg-id corrispondente.","XMLTV-Programm des Anbieters importieren. Sender benötigen passende tvg-id-Werte.","استورد دليل XMLTV للمزود. تحتاج القنوات إلى tvg-id مطابق."],"Atualizar programação":["Atualizar programação","Update program guide","Actualizar programación","Actualiser le programme","Aggiorna programmazione","Programm aktualisieren","تحديث دليل البرامج"],"Informe o endereço XMLTV.":["Introduza o endereço XMLTV.","Enter the XMLTV address.","Introduce la dirección XMLTV.","Saisissez l’adresse XMLTV.","Inserisci l’indirizzo XMLTV.","XMLTV-Adresse eingeben.","أدخل عنوان XMLTV."],"Usa o deslocamento UTC fornecido nos horários XMLTV, quando disponível.":["Utiliza o desvio UTC indicado nos horários XMLTV, quando disponível.","Uses the UTC offset provided in XMLTV timestamps when available.","Usa el desfase UTC de los horarios XMLTV cuando está disponible.","Utilise le décalage UTC indiqué par XMLTV, si disponible.","Usa lo scarto UTC indicato in XMLTV, se disponibile.","Verwendet den UTC-Offset aus XMLTV-Zeitangaben, falls verfügbar.","يستخدم فرق توقيت UTC الوارد في XMLTV عند توفره."],"Horário do dispositivo":["Hora do dispositivo","Device time","Hora del dispositivo","Heure de l’appareil","Ora del dispositivo","Gerätezeit","وقت الجهاز"],"Horário do fornecedor":["Hora do fornecedor","Provider time","Hora del proveedor","Heure du fournisseur","Ora del fornitore","Anbieterzeit","وقت المزود"],"O cancelamento depende do serviço de assinatura. Nenhuma assinatura será alterada por esta tela.":["O cancelamento depende do serviço de subscrição. Nenhuma subscrição será alterada neste ecrã.","Cancellation depends on the subscription service. This screen does not change any subscription.","La cancelación depende del servicio de suscripción. Esta pantalla no modifica ninguna suscripción.","L’annulation dépend du service d’abonnement. Cet écran ne modifie aucun abonnement.","L’annullamento dipende dal servizio di abbonamento. Questa schermata non modifica alcun abbonamento.","Die Kündigung hängt vom Abodienst ab. Dieser Bildschirm ändert kein Abonnement.","يعتمد الإلغاء على خدمة الاشتراك. لا تغير هذه الشاشة أي اشتراك."],"Configurações da Smart TV":["Definições da Smart TV","Smart TV settings","Configuración de Smart TV","Paramètres Smart TV","Impostazioni Smart TV","Smart-TV-Einstellungen","إعدادات التلفاز الذكي"],"Identificação exclusiva desta Smart TV":["Identificação exclusiva desta Smart TV","Unique Smart TV identity","Identificación exclusiva de esta Smart TV","Identité unique de cette Smart TV","Identità univoca della Smart TV","Eindeutige Smart-TV-Identität","هوية التلفاز الذكي الفريدة"],"O aplicativo cria automaticamente um ID virtual e uma chave exclusiva para cada instalação.":["A aplicação cria automaticamente um ID virtual e uma chave exclusiva para cada instalação.","The app automatically creates a virtual ID and a unique key for each installation.","La aplicación crea un ID virtual y una clave única para cada instalación.","L’application crée automatiquement un ID virtuel et une clé unique pour chaque installation.","L’app crea automaticamente un ID virtuale e una chiave univoca per ogni installazione.","Die App erstellt automatisch eine virtuelle ID und einen eindeutigen Schlüssel je Installation.","ينشئ التطبيق معرفاً افتراضياً ومفتاحاً فريداً لكل تثبيت تلقائياً."],"ID automático deste dispositivo":["ID automático deste dispositivo","Automatic device ID","ID automático del dispositivo","ID automatique de l’appareil","ID automatico del dispositivo","Automatische Geräte-ID","معرف الجهاز التلقائي"],"Chave exclusiva do dispositivo":["Chave exclusiva do dispositivo","Unique device key","Clave única del dispositivo","Clé unique de l’appareil","Chiave univoca del dispositivo","Eindeutiger Geräteschlüssel","مفتاح الجهاز الفريد"],"Chave exclusiva desta TV":["Chave exclusiva desta TV","Unique TV key","Clave única del televisor","Clé unique du téléviseur","Chiave univoca della TV","Eindeutiger TV-Schlüssel","مفتاح التلفاز الفريد"],"Gerar chave segura exclusiva para esta TV":["Gerar chave segura exclusiva para esta TV","Generate a secure key for this TV","Generar clave segura para este televisor","Générer une clé sécurisée pour ce téléviseur","Genera chiave sicura per questa TV","Sicheren Schlüssel für diesen TV erzeugen","إنشاء مفتاح آمن لهذا التلفاز"],"Este é um identificador virtual exclusivo da instalação, não o MAC físico. Ele permite o pareamento automático em navegadores de Smart TV, Android, celular e computador. Não limpe os dados do navegador se quiser manter o vínculo.":["Este é um identificador virtual exclusivo da instalação, não o MAC físico. Permite o emparelhamento automático em navegadores de Smart TV, Android, telemóvel e computador. Não limpe os dados do navegador para manter a associação.","This is a virtual installation ID, not the physical MAC. It enables browser pairing on smart TVs, Android, phones and computers. Keep browser data to retain the pairing.","Es un identificador virtual, no el MAC físico. Permite vincular navegadores de Smart TV, Android, móviles y ordenadores. Conserva los datos del navegador para mantener el vínculo.","Il s’agit d’un ID virtuel, non de l’adresse MAC physique. Il permet l’association sur Smart TV, Android, téléphone et ordinateur. Conservez les données du navigateur pour garder l’association.","È un ID virtuale, non il MAC fisico. Consente l’associazione sui browser di Smart TV, Android, telefono e computer. Conserva i dati del browser per mantenerla.","Dies ist eine virtuelle Installations-ID, keine physische MAC-Adresse. Sie ermöglicht Browser-Kopplung auf Smart-TV, Android, Handy und Computer. Browserdaten behalten, um die Kopplung zu erhalten.","هذا معرف افتراضي للتثبيت وليس عنوان MAC الفعلي. يتيح الاقتران عبر متصفحات التلفاز وأندرويد والهاتف والحاسوب. احتفظ ببيانات المتصفح للحفاظ على الاقتران."],"Salvar identificação desta TV":["Guardar identificação desta TV","Save TV identity","Guardar identificación del televisor","Enregistrer l’identité du téléviseur","Salva identità della TV","TV-Identität speichern","حفظ هوية التلفاز"],"Salvar e gerar QR Code":["Guardar e gerar código QR","Save and generate QR code","Guardar y generar código QR","Enregistrer et générer le code QR","Salva e genera codice QR","Speichern und QR-Code erzeugen","حفظ وإنشاء رمز QR"],"Exibir \"Próximos jogos\" na página inicial":["Mostrar \"Próximos jogos\" na página inicial","Show upcoming matches on home","Mostrar próximos partidos en inicio","Afficher les prochains matchs à l’accueil","Mostra prossime partite nella home","Kommende Spiele auf der Startseite anzeigen","إظهار المباريات القادمة في الرئيسية"],"Mostra ou oculta a barra inferior de partidas esportivas na Home":["Mostra ou oculta a barra inferior de jogos no início","Show or hide the sports bar on home","Muestra u oculta la barra de partidos en inicio","Afficher ou masquer la barre des matchs à l’accueil","Mostra o nasconde la barra delle partite nella home","Sportleiste auf der Startseite ein- oder ausblenden","إظهار أو إخفاء شريط المباريات في الرئيسية"],"ATIVADO":["ATIVADO","ENABLED","ACTIVADO","ACTIVÉ","ATTIVO","AKTIVIERT","مفعّل"],"OCULTO":["OCULTO","HIDDEN","OCULTO","MASQUÉ","NASCOSTO","AUSGEBLENDET","مخفي"],"Recurso em preparação. Ainda não disponível nesta versão.":["Funcionalidade em preparação. Ainda não disponível nesta versão.","Feature in preparation. Not available in this version.","Función en preparación. No disponible en esta versión.","Fonction en préparation. Indisponible dans cette version.","Funzione in preparazione. Non disponibile in questa versione.","Funktion in Vorbereitung. In dieser Version nicht verfügbar.","الميزة قيد الإعداد وغير متاحة في هذا الإصدار."]};
    Object.assign(settingText,{"Minhas listas":["As minhas listas","My playlists","Mis listas","Mes listes","Le mie liste","Meine Listen","قوائمي"],"Organize suas listas e escolha o conteúdo que deseja assistir.":["Organize as suas listas e escolha o conteúdo que deseja ver.","Organize your playlists and choose what to watch.","Organiza tus listas y elige qué ver.","Organisez vos listes et choisissez quoi regarder.","Organizza le tue liste e scegli cosa guardare.","Listen verwalten und Inhalte zum Ansehen auswählen.","نظّم قوائمك واختر ما تريد مشاهدته."],"Adicionar lista":["Adicionar lista","Add playlist","Añadir lista","Ajouter une liste","Aggiungi lista","Liste hinzufügen","إضافة قائمة"],"Sincronizar":["Sincronizar","Sync","Sincronizar","Synchroniser","Sincronizza","Synchronisieren","مزامنة"],"Sincronizando…":["A sincronizar…","Syncing…","Sincronizando…","Synchronisation…","Sincronizzazione…","Synchronisierung…","جارٍ المزامنة…"],"Vincular pelo celular":["Associar pelo telemóvel","Pair with phone","Vincular con móvil","Associer par téléphone","Associa con telefono","Mit Handy koppeln","ربط بالهاتف"],"Este dispositivo":["Este dispositivo","This device","Este dispositivo","Cet appareil","Questo dispositivo","Dieses Gerät","هذا الجهاز"],"Identificação":["Identificação","Device identity","Identificación","Identité","Identità","Geräte-ID","هوية الجهاز"],"Buscar lista":["Procurar lista","Search playlists","Buscar lista","Rechercher une liste","Cerca lista","Listen suchen","البحث عن قائمة"],"Ordenar listas":["Ordenar listas","Sort playlists","Ordenar listas","Trier les listes","Ordina liste","Listen sortieren","ترتيب القوائم"],"Ativa primeiro":["Ativa primeiro","Active first","Activa primero","Active d’abord","Attiva prima","Aktive zuerst","النشطة أولاً"],"Nome A–Z":["Nome A–Z","Name A–Z","Nombre A–Z","Nom A–Z","Nome A–Z","Name A–Z","الاسم أ–ي"],"Mais conteúdos":["Mais conteúdos","Most items","Más contenido","Plus de contenus","Più contenuti","Meiste Inhalte","أكبر عدد من المحتويات"],"Listas importadas":["Listas importadas","Imported lists","Listas importadas","Listes importées","Liste importate","Importierte Listen","القوائم المستوردة"],"Conteúdos":["Conteúdos","Items","Contenidos","Contenus","Contenuti","Inhalte","المحتويات"],"Lista ativa":["Lista ativa","Active playlist","Lista activa","Liste active","Lista attiva","Aktive Liste","القائمة النشطة"],"Todas":["Todas","All","Todas","Toutes","Tutte","Alle","الكل"],"Conta XC":["Conta XC","XC account","Cuenta XC","Compte XC","Account XC","XC-Konto","حساب XC"],"Nuvem":["Nuvem","Cloud","Nube","Cloud","Cloud","Cloud","السحابة"],"Demonstração":["Demonstração","Demo","Demostración","Démo","Demo","Demo","تجريبية"],"listas":["listas","playlists","listas","listes","liste","Listen","قوائم"],"Nenhuma lista encontrada.":["Nenhuma lista encontrada.","No playlists found.","No se encontraron listas.","Aucune liste trouvée.","Nessuna lista trovata.","Keine Listen gefunden.","لم يتم العثور على قوائم."],"Limpar filtros":["Limpar filtros","Clear filters","Borrar filtros","Effacer les filtres","Cancella filtri","Filter löschen","مسح عوامل التصفية"],"Sem nome":["Sem nome","Untitled","Sin nombre","Sans nom","Senza nome","Ohne Namen","بلا اسم"],"ATIVA":["ATIVA","ACTIVE","ACTIVA","ACTIVE","ATTIVA","AKTIV","نشطة"],"itens":["itens","items","elementos","éléments","elementi","Elemente","عناصر"],"Canais":["Canais","Channels","Canales","Chaînes","Canali","Sender","قنوات"],"Filmes":["Filmes","Movies","Películas","Films","Film","Filme","أفلام"],"Séries":["Séries","Series","Series","Séries","Serie","Serien","مسلسلات"],"Conteúdo demonstrativo, separado das listas importadas.":["Conteúdo demonstrativo, separado das listas importadas.","Demo content, separate from imported playlists.","Contenido de demostración, separado de las listas importadas.","Contenu de démonstration, séparé des listes importées.","Contenuti demo separati dalle liste importate.","Demo-Inhalte, getrennt von importierten Listen.","محتوى تجريبي منفصل عن القوائم المستوردة."],"Lista vinculada à nuvem.":["Lista associada à nuvem.","Cloud-linked playlist.","Lista vinculada a la nube.","Liste liée au cloud.","Lista collegata al cloud.","Cloud-verknüpfte Liste.","قائمة مرتبطة بالسحابة."],"Catálogo local. Renove o acesso se a reprodução expirar.":["Catálogo local. Renove o acesso se a reprodução expirar.","Local catalog. Renew access if playback expires.","Catálogo local. Renueva el acceso si caduca la reproducción.","Catalogue local. Renouvelez l’accès si la lecture expire.","Catalogo locale. Rinnova l’accesso se scade la riproduzione.","Lokaler Katalog. Zugang erneuern, wenn die Wiedergabe abläuft.","كتالوج محلي. جدد الوصول إذا انتهت صلاحية التشغيل."],"Abrir lista":["Abrir lista","Open playlist","Abrir lista","Ouvrir la liste","Apri lista","Liste öffnen","فتح القائمة"],"Ativar e abrir":["Ativar e abrir","Activate and open","Activar y abrir","Activer et ouvrir","Attiva e apri","Aktivieren und öffnen","تفعيل وفتح"],"Renovar acesso":["Renovar acesso","Renew access","Renovar acceso","Renouveler l’accès","Rinnova accesso","Zugang erneuern","تجديد الوصول"],"Renomear":["Mudar nome","Rename","Renombrar","Renommer","Rinomina","Umbenennen","إعادة تسمية"],"Nome da lista":["Nome da lista","Playlist name","Nombre de la lista","Nom de la liste","Nome lista","Listenname","اسم القائمة"],"Salvar":["Guardar","Save","Guardar","Enregistrer","Salva","Speichern","حفظ"],"Cancelar":["Cancelar","Cancel","Cancelar","Annuler","Annulla","Abbrechen","إلغاء"],"Informe o nome da lista.":["Introduza o nome da lista.","Enter a playlist name.","Introduce el nombre de la lista.","Saisissez le nom de la liste.","Inserisci il nome della lista.","Listennamen eingeben.","أدخل اسم القائمة."],"Nome atualizado.":["Nome atualizado.","Name updated.","Nombre actualizado.","Nom mis à jour.","Nome aggiornato.","Name aktualisiert.","تم تحديث الاسم."],"Remover da TV":["Remover da TV","Remove from TV","Quitar de la TV","Retirer du téléviseur","Rimuovi dalla TV","Vom TV entfernen","إزالة من التلفاز"],"Remover a cópia desta TV? A lista poderá voltar na sincronização.":["Remover a cópia desta TV? A lista poderá voltar na sincronização.","Remove this TV copy? The list may return on sync.","¿Quitar la copia de esta TV? Puede volver al sincronizar.","Retirer cette copie du téléviseur ? La liste peut revenir à la synchronisation.","Rimuovere la copia dalla TV? La lista può tornare con la sincronizzazione.","TV-Kopie entfernen? Die Liste kann bei der Synchronisierung zurückkehren.","إزالة نسخة التلفاز؟ قد تعود القائمة عند المزامنة."],"Remover esta lista da TV?":["Remover esta lista e os seus dados locais?","Remove this playlist and its local data?","¿Quitar esta lista y sus datos locales?","Retirer cette liste et ses données locales ?","Rimuovere la lista e i suoi dati locali?","Liste und lokale Daten entfernen?","إزالة هذه القائمة وبياناتها المحلية؟"],"Confirmar remoção":["Confirmar remoção","Confirm removal","Confirmar eliminación","Confirmer le retrait","Conferma rimozione","Entfernen bestätigen","تأكيد الإزالة"],"Lista removida.":["Lista removida.","Playlist removed.","Lista eliminada.","Liste retirée.","Lista rimossa.","Liste entfernt.","تمت إزالة القائمة."]});
    Object.assign(settingText,{"Remover esta lista da TV?":["Remover esta lista da TV?","Remove this playlist from the TV?","¿Quitar esta lista de la TV?","Retirer cette liste du téléviseur ?","Rimuovere questa lista dalla TV?","Diese Liste vom TV entfernen?","إزالة هذه القائمة من التلفاز؟"],"Voltar":["Voltar","Back","Volver","Retour","Indietro","Zurück","رجوع"]});
    Object.assign(settingText,{"Status:":["Estado:","Status:","Estado:","Statut :","Stato:","Status:","الحالة:"],"Chave do dispositivo:":["Chave do dispositivo:","Device key:","Clave del dispositivo:","Clé de l’appareil :","Chiave dispositivo:","Geräteschlüssel:","مفتاح الجهاز:"],"Endereço MAC:":["Endereço MAC:","MAC address:","Dirección MAC:","Adresse MAC :","Indirizzo MAC:","MAC-Adresse:","عنوان MAC:"]});
    Object.assign(settingText,{"Chave (15 finais):":["Chave (15 finais):","Key (last 15):","Clave (últimos 15):","Clé (15 derniers) :","Chiave (ultimi 15):","Schlüssel (letzte 15):","المفتاح (آخر 15):"]});
    Object.assign(settingText,{"Reproduzir com som":["Reproduzir com som","Play with sound","Reproducir con sonido","Lire avec le son","Riproduci con audio","Mit Ton abspielen","تشغيل مع الصوت"],"Toque para reproduzir com som":["Toque para reproduzir com som","Tap to play with sound","Toca para reproducir con sonido","Touchez pour lire avec le son","Tocca per riprodurre con audio","Zum Abspielen mit Ton tippen","اضغط للتشغيل مع الصوت"]});
    Object.assign(settingText,{"Carregando buffer":["A carregar buffer","Buffering","Cargando búfer","Mise en mémoire tampon","Caricamento buffer","Puffer wird geladen","جارٍ التخزين المؤقت"],"Buffer dos canais ao vivo (memória temporária):":["Buffer dos canais em direto (memória temporária):","Live channel buffer (temporary memory):","Búfer de canales en directo (memoria temporal):","Tampon des chaînes en direct (mémoire temporaire) :","Buffer canali in diretta (memoria temporanea):","Live-Sender-Puffer (temporärer Speicher):","ذاكرة القنوات المباشرة المؤقتة:"],"Rápido (sem espera adicional)":["Rápido (sem espera adicional)","Fast (no extra wait)","Rápido (sin espera adicional)","Rapide (sans attente supplémentaire)","Rapido (nessuna attesa aggiuntiva)","Schnell (keine zusätzliche Wartezeit)","سريع (دون انتظار إضافي)"],"Estável (4 segundos)":["Estável (4 segundos)","Stable (4 seconds)","Estable (4 segundos)","Stable (4 secondes)","Stabile (4 secondi)","Stabil (4 Sekunden)","مستقر (4 ثوانٍ)"],"Ampliado (8 segundos)":["Ampliado (8 segundos)","Extended (8 seconds)","Ampliado (8 segundos)","Étendu (8 secondes)","Esteso (8 secondi)","Erweitert (8 Sekunden)","موسع (8 ثوانٍ)"]});
    Object.assign(settingText,{"FFmpeg (experimental)":["FFmpeg (experimental)","FFmpeg (experimental)","FFmpeg (experimental)","FFmpeg (expérimental)","FFmpeg (sperimentale)","FFmpeg (experimentell)","FFmpeg (تجريبي)"],"FFmpeg: apenas TS/FLV pelo proxy, uma conversão simultânea, sessões de até 15 minutos. VLC: botão nos canais, requer o aplicativo instalado no Android.":["FFmpeg: apenas TS/FLV pelo proxy, uma conversão em simultâneo, sessões até 15 minutos. VLC: botão nos canais, requer a aplicação instalada no Android.","FFmpeg: proxy TS/FLV only, one conversion at a time, sessions up to 15 minutes. VLC: channel button, requires the Android app.","FFmpeg: solo TS/FLV por proxy, una conversión simultánea, sesiones de hasta 15 minutos. VLC: botón en canales, requiere la aplicación Android.","FFmpeg : TS/FLV via proxy uniquement, une conversion simultanée, sessions de 15 minutes maximum. VLC : bouton des chaînes, application Android requise.","FFmpeg: solo TS/FLV via proxy, una conversione alla volta, sessioni fino a 15 minuti. VLC: pulsante nei canali, richiede l’app Android.","FFmpeg: nur TS/FLV über Proxy, eine Konvertierung gleichzeitig, bis zu 15 Minuten. VLC: Senderschaltfläche, Android-App erforderlich.","FFmpeg: ‏TS/FLV فقط عبر الوكيل، تحويل واحد في المرة، حتى 15 دقيقة. VLC: زر القنوات، يتطلب تطبيق أندرويد."]});
    function tr(value){const lang=['pt-PT','en','es','fr','it','de','ar'].indexOf(currentLocale());return lang<0?value:(Object.prototype.hasOwnProperty.call(settingText,value)?settingText[value][lang]:value);}
    function localizeGeneral(root){const walker=document.createTreeWalker(root,NodeFilter.SHOW_TEXT);for(let n=walker.nextNode();n;n=walker.nextNode()){const s=n.nodeValue.trim();if(s&&Object.prototype.hasOwnProperty.call(settingText,s))n.nodeValue=n.nodeValue.replace(s,tr(s));}for(const el of root.querySelectorAll('[placeholder]'))el.placeholder=tr(el.placeholder);}
    function currentLocale(){return Object.prototype.hasOwnProperty.call(languageNames,tvPrefs.language)?tvPrefs.language:'pt-BR';}
    function formatAppClock(date){const opts={hour:'2-digit',minute:'2-digit',hour12:tvPrefs.hourFormat==='12'};if(['America/Sao_Paulo','UTC'].includes(tvPrefs.timeZone))opts.timeZone=tvPrefs.timeZone;return date.toLocaleTimeString(currentLocale(),opts);}
    function xmltvTime(value){const m=/^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})?\s*([+-])(\d{2})(\d{2})$/.exec(String(value||'').trim());if(!m)return null;const offset=(Number(m[8])*60+Number(m[9]))*(m[7]==='-'?-1:1);if(Math.abs(offset)>840||Number(m[9])>59)return null;const stamp=Date.UTC(+m[1],+m[2]-1,+m[3],+m[4],+m[5],+(m[6]||0))-offset*60000;return Number.isFinite(stamp)?{stamp,offset}:null;}
    function epgOptions(offset){return tvPrefs.serverTimeEpg&&Number.isFinite(offset)?{timeZone:'UTC'}:['America/Sao_Paulo','UTC'].includes(tvPrefs.timeZone)?{timeZone:tvPrefs.timeZone}:{};}
    function epgDate(stamp,offset){return new Date(stamp+(tvPrefs.serverTimeEpg&&Number.isFinite(offset)?offset*60000:0));}
    function epgDateKey(stamp,offset){const parts=new Intl.DateTimeFormat('en-CA',{year:'numeric',month:'2-digit',day:'2-digit',...epgOptions(offset)}).formatToParts(epgDate(stamp,offset));return ['year','month','day'].map(k=>parts.find(p=>p.type===k)?.value).join('-');}
    function epgClock(stamp,offset){return epgDate(stamp,offset).toLocaleTimeString(currentLocale(),{hour:'2-digit',minute:'2-digit',hour12:tvPrefs.hourFormat==='12',...epgOptions(offset)});}
    function epgDays(offset){const today=epgDateKey(Date.now(),offset);const start=Date.parse(today+'T12:00:00Z');return Array.from({length:7},(_,i)=>{const d=new Date(start+i*86400000);return {key:d.toISOString().slice(0,10),day:String(d.getUTCDate()),name:d.toLocaleDateString(currentLocale(),{weekday:'short',timeZone:'UTC'}).replace('.','')};});}
    async function importXmltv(pl,source){if(!pl||!source)throw Error('Informe uma fonte XMLTV');const response=await authenticatedProxyFetch('https://galaxstream-xc-proxy.onrender.com/epg',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(typeof source==='string'?{url:source}:source)});if(!response.ok){const data=await response.json().catch(()=>({}));throw Error(data.error||'Guia indisponível');}const xml=new DOMParser().parseFromString(await response.text(),'application/xml');if(xml.querySelector('parsererror')||xml.documentElement.localName!=='tv')throw Error('Guia XMLTV inválido');const channels=new Map();for(const item of pl.items||[]){if(item.type==='canais'&&item.tvgId){const key=item.tvgId.trim().toLowerCase();if(!channels.has(key))channels.set(key,[]);channels.get(key).push(item);}}const programs=new Map();let count=0;const now=Date.now();for(const p of xml.getElementsByTagName('programme')){const key=(p.getAttribute('channel')||'').trim().toLowerCase();if(!channels.has(key))continue;const start=xmltvTime(p.getAttribute('start')),end=xmltvTime(p.getAttribute('stop'));if(!start||!end||end.stamp<=start.stamp||end.stamp<now-86400000||start.stamp>now+8*86400000)continue;const title=(p.getElementsByTagName('title')[0]?.textContent||'').trim().slice(0,300);if(!title)continue;if(!programs.has(key))programs.set(key,[]);const group=programs.get(key);if(group.length>=400||count>=50000)continue;group.push({title,startMs:start.stamp,endMs:end.stamp,offset:start.offset,endOffset:end.offset});count++;}if(!count)throw Error('Nenhum programa com identificador e horário compatíveis encontrado');for(const [key,items] of channels){const group=(programs.get(key)||[]).sort((a,b)=>a.startMs-b.startMs);for(const item of items)item.epg=group;}await persistImportedLists();return count;}
    function localizedSettings(){return languageLabels[currentLocale()]||settingsLabels;}
    function categoryLabel(group){const pl=getActivePlaylist();return (tvPrefs.categoryAliases||{})[pl?.id]?.[group]||group;}
    function customCollections(){return ((tvPrefs.customCollections||{})[getActivePlaylist()?.id]||[]).filter(g=>g&&typeof g.id==='string'&&Array.isArray(g.groups));}
    function customCollection(id){return customCollections().find(g=>'@custom:'+g.id===id);}
    function categoryKey(item) { return String(item.category || 'ABERTOS').trim().toUpperCase(); }
    function isVisibleCategory(item) {
      const pl = getActivePlaylist();
      const hidden = (tvPrefs.hiddenGroups || {})[String(pl && pl.id || '')] || [];
      return !hidden.includes(categoryKey(item)) && !isParentalBlocked(item);
    }
    let parentalUnlocked=false;
    function isParentalBlocked(item){return !!tvPrefs.pinHash && !parentalUnlocked && (tvPrefs.lockedGroups||[]).includes(categoryKey(item));}
    async function pinDigest(pin,salt){const data=new TextEncoder().encode(salt+':'+pin);return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',data)),b=>b.toString(16).padStart(2,'0')).join('');}
    const playbackHistory=LumiaVod.load(localStorage);
    function historyEntry(item){return LumiaVod.entry(playbackHistory,getActivePlaylist()?.id,item);}
    function lastWatchedLiveChannel(){const pl=getActivePlaylist();let best=null,latest=0;for(const item of pl?.items||[]){if(item.type!=='canais'||!isVisibleCategory(item))continue;const h=historyEntry(item);if(h.at>latest&&(!h.channelNumber||String(item.number)===String(h.channelNumber)||h.channelId===item.id)){latest=h.at;best=item;}}return best;}
    function recordPlayback(item,video,finished=false){
      const pl=getActivePlaylist();if(!pl)return;
      LumiaVod.update(playbackHistory,localStorage,pl.id,item,video.currentTime,video.duration,finished);
    }
    function homeHighlightMode(){const mode=tvPrefs.homeHighlight;return ['football','upcoming','channels','movies','series','off'].includes(mode)?mode:tvPrefs.sports===false?'off':'upcoming';}
    function isSportsHighlight(){return ['football','upcoming'].includes(homeHighlightMode());}
    function applyTvPrefs() {
      document.body.style.background = tvPrefs.theme === 'dark' ? '#090d19' : tvPrefs.theme === 'blue' ? 'linear-gradient(135deg,#07152e,#164e83)' : '';
      appState.showMatches = isSportsHighlight();
      const ticker = document.getElementById('sports-ticker');
      if(ticker) ticker.style.display = homeHighlightMode()!=='off' && currentScreen==='home' ? '' : 'none';
      document.documentElement.lang=currentLocale();
      document.documentElement.dir = currentLocale()==='ar' ? 'rtl' : 'ltr';
      const footerLabels={ 'footer-status-label':'Status:', 'footer-key-label':'Chave do dispositivo:', 'footer-mac-label':'Endereço MAC:' };for(const [id,label] of Object.entries(footerLabels)){const el=document.getElementById(id);if(el)el.textContent=tr(label);}updateDeviceFooterHeight();
    }
    function setTvPref(key,value) {
      tvPrefs[key]=value;
      if(key==='homeHighlight')tvPrefs.sports=['football','upcoming'].includes(value);
      if(key==='sports')tvPrefs.homeHighlight=value?'upcoming':'off';
      try { localStorage.setItem('galax_preferences',JSON.stringify(tvPrefs)); } catch (_) {}
      applyTvPrefs();
      renderSettingsScreen(document.getElementById('app-main'));
    }
    function selectSettingsSection(index) {
      settingsSection=index;
      renderSettingsScreen(document.getElementById('app-main'));
      const button=document.getElementById('settings-nav-'+index);
      if(button) setFocusedElement(button);
    }
    const generalInfoText={
      'Informações do aplicativo':['Informações da aplicação','Application information','Información de la aplicación','Informations de l’application','Informazioni sull’app','App-Informationen','معلومات التطبيق'],
      'Informações do dispositivo':['Informações do dispositivo','Device information','Información del dispositivo','Informations de l’appareil','Informazioni sul dispositivo','Geräteinformationen','معلومات الجهاز'],
      'Nome do aplicativo':['Nome da aplicação','App name','Nombre de la aplicación','Nom de l’application','Nome dell’app','App-Name','اسم التطبيق'],
      'Status da licença':['Estado da licença','License status','Estado de licencia','État de la licence','Stato licenza','Lizenzstatus','حالة الترخيص'],
      'Versão do produto':['Versão do produto','Product version','Versión del producto','Version du produit','Versione prodotto','Produktversion','إصدار المنتج'],
      'Idioma atual':['Idioma atual','Current language','Idioma actual','Langue actuelle','Lingua attuale','Aktuelle Sprache','اللغة الحالية'],
      'Formato de fluxo':['Formato de transmissão','Stream format','Formato de transmisión','Format du flux','Formato flusso','Streamformat','صيغة البث'],
      'MAC virtual':['MAC virtual','Virtual MAC','MAC virtual','MAC virtuel','MAC virtuale','Virtuelle MAC','عنوان MAC افتراضي'],
      'Área da tela':['Área do ecrã','Viewport size','Área de pantalla','Zone d’affichage','Area dello schermo','Anzeigebereich','مساحة العرض'],
      'Não verificado':['Não verificado','Not verified','No verificado','Non vérifié','Non verificato','Nicht verifiziert','غير متحقق'],
      'Não configurada':['Não configurada','Not configured','No configurada','Non configurée','Non configurata','Nicht konfiguriert','غير مهيأ'],
      'Preferência de fluxo salva':['Preferência de transmissão guardada','Stream preference saved','Preferencia guardada','Préférence enregistrée','Preferenza salvata','Streampräferenz gespeichert','تم حفظ تفضيل البث']
    };
    Object.assign(settingText,generalInfoText);
    const LUMIA_WEB_VERSION='2026.12.13';
    function renderGeneralOverview(panel){
      const addGroup=(title,entries)=>{
        const section=document.createElement('section');section.className='settings-info-group';
        const heading=document.createElement('h2');heading.textContent=tr(title);section.appendChild(heading);
        const dl=document.createElement('dl');
        for(const [label,value] of entries){const row=document.createElement('div');row.className='settings-info-row';const dt=document.createElement('dt'),dd=document.createElement('dd');dt.textContent=tr(label);dd.textContent=value;dd.dir='auto';row.append(dt,dd);dl.appendChild(row);}
        section.appendChild(dl);panel.appendChild(section);
      };
      addGroup('Informações do aplicativo',[
        ['Nome do aplicativo','LumiaPlay'],['Status da licença',tr(appState.licenseStatus||'Não verificado')],['Versão do produto',LUMIA_WEB_VERSION],
        ['Idioma atual',languageNames[currentLocale()]],['Formato de fluxo',({hls:'m3u8',ts:'ts'})[tvPrefs.streamFormat]||tr('Automático')]
      ]);
      addGroup('Informações do dispositivo',[
        ['MAC virtual',appState.macAddress||tr('Não configurada')],
        ['Chave do dispositivo:',appState.deviceKey?String(appState.deviceKey).slice(-10):tr('Não configurada')],
        ['Área da tela',document.documentElement.clientWidth+' × '+document.documentElement.clientHeight]
      ]);
    }
    function renderStreamFormatSettings(panel){
      const selected=['hls','ts'].includes(tvPrefs.streamFormat)?tvPrefs.streamFormat:'auto';
      const options=[['auto',tr('Automático')],['hls','m3u8'],['ts','ts']];
      const group=document.createElement('div');group.className='settings-flow-options';group.setAttribute('role','group');group.setAttribute('aria-label',localizedSettings()[3]);panel.appendChild(group);
      for(const [value,label] of options){const b=document.createElement('button');b.type='button';b.id='settings-flow-'+value;b.className='tv-focusable settings-choice';b.setAttribute('aria-pressed',String(selected===value));b.textContent=label;b.onclick=()=>{setTvPref('streamFormat',value);const next=document.getElementById(b.id);if(next)setFocusedElement(next);showToast(tr('Preferência de fluxo salva'));};group.appendChild(b);}
      const note=document.createElement('p');note.className='settings-flow-note';note.textContent=tr('Preferência de mecanismo para canais ao vivo. Não converte o formato fornecido pelo servidor.');panel.appendChild(note);
    }
    Object.assign(settingText,{
      'Central do futebol':['Central de futebol','Football centre','Centro de fútbol','Centre du football','Centro calcio','Fußballzentrale','مركز كرة القدم'],
      'Próximos jogos':['Próximos jogos','Upcoming matches','Próximos partidos','Prochains matchs','Prossime partite','Kommende Spiele','المباريات القادمة'],
      'Filmes adicionados recentemente':['Filmes adicionados recentemente','Recently added movies','Películas añadidas recientemente','Films ajoutés récemment','Film aggiunti di recente','Kürzlich hinzugefügte Filme','أفلام مضافة حديثًا'],
      'Séries adicionadas recentemente':['Séries adicionadas recentemente','Recently added series','Series añadidas recientemente','Séries ajoutées récemment','Serie aggiunte di recente','Kürzlich hinzugefügte Serien','مسلسلات مضافة حديثًا'],
      'Desativar':['Desativar','Disable','Desactivar','Désactiver','Disattiva','Deaktivieren','تعطيل'],
      'Nenhuma data de inclusão disponível na lista ativa.':['Sem data de inclusão na lista ativa.','No added dates available in the active list.','Sin fechas de incorporación en la lista activa.','Aucune date d’ajout dans la liste active.','Nessuna data di aggiunta nella lista attiva.','Keine Hinzufügedaten in der aktiven Liste.','لا توجد تواريخ إضافة في القائمة النشطة.'],
      'Títulos da lista ativa':['Títulos da lista ativa','Titles from the active list','Títulos de la lista activa','Titres de la liste active','Titoli della lista attiva','Titel aus der aktiven Liste','عناوين من القائمة النشطة'],
      'Nenhum título disponível.':['Nenhum título disponível.','No titles available.','No hay títulos disponibles.','Aucun titre disponible.','Nessun titolo disponibile.','Keine Titel verfügbar.','لا توجد عناوين متاحة.'],
      'Destaque salvo':['Destaque guardado','Highlight saved','Destacado guardado','Préférence enregistrée','Preferenza salvata','Hervorhebung gespeichert','تم حفظ الاختيار'],
      'Atualizar':['Atualizar','Refresh','Actualizar','Actualiser','Aggiorna','Aktualisieren','تحديث']
    });
    Object.assign(settingText,{
      'Nenhuma lista ativa':['Nenhuma lista ativa','No active playlist','Ninguna lista activa','Aucune liste active','Nessuna lista attiva','Keine aktive Liste','لا توجد قائمة نشطة'],
      'Nenhuma lista cadastrada. Adicione uma lista ou sincronize com a nuvem.':['Nenhuma lista registada. Adicione uma lista ou sincronize com a nuvem.','No playlists yet. Add a playlist or sync with the cloud.','No hay listas. Añada una lista o sincronice con la nube.','Aucune liste. Ajoutez une liste ou synchronisez avec le cloud.','Nessuna lista. Aggiungi una lista o sincronizza con il cloud.','Keine Listen. Fügen Sie eine Liste hinzu oder synchronisieren Sie mit der Cloud.','لا توجد قوائم. أضف قائمة أو زامن مع السحابة.']
    });
    const homeHighlightChoices=[['football','Central do futebol'],['upcoming','Próximos jogos'],['channels','Canais'],['movies','Filmes adicionados recentemente'],['series','Séries adicionadas recentemente'],['off','Desativar']];
    function renderHighlightSettings(panel){
      const group=document.createElement('div');group.className='settings-flow-options';group.setAttribute('role','group');group.setAttribute('aria-label',localizedSettings()[10]);panel.appendChild(group);
      for(const [value,label] of homeHighlightChoices){const b=document.createElement('button');b.type='button';b.id='settings-highlight-'+value;b.className='tv-focusable settings-choice';b.setAttribute('aria-pressed',String(homeHighlightMode()===value));b.textContent=tr(label);b.onclick=()=>{setTvPref('homeHighlight',value);const next=document.getElementById(b.id);if(next)setFocusedElement(next);showToast(tr('Destaque salvo'));};group.appendChild(b);}
    }
    function renderSettingsScreen(container) {
      container.innerHTML='<div class="settings-layout relative w-full h-full min-h-0 flex flex-col"><div class="festive-snow absolute inset-0 z-0" aria-hidden="true"></div><div class="festive-lights absolute inset-x-0 top-0 z-0" aria-hidden="true"></div><header class="settings-header relative z-10 flex items-center gap-3"><button onclick="navigateTo(\'home\')" class="tv-focusable settings-back" aria-label="Voltar">←</button><h1 class="font-black">Ajustes</h1></header><div class="settings-columns relative z-10"><aside id="settings-nav" class="settings-nav" data-tv-scroll></aside><section id="settings-panel" class="settings-panel" data-tv-scroll></section></div></div>';
      const nav=document.getElementById('settings-nav'), panel=document.getElementById('settings-panel');
      container.querySelector('h1').textContent=languageTitles[currentLocale()];
      if(settingsSection===14)settingsSection=0;
      localizedSettings().forEach((label,index)=>{if(index===14)return;const b=document.createElement('button');b.id='settings-nav-'+index;b.className='tv-focusable settings-nav-item';b.setAttribute('aria-current',String(index===settingsSection));b.textContent=tr(label);b.onclick=()=>selectSettingsSection(index);nav.appendChild(b);});
      const active=document.getElementById('settings-nav-'+settingsSection); if(active) nav.scrollTop=Math.max(0,active.offsetTop-nav.offsetTop-60);
      if(settingsSection===0){renderGeneralOverview(panel);return;}
      if(settingsSection===3){renderStreamFormatSettings(panel);return;}
      if(settingsSection===10){renderHighlightSettings(panel);return;}
      const heading=document.createElement('h2');heading.className='text-xl font-black mb-4';heading.textContent=localizedSettings()[settingsSection];panel.appendChild(heading);
      const note=(str)=>{const p=document.createElement('p');p.className='text-sm text-purple-100 mb-4';p.textContent=tr(str);panel.appendChild(p);};
      const option=(label,key,value)=>{const b=document.createElement('button');b.className='tv-focusable block w-full text-left px-4 py-3 mb-2 rounded-xl border border-white/25 '+(tvPrefs[key]===value?'bg-white text-slate-950':'bg-white/10');b.textContent=tr(label);b.onclick=()=>setTvPref(key,value);panel.appendChild(b);};
      if(settingsSection===1){option('Original','theme','original');option('Escuro','theme','dark');option('Azul','theme','blue');}
      
      else if(settingsSection===16){note('Player de canal:');option('Player HTML5','livePlayer','auto');option('Player nativo','livePlayer','native');option('FFmpeg (experimental)','livePlayer','ffmpeg');note('FFmpeg: apenas TS/FLV pelo proxy, uma conversão simultânea, sessões de até 15 minutos. VLC: botão nos canais, requer o aplicativo instalado no Android.');note('Buffer dos canais ao vivo (memória temporária):');option('Rápido (sem espera adicional)','liveBuffer','fast');option('Estável (4 segundos)','liveBuffer','stable');option('Ampliado (8 segundos)','liveBuffer','large');note('Player VOD:');option('Player HTML5','vodPlayer','auto');option('Player nativo','vodPlayer','native');note('O modo nativo utiliza a reprodução direta do navegador da TV. A integração com o player do sistema depende do fabricante.');}
      else if(settingsSection===4){
        const pl=getActivePlaylist();
        const id=String(pl && pl.id || '');
        const groups=[...new Set(((pl && pl.items)||[]).map(categoryKey))].sort((a,b)=>a.localeCompare(b,'pt-BR'));
        const hidden=(tvPrefs.hiddenGroups||{})[id]||[];
        note('Exiba ou oculte categorias da lista ativa. Esta opção não é controle parental.');
        if(!groups.length) note('Nenhuma categoria disponível.');
        const search=document.createElement('input');search.className='tv-focusable w-full p-3 mb-3 bg-slate-900 border rounded';search.placeholder=tr("Buscar categoria");panel.appendChild(search);
        const list=document.createElement('div');panel.appendChild(list);
        const draw=()=>{list.textContent='';groups.filter(g=>g.toLowerCase().includes(search.value.toLowerCase())).slice(0,150).forEach(g=>{
          const b=document.createElement('button');b.className='tv-focusable block w-full text-left p-3 mb-2 rounded bg-white/10';b.textContent=(hidden.includes(g)?tr("Oculta — "):tr("Visível — "))+g;
          b.onclick=()=>{const next=hidden.includes(g)?hidden.filter(x=>x!==g):[...hidden,g];setTvPref('hiddenGroups',Object.assign({},tvPrefs.hiddenGroups,{[id]:next}));};list.appendChild(b);
        });};search.oninput=draw;draw();
      }
      else if(settingsSection===7){
        note('Proteção local nesta instalação. Categorias bloqueadas ficam ocultas até desbloquear com PIN.');
        const field=(label)=>{const e=document.createElement('input');e.type='password';e.inputMode='numeric';e.maxLength=6;e.placeholder=tr(label);e.className='tv-focusable block w-full p-3 mb-2 bg-slate-900 rounded border';panel.appendChild(e);return e;};
        const old=field(tvPrefs.pinHash?'PIN atual':'Novo PIN (4 a 6 dígitos)');
        const next=tvPrefs.pinHash?field('Novo PIN (para alterar)'):field('Confirme o PIN');
        const button=(label,fn)=>{const b=document.createElement('button');b.className='tv-focusable block w-full p-3 mb-2 rounded bg-white/10';b.textContent=tr(label);b.onclick=async()=>{try{await fn();}catch(e){showToast(tr("Operação indisponível ou PIN inválido."),'error');}};panel.appendChild(b);};
        const verify=async()=>{if(!tvPrefs.pinHash||await pinDigest(old.value,tvPrefs.pinSalt)!==tvPrefs.pinHash)throw Error('PIN');};
        button(tvPrefs.pinHash?'Alterar PIN':'Criar PIN',async()=>{if(tvPrefs.pinHash)await verify();else if(old.value!==next.value)throw Error('PIN');if(!/^\d{4,6}$/.test(next.value))throw Error('PIN');const salt=Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join('');tvPrefs.pinSalt=salt;parentalUnlocked=true;setTvPref('pinHash',await pinDigest(next.value,salt));});
        if(tvPrefs.pinHash){button('Desbloquear categorias',async()=>{await verify();parentalUnlocked=true;renderSettingsScreen(container);});button('Bloquear agora',()=>{parentalUnlocked=false;renderSettingsScreen(container);});}
        if(parentalUnlocked&&tvPrefs.pinHash){const groups=[...new Set(((getActivePlaylist()||{}).items||[]).map(categoryKey))].sort();const search=document.createElement('input');search.placeholder=tr("Buscar categoria para bloquear");search.className='tv-focusable w-full p-3 bg-slate-900';panel.appendChild(search);const list=document.createElement('div');panel.appendChild(list);const draw=()=>{list.textContent='';groups.filter(g=>g.toLowerCase().includes(search.value.toLowerCase())).slice(0,150).forEach(g=>{const locked=tvPrefs.lockedGroups||[];const b=document.createElement('button');b.className='tv-focusable block w-full text-left p-3 bg-white/10 mb-1';b.textContent=(locked.includes(g)?tr("Bloqueada: "):tr("Liberada: "))+g;b.onclick=()=>setTvPref('lockedGroups',locked.includes(g)?locked.filter(x=>x!==g):[...locked,g]);list.appendChild(b);});};search.oninput=draw;draw();}
      }
      else if(settingsSection===5){
        const pl=getActivePlaylist(), groups=[...new Set(((pl||{}).items||[]).filter(isVisibleCategory).map(categoryKey))].sort();
        note('Fixe categorias no início do catálogo.');
        const search=document.createElement('input');search.placeholder=tr("Buscar categoria");search.className='tv-focusable w-full p-3 bg-slate-900';panel.appendChild(search);const list=document.createElement('div');panel.appendChild(list);
        const draw=()=>{list.textContent='';groups.filter(g=>g.toLowerCase().includes(search.value.toLowerCase())).slice(0,150).forEach(g=>{const pinned=tvPrefs.pinnedGroups||[];const b=document.createElement('button');b.className='tv-focusable block w-full text-left p-3 bg-white/10 mb-1';b.textContent=(pinned.includes(g)?'★ ':'☆ ')+g;b.onclick=()=>setTvPref('pinnedGroups',pinned.includes(g)?pinned.filter(x=>x!==g):[...pinned,g]);list.appendChild(b);});};search.oninput=draw;draw();
      }
      else if(settingsSection===6){
        const pl=getActivePlaylist();if(!pl){note('Importe uma lista primeiro.');return;}
        note('Renomeie categorias nesta lista sem alterar os dados do fornecedor.');
        const groups=[...new Set((pl.items||[]).filter(isVisibleCategory).map(categoryKey))].sort();
        const select=document.createElement('select');select.className='tv-focusable block w-full p-3 mb-2 bg-slate-900';
        for(const g of groups){const o=document.createElement('option');o.value=g;o.textContent=g;select.appendChild(o);}panel.appendChild(select);
        const name=document.createElement('input');name.className='tv-focusable block w-full p-3 mb-2 bg-slate-900';name.placeholder=tr("Nome personalizado");name.maxLength=80;panel.appendChild(name);
        const save=document.createElement('button');save.className='tv-focusable block w-full p-3 bg-white/10';save.textContent=tr("Salvar nome personalizado");save.onclick=()=>{const n=name.value.trim();if(!select.value||!n||/[<>"'&]/.test(n)){showToast(tr("Nome inválido."),'error');return;}const aliases={...(tvPrefs.categoryAliases||{})};aliases[pl.id]={...(aliases[pl.id]||{}),[select.value]:n};setTvPref('categoryAliases',aliases);};panel.appendChild(save);
        const reset=document.createElement('button');reset.className='tv-focusable block w-full p-3 mt-2 bg-white/10';reset.textContent=tr("Restaurar nomes originais");reset.onclick=()=>{const aliases={...(tvPrefs.categoryAliases||{})};delete aliases[pl.id];setTvPref('categoryAliases',aliases);};panel.appendChild(reset);
        const heading2=document.createElement('h3');heading2.className='font-bold mt-5 mb-2';heading2.textContent=tr("Grupos personalizados");panel.appendChild(heading2);
        note('Crie grupos com uma ou mais categorias existentes. As restrições de visibilidade e PIN continuam válidas.');
        const collections=customCollections();
        const update=next=>{const all={...(tvPrefs.customCollections||{})};all[pl.id]=next;setTvPref('customCollections',all);};
        const editing=document.createElement('select');editing.className='tv-focusable block w-full p-3 bg-slate-900';const opt=document.createElement('option');opt.value='';opt.textContent=tr("Novo grupo");editing.appendChild(opt);for(const g of collections){const o=document.createElement('option');o.value=g.id;o.textContent=g.name;editing.appendChild(o);}panel.appendChild(editing);
        const title=document.createElement('input');title.className='tv-focusable block w-full p-3 mt-2 bg-slate-900';title.placeholder=tr("Nome do grupo");title.maxLength=80;panel.appendChild(title);
        const filter=document.createElement('input');filter.className='tv-focusable block w-full p-3 mt-2 bg-slate-900';filter.placeholder=tr("Buscar categoria");panel.appendChild(filter);
        const groupList=document.createElement('div');groupList.className='max-h-64 overflow-y-auto mt-2';panel.appendChild(groupList);let chosen=new Set();
        const redraw=()=>{groupList.replaceChildren();for(const g of groups.filter(g=>g.toLowerCase().includes(filter.value.toLowerCase())).slice(0,150)){const b=document.createElement('button');b.className='tv-focusable block w-full p-2 text-left bg-white/10 mb-1';b.textContent=(chosen.has(g)?'✓ ':'□ ')+g;b.onclick=()=>{if(chosen.has(g))chosen.delete(g);else chosen.add(g);redraw();};groupList.appendChild(b);}};
        editing.onchange=()=>{const g=collections.find(x=>x.id===editing.value);title.value=g?.name||'';chosen=new Set(g?.groups||[]);redraw();};filter.oninput=redraw;redraw();
        const action=(label,fn)=>{const b=document.createElement('button');b.className='tv-focusable block w-full p-3 mt-2 bg-white/10 rounded';b.textContent=tr(label);b.onclick=fn;panel.appendChild(b);};
        action('Salvar grupo',()=>{const n=title.value.trim();if(!n||!chosen.size||/[<>"'&]/.test(n)){showToast(tr("Informe um nome válido e selecione categorias."),'error');return;}const g={id:editing.value||Date.now().toString(36),name:n,groups:[...chosen]};update(editing.value?collections.map(x=>x.id===g.id?g:x):[...collections,g]);});
        action('Excluir grupo',()=>{if(editing.value&&confirm(tr("Excluir somente o grupo personalizado?")))update(collections.filter(g=>g.id!==editing.value));});
        action('Mover grupo para cima',()=>{const i=collections.findIndex(g=>g.id===editing.value);if(i>0){const next=[...collections];[next[i-1],next[i]]=[next[i],next[i-1]];update(next);}});
        action('Mover grupo para baixo',()=>{const i=collections.findIndex(g=>g.id===editing.value);if(i>=0&&i<collections.length-1){const next=[...collections];[next[i],next[i+1]]=[next[i+1],next[i]];update(next);}});
      }
      else if(settingsSection===13){option('Ativar próximo episódio','autoNext',true);option('Desativar próximo episódio','autoNext',false);}
      else if(settingsSection===2){for(const [code,label] of Object.entries(languageNames))option(label,'language',code);}
      else if(settingsSection===9){note(tr("Horário: ")+formatAppClock(new Date()));option('Formato de 24 horas','hourFormat','24');option('Formato de 12 horas','hourFormat','12');option('Fuso do dispositivo','timeZone','local');option('Brasília','timeZone','America/Sao_Paulo');option('UTC','timeZone','UTC');}
      else if(settingsSection===8){
        const clearHistory=document.createElement('button');clearHistory.className='tv-focusable block w-full p-3 mb-3 rounded bg-white/10';clearHistory.textContent=tr("Apagar histórico de reprodução");clearHistory.onclick=()=>{if(!confirm(tr("Apagar todo o histórico de reprodução deste dispositivo?")))return;try{localStorage.removeItem('galax_history');Object.keys(playbackHistory).forEach(k=>delete playbackHistory[k]);showToast(tr("Histórico apagado."));}catch(e){showToast(tr("Não foi possível apagar o histórico."),'error');}};panel.appendChild(clearHistory);
        note('Limpa somente o cache HTTP gerenciado pelo aplicativo, quando disponível. Não apaga listas, identificação ou licenças.');
        const b=document.createElement('button');b.className='tv-focusable p-3 rounded bg-white/10';b.textContent=tr("Limpar cache do aplicativo");
        b.onclick=async()=>{try{if(!('caches' in window)){showToast(tr("Cache gerenciado indisponível neste navegador."),'info');return;}const keys=(await caches.keys()).filter(k=>/^galaxstream[-_]/i.test(k));await Promise.all(keys.map(k=>caches.delete(k)));showToast(tr(keys.length?'Cache limpo.':'Nenhum cache gerenciado encontrado.'),'info');}catch(e){showToast(tr("Não foi possível limpar o cache."),'error');}};panel.appendChild(b);
      }
      else if(settingsSection===11){option('Mostrar guia do canal','showFocusedEpg',true);option('Ocultar guia do canal','showFocusedEpg',false);const pl=getActivePlaylist();note('Importe um guia XMLTV do fornecedor. Os canais precisam de tvg-id correspondente.');const field=document.createElement('input');field.type='url';field.placeholder='URL XMLTV';field.className='tv-focusable block w-full p-3 mb-2 bg-slate-900';panel.appendChild(field);const b=document.createElement('button');b.className='tv-focusable p-3 rounded bg-white/10';b.textContent=tr("Atualizar programação");b.onclick=async()=>{const source=field.value.trim()||temporaryPlaylistSources.get(pl?.id);if(!source||(!field.value.trim()&&typeof source!=='object')){showToast(tr("Informe o endereço XMLTV."),'error');return;}b.disabled=true;try{showToast((await importXmltv(pl,source))+' programas importados.');}catch(e){showToast(e.message,'error');}finally{b.disabled=false;}};panel.appendChild(b);}
      else if(settingsSection===12){note('Usa o deslocamento UTC fornecido nos horários XMLTV, quando disponível.');option('Horário do dispositivo','serverTimeEpg',false);option('Horário do fornecedor','serverTimeEpg',true);}
      else if(settingsSection===15){note('O cancelamento depende do serviço de assinatura. Nenhuma assinatura será alterada por esta tela.');}
      else {note('Recurso em preparação. Ainda não disponível nesta versão.');}
    }
    function openWebPortalDrawer() { navigateTo('lists'); }

    function closeWebPortalDrawer() {
      const m = document.getElementById('web-portal-modal');
      m.classList.add('hidden');
      m.classList.remove('flex');
    }

    function renderWebPortalModalContent() {
      const box = document.getElementById('web-portal-inline') || document.getElementById('web-portal-modal-box');
      if (!box) return;

      box.innerHTML = `
        <div class="flex items-center justify-between border-b border-white/15 pb-3">
          <div>
            <span class="text-[10px] font-extrabold uppercase tracking-widest text-fuchsia-400">Gerenciar listas IPTV</span>
            <h2 class="text-xl font-black text-white">Gerenciamento de listas IPTV</h2>
          </div>

        </div>

        <!-- Identificação do Aparelho -->
        <div class="grid grid-cols-2 gap-3 p-3 rounded-2xl bg-white/5 border border-white/10 text-xs">
          <div>ID do dispositivo: <strong class="font-mono text-white block mt-0.5">${appState.macAddress}</strong></div>
          <div>Chave do Dispositivo: <strong class="font-mono text-purple-300 block mt-0.5">${appState.deviceKey ? '•••••••• (protegida)' : 'Não configurada'}</strong></div>
        </div>

        <!-- Abas do Portal -->
        <div class="flex gap-2">
          <button onclick="portalTab = 'send'; renderWebPortalModalContent()" class="px-4 py-2 rounded-xl text-xs font-extrabold cursor-pointer ${portalTab === 'send' ? 'bg-white text-purple-950' : 'bg-white/10 text-white'}">
            Enviar Playlist
          </button>
          <button onclick="portalTab = 'lists'; renderWebPortalModalContent()" class="px-4 py-2 rounded-xl text-xs font-extrabold cursor-pointer ${portalTab === 'lists' ? 'bg-white text-purple-950' : 'bg-white/10 text-white'}">
            Listas na TV (${appState.playlists.length})
          </button>
          <button onclick="portalTab = 'license'; renderWebPortalModalContent()" class="px-4 py-2 rounded-xl text-xs font-extrabold cursor-pointer ${portalTab === 'license' ? 'bg-white text-purple-950' : 'bg-white/10 text-white'}">
            Licença (${appState.licenseStatus})
          </button>
        </div>

        ${portalTab === 'send' ? `
          <form onsubmit="handlePortalQuickSend(event)" class="space-y-3">
            <div>
              <label class="block text-xs font-bold text-purple-200 mb-1">Nome da Playlist</label>
              <input id="portal-quick-name" type="text" value="IPTV-Org Brasil Público" required class="w-full px-4 py-2.5 rounded-xl bg-white/10 border border-white/20 text-white text-sm font-bold" />
            </div>

            <div>
              <label class="block text-xs font-bold text-purple-200 mb-1">URL M3U / M3U8</label>
              <input id="portal-quick-url" type="url" value="https://iptv-org.github.io/iptv/countries/br.m3u" required class="w-full px-4 py-2.5 rounded-xl bg-white/10 border border-white/20 text-white text-xs font-mono" />
            </div>

            <button type="submit" class="w-full py-3 rounded-xl bg-gradient-to-r from-purple-600 to-fuchsia-600 hover:opacity-95 text-white font-black text-sm shadow-lg cursor-pointer">
              ⚡ Enviar e Carregar na TV Agora
            </button>
          </form>
        ` : portalTab === 'lists' ? `
          <div class="space-y-2 max-h-60 overflow-y-auto no-scrollbar">
            ${appState.playlists.map((pl,idx) => `
              <div class="p-3 rounded-xl bg-white/5 border border-white/10 flex items-center justify-between gap-2">
                <div class="min-w-0">
                  <div class="text-sm font-extrabold text-white truncate">${sportsEscape(pl.name)}</div>
                  <div class="text-[11px] text-white/60 truncate">${pl.items.length} itens</div>
                </div>
                <button onclick="closeWebPortalDrawer(); activateAndOpenPlaylist(appState.playlists[${idx}].id)" class="px-3 py-1.5 rounded-lg bg-white text-purple-950 font-black text-xs shrink-0 cursor-pointer">
                  Abrir na TV
                </button>
              </div>
            `).join('')}
          </div>
        ` : `
          <div class="p-4 rounded-2xl bg-emerald-500/10 border border-emerald-400/30 space-y-3">
            <div class="flex items-center justify-between">
              <span class="text-sm font-extrabold text-white">Status Atual da Licença</span>
              <span class="px-3 py-1 rounded-full bg-emerald-500/20 text-emerald-300 text-xs font-black">${appState.licenseStatus}</span>
            </div>
            <p class="text-xs text-white/75">Dispositivo vinculado ao ID <strong class="font-mono text-white">${appState.macAddress}</strong> e chave exclusiva cadastrada no servidor.</p>
            <button onclick="showToast('Renovação exige confirmação do sistema de assinatura.','info');" class="w-full py-2.5 rounded-xl bg-emerald-500 text-slate-950 font-black text-xs cursor-pointer">
              Consultar renovação da licença
            </button>
          </div>
        `}
      `;
    }

    async function handlePortalQuickSend(e) {
      e.preventDefault();
      const name = document.getElementById('portal-quick-name').value.trim();
      const url = document.getElementById('portal-quick-url').value.trim();
      closeWebPortalDrawer();
      showToast(`Baixando lista "${name}"...`, 'info');

      try {
        const parsed = await importPlaybackSource(url);
        if (parsed.length === 0) throw new Error('Lista vazia');

        const pushedPl = {
          id: 'pl-push-' + Date.now(),
          name,
          type: 'm3u',
          url:'',
          items: parsed
        };
        appState.playlists.unshift(pushedPl);
        temporaryPlaylistSources.set(pushedPl.id,url);
        preferredCloudList=null;appState.activePlaylistId = pushedPl.id;
        await persistImportedLists();
        showToast(`Playlist "${name}" sincronizada: ${importedCatalogSummary(parsed)}!`);
        navigateTo('catalog', { catalogType: parsed.some(i=>i.type==='canais')?'canais':parsed.some(i=>i.type==='filmes')?'filmes':'series' });
      } catch (err) {
        showToast(`Falha ao carregar a lista: ${err.message || 'verifique o link e a conexão.'}`, 'error');
      }
    }

    // =========================================================================
    // 6. PLAYER TELA CHEIA & CONTROLE REMOTO (D-PAD + MOUSE + TOQUE)
    // =========================================================================
    let livePreviewFocusTimer=null;
    function cancelLivePreviewFocus(){clearTimeout(livePreviewFocusTimer);livePreviewFocusTimer=null;}
    function activateLiveChannelFullscreen(index){
      cancelLivePreviewFocus();
      if(currentScreen!=='catalog'||catalogType!=='canais')return;
      const queue=window._liveQueue||[],item=queue[index];
      if(!item||!isVisibleCategory(item))return;
      const overlay=document.getElementById('video-player-overlay');
      if(!overlay.classList.contains('hidden'))return;
      activeLiveChannelId=item.id;
      openFullscreenPlayer(queue,index);
    }
    function scheduleLiveChannelPreview(el){
      cancelLivePreviewFocus();
      if(!el||currentScreen!=='catalog'||catalogType!=='canais'||!document.getElementById('video-player-overlay').classList.contains('hidden')||!document.getElementById('web-portal-modal').classList.contains('hidden'))return;
      const index=el.dataset.liveChannelIndex;
      if(index===undefined)return;
      const queue=window._liveQueue||[],item=queue[Number(index)];
      if(!item||item.id===activeLiveChannelId||!isVisibleCategory(item))return;
      livePreviewFocusTimer=setTimeout(()=>{
        livePreviewFocusTimer=null;
        if(!el.isConnected||document.activeElement!==el||currentScreen!=='catalog'||catalogType!=='canais'||!document.getElementById('video-player-overlay').classList.contains('hidden')||!document.getElementById('web-portal-modal').classList.contains('hidden')||window._liveQueue!==queue||!isVisibleCategory(item))return;
        if(activeLiveChannelId!==item.id){activeLiveChannelId=item.id;renderLiveTvEpgScreen(document.getElementById('app-main'),true);}
      },250);
    }
    document.addEventListener('focusin',e=>scheduleLiveChannelPreview(e.target.closest?.('.tv-focusable')));
    // Cancel a scheduled preview as soon as a pointer starts selecting a channel.
    for(const eventName of ['pointerdown','mousedown','touchstart'])document.addEventListener(eventName,e=>{if(e.target.closest?.('[data-live-channel-index]'))cancelLivePreviewFocus();},true);
    document.addEventListener('click',e=>{
      const channel=e.target.closest?.('[data-live-channel-index]');
      if(!channel||currentScreen!=='catalog'||catalogType!=='canais'||!document.getElementById('video-player-overlay').classList.contains('hidden')||!document.getElementById('web-portal-modal').classList.contains('hidden'))return;
      e.preventDefault();e.stopImmediatePropagation();activateLiveChannelFullscreen(Number(channel.dataset.liveChannelIndex));
    },true);
    function openFullscreenPlayer(list, index, options) {
      const selected=(list||[])[index],queue=(list||[]).filter(isVisibleCategory);
      if(!queue.length||!queue.includes(selected)){showToast('Nenhum conteúdo disponível.','error');return;}
      cancelLivePreviewFocus();
      if(miniHls){miniHls.destroy();miniHls=null;}
      fullPlaylistQueue=queue;fullPlaylistIndex=queue.indexOf(selected);

      const overlay = document.getElementById('video-player-overlay');
      overlay.classList.remove('hidden');
      overlay.classList.add('flex');
      setFocusedElement(overlay.querySelector('.tv-focusable'));

      loadFullscreenIndex(fullPlaylistIndex,options);
    }

    // Optional fullscreen controls. Never change the live engine, source or buffer here.
    const playerAspectModes=[['original','Original'],['wide','16:9'],['standard','4:3'],['cover','Preencher']];
    let fullPlayerAspect='original',fullPlayerUiEpoch=0,fullPlayerUiTimer=null,fullPlayerRetryable=false;
    function setPlayerAspect(value){
      fullPlayerAspect=playerAspectModes.some(x=>x[0]===value)?value:'original';
      const video=document.getElementById('tv-video-element');if(video)video.setAttribute('data-lumia-aspect',fullPlayerAspect);
      const button=document.getElementById('player-aspect-button');if(button)button.textContent='Tela: '+playerAspectModes.find(x=>x[0]===fullPlayerAspect)[1];
    }
    function cyclePlayerAspect(){setPlayerAspect(playerAspectModes[(playerAspectModes.findIndex(x=>x[0]===fullPlayerAspect)+1)%playerAspectModes.length][0]);}
    function availablePlayerTracks(video,kind){
      try{const hls=video._vodEngine,streamTracks=hls&&(kind==='audio'?hls.audioTracks:hls.subtitleTracks);if(streamTracks?.length)return Array.from(streamTracks);const source=kind==='audio'?video.audioTracks:video.textTracks;return Array.from(source||[]).filter(t=>kind==='audio'||['subtitles','captions'].includes(t.kind));}catch(_){return [];}
    }
    function playerTrackLabel(track,index){return String(track.label||track.name||track.language||track.lang||('Faixa '+(index+1))).slice(0,80);}
    function hlsTrackEngine(video,kind){const hls=video._vodEngine;return hls&&(kind==='audio'?hls.audioTracks:hls.subtitleTracks)?.length?hls:null;}
    function currentTrackIndex(video,kind,tracks){const hls=hlsTrackEngine(video,kind);return hls?(kind==='audio'?hls.audioTrack:hls.subtitleTrack):tracks.findIndex(t=>kind==='audio'?t.enabled:t.mode==='showing');}
    function updatePlayerOptions(){
      const video=document.getElementById('tv-video-element'),quality=document.getElementById('player-video-quality');if(!video||!quality)return;
      const w=video.videoWidth,h=video.videoHeight;quality.textContent=w>0&&h>0?'Resolução real: '+w+' × '+h:'Resolução: aguardando vídeo';
      for(const kind of ['audio','subtitle']){
        const tracks=availablePlayerTracks(video,kind),button=document.getElementById(kind==='audio'?'player-audio-track':'player-subtitle-track');
        const index=currentTrackIndex(video,kind,tracks);
        const text=kind==='audio'?'Faixa de áudio: ':'Legendas: ';
        button.disabled=kind==='audio'?tracks.length<2:tracks.length===0;
        button.textContent=text+(index>=0&&tracks[index]?playerTrackLabel(tracks[index],index):tracks.length?(kind==='subtitle'?'Desativadas':'Padrão'):(kind==='subtitle'?'Indisponíveis':'Indisponível'));
        if(button.disabled&&document.activeElement===button)setFocusedElement(document.getElementById('player-aspect-button'));
      }
    }
    function cyclePlayerTrack(kind){
      const video=document.getElementById('tv-video-element');if(!video)return;
      const tracks=availablePlayerTracks(video,kind);if(!tracks.length||(kind==='audio'&&tracks.length<2))return;
      const index=currentTrackIndex(video,kind,tracks),next=kind==='audio'?(index+1)%tracks.length:index+1>=tracks.length?-1:index+1;
      try{const hls=hlsTrackEngine(video,kind);if(hls){if(kind==='audio')hls.audioTrack=next;else hls.subtitleTrack=next;}else tracks.forEach((t,i)=>{if(kind==='audio')t.enabled=i===next;else t.mode=i===next?'showing':'disabled';});}catch(_){showToast('Seleção de faixa não suportada neste aparelho.','info');}
      updatePlayerOptions();
    }
    function togglePlayerOptions(force,restore=true){
      const panel=document.getElementById('player-options'),button=document.getElementById('btn-player-options');if(!panel||!button)return;
      const show=typeof force==='boolean'?force:panel.hidden;
      panel.hidden=!show;button.setAttribute('aria-expanded',String(show));
      clearInterval(fullPlayerUiTimer);fullPlayerUiTimer=null;
      if(show){if(isVodPlayer())showVodControls(false);updatePlayerOptions();setFocusedElement(document.getElementById('player-aspect-button'));fullPlayerUiTimer=setInterval(updatePlayerOptions,1000);}
      else if(restore){setFocusedElement(button);if(isVodPlayer())showVodControls(false);}
    }
    function isTemporaryFullscreenFailure(reason){
      const s=String(reason||'');if(/HTTP\s*(?:401|403|404|410|429)\b|recus|autoriza|codec|formato|decodifica|incompat|não suportad|indisponível.*biblioteca/i.test(s))return false;
      return /(?:interromp|tempo.*exced|timeout|network|rede|conexão|sem dados|encerrad|HTTP\s*(?:500|502|503|504)\b)/i.test(s);
    }
    let fullVodSession=null, vodHideTimer=null, vodStallTimer=null, vodScrubbing=false, vodFailure=false, vodRestartPending=false;
    function fullVideo(){return document.getElementById('tv-video-element');}
    function isVodPlayer(){return document.getElementById('video-player-overlay').getAttribute('data-vod-mode')==='true';}
    function setVodStatus(message){const node=document.getElementById('vod-status');if(node.textContent!==message)node.textContent=message;}
    function hideVodControls(){
      if(!isVodPlayer()||vodFailure||!document.getElementById('player-options').hidden)return;
      clearTimeout(vodHideTimer);document.getElementById('video-player-overlay').setAttribute('data-vod-chrome','hidden');
    }
    function showVodControls(focus){
      if(!isVodPlayer())return;
      const overlay=document.getElementById('video-player-overlay'),video=fullVideo();
      overlay.removeAttribute('data-vod-chrome');clearTimeout(vodHideTimer);
      if(focus)setFocusedElement(document.getElementById('vod-play'));
      if(!video.paused&&!video.ended&&!video.seeking&&!vodFailure&&video.readyState>=3&&!vodScrubbing&&document.getElementById('player-options').hidden)vodHideTimer=setTimeout(hideVodControls,7000);
    }
    function handleVodVideoTap(){if(!isVodPlayer())return;const overlay=document.getElementById('video-player-overlay');if(overlay.getAttribute('data-vod-chrome')==='hidden')showVodControls(false);else if(!fullVideo().paused)hideVodControls();}
    function updateVodControls(){
      if(!isVodPlayer())return;
      const v=fullVideo(),d=Number.isFinite(v.duration)&&v.duration>0?v.duration:0,seek=document.getElementById('vod-seek');
      const canSeek=!!(d&&v.seekable&&v.seekable.length);
      const playButton=document.getElementById('vod-play');playButton.disabled=vodFailure&&!fullPlayerRetryable;playButton.textContent=vodFailure?(fullPlayerRetryable?'↻ Tentar novamente':'Indisponível'):v.ended?'▶ Reproduzir novamente':v.paused?'▶ Reproduzir':'Ⅱ Pausar';
      document.getElementById('vod-duration').textContent=d?LumiaVod.time(d):'--:--';
      if(!vodScrubbing){seek.max=String(d||1);seek.value=String(Math.min(d||1,Number.isFinite(v.currentTime)?v.currentTime:0));document.getElementById('vod-elapsed').textContent=LumiaVod.time(v.currentTime);}
      seek.disabled=!canSeek||vodFailure;
      seek.setAttribute('aria-valuetext',LumiaVod.time(Number(seek.value))+' de '+(d?LumiaVod.time(d):'duração desconhecida'));
      for(const id of ['vod-back','vod-forward'])document.getElementById(id).disabled=!canSeek||vodFailure;
      document.getElementById('vod-restart').disabled=vodFailure&&!fullPlayerRetryable;
      const mute=document.getElementById('btn-full-mute');mute.textContent=v.muted?'🔇 Mudo':'🔊 Áudio';
    }
    function previewVodSeek(value){vodScrubbing=true;clearTimeout(vodHideTimer);document.getElementById('vod-elapsed').textContent=LumiaVod.time(Number(value));}
    function seekVodTo(value){
      if(!fullVodSession||vodFailure)return false;
      vodScrubbing=false;const target=Number(value),ok=fullVodSession.manualSeek(target);
      if(!ok)setVodStatus('Este trecho não permite avanço ou retrocesso.');
      else setVodStatus('Posição: '+LumiaVod.time(fullVideo().currentTime));
      updateVodControls();showVodControls(false);return ok;
    }
    function seekVodBy(delta){seekVodTo(fullVideo().currentTime+delta);}
    function restartVodPlayback(){if(!isVodPlayer())return;if(vodFailure||!seekVodTo(0)){loadFullscreenIndex(fullPlaylistIndex,{restart:true});return;}if(fullVideo().paused)toggleVodPlayback();}
    function reconnectVodPlayback(){if(isVodPlayer())loadFullscreenIndex(fullPlaylistIndex,{restart:vodRestartPending});}
    function toggleVodPlayback(){
      if(!isVodPlayer())return;
      if(vodFailure){retryFullscreenPlayback();return;}
      const v=fullVideo();if(!v.paused&&!v.ended){v.pause();return;}
      if(v.ended)seekVodTo(0);
      try{const promise=v.play();if(promise&&promise.catch)promise.catch(()=>{if(isVodPlayer()){setVodStatus('Não foi possível iniciar. Tente novamente ou verifique a fonte.');showVodControls(false);}});}catch(_){setVodStatus('Não foi possível iniciar o vídeo.');}
    }
    function disposeFullscreenMedia(){
      const video=fullVideo();
      clearTimeout(vodHideTimer);vodHideTimer=null;clearTimeout(vodStallTimer);vodStallTimer=null;vodScrubbing=false;
      if(fullVodSession){fullVodSession.dispose();fullVodSession=null;}
      video._vodSession=null;video._vodEngine=null;
      if(video._audioBlocked)video.removeEventListener('galax-audio-blocked',video._audioBlocked);
      if(video._vodBlocked)video.removeEventListener('galax-vod-blocked',video._vodBlocked);
      for(const name of ['playing','pause','volumechange','timeupdate','loadedmetadata','durationchange','canplay','progress','waiting','stalled','seeking','seeked','ended','error','loadeddata'])video['on'+name]=null;
      if(fullHls){fullHls.destroy();fullHls=null;}
      try{video.pause();video.removeAttribute('src');video.load();}catch(_){}
    }
    function configureFullscreenMode(item){
      const overlay=document.getElementById('video-player-overlay'),v=fullVideo(),vod=item.type!=='canais';
      overlay.setAttribute('data-vod-mode',String(vod));overlay.removeAttribute('data-vod-chrome');
      document.getElementById('vod-controls').hidden=!vod;document.getElementById('vod-reconnect').hidden=!vod;v.controls=!vod;
      const prev=document.getElementById('player-prev-item'),next=document.getElementById('player-next-item');
      prev.hidden=next.hidden=vod&&item.type!=='series';
      prev.disabled=vod&&fullPlaylistIndex===0;next.disabled=vod&&fullPlaylistIndex===fullPlaylistQueue.length-1;
      prev.textContent=vod?'◀ Episódio anterior':'◀ Anterior';next.textContent=vod?'Próximo episódio ▶':'Próximo ▶';
      document.getElementById('player-loading').querySelector('p').textContent=vod?'Carregando vídeo…':'Carregando transmissão M3U...';
    }
    function retryFullscreenPlayback(){
      const overlay=document.getElementById('video-player-overlay'),item=fullPlaylistQueue[fullPlaylistIndex];
      if(!fullPlayerRetryable||!overlay||overlay.classList.contains('hidden')||!item||!isVisibleCategory(item))return;
      loadFullscreenIndex(fullPlaylistIndex,{restart:isVodPlayer()&&vodRestartPending});
    }
    function loadFullscreenIndex(idx,options) {
      const item=fullPlaylistQueue[idx];if(!item||!isVisibleCategory(item))return;
      const uiEpoch=++fullPlayerUiEpoch;const current=()=>uiEpoch===fullPlayerUiEpoch;
      disposeFullscreenMedia();
      fullPlaylistIndex=idx;fullPlayerRetryable=false;vodFailure=false;document.getElementById('player-retry').hidden=true;togglePlayerOptions(false,false);
      configureFullscreenMode(item);vodRestartPending=item.type!=='canais'&&!!options?.restart;
      document.getElementById('player-title').textContent=item.name;
      document.getElementById('player-badge').textContent=item.category||(item.type==='canais'?'AO VIVO / M3U':item.type==='series'?'SÉRIE':'FILME');
      const loading=document.getElementById('player-loading'),video=fullVideo(),muteButton=document.getElementById('btn-full-mute');
      loading.classList.remove('hidden');video.muted=false;video.volume=1;video.playbackRate=1;
      const audioPrompt=document.getElementById('full-start-audio');audioPrompt.classList.add('hidden');audioPrompt.textContent='▶ '+tr('Reproduzir com som');muteButton.textContent='🔊 Áudio';
      if(item.type==='canais'){
        bindLiveAudioPrompt(video,'full-start-audio',null);const readyPlaying=video.onplaying;let saved=false;
        video.onplaying=()=>{readyPlaying();if(!saved){saved=true;recordPlayback(item,video);}};
        video.onvolumechange=()=>{muteButton.textContent=video.muted?'🔇 Mudo':'🔊 Áudio';};
      }else{
        const plId=getActivePlaylist()?.id,saved=historyEntry(item);
        setVodStatus(options?.restart?'Iniciando do começo…':LumiaVod.resumable(saved)?'Retomando em '+LumiaVod.time(saved.position)+'…':'Conectando…');
        let storageWarned=false;
        const session=LumiaVod.createSession(video,saved,(position,total,finished)=>{
          if(!LumiaVod.update(playbackHistory,localStorage,plId,item,position,total,finished)&&!storageWarned){storageWarned=true;showToast('Histórico disponível nesta sessão; armazenamento local indisponível.','info');}
        },{restart:!!options?.restart,report:setVodStatus});
        fullVodSession=session;video._vodSession=session;
        let stallOffered=false,lastObservedTime=video.currentTime;
        const clearStall=(hideRetry=false)=>{
          clearTimeout(vodStallTimer);vodStallTimer=null;
          if(hideRetry&&stallOffered&&!vodFailure){stallOffered=false;fullPlayerRetryable=false;document.getElementById('player-retry').hidden=true;if(!session.pending())setVodStatus('');}
        };
        const scheduleStall=message=>{
          if(vodFailure||stallOffered)return;
          setVodStatus(message);showVodControls(false);
          if(vodStallTimer!==null||video.paused||video.ended)return;
          const start=video.currentTime;
          vodStallTimer=setTimeout(()=>{
            vodStallTimer=null;
            if(!current()||vodFailure||video.paused||video.ended||Math.abs(video.currentTime-start)>0.25)return;
            session.save(true);stallOffered=true;fullPlayerRetryable=true;
            document.getElementById('player-retry').hidden=false;
            setVodStatus('Conexão lenta ou interrompida. Tente novamente.');showVodControls(false);
          },20000);
        };
        const metadata=()=>{session.apply();updateVodControls();};
        video.onloadedmetadata=metadata;video.ondurationchange=metadata;video.oncanplay=metadata;video.onprogress=metadata;
        video.onplaying=()=>{clearStall(true);vodRestartPending=false;loading.classList.add('hidden');session.playing();if(!session.pending())setVodStatus('');updateVodControls();showVodControls(false);};
        video.onpause=()=>{clearStall(true);session.save(true);updateVodControls();showVodControls(false);if(!vodFailure&&!video.ended&&!session.pending())setVodStatus('Pausado');};
        video.ontimeupdate=()=>{if(Math.abs(video.currentTime-lastObservedTime)>0.25){lastObservedTime=video.currentTime;clearStall(true);}session.tick();updateVodControls();};
        video.onseeked=()=>{clearStall(true);lastObservedTime=video.currentTime;session.apply();session.save(true);updateVodControls();showVodControls(false);};
        video.onseeking=()=>{showVodControls(false);};
        video.onwaiting=()=>scheduleStall('Carregando vídeo…');
        video.onstalled=()=>scheduleStall('Aguardando conexão…');
        video.onvolumechange=updateVodControls;
        video.onended=()=>{
          clearStall(true);const finished=session.ended();updateVodControls();showVodControls(false);
          setVodStatus(finished?'Concluído':'Reprodução encerrada');
          if(finished&&tvPrefs.autoNext&&item.type==='series'&&idx+1<fullPlaylistQueue.length)loadFullscreenIndex(idx+1);
        };
        video._vodBlocked=()=>{loading.classList.add('hidden');setVodStatus('Pressione Reproduzir para iniciar com som.');updateVodControls();showVodControls(true);};
        video.addEventListener('galax-vod-blocked',video._vodBlocked);
        updateVodControls();showVodControls(true);
      }
      fullHls=attachStreamToVideo(video,item.url,
        ()=>{if(!current())return;loading.classList.add('hidden');fullPlayerRetryable=false;document.getElementById('player-retry').hidden=true;},
        reason=>{
          if(!current())return;clearTimeout(vodStallTimer);vodStallTimer=null;loading.classList.add('hidden');
          const message=String(reason||'transmissão indisponível');
          fullPlayerRetryable=isTemporaryFullscreenFailure(message)||(item.type!=='canais'&&!/HTTP\s*(?:401|403|404|410|429)\b|autoriza|codec|formato|não suportad|renove/i.test(message));
          document.getElementById('player-retry').hidden=!fullPlayerRetryable;
          if(item.type!=='canais'){vodFailure=true;setVodStatus('Falha: '+message);updateVodControls();showVodControls(false);if(fullPlayerRetryable)setFocusedElement(document.getElementById('player-retry'));}
          showToast('Falha de reprodução: '+message+'.','error');
        },item
      );
    }
    function toggleFullscreenMute() {
      const video=fullVideo(),btn=document.getElementById('btn-full-mute');
      if(video.paused&&fullPlaylistQueue[fullPlaylistIndex]?.type==='canais'){startLiveWithAudio(video.id);btn.textContent='🔊 Áudio';return;}
      video.muted=!video.muted;btn.textContent=video.muted?'🔇 Mudo':'🔊 Áudio';
    }
    function playAdjacentChannel(delta) {
      if(!fullPlaylistQueue.length)return;
      const live=fullPlaylistQueue[fullPlaylistIndex]?.type==='canais';
      const idx=live?(fullPlaylistIndex+delta+fullPlaylistQueue.length)%fullPlaylistQueue.length:fullPlaylistIndex+delta;
      if(idx<0||idx>=fullPlaylistQueue.length)return;
      loadFullscreenIndex(idx);
    }
    function closePlayer() {
      const wasVod=isVodPlayer();
      fullPlayerUiEpoch++;fullPlayerRetryable=false;document.getElementById('player-retry').hidden=true;togglePlayerOptions(false,false);setPlayerAspect('original');
      const overlay=document.getElementById('video-player-overlay');
      disposeFullscreenMedia();overlay.classList.add('hidden');overlay.classList.remove('flex');overlay.removeAttribute('data-vod-mode');overlay.removeAttribute('data-vod-chrome');
      document.getElementById('vod-controls').hidden=true;fullVideo().controls=true;
      const previous=fullPlaylistQueue[fullPlaylistIndex];fullPlaylistQueue=[];fullPlaylistIndex=0;
      if(currentScreen==='home'&&homeHighlightReturnFocus){const target=homeHighlightReturnFocus;homeHighlightReturnFocus=null;if(target.isConnected)setFocusedElement(target);}
      if(currentScreen==='catalog'&&catalogType==='canais'){activeLiveChannelId=previous?.id||activeLiveChannelId;renderLiveTvEpgScreen(document.getElementById('app-main'));}
      else if(wasVod&&currentScreen==='catalog'){
        renderVodGridScreen(document.getElementById('app-main'),catalogType);
        if(selectedVodItem)focusVodDialog();else setFocusedElement(document.querySelector('#app-main [data-default-focus="true"]')||document.querySelector('#app-main .tv-focusable'));
      }else if(wasVod&&currentScreen==='home')renderHomeScreen(document.getElementById('app-main'));
    }
    window.addEventListener('pagehide',()=>{if(fullVodSession)fullVodSession.save(true);});
    document.addEventListener('visibilitychange',()=>{if(document.hidden&&fullVodSession)fullVodSession.save(true);});
    const fullscreenOverlay=document.getElementById('video-player-overlay');
    fullscreenOverlay.addEventListener('pointermove',()=>{if(isVodPlayer())showVodControls(false);});
    fullscreenOverlay.addEventListener('mousemove',()=>{if(isVodPlayer())showVodControls(false);});
    fullscreenOverlay.addEventListener('focusin',()=>{if(isVodPlayer())showVodControls(false);});

    function setFocusedElement(el) {
      if (!el || el.disabled || el.getAttribute('aria-hidden') === 'true') return;
      document.querySelectorAll('.tv-focusable.is-focused').forEach(p => p.classList.remove('is-focused'));
      el.classList.add('is-focused');
      try { el.focus({ preventScroll: true }); } catch (_) { el.focus(); }
      const scroller = el.closest('.overflow-y-auto, .overflow-x-auto, .overflow-auto, [data-tv-scroll]');
      if (scroller) {
        const a = el.getBoundingClientRect(), b = scroller.getBoundingClientRect();
        if (a.top < b.top + 8) scroller.scrollTop -= (b.top + 8 - a.top);
        else if (a.bottom > b.bottom - 8) scroller.scrollTop += (a.bottom - (b.bottom - 8));
        if(a.left<b.left+8)scroller.scrollLeft-=b.left+8-a.left;else if(a.right>b.right-8)scroller.scrollLeft+=a.right-b.right+8;
      } else {
        el.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
      }
    }

    function getVisibleFocusables() {
      if(notificationsOpen())return Array.from(document.querySelectorAll('#notification-drawer .tv-focusable')).filter(el=>!el.disabled&&!el.hidden&&el.getBoundingClientRect().height>0);
      const playerOpen = !document.getElementById('video-player-overlay').classList.contains('hidden');
      const options=document.getElementById('player-options');if(playerOpen&&options&&!options.hidden)return Array.from(options.querySelectorAll('button:not(:disabled)')).filter(el=>!el.hidden);
      const modalOpen = !document.getElementById('web-portal-modal').classList.contains('hidden');
      const root = playerOpen ? document.getElementById('video-player-overlay') : modalOpen ? document.getElementById('web-portal-modal') : (selectedVodItem&&document.querySelector('[data-vod-dialog]'))||document.getElementById('app-main');
      const nodes=Array.from(root.querySelectorAll('.tv-focusable, button:not(:disabled), input:not(:disabled), textarea:not(:disabled), select:not(:disabled), [tabindex="0"]'));if(!playerOpen&&!modalOpen&&currentScreen==='home'&&homeHighlightMode()!=='off')nodes.push(...document.querySelectorAll('#sports-ticker .tv-focusable'));
      if(!playerOpen&&!modalOpen&&!selectedVodItem)nodes.push(...document.querySelectorAll('#app-header .tv-focusable'));
      return nodes
        .filter(el => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden' && !el.disabled && !el.hidden && !el.closest('.hidden,[hidden]'); });
    }

    function moveSpatialFocus(direction) {
      const focusables = getVisibleFocusables();
      if (!focusables.length) return;
      const current = document.querySelector('.tv-focusable.is-focused') || document.activeElement;
      if (!current || !focusables.includes(current)) {
        setFocusedElement(focusables.find(el=>el.dataset.defaultFocus==='true') || focusables[0]);
        return;
      }
      const c = current.getBoundingClientRect(), cx = c.left + c.width / 2, cy = c.top + c.height / 2;
      let best = null, bestScore = Infinity;
      for (const candidate of focusables) {
        if (candidate === current) continue;
        const r = candidate.getBoundingClientRect(), dx = r.left + r.width / 2 - cx, dy = r.top + r.height / 2 - cy;
        const primary = direction === 'ArrowRight' ? dx : direction === 'ArrowLeft' ? -dx : direction === 'ArrowDown' ? dy : -dy;
        if (primary <= 8) continue;
        const secondary = (direction === 'ArrowLeft' || direction === 'ArrowRight') ? Math.abs(dy) : Math.abs(dx);
        const score = primary + secondary * 2.0 + (secondary > primary * 1.8 ? 500 : 0);
        if (score < bestScore) { bestScore = score; best = candidate; }
      }
      if (best) setFocusedElement(best);
      else {
        const activeScroll = current.closest('.overflow-y-auto, .overflow-auto');
        if (activeScroll && (direction === 'ArrowDown' || direction === 'ArrowUp')) activeScroll.scrollBy({ top: direction === 'ArrowDown' ? 180 : -180, behavior: 'smooth' });
      }
    }

    function handleTvBack() {
      if(notificationsOpen()){closeNotifications();return;}
      if (!document.getElementById('video-player-overlay').classList.contains('hidden')) { if(!document.getElementById('player-options').hidden){togglePlayerOptions(false);return;}closePlayer(); return; }
      if (!document.getElementById('web-portal-modal').classList.contains('hidden')) { closeWebPortalDrawer(); return; }
      if (selectedVodItem) { closeVodDetails(catalogType); return; }
      if (currentScreen === 'add-playlist') { navigateTo('lists'); return; }
      if (currentScreen === 'lists' || currentScreen === 'settings') { navigateTo('home'); return; }
      if (currentScreen === 'catalog') { navigateTo('home'); return; }
      if (currentScreen !== 'home') navigateTo('home');
    }

    let remoteDigits='',remoteDigitTimer;
    function remoteChannelStep(delta){const overlay=document.getElementById('video-player-overlay');if(!overlay.classList.contains('hidden')){if(fullPlaylistQueue[fullPlaylistIndex]?.type==='canais')playAdjacentChannel(delta);return;}if(currentScreen!=='catalog'||catalogType!=='canais')return;const q=window._liveQueue||[];if(!q.length)return;const i=q.findIndex(c=>c.id===activeLiveChannelId);activeLiveChannelId=q[(Math.max(0,i)+delta+q.length)%q.length].id;renderLiveTvEpgScreen(document.getElementById('app-main'));}
    function remoteNumber(digit){remoteDigits=(remoteDigits+digit).slice(-6);clearTimeout(remoteDigitTimer);showToast('Canal '+remoteDigits,'info');remoteDigitTimer=setTimeout(()=>{const n=Number(remoteDigits);remoteDigits='';const overlay=document.getElementById('video-player-overlay');const full=!overlay.classList.contains('hidden');if(full&&fullPlaylistQueue[fullPlaylistIndex]?.type!=='canais')return;if(!full&&(currentScreen!=='catalog'||catalogType!=='canais'))return;const q=full?fullPlaylistQueue:window._liveQueue||[];const i=q.findIndex(c=>Number(c.number)===n);if(i<0){showToast('Canal não encontrado nesta categoria','info');return;}if(full){fullPlaylistIndex=i;loadFullscreenIndex(i);}else{activeLiveChannelId=q[i].id;renderLiveTvEpgScreen(document.getElementById('app-main'));}},900);}
    try{const tv=window.tizen?.tvinputdevice;if(tv)for(const name of ['ChannelUp','ChannelDown','MediaPlayPause','MediaPlay','MediaPause','MediaFastForward','MediaRewind','MediaTrackNext','MediaTrackPrevious','0','1','2','3','4','5','6','7','8','9']){try{tv.registerKey(name);}catch(_){}}}catch(_){}
    document.addEventListener('keydown', (e) => {
      const key = ({37:'ArrowLeft',38:'ArrowUp',39:'ArrowRight',40:'ArrowDown',13:'Enter',427:'ChannelUp',428:'ChannelDown',415:'MediaPlay',19:'MediaPause',417:'MediaFastForward',412:'MediaRewind',10252:'MediaPlayPause'})[e.keyCode]||e.key;
      if(notificationsOpen()){
        if(key==='Tab'){e.preventDefault();const nodes=getVisibleFocusables();const index=nodes.indexOf(document.activeElement);if(nodes.length)setFocusedElement(nodes[(index+(e.shiftKey?-1:1)+nodes.length)%nodes.length]);return;}
        if(['Escape','Backspace','BrowserBack','GoBack','XF86Back'].includes(key)||[8,10009,461,166].includes(e.keyCode)){e.preventDefault();e.stopPropagation();closeNotifications();return;}
        if(['ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(key)){e.preventDefault();e.stopPropagation();moveSpatialFocus(key);return;}
        if(['Enter','Select',' '].includes(key)){e.preventDefault();e.stopPropagation();const nodes=getVisibleFocusables();const target=nodes.includes(document.activeElement)?document.activeElement:nodes[0];if(target&&!e.repeat)target.click();return;}
        return;
      }
      const active = document.activeElement;
      const isTyping = active && (['INPUT', 'TEXTAREA'].includes(active.tagName) || active.isContentEditable);
      const arrows = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'];
      const full=!document.getElementById('video-player-overlay').classList.contains('hidden');
      const modal=!document.getElementById('web-portal-modal').classList.contains('hidden');
      const live=full?fullPlaylistQueue[fullPlaylistIndex]?.type==='canais':currentScreen==='catalog'&&catalogType==='canais';
      if(full&&isVodPlayer()&&document.getElementById('player-options').hidden){
        if(['MediaPlayPause','MediaPlay','MediaPause','MediaFastForward','MediaRewind'].includes(key)){
          e.preventDefault();showVodControls(false);
          if(key==='MediaFastForward'||key==='MediaRewind')seekVodBy(key==='MediaFastForward'?10:-10);
          else if(!e.repeat&&(key==='MediaPlayPause'||(key==='MediaPlay'&&fullVideo().paused)||(key==='MediaPause'&&!fullVideo().paused)))toggleVodPlayback();
          return;
        }
        if(fullscreenOverlay.getAttribute('data-vod-chrome')==='hidden'&&(arrows.includes(key)||['Enter','Select',' ','Tab'].includes(key))){e.preventDefault();showVodControls(true);return;}
        if(active?.id==='vod-seek'&&['ArrowLeft','ArrowRight'].includes(key)){e.preventDefault();seekVodBy(key==='ArrowLeft'?-10:10);return;}
        if(key==='Tab'){e.preventDefault();const nodes=getVisibleFocusables(),i=nodes.indexOf(active);if(nodes.length)setFocusedElement(nodes[(i+(e.shiftKey?-1:1)+nodes.length)%nodes.length]);return;}
        if(arrows.includes(key)||['Enter','Select',' '].includes(key))showVodControls(false);
      }
      if(!full&&!modal&&selectedVodItem&&key==='Tab'){e.preventDefault();const nodes=getVisibleFocusables(),i=nodes.indexOf(active);if(nodes.length)setFocusedElement(nodes[(i<0?(e.shiftKey?nodes.length-1:0):i+(e.shiftKey?-1:1)+nodes.length)%nodes.length]);return;}
      if(full&&!document.getElementById('player-options').hidden){if(arrows.includes(key)){e.preventDefault();e.stopPropagation();moveSpatialFocus(key);return;}if(['Enter','Select',' '].includes(key)){e.preventDefault();const opts=getVisibleFocusables();const el=opts.includes(active)?active:opts[0];if(el&&!e.repeat)el.click();return;}if(['Escape','Backspace','BrowserBack','GoBack','XF86Back'].includes(key)||[8,10009,461,166].includes(e.keyCode)){e.preventDefault();togglePlayerOptions(false);return;}if(key==='Tab'){e.preventDefault();const opts=getVisibleFocusables();if(opts.length)setFocusedElement(opts[(opts.indexOf(active)+(e.shiftKey?-1:1)+opts.length)%opts.length]);}return;}
      if(!isTyping&&!modal&&live){if(['ChannelUp','ChannelDown','PageUp','PageDown'].includes(key)||(full&&['ArrowUp','ArrowDown'].includes(key))){e.preventDefault();if(!e.repeat)remoteChannelStep(['ChannelUp','PageUp','ArrowUp'].includes(key)?1:-1);return;}const digit=/^[0-9]$/.test(key)?key:e.keyCode>=48&&e.keyCode<=57?String(e.keyCode-48):null;if(digit!==null){e.preventDefault();if(!e.repeat)remoteNumber(digit);return;}}
      if (arrows.includes(key)) {
        if (isTyping && (key === 'ArrowLeft' || key === 'ArrowRight')) return;
        e.preventDefault(); e.stopPropagation(); moveSpatialFocus(key); return;
      }
      if (key === 'Enter' || key === 'Select' || key === ' ') {
        if (isTyping && key === 'Enter' && active.tagName !== 'BUTTON') return;
        const options=getVisibleFocusables();const focused=(options.includes(active)?active:null)||options.find(el=>el.classList.contains('is-focused'))||options[0];
        if(!full&&!modal&&live&&!isTyping&&focused?.dataset?.liveChannelIndex!==undefined){e.preventDefault();e.stopImmediatePropagation();if(!e.repeat)activateLiveChannelFullscreen(Number(focused.dataset.liveChannelIndex));return;}
        if (focused && !isTyping) { e.preventDefault(); if(!e.repeat)focused.click(); }
        return;
      }
      if (['Escape', 'Backspace', 'BrowserBack', 'GoBack', 'XF86Back'].includes(key) || [ 8, 10009, 461, 166].includes(e.keyCode)) {
        if (isTyping && key === 'Backspace') return;
        e.preventDefault(); handleTvBack(); return;
      }
      if (key === 'MediaPlayPause') { const v = document.getElementById('tv-video-element'); if (v) { e.preventDefault(); v.paused ? v.play().catch(()=>{}) : v.pause(); } }
      if (key === 'MediaTrackNext' && !modal) { e.preventDefault(); if(full)playAdjacentChannel(1);else remoteChannelStep(1); }
      if (key === 'MediaTrackPrevious' && !modal) { e.preventDefault(); if(full)playAdjacentChannel(-1);else remoteChannelStep(-1); }
    }, true);

    document.addEventListener('mouseover', (e) => {
      const el = e.target.closest('.tv-focusable');
      if (el&&(!notificationsOpen()||el.closest('#notification-drawer'))) setFocusedElement(el);
    });

    // Atualiza relógio do EPG a cada 15 segundos
    setInterval(() => {
      const clockEl = document.getElementById('epg-digital-clock');
      if (clockEl) {
        clockEl.textContent = epgClock(Date.now(),(getActivePlaylist()?.items?.find(i=>i.id===activeLiveChannelId)?.epg||[])[0]?.offset);
      }
    }, 15000);


    // Calendário e placares de futebol: feed público ESPN, sem chave de API.
    const SPORTS_LEAGUES = [
      { id: 'bra.1', name: 'Brasileirão' },
      { id: 'bra.copa_do_brasil', name: 'Copa do Brasil' },
      { id: 'conmebol.libertadores', name: 'Libertadores' },
      { id: 'uefa.champions', name: 'Champions League' },
      { id: 'eng.1', name: 'Premier League' },
      { id: 'esp.1', name: 'La Liga' },
      {id:'bra.2',name:'Brasileirão Série B'}, {id:'conmebol.sudamericana',name:'Sul-Americana'}, {id:'uefa.europa',name:'Europa League'}, {id:'ita.1',name:'Serie A'}, {id:'ger.1',name:'Bundesliga'}, {id:'fra.1',name:'Ligue 1'}, {id:'por.1',name:'Liga Portugal'}, {id:'fifa.world',name:'Copa do Mundo'}
    ];
    let sportsTickerBusy = false;
    let sportsLastMatches = (()=>{try{const v=JSON.parse(localStorage.getItem('galax_sports_cache')||'null');return v&&Date.now()-v.at<21600000&&Array.isArray(v.matches)?v.matches:[];}catch(_){return [];}})();
    let sportsTickerTimer = null;
    function sportsDateKey(date) {
      return date.getFullYear() + String(date.getMonth()+1).padStart(2,'0') + String(date.getDate()).padStart(2,'0');
    }
    function safeArtwork(value){try{const u=new URL(String(value));if(!['http:','https:'].includes(u.protocol)||u.username||u.password)return '';return sportsEscape(u.href);}catch(_){return '';}}
    function sportsEscape(value) {
      return String(value ?? '').replace(/[&<>"]/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[ch]));
    }
    function sportsMatchTime(event) {
      const status = event?.status?.type;
      if (status?.state === 'in') return status.shortDetail || 'AO VIVO';
      if (status?.completed) return status?.shortDetail || 'Encerrado';
      const date = new Date(event.date);
      return Number.isNaN(date.getTime()) ? 'Horário a confirmar' : date.toLocaleString(currentLocale(),{timeZone:'America/Sao_Paulo',day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'});
    }
    function homeArtworkUrl(value){
      try{const u=new URL(String(value||''));if(!['https:','http:'].includes(u.protocol)||u.username||u.password||/(^|\.)(placehold\.co|placeholder\.com|via\.placeholder\.com|dummyimage\.com)$/i.test(u.hostname))return '';return u.href;}catch(_){return '';}
    }
    function homeArtworkItems(items,type){
      const visible=items.filter(i=>i.type===type&&isVisibleCategory(i)),ordered=type==='canais'?visible:recentCatalogItems(visible);
      const seen=new Set(),out=[];
      for(const item of ordered){const url=homeArtworkUrl(item.logo);if(!url||seen.has(url))continue;seen.add(url);out.push({item,url});if(out.length>=24)break;}return out;
    }
    let homeHighlightReturnFocus=null;
    function openHomeArtwork(item,type,button){
      const active=getActivePlaylist();
      if(currentScreen!=='home'||!active?.items?.includes(item)||!isVisibleCategory(item))return;
      if(type==='canais'){
        const channels=active.items.filter(i=>i.type==='canais'&&isVisibleCategory(i)),index=channels.indexOf(item);
        if(index>=0){homeHighlightReturnFocus=button;openFullscreenPlayer(channels,index);}return;
      }
      navigateTo('catalog',{catalogType:type});selectedCategory='Adicionado recentemente';selectedVodItem=item;selectedSeason=1;renderVodGridScreen(document.getElementById('app-main'),type);
      if(isSeriesCatalog(item))loadSeriesCatalog(item,type);
      requestAnimationFrame(()=>{if(currentScreen==='catalog'&&selectedVodItem===item){const dialog=document.querySelector('#app-main .fixed.inset-0.z-40');const button=dialog?.querySelector('button:not(:disabled)');if(button)setFocusedElement(button);}});
    }
    function renderHomeHighlights(){
      const mode=homeHighlightMode(),ticker=document.getElementById('sports-ticker'),toolbar=document.getElementById('highlight-toolbar'),title=document.getElementById('highlight-title'),icon=document.getElementById('highlight-icon'),list=document.getElementById('sports-match-list'),status=document.getElementById('sports-feed-status'),refresh=document.getElementById('highlight-refresh');
      if(!ticker||!toolbar||!title||!list||currentScreen!=='home')return;
      const sports=isSportsHighlight();ticker.classList.toggle('image-highlights',!sports);toolbar.hidden=!sports;list.textContent='';status.textContent='';ticker.style.display=mode==='off'?'none':'';
      if(mode==='off')return;
      if(sports){title.textContent=tr(homeHighlightChoices.find(x=>x[0]===mode)[1]);icon.textContent='⚽';refresh.textContent='↻ '+tr('Atualizar');list.setAttribute('aria-label',title.textContent);if(sportsLastMatches.length)drawSportsHighlights(sportsLastMatches);refreshSportsTicker();return;}
      const type=mode==='channels'?'canais':mode==='movies'?'filmes':'series',items=homeArtworkItems(getActivePlaylist()?.items||[],type);
      list.setAttribute('aria-label',tr(homeHighlightChoices.find(x=>x[0]===mode)[1]));
      if(!items.length){ticker.style.display='none';return;}
      for(const {item,url} of items){
        const b=document.createElement('button');b.type='button';b.className='tv-focusable home-highlight-art '+(type==='canais'?'home-highlight-channel':'home-highlight-poster');b.setAttribute('aria-label',String(item.name||tr('Canais')));
        const img=document.createElement('img');img.alt='';img.loading='lazy';img.decoding='async';img.referrerPolicy='no-referrer';
        img.onerror=()=>{if(!b.isConnected)return;const focused=document.activeElement===b,next=b.nextElementSibling||b.previousElementSibling;b.remove();if(!list.children.length)ticker.style.display='none';if(focused)setFocusedElement(next||document.querySelector('#app-main [data-default-focus="true"]'));};
        b.onclick=()=>openHomeArtwork(item,type,b);b.appendChild(img);list.appendChild(b);img.src=url;
      }
    }
    function refreshHomeHighlights(){if(isSportsHighlight())refreshSportsTicker(true);else renderHomeHighlights();}
    function drawSportsHighlights(matches){
      if(currentScreen!=='home'||!isSportsHighlight())return;
      const list=document.getElementById('sports-match-list'),label=document.getElementById('sports-feed-status');if(!list||!label)return;
      const now=Date.now(),central=homeHighlightMode()==='football';
      const sorted=matches.filter(({event})=>central||event.status?.type?.state==='pre'&&new Date(event.date).getTime()>=now-60000).slice().sort((a,b)=>central?Number(b.event.status?.type?.state==='in')-Number(a.event.status?.type?.state==='in')||new Date(a.event.date)-new Date(b.event.date):new Date(a.event.date)-new Date(b.event.date)).slice(0,30);
      list.innerHTML=sorted.length?sorted.map(({event,league})=>{const comp=event.competitions?.[0]||{},teams=comp.competitors||[],home=teams.find(t=>t.homeAway==='home')||teams[0]||{},away=teams.find(t=>t.homeAway==='away')||teams[1]||{},live=event.status?.type?.state==='in',completed=event.status?.type?.completed;return '<article class="sports-match '+(live?'sports-match-live':'')+'"><div class="flex items-center justify-between gap-2 mb-1"><span class="text-[9px] font-extrabold text-purple-200 truncate">'+sportsEscape(league)+'</span><span class="text-[9px] font-black">'+sportsEscape(live?'● AO VIVO':completed?'ENCERRADO':'PRÓXIMO')+'</span></div><div class="flex items-center gap-2 text-xs font-bold"><span class="truncate flex-1">'+sportsEscape(home.team?.shortDisplayName||home.team?.displayName||'A definir')+'</span><span>'+sportsEscape(live||completed?(home.score??'—')+' × '+(away.score??'—'):'×')+'</span><span class="truncate flex-1 text-right">'+sportsEscape(away.team?.shortDisplayName||away.team?.displayName||'A definir')+'</span></div><div class="text-[10px] text-white/75 mt-1">'+sportsEscape(sportsMatchTime(event))+'</div></article>';}).join(''):'<div class="sports-match text-xs">'+(central?'Nenhuma partida disponível.':'Nenhum próximo jogo encontrado.')+'</div>';
      label.textContent=sorted.length+' partidas';
    }
    async function refreshSportsTicker(manual = false) {
      const list = document.getElementById('sports-match-list');
      const label = document.getElementById('sports-feed-status');
      if (!list || sportsTickerBusy || currentScreen!=='home'||!isSportsHighlight()) return;
      sportsTickerBusy = true;
      if (manual) label.textContent = 'Atualizando…';
      try {
        const start = new Date();
        const end = new Date(start); end.setDate(end.getDate()+6);
        const dates = sportsDateKey(start)+'-'+sportsDateKey(end);
        const results = await Promise.allSettled(SPORTS_LEAGUES.map(async league => {
          const url = 'https://site.api.espn.com/apis/site/v2/sports/soccer/'+encodeURIComponent(league.id)+'/scoreboard?dates='+dates+'&limit=100';
          let response; try { response=await fetch('https://galaxstream-xc-proxy.onrender.com/sports?league='+encodeURIComponent(league.id)+'&dates='+dates,{cache:'no-store'}); if(!response.ok)throw Error('relay'); } catch (_) { response=await fetch(url,{cache:'no-store'}); }
          if (!response.ok) throw new Error('HTTP '+response.status);
          const data = await response.json();
          if(!Array.isArray(data.events))throw Error('Resposta esportiva inválida');
          return data.events.map(event => ({event,league:league.name}));
        }));
        const failures=results.filter(r=>r.status==='rejected').length;
        if(failures===results.length)throw Error('Calendário indisponível');
        const matches = results.flatMap(result => result.status === 'fulfilled' ? result.value : []);
        const unique = new Map();
        matches.forEach(item => unique.set(item.event.id,item));
        let sorted=[...unique.values()].sort((a,b)=>new Date(a.event.date)-new Date(b.event.date));
        if(failures&&!sorted.length&&sportsLastMatches.length)sorted=sportsLastMatches;
        if(!failures||sorted.length){sportsLastMatches=sorted;try{localStorage.setItem('galax_sports_cache',JSON.stringify({at:Date.now(),matches:sorted.slice(0,500)}));}catch(_){}}
        if(currentScreen==='home'&&isSportsHighlight()){drawSportsHighlights(sorted);if(failures)label.textContent+=' • consulta parcial';}
      } catch(error){
        if(currentScreen==='home'&&isSportsHighlight()){if(sportsLastMatches.length)drawSportsHighlights(sportsLastMatches);label.textContent='Não foi possível atualizar agora';if(!sportsLastMatches.length)list.textContent='Falha ao consultar os jogos.';}
      } finally {
        sportsTickerBusy = false;
      }
    }

    // Public announcements, no account credentials and no browser push permission.
    const notificationFallback=[
      {id:'lumia-20261213-settings',date:'2026-12-13',title:'Novos ajustes do LumiaPlay',body:'Personalize os destaques da página inicial e o formato de fluxo em Ajustes.',action:'highlights'},
      {id:'lumia-20261213-brand',date:'2026-12-13',title:'Bem-vindo ao LumiaPlay',body:'Nova identidade visual. Suas listas e a identificação do dispositivo foram preservadas.'}
    ];
    let notifications=notificationFallback.slice(),notificationBusy=false,notificationOffline=false,notificationReturnFocus=null;
    let notificationReads=(()=>{try{const v=JSON.parse(localStorage.getItem('lumia_notification_reads')||'[]');return new Set(Array.isArray(v)?v.filter(x=>typeof x==='string').slice(-500):[]);}catch(_){return new Set();}})();
    function notificationsOpen(){const el=document.getElementById('lumia-notifications');return !!el&&!el.hidden;}
    function normalizeNotifications(raw){
      if(!raw||raw.version!==1||!Array.isArray(raw.notifications))throw Error('Invalid feed');
      const seen=new Set(),out=[];
      for(const n of raw.notifications.slice(0,100)){
        if(!n||typeof n.id!=='string'||!(/^[a-zA-Z0-9_-]{1,100}$/).test(n.id)||seen.has(n.id)||typeof n.title!=='string'||!n.title.trim()||typeof n.body!=='string'||typeof n.date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(n.date)||!Number.isFinite(Date.parse(n.date+'T12:00:00Z')))continue;
        seen.add(n.id);out.push({id:n.id,date:n.date,title:n.title.slice(0,160),body:n.body.slice(0,2000),action:n.action==='highlights'?'highlights':null});
      }
      return out.sort((a,b)=>b.date.localeCompare(a.date));
    }
    function saveNotificationReads(){try{localStorage.setItem('lumia_notification_reads',JSON.stringify([...notificationReads].slice(-500)));}catch(_){}}
    function notificationUnread(){return notifications.filter(n=>!notificationReads.has(n.id)).length;}
    function updateNotificationBadge(){const badge=document.getElementById('notification-count'),bell=document.getElementById('btn-header-notifications');if(!badge||!bell)return;const n=notificationUnread();badge.hidden=!n;badge.textContent=n>99?'99+':String(n);bell.setAttribute('aria-label','Notificações'+(n?' ('+n+' não lidas)':''));}
    function paintNotifications(){
      updateNotificationBadge();const list=document.getElementById('notification-list');if(!list||!notificationsOpen())return;
      const focused=document.activeElement?.id,scroll=list.scrollTop;list.textContent='';
      document.getElementById('notification-summary').textContent=notificationUnread()+' não lidas';
      document.getElementById('notification-status').textContent=notificationOffline?'Sem atualização do servidor. Exibindo avisos disponíveis.':'';
      if(!notifications.length){const empty=document.createElement('p');empty.textContent='Nenhuma notificação.';list.appendChild(empty);}
      for(const n of notifications){
        const b=document.createElement('button');b.type='button';b.id='notification-item-'+n.id;b.className='tv-focusable notification-card';b.dataset.unread=String(!notificationReads.has(n.id));
        const top=document.createElement('div');top.className='notification-card-top';
        const state=document.createElement('span');state.textContent=notificationReads.has(n.id)?'Lida':'● Nova';const date=document.createElement('time');date.dateTime=n.date;date.textContent=new Date(n.date+'T12:00:00Z').toLocaleDateString(currentLocale(),{timeZone:'UTC'});top.append(state,date);
        const title=document.createElement('h3');title.textContent=n.title;const body=document.createElement('p');body.textContent=n.body;b.append(top,title,body);
        if(n.action){const action=document.createElement('span');action.className='notification-link';action.textContent='Abrir ajustes →';b.appendChild(action);}
        b.onclick=()=>{notificationReads.add(n.id);saveNotificationReads();if(n.action==='highlights'){closeNotifications(false);settingsSection=10;navigateTo('settings');selectSettingsSection(10);}else paintNotifications();};
        list.appendChild(b);
      }
      list.scrollTop=scroll;const target=focused&&document.getElementById(focused);if(target&&target.closest('#notification-drawer'))setFocusedElement(target);
    }
    function markAllNotificationsRead(){for(const n of notifications)notificationReads.add(n.id);saveNotificationReads();paintNotifications();}
    function openNotifications(){
      if(notificationsOpen()||!document.getElementById('video-player-overlay').classList.contains('hidden')||!document.getElementById('web-portal-modal').classList.contains('hidden'))return;
      notificationReturnFocus=document.activeElement;document.getElementById('lumia-notifications').hidden=false;document.getElementById('btn-header-notifications').setAttribute('aria-expanded','true');
      for(const id of ['app-header','app-main','sports-ticker']){const el=document.getElementById(id);if(el)el.setAttribute('inert','');}
      paintNotifications();setFocusedElement(document.querySelector('#notification-list .notification-card')||document.getElementById('notification-close'));refreshNotifications();
    }
    function closeNotifications(restore=true){
      const el=document.getElementById('lumia-notifications');if(!el||el.hidden)return;el.hidden=true;document.getElementById('btn-header-notifications').setAttribute('aria-expanded','false');
      for(const id of ['app-header','app-main','sports-ticker'])document.getElementById(id)?.removeAttribute('inert');
      if(restore)setFocusedElement(notificationReturnFocus?.isConnected?notificationReturnFocus:document.getElementById('btn-header-notifications'));notificationReturnFocus=null;
    }
    async function refreshNotifications(){
      if(notificationBusy||document.visibilityState==='hidden')return;notificationBusy=true;
      const ac=new AbortController(),timer=setTimeout(()=>ac.abort(),8000);
      try{const res=await fetch('./notifications.json',{cache:'no-store',signal:ac.signal});if(!res.ok)throw Error('Unavailable');const data=await res.json();notifications=normalizeNotifications(data);notificationOffline=false;}
      catch(_){notificationOffline=true;}finally{clearTimeout(timer);notificationBusy=false;paintNotifications();}
    }
    window.addEventListener('DOMContentLoaded', async () => {
      await restoreImportedLists();
      const footer=document.getElementById('app-footer');if(typeof ResizeObserver==='function'&&footer){const observer=new ResizeObserver(updateDeviceFooterHeight);observer.observe(footer);}window.addEventListener('resize',updateDeviceFooterHeight);
      applyTvPrefs();
      refreshDeviceFooter();
      navigateTo('home');
      window.finishLumiaSplash();
      updateNotificationBadge();refreshNotifications();setInterval(refreshNotifications,300000);
      // Register the displayed 10-character portal identifier using the existing private device credential.
      if(appState.macAddress&&appState.deviceKey){
        const registration=new AbortController(),registerTimeout=setTimeout(()=>registration.abort(),10000);
        fetch('https://becjnlcjrodcznucnaeg.supabase.co/functions/v1/galaxstream-api/portal/register',{method:'POST',headers:{'Content-Type':'application/json','apikey':'sb_publishable_xKGmWjayJ1aYXhb1YK15Gw_vOJCnCpN'},body:JSON.stringify({mac_address:appState.macAddress,device_key:appState.deviceKey}),signal:registration.signal}).then(r=>{if(!r.ok)console.warn('Portal manual indisponível');}).catch(()=>{}).finally(()=>{clearTimeout(registerTimeout);syncActivePlaylist(true);});
      }
      setInterval(pollCloudRevision,20000);
      refreshSportsTicker();
      if (sportsTickerTimer) clearInterval(sportsTickerTimer);
      sportsTickerTimer = setInterval(() => refreshSportsTicker(), 5 * 60 * 1000);
    });
  