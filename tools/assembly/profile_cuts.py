"""Reconcile independent native profiles with XML capacities for the cutting table."""
from collections import Counter, defaultdict
from decimal import Decimal, ROUND_HALF_UP
from math import isfinite, ulp
from export_performance import measured


def xml_profile_evidence(product):
    def value(node,key):
        return (node.findtext(key) or '').strip()
    rows=[]
    def walk(parent,path,factor,protected):
        for i,element in enumerate(parent.findall('./СписокЭлементов/*')):
            item_path=f'{path}/{i}'
            kind=value(element,'ТипОбъекта')
            raw=value(element,'Количество')
            try:
                q=Decimal(raw) if raw else None
                count=factor*int(q) if factor is not None and q is not None and q.is_finite() and q>0 and q==int(q) else None
            except (ArithmeticError,ValueError):
                count=None
            if kind in ('Профиль','Контур по траектории'):
                lengths=[value(element,k) for k in ('Длина','Длина_детали_без_облицовки','Длина_готовой_детали')]
                mat=element.find('ОсновнойМатериал')
                acceptable={'ТипОбъекта','Наименование','Код','КодДетали','Длина','Ширина',
                            'Длина_детали_без_облицовки','Ширина_детали_без_облицовки','Длина_готовой_детали',
                            'Ширина_готовой_детали','Количество','Позиция','Обозначение','ОсновнойМатериал'}
                extras=[c.tag for c in element if (len(c) or (c.text or '').strip()) and c.tag not in acceptable]
                rows.append(dict(path=item_path,kind=kind,mark=value(element,'Обозначение'),
                    article=value(mat,'Код') if mat is not None else '',
                    material=value(mat,'Наименование') if mat is not None else '',
                    unit=value(mat,'ЕдИзм') if mat is not None else '',
                    material_id=(value(mat,'SyncID') or value(mat,'ID')) if mat is not None else '',
                    part=value(element,'КодДетали'),count=count,lengths=lengths,protected=protected,extras=extras))
            walk(element,item_path,count,protected or kind in {'Составная фурнитура','Фурнитура','Сборка','Комплект сборок'})
    walk(product,'product',1,False)
    return rows


def xml_material_articles(product):
    material_tags={'ОсновнойМатериал','Материал','СопутствующийМатериал','Кромка'}
    return sorted({value.strip() for node in product.iter() if node.tag in material_tags
                   for key in ('Код','Артикул') if (value:=node.findtext(key)) and value.strip()})


def positive_number(n):
    return type(n) in (float,int) and isfinite(n) and n>0


def length_for_xml(row):
    try:
        values=[Decimal(value) for value in row['lengths']]
        if all(n.is_finite() and n>0 and n==values[0] for n in values):
            return values[0]
    except (ArithmeticError,ValueError):
        pass
    return None


def same_as_xml(raw,length):
    if positive_number(raw) and length is not None:
        return Decimal(str(raw)).quantize(length,rounding=ROUND_HALF_UP)==length
    return False


def geometric_evidence(profile):
    frame=profile.get('frame') or {}
    axes=frame.get('axes')
    origin=frame.get('origin')
    faces=profile.get('native_faces')
    if not faces or not axes or not origin:
        return None
    from profile_surfaces import prepare_surface
    surface=prepare_surface(faces)
    if surface is None:
        return None
    vertices=surface['vertices']
    local={tuple(sum((v[i]-origin[i])*axis[i] for i in range(3)) for axis in axes) for v in vertices}
    error=32*ulp(max(1.,*(abs(x) for v in vertices for x in v),*(abs(x) for x in origin)))
    low=min(p[2] for p in local); high=max(p[2] for p in local)
    start={(a,b) for a,b,z in local if abs(z-low)<=error}
    end={(a,b) for a,b,z in local if abs(z-high)<=error}
    def same_section(a,b,tol):
        return (all(any(abs(u-x)<=tol and abs(v-y)<=tol for x,y in b) for u,v in a)
                and all(any(abs(u-x)<=tol and abs(v-y)<=tol for x,y in a) for u,v in b))
    if len(start)<3 or len(end)<3 or not same_section(start,end,error) or len({p for p in local if low+error<p[2]<high-error}):
        return None
    return high-low,start,error,same_section


