// PAIC-EG-01 | PAIC – Editor găuri | BAZIS 2022
// Adaptare a editorului NUMINA 02 și a verificării NUMINA 04.
// Păstrăm selecția ierarhică, grupele, formularul NewForm și dezactivarea Ø0 / 0.
// Identitatea editabilă este gaura originală (Fastener.UID, index OldHole).
(function () {
    'use strict';
    var EPS = 0.0001; // mm, numai pentru zgomotul de calcul al transformărilor
    var THROUGH = 'Străpunse', FACE = 'Față panou', EDGE = 'Cant', UNKNOWN = 'Orientare de verificat';
    var OK = 'Conform', FAIL = 'Neconform', REVIEW = 'Necesită verificare';
    function near(a, b) { return Math.abs(a - b) <= EPS; }
    function positive(n) { return typeof n === 'number' && isFinite(n) && n > 0; }
    function mm(x) {
        return typeof x === 'number' && isFinite(x) ? String(+x.toFixed(5)).replace('.', ',') : '?';
    }
    function get(o, k) {
        try { return o && o[k]; } catch (e) { return undefined; }
    }
    function normalized(s) {
        return String(s || '').toLowerCase().replace(/[ăâ]/g,'a').replace(/î/g,'i')
            .replace(/[şș]/g,'s').replace(/[ţț]/g,'t').replace(/[\r\n\t]+/g,' ').trim();
    }
    function materialFamily(name) {
        var s = normalized(name).split(/[,;]/)[0];
        if (/\b(pfl|hdf)\b|(^|[^а-я])двп([^а-я]|$)/.test(s)) return 'PFL';
        if (/\b(pal|mdf|mfc|chipboard|particleboard)\b|(^|[^а-я])(л?дсп|мдф)([^а-я]|$)/.test(s)) return 'PAL/MDF';
        return '';
    }
    function cupRole(name, diameter) {
        if (!near(diameter,35)) return false;
        var s = normalized(name);
        if (/\b(placuta|surub|placa montaj|mounting plate)\b/.test(s)) return false;
        if (/\b(balama\w*|hinge[s]?|cupa|topfband|zawias\w*)\b|петл[яиеюь]/.test(s)) return true;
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
                op.issue = 'Geometrie neconfirmată sau panou curbat';
                return op;
            }
            if (Math.hypot(dir.x,dir.y) <= 1e-5) {
                op.side = 'față';
                if (Number.isFinite(panel.lo) && Number.isFinite(panel.hi)) {
                    var faceZ = dir.z > 0 ? panel.lo : panel.hi;
                    if (!near(entry.z,faceZ) || !near(panel.hi-panel.lo,panel.t)) {
                        op.issue = 'Verifică nivelul de intrare și straturile';
                    }
                }
            } else if (z <= 1e-5) op.side = 'cant';
            else op.issue = 'Găurire oblică';
            if (op.mode === 1) op.type = THROUGH;
            else if (op.mode === 2 && op.side !== '?') op.type = op.side === 'față' ? FACE : EDGE;
            else op.issue = op.issue || 'Mod de găurire neconfirmat';
            if (op.side === 'față' && positive(panel.t) &&
                (op.type === THROUGH ? !near(op.real,panel.t) : op.real >= panel.t-EPS)) {
                op.issue = 'Verifică străpungerea și grosimea';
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
            op.issue = 'Transformare locală indisponibilă';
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
            'Față, străpunse și oarbe: Ø5, 7, 8, 10, 15, 18, 20, 30, 35 mm.',
            'Excepție pe față: Ø3 oarbă, maximum 5 mm. Cant orb: Ø5 sau 8, maximum 34 mm.',
            'Oarbe: minimum 1 mm. Pe față PAL/MDF de 16 / 18 mm: maximum 13 / 14 mm.',
            'Cupă balama Ø35: 12,5 mm la 16 mm, 13,6 mm de la 18 mm.',
            'La 10 mm se admit doar străpungeri pe față. PFL 3 mm: găurire interzisă.',
            'Standard 16–38 mm. Excepțiile pentru fronturi frezate necesită verificare.',
            'Adâncimile din reguli sunt efective. În editor se modifică valoarea nominală.'
        ], validate:validateNumina
    };
    var profiles = [NUMINA, {name:'Fără restricții – Editor simplu',
        rules:['Editare liberă a valorilor nominale. Câmp gol = păstrează valoarea.',
               'Șterge dezactivează definiția originală prin Ø0 și adâncime 0.',
               'Verificările de identitate și de selecție se aplică ambelor profiluri.'],
        validate:function () { return {status:'Liber',limit:'Fără restricții',advice:'',notes:[]}; }}];

    function recommendation(op, target) {
        var label = 'Ø'+mm(op.diameter)+' × '+mm(target)+' mm';
        if (op.offset === null) return label+' efectiv, verifică originea';
        return label+(near(op.offset,0) ? '' : ' · nominal '+mm(op.offset+target));
    }
    function validateNumina(op, profile) {
        profile=profile || NUMINA;
        var t=op.panel.t, d=op.diameter, depth=op.real, limits=[], errors=[], doubts=[], notes=[];
        var face=op.side==='față', blind=op.mode===2, through=op.mode===1;
        var target=null, max=null, exact=null, allowed=null;
        if (op.issue) doubts.push(op.issue);
        if (!positive(depth) || !positive(d)) {
            return {status:REVIEW,limit:'Date neconfirmate',advice:'Verifică diametrul și adâncimea',notes:doubts};
        }
        if (!positive(t)) doubts.push('Grosime lipsă');
        else if (near(t,3) && op.panel.family==='PFL') {
            limits.push('PFL 3 mm · interzis');
            errors.push('Elimină găurirea pe PFL');
        } else if (near(t,10)) {
            limits.push('10 mm · doar străpunsă pe față');
            if (blind || op.side==='cant') errors.push('Doar străpungere pe față la 10 mm');
            else if (!through || !face) doubts.push('Verifică străpungerea pe față');
        } else if (t<profile.standard[0]-EPS || t>profile.standard[1]+EPS) {
            limits.push('Standard 16–38 mm');
            doubts.push('Verifică grosimea și excepția pentru front frezat');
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
                    else doubts.push('Adâncime cupă nespecificată');
                } else if (op.cup === null) doubts.push('Confirmă dacă este cupă de balama');
            }
            if (blind && max===null && exact===null) {
                if (op.panel.family==='PAL/MDF' && (near(t,16)||near(t,18))) {
                    max=profile.maxFace[Math.round(t)];
                } else doubts.push('Maxim pe față nespecificat pentru acest suport');
            }
        } else if (op.side==='cant' && blind) {
            allowed=profile.edge;
            max=profile.edgeMax;
        } else doubts.push('Tip de operație fără regulă confirmată');
        if (allowed) {
            limits.push('Ø'+allowed.join('/'));
            if (!allowed.some(function (v) {return near(v,d);})) {
                errors.push('Ø neadmis. Verifică compatibilitatea feroneriei');
            }
        }
        if (blind) {
            limits.push(exact!==null ? 'cupă '+mm(exact) : mm(profile.blindMin)+'…'+(max===null?'?':mm(max)));
            if (exact!==null && !near(depth,exact)) target=exact;
            else if (depth<profile.blindMin-EPS) target=profile.blindMin;
            else if (max!==null && depth>max+EPS) target=max;
            if (target!==null) {
                notes.push('Adâncime efectivă în afara limitei');
                if (!errors.length && !op.issue) errors.push(recommendation(op,target));
                else errors.push('Verifică adâncimea efectivă de '+mm(depth)+' mm');
            }
        }
        if (op.issue) limits.push('verificare geometrie');
        return {status:errors.length?FAIL:doubts.length?REVIEW:OK,limit:limits.join(' · '),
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
            if (!Number.isSafeInteger(obj.Count) || obj.Count<0) throw Error('Listă de componente incompletă.');
            for (var i=0;i<obj.Count;i++) recurse(children[i],selected,visible,context);
        }
    }

    function OldPanel(entry, context) {
        var p=entry.obj, panel=readPanel(p), info=context.drilling.Bodies.FindBodyInfo(p);
        if (!info || !info.Holes) throw Error('Găuriri indisponibile la '+panel.name);
        var holes=info.Holes;
        if (!Number.isSafeInteger(holes.Count) || holes.Count<0) throw Error('Listă de găuriri incompletă la '+panel.name);
        for (var j=0;j<holes.Count;j++) {
            var h=(get(holes,'Items') || holes)[j], fast=h.Fastener, old=get(h,'OldHole');
            if (!CheckHole(h,p)) throw Error('Panou receptor neconfirmat la '+panel.name);
            var index=originalIndex(fast,old);
            var editable=index>=0 && fast.UID!=null && positive(old.Diameter) && Number.isFinite(old.Depth);
            var id=editable ? String(fast.UID)+'/'+index : 'unmapped/'+panel.uid+'/'+j;
            var source=context.sources.get(id);
            if (source && (source.old!==old || source.fast!==fast)) throw Error('Identitate duplicată a găurii '+id);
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
            if (!editable) op.issue='Legătura cu definiția originală nu este unică';
            if (get(get(h,'Contour'),'Count')>0 || get(get(old,'Contour'),'Count')>0) {
                op.issue='Gaură cu profil special';
                source.special=true;
            }
            source.operations.push(op);
        }
    }
    function inventory() {
        if (typeof NewHoleDrilling!=='function') throw Error('BAZIS nu expune calculul nativ NewHoleDrilling.');
        var context={selection:Model.SelectionCount>0,panels:[],selectedFasteners:new Set(),
            sources:new Map(),drilling:NewHoleDrilling()};
        var roots=Model.Objects || Model;
        if (!Number.isSafeInteger(Model.Count) || Model.Count<0) throw Error('Structura modelului este incompletă.');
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
                var key=JSON.stringify([op.type,op.name,source.diameter,source.depth,get(source.old,'DrillMode'),op.diameter,
                    op.real==null ? null : Math.round(op.real/EPS),op.side,op.panel.t,op.panel.mat,op.mode,op.issue,
                    source.outside,source.operations.length>1,op.cup,op.offset===null?null:Math.round(op.offset/EPS)]);
                var row=groups.get(key);
                if (!row) {
                    row={op:op,ops:[],sources:new Map(),draft:{diameter:'',depth:'',remove:false}};
                    groups.set(key,row);
                }
                row.ops.push(op);
                row.sources.set(source.id,source);
            });
        });
        return {rows:Array.from(groups.values()),drilling:context.drilling,selection:context.selection};
    }

    // FurnNew collects requests before NewPanel writes anything. Never find a
    // target by its display name, rounded measurements or the filtered UI index.
    function parseInput(input) {
        var s=String(input==null?'':input).trim();
        if (!s) return null;
        if (!/^(?:\d+(?:[.,]\d*)?|[.,]\d+)$/.test(s) || !positive(Number(s.replace(',','.')))) {
            throw Error('Introdu o valoare pozitivă în mm sau lasă câmpul gol. Pentru dezactivare folosește Șterge.');
        }
        return Number(s.replace(',','.'));
    }
    function blocked(row) {
        var src=row.op.source;
        if (src.index<0 || !src.fast || src.fast.UID==null || !positive(src.diameter) || !Number.isFinite(src.depth)) return 'Definiția originală nu a putut fi identificată univoc.';
        if (src.outside) return 'Aceeași definiție afectează un panou ascuns sau din afara selecției.';
        if (src.special) return 'Profil special. Verifică definiția în feronerie.';
        return '';
    }
    function FurnNew(rows) {
        var plan=new Map();
        rows.forEach(function (row) {
            var draft=row.draft, remove=draft.remove;
            var dia=remove ? 0 : parseInput(draft.diameter), depth=remove ? 0 : parseInput(draft.depth);
            if (dia===null && depth===null) return;
            var reason=blocked(row);
            if (reason) throw Error(row.op.name+' — '+reason);
            row.sources.forEach(function (s) {
                var old=plan.get(s.id);
                if (!old) {
                    old={source:s,diameter:null,depth:null,remove:remove};
                    plan.set(s.id,old);
                }
                if (old.remove!==remove || (dia!==null && old.diameter!==null && old.diameter!==dia) ||
                    (depth!==null && old.depth!==null && old.depth!==depth)) {
                    throw Error('Cereri contradictorii pe aceeași gaură din '+row.op.name+'. Verifică rândurile comune.');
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
                throw Error('Definiția feroneriei s-a schimbat. Redeschide editorul.');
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
        var name=op.name.replace(/[\r\n]+/g,' · ').trim() || 'Feronerie fără nume';
        var context=(panel.family || panel.mat.split(/\r|\n/)[0] || 'Material ?')+' '+mm(panel.t)+' mm';
        return name+'\n'+context+(op.type===THROUGH ? ' · '+op.side : '');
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
        if (op.source.operations.length>1) info+=' Definiție comună mai multor operații.';
        var depth=mm(op.real);
        if (Number.isFinite(op.nominal) && !near(op.nominal,op.real)) depth+='\nnom. '+mm(op.nominal);
        return {row:row,status:result.status,cols:[title(row),mm(op.source.diameter || op.diameter),
            depth,result.limit,result.status,info.trim() || '—',String(row.sources.size)]};
    }

    // Native NUMINA form: keep NewForm, grouped absolute layouts and explicit OK/Cancel.
    function FurnGroupMenu(data) {
        var win=NewForm(), props=win.Properties, page=0, busy=false, accepted=false;
        var pageSize=7, current=[], slots=[], heads=[], groups=[];
        var kinds=[THROUGH,FACE,EDGE,UNKNOWN];
        var widths=[230,66,90,188,121,212,59,58,66,82];
        var headers=['Feronerie / suport','Ø actual','Ad. actuală','Limite profil','Stare','Recomandare',
                     'Cant.','Șterge','Ø nou','Ad. nouă'];
        var left=10, xs=widths.map(function (w) {var x=left;left+=w+4;return x;});
        win.Caption='PAIC – Editor găuri';
        win.Width=left+35;
        win.Height=666;
        win.Resizable=true;
        win.Dockable=false;
        win.Scrollable=true;
        win.OKButton=true;
        win.OKButtonCaption='Aplică';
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
        var filter=place(props.NewBool('Afișează doar neconformitățile'),330,6,250,27);
        filter.Value=false;
        function active() {return profiles[profileBox.ItemIndex] || profiles[0];}
        button(props,'Reguli profil',584,5,121,function(){alert(active().name+'\n\n'+active().rules.join('\n\n'));});
        var prev=button(props,'Înapoi',711,5,81,function(){changePage(-1);});
        var next=button(props,'Înainte',797,5,83,function(){changePage(1);});
        var pageInfo=label(props,'Pagina',890,6,224,25);
        var summary=label(props,'Inventar',9,35,left-12,22);
        label(props,'Ad. actuală = pătrundere efectivă în mm. Ø nou și Ad. nouă modifică definiția nominală. Câmp gol = păstrează. Șterge = dezactivare Ø0 × 0.',9,56,left-12,23);
        headers.forEach(function (h,i) {
            var heading=label(props,h,xs[i],81,widths[i],22);
            heading.Alignment=AlignmentType.Center;
        });
        kinds.forEach(function (name) {heads.push(label(props,name,8,105,left-10,21));});
        function readRow(slot) {
            if (busy || !slot.row) return;
            var draft=slot.row.draft;
            draft.diameter=String(slot.dia.Value);
            draft.depth=String(slot.depth.Value);
            draft.remove=!!slot.remove.Value;
            var enabled=!draft.remove && !blocked(slot.row);
            if (slot.dia.Enabled!==enabled) slot.dia.Enabled=enabled;
            if (slot.depth.Enabled!==enabled) slot.depth.Enabled=enabled;
        }
        function flush() {slots.forEach(readRow);}
        function input(slot) {
            // ScriptStringProperty.Value retains comma and dot. Read on blur and
            // again on Apply, independently of numeric editor Enter events.
            var field=place(props.NewString('',''),0,0,60,24);
            field.OnChange=field.OnValueChange=field.OnDeactivate=function () {readRow(slot);};
            return field;
        }
        function detail(slot) {
            var row=slot.row, op=row.op, result=active().validate(op,active());
            alert([op.name,op.type+' / '+op.side,op.panel.mat || 'Material neprecizat',
                'Grosime '+mm(op.panel.t)+' mm · Ø efectiv '+mm(op.diameter)+' mm',
                'Adâncime efectivă '+mm(op.real)+' mm · nominală '+mm(op.nominal)+' mm',
                'Limite: '+result.limit, result.status, result.advice, blocked(row),
                'Definiții distincte: '+row.sources.size+' · prelucrări pe panouri: '+row.ops.length,
                row.ops.map(function (x){return x.panel.name+' ['+x.panel.uid+'] · '+x.source.id;}).join('\n')
            ].filter(Boolean).join('\n'));
        }
        function makeSlot() {
            var slot={cells:[],row:null};
            for (var i=0;i<6;i++) slot.cells.push(label(props,'',0,0,widths[i],26));
            slot.count=button(props,'Detalii',0,0,widths[6],function(){detail(slot);});
            slot.cells.push(slot.count);
            slot.remove=props.NewBool('');
            slot.cells.push(slot.remove);
            slot.dia=input(slot);
            slot.depth=input(slot);
            slot.cells.push(slot.dia,slot.depth);
            slot.remove.OnChange=function () {readRow(slot);};
            return slot;
        }
        for (var j=0;j<pageSize;j++) slots.push(makeSlot());
        function refresh() {
            if (busy) return;
            flush();
            busy=true;
            try {
                var profile=active(), bad=0, review=0, total=0, edited=0;
                groups=kinds.map(function(){return [];});
                data.rows.forEach(function (row) {
                    var v=present(row,profile);
                    total+=row.ops.length;
                    if (v.status===FAIL) bad+=row.ops.length;
                    if (v.status===REVIEW) review+=row.ops.length;
                    if (row.draft.remove || row.draft.depth.trim() || row.draft.diameter.trim()) edited++;
                    if (!filter.Value || v.status===FAIL) groups[kinds.indexOf(row.op.type)].push(v);
                });
                current=[].concat.apply([],groups);
                var pages=Math.max(1,Math.ceil(current.length/pageSize));
                page=Math.max(0,Math.min(page,pages-1));
                pageInfo.Name='Pagina '+(page+1)+' / '+pages+'   ·   '+current.length+' rânduri';
                prev.Enabled=page>0;
                next.Enabled=page+1<pages;
                summary.Name=(data.selection?'Selecție':'Model vizibil')+'   ·   '+total+' găuriri pe panouri   ·   '+
                    bad+' neconforme   ·   '+review+' de verificat   ·   '+edited+' rânduri editate (inclusiv ascunse)';
                var top=106, last='', view=current.slice(page*pageSize,(page+1)*pageSize);
                heads.forEach(function (h) {h.Visible=false;});
                slots.forEach(function (slot,i) {
                    var v=view[i];
                    slot.row=v && v.row;
                    slot.cells.forEach(function (c){c.Visible=!!v;});
                    if (!v) return;
                    if (last!==v.row.op.type) {
                        last=v.row.op.type;
                        var head=heads[kinds.indexOf(last)];
                        head.Visible=true;
                        place(head,8,top,left-14,21);
                        top+=23;
                    }
                    var lines=v.cols.map(function (s,k){return splitText(s,widths[k]);});
                    var height=Math.max(32,Math.max.apply(null,lines.map(function (s){return s.split('\n').length;}))*17+5);
                    slot.cells.forEach(function (c,k) {
                        var isLabel=k<6;
                        var h=isLabel?height:25;
                        place(c,xs[k],top+Math.floor((height-h)/2),widths[k],h);
                        if (isLabel) {
                            c.Name=lines[k];
                            c.Alignment=k===0 || k===3 || k===5 ? AlignmentType.Left : AlignmentType.Center;
                        }
                    });
                    slot.cells[4].BackColor=v.status===FAIL ? 0xD6DBFF : v.status===OK ? 0xDFF4DE :
                        v.status===REVIEW ? 0xBAEFFF : 0xF2F2F2;
                    slot.count.Value=v.cols[6];
                    var draft=v.row.draft, editable=!blocked(v.row);
                    slot.remove.Value=draft.remove;
                    slot.remove.Enabled=editable;
                    slot.dia.Value=draft.diameter;
                    slot.depth.Value=draft.depth;
                    slot.dia.Enabled=slot.depth.Enabled=editable && !draft.remove;
                    top+=height+2;
                });
                if (!view.length) summary.Name+=' · Nicio poziție pentru filtrul curent';
                win.Height=Math.min(735,Math.max(230,top+90));
            } finally {busy=false;}
        }
        function changePage(delta) {page+=delta;refresh();}
        function recheck() {if (!busy) {page=0;refresh();}}
        profileBox.OnChange=recheck;
        filter.OnChange=recheck;
        win.OnOkButtonClick=function () {accepted=true;};
        win.OnCancelButtonClick=function () {accepted=false;};
        refresh();
        while (true) {
            accepted=false;
            var ok=win.ShowModal();
            if (!(accepted || ok===true)) return null;
            // The modal form has released the active editor before reading the last field.
            flush();
            try {
                var plan=FurnNew(data.rows);
                if (plan.length===0) return [];
                var removeCount=plan.filter(function (e){return e.remove;}).length;
                var shared=plan.filter(function (e){return e.source.operations.length>1;}).length;
                if ((removeCount || shared || filter.Value || current.length>pageSize) &&
                    !confirm('Modificări: '+plan.length+' definiții, dintre care '+removeCount+' de șters și '+
                             shared+' comune. Se includ toate rândurile editate, inclusiv cele ascunse. Continui?')) continue;
                return plan;
            } catch(error) {alert(String(error.message || error));}
        }
    }

    function run() {
        try {
            var data=inventory();
            if (!data.rows.length) {
                alert('Nu s-au găsit găuri în panourile vizibile din domeniul ales.');
                Action.Finish();
                return;
            }
            var edits=FurnGroupMenu(data);
            if (!edits) { Action.Cancel(); return; }
            NewPanel(edits);
            Action.Finish();
        } catch (error) {
            alert('PAIC – Editor găuri\n'+String(error.message || error));
            Action.Cancel();
        }
    }
    run();
}());
