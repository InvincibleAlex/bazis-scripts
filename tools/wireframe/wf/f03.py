"""F03 native dimensions, paper envelopes and exterior rails."""
from collections import defaultdict
from math import ceil, fsum, ulp
from reportlab.lib.units import mm
from reportlab.pdfbase.pdfmetrics import stringWidth

from wf.capture import dot
from wf.cote_primitives import AnnotationLayout
from wf.dimensioning import extrema, structural_references, declared_references

DIM_FONT = 5.5
MODULE_FONT = 6
PITCH = 3.6
FRONT_PITCH = 5.5


def label_mm(value):
    text=f'{value:.2f}'.rstrip('0').rstrip('.')
    return '0' if text=='-0' else text


def common_scale(feasible):
    denominator = 1 / feasible
    for standard in (1, 2, 5, 10, 20, 25, 50, 100, 200, 500, 1000):
        if denominator <= standard <= denominator * 1.08:
            return 1 / standard
    return 1000 / ceil(denominator * 1000)


def plan(geometry, grouping, basis, view, physical_envelope=False):
    groups, unassigned = grouping
    native = [(geometry.uids[k], edges, geometry.edge_indexes[k]) for k,_,_,edges in geometry]
    roots = {uid:g for uid,g in groups.items() if g['parent'] is None}
    world=((1,0,0),(0,1,0),(0,0,1))
    root_bounds={uid:[extrema(g['members'],axis) for axis in world] for uid,g in roots.items()}
    labels={uid:(g,0) for uid,g in roots.items()}
    child_spans={}
    front_axis=(1,0,0)
    for uid,g in groups.items():
        if g['parent'] in roots:
            child_spans[uid]=extrema(g['members'],front_axis)
    for uid,g in groups.items():
        if g['parent'] not in roots:
            continue
        parent=roots[g['parent']]
        low,high=[p['value'] for p in child_spans[uid]]
        has_neighbor=any(other!=uid and groups[other]['parent']==g['parent'] and
                         (pair[1]['value']<=low or high<=pair[0]['value'])
                         for other,pair in child_spans.items())
        if has_neighbor and {m[0] for m in g['members']}!={m[0] for m in parent['members']}:
            labels[uid]=g,1
    ranges = {uid:[extrema(g['members'], axis) for axis in basis] for uid,(g,_) in labels.items()}
    geometric = [entry for entry, (_,role,_,_) in zip(native,geometry) if role in ('panel','profile','solid')]
    bounds = [extrema(geometric or native, axis) for axis in basis]
    drawing_bounds = [extrema(native, axis) for axis in basis]
    origin = extrema(geometric or native, (0,1,0),(-1,0,0))[0]
    items, redundant, candidates = [], [], []
    seen = defaultdict(list)
    # Compare at one representable step of the native witness coordinates.
    # Printed precision and real gaps play no role in this comparison.
    def same_span(a,b):
        return all(abs(p['value']-q['value'])<=ulp(max(map(abs,(*p['point'],*q['point']))))
                   for p,q in zip(a,b))
    def add(scope, axis, pair, level, mandatory=False, datum=None):
        lo,hi=(p['value'] for p in pair)
        display=label_mm(hi-lo)
        if hi<=lo:
            return
        row=dict(scope=scope,axis=axis,endpoints=pair,value_mm=hi-lo,display=display,level=level,
                 priority='mandatory' if mandatory else 'useful',origin=datum,
                 display_precision='up_to_0.01_mm; raw native endpoints retained')
        key=(axis,datum)
        for previous in seen[key]:
            comparable=(previous['level']=='overall' and level in ('modular','constructive')
                        or previous['level']==level=='constructive' and
                        (previous['scope']==scope or scope.startswith('supported_panel_depth:')
                         and previous['scope'].startswith('supported_panel_depth:'))
                        or previous['level']=='modular' and level=='module' and scope in groups
                        and groups[scope]['parent']==previous['scope']
                        or previous['level']==level and level in ('module','modular')
                        and (basis[axis]!=(1,0,0)) and scope in groups
                        and previous['scope'] in groups
                        and groups[scope]['parent']==groups[previous['scope']]['parent'])
            precision_only=(display==previous['display'] and all(
                label_mm(p['value'])==label_mm(q['value'])
                for p,q in zip(pair,previous['endpoints'])))
            if comparable and (same_span(pair,previous['endpoints']) or precision_only):
                redundant.append(dict(row,represented_by=previous['scope'],
                    reason='same_projected_interval_at_sheet_resolution',residuals_mm=[
                        p['value']-q['value'] for p,q in zip(pair,previous['endpoints'])]))
                return
        seen[key].append(row)
        items.append(row)
    for axis,pair in enumerate(drawing_bounds if physical_envelope else bounds):
        add('assembly',axis,pair,'overall',True)
    for uid, span in ranges.items():
        if uid not in roots:
            continue
        for axis,pair in enumerate(span):
            primary = 'front' if basis[axis][2]==0 else 'top'
            if view!=primary:
                redundant.append(dict(scope=uid,axis=axis,endpoints=pair,level='modular',
                                      represented_in=primary,reason='same_native_axis_and_module'))
                continue
            if view=='front' and axis==0:
                lo,hi=[p['value'] for p in pair]
                covered=[other for other in roots if other!=uid and
                         max(lo,ranges[other][0][0]['value'])<min(hi,ranges[other][0][1]['value'])]
                intervals=sorted((ranges[o][0][0]['value'],ranges[o][0][1]['value']) for o in covered)
                reach=lo
                for start,end in intervals:
                    if start>reach and label_mm(start)!=label_mm(reach):
                        break
                    reach=max(reach,end)
                if len(covered)>1 and reach>=hi:
                    candidates.append(dict(scope=uid,axis=axis,endpoints=pair,priority='useful',
                        reason='ansamblu suprapus în proiecție peste mai multe module; lățime secundară'))
                    continue
            add(uid,axis,pair,'modular',True)
            if view=='front' and basis[axis]==(0,1,0) and len(roots)>1:
                datum=dict(origin,value=dot(origin['point'],basis[axis]))
                hull=root_bounds[uid]
                supported=any(other!=uid and label_mm(other_hull[1][1]['value'])==label_mm(pair[0]['value'])
                    and all(max(hull[j][0]['value'],other_hull[j][0]['value'])<
                            min(hull[j][1]['value'],other_hull[j][1]['value']) for j in (0,2))
                    for other,other_hull in root_bounds.items())
                if not supported and pair[0]['value']>datum['value'] and label_mm(pair[0]['value']-datum['value'])!='0':
                    add('assembly_base:'+uid,axis,(datum,pair[0]),'mount_level',True,datum='G0')
    dimensions_by_level=defaultdict(list)
    for uid,(g,depth) in labels.items():
        for axis,pair in enumerate(ranges[uid]):
            if view==('front' if basis[axis][2]==0 else 'top'):
                dimensions_by_level[g['parent'],axis].append((uid,pair))
    chains=[]
    for (parent,axis),entries in dimensions_by_level.items():
        ordered=sorted((dict(scope=uid,endpoints=pair) for uid,pair in entries),
                       key=lambda row:row['endpoints'][0]['value'])
        if not ordered:
            continue
        stations={p['value']:p for row in ordered for p in row['endpoints']}
        for point in ranges[parent][axis] if parent else bounds[axis]:
            stations.setdefault(point['value'],point)
        points=sorted(stations)
        spans=list(zip(points,points[1:]))
        total=fsum(b-a for a,b in spans)
        extent=points[-1]-points[0]
        if abs(total-extent)>ulp(extent):
            raise ValueError('Lanț F03 fără închidere numerică')
        spans_report=[]
        for a,b in spans:
            owners=[row['scope'] for row in ordered
                    if row['endpoints'][0]['value']<=a and row['endpoints'][1]['value']>=b]
            spans_report.append(dict(start=stations[a],end=stations[b],modules=owners))
            if not owners and label_mm(b-a)!='0':
                before=[r for r in ordered if r['endpoints'][1]['value']==a]
                after=[r for r in ordered if r['endpoints'][0]['value']==b]
                if len(before)==len(after)==1:
                    add('separation:'+before[0]['scope']+':'+after[0]['scope'],axis,
                        (stations[a],stations[b]),'module' if parent else 'modular',mandatory=not parent)
                else:
                    candidates.append(dict(scope='module_gap',axis=axis,endpoints=(stations[a],stations[b]),
                        priority='useful',reason='interval proiectat fără două repere de ansamblu determinate'))
        chains.append(dict(axis=axis,parent=parent,extent_mm=extent,sum_mm=total,segments=spans_report))
        if parent:
            for row in ordered:
                add(row['scope'],axis,row['endpoints'],'module')
    for uid,group in roots.items():
        families=defaultdict(list)
        for role,axis,pair in structural_references(geometry,group['members'],basis):
            if role in ('clear_shelf_spacing','clear_upright_span','height_to_first_supported_panel',
                        'supported_panel_edge_offset','supported_panel_depth','shelf_from_module_base'):
                families[role,axis].append(pair)
        for (role,axis),pairs in families.items():
            if role=='height_to_first_supported_panel':
                pairs=[min(pairs,key=lambda p:p[1]['value'])]
            for pair in pairs:
                if basis[axis]==(0,1,0) and view in ('left','right') and role in (
                        'height_to_first_supported_panel','clear_shelf_spacing'):
                    redundant.append(dict(scope=role+':'+uid,axis=axis,endpoints=pair,
                                          level='constructive',represented_in='front',
                                          reason='aceleași repere verticale ale ansamblului'))
                    continue
                if role=='supported_panel_edge_offset':
                    candidates.append(dict(scope=role+':'+uid,axis=axis,endpoints=pair,priority='useful',
                                           reason='diferență de muchii disponibilă; retragere de montaj neconfirmată'))
                    continue
                if role=='shelf_from_module_base':
                    continue
                if role=='supported_panel_depth' and view not in ('left','right'):
                    continue
                if role=='clear_upright_span' and view=='top':
                    redundant.append(dict(scope=role+':'+uid,axis=axis,endpoints=pair,
                                          level='constructive',represented_in='front',
                                          reason='aceleași repere orizontale de compartimentare'))
                    continue
                if role=='clear_upright_span' and len(pairs)==1 and view=='front':
                    candidates.append(dict(scope=role+':'+uid,axis=axis,endpoints=pair,priority='useful',
                        reason='un singur gol interior; fără dovadă că lățimea este reper de montaj'))
                    continue
                if role=='supported_panel_depth' and view=='right':
                    redundant.append(dict(scope=role+':'+uid,axis=axis,endpoints=pair,level='constructive',
                                          represented_in='left',reason='aceleași repere native în proiecție opusă'))
                    continue
                add(role+':'+uid,axis,pair,'constructive')
        if view in ('front','top'):
            for axis in (0,1):
                relevant=[pair[1] for (role,i),pairs in families.items() if i==axis and role in
                          ('shelf_from_module_base',) for pair in pairs]
                datum=dict(origin,value=dot(origin['point'],basis[axis]))
                targets=[p for p in relevant if p['value']>datum['value']]
                for target in ([max(targets,key=lambda p:p['value'])] if targets else []):
                    add(uid,axis,(datum,target),'cumulative',datum='G0')
    for row,axis,pair in declared_references(geometry,basis):
        add(row['purpose'],axis,pair,row['level'],True,row.get('origin'))
    rails={0:[],1:[]}
    deferred=list(candidates)
    for axis, stack in rails.items():
        for level in ('constructive','installation','module','modular','relative_position','cumulative','mount_level','overall'):
            lanes=[]
            for row in sorted((r for r in items if r['axis']==axis and r['level']==level),
                              key=lambda r:(r['endpoints'][0]['value'],r['endpoints'][1]['value'])):
                a,b=[p['value'] for p in row['endpoints']]
                lane=next((r for r in lanes if r[-1]['endpoints'][1]['value']<=a or
                           label_mm(r[-1]['endpoints'][1]['value'])==label_mm(a)),None)
                if level=='cumulative' and row['origin']=='G0':
                    lane=next((r for r in lanes if r[0]['origin']=='G0'),lane)
                if lane is None:
                    if row['priority']=='useful' and len(lanes)>= (2 if level=='constructive' else 1):
                        deferred.append(dict(row,reason='intervale utile suprapuse pe șinele disponibile'))
                        continue
                    lane=[]
                    lanes.append(lane)
                lane.append(row)
            stack.extend(lanes)
    placement={}
    counts={}
    for axis,lanes in rails.items():
        counts[axis]=[0,0]
        for lane_index,lane in enumerate(lanes):
            level=lane[0]['level']
            bank=int(axis==1 and level=='mount_level' or
                     len(lanes)>4 and level in ('constructive','installation')
                     and counts[axis][0]>counts[axis][1])
            index=counts[axis][bank]
            placement[axis,lane_index]=(bank,index)
            counts[axis][bank]+=1
    (under,above),(before,after)=(counts[0],counts[1])
    pitch=FRONT_PITCH if view=='front' and roots else PITCH
    sides = (5+PITCH*before, 4+pitch*above, 4+PITCH*after,
             9+pitch*under+(5*(1+max((depth for _,depth in labels.values()),default=0)) if view=='front' and roots else 0))
    return dict(rails=rails,reserve=sides,bounds=drawing_bounds,structural_bounds=bounds,labels=labels,ranges=ranges,origin=origin,
                rail_placement=placement,redundant=redundant,deferred=deferred,unassigned=unassigned,
                chains=chains,view=view,horizontal_pitch=pitch)