def equivalent_trajectory_meshes(profiles):
    if len(profiles)==1:
        return True
    reference=None
    reference_error=0
    for profile in profiles:
        frame=profile.get('frame') or {}
        axes,origin=frame.get('axes'),frame.get('origin')
        faces=profile.get('native_faces')
        if not faces or not axes or not origin:
            return False
        vertices=[v for face in faces for v in face]
        error=32*ulp(max(1.,*(abs(x) for v in vertices for x in v),*(abs(x) for x in origin)))
        points=[tuple(sum((v[i]-origin[i])*axis[i] for i in range(3)) for axis in axes) for v in vertices]
        if reference is None:
            reference,reference_error=points,error
        elif (len(points)!=len(reference) or any(abs(a-b)>max(error,reference_error)
              for v,w in zip(points,reference) for a,b in zip(v,w))):
            return False
    return True


def stable_float(n):
    # Collapse only binary roundoff, retaining fractional manufacturing values.
    for digits in range(16):
        candidate=round(n,digits)
        if abs(candidate-n)<=8*ulp(n):
            return Decimal(str(candidate))
    return Decimal(str(n))


def displayed(value):
    return format(value.normalize(),'f').replace('.',',')


@measured('reconciliere_debitare_profile')
def reconcile_profile_cuts(report,native):
    xml=native.get('profile_cut_xml')
    captured=report.get('native_profile_cut')
    if xml is None or captured is None:
        return
    inv={str(o['uid']):o for o in report.get('_panel_inventory',{}).get('objects',[])}
    geometry={str(p['uid']):p for p in report.get('profile_geometry',[])}
    # References are joined by UID and corroborated against the native inventory.
    evidence={}
    audit=[]
    repeats=Counter(str(p['uid']) for p in captured)
    groups=defaultdict(list)
    for p in captured:
        uid=str(p['uid'])
        o=inv.get(uid,{})
        if (repeats[uid]!=1 or not o or o.get('protected_ancestor') or o.get('native_type')!=p['type']
                or o.get('designation','').strip()!=p['mark'] or o.get('material','')!=p['material_raw']):
            audit.append(dict(uid=p['uid'],status='unresolved',reason='invalid_or_protected_uid'))
            continue
        evidence[uid]=p
        groups[p['type'],p['mark'],p['article']].append(p)

    xml_articles=set(native.get('profile_cut_material_articles',())) | {r['article'] for r in xml}
    additions=[]
    used=set()
    outcomes={}
    for key,instances in groups.items():
        kind,mark,article=key
        xml_kind='Профиль' if kind=='extrusion' else 'Контур по траектории'
        rows=[r for r in xml if r['kind']==xml_kind and r['mark']==mark and r['article']==article]
        possible=[r for r in xml if (mark and r['mark']==mark) or
                  (article and r['article']==article)]
        reasons=None
        if rows:
            if (len(rows)!=1 or not mark or not article or rows[0]['count']!=len(instances)
                    or rows[0]['protected'] or not rows[0]['part']):
                reasons='ambiguous_xml_capacity_or_scope'
            else:
                row=rows[0]
                length=length_for_xml(row)
                if kind=='trajectory':
                    if (row['extras'] or row['unit']!='m' or not row['material_id'] or not row['material'] or
                        not all(same_as_xml(p.get('real_length_mm'),length) for p in instances) or
                        not equivalent_trajectory_meshes([geometry.get(str(p['uid']),{}) for p in instances])):
                        reasons='trajectory_length_or_identity_not_confirmed'
                    else:
                        additions.append((article,row['material']+' — curbă, lungime BAZIS',length,len(instances)))
                elif length is None:
                    reasons='xml_length_not_comparable'
                if reasons is None:
                    used.add(row['path'])
                    for p in instances:
                        raw=p.get('real_length_mm') if kind=='trajectory' else (
                            abs(p['thickness_mm']) if type(p.get('thickness_mm')) in (int,float) else None)
                        outcomes[str(p['uid'])]=dict(uid=p['uid'],status='xml',path=row['path'],
                            length_mm=str(length),native_comparison_mm=raw,native_matches_xml=same_as_xml(raw,length),
                            length_semantics='bazis_reported_prebend_unproven' if kind=='trajectory' else 'xml_piece')
        elif possible or article in xml_articles:
            reasons='possible_xml_overlap'
        elif kind!='extrusion':
            reasons='no_confirmed_xml_trajectory'
        else:
            buckets=[]
            for p in instances:
                uid=str(p['uid'])
                raw=p.get('thickness_mm')
                length=abs(raw) if type(raw) in (int,float) else None
                shape=geometric_evidence(geometry.get(uid,{}))
                if (not article or not p['material'] or not positive_number(length) or p.get('clip_plane_count')!=0
                        or p.get('terminal_operation') is not False or not shape
                        or abs(shape[0]-length)>shape[2]):
                    outcomes[uid]=dict(uid=p['uid'],status='unresolved',reason='extrusion_length_or_ends_not_confirmed')
                    continue
                nominal=stable_float(length)
                bucket=next((g for g in buckets if mark and g[0]==nominal and g[1]==p['material']
                    and shape[3](shape[1],g[2][1],max(shape[2],g[2][2]))),None)
                if bucket is None:
                    bucket=[nominal,p['material'],shape,[]]
                    buckets.append(bucket)
                bucket[3].append(uid)
                outcomes[uid]=dict(uid=p['uid'],status='native',length_mm=str(nominal),
                                   thickness_mm=p['thickness_mm'],length_semantics='uncut_extrusion')
            additions.extend((article,material,numeric,len(uids)) for numeric,material,_,uids in buckets)
        if reasons:
            for p in instances:
                outcomes[str(p['uid'])]=dict(uid=p['uid'],status='unresolved',reason=reasons)

    audit.extend(outcomes[str(p['uid'])] for p in evidence.values())
    outstanding={str(row['uid']) for row in audit}
    protected_groups=defaultdict(list)
    for uid,o in inv.items():
        if o.get('native_type') not in ('extrusion','trajectory'):
            continue
        if o.get('protected_ancestor'):
            article=o.get('material','').partition('\r')[2].strip()
            protected_groups[(o.get('designation','').strip(),article)].append(o)
        elif uid not in outstanding:
            audit.append(dict(uid=o['uid'],status='unresolved',reason='native_cut_evidence_missing'))
    for (mark,article),instances in protected_groups.items():
        slots=[r for r in xml if r['path'] not in used and r['kind']=='Профиль'
               and r['mark']==mark and r['article']==article and mark and article]
        allocation=None
        if len(slots)==1 and slots[0]['count']==len(instances) and length_for_xml(slots[0]) is not None and not slots[0]['extras']:
            allocation=slots[0]
            used.add(allocation['path'])
        for o in instances:
            outcome=dict(uid=o['uid'],status='protected_xml' if allocation else 'protected',
                         protected_ancestor=o['protected_ancestor'],reason='no_native_supplement')
            if allocation:
                outcome.update(path=allocation['path'],length_mm=str(length_for_xml(allocation)))
            audit.append(outcome)
    for result in audit:
        item=inv.get(str(result['uid']))
        if item:
            result['inventory_path']=item['path']
            result['mark']=item.get('designation')
            result['material_raw']=item.get('material')
    rows=[list(row) for row in native['profiles']]
    for article,material,length,count in sorted(additions,key=lambda a:(a[0].casefold(),a[2])):
        rows.append([str(len(rows)+1),article,material,displayed(length),str(count)])
    native['profiles']=rows
    native['physical_profiles']=sum(int(row[-1]) for row in rows)
    native['profile_cut_reconciliation']=dict(instances=audit,
        unallocated_xml=[dict(path=r['path'],mark=r['mark'],count=r['count'],protected=r['protected'])
                         for r in xml if r['path'] not in used],
        profile_rows=len(rows),physical_profiles=native['physical_profiles'])
