// Native BAZIS XML export, called from Export Cote in the active BAZIS session.
'use strict';

var fs=require('fs'),os=require('os'),path=require('path'),crypto=require('crypto');

function exportXml(action, destination){
    if(typeof action.MakeXMLSpecification!=='function')
        throw Error('Exportul XML nativ nu este disponibil in aceasta versiune BAZIS.');
    if(fs.existsSync(destination))throw Error('XML-ul exista deja: '+destination);
    var folder=fs.mkdtempSync(path.join(os.tmpdir(),'Bazis-XML-'));
    var temporary=path.join(folder,'specification.xml');
    try{
        action.MakeXMLSpecification(temporary);
        if(!fs.existsSync(temporary))throw Error('BAZIS nu a generat fisierul XML.');
        var bytes=fs.readFileSync(temporary);
        if(!bytes.length)throw Error('BAZIS a generat un XML gol.');
        fs.copyFileSync(temporary,destination,fs.constants.COPYFILE_EXCL);
        return crypto.createHash('sha256').update(bytes).digest('hex');
    }finally{
        if(fs.existsSync(temporary))fs.unlinkSync(temporary);
        fs.rmdirSync(folder);
    }
}
module.exports=exportXml;

// The cache is a candidate for reuse, never evidence of unsaved model state.
module.exports.shared=function(action,destination,modelFile){
    var cp=require('child_process');
    function digest(bytes){return crypto.createHash('sha256').update(bytes).digest('hex');}
    var model=path.resolve(modelFile);
    var modelHash=digest(fs.readFileSync(model));
    var cache=path.join(os.tmpdir(),'BAZIS-shared-specification.json');
    var entry, bytes;
    try {
        entry=JSON.parse(fs.readFileSync(cache,'utf8'));
        if(entry.pid===process.pid && entry.model===model && entry.modelHash===modelHash &&
           Date.now()>=entry.created && Date.now()-entry.created<30*60*1000){
            bytes=Buffer.from(entry.xml,'base64');
            if(!bytes.length || digest(bytes)!==entry.hash)bytes=null;
        }
    } catch(error) {bytes=null;}
    if(bytes){
        var prompt="Add-Type -AssemblyName System.Windows.Forms; "+
            "[Windows.Forms.MessageBox]::Show('Folosesti specificatia din exportul anterior? "+
            "Alege Da numai daca modelul deschis nu s-a schimbat de atunci, inclusiv modificarile nesalvate.',"+
            "'BAZIS - Specificatie XML',[Windows.Forms.MessageBoxButtons]::YesNo,"+
            "[Windows.Forms.MessageBoxIcon]::Question,[Windows.Forms.MessageBoxDefaultButton]::Button2)";
        var answer='';
        try {
            answer=cp.execFileSync('powershell.exe',['-NoProfile','-STA','-EncodedCommand',
                Buffer.from(prompt,'utf16le').toString('base64')],{encoding:'utf8',windowsHide:true}).trim();
        } catch(error) {}
        if(answer==='Yes' && digest(fs.readFileSync(model))===modelHash){
            fs.writeFileSync(destination,bytes,{flag:'wx'});
            return {hash:entry.hash,reused:true};
        }
    }
    var hash=exportXml(action,destination);
    if(digest(fs.readFileSync(model))===modelHash){
        var staged=cache+'.'+crypto.randomBytes(8).toString('hex')+'.tmp';
        try {
            fs.writeFileSync(staged,JSON.stringify({pid:process.pid,model:model,modelHash:modelHash,
                created:Date.now(),hash:hash,xml:fs.readFileSync(destination).toString('base64')}),{flag:'wx'});
            fs.renameSync(staged,cache);
        } catch(error) {
            try{fs.unlinkSync(staged);}catch(ignore){}
        }
    }
    return {hash:hash,reused:false};
};
