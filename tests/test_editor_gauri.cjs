// Offline only. Run the installed form flow against isolated JavaScript objects.
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');
const code = fs.readFileSync(process.argv[2] || path.join(__dirname, '../bridge/PAIC - Editor găuri.js'), 'utf8');
const identity = p => p;
const vector = (z=0,x=0,y=0) => ({x,y,z});
let uid = 1;
function fastener(name,defs) {
    const holes=defs.map(([diameter,depth])=>({Diameter:diameter,Depth:depth,Position:vector(),Direction:vector(1)}));
    holes.Count=holes.length;
    return {Name:name,UID:uid++,Holes:holes,ToGlobal:identity,NToGlobal:identity};
}
function panel(t,mat,ops) {
    const p={Name:'Placă',Thickness:t,MaterialName:mat,UID:uid++,AsPanel:true,Visible:true,
        LowZ:0, HighZ:t,ToObject:identity,NToObject:identity};
    p.ops=ops.map(([f,i,depth,mode=2,dir=vector(1),pos=vector()])=>({
        Body:p,Fastener:f,OldHole:f.Holes[i],Position:pos,Direction:dir,DrillMode:mode,
        Diameter:f.Holes[i].Diameter,Depth:depth
    }));
    return p;
}
function host(parts,dialogs=[],selected=0) {
    const calls=[],alerts=[],controls=[],forms=[];
    function control(kind,name,value) {
        const c={kind,Name:name,Value:value,Visible:true,Enabled:true,SetLayout(x,y,width,height){
            Object.assign(this,{x,y,width,height});
        }};
        controls.push(c);
        return c;
    }
    function NewForm(){
        const win={Properties:{},ShowModal(){
            const next=dialogs.shift();
            assert(next,'Unexpected extra dialog: '+alerts.join(' / '));
            const yes=next(controls.filter(c=>c.Visible),this);
            if(yes)this.OnOkButtonClick();else this.OnCancelButtonClick();
            return yes;
        }};
        function attach(parent) {
            ['Label','Combo','String','Button','Bool'].forEach(k=>parent['New'+k]=(name,value)=>control(k,name,value));
        }
        attach(win.Properties);
        win.Properties.NewGroup=name=>{
            const group=control('Group',name);
            attach(group);
            return group;
        };
        forms.push(win);
        return win;
    }
    function NewHoleDrilling(){
        return {AddFasteners(){},AddBody(){},DrillHoles(){}, Bodies:{FindBodyInfo(p){
            return {Holes:{Count:p.ops.length,Items:p.ops}};
        }}};
    }
    const ctx={Model:{Objects:parts,Count:parts.length,SelectionCount:selected},
        NewHoleDrilling,NewForm,AlignmentType:{Left:0,Center:1},alert:x=>alerts.push(x),confirm:()=>true,
        Undo:{Changing(){calls.push('undo');}},StartEditing(){calls.push('edit');},
        Action:{Commit(){calls.push('commit');},Cancel(){calls.push('cancel');},Finish(){calls.push('finish');}}};
    return {ctx,calls,alerts,forms,controls};
}
function facade(parts,count=0){
    const h=host(parts,[],count);
    vm.runInNewContext(code.replace(/    run\(\);\s*\}\(\)\);[\s]*$/, '    return {inventory,profiles,FurnNew,NewPanel,present,blocked};\n}());').replace('(function () {','var eg=(function () {'),h.ctx);
    return h.ctx.eg;
}
let passed=0;
function test(name,fn){fn();passed++;console.log('OK',name);}
const blind = (d,depth,t=18,mat='PAL',name='Fixare',dir=vector(1),mode=2)=>{
    const f=fastener(name,[[d,depth]]);
    const p=panel(t,mat,[[f,0,depth,mode,dir]]);
    const api=facade([p]);
    const v=api.inventory().rows[0];
    return api.present(v,api.profiles[0]);
};
test('NUMINA, găuriri pe față, pe cant și străpunse',()=>{
    for(const d of [5,7,8,10,15,18,20,30,35])assert.equal(blind(d,18,18,'PAL','F',vector(1),1).status,'Conform');
    assert.equal(blind(3,5).status,'Conform');
    assert.equal(blind(3,10).cols[5],'Ø3 × 5 mm');
    assert.equal(blind(3,18,18,'PAL','F',vector(1),1).status,'Neconform');
    assert.equal(blind(8,13,16).status,'Conform');
    assert.equal(blind(8,13.01,16).status,'Neconform');
    assert.equal(blind(5,14,18,'MDF').status,'Conform');
    assert.equal(blind(5,14.01,18,'MDF').status,'Neconform');
    assert.equal(blind(7,0.5).status,'Neconform');
    assert.equal(blind(9,8).status,'Neconform');
    assert(!blind(9,8).cols[5].includes('Ø8'));
    for (const d of [5,8])assert.equal(blind(d,34,18,'PAL','F',vector(0,1)).status,'Conform');
    assert.equal(blind(5,34.01,18,'PAL','F',vector(0,-1)).status,'Neconform');
    assert.equal(blind(7,8,18,'PAL','F',vector(0,0,1)).status,'Neconform');
    assert.equal(blind(8,38,18,'PAL','F',vector(0,1),1).status,'Necesită verificare');
});
test('Grosimi, cupă, material și necunoscute',()=>{
    assert.equal(blind(35,12.5,16,'MDF','Balama aplicată').status,'Conform');
    assert.equal(blind(35,13.6,22,'MDF','Balama').status,'Conform');
    assert.equal(blind(35,12,18,'MDF','Balama').status,'Neconform');
    assert.equal(blind(35,12,18,'MDF','Accesoriu').status,'Necesită verificare');
    assert.equal(blind(5,10,10,'PAL','F',vector(1),1).status,'Conform');
    assert.equal(blind(5,4,10).status,'Neconform');
    assert.equal(blind(5,3,3,'PFL','F',vector(1),1).status,'Neconform');
    assert.equal(blind(5,8,19,'Material special').status,'Necesită verificare');
    assert.equal(blind(5,8,18,'').status,'Necesită verificare');
    assert.equal(blind(5,9,18,'PAL','F',vector(Math.SQRT1_2,Math.SQRT1_2)).status,'Necesită verificare');
    assert.equal(blind(5,8,18,'PAL','F',vector(1),0).status,'Necesită verificare');
});
test('Intrare decalată, oglindire, fața superioară, grosimi distincte',()=>{
    const f=fastener('Șurub',[[3,16],[8,14]]);
    f.Holes[0].Position=vector(-4.5);
    f.Holes[1].Position=vector(18);
    f.Holes[1].Direction=vector(-1);
    const p=panel(18,'MDF',[[f,0,11.5],[f,1,14,2,vector(-1),vector(18)]]);
    const g=fastener('Șurub',[[8,14]]);
    const q=panel(16,'MDF',[[g,0,14]]);
    const api=facade([p,q]);
    const rows=api.inventory().rows;
    assert.equal(rows.length,3);
    assert.equal(rows[0].op.real,11.5);
    assert.equal(rows[0].op.offset,4.5);
    const displayed=api.present(rows[0],api.profiles[0]).cols;
    assert.equal(displayed[1],'3');
    assert.equal(displayed[2],'16');
    assert.equal(displayed[5],'Ø3 × 9,5 mm');
    assert.equal(api.present(rows[1],api.profiles[0]).status,'Conform');
    assert.equal(api.present(rows[2],api.profiles[0]).status,'Neconform');
    p.NToObject=v=>vector(v.x,v.z,-v.y);
    p.ToObject=p.NToObject;
    p.ops[0].Direction=vector(0,1);
    assert.equal(api.inventory().rows[0].op.side,'față');
});
test('Aceeași denumire, mai multe definiții, trei tipuri, o singură tranzacție',()=>{
    const f=fastener('Egal',[[5,18],[8,8],[5,11],[10,10]]);
    const g=fastener('Egal',[[8,8]]);
    const p=panel(18,'PAL',[[f,0,18,1],[f,1,8],[g,0,8],[f,2,11,2,vector(0,1)],[f,3,10]]);
    const h=host([p],[(cs,win)=>{
        const fields=cs.filter(c=>c.kind==='String');
        assert.equal(fields.length,8);
        fields[0].Value='7';
        fields[0].OnDeactivate();
        fields[3].Value='12,50';
        fields[4].Value='8';
        fields[5].Value='9.5';
        assert.equal(f.Holes[0].Diameter,5);
        return true;
    }]);
    vm.runInNewContext(code,h.ctx);
    assert.deepEqual(h.alerts,[]);
    assert.deepEqual(h.calls,['undo','edit','commit','finish']);
    assert.deepEqual(f.Holes.map(x=>[x.Diameter,x.Depth]),[[7,18],[8,12.5],[5,11],[8,9.5]]);
    assert.equal(g.Holes[0].Depth,12.5);
});
test('Selecție pe ansamblu, operații comune, filtrare, anulare',()=>{
    const f=fastener('A',[[5,9],[8,10]]);
    const p=panel(18,'PAL',[[f,0,9],[f,1,10]]);
    const q=panel(16,'MDF',[[f,0,9]]);
    const parts=[{Selected:true,List:true,Count:1,Objects:[p]},q];
    const api=facade(parts,1),rows=api.inventory().rows;
    assert.equal(rows.length,2);
    assert(api.blocked(rows[0]));
    assert(!api.blocked(rows[1]));
    rows[0].draft.depth='6';
    assert.throws(()=>api.FurnNew(rows),/selecției/);
    const h=host(parts,[(cs)=>{
        const combo=cs.find(c=>c.kind==='Combo');
        const filter=cs.find(c=>c.kind==='Bool');
        combo.ItemIndex=1;combo.OnChange();
        filter.Value=true;filter.OnChange();
        assert.equal(cs.filter(c=>c.kind==='String' && c.Visible).length,0);
        return false;
    }],1);
    vm.runInNewContext(code,h.ctx);
    assert.deepEqual(h.calls,['cancel']);
    assert.equal(f.Holes[0].Depth,9);
});
test('Ștergere explicită, câmp gol, operații comune și erori înainte de scriere',()=>{
    const f=fastener('Set',[[8,12],[8,8]]);
    const p=panel(16,'PAL',[[f,0,12],[f,1,8]]);
    const q=panel(18,'PAL',[[f,0,12]]);
    const api=facade([p,q]),rows=api.inventory().rows;
    assert.equal(rows.length,3);
    rows[0].draft.depth='7';
    rows[1].draft.depth='9';
    assert.throws(()=>api.FurnNew(rows),/contradictorii/);
    rows[1].draft.depth='7';
    assert.equal(api.FurnNew(rows).length,1);
    rows[2].draft.diameter='-3';
    assert.throws(()=>api.FurnNew(rows),/pozitiv/);
    assert.equal(f.Holes[0].Depth,12);
    rows[2].draft.diameter='';
    rows[2].draft.remove=true;
    api.NewPanel(api.FurnNew(rows));
    assert.deepEqual(f.Holes.map(h=>[h.Diameter,h.Depth]),[[8,7],[0,0]]);
});
test('Fără editări și fără asociere sigură',()=>{
    const f=fastener('Test',[[8,8]]);
    const p=panel(18,'PAL',[[f,0,8]]);
    p.ops[0].OldHole={...f.Holes[0]};
    const api=facade([p]),row=api.inventory().rows[0];
    assert(api.blocked(row));
    assert.equal(api.FurnNew([row]).length,0);
    row.draft.depth='8';
    assert.throws(()=>api.FurnNew([row]));
    const h=host([p],[()=>true]);
    vm.runInNewContext(code,h.ctx);
    assert.deepEqual(h.calls,['finish']);
});

