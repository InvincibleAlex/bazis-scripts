'use strict';
const assert = require('assert');
const {nativeSurface,evidence} = require('../native_surface.cjs');
const vector = p => {
    const values = [p.x,p.y,p.z];
    if (!values.every(Number.isFinite)) throw Error('coordinate');
    return values;
};
const row = {Vertex1:{x:0,y:0,z:0},Vertex2:{x:1,y:0,z:0},Vertex3:{x:0,y:1,z:0},
    Normal:{x:0,y:0,z:1},TexCoord1:{x:0,y:0}};
const obj={TriListsCount:1,TriLists:[{Count:1,Triangles:[row],Material:{Path:'a/b.jpg'}}],
    ToGlobal:p=>({x:10-p.x,y:20+p.y,z:30+p.z}),Butts:{Count:0}};
const capture=nativeSurface(obj,vector);
assert.strictEqual(capture.surface_status,'native');
assert.deepStrictEqual(capture.faces[0][1],[9,20,30]);
assert.strictEqual(capture.surface_mesh.groups[0].material.fields.Path.value,'a/b.jpg');
assert.deepStrictEqual(capture.surface_mesh.triangle_attributes[0].Normal.value,[0,0,1]);
assert.strictEqual(evidence(obj).Butts.state,'empty');
assert.strictEqual(nativeSurface({},vector).surface_status,'absent');
assert.strictEqual(nativeSurface({TriListsCount:0,AsMesh(){throw Error();}},vector).surface_status,'empty');
assert.strictEqual(nativeSurface({get TriListsCount(){throw Error();}},vector).surface_status,'inaccessible');
assert.strictEqual(nativeSurface({TriListsCount:-1},vector).surface_status,'invalid');
assert.strictEqual(nativeSurface({AsMesh(){return obj;}},vector).surface_mesh.source,'AsMesh');
assert.strictEqual(nativeSurface({AsMesh(){return {...obj,TriLists:[{Count:1,Triangles:[]}]};}},vector).surface_status,'absent');
console.log('WF-03.2 native surface mock checks passed');
const edge={IsLine(){return true;},AsLine(){return {Pos1:{x:1,y:2},Pos2:{x:3,y:4}};}};
assert.deepStrictEqual(evidence({Contour:{Count:1,Objects:[edge]}},'panel').Contour.items[0].line_xy,
    [[1,2],[3,4]]);
assert.strictEqual(evidence({Contour:{Count:1,Objects:[edge]}},'profile').Contour.items[0].line_xy,
    undefined);
