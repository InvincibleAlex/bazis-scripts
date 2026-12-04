/* Export Wireframe / Cadru \u2014 independent WF-06.5 native validation.
 * Node CLI: node "Export Wireframe - Cadru.js" capture.json output.pdf
 * BAZIS: select the sheets and destination before read-only capture.
 */
(function () {
    'use strict';
    var fs=require('fs'), path=require('path'), os=require('os'), cp=require('child_process');
    var crypto=require('crypto'), output=null, filename=null, nativeStage='ini\u021bializare', pictureAttempts=[];
    var native=typeof Model!=='undefined';
    var runId=process.pid+'-'+Date.now().toString(36)+'-'+crypto.randomBytes(8).toString('hex');
    var startupLog=path.join(os.tmpdir(),'PAIC-Wireframe-startup-'+runId+'.log');
    var consoleStarted=false, handedOff=false, exportStart=0, sourceContract=null;
    function progress(message) { trace('PROGRES '+message); }
    function trace(step, reset) {
        if(!native) return;
        try {
            fs.writeFileSync(startupLog,new Date().toISOString()+' JS '+step+'\r\n',
                             {encoding:'utf8',flag:reset?'w':'a'});
        } catch(ignored) {}
    }
    try {
    trace('intrare lansator',true);
    var commonRoot=process.env.PAIC_ROOT || path.resolve(typeof __dirname==='string'?__dirname:'.','..');
    var beside=typeof __dirname==='string' && path.resolve(__dirname,'Export Wireframe - Cadru');
    var choices=[process.env.PAIC_WF_ROOT,beside,path.join(commonRoot,'Scripts','Export Wireframe - Cadru')];
    var root=choices.filter(Boolean).map(function(candidate){return path.resolve(candidate);}).filter(function(candidate){
        return fs.existsSync(path.join(candidate,'render_wireframe.py'));
    })[0];
    var python=process.env.PAIC_WF_PYTHON || (root && path.join(root,'runtime','python','python.exe'));
    var audit=native && process.env.PAIC_WF_CAPTURE_ONLY;
    if(!root || (!audit && !python)) throw Error('Configureaz\u0103 c\u0103ile PAIC_WF_ROOT (BAZIS) \u0219i PAIC_WF_PYTHON.');
    trace('pachet rezolvat');

    function run(args) {
        trace('pornire Python');
        var env=Object.assign({},process.env,{PYTHONIOENCODING:'utf-8'});
        if(consoleStarted){
            env.PAIC_WF_PROGRESS=startupLog;
            env.PAIC_WF_EXPORT_START_MS=String(exportStart);
        }
        var options={encoding:'utf8',windowsHide:true,env:env,cwd:native?os.tmpdir():process.cwd(),
                     timeout:args[0]==='--inspect-picture'?60000:15*60000};
        var result,stdout,stderr,outputFd,errorFd;
        var outputLog=startupLog+'.python.stdout', errorLog=startupLog+'.python.stderr';
        try {
            if(native){
                outputFd=fs.openSync(outputLog,'wx');
                errorFd=fs.openSync(errorLog,'wx');
                options.stdio=['ignore',outputFd,errorFd];
            }
            result=cp.spawnSync(python,['-X','utf8','-B',path.join(root,'render_wireframe.py')].concat(args),options);
            stdout=native?fs.readFileSync(outputLog,'utf8'):result.stdout;
            stderr=native?fs.readFileSync(errorLog,'utf8'):result.stderr;
        } finally {
            if(outputFd!==undefined){fs.closeSync(outputFd);fs.unlinkSync(outputLog);}
            if(errorFd!==undefined){fs.closeSync(errorFd);fs.unlinkSync(errorLog);}
        }
        if(result.error || result.status!==0) throw Error(stderr || result.error || 'Rendererul a e\u0219uat.');
        trace('Python terminat');
        return stdout;
    }
    if(!native){
        process.stdout.write(run(process.argv.slice(2)));
        return;
    }

    function choose(filename, pictureMode) {
        var script=fs.readFileSync(path.join(root,'select_export.ps1'),'utf8').replace(/^\uFEFF/,'');
        var encoded=Buffer.from(filename,'utf8').toString('base64');
        var log64=Buffer.from(startupLog,'utf8').toString('base64');
        trace('pornire PowerShell STA');
        var raw=cp.execFileSync('powershell.exe',['-NoProfile','-STA','-EncodedCommand',
            Buffer.from("$env:PAIC_WF_MODEL64='"+encoded+"';$env:PAIC_WF_LOG64='"+log64+"';$env:PAIC_WF_PICTURE_ONLY='"+(pictureMode||'0')+
                        "';\n"+script,'utf16le').toString('base64')],
            {encoding:'utf8',windowsHide:true,timeout:120000}).trim();
        trace(raw?'dialog confirmat':'dialog anulat');
        return raw ? JSON.parse(Buffer.from(raw,'base64').toString('utf8')) : null;
    }
    function startConsole() {
        var consolePath=path.join(root,'progress_console.ps1');
        if(!fs.existsSync(consolePath)) throw Error('Lipseste consola: '+consolePath);
        var script64=Buffer.from(consolePath,'utf8').toString('base64');
        var log64=Buffer.from(startupLog,'utf8').toString('base64');
        var invoke="$env:PAIC_WF_LOG64='"+log64+"'; $p=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('"+script64+"')); try { & ([ScriptBlock]::Create([IO.File]::ReadAllText($p))) } catch { $log=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($env:PAIC_WF_LOG64)); [IO.File]::AppendAllText($log,('Console error: '+$_.Exception.Message+[Environment]::NewLine)); Write-Host $_ -ForegroundColor Red; Start-Sleep -Seconds 30 }";
        var command=Buffer.from(invoke,'utf16le').toString('base64');
        var launch="$ErrorActionPreference='Stop'; Start-Process -FilePath 'powershell.exe' "+
            "-ArgumentList @('-NoProfile','-EncodedCommand','"+command+"') -WindowStyle Normal";
        cp.execFileSync('powershell.exe',['-NoProfile','-EncodedCommand',Buffer.from(launch,'utf16le').toString('base64')],
                        {stdio:'ignore',windowsHide:true,timeout:5000});
        consoleStarted=true;
    }
    filename=typeof ModelFilename==='string' ? ModelFilename : Action.ModelFilename;
    trace('referin\u021b\u0103 model citit\u0103');
    if(!filename || !fs.existsSync(filename)) throw Error('Deschide\u021bi un model salvat.');
    var modelAtStart=Model;
    var startedDialog=Date.now();
    var selection=audit ? null : choose(filename);
    var dialogMs=Date.now()-startedDialog;
    if(!audit && !selection) return;
    output=selection && selection.output;
    var sheets=selection && selection.sheets;
    if(!Array.isArray(sheets) || !sheets.length || sheets.length>3 ||
        sheets.some(function(sheet,index){return (sheet!=='01' && sheet!=='02' && sheet!=='03') ||
            (index>0 && sheet<=sheets[index-1]);})) sheets=null;
    if(!audit && (!sheets || typeof output!=='string' || !path.isAbsolute(output) || !/\.pdf$/i.test(output)))
        throw Error('Selec\u021bie sau destina\u021bie PDF invalid\u0103.');
    if(!audit && (fs.existsSync(output) || fs.existsSync(output+'.wf.json')))
        throw Error('Destina\u021bia exist\u0103 deja. Alege\u021bi un nume PDF nou.');
    if(!audit) {
        if(typeof Action==='undefined' || typeof Action.Finish!=='function')
            throw Error('Action.Finish indisponibil pentru exportul nativ.');
        exportStart=Date.now();
        progress('Ini\u021bializarea exportului');
        startConsole();
        progress('Colectarea geometriei native');
    }
    trace('\u00eenc\u0103rcare modul suprafe\u021be');
    var surfaces=require(path.join(root,'native_surface.cjs'));
    trace('modul suprafe\u021be \u00eenc\u0103rcat');
    nativeStage='captur\u0103 nativ\u0103';
    var modelHash=crypto.createHash('sha256').update(fs.readFileSync(filename)).digest('hex');
    var checker=typeof objectTypeChecker==='undefined' ? null : objectTypeChecker;
    function is(method,obj) {
        return checker && typeof checker[method]==='function' && checker[method](obj)===true;
    }
    function instance(obj, type) { return type && obj instanceof type; }
    function auxiliary(obj) {
        return instance(obj,typeof TModelLimits==='undefined'?null:TModelLimits) ||
            is('ObjectIsLimits',obj) || is('ObjectIsSize3D',obj) || is('ObjectIsContour3D',obj);
    }
    function role(obj) {
        if(auxiliary(obj)) return 'auxiliary';
        if(is('ObjectIsFurnAsm',obj) || is('ObjectIsFastener',obj) ||
            instance(obj,typeof TFurnAsm==='undefined'?null:TFurnAsm) ||
            instance(obj,typeof TFastener==='undefined'?null:TFastener) ||
            (typeof obj.IsFastener==='function' && obj.IsFastener()===true)) return 'hardware';
        if(is('ObjectIsPanel',obj) || obj.AsPanel) return 'panel';
        if(is('ObjectIsImportedMesh',obj)) return 'solid';
        if(is('ObjectIsExtrusionBody',obj) || is('ObjectIsTrajectoryBody',obj) || is('ObjectIsRotationBody',obj) ||
            instance(obj,typeof TExtrusionBody==='undefined'?null:TExtrusionBody) ||
            instance(obj,typeof T2DTrajectoryBody==='undefined'?null:T2DTrajectoryBody)) return 'profile';
        if(is('ObjectIsBlock',obj) || is('ObjectIsLayer',obj) || is('ObjectIsStructObject',obj) ||
            (typeof obj.IsFastener==='function' && obj.IsFastener()===false)) return 'assembly';
        throw Error('Tip nativ neconfirmat, UID '+obj.UID);
    }
    function vector(v) {
        var xyz=[v.x,v.y,v.z];
        if(!xyz.every(function(n){return typeof n==='number' && isFinite(n);})) throw Error('Coordonate native invalide.');
        return xyz;
    }
    function frame(obj) {
        if(typeof obj.ToGlobal!=='function') return null;
        var origin=vector(obj.ToGlobal(NewVector(0,0,0)));
        var axes=[[1,0,0],[0,1,0],[0,0,1]].map(function(v){
            var p=vector(obj.ToGlobal(NewVector(v[0],v[1],v[2])));
            return p.map(function(n,i){return n-origin[i];});
        });
        return {origin:origin,axes:axes};
    }
    function edges(obj, allowEmpty) {
        var out=[], refs=[], count=obj.EdgesCount;
        if(allowEmpty && (count==null || count===0)) return {segments:out,refs:refs};
        if(!Number.isInteger(count) || count<1 || count>20000) throw Error('Muchii native indisponibile, UID '+obj.UID);
        for(var i=0;i<count;i++){
            var edge=obj.Edges[i],n=edge.Count,a=null;
            if(!Number.isInteger(n) || n<0 || n>20000) throw Error('Muchie nativ\u0103 invalid\u0103.');
            for(var j=0;j<n;j++){
                var b=vector(edge.GVertices[j]);
                if(a && a.some(function(v,k){return v!==b[k];})){
                    out.push([a,b]);
                    refs.push([i,j-1,j]);
                }
                a=b;
                if(out.length>100000) throw Error('Limit\u0103 de captur\u0103 muchii.');
            }
        }
        return {segments:out,refs:refs};
    }
    function hardwareEdges(root) {
        var pending=[root], visited=new WeakSet(), segments=[], refs=[], carriers=[], nextIndex=0, traversed=0;
        while(pending.length){
            var obj=pending.pop();
            if(!obj || visited.has(obj)) throw Error('Ierarhie feronerie invalid\u0103, UID '+root.UID);
            visited.add(obj);
            if(++traversed>10000) throw Error('Limit\u0103 de ierarhie feronerie, UID '+root.UID);
            if(auxiliary(obj) || obj.Visible===false) continue;
            var wire=edges(obj,true);
            if(wire.segments.length){
                var first=nextIndex;
                for(var i=0;i<wire.segments.length;i++){
                    var ref=wire.refs[i];
                    segments.push(wire.segments[i]);
                    refs.push([first+ref[0],ref[1],ref[2]]);
                }
                nextIndex+=obj.EdgesCount;
                carriers.push({uid:obj.UID,first_edge:first,edge_count:obj.EdgesCount,
                               segment_count:wire.segments.length});
                if(segments.length>100000) throw Error('Limit\u0103 de captur\u0103 feronerie, UID '+root.UID);
                continue;
            }
            var count=obj.Count;
            if(!Number.isInteger(count) || count<1 || count>10000)
                throw Error('Muchii native indisponibile, UID '+obj.UID+' (feronerie UID '+root.UID+')');
            var list=obj.Objects||obj;
            for(var j=count-1;j>=0;j--) pending.push(list[j]);
        }
        if(!segments.length) throw Error('Feronerie f\u0103r\u0103 geometrie nativ\u0103 eligibil\u0103, UID '+root.UID);
        return {segments:segments,refs:refs,carriers:carriers};
    }
    function hardwareInventory(root) {
        // Use the same native child collection as Export Cote. Drawing carriers
        // and commercial components have different traversal boundaries.
        var nodes=[], stack=[{object:root,parent:null}], visited=new WeakSet();
        while(stack.length){
            var next=stack.pop(), object=next.object;
            if(!object || visited.has(object) || nodes.length>=10000)
                return {nodes:nodes,state:'incomplete_hierarchy'};
            visited.add(object);
            var index=nodes.length, row={parent:next.parent};
            nodes.push(row);
            try {
                row.uid=object.UID;
                row.name=String(object.Name||'');
                row.auxiliary=auxiliary(object);
                if(row.auxiliary) continue;
                try { row.designation=String(object.Designation||''); }
                catch (error) { row.designation_error=String(error.message||error); }
                try { row.material=String(object.MaterialName||''); }
                catch (error) { row.material_error=String(error.message||error); }
                try { row.edges=object.EdgesCount; }
                catch (error) { row.edges_error=String(error.message||error); }
                row.fastener=is('ObjectIsFastener',object) ||
                    (typeof object.IsFastener==='function' && object.IsFastener()===true);
                var count=object.Count;
                if(count==null){
                    if(!Number.isInteger(row.edges) || row.edges<=0) row.issue='child_count_unavailable';
                    continue;
                }
                if(!Number.isInteger(count) || count<0 || count>10000){
                    row.issue='child_count_invalid';
                    continue;
                }
                if(count===0) continue;
                var list=object.Objects||object;
                row.children=count;
                for(var j=count-1;j>=0;j--) stack.push({object:list[j],parent:index});
            } catch(error) {
                row.issue=String(error.message||error);
            }
        }
        return {nodes:nodes,state:'read'};
    }
    var captureStart=Date.now(), surfaceMs=0, appearanceMs=0, objects=[], pending=[{object:Model,parent:null,visible:true}];
    while(pending.length){
        var next=pending.pop(),obj=next.object;
        if(objects.length>=100000 || !obj) throw Error('Inventar nativ incomplet.');
        var kind=next.parent===null?'assembly':role(obj);
        var item={id:String(objects.length+1),parent:next.parent,role:kind,
                  visible:next.visible && obj.Visible!==false};
        if(next.parent!==null){
            var uid=obj.UID;
            if(typeof uid==='number' && isFinite(uid) && uid>0) item.uid=String(uid);
            item.name=String(obj.Name||'');
            if(kind==='assembly'){
                item.designation=String(obj.Designation||'');
                item.assembly_unit=obj.IsAssemblyUnit===true;
            }
            item.frame=frame(obj);
        }
        if(item.visible && kind!=='assembly' && kind!=='auxiliary'){
            try {
                var wire=kind==='hardware' ? hardwareEdges(obj) : edges(obj);
                item.edges=wire.segments;
                item.edge_refs=wire.refs;
                item.edge_status='native';
            } catch(error) {
                if(!audit) throw error;
                item.edge_status='unavailable';
                item.edge_error=String(error.message||error);
            }
            var phase=Date.now();
            var surface=surfaces.nativeSurface(obj,vector);
            surfaceMs+=Date.now()-phase;
            item.faces=surface.faces;
            item.surface_status=surface.surface_status;
            item.surface_mesh=surface.surface_mesh;
            if(wire && wire.carriers) item.surface_mesh.channels.edge_carriers=wire.carriers;
        }
        if(kind!=='assembly' && kind!=='auxiliary'){
            var appearanceStart=Date.now();
            item.appearance=(audit || sheets.indexOf('01')!==-1 || sheets.indexOf('02')!==-1)?surfaces.evidence(obj,kind):{};
            appearanceMs+=Date.now()-appearanceStart;
        }
        if(kind==='hardware' && (audit || sheets.indexOf('01')!==-1)){
            var hardwareStart=Date.now();
            item.hardware_inventory=hardwareInventory(obj);
            appearanceMs+=Date.now()-hardwareStart;
        }
        objects.push(item);
        if(consoleStarted && objects.length%100===0) progress('Obiecte colectate: '+objects.length);
        if(kind==='assembly'){
            var list=obj.Objects||obj,count=obj.Count;
            if(!Number.isInteger(count) || count<0 || count>100000) throw Error('Copii nativi inaccesibili.');
            for(var k=count-1;k>=0;k--) pending.push({object:list[k],parent:item.id,visible:item.visible});
        }
    }
    var locked=typeof ModelFilename==='string'?ModelFilename:Action.ModelFilename;
    if(locked!==filename || Model!==modelAtStart ||
       crypto.createHash('sha256').update(fs.readFileSync(filename)).digest('hex')!==modelHash)
        throw Error('Contextul activ sau fi\u0219ierul surs\u0103 s-a schimbat.');
    var article=typeof Article!=='undefined' && Article;
    function methodState(object,key){
        try { return object && typeof object[key]==='function' ? 'exposed' : 'not_exposed'; }
        catch(error) { return 'inaccessible'; }
    }
    var control=null,owner=null;
    try { control=Action.Control; owner=control && control.Owner; } catch(error) {}
    var payload={schema:'paic.wireframe.capture/1',units:'mm',edge_space:'global',objects:objects,
        run_id:runId,viewport_picture_api:{control_save_picture:methodState(control,'SavePicture'),
            owner_save_to_picture:methodState(owner,'SaveToPicture'),invoked:false},
        native_timings_ms:{inventory_total:Date.now()-captureStart,surfaces:surfaceMs,appearance:appearanceMs,dialogs:dialogMs},
        source:{identity:filename,label:String(article && article.Name || path.basename(filename,path.extname(filename))),build:'BAZIS native / Node '+process.version,
            mode:'native_validation_read_only',surface_contract:'paic.wireframe.surface/1',scope:'whole_model',configuration:'necunoscut\u0103',
            sha256:modelHash,
            fingerprint_kind:'saved_b3d_only'}};
    sourceContract=payload.source;
    trace('contract surs\u0103 '+JSON.stringify({scope:sourceContract.scope,configuration:sourceContract.configuration}));
    if(audit){
        fs.writeFileSync(audit,JSON.stringify(payload),{encoding:'utf8',flag:'wx'});
        return;
    }
    nativeStage='randare \u0219i publicare';
    var args=[output,'--diagnostic',output+'.wf.json','--native-fonts','--sheets'].concat(sheets);
    var visualArgs=[];
    if(sheets.indexOf('01')!==-1){
        var cfg=JSON.parse(fs.readFileSync(path.join(root,'native_config.json'),'utf8'));
        var base=commonRoot;
        function resource(relative) {
            if(typeof relative!=='string' || !relative || path.isAbsolute(relative) ||
               relative.split(/[\\/]/).indexOf('..')!==-1)
                throw Error('Referinta de resursa trebuie sa fie relativa la radacina PAIC.');
            return path.join(base,relative);
        }
        var textures=resource(cfg.textures);
        visualArgs=['--f01-type','A','--texture-root',textures,
            '--library-share',textures,
            '--f01-editorial-register',path.join(root,'resources','f01-decor-evidence.json')];
    }
    if(sheets.indexOf('02')!==-1 && !visualArgs.length){
        var config=JSON.parse(fs.readFileSync(path.join(root,'native_config.json'),'utf8'));
        args=args.concat(['--texture-root',path.join(commonRoot,config.textures)]);
    }
    var temp=fs.mkdtempSync(path.join(os.tmpdir(),'paic-wf-'));
    var capture=path.join(temp,'capture.json');
    var cache=path.join(temp,'textures.json');
    var specification=path.join(temp,'specification.xml');
    var persistent;
    try {
        if(visualArgs.length) {
            if(typeof Action!=='undefined' && typeof Action.MakeXMLSpecification==='function' &&
                Model.SelectionCount===0){
                try {
                    var xmlStart=Date.now();
                    progress('Citirea specifica\u021biei comerciale native');
                    Action.MakeXMLSpecification(specification);
                    var xml=fs.readFileSync(specification);
                    if(!xml.length || Model!==modelAtStart || Model.SelectionCount!==0)
                        throw Error('Contextul specifica\u021biei native nu a fost confirmat.');
                    payload.commercial_xml_sha256=crypto.createHash('sha256').update(xml).digest('hex');
                    payload.native_timings_ms.commercial_xml=Date.now()-xmlStart;
                    args=args.concat(['--commercial-xml',specification]);
                } catch(error){
                    payload.commercial_xml_error=String(error.message||error);
                }
            } else {
                payload.commercial_xml_error='Specifica\u021bie nativ\u0103 indisponibil\u0103 sau selec\u021bie activ\u0103.';
            }
            var local=process.env.LOCALAPPDATA || path.join(os.homedir(),'AppData','Local');
            var cacheKey=crypto.createHash('sha256').update(textures.toLowerCase()).digest('hex').slice(0,20);
            persistent=path.join(local,'PAIC','Wireframe','textures-'+cacheKey+'.json');
            if(fs.existsSync(persistent)) fs.writeFileSync(cache,fs.readFileSync(persistent),{flag:'wx'});
            args=args.concat(visualArgs,['--library-index',cache]);
        }
        var currentModel=typeof ModelFilename==='string'?ModelFilename:Action.ModelFilename;
        if(currentModel!==filename || Model!==modelAtStart ||
            crypto.createHash('sha256').update(fs.readFileSync(filename)).digest('hex')!==modelHash)
            throw Error('Contextul activ sau fi\u0219ierul surs\u0103 s-a schimbat.');
        fs.writeFileSync(capture,JSON.stringify(payload),'utf8');
        progress('Captur\u0103 \u00eencheiat\u0103: '+objects.length+' obiecte');
        nativeStage='randare \u0219i publicare';
        var job=startupLog+'.job.json', preparing=job+'.preparing';
        try {
            fs.writeFileSync(preparing,JSON.stringify({python:python,args:['-X','utf8','-B',
                path.join(root,'render_wireframe.py'),capture].concat(args),
                temp:temp,output:output,run:runId,started:exportStart,bazisRoot:commonRoot}),{encoding:'utf8',flag:'wx'});
            fs.renameSync(preparing,job);
            handedOff=true;
        } finally {
            if(fs.existsSync(preparing)) fs.unlinkSync(preparing);
        }
    }
    finally {
        if(!handedOff){
            if(fs.existsSync(capture)) fs.unlinkSync(capture);
            if(fs.existsSync(cache)) fs.unlinkSync(cache);
            if(fs.existsSync(specification)) fs.unlinkSync(specification);
            fs.rmdirSync(temp);
        }
    }
    } catch(error) {
        if(!native) throw error;
        var message=String(error.message||error);
        trace('eroare: '+message);
        var concrete=message.trim().split(/\r?\n/).pop() || message;
        if(consoleStarted) progress('Eroare: '+concrete);
        if(output && path.isAbsolute(output) && /\.pdf$/i.test(output)) {
            var diagnostic=output+'.'+runId+'.wf-error.json';
            try {
                fs.writeFileSync(diagnostic,JSON.stringify({run_id:runId,stage:nativeStage,model:filename,source:sourceContract,error:message,f02_attempts:pictureAttempts},null,2),
                                 {encoding:'utf8',flag:'wx'});
                message+='\nDiagnostic: '+diagnostic;
                if(consoleStarted) progress('Diagnostic: '+diagnostic);
            } catch(ignored) {}
        }
        if(!consoleStarted) {
            if(typeof alert==='function') alert('Export Wireframe / Cadru nereu\u0219it.\n'+message+'\nJurnal: '+startupLog);
            else throw error;
        }
    } finally {
        if(consoleStarted && !handedOff) {
            progress('Timp total de procesare: '+((Date.now()-exportStart)/1000).toFixed(2)+' s');
            trace('FLUX_TERMINAT');
        }
        if(native && !audit && typeof Action!=='undefined' && typeof Action.Finish==='function'){
            trace('apel Action.Finish; rendererul nu este așteptat în BAZIS');
            try { Action.Finish(); } catch(error) { trace('Action.Finish: '+String(error.message||error)); }
        }
    }
}());