test('Text fără Enter, derulare și profil, Aplică direct, identitate păstrată',()=>{
    const f=fastener('Montaj',Array.from({length:11},(_,i)=>[8,i+1]));
    const p=panel(18,'MDF',f.Holes.map((x,i)=>[f,i,x.Depth]));
    const h=host([p],[(cs)=>{
        const controls=kind=>cs.filter(c=>c.kind===kind && c.Visible);
        const first=controls('String')[0];
        assert.equal(controls('String').length,22);
        assert.equal(controls('Group')[0].Scrollable,true);
        assert(!cs.some(c=>c.Name==='Înainte'||c.Name==='Înapoi'));
        first.OnActivate();
        first.Validate=()=>{first.Value='5';};
        first.OnDeactivate();
        const last=controls('String').slice(-1)[0];
        last.Value='12,75';
        const combo=controls('Combo')[0];
        combo.ItemIndex=1;combo.OnChange();
        assert.equal(controls('String')[0].Value,'5');
        assert.equal(controls('String').slice(-1)[0].Value,'12,75');
        last.OnActivate();
        last.Validate=()=>{last.Value='13,25';};
        return true;
    }]);
    vm.runInNewContext(code,h.ctx);
    assert.deepEqual(h.alerts,[]);
    assert.equal(f.Holes[0].Diameter,5);
    assert.equal(f.Holes[10].Depth,13.25);
    assert.equal(f.Holes[9].Depth,10);
    assert.equal(h.calls.filter(x=>x==='commit').length,1);
});
test('Filtrează doar abaterile confirmate și nu aplică la închidere',()=>{
    const f=fastener('Produs',[[3,10],[8,8],[35,14]]);
    const p=panel(18,'PAL',[[f,0,10],[f,1,8],[f,2,14]]);
    const h=host([p],[(cs)=>{
        const filter=cs.find(c=>c.kind==='Bool');
        filter.Value=true;filter.OnChange();
        const fields=cs.filter(c=>c.Visible&&c.kind==='String');
        assert.equal(fields.length,2);
        fields[1].Value='5';
        return false;
    }]);
    vm.runInNewContext(code,h.ctx);
    assert.deepEqual(h.calls,['cancel']);
    assert.equal(f.Holes[0].Depth,10);
});
test('Selectarea feroneriei și editarea exclusivă a adâncimii',()=>{
    const f=fastener('Închizător',[[5,10]]);
    const g=fastener('Altă piesă',[[5,10]]);
    f.Selected=true;
    const p=panel(16,'MDF',[[f,0,10],[g,0,10]]);
    const h=host([p,f,g],[(cs)=>{
        const fields=cs.filter(c=>c.kind==='String');
        assert.equal(fields.length,2);
        fields[1].Value='9,1';
        return true;
    }],1);
    vm.runInNewContext(code,h.ctx);
    assert.deepEqual(h.alerts,[]);
    assert.equal(f.Holes[0].Depth,9.1);
    assert.equal(g.Holes[0].Depth,10);
});
test('Detectează o definiție înlocuită înainte de Aplică',()=>{
    const f=fastener('Feronerie',[[5,10]]);
    const p=panel(18,'PAL',[[f,0,10]]);
    const api=facade([p]), rows=api.inventory().rows;
    rows[0].draft.depth='6';
    f.Holes[0]={...f.Holes[0]};
    assert.throws(()=>api.FurnNew(rows),/s-a schimbat/);
    assert.equal(f.Holes[0].Depth,10);
});
test('BOM nativ, caractere Unicode și cantitate distinctă de numărul definițiilor',()=>{
    assert.equal(code.charCodeAt(0),0xfeff);
    assert(!/[^\x00-\x7f]/.test(code.slice(1)));
    const f=fastener('Șurub',[[5,8],[5,8]]);
    const g=fastener('Șurub ',[[5,8]]);
    const a=panel(18,'PAL A',[[f,0,8],[f,1,8]]);
    const b=panel(18,'MDF B',[[f,0,8],[g,0,8]]);
    const h=host([a,b],[(cs,win)=>{
        assert.equal(win.Caption,'PAIC – Editor găuri');
        const fields=cs.filter(c=>c.kind==='String'&&c.Visible);
        assert.equal(fields.length,2);
        assert(cs.some(c=>c.kind==='Label'&&c.Visible&&c.Name==='4'));
        cs.find(c=>c.kind==='Button'&&c.Visible&&c.Name==='Detalii').OnClick();
        fields[1].Value='7,5';
        return true;
    }]);
    vm.runInNewContext(code,h.ctx);
    assert(h.alerts[0].includes('Definiții distincte: 3 · prelucrări pe panouri: 4'));
    assert.deepEqual(h.calls,['undo','edit','commit','finish']);
    assert.deepEqual([...f.Holes,...g.Holes].map(x=>x.Depth),[7.5,7.5,7.5]);
});
test('Nu comasează recomandări diferite la limita de toleranță',()=>{
    const f=fastener('Fixare',[[3,5.00009],[3,5.00011]]);
    const p=panel(18,'PAL',[[f,0,5.00009],[f,1,5.00011]]);
    const api=facade([p]),rows=api.inventory().rows;
    assert.equal(rows.length,2);
    assert.equal(api.present(rows[0],api.profiles[0]).status,'Conform');
    assert.equal(api.present(rows[1],api.profiles[0]).status,'Neconform');
});
test('Rând ascuns, valori și ștergere păstrate până la aplicare',()=>{
    const f=fastener('Șurub',[[8,7],[5,4],[3,10]]);
    const p=panel(18,'MDF',[[f,0,7],[f,1,4],[f,2,10]]);
    const h=host([p],[(cs)=>{
        const fields=cs.filter(c=>c.kind==='String');
        const [filter]=cs.filter(c=>c.kind==='Bool');
        const remove=cs.filter(c=>c.kind==='Bool')[2];
        fields[0].Value='7,5';
        fields[1].Value='6.5';
        remove.Value=true;remove.OnChange();
        filter.Value=true;filter.OnChange();
        assert.equal(fields[0].Visible,false);
        filter.Value=false;filter.OnChange();
        assert.equal(fields[0].Value,'7,5');
        assert.equal(fields[1].Value,'6.5');
        assert.equal(remove.Value,true);
        filter.Value=true;filter.OnChange();
        return true;
    }]);
    vm.runInNewContext(code,h.ctx);
    assert.deepEqual(h.alerts,[]);
    assert.deepEqual(f.Holes.map(x=>[x.Diameter,x.Depth]),[[7.5,6.5],[0,0],[3,10]]);
});
test('Origine incertă: doar verificare manuală, fără valoare nominală inventată',()=>{
    const f=fastener('Fixare',[[3,16]]);
    const p=panel(18,'PAL',[[f,0,10]]);
    const api=facade([p]),row=api.inventory().rows[0];
    assert.match(api.present(row,api.profiles[0]).cols[5],/manual/);
});
test('Aplică validează grupul înainte de închidere, chiar fără eveniment de activare',()=>{
    const f=fastener('Șurub',[[5,8]]);
    const p=panel(18,'MDF',[[f,0,8]]);
    let checked=false;
    const h=host([p],[(cs)=>{
        const body=cs.find(c=>c.kind==='Group');
        const fields=cs.filter(c=>c.kind==='String');
        body.Validate=()=>{
            assert.equal(f.Holes[0].Depth,8);
            fields[1].Value='9.25';
            checked=true;
            return true;
        };
        return true;
    }]);
    vm.runInNewContext(code,h.ctx);
    assert(checked);
    assert.equal(f.Holes[0].Depth,9.25);
});
test('Aceeași definiție nominală, decalaje reale diferite, recomandări distincte',()=>{
    const f=fastener('Șurub',[[3,16],[3,16]]);
    f.Holes[0].Position=vector(-4.5);
    f.Holes[1].Position=vector(-2);
    const p=panel(18,'MDF',[[f,0,11.5],[f,1,14]]);
    const api=facade([p]), rows=api.inventory().rows;
    assert.equal(rows.length,2);
    assert.deepEqual(Array.from(rows,r=>api.present(r,api.profiles[0]).cols[5]),['Ø3 × 9,5 mm','Ø3 × 7 mm']);
});
console.log(passed+' verificări PAIC-EG-01.2 trecute.');
