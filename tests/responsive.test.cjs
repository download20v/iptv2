const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
const script=fs.readFileSync(require('node:path').join(__dirname,'../assets/responsive.js'),'utf8');
for(const [w,h,layout,size] of [[320,568,'compact',''],[390,844,'compact',''],[844,390,'medium',''],[1024,600,'wide','14px'],[1280,720,'wide','16px'],[1920,1080,'wide','24px'],[2560,1440,'wide','32px'],[3840,2160,'wide','48px'],[7680,4320,'wide','96px'],[2560,720,'wide','16px']])test(`${w}x${h}`,()=>{
 const attrs={},root={clientWidth:w,style:{},getAttribute:k=>attrs[k],setAttribute:(k,v)=>attrs[k]=v};
 const document={documentElement:root,body:{style:{}},getElementById:()=>null,addEventListener:()=>{}};
 const window={innerHeight:h,addEventListener:()=>{}};
 vm.runInNewContext(script,{document,window});assert.equal(root.style.fontSize,size);assert.equal(attrs['data-layout'],layout);assert.equal(attrs['data-legacy-grid'],'true');assert.equal(document.body.style.height,h+'px');
});
