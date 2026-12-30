'use strict';
const fs=require('node:fs'),path=require('node:path'),esbuild=require('esbuild');
const original=path.join(__dirname,'../index.html'),output=path.join(__dirname,'../index.compat.html');
let count=0;
const html=fs.readFileSync(original,'utf8').replace(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi,(all,attrs,source)=>{
 if(/\bsrc\s*=/i.test(attrs)||!source.trim()||/type\s*=\s*["'](?:application\/json|importmap)/i.test(attrs))return all;
 const code=esbuild.transformSync(source,{loader:'js',target:'es2017',legalComments:'none'}).code.replace(/<\/script/gi,'<\\/script');count++;
 return '<script'+attrs+'>\n'+code+'\n</script>';
});
if(count<3)throw Error('Scripts do aplicativo não encontrados');
fs.writeFileSync(output,html);console.log('Compatibilidade ES2017: '+count+' scripts processados');

const managed=path.join(__dirname,'managed/client.js');if(fs.existsSync(managed))fs.writeFileSync(path.join(__dirname,'managed/client.compat.js'),esbuild.transformSync(fs.readFileSync(managed,'utf8'),{loader:'js',target:'es2017',legalComments:'none'}).code);
