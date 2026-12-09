'use strict';

// Read-only BAZIS carrier inspection. A native list is provenance, not a
// persistent CAD face ID. The renderer consumes only validated global triangles.
function read(object, key) {
    if (object == null) return {state:'absent'};
    try {
        var value=object[key];
        return value == null ? {state:'absent'} : {state:'available',value:value};
    } catch (error) {
        return {state:'inaccessible'};
    }
}

function fields(object, keys) {
    var result={};
    keys.forEach(function (key) {
        var field=read(object,key), value=field.value;
        if(field.state==='available' && !(typeof value==='string' || typeof value==='boolean' ||
           typeof value==='number' && isFinite(value))) field={state:'invalid'};
        result[key]=field;
    });
    return result;
}

function material(value) {
    var result=fields(value,['MaterialName','Path','TexSX','TexSY','TexDX','TexDY','Angle',
        'Stretch','MirrorValue','Retry','TransparentValue','ColorUse','DiffuseColor']);
    var absolute=read(value,'PathAbsolute');
    if(absolute.state==='available' && typeof absolute.value==='function'){
        try {
            var path=value.PathAbsolute();
            absolute=typeof path==='string' ? {state:'available',value:path} : {state:'invalid'};
        } catch(error) {
            absolute={state:'inaccessible'};
        }
    } else if(absolute.state==='available' && typeof absolute.value!=='string') absolute={state:'invalid'};
    result.PathAbsolute=absolute;
    var texture=read(value,'TextureObject');
    result.TextureObject={state:texture.state};
    if(texture.state==='available') result.TextureObject.fields=fields(texture.value,['Balance','Volume']);
    result.TexPath=fields(read(value,'MtList').value,['TexPath']).TexPath;
    return result;
}

function profileSection(obj) {
    var contour=read(obj,'Contour').value, list=read(contour,'Objects').value||contour;
    var count=read(contour,'Count').value, elements=[];
    if(!Number.isInteger(count)||count<1||count>20000) return null;
    function point(p){
        return p && Number.isFinite(p.x) && Number.isFinite(p.y) ? [p.x,p.y] : null;
    }
    try{
        for(var i=0;i<count;i++){
            var e=list[i], item, points;
            if(typeof e.IsLine==='function' && e.IsLine()){
                item=e.AsLine(); points=[point(item.Pos1),point(item.Pos2)];
                if(points.some(function(p){return p===null;})) return null;
                elements.push(['line',points]);
            }else if(typeof e.IsCircle==='function' && e.IsCircle()){
                item=e.AsCircle(); points=point(item.Center);
                if(!points||!Number.isFinite(item.CirRadius)||item.CirRadius<=0) return null;
                elements.push(['circle',points,item.CirRadius]);
            }else if(typeof e.IsArc==='function' && e.IsArc()){
                item=e.AsArc(); points=[point(item.Pos1),point(item.Pos2),point(item.Center)];
                if(points.some(function(p){return p===null;}) ||
                    (typeof item.ArcDir!=='boolean' && !Number.isFinite(item.ArcDir))) return null;
                elements.push(['arc',points,item.ArcDir]);
            }else return null;
        }
        return elements;
    }catch(error){return null;}
}

