const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
test('versão de compatibilidade ES2017 gerada com scripts válidos, sem referência à produção',()=>{
 const file=path.join(__dirname,'../index.compat.html'),html=fs.readFileSync(file,'utf8');
 let n=0;for(const m of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)){if(/\bsrc\s*=/.test(m[1])||!m[2].trim())continue;new vm.Script(m[2]);n++}
 assert(n>=4);assert(!html.includes('becjnlcjrodcznucnaeg.supabase.co'));assert(!html.includes('https://galaxstream-xc-proxy.onrender.com'));
});
