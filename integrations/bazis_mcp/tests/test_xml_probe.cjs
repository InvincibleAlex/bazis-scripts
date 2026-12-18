const fs=require('fs'),vm=require('vm'),path=require('path'),assert=require('assert/strict');
const source=fs.readFileSync(path.join(__dirname,'../bridge/Codex_Bazis_XML_Probe.js'),'utf8');
function run(options={}){
 const files=new Map(),target='/home/test/project/List.xml',folder='/home/test/Documents/Bazis/Scripts';let calls=0;
 files.set(path.posix.join(folder,'Codex_Bazis_XML_Probe.config.json'),JSON.stringify({run_native_export:true,destination:options.outside?'/elsewhere/List.xml':target}));
 if(options.existing)files.set(target,'existing');
 const context={ModelFilename:'/home/test/project/Model.b3d',Model:{SelectionCount:options.selected?1:0},Action:{MakeXMLSpecification(dest){calls++;if(options.noOutput)return;files.set(dest,options.invalid?'<other/>':'<Проект Версия="1.0"></Проект>');}},alert(){},require(name){return name==='fs'?{existsSync:p=>files.has(p),readFileSync:(p,encoding)=>encoding?files.get(p):Buffer.from(files.get(p)),writeFileSync:(p,v)=>files.set(p,v)}:name==='os'?{homedir:()=>'/home/test'}:name==='path'?path.posix:require(name);}};
 vm.runInNewContext(source,context);return {calls,report:JSON.parse(files.get(path.posix.join(folder,'Codex_Bazis_XML_Probe.report.json')))};
}
assert.equal(run().report.native_signature_verified,true);
for(const option of ['existing','selected','outside']){const result=run({[option]:true});assert.equal(result.calls,0);assert.equal(result.report.state,'failed');}
for(const option of ['noOutput','invalid']){const result=run({[option]:true});assert.equal(result.calls,1);assert.equal(result.report.native_signature_verified,false);}
console.log('PASS: bounded native XML experiment, no overwrite, no selection, no false success or retry');