function evidence(obj, role) {
    var result={object:fields(obj,['MaterialName','ArtPos','Designation','TextureOrientation','TextureAngle',
        'FrontFace','Thickness','ZThickness','Bent','InterlayerThickness','Color']),
        associations:'unverified'};
    if(role==='profile'){
        result.profile_section=profileSection(obj);
        try{
            if(typeof obj.GetRealLength==='function'){
                var length=obj.GetRealLength();
                result.object.GetRealLength=Number.isFinite(length)&&length>0 ?
                    {state:'available',value:length}:{state:'invalid'};
            }
        }catch(error){result.object.GetRealLength={state:'inaccessible'};}
    }
    var mat=read(obj,'Material');
    result.material={state:mat.state};
    if(mat.state==='available') result.material.fields=typeof mat.value==='string' ?
        {MaterialName:mat} : material(mat.value);
    var declared=result.object.MaterialName;
    var resolved=result.material.fields && result.material.fields.MaterialName;
    result.material.identity_match=declared.state==='available' && resolved && resolved.state==='available' &&
        declared.value && resolved.value ? declared.value===resolved.value : null;
    [['Butts',['Material','Sign','Thickness','Width','ClipPanel','ElemIndex']],
     ['Plastics',['Material','Thickness','Side']],
     ['Contour',['ElType','Width','Height']],
     ['Contours',[]]].forEach(function(spec){
        var collection=read(obj,spec[0]), count=read(collection.value,'Count');
        var entry={state:collection.state,count:count,items:[]};
        result[spec[0]]=entry;
        if(collection.state!=='available') return;
        if(count.state!=='available'){ entry.state=count.state; return; }
        if(!Number.isInteger(count.value)||count.value<0){ entry.state='invalid'; return; }
        if(!count.value){ entry.state='empty'; return; }
        if(count.value>20000){ entry.state='limited'; return; }
        if(spec[0]==='Contours') return;
        var indexed=read(collection.value,spec[0]==='Contour'?'Objects':spec[0]);
        var owner=indexed.state==='available'?indexed.value:collection.value;
        for(var i=0;i<count.value;i++){
            var item=read(owner,i);
            entry.items.push({index:i,state:item.state,fields:fields(item.value,spec[1])});
            if(spec[0]==='Contour' && role==='panel' && item.state==='available'){
                try {
                    if(item.value.IsLine()){
                        var line=item.value.AsLine(), a=line.Pos1, b=line.Pos2;
                        if([a.x,a.y,b.x,b.y].every(Number.isFinite))
                            entry.items[i].line_xy=[[a.x,a.y],[b.x,b.y]];
                    }
                } catch(error) {}
            }
        }
    });
    return result;
}

