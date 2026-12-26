const {test}=require('node:test'),assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs'),os=require('node:os'),crypto=require('node:crypto');
const {spawnSync}=require('node:child_process');
const M=require('../lib/media-runtime.cjs');
const dir=path.resolve(__dirname,'..');
test('official pinned MPEG-TS browser bundle exists and checksum matches manifest',()=>{
 const m=M.vendorMap(dir),file=m.get('/vendor/mpegts-1.8.0.js');
 assert.ok(file);assert.equal(m.get('/vendor/mpegts-1.7.3.js'),file);
 const hash=crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
 assert.equal(hash,fs.readFileSync(path.join(path.dirname(file),'SHA256SUMS'),'utf8').split(/\s/)[0]);
 assert.match(fs.readFileSync(file,'utf8').slice(0,350),/mpegts/);
});
test('FFmpeg capability check falls back if static build lacks H264/AAC',()=>{
 const selected=M.findFFmpeg(['static','system'],file=>({status:0,stdout:file==='system'?'V libx264\nA aac':'V not-h264'}));
 assert.equal(selected,'system');
 assert.equal(M.findFFmpeg(['bad'],()=>({status:1,stdout:''})),null);
 assert.throws(()=>M.ffmpegArgs('http'));
});
test('FFmpeg failure reports safe category, code or signal without URLs',()=>{
 assert.match(M.ffmpegFailure('unknown encoder https://example.invalid/private',1),/codificador/);
 assert.match(M.ffmpegFailure('',127),/127/);
 assert.match(M.ffmpegFailure('',null,'SIGKILL'),/SIGKILL/);
 assert.doesNotMatch(M.ffmpegFailure('https://example.invalid/password=secret',1),/secret/);
});
const ff=M.findFFmpeg(['ffmpeg']);
for(const fmt of ['mpegts','flv'])test('real FFmpeg converts synthetic '+fmt+' video/audio to H264/AAC TS',{skip:!ff?'FFmpeg system binary unavailable':false},()=>{
 const source=spawnSync(ff,['-hide_banner','-loglevel','error','-f','lavfi','-i','testsrc2=s=320x180:r=25','-f','lavfi','-i','sine=frequency=440:sample_rate=48000','-t','2','-c:v','libx264','-threads','1','-c:a','aac','-f',fmt,'pipe:1'],{maxBuffer:4*1024*1024,timeout:20000});
 assert.equal(source.status,0,source.stderr?.toString());
 const converted=spawnSync(ff,M.ffmpegArgs(fmt),{input:source.stdout,timeout:20000,maxBuffer:8*1024*1024});
 assert.equal(converted.status,0,converted.stderr?.toString());
 assert.ok(converted.stdout.length>188*3);assert.equal(converted.stdout[0],0x47);
 const probe=spawnSync('ffprobe',['-v','error','-show_entries','stream=codec_name','-of','csv=p=0','-f','mpegts','pipe:0'],{input:converted.stdout,encoding:'utf8',timeout:10000});
 assert.equal(probe.status,0,probe.stderr);assert.match(probe.stdout,/h264/);assert.match(probe.stdout,/aac/);
});
