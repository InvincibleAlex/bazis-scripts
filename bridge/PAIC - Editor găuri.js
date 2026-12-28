// PAIC-EG-01.2 | PAIC - Editor gauri | BAZIS 2022
// Adaptare a editorului NUMINA 02 si a verificarii NUMINA 04.
// Pastram selectia ierarhica, grupele, formularul NewForm si dezactivarea \u00d80 / 0.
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
        if (!s) return null;
        if (!/^(?:\d+(?:[.,]\d*)?|[.,]\d+)$/.test(s) || !positive(Number(s.replace(',','.')))) {
            throw Error('Introdu o valoare pozitiv\u0103 \u00een mm sau las\u0103 c\u00e2mpul gol. Pentru dezactivare folose\u0219te \u0218terge.');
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
            if (originalIndex(s.fast,s.old)!==s.index || s.old.Diameter!==s.diameter || s.old.Depth!==s.depth) {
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
    function splitText(value, width) {
        // Conservative envelope for native form labels, including long product codes.
        var max=Math.max(1,Math.floor((width-8)/8)), lines=[];
        String(value).split('\n').forEach(function (part) {
            while (part.length>max) {
                var at=part.lastIndexOf(' ',max);
                if (at<=0) at=max;
                lines.push(part.slice(0,at));
                part=part.slice(at).trim();
            }
            lines.push(part);
        });
        return lines.join('\n');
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

    // Native NUMINA form: keep NewForm, grouped absolute layouts and explicit OK/Cancel.
    function FurnGroupMenu(data) {
        var win=NewForm(), props=win.Properties, busy=false, accepted=false;
        var slots=[], heads=[], groups=[];
        var kinds=[THROUGH,FACE,EDGE,UNKNOWN];
        var widths=[228,74,87,176,112,214,65,58,70,80];
        var headers=['Feronerie / suport','\u00d8 actual','Ad. actual\u0103','Limite profil','Stare','Recomandare',
                     'Cant.','\u0218terge','\u00d8 nou','Ad. nou\u0103'];
        var left=10, xs=widths.map(function (w) {var x=left;left+=w+4;return x;});
        win.Caption='PAIC \u2013 Editor g\u0103uri';
        win.Width=left+52;
        win.Height=666;
        win.Resizable=true;
        win.Dockable=false;
        win.Scrollable=false;
        win.OKButton=true;
        win.OKButtonCaption='Aplic\u0103';
        win.CancelButton=true;
        win.CancelButtonCaption='Anulare';
        function place(control,x,y,w,h) {
            control.AlignWithMargins=false;
            control.SetLayout(x,y,w,h);
            return control;
        }
        function label(parent,name,x,y,w,h) {
            var ctrl=place(parent.NewLabel(name),x,y,w,h);
            ctrl.Alignment=AlignmentType.Left;
            return ctrl;
        }
        function button(parent,name,x,y,w,fn) {
            var ctrl=place(parent.NewButton(name),x,y,w,27);
            ctrl.OnClick=fn;
            return ctrl;
        }
        var profileBox=place(props.NewCombo('Profil tehnologic',profiles.map(function(p){return p.name;}).join('\n')),8,6,315,27);
        profileBox.ItemIndex=0;
        var filter=place(props.NewBool('Afi\u0219eaz\u0103 doar neconformit\u0103\u021bile'),330,6,250,27);
        filter.Value=false;
        function active() {return profiles[profileBox.ItemIndex] || profiles[0];}
        button(props,'Reguli profil',584,5,121,function(){alert(active().name+'\n\n'+active().rules.join('\n\n'));});
        var summary=label(props,'Inventar',9,35,left-12,21);
        label(props,'Valorile actuale \u0219i noi sunt nominale, \u00een mm. C\u00e2mp gol = p\u0103streaz\u0103. \u0218terge = dezactivare \u00d80 \u00d7 0.',9,55,left-12,21);
        var body=place(props.NewGroup(''),0,102,left+23,465);
        body.Scrollable=true;
        var grid=0xBCB6AD;
        function line(parent,color) {
            var c=label(parent,'',0,0,1,1);
            c.BackColor=color;
            return c;
        }
        function alignment(i) {
            return i===0 || i===3 || i===5 ? AlignmentType.Left : AlignmentType.Center;
        }
        headers.forEach(function (h,i) {
            var heading=label(props,h,xs[i],77,widths[i],23);
            heading.Alignment=alignment(i);
            heading.BackColor=0xEEEAE6;
            place(line(props,grid),xs[i]-2,77,1,24);
        });
        place(line(props,grid),left-2,77,1,24);
        place(line(props,0x806B56),xs[0]-2,100,left-9,2);
        kinds.forEach(function (name) {
            var head=label(body,name,8,18,left-10,21);
            head.BackColor=0xEBDCCF;
            heads.push(head);
        });
        // Each native field keeps one owner until the dialog closes.
        var focused=null, validating=false;
        function readRow(slot) {
            if (busy || !slot.shown) return;
            var draft=data.drafts.get(slot.row.key);
            draft.remove=!!slot.remove.Value;
            if (!draft.remove) {
                draft.diameter=String(slot.dia.Value);
                draft.depth=String(slot.depth.Value);
            }
            var enabled=!draft.remove && !blocked(slot.row);
            if (slot.dia.Enabled!==enabled) slot.dia.Enabled=enabled;
            if (slot.depth.Enabled!==enabled) slot.depth.Enabled=enabled;
        }
        function flush() {
            if (busy || validating) return;
            validating=true;
            try {
                if (focused && typeof focused.Validate==='function') focused.Validate();
                if (typeof body.Validate==='function') body.Validate();
                else if (typeof props.Validate==='function') props.Validate();
                slots.forEach(readRow);
            } finally {validating=false;}
        }
        function input(slot,key) {
            var field=place(body.NewString('',slot.row.draft[key]),0,0,60,24);
            function save() {
                if (!busy && slot.shown) slot.row.draft[key]=String(field.Value);
            }
            field.OnActivate=function () {focused=field;};
            field.OnChange=field.OnValueChange=save;
            field.OnDeactivate=function () {
                if (!busy && !validating && typeof field.Validate==='function') {
                    validating=true;
                    try {field.Validate();} finally {validating=false;}
                }
                save();
                if (focused===field) focused=null;
            };
            return field;
        }
        function detail(slot) {
            flush();
            var row=slot.row, op=row.op, result=active().validate(op,active());
            var names=Array.from(new Set(row.ops.map(function(x){return x.name;})));
            alert([names.join(' / '),op.type+' / '+op.side,Array.from(new Set(row.ops.map(function(x){return x.panel.mat || 'Material neprecizat';}))).join(' / '),
                'Grosime '+mm(op.panel.t)+' mm \u00b7 \u00d8 nominal '+mm(op.source.diameter)+' mm \u00b7 Ad. nominal\u0103 '+mm(op.source.depth)+' mm',
                'Mod '+op.mode+' \u00b7 '+(op.source.outside?'\u00een afara selec\u021biei':'\u00een domeniu')+' \u00b7 '+op.issue,
                'Limite: '+result.limit, result.status, result.advice, blocked(row),
                'Defini\u021bii distincte: '+row.sources.size+' \u00b7 prelucr\u0103ri pe panouri: '+row.ops.length,
                row.ops.map(function (x) {
                    var src=x.source;
                    return [x.panel.name+' ['+x.panel.uid+']',src.id,x.panel.mat,mm(x.panel.t)+' mm',
                        'mod '+x.mode,src.special?'profil special':src.outside?'selec\u021bie par\u021bial\u0103':'',
                        x.offset===null?'origine incert\u0103':'decalaj '+mm(x.offset)+' mm',x.issue
                    ].filter(Boolean).join(' \u00b7 ');
                }).join('\n')
            ].filter(Boolean).join('\n'));
        }
        function makeSlot(row) {
            var slot={cells:[],row:row,shown:false,lines:[]};
            for (var i=0;i<7;i++) slot.cells.push(label(body,'',0,0,widths[i],26));
            slot.count=slot.cells[6];
            slot.details=button(body,'Detalii',0,0,widths[6],function(){detail(slot);});
            slot.remove=body.NewBool('');
            slot.cells.push(slot.remove);
            slot.dia=input(slot,'diameter');
            slot.depth=input(slot,'depth');
            slot.cells.push(slot.dia,slot.depth);
            slot.remove.OnChange=function () {readRow(slot);};
            widths.forEach(function(){slot.lines.push(line(body,grid));});
            slot.lines.push(line(body,grid),line(body,grid));
            return slot;
        }
        function showRow(slot,visible) {
            slot.shown=visible;
            slot.cells.concat(slot.lines,[slot.details]).forEach(function(c){c.Visible=visible;});
        }
        function position(slot,v,top) {
            var lines=v.cols.map(function (s,k){return splitText(s,widths[k]);});
            var count=lines[0].split('\n');
            if (count.length>3) lines[0]=count[0]+'\n'+count[1]+'\u2026\n'+count[count.length-1];
            var sizes=lines.map(function (s){return s.split('\n').length*17;});
            var height=Math.max(46,Math.max.apply(null,sizes)+6);
            slot.cells.forEach(function (c,k) {
                var h=k<7 ? sizes[k] : 24;
                var w=k===7 ? 22 : widths[k];
                place(c,xs[k]+Math.floor((widths[k]-w)/2),top+Math.floor((height-h)/2),w,h);
                if (k<7) {
                    c.Name=lines[k];
                    c.Alignment=alignment(k);
                }
                place(slot.lines[k],xs[k]-2,top,1,height);
            });
            place(slot.lines[widths.length],left-2,top,1,height);
            place(slot.lines[widths.length+1],xs[0]-2,top+height,left-9,1);
            slot.cells[4].BackColor=v.status===FAIL ? 0xD6DBFF : v.status===OK ? 0xDFF4DE :
                v.status===REVIEW ? 0xBAEFFF : 0xF2F2F2;
            var countTop=top+Math.floor((height-44)/2);
            place(slot.count,xs[6],countTop,widths[6],18);
            place(slot.details,xs[6],countTop+18,widths[6],25);
            var editable=!blocked(slot.row);
            slot.remove.Enabled=editable;
            slot.dia.Enabled=slot.depth.Enabled=editable && !slot.row.draft.remove;
            return top+height+1;
        }
        kinds.forEach(function (kind) {
            data.rows.forEach(function (row) {
                if (row.op.type===kind) slots.push(makeSlot(row));
            });
        });
        function refresh() {
            if (busy) return;
            flush();
            busy=true;
            try {
                var profile=active(), bad=0, review=0, total=0, edited=0, shown=0;
                groups=kinds.map(function(){return [];});
                slots.forEach(function (slot) {
                    var row=slot.row, v=present(row,profile);
                    total+=row.ops.length;
                    if (v.status===FAIL) bad+=row.ops.length;
                    if (v.status===REVIEW) review+=row.ops.length;
                    if (row.draft.remove || row.draft.depth.trim() || row.draft.diameter.trim()) edited++;
                    showRow(slot,!filter.Value || v.status===FAIL);
                    if (slot.shown) {
                        groups[kinds.indexOf(row.op.type)].push({slot:slot,view:v});
                        shown++;
                    }
                });
                var top=19;
                groups.forEach(function (items,i) {
                    heads[i].Visible=items.length>0;
                    if (!items.length) return;
                    place(heads[i],8,top,left-10,21);
                    top+=22;
                    items.forEach(function (item) {top=position(item.slot,item.view,top);});
                });
                summary.Name=(data.selection?'Selec\u021bie':'Model vizibil')+' \u00b7 '+total+' g\u0103uriri pe panouri \u00b7 '+
                    bad+' neconforme \u00b7 '+review+' de verificat \u00b7 '+shown+' r\u00e2nduri afi\u0219ate \u00b7 '+edited+' editate (inclusiv ascunse)';
            } finally {busy=false;}
        }
        function recheck() {if (!busy && !validating) refresh();}
        profileBox.OnChange=recheck;
        filter.OnChange=recheck;
        win.OnOkButtonClick=function () {flush();accepted=true;};
        win.OnCancelButtonClick=function () {accepted=false;};
        refresh();
        while (true) {
            accepted=false;
            var ok=win.ShowModal();
            if (!(accepted || ok===true)) return null;
            // Some builds return true without calling the OK handler.
            if (!accepted) flush();
            try {
                var plan=FurnNew(data.rows);
                if (plan.length===0) return [];
                var removeCount=plan.filter(function (e){return e.remove;}).length;
                var shared=plan.filter(function (e){return e.source.operations.length>1;}).length;
                if ((removeCount || shared || filter.Value) &&
                    !confirm('Modific\u0103ri: '+plan.length+' defini\u021bii, dintre care '+removeCount+' de \u0219ters \u0219i '+
                             shared+' comune. Se includ toate r\u00e2ndurile editate, inclusiv cele ascunse. Continui?')) continue;
                return plan;
            } catch(error) {alert(String(error.message || error));}
        }
    }

    function run() {
        try {
            var data=inventory();
            if (!data.rows.length) {
                alert('Nu s-au g\u0103sit g\u0103uri \u00een panourile vizibile din domeniul ales.');
                Action.Finish();
                return;
            }
            var edits=FurnGroupMenu(data);
            if (!edits) { Action.Cancel(); return; }
            NewPanel(edits);
            Action.Finish();
        } catch (error) {
            alert('PAIC \u2013 Editor g\u0103uri\n'+String(error.message || error));
            Action.Cancel();
        }
    }
    run();
}());
