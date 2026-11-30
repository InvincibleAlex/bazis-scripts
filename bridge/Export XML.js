// Native BAZIS XML export, called from Export Cote in the active BAZIS session.
'use strict';

var fs=require('fs'),os=require('os'),path=require('path'),crypto=require('crypto');

module.exports=function exportXml(action, destination){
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
};
