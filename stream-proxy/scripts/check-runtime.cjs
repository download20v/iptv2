'use strict';
const path=require('node:path'),M=require('../lib/media-runtime.cjs');
let bundledFFmpeg;try{bundledFFmpeg=require('ffmpeg-static');}catch(_){}
let ok=true;
for(const [route,file] of M.vendorMap(path.resolve(__dirname,'..'))){
 console.log(route+': '+(file?'OK':'MISSING'));if(!file)ok=false;
}
const ff=M.findFFmpeg([process.env.FFMPEG_PATH,bundledFFmpeg,'ffmpeg']);
console.log('FFmpeg (H264/AAC): '+(ff?'OK':'MISSING'));
if(!ff)ok=false;
process.exitCode=ok?0:1;
