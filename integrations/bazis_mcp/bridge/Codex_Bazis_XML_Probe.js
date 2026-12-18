// Isolated native XML specification experiment; embedded Node 8 compatible.
// The native signature is not documented. A successful file check is required.
(function () {
    'use strict';
    var fs=require('fs'),path=require('path'),os=require('os');
    var folder=path.join(os.homedir(),'Documents','Bazis','Scripts');
    var configFile=path.join(folder,'Codex_Bazis_XML_Probe.config.json');
    var reportFile=path.join(folder,'Codex_Bazis_XML_Probe.report.json');
    var report={schema:1,model_modified_by_probe:false,native_signature_verified:false,
        started_at:new Date().toISOString(),operation:'Action.MakeXMLSpecification(destination)'};
    function write(){fs.writeFileSync(reportFile,JSON.stringify(report,null,2),'utf8');}
    try {
        if(!fs.existsSync(configFile))throw Error('Missing private probe config: '+configFile);
        var cfg=JSON.parse(fs.readFileSync(configFile,'utf8'));
        if(cfg.run_native_export!==true)throw Error('Native export experiment is not enabled.');
        function activeFilename(){return typeof ModelFilename==='string'?ModelFilename:Action.ModelFilename;}
        var filename=activeFilename();
        if(typeof filename!=='string'||!filename)throw Error('Save the active model before the experiment.');
        if(!Model||Model.SelectionCount!==0)throw Error('The experiment requires the whole model, without selection.');
        if(typeof Action.MakeXMLSpecification!=='function')throw Error('Action.MakeXMLSpecification is unavailable.');
        var target=path.resolve(String(cfg.destination||''));
        if(!path.isAbsolute(String(cfg.destination||''))||path.extname(target).toLowerCase()!=='.xml')throw Error('An absolute XML destination is required.');
        if(path.dirname(target).toLowerCase()!==path.dirname(path.resolve(filename)).toLowerCase())throw Error('XML must stay in the active model directory.');
        if(fs.existsSync(target))throw Error('Destination exists; the experiment refuses to overwrite it.');
        report.model=filename;report.destination=target;
        report.declared_parameter_count=Action.MakeXMLSpecification.length;
        report.native_function_text=String(Action.MakeXMLSpecification).slice(0,2000);
        report.state='calling_native_export';write();
        // Single explicitly authorized native export attempt; never retry automatically.
        var returned=Action.MakeXMLSpecification(target);
        report.return_type=typeof returned;
        if(typeof returned==='boolean'||typeof returned==='number')report.return_value=returned;
        report.active_filename_after=activeFilename();
        report.destination_exists=fs.existsSync(target);
        if(report.destination_exists){
            var bytes=fs.readFileSync(target);report.bytes=bytes.length;
            // BAZIS may emit UTF-8 or UTF-16. This is only a native-root smoke check;
            // the existing native_xml.py performs full identity/content validation.
            var xml=bytes.length>1&&bytes[0]===255&&bytes[1]===254?bytes.toString('utf16le'):bytes.toString('utf8');
            report.native_project_root=/<Проект(?:\s|>)/.test(xml);
        }
        report.state=report.destination_exists&&report.native_project_root?'native_xml_created':'native_call_not_validated';
        report.native_signature_verified=report.state==='native_xml_created'&&report.active_filename_after===filename;
        write();
        alert('Test XML: '+report.state+'\nRaport: '+reportFile+'\nReporniți apoi ChatGPT MCP.js.');
    } catch(e) {
        report.state='failed';report.error=String(e&&e.message||e);write();
        alert('Test XML: '+report.error+'\nRaport: '+reportFile+'\nReporniți apoi ChatGPT MCP.js.');
    }
}());
