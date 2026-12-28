// PAIC-EG-01.4 | PAIC - Editor gauri | BAZIS 2022
// Adaptare a editorului NUMINA 02 si a verificarii NUMINA 04.
// NUMINA: nominal Diameter and Depth, explicit removal only. One embedded Windows grid.
// Identitatea editabila este gaura originala (Fastener.UID, index OldHole).
(function () {
    'use strict';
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
        var s = normalized(name).split(/[,;]/)[0];
        if (/\b(pfl|hdf)\b|(^|[^\u0430-\u044f])\u0434\u0432\u043f([^\u0430-\u044f]|$)/.test(s)) return 'PFL';
        if (/\b(pal|mdf|mfc|chipboard|particleboard)\b|(^|[^\u0430-\u044f])(\u043b?\u0434\u0441\u043f|\u043c\u0434\u0444)([^\u0430-\u044f]|$)/.test(s)) return 'PAL/MDF';
        return '';
    }
    function cupRole(name, diameter) {
        if (!near(diameter,35)) return false;
        var s = normalized(name);
        if (/\b(placuta|surub|placa montaj|mounting plate)\b/.test(s)) return false;
        if (/\b(balama\w*|hinge[s]?|cupa|topfband|zawias\w*)\b|\u043f\u0435\u0442\u043b[\u044f\u0438\u0435\u044e\u044c]/.test(s)) return true;
        return null;
    }
    function readPanel(p) {
        var t = get(p,'Thickness'), lo = get(p,'LowZ'), hi = get(p,'HighZ');
        var mat = String(get(p,'MaterialName') || '').trim();
        return {uid:p.UID, name:String(p.Name || ''), mat:mat, family:materialFamily(mat),
            t:t, lo:lo, hi:hi, bent:get(p,'Bent') === true};
    }

    // HoleFaceDepth and CheckHole: use the actual BAZIS drilling on the receiver.
    // NUMINA 04: the effective depth starts at the entry face, not at the fastener.
    function HoleFaceDepth(p, panel, drill, fast, old) {
        var op = {type:UNKNOWN, side:'?', real:drill.Depth, diameter:drill.Diameter,
            mode:drill.DrillMode, nominal:old && old.Depth, panel:panel,
            name:String(fast && fast.Name || ''), offset:null, issue:''};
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
                var dx = entry.x-start.x, dy = entry.y-start.y, dz = entry.z-start.z;
                var advance = dx*dir.x + dy*dir.y + dz*dir.z;
                if (Math.hypot(axis.x-dir.x,axis.y-dir.y,axis.z-dir.z) <= 1e-5 &&
                    Math.hypot(dx-advance*dir.x,dy-advance*dir.y,dz-advance*dir.z) < EPS &&
                    advance >= -EPS && near(old.Depth-advance,op.real)) {
                    op.offset = Math.max(0,advance);
                }
            }
        } catch (error) {
            op.issue = 'Transformare local\u0103 indisponibil\u0103';
        }
        op.cup = cupRole(op.name,op.diameter);
        return op;
    }

    // Profile and recommendations are read-only. Limits are expressed in mm.
    var NUMINA = {
        name:'NUMINA', face:[5,7,8,10,15,18,20,30,35], edge:[5,8],
        blindMin:1, edgeMax:34, smallMax:5, maxFace:{16:13,18:14},
        cup16:12.5, cup18:13.6, standard:[16,38],
        rules:[
            'Fa\u021b\u0103, str\u0103punse \u0219i oarbe: \u00d85, 7, 8, 10, 15, 18, 20, 30, 35 mm.',
            'Excep\u021bie pe fa\u021b\u0103: \u00d83 oarb\u0103, maximum 5 mm. Cant orb: \u00d85 sau 8, maximum 34 mm.',
            'Oarbe: minimum 1 mm. Pe fa\u021b\u0103 PAL/MDF de 16 / 18 mm: maximum 13 / 14 mm.',
            'Cup\u0103 balama \u00d835: 12,5 mm la 16 mm, 13,6 mm de la 18 mm.',
            'La 10 mm se admit doar str\u0103pungeri pe fa\u021b\u0103. PFL 3 mm: g\u0103urire interzis\u0103.',
            'Standard 16\u201338 mm. Excep\u021biile pentru fronturi frezate necesit\u0103 verificare.',
            'Ad\u00e2ncimile din reguli sunt efective. \u00cen editor se modific\u0103 valoarea nominal\u0103.'
        ], validate:validateNumina
    };
    var profiles = [NUMINA, {name:'F\u0103r\u0103 restric\u021bii \u2013 Editor simplu',
        rules:['Editare liber\u0103 a valorilor nominale. C\u00e2mp gol = p\u0103streaz\u0103 valoarea.',
               '\u0218terge dezactiveaz\u0103 defini\u021bia original\u0103 prin \u00d80 \u0219i ad\u00e2ncime 0.',
               'Verific\u0103rile de identitate \u0219i de selec\u021bie se aplic\u0103 ambelor profiluri.'],
        validate:function () { return {status:'Liber',limit:'F\u0103r\u0103 restric\u021bii',advice:'',notes:[]}; }}];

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
        var target=null, max=null, exact=null, allowed=null;
        if (op.issue) doubts.push(op.issue);
        if (!positive(depth) || !positive(d)) {
            return {status:REVIEW,limit:'Date neconfirmate',advice:'Verific\u0103 diametrul \u0219i ad\u00e2ncimea',notes:doubts};
        }
        if (!positive(t)) doubts.push('Grosime lips\u0103');
        else if (near(t,3) && op.panel.family==='PFL') {
            limits.push('PFL 3 mm \u00b7 interzis');
            errors.push('Elimin\u0103 g\u0103urirea pe PFL');
        } else if (near(t,10)) {
            limits.push('10 mm \u00b7 doar str\u0103puns\u0103 pe fa\u021b\u0103');
            if (blind || op.side==='cant') errors.push('Doar str\u0103pungere pe fa\u021b\u0103 la 10 mm');
            else if (!through || !face) doubts.push('Verific\u0103 str\u0103pungerea pe fa\u021b\u0103');
        } else if (t<profile.standard[0]-EPS || t>profile.standard[1]+EPS) {
            limits.push('Standard 16\u201338 mm');
            doubts.push('Verific\u0103 grosimea \u0219i excep\u021bia pentru front frezat');
        }
        if (!op.panel.mat || (!op.panel.family && near(t,3))) doubts.push('Material necunoscut');
        if (face && (blind || through)) {
            allowed=profile.face;
            if (blind && near(d,3)) {
                allowed=[3];
                max=profile.smallMax;
            }
            if (blind && near(d,35)) {
                if (op.cup === true) {
                    if (near(t,16)) exact=profile.cup16;
                    else if (t>=18-EPS) exact=profile.cup18;
                    else doubts.push('Ad\u00e2ncime cup\u0103 nespecificat\u0103');
                } else if (op.cup === null) doubts.push('Confirm\u0103 dac\u0103 este cup\u0103 de balama');
            }
            if (blind && max===null && exact===null) {
                if (op.panel.family==='PAL/MDF' && (near(t,16)||near(t,18))) {
                    max=profile.maxFace[Math.round(t)];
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
        if (blind) {
            limits.push(exact!==null ? 'cup\u0103 '+mm(exact) : mm(profile.blindMin)+'\u2026'+(max===null?'?':mm(max)));
            if (exact!==null && !near(depth,exact)) target=exact;
            else if (depth<profile.blindMin-EPS) target=profile.blindMin;
            else if (max!==null && depth>max+EPS) target=max;
            if (target!==null) {
                notes.push('Ad\u00e2ncime efectiv\u0103 \u00een afara limitei');
                if (!errors.length && !op.issue) errors.push(recommendation(op,target));
                else errors.push('Verific\u0103 manual ad\u00e2ncimea nominal\u0103');
            }
        }
        if (op.issue) limits.push('verificare geometrie');
        return {status:errors.length?FAIL:doubts.length?REVIEW:OK,limit:limits.join(' \u00b7 '),
            advice:errors.concat(doubts).join(' / '),notes:notes.concat(errors,doubts)};
    }

    // CheckHole now uses the native Body association instead of testing a
    // midpoint against a bounding box (which also includes recesses and voids).
    function CheckHole(hole,panel) {
        return panel.UID!=null && hole.Body && hole.Body.UID===panel.UID;
    }
    function getAt(list,i) {
        return (get(list,'Holes') || get(list,'Items') || list)[i];
    }
    function originalIndex(fast,old) {
        if (!old || !fast || !fast.Holes || !Number.isSafeInteger(fast.Holes.Count)) return -1;
        var found=-1;
        for (var j=0;j<fast.Holes.Count;j++) {
            if (getAt(fast.Holes,j)===old) {
                if (found!==-1) return -1;
                found=j;
            }
        }
        return found;
    }
    function recurse(obj, inherited, visible, context) {
        var selected=inherited || obj.Selected===true || obj.Highlighted===true;
        visible=visible && obj.Visible!==false;
        var panel=typeof objectTypeChecker!=='undefined' && typeof objectTypeChecker.ObjectIsPanel==='function' ?
            objectTypeChecker.ObjectIsPanel(obj) : get(obj,'AsPanel');
        if (panel===true || (panel && typeof panel==='object') || (typeof TFurnPanel==='function' && obj instanceof TFurnPanel) ||
            (!obj.List && typeof get(obj,'FindConnectedFasteners')==='function' && get(obj,'Contour') && positive(get(obj,'Thickness')))) {
            context.panels.push({obj:obj,selected:selected,visible:visible});
            return;
        }
        if (selected && visible && obj.UID != null) context.selectedFasteners.add(obj.UID);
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
        for (var j=0;j<holes.Count;j++) {
            var h=(get(holes,'Items') || holes)[j], fast=h.Fastener, old=get(h,'OldHole');
            if (!CheckHole(h,p)) throw Error('Panou receptor neconfirmat la '+panel.name);
            var index=originalIndex(fast,old);
            var editable=index>=0 && fast.UID!=null && positive(old.Diameter) && Number.isFinite(old.Depth);
            var id=editable ? String(fast.UID)+'/'+index : 'unmapped/'+panel.uid+'/'+j;
            var source=context.sources.get(id);
            if (source && (source.old!==old || source.fast!==fast)) throw Error('Identitate duplicat\u0103 a g\u0103urii '+id);
            if (!source) {
                source={id:id, fast:fast, index:index, old:old, diameter:old && old.Diameter,
                    depth:old && old.Depth, outside:false, operations:[]};
                context.sources.set(id,source);
            }
            if (!entry.visible || (context.selection && !entry.selected &&
                    !context.selectedFasteners.has(fast && fast.UID))) {
                source.outside=true;
                continue;
            }
            var op=HoleFaceDepth(p,panel,h,fast,old);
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
    // Group for display only. Preserve every native receiver and original index.
    function configuration(op,source) {
        function measure(value) {
            return Number.isFinite(value) ? Math.round(value/EPS) : null;
        }
        var rule=NUMINA.validate(op,NUMINA);
        // Keep exact nominal definitions on each source. Only compare effective measurements
        // where they change the process or the nominal correction.
        return JSON.stringify([op.name.trim().replace(/\s+/g,' '),op.type,op.side,op.mode,
            measure(source.diameter),measure(source.depth),measure(op.diameter),measure(op.panel.t),
            op.panel.family || !!op.panel.mat,op.mode===2 ? measure(op.offset) : null,
            op.mode===2 && op.offset===null ? measure(op.real) : null,
            rule.status,rule.limit,rule.advice,op.issue,!!source.outside,!!source.special,source.index<0]);
    }
    function inventory() {
        if (typeof NewHoleDrilling!=='function') throw Error('BAZIS nu expune calculul nativ NewHoleDrilling.');
        var context={selection:Model.SelectionCount>0,panels:[],selectedFasteners:new Set(),
            sources:new Map(),drilling:NewHoleDrilling()};
        var roots=Model.Objects || Model;
        if (!Number.isSafeInteger(Model.Count) || Model.Count<0) throw Error('Structura modelului este incomplet\u0103.');
        for (var i=0;i<Model.Count;i++) recurse(roots[i],false,true,context);
        if (!context.panels.length) return {rows:[],selection:context.selection};
        // All receivers are needed to detect a definition shared outside the selection.
        context.panels.forEach(function (entry) {context.drilling.AddBody(entry.obj);});
        context.drilling.AddFasteners(Model);
        context.drilling.DrillHoles();
        context.panels.forEach(function (entry) {OldPanel(entry,context);});
        var groups=new Map();
        context.sources.forEach(function (source) {
            source.operations.forEach(function (op) {
                var key=configuration(op,source);
                var row=groups.get(key);
                if (!row) {
                    row={op:op,ops:[],sources:new Map(),draft:{diameter:'',depth:'',remove:false}};
                    groups.set(key,row);
                }
                row.ops.push(op);
                row.sources.set(source.id,source);
            });
        });
        // Stable native identity survives filtering, regrouped display order and profile changes.
        var drafts=new Map();
        groups.forEach(function (row) {
            row.key=JSON.stringify(row.ops.map(function(x){return [x.source.id,x.panel.uid,x.index];}));
            drafts.set(row.key,row.draft);
        });
        return {rows:Array.from(groups.values()),drafts:drafts,drilling:context.drilling,selection:context.selection};
    }

    // FurnNew collects requests before NewPanel writes anything. Never find a
    // target by its display name, rounded measurements or the filtered UI index.
    function parseInput(input) {
        var s=String(input==null?'':input).trim();
        if (!s || /^0+(?:[.,]0*)?$|^[.,]0+$/.test(s)) return null;
        if (!/^(?:\d+(?:[.,]\d*)?|[.,]\d+)$/.test(s) || !positive(Number(s.replace(',','.')))) {
            throw Error('Introdu un num\u0103r pozitiv \u00een mm. Gol sau zero p\u0103streaz\u0103 valoarea. Folose\u0219te \u0218terge pentru dezactivare.');
        }
        return Number(s.replace(',','.'));
    }
    function blocked(row) {
        var src=row.op.source;
        if (src.index<0 || !src.fast || src.fast.UID==null || !positive(src.diameter) || !Number.isFinite(src.depth)) return 'Defini\u021bia original\u0103 nu a putut fi identificat\u0103 univoc.';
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
        var edits=[];
        plan.forEach(function (change) {
            var s=change.source;
            if (change.depth===s.depth) change.depth=null;
            if (change.diameter===s.diameter) change.diameter=null;
            if (change.depth===null && change.diameter===null) return;
            if (String(s.fast.UID)+'/'+s.index!==s.id || originalIndex(s.fast,s.old)!==s.index || s.old.Diameter!==s.diameter || s.old.Depth!==s.depth) {
                throw Error('Defini\u021bia feroneriei s-a schimbat. Redeschide editorul.');
            }
            edits.push(change);
        });
        return edits;
    }
    function NewPanel(edits) {
        if (!edits.length) return;
        Undo.Changing(Model);
        StartEditing(Model);
        edits.forEach(function (change) {
            var hole=change.source.old;
            if (change.diameter!==null) hole.Diameter=change.diameter;
            // As in NUMINA 02, write the requested nominal value with no entry offset.
            if (change.depth!==null) hole.Depth=change.depth;
        });
        edits.forEach(function (change) {
            var s=change.source;
            if (!near(s.old.Diameter,change.diameter===null?s.diameter:change.diameter) ||
                !near(s.old.Depth,change.depth===null?s.depth:change.depth)) {
                throw Error('BAZIS a respins valorile pentru '+s.fast.Name);
            }
        });
        Action.Commit();
    }

    function title(row) {
        var op=row.op, panel=op.panel;
        var name=op.name.replace(/[\r\n]+/g,' \u00b7 ').trim() || 'Feronerie f\u0103r\u0103 nume';
        var context=(panel.family || (panel.mat && 'Alt material') || 'Material ?')+' '+mm(panel.t)+' mm';
        return name+'\n'+context+(op.type===THROUGH ? ' \u00b7 '+op.side : '');
    }
    function present(row, profile) {
        var op=row.op, result=profile.validate(op,profile);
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
    if(!$payload.rows.Count){throw 'Inventar lips\u0103.'}
    $phase='ini\u021bializarea grilei'
    [IO.File]::WriteAllText($signal,$phase,$utf)
$form=[Windows.Forms.Form]::new()
$form.Text='PAIC \u2013 Editor g\u0103uri'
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
$bar=widget ([Windows.Forms.Panel]::new()) $form '' 0 0 860 68
$bar.Dock='Top'
$bottom=widget ([Windows.Forms.Panel]::new()) $form '' 0 0 860 46
$bottom.Dock='Bottom'
$choice=widget ([Windows.Forms.ComboBox]::new()) $bar '' 10 8 254 26
$choice.DropDownStyle='DropDownList'
foreach($p in $payload.profiles){[void]$choice.Items.Add($p.name)}
$choice.SelectedIndex=$payload.profile
$filter=widget ([Windows.Forms.CheckBox]::new()) $bar 'Afi\u0219eaz\u0103 doar neconformit\u0103\u021bile' 278 7 246 27
$filter.Checked=$payload.filtered
$rules=widget ([Windows.Forms.Button]::new()) $bar 'Reguli profil' 532 5 114 30
$summary=widget ([Windows.Forms.Label]::new()) $bar '' 10 38 820 25
$summary.Width=$bar.ClientSize.Width-(px 20)
$summary.Anchor='Top,Left,Right'
$summary.TextAlign='MiddleLeft'
$summary.AutoEllipsis=$true
$help=widget ([Windows.Forms.Label]::new()) $bottom 'mm nominali \u00b7 gol sau 0 = p\u0103streaz\u0103 \u00b7 \u0218terge = \u00d80 \u00d7 0' 10 8 570 30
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
$form.Controls.Add($grid)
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
$state=@{view=@(); rebuilding=$false; result=$null; failure=$null; widths=''; profile=-1}
# Rows share one native editor. No model calls, measuring or validation during painting.
$grid.add_CellValueNeeded({
    param($o,$e)
    if($e.RowIndex -lt 0 -or $e.RowIndex -ge $state.view.Count){return}
    $r=$state.view[$e.RowIndex]
    $e.Value=$r.cells[$e.ColumnIndex]
})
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
        $box.Text=($r.details+[Environment]::NewLine+$r.profiles[$state.profile].details) -replace '\\r?\\n',[Environment]::NewLine
        $box.SelectionStart=0
        $info.Controls.Add($box)
        [void]$info.ShowDialog($form)
    } finally {$info.Dispose()}
})
function sizeRows {
    if($state.rebuilding -or $grid.RowCount -eq 0){return}
    $signature=($grid.Columns | ForEach-Object {$_.Width}) -join ','
    if($state.widths -eq $signature){return}
    $state.widths=$signature
    $grid.SuspendLayout()
    try {
        $flags=[Windows.Forms.TextFormatFlags]'WordBreak,NoPrefix,TextBoxControl'
        for($i=0;$i -lt $state.view.Count;$i++){
            $r=$state.view[$i]
            $h=px 41
            if($r.heading){$h=px 27}
            else {
                foreach($k in 0,3,4,5){
                    $size=[Drawing.Size]::new([Math]::Max(12,$grid.Columns[$k].Width-(px 12)),32000)
                    $measured=[Windows.Forms.TextRenderer]::MeasureText([string]$r.cells[$k],$form.Font,$size,$flags)
                    $h=[Math]::Max($h,$measured.Height+(px 8))
                }
            }
            if($grid.Rows[$i].Height -ne $h){$grid.Rows[$i].Height=$h}
        }
    } finally {$grid.ResumeLayout()}
}
function refreshView {
    if($state.rebuilding){return}
    finishInput
    $state.rebuilding=$true
    $grid.SuspendLayout()
    try {
        $state.profile=$choice.SelectedIndex
        $state.widths=''
        $view=[Collections.Generic.List[object]]::new()
        $last=-1
        $total=0
        $bad=0
        $check=0
        $shown=0
        $grid.CurrentCell=$null
        $grid.RowCount=0
        foreach($r in $payload.rows){
            $v=$r.profiles[$state.profile]
            $total+=$r.count
            if($v.bad){$bad+=$r.count}
            if($v.review){$check+=$r.count}
            if($filter.Checked -and !$v.bad){continue}
            if($last -ne $r.group){
                $last=$r.group
                $view.Add(@{heading=$true;cells=@($payload.groups[$last],'','','','','','','','','')})
            }
            $r.cells[3]=$v.limit
            $r.cells[4]=$v.status
            $r.cells[5]=$v.advice
            $view.Add($r)
            $shown++
        }
        $state.view=$view
        $grid.RowCount=$view.Count
        for($i=0;$i -lt $view.Count;$i++){
            $r=$view[$i]
            $line=$grid.Rows[$i]
            if($r.heading){
                $line.ReadOnly=$true
                $line.DefaultCellStyle.BackColor=[Drawing.Color]::FromArgb(213,226,237)
                $line.DefaultCellStyle.ForeColor=[Drawing.Color]::FromArgb(27,58,87)
                $line.Cells[6]=[Windows.Forms.DataGridViewTextBoxCell]::new()
                $line.Cells[7]=[Windows.Forms.DataGridViewTextBoxCell]::new()
            } else {
                $v=$r.profiles[$state.profile]
                $line.Cells[4].Style.BackColor=if($v.bad){[Drawing.Color]::MistyRose}
                    elseif($v.review){[Drawing.Color]::LemonChiffon}
                    elseif($v.pass){[Drawing.Color]::Honeydew}
                    else{[Drawing.Color]::WhiteSmoke}
                if($r.locked){$line.DefaultCellStyle.ForeColor=[Drawing.Color]::DimGray}
            }
        }
        $summary.Text=$payload.scope+'   \u00b7   '+$total+' g\u0103uriri pe panouri   \u00b7   '+$bad+' neconforme   \u00b7   '+$check+' de verificat   \u00b7   '+$shown+' r\u00e2nduri afi\u0219ate'
    } finally {$state.rebuilding=$false;$grid.ResumeLayout()}
    sizeRows
    $grid.Invalidate()
}
$rules.add_Click({[void][Windows.Forms.MessageBox]::Show($form,($payload.profiles[$choice.SelectedIndex].rules -join ([Environment]::NewLine+[Environment]::NewLine)),'Reguli profil')})
$choice.add_SelectedIndexChanged({refreshView})
$filter.add_CheckedChanged({refreshView})
$form.add_ResizeEnd({sizeRows})

$timer=[Windows.Forms.Timer]::new()
$timer.Interval=160
$timer.add_Tick({$timer.Stop();sizeRows})
$grid.add_SizeChanged({if(!$state.rebuilding){$timer.Stop();$timer.Start()}})
$apply.add_Click({
    try {finishInput} catch {
        [void][Windows.Forms.MessageBox]::Show($form,$_.Exception.Message,'Verific\u0103 valoarea')
        return
    }
    $edits=[Collections.Generic.List[object]]::new()
    foreach($r in $payload.rows){
        $d=([string]$r.cells[8]).Trim()
        $z=([string]$r.cells[9]).Trim()
        $remove=[bool]$r.cells[7]
        if(!$remove -and !$d -and !$z){continue}
        if(!$remove){
            foreach($n in $d,$z){
                if($n -and $n -notmatch '^(?:[0-9]+(?:[.,][0-9]*)?|[.,][0-9]+)$'){
                    [void][Windows.Forms.MessageBox]::Show($form,($r.details.Split([char]10)[0]+' \u2013 introdu valori numerice nenegative \u00een mm: '+$n),'Verific\u0103 valoarea')
                    return
                }
            }
        }
        $edits.Add(@{key=$r.key;diameter=$d;depth=$z;remove=$remove})
    }
    $state.result=@{profile=$choice.SelectedIndex;filtered=$filter.Checked;edits=$edits.ToArray()}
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
    $watch.Start()
})
try {
    refreshView
    $phase='afi\u0219area ferestrei'
    [IO.File]::WriteAllText($signal,$phase,$utf)
    $choiceResult=$form.ShowDialog()
    if($choiceResult -eq 'OK'){
        if($null -eq $state.result){throw 'Aplic\u0103 f\u0103r\u0103 r\u0103spuns.'}
        $reply=@{kind='apply';data=$state.result}
    }
} finally {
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

    function gridData(data) {
        var kinds=[THROUGH,FACE,EDGE,UNKNOWN];
        var rows=data.rows.map(function (row) {
            var op=row.op, views=profiles.map(function(p) {
                var v=present(row,p);
                return {limit:v.cols[3].replace(/\//g,'/ '),status:v.status,advice:v.cols[5],
                    bad:v.status===FAIL,review:v.status===REVIEW,pass:v.status===OK,
                    details:[v.cols[3],v.status,v.cols[5]].join('\n')};
            });
            var full=Array.from(new Set(row.ops.map(function(x){return x.name;}))).join(' / ');
            var lines=title(row).split('\n'), name=lines[0].replace(/\s+/g,' ');
            if (name.length>45) name=name.slice(0,34).trim()+'\u2026'+name.slice(-10);
            var details=[full,op.type+' / '+op.side,
                '\u00d8 nominal '+mm(op.source.diameter)+' mm \u00b7 Ad. nominal\u0103 '+mm(op.source.depth)+' mm',
                'Defini\u021bii distincte: '+row.sources.size+' \u00b7 Opera\u021bii: '+row.ops.length,
                row.ops.map(function(x){
                    var src=x.source;
                    return [x.panel.name+' ['+x.panel.uid+']',src.id,x.panel.mat,mm(x.panel.t)+' mm',
                        'mod '+x.mode,src.special?'profil special':src.outside?'selec\u021bie par\u021bial\u0103':'',
                        'p\u0103trundere '+mm(x.real)+' mm',x.offset===null?'origine incert\u0103':'decalaj '+mm(x.offset)+' mm',x.issue
                    ].filter(Boolean).join(' \u00b7 ');
                }).join('\n')
            ].join('\n');
            return {key:row.key,group:kinds.indexOf(op.type),count:row.ops.length,heading:false,
                profiles:views,details:details,locked:!!blocked(row),
                cells:[name+'\n'+lines[1],mm(op.source.diameter),mm(op.source.depth),'','','',
                    row.ops.length+' \u00b7 Detalii',row.draft.remove,row.draft.diameter,row.draft.depth]};
        });
        rows.sort(function(a,b){return a.group-b.group;});
        return {scope:data.selection?'Selec\u021bie':'Model vizibil',groups:kinds,profile:0,filtered:false,
            profiles:profiles.map(function(p){return {name:p.name,rules:p.rules};}),
            headers:['Feronerie / suport','\u00d8 actual','Ad. actual\u0103','Limite profil','Stare','Recomandare',
                     'Cant.','\u0218terge','\u00d8 nou','Ad. nou\u0103'],rows:rows};
    }
    // BAZIS drives this action via timers. A session owns only its own child
    // and four local data files. No native object is passed to the dialog.
    function dialog(payload,done) {
        var cp=require('child_process'), fs=require('fs'), path=require('path');
        var exe=path.join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe');
        var base=process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA,'Temp') : require('os').tmpdir();
        if (!/^[a-z]:[\\/]/i.test(base)) throw Error('Editorul necesit\u0103 un director temporar local.');
        var dir=fs.mkdtempSync(path.join(base,'paic-eg-'));
        var input=path.join(dir,'inventory.json'), phase=path.join(dir,'phase');
        var answer=path.join(dir,'answer.json'), part=path.join(dir,'answer.part');
        var child=null, timer=null, closed=false, exited=false, fault=null;
        var started=Date.now(), ready=false, stage='lansare PowerShell', published=0;
        function clean() {
            [input,phase,part,answer].forEach(function(f) {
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
                if (fs.existsSync(phase)) {
                    stage=fs.readFileSync(phase,'utf8').replace(/^\uFEFF/,'').trim() || stage;
                    if (stage==='shown') ready=true;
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
                } else if (ready && now-fs.statSync(phase).mtimeMs>20000) {
                    throw Error('Fereastra nu mai r\u0103spunde de 20 s.');
                }
                if (!reply) {timer=setTimeout(poll,ready?250:125);return;}
            } catch (e) {
                complete(Error('Editor Windows ('+(ready?'dialog activ':stage)+'): '+String(e.message || e)));
                return;
            }
            complete(null,reply.kind==='apply'?reply.data:null);
        }
        try {
            fs.writeFileSync(input,JSON.stringify(payload),{encoding:'utf8',flag:'wx'});
            var env=Object.assign({},process.env,{PAIC_EG_SESSION:dir,PAIC_EG_HOST:String(process.pid)});
            child=cp.spawn(exe,['-NoLogo','-NoProfile','-NonInteractive','-STA','-Command',gridProgram],
                {cwd:path.dirname(exe),env:env,windowsHide:true,stdio:'ignore'});
            child.on('error',function(e){fault=Error('Pornire PowerShell: '+(e.code || e.message));});
            child.once('exit',function(){exited=true;if(closed) clean();});
            child.unref();
            if (!child.pid) throw Error('PowerShell nu a pornit. Verific\u0103 disponibilitatea aplica\u021biei.');
            timer=setTimeout(poll,125);
        } catch(e) {release();throw e;}
        return release;
    }
    function reviewReply(data,payload,reply) {
        if (!reply || !Array.isArray(reply.edits) || !Number.isSafeInteger(reply.profile) || !profiles[reply.profile] || typeof reply.filtered!=='boolean') {
            throw Error('R\u0103spuns incomplet al editorului.');
        }
        var seen=new Set();
        reply.edits.forEach(function (edit) {
            if (!edit || !data.drafts.has(edit.key) || seen.has(edit.key) || typeof edit.remove!=='boolean' ||
                typeof edit.diameter!=='string' || typeof edit.depth!=='string') throw Error('R\u00e2nd editat neidentificat.');
            seen.add(edit.key);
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
            if (!(removeCount || shared || reply.filtered) ||
                confirm('Modific\u0103ri: '+plan.length+' defini\u021bii, dintre care '+removeCount+' de \u0219ters \u0219i '+
                        shared+' comune. Se includ toate r\u00e2ndurile editate, inclusiv cele ascunse. Continui?')) return plan;
        } catch(error) {alert(String(error.message || error));}
        payload.profile=reply.profile;
        payload.filtered=reply.filtered;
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
            var data=inventory();
            if (!data.rows.length) {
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
                        NewPanel(plan);
                        finish(false);
                    });
                });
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
