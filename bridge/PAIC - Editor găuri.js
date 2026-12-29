// PAIC-EG-01.11 | PAIC - Editor gauri | BAZIS 2022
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
    function readableField(k){
        var names={thickness:'Grosime panou',longSide:'Latura lung\u0103',shortSide:'Latura scurt\u0103',diameter:'Diametru vizat',
            minDepth:'Ad\u00e2ncime minim\u0103',maxDepth:'Ad\u00e2ncime maxim\u0103',exactDepth:'Ad\u00e2ncime exact\u0103',
            blindMin:'Ad\u00e2ncime minim\u0103 oarb\u0103',edgeMax:'Ad\u00e2ncime maxim\u0103 cant',smallDiameter:'Diametru mic',smallMax:'Ad\u00e2ncime pentru diametru mic',
            cupDiameter:'Diametru cup\u0103',cup16:'Ad\u00e2ncime de referin\u021b\u0103 cup\u0103',cup18:'Ad\u00e2ncime cup\u0103 de la prag',cupFrom:'Prag cup\u0103',
            cupAt:'Grosime de referin\u021b\u0103 cup\u0103',throughOnly:'Grosime numai pentru str\u0103pungere',noFiber:'Grosimea PFL la care nu se g\u0103ure\u0219te',
            trimBelow:'Prag de retezare',trimBlank:'Dimensiune semifabricat',face:'Diametre fa\u021b\u0103',edge:'Diametre cant',
            standard:'Grosimi standard',maxPanel:'Dimensiuni maxime panou',minPanel:'Dimensiuni minime panou',maxFace:'Ad\u00e2ncimi pe fa\u021b\u0103'};
        return names[k] || 'Configurare profil';
    }
    function validateProfile(p) {
        function check(ok,k){
            if(!ok) throw Error(readableField(String(k).split('.')[0])+': verifica\u021bi valorile pozitive, ordinea intervalelor \u0219i grosimea suportului.');
        }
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
            check(dimension(p[k]),readableField(k));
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
            'Standard '+p.standard.join('-')+' mm. Panou de '+mm(p.throughOnly)+' mm \u2014 doar g\u0103urire str\u0103puns\u0103 pe fa\u021b\u0103. Nu se g\u0103ure\u0219te PFL de '+mm(p.noFiber)+' mm.',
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
        attributes(r,Object.prototype.hasOwnProperty.call(r,'hinge')?ruleKeys.concat(['hinge']):ruleKeys);
        if(r.hinge!==undefined)ensure(typeof r.hinge==='boolean' && (!r.hinge || r.type===holeTypes[0]),'Balamale: selecta\u021bi o g\u0103urire oarb\u0103 pe fa\u021b\u0103.');
        ensure(holeTypes.indexOf(r.type)>=0 && policies.indexOf(r.decision)>=0 && typeof r.exception==='boolean','Tip, decizie sau excep\u021bie invalid\u0103.');
        ensure(typeof r.material==='string' && typeof r.note==='string','Material sau not\u0103 invalid\u0103.');
        r.material=cleanLabel(r.material.trim() || '*',120,'material');
        r.note=r.note.trim();
        ensure(!/[\x00-\x1f]/.test(r.note) && r.note.length<=240,'Not\u0103 invalid\u0103.');
        function size(x){return positive(x) && x>EPS && Number.isSafeInteger(Math.round(x*1e5)) && Number(x.toFixed(5))===x;}
        matchFields.forEach(function(k){
            var v=r[k];
            ensure(v===null || (Array.isArray(v) && v.length===2 && v.every(size) && v[0]<=v[1]),readableField(k)+': indica\u021bi un interval pozitiv, de la minim la maxim.');
        });
        ensure(!(r.longSide && r.shortSide && r.longSide[1]<r.shortSide[0]),'Lungime mai mic\u0103 dec\u00e2t l\u0103\u021bimea.');
        ['minDepth','maxDepth','exactDepth'].forEach(function(k){ensure(r[k]===null || size(r[k]),readableField(k)+': indica\u021bi o valoare pozitiv\u0103 \u00een mm.');});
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
    var inheritedGroups=['face','edge','blindMin','edgeMax','small','maxFace.16','maxFace.18','cup','standard',
        'throughOnly','noFiber','minPanel.0','minPanel.1','maxPanel','trim','cuts','top','doubled','otherThickness'];
    function validateCustom(p){
        var keys=['schema','name','revision','date','source','base','rules'];
        if(Object.prototype.hasOwnProperty.call(p,'omit')){
            keys.push('omit');
            ensure(Array.isArray(p.omit) && new Set(p.omit).size===p.omit.length &&
                p.omit.every(function(k){return p.base && inheritedGroups.indexOf(k)>=0;}),'Alege\u021bi numai limitele mo\u0219tenite existente.');
        }
        attributes(p,keys);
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
                if(q.exception!==p.rules[j].exception && overlaps(q,p.rules[j])){
                    var special=q.exception?q:p.rules[j], common=q.exception?p.rules[j]:q;
                    var specific=special.hinge&&!common.hinge || special.material!=='*' && common.material==='*' ||
                        matchFields.some(function(k){return special[k] && (!common[k] || special[k][0]>common[k][0]+EPS || special[k][1]<common[k][1]-EPS);});
                    if(!specific) throw Error('Excep\u021bia \u0219i regula general\u0103 '+(j+1)+' / '+(i+1)+' acoper\u0103 acela\u0219i domeniu. Preciza\u021bi un material, o grosime sau un diametru mai specific.');
                }
                if(q.exception===p.rules[j].exception && overlaps(q,p.rules[j]))
                    throw Error('Conflict \u00eentre regulile '+(j+1)+' \u0219i '+(i+1)+'. Restr\u00e2nge\u021bi domeniul sau marca\u021bi excep\u021bia.');
            }
        });
        return p;
    }
    function ruleText(r){
        function range(a){return a.map(mm).join('\u2026');}
        return [r.exception?'Excep\u021bie':'',r.type,r.hinge?'cup\u0103 balama':'',r.material,r.thickness?'t '+range(r.thickness):'',
            r.longSide?'L '+range(r.longSide):'',r.shortSide?'l '+range(r.shortSide):'',
            r.diameter?'pentru \u00d8 '+range(r.diameter):'',r.decision,r.diameters.length?'\u00d8 '+r.diameters.map(mm).join('; '):'',
            r.minDepth?'min. '+mm(r.minDepth):'',r.maxDepth?'max. '+mm(r.maxDepth):'',
            r.exactDepth?'exact '+mm(r.exactDepth):'',r.note].filter(Boolean).join(' \u00b7 ');
    }
    function customProfile(doc){
        var base=doc.base && validateProfile(snapshot(doc.base));
        if(base)base.omit=doc.omit || [];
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
                if(r.hinge){
                    // The factory cup diameter must not constrain an independent factory.
                    var role=cupRole(op.name,d,{cupDiameter:d});
                    if(role===false)continue;
                    if(role!==true)unsure=true;
                }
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
        function enabled(key){return !profile.omit || profile.omit.indexOf(key)<0;}
        if(profile.omit && profile.omit.length===inheritedGroups.length)
            return manual('Nicio regul\u0103 activ\u0103 pentru aceast\u0103 g\u0103urire.');
        profile=profile || NUMINA;
        var t=op.panel.t, d=op.diameter, depth=op.real, limits=[], errors=[], doubts=[], notes=[];
        var face=op.side==='fa\u021b\u0103', blind=op.mode===2, through=op.mode===1;
        var nominalFix=null, target=null, max=null, exact=null, allowed=null;
        if (op.issue) doubts.push(op.issue);
        if (blind && positive(t) && op.side==='cant' && positive(d) && d>=t-EPS)
            doubts.push('Confirma\u021bi dac\u0103 profilul iese prin fe\u021bele panoului.');
        if (enabled('cuts') && op.side==='cant' && op.panel.cuts===undefined) doubts.push('Decupaje CNC neconfirmate');
        if (!positive(depth) || !positive(d)) {
            return {status:REVIEW,limit:'Date neconfirmate',advice:'Verific\u0103 diametrul \u0219i ad\u00e2ncimea',notes:doubts};
        }
        if (!positive(t)) doubts.push('Grosime lips\u0103');
        else if (enabled('noFiber') && near(t,profile.noFiber) && op.panel.family==='PFL') {
            limits.push('G\u0103urire interzis\u0103 \u00een PFL de '+mm(profile.noFiber)+' mm');
            errors.push('Elimin\u0103 g\u0103urirea din PFL de grosimea indicat\u0103');
        } else if (enabled('throughOnly') && near(t,profile.throughOnly)) {
            limits.push(''+mm(profile.throughOnly)+' mm \u00b7 doar str\u0103puns\u0103 pe fa\u021b\u0103');
            if (blind || op.side==='cant') errors.push('Doar str\u0103pungere pe fa\u021b\u0103 la '+mm(profile.throughOnly)+' mm');
            else if (!through || !face) doubts.push('Verific\u0103 str\u0103pungerea pe fa\u021b\u0103');
        } else if (enabled('standard') && (t<profile.standard[0]-EPS || t>profile.standard[1]+EPS)) {
            limits.push('Standard '+profile.standard.join('-')+' mm');
            doubts.push('Verific\u0103 grosimea \u0219i excep\u021bia pentru front frezat');
        }
        if (/\b(hdf|hardboard)\b/.test(normalized(op.panel.mat)) && !op.panel.family) doubts.push('Confirmati categoria suportului fibros');

        if (!op.panel.mat || (enabled('noFiber') && !op.panel.family && near(t,profile.noFiber))) doubts.push('Material neconfirmat');
        var w=op.panel.w,h=op.panel.h,longSide=Math.max(w,h),shortSide=Math.min(w,h);
        if (!positive(w) || !positive(h)) doubts.push('Dimensiuni panou lips\u0103');
        else if ((enabled('maxPanel') && (longSide>profile.maxPanel[0]+EPS || shortSide>profile.maxPanel[1]+EPS)) ||
                 (!profile.minPanel.every(function(pair,i){return !enabled('minPanel.'+i);}) && !profile.minPanel.some(function(pair,i){return enabled('minPanel.'+i) && longSide>=pair[0]-EPS && shortSide>=pair[1]-EPS;})))
            errors.push('Panou \u00een afara dimensiunilor admise pentru g\u0103urire');
        if (enabled('trim') && op.side==='cant' && positive(shortSide) && shortSide<profile.trimBelow-EPS)
            doubts.push('Verifica\u021bi cantul retezat dup\u0103 aplicarea ABS');
        if (enabled('cuts') && op.side==='cant' && op.panel.cuts) doubts.push('Verifica\u021bi intersec\u021bia cu decupajul CNC');
        if (enabled('top') && /\b(blat|worktop|countertop)\b|\u0441\u0442\u043e\u043b\u0435\u0448\u043d/.test(normalized(op.panel.mat+' '+op.panel.name)))
            doubts.push('Confirma\u021bi fa\u021ba de prelucrare a blatului');
        if (enabled('doubled') && op.panel.doubled) doubts.push('Confirmati dublarea: fara gaurire la panouri cu forme sau dimensiuni diferite');
        if (op.mode===2 && (!Number.isFinite(op.offset) || !near(op.nominal-op.offset,op.real)))
            doubts.push('Originea nominal\u0103 sau p\u0103trunderea nu este confirmat\u0103');
        if (blind && op.mode===2 && Number.isFinite(op.offset) && op.offset<0) doubts.push('Decalaj negativ neconfirmat');
        if (blind && face && positive(t) && depth>=t-EPS && !op.issue)
            doubts.push('Verifica\u021bi dac\u0103 orificiul a devenit str\u0103puns.');
        if (op.source && !near(op.source.diameter,d)) doubts.push('Diametrul nominal difer\u0103 de cel efectiv');
        if (enabled('cup') && face && through && op.cup===true)
            doubts.push('Cup\u0103 de balama cu mod str\u0103puns. Confirma\u021bi geometria.');
        if (face && (blind || through)) {
            if(enabled('face'))allowed=profile.face;else doubts.push('Lipse\u0219te lista de diametre admise pe fa\u021b\u0103');
            if (enabled('small') && blind && near(d,profile.smallDiameter)) {
                if(enabled('face'))allowed=[profile.smallDiameter];
                max=profile.smallMax;
            }
            if (enabled('cup') && blind && near(d,profile.cupDiameter)) {
                if (cupRole(op.name,d,profile) === true) {
                    if (near(t,profile.cupAt)) exact=profile.cup16;
                    else if (t>=profile.cupFrom-EPS) exact=profile.cup18;
                    else doubts.push('Ad\u00e2ncime cup\u0103 nespecificat\u0103');
                } else if (op.cup !== false) doubts.push('Confirm\u0103 dac\u0103 este cup\u0103 de balama');
            }
            if (blind && max===null && exact===null) {
                var supportKey=Object.keys(profile.maxFace).find(function(k){return near(t,Number(k));});
                if (op.panel.family==='PAL/MDF' && supportKey && enabled('maxFace.'+supportKey)) {
                    max=profile.maxFace[supportKey];
                } else doubts.push('Maxim pe fa\u021b\u0103 nespecificat pentru acest suport');
            }
        } else if (op.side==='cant' && blind) {
            if(enabled('edge'))allowed=profile.edge;else doubts.push('Lipse\u0219te lista diametrelor admise pe cant');
            if(enabled('edgeMax'))max=profile.edgeMax;else doubts.push('Lipse\u0219te ad\u00e2ncimea maxim\u0103 pe cant');
        } else doubts.push('Tip de opera\u021bie f\u0103r\u0103 regul\u0103 confirmat\u0103');
        if (allowed) {
            limits.push('\u00d8'+allowed.join('/'));
            if (!allowed.some(function (v) {return near(v,d);})) {
                errors.push('\u00d8 neadmis. Verific\u0103 compatibilitatea feroneriei');
            }
        }
        if (blind && exact!==null && positive(t) && exact>=t-EPS) doubts.push('Cupa dep\u0103\u0219e\u0219te grosimea');
        if (blind && max!==null && face && positive(t) && max>=t-EPS) doubts.push('Limita incompatibil\u0103 cu grosimea');
        if (blind && exact===null && !enabled('blindMin')) {
            doubts.push('Nu exist\u0103 o ad\u00e2ncime minim\u0103 declarat\u0103.');
            if(max!==null && depth>max+EPS)errors.push('Ad\u00e2ncimea dep\u0103\u0219e\u0219te maximul admis.');
        } else if (blind) {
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
    function recurse(obj, inherited, visible, context,trail) {
        if (!obj) throw Error('Obiect nativ lipsa.');
        var selected=inherited || obj.Selected===true;
        if (obj.Selected===true) context.anySelected=true;
        if (obj.UID!=null) {
            var id=String(obj.UID);
            if (!id.trim() || context.members.has(id)) throw Error('UID duplicat in model: '+id);
            context.members.set(id,{object:obj,trail:trail,selected:selected,visible:visible && obj.Visible!==false});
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
            for (var i=0;i<obj.Count;i++) recurse(children[i],selected,visible,context,trail.concat(i));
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
                panel.mat,panel.lo,panel.hi,panel.bent,panel.cuts,panel.doubled,pose(p),pose(fast),xyz(get(old,"Position")),xyz(get(old,"Direction"))]);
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
        for (var i=0;i<Model.Count;i++) recurse(roots[i],false,true,context,[i]);
        if (context.selection && !context.anySelected) throw Error('Selectie activa neidentificata. Nu se extinde la model.');
        if (!context.panels.length) return {rows:[],selection:context.selection,members:context.members,byKey:new Map(),drafts:new Map()};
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
        edits.forEach(function(edit){
            var src=edit.source, next=live.get(src.id);
            if (!next || next.old!==src.old || next.fast!==src.fast || next.outside || next.special ||
                next.ambiguous || JSON.stringify(witness(next))!==JSON.stringify(witness(src))) stale();
            // Always transact with the just-resolved native handles.
            edit.source=next;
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
$form.Text+='  01.11'
$form.StartPosition='Manual'
$form.ShowInTaskbar=$true
$form.MinimizeBox=$true
$form.Font=[Drawing.Font]::new('Segoe UI',9)
$form.AutoScaleMode='None'
$unit=$form.CreateGraphics()
try {$dpi=$unit.DpiX/96.0} finally {$unit.Dispose()}
function px($n){return [int][Math]::Round($dpi*$n)}
$area=[Windows.Forms.Screen]::FromHandle($owner.MainWindowHandle).WorkingArea
$form.MinimumSize=[Drawing.Size]::new([Math]::Min((px 910),$area.Width),[Math]::Min((px 365),$area.Height))
$form.Size=[Drawing.Size]::new([Math]::Min((px 1330),$area.Width),[Math]::Min((px 845),$area.Height))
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
$cancel.DialogResult='None'
$cancel.add_Click({$form.Close()})
$form.CancelButton=$null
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
    $summary.Text='Estimare dimensional\u0103 / '+$payload.scope+'   \u00b7   '+$state.total+' g\u0103uriri   \u00b7   '+$bad+' neconforme   \u00b7   '+$check+' de verificat   \u00b7   '+$state.stats+'   \u00b7   '+$state.edits+' editate'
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
$state.total=($payload.rows | Measure-Object -Property count -Sum).Sum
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
    if(!$scene.busy -and !$scene.offline -and $state.waiting -and [IO.File]::Exists($checkOut)){
        $answers=ConvertFrom-Json -InputObject ([IO.File]::ReadAllText($checkOut,$utf))
        [IO.File]::Delete($checkOut)
        $state.waiting=$false
        $resized=@()
        foreach($a in $answers){
            $r=$byKey[$a.key]
            if(!$r -or $r.rev -ne $a.rev){continue}
            if($r.line.Index -ge 0){$resized+=$r.line.Index}
            $r.preview=$a.view
            showEstimate $r
            if($state.sort -eq 4){$state.ordered=$null}
        }
        updateSummary
        if($resized.Count){sizeRows $resized}
    }
    if($scene.offline -or $scene.busy -or $state.waiting -or !$pendingRows.Count -or [DateTime]::UtcNow -lt $state.due -or [IO.File]::Exists($checkReq)){return}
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
    if($r.heading -or $scene.busy -or $scene.offline){return}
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
        $actions=widget ([Windows.Forms.Panel]::new()) $info '' 0 0 640 45
        $actions.Dock='Bottom'
        $identify=widget ([Windows.Forms.Button]::new()) $actions 'Selecteaz\u0103 panourile \u00een BAZIS' 6 6 244 32
        $identify.Enabled=!$scene.blocked -and !$scene.level
        $identify.add_Click({sendScene 'highlight' $r.key $null;$info.Close()})
        $box.BringToFront()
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
function bindRows {
foreach($r in $payload.rows){
    $groups[$r.group].Add($r)
    $r | Add-Member -NotePropertyMembers @{preview=$null;rev=$scene.gen;signature='False||';edited=[bool](isEdited $r);line=$null;viewProfile=-1;statusOrder=0}
    $state.counts[0]+=$r.count
    $byKey[$r.key]=$r
    if($r.edited){$state.edits++}
}
}
bindRows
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
$choice.add_SelectedIndexChanged({if(!$state.rebuilding){refreshView;showScene}})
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
function applyScene {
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
    sendScene 'apply' '' $state.result
}
$apply.add_Click({applyScene})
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
$settings.AutoScrollMinSize=[Drawing.Size]::new((px 902),(px 525))
$head=widget ([Windows.Forms.Panel]::new()) $settings '' 0 0 860 154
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
$hintP=widget ([Windows.Forms.Label]::new()) $head 'Unit\u0103\u021bi: mm   \u00b7   Ordine: excep\u021bii, reguli proprii, limite mo\u0219tenite. O regul\u0103 lips\u0103 necesit\u0103 verificare.' 8 89 844 21
$hintP.Visible=$false
$addP=widget ([Windows.Forms.Button]::new()) $head 'Adaug\u0103 regul\u0103' 8 99 130 29
$removeP=widget ([Windows.Forms.Button]::new()) $head 'Elimin\u0103 regula' 141 99 125 29
$saveP=widget ([Windows.Forms.Button]::new()) $head 'Salveaz\u0103 profilul' 270 99 138 29
$resetP=widget ([Windows.Forms.Button]::new()) $head 'Renun\u021b\u0103 la edit\u0103ri' 412 99 148 29
$statusP=widget ([Windows.Forms.Label]::new()) $head '' 8 129 845 22
$statusP.Anchor='Top,Left,Right'
$statusP.AutoEllipsis=$true
$statusP.ForeColor=[Drawing.Color]::DarkBlue
# A single tree drives the contextual pane. Row tags remain the schema-2 records.
$workspaceP=widget ([Windows.Forms.SplitContainer]::new()) $settings '' 0 0 1150 445
$workspaceP.Dock='Fill'
$workspaceP.BringToFront()
$workspaceP.FixedPanel='Panel1'
$workspaceP.SplitterWidth=px 6
$workspaceP.Panel1MinSize=px 205
$workspaceP.SplitterDistance=px 282
$workspaceP.Panel2MinSize=px 510
$workspaceP.Panel1.BackColor=$workspaceP.Panel2.BackColor=[Drawing.Color]::White
$treeP=widget ([Windows.Forms.TreeView]::new()) $workspaceP.Panel1 '' 0 0 270 390
$treeP.Dock='Fill'
$treeP.HideSelection=$false
$treeP.FullRowSelect=$true
$treeP.ShowLines=$false
$treeP.ShowNodeToolTips=$true
$treeP.ItemHeight=px 29
$treeP.ShowPlusMinus=$true
$treeP.BackColor=[Drawing.Color]::FromArgb(251,252,254)
$treeP.ForeColor=[Drawing.Color]::FromArgb(43,63,79)
$treeP.Indent=px 13
$treeP.BorderStyle='None'
$treeP.BringToFront()
$rightP=widget ([Windows.Forms.Panel]::new()) $workspaceP.Panel2 '' 0 0 800 520
$rightP.Dock='Fill'
$rightP.AutoScroll=$true
$rightP.BackColor=[Drawing.Color]::FromArgb(247,249,252)
$rightP.AutoScrollMinSize=[Drawing.Size]::new((px 723),(px 556))
$ruleTitle=widget ([Windows.Forms.Label]::new()) $rightP '' 15 5 691 30
$ruleTitle.TextAlign='MiddleLeft'
$ruleTitle.Font=$warningFontP=[Drawing.Font]::new($form.Font,[Drawing.FontStyle]::Bold)
$bodyR=widget ([Windows.Forms.Panel]::new()) $rightP '' 0 34 725 435
$baseView=widget ([Windows.Forms.Panel]::new()) $rightP '' 10 38 695 445
$baseBlurb=widget ([Windows.Forms.Label]::new()) $baseView '' 7 12 676 181
$baseBlurb.Padding=[Windows.Forms.Padding]::new((px 12))
$baseBlurb.BackColor=[Drawing.Color]::AliceBlue
$applyBase=widget ([Windows.Forms.Button]::new()) $baseView 'Modific\u0103 valoarea' 8 215 174 34
$dropBase=widget ([Windows.Forms.Button]::new()) $baseView 'Elimin\u0103 din copie' 190 215 182 34
$clarifyBase=widget ([Windows.Forms.Label]::new()) $baseView '' 7 265 673 160
$clarifyBase.ForeColor=[Drawing.Color]::DimGray
$baseBlurb.Font=[Drawing.Font]::new('Segoe UI',11)
$pages=[Windows.Forms.TabControl]::new()
$mainP=[Windows.Forms.TabPage]::new('Reguli')
$baseP=[Windows.Forms.TabPage]::new('Limite')
$pages.TabPages.Add($mainP)
$admin.active=$null
$admin.pending=$false
$admin.reloading=$false
$admin.disabled=@()

$book=widget ([Windows.Forms.DataGridView]::new()) $mainP '' 0 0 850 250
$book.Visible=$false
$book.AllowUserToAddRows=$false
$book.AllowUserToDeleteRows=$false
$book.RowHeadersWidth=px 32
$book.ColumnHeadersHeight=px 44
$book.AutoSizeColumnsMode='None'
$book.ReadOnly=$true
$book.EditMode='EditProgrammatically'
$book.MultiSelect=$false
$book.SelectionMode='FullRowSelect'
$book.AutoSizeRowsMode='AllCells'
$book.DefaultCellStyle.WrapMode='True'
$book.DefaultCellStyle.Padding=[Windows.Forms.Padding]::new((px 5))
$book.AutoSizeColumnsMode='Fill'
foreach($titleP in 'Categorie','Domeniu de aplicare','Regul\u0103 \u0219i condi\u021bii'){
    $col=[Windows.Forms.DataGridViewTextBoxColumn]::new()
    $col.HeaderText=$titleP
    $col.ReadOnly=$true
    $col.SortMode='NotSortable'
    $col.FillWeight=@(20,35,45)[$book.Columns.Count]
    [void]$book.Columns.Add($col)
}
$editP=widget ([Windows.Forms.Button]::new()) $head 'Modific\u0103 regula' 565 99 130 29
$limits=widget ([Windows.Forms.DataGridView]::new()) $baseP '' 0 0 850 250
$limits.Visible=$false
$limits.AllowUserToAddRows=$limits.AllowUserToDeleteRows=$false
[void]$limits.Columns.Add('param','Parametru (mm)')
[void]$limits.Columns.Add('value','Valori \u00b7 separator ;')
$limits.Columns[0].ReadOnly=$true
$limits.Columns[0].SortMode=$limits.Columns[1].SortMode='NotSortable'
$limits.AutoSizeColumnsMode='Fill'
function noteP($msg){[void][Windows.Forms.MessageBox]::Show($form,[string]$msg,'Profiluri','OK','Warning')}
function yesP($msg){return [Windows.Forms.MessageBox]::Show($form,$msg,'Profiluri','YesNo','Question','Button2') -eq 'Yes'}
function discardP {return (!$admin.dirty -and !$admin.pending) -or (yesP 'Abandona\u021bi modific\u0103rile nesalvate ale profilului?')}
function touchP {if(!$admin.loading -and !$book.ReadOnly){$admin.dirty=$true;$statusP.Text='Modific\u0103ri nesalvate'}}
function strP($x){return [Convert]::ToString($x,[Globalization.CultureInfo]::InvariantCulture)}
# Store native JSON in the existing row. The visible grid is only a rule index.
function categoryP($rule){
    if($rule.exception){return 5}
    if($rule.longSide -or $rule.shortSide){return 4}
    if($rule.thickness -or ($rule.material -and $rule.material -ne '*')){return 3}
    if($rule.type -in $payload.technology.types[1],$payload.technology.types[3]){return 1}
    if($rule.type -eq $payload.technology.types[2]){return 2}
    return 0
}
$categories='G\u0103uriri pe fa\u021b\u0103','G\u0103uriri str\u0103punse','G\u0103uriri pe cant','Materiale \u0219i grosimi','Dimensiuni panouri','Excep\u021bii tehnologice'
function scopeP($rule){
    $values=@($rule.type)
    if($rule.hinge){$values+='cup\u0103 de balama'}
    if($rule.material -and $rule.material -ne '*'){$values+=$rule.material}
    foreach($key in 'thickness','longSide','shortSide','diameter'){
        if($rule.$key){
            $pair=$rule.$key
            $val=if($pair[0] -eq $pair[1]){strP $pair[0]}else{(strP $pair[0])+'\u2013'+(strP $pair[1])}
            $values+=(@{thickness='grosime';longSide='latura lung\u0103';shortSide='latura scurt\u0103';diameter='\u00d8 vizat'}[$key]+' '+$val+' mm')
        }
    }
    return $values -join ' \u00b7 '
}
function intervalText($v){
    if(!$v){return 'oricare'}
    if($v[0] -eq $v[1]){return (strP $v[0]).Replace('.',',')+' mm'}
    return '\u00eentre '+(strP $v[0]).Replace('.',',')+' \u0219i '+(strP $v[1]).Replace('.',',')+' mm'
}
function ruleSentence($rule){
    $opR=@('g\u0103urile oarbe pe fa\u021b\u0103','g\u0103urile str\u0103punse pe fa\u021b\u0103','g\u0103urile oarbe pe cant','g\u0103urile str\u0103punse pe cant')
    $kindR=([string[]]$payload.technology.types).IndexOf([string]$rule.type)
    $whoR=if($rule.hinge){'cupele de balama'}else{$opR[$kindR]}
    $whenR='Pentru '+$whoR
    if($rule.material -and $rule.material -ne '*'){$whenR+=' \u00een panouri din '+$rule.material}
    if($rule.thickness){$whenR+=' cu grosimea de '+(intervalText $rule.thickness)}
    if($rule.longSide){$whenR+=', cu latura lung\u0103 de '+(intervalText $rule.longSide)}
    if($rule.shortSide){$whenR+=', cu latura scurt\u0103 de '+(intervalText $rule.shortSide)}
    if($rule.diameter){$whenR+=', cu diametrul '+$(if($rule.diameter[0] -eq $rule.diameter[1]){'de '})+(intervalText $rule.diameter)}
    $whenR+=', '
    if($rule.decision -eq 'Permis'){
        $dsR=@($rule.diameters|ForEach-Object {'\u00d8'+(strP $_).Replace('.',',')})
        if($rule.diameter -and $rule.diameter[0] -eq $rule.diameter[1]){$whenR+='g\u0103urirea este permis\u0103'}
        elseif($dsR.Count -eq 1){$whenR+='se admite doar '+$dsR[0]+' mm'}
        else{$whenR+='se admit diametrele '+($dsR -join ', ')+' mm'}
        if($rule.exactDepth){$whenR+=' cu ad\u00e2ncimea exact\u0103 de '+(strP $rule.exactDepth).Replace('.',',')+' mm'}
        elseif($rule.minDepth -and $rule.maxDepth){$whenR+=' cu ad\u00e2ncimea \u00eentre '+(strP $rule.minDepth).Replace('.',',')+' \u0219i '+(strP $rule.maxDepth).Replace('.',',')+' mm'}
        elseif($rule.minDepth){$whenR+=' cu ad\u00e2ncimea de minimum '+(strP $rule.minDepth).Replace('.',',')+' mm'}
        elseif($rule.maxDepth){$whenR+=' cu ad\u00e2ncimea de maximum '+(strP $rule.maxDepth).Replace('.',',')+' mm'}
        else{$whenR+=' f\u0103r\u0103 limit\u0103 de ad\u00e2ncime specificat\u0103'}
        if($kindR -in 0,2 -and !$rule.exactDepth -and (!$rule.minDepth -or !$rule.maxDepth)){$whenR+='. Ad\u00e2ncimea necesit\u0103 verificare manual\u0103'}
    }elseif($rule.decision -eq 'Interzis'){$whenR+='g\u0103urirea este interzis\u0103'}
    else{$whenR+='este necesar\u0103 verificarea tehnologului'}
    if($rule.exception){$whenR='Excep\u021bie prioritar\u0103. '+$whenR}
    if($rule.note){$whenR+='. Not\u0103: '+$rule.note}
    return $whenR.TrimEnd('.')+'.'
}
function putRule($idx,$rule){
    $rr=$book.Rows[$idx]
    $rr.Tag=$rule
    $rr.Cells[0].Value=$categories[(categoryP $rule)]
    $rr.Cells[1].Value=scopeP $rule
    $rr.Cells[2].Value=ruleSentence $rule
}
function addPRow($rule){putRule ($book.Rows.Add()) $rule}
function comboR($hostR,$arr,$i,$x,$y,$width){
    $c=widget ([Windows.Forms.ComboBox]::new()) $hostR '' $x $y $width 28
    $c.DropDownStyle='DropDownList'
    $c.Items.AddRange([object[]]$arr)
    $c.SelectedIndex=[int]$i
    return $c
}
function captionR($parentR,$captionR,$xR,$yR,$wR){
    $lbl=widget ([Windows.Forms.Label]::new()) $parentR $captionR $xR $yR $wR 24
    $lbl.TextAlign='MiddleLeft'
    return $lbl
}
function inputR($hostR,$initial,$x,$y,$width){
    $ctrl=widget ([Windows.Forms.TextBox]::new()) $hostR ([string]$initial) $x $y $width 26
    $ctrl.Text=([string]$initial).Replace('.',',')
    return $ctrl
}
function dimensionR($valueR,$labelR){
    try{$n=numberP $valueR}catch{throw ($labelR+': introduce\u021bi un num\u0103r pozitiv \u00een mm, de exemplu 13,6.')}
    if(!$n -or $n -le 0.0001 -or $n -ne [Math]::Round($n,5)){throw ($labelR+': introduce\u021bi cel pu\u021bin 0,00011 mm, cu maximum 5 zecimale.')}
    if($n -gt 90071992547.40991){throw ($labelR+': valoare prea mare. Verifica\u021bi unitatea (mm).')}
    return $n
}
$bottomR=widget ([Windows.Forms.Panel]::new()) $rightP '' 0 550 720 45
$saveR=widget ([Windows.Forms.Button]::new()) $bottomR 'Confirm\u0103 regula' 404 6 172 32
$abortR=widget ([Windows.Forms.Button]::new()) $bottomR 'Renun\u021b\u0103' 581 6 118 32

# The tree is the category selector. The operation retains its schema-2 index.
[void](captionR $bodyR 'Tipul g\u0103urii' 15 5 228)
[void](captionR $bodyR 'Decizie' 259 5 160)
$typeR=comboR $bodyR @('Oarb\u0103 pe fa\u021b\u0103','Str\u0103puns\u0103 pe fa\u021b\u0103','Oarb\u0103 pe cant','Str\u0103puns\u0103 pe cant') 0 15 30 225
$decR=comboR $bodyR $payload.technology.policies 0 259 30 156
$exR=widget ([Windows.Forms.CheckBox]::new()) $bodyR 'Excep\u021bie cu prioritate' 431 29 275 26
$supportR=widget ([Windows.Forms.CheckBox]::new()) $bodyR 'Material \u0219i grosime' 15 62 199 26
$panelR=widget ([Windows.Forms.CheckBox]::new()) $bodyR 'Dimensiuni panou' 220 62 184 26
$cupR=widget ([Windows.Forms.CheckBox]::new()) $bodyR 'Doar cupa de balama' 431 62 270 26
$matLabel=captionR $bodyR 'Material' 15 94 145
$matR=comboR $bodyR @('Oricare','PAL','MDF','PFL','HDF') 0 15 120 145
$matR.DropDownStyle='DropDown'
$rangesR=@{}
$keysR='thickness','longSide','shortSide','diameter'
$titlesR='Grosime (mm)','Latur\u0103 lung\u0103 (mm)','Latur\u0103 scurt\u0103 (mm)','\u00d8 vizat (mm)'
for($n=0;$n -lt 4;$n++){
    $key=$keysR[$n];$x=173+135*$n
    $rangeLabel=captionR $bodyR $titlesR[$n] $x 94 135
    $modeR=comboR $bodyR @('Oricare','Fix','Interval') 0 $x 120 127
    $loR=inputR $bodyR '' $x 151 61
    $hiR=inputR $bodyR '' ($x+65) 151 62
    $rangesR[$key]=@($modeR,$loR,$hiR,$titlesR[$n],$rangeLabel)
}
$allowedR=captionR $bodyR '\u00d8 permise (mm) \u00b7 ex. 5; 8; 10' 15 190 265
$diaR=inputR $bodyR '' 15 216 262
$depthR=captionR $bodyR 'Ad\u00e2ncime \u00een material (mm)' 291 190 219
$modeD=comboR $bodyR @('Nespecificat\u0103','Minim\u0103','Maxim\u0103','Interval','Fix\u0103') 0 291 216 193
$aR=inputR $bodyR '' 493 216 100
$bR=inputR $bodyR '' 602 216 103
$lowD=captionR $bodyR '' 493 190 100
$highD=captionR $bodyR 'Maxim' 602 190 100
$whyR=captionR $bodyR 'Observa\u021bii (op\u021bional)' 15 256 685
$noteR=inputR $bodyR '' 15 281 690
$tipR=captionR $bodyR '' 15 312 690
$recap=widget ([Windows.Forms.Label]::new()) $bodyR '' 15 352 690 75
$recap.Padding=[Windows.Forms.Padding]::new((px 10))
$recap.BackColor=[Drawing.Color]::AliceBlue
$recap.AutoEllipsis=$true
$recap.add_Click({[void][Windows.Forms.MessageBox]::Show($form,$recap.Text,'Rezumat regul\u0103')})
$recap.Cursor=[Windows.Forms.Cursors]::Hand
$noteR.MaxLength=240
$tipR.ForeColor=[Drawing.Color]::FromArgb(44,76,109)
$tipR.Height=px 38
$bodyR.add_SizeChanged({
    $widthP=[Math]::Max((px 690),($bodyR.ClientSize.Width-(px 30)))
    $noteR.Width=$recap.Width=$tipR.Width=$widthP
})
$workR=@{item=$null;loading=$true}
function reviewR {
    if($workR.loading){return}
    if(!$admin.binding -and $admin.active.mode -eq 'rule' -and !$book.ReadOnly){$admin.pending=$true;touchP}
    $workR.item=$null
    $permit=$decR.SelectedIndex -eq 0
    $layoutR=($typeR.SelectedIndex,$decR.SelectedIndex,$modeD.SelectedIndex,$supportR.Checked,$panelR.Checked,$rangesR.diameter[0].SelectedIndex -join ':')
    if($layoutR -ne $workR.layout){
        $workR.layout=$layoutR
        $bodyR.SuspendLayout()
        $cupR.Visible=$typeR.SelectedIndex -eq 0
        $matLabel.Visible=$matR.Visible=$supportR.Checked
        $fixedR=$rangesR.diameter[0].SelectedIndex -eq 1
        $allowedR.Visible=$diaR.Visible=$permit -and !$fixedR
        $modeD.Visible=$depthR.Visible=$permit
        $lowD.Visible=$aR.Visible=$permit -and $modeD.SelectedIndex -gt 0
        $highD.Visible=$bR.Visible=$permit -and $modeD.SelectedIndex -eq 3
        $lowD.Text=@('','Minimum','Maximum','Minim','Valoare')[$modeD.SelectedIndex]
        $tipR.Text=if(!$permit){'Pentru a limita decizia la un singur diametru, alege\u021bi \u201eFix\u201d la \u00d8 vizat. \u201eOricare\u201d include toate diametrele.'}
            elseif($fixedR){'Se accept\u0103 numai diametrul selectat. Ad\u00e2ncimea se m\u0103soar\u0103 \u00een material, \u00een mm.'}
            elseif($modeD.SelectedIndex -eq 3){'Ad\u00e2ncimea se m\u0103soar\u0103 \u00een material. Introduce\u021bi mai \u00eent\u00e2i minimul, apoi maximul, \u00een mm.'}
            else{'\u00d8 vizat stabile\u0219te c\u00e2nd se aplic\u0103 regula. \u00d8 permise sunt valorile acceptate. Exemplu: 5; 8; 10.'}
        $shiftR=if($permit){0}else{px 64}
        $depthR.Left=$modeD.Left=if($fixedR){px 15}else{px 291}
        $lowD.Left=$aR.Left=if($fixedR){px 219}else{px 493}
        $highD.Left=$bR.Left=if($fixedR){px 329}else{px 602}
        $whyR.Top=(px 256)-$shiftR
        $noteR.Top=(px 281)-$shiftR
        $tipR.Top=(px 312)-$shiftR
        $recap.Top=(px 352)-$shiftR
        $recap.Height=(px 75)+$shiftR
        $bodyR.ResumeLayout($false)
    }
    $newRule=@{type=$payload.technology.types[$typeR.SelectedIndex];material='*';decision=$decR.Text;exception=$exR.Checked;diameters=@();minDepth=$null;maxDepth=$null;exactDepth=$null;note=$noteR.Text.Trim()}
    if($supportR.Checked -and $matR.Text.Trim() -and $matR.SelectedIndex -ne 0){$newRule.material=$matR.Text.Trim()}
    if($typeR.SelectedIndex -eq 0 -and $cupR.Checked){$newRule.hinge=$true}
    $shownR=@{}
    foreach($key in $keysR){
        $pair=$rangesR[$key]
        $m=$pair[0].SelectedIndex
        $showR=if($key -eq 'thickness'){$supportR.Checked}elseif($key -eq 'diameter'){$true}else{$panelR.Checked}
        $shownR[$key]=$showR
        $pair[4].Visible=$pair[0].Visible=$showR
        $pair[1].Visible=$showR -and $m -gt 0
        $pair[2].Visible=$showR -and $m -eq 2
        $pair[1].Width=px $(if($m -eq 2){61}else{127})
        $newRule[$key]=$null
    }
    try{
        if($newRule.material.Length -gt 120){throw 'Material: scurta\u021bi denumirea la 120 de caractere.'}
        foreach($key in $keysR){
            $pair=$rangesR[$key]
            $m=$pair[0].SelectedIndex
            if(!$m -or !$shownR[$key]){continue}
            $lo=dimensionR $pair[1].Text ($pair[3]+$(if($m -eq 2){' \u2014 minim'}))
            $hi=if($m -eq 2){dimensionR $pair[2].Text ($pair[3]+' \u2014 maxim')}else{$lo}
            if($lo -gt $hi){throw ($pair[3]+': minimul trebuie s\u0103 fie cel mult egal cu maximul.')}
            $newRule[$key]=@($lo,$hi)
        }
        if($supportR.Checked -and $newRule.material -eq '*' -and !$newRule.thickness){throw 'Alege\u021bi un material sau o grosime. Pentru orice suport, debifa\u021bi \u201eMaterial \u0219i grosime\u201d.'}
        if($panelR.Checked -and !$newRule.longSide -and !$newRule.shortSide){throw 'Indica\u021bi cel pu\u021bin o latur\u0103 sau debifa\u021bi \u201eDimensiuni panou\u201d.'}
        if($permit){
            $listR=if($rangesR.diameter[0].SelectedIndex -eq 1){$rangesR.diameter[1].Text}else{$diaR.Text}
            if(!$listR.Trim()){throw 'Ce diametre se admit? Introduce\u021bi una sau mai multe valori \u00een mm. Exemplu: 5; 8; 10.'}
            foreach($dR in $listR.Split(';')){$newRule.diameters+=(dimensionR $dR 'Diametre permise (separator: ;)')}
            $modeN=$modeD.SelectedIndex
            if($modeN){
                $nR=dimensionR $aR.Text ('Ad\u00e2ncime \u2014 '+$lowD.Text)
                if($modeN -eq 4){$newRule.exactDepth=$nR}
                elseif($modeN -eq 2){$newRule.maxDepth=$nR}
                else{
                    $newRule.minDepth=$nR
                    if($modeN -eq 3){
                        $newRule.maxDepth=dimensionR $bR.Text 'Ad\u00e2ncime maxim\u0103'
                        if($nR -gt $newRule.maxDepth){throw 'Ad\u00e2ncime: minimul nu poate dep\u0103\u0219i maximul.'}
                    }
                }
            }
            if($newRule.diameters.Count -gt 64){throw 'Diametre: p\u0103stra\u021bi maximum 64 de valori.'}
        }
        $recap.ForeColor=[Drawing.Color]::MidnightBlue
        if($permit){
            if($newRule.diameter){
                foreach($dCheck in $newRule.diameters){
                    if($dCheck -lt ($newRule.diameter[0]-0.0001) -or $dCheck -gt ($newRule.diameter[1]+0.0001)){throw 'Diametrul permis dep\u0103\u0219e\u0219te domeniul vizat. Modifica\u021bi intervalul sau alege\u021bi \u201eOricare\u201d.'}
                }
            }
                if($newRule.thickness -and $typeR.SelectedIndex -eq 0 -and [Math]::Max([double]$newRule.exactDepth,[double]$newRule.minDepth) -ge ($newRule.thickness[0]-0.0001)){throw 'Ad\u00e2ncime: pentru o gaur\u0103 oarb\u0103 pe fa\u021b\u0103, alege\u021bi o valoare sub grosimea minim\u0103 a panoului.'}
        }
        if($newRule.longSide -and $newRule.shortSide -and $newRule.longSide[1] -lt $newRule.shortSide[0]){throw 'Dimensiuni panou: m\u0103ri\u021bi latura lung\u0103 sau reduce\u021bi latura scurt\u0103.'}
        if($newRule.diameters.Count -gt 1){
            $orderedD=@($newRule.diameters|Sort-Object)
            for($pD=1;$pD -lt $orderedD.Count;$pD++){if($orderedD[$pD]-$orderedD[$pD-1] -le 0.0002){throw 'Diametre permise: elimina\u021bi valorile duplicate sau aproape identice.'}}
        }
        $recap.Text=ruleSentence $newRule
        if($admin.active.mode -eq 'rule'){$ruleTitle.Text=$(if($admin.active.index -lt 0){'Regul\u0103 nou\u0103'}else{'Regula '+($admin.active.index+1)})+'   /   '+$categories[(categoryP $newRule)]}
        $workR.item=[pscustomobject]$newRule
    }catch{
        $recap.ForeColor=[Drawing.Color]::Firebrick
        $recap.Text=$_.Exception.Message
        $tipR.Text=$typeR.Text+' \u00b7 '+$decR.Text+'. Corecta\u021bi c\u00e2mpul indicat mai jos.'
    }
    $saveR.Enabled=$null -ne $workR.item -and !$book.ReadOnly
}
function useCategoryR {
    $branchR=$treeP.SelectedNode
    if(!$branchR){return}
    if($branchR.Parent){$branchR=$branchR.Parent}
    switch($branchR.Tag.n){
        1 {$typeR.SelectedIndex=1}
        2 {$typeR.SelectedIndex=2}
        3 {$supportR.Checked=$true}
        4 {$panelR.Checked=$true}
        5 {$exR.Checked=$true}
    }
}
foreach($ctrlR in $typeR,$decR,$modeD){$ctrlR.add_SelectedIndexChanged({reviewR})}
foreach($pairR in $rangesR.Values){
    $pairR[0].add_SelectedIndexChanged({reviewR})
    $pairR[1].add_TextChanged({reviewR})
    $pairR[2].add_TextChanged({reviewR})
}
foreach($txtR in $diaR,$noteR,$matR,$aR,$bR){$txtR.add_TextChanged({reviewR})}
foreach($checkR in $cupR,$panelR,$exR,$supportR){$checkR.add_CheckedChanged({reviewR})}
        $admin.binding=$false
$admin.active=$null
$rightP.AutoScrollMinSize=[Drawing.Size]::new((px 724),(px 515))
$rightP.BackColor=[Drawing.Color]::FromArgb(248,250,253)
$bodyR.Anchor='Top,Left,Right'
$ruleTitle.Anchor='Top,Left,Right'
$bottomR.Anchor='Top,Left,Right'
$bottomR.Top=px 466
$bodyR.Height=px 430
$baseView.Anchor='Top,Left,Right'
$baseBlurb.Anchor=$clarifyBase.Anchor='Top,Left,Right'
$saveR.Anchor=$abortR.Anchor='Top,Right'
function ruleForm([int]$idx){
    $admin.binding=$true
    $workR.loading=$true
    $rightP.AutoScrollPosition=[Drawing.Point]::Empty
    try{
        $rP=if($idx -ge 0){$book.Rows[$idx].Tag}else{[pscustomobject]@{type=$payload.technology.types[0];decision='Permis';material='*'}}
        $ruleTitle.Text=if($idx -ge 0){'Regula '+($idx+1)+'   /   '+$categories[(categoryP $rP)]}else{'Regul\u0103 nou\u0103   /   valori \u00een mm'}
        $admin.active=@{mode='rule';index=$idx}
        $admin.pending=$false
        $bodyR.Visible=$bottomR.Visible=$true
        $baseView.Visible=$false
        $bodyR.Enabled=$saveR.Visible=$abortR.Visible=!$book.ReadOnly
        $statusP.Text=if($book.ReadOnly){'Original protejat \u00b7 Duplica\u021bi pentru a configura o copie.'}elseif($admin.dirty){'Modific\u0103ri nesalvate'}else{'Alege\u021bi regula \u00een st\u00e2nga. Revizui\u021bi rezumatul, apoi confirma\u021bi \u0219i salva\u021bi profilul.'}
        $typeR.SelectedIndex=([string[]]$payload.technology.types).IndexOf([string]$rP.type)
        $decR.SelectedIndex=([string[]]$payload.technology.policies).IndexOf([string]$rP.decision)
        $cupR.Checked=[bool]$rP.hinge
        $exR.Checked=[bool]$rP.exception
        $supportR.Checked=[bool]($rP.thickness -or ($rP.material -and $rP.material -ne '*'))
        $panelR.Checked=[bool]($rP.longSide -or $rP.shortSide)
        $matR.SelectedIndex=0
        if($rP.material -and $rP.material -ne '*'){$matR.Text=$rP.material}
        foreach($kR in $keysR){
            $partsR=$rangesR[$kR]
            $rangeL=$rP.$kR
            $partsR[0].SelectedIndex=if(!$rangeL){0}elseif($rangeL[0] -eq $rangeL[1]){1}else{2}
            $partsR[1].Text=if($rangeL){strP $rangeL[0]}else{''}
            $partsR[2].Text=if($rangeL -and $partsR[0].SelectedIndex -eq 2){strP $rangeL[1]}else{''}
        }
        $diaR.Text=(@($rP.diameters|ForEach-Object {(strP $_).Replace('.',',')}) -join '; ')
        $modeD.SelectedIndex=if($rP.exactDepth){4}elseif($rP.minDepth -and $rP.maxDepth){3}elseif($rP.minDepth){1}elseif($rP.maxDepth){2}else{0}
        $aR.Text=if($rP.exactDepth){strP $rP.exactDepth}elseif($rP.minDepth){strP $rP.minDepth}elseif($rP.maxDepth){strP $rP.maxDepth}else{''}
        $bR.Text=if($modeD.SelectedIndex -eq 3){strP $rP.maxDepth}else{''}
        $noteR.Text=$rP.note
        if($idx -lt 0){useCategoryR}
    }finally{$admin.binding=$workR.loading=$false}
    $admin.binding=$true
    try{reviewR}finally{$admin.binding=$false}
    $admin.pending=$idx -lt 0
    $removeP.Enabled=!$book.ReadOnly -and $idx -ge 0
}
function keepRuleP {
    if(!$admin.pending){return $true}
    reviewR
    if(!$workR.item){return $false}
    $nP=$admin.active.index
    if($nP -lt 0){$nP=$book.Rows.Add()}
    putRule $nP $workR.item
    touchP
    rebuildP ('r'+$nP)
    return $true
}
$saveR.add_Click({[void](keepRuleP)})
$abortR.add_Click({$admin.pending=$false;inspectP $treeP.SelectedNode})
$limits.ReadOnly=$true
$limits.EditMode='EditProgrammatically'
$limits.SelectionMode='FullRowSelect'
$limits.MultiSelect=$false
function baseEditP([int]$indexP){
    if($book.ReadOnly -or $indexP -lt 0){return}
    $itemL=$limits.Rows[$indexP]
    $labelL=$itemL.Cells[0].Value
    $codeL=$itemL.Tag
    $rangeL=$codeL -eq 'standard' -or $codeL -match 'Panel'
    $manyL=$codeL -in 'face','edge'
    $oldL=$itemL.Cells[1].Value.Split(';')
    $windowL=[Windows.Forms.Form]::new()
    try{
        $windowL.Text='Limit\u0103 preluat\u0103 \u00b7 valori \u00een mm'
        $windowL.Font=$form.Font
        $windowL.FormBorderStyle='FixedDialog'
        $windowL.ClientSize=[Drawing.Size]::new((px 535),(px 233))
        $windowL.StartPosition='CenterParent'
        $windowL.MaximizeBox=$windowL.MinimizeBox=$false
        [void](captionR $windowL $labelL 15 11 505)
        $legendL=if($manyL){'Lista diametrelor \u00een ordine cresc\u0103toare \u00b7 separator ;'}elseif($codeL -eq 'standard'){'Grosime minim\u0103 / grosime maxim\u0103'}elseif($rangeL){'Latura lung\u0103 / latura scurt\u0103'}else{'Valoarea limitei \u00een milimetri'}
        [void](captionR $windowL $legendL 15 41 505)
        $firstL=inputR $windowL $itemL.Cells[1].Value 15 70 495
        if($rangeL){$firstL.Text=$oldL[0].Trim();$firstL.Width=px 235;$lastL=inputR $windowL $oldL[1].Trim() 260 70 250}
        $msgL=widget ([Windows.Forms.Label]::new()) $windowL '' 15 103 501 67
        $msgL.ForeColor=[Drawing.Color]::DarkBlue
        $okL=widget ([Windows.Forms.Button]::new()) $windowL 'Confirm\u0103' 259 183 122 30
        $quitL=widget ([Windows.Forms.Button]::new()) $windowL 'Anulare' 388 183 122 30
        $quitL.DialogResult='Cancel';$windowL.CancelButton=$quitL
        $valueL=@{pending=''}
        function checkLimit {
            try{
                $valuesL=if($rangeL){@($firstL.Text,$lastL.Text)}else{$firstL.Text.Split(';')}
                $numbersL=@(foreach($inputL in $valuesL){dimensionR $inputL $labelL})
                if(!$manyL -and !$rangeL -and $numbersL.Count -ne 1){throw ($labelL+': introduce\u021bi un singur num\u0103r.')}
                if($rangeL -and $codeL -eq 'standard' -and $numbersL[0] -ge $numbersL[1]){throw 'Grosimi standard: indica\u021bi \u00eent\u00e2i limita inferioar\u0103, apoi limita superioar\u0103.'}
                if($codeL -like '*Panel*' -and $numbersL[0] -lt $numbersL[1]){throw 'Dimensiuni panou: introduce\u021bi \u00eent\u00e2i latura lung\u0103.'}
                if($manyL){for($ixL=1;$ixL -lt $numbersL.Count;$ixL++){if($numbersL[$ixL] -le $numbersL[$ixL-1]){throw 'Ordona\u021bi diametrele cresc\u0103tor, f\u0103r\u0103 duplicate.'}}}
                $valueL.pending=@($numbersL|ForEach-Object {strP $_}) -join '; '
                $msgL.Text=$labelL+' \u00b7 '+$valueL.pending+' mm'
                if($codeL -eq 'throughOnly'){$msgL.Text='Panou de '+$valueL.pending+' mm \u2014 doar g\u0103urire str\u0103puns\u0103 pe fa\u021b\u0103'}
                if($codeL -eq 'noFiber'){$msgL.Text='Nu se g\u0103ure\u0219te PFL de '+$valueL.pending+' mm'}
                $okL.Enabled=$true
            }catch{$okL.Enabled=$false;$msgL.Text=$_.Exception.Message}
        }
        $firstL.add_TextChanged({checkLimit})
        if($rangeL){$lastL.add_TextChanged({checkLimit})}
        $okL.add_Click({checkLimit;if($okL.Enabled){$windowL.DialogResult='OK'}})
        checkLimit
        if($windowL.ShowDialog($form) -eq 'OK'){
            $itemL.Cells[1].Value=$valueL.pending
            if($codeL -in 'noFiber','throughOnly'){$itemL.Cells[0].Value=$msgL.Text}
            touchP
        }
    }finally{$windowL.Dispose()}
}
$limits.add_CellDoubleClick({param($sender,$eventArgs);baseEditP $eventArgs.RowIndex})
function groupBaseP($k){
    if($k -like '*Panel*'){return 4}
    if($k -in 'edge','edgeMax'){return 2}
    if($k -eq 'throughOnly'){return 1}
    if($k -in 'standard','noFiber' -or $k -like 'maxFace.*'){return 3}
    if($k -in 'face','small','cup'){return 0}
    return 5
}
function panelTextP($k,$valP){
    $itemsL=@($valP -split ';'|ForEach-Object {$_.Trim().Replace('.',',')})
    switch($k){
        'throughOnly' {return 'Panou de '+$itemsL[0]+' mm \u2014 doar g\u0103urire str\u0103puns\u0103 pe fa\u021b\u0103'}
        'noFiber' {return 'G\u0103urirea este interzis\u0103 \u00een PFL de '+$itemsL[0]+' mm.'}
        'face' {return 'Pe fa\u021b\u0103 se admit diametrele \u00d8'+($itemsL -join ', \u00d8')+' mm.'}
        'edge' {return 'Pe cant se admit diametrele \u00d8'+($itemsL -join ', \u00d8')+' mm.'}
        'standard' {return 'Grosimi standard de panou \u00eentre '+$itemsL[0]+' \u0219i '+$itemsL[1]+' mm. Excep\u021biile se verific\u0103 separat.'}
        'minPanel' {return 'Format minim admis: '+($itemsL -join ' \u00d7 ')+' mm. Este suficient\u0103 una dintre alternativele active.'}
        'maxPanel' {return 'Dimensiuni maxime ale panoului: '+($itemsL -join ' \u00d7 ')+' mm.'}

        'blindMin' {return 'G\u0103urile oarbe trebuie s\u0103 aib\u0103 o ad\u00e2ncime de cel pu\u021bin '+$itemsL[0]+' mm.'}
        'edgeMax' {return 'G\u0103urire oarb\u0103 pe cant \u2014 ad\u00e2ncime de maximum '+$itemsL[0]+' mm.'}
    }
    return ''
}
function collectBaseP($groupKey){
    return @($limits.Rows|Where-Object {$_.Tag -in $admin.parts[$groupKey]})
}
function inheritedText($key){
    $partsL=@(collectBaseP $key)
    if(!$partsL.Count){return ''}
    $textL=panelTextP ($key.Split('.')[0]) ([string]$partsL[0].Cells[1].Value)
    if($key -like 'maxFace.*'){$textL='G\u0103uri oarbe pe fa\u021b\u0103 \u00een PAL/MDF de '+$key.Split('.')[1]+' mm \u2014 ad\u00e2ncime maxim\u0103 '+$partsL[0].Cells[1].Value+' mm.'}
    if($key -eq 'small'){$textL='G\u0103uri oarbe pe fa\u021b\u0103 de \u00d8'+$partsL[0].Cells[1].Value+' mm \u2014 ad\u00e2ncime maxim\u0103 '+$partsL[1].Cells[1].Value+' mm.'}
    if($key -eq 'cup'){$textL='Cup\u0103 de balama \u00d8'+$partsL[0].Cells[1].Value+' mm: \u00een panou de '+$partsL[4].Cells[1].Value+' mm ad\u00e2ncimea este '+$partsL[1].Cells[1].Value+' mm, iar \u00eencep\u00e2nd cu grosimea de '+$partsL[3].Cells[1].Value+' mm este '+$partsL[2].Cells[1].Value+' mm.'}
    if($key -eq 'trim'){$textL='Pentru retezarea cantului sub '+$partsL[0].Cells[1].Value+' mm, semifabricatul are '+$partsL[1].Cells[1].Value+' mm. Verifica\u021bi cantul prelucrat.'}
    return $textL
}
function inspectP($nodeP){
    if(!$nodeP -or $admin.loading){return}
    $tagP=$nodeP.Tag
    $admin.active=$tagP
    $admin.pending=$false
    $isRule=$tagP.mode -eq 'rule'
    $isBase=$tagP.mode -eq 'base'
    $bodyR.Visible=$isRule
    $baseView.Visible=!$isRule
    $rightP.AutoScrollPosition=[Drawing.Point]::Empty
    $removeP.Enabled=$isRule -and !$book.ReadOnly
    $addP.Enabled=!$book.ReadOnly
    $applyBase.Visible=$dropBase.Visible=$isBase -and !$book.ReadOnly
    $editP.Visible=$false
    $bottomR.Visible=$isRule
    $ruleTitle.Text=if($isBase){$categories[(groupBaseP $tagP.key)]+'   /   '+$(if($tagP.key -in $admin.disabled){'Eliminat\u0103'}elseif($book.ReadOnly){'Profil original'}else{'Regul\u0103 mo\u0219tenit\u0103'})}else{$nodeP.Text}
    $book.ReadOnly=$nameP.ReadOnly
    if($isRule){
        $book.CurrentCell=$book.Rows[$tagP.index].Cells[0]
        ruleForm $tagP.index
        return
    }
    if($isBase){
        $keyP=$tagP.key
        $textP=inheritedText $keyP
        $baseBlurb.Text=$textP
        $offP=$keyP -in $admin.disabled
        $dropBase.Text=if($offP){'Reactiveaz\u0103 regula'}else{'Elimin\u0103 din copie'}
        $applyBase.Enabled=!$offP
        $clarifyBase.Text=if($book.ReadOnly){'Profil protejat. Alege\u021bi Duplic\u0103 pentru a modifica limitele.'}elseif($offP){'Regul\u0103 eliminat\u0103. Valorile de referin\u021b\u0103 sunt p\u0103strate doar pentru restaurare.'}else{'Limit\u0103 mo\u0219tenit\u0103. Excep\u021biile sunt evaluate \u00eenaintea regulilor proprii, apoi se verific\u0103 limitele mo\u0219tenite. Eliminarea acestei limite se aplic\u0103 numai copiei.'}
        if($keyP -eq 'noFiber' -and !$offP -and $book.ReadOnly){$baseBlurb.Text+=' NUMINA permite decupajele CNC \u00een PFL de 3 mm.'}
        $admin.group=$keyP
        $pickBase.Items.Clear()
        foreach($lineL in (collectBaseP $keyP)){[void]$pickBase.Items.Add($lineL.Cells[0].Value)}
        if($pickBase.Items.Count){$pickBase.SelectedIndex=0}
        $pickBase.Visible=$applyBase.Visible -and $pickBase.Items.Count -gt 1
        return
    }
    $pickBase.Visible=$false
    $baseBlurb.Text=if($book.ReadOnly){'Profil protejat. Selecta\u021bi o regul\u0103 pentru consultare sau duplica\u021bi profilul pentru a-l adapta.'}else{'Ap\u0103sa\u021bi \u201eAdaug\u0103 regul\u0103\u201d pentru categoria selectat\u0103. Alege\u021bi tipul \u0219i decizia, verifica\u021bi rezumatul, apoi confirma\u021bi regula \u0219i salva\u021bi profilul.'}
    $clarifyBase.Text=if($admin.doc.base){'Acest profil are o baz\u0103 explicit\u0103. Limitele preluate sunt marcate separat.'}else{'Profil independent. G\u0103uririle f\u0103r\u0103 o regul\u0103 aplicabil\u0103 necesit\u0103 verificare.'}
}
function rebuildP($prefer){
    $treeP.BeginUpdate()
    $admin.populating=$true
    try{
        $treeP.Nodes.Clear()
        $rootsP=@()
        $desired=$firstNode=$null
        foreach($category in $categories){
            $branchP=$treeP.Nodes.Add($category)
            $branchP.NodeFont=$warningFontP
            $branchP.ForeColor=[Drawing.Color]::FromArgb(26,65,101)
            $branchP.Tag=@{mode='category';n=$rootsP.Count}
            $rootsP+=$branchP
        }
        foreach($rowP in $book.Rows){
            $xRule=$rowP.Tag
            $parentP=$rootsP[(categoryP $xRule)]
            $leafP=$parentP.Nodes.Add(('R'+($rowP.Index+1)+' \u00b7 '+$xRule.decision+' \u00b7 '+$rowP.Cells[1].Value))
            $leafP.ToolTipText=$rowP.Cells[2].Value
            if($leafP.Text.Length -gt 38){$leafP.Text=$leafP.Text.Substring(0,35).TrimEnd()+'\u2026'}
            $leafP.Tag=@{mode='rule';index=$rowP.Index}
            if($prefer -eq ('r'+$rowP.Index)){$desired=$leafP}
            if(!$firstNode){$firstNode=$leafP}
        }
        $admin.parts=[ordered]@{}
        $admin.labels=@{}
        foreach($rowP in $limits.Rows){
            $itemKey=$rowP.Tag
            $groupP=if($itemKey -match '^cup'){'cup'}elseif($itemKey -match '^small'){'small'}elseif($itemKey -match '^trim'){'trim'}else{$itemKey}
            $admin.parts[$groupP]+=@($itemKey)
            $admin.labels[$groupP]=$rowP.Cells[0].Value
        }
        foreach($groupP in $admin.parts.Keys){
            $labelP=inheritedText $groupP
            $prefixP=if($groupP -in $admin.disabled){'Eliminat\u0103 \u00b7 '}elseif($book.ReadOnly){''}else{'Baz\u0103 \u00b7 '}
            $briefP=switch($groupP){
                'noFiber' {'PFL \u00b7 f\u0103r\u0103 g\u0103urire'}
                'throughOnly' {'Numai str\u0103pungere pe fa\u021b\u0103'}
                'cup' {'Cup\u0103 de balama'}
                'trim' {'Retezare dup\u0103 c\u0103ntuire'}
                'small' {'Gaur\u0103 oarb\u0103 la \u00d8 mic'}
                'standard' {'Grosimi standard'}
                'maxPanel' {'Format maxim'}
                'face' {'Diametre admise pe fa\u021b\u0103'}
                'edge' {'Diametre admise pe cant'}
                'blindMin' {'Ad\u00e2ncime minim\u0103'}
                'edgeMax' {'Ad\u00e2ncime maxim\u0103'}
                default {$admin.labels[$groupP]}
            }
            $leafP=$rootsP[(groupBaseP $groupP)].Nodes.Add(($prefixP+$briefP))
            $leafP.ToolTipText=$labelP
            $leafP.Tag=@{mode='base';key=$groupP}
            if($groupP -in $admin.disabled){$leafP.ForeColor=[Drawing.Color]::Gray}
            if($prefer -eq $groupP){$desired=$leafP}
            if(!$firstNode){$firstNode=$leafP}
        }
        foreach($nodeX in $rootsP){$nodeX.Text+='  ('+$nodeX.Nodes.Count+')';$nodeX.Expand()}
        if(!$desired){$desired=if($firstNode){$firstNode}else{$rootsP[0]}}
        $treeP.SelectedNode=$desired
        $desired.EnsureVisible()
    }finally{$admin.populating=$false;$treeP.EndUpdate()}
    inspectP $desired
}
$treeP.add_BeforeSelect({param($sender,$eventArgs)
    if(!$admin.populating -and $admin.pending -and !(yesP 'Renun\u021ba\u021bi la modific\u0103rile regulii active?')){$eventArgs.Cancel=$true}
})
$treeP.add_AfterSelect({if(!$admin.populating){inspectP $treeP.SelectedNode}})
$pickBase=comboR $baseView @('Parametru') 0 8 175 566
$pickBase.DropDownWidth=px 610
$pickBase.Visible=$false
$applyBase.add_Click({
    if($book.ReadOnly -or !$admin.group){return}
    $groupEdit=$admin.group
    $rowsL=@(collectBaseP $groupEdit)
    if($pickBase.SelectedIndex -lt 0){return}
    baseEditP $rowsL[$pickBase.SelectedIndex].Index
    rebuildP $groupEdit
})
$dropBase.add_Click({
    if($book.ReadOnly){return}
    $codeP=$admin.group
    if($codeP -in $admin.disabled){$admin.disabled=@($admin.disabled|Where-Object {$_ -ne $codeP})}
    elseif(yesP 'Elimina\u021bi aceast\u0103 regul\u0103 din profilul propriu?'){ $admin.disabled+=@($codeP) }else{return}
    touchP
    rebuildP $codeP
})

function selectP($idx,$draft){
    $admin.loading=$true
    try{
        $admin.index=$idx
        $list.SelectedIndex=$idx
        $admin.draft=$null -ne $draft
        $locked=!$admin.draft -and $idx -lt 2
        if(!$admin.draft){$draft=$payload.profiles[$idx].doc}
        $admin.doc=$draft
        $admin.disabled=@($draft.omit|Where-Object {$_})
        $admin.pending=$false
        $nameP.Text=$draft.name
        $revP.Text=$draft.revision
        $dateP.Text=$draft.date
        $srcP.Text=$draft.source
        if($locked){
            $nameP.Text=$payload.profiles[$idx].name
            $srcP.Text=$draft.source.document
        }
        foreach($ctrl in $nameP,$revP,$dateP,$srcP,$book){$ctrl.ReadOnly=$locked}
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
            $paramText='Diametre pe fa\u021b\u0103','Diametre pe cant','Ad\u00e2ncime minim\u0103 pentru g\u0103uri oarbe','Ad\u00e2ncime maxim\u0103 pe cant','Diametru pentru g\u0103urire oarb\u0103 pe fa\u021b\u0103','Ad\u00e2ncime maxim\u0103 la diametru mic','Ad\u00e2ncime maxim\u0103 \u00een PAL/MDF de 16 mm','Ad\u00e2ncime maxim\u0103 \u00een PAL/MDF de 18 mm','Diametrul cupei de balama','Ad\u00e2ncime la grosimea de referin\u021b\u0103','Ad\u00e2ncime de la prag','Prag de grosime inclusiv','Grosime de referin\u021b\u0103 pentru balama','Grosimi standard ale panoului','Grosime cu g\u0103urire doar str\u0103puns\u0103 pe fa\u021b\u0103','Grosime PFL f\u0103r\u0103 g\u0103urire','Panou minim 1','Panou minim 2','Panou maxim','Prag de retezare','Semifabricat'
            foreach($key in 'face','edge','blindMin','edgeMax','smallDiameter','smallMax','maxFace.16','maxFace.18','cupDiameter','cup16','cup18','cupFrom','cupAt','standard','throughOnly','noFiber','minPanel.0','minPanel.1','maxPanel','trimBelow','trimBlank'){
                $bits=$key.Split('.')
                $val=$base.($bits[0])
                if($bits[0] -eq 'maxFace'){$val=$val.($bits[1])}
                if($bits[0] -eq 'minPanel'){$val=$val[[int]$bits[1]]}
                $li=$limits.Rows.Add($paramText[$limits.Rows.Count],(@($val|ForEach-Object {strP $_}) -join '; '))
                $limits.Rows[$li].Tag=$key
                $limits.Rows[$li].Cells[0].ToolTipText='Dublu clic pentru a edita valoarea \u00een copia profilului.'
                if($key -eq 'noFiber'){$limits.Rows[$li].Cells[0].Value='G\u0103urirea este interzis\u0103 \u00een PFL de '+(strP $val)+' mm'}
                if($key -eq 'throughOnly'){$limits.Rows[$li].Cells[0].Value='Panou de '+(strP $val)+' mm \u2014 doar g\u0103urire str\u0103puns\u0103 pe fa\u021b\u0103'}
            }
            if($locked){$pages.SelectedTab=$baseP}
        }else{$pages.TabPages.Remove($baseP)}
        $editP.Enabled=$removeP.Enabled=!$locked -and $book.Rows.Count -gt 0
        $editP.Visible=$false
        $admin.dirty=$admin.draft
        $statusP.Text=if($payload.technology.warning){$payload.technology.warning}elseif($locked){'Profil protejat. Pentru modific\u0103ri, duplica\u021bi profilul.'}elseif($admin.draft){'Profil \u00een lucru. Salva\u021bi pentru activare.'}else{$payload.technology.file}
    } finally {$admin.loading=$false}
    rebuildP ''
}
function numberP($v){
    $s=([string]$v).Trim().Replace(',','.')
    if(!$s){return $null}
    if($s -notmatch '^[0-9]+(?:[.][0-9]+)?$'){throw ('Num\u0103r invalid: '+$s)}
    return [double]::Parse($s,[Globalization.CultureInfo]::InvariantCulture)
}
function makeP {
    if(!(keepRuleP)){throw $recap.Text}
    if(!$book.EndEdit() -or !$limits.EndEdit()){throw 'Corecta\u021bi celula activ\u0103 \u00eenainte de salvare.'}
    $doc=ConvertFrom-Json -InputObject (ConvertTo-Json -InputObject $admin.doc -Compress -Depth 20)
    $doc.name=$nameP.Text
    $doc.revision=$revP.Text
    $doc.date=$dateP.Text
    $doc.source=$srcP.Text
    $items=@()
    foreach($lineP in $book.Rows){$items+=$lineP.Tag}
    if(!$doc.base -and !$items.Count){throw 'Profil f\u0103r\u0103 reguli. Ad\u0103uga\u021bi cel pu\u021bin o regul\u0103 sau utiliza\u021bi explicit op\u021biunea F\u0103r\u0103 restric\u021bii.'}
    $doc.rules=$items
    if($doc.base){$doc|Add-Member -NotePropertyName omit -NotePropertyValue @($admin.disabled) -Force}
    if($doc.base){
        foreach($lineP in $limits.Rows){
            $bits=$lineP.Tag.Split('.')
            $vals=@(foreach($n in $lineP.Cells[1].Value.Split(';')){numberP $n})
            if(!$vals.Count){throw 'Limit\u0103 mo\u0219tenit\u0103 lips\u0103.'}
            $key=$bits[0]
            if($key -eq 'minPanel'){$doc.base.minPanel[[int]$bits[1]]=$vals}
            elseif($key -eq 'maxFace'){if($vals.Count -ne 1){throw ($lineP.Cells[0].Value+': introduce\u021bi un singur num\u0103r \u00een mm.')};$doc.base.maxFace.($bits[1])=$vals[0]}
            elseif($key -in 'face','edge','standard','maxPanel'){$doc.base.$key=$vals}
            else{if($vals.Count -ne 1){throw ($lineP.Cells[0].Value+': introduce\u021bi un singur num\u0103r \u00een mm.')};$doc.base.$key=$vals[0]}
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
    if($admin.busy -or $scene.busy -or $scene.offline){return}
    $cmd.index=if($cmd.create){$payload.profiles.Count}else{[Math]::Max(0,[int]$admin.index)}
    $cmd.version=$payload.technology.version
    $jsonP=ConvertTo-Json -InputObject $cmd -Depth 20 -Compress
    [IO.File]::WriteAllText($inP+'.part',$jsonP,$utf)
    [IO.File]::Move($inP+'.part',$inP)
    $admin.busy=$true
    $admin.start=[datetime]::UtcNow
    $tabs.Enabled=$false
    $timerP.Start()
    showScene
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
    showScene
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
    showScene
})
$tabs.add_Selecting({
    param($s,$e)
    if($admin.busy -or $scene.busy){$e.Cancel=$true;return}
    if($e.TabPage -eq $settings){finishInput;if(!$admin.dirty){selectP $choice.SelectedIndex $null}}
    elseif($admin.dirty){if(!(discardP)){$e.Cancel=$true;return};selectP $choice.SelectedIndex $null}
})
$tabs.add_SelectedIndexChanged({if($tabs.SelectedIndex -eq 1){$form.CancelButton=$null}else{$form.CancelButton=$null}})
$form.add_FormClosing({param($s,$e)
    if($e.CloseReason -eq 'UserClosing' -and ($admin.busy -or ($scene.busy -and !$scene.offline) -or !(discardP))){$e.Cancel=$true}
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
    else{
        draftP $clone.base ('Copie '+$clone.name) $clone.source $clone.rules
        $admin.disabled=@($clone.omit|Where-Object {$_})
        rebuildP ''
    }
})
$resetP.add_Click({if(discardP){selectP ([Math]::Max(0,[int]$admin.index)) $null}})
$addP.add_Click({if(!$admin.pending -or (yesP 'Renun\u021ba\u021bi la modific\u0103rile regulii active?')){ruleForm -1}})
$removeP.add_Click({
    if(!$book.ReadOnly -and $admin.active.mode -eq 'rule' -and $admin.active.index -ge 0 -and (yesP 'Elimina\u021bi regula selectat\u0103?')){
        $book.Rows.RemoveAt([int]$admin.active.index)
        touchP
        rebuildP ''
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
$sceneReq=[IO.Path]::Combine($job,'scene.req')
$sceneRes=[IO.Path]::Combine($job,'scene.json')
$offline=[IO.Path]::Combine($job,'offline')
$online=[IO.Path]::Combine($job,'online')
$levelFile=[IO.Path]::Combine($job,'level')
$scene=@{busy=$false;blocked=$false;offline=$false;level=0;message='';conflicts=@();gen=0}
$sync=widget ([Windows.Forms.Button]::new()) $bar 'Sincronizeaz\u0103' 650 5 140 30
$footer=widget ([Windows.Forms.Panel]::new()) $form '' 0 0 860 36
$footer.Dock='Bottom'
$footer.SendToBack()
$badge=widget ([Windows.Forms.Label]::new()) $footer '' 10 5 482 26
$badge.TextAlign='MiddleLeft'
$warningFont=[Drawing.Font]::new($form.Font,[Drawing.FontStyle]::Bold)
$notice=widget ([Windows.Forms.LinkLabel]::new()) $footer '' 498 5 347 26
$notice.Width=$footer.ClientSize.Width-(px 510)
$notice.Anchor='Top,Left,Right'
$notice.TextAlign='MiddleLeft'
$notice.AutoEllipsis=$true
$notice.add_LinkClicked({[void][Windows.Forms.MessageBox]::Show($form,(@($scene.message)+$scene.conflicts -join [Environment]::NewLine),'Sincronizare')})
function showScene {
    $outdated=$scene.blocked -or $scene.offline -or $scene.level -eq 2
    $apply.Enabled=!$outdated -and !$scene.busy -and $payload.rows.Count -gt 0 -and !$scene.conflicts.Count -and ($choice.SelectedIndex -ne 0 -or $null -ne $payload.profiles[0].doc)
    $sync.Enabled=!$scene.busy -and !$scene.offline
    $badge.Font=if($outdated -or $scene.level -eq 1 -or $scene.conflicts.Count){$warningFont}else{$form.Font}
    $badge.ForeColor=if($outdated -or $scene.level -eq 1 -or $scene.conflicts.Count){[Drawing.Color]::FromArgb(177,77,0)}else{[Drawing.Color]::DarkGreen}
    $badge.Text=if($scene.offline){'Comanda BAZIS a fost oprit\u0103. Aplicarea este blocat\u0103.'}elseif($outdated){'Scena a fost modificat\u0103. Sincroniza\u021bi editorul.'}elseif($scene.busy){'Se verific\u0103 scena\u2026'}elseif($scene.conflicts.Count){'Conflicte: reverifica\u021bi defini\u021biile indicate.'}elseif($scene.level -eq 1){'Selec\u021bia s-a schimbat. Actualiza\u021bi domeniul analizat.'}else{'Editor sincronizat cu scena.'}
    $notice.Text=if($scene.offline){'Edit\u0103rile sunt p\u0103strate. Reconecta\u021bi pentru sincronizare.'}elseif($scene.conflicts.Count){'Conflicte: '+$scene.conflicts.Count+' \u00b7 clic pentru detalii \u0219i confirmare'}elseif($scene.level -eq 1){'Selec\u021bie schimbat\u0103. Sincroniza\u021bi pentru noul domeniu.'}else{$scene.message}
    if($scene.level -eq 1 -or $admin.busy){$apply.Enabled=$false}
}
function sendScene($action,$key,$result){
    if($scene.offline -or $scene.busy -or $admin.busy){return}
    if($action -eq 'apply' -and ($scene.blocked -or $scene.conflicts.Count -or $scene.level -ne 0)){return}
    if($action -eq 'sync' -and $admin.dirty){noteP 'Salva\u021bi sau abandona\u021bi mai \u00eent\u00e2i modific\u0103rile profilului.';return}
    if($action -eq 'apply' -and !$apply.Enabled){return}
    if($action -ne 'highlight'){finishInput}
    $packet=@{action=$action;key=$key;name=$choice.Text;data=$result}
    [IO.File]::WriteAllText($sceneReq+'.part',(ConvertTo-Json -InputObject $packet -Compress -Depth 10),$utf)
    [IO.File]::Move($sceneReq+'.part',$sceneReq)
    $scene.busy=$true
    $scene.at=[DateTime]::UtcNow
    $scene.message='Cerere transmis\u0103 c\u0103tre BAZIS'
    $tabs.Enabled=$false
    showScene
}
function replaceInventory($res){
    $fresh=$res.inventory
    $conflicts=[Collections.Generic.List[string]]::new()
    $invalid=@{}
    foreach($key in $res.conflicts){$invalid[$key]=$true}
    $future=@{}
    foreach($next in $fresh.rows){$future[$next.key]=$next}
    foreach($old in $payload.rows){
        if(!$old.edited -or $res.clear){continue}
        $next=$future[$old.key]
        if($next -and !$next.locked -and !$invalid[$old.key] -and $next.identity -and $next.identity -ceq $old.identity -and $payload.document -ceq $fresh.document){
            foreach($col in 7,8,9){$next.cells[$col]=$old.cells[$col]}
        }else{
            $reason=if(!$next){'absent din domeniu sau regrupat'}elseif($next.locked){'defini\u021bie blocat\u0103'}else{'geometrie sau identitate schimbat\u0103'}
            $conflicts.Add(($old.cells[0].Split([char]10)[0]+' \u00b7 '+$old.key+' \u00b7 '+$reason+' \u00b7 '+$(if($old.cells[7]){'\u0218terge'}else{'\u00d8 '+$old.cells[8]+' / ad. '+$old.cells[9]})))
        }
    }
    if($res.missingProfile){$conflicts.Add('Profil indisponibil. Alege\u021bi un profil valid \u00een editor.')}
    if($conflicts.Count){$scene.conflicts+=@($conflicts.ToArray()|Where-Object {$_ -notin $scene.conflicts})}
    $state.rebuilding=$true
    try{
        $grid.CurrentCell=$null
        $grid.Rows.Clear()
        $matrix.Clear()
        $state.view=@()
        $state.ordered=$null
        $state.details.Clear()
        $state.edits=0
        $state.profile=-1
        $state.counts=@(0,0,0,0)
        $state.widths=''
        $pendingRows.Clear()
        $byKey.Clear()
        foreach($set in $groups){$set.Clear()}
        foreach($headRow in $heads){$headRow.line=$null}
        $payload.rows=$fresh.rows
        $payload.document=$fresh.document
        $payload.scope=$fresh.scope
        $payload.profiles=$fresh.profiles
        $payload.technology=$fresh.technology
        $state.total=[int](($payload.rows|Measure-Object -Property count -Sum).Sum)
        $scene.gen+=1000000
        bindRows
        $choice.Items.Clear()
        foreach($p in $payload.profiles){[void]$choice.Items.Add($p.name)}
        $choice.SelectedIndex=$fresh.profile
        $payload.profile=$fresh.profile
        populateP
        selectP $choice.SelectedIndex $null
    }finally{$state.rebuilding=$false}
    refreshView
    if(!$payload.rows.Count){$scene.message='Nicio g\u0103urire \u00een domeniul selectat.'}
}
$notice.add_LinkClicked({
    if($scene.conflicts.Count -and (yesP 'Confirma\u021bi c\u0103 a\u021bi verificat conflictele raportate? Valorile incompatibile nu se aplic\u0103.')){
        $scene.conflicts=@()
        showScene
    }
})
$sync.add_Click({sendScene 'sync' '' $null})
$sceneTimer=[Windows.Forms.Timer]::new()
$sceneTimer.Interval=240
$sceneTimer.add_Tick({
    if([IO.File]::Exists($offline)){
        if(!$scene.offline){
            $scene.offline=$true
            $scene.blocked=$true
            $tabs.Enabled=$false
            showScene
        }
        if([IO.File]::Exists($online)){
            [IO.File]::Delete($online)
            [IO.File]::Delete($offline)
            foreach($pendingFile in $sceneReq,$sceneRes,$sceneReq+'.part',$checkReq,$checkOut,$inP,$outP){
                if([IO.File]::Exists($pendingFile)){[IO.File]::Delete($pendingFile)}
            }
            $scene.offline=$scene.busy=$state.waiting=$admin.busy=$false
            $timerP.Stop()
            $tabs.Enabled=$true
            $scene.message='Reconectat. Sincroniza\u021bi pentru a verifica edit\u0103rile.'
            if(!$admin.dirty -and $tabs.SelectedIndex -eq 0){sendScene 'sync' '' $null}
            showScene
        }
        return
    }
    if($scene.busy){
        if([IO.File]::Exists($sceneReq) -or ![IO.File]::Exists($sceneRes)){
            if(([DateTime]::UtcNow-$scene.at).TotalSeconds -gt 60){
                $badge.Text='BAZIS nu a r\u0103spuns. Verifica\u021bi ferestrele de confirmare.'
            }
            return
        }
        $scene.busy=$false
        $resp=ConvertFrom-Json -InputObject ([IO.File]::ReadAllText($sceneRes,$utf))
        [IO.File]::Delete($sceneRes)
        $tabs.Enabled=$true
        $scene.message=$resp.message
        if($resp.clear){foreach($r in $payload.rows){$r.cells[7]=$false;$r.cells[8]=$r.cells[9]='';$r.edited=$false};$state.edits=0;$grid.Invalidate()}
        if($resp.inventory){
            $scene.blocked=$false
            $scene.level=0
            replaceInventory $resp
        }
        if($resp.blocked){$scene.blocked=$true;noteP $resp.message}
        showScene
    }
    if([IO.File]::Exists($levelFile)){
        $lv=[IO.File]::ReadAllText($levelFile,$utf)
        if($lv -in '0','1','2' -and [int]$lv -ne $scene.level){
            $scene.level=[int]$lv
            if($lv -eq '2'){$scene.blocked=$true}
            showScene
        }
    }
})
$sceneTimer.Start()
showScene

populateP
selectP $choice.SelectedIndex $null

try {
    refreshView
    if($payload.technology.warning){$tabs.SelectedIndex=1}
    $phase='afi\u0219area ferestrei'
    [IO.File]::WriteAllText($signal,$phase,$utf)
    [Windows.Forms.Application]::Run($form)
    $reply=@{kind='cancel'}
} finally {
    $sceneTimer.Dispose()
    $warningFont.Dispose()
    $timerP.Dispose()
    $warningFontP.Dispose()
    $baseBlurb.Font.Dispose()
    $pages.Dispose()
    if(!$baseP.IsDisposed){$baseP.Dispose()}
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
    function dialog(payload,done,lookup,scene) {
        var cp=require('child_process'), fs=require('fs'), path=require('path');
        if (!process.env.SystemRoot && !process.env.WINDIR) throw Error('Director Windows neconfirmat.');
        var exe=path.join(process.env.SystemRoot || process.env.WINDIR || '','System32','WindowsPowerShell','v1.0','powershell.exe');
        if (process.platform!=='win32' || !/^[a-z]:[\\/]/i.test(exe) || !fs.existsSync(exe))
            throw Error('Windows PowerShell 5.1 cu Windows Forms indisponibil. Verificati SystemRoot si politica aplicatiilor.');
        // The entire STA form remains embedded in this command. Deflate the
        // trusted form source in memory; no helper executable or script file.
        var program=gridProgram;
        if (program.length+exe.length>31900){
            program=program.replace(/^[ \t]+/gm,'');
            var packed=require('zlib').deflateRawSync(Bytes.from(program,'utf8')).toString('base64');
            program="$z=[IO.Compression.DeflateStream]::new([IO.MemoryStream]::new([Convert]::FromBase64String('"+packed+"')),[IO.Compression.CompressionMode]::Decompress);"+
                "try{$reader=[IO.StreamReader]::new($z,[Text.Encoding]::UTF8);. ([ScriptBlock]::Create($reader.ReadToEnd()))}finally{$z.Dispose()}";
        }
        if(program.length+exe.length>32000) throw Error('Interfa\u021ba dep\u0103\u0219e\u0219te limita Windows.');
        var base=process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA,'Temp') : require('os').tmpdir();

        try {fs.accessSync(base,fs.constants.W_OK);}
        catch (_) {base=require('os').tmpdir();}
        if (!/^[a-z]:[\\/]/i.test(base)) throw Error('TEMP local indisponibil.');
        // Rendezvous is per local BAZIS process, never per document path or share.
        // OnFinish detaches the command. Only a new user launch may bind it again.
        var link=path.join(base,'paic-eg19-'+process.pid+'.session'), resume=false, lease=null;
        if(scene && fs.existsSync(link)){
            try{
                var ticket=JSON.parse(fs.readFileSync(link,'utf8'));
                if(/^paic-eg-[a-zA-Z0-9_-]+$/.test(ticket.name) && Number.isSafeInteger(ticket.pid) &&
                    ticket.pid>0 && ticket.pid!==process.pid){
                    var candidate=path.join(base,ticket.name);
                    if(!fs.existsSync(path.join(candidate,'answer.json')) && fs.existsSync(path.join(candidate,'phase')) &&
                        Date.now()-fs.statSync(path.join(candidate,'phase')).mtimeMs<18000){
                        try{process.kill(ticket.pid,0);resume=true;lease=ticket;}catch(dead){if(dead.code!=='ESRCH') throw dead;}
                    }
                }
            }catch(_) {}
            if(!resume) try{fs.unlinkSync(link);}catch(_){}
        }
        var dir=resume?candidate:fs.mkdtempSync(path.join(base,'paic-eg-'));
        var sceneIn=path.join(dir,'scene.req'), sceneOut=path.join(dir,'scene.json');
        var disconnected=path.join(dir,'offline'), connected=path.join(dir,'online'), color=path.join(dir,'level');
        var detached=false,lastLevel=-1,nextProbe=0;
        function unlinkLink(){
            if(!scene) return;
            try{if(JSON.parse(fs.readFileSync(link,'utf8')).name===path.basename(dir))fs.unlinkSync(link);}catch(_){}
        }

        var input=path.join(dir,'inventory.json'), phase=path.join(dir,'phase');
        var answer=path.join(dir,'answer.json'), part=path.join(dir,'answer.part');
        var request=path.join(dir,'details.req'), readyInfo=path.join(dir,'details.txt');
        var inputPart=request+'.part', outputPart=readyInfo+'.part';
        var check=path.join(dir,'check.req'), checked=path.join(dir,'check.json');
        var child=null, timer=null, closed=false, exited=false, fault=null;
        var adminIn=path.join(dir,'profile.req'), adminOut=path.join(dir,'profile.json');
        var started=Date.now(), heartbeat=0, ready=false, stage='lansare PowerShell', published=0;
        function clean() {
            if(detached)return;
            unlinkLink();
            [sceneIn,sceneOut,sceneIn+'.part',sceneOut+'.part',color,connected,disconnected,adminIn,adminOut,adminIn+'.part',adminOut+'.part',input,phase,answer,part,request,readyInfo,inputPart,outputPart,check,checked,check+'.part',checked+'.part'].forEach(function(f) {
                try {fs.unlinkSync(f);} catch (_) {}
            });
            try {fs.rmdirSync(dir);} catch (_) {}
        }
        function release(suspend) {
            if (closed) return;
            closed=true;

            if (timer!==null) clearTimeout(timer);
            if(suspend && scene && child && child.pid && !exited){
                detached=true;
                scene.detach();
                try{fs.writeFileSync(disconnected,'1');}catch(_){}
                return;
            }
            if (child && !resume && child.pid && !exited && child.exitCode==null) {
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
                if(resume && fs.existsSync(answer)){exited=true;child.exitCode=0;}
                if (!ready && fs.existsSync(phase)) {
                    stage=fs.readFileSync(phase,'utf8').replace(/^\uFEFF/,'').trim() || stage;
                    if (stage==='shown') ready=true;
                }
                // A packet posted before ESC must never be replayed by a new action.
                // The form discards unfinished requests before acknowledging a lease.
                if(resume && (fs.existsSync(connected) || fs.existsSync(disconnected))){
                    if(!fs.existsSync(answer) && Date.now()-started<18000){timer=setTimeout(poll,160);return;}
                    if(!fs.existsSync(answer))throw Error('Reconectare neconfirmat\u0103. Verifica\u021bi fereastra editorului.');
                }
                if(ready && scene && !exited && !fs.existsSync(answer)){
                    if(now>=nextProbe){
                        nextProbe=now+530;
                        var level=scene.status();
                        if(level!==lastLevel){
                            fs.writeFileSync(color,String(level),'utf8');lastLevel=level;
                        }
                    }
                    if(fs.existsSync(sceneIn) && !fs.existsSync(sceneOut)){
                        var result;
                        try{
                            var packet=strictJson(fs.readFileSync(sceneIn,'utf8'),16777216);
                            result=scene.handle(packet);
                            lookup=scene.lookup();payload=scene.payload();
                            // Publish the post-operation level before the inventory. Otherwise a
                        // stale level from the last probe can latch Apply off after a sync.
                        var nextLevel=scene.status();
                        fs.writeFileSync(color,String(nextLevel),'utf8');
                        lastLevel=nextLevel;nextProbe=Date.now()+530;
                        }catch(problem){result={blocked:true,message:String(problem.message || problem).slice(0,440)};}
                        if(detached || closed)return;
                        fs.writeFileSync(sceneOut+'.part',JSON.stringify(result),{flag:'wx',encoding:'utf8'});
                        fs.renameSync(sceneOut+'.part',sceneOut);
                        fs.unlinkSync(sceneIn);
                    }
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
                if (ready && !exited && !fs.existsSync(sceneIn) && !fs.existsSync(sceneOut) && fs.existsSync(check) && !fs.existsSync(checked) && !fs.existsSync(answer)) {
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
                                        fs.writeFileSync(outputPart,requested+'\n'+(content?describe(content):'Sincroniza\u021bi r\u00e2ndul \u0219i redeschide\u021bi detaliile.'),{flag:'wx',encoding:'utf8'});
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
            if(resume){
                child={pid:lease.pid,exitCode:null};
                ready=true;
                if(!fs.existsSync(disconnected))throw Error('Editorul este deja conectat la BAZIS.');
                if(!fs.existsSync(connected))fs.writeFileSync(connected,String(process.pid),{flag:'wx'});
                timer=setTimeout(poll,120);
                return release;
            }
            fs.writeFileSync(input,JSON.stringify(payload),{encoding:'utf8',flag:'wx'});
            var env=Object.assign({},process.env,{PAIC_EG_SESSION:dir,PAIC_EG_HOST:String(process.pid)});
            child=cp.spawn(exe,['-NoLogo','-NoProfile','-NonInteractive','-STA','-Command',program],
                {cwd:path.dirname(exe),env:env,windowsHide:true,stdio:'ignore'});
            child.on('error',function(e){fault=Error('Pornire PowerShell: '+(e.code || e.message));});
            child.once('exit',function(){exited=true;});
            child.once('close',function(){if(closed) clean();});
            child.unref();
            if (!child.pid) throw Error('PowerShell nu a pornit. Verific\u0103 disponibilitatea aplica\u021biei.');
            if(scene)fs.writeFileSync(link,JSON.stringify({name:path.basename(dir),pid:child.pid}),{flag:'wx',encoding:'utf8'});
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

    // Snapshot the receiver as well as the definition. Never persist COM references.
    function xyz(v){return v?[v.x,v.y,v.z]:null;}
    function pose(o){
        return ['Position','GMin','GMax','AxisX','AxisY','AxisZ'].map(function(k){return xyz(get(o,k));});
    }
    function witness(src){
        return [src.id,src.mode,src.diameter,src.depth,src.receivers,src.operations.map(function(o){
            return [o.panel,o.index,o.mode,o.side,o.real,o.diameter,o.offset,o.entryShift,o.issue,o.name,o.entry,o.origin];
        })];
    }
    function stampRow(row,domain){
        var hash=require('crypto').createHash('sha256');
        hash.update(JSON.stringify([domain,row.key,row.ops.map(function(o){return [o.source.id,o.panel.uid,o.index];})]));
        row.sources.forEach(function(src){hash.update(JSON.stringify(witness(src)));});
        return hash.digest('hex');
    }
    function selectionKey(){
        if(typeof Model==='undefined')throw Error('Model \u00eenchis.');
        var ids=[], n=Model.SelectionCount;
        for(var i=0;i<n;i++){
            var obj=n===1 && Model.Selected && Model.Selected.UID!=null ? Model.Selected : Model.Selections[i];
            if(!obj || obj.UID==null) throw Error('Selec\u021bie f\u0103r\u0103 UID. Verifica\u021bi domeniul.');
            ids.push(String(obj.UID));
        }
        return JSON.stringify(ids.sort());
    }
    function sample(obj){
        var holes=get(obj,'Holes'), count=holes && holes.Count, parts=[];
        if(count>0){
            var list=get(holes,'Holes') || get(holes,'Items') || holes;
            for(var k=0;k<count;k++){
                var h=list[k];
                parts.push([h.Diameter,h.Depth,h.DrillMode,xyz(h.Position),xyz(h.Direction)]);
            }
        }
        return JSON.stringify([obj.UID,obj.Name,obj.Visible,obj.Count,obj.Thickness,obj.MaterialName,
            get(get(obj,'Cuts'),'Count'),get(get(obj,'Contour'),'Count'),pose(obj),count,parts]);
    }
    // Each tick observes a bounded slice; no native drilling pass in this path.
    function currentMember(model,trail){
        for(var i=0;i<trail.length;i++){
            if(!model || model.Count<=trail[i]) return null;
            model=(get(model,'Objects') || model)[trail[i]];
        }
        return model;
    }
    function monitor(model){
        var keys=[], cursor=0, size=model.Count, file=Action.ModelFilename, selected=selectionKey(), dirty=false;
        var id=String(get(model,'UID') || '')+'|'+String(file || '');
        function same(){
            if(Model!==model || Action.ModelFilename!==file) throw Error('Document schimbat. \u00cenchide\u021bi editorul \u0219i deschide\u021bi-l \u00een documentul corect.');
        }
        function remember(data){
            same();
            keys=[];size=model.Count;cursor=0;selected=selectionKey();
            if(data.members) data.members.forEach(function(entry){
                keys.push({obj:entry.object,path:entry.trail,value:sample(entry.object)});
            });
            dirty=false;
        }
        function changed(){
            same();
            if(dirty) return 2;
            if(size!==model.Count) return 2;
            var deadline=Date.now()+9;
            for(var k=0;k<Math.min(18,keys.length) && (!k || Date.now()<deadline);k++){
                var t=keys[cursor];cursor=(cursor+1)%keys.length;
                if((t.path && currentMember(model,t.path)!==t.obj) || t.value!==sample(t.obj)){
                    dirty=true;
                    return 2;
                }
            }
            return selected===selectionKey()?0:1;
        }
        return {id:id,same:same,remember:remember,changed:changed,invalidate:function(){dirty=true;}};
    }
    function sceneSession(data,payload,guard){
        var focus=null, invalid=false, detached=false;
        function annotate(view){
            view.rows.forEach(function(r){r.identity=stampRow(data.byKey.get(r.key),guard.id);});
            view.document=guard.id;
        }
        function bind(){
            guard.remember(data);
            annotate(payload);
        }
        function sync(clear,profileName){
            guard.same();
            if(focus && selectionKey()===focus.after) restoreSelection(focus.before);
            focus=null;
            var fresh=inventory(), view=gridData(fresh);
            if(!fresh.byKey) fresh.byKey=new Map();
            var changed=[];
            // Rows may split or merge after a selection change. Migrate only
            // intact groups whose native parents and definition handles still agree.
            fresh.rows.forEach(function(r){
                var old=data.byKey.get(r.key);
                if(!old) return;
                r.sources.forEach(function(src,key){
                    var prior=old.sources.get(key);
                    if(!prior || prior.fast!==src.fast || prior.old!==src.old) changed.push(r.key);
                });
                r.ops.forEach(function(o){
                    var uid=String(o.panel.uid), a=data.members.get(uid), b=fresh.members.get(uid);
                    if(!a || !b || a.object!==b.object) changed.push(r.key);
                });
            });
            guard.remember(fresh);
            data=fresh;payload=view;
            annotate(view);
            var active=profiles.findIndex(function(p){return p.name===profileName;});
            view.profile=active<0?0:active;
            invalid=false;
            return {inventory:view,conflicts:Array.from(new Set(changed)),clear:!!clear,missingProfile:active<0,
                message:'Inventar actualizat: '+fresh.rows.length+' pozi\u021bii. Edit\u0103rile compatibile sunt p\u0103strate.'};
        }
        function restoreSelection(ids){
            var targets=JSON.parse(ids).map(function(uid){return data.members.get(uid);});
            if(targets.some(function(t){return !t || (t.trail && currentMember(Model,t.trail)!==t.object);})) throw Error('Selec\u021bie expirat\u0103.');
            Model.UnSelectAll();
            targets.forEach(function(t){t.object.Selected=true;});
        }
        function handle(req){
            var result, committed=false;
            if(detached)return {blocked:true,message:'Comanda BAZIS nu mai este activ\u0103.'};
            try {
                guard.same();
                if(req.action==='sync') return sync(false,req.name);
                if(invalid || guard.changed()) throw Error('Scena sau selec\u021bia s-a schimbat. Sincroniza\u021bi editorul.');
                if(req.action==='highlight'){
                    var row=data.byKey.get(req.key);
                    if(!row) throw Error('R\u00e2nd expirat.');
                    var ids=new Set(row.ops.map(function(o){return String(o.panel.uid);}));
                    var before=selectionKey();
                    ids.forEach(function(uid){
                        var e=data.members.get(uid);
                        if(!e || !e.visible || (e.trail && currentMember(Model,e.trail)!==e.object) || String(e.object.UID)!==uid) throw Error('Panou neconfirmat.');
                    });
                    focus={before:before};
                    try {restoreSelection(JSON.stringify(Array.from(ids)));focus.after=selectionKey();}
                    catch(ex){restoreSelection(before);focus=null;throw ex;}
                    return {message:'Panouri selectate \u00een BAZIS: '+ids.size+'. Sincroniza\u021bi pentru a analiza selec\u021bia.'};
                }
                if(req.action!=='apply' || req.name!==profiles[req.data.profile].name) throw Error('Profil sau opera\u021bie expirat\u0103.');
                var plan=reviewReply(data,payload,req.data);
                if(!plan) return {message:'Aplicare anulat\u0103. Edit\u0103rile sunt p\u0103strate.'};
                if(!plan.length) return {message:'Nicio valoare nominal\u0103 de modificat.'};
                guard.same();
                if(guard.changed()) throw Error('Scena s-a schimbat. Sincroniza\u021bi.');
                confirmScope(data,plan);
                guard.same();
                if(detached) throw Error('Comanda a fost oprit\u0103. Nimic de aplicat.');
                NewPanel(plan);
                committed=true;
                result=sync(true,req.name);
                result.message='Aplicat. '+plan.length+' defini\u021bii actualizate.';
                return result;
            } catch(error) {
                invalid=true;
                return {blocked:true,clear:committed,message:(committed?'Salvat. Recitire nereu\u0219it\u0103. ':'')+String(error.message || error).slice(0,440)};
            }
        }
        bind();
        return {handle:handle,detach:function(){detached=true;},lookup:function(){return data.byKey;},payload:function(){return payload;},
            status:function(){if(invalid)return 2;try{return guard.changed();}catch(e){return 2;}}};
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
            var payload=gridData(data);
            if(!data.byKey) data.byKey=new Map();
            var session=sceneSession(data,payload,monitor(model));
            // No mouse or keyboard handler: native navigation and selection
            // belong to the host. The dialog cannot own a BAZIS command.
            function open() {
                release=dialog(payload,function(error,reply) {
                    release=null;
                    if (ended) return;
                    finish(!!error,error);
                },data.byKey,session);
            }
            open();
        }
        try {
            if (typeof Action.Continue!=='function' || typeof Action.Cancel!=='function' ||
                typeof Action.Finish!=='function' || typeof setTimeout!=='function' || typeof clearTimeout!=='function') {
                throw Error('Acest BAZIS nu expune ciclul asincron necesar editorului.');
            }
            Action.OnFinish=function(){if(!ended && release){var detach=release;release=null;ended=true;detach(true);}else stop();};
            Action.Continue();
            schedule(start);
        } catch (error) {finish(true,error);}
    }
    run();
}());
