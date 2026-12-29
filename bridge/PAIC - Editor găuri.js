// PAIC-EG-01.8 | PAIC - Editor gauri | BAZIS 2022
// Adaptare a editorului NUMINA 02 si a verificarii NUMINA 04.
// NUMINA: nominal Diameter and Depth, explicit removal only. One embedded Windows grid.
// Identitatea editabila este gaura originala (Fastener.UID, index OldHole).
(function () {
    'use strict';
    var Bytes=typeof Buffer!=='undefined' ? Buffer : require('buffer').Buffer;
    var EPS = 0.0001; // mm, numai pentru zgomotul de calcul al transform\u0103rilor
    var THROUGH = 'Str\u0103punse', FACE = 'Fa\u021b\u0103 panou', EDGE = 'Cant', UNKNOWN = 'Orientare de verificat';
    var OK = 'Conform', FAIL = 'Neconform', REVIEW = 'Necesit\u0103 verificare';
    function near(a, b) { return Math.abs(a - b) <= EPS; }
    function positive(n) { return typeof n === 'number' && isFinite(n) && n > 0; }
    function mm(x) {
        return typeof x === 'number' && isFinite(x) ? String(+x.toFixed(5)).replace('.', ',') : '?';
    }
    function get(o, k) {
        try { return o && o[k]; } catch (e) { return undefined; }
    }
    function normalized(s) {
        return String(s || '').toLowerCase().replace(/[\u0103\u00e2]/g,'a').replace(/\u00ee/g,'i')
            .replace(/[\u015f\u0219]/g,'s').replace(/[\u0163\u021b]/g,'t').replace(/[\r\n\t]+/g,' ').trim();
    }
    function materialFamily(name) {
        var s = normalized(name);
        if (/\b(pal|mdf|mfc|pfl|hdf)\b.*\b(pfl|hdf)\b|\b(pfl|hdf)\b.*\b(pal|mdf|mfc)\b/.test(s)) return '';
        if (/\b(pfl)\b|(^|[^\u0430-\u044f])\u0434\u0432\u043f([^\u0430-\u044f]|$)/.test(s)) return 'PFL';
        if (/\b(pal|mdf)\b|(^|[^\u0430-\u044f])(\u043b?\u0434\u0441\u043f|\u043c\u0434\u0444)([^\u0430-\u044f]|$)/.test(s)) return 'PAL/MDF';
        return '';
    }
    function cupRole(name, diameter, baseProfile) {
        if (!near(diameter,(baseProfile || NUMINA || originalProfile).cupDiameter)) return false;
        var s = normalized(name);
        if (/\b(placuta|surub|placa montaj|mounting plate)\b/.test(s)) return false;
        if (/\b(adaptor|accesoriu|coltar|amortizor|distantier|adapter|damper)\b/.test(s)) return null;
        if (/\b(balama\w*|hinge[s]?|topfband|zawias\w*)\b|\u043f\u0435\u0442\u043b[\u044f\u0438\u0435\u044e\u044c]/.test(s)) return true;
        return null;
    }
    function readPanel(p) {
        var t = get(p,'Thickness'), lo = get(p,'LowZ'), hi = get(p,'HighZ');
        var mat = String(get(p,'MaterialName') || '').trim(), cutCount=get(get(p,'Cuts'),'Count');
        return {uid:p.UID, name:String(p.Name || ''), mat:mat, family:materialFamily(mat),
            cuts:cutCount==null ? undefined : cutCount>0,
            doubled:/dubl|lipit|\u0441\u0434\u0432\u043e/.test(normalized(mat+' '+p.Name)),
            w:get(p,'ContourWidth'),h:get(p,'ContourHeight'),t:t, lo:lo, hi:hi, bent:get(p,'Bent') === true};
    }

    // HoleFaceDepth and CheckHole: use the actual BAZIS drilling on the receiver.
    // NUMINA 04: the effective depth starts at the entry face, not at the fastener.
    function HoleFaceDepth(p, panel, drill, fast, old) {
        var op = {type:UNKNOWN, side:'?', real:drill.Depth, diameter:drill.Diameter,
            mode:drill.DrillMode, nominal:old && old.Depth, panel:panel,
            name:String(fast && fast.Name || ''), offset:null, entryShift:null, issue:''};
        try {
            var dir = p.NToObject(drill.Direction), entry = p.ToObject(drill.Position);
            var z = Math.abs(dir.z);
            if (!positive(op.real) || !positive(op.diameter) || panel.bent ||
                ![entry.x,entry.y,entry.z,dir.x,dir.y,dir.z].every(Number.isFinite) ||
                Math.abs(dir.x*dir.x + dir.y*dir.y + dir.z*dir.z - 1) > 1e-5) {
                op.issue = 'Geometrie neconfirmat\u0103 sau panou curbat';
                return op;
            }
            if (Math.hypot(dir.x,dir.y) <= 1e-5) {
                op.side = 'fa\u021b\u0103';
                if (Number.isFinite(panel.lo) && Number.isFinite(panel.hi)) {
                    var faceZ = dir.z > 0 ? panel.lo : panel.hi;
                    if (!near(entry.z,faceZ) || !near(panel.hi-panel.lo,panel.t)) {
                        op.issue = 'Verific\u0103 nivelul de intrare \u0219i straturile';
                    }
                }
                else op.issue='Nivelurile fetelor lipsesc';
            } else if (z <= 1e-5) op.side = 'cant';
            else op.issue = 'G\u0103urire oblic\u0103';
            if (op.mode === 1) op.type = THROUGH;
            else if (op.mode === 2 && op.side !== '?') op.type = op.side === 'fa\u021b\u0103' ? FACE : EDGE;
            else op.issue = op.issue || 'Mod de g\u0103urire neconfirmat';
            if (op.side === 'fa\u021b\u0103' && positive(panel.t) &&
                (op.type === THROUGH ? !near(op.real,panel.t) : op.real >= panel.t-EPS)) {
                op.issue = 'Verific\u0103 str\u0103pungerea \u0219i grosimea';
            }
            if (old && fast && positive(old.Depth)) {
                var start = p.ToObject(fast.ToGlobal(old.Position));
                var axis = p.NToObject(fast.NToGlobal(old.Direction));
                op.origin=[start.x,start.y,start.z,axis.x,axis.y,axis.z];
                var dx = entry.x-start.x, dy = entry.y-start.y, dz = entry.z-start.z;
                var advance = dx*dir.x + dy*dir.y + dz*dir.z;
                if (Math.hypot(axis.x-dir.x,axis.y-dir.y,axis.z-dir.z) <= 1e-5 &&
                    Math.hypot(dx-advance*dir.x,dy-advance*dir.y,dz-advance*dir.z) < EPS &&
                    Number.isFinite(advance)) {
                    // Through cuts may stop at the opposite face. Even where a
                    // nominal correction cannot be verified, keep the entry shift.
                    op.entryShift=advance;
                    if (advance>=-EPS && near(old.Depth-advance,op.real)) op.offset=Math.max(0,advance);
                }
            }
        } catch (error) {
            op.issue = 'Transformare local\u0103 indisponibil\u0103';
        }
        op.cup = cupRole(op.name,op.diameter);
        return op;
    }

    // One profile snapshot per action. No fallback to a different workstation's profile.
    function readProfile() {
        var name='PAIC-EG-NUMINA.json', raw;
        // BAZIS resolves this name relative to the running script, even when
        // the embedded Node host has no CommonJS filename for the command.
        if (typeof system!=='undefined' && system && typeof system.readTextFile==='function' &&
            (typeof system.fileExists!=='function' || system.fileExists(name))) {
            var content=system.readTextFile(name);
            if (content!=null) raw=String(content);
        }
        if (raw===undefined) {
            var fs=require('fs'), path=require('path');
            var root=typeof __filename==='string' && path.isAbsolute(__filename) && path.dirname(__filename) ||
                (typeof __dirname==='string' && path.isAbsolute(__dirname) && __dirname);
            if (!root || !fs.existsSync(path.join(root,name)))
                throw Error('Profil NUMINA lips\u0103. Verific\u0103 '+name+' \u00een folderul comenzii BAZIS.');
            var file=path.join(root,name), stat=fs.statSync(file);
            if (!stat.isFile() || stat.size>65536) throw Error('Fi\u0219ier de profil invalid sau prea mare.');
            raw=fs.readFileSync(file,'utf8');
        }
        return validateProfile(strictJson(raw,65536));
    }
    function strictJson(raw,cap){
        raw=raw.replace(/^\uFEFF/,'');
        if (raw.length>cap) throw Error('Profil prea mare la citire.');
        if (raw.indexOf('\ufffd')!==-1) throw Error('Profilul trebuie salvat UTF-8.');
        // Validate JSON syntax first, then reject duplicate (even escaped) names at each level.
        var doc=JSON.parse(raw), stack=[], tokens=/"(?:\\.|[^"\\])*"\s*:?|[{}]/g, m;
        while ((m=tokens.exec(raw))) {
            if (m[0]==='{') stack.push(new Set());
            else if (m[0]==='}') stack.pop();
            else if (/:$/.test(m[0])){
                var k=JSON.parse(m[0].slice(0,-1)), keys=stack[stack.length-1];
                if (!keys || keys.has(k)) throw Error('Cheie duplicata in profil: '+k);
                keys.add(k);
            }
        }
        return doc;
    }
    function validateProfile(p) {
        function check(ok,k){if(!ok) throw Error('Profil NUMINA invalid sau incomplet: '+k);}
        function fields(o,keys){
            check(o && typeof o==='object' && !Array.isArray(o) &&
                Object.keys(o).length===keys.split(' ').length && keys.split(' ').every(function(k){
                    return Object.prototype.hasOwnProperty.call(o,k);
                }),keys);
        }
        function dimension(x){
            return positive(x) && x>EPS && Number.isSafeInteger(Math.round(x*1e5)) && Number(x.toFixed(5))===x;
        }
        function list(a,k,n){
            check(Array.isArray(a) && a.length && (!n || a.length===n) && a.every(function(x,i){
                return dimension(x) && (!i || x>a[i-1]+2*EPS);
            }),k);
        }
        fields(p,'schema name revision source reference unit face edge blindMin edgeMax smallDiameter smallMax maxFace cupDiameter cup16 cup18 cupFrom cupAt standard throughOnly noFiber minPanel maxPanel trimBelow trimBlank');
        check(p.schema===1 && p.name==='NUMINA' && p.unit==='mm' && p.reference==='PAIC-EG-01.6' &&
            typeof p.revision==='string' && /^[A-Za-z0-9._-]{1,48}$/.test(p.revision),'schema/revision');
        fields(p.source,'document sha256 sections');
        fields(p.source.sections,'1 2 3 4 5 6 9');
        check(typeof p.source.sha256==='string' && /^[a-f0-9]{64}$/i.test(p.source.sha256),'sha256');
        if (p.revision==='01.7-1' && p.source.sha256.toUpperCase()!=='C3C136361F3EFA79D6BF45A756282DF840D1668376C94611971BF7D6841010CF')
            throw Error('Sursa nu corespunde reviziei NUMINA 01.7-1.');
        [p.source.document].concat(Object.keys(p.source.sections).map(function(k){return p.source.sections[k];})).forEach(function(v){
            check(typeof v==='string' && v.trim().length && v.length<=240,'source');
        });
        list(p.face,'face');list(p.edge,'edge');list(p.standard,'standard',2);
        check(p.face.length<=64 && p.edge.length<=64,'lista diametre');
        check(p.maxFace && typeof p.maxFace==='object' && !Array.isArray(p.maxFace) &&
            Object.keys(p.maxFace).length<=64 && ['16','18'].every(function(key){
                return Object.prototype.hasOwnProperty.call(p.maxFace,key);
            }),'maxFace');
        'blindMin edgeMax smallDiameter smallMax cupDiameter cup16 cup18 cupFrom cupAt throughOnly noFiber trimBelow trimBlank'.split(' ').forEach(function(k){
            check(dimension(p[k]),k);
        });
        check(p.face.indexOf(p.cupDiameter)>=0 && !p.face.some(function(v){return Math.abs(v-p.smallDiameter)<=2*EPS;}) &&
            p.blindMin<=p.smallMax && p.blindMin<=p.edgeMax && p.cupAt+2*EPS<p.cupFrom &&
            p.cupAt>=p.standard[0] && p.cupFrom<=p.standard[1] && p.throughOnly<p.standard[0] &&
            p.noFiber<p.throughOnly && p.trimBelow<p.trimBlank,'intervale');
        var thicknesses=Object.keys(p.maxFace).map(Number).sort(function(a,b){return a-b;});
        list(thicknesses,'maxFace');
        Object.keys(p.maxFace).forEach(function(k){
            check(String(Number(k))===k && Number(k)>=p.standard[0] && Number(k)<=p.standard[1],'maxFace.'+k);
            check(dimension(p.maxFace[k]) && p.maxFace[k]>=p.blindMin && p.maxFace[k]<Number(k),'maxFace.'+k);
        });
        check(p.cup16>=p.blindMin && p.cup16<p.cupAt && p.cup18>=p.blindMin && p.cup18<p.cupFrom &&
            p.smallMax<p.throughOnly && p.smallMax<=Math.min.apply(null,thicknesses.map(function(k){return p.maxFace[k];})),'adancimi');
        check(Array.isArray(p.maxPanel) && p.maxPanel.length===2 && p.maxPanel.every(dimension) &&
            p.maxPanel[0]>=p.maxPanel[1] && Array.isArray(p.minPanel) && p.minPanel.length>0 && p.minPanel.length<=16,'panouri');
        p.minPanel.forEach(function(pair){
            check(Array.isArray(pair) && pair.length===2 && pair.every(dimension) && pair[0]>=pair[1] &&
                pair[0]<=p.maxPanel[0] && pair[1]<=p.maxPanel[1],'minPanel');
        });
        check(p.maxPanel[1]>=p.trimBelow && p.standard[0]>p.throughOnly+2*EPS &&
            p.cupAt+2*EPS<p.cupFrom && p.noFiber+2*EPS<p.throughOnly,'intervale suport');
        p.rules=[
            p.name+' / '+p.revision+' / '+p.source.document+' / mm',
            'Fa\u021b\u0103: '+p.face.map(mm).join('; ')+'. Excep\u021bie oarb\u0103: \u00d8'+p.smallDiameter+', max. '+mm(p.smallMax)+'.',
            'Cant orb: '+p.edge.map(mm).join('; ')+', max. '+mm(p.edgeMax)+'. Minim orb: '+mm(p.blindMin)+'.',
            'PAL/MDF: '+thicknesses.map(function(k){return mm(k)+' mm, max. '+mm(p.maxFace[k]);}).join('; ')+'.',
            'Cupa \u00d8'+p.cupDiameter+': '+mm(p.cup16)+' la '+p.cupAt+', '+mm(p.cup18)+' de la '+p.cupFrom+'.',
            'Standard '+p.standard.join('-')+' mm. La '+p.throughOnly+' doar strapungeri pe fata. PFL '+p.noFiber+' interzis.',
            'Panou: '+p.minPanel.map(function(v){return v.join(' x ');}).join(' sau ')+' pana la '+p.maxPanel.join(' x ')+'.',
            'Se verific\u0103 ad\u00e2ncimea efectiv\u0103. Edita\u021bi valoarea nominal\u0103. \u00abConform\u00bb prive\u0219te numai dimensiunile verificate.',
            'Control tehnologic separat: '+Object.keys(p.source.sections).filter(function(k){return k!=='1';}).map(function(k){return k+'. '+p.source.sections[k];}).join('; '),
            'ABS sub '+p.trimBelow+' mm: semifabricat '+p.trimBlank+' mm. Nu gauriti cantul retezat sau zona decupata CNC.',
            'SHA-256 (document sursa): '+p.source.sha256
        ];
        p.validate=validateNumina;
        return p;
    }
    var unrestricted = {name:'F\u0103r\u0103 restric\u021bii \u2013 Editor simplu',
        rules:['Editare liber\u0103 a valorilor nominale. C\u00e2mp gol = p\u0103streaz\u0103 valoarea.',
               '\u0218terge dezactiveaz\u0103 defini\u021bia original\u0103 prin \u00d80 \u0219i ad\u00e2ncime 0.',
               'Verific\u0103rile de identitate \u0219i de selec\u021bie se aplic\u0103 ambelor profiluri.'],
        validate:function () { return {status:'Liber',limit:'F\u0103r\u0103 restric\u021bii',advice:'',notes:[]}; }};

    // Schema 2 extends the flat schema 1 with editable operation rules.
    // The factory snapshot is only used on an explicit Restore request.
    var originalProfile={"schema":1,"name":"NUMINA","revision":"01.7-1","source":{"document":"NUMINA - BAZIS (RU), 1-6, 9","sha256":"C3C136361F3EFA79D6BF45A756282DF840D1668376C94611971BF7D6841010CF","sections":{"1":"Gauri oarbe si strapunse, diametre, adancimi si cupe","2":"Cant rezultat dupa retezare ABS","3":"Grosimi, fronturi frezate si dimensiuni de prelucrare","4":"Dublare aparenta","5":"Indicarea fetei blatului","6":"Zona decupajelor CNC","9":"Feronerie, acord client, fixare, rezistenta, asamblare si simetrie"}},"face":[5,7,8,10,15,18,20,30,35],"edge":[5,8],"blindMin":1,"edgeMax":34,"smallDiameter":3,"smallMax":5,"maxFace":{"16":13,"18":14},"cupDiameter":35,"cup16":12.5,"cup18":13.6,"cupFrom":18,"cupAt":16,"standard":[16,38],"throughOnly":10,"noFiber":3,"minPanel":[[200,60],[300,35]],"maxPanel":[4100,1400],"trimBelow":60,"trimBlank":110,"reference":"PAIC-EG-01.6","unit":"mm"};
    var fileProfile=null, profileIssue='', catalog, profiles, NUMINA;
    var unregulated={name:'Niciun profil',rules:[],validate:function(){return manual('Alege\u021bi un profil valid.');}};
    function snapshot(obj){return JSON.parse(JSON.stringify(obj));}
    function manual(msg){return {status:REVIEW,limit:'Control manual',advice:msg,notes:[msg]};}
    function ensure(cond,msg){if(!cond) throw Error(msg);}
    function attributes(o,keys){
        ensure(o && typeof o==='object' && !Array.isArray(o) && Object.keys(o).length===keys.length &&
            keys.every(function(k){return Object.prototype.hasOwnProperty.call(o,k);}),
            'C\u00e2mpuri obligatorii: '+keys.join(', '));
    }
    function cleanLabel(x,n,tag){
        ensure(typeof x==='string' && x.trim().length && x.length<=n && !/[\x00-\x1f]/.test(x),'C\u00e2mp invalid: '+tag);
        return x.trim();
    }
    function labelKey(x){return normalized(x).replace(/\s+/g,' ');}
    function baseData(p){
        var copy=snapshot(p);
        delete copy.rules;
        return copy;
    }
    function canonical(obj){
        if(Array.isArray(obj)) return '['+obj.map(canonical).join(',')+']';
        if(!obj || typeof obj!=='object') return JSON.stringify(obj);
        return '{'+Object.keys(obj).sort().map(function(k){
            return JSON.stringify(k)+':'+canonical(obj[k]);
        }).join(',')+'}';
    }
    var holeTypes=['Fa\u021b\u0103 oarb\u0103','Fa\u021b\u0103 str\u0103puns\u0103','Cant orb','Cant str\u0103puns'];
    var policies=['Permis','Interzis','Verificare'];
    var matchFields=['thickness','longSide','shortSide','diameter'];
    var numericFields=matchFields.concat(['minDepth','maxDepth','exactDepth']);
    var ruleKeys=['type','material','decision','exception','diameters','note'].concat(numericFields);
    function checkRule(r){
        attributes(r,ruleKeys);
        ensure(holeTypes.indexOf(r.type)>=0 && policies.indexOf(r.decision)>=0 && typeof r.exception==='boolean','Tip, decizie sau excep\u021bie invalid\u0103.');
        ensure(typeof r.material==='string' && typeof r.note==='string','Material sau not\u0103 invalid\u0103.');
        r.material=cleanLabel(r.material.trim() || '*',120,'material');
        r.note=r.note.trim();
        ensure(!/[\x00-\x1f]/.test(r.note) && r.note.length<=240,'Not\u0103 invalid\u0103.');
        function size(x){return positive(x) && x>EPS && Number.isSafeInteger(Math.round(x*1e5)) && Number(x.toFixed(5))===x;}
        matchFields.forEach(function(k){
            var v=r[k];
            ensure(v===null || (Array.isArray(v) && v.length===2 && v.every(size) && v[0]<=v[1]),'Interval invalid: '+k);
        });
        ensure(!(r.longSide && r.shortSide && r.longSide[1]<r.shortSide[0]),'Lungime mai mic\u0103 dec\u00e2t l\u0103\u021bimea.');
        ['minDepth','maxDepth','exactDepth'].forEach(function(k){ensure(r[k]===null || size(r[k]),'Ad\u00e2ncime invalid\u0103: '+k);});
        ensure(Array.isArray(r.diameters) && r.diameters.length<=64 && r.diameters.every(size),'Diametre invalide.');
        r.diameters.sort(function(a,b){return a-b;});
        r.diameters.forEach(function(v,i){
            ensure(!i || v-r.diameters[i-1]>2*EPS,'Diametre duplicate sau prea apropiate.');
            ensure(inRange(r.diameter,v),'Diametru admis \u00een afara domeniului.');
        });
        var hasDepth=r.minDepth!==null || r.maxDepth!==null || r.exactDepth!==null;
        ensure(!r.exactDepth || (!r.minDepth && !r.maxDepth),'Alege\u021bi o ad\u00e2ncime exact\u0103 sau intervalul min./max.');
        ensure(!r.minDepth || !r.maxDepth || r.minDepth<=r.maxDepth,'Ad\u00e2ncime minim\u0103 peste maxim.');
        if(r.decision==='Permis'){
            ensure(r.diameters.length,'Indica\u021bi diametrele admise.');
            if(r.type==='Fa\u021b\u0103 oarb\u0103' && r.thickness && (r.exactDepth || r.minDepth))
                ensure((r.exactDepth || r.minDepth)<r.thickness[0]-EPS,'Ad\u00e2ncimea dep\u0103\u0219e\u0219te suportul.');
        } else ensure(!hasDepth && !r.diameters.length,'Pentru restric\u021bii folosi\u021bi domeniul \u00d8/interval \u0219i l\u0103sa\u021bi limitele libere.');
        return r;
    }
    function inRange(pair,x){return !pair || (x>=pair[0]-EPS && x<=pair[1]+EPS);}
    function materialMatch(pattern,actual){
        return pattern===actual || actual.split(/[^a-z0-9\u0400-\u04ff]+/).indexOf(pattern)>=0;
    }
    function overlaps(a,b){
        if(a.type!==b.type || (a.material!=='*' && b.material!=='*' && !materialMatch(labelKey(a.material),labelKey(b.material)) && !materialMatch(labelKey(b.material),labelKey(a.material)))) return false;
        return matchFields.every(function(k){
            return !a[k] || !b[k] || (a[k][0]<=b[k][1]+2*EPS && b[k][0]<=a[k][1]+2*EPS);
        });
    }
    function validateCustom(p){
        attributes(p,['schema','name','revision','date','source','base','rules']);
        ensure(p.schema===2,'Versiune de profil incompatibil\u0103.');
        p.name=cleanLabel(p.name,64,'denumire');
        ensure(!/^(numina\b|fara restrictii\b|niciun profil\b)/.test(labelKey(p.name)),'Denumire protejat\u0103. Alege\u021bi o denumire proprie.');
        p.revision=cleanLabel(p.revision,48,'revizie');
        p.source=cleanLabel(p.source,240,'sursa regulilor');
        ensure(typeof p.date==='string' && /^\d{4}-\d\d-\d\d$/.test(p.date) &&
            Number.isFinite(Date.parse(p.date)) && new Date(p.date).toISOString().slice(0,10)===p.date,'Data trebuie s\u0103 fie AAAA-LL-ZZ.');
        if(p.base!==null) validateProfile(snapshot(p.base));
        ensure(Array.isArray(p.rules) && p.rules.length<=300,'Lista de reguli lipse\u0219te sau dep\u0103\u0219e\u0219te 300 de pozi\u021bii.');
        p.rules.forEach(function(q,i) {
            try {checkRule(q);} catch(e){throw Error('Regula '+(i+1)+': '+e.message);}
            for(var j=0;j<i;j++){
                if(q.exception===p.rules[j].exception && overlaps(q,p.rules[j]))
                    throw Error('Conflict \u00eentre regulile '+(j+1)+' \u0219i '+(i+1)+'. Restr\u00e2nge\u021bi domeniul sau marca\u021bi excep\u021bia.');
            }
        });
        return p;
    }
    function ruleText(r){
        function range(a){return a.map(mm).join('\u2026');}
        return [r.exception?'Excep\u021bie':'',r.type,r.material,r.thickness?'t '+range(r.thickness):'',
            r.longSide?'L '+range(r.longSide):'',r.shortSide?'l '+range(r.shortSide):'',
            r.diameter?'pentru \u00d8 '+range(r.diameter):'',r.decision,r.diameters.length?'\u00d8 '+r.diameters.map(mm).join('; '):'',
            r.minDepth?'min. '+mm(r.minDepth):'',r.maxDepth?'max. '+mm(r.maxDepth):'',
            r.exactDepth?'exact '+mm(r.exactDepth):'',r.note].filter(Boolean).join(' \u00b7 ');
    }
    function customProfile(doc){
        var base=doc.base && validateProfile(snapshot(doc.base));
        var index=doc.rules.filter(function(r){return r.exception;}).concat(doc.rules.filter(function(r){return !r.exception;}));
        return {name:doc.name,doc:doc,revision:doc.revision,validate:checkOperation,
            rules:[doc.name+' / '+doc.revision+' / '+doc.date+' / '+doc.source,
                'Excep\u021bii, apoi reguli proprii, apoi baza declarat\u0103. Ad\u00e2ncimi efective \u00een mm.'].concat(
                index.map(ruleText),base?['Baz\u0103 mo\u0219tenit\u0103:'].concat(base.rules):['F\u0103r\u0103 regul\u0103: necesit\u0103 verificare.']),
        };
        function checkOperation(op){
            var panel=op.panel, d=op.diameter, z=op.real;
            if(op.issue || op.type===UNKNOWN || (op.type===THROUGH && op.side!=='cant' && op.side!=='fa\u021b\u0103') || !positive(d) || !positive(z) || !positive(panel.t))
                return manual(op.issue || 'Date geometrice insuficiente.');
            var kind=op.type===FACE?0:op.type===EDGE?2:op.side==='cant'?3:1;
            var dims=[panel.t,Math.max(panel.w,panel.h),Math.min(panel.w,panel.h),d];
            for(var i=0;i<index.length;i++){
                var r=index[i], unsure=false;
                if(r.type!==holeTypes[kind]) continue;
                if(r.material!=='*'){
                    var mat=labelKey(r.material), support=labelKey(panel.mat);
                    if(!support) unsure=true;
                    else if(!materialMatch(mat,support)) continue;
                }
                var matched=matchFields.every(function(k,n) {
                    if(!r[k]) return true;
                    if(!positive(dims[n])) {unsure=true;return true;}
                    return inRange(r[k],dims[n]);
                });
                if(!matched) continue;
                if(unsure) return manual('Suport sau dimensiuni neconfirmate: '+ruleText(r));
                var label=ruleText(r);
                for(var j=i+1;j<index.length && index[j].exception===r.exception;j++){
                    var other=index[j];
                    if(other.type===r.type && (other.material==='*' || materialMatch(labelKey(other.material),labelKey(panel.mat))) &&
                        matchFields.every(function(k,n){return inRange(other[k],dims[n]);}))
                        return manual('Mai multe reguli aplicabile aceluia\u0219i suport.');
                }
                function decision(status,advice,fix){
                    return {status:status,limit:label,advice:advice,notes:[label,advice],nominalFix:fix};
                }
                if(r.decision==='Interzis') return decision(FAIL,r.note || 'Opera\u021biune interzis\u0103');
                if(r.decision==='Verificare') return decision(REVIEW,r.note || 'Verificare manual\u0103');
                if(!r.diameters.some(function(v){return near(v,d);})) return decision(FAIL,'\u00d8 neadmis. Verifica\u021bi compatibilitatea feroneriei.');
                if(!op.source || !near(op.source.diameter,d)) return decision(REVIEW,'Diametrul nominal difer\u0103 de cel efectiv.');
                var target=null;
                if(r.exactDepth && !near(z,r.exactDepth)) target=r.exactDepth;
                if(r.minDepth && z<r.minDepth-EPS) target=r.minDepth;
                if(r.maxDepth && z>r.maxDepth+EPS) target=r.maxDepth;
                if(kind===1 || kind===3) return target ? decision(FAIL,'Verifica\u021bi str\u0103pungerea \u0219i grosimea.') : decision(OK,r.note);
                if(!Number.isFinite(op.offset) || op.offset<0 || !near(op.nominal-op.offset,z))
                    return decision(REVIEW,'Confirma\u021bi originea efectiv\u0103.');
                if(kind===0 && (target || z)>=panel.t-EPS) return decision(REVIEW,'Verifica\u021bi str\u0103pungerea panoului.');
                if(!target) return r.exactDepth || (r.minDepth && r.maxDepth) ? decision(OK,r.note) :
                    decision(REVIEW,'Limite de ad\u00e2ncime incomplete.');
                var fix=op.offset+target;
                if(!near(Number(mm(fix).replace(',','.'))-op.offset,target)) return decision(REVIEW,'Precizie insuficient\u0103.');
                return decision(FAIL,recommendation(op,target),r.exactDepth || (r.minDepth && r.maxDepth)?fix:null);
            }
            return base?base.validate(Object.assign({},op,{cup:cupRole(op.name,d,base)}),base):manual('Nicio regul\u0103 pentru aceast\u0103 opera\u021biune.');
        }
    }
    function technologySnapshot() {
        var path=require('path'), fs=require('fs');
        var file=path.join(process.env.LOCALAPPDATA || require('os').homedir(),'PAIC','Editor-gauri','profiles.json');
        var version=0, fault='', restored=false, entries=[], raw=null, storageError='';
        function verify(entries){
            ensure(Array.isArray(entries) && entries.length<=64,'Maximum 64 de profiluri.');
            var names=new Set();
            entries.forEach(function(doc){
                validateCustom(doc);
                var key=labelKey(doc.name);
                ensure(!names.has(key),'Denumire duplicat\u0103: '+doc.name);
                names.add(key);
            });
        }
        try {
            fileProfile=readProfile();
            ensure(canonical(baseData(fileProfile))===canonical(originalProfile),'Profil modificat. Importa\u021bi-l ca profil propriu.');
        } catch(e) {fault=String(e.message || e);fileProfile=null;}
        try {
            if(fs.existsSync(file)){
                ensure(fs.statSync(file).size<=4194304,'Registru prea mare.');
                raw=fs.readFileSync(file,'utf8');
                var doc=strictJson(raw,4194304);
                attributes(doc,['schema','version','restored','profiles']);
                ensure(doc.schema===1 && Number.isSafeInteger(doc.version) && doc.version>0 &&
                    typeof doc.restored==='boolean','Revizie registru invalid\u0103.');
                verify(doc.profiles);
                entries=doc.profiles;version=doc.version;restored=doc.restored;
            }
        } catch(err){storageError='Registru invalid: '+file+' / '+String(err.message || err);}
        function commit(items,recover) {
            var next=version+1, folder=path.dirname(file), lock=file+'.lock', part=file+'.part';
            verify(items);
            var contents=JSON.stringify({schema:1,version:next,restored:recover,profiles:items},null,2)+'\n';
            items.forEach(function(doc){ensure(Bytes.byteLength(JSON.stringify(doc,null,2),'utf8')<262144,'Profil prea mare pentru transfer JSON.');});
            ensure(Bytes.byteLength(contents,'utf8')<=4194304,'Registru prea mare.');
            if(!fs.existsSync(folder)) {
                if(!fs.existsSync(path.dirname(folder))){
                    try {fs.mkdirSync(path.dirname(folder));} catch(e){if(e.code!=='EEXIST') throw e;}
                }
                try {fs.mkdirSync(folder);} catch(e){if(e.code!=='EEXIST') throw e;}
            }
            var fd, owned=false, writing=false;
            try {
                fd=fs.openSync(lock,'wx');owned=true;fs.closeSync(fd);fd=null;
                var before=fs.existsSync(file)?fs.readFileSync(file,'utf8'):null;
                ensure(before===raw,'Registrul a fost schimbat de alt\u0103 sesiune. Redeschide\u021bi editorul.');
                fd=fs.openSync(part,'wx');writing=true;
                fs.writeFileSync(fd,contents,'utf8');fs.fsyncSync(fd);fs.closeSync(fd);fd=null;
                ensure(fs.readFileSync(part,'utf8')===contents,'Scriere incomplet\u0103.');
                fs.renameSync(part,file);writing=false;
                entries=items;restored=recover;version=next;raw=contents;storageError='';
            } finally {
                if(fd!=null) try{fs.closeSync(fd);}catch(_){}
                if(writing) try{fs.unlinkSync(part);}catch(_){}
                if(owned) try{fs.unlinkSync(lock);}catch(_){}
            }
        }
        function rebuild(){
            NUMINA=(restored && validateProfile(snapshot(originalProfile))) || fileProfile || null;
            profileIssue=[NUMINA?'':fault,storageError].filter(Boolean).join(' / ');
            profiles=[NUMINA || unregulated,unrestricted].concat(entries.map(customProfile));
        }
        function admin(req){
            var n=req.index, pos=n-2, list=snapshot(entries), item, selected=n;
            ensure(req.version===version && Number.isSafeInteger(n) && (profiles[n] || (req.action==='save' && req.create===true && n===profiles.length)),'List\u0103 modificat\u0103. Redeschide\u021bi editorul.');
            function jsonPath(){
                ensure(typeof req.path==='string' && path.isAbsolute(req.path) && /\.json$/i.test(req.path) &&
                    path.resolve(req.path).toLowerCase()!==path.resolve(file).toLowerCase(),'Alege\u021bi un alt fi\u0219ier JSON.');
                return req.path;
            }
            function send(doc){
                var out=jsonPath(), text=JSON.stringify(doc,null,2)+'\n';
                fs.writeFileSync(out,text,{encoding:'utf8',flag:'wx'});
                return {message:'JSON exportat: '+out};
            }
            if(req.action==='export'){
                ensure(n!==1 && profiles[n]!==unregulated,'Profilul nu poate fi exportat.');
                return send(n===0?baseData(NUMINA):list[pos]);
            }
            if(req.action==='import'){
                var input=jsonPath();
                ensure(fs.statSync(input).isFile() && fs.statSync(input).size<=262144,'Fi\u0219ier JSON nevalid sau prea mare.');
                item=strictJson(fs.readFileSync(input,'utf8'),262144);
                if(item.schema===1){
                    var legacy=validateProfile(item);
                    item={schema:2,name:'Import '+legacy.revision,revision:legacy.revision,date:new Date().toISOString().slice(0,10),
                        source:legacy.source.document,base:baseData(legacy),rules:[]};
                }
                return {draft:validateCustom(item)};
            }
            if(req.action==='restore'){
                ensure(!storageError,'Remedia\u021bi mai \u00eent\u00e2i registrul de profiluri: '+file);
                commit(list,true);
                fileProfile=validateProfile(snapshot(originalProfile));
                selected=0;
            } else {
                ensure(!storageError,'Registru deteriorat. Verifica\u021bi '+file);
                if(req.action==='delete'){
                    ensure(pos>=0 && pos<list.length,'Profil protejat.');
                    list.splice(pos,1); selected=0;
                } else {
                    ensure(req.action==='save','Ac\u021biune necunoscut\u0103.');
                    item=validateCustom(snapshot(req.doc));
                    ensure(pos>=0 && pos<=list.length && (pos<list.length || req.create===true),'Original protejat.');
                    ensure(req.create===true || list[pos].revision!==item.revision,'Actualiza\u021bi revizia \u00eenainte de salvare.');
                    if(req.create===true) {selected=list.length+2;list.push(item);}
                    else list[pos]=item;
                }
                commit(list,restored);
            }
            rebuild();
            return {selected:selected};
        }
        rebuild();
        return {admin:admin,metadata:function(){
            return {file:file,version:version,warning:profileIssue,types:holeTypes,policies:policies,
                profiles:profiles.map(function(p,i){return {name:p.name,rules:p.rules,doc:i===0 && NUMINA ?baseData(NUMINA):p.doc || null};})};
        }};
    }
    function evaluateOperation(op,p){
        return p===NUMINA && op.numina || p.validate(op,p);
    }
    function rowAssessment(row,p){
        var first=evaluateOperation(row.op,p);
        if(p!==NUMINA && p!==unrestricted && row.ops.length>1){
            for(var i=1;i<row.ops.length;i++){
                var v=evaluateOperation(row.ops[i],p);
                if(first.status!==v.status || first.limit!==v.limit || first.advice!==v.advice)
                    return manual('Rezultate diferite \u00een grup. Verifica\u021bi receptoarele \u00een Detalii.');
            }
        }
        return first;
    }
    function profileView(row,p){
        var v=present(row,p);
        return {limit:v.cols[3].replace(/\//g,'/ '),status:v.status,advice:v.cols[5],
            bad:v.status===FAIL,review:v.status===REVIEW,pass:v.status===OK,fix:suggestion(row,null,p),
            rank:v.status===FAIL?0:v.status===REVIEW?1:v.status===OK?2:3};
    }
    function adminMessage(req,payload,lookup){
        var response=catalog.admin(req);
        if(response.selected!==undefined){
            payload.technology=catalog.metadata();
            payload.profiles=payload.technology.profiles;
            payload.profile=response.selected;
            response.meta=payload.technology;
            response.records=payload.rows.map(function(r){
                var row=lookup.get(r.key);
                return {key:r.key,profiles:profiles.map(function(p){return profileView(row,p);})};
            });
            payload.rows.forEach(function(r,i){r.profiles=response.records[i].profiles;});
        }
        return response;
    }
    catalog=technologySnapshot();

    function recommendation(op, target) {
        if (!Number.isFinite(op.offset) || !positive(op.nominal) ||
            !near(op.nominal-op.offset,op.real) || !positive(op.source.diameter) ||
            !near(op.source.diameter,op.diameter)) {
            return 'Verific\u0103 manual ad\u00e2ncimea nominal\u0103 \u0219i originea.';
        }
        return '\u00d8'+mm(op.source.diameter)+' \u00d7 '+mm(op.offset+target)+' mm';
    }
    function validateNumina(op, profile) {
        profile=profile || NUMINA;
        var t=op.panel.t, d=op.diameter, depth=op.real, limits=[], errors=[], doubts=[], notes=[];
        var face=op.side==='fa\u021b\u0103', blind=op.mode===2, through=op.mode===1;
        var nominalFix=null, target=null, max=null, exact=null, allowed=null;
        if (op.issue) doubts.push(op.issue);
        if (blind && positive(t) && op.side==='cant' && positive(d) && d>=t-EPS)
            doubts.push('Confirma\u021bi dac\u0103 profilul iese prin fe\u021bele panoului.');
        if (op.side==='cant' && op.panel.cuts===undefined) doubts.push('Decupaje CNC neconfirmate');
        if (!positive(depth) || !positive(d)) {
            return {status:REVIEW,limit:'Date neconfirmate',advice:'Verific\u0103 diametrul \u0219i ad\u00e2ncimea',notes:doubts};
        }
        if (!positive(t)) doubts.push('Grosime lips\u0103');
        else if (near(t,profile.noFiber) && op.panel.family==='PFL') {
            limits.push('PFL '+mm(profile.noFiber)+' mm \u00b7 interzis');
            errors.push('Elimin\u0103 g\u0103urirea pe PFL');
        } else if (near(t,profile.throughOnly)) {
            limits.push(''+mm(profile.throughOnly)+' mm \u00b7 doar str\u0103puns\u0103 pe fa\u021b\u0103');
            if (blind || op.side==='cant') errors.push('Doar str\u0103pungere pe fa\u021b\u0103 la '+mm(profile.throughOnly)+' mm');
            else if (!through || !face) doubts.push('Verific\u0103 str\u0103pungerea pe fa\u021b\u0103');
        } else if (t<profile.standard[0]-EPS || t>profile.standard[1]+EPS) {
            limits.push('Standard '+profile.standard.join('-')+' mm');
            doubts.push('Verific\u0103 grosimea \u0219i excep\u021bia pentru front frezat');
        }
        if (/\b(hdf|hardboard)\b/.test(normalized(op.panel.mat)) && !op.panel.family) doubts.push('Confirmati categoria suportului fibros');

        if (!op.panel.mat || (!op.panel.family && near(t,profile.noFiber))) doubts.push('Material neconfirmat');
        var w=op.panel.w,h=op.panel.h,longSide=Math.max(w,h),shortSide=Math.min(w,h);
        if (!positive(w) || !positive(h)) doubts.push('Dimensiuni panou lips\u0103');
        else if (longSide>profile.maxPanel[0]+EPS || shortSide>profile.maxPanel[1]+EPS ||
                 !profile.minPanel.some(function(pair){return longSide>=pair[0]-EPS && shortSide>=pair[1]-EPS;}))
            errors.push('Panou \u00een afara dimensiunilor admise pentru g\u0103urire');
        if (op.side==='cant' && positive(shortSide) && shortSide<profile.trimBelow-EPS)
            doubts.push('Verifica\u021bi cantul retezat dup\u0103 aplicarea ABS');
        if (op.side==='cant' && op.panel.cuts) doubts.push('Verifica\u021bi intersec\u021bia cu decupajul CNC');
        if (/\b(blat|worktop|countertop)\b|\u0441\u0442\u043e\u043b\u0435\u0448\u043d/.test(normalized(op.panel.mat+' '+op.panel.name)))
            doubts.push('Confirma\u021bi fa\u021ba de prelucrare a blatului');
        if (op.panel.doubled) doubts.push('Confirmati dublarea: fara gaurire la panouri cu forme sau dimensiuni diferite');
        if (op.mode===2 && (!Number.isFinite(op.offset) || !near(op.nominal-op.offset,op.real)))
            doubts.push('Originea nominal\u0103 sau p\u0103trunderea nu este confirmat\u0103');
        if (blind && op.mode===2 && Number.isFinite(op.offset) && op.offset<0) doubts.push('Decalaj negativ neconfirmat');
        if (blind && face && positive(t) && depth>=t-EPS && !op.issue)
            doubts.push('Verifica\u021bi dac\u0103 orificiul a devenit str\u0103puns.');
        if (op.source && !near(op.source.diameter,d)) doubts.push('Diametrul nominal difer\u0103 de cel efectiv');
        if (face && through && op.cup===true)
            doubts.push('Cup\u0103 de balama cu mod str\u0103puns. Confirma\u021bi geometria.');
        if (face && (blind || through)) {
            allowed=profile.face;
            if (blind && near(d,profile.smallDiameter)) {
                allowed=[profile.smallDiameter];
                max=profile.smallMax;
            }
            if (blind && near(d,profile.cupDiameter)) {
                if (op.cup === true) {
                    if (near(t,profile.cupAt)) exact=profile.cup16;
                    else if (t>=profile.cupFrom-EPS) exact=profile.cup18;
                    else doubts.push('Ad\u00e2ncime cup\u0103 nespecificat\u0103');
                } else if (op.cup !== false) doubts.push('Confirm\u0103 dac\u0103 este cup\u0103 de balama');
            }
            if (blind && max===null && exact===null) {
                var supportKey=Object.keys(profile.maxFace).find(function(k){return near(t,Number(k));});
                if (op.panel.family==='PAL/MDF' && supportKey) {
                    max=profile.maxFace[supportKey];
                } else doubts.push('Maxim pe fa\u021b\u0103 nespecificat pentru acest suport');
            }
        } else if (op.side==='cant' && blind) {
            allowed=profile.edge;
            max=profile.edgeMax;
        } else doubts.push('Tip de opera\u021bie f\u0103r\u0103 regul\u0103 confirmat\u0103');
        if (allowed) {
            limits.push('\u00d8'+allowed.join('/'));
            if (!allowed.some(function (v) {return near(v,d);})) {
                errors.push('\u00d8 neadmis. Verific\u0103 compatibilitatea feroneriei');
            }
        }
        if (blind && exact!==null && positive(t) && exact>=t-EPS) doubts.push('Cupa dep\u0103\u0219e\u0219te grosimea');
        if (blind && max!==null && face && positive(t) && max>=t-EPS) doubts.push('Limita incompatibil\u0103 cu grosimea');
        if (blind) {
            limits.push(exact!==null ? 'cup\u0103 '+mm(exact) : mm(profile.blindMin)+'\u2026'+(max===null?'?':mm(max)));
            if (exact!==null && !near(depth,exact)) target=exact;
            else if (depth<profile.blindMin-EPS) target=profile.blindMin;
            else if (max!==null && depth>max+EPS) target=max;
            if (target!==null) {
                notes.push('Ad\u00e2ncime efectiv\u0103 \u00een afara limitei');
                if (!errors.length && !doubts.length && !op.issue && positive(op.nominal) &&
                    Number.isFinite(op.offset) && op.offset>=0 && near(op.nominal-op.offset,op.real) &&
                    op.source && near(op.source.diameter,d) && !(face && target>=t-EPS)) {
                    errors.push(recommendation(op,target));
                    nominalFix=op.offset+target;
                    var corrected=Number(mm(nominalFix).replace(',','.'))-op.offset;
                    if ((exact!==null && !near(corrected,exact)) || corrected<profile.blindMin-EPS ||
                        (max!==null && corrected>max+EPS)) nominalFix=null;
                }
                else errors.push('Verific\u0103 manual ad\u00e2ncimea nominal\u0103');
            }
        }
        if (doubts.length && !limits.length) limits.push('Control manual');
        if (op.issue) limits.push('verificare geometrie');
        return {status:errors.length?FAIL:doubts.length?REVIEW:OK,limit:limits.join(' \u00b7 '),
            advice:errors.concat(doubts).join(' / '),nominalFix:nominalFix,notes:notes.concat(errors,doubts)};
    }

    // CheckHole now uses the native Body association instead of testing a
    // midpoint against a bounding box (which also includes recesses and voids).
    function CheckHole(hole,panel) {
        return panel.UID!=null && hole.Body && hole.Body.UID===panel.UID;
    }
    function getAt(list,i) {
        return (get(list,'Holes') || get(list,'Items') || list)[i];
    }
    // Never reuse the inventory index for the write preflight.
    function cachedIndex(context,fast,old) {
        if (!fast || !old) return -1;
        var index=context.indices.get(fast);
        if (!index) {
            var holes=fast.Holes;
            if (!holes || !Number.isSafeInteger(holes.Count) || holes.Count<0) return -1;
            var count=holes.Count, items=get(holes,'Holes') || get(holes,'Items') || holes;
            index=new Map();
            for (var i=0;i<count;i++) {
                var h=items[i];
                if (h) index.set(h,index.has(h)?-1:i);
            }
            context.indices.set(fast,index);
        }
        return index.has(old) ? index.get(old) : -1;
    }
    function recurse(obj, inherited, visible, context) {
        if (!obj) throw Error('Obiect nativ lipsa.');
        var selected=inherited || obj.Selected===true;
        if (obj.Selected===true) context.anySelected=true;
        if (obj.UID!=null) {
            var id=String(obj.UID);
            if (!id.trim() || context.members.has(id)) throw Error('UID duplicat in model: '+id);
            context.members.set(id,{object:obj,selected:selected,visible:visible && obj.Visible!==false});
        }
        visible=visible && obj.Visible!==false;
        if (selected && obj.UID==null) throw Error('Selectie fara identificator nativ.');
        var panel=typeof objectTypeChecker!=='undefined' && typeof objectTypeChecker.ObjectIsPanel==='function' ?
            objectTypeChecker.ObjectIsPanel(obj) : get(obj,'AsPanel');
        if (panel===true || (panel && typeof panel==='object') || (typeof TFurnPanel==='function' && obj instanceof TFurnPanel) ||
            (!obj.List && typeof get(obj,'FindConnectedFasteners')==='function' && get(obj,'Contour') && positive(get(obj,'Thickness')))) {
            context.panels.push({obj:obj,selected:selected,visible:visible});
            return;
        }

        if (obj.List) {
            var children=obj.Objects || obj;
            if (!Number.isSafeInteger(obj.Count) || obj.Count<0) throw Error('List\u0103 de componente incomplet\u0103.');
            for (var i=0;i<obj.Count;i++) recurse(children[i],selected,visible,context);
        }
    }

    function OldPanel(entry, context) {
        var p=entry.obj, panel=readPanel(p), info=context.drilling.Bodies.FindBodyInfo(p);
        if (!info || !info.Holes) throw Error('G\u0103uriri indisponibile la '+panel.name);
        var holes=info.Holes;
        if (!Number.isSafeInteger(holes.Count) || holes.Count<0) throw Error('List\u0103 de g\u0103uriri incomplet\u0103 la '+panel.name);
        var items=get(holes,'Holes') || get(holes,'Items') || holes, count=holes.Count;
        for (var j=0;j<count;j++) {
            var h=items[j], fast=h.Fastener, old=get(h,'OldHole');
            if (!CheckHole(h,p)) throw Error('Panou receptor neconfirmat la '+panel.name);
            var index=cachedIndex(context,fast,old);
            var editable=index>=0 && fast.UID!=null && positive(old.Diameter) && Number.isFinite(old.Depth);
            var member=fast && context.members.get(String(fast.UID));
            if (!member || member.object!==fast || (context.definitions.has(old) && context.definitions.get(old)!==fast)) editable=false;
            var id=editable ? String(fast.UID)+'/'+index : 'unmapped/'+panel.uid+'/'+j;
            var source=context.sources.get(id);
            if (source && (source.old!==old || source.fast!==fast)) throw Error('Identitate duplicat\u0103 a g\u0103urii '+id);
            if (!source) {
                source={id:id, fast:fast, index:index, old:old, diameter:old && old.Diameter,
                    depth:old && old.Depth, mode:get(old,'DrillMode'), outside:false, receivers:[],operations:[]};
                context.sources.set(id,source);
            }
            source.receivers.push([panel.uid,entry.selected,entry.visible,panel.t,panel.w,panel.h,
                panel.mat,panel.lo,panel.hi,panel.bent,panel.cuts,panel.doubled]);
            if (!editable) {
                source.ambiguous=true;
                if (old) context.definitions.set(old,null);
            }
            if (!entry.visible || (member && !member.visible) || (context.selection && !entry.selected &&
                    !(member && member.selected))) {
                source.outside=true;
                continue;
            }
            var op=HoleFaceDepth(p,panel,h,fast,old);
            op.entry=['Position','Direction'].map(function(field){var pt=get(h,field);return pt?[pt.x,pt.y,pt.z]:null;});
            op.source=source;
            op.index=j;
            if (!editable) op.issue='Leg\u0103tura cu defini\u021bia original\u0103 nu este unic\u0103';
            if (get(get(h,'Contour'),'Count')>0 || get(get(old,'Contour'),'Count')>0) {
                op.issue='Gaur\u0103 cu profil special';
                source.special=true;
            }
            source.operations.push(op);
        }
    }
    // The factory name sometimes repeats the opening angle in a second
    // clause. Only discard that repetition with a matching article line.
    function articleIdentity(value) {
        var lines=value.trim().replace(/\s*\r\n?|\n/g,'\n').split('\n');
        var name=lines[0].replace(/\s+/g,' '), code=(lines[1]||'').trim();
        if (lines.length===2 && /^[\w.-]*[1-9][\w.-]*$/.test(code)) {
            var parts=name.split(/,\s+/), main=parts[0];
            name=parts.filter(function(part,i) {
                var angle=/^unghi de deschidere\s+(\d+(?:[.,]\d+)?\s*\u00b0)$/i.exec(part);
                return !i || !angle || main.split(/\s+/).indexOf(angle[1])===-1;
            }).join(', ');
        }
        return [name].concat(lines.slice(1)).join('\n');
    }
    function measure(value) {
        return Number.isFinite(value) ? Math.round(value/EPS) : null;
    }
    function configuration(op,source,cache) {
        var support=op.panel.family || normalized(op.panel.mat).split(/[,;]/)[0].trim();
        var conditions=[op.type,op.side,op.mode,op.diameter,op.real,op.nominal,op.offset,
            op.panel.t,op.panel.w,op.panel.h,op.panel.cuts,op.panel.doubled,/\b(blat|worktop|countertop)\b|\u0441\u0442\u043e\u043b\u0435\u0448\u043d/.test(normalized(op.panel.mat+" "+op.panel.name)),op.panel.family || op.panel.mat,support,op.cup,op.issue,source.diameter];
        var signature=cache && JSON.stringify(conditions);
        var rule=cache && cache.get(signature);
        if (!rule) {
            rule=NUMINA ? NUMINA.validate(op,NUMINA) : unregulated.validate(op);
            if (cache) cache.set(signature,rule);
        }
        op.numina=rule;
        // Keep feasibility, technological limits and the actual correction exact.
        // Entries and real depths are range-tested separately, never chained by rounding.
        return JSON.stringify([source.article || articleIdentity(op.name),op.type,op.side,op.mode,
            source.diameter,source.depth,source.mode,op.diameter,op.panel.t,
            support,rule.notes,rule.nominalFix==null,op.offset===null,op.entryShift===null,Number.isFinite(op.real),rule.status,rule.limit,rule.advice,
            op.issue,op.cup,!!source.outside,!!source.special,source.index<0 || !!source.ambiguous,source.operations.length>1]);
    }
    var TRANSFORM_NOISE_MM=0.001+1e-9;
    function fits(row,op) {
        // One micron is only a display tolerance on transformed measurements.
        // Never bridge a process boundary or let an outlier extend the bucket.
        return (!Number.isFinite(op.real) || Math.max(row.high,op.real)-Math.min(row.low,op.real)<=TRANSFORM_NOISE_MM) &&
            (op.entryShift===null || Math.max(row.last,op.entryShift)-Math.min(row.first,op.entryShift)<=TRANSFORM_NOISE_MM);
    }
    function inventory() {
        if (typeof NewHoleDrilling!=='function') throw Error('BAZIS nu expune calculul nativ NewHoleDrilling.');
        var context={selection:Model.SelectionCount>0,members:new Map(),panels:[],definitions:new Map(),
            sources:new Map(),indices:new Map(),drilling:NewHoleDrilling()};
        var roots=Model.Objects || Model;
        if (!Number.isSafeInteger(Model.Count) || Model.Count<0) throw Error('Structura modelului este incomplet\u0103.');
        for (var i=0;i<Model.Count;i++) recurse(roots[i],false,true,context);
        if (context.selection && !context.anySelected) throw Error('Selectie activa neidentificata. Nu se extinde la model.');
        if (!context.panels.length) return {rows:[],selection:context.selection};
        context.members.forEach(function(entry){
            var obj=entry.object, holes=get(obj,'Holes');
            if (!holes || !Number.isSafeInteger(holes.Count)) return;
            var items=get(holes,'Holes') || get(holes,'Items') || holes;
            for (var k=0;k<holes.Count;k++){
                var def=items[k];
                if (def) context.definitions.set(def,context.definitions.has(def)?null:obj);
            }
        });
        context.panels.forEach(function(e){if(e.obj.UID==null) throw Error('Panou fara UID.');});
        // All receivers are needed to detect a definition shared outside the selection.
        context.panels.forEach(function (entry) {context.drilling.AddBody(entry.obj);});
        context.drilling.AddFasteners(Model);
        context.drilling.DrillHoles();
        context.panels.forEach(function (entry) {OldPanel(entry,context);});
        var groups=new Map(), buckets=new Map(), rules=new Map(), names=new Map();
        context.sources.forEach(function (source) {
            if (source.old && context.definitions.get(source.old)===null) source.ambiguous=true;
            source.operations.forEach(function (op) {
                if (!names.has(op.name)) names.set(op.name,articleIdentity(op.name));
                source.article=names.get(op.name);
                var key=configuration(op,source,rules);
                var bucket=buckets.get(key);
                if (!bucket) {bucket=[];buckets.set(key,bucket);}
                var row=bucket.find(function (item){return fits(item,op);});
                if (!row) {
                    row={op:op,ops:[],sources:new Map(),draft:{diameter:'',depth:'',remove:false},
                        low:op.real,high:op.real,first:op.entryShift,last:op.entryShift};
                    bucket.push(row);
                    // The first native operation identifies the row throughout this session.
                    row.key=JSON.stringify([source.id,op.panel.uid,op.index]);
                    if (groups.has(row.key)) throw Error('Opera\u021bie nativ\u0103 duplicat\u0103.');
                    groups.set(row.key,row);
                }
                row.low=Math.min(row.low,op.real);
                row.high=Math.max(row.high,op.real);
                row.first=Math.min(row.first,op.entryShift);
                row.last=Math.max(row.last,op.entryShift);
                row.ops.push(op);
                row.sources.set(source.id,source);
            });
        });
        // Stable native identity survives filtering, regrouped display order and profile changes.
        var drafts=new Map();
        groups.forEach(function (row) {
            drafts.set(row.key,row.draft);
        });
        return {rows:Array.from(groups.values()),members:context.members,byKey:groups,drafts:drafts,drilling:context.drilling,selection:context.selection};
    }

    // FurnNew collects requests before NewPanel writes anything. Never find a
    // target by its display name, rounded measurements or the filtered UI index.
    function parseInput(input) {
        var s=String(input==null?'':input).trim();
        if (!s || /^0+(?:[.,]0*)?$|^[.,]0+$/.test(s)) return null;
        if (!/^(?:\d+(?:[.,]\d*)?|[.,]\d+)$/.test(s) || !positive(Number(s.replace(',','.')))) {
            throw Error('Introdu un num\u0103r pozitiv \u00een mm. Gol sau zero p\u0103streaz\u0103 valoarea. Folose\u0219te \u0218terge pentru dezactivare.');
        }
        var value=Number(s.replace(',','.'));
        if (/[.,]\d{5}\d*[1-9]/.test(s) || value>Number.MAX_SAFE_INTEGER || !positive(value) || Number(value.toFixed(5))!==value)
            throw Error('Precizie nereprezentabil\u0103: maximum 5 zecimale \u00een mm.');
        return value;
    }
    function blocked(row) {
        var src=row.op.source;
        if (src.ambiguous || src.index<0 || !src.fast || src.fast.UID==null || !positive(src.diameter) || !Number.isFinite(src.depth) || src.depth<0) return 'Defini\u021bia original\u0103 nu a putut fi identificat\u0103 univoc.';
        if (src.outside) return 'Aceea\u0219i defini\u021bie afecteaz\u0103 un panou ascuns sau din afara selec\u021biei.';
        if (src.special) return 'Profil special. Verific\u0103 defini\u021bia \u00een feronerie.';
        return '';
    }
    function FurnNew(rows) {
        var plan=new Map();
        rows.forEach(function (row) {
            var draft=row.draft, remove=draft.remove;
            var dia=remove ? 0 : parseInput(draft.diameter), depth=remove ? 0 : parseInput(draft.depth);
            if (dia===null && depth===null) return;
            var reason=blocked(row);
            if (reason) throw Error(row.op.name+' \u2014 '+reason);
            row.sources.forEach(function (s) {
                var old=plan.get(s.id);
                if (!old) {
                    old={source:s,diameter:null,depth:null,remove:remove};
                    plan.set(s.id,old);
                }
                if (old.remove!==remove || (dia!==null && old.diameter!==null && old.diameter!==dia) ||
                    (depth!==null && old.depth!==null && old.depth!==depth)) {
                    throw Error('Cereri contradictorii pe aceea\u0219i gaur\u0103 din '+row.op.name+'. Verific\u0103 r\u00e2ndurile comune.');
                }
                if (dia!==null) old.diameter=dia;
                if (depth!==null) old.depth=depth;
            });
        });
        var edits=[],liveIndex={indices:new Map()};
        plan.forEach(function (change) {
            var s=change.source;
            if (change.depth===s.depth) change.depth=null;
            if (change.diameter===s.diameter) change.diameter=null;
            if (change.depth===null && change.diameter===null) return;
            if (s.outside || s.special || s.ambiguous || get(s.old,'DrillMode')!==s.mode || String(s.fast.UID)+'/'+s.index!==s.id || cachedIndex(liveIndex,s.fast,s.old)!==s.index || s.old.Diameter!==s.diameter || s.old.Depth!==s.depth) {
                throw Error('Defini\u021bia feroneriei s-a schimbat. Redeschide editorul.');
            }
            edits.push(change);
        });
        return edits;
    }
    function confirmScope(data,edits) {
        if (!edits.length) return;
        var current=inventory(), live=new Map();
        function stale(){throw Error('Selectie, geometrie sau definitie schimbata. Redeschide editorul.');}
        if (current.selection!==data.selection || !current.members || current.members.size!==data.members.size) stale();
        data.members.forEach(function(a,id){
            var b=current.members.get(id);
            if (!b || b.object!==a.object || b.selected!==a.selected || b.visible!==a.visible) stale();
        });
        current.rows.forEach(function(r){r.sources.forEach(function(src){live.set(src.id,src);});});
        function witness(s){
            return JSON.stringify([s.mode,s.diameter,s.depth,s.receivers,s.operations.map(function(o){
                return [o.panel,o.index,o.mode,o.side,o.real,o.diameter,o.offset,o.entryShift,o.issue,o.name,o.entry,o.origin];
            })]);
        }
        edits.forEach(function(edit){
            var src=edit.source, next=live.get(src.id);
            if (!next || next.old!==src.old || next.fast!==src.fast || next.outside || next.special ||
                next.ambiguous || witness(next)!==witness(src)) stale();
        });
    }
    function accepted(actual,expected) {
        return Number.isFinite(actual) && Number.isFinite(expected) &&
            (expected===0 ? actual===0 : actual>0 && Math.abs(actual-expected)<=Math.min(EPS,1e-7*Math.abs(expected)));
    }

    function NewPanel(edits) {
        if (!edits.length) return;
        if (typeof Action==='undefined' || !Action || typeof Action.Revert!=='function' || typeof Action.Commit!=='function' ||
            typeof StartEditing!=='function' || typeof Undo==='undefined' || !Undo || typeof Undo.Changing!=='function')
            throw Error('BAZIS: tranzactie indisponibila. Nu s-a scris nimic.');
        var opened=false;
        try {
            if (typeof Model==='undefined') throw Error('Model indisponibil.');
            if (Undo.Changing(Model)===false) throw Error('BAZIS a refuzat inregistrarea Undo.');
            opened=true;
            if (StartEditing(Model)===false) throw Error('BAZIS a refuzat editarea.');
            edits.forEach(function (change) {
                var hole=change.source.old;
                if (change.diameter!==null) hole.Diameter=change.diameter;
                // As in NUMINA 02, write the requested nominal value with no entry offset.
                if (change.depth!==null) hole.Depth=change.depth;
            });
            edits.forEach(function (change) {
                var s=change.source;
                if (!accepted(s.old.Diameter,change.diameter===null?s.diameter:change.diameter) ||
                    !accepted(s.old.Depth,change.depth===null?s.depth:change.depth)) {
                    throw Error('BAZIS a respins valorile pentru '+s.fast.Name);
                }
            });
            if (Action.Commit()===false) throw Error('Commit refuzat de BAZIS.');
        } catch (failure) {
            if (opened) {
                try {
                    if (Action.Revert()===false) throw Error('Revert refuzat');
                    edits.forEach(function(change){
                        var src=change.source;
                        if (src.old.Diameter!==src.diameter || src.old.Depth!==src.depth) throw Error('recitire diferita');
                    });
                } catch (rollback) {
                    throw Error('Restaurare neconfirmat\u0103. Verifica\u021bi proiectul \u00eenainte de salvare. '+
                        String(rollback && rollback.message || rollback)+' / '+String(failure && failure.message || failure));
                }
            }
            throw failure;
        }
    }

    function title(row) {
        var op=row.op, panel=op.panel;
        var name=op.name.replace(/[\r\n]+/g,' \u00b7 ').trim() || 'Feronerie f\u0103r\u0103 nume';
        var context=(panel.family || (panel.mat && 'Alt material') || 'Material ?')+' '+mm(panel.t)+' mm';
        return name+'\n'+context+(op.type===THROUGH ? ' \u00b7 '+op.side : '');
    }
    function present(row, profile) {
        var op=row.op, result=rowAssessment(row,profile);
        var warning=blocked(row);
        var info=result.advice;
        if (warning) info=warning+' '+info;
        if (Array.from(row.sources.values()).some(function(s){return s.operations.length>1;})) info+=' Defini\u021bie comun\u0103 mai multor opera\u021bii.';
        var depth=mm(op.source.depth);
        return {row:row,status:result.status,cols:[title(row),mm(op.source.diameter),
            depth,result.limit,result.status,info.trim() || '\u2014',String(row.ops.length)]};
    }

    // Embedded STA dialog. Private per-session JSON; no inherited pipes or EOF handshake.
    var gridProgram=`
$ErrorActionPreference='Stop'
$job=$env:PAIC_EG_SESSION
$utf=[Text.Encoding]::UTF8
$signal=[IO.Path]::Combine($job,'phase')
$answer=[IO.Path]::Combine($job,'answer.json')
$partial=[IO.Path]::Combine($job,'answer.part')
$phase='PowerShell STA'
$reply=@{kind='cancel'}
$owner=$null
try {
    [IO.File]::WriteAllText($signal,$phase,$utf)
    if($PSVersionTable.PSVersion -lt [version]'5.1'){throw 'Windows PowerShell 5.1 necesar.'}
    if($ExecutionContext.SessionState.LanguageMode -ne 'FullLanguage'){throw 'Politica locala nu permite dialogul Windows Forms.'}
    if([Threading.Thread]::CurrentThread.GetApartmentState() -ne 'STA'){throw 'Windows Forms necesit\u0103 STA.'}
    $owner=[Diagnostics.Process]::GetProcessById([int]$env:PAIC_EG_HOST)
    if($owner.HasExited){throw 'Procesul gazd\u0103 a fost \u00eenchis.'}
    Add-Type -AssemblyName System.Windows.Forms
    Add-Type -AssemblyName System.Drawing
    [Windows.Forms.Application]::SetUnhandledExceptionMode([Windows.Forms.UnhandledExceptionMode]::ThrowException)
    [Windows.Forms.Application]::EnableVisualStyles()
    $phase='citirea inventarului'
    [IO.File]::WriteAllText($signal,$phase,$utf)
    $inputFile=[IO.Path]::Combine($job,'inventory.json')
    $payload=ConvertFrom-Json -InputObject ([IO.File]::ReadAllText($inputFile,$utf))
    [IO.File]::Delete($inputFile)
    if($null -eq $payload.rows){throw 'Inventar lips\u0103.'}
    $phase='ini\u021bializarea grilei'
    [IO.File]::WriteAllText($signal,$phase,$utf)
$form=[Windows.Forms.Form]::new()
$form.Text='PAIC \u2013 Editor g\u0103uri'
$form.Text+='  01.8'
$form.StartPosition='Manual'
$form.ShowInTaskbar=$true
$form.Font=[Drawing.Font]::new('Segoe UI',9)
$form.AutoScaleMode='None'
$unit=$form.CreateGraphics()
try {$dpi=$unit.DpiX/96.0} finally {$unit.Dispose()}
function px($n){return [int][Math]::Round($dpi*$n)}
$area=[Windows.Forms.Screen]::FromHandle($owner.MainWindowHandle).WorkingArea
$form.MinimumSize=[Drawing.Size]::new([Math]::Min((px 910),$area.Width),[Math]::Min((px 365),$area.Height))
$form.Size=[Drawing.Size]::new([Math]::Min((px 1330),$area.Width),[Math]::Min((px 755),$area.Height))
$form.Left=$area.Left+[int](($area.Width-$form.Width)/2)
$form.Top=$area.Top+[int](($area.Height-$form.Height)/2)
$form.BackColor=[Drawing.Color]::FromArgb(245,247,249)
function widget($control,$parent,$caption,$x,$y,$w,$h){
    $control.Text=$caption
    $control.SetBounds((px $x),(px $y),(px $w),(px $h))
    $parent.Controls.Add($control)
    return $control
}
$tabs=widget ([Windows.Forms.TabControl]::new()) $form '' 0 0 850 500
$tabs.Dock='Fill'
$editor=[Windows.Forms.TabPage]::new('Editor g\u0103uri')
$settings=[Windows.Forms.TabPage]::new('Set\u0103ri profiluri')
$tabs.TabPages.Add($editor)
$tabs.TabPages.Add($settings)
$bar=widget ([Windows.Forms.Panel]::new()) $editor '' 0 0 860 68
$bar.Dock='Top'
$bottom=widget ([Windows.Forms.Panel]::new()) $editor '' 0 0 860 46
$bottom.Dock='Bottom'
$choice=widget ([Windows.Forms.ComboBox]::new()) $bar '' 10 8 254 26
$choice.DropDownStyle='DropDownList'
$choice.DropDownWidth=px 470
foreach($p in $payload.profiles){[void]$choice.Items.Add($p.name)}
$choice.SelectedIndex=$payload.profile
$filter=widget ([Windows.Forms.ComboBox]::new()) $bar '' 278 8 246 27
$filter.DropDownStyle='DropDownList'
$filter.Items.AddRange([object[]]@('Toate','Neconforme','Necesit\u0103 verificare','Conforme','Editate'))
$filter.SelectedIndex=$payload.filter
$rules=widget ([Windows.Forms.Button]::new()) $bar 'Reguli profil' 532 5 114 30
$summary=widget ([Windows.Forms.Label]::new()) $bar '' 10 38 820 25
$summary.Width=$bar.ClientSize.Width-(px 20)
$summary.Anchor='Top,Left,Right'
$summary.TextAlign='MiddleLeft'
$summary.AutoEllipsis=$true
$help=widget ([Windows.Forms.Label]::new()) $bottom 'Dublu clic pe recomandare \u00b7 mm nominali \u00b7 gol sau 0 = p\u0103streaz\u0103 \u00b7 \u0218terge = \u00d80 \u00d7 0' 10 8 570 30
$help.TextAlign='MiddleLeft'
$help.AutoEllipsis=$true
$help.Width=$bottom.ClientSize.Width-(px 245)
$help.Anchor='Top,Left,Right'
$apply=widget ([Windows.Forms.Button]::new()) $bottom 'Aplic\u0103' 0 7 102 31
$cancel=widget ([Windows.Forms.Button]::new()) $bottom 'Anulare' 0 7 102 31
$apply.Left=$bottom.ClientSize.Width-(px 224)
$cancel.Left=$bottom.ClientSize.Width-(px 113)
$apply.Anchor=$cancel.Anchor='Top,Right'
$cancel.CausesValidation=$false
$cancel.DialogResult='Cancel'
$form.CancelButton=$cancel
$grid=[Windows.Forms.DataGridView]::new()
$grid.Dock='Fill'
$editor.Controls.Add($grid)
$grid.BringToFront()
$grid.AllowUserToAddRows=$false
$grid.AllowUserToDeleteRows=$false
$grid.AllowUserToResizeRows=$false
$grid.AllowUserToResizeColumns=$false
$grid.AllowUserToOrderColumns=$false
$grid.RowHeadersVisible=$false
$grid.VirtualMode=$true
$grid.MultiSelect=$false
$grid.AutoSizeColumnsMode='Fill'
$grid.AutoSizeRowsMode='None'
$grid.ColumnHeadersHeightSizeMode='DisableResizing'
$grid.ColumnHeadersHeight=px 44
$grid.RowTemplate.Height=px 42
$grid.EnableHeadersVisualStyles=$false
$grid.ColumnHeadersDefaultCellStyle.BackColor=[Drawing.Color]::FromArgb(43,65,84)
$grid.ColumnHeadersDefaultCellStyle.ForeColor=[Drawing.Color]::White
$grid.ColumnHeadersDefaultCellStyle.Alignment='MiddleCenter'
$grid.ColumnHeadersDefaultCellStyle.WrapMode='True'
$grid.BackgroundColor=[Drawing.Color]::White
$grid.GridColor=[Drawing.Color]::FromArgb(196,206,214)
$grid.CellBorderStyle='Single'
$grid.DefaultCellStyle.Padding=[Windows.Forms.Padding]::new((px 3),0,(px 3),0)
$grid.DefaultCellStyle.Alignment='MiddleCenter'
$grid.DefaultCellStyle.SelectionBackColor=[Drawing.Color]::FromArgb(214,232,248)
$grid.DefaultCellStyle.SelectionForeColor=[Drawing.Color]::Black
$grid.DefaultCellStyle.ForeColor=[Drawing.Color]::FromArgb(30,46,61)
$grid.EditMode='EditOnEnter'
$grid.StandardTab=$false
$grid.ClipboardCopyMode='Disable'
$grid.ShowCellToolTips=$false
$grid.DefaultCellStyle.NullValue=''
$weights=@(237,72,80,164,108,214,92,60,78,86)
$mins=@(145,62,69,121,88,157,81,56,64,69)
for($i=0;$i -lt 10;$i++){
    $col=switch($i){
        6 {[Windows.Forms.DataGridViewButtonColumn]::new()}
        7 {[Windows.Forms.DataGridViewCheckBoxColumn]::new()}
        default {[Windows.Forms.DataGridViewTextBoxColumn]::new()}
    }
    $col.HeaderText=$payload.headers[$i]
    $col.ReadOnly=$i -lt 7
    $col.SortMode='NotSortable'
    $col.MinimumWidth=px $mins[$i]
    $col.FillWeight=$weights[$i]
    if($i -in 0,3,5){
        $col.DefaultCellStyle.Alignment='MiddleLeft'
        $col.HeaderCell.Style.Alignment='MiddleLeft'
        $col.DefaultCellStyle.WrapMode='True'
    }
    if($i -eq 4){$col.DefaultCellStyle.WrapMode='True'}
    if($i -ge 8){$col.DefaultCellStyle.BackColor=[Drawing.Color]::FromArgb(244,249,254)}
    [void]$grid.Columns.Add($col)
}
# No per-row controls. The visible list contains references to the original records.
$state=@{view=@();rebuilding=$false;result=$null;failure=$null;widths='';profile=-1;
    sort=$payload.sort;down=$payload.descending;profileChanged=$false;stats='';groups=@();heads=@();
    measure=@{};details=@{};edits=0;showing=$false}
# Painting must not enter the PowerShell interpreter on every request.
# Compile the virtual getter once, entirely in memory, over arrays of references.
$matrix=[Collections.Generic.List[object[]]]::new()
$ex=[Linq.Expressions.Expression]
$senderArg=$ex::Parameter([object],'sender')
$cellArg=$ex::Parameter([Windows.Forms.DataGridViewCellValueEventArgs],'cell')
$table=$ex::Constant($matrix)
$ri=$ex::Property($cellArg,'RowIndex')
$ci=$ex::Property($cellArg,'ColumnIndex')
$valid=$ex::AndAlso($ex::GreaterThanOrEqual($ri,$ex::Constant(0)),$ex::LessThan($ri,$ex::Property($table,'Count')))
$read=$ex::Call($table,$matrix.GetType().GetMethod('get_Item'),[Linq.Expressions.Expression[]]@($ri))
$assign=$ex::Assign($ex::Property($cellArg,'Value'),$ex::ArrayIndex($read,$ci))
$signature=[Windows.Forms.DataGridViewCellValueEventHandler]
$getter=$ex::Lambda($signature,$ex::IfThen($valid,$assign),[Linq.Expressions.ParameterExpression[]]@($senderArg,$cellArg)).Compile()
$grid.add_CellValueNeeded($getter)
$buffer=$grid.GetType().GetProperty('DoubleBuffered',[Reflection.BindingFlags]'Instance,NonPublic')
if($null -ne $buffer){$buffer.SetValue($grid,$true,$null)}
function isEdited($r) {
    if($r.cells[7]){return $true}
    foreach($n in $r.cells[8],$r.cells[9]){
        if($n -and $n.Trim() -and $n.Trim() -notmatch '^(?:0+(?:[.,]0*)?|[.,]0+)$'){return $true}
    }
    return $false
}
function updateSummary {
    $bad=$state.counts[0];$check=$state.counts[1]
    $summary.Text='Estimare dimensional\u0103 / '+$payload.scope+'   \u00b7   '+$totalCount+' g\u0103uriri   \u00b7   '+$bad+' neconforme   \u00b7   '+$check+' de verificat   \u00b7   '+$state.stats+'   \u00b7   '+$state.edits+' editate'
}
# Estimates travel over the existing local session. Only changed definitions
# and their other receiving rows participate. Stale replies cannot win.
function showEstimate($r) {
    $state.counts[$r.statusOrder]-=$r.count
    $v=$r.profiles[$state.profile]
    $p=$r.preview
    if($p -and $state.profile -eq 1 -and $p.status -ne 'Dezactivat'){$p=$v}
    $r.cells[3]=$v.limit
    $r.cells[4]=$v.status
    $r.cells[5]=$v.advice
    $r.statusOrder=$v.rank
    if($p){
        $r.cells[3]=$p.limit
        $r.cells[4]=$v.status+[Environment]::NewLine+'Propus: '+$p.status
        $r.cells[5]=$p.advice
        $r.statusOrder=$p.rank
    }
    $state.counts[$r.statusOrder]+=$r.count
    if($null -ne $r.line){
        $r.line.Cells[4].Style.BackColor=$colors[$r.statusOrder]
        if($r.line.Index -ge 0){$grid.InvalidateRow($r.line.Index)}
    }
}
function queueEstimate($r,$dia,$dep) {
    if($r.heading -or $r.locked){return}
    $signature=@($r.cells[7],$dia,$dep) -join '|'
    if($signature -ceq $r.signature){return}
    $r.signature=$signature
    foreach($key in @($r.key)+$r.links){
        $item=$byKey[$key]
        $item.rev++
        $pendingRows[$key]=$item
        $item.preview=@{status='Necesit\u0103 verificare';rank=1;limit=$item.profiles[$state.profile].limit;advice='Se verific\u0103...';fix=''}
        showEstimate $item
    }
    updateSummary
    $state.due=[DateTime]::UtcNow.AddMilliseconds(120)
}
$state.counts=@(0,0,0,0)
$totalCount=($payload.rows | Measure-Object -Property count -Sum).Sum
$byKey=@{}
$pendingRows=@{}
$state.due=[DateTime]::MinValue
$checkReq=[IO.Path]::Combine($job,'check.req')
$checkOut=[IO.Path]::Combine($job,'check.json')
$checks=[Windows.Forms.Timer]::new()
$checks.Interval=80
$checks.add_Tick({
    $cell=$grid.CurrentCell
    if($grid.IsCurrentCellInEditMode -and $cell -and $cell.ColumnIndex -ge 8 -and $grid.EditingControl -is [Windows.Forms.TextBoxBase]){
        $r=$state.view[$cell.RowIndex]
        $d=$r.cells[8];$z=$r.cells[9]
        if($cell.ColumnIndex -eq 8){$d=$grid.EditingControl.Text}else{$z=$grid.EditingControl.Text}
        queueEstimate $r $d $z
    }
    if($state.waiting -and [IO.File]::Exists($checkOut)){
        $answers=ConvertFrom-Json -InputObject ([IO.File]::ReadAllText($checkOut,$utf))
        [IO.File]::Delete($checkOut)
        $state.waiting=$false
        $resized=@()
        foreach($a in $answers){
            $r=$byKey[$a.key]
            if($r.rev -ne $a.rev){continue}
            if($r.line.Index -ge 0){$resized+=$r.line.Index}
            $r.preview=$a.view
            showEstimate $r
            if($state.sort -eq 4){$state.ordered=$null}
        }
        updateSummary
        if($resized.Count){sizeRows $resized}
    }
    if($state.waiting -or !$pendingRows.Count -or [DateTime]::UtcNow -lt $state.due -or [IO.File]::Exists($checkReq)){return}
    $batch=foreach($r in $pendingRows.Values){
        $d=$r.cells[8];$z=$r.cells[9]
        if($cell -and $cell.RowIndex -eq $r.line.Index -and $grid.EditingControl -is [Windows.Forms.TextBoxBase]){
            if($cell.ColumnIndex -eq 8){$d=$grid.EditingControl.Text}
            if($cell.ColumnIndex -eq 9){$z=$grid.EditingControl.Text}
        }
        @{profile=$state.profile;key=$r.key;rev=$r.rev;remove=$r.cells[7];diameter=[string]$d;depth=[string]$z}
    }
    $json=ConvertTo-Json -InputObject @($batch) -Compress
    [IO.File]::WriteAllText($checkReq+'.part',$json,$utf)
    [IO.File]::Move($checkReq+'.part',$checkReq)
    $state.waiting=$true
    $pendingRows.Clear()
})
$grid.add_CellEndEdit({
    param($o,$e)
    if(!$state.rebuilding -and $e.RowIndex -ge 0 -and $e.ColumnIndex -ge 8){
        $r=$state.view[$e.RowIndex]
        queueEstimate $r $r.cells[8] $r.cells[9]
    }
})
$grid.add_CellDoubleClick({
    param($o,$e)
    if($e.ColumnIndex -ne 5 -or $e.RowIndex -lt 0 -or $state.profile -eq 1){return}
    $r=$state.view[$e.RowIndex]
    if($r.heading -or $r.locked -or $r.cells[7]){return}
    finishInput
    $fix=if($r.preview){$r.preview.fix}else{$r.profiles[$state.profile].fix}
    if(!$fix){return}
    if(([string]$r.cells[9]).Trim() -and ([string]$r.cells[9]).Trim().Replace(',','.') -ne $fix.Replace(',','.')){
        if([Windows.Forms.MessageBox]::Show($form,('\u00cenlocuie\u0219ti ad\u00e2ncimea introdus\u0103 cu '+$fix+' mm?'),'Recomandare','YesNo','Question','Button2') -ne 'Yes'){return}
    }
    if($r.preview -and $r.preview.fix -ne $fix){return}
    $r.cells[9]=$fix
    remember $r
    $grid.InvalidateRow($e.RowIndex)
})
function remember($r) {
    queueEstimate $r $r.cells[8] $r.cells[9]
    $changed=isEdited $r
    if($r.edited -eq $changed){return}
    $r.edited=$changed
    if($changed){$state.edits++}else{$state.edits--}
    updateSummary
    # Row removal while the virtual editor is committing would reuse the
    # current display index. Defer leaving the Edited view until focus moves.
    if(!$changed -and $filter.SelectedIndex -eq 4){$state.prune=$true}
}
$grid.add_CellBeginEdit({
    param($o,$e)
    if($state.rebuilding -or $e.RowIndex -lt 0 -or $e.RowIndex -ge $state.view.Count){$e.Cancel=$true;return}
    $r=$state.view[$e.RowIndex]
    if($state.rebuilding -or $r.heading -or $r.locked -or ($e.ColumnIndex -gt 7 -and $r.cells[7])){$e.Cancel=$true}
})
$grid.add_CellValuePushed({
    param($o,$e)
    if($state.rebuilding -or $e.RowIndex -lt 0 -or $e.RowIndex -ge $state.view.Count -or $e.ColumnIndex -lt 7){return}
    $r=$state.view[$e.RowIndex]
    if($r.heading -or $r.locked){return}
    if($e.ColumnIndex -eq 7){$r.cells[7]=[bool]$e.Value}
    else{$r.cells[$e.ColumnIndex]=[string]$e.Value}
    remember $r
})
$grid.add_CurrentCellDirtyStateChanged({
    if($grid.IsCurrentCellDirty -and $grid.CurrentCell.ColumnIndex -eq 7){
        [void]$grid.CommitEdit([Windows.Forms.DataGridViewDataErrorContexts]::Commit)
        $grid.InvalidateRow($grid.CurrentCell.RowIndex)
    }
})
function finishInput {
    if(!$grid.IsCurrentCellInEditMode){return}
    $cell=$grid.CurrentCell
    $owner=$state.view[$cell.RowIndex]
    $index=$cell.ColumnIndex
    $editor=$grid.EditingControl
    $pending=if($editor -is [Windows.Forms.TextBoxBase]){$editor.Text}
    if(!$grid.EndEdit()){throw ('Nu s-a putut \u00eencheia editarea c\u00e2mpului activ. '+$state.failure)}
    if($null -ne $pending -and $index -ge 8 -and !$owner.locked -and !$owner.heading){
        $owner.cells[$index]=[string]$pending
        remember $owner
    }
}
$grid.add_DataError({
    param($o,$e)
    $state.failure='C\u00e2mp invalid: '+$e.Exception.Message
    $e.ThrowException=$false
    $e.Cancel=$true
})
$grid.add_CellContentClick({
    param($o,$e)
    if($e.ColumnIndex -ne 6 -or $e.RowIndex -lt 0){return}
    $r=$state.view[$e.RowIndex]
    if($r.heading){return}
    finishInput
    $info=[Windows.Forms.Form]::new()
    try {
        $info.Text='Detalii'
        $info.StartPosition='CenterParent'
        $info.Size=[Drawing.Size]::new((px 705),(px 460))
        $box=[Windows.Forms.TextBox]::new()
        $box.Multiline=$true
        $box.ReadOnly=$true
        $box.ScrollBars='Vertical'
        $box.Dock='Fill'
        $box.Font=$form.Font
        $box.Text='Se \u00eencarc\u0103 detaliile\u2026'
        $info.Controls.Add($box)
        $key=[string]$r.key
        $probe=[Windows.Forms.Timer]::new()
        $probe.Interval=90
        $req=[IO.Path]::Combine($job,'details.req')
        $tempReq=$req+'.part'
        $response=[IO.Path]::Combine($job,'details.txt')
        $begin=[DateTime]::UtcNow
        $probe.add_Tick({
            if(!$state.details.ContainsKey($key) -and [IO.File]::Exists($response)){
                $body=[IO.File]::ReadAllText($response,$utf)
                [IO.File]::Delete($response)
                $cut=$body.IndexOf([char]10)
                if($cut -gt 0){$state.details.Clear();$state.details[$body.Substring(0,$cut)]=$body.Substring($cut+1)}
            }
            if($state.details.ContainsKey($key)){
                $probe.Stop()
                $box.Text=($state.details[$key]+[Environment]::NewLine+$r.cells[3]+[Environment]::NewLine+$r.cells[4]+[Environment]::NewLine+$r.cells[5]) -replace '\\r?\\n',[Environment]::NewLine
                $box.SelectionStart=0
            } elseif(([DateTime]::UtcNow-$begin).TotalSeconds -gt 6){
                $probe.Stop()
                $box.Text='Detalii indisponibile: BAZIS nu a r\u0103spuns \u00een timp util.'
            } elseif(![IO.File]::Exists($req)){
                [IO.File]::WriteAllText($tempReq,$key,$utf)
                [IO.File]::Move($tempReq,$req)
            }
        })
        try {
            $probe.Start()
            [void]$info.ShowDialog($form)
        } finally {$probe.Dispose()}
    } finally {$info.Dispose()}
})
# Reuse wrapped heights, including for previously hidden rows. A resize of
# the form that only changes height needs no text measurement.
$flags=[Windows.Forms.TextFormatFlags]'WordBreak,NoPrefix,TextBoxControl'
$one=px 41
$band=px 27
$pad=px 8
$gap=px 12
function sizeRows($indices) {
    if($state.rebuilding -or !$state.view.Count){return}
    $widths=foreach($k in 0,3,4,5){$grid.Columns[$k].Width}
    $signature=$widths -join ':'
    if($state.widths -ne $signature){$indices=0..($state.view.Count-1)}
    elseif(!$indices.Count){return}
    $state.widths=$signature
    $grid.SuspendLayout()
    try {
        $sizes=@{}
        $kinds=0,3,4,5
        for($n=0;$n -lt 4;$n++){
            $sizes[$kinds[$n]]=[Drawing.Size]::new([Math]::Max(12,$widths[$n]-$gap),32000)
        }
        foreach($i in $indices){
            $r=$state.view[$i]
            if($r.heading){$r.line.Height=$band;continue}
            $h=$one
            foreach($k in $kinds){
                $cache=$state.measure[$k]
                $bounds=$sizes[$k]
                if($cache.width -ne $bounds.Width){$cache.heights.Clear();$cache.width=$bounds.Width}
                $text=[string]$r.cells[$k]
                $value=0
                if(!$cache.heights.TryGetValue($text,[ref]$value)){
                    $value=[Windows.Forms.TextRenderer]::MeasureText($text,$form.Font,$bounds,$flags).Height+$pad
                    $cache.heights[$text]=$value
                }
                if($value -gt $h){$h=$value}
            }
            if($r.line.Height -ne $h){$r.line.Height=$h}
        }
    } finally {$grid.ResumeLayout()}
}
foreach($k in 0,3,4,5){$state.measure[$k]=@{width=0;heights=[Collections.Generic.Dictionary[string,int]]::new()}}
$sortCols=@(0,1,2,4,6)
foreach($i in $sortCols){$grid.Columns[$i].SortMode='Programmatic'}
$groups=@()
$heads=@()
foreach($name in $payload.groups){
    $groups+=,([Collections.Generic.List[object]]::new())
    $heads+=@{heading=$true;cells=@($name,'','','','','','','','','');line=$null}
}
foreach($r in $payload.rows){
    $groups[$r.group].Add($r)
    $r | Add-Member -NotePropertyMembers @{preview=$null;rev=0;signature='False||';edited=[bool](isEdited $r);line=$null;viewProfile=-1;statusOrder=0}
    $state.counts[0]+=$r.count
    $byKey[$r.key]=$r
    if($r.edited){$state.edits++}
}
$colors=@([Drawing.Color]::MistyRose,[Drawing.Color]::LemonChiffon,[Drawing.Color]::Honeydew,[Drawing.Color]::WhiteSmoke)
foreach($r in $payload.rows){if($r.edited){queueEstimate $r $r.cells[8] $r.cells[9]}}
function orderGroups {
    $items=[Collections.Generic.List[object]]::new()
    foreach($set in $groups){
        if(!$set.Count){continue}
        $property=switch($state.sort){
            0 {'sortName'}
            1 {'dia'}
            2 {'dep'}
            4 {'statusOrder'}
            6 {'count'}
            default {'order'}
        }
        if($state.sort -eq -1){$items.AddRange($set)}
        else {
            $by=@{Expression=$property;Descending=$state.down}
            $items.AddRange([object[]]@($set | Sort-Object -Property $by,order -Culture ro-RO))
        }
    }
    $state.ordered=$items
}
function refreshView {
    if($state.rebuilding){return}
    finishInput
    $state.rebuilding=$true
    $state.prune=$false
    $grid.SuspendLayout()
    try {
        $profile=$choice.SelectedIndex
        $mode=$filter.SelectedIndex
        $newProfile=$state.profile -ne $profile
        if($newProfile){
            $state.profile=$profile
            $pendingRows.Clear()
            foreach($r in $payload.rows){
                $r.rev++
                $r.preview=$null
                $r.signature='|reset|'
                $r.viewProfile=-1
                showEstimate $r
            }
            foreach($r in $payload.rows){if($r.edited){queueEstimate $r $r.cells[8] $r.cells[9]}}
        }
        if(!$state.ordered -or ($newProfile -and $state.sort -eq 4)){orderGroups}
        $view=[Collections.Generic.List[object]]::new()
        $last=-1
        $shown=0
        foreach($r in $state.ordered){
            if($mode -gt 0){
                $rank=$r.statusOrder
                if(($mode -eq 1 -and $rank -ne 0) -or ($mode -eq 2 -and $rank -ne 1) -or
                   ($mode -eq 3 -and $rank -ne 2) -or ($mode -eq 4 -and !$r.edited)){continue}
            }
            if($r.group -ne $last){
                $last=$r.group
                $view.Add($heads[$last])
            }
            $view.Add($r)
            $shown++
        }
        $grid.CurrentCell=$null
        $grid.Rows.Clear()
        $matrix.Clear()
        $state.view=$view
        $native=[Collections.Generic.List[Windows.Forms.DataGridViewRow]]::new()
        foreach($r in $view){
            $matrix.Add($r.cells)
            if($null -eq $r.line){
                $line=[Windows.Forms.DataGridViewRow]::new()
                $line.CreateCells($grid)
                $r.line=$line
                if($r.heading){
                    $line.Cells[6]=[Windows.Forms.DataGridViewTextBoxCell]::new()
                    $line.Cells[7]=[Windows.Forms.DataGridViewTextBoxCell]::new()
                    $line.DefaultCellStyle.BackColor=[Drawing.Color]::FromArgb(213,226,237)
                    $line.DefaultCellStyle.ForeColor=[Drawing.Color]::FromArgb(27,58,87)
                } elseif($r.locked){$line.DefaultCellStyle.ForeColor=[Drawing.Color]::DimGray}
            }
            if(!$r.heading -and $r.viewProfile -ne $profile){
                $r.line.Cells[4].Style.BackColor=$colors[$r.statusOrder]
                $r.viewProfile=$profile
            }
            $native.Add($r.line)
        }
        if($native.Count){$grid.Rows.AddRange($native.ToArray())}
        $state.stats=[string]$shown+' r\u00e2nduri afi\u0219ate'
        updateSummary
    } finally {$state.rebuilding=$false;$grid.ResumeLayout()}
    sizeRows
}
$grid.add_ColumnHeaderMouseClick({
    param($o,$e)
    $c=$e.ColumnIndex
    if($c -notin $sortCols -or $e.Button -ne 'Left' -or $state.rebuilding){return}
    finishInput
    $state.down=$c -eq $state.sort -and !$state.down
    $state.sort=$c
    $state.ordered=$null
    foreach($k in $sortCols){$grid.Columns[$k].HeaderCell.SortGlyphDirection='None'}
    $grid.Columns[$c].HeaderCell.SortGlyphDirection=if($state.down){'Descending'}else{'Ascending'}
    refreshView
})
$rules.add_Click({[void][Windows.Forms.MessageBox]::Show($form,($payload.profiles[$choice.SelectedIndex].rules -join ([Environment]::NewLine+[Environment]::NewLine)),'Reguli profil')})
$choice.add_SelectedIndexChanged({if(!$state.rebuilding){refreshView}})
$filter.add_SelectedIndexChanged({refreshView})
$grid.add_RowLeave({
    if($state.prune -and !$state.rebuilding){
        [void]$grid.BeginInvoke([Action]{
            if($state.prune -and !$form.IsDisposed -and $filter.SelectedIndex -eq 4){
                refreshView
            }
        })
    }
})
$form.add_ResizeEnd({sizeRows})

$timer=[Windows.Forms.Timer]::new()
$timer.Interval=160
$timer.add_Tick({$timer.Stop();sizeRows})
$grid.add_SizeChanged({if(!$state.rebuilding){$timer.Stop();$timer.Start()}})
$apply.add_Click({
    if($choice.SelectedIndex -eq 0 -and !$payload.profiles[0].doc){$tabs.SelectedIndex=1;return}
    try {finishInput} catch {
        [void][Windows.Forms.MessageBox]::Show($form,$_.Exception.Message,'Verific\u0103 valoarea')
        return
    }
    $edits=[Collections.Generic.List[object]]::new()
    foreach($r in $payload.rows){
        if(!$r.edited){continue}
        $d=([string]$r.cells[8]).Trim()
        $z=([string]$r.cells[9]).Trim()
        $remove=[bool]$r.cells[7]
        if(!$remove -and !$d -and !$z){continue}
        if(!$remove){
            foreach($n in $d,$z){
                if($n -and ($n.Length -gt 64 -or $n -match '[.,][0-9]{5}[0-9]*[1-9]')){
                    [void][Windows.Forms.MessageBox]::Show($form,'Precizie nereprezentabil\u0103. Maximum 5 zecimale \u00een mm.','Verific\u0103 valoarea')
                    return
                }
                if($n -and $n -notmatch '^(?:[0-9]+(?:[.,][0-9]*)?|[.,][0-9]+)$'){
                    [void][Windows.Forms.MessageBox]::Show($form,($r.cells[0].Split([char]10)[0]+' \u2013 introdu valori numerice nenegative \u00een mm: '+$n),'Verific\u0103 valoarea')
                    return
                }
            }
        }
        $edits.Add(@{key=$r.key;diameter=$d;depth=$z;remove=$remove})
    }
    $state.result=@{profile=$choice.SelectedIndex;filtered=($filter.SelectedIndex -ne 0);filter=$filter.SelectedIndex;sort=$state.sort;descending=$state.down;edits=$edits.ToArray()}
    $form.DialogResult='OK'
})
# Report readiness from the message pump, not just from process creation.
$watch=[Windows.Forms.Timer]::new()
$watch.Interval=1000
$watch.add_Tick({
    if($owner.HasExited -or ![IO.Directory]::Exists($job)){
        $watch.Stop()
        [Windows.Forms.Application]::ExitThread()
        return
    }
    [IO.File]::SetLastWriteTimeUtc($signal,[DateTime]::UtcNow)
})
$form.add_Shown({
    sizeRows
    $form.WindowState='Normal'
    $form.TopMost=$true
    $form.BringToFront()
    $form.Activate()
    $form.TopMost=$false
    if(!$form.Visible -or !$form.IsHandleCreated -or ![Windows.Forms.Screen]::FromRectangle($form.Bounds).WorkingArea.IntersectsWith($form.Bounds)){
        throw 'Fereastra nu este vizibil\u0103 pe ecran.'
    }
    [IO.File]::WriteAllText($signal,'shown',$utf)
    $checks.Start()
    $watch.Start()
})
$admin=@{busy=$false;loading=$false;draft=$false;dirty=$false;index=0;doc=$null}
# The editor owns the only Apply action. Profile commands only exchange JSON.
$settings.AutoScroll=$true
$settings.AutoScrollMinSize=[Drawing.Size]::new((px 865),(px 443))
$head=widget ([Windows.Forms.Panel]::new()) $settings '' 0 0 860 174
$head.Dock='Top'
$list=widget ([Windows.Forms.ComboBox]::new()) $head '' 8 8 220 28
$list.DropDownStyle='DropDownList'
$list.DropDownWidth=px 470
function btn($t,$x,$w){return widget ([Windows.Forms.Button]::new()) $head $t $x 5 $w 30}
$newP=btn 'Nou' 233 55
$copyP=btn 'Duplic\u0103' 290 72
$deleteP=btn '\u0218terge' 364 64
$importP=btn 'Import' 430 65
$exportP=btn 'Export' 497 65
$restoreP=btn 'Restaurare NUMINA' 564 145
$useP=btn 'Folose\u0219te \u00een editor' 711 146
function field($label,$x,$w){
    [void](widget ([Windows.Forms.Label]::new()) $head $label $x 41 $w 19)
    return widget ([Windows.Forms.TextBox]::new()) $head '' $x 61 $w 24
}
$nameP=field 'Denumire' 8 209
$revP=field 'Revizie' 224 105
$dateP=field 'Data (AAAA-LL-ZZ)' 336 128
$srcP=field 'Sursa regulilor' 471 385
$srcP.Anchor='Top,Left,Right'
$hintP=widget ([Windows.Forms.Label]::new()) $head 'mm \u00b7 interval: 16..38 sau 18 \u00b7 diametre: 3; 5; 8 \u00b7 material: * sau PAL, MDF etc. \u00b7 Excep\u021biile au prioritate.' 8 90 845 21
$addP=widget ([Windows.Forms.Button]::new()) $head 'Adaug\u0103 regul\u0103' 8 114 130 29
$removeP=widget ([Windows.Forms.Button]::new()) $head 'Elimin\u0103 regula' 141 114 125 29
$saveP=widget ([Windows.Forms.Button]::new()) $head 'Salveaz\u0103 profilul' 270 114 138 29
$resetP=widget ([Windows.Forms.Button]::new()) $head 'Renun\u021b\u0103 la edit\u0103ri' 412 114 148 29
$statusP=widget ([Windows.Forms.Label]::new()) $head '' 8 147 845 24
$statusP.Anchor='Top,Left,Right'
$statusP.AutoEllipsis=$true
$statusP.ForeColor=[Drawing.Color]::DarkBlue
$pages=widget ([Windows.Forms.TabControl]::new()) $settings '' 0 0 860 260
$pages.Dock='Fill'
$pages.BringToFront()
$mainP=[Windows.Forms.TabPage]::new('Reguli proprii')
$baseP=[Windows.Forms.TabPage]::new('Limite mo\u0219tenite')
$pages.TabPages.Add($mainP)
$book=widget ([Windows.Forms.DataGridView]::new()) $mainP '' 0 0 850 250
$book.Dock='Fill'
$book.AllowUserToAddRows=$false
$book.AllowUserToDeleteRows=$false
$book.RowHeadersWidth=px 32
$book.ColumnHeadersHeight=px 44
$book.AutoSizeColumnsMode='None'
$book.EditMode='EditOnEnter'
$names='type','material','thickness','longSide','shortSide','diameter','decision','exception','diameters','minDepth','maxDepth','exactDepth','note'
$labels='G\u0103urire','Suport','Grosime','Lungime','L\u0103\u021bime','\u00d8 vizat','Decizie','Excep\u021bie','\u00d8 admise','Ad. min.','Ad. max.','Ad. fix\u0103','Observa\u021bii'
$widths=145,95,78,80,74,72,100,72,108,66,66,68,192
for($k=0;$k -lt $names.Count;$k++){
    $col=[Windows.Forms.DataGridViewTextBoxColumn]::new()
    if($k -eq 0 -or $k -eq 6){
        $col=[Windows.Forms.DataGridViewComboBoxColumn]::new()
        if(!$k){$col.Items.AddRange([object[]]$payload.technology.types)}
        else{$col.Items.AddRange([object[]]$payload.technology.policies)}
    }
    if($k -eq 7){$col=[Windows.Forms.DataGridViewCheckBoxColumn]::new()}
    $col.Name=$names[$k]
    $col.HeaderText=$labels[$k]
    $col.Width=px $widths[$k]
    $col.SortMode='NotSortable'
    [void]$book.Columns.Add($col)
}
$book.Columns[0].Frozen=$true
$book.Columns[7].ToolTipText='Excep\u021biile au prioritate fa\u021b\u0103 de regulile generale. Evita\u021bi suprapunerile pe acela\u0219i nivel.'
$book.Columns[5].ToolTipText='Interval de aplicare. \u00cen afara intervalului, regula nu se aplic\u0103.'
$book.Columns[8].ToolTipText='Pentru Permis, lista complet\u0103 separat\u0103 cu ; . Pentru Interzis sau Verificare, l\u0103sa\u021bi liber.'
$book.add_DataError({param($sender,$eventArgs);$eventArgs.ThrowException=$false;noteP $eventArgs.Exception.Message})
$limits=widget ([Windows.Forms.DataGridView]::new()) $baseP '' 0 0 850 250
$limits.Dock='Fill'
$limits.AllowUserToAddRows=$limits.AllowUserToDeleteRows=$false
[void]$limits.Columns.Add('param','Parametru (mm)')
[void]$limits.Columns.Add('value','Valori \u00b7 separator ;')
$limits.Columns[0].ReadOnly=$true
$limits.AutoSizeColumnsMode='Fill'
function noteP($msg){[void][Windows.Forms.MessageBox]::Show($form,[string]$msg,'Profiluri','OK','Warning')}
function yesP($msg){return [Windows.Forms.MessageBox]::Show($form,$msg,'Profiluri','YesNo','Question','Button2') -eq 'Yes'}
function discardP {return !$admin.dirty -or (yesP 'Abandona\u021bi modific\u0103rile nesalvate ale profilului?')}
function touchP {if(!$admin.loading -and !$book.ReadOnly){$admin.dirty=$true;$statusP.Text='Modific\u0103ri nesalvate'}}
function strP($x){return [Convert]::ToString($x,[Globalization.CultureInfo]::InvariantCulture)}
function addPRow($rule){
    $idx=$book.Rows.Add()
    foreach($key in $names){
        $value=$rule.$key
        if($key -eq 'exception'){$book.Rows[$idx].Cells[$key].Value=[bool]$value;continue}
        $sep=if($key -eq 'diameters'){'; '}else{'..'}
        $book.Rows[$idx].Cells[$key].Value=(@($value | ForEach-Object {strP $_}) -join $sep)
    }
}
function selectP($idx,$draft){
    $admin.loading=$true
    try{
        $admin.index=$idx
        $list.SelectedIndex=$idx
        $admin.draft=$null -ne $draft
        $locked=!$admin.draft -and $idx -lt 2
        if(!$admin.draft){$draft=$payload.profiles[$idx].doc}
        $admin.doc=$draft
        $nameP.Text=$draft.name
        $revP.Text=$draft.revision
        $dateP.Text=$draft.date
        $srcP.Text=$draft.source
        if($locked){
            $nameP.Text=$payload.profiles[$idx].name
            $srcP.Text=$draft.source.document
        }
        foreach($ctrl in $nameP,$revP,$dateP,$srcP,$book,$limits){$ctrl.ReadOnly=$locked}
        $deleteP.Enabled=!$locked -and !$admin.draft
        $useP.Enabled=!$admin.draft -and ($idx -ne 0 -or $null -ne $draft)
        $copyP.Enabled=$exportP.Enabled=!$admin.draft -and $null -ne $draft
        $addP.Enabled=$saveP.Enabled=!$locked
        $book.Rows.Clear()
        if(!$locked){foreach($rule in $draft.rules){addPRow $rule}}
        $base=if($locked){$draft}else{$draft.base}
        $limits.Rows.Clear()
        $pages.SelectedIndex=0
        if($base){
            if(!$pages.TabPages.Contains($baseP)){$pages.TabPages.Add($baseP)}
            $paramText='Diametre fa\u021b\u0103','Diametre cant','Ad\u00e2ncime minim\u0103 oarb\u0103','Maxim cant','Diametru mic','Ad\u00e2ncime maxim\u0103 la diametru mic','Maxim fa\u021b\u0103 la 16','Maxim fa\u021b\u0103 la 18','Diametru cup\u0103','Ad\u00e2ncime cup\u0103 la grosimea de referin\u021b\u0103','Ad\u00e2ncime cup\u0103 de la prag','Prag cup\u0103 (inclusiv)','Grosime de referin\u021b\u0103 cup\u0103','Interval standard','Numai str\u0103pungere','PFL interzis','Panou minim 1','Panou minim 2','Panou maxim','Prag retezare','Semifabricat'
            foreach($key in 'face','edge','blindMin','edgeMax','smallDiameter','smallMax','maxFace.16','maxFace.18','cupDiameter','cup16','cup18','cupFrom','cupAt','standard','throughOnly','noFiber','minPanel.0','minPanel.1','maxPanel','trimBelow','trimBlank'){
                $bits=$key.Split('.')
                $val=$base.($bits[0])
                if($bits[0] -eq 'maxFace'){$val=$val.($bits[1])}
                if($bits[0] -eq 'minPanel'){$val=$val[[int]$bits[1]]}
                $li=$limits.Rows.Add($paramText[$limits.Rows.Count],(@($val|ForEach-Object {strP $_}) -join '; '))
                $limits.Rows[$li].Tag=$key
            }
            if($locked){$pages.SelectedTab=$baseP}
        }else{$pages.TabPages.Remove($baseP)}
        $removeP.Enabled=!$locked -and $book.Rows.Count -gt 0
        $admin.dirty=$admin.draft
        $statusP.Text=if($payload.technology.warning){$payload.technology.warning}elseif($locked){'Profil protejat. Pentru modific\u0103ri, duplica\u021bi profilul.'}elseif($admin.draft){'Profil \u00een lucru. Salva\u021bi pentru activare.'}else{$payload.technology.file}
    } finally {$admin.loading=$false}
}
function numberP($v){
    $s=([string]$v).Trim().Replace(',','.')
    if(!$s){return $null}
    if($s -notmatch '^[0-9]+(?:[.][0-9]+)?$'){throw ('Num\u0103r invalid: '+$s)}
    return [double]::Parse($s,[Globalization.CultureInfo]::InvariantCulture)
}
function makeP {
    if(!$book.EndEdit() -or !$limits.EndEdit()){throw 'Corecta\u021bi celula activ\u0103 \u00eenainte de salvare.'}
    $doc=ConvertFrom-Json -InputObject (ConvertTo-Json -InputObject $admin.doc -Compress -Depth 20)
    $doc.name=$nameP.Text
    $doc.revision=$revP.Text
    $doc.date=$dateP.Text
    $doc.source=$srcP.Text
    $items=@()
    foreach($lineP in $book.Rows){
        $rowP=@{}
        foreach($key in $names){
            $v=([string]$lineP.Cells[$key].Value).Trim()
            if($key -eq 'exception'){$rowP[$key]=[bool]$lineP.Cells[$key].Value}
            elseif($key -in 'type','material','note','decision'){$rowP[$key]=$v}
            elseif($key -eq 'diameters'){
                $rowP[$key]=@()
                if($v){foreach($n in $v.Split(';')){$rowP[$key]+=(numberP $n)}}
            }elseif($key -in 'thickness','longSide','shortSide','diameter'){
                $rowP[$key]=$null
                if($v){
                    $pair=$v -split '[.][.]'
                    if($pair.Count -eq 1){$pair=@($v,$v)}
                    if($pair.Count -ne 2){throw 'Interval invalid'}
                    $rowP[$key]=@((numberP $pair[0]),(numberP $pair[1]))
                }
            }else{$rowP[$key]=numberP $v}
        }
        $items+=$rowP
    }
    $doc.rules=$items
    if($doc.base){
        foreach($lineP in $limits.Rows){
            $bits=$lineP.Tag.Split('.')
            $vals=@(foreach($n in $lineP.Cells[1].Value.Split(';')){numberP $n})
            if(!$vals.Count){throw 'Limit\u0103 mo\u0219tenit\u0103 lips\u0103.'}
            $key=$bits[0]
            if($key -eq 'minPanel'){$doc.base.minPanel[[int]$bits[1]]=$vals}
            elseif($key -eq 'maxFace'){if($vals.Count -ne 1){throw $key};$doc.base.maxFace.($bits[1])=$vals[0]}
            elseif($key -in 'face','edge','standard','maxPanel'){$doc.base.$key=$vals}
            else{if($vals.Count -ne 1){throw $key};$doc.base.$key=$vals[0]}
        }
    }
    return $doc
}
function populateP {
    $admin.loading=$true
    try{
        $list.Items.Clear()
        foreach($p in $payload.profiles){[void]$list.Items.Add($p.name)}
    }finally{$admin.loading=$false}
}
function postP($cmd){
    if($admin.busy){return}
    $cmd.index=if($cmd.create){$payload.profiles.Count}else{[Math]::Max(0,[int]$admin.index)}
    $cmd.version=$payload.technology.version
    $jsonP=ConvertTo-Json -InputObject $cmd -Depth 20 -Compress
    [IO.File]::WriteAllText($inP+'.part',$jsonP,$utf)
    [IO.File]::Move($inP+'.part',$inP)
    $admin.busy=$true
    $admin.start=[datetime]::UtcNow
    $tabs.Enabled=$false
    $timerP.Start()
}
$inP=[IO.Path]::Combine($job,'profile.req')
$outP=[IO.Path]::Combine($job,'profile.json')
$timerP=[Windows.Forms.Timer]::new()
$timerP.Interval=100
$timerP.add_Tick({
    if([IO.File]::Exists($inP) -or ![IO.File]::Exists($outP)){
        if(([datetime]::UtcNow-$admin.start).TotalSeconds -gt 40){throw 'Comunicare profiluri \u00eentrerupt\u0103. Redeschide\u021bi editorul.'}
        return
    }
    $timerP.Stop()
    $resP=ConvertFrom-Json -InputObject ([IO.File]::ReadAllText($outP,$utf))
    [IO.File]::Delete($outP)
    $tabs.Enabled=$true
    $admin.busy=$false
    if($resP.error){noteP $resP.error;return}
    if($resP.draft){selectP -1 $resP.draft;return}
    if($resP.message){$statusP.Text=$resP.message;return}
    $payload.technology=$resP.meta
    $payload.profiles=$resP.meta.profiles
    foreach($record in $resP.records){$byKey[$record.key].profiles=$record.profiles}
    populateP
    selectP $resP.selected $null
    $state.rebuilding=$true
    try{
        $choice.Items.Clear()
        foreach($p in $payload.profiles){[void]$choice.Items.Add($p.name)}
        $choice.SelectedIndex=$resP.selected
        $state.profile=-1
    }finally{$state.rebuilding=$false}
    refreshView
})
$tabs.add_Selecting({
    param($s,$e)
    if($admin.busy){$e.Cancel=$true;return}
    if($e.TabPage -eq $settings){finishInput;if(!$admin.dirty){selectP $choice.SelectedIndex $null}}
    elseif($admin.dirty){if(!(discardP)){$e.Cancel=$true;return};selectP $choice.SelectedIndex $null}
})
$tabs.add_SelectedIndexChanged({if($tabs.SelectedIndex -eq 1){$form.CancelButton=$null}else{$form.CancelButton=$cancel}})
$form.add_FormClosing({param($s,$e)
    if($e.CloseReason -eq 'UserClosing' -and ($admin.busy -or !(discardP))){$e.Cancel=$true}
})
$list.add_SelectedIndexChanged({
    if($admin.loading){return}
    if(discardP){selectP $list.SelectedIndex $null}
    else{$admin.loading=$true;$list.SelectedIndex=$admin.index;$admin.loading=$false}
})
foreach($ctrl in $nameP,$srcP,$dateP,$revP){$ctrl.add_TextChanged({touchP})}
$book.add_CellValueChanged({touchP})
$limits.add_CellValueChanged({touchP})
$book.add_CurrentCellDirtyStateChanged({if($book.IsCurrentCellDirty){touchP}})
$limits.add_CurrentCellDirtyStateChanged({if($limits.IsCurrentCellDirty){touchP}})
function draftP($base,$label,$source,$items){
    selectP -1 ([pscustomobject]@{schema=2;name=$label;revision='1';date=(Get-Date -Format yyyy-MM-dd);source=$source;base=$base;rules=$items})
}
$newP.add_Click({if(discardP){draftP $null '' '' @();$nameP.Focus()}})
$copyP.add_Click({
    if(!(discardP)){return}
    $clone=ConvertFrom-Json -InputObject (ConvertTo-Json -InputObject $payload.profiles[$admin.index].doc -Compress -Depth 20)
    if(!$admin.index){draftP $clone 'Copie NUMINA' $clone.source.document @()}
    else{draftP $clone.base ('Copie '+$clone.name) $clone.source $clone.rules}
})
$resetP.add_Click({if(discardP){selectP ([Math]::Max(0,[int]$admin.index)) $null}})
$addP.add_Click({
    $pages.SelectedIndex=0
    addPRow @{type=$payload.technology.types[0];material='*';decision='Verificare';exception=$false}
    $book.CurrentCell=$book.Rows[$book.Rows.Count-1].Cells[0]
    $removeP.Enabled=$true
    touchP
})
$removeP.add_Click({
    if($book.CurrentCell -and (yesP 'Elimina\u021bi regula selectat\u0103 din profil?')){
        $book.Rows.RemoveAt($book.CurrentCell.RowIndex)
        $removeP.Enabled=$book.Rows.Count -gt 0
        touchP
    }
})
$saveP.add_Click({
    try{
        $candidate=makeP
        if(!$admin.draft -and !(yesP '\u00cenlocui\u021bi versiunea salvat\u0103 \u0219i activa\u021bi noua revizie?')){return}
        postP @{action='save';create=$admin.draft;doc=$candidate}
    }catch{noteP $_.Exception.Message}
})
$useP.add_Click({
    if(!(discardP)){return}
    selectP $admin.index $null
    $choice.SelectedIndex=$admin.index
    $tabs.SelectedIndex=0
})
$deleteP.add_Click({if(yesP ('\u0218terge\u021bi profilul '+$list.Text+' inclusiv modific\u0103rile nesalvate?')){postP @{action='delete'}}})
$restoreP.add_Click({if((discardP) -and (yesP 'Restabili\u021bi profilul original NUMINA pentru acest utilizator?')){postP @{action='restore'}}})
function transferP($action){
    if(!(discardP)){return}
    $fileBox=if($action -eq 'import'){[Windows.Forms.OpenFileDialog]::new()}else{[Windows.Forms.SaveFileDialog]::new()}
    try{
        $fileBox.Filter='Profil JSON|*.json'
        $fileBox.RestoreDirectory=$true
        if($fileBox.ShowDialog($form) -eq 'OK'){postP @{action=$action;path=$fileBox.FileName}}
    }finally{$fileBox.Dispose()}
}
$importP.add_Click({transferP 'import'})
$exportP.add_Click({transferP 'export'})
populateP
selectP $choice.SelectedIndex $null

try {
    refreshView
    if($payload.technology.warning -or !$payload.rows.Count){$tabs.SelectedIndex=1}
    $phase='afi\u0219area ferestrei'
    [IO.File]::WriteAllText($signal,$phase,$utf)
    $choiceResult=$form.ShowDialog()
    if($choiceResult -eq 'OK'){
        if($null -eq $state.result){throw 'Aplic\u0103 f\u0103r\u0103 r\u0103spuns.'}
        $reply=@{kind='apply';data=$state.result}
    }
} finally {
    $timerP.Dispose()
    $checks.Dispose()
    $watch.Dispose()
    $timer.Dispose()
    $form.Dispose()
}
} catch {
    $reply=@{kind='error';message=($phase+': '+$_.Exception.Message)}
} finally {
    if($null -ne $owner){$owner.Dispose()}
}
# Announce a complete response only after the form has released its resources.
if([IO.Directory]::Exists($job)){
    $json=ConvertTo-Json -InputObject $reply -Depth 7 -Compress
    [IO.File]::WriteAllText($partial,$json,$utf)
    [IO.File]::Move($partial,$answer)
}
`;

    // Only the requested group is expanded. Native references and exact
    // unrounded measurements stay in the BAZIS action until it finishes.
    function describe(row) {
        var op=row.op, names=Array.from(new Set(row.ops.map(function(x){return x.name;})));
        return [names.join(' / ').replace(/\r\n?/g,'\n'),op.type+' / '+op.side,
            '\u00d8 nominal '+mm(op.source.diameter)+' mm \u00b7 Ad. nominal\u0103 '+mm(op.source.depth)+' mm',
            'Defini\u021bii distincte: '+row.sources.size+' \u00b7 Opera\u021bii: '+row.ops.length,
            row.ops.map(function(x){
                var src=x.source;
                return [x.panel.name+' ['+x.panel.uid+']',src.id,x.panel.mat,mm(x.panel.t)+' mm',
                    'panou '+mm(x.panel.w)+' x '+mm(x.panel.h)+' mm',
                    'mod '+x.mode,src.special?'profil special':src.outside?'selec\u021bie par\u021bial\u0103':'',
                    'p\u0103trundere '+mm(x.real)+' mm',x.entryShift===null?'origine incert\u0103':'decalaj '+mm(x.entryShift)+' mm',x.issue
                ].filter(Boolean).join(' \u00b7 ');
            }).join('\n')
        ].join('\n');
    }
    // Preview only cached, plain operation data. Never modify a source or a draft here.
    function suggestion(row, updates,profile) {
        profile=profile || profiles[0];
        if(profile===unregulated || profile===unrestricted) return '';
        if (row.previewLocked) return '';
        var value='';
        for (var i=0;i<row.ops.length;i++) {
            var op=row.ops[i], src=op.source, edit=updates && updates.get(src.id);
            var result=evaluateOperation(op,profile);
            if (src.operations.length!==1 || !Number.isFinite(op.offset) || op.offset<0 ||
                !near(op.nominal-op.offset,op.real) || !positive(result.nominalFix) ||
                (edit && (edit.remove || edit.diameter!==null)) ||
                !near(src.diameter,op.diameter) || !near(src.depth,op.nominal)) return '';
            var next=mm(result.nominalFix);
            if (i && value!==next) return '';
            value=next;
        }
        return value;
    }
    function preview(row,updates,profile) {
        profile=profile || profiles[0];
        function uncertain(reason) {
            return {status:REVIEW,limit:evaluateOperation(row.op,profile).limit,advice:reason,rank:1,fix:''};
        }
        var result=null, changed=false;
        for (var i=0;i<row.ops.length;i++) {
            var op=row.ops[i], src=op.source, edit=updates.get(src.id), v=evaluateOperation(op,profile);
            if (edit) {
                if (edit.invalid) return uncertain('Verific\u0103 valorile introduse.');
                if (edit.remove) {
                    v={status:'Dezactivat',limit:'\u2014',advice:'\u2014'};
                } else {
                    var dia=edit.diameter===null?src.diameter:edit.diameter;
                    var dep=edit.depth===null?src.depth:edit.depth;
                    if (op.issue || !near(src.diameter,op.diameter) || !near(src.depth,op.nominal) ||
                        op.type===UNKNOWN || !positive(dep) || !positive(dia)) {
                        return uncertain('Geometrie sau origine neconfirmat\u0103.');
                    }
                    var real=op.real;
                    if (dep!==src.depth) {
                        if (dep>src.depth && op.side==='cant') return uncertain('Confirmati capatul gaurii si panourile invecinate.');
                        if (op.mode!==2 || !Number.isFinite(op.offset) || !near(src.depth-op.offset,op.real))
                            return uncertain('P\u0103trundere efectiv\u0103 incert\u0103.');
                        real=dep-op.offset;
                        if (!positive(real) || (op.type===FACE && (!positive(op.panel.t) || real>=op.panel.t-EPS)))
                            return uncertain('Verific\u0103 intrarea sau str\u0103pungerea panoului.');
                    }
                    if (dia>src.diameter && op.side==='cant') return uncertain('Verificati iesirea pe fata si conturul.');
                    var proposed=Object.assign({},op,{source:{diameter:dia,depth:dep},diameter:dia,
                        nominal:dep,real:real,cup:cupRole(op.name,dia)});
                    v=profile.validate(proposed,profile);
                }
                changed=true;
            }
            if (result && (v.status!==result.status || v.limit!==result.limit || v.advice!==result.advice))
                return uncertain('Rezultate diferite pentru opera\u021biile grupate.');
            result=v;
        }
        if (!changed) return null;
        return {status:result.status,limit:result.limit.replace(/\//g,'/ '),advice:result.advice || '\u2014',
            rank:result.status===FAIL?0:result.status===REVIEW?1:result.status===OK?2:3,
            fix:suggestion(row,updates,profile)};
    }
    function previewBatch(rows,edits) {
        var profile=profiles[edits.length && edits[0].profile!=null ? edits[0].profile : 0];
        if (!profile || !edits.every(function(e){return e.profile===edits[0].profile;})) throw Error('Profil inconsistent.');
        var updates=new Map(), affected=[];
        edits.forEach(function(e) {
            var row=rows.get(e.key);
            if (!row) throw Error('Identitate necunoscut\u0103.');
            affected.push(row);
            var change={remove:e.remove,diameter:null,depth:null};
            try {
                if (!e.remove) {
                    change.diameter=parseInput(e.diameter);
                    change.depth=parseInput(e.depth);
                }
            } catch (_) {change.invalid=true;}
            row.sources.forEach(function(s) {
                if (!change.invalid && !change.remove && change.diameter===null && change.depth===null) return;
                var prev=updates.get(s.id);
                if (prev && (prev.remove!==change.remove || prev.invalid || change.invalid ||
                    (prev.diameter!==null && change.diameter!==null && prev.diameter!==change.diameter) ||
                    (prev.depth!==null && change.depth!==null && prev.depth!==change.depth))) {
                    updates.set(s.id,{invalid:true});
                } else updates.set(s.id,{invalid:change.invalid,remove:change.remove,
                    diameter:change.diameter===null && prev?prev.diameter:change.diameter,
                    depth:change.depth===null && prev?prev.depth:change.depth});
            });
        });
        return affected.map(function(row){return {key:row.key,view:preview(row,updates,profile)};});
    }
    function gridData(data) {
        var owners=new Map();
        data.rows.forEach(function(row){
            row.previewLocked=!!blocked(row);
            row.sources.forEach(function(src){
                if (!owners.has(src.id)) owners.set(src.id,[]);
                owners.get(src.id).push(row.key);
            });
        });
        var kinds=[THROUGH,FACE,EDGE,UNKNOWN];
        function finite(n){return Number.isFinite(n)?n:Number.MAX_VALUE;}
        var rows=data.rows.map(function (row,order) {
            var op=row.op, views=profiles.map(function(p){return profileView(row,p);});
            var lines=title(row).split('\n'), name=lines[0].replace(/\s+/g,' ');
            if (name.length>45) name=name.slice(0,34).trim()+'\u2026'+name.slice(-10);
            return {key:row.key,group:kinds.indexOf(op.type),count:row.ops.length,heading:false,
                order:order,sortName:op.name.trim().replace(/\s+/g,' '),
                dia:finite(op.source.diameter),dep:finite(op.source.depth),
                fix:views[0].fix,links:Array.from(new Set(Array.from(row.sources.values()).reduce(function(keys,src){
                    return src.operations.length>1 ? keys.concat(owners.get(src.id)) : keys;
                },[]))).filter(function(k){return k!==row.key;}),
                profiles:views,locked:row.previewLocked,
                cells:[name+'\n'+lines[1],mm(op.source.diameter),mm(op.source.depth),'','','',
                    row.ops.length+' \u00b7 Detalii',row.draft.remove,row.draft.diameter,row.draft.depth]};
        });
        rows.sort(function(a,b){return a.group-b.group || a.order-b.order;});
        return {technology:catalog.metadata(),revision:profiles[0].revision || "?",scope:data.selection?'Selec\u021bie':'Model vizibil',groups:kinds,profile:0,filtered:false,filter:0,sort:-1,descending:false,
            profiles:catalog.metadata().profiles,
            headers:['Feronerie / suport','\u00d8 actual','Ad. actual\u0103','Limite profil','Stare','Recomandare',
                     'Cant.','\u0218terge','\u00d8 nou','Ad. nou\u0103'],rows:rows};
    }
    // BAZIS drives this action via timers. A session owns only its own child
    // and its local data files. No native object is passed to the dialog.
    function dialog(payload,done,lookup) {
        var cp=require('child_process'), fs=require('fs'), path=require('path');
        if (!process.env.SystemRoot && !process.env.WINDIR) throw Error('Director Windows neconfirmat.');
        var exe=path.join(process.env.SystemRoot || process.env.WINDIR || '','System32','WindowsPowerShell','v1.0','powershell.exe');
        if (process.platform!=='win32' || !/^[a-z]:[\\/]/i.test(exe) || !fs.existsSync(exe))
            throw Error('Windows PowerShell 5.1 cu Windows Forms indisponibil. Verificati SystemRoot si politica aplicatiilor.');
        // The entire STA form remains embedded in this command. Deflate the
        // trusted form source in memory; no helper executable or script file.
        var program=gridProgram;
        if (program.length+exe.length>31900){
            var packed=require('zlib').deflateRawSync(Bytes.from(program,'utf8')).toString('base64');
            program="$z=[IO.Compression.DeflateStream]::new([IO.MemoryStream]::new([Convert]::FromBase64String('"+packed+"')),[IO.Compression.CompressionMode]::Decompress);"+
                "try{$reader=[IO.StreamReader]::new($z,[Text.Encoding]::UTF8);. ([ScriptBlock]::Create($reader.ReadToEnd()))}finally{$z.Dispose()}";
        }
        if(program.length+exe.length>32000) throw Error('Interfa\u021ba dep\u0103\u0219e\u0219te limita Windows.');
        var base=process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA,'Temp') : require('os').tmpdir();

        try {fs.accessSync(base,fs.constants.W_OK);}
        catch (_) {base=require('os').tmpdir();}
        if (!/^[a-z]:[\\/]/i.test(base)) throw Error('TEMP local indisponibil.');
        var dir=fs.mkdtempSync(path.join(base,'paic-eg-'));
        var input=path.join(dir,'inventory.json'), phase=path.join(dir,'phase');
        var answer=path.join(dir,'answer.json'), part=path.join(dir,'answer.part');
        var request=path.join(dir,'details.req'), readyInfo=path.join(dir,'details.txt');
        var inputPart=request+'.part', outputPart=readyInfo+'.part';
        var check=path.join(dir,'check.req'), checked=path.join(dir,'check.json');
        var child=null, timer=null, closed=false, exited=false, fault=null;
        var adminIn=path.join(dir,'profile.req'), adminOut=path.join(dir,'profile.json');
        var started=Date.now(), heartbeat=0, ready=false, stage='lansare PowerShell', published=0;
        function clean() {
            [adminIn,adminOut,adminIn+'.part',adminOut+'.part',input,phase,answer,part,request,readyInfo,inputPart,outputPart,check,checked,check+'.part',checked+'.part'].forEach(function(f) {
                try {fs.unlinkSync(f);} catch (_) {}
            });
            try {fs.rmdirSync(dir);} catch (_) {}
        }
        function release() {
            if (closed) return;
            closed=true;

            if (timer!==null) clearTimeout(timer);
            if (child && child.pid && !exited && child.exitCode==null) {
                // Node's child handle belongs to this invocation only.
                try {child.kill();} catch (_) {}
            }
            clean();
        }
        function complete(error,reply) {
            if (closed) return;
            release();
            done(error,reply);
        }
        function poll() {
            if (closed) return;
            var reply;
            try {
                var now=Date.now();
                if (fault) throw fault;
                if (!ready && fs.existsSync(phase)) {
                    stage=fs.readFileSync(phase,'utf8').replace(/^\uFEFF/,'').trim() || stage;
                    if (stage==='shown') ready=true;
                }
                if(ready && !exited && fs.existsSync(adminIn) && !fs.existsSync(adminOut) && !fs.existsSync(answer)){
                    var outcome;
                    try {
                        var cmd=strictJson(fs.readFileSync(adminIn,'utf8'),524288);
                        outcome=adminMessage(cmd,payload,lookup);
                    } catch(err){outcome={error:String(err.message || err).slice(0,540)};}
                    fs.writeFileSync(adminOut+'.part',JSON.stringify(outcome),{flag:'wx',encoding:'utf8'});
                    fs.renameSync(adminOut+'.part',adminOut);
                    fs.unlinkSync(adminIn);
                }
                if (ready && !exited && fs.existsSync(check) && !fs.existsSync(checked) && !fs.existsSync(answer)) {
                    var batch=JSON.parse(fs.readFileSync(check,'utf8').replace(/^\uFEFF/,''));
                    var results=previewBatch(lookup,batch);
                    results.forEach(function(item,i){item.rev=batch[i].rev;});
                    fs.writeFileSync(checked+'.part',JSON.stringify(results),{flag:'wx',encoding:'utf8'});
                    fs.renameSync(checked+'.part',checked);
                    fs.unlinkSync(check);
                }
                // The detail request contains a display key, never a path or code.
                if (ready && !exited && fs.existsSync(request) && !fs.existsSync(readyInfo) && !fs.existsSync(answer)) {
                    var requested=fs.readFileSync(request,'utf8').replace(/^\ufeff/,'');
                    var content=lookup.get(requested);
                    if (!content) throw Error('R\u00e2ndul cerut nu mai exist\u0103.');
                    fs.writeFileSync(outputPart,requested+'\n'+describe(content),{flag:'wx',encoding:'utf8'});
                    fs.renameSync(outputPart,readyInfo);
                    fs.unlinkSync(request);
                }
                if (fs.existsSync(answer)) {
                    if (!published) published=now;
                    if (exited || child.exitCode!=null) {
                        var stat=fs.statSync(answer);
                        if (!stat.size || stat.size>16777216) throw Error('Dimensiune de r\u0103spuns incorect\u0103.');
                        reply=JSON.parse(fs.readFileSync(answer,'utf8').replace(/^\uFEFF/,''));
                        if (reply.kind==='error') {stage='PowerShell';throw Error(String(reply.message).slice(0,480));}
                        if (reply.kind!=='cancel' && !(reply.kind==='apply' && ready && reply.data)) {
                            throw Error('R\u0103spuns neconfirmat sau incomplet.');
                        }
                        if (child.exitCode!==0 || child.signalCode) throw Error('Procesul s-a \u00eenchis anormal.');
                    } else if (now-published>4500) throw Error('Procesul nu a eliberat fereastra.');
                } else if (exited || child.exitCode!=null) {
                    throw Error('Procesul s-a \u00eenchis f\u0103r\u0103 r\u0103spuns. Cod '+child.exitCode+'.');
                } else if (!ready && now-started>30000) {
                    throw Error('Fereastra nu a confirmat afi\u0219area \u00een 30 s.');
                } else if (ready && now>=heartbeat) {
                    heartbeat=now+1000;
                    var stamp=fs.statSync(phase).mtimeMs;
                    if (!Number.isFinite(stamp) || now-stamp>20000) {
                        throw Error('Fereastra nu mai r\u0103spunde de 20 s.');
                    }
                }
                if (!reply) {timer=setTimeout(poll,ready?180:125);return;}
            } catch (e) {
                complete(Error('Editor Windows ('+(ready?'dialog activ':stage)+'): '+String(e.message || e)));
                return;
            }
            complete(null,reply.kind==='apply'?reply.data:null);
        }
        try {
            fs.writeFileSync(input,JSON.stringify(payload),{encoding:'utf8',flag:'wx'});
            var env=Object.assign({},process.env,{PAIC_EG_SESSION:dir,PAIC_EG_HOST:String(process.pid)});
            child=cp.spawn(exe,['-NoLogo','-NoProfile','-NonInteractive','-STA','-Command',program],
                {cwd:path.dirname(exe),env:env,windowsHide:true,stdio:'ignore'});
            child.on('error',function(e){fault=Error('Pornire PowerShell: '+(e.code || e.message));});
            child.once('exit',function(){exited=true;});
            child.once('close',function(){if(closed) clean();});
            child.unref();
            if (!child.pid) throw Error('PowerShell nu a pornit. Verific\u0103 disponibilitatea aplica\u021biei.');
            timer=setTimeout(poll,125);
        } catch(e) {release();throw e;}
        return release;
    }
    function reviewReply(data,payload,reply) {
        if (!reply || !Array.isArray(reply.edits) || reply.edits.length>data.rows.length || !Number.isSafeInteger(reply.profile) || !profiles[reply.profile] || profiles[reply.profile]===unregulated || typeof reply.filtered!=='boolean' ||
            !Number.isSafeInteger(reply.filter) || reply.filter<0 || reply.filter>4 ||
            [-1,0,1,2,4,6].indexOf(reply.sort)<0 || typeof reply.descending!=='boolean') {
            throw Error('R\u0103spuns incomplet al editorului.');
        }
        if (reply.filtered!==(reply.filter!==0)) throw Error('Filtru inconsistent. Redeschide editorul.');
        var seen=new Set();
        reply.edits.forEach(function (edit) {
            if (!edit || !data.drafts.has(edit.key) || seen.has(edit.key) || typeof edit.remove!=='boolean' ||
                typeof edit.diameter!=='string' || typeof edit.depth!=='string' || edit.diameter.length>64 || edit.depth.length>64) throw Error('R\u00e2nd editat neidentificat.');
            seen.add(edit.key);
            if (data.byKey.get(edit.key).previewLocked) throw Error('Definitie blocata in rezultatul editorului.');
            var draft=data.drafts.get(edit.key);
            draft.remove=edit.remove;
            draft.diameter=edit.diameter;
            draft.depth=edit.depth;
        });
        data.rows.forEach(function(row) {
            if (!seen.has(row.key)) {
                row.draft.remove=false;
                row.draft.diameter=row.draft.depth='';
            }
        });
        try {
            var plan=FurnNew(data.rows);
            if (!plan.length) return [];
            var removeCount=plan.filter(function(e){return e.remove;}).length;
            var shared=plan.filter(function(e){return e.source.operations.length>1;}).length;
            if (!(removeCount || shared || reply.filtered || reply.filter!==0) ||
                confirm('Modific\u0103ri: '+plan.length+' defini\u021bii, dintre care '+removeCount+' de \u0219ters \u0219i '+
                        shared+' comune. Se includ toate r\u00e2ndurile editate, inclusiv cele ascunse. Continui?')) return plan;
        } catch(error) {alert(String(error.message || error));}
        payload.profile=reply.profile;
        payload.filtered=reply.filtered;
        payload.filter=reply.filter;
        payload.sort=reply.sort;
        payload.descending=reply.descending;
        payload.rows.forEach(function(r){
            var draft=data.drafts.get(r.key);
            r.cells[7]=draft.remove;
            r.cells[8]=draft.diameter;
            r.cells[9]=draft.depth;
        });
        return null;
    }

    function run() {
        var ended=false, pending=null, release=null;
        function stop() {
            ended=true;
            if (pending!==null) {clearTimeout(pending);pending=null;}
            if (release) {release();release=null;}
        }
        function finish(cancel,error) {
            if (ended) return;
            stop();
            try {
                if (error) alert('PAIC \u2013 Editor g\u0103uri\n'+String(error.message || error).slice(0,700));
            } finally {
                if (cancel) Action.Cancel();
                else Action.Finish();
            }
        }
        function schedule(fn) {
            pending=setTimeout(function () {
                pending=null;
                if (ended) return;
                try {fn();} catch (error) {finish(true,error);}
            },25);
        }
        function start() {
            var model=Model, count=model.Count, selected=model.SelectionCount, filename=Action.ModelFilename;
            var data;
            try {data=inventory();}
            catch(problem){if(!profileIssue) throw problem; data={rows:[],byKey:new Map()};profileIssue+=' / '+problem.message;}
            if (!data.rows.length && !profileIssue) {
                alert('Nu s-au g\u0103sit g\u0103uri \u00een panourile vizibile din domeniul ales.');
                finish(false);
                return;
            }
            var payload=gridData(data);
            function open() {
                release=dialog(payload,function(error,reply) {
                    release=null;
                    if (ended) return;
                    if (error || !reply) {finish(true,error);return;}
                    schedule(function () {
                        if (Model!==model || Action.ModelFilename!==filename || Model.Count!==count || Model.SelectionCount!==selected) {
                            throw Error('Modelul sau selec\u021bia s-a schimbat. Redeschide editorul.');
                        }
                        var plan=reviewReply(data,payload,reply);
                        if (ended) return;
                        if (!plan) {schedule(open);return;}
                        confirmScope(data,plan);
                        if (ended) return;
                        NewPanel(plan);
                        finish(false);
                    });
                },data.byKey);
            }
            open();
        }
        try {
            if (typeof Action.Continue!=='function' || typeof Action.Cancel!=='function' ||
                typeof Action.Finish!=='function' || typeof setTimeout!=='function' || typeof clearTimeout!=='function') {
                throw Error('Acest BAZIS nu expune ciclul asincron necesar editorului.');
            }
            Action.OnFinish=stop;
            Action.Continue();
            schedule(start);
        } catch (error) {finish(true,error);}
    }
    run();
}());
