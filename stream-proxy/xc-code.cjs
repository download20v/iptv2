// Homologação V42 — reutiliza a política sincronizada com o ADM LumiaPlay.
// Credenciais do fornecedor nunca são enviadas para a resolução do código.
// Sem fallback para endereço escolhido pelo navegador.
const RESOLVER='https://lumiaplay-integracao-teste.doublelynx16.chatgpt.site/management/xc-resolve';
class XcCodeError extends Error{constructor(status,message){super(message);this.status=status;}}
async function resolveXcCode(input,fetcher=globalThis.fetch){
 if(!input||typeof input!=='object'||typeof input.code!=='string'||!/^\d{6}$/.test(input.code)||Object.hasOwn(input,'server'))throw new XcCodeError(400,'Informe o código de acesso de 6 dígitos.');
 let response;
 try{response=await fetcher(RESOLVER,{method:'POST',headers:{'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify({code:input.code}),redirect:'error',cache:'no-store',signal:AbortSignal.timeout(8000)});}
 catch{throw new XcCodeError(503,'Não foi possível consultar o ADM. Tente novamente.');}
 if(!response.ok){const status=response.status;if(status===400||status===403)throw new XcCodeError(status,'Código de acesso inválido ou servidor não autorizado.');if(status===429)throw new XcCodeError(429,'Muitas tentativas. Aguarde 10 minutos e tente novamente.');throw new XcCodeError(503,'Não foi possível consultar o ADM. Tente novamente.');}
 try{
  const raw=await response.text();if(raw.length>4096)throw Error('tamanho');
  const data=JSON.parse(raw);if(data.ok!==true||typeof data.server!=='string'||data.server.length>500)throw Error('resposta');
  const u=new URL(data.server);
  if(!['http:','https:'].includes(u.protocol)||u.username||u.password||u.search||u.hash||!u.hostname.includes('.')||/^(?:\d+\.){3}\d+$/.test(u.hostname)||u.hostname.includes(':')||u.hostname.endsWith('.')||/\.(?:local|localhost|internal|lan)$/.test(u.hostname))throw Error('endereco');
  return u.origin+u.pathname.replace(/\/+$/,'');
 }catch{throw new XcCodeError(503,'O ADM retornou uma configuração de servidor inválida.');}
}
module.exports={resolveXcCode,XcCodeError,RESOLVER};
