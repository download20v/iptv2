'use strict';
const {spawnSync}=require('node:child_process'),fs=require('node:fs'),path=require('node:path');
const vendorSpecs={
 '/vendor/hls-1.7.4.js':{pkg:'hls.js',files:['dist/hls.min.js','dist/hls.js']},
 '/vendor/mpegts-1.8.0.js':{pkg:'mpegts.js',files:['dist/mpegts.min.js','dist/mpegts.js'],bundled:'vendor/mpegts-1.8.0/mpegts.js'},
 '/vendor/dash-4.7.4.js':{pkg:'dashjs',files:['dist/dash.all.min.js','dist/dash.all.js']}
};
function resolveVendor(spec,base){
 const candidates=[...(spec.bundled?[path.join(base,spec.bundled)]:[]),...spec.files.map(f=>path.join(base,'node_modules',spec.pkg,f))];
 for(const f of spec.files)try{candidates.push(require.resolve(spec.pkg+'/'+f,{paths:[base]}));}catch(_){}
 // Some releases ship only the non-minified browser bundle.
 try{const pkg=require.resolve(spec.pkg+'/package.json',{paths:[base]});for(const f of spec.files)candidates.push(path.join(path.dirname(pkg),f));}catch(_){}
 return candidates.find(f=>{try{return fs.statSync(f).isFile()&&fs.statSync(f).size>0;}catch(_){return false;}})||null;
}
function vendorMap(base){
 const m=new Map(Object.entries(vendorSpecs).map(([route,spec])=>[route,resolveVendor(spec,base)]));
 m.set('/vendor/mpegts-1.7.3.js',m.get('/vendor/mpegts-1.8.0.js')); // legacy frontend alias
 return m;
}
function findFFmpeg(candidates,runner=spawnSync){
 for(const file of [...new Set(candidates.filter(Boolean))])try{
  const r=runner(file,['-hide_banner','-encoders'],{timeout:4000,encoding:'utf8',maxBuffer:1024*1024,stdio:['ignore','pipe','pipe']});
  if(r.status===0&&/\blibx264\b/.test(r.stdout)&&/\baac\b/.test(r.stdout))return file;
 }catch(_){}
 return null;
}
function ffmpegArgs(format){
 if(!['mpegts','flv'].includes(format))throw Error('Formato de entrada não permitido');
 return ['-hide_banner','-loglevel','warning','-nostdin','-protocol_whitelist','pipe','-fflags','+genpts+discardcorrupt','-probesize','2000000','-analyzeduration','4000000','-threads','1','-f',format,'-i','pipe:0','-map','0:v:0','-map','0:a:0?','-filter_threads','1','-vf','scale=640:360:force_original_aspect_ratio=decrease:force_divisible_by=2','-c:v','libx264','-preset','ultrafast','-tune','zerolatency','-pix_fmt','yuv420p','-threads','1','-g','50','-b:v','900k','-maxrate','1200k','-bufsize','1800k','-c:a','aac','-b:a','96k','-ac','2','-avoid_negative_ts','make_zero','-f','mpegts','pipe:1'];
}
function ffmpegFailure(raw,code,signal){
 const t=String(raw||'');
 if(/unknown encoder|encoder .*not found|error selecting an encoder/i.test(t))return 'FFmpeg: codificador de saída indisponível';
 if(/unrecognized option|option .*not found|error parsing|error applying option|invalid argument.*option/i.test(t))return 'FFmpeg: configuração do conversor inválida';
 if(/matches no streams|does not contain any stream|could not find codec parameters/i.test(t))return 'FFmpeg: entrada sem faixa de vídeo reconhecível';
 if(/decoder .*not found|unknown decoder|unsupported codec/i.test(t))return 'FFmpeg: decodificador de entrada indisponível';
 if(/invalid data found|could not find sync|invalid input/i.test(t))return 'FFmpeg: dados de entrada inválidos';
 if(/error initializing output|error while opening encoder|error reinitializing filters|failed to configure output pad/i.test(t))return 'FFmpeg: falha ao configurar vídeo de saída';
 if(/permission denied|protocol .*not on whitelist/i.test(t))return 'FFmpeg: protocolo ou recurso não permitido';
 if(/end of file/i.test(t))return 'FFmpeg: fornecedor encerrou a transmissão';
 const suffix=Number.isInteger(code)?' (código '+code+')':typeof signal==='string'&&/^SIG[A-Z0-9]+$/.test(signal)?' ('+signal+')':'';
 return 'FFmpeg: conversão encerrada sem vídeo de saída'+suffix;
}
module.exports={vendorMap,resolveVendor,findFFmpeg,ffmpegArgs,ffmpegFailure};