def annotate(canvas, plan, basis, segments, place, box, font, py, label_font=None):
    page=AnnotationLayout((box.x*mm,py(box.top+box.height-4),(box.x+box.width)*mm,py(box.top)))
    xy=lambda p:(p[0]*mm,py(p[1]))
    point=lambda d:place(tuple(dot(d['point'],a) for a in basis))
    x,y=plan['bounds']
    left, top=place((x[0]['value'],y[1]['value']))
    right,bottom=place((x[1]['value'],y[0]['value']))
    dimensions, labels=[],[]
    deferred=list(plan['deferred'])
    crosses=set()
    canvas.saveState()
    canvas.setStrokeGray(.33)
    canvas.setFillGray(.20)
    canvas.setLineWidth(.10*mm)
    canvas.setFont(font,DIM_FONT)
    datum=plan['origin']
    cumulative=any(r['origin']=='G0' for lanes in plan['rails'].values() for lane in lanes for r in lane)
    for axis,lanes in plan['rails'].items():
        for i,lane in enumerate(lanes):
            bank,index=plan['rail_placement'][axis,i]
            edge=((left,right) if axis else (bottom,top))[bank]
            sign=(-1 if axis else 1)*(-1 if bank else 1)
            rail=edge+sign*(3.6+(PITCH if axis else plan['horizontal_pitch'])*index)
            origin_lane=lane[0]['origin']=='G0'
            if origin_lane:
                a=point(lane[0]['endpoints'][0])[axis]
                b=point(max(lane,key=lambda r:r['endpoints'][1]['value'])['endpoints'][1])[axis]
                p,q=(((rail,a),(rail,b)) if axis else ((a,rail),(b,rail)))
                canvas.line(*xy(p),*xy(q))
                ox,oy=xy((rail-1,a) if axis else (a,rail-.85))
                canvas.saveState()
                canvas.translate(ox,oy)
                if axis:
                    canvas.rotate(90)
                r=page.text_box(canvas,0,0,'0',True)
                if page.fits(r):
                    canvas.drawCentredString(0,0,'0')
                    page.reserve(r)
                else:
                    deferred.append(dict(scope='G0',axis=axis,priority='mandatory',
                                         reason='originea cumulativă nu încape pe șină'))
                canvas.restoreState()
            for row in lane:
                a,b=map(point,row['endpoints'])
                a,b=sorted((a[axis],b[axis]))
                text=(row['origin']+' · ' if row['origin'] and row['origin']!='G0' else '')+row['display']
                ordinate=row['level'] in ('cumulative','mount_level') and row['origin']=='G0'
                middle=point(row['endpoints'][1])[axis] if ordinate else (a+b)/2
                width=stringWidth(text,font,DIM_FONT)/mm
                # Retain the line for a short mandatory span and offset the number.
                along=middle
                if not ordinate and b-a<width+.9:
                    along=b+width/2+1
                if axis:
                    tx,ty=xy((rail-1,along))
                else:
                    tx,ty=xy((along,rail-.85))
                canvas.saveState()
                canvas.translate(tx,ty)
                if axis:
                    canvas.rotate(90)
                r=page.text_box(canvas,0,0,text,True)
                canvas.restoreState()
                unresolved = (row['level']=='constructive' and b-a<.48*2)
                if row['display']=='0' or unresolved or not page.fits(r):
                    deferred.append(dict(row,reason='span sub precizia de afișare' if row['display']=='0'
                                         else 'interval constructiv sub distanța dintre marcaje; semantica rostului rămâne deschisă' if unresolved
                                         else 'valoarea și marcajele depășesc intervalul liber al șinei'))
                    continue
                page.reserve(r)
                p,q=(((rail,a),(rail,b)) if axis else ((a,rail),(b,rail)))
                if not ordinate:
                    canvas.line(*xy(p),*xy(q))
                for v in (a,b):
                    marker=(axis,round(v,9),rail)
                    if marker in crosses:
                        continue
                    crosses.add(marker)
                    px,py_=(rail,v) if axis else (v,rail)
                    end=(edge+sign*.6,v) if axis else (v,edge+sign*.65)
                    canvas.setStrokeGray(.62)
                    canvas.line(*xy(end),*xy((px,py_)))
                    canvas.setStrokeGray(.33)
                    canvas.line(*xy((px-.48,py_+.48)),*xy((px+.48,py_-.48)))
                if along!=middle:
                    p,q=(((rail,b),(rail,along+width/2)) if axis else ((b,rail),(along+width/2,rail)))
                    canvas.line(*xy(p),*xy(q))
                canvas.saveState()
                canvas.translate(tx,ty)
                if axis:
                    canvas.rotate(90)
                canvas.drawCentredString(0,0,text)
                canvas.restoreState()
                dimensions.append(dict(row,lane_mm=rail))
    canvas.setFont(label_font or font,MODULE_FONT)
    envelopes={uid:(place((r[0][0]['value'],r[1][1]['value'])),place((r[0][1]['value'],r[1][0]['value'])))
               for uid,r in plan['ranges'].items()}
    frontal_roots=plan['labels'] if plan['view']=='front' else {}
    overall_rails=[row['lane_mm'] for row in dimensions if row['axis']==0 and row['level']=='overall']
    label_top=max([bottom,*overall_rails])+3
    for uid,(g,depth) in frontal_roots.items():
        name=' '.join((g['name'] or g['designation'] or '').split())
        if not name:
            continue
        (a,_),(c,_)=envelopes[uid]
        own=[row['lane_mm'] for row in dimensions if row['axis']==0 and row['scope']==uid]
        anchor=max(own) if own else None
        target=(anchor+(2.8 if anchor>=bottom else -2.8)) if anchor is not None else label_top+depth*5
        trial=(target,target+(1.1 if target>=bottom else -1.1),
               label_top+depth*5,top-4)
        for y in trial:
            px,py_=xy(((a+c)/2,y))
            r=page.text_box(canvas,px,py_,name,True)
            if r[1]<py(top) and r[3]>py(bottom):
                continue
            if not page.fits(r):
                continue
            if any(row['axis']==0 and r[1]<=py(row['lane_mm'])<=r[3]
                   and min(point(p)[0] for p in row['endpoints'])*mm<r[2]
                   and max(point(p)[0] for p in row['endpoints'])*mm>r[0]
                   for row in dimensions):
                continue
            canvas.setStrokeGray(.58)
            canvas.rect(r[0]-.6,r[1],r[2]-r[0]+1.2,r[3]-r[1],stroke=1,fill=0)
            canvas.drawCentredString(px,py_,name)
            page.reserve(r)
            labels.append(dict(uid=uid,label=name))
            break
        else:
            deferred.append(dict(scope=uid,label=name,priority='useful',reason='fără interval exterior exclusiv și liber'))
    canvas.restoreState()
    return dict(dimensions=dimensions,labels=labels,deferred=deferred,redundancies=plan['redundant'],
                geometric_origin=dict(id='G0',native=datum,visible=cumulative),
                structural_bounds=plan['structural_bounds'],
                physical_bounds=plan['bounds'],
                chains=plan['chains'],
                undimensioned_module_members=plan['unassigned'])
