// A group without article that holds plates is opened; fittings and bought products stay whole.
import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
const source=fs.readFileSync(new URL('../../bridge/Export Cote.js',import.meta.url),'utf8');
const body=source.slice(source.indexOf('  function isPlateGroup('),source.indexOf('  function realUid('));
const context={WeakSet,get:(o,k)=>o==null?undefined:o[k],text:v=>v==null?'':String(v),nativeType:o=>({type:o.type})};
vm.runInNewContext(body+'\nthis.isPlateGroup=isPlateGroup;',context);
const node=(type,Name,...Objects)=>({type,Name,Count:Objects.length,Objects});
const check=o=>context.isPlateGroup(o,{type:o.type});
const plate=node('panel','HDF - spate'),screw=node('fastener','Diblu\rD1');
assert.equal(check(node('composite_fastener','Agățători + HDF',node('assembly','Pachet',screw,plate))),true);
assert.equal(check(node('composite_fastener','Minifix + Diblu',screw)),false,'plain fittings stay whole');
assert.equal(check(node('composite_fastener','Sertar\rS1',plate)),false,'a coded article stays whole');
assert.equal(check(node('composite_fastener','Set',node('purchased','Produs\rP1',plate))),false,'plates of a bought product are not boards');
assert.equal(check(node('assembly','Corp',plate)),false,'assemblies are already opened');
console.log('Plate groups OK.');
