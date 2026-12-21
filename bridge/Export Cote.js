// BAZIS 2022 / Node 8. Read-only assembly illustration prototype.
(function () {
 'use strict';
 var scriptStart=Date.now(), performance={};
 function record(stage,start){performance[stage]=(performance[stage]||0)+Date.now()-start;}
 var jobLog=null,jobState=null,timer=null,nativeDone=false;
 function text(v){return v==null?'':String(v);}
 function progress(message){if(jobLog)fs.appendFileSync(jobLog,new Date().toLocaleTimeString()+' | '+message+'\n','utf8');}
 try {
  var fs=require('fs'),path=require('path'),os=require('os'),cp=require('child_process');
  function get(o,k){try{return o[k];}catch(e){return undefined;}}
  function vec(v){if(!v)return null;var a=[v.x,v.y,v.z];return a.every(function(n){return typeof n==='number'&&isFinite(n);})?a:null;}
  function positive(n){return typeof n==='number'&&isFinite(n)&&n>0;}
  function objectFrame(o){
   if(typeof get(o,'ToGlobal')!=='function')return null;
   var origin=vec(o.ToGlobal(NewVector(0,0,0))),axes=[];if(!origin)return null;
   for(var i=0;i<3;i++){var v=[0,0,0];v[i]=1;var p=vec(o.ToGlobal(NewVector(v[0],v[1],v[2])));if(!p)return null;axes.push(p.map(function(n,j){return n-origin[j];}));}
   return {origin:origin,axes:axes,source:'BAZIS ToGlobal'};
  }
  function validBounds(o){var b={min:vec(get(o,'GabMin')),max:vec(get(o,'GabMax'))};return b.min&&b.max?b:null;}
  function boundsEdges(b){
   var v=[],out=[];for(var i=0;i<8;i++)v.push([b[i&1?'max':'min'][0],b[i&2?'max':'min'][1],b[i&4?'max':'min'][2]]);
   for(var j=0;j<8;j++)for(var a=0;a<3;a++)if(!(j&(1<<a)))out.push([v[j],v[j^(1<<a)]]);return out;
  }
  // BAZIS T3DEdge.GVertices are already in global coordinates. They retain
  // the sampled native curves; do not apply ToGlobal a second time.
  function nativeEdges(o){
   var result=[],n=get(o,'EdgesCount'),list=get(o,'Edges');
   if(typeof n!=='number'||n<1||n>20000||n!==Math.floor(n))return result;
   var b=validBounds(o),eps=.1;
   try{
    for(var i=0;i<n;i++){
     var edge=get(list,i),count=get(edge,'Count'),vertices=get(edge,'GVertices');
     if(typeof count!=='number'||count<0||count>20000||count!==Math.floor(count))return [];
     // Native fittings include point-only construction edges before their
     // circular polylines. They have no drawable segment; keep the other edges.
     if(count<2)continue;
     var previous=null;
     for(var j=0;j<count;j++){
      var point=vec(get(vertices,j));if(!point)return [];
      if(b&&point.some(function(v,a){return v<b.min[a]-eps||v>b.max[a]+eps;}))return [];
      if(previous&&point.some(function(v,a){return Math.abs(v-previous[a])>1e-8;}))result.push([previous,point]);
      previous=point;
      if(result.length>100000)return [];
     }
    }
   }catch(ignore){return [];}
   return result;
  }
  function nativeProfileFaces(o,diagnostic){
   function fail(state,reason,listIndex,triangleIndex){
    if(diagnostic)diagnostic({state:state,reason:reason,list_index:listIndex,triangle_index:triangleIndex});
    return [];
   }
   var mesh=o,n=get(mesh,'TriListsCount'),lists=get(mesh,'TriLists'),b=validBounds(o),faces=[];
   if((!lists||n===undefined)&&typeof get(o,'AsMesh')==='function'){
    try{mesh=o.AsMesh();n=get(mesh,'TriListsCount');lists=get(mesh,'TriLists');}
    catch(error){return fail("unavailable","native_mesh_read_failed",i,j);}
   }
   if(!b||n===undefined||n===null||n===0)return fail('unavailable','mesh_or_bounds_unavailable');
   if(typeof n!=='number'||n<0||n!==Math.floor(n))return fail('invalid','invalid_mesh_list_count');
   if(n>10000)return fail('unavailable','mesh_list_limit');
   try{
    for(var i=0;i<n;i++){
     var list=get(lists,i),count=get(list,'Count'),triangles=get(list,'Triangles');
     if(!list)return fail('invalid','mesh_list_index_unreadable',i);
     if(typeof count!=='number'||count<0||count!==Math.floor(count))return fail('invalid','invalid_triangle_count',i);
     if(faces.length+count>200000)return fail('unavailable','triangle_limit',i);
     for(var j=0;j<count;j++){
      var tri=get(triangles,j),face=[];
      if(!tri)return fail('invalid','triangle_index_unreadable',i,j);
      for(var k=1;k<=3;k++){
       var point=vec(o.ToGlobal(get(tri,'Vertex'+k)));
       if(!point||point.some(function(value,axis){return value<b.min[axis]-.1||value>b.max[axis]+.1;}))return fail('invalid','invalid_triangle_vertex_or_bounds',i,j);
       face.push(point);
      }
      faces.push(face);
     }
    }
   }catch(error){return fail("unavailable","native_mesh_read_failed",i,j);}
   return faces;
  }
  function point2(v){var x=get(v,'x'),y=get(v,'y');return typeof x==='number'&&isFinite(x)&&typeof y==='number'&&isFinite(y)?{x:x,y:y}:null;}
  function scalarFields(o,names){
   var result={};names.forEach(function(k){var v=get(o,k);if(typeof v==='string'||typeof v==='boolean'||typeof v==='number'&&isFinite(v))result[k]=v;});return result;
  }
  function readContour(contour,depth){
   var out={elements:[],complete:true},n=get(contour,'Count'),list=get(contour,'Objects');
   if(typeof n!=='number'||n<0||n>10000||depth>8)return {elements:[],complete:false};
   for(var i=0;i<n;i++){
    var e=get(list||contour,i),item={type:'unsupported',raw_type:get(e,'ElType')};
    try{
     if(typeof get(e,'IsLine')==='function'&&e.IsLine()){var l=e.AsLine();item={type:'line',start:point2(l.Pos1),end:point2(l.Pos2)};}
     else if(typeof get(e,'IsCircle')==='function'&&e.IsCircle()){var c=e.AsCircle();item={type:'circle',center:point2(c.Center),radius:get(c,'CirRadius'),direction:get(c,'Dir')};}
     else if(typeof get(e,'IsArc')==='function'&&e.IsArc()){var a=e.AsArc();item={type:'arc',start:point2(a.Pos1),end:point2(a.Pos2),center:point2(a.Center),counterclockwise:get(a,'ArcDir')};}
     else if(typeof get(e,'IsEllipse')==='function'&&e.IsEllipse()){var ell=e.AsEllipse();item={type:'ellipse',center:point2(ell.Center),parameters:scalarFields(ell,['MajorRadius','MinorRadius','MajorAxisAngle','Dir'])};}
     else if(typeof get(e,'IsList')==='function'&&e.IsList()){var nested=readContour(e.AsList(),depth+1);item={type:'list',contour:nested};if(!nested.complete)out.complete=false;}
    }catch(error){item={type:'unreadable',error:text(error.message||error)};}
    if(item.type==='unsupported'||item.type==='unreadable'||item.start===null||item.end===null||item.center===null)out.complete=false;
    out.elements.push(item);
   }
   return out;
  }
  function readContourTree(node,depth,seen){
   if(!node||depth>8||seen.indexOf(node)>=0)return null;
   var next=seen.concat([node]),out={geometry:readContour(node,0),children:[]},n=get(node,'ChildCount'),children=get(node,'Children');
   out.child_count=typeof n==='number'?n:null;
   if(typeof n==='number'&&n>=0&&n<1000)for(var i=0;i<n;i++){var child=readContourTree(get(children,i),depth+1,next);if(child)out.children.push(child);}
   return out;
  }
  function panelMachining(panel){
   var collection=get(panel,'Cuts'),n=get(collection,'Count'),items=get(collection,'Cuts'),result=[];
   if(typeof n!=='number'||n<0||n>10000)return {source:'BAZIS panel.Cuts',complete:false,cuts:[]};
   for(var i=0;i<n;i++){
    var cut=get(items||collection,i),params=get(cut,'Params');
    result.push({index:i,source:'BAZIS panel.Cuts['+i+']',
     properties:scalarFields(cut,['Name','Sign','CutType','FrontSide','Thickness']),
     params:params?scalarFields(params,['Name','Sign','SignFormula','CutType','Depth','Offset','Offset2','Radius','Width','Angle','Fragment']):null,
     trajectory:readContour(get(cut,'Trajectory'),0),section:readContour(get(cut,'Contour'),0),
     coordinate_space:'BAZIS native 2D cut trajectory and section; panel frame stored separately',
     drawing_geometry_inferred:false});
   }
   return {source:'BAZIS panel.Cuts',complete:true,cuts:result};
  }
  function calculatePanelHoles(panelRefs,articleByUid){
   if(typeof NewHoleDrilling!=='function')throw Error('NewHoleDrilling indisponibil; gaurile nu pot fi confirmate.');
   var calculator=NewHoleDrilling(),total=0;
   panelRefs.forEach(function(entry){calculator.AddBody(entry.object);});
   calculator.AddFasteners(Model);calculator.DrillHoles();
   panelRefs.forEach(function(entry){
    var p=entry.record,info=calculator.Bodies.FindBodyInfo(entry.object),list=get(info,'Holes'),n=get(list,'Count'),items=get(list,'Items');
    if(typeof n!=='number'||n<0||n!==Math.floor(n))throw Error('Lista de gauri calculata indisponibila: '+p.designation);
    total+=n;if(total>50000)throw Error('Prea multe gauri pentru export.');
    p.holes=[];p.drilling_source='BAZIS NewHoleDrilling';
    for(var i=0;i<n;i++){
     var h=get(items||list,i),body=get(h,'Body'),fastener=get(h,'Fastener'),position=vec(get(h,'Position')),direction=vec(get(h,'Direction')),depth=get(h,'Depth');
     var nativeIssues=[];
     if(get(body,'UID')!==p.uid)nativeIssues.push('receiver_uid_mismatch');
     if(!position||!direction)nativeIssues.push('global_position_or_direction_unavailable');
     if(!positive(depth))nativeIssues.push('depth_absent_nonfinite_or_nonpositive');
     if(!positive(get(h,'Diameter')))nativeIssues.push('diameter_absent_nonfinite_or_nonpositive');
     if(direction&&Math.abs(direction.reduce(function(sum,v){return sum+v*v;},0)-1)>1e-5)
      nativeIssues.push('direction_not_unit');
     if(position&&direction&&positive(depth)&&[0,depth].some(function(distance){
      return position.some(function(v,a){var q=v+distance*direction[a];return q<p.bounds.min[a]-.05||q>p.bounds.max[a]+.05;});
     }))nativeIssues.push('endpoint_outside_native_bounds');
     var fastenerUid=get(fastener,'UID'),article=articleByUid[String(fastenerUid)],local=null,localDirection=null;
     if(position&&typeof get(entry.object,'ToObject')==='function')local=vec(entry.object.ToObject(get(h,'Position')));
     if(direction&&typeof get(entry.object,'NToObject')==='function')localDirection=vec(entry.object.NToObject(get(h,'Direction')));
     if(!localDirection&&direction&&p.frame)localDirection=p.frame.axes.map(function(axis){return axis.reduce(function(sum,v,a){return sum+v*direction[a];},0);});
     var oldState='unavailable',old=null,oldIndices=[];
     try{
      old=h.OldHole;
      oldState=old?'read':old===null?'null':'absent';
      if(old){
       var fl=get(fastener,'Holes'),fn=get(fl,'Count'),fi=get(fl,'Holes')||get(fl,'Items')||fl;
       if(Number.isSafeInteger(fn)&&fn>=0&&fn<=10000)
        for(var j=0;j<fn;j++)if(get(fi,j)===old)oldIndices.push(j);
      }
     }catch(error){oldState='inaccessible';}
     p.holes.push({source:'BAZIS NewHoleDrilling',panel_uid:p.uid,fastener_uid:fastenerUid,fastener_name:text(get(fastener,'Name')),
      fastener_article_id:article?article.id:null,diameter_mm:get(h,'Diameter'),radius_mm:get(h,'Radius'),depth_mm:depth,drill_mode:get(h,'DrillMode'),
      position_global_mm:position,direction_global:direction,position_panel_local_mm:local,direction_panel_local:localDirection,
      coordinate_space_verified:nativeIssues.length===0,contour_element_count:get(get(h,'Contour'),'Count'),
      paic19_03_native_issues:nativeIssues,
      paic19_03_old_hole:{state:oldState,fastener_hole_indices:oldIndices,
       parameters:scalarFields(old,['Diameter','Radius','Depth','DrillMode'])}});
     if(article&&article.connected_panel_uids.indexOf(p.uid)<0)article.connected_panel_uids.push(p.uid);
    }
    if(n>0){
     try{p.drill_surface_triangles=nativeProfileFaces(entry.object,function(state){p.drill_surface_status=state;});}
     catch(error){p.drill_surface_evidence_error=text(error.message||error);}
    }
   });
   return {source:'BAZIS NewHoleDrilling',hole_count:total,panel_count:panelRefs.length,coordinate_space:'global',panel_assignment:'native Body reference'};
  }
  function hardwareGeometry(root){
   var edges=[],todo=[root],visited=new WeakSet(),approximate=0,objectCount=0,shaftAxes=[],nativeComponents=0;
   while(todo.length){
    var o=todo.pop();if(!o||visited.has(o))continue;visited.add(o);
    if(++objectCount>10000)throw Error('Feronerie prea complexa.');
    var name=text(get(o,'Name'));
    if(/^(gaur|g\u0103ur|hole\b|linie de|caset\u0103 de)/i.test(name))continue;
    var contour=get(o,'Contour'),n=get(contour,'Count'),t=get(o,'Thickness'),before=edges.length;
    var direct=nativeEdges(o);if(direct.length){edges=edges.concat(direct);nativeComponents++;}
    if(!direct.length&&typeof n==='number'&&n>0&&n<10000&&positive(t)&&typeof get(o,'ToGlobal')==='function'){
     var elems=get(contour,'Objects');
     for(var i=0;i<n;i++){
      var e=get(elems||contour,i),segments=[];
      if(e&&typeof e.IsLine==='function'&&e.IsLine()){var l=e.AsLine();segments.push([l.Pos1,l.Pos2]);}
      else if(e&&typeof e.IsCircle==='function'&&e.IsCircle()){
       var circle=e.AsCircle(),r=get(circle,'CirRadius'),c=get(circle,'Center');
       if(positive(r)&&c)for(var k=0;k<24;k++)segments.push([{x:c.x+r*Math.cos(k*Math.PI/12),y:c.y+r*Math.sin(k*Math.PI/12)},{x:c.x+r*Math.cos((k+1)*Math.PI/12),y:c.y+r*Math.sin((k+1)*Math.PI/12)}]);
      }
      for(var s=0;s<segments.length;s++){
       var p=segments[s][0],q=segments[s][1];
       var p0=vec(o.ToGlobal(NewVector(p.x,p.y,0))),q0=vec(o.ToGlobal(NewVector(q.x,q.y,0))),p1=vec(o.ToGlobal(NewVector(p.x,p.y,t))),q1=vec(o.ToGlobal(NewVector(q.x,q.y,t)));
       if(p0&&q0&&p1&&q1)edges.push([p0,q0],[p1,q1],[p0,p1]);
      }
     }
    }
    var count=get(o,'Count');
    if(!count&&/surub|\u0219urub|diblu/i.test(name)){
     var lo=vec(get(o,'GMin')),hi=vec(get(o,'GMax')),frame=objectFrame(o);
     if(lo&&hi&&frame){
      var sizes=hi.map(function(n,i){return n-lo[i];}),order=[0,1,2].sort(function(a,b){return sizes[b]-sizes[a];});
      if(sizes[order[0]]>sizes[order[1]]*1.5){var axis=frame.axes[order[0]],length=Math.sqrt(axis.reduce(function(s,v){return s+v*v;},0));if(length>0)shaftAxes.push(axis.map(function(v){return v/length;}));}
     }
    }
    if(typeof count==='number'&&count>0&&count<10000&&!direct.length){var list=get(o,'Objects');for(var j=count-1;j>=0;j--)todo.push(get(list||o,j));}
    else if(edges.length===before){var b=validBounds(o);if(b){edges=edges.concat(boundsEdges(b));approximate++;}}
    if(edges.length>100000)throw Error('Feronerie prea complexa pentru export.');
   }
   var axis=shaftAxes.length?shaftAxes[0]:null;
   if(axis&&!shaftAxes.every(function(a){return Math.abs(a.reduce(function(s,v,i){return s+v*axis[i];},0))>.995;}))axis=null;
   return {edges:edges,approximate_components:approximate,native_edge_components:nativeComponents,insertion_axis:axis};
  }
  // The complete package is shared/relocatable; no per-user MCP configuration is required.
  var packageCandidates=[],environment=get(process,'env')||{};
  if(environment.BAZIS_EXPORT_COTE_HOME)packageCandidates.push(environment.BAZIS_EXPORT_COTE_HOME);
  if(typeof __dirname!=='undefined')packageCandidates.push(path.join(__dirname,'Export Cote'));
  packageCandidates.push(path.join(String.fromCharCode(92,92)+'RG','Bazis','Scripts','Export Cote'));
  var packageRoot=null,missing=[];
  var required=['Export XML.js','runtime/python/python.exe','runtime/python/python312.zip','runtime/python/python312.dll','runtime/python/python312._pth','runtime/python/vcruntime140.dll','runtime/python/vcruntime140_1.dll','tools/assembly/export_dimensions.py','tools/assembly/export_performance.py','tools/assembly/diagnostic_reports.py','tools/assembly/dimensions_console.py','tools/assembly/dimension_sheets.py','tools/assembly/dimension_page_layout.py','tools/assembly/dimension_sections.py','tools/assembly/dimension_annotations.py','tools/assembly/assembly_fonts.py','tools/assembly/hierarchical.py','tools/assembly/export_assembly.py','tools/assembly/visibility.py','tools/assembly/holes.py','tools/assembly/drilling_validation.py','tools/assembly/contour_validation.py','tools/assembly/hardware_labels.py','tools/assembly/inventory_layout.py','tools/assembly/module_repetitions.py','tools/assembly/callouts.py','tools/assembly/assembly_console.py','tools/assembly/model_views.py','tools/assembly/preparation_annotations.py','tools/assembly/project_legend.py','tools/assembly/specification.py','tools/assembly/native_xml.py','tools/assembly/profile_cuts.py','tools/assembly/profile_surfaces.py','tools/assembly/xml_reconciliation.py','tools/assembly/titleblock.py','tools/assembly/panel_validation.py','tools/assembly/technological_openings.py','tools/assembly/bevel_sections.py','runtime/python/Lib/site-packages/reportlab/__init__.py','runtime/python/Lib/site-packages/pypdf/__init__.py','runtime/python/Lib/site-packages/numpy/__init__.py','runtime/python/Lib/site-packages/PIL/__init__.py'];
  for(var pc=0;pc<packageCandidates.length;pc++){
   var candidate=path.resolve(packageCandidates[pc]),absent=required.filter(function(file){return !fs.existsSync(path.join(candidate,file));});
   if(!absent.length){packageRoot=candidate;break;}
   missing.push(candidate+': '+absent.join(', '));
  }
  if(!packageRoot)throw Error('Pachetul Export Cote lipseste sau este incomplet. Copiati folderul complet Export Cote langa script.\n'+missing.join('\n'));
  var cfg={python:path.join(packageRoot,'runtime','python','python.exe')};
  var assemblyRoot=path.join(packageRoot,'tools','assembly');
  var helper=path.join(assemblyRoot,'export_dimensions.py');
  if(typeof Model==='undefined'||!Model)throw Error('Deschideti un model.');
  var filename=typeof ModelFilename==='string'?ModelFilename:text(get(Action,'ModelFilename'));
  progress('Citire model: '+filename);
  var modelAtStart=Model;
  var orderArticle=typeof Article!=='undefined'?Article:
   (typeof currentFileData!=='undefined'?get(currentFileData,'article'):null);
  var order={name:text(get(orderArticle,'OrderName')).trim(),code:text(get(orderArticle,'OrderCode')).trim(),product_name:text(get(orderArticle,'Name')).trim(),product_code:text(get(orderArticle,'Code')).trim(),source:'BAZIS Article.OrderName'};
  function safeNamePart(value){
   return value.replace(/[<>:"/\\|?*\x00-\x1f]/g,'_').replace(/[ .]+$/g,'').trim();
  }
  var productArticle=typeof currentFileData!=='undefined'?get(currentFileData,'article'):null;
  var nativePrefix=get(productArticle,'ShortSign');
  if(nativePrefix==null)nativePrefix=get(orderArticle,'ShortSign');
  var designationPrefix=safeNamePart(text(nativePrefix).trim());
  var orderName=safeNamePart(order.name);
  var orderLabel=designationPrefix?(designationPrefix+'.'+(orderName?' '+orderName:'')):orderName;
  var baseName=[orderLabel,safeNamePart(order.product_name),safeNamePart(order.product_code),'Cote Placi'].filter(Boolean).join(' - ');
  function nextPdfName(directory){
   var prefix=(baseName+' ').toLowerCase(),max=-1;
   fs.readdirSync(directory).forEach(function(entry){
    var name=entry.toLowerCase();
    if(name.slice(0,prefix.length)!==prefix)return;
    var suffix=/^([0-9]+)(?: - selectie)?\.(?:pdf|xml)$/.exec(name.slice(prefix.length));
    if(!suffix)return;
    try{if(!fs.statSync(path.join(directory,entry)).isFile())return;}
    catch(e){if(e.code==='ENOENT')return;throw e;}
    var index=Number(suffix[1]);
    if(!Number.isSafeInteger(index)||index===Number.MAX_SAFE_INTEGER)throw Error('Index PDF prea mare: '+entry.name);
    max=Math.max(max,index);
   });
   return baseName+' '+(max+1)+(scope.selectedOnly?' - selectie':'')+'.pdf';
  }
  function checkPdfPath(file){
   var name=path.basename(file);
   if(!/\.pdf$/i.test(name)||/[<>:"/\\|?*\x00-\x1f]/.test(name)||
      /^(?:CON|PRN|AUX|NUL|COM[1-9¹²³]|LPT[1-9¹²³])\s*(?:\.|$)/i.test(name))
    throw Error('Alegeti un nume PDF valid pentru Windows: '+name);
   if(name.length>255||file.length>259)
    throw Error('Calea PDF depaseste limita Windows a dialogului. Alegeti un director sau un nume mai scurt: '+file);
  }
  function choosePdf(directory,suggested,notice){
   var ps="$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.Windows.Forms; $d=New-Object System.Windows.Forms.SaveFileDialog; $d.Title="+psValue(notice||'Salveaza cotele placilor')+"; $d.Filter='PDF (*.pdf)|*.pdf'; $d.DefaultExt='pdf'; $d.InitialDirectory="+psValue(directory)+"; $d.FileName="+psValue(suggested)+"; $d.OverwritePrompt=$false; $owner=New-Object System.Windows.Forms.Form; $owner.TopMost=$true; $owner.ShowInTaskbar=$true; $owner.Text='Export Cote - alegere PDF'; $owner.StartPosition='CenterScreen'; $owner.Opacity=0; $owner.Show(); $owner.Activate(); try { $watch=[Diagnostics.Stopwatch]::StartNew(); $answer=$d.ShowDialog($owner); $watch.Stop(); $watch.ElapsedMilliseconds; if($answer -eq 'OK'){[Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($d.FileName))} } finally { $d.Dispose(); $owner.Dispose() }";
   var raw=cp.execFileSync('powershell.exe',['-NoProfile','-STA','-EncodedCommand',Buffer.from('$terminalPid='+terminalPid+';\n'+fs.readFileSync(path.join(path.dirname(helper),'watch_dialog.ps1'),'utf8')+'\n'+ps,'utf16le').toString('base64')],{encoding:'utf8',timeout:600000,windowsHide:true}).trim();
   var response=raw.split(/\r?\n/),modalMs=Number(response[0]);
   performance.asteptare_dialog_PDF_ms=(performance.asteptare_dialog_PDF_ms||0)+modalMs;
   return response[1]?Buffer.from(response[1],'base64').toString('utf8'):'';
  }
  var input=path.join(os.tmpdir(),'bazis-dimensions-'+process.pid+'-'+Date.now()+'.json');
  var job=input+'.job',consoleHelper=path.join(path.dirname(helper),'dimensions_console.py');
  if(!fs.existsSync(consoleHelper))throw Error('Lipseste consola: '+consoleHelper);
  jobLog=job+'.log';jobState=job+'.state';fs.writeFileSync(jobLog,'EXPORT COTE\nPornire script. Se asteapta alegerea fisierului PDF...\n','utf8');
  function psValue(value){return "[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('"+Buffer.from(value,'utf8').toString('base64')+"'))";}
  var terminal="$Host.UI.RawUI.WindowTitle='BAZIS - Export cote'; [Console]::OutputEncoding=[Text.Encoding]::UTF8; Write-Host ((Get-Date -Format 'HH:mm:ss')+' | General | Pornire export BAZIS...'); & ("+psValue(cfg.python)+") '-u' ("+psValue(consoleHelper)+") '--job' ("+psValue(job)+") '--input' ("+psValue(input)+")"+(environment.BAZIS_EXPORT_COTE_SAVE_JSON!=='1'?" '--no-paic-json'":"")+"; $cancelled="+psValue(job+'.cancelled')+"; if(Test-Path -LiteralPath $cancelled){Remove-Item -LiteralPath $cancelled; return}; Write-Host ''; Write-Host ((Get-Date -Format 'HH:mm:ss')+' | General | Apasa Enter sau orice alta tasta pentru inchidere.') -ForegroundColor Cyan; while([Console]::KeyAvailable){[void][Console]::ReadKey($true)}; [void][Console]::ReadKey($true)";
  var encoded=Buffer.from(terminal,'utf16le').toString('base64');
  var launch="$ErrorActionPreference='Stop'; $terminalProcess=Start-Process -PassThru -FilePath 'powershell.exe' -ArgumentList @('-NoProfile','-EncodedCommand','"+encoded+"') -WindowStyle Normal; [IO.File]::WriteAllText(("+psValue(job+'.terminal-pid')+"), [string]$terminalProcess.Id); $ack="+psValue(job+'.opened')+"; $until=[DateTime]::UtcNow.AddSeconds(12); while(!(Test-Path -LiteralPath $ack) -and [DateTime]::UtcNow -lt $until){Start-Sleep -Milliseconds 100}; if(!(Test-Path -LiteralPath $ack)){throw 'Terminalul de progres nu a pornit. Citirea modelului nu a inceput.'}";
  // No inherited stdout/stderr pipes: the visible terminal outlives this
  // launcher. Waiting for its pipe EOF would keep BAZIS blocked indefinitely.
  record('initializare_script_ms',scriptStart);
  var launchStart=Date.now();
  cp.execFileSync('powershell.exe',['-NoProfile','-EncodedCommand',Buffer.from(launch,'utf16le').toString('base64')],{stdio:'ignore',windowsHide:true,timeout:15000});
        var terminalPid=Number(fs.readFileSync(job+'.terminal-pid','utf8')); fs.unlinkSync(job+'.terminal-pid');
  var scope=typeof Model!=='undefined' && Model.SelectionCount ? require(path.resolve(path.dirname(helper),'export_scope.js'))(Model,terminalPid) : {};
  if(scope.cancelled){fs.writeFileSync(job+'.cancelled','1','utf8');fs.writeFileSync(jobState,'cancelled','utf8');return;}
  record('lansare_consola_ms',launchStart);
  var directory=filename&&path.isAbsolute(filename)?path.dirname(filename):os.homedir();
  var automatic=nextPdfName(directory),suggested=automatic,notice='',destination;
  while(true){
   try{checkPdfPath(path.join(directory,suggested));}
   catch(e){notice=e.message;suggested='';}
   var dialogStart=Date.now();
   destination=choosePdf(directory,suggested,notice);
   record('apeluri_dialog_PDF_total_ms',dialogStart);
   if(!destination){progress('Export anulat din dialogul de salvare.');fs.writeFileSync(job+'.cancelled','1','utf8');fs.writeFileSync(jobState,'cancelled','utf8');return;}
   directory=path.dirname(destination);
   var selected=path.basename(destination);
   if(selected===automatic){
    automatic=nextPdfName(directory);
    if(selected!==automatic){suggested=automatic;notice='Index actualizat pentru directorul ales. Confirmati destinatia.';continue;}
   }
   try{checkPdfPath(destination);}
   catch(e){suggested=selected;notice=e.message;continue;}
   if(fs.existsSync(destination)||fs.existsSync(destination.slice(0,-4)+'.xml')){
    suggested=selected===automatic?nextPdfName(directory):selected;
    notice='Fisierul exista deja. Alegeti un alt nume.';
    continue;
   }
   break;
  }
  fs.writeFileSync(job+'.output',destination,'utf8');
  var xmlStart=Date.now();
  var contextFile=job+'.xml-context',receiptFile=job+'.xml-receipt';
  var selectionCount=get(Model,'SelectionCount');
  if(Model!==modelAtStart||!path.isAbsolute(filename)||!fs.existsSync(filename))
   throw Error('Salvati modelul activ inainte de export.');
  var nativeXml={geometry:{}};
  if(scope.selectedOnly){
   fs.writeFileSync(job+'.selection','selection','utf8');
   progress('Export Cote pentru selectie. Inventar din modelul nativ.');
  }else{
  var xmlPath=destination.slice(0,-4)+'.xml';
  progress('Generare XML...');
  var nativeExportStart=Date.now();
  var xmlExporter=require(path.join(packageRoot,'Export XML.js'));
  var writeXml=function(){return xmlExporter.shared(Action,xmlPath,filename);};
  var specification=scope.wholeXml?scope.wholeXml(writeXml):writeXml();
  var xmlHash=specification.hash;
  record('generare_XML_nativ_ms',nativeExportStart);
  if(Model!==modelAtStart||get(Model,'SelectionCount')!==selectionCount)
   throw Error('Modelul sau selectia s-a schimbat in timpul exportului XML.');
  fs.writeFileSync(contextFile,JSON.stringify({model:filename,order:order,scope:'whole_model',
   dirty:null,destination:destination,generated_xml_sha256:xmlHash,reused_xml:specification.reused}),'utf8');
  var probe=cp.spawnSync(cfg.python,[path.join(assemblyRoot,'native_xml.py'),contextFile,receiptFile],{encoding:'utf8',windowsHide:true,timeout:600000});
  if(probe.error||probe.status!==0)throw Error((probe.stderr||'Validarea XML nu a fost finalizat\u0103.').trim());
  if(Model!==modelAtStart)throw Error('Modelul activ s-a schimbat \u00een timpul valid\u0103rii XML.');
  nativeXml=JSON.parse(fs.readFileSync(receiptFile,'utf8'));
  progress((specification.reused?'XML reutilizat: ':'XML generat: ')+nativeXml.xml);
  var xmlTiming=nativeXml._performance||{};
  delete nativeXml._performance;
  record('proces_XML_total_ms',xmlStart);
  performance.asteptare_dialoguri_XML_ms=1000*(xmlTiming.asteptare_dialoguri_XML||{}).seconds||0;
  performance.proces_XML_activ_ms=Math.max(0,performance.proces_XML_total_ms-performance.asteptare_dialoguri_XML_ms);
  performance.etape_XML=xmlTiming;
  progress('Model: '+nativeXml.model+' | Proiect: '+nativeXml.project+' | Predare: '+nativeXml.delivery);
  progress('XML: '+nativeXml.xml+' | '+nativeXml.identity+' | '+nativeXml.revision);
  progress('PDF: '+destination+' | Feronerie: '+nativeXml.hardware.length+' | Profile fizice: '+nativeXml.physical_profiles+' | \u00cenregistr\u0103ri nedeterminate: '+nativeXml.unresolved.length);
  progress('PAIC | Necesarul de feronerie si profile ramane nevalidat pentru productie.');
  nativeXml.exceptions.forEach(function(item){
   var key=item.article?item.article+' | ':'';
   progress('EXCEP\u021aIE XML | '+item.kind+' | '+key+item.name+(item.records?' | \u00eenregistr\u0103ri XML: '+item.records:''));
  });
  }

  var scanStart=Date.now();
  // PAIC19-01: native typing is independent of commercial material strings.
  var typeChecker=typeof objectTypeChecker!=='undefined'?objectTypeChecker:null;
  function nativeFlag(owner,key,arg){
   if(!owner)return null;
   try{var result=typeof get(owner,key)==='function'?(arg===undefined?owner[key]():owner[key](arg)):null;
    return typeof result==='boolean'?result:null;
   }catch(error){return null;}
  }
  function nativeInstance(object,Type){
   try{return typeof Type==='function'&&object instanceof Type;}
   catch(error){return false;}
  }
  function nativeType(object){
   var composite=nativeFlag(object,'IsFastener');
   if(composite===true)return {type:'composite_fastener',source:'IsFastener'};
   var purchased=nativeFlag(typeChecker,'ObjectIsFurnAsm',object);
   if(purchased===true)return {type:'purchased',source:'ObjectIsFurnAsm'};
   if(purchased===null&&nativeInstance(object,typeof TFurnAsm==='undefined'?null:TFurnAsm))
    return {type:'purchased',source:'instanceof TFurnAsm'};
   var fastener=nativeFlag(typeChecker,'ObjectIsFastener',object);
   if(fastener===true)return {type:'fastener',source:'ObjectIsFastener'};
   if(fastener===null&&nativeInstance(object,typeof TFastener==='undefined'?null:TFastener))
    return {type:'fastener',source:'instanceof TFastener'};
   var panel=nativeFlag(typeChecker,'ObjectIsPanel',object),cast=panel===null?get(object,'AsPanel'):null;
   if(panel===true||(panel===null&&cast&&typeof cast==='object'))
    return {type:'panel',source:panel===true?'ObjectIsPanel':'AsPanel'};
   var methods=[['ObjectIsExtrusionBody','extrusion'],['ObjectIsTrajectoryBody','trajectory'],
                ['ObjectIsRotationBody','rotation_body'],['ObjectIsImportedMesh','mesh'],
                ['ObjectIsCustomGroove','auxiliary'],['ObjectIsSize3D','auxiliary'],
                ['ObjectIsContour3D','auxiliary'],['ObjectIsLimits','auxiliary']];
   if(typeChecker)for(var i=0;i<methods.length;i++)
    if(nativeFlag(typeChecker,methods[i][0],object)===true)return {type:methods[i][1],source:methods[i][0]};
   // The legacy BAZIS runtime exposes native classes even when the type checker is absent.
   if(nativeInstance(object,typeof TSize3D==='undefined'?null:TSize3D))
    return {type:'auxiliary',source:'instanceof TSize3D'};
   if(nativeInstance(object,typeof TModelLimits==='undefined'?null:TModelLimits))
    return {type:'auxiliary',source:'instanceof TModelLimits'};
   if(nativeFlag(object,'IsTrajectoryBody')===true)
    return {type:'trajectory',source:'IsTrajectoryBody'};
   if(nativeInstance(object,typeof T2DTrajectoryBody==='undefined'?null:T2DTrajectoryBody))
    return {type:'trajectory',source:'instanceof T2DTrajectoryBody'};
   if(nativeFlag(object,'IsExtrusionBody')===true)
    return {type:'extrusion',source:'IsExtrusionBody'};
   if(nativeInstance(object,typeof TExtrusionBody==='undefined'?null:TExtrusionBody))
    return {type:'extrusion',source:'instanceof TExtrusionBody'};
   if(composite===false)return {type:'assembly',source:'IsFastener=false'};
   if(purchased===false&&fastener===false&&(
      nativeFlag(typeChecker,'ObjectIsBlock',object)===true||
      nativeFlag(typeChecker,'ObjectIsStructObject',object)===true||
      nativeFlag(typeChecker,'ObjectIsLayer',object)===true))
    return {type:'assembly',source:'objectTypeChecker'};
   if(panel===false||cast===null)return {type:'non_panel',source:panel===false?'ObjectIsPanel=false':'AsPanel=null'};
   return {type:'unknown',source:'no_confirmed_type'};
  }
  // A composite fitting without its own article is only a group (BAZIS also writes it to XML as
  // a plain block). When it holds plates, read what is inside: plates stay plates, bought items hardware.
  function isPlateGroup(object,info){
   function grouping(o,type){
    return type==='assembly'||(type==='composite_fastener'&&!/\r\s*\S/.test(text(get(o,'Name'))));
   }
   if(info.type!=='composite_fastener'||!grouping(object,info.type))return false;
   var todo=[object],visitedGroup=new WeakSet(),steps=0;
   while(todo.length){
    var o=todo.pop();
    if(!o||typeof o!=='object'||visitedGroup.has(o))continue;
    visitedGroup.add(o);
    if(++steps>10000)return false;
    var type=o===object?info.type:nativeType(o).type;
    if(type==='panel')return true;
    if(!grouping(o,type))continue;
    var count=get(o,'Count'),list=get(o,'Objects')||o;
    if(typeof count!=='number'||!(count>0)||count>10000)continue;
    for(var i=0;i<count;i++)todo.push(get(list,i));
   }
   return false;
  }
  function realUid(uid){
   return (typeof uid==='number'&&Number.isSafeInteger(uid)&&uid>0)||
          (typeof uid==='string'&&/^0*[1-9][0-9]*$/.test(uid.trim()));
  }
  function plateDecision(info,bounds,uid,owner,panelHint){
   if(info.type!=='panel'){
    if(info.type==='unknown'&&!(owner&&owner.kind==='protected'))
     return {status:'ambiguous',reason:bounds||panelHint?'panel_like_without_native_type':'no_native_panel_evidence'};
    return {status:'excluded',reason:info.type==='unknown'?'geometry_in_atomic_object':'native_non_panel'};
   }
   if(owner&&owner.kind==='protected')return {status:'excluded',reason:'panel_geometry_in_atomic_object'};
   if(owner)return {status:'ambiguous',reason:'panel_with_unconfirmed_owner'};
   if(!realUid(uid))return {status:'ambiguous',reason:'missing_panel_uid'};
   if(!bounds)return {status:'ambiguous',reason:'invalid_panel_dimensions'};
   return {status:'admitted',reason:'confirmed_native_panel'};
  }
  function childOwner(info,current,record,container){
   if(current&&current.kind==='protected')return current;
   if(info.type==='purchased'||info.type==='composite_fastener'||info.type==='fastener')
    return {kind:'protected',uid:record.uid,path:record.path,type:info.type};
   if(current)return current;
   if(container&&(info.type==='unknown'||info.type==='non_panel')&&record.parent_path!==null)
    return {kind:'uncertain',uid:record.uid,path:record.path,type:info.type};
   return null;
  }
  var panelInventory={schema:1,objects:[],issues:[],complete:true},inventoryUid=Object.create(null);
  function inventoryIssue(path,reason){
   panelInventory.complete=false;
   panelInventory.issues.push({path:path,reason:reason});
  }
  function inventoryEntry(object,info,item,dimensions,panelHint){
   var uid=get(object,'UID'),designation=text(get(object,'Designation'));
   var decision=plateDecision(info,dimensions,uid,item.owner,panelHint);
   var row={uid:realUid(uid)?uid:null,path:item.path,parent_path:item.parentPath,
            parent_uid:realUid(item.parentUid)?item.parentUid:null,protected_ancestor:item.owner||null,
            native_type:info.type,type_source:info.source,
            assembly_unit:get(object,'IsAssemblyUnit')===true,designation:designation,
            name:text(get(object,'Name')),material:text(get(object,'MaterialName')),status:decision.status,reason:decision.reason};
   if(info.type==='panel'){
    row.missing_metadata=[];
    if(!row.designation.trim())row.missing_metadata.push('designation');
    if(!row.name.trim())row.missing_metadata.push('name');
    if(!row.material.trim())row.missing_metadata.push('material');
   }
   if(row.reason==='panel_geometry_in_atomic_object'&&designation&&
      Object.prototype.hasOwnProperty.call(nativeXml.geometry||{},designation)){
    // A code is not proof of object identity or independent procurement.
    row.xml_code_overlap=true;
   }
   if(row.uid===null){if(row.parent_path!==null)inventoryIssue(row.path,'missing_uid');}
   else {
    var key=String(row.uid).trim().replace(/^0+/,'');
    if(inventoryUid[key]){
     inventoryIssue(row.path,'duplicate_uid:'+inventoryUid[key]);
     if(row.status==='admitted'){row.status='ambiguous';row.reason='duplicate_panel_uid';}
    }else inventoryUid[key]=row.path;
   }
   if(row.status==='ambiguous')inventoryIssue(row.path,row.reason);
   panelInventory.objects.push(row);
   return row;
  }
  function inventoryChildren(object,info,row,owner,limit){
   var count=get(object,'Count'),listFlag=get(object,'List'),containerObject=object;
   var container=info.type==='assembly'||info.type==='purchased'||info.type==='composite_fastener'||
                 listFlag===true||(typeof count==='number'&&count>0)||row.parent_path===null;
   var terminal=info.type==='panel'||info.type==='auxiliary'||info.type==='extrusion'||
                info.type==='trajectory'||info.type==='fastener'||info.type==='rotation_body'||info.type==='mesh';
   // AsList is also exposed as a method on legacy terminal objects.
   var cast;
   if((container&&(count===undefined||count===null))||(!container&&!terminal&&listFlag!==false)){
    try{
     cast=get(object,'AsList');
     if(typeof cast==='function')cast=cast.call(object);
    }catch(error){cast=null;}
    if(cast&&typeof cast==='object'){
     container=true;
     if(count===undefined||count===null){
      containerObject=cast;
      count=get(cast,'Count');
     }
    }
   }
   if(!container){row.child_enumeration='terminal';return [];}
   row.child_enumeration='container';
   if(typeof count!=='number'||!isFinite(count)||Math.floor(count)!==count||count<0||count>limit){
    inventoryIssue(row.path,'child_count_unreadable_or_limit');return [];
   }
   row.child_count=count;
   var list=get(containerObject,'Objects');
   var context=childOwner(info,owner,row,count>0),children=[];
   for(var i=count-1;i>=0;i--){
    var path=row.path+'/'+i,child=get(list||containerObject,i);
    if(!child||typeof child!=='object'){inventoryIssue(path,'child_unreadable');continue;}
    children.push({o:child,path:path,parentPath:row.path,parentUid:row.uid,owner:context});
   }
   return children;
  }
  var nodes=[],panels=[],hardware=[],nativeProfileCut=[],profileGeometry=[],profileGeometryIssues=[],panelRefs=[],articleByUid=Object.create(null),seen=new WeakSet(),stack=[{o:Model,parent:null,ancestors:[],hidden:false,path:"model",parentPath:null,parentUid:null,owner:null}],visited=0;
  function isStandaloneNativeLine(object,w,h,t){
   // An unknown object is excluded only with positive native line evidence
   // and no contradictory manufacturing metadata or container/surface data.
   if(w!=null||h!=null||positive(t))return false;
   try{
    if(object.IsAssemblyUnit===true||text(object.MaterialName).trim()||text(object.Designation).trim()||
       (object.Count!=null&&object.Count!==0)||(object.TriListsCount!=null&&object.TriListsCount!==0)||
       object.EdgesCount!==1)return false;
    var edge=object.Edges[0];
    return edge.Count===2&&nativeEdges(object).length===1;
   }catch(error){return false;}
  }
  function inventoryObject(object,item,w,h,t){
   var started=Date.now();
   try{
    var info=item.parentPath===null?{type:'model',source:'Model'}:nativeType(object);
    if(info.type==='unknown'&&isStandaloneNativeLine(object,w,h,t))
     info={type:'auxiliary',source:'standalone_native_segment'};
    if(!item.owner&&isPlateGroup(object,info))info={type:'assembly',source:'IsFastener=true, group with plates'};
    return {info:info,row:inventoryEntry(object,info,item,positive(w)&&positive(h)&&positive(t),w!==undefined||h!==undefined)};
   }finally{record('inventariere_clasificare_ms',started);}
  }
  function inventoriedChildren(object,info,row,owner,limit){
   var started=Date.now();
   try{return inventoryChildren(object,info,row,owner,limit);}
   finally{record('inventariere_clasificare_ms',started);}
  }
  function isIndependentProfile(info,item){
   return (info.type==='extrusion'||info.type==='trajectory')&&!item.owner;
  }
  function cutProperty(object,key){
   if(object==null)return {status:'absent'};
   try{
    var value=object[key];
    if(value===undefined)return {status:key in object?'inaccessible':'absent'};
    return value===null?{status:'inaccessible'}:{status:'read',value:value};
   }catch(error){return {status:'inaccessible',error:text(error.message||error)};}
  }
  function cutCollection(object,key){
   var list=cutProperty(object,key);
   if(list.status!=='read')return list;
   var count=cutProperty(list.value,'Count');
   if(count.status==='read'&&Number.isSafeInteger(count.value)&&count.value>=0)
    return {status:count.value===0?'empty':'nonempty',count:count.value};
   return {status:'inaccessible',count_status:count.status,error:count.error};
  }
  function readNativeProfileCut(object,row){
   var sourceProperty=cutProperty(object,'Source'),source=sourceProperty.value;
   var separate=sourceProperty.status==='read'&&source!==object;
   function collections(key){
    return {object:cutCollection(object,key),source:separate?cutCollection(source,key):
      {status:source===object?'same_object':sourceProperty.status}};
   }
   function lengthMeasurement(target){
    var method=cutProperty(target,'GetRealLength');
    if(method.status!=='read')return method;
    try{
     var value=target.GetRealLength();
     return positive(value)?{status:'read',mm:value}:{status:'inaccessible',reason:'invalid_length'};
    }catch(error){return {status:'inaccessible',error:text(error.message||error)};}
   }
   var clips=collections('ClipPlanes'),clipSource='object';
   if(clips.object.count===undefined&&clips.source.count!==undefined)clipSource='source';
   if(clips.object.status==='nonempty'||clips.source.status==='nonempty')
    clipSource=clips.object.status==='nonempty'?'object':'source';
   var clipCount=clips[clipSource].count;
   var operations={},terminalOperation=false;
   ['Cuts','Operations','Machining'].forEach(function(key){
    var pair=collections(key);
    operations[key]=pair;
    [pair.object,pair.source].forEach(function(entry){
     if(entry.status==='nonempty')terminalOperation=true;
     else if(entry.status==='inaccessible'&&terminalOperation===false)terminalOperation=null;
    });
   });
   var length={status:'not_applicable'},lengthSource=null;
   if(row.native_type==='trajectory'){
    length=lengthMeasurement(object);
    lengthSource='object';
    if(length.status!=='read'&&separate){
     var fromSource=lengthMeasurement(source);
     if(fromSource.status==='read'){length=fromSource;lengthSource='source';}
     else length.source_attempt=fromSource;
    }
   }
   var thickness=cutProperty(object,'Thickness'),raw=thickness.value;
   var material=cutProperty(object,'MaterialName');
   var materialRaw=typeof material.value==='string'?material.value:'',parts=materialRaw.split('\r');
   return {uid:row.uid,type:row.native_type,mark:row.designation.trim(),
     article:parts.slice(1).join('\r').trim(),material:parts[0].trim(),material_raw:materialRaw,
     thickness_mm:typeof raw==='number'&&isFinite(raw)?raw:null,
     clip_plane_count:clipCount===undefined?null:clipCount,
     terminal_operation:terminalOperation,real_length_mm:length.mm===undefined?null:length.mm,
     native_cut_evidence:{source_status:source===object?'same_object':sourceProperty.status,
       clip_planes:clips,clip_source:clipCount===undefined?null:clipSource,operations:operations,
       thickness_status:thickness.status,material_status:material.status,
       real_length:length,real_length_source:lengthSource}};
  }
  function scanBatch(){
   try{
   if(Model!==modelAtStart)throw Error('Modelul a fost schimbat in timpul citirii. Reluati exportul.');
   var batchCount=0,batchStart=Date.now();
  while(stack.length&&batchCount++<20&&Date.now()-batchStart<60){
   var item=stack.pop(),o=item.o;if(!o||seen.has(o)){inventoryIssue(item.path,"object_revisited_or_missing");continue;}if(scope.selectedOnly && !scope.includes(o,item.selectedParent))continue;seen.add(o);
   if(++visited>100000){inventoryIssue(item.path,'global_object_limit');stack.length=0;break;}
   if(visited%100===0)progress('Citire: '+visited+' obiecte; '+panels.length+' placi; '+hardware.length+' articole de feronerie');
   var id='p'+visited,name=text(get(o,'Name')),hidden=item.hidden||get(o,'Visible')===false;
   var technicalMaterial=text(get(o,'MaterialName')),material=technicalMaterial.split('\r')[0],w=get(o,'ContourWidth'),h=get(o,'ContourHeight'),t=get(o,'Thickness');
   var isPanel=positive(w)&&positive(h)&&positive(t),count=get(o,'Count');
   var result=inventoryObject(o,item,w,h,t),info=result.info,row=result.row;
   var composite=info.type==='composite_fastener';
   var independentProfile=isIndependentProfile(info,item);
   if(independentProfile){
    var cutStart=Date.now();
    nativeProfileCut.push(readNativeProfileCut(o,row));
    record('extragere_debitare_profile_ms',cutStart);
   }
   if(independentProfile&&!hidden){
    var profileStart=Date.now(),edges=nativeEdges(o);
    if(edges.length){
     var faces=nativeProfileFaces(o);
     if(!faces.length){
      profileGeometryIssues.push({uid:row.uid,path:row.path,reason:'native_faces_unavailable'});
      progress('Suprafete native indisponibile pentru UID '+row.uid+' | '+row.path);
     }
     profileGeometry.push({id:id,uid:row.uid,kind:'profile_geometry',native_type:info.type,
                          name:name,designation:row.designation,parent:item.parent,ancestors:item.ancestors,
                          frame:objectFrame(o),edges:edges,native_faces:faces});
    }else{
     profileGeometryIssues.push({uid:row.uid,path:row.path,reason:'native_edges_unavailable'});
     progress('Geometrie profil indisponibila pentru UID '+row.uid+' | '+row.path);
    }
    record('geometrie_profile_ms',profileStart);
   }
   var hole=/^(gaur|g\u0103ur|hole\b|linie de|caset\u0103 de)/i.test(name);
   var article=!isPanel&&!hole&&(/\r\s*\S/.test(name)||(!count&&/surub|\u0219urub|diblu|balama|glisier|picior|clem|m\u00e2ner|maner|suport|t\u0103lpici|talpici/i.test(name)));
   if(composite||(!independentProfile&&article&&info.type!=='panel'&&!(info.type==='assembly'&&count!==0))){
    progress('Feronerie '+visited+': '+name.replace(/\r/g,' | ')+' - identificare pentru gaurire');
    var hardwareStart=Date.now();
    var b=validBounds(o),geometry=hardwareGeometry(o),connected=[];
    record('geometrie_feronerie_ms',hardwareStart);
    // Do not search the entire model for every fitting. Receiving panels are
    // assigned once below by native NewHoleDrilling, using Body/Fastener UIDs.
    hardware.push({id:id,uid:get(o,'UID'),parent:item.parent,ancestors:item.ancestors,name:name,article:name.indexOf('\r')>=0?name.split('\r').slice(1).join(' ').trim():'',designation:text(get(o,'Designation')),hidden:false,source_hidden:hidden,bounds:b||{min:null,max:null},edges:geometry.edges,approximate_components:geometry.approximate_components,native_edge_components:geometry.native_edge_components,insertion_axis:geometry.insertion_axis,connected_panel_uids:connected});
    var articleRecord=hardware[hardware.length-1],membersSeen=new WeakSet(),membersCount=1;
    membersSeen.add(o);
    if(row.uid!==null)articleByUid[String(row.uid)]=articleRecord;
    var ownership=childOwner(info,item.owner,row,count>0);
    if(!ownership&&count>0)ownership={kind:'uncertain',uid:row.uid,path:row.path,type:info.type};
    var memberStack=inventoriedChildren(o,info,row,ownership,9999);
    while(memberStack.length){
     var memberItem=memberStack.pop(),member=memberItem.o;
     if(membersSeen.has(member)){inventoryIssue(memberItem.path,'object_revisited_or_missing');continue;}
     membersSeen.add(member);
     if(++membersCount>10000){inventoryIssue(memberItem.path,'fitting_member_limit');break;}
     if(!memberItem.owner)memberItem.owner={kind:'uncertain',uid:row.uid,path:row.path,type:info.type};
     var memberResult=inventoryObject(member,memberItem,get(member,'ContourWidth'),get(member,'ContourHeight'),get(member,'Thickness'));
     var memberInfo=memberResult.info,memberRow=memberResult.row;
     if(memberRow.uid!==null)articleByUid[String(memberRow.uid)]=articleRecord;
     inventoriedChildren(member,memberInfo,memberRow,memberItem.owner,9999).forEach(function(child){memberStack.push(child);});
    }
    continue;
   }
   nodes.push({id:id,parent:item.parent,name:name,designation:text(get(o,'Designation')),frame:objectFrame(o)});
   if(row.status==='admitted'){
    progress('Placa '+visited+': '+text(get(o,'Designation'))+' | '+name);
    var panelStart=Date.now();
    var p={id:id,uid:get(o,'UID'),parent:item.parent,ancestors:item.ancestors,name:name,designation:text(get(o,'Designation')),material:material,technical_material:technicalMaterial,width:w,height:h,thickness:t,frame:objectFrame(o),bounds:{min:vec(get(o,'GabMin')),max:vec(get(o,'GabMax'))},edges:[],warnings:[],machining:null};
    var machiningStart=Date.now();
    p.machining=panelMachining(o);
    record('prelucrari_native_ms',machiningStart);
    var contour=get(o,'Contour'),n=get(contour,'Count'),objects=get(contour,'Objects');
    p.native_contour=readContour(contour,0);
    p.local_bounds={min:point2(get(contour,'Min')),max:point2(get(contour,'Max'))};
    p.z_limits=scalarFields(o,['LowZ','HighZ','ZThickness','FrontFace']);
    p.dimension_properties=scalarFields(o,['Bent']);
    p.contour_tree=readContourTree(get(o,'Contours'),0,[]);
    p.appearance={properties:scalarFields(o,['TextureOrientation','TextureAngle','FrontFace']),orientation_enum:{}};
    var grainEnum=typeof TextureOrientation!=='undefined'?TextureOrientation:null;
    ['None','Horizontal','Vertical'].forEach(function(key){var value=get(grainEnum,key);if(typeof value==='number'||typeof value==='string'){p.appearance.orientation_enum[key]=value;if(value===get(o,'TextureOrientation'))p.appearance.orientation_name=key;}});

    if(typeof get(o,'ToGlobal')!=='function')throw Error('ToGlobal indisponibil pentru '+name);
    function globalPoint(q,z){return vec(o.ToGlobal(NewVector(q.x,q.y,z)));}
    if(typeof n==='number'&&n>0&&n<10000){
     for(var e=0;e<n;e++){
      var elem=get(objects||contour,e);
      if(elem&&typeof elem.IsLine==='function'&&elem.IsLine()){
       var line=elem.AsLine(),a=line.Pos1,b=line.Pos2;
       var a0=globalPoint(a,0),b0=globalPoint(b,0),a1=globalPoint(a,t),b1=globalPoint(b,t);
       if(!a0||!b0||!a1||!b1)throw Error('Coordonate invalide: '+name);
       p.edges.push([a0,b0],[a1,b1],[a0,a1]);
      }else p.warnings.push('Contur cu arce: reprezentare prin gabarit.');
     }
    }
    if(p.warnings.length||!p.edges.length){p.edges=[];p.warnings=['Reprezentare prin gabarit, conturul nu este redat integral.'];}
    var panelEdges=nativeEdges(o);
    if(panelEdges.length){p.edges=panelEdges;p.geometry_source='BAZIS Edges.GVertices';p.warnings=[];}
    else p.geometry_source=p.edges.length?'BAZIS contour extrusion':'bounding box';
    // Preserve machining parameters as data. Do not invent 3D grooves from
    // parameter names or assume every section follows the same convention.
    if(p.machining.cuts.length&&!panelEdges.length)p.warnings.push('Frezari citite ca parametri BAZIS; forma 3D a prelucrarilor nu este confirmata.');
    if(!p.bounds.min||!p.bounds.max)throw Error('Gabarit indisponibil: '+name);
    // Cuts are not safely serialized yet. Keep those boards as individual steps.
    var bandStart=Date.now();
    var cutCount=get(get(o,'Cuts'),'Count'),butts=get(o,'Butts'),buttCount=get(butts,'Count');
    p.duplicate_signature=null;
    if(cutCount===0&&typeof buttCount==='number'&&buttCount>=0&&buttCount<10000&&!p.warnings.length){
     var bands=[];
     for(var bi=0;bi<buttCount;bi++){
      var band=get(butts,bi);bands.push({element:get(band,'ElemIndex'),material:text(get(band,'Material')),sign:text(get(band,'Sign')),thickness:get(band,'Thickness'),clip:get(band,'ClipPanel')});
     }
     var texture=get(o,'TextureOrientation');
     p.duplicate_signature={bands:bands,cuts:0,texture:typeof texture==='number'||typeof texture==='string'?texture:null};
    }
    // Full native feature snapshot for conservative whole-module equivalence.
    var plastics=get(o,'Plastics'),plasticCount=get(plastics,'Count'),plasticItems=get(plastics,'Plastics')||plastics;
    p.module_comparison={version:1,complete:typeof buttCount==='number'&&buttCount>=0&&buttCount<10000&&typeof plasticCount==='number'&&plasticCount>=0&&plasticCount<1000,bands:[],layers:[],texture:scalarFields(o,['TextureOrientation','TextureAngle','FrontFace'])};
    if(p.module_comparison.complete){
     for(var mb=0;mb<buttCount;mb++){var edgeBand=get(butts,mb);if(!edgeBand){p.module_comparison.complete=false;break;}p.module_comparison.bands.push(scalarFields(edgeBand,['ElemIndex','Material','Sign','Thickness','Width','ClipPanel','Allowance']));}
     for(var ml=0;ml<plasticCount;ml++){var faceLayer=get(plasticItems,ml);if(!faceLayer){p.module_comparison.complete=false;break;}p.module_comparison.layers.push(scalarFields(faceLayer,['Material','Thickness','Side','TextureOrientation','MaterialWidth']));}
    }
    if(p.module_comparison.complete){
     p.module_comparison.bands.forEach(function(b){['ElemIndex','Material','Thickness','Width','ClipPanel'].forEach(function(k){if(typeof b[k]==='undefined')p.module_comparison.complete=false;});});
     p.module_comparison.layers.forEach(function(l){['Material','Thickness','Side','TextureOrientation'].forEach(function(k){if(typeof l[k]==='undefined')p.module_comparison.complete=false;});});
     if(typeof p.module_comparison.texture.TextureOrientation==='undefined')p.module_comparison.complete=false;
    }
    record('canturi_si_semnaturi_comparatie_ms',bandStart);
    record('placi_geometrie_canturi_si_prelucrari_ms',panelStart);
    panels.push(p);
    panelRefs.push({object:o,record:p});
   }
   inventoriedChildren(o,info,row,item.owner,100000).forEach(function(child){
    child.parent=id;child.ancestors=item.ancestors.concat([id]);child.hidden=hidden;child.selectedParent=scope.selectedOnly && scope.inherits(o,item.selectedParent);stack.push(child);
   });
  }
  record('extragere_model_loturi_active_ms',batchStart);
  if(stack.length){timer=setTimeout(scanBatch,20);return;}
  record('extragere_model_timp_total_ms',scanStart);
  panelInventory.counts={admitted:0,excluded:0,ambiguous:0};
  panelInventory.atomic_xml_code_overlaps=0;
  panelInventory.objects.forEach(function(row){
   panelInventory.counts[row.status]++;
   if(row.xml_code_overlap)panelInventory.atomic_xml_code_overlaps++;
  });
  if(panelInventory.atomic_xml_code_overlaps)
   progress('PAIC19-01 | Coincidente informative de cod XML in geometrie atomica: '+panelInventory.atomic_xml_code_overlaps);
  var issueCounts=Object.create(null);
  panelInventory.issues.forEach(function(issue){
   var reason=issue.reason.split(':')[0];issueCounts[reason]=(issueCounts[reason]||0)+1;
  });
  panelInventory.issue_counts=issueCounts;
  Object.keys(issueCounts).forEach(function(reason){progress('PAIC19-01 | '+reason+' | '+issueCounts[reason]);});
  panelInventory.issues.slice(0,20).forEach(function(issue){progress('PAIC19-01 | '+issue.path+' | '+issue.reason);});
  progress('PAIC19-01 | Admise: '+panelInventory.counts.admitted+' | Excluse: '+panelInventory.counts.excluded+
           ' | Ambigue: '+panelInventory.counts.ambiguous+' | Integral: '+panelInventory.complete);
  progress('PAIC19-01 | Inventariere si clasificare: '+(performance.inventariere_clasificare_ms||0)+' ms');
  if(panelInventory.complete!==true||panelInventory.issues.length||panelInventory.counts.ambiguous||
     panelInventory.counts.admitted!==panels.length||!panels.length){
   // The worker retains the job input after a failure. No ready state is published.
   var detail='';
   try{
    fs.writeFileSync(input,JSON.stringify({model:filename,_panel_inventory:panelInventory}),'utf8');
    detail=' Bilant retinut: '+input;
   }catch(error){progress('PAIC19-01 | Bilantul nu a putut fi retinut: '+text(error.message));}
   var first=panelInventory.issues[0];
   var cause=first?first.path+' | '+first.reason:'lipsesc placi confirmate sau totalurile nu corespund';
   throw Error('PAIC19-01: publicarea PDF a fost oprita. Inventar nativ incomplet sau nevalid. '+cause+'.'+detail);
  }
  progress('Citire terminata: '+panels.length+' placi; '+hardware.length+' articole de feronerie');
  progress('Calcul nativ al gaurilor in BAZIS...');
  var drillStart=Date.now();
  var drilling=calculatePanelHoles(panelRefs,articleByUid);
  record('gaurire_nativa_ms',drillStart);
  progress('Calcul gauri terminat: '+(drilling.hole_count||0)+' gauri');
  // Native order metadata, independent of the model filename or folder name.
  var report={schema:1,model:filename,order:order,_panel_inventory:panelInventory,nodes:nodes,panels:panels,hardware:hardware,native_profile_cut:nativeProfileCut,profile_geometry:profileGeometry,profile_geometry_issues:profileGeometryIssues,drilling:drilling,geometry_source:'BAZIS native edges / contour extrusion / NewHoleDrilling global coordinates'};
  if(scope.selectedOnly) report._export_scope='selection';
  else {
   report._native_xml=nativeXml;
   report._xml_scope=nativeXml.scope;
   report._xml_run_id=nativeXml.run_id;
  }
  progress('Pregatire date pentru PDF...');
  var serializationStart=Date.now();
  var serialized=JSON.stringify(report);
  record('serializare_JSON_ms',serializationStart);
  var transferStart=Date.now();
  fs.writeFileSync(input,serialized,'utf8');
  record('scriere_transfer_JSON_ms',transferStart);
  if(!scope.selectedOnly){
  var reconcileStart=Date.now();
  var reviewed=cp.spawnSync(cfg.python,[path.join(assemblyRoot,'native_xml.py'),input,receiptFile,'--finalize'],{encoding:'utf8',windowsHide:true,timeout:600000});
  record('reconciliere_si_confirmare_XML_ms',reconcileStart);
  if(Model!==modelAtStart||get(Model,'SelectionCount')!==selectionCount)throw Error('Modelul sau domeniul activ s-a schimbat in timpul reconcilierii.');
  if(reviewed.status===2){
   nativeDone=true;progress('Confirmarea reviziei XML a fost anulata.');
   fs.writeFileSync(job+'.cancelled','1','utf8');fs.writeFileSync(jobState,'cancelled','utf8');Action.Finish();return;
  }
  if(reviewed.error||reviewed.status!==0)throw Error(reviewed.error||reviewed.stderr||'Reconcilierea XML nu a reusit.');
  var reviewedTiming=JSON.parse(reviewed.stdout||'{}');
  Object.keys(reviewedTiming).forEach(function(stage){performance[stage]=reviewedTiming[stage];});
  var xmlReceipt=JSON.parse(fs.readFileSync(receiptFile,'utf8'));
  var actualTransfer=require('crypto').createHash('sha256').update(fs.readFileSync(input)).digest('hex');
  if(xmlReceipt.schema!==1||xmlReceipt.eligible!==true||xmlReceipt.reconciliation.eligible!==true||
     (xmlReceipt.confirmation_required!==false||xmlReceipt.manual_confirmation!=='not_requested'||xmlReceipt.native_revision!=='generated_in_run')||xmlReceipt.scope!==nativeXml.scope||
     xmlReceipt.run_id!==nativeXml.run_id||xmlReceipt.xml_sha256!==nativeXml.xml_sha256||
     xmlReceipt.input_sha256!==actualTransfer)throw Error('Recipisa XML nu corespunde transferului.');
  progress('XML generat in aceasta rulare si reconciliat. Dovezile tehnologice incomplete sunt consemnate.');

  }
  record('BAZIS_total_ms',scriptStart);
  try{
   performance.octeti_transfer_JSON=fs.statSync(input).size;
   fs.writeFileSync(job+'.performance',JSON.stringify(performance),'utf8');
  }
  catch(error){progress('PAIC-13 | Masuratorile BAZIS nu au putut fi salvate: '+text(error.message));}
  progress('Date pregatite. Generarea PDF continua in terminal; BAZIS poate fi folosit.');
  fs.writeFileSync(jobState,'ready','utf8');
  nativeDone=true;Action.Finish();
   }catch(e){nativeDone=true;reportError(e);try{Action.Finish();}catch(ignore){}}
  }
  if(!Action||typeof Action.Continue!=='function'||typeof Action.Finish!=='function'||typeof setTimeout!=='function')throw Error('Citirea pe loturi necesita Action.Continue/Finish si temporizator BAZIS.');
  Action.OnFinish=function(){
   if(timer!==null)clearTimeout(timer);
   if(!nativeDone){nativeDone=true;progress('Citire oprita in BAZIS.');fs.writeFileSync(job+'.cancelled','1','utf8');fs.writeFileSync(jobState,'cancelled','utf8');}
  };
  Action.Continue();timer=setTimeout(scanBatch,20);
 }catch(e){
  reportError(e);
 }
 function reportError(e){
  try{progress('EROARE BAZIS: '+text(e.message||e));if(jobState)fs.writeFileSync(jobState,'error','utf8');}catch(ignore){}
  alert('Export cote nereusit: '+text(e.message||e));
 }
}());
