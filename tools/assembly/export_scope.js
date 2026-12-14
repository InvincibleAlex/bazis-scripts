'use strict';
var fs=require('fs'), path=require('path'), cp=require('child_process');

module.exports=function(model, terminalPid){
    var scope={selectedOnly:false, cancelled:false};
    if(!model.SelectionCount) return scope;
    var script=['watch_dialog.ps1','export_dialog_theme.ps1','select_scope.ps1'].map(function(name){
        return fs.readFileSync(path.join(__dirname,name),'utf8');
    }).join('\n');
    var command='$terminalPid='+Number(terminalPid)+';\n'+script;
    var answer=cp.execFileSync('powershell.exe',['-NoProfile','-STA','-EncodedCommand',
        Buffer.from(command,'utf16le').toString('base64')],{encoding:'utf8',windowsHide:true}).trim();
    scope.cancelled=answer!== 'Yes' && answer!=='No';
    scope.selectedOnly=answer==='Yes';
    if(scope.cancelled) return scope;
    var selected=[], branches=new WeakSet(), visited=new WeakSet();
    function visit(object, ancestors){
        if(!object || visited.has(object)) return;
        visited.add(object);
        if(object!==model && object.Selected===true){
            selected.push(object);
            branches.add(object);
            ancestors.forEach(function(parent){branches.add(parent);});
        }
        var count=object.Count;
        if(!Number.isInteger(count) || count<=0) return;
        if(count>100000) throw Error('Limita de obiecte depasita.');
        var list=object.Objects||object;
        var parents=ancestors.concat([object]);
        for(var i=0;i<count;i++) visit(list[i],parents);
    }
    visit(model,[]);
    if(scope.selectedOnly && !selected.length) throw Error('Selectia nu a putut fi citita.');
    scope.includes=function(object,inherited){return !scope.selectedOnly || inherited || branches.has(object);};
    scope.inherits=function(object,inherited){return inherited || (object!==model && object.Selected===true);};
    scope.wholeXml=function(exportXml){
        try {
            selected.forEach(function(object){object.Selected=false;});
            if(model.SelectionCount) throw Error('Selectia nu a putut fi golita pentru XML.');
            return exportXml();
        } finally {
            selected.forEach(function(object){object.Selected=true;});
        }
    };
    return scope;
};