function nativeSurface(obj, vector) {
    var mesh=obj, groups=[], local=[], global=[], attributes=[], source='direct';
    var count=read(obj,'TriListsCount'), lists=read(obj,'TriLists');
    var cast=read(obj,'AsMesh');
    var channels={direct_count:count,direct_lists:lists.state,
        as_mesh:cast.state==='available' ? typeof cast.value==='function' ? 'callable' : 'invalid' : cast.state};
    function result(state, reason, group, triangle) {
        return {faces:state==='native'?global:[],surface_status:state,
            surface_mesh:{source:source,channels:channels,local_space:'object_local',global_space:'global',
                grouping:'native_triangle_list',topology:'unverified',outward_normals:'unverified',
                material_mapping:'native_list_property_only',groups:state==='native'?groups:[],
                local_triangles:state==='native'?local:[],triangle_attributes:state==='native'?attributes:[],reason:reason,
                failed_list:group,failed_triangle:triangle}};
    }
    if(count.state==='available' && (typeof count.value!=='number'||!isFinite(count.value))){
        count={state:'invalid'};
        channels.direct_count=count;
        return result('invalid','invalid_list_count');
    }
    // AsMesh is a documented cast. It is only attempted as a fallback when
    // the direct view cannot enumerate, and no geometry is merged from it.
    if((count.state!=='available'||lists.state!=='available') &&
       !(count.state==='available'&&count.value===0) && channels.as_mesh==='callable'){
        source='AsMesh';
        try { mesh=obj.AsMesh(); }
        catch(error){return result('inaccessible','cast_failed');}
        if(mesh==null) return result('absent','cast_returned_no_mesh');
        count=read(mesh,'TriListsCount'); lists=read(mesh,'TriLists');
        channels.cast_count=count; channels.cast_lists=lists.state;
    }
    if(count.state!=='available') return result(count.state,'list_count_unreadable');
    if(!Number.isInteger(count.value)||count.value<0) return result('invalid','invalid_list_count');
    if(count.value===0) return result('empty','no_triangle_lists');
    if(count.value>10000) return result('limited','list_limit');
    if(lists.state!=='available') return result(lists.state,'lists_unreadable');
    if(read(mesh,'ToGlobal').state!=='available') return result('inaccessible','transform_unavailable');
    for(var i=0;i<count.value;i++){
        var entry=read(lists.value,i), group=entry.value;
        if(entry.state!=='available') return result(entry.state,'list_index_unreadable',i);
        var n=read(group,'Count'), triangles=read(group,'Triangles'), mat=read(group,'Material');
        var owner=read(group,'Owner');
        if(n.state!=='available') return result(n.state,'triangle_count_unreadable',i);
        if(!Number.isInteger(n.value)||n.value<0) return result('invalid','invalid_triangle_count',i);
        if(local.length+n.value>200000) return result('limited','triangle_limit',i);
        if(n.value && triangles.state!=='available') return result(triangles.state,'triangles_unreadable',i);
        groups.push({list_index:i,start:local.length,count:n.value,owner_uid:fields(owner.value,['UID']).UID,material:{state:mat.state,
            fields:material(mat.value)}});
        for(var j=0;j<n.value;j++){
            var triangle=read(triangles.value,j);
            if(triangle.state!=='available') return result(triangle.state,'triangle_index_unreadable',i,j);
            var a=[], b=[];
            for(var k=1;k<=3;k++){
                var vertex=read(triangle.value,'Vertex'+k);
                if(vertex.state!=='available') return result(vertex.state,'vertex_unreadable',i,j);
                try { a.push(vector(vertex.value)); }
                catch(error){return result('invalid','invalid_local_vertex',i,j);}
                try { b.push(vector(mesh.ToGlobal(vertex.value))); }
                catch(error){return result('invalid','invalid_transformed_vertex',i,j);}
            }
            var values={};
            ['Normal','Normal1','Normal2','Normal3','TexCoord1','TexCoord2','TexCoord3'].forEach(function(key){
                var prop=read(triangle.value,key);
                if(prop.state==='available'){
                    var coords=fields(prop.value,key.indexOf('TexCoord')===0?['x','y']:['x','y','z']);
                    var names=Object.keys(coords);
                    prop=names.every(function(name){return coords[name].state==='available'
                        && typeof coords[name].value==='number';}) ?
                        {state:'available',value:names.map(function(name){return coords[name].value;})} :
                        {state:'invalid'};
                }
                values[key]=prop;
            });
            attributes.push(values);
            local.push(a); global.push(b);
        }
    }
    return local.length ? result('native',null) : result('empty','no_triangles');
}

// Exact edges from the supplied native triangles. Shared coplanar
// triangulation diagonals are excluded; no envelope is manufactured.
function meshBoundary(faces) {
    var byEdge=new Map();
    for(var i=0;i<faces.length;i++){
        var t=faces[i];
        var u=t[1].map(function(v,k){return v-t[0][k];});
        var v=t[2].map(function(n,k){return n-t[0][k];});
        var n=[u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0]];
        var len=Math.sqrt(n[0]*n[0]+n[1]*n[1]+n[2]*n[2]);
        if(!len || !isFinite(len)) continue;
        n=n.map(function(x){return x/len;});
        for(var j=0;j<3;j++){
            var k=(j+1)%3,a=t[j],b=t[k],ka=a.join(','),kb=b.join(',');
            if(ka===kb) continue;
            var id=ka<kb?ka+'|'+kb:kb+'|'+ka, previous=byEdge.get(id);
            if(!previous){
                byEdge.set(id,{segment:[a,b],ref:[i,j,k],normal:n,count:1,crease:false});
            }else{
                previous.count++;
                var d=Math.abs(n[0]*previous.normal[0]+n[1]*previous.normal[1]+n[2]*previous.normal[2]);
                if(d<1-1e-10) previous.crease=true;
            }
        }
    }
    var segments=[], refs=[];
    byEdge.forEach(function(e){
        if(e.count!==2 || e.crease){segments.push(e.segment);refs.push(e.ref);}
    });
    return {segments:segments,refs:refs};
}

module.exports={nativeSurface:nativeSurface,evidence:evidence,meshBoundary:meshBoundary};
