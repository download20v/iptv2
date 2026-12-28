const fs=require('node:fs'),path=require('node:path'),{spawnSync}=require('node:child_process');
const root=path.join(__dirname,'..'),dir=path.join(__dirname,'media');
let ffmpeg=process.env.FFMPEG_BINARY||'ffmpeg';
if(spawnSync(ffmpeg,['-version'],{stdio:'ignore'}).status!==0)ffmpeg=require('ffmpeg-static');
if(!ffmpeg||spawnSync(ffmpeg,['-version'],{stdio:'ignore'}).status!==0)throw Error('FFmpeg unavailable');
fs.mkdirSync(dir,{recursive:true});
function run(args){
 const r=spawnSync(ffmpeg,['-hide_banner','-loglevel','error','-y',...args],{stdio:'inherit',timeout:120000});
 if(r.status!==0)throw Error('Synthetic media preparation failed');
}
run(['-f','lavfi','-i','testsrc2=size=320x180:rate=15','-t','12','-an','-c:v','libx264','-threads','1','-g','30','-sc_threshold','0','-pix_fmt','yuv420p','-movflags','+faststart',path.join(dir,'filme.mp4')]);
run(['-i',path.join(dir,'filme.mp4'),'-c','copy','-f','mpegts',path.join(dir,'canal.ts')]);
run(['-i',path.join(dir,'filme.mp4'),'-c','copy','-f','hls','-hls_time','2','-hls_list_size','0',path.join(dir,'canal.m3u8')]);
run(['-i',path.join(dir,'filme.mp4'),'-frames:v','1','-threads','1',path.join(dir,'poster.jpg')]);
const tests=spawnSync(process.execPath,['--test','--test-reporter=tap',path.join(root,'test/render-optimization.test.cjs'),path.join(root,'test/staging-integration.test.cjs'),path.join(root,'test/frontend-logic.test.cjs'),path.join(root,'test/demo-api.test.cjs'),path.join(root,'test/renewal.test.cjs')],{encoding:'utf8',env:{...process.env,FFMPEG_BINARY:ffmpeg},timeout:120000,maxBuffer:2*1024*1024});
process.stdout.write(tests.stdout||'');process.stderr.write(tests.stderr||'');
const count=k=>Number(new RegExp('^# '+k+' (\\d+)$','m').exec(tests.stdout||'')?.[1]||0);
const report={tests:count('tests'),passed:count('pass'),failed:count('fail'),skipped:count('skipped'),builtAt:new Date().toISOString()};
if(tests.status!==0||report.tests<31||report.passed!==report.tests||report.failed||report.skipped)throw Error('Incomplete staging validation');
fs.writeFileSync(path.join(dir,'report.json'),JSON.stringify(report));
console.log('LumiaPlay staging media and validated build prepared');
