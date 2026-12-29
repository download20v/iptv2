'use strict';
const crypto=require('crypto'),fs=require('fs'),path=require('path');
function createPairing({origin,secret,authorize,read,json,qr,now=Date.now}){
 const devices=new Map(),tokens=new Map(),MAX=100,TTL=15*60*1000,RESULT=30*60*1000;
 const digest=x=>crypto.createHmac('sha256',secret).update(x).digest('hex');
 const random=()=>crypto.randomBytes(24).toString('hex');
 const portal=fs.readFileSync(path.join(__dirname,'portal.html'),'utf8');
 let attempts=0,windowStart=now();
 const fail=(res,status,message)=>json(res,status,{success:false,message});
 function prune(){for(const [id,d] of devices)if(d.expires<=now()){devices.delete(id);tokens.delete(d.token);}}
 function identify(b){const mac=String(b.mac_address||'').trim().toUpperCase(),key=String(b.device_key||'').trim().toLowerCase();if(!/^([0-9A-F]{2}:){5}[0-9A-F]{2}$/.test(mac)||! /^[a-f0-9]{32,128}$/.test(key))return null;return {id:digest(mac+':'+key),mac,short:digest(mac+':'+key.slice(-10))};}
 function publicToken(b){const t=String(b.token||'');return /^[a-f0-9]{48}$/.test(t)?tokens.get(t):null;}
 function budget(){if(now()-windowStart>=60000){attempts=0;windowStart=now();}return ++attempts<=60;}
 function url(v){const u=new URL(String(v||''));if(!['http:','https:'].includes(u.protocol)||u.username||u.password||u.hash||u.href.length>4096)throw Error('URL inválida');return u.href;}
 async function route(req,res,p){
  if(!p.startsWith('/homologacao/pairing/')&&p!=='/homologacao/portal'&&p!=='/homologacao/portal/')return false;
  if(p==='/homologacao/portal'||p==='/homologacao/portal/'){
   if(req.method!=='GET'){fail(res,405,'Método inválido');return true;}
   res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','Referrer-Policy':'no-referrer','X-Frame-Options':'DENY','Content-Security-Policy':"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; form-action 'none'; frame-ancestors 'none'; base-uri 'none'"});res.end(portal);return true;
  }
  if(req.method!=='POST'){fail(res,405,'Método inválido');return true;}
  if(req.headers.origin!==origin){fail(res,403,'Origem inválida');return true;}
  const action=p.slice('/homologacao/pairing/'.length);
  const privateAction=['create','poll','ack'].includes(action);
  if(privateAction&&!authorize(req)){fail(res,401,'Abra o link privado de homologação.');return true;}
  if(!privateAction&& !budget()){fail(res,429,'Aguarde um minuto antes de tentar novamente.');return true;}
  prune();
  try{
   const b=JSON.parse(await read(req,8192));
   if(!b||typeof b!=='object'||Array.isArray(b)){fail(res,400,'Dados inválidos');return true;}
   const device=privateAction?identify(b):null;
   if(privateAction&&!device){fail(res,400,'Identificação inválida');return true;}
   if(action==='create'){
    let d=devices.get(device.id);
    if(!d||d.state==='done'||d.state==='error'){
     if(!d&&devices.size>=MAX){fail(res,503,'Pareamentos temporariamente ocupados');return true;}
     if(d)tokens.delete(d.token);
     d={...device,token:random(),expires:now()+TTL,state:'ready'};devices.set(d.id,d);tokens.set(d.token,d);
    }
    const pairing_url=origin+'/homologacao/portal#p='+d.token;
    const qr_image=await qr(pairing_url);
    json(res,200,{success:true,pairing_url,qr_image,expires_at:d.expires});return true;
   }
   if(action==='poll'){
    const d=devices.get(device.id);
    json(res,200,{success:true,request:d?.state==='pending'?d.request:null});return true;
   }
   if(action==='ack'){
    const d=devices.get(device.id);
    if(!d||d.state!=='pending'||d.request.id!==b.id){fail(res,409,'Solicitação não localizada');return true;}
    d.state=b.ok===true?'done':'error';d.count=b.ok===true?Math.max(0,Math.min(100000,Number(b.count)||0)):0;d.request=null;d.expires=now()+RESULT;
    json(res,200,{success:true});return true;
   }
   if(action==='manual'){
    const mac=String(b.mac_address||'').trim().toUpperCase(),key=String(b.key||'').trim().toLowerCase();
    const d=/^[a-f0-9]{10}$/.test(key)?[...devices.values()].find(v=>v.short===digest(mac+':'+key)&&v.state==='ready'):null;
    if(!d){fail(res,404,'Identificação não encontrada. Abra a tela Adicionar lista na TV e tente novamente.');return true;}
    json(res,200,{success:true,token:d.token,mac_address:d.mac});return true;
   }
   const d=publicToken(b);
   if(!d){fail(res,410,'Código expirado. Gere outro QR na TV.');return true;}
   if(action==='status'){json(res,200,{success:true,state:d.state,count:d.count||0,mac_address:d.mac});return true;}
   if(action==='submit'){
    if(d.state!=='ready'){fail(res,409,'Este código já foi utilizado. Gere outro QR na TV.');return true;}
    const name=String(b.name||'').trim().slice(0,100),type=b.type==='xc'?'xc':'m3u';
    if(!name){fail(res,400,'Informe o nome da lista');return true;}
    let source;
    if(type==='xc'){const server=url(b.server),user=String(b.user||'').trim(),pass=String(b.pass||'');if(!user||!pass||user.length>256||pass.length>256)throw Error('Informe usuário e senha');source={server,user,pass};}
    else source=url(b.url);
    d.request={id:random(),name,type,source};d.state='pending';d.expires=now()+TTL;
    json(res,202,{success:true,state:'pending'});return true;
   }
   fail(res,404,'Rota indisponível');return true;
  }catch(e){if(!res.destroyed)fail(res,400,['URL inválida','Informe usuário e senha'].includes(e.message)?e.message:'Não foi possível processar a solicitação.');return true;}
 }
 return route;
}
module.exports={createPairing};
