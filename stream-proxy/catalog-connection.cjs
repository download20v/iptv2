// Retry only a transient transport failure before receiving the HTTP response.
// No retry for explicit HTTP refusals; no protocol/host/credentials changes.
const {setTimeout:pause}=require('node:timers/promises');
const TRANSIENT=new Set(['ETIMEDOUT','ECONNRESET','EAI_AGAIN']);
function catalogTransportFailure(error){
 return error?.message==='Timeout'||TRANSIENT.has(error?.code||error?.cause?.code);
}
async function connectM3uCatalog(request,signal,options={}){
 const delay=options.delay??pause,timeoutMs=options.timeoutMs??35000;
 for(let attempt=0;attempt<2;attempt++){
  signal?.throwIfAborted();
  try{return await request(timeoutMs);}
  catch(error){
   if(signal?.aborted||!catalogTransportFailure(error))throw error;
   if(attempt===1){
    if(error?.message!=='Timeout'&&(error?.code||error?.cause?.code)!=='ETIMEDOUT')throw error;
    const e=new Error('Tempo de resposta do fornecedor excedido');e.code='CATALOG_TIMEOUT';throw e;
   }
   await delay(750,undefined,{signal});
  }
 }
}
module.exports={connectM3uCatalog,catalogTransportFailure};
