"""Semantic dimension chains for the assembly sheet F03."""
from collections import defaultdict
from math import ceil, fsum, ulp

from reportlab.lib.units import mm
from reportlab.pdfbase.pdfmetrics import getAscentDescent, stringWidth

from wf.capture import dot
from wf.cote_primitives import AnnotationLayout, dimension_label
from wf.dimensioning import declared_references, extrema, structural_references

DIM_FONT = 5.5
MODULE_FONT = 6
WORLD = ((1,0,0),(0,1,0),(0,0,1))
LEVELS = ('constructive','module','modular','mount_level','overall')
SOURCE = {
    'dimension_annotations.AnnotationLayout':
        '763e692496d3659699dfb1c4aeaec78cf86d913edf6d7b28aa39369897ec2373',
    'cote_primitives.AnnotationLayout+dimension_label':
        '16bc194e9d41193ce8379bd897f8a6a407b919c3f663e02b491b0f2bada7ab8b',
    'model_views.visible_dimension_chain+view_layout (adapted; native station precedence)':
        'f3762d8d7bdf94433d81db4b5ac12bf2638f1390bbc5836c36f18632ed6d6b0c',
    'dimension_page_layout.dimension_envelope+fit_view_regions (adapted)':
        '844e634b01f012e6f450f40614c17f1174bf19b8e597d12e07d46b01efe475fe',
}


def label_mm(value):
    text=f'{value:.2f}'.rstrip('0').rstrip('.')
    return '0' if text=='-0' else text.replace('.',',')


def common_scale(feasible):
    denominator=1/feasible
    for standard in (1,2,5,10,20,25,50,100,200,500,1000):
        if denominator<=standard<=denominator*1.08:
            return 1/standard
    return 1000/ceil(denominator*1000)


def coordinate(point):
    return point['value']


def connected(a,b):
    # Bound floating error of two native/projected endpoints. Preserve both witnesses.
    magnitude=max(map(abs,(*a['point'],*b['point'])))
    return abs(coordinate(a)-coordinate(b))<=8*ulp(magnitude)


def disjoint(a,b):
    return coordinate(a[1])<=coordinate(b[0]) or connected(a[1],b[0])


def overlap(a,b):
    return not disjoint(a,b) and not disjoint(b,a)


def sides_for_groups(groups):
    limits={uid:tuple(extrema(g['members'],axis) for axis in WORLD) for uid,g in groups.items()}
    roots=[uid for uid,g in groups.items() if not g['parent']]
    sides={}
    for uid in roots:
        x,y,z=limits[uid]
        below=[other for other in roots if other!=uid and overlap(x,limits[other][0])
               and overlap(z,limits[other][2]) and disjoint(limits[other][1],y)
               and coordinate(limits[other][1][0])<coordinate(y[0])]
        sides[uid]=('above',dict(reason='separate higher envelope',compared_with=below)) if below else (
            'below',dict(reason='no lower overlapping assembly proven'))
    for uid in limits:
        if uid in sides:
            continue
        parent=groups[uid]['parent']
        while parent and parent not in sides:
            parent=groups[parent]['parent']
        if parent:
            sides[uid]=(sides[parent][0],dict(reason='inside parent volume',inherited_from=parent))
    return limits,sides


def organize(rows):
    """Build ordered, maximal non-overlapping chains without filling unknown gaps."""
    lanes=[]
    for row in sorted(rows,key=lambda r:tuple(map(coordinate,r['endpoints']))):
        pair=row['endpoints']
        lane=next((lane for lane in lanes if connected(lane[-1]['endpoints'][1],pair[0])),None)
        if lane is None:
            lane=[]
            lanes.append(lane)
        lane.append(row)
    return lanes


def plan(geometry,grouping,basis,view,physical_envelope=False):
    groups,unassigned=grouping
    all_members=[(geometry.uids[k],edges,geometry.edge_indexes[k]) for k,_,_,edges in geometry]
    structural=[m for m,(_,role,_,_) in zip(all_members,geometry)
                if role in ('panel','profile','solid')] or all_members
    bounds=[extrema(all_members,axis) for axis in basis]
    structure=[extrema(structural,axis) for axis in basis]
    origin=extrema(structural,WORLD[1])[0]
    limits,sides=sides_for_groups(groups)
    roots=[uid for uid,g in groups.items() if not g['parent']]
    rows=defaultdict(list)
    redundant=[]
    deferred=[]
    seen={}

    def add(uid,axis,pair,level,role,label='',mandatory=False,side=None,datum=None,provenance=None):
        value=coordinate(pair[1])-coordinate(pair[0])
        if value<=0 or connected(*pair):
            return
        if side is None:
            side='left' if axis else 'below'
        row=dict(scope=uid,endpoints=pair,value_mm=value,display=label_mm(value),
                 display_precision='0.01 mm display; unrounded native witnesses retained',
                 axis=axis,view=view,role=role,level=level,parent=groups.get(uid,{}).get('parent'),
                 label=label,priority='mandatory' if mandatory else 'useful',side=side,
                 side_evidence=provenance or dict(reason='primary view of axis'),origin=datum)
        semantic='ordinate' if datum else role
        token=(axis,semantic,tuple(p['uid'] for p in pair))
        equivalent=next((r for r in seen.get(token,()) if
                          all(connected(a,b) for a,b in zip(pair,r['endpoints']))),None)
        if equivalent and not label:
            redundant.append(dict(row,reason='same witnesses and dimensional purpose',represented_by=equivalent['scope']))
            return
        seen.setdefault(token,[]).append(row)
        rows[axis,side,level,row['parent']].append(row)

    overall_axes={'front':(0,1),'top':(1,),'left':(),'right':()}
    for axis in overall_axes[view]:
        add('assembly',axis,(bounds if physical_envelope else structure)[axis],
            'overall','envelope',mandatory=True)

    direct=defaultdict(list)
    for uid,g in groups.items():
        direct[g['parent']].append(uid)
    if view=='front':
        # Only distinct sibling envelopes establish module stations. A nested carrier
        # superimposed on all peers is an internal component, not a division of frontage.
        selected={None:roots}
        for parent in roots:
            children=direct[parent]
            selected[parent]=[uid for uid in children if any(uid!=other and
                not overlap(limits[uid][0],limits[other][0]) for other in children)]
        for parent,uids in selected.items():
            peers=defaultdict(list)
            for uid in uids:
                x,y,z=limits[uid]
                side,reason=sides[uid]
                g=groups[uid]
                name=g.get('name') or g.get('designation') or ''
                overall=next((r for r in rows.get((0,'below','overall',None),())
                              if not r['label'] and all(connected(a,b) for a,b in zip(x,r['endpoints']))),None)
                if parent is None and len(roots)==1 and side=='below' and overall:
                    overall.update(label=name,label_scope=uid,side_evidence=reason)
                    redundant.append(dict(scope=uid,endpoints=x,role='assembly_width',
                                          reason='same frontage interval; label attached to overall dimension'))
                else:
                    add(uid,0,x,'module' if parent else 'modular','module_width' if parent else 'assembly_width',
                        name,True,side,provenance=reason)
                peers[side].append(uid)
                if parent is None:
                    if not all(connected(a,b) for a,b in zip(y,bounds[1])):
                        add(uid,1,y,'modular','assembly_height',mandatory=True)
                    datum=dict(origin,value=coordinate(origin))
                    if side=='above' or (coordinate(y[0])>coordinate(datum) and not connected(y[0],datum)):
                        supported=any(other!=uid and connected(limits[other][1][1],y[0])
                                      and overlap(x,limits[other][0]) and overlap(z,limits[other][2]) for other in roots)
                        if not supported:
                            add('assembly_base:'+uid,1,(datum,y[0]),'mount_level','underside_elevation',
                                mandatory=True,side='right',datum='G0',provenance=reason)
            if parent is None:
                for side,items in peers.items():
                    items.sort(key=lambda uid:coordinate(limits[uid][0][0]))
                    for a,b in zip(items,items[1:]):
                        aa,bb=limits[a][0][1],limits[b][0][0]
                        if coordinate(aa)<coordinate(bb) and not connected(aa,bb) and not any(
                                c not in (a,b) and overlap((aa,bb),limits[c][0]) for c in items):
                            add('separation:'+a+':'+b,0,(aa,bb),'modular','assembly_separation',
                                mandatory=True,side=side)
    if view=='top':
        for uid in roots:
            pair=tuple(sorted((dict(p,value=dot(p['point'],basis[1])) for p in limits[uid][2]),key=coordinate))
            same_envelope=all(connected(a,b) for a,b in zip(pair,bounds[1]))
            if same_envelope:
                redundant.append(dict(scope=uid,endpoints=pair,role='assembly_depth',
                                      reason='assembly spans the physical depth already dimensioned'))
            elif len(roots)>1 or sides[uid][0]=='above':
                add(uid,1,pair,'modular','assembly_depth')
    detail_roles={'front':{'clear_upright_span','clear_shelf_spacing','height_to_first_supported_panel'},
                  'top':{'supported_panel_edge_offset'},'left':{'supported_panel_depth'},'right':set()}
    for uid in roots:
        candidates=list(structural_references(geometry,groups[uid]['members'],basis))
        for role,axis,pair in candidates:
            if role not in detail_roles[view]:
                continue
            if role=='clear_upright_span' and sum(r==role for r,_,_ in candidates)==1:
                continue
            if role=='supported_panel_depth' and all(connected(a,b) for a,b in zip(pair,bounds[axis])):
                continue
            # A stationary opening is useful, but a second chain of optional intersecting
            # offsets needs stronger mounting evidence.
            if role=='supported_panel_edge_offset':
                deferred.append(dict(scope=uid,role=role,endpoints=pair,priority='useful',
                                     reason='paired native edges; mounting setback not independently verified'))
                continue
            add(role+':'+uid,axis,pair,'constructive',role,
                side=sides[uid][0] if axis==0 and view=='front' else None)
    for row,axis,pair in declared_references(geometry,basis):
        add(row['purpose'],axis,pair,'mount_level' if row.get('origin') else 'constructive',
            row['purpose'],mandatory=True,datum=row.get('origin'))

    chains=[]
    rails={0:[],1:[]}
    for (axis,side,level,parent),items in sorted(rows.items(),key=lambda item:LEVELS.index(item[0][2])):
        organized=organize(items)
        # Disjoint chains can share a physical rail without implying adjacency.
        physical=[]
        for chain in organized:
            start,end=chain[0]['endpoints'][0],chain[-1]['endpoints'][1]
            extent=coordinate(end)-coordinate(start)
            total=fsum(r['value_mm'] for r in chain)
            if abs(extent-total)>16*max(1,len(chain))*ulp(max(map(abs,(*start['point'],*end['point'])))):
                raise ValueError('F03: lanț incompatibil cu stațiile native')
            chain_id=f'{view}:{len(chains)+1}'
            for row in chain:
                row['chain_id']=chain_id
            info=dict(id=chain_id,axis=axis,side=side,level=level,parent=parent,rows=chain,
                stations=[start,*[r['endpoints'][1] for r in chain]],extent_mm=extent,sum_mm=total,
                segments=[dict(start=r['endpoints'][0],end=r['endpoints'][1],modules=[r['scope']]) for r in chain])
            chains.append(info)
            rail=next((rail for rail in physical if disjoint(rail[-1]['endpoints'],(start,end))),None)
            if rail is None:
                rail=[]
                physical.append(rail)
            rail.extend(chain)
        rails[axis].extend(physical)
    return dict(rails=rails,chains=chains,bounds=bounds,structural_bounds=structure,origin=origin,
                deferred=deferred,redundant=redundant,unassigned=unassigned,view=view,
                reserve=measure_envelope(rails))


TEXT_PAD = 1.0     # mm between a dimension line and the text above/below it
LABEL_STEP = .6    # mm between two stacked name rows (> the 1.5 pt overlap clearance)
RAIL_GAP = 1.0     # mm between neighbouring rails


def text_metrics(font=None,label_font=None):
    """Ascent/descent in mm for dimension numbers and module names."""
    if font:
        a,d=getAscentDescent(font,DIM_FONT)
        la,ld=getAscentDescent(label_font or font,MODULE_FONT)
    else:
        a,d,la,ld=4.5,-1.3,4.7,-1.4
    return a/mm,-d/mm,la/mm,-ld/mm


def rail_metrics(rail,font=None,label_font=None):
    a,d,la,ld=text_metrics(font,label_font)
    label_rows=2 if any(r['label'] for r in rail) else 0
    return a+d+2.6, la+ld+1.35, label_rows


def named_rail(rail):
    """Horizontal rail with module names: name above the line, value below it."""
    return rail[0]['axis']==0 and any(r['label'] for r in rail)


def named_bands(rail,rows,font=None,label_font=None):
    """(toward drawing, away from drawing) band sizes in mm for a named rail."""
    a,d,la,ld=text_metrics(font,label_font)
    name=TEXT_PAD+rows*(la+ld)+(rows-1)*LABEL_STEP
    number=TEXT_PAD+a+d
    return (number,name) if rail[0]['side']=='above' else (name,number)


def measure_envelope(rails,font=None,label_font=None):
    sizes={'left':4.,'right':4.,'above':4.,'below':7.}
    for axis,lanes in rails.items():
        for rail in lanes:
            if named_rail(rail):
                sizes[rail[0]['side']]+=sum(named_bands(rail,2,font,label_font))+RAIL_GAP
                continue
            number,label,rows=rail_metrics(rail,font,label_font)
            sizes[rail[0]['side']]+=number+label*rows
    return tuple(sizes[k] for k in ('left','above','right','below'))


def arrange(plan,basis,place,box,font,py,label_font):
    ledger=AnnotationLayout((box.x*mm,py(box.top+box.height-4),
                             (box.x+box.width)*mm,py(box.top)))
    dimensions,labels,strokes,unplaced=[],[],[],list(plan['deferred'])
    (x0,y0),(x1,y1)=place((coordinate(plan['bounds'][0][0]),coordinate(plan['bounds'][1][1]))),place(
                         (coordinate(plan['bounds'][0][1]),coordinate(plan['bounds'][1][0])))
    edges={'above':y0,'below':y1,'left':x0,'right':x1}
    offsets=dict.fromkeys(edges,1.3)
    inward={'above':-1,'below':1,'left':-1,'right':1}

    def position(p,axis):
        return place(tuple(dot(p['point'],v) for v in basis))[axis]

    def box_for(text,x,y,face,size,vertical=False):
        a,d=getAscentDescent(face,size)
        half=stringWidth(text,face,size)/2
        xx,yy=x*mm,py(y)
        return (xx-a,yy-half,xx-d,yy+half) if vertical else (xx-half,yy+d,xx+half,yy+a)

    asc,desc,lasc,ldesc=text_metrics(font,label_font)

    def names_collide(rail):
        # A second name row is used only when names on one rail would touch.
        spans=[]
        for row in rail:
            if row['label']:
                a,b=sorted(position(p,0) for p in row['endpoints'])
                half=stringWidth(row['label'],label_font,MODULE_FONT)/mm/2
                spans.append(((a+b)/2-half,(a+b)/2+half))
        spans.sort()
        return any(nxt[0]<prev[1]+1.5 for prev,nxt in zip(spans,spans[1:]))

    for axis,lanes in plan['rails'].items():
        for rail in lanes:
            number,label_gap,label_rows=rail_metrics(rail,font,label_font)
            side=rail[0]['side']
            sign=inward[side]
            named=named_rail(rail)
            if named:
                label_rows=2 if names_collide(rail) else 1
                toward,away=named_bands(rail,label_rows,font,label_font)
                line=edges[side]+sign*(offsets[side]+toward)
                offsets[side]+=toward+away+RAIL_GAP
            else:
                line=edges[side]+sign*offsets[side]
                offsets[side]+=number+label_gap*label_rows
            checkpoint=None
            blocked_chain=None
            for index,row in enumerate(rail):
                key=row['chain_id']
                if key==blocked_chain:
                    continue
                if index==0 or rail[index-1]['chain_id']!=key:
                    checkpoint=(index,len(ledger.boxes),len(dimensions),len(labels),len(strokes))
                a,b=sorted(position(p,axis) for p in row['endpoints'])
                center=(a+b)/2
                if named:
                    # Value under the line: its top sits TEXT_PAD below the line.
                    n=(center,line+TEXT_PAD+asc)
                else:
                    n=(line+sign*1.55,center) if axis else (center,line+sign*1.65)
                r=box_for(row['display'],*n,font,DIM_FONT,bool(axis))
                reason=None
                tag=None
                if not ledger.fits(r):
                    reason='numeric text overlaps another annotation or view boundary'
                elif row['label']:
                    for lane in range(label_rows):
                        if named:
                            # Name over the line: its bottom sits TEXT_PAD above the line.
                            at=(center,line-TEXT_PAD-ldesc-lane*(lasc+ldesc+LABEL_STEP))
                        else:
                            at=(center,line+sign*(number+.2+lane*label_gap))
                        tagbox=box_for(row['label'],*at,label_font,MODULE_FONT)
                        if ledger.fits(tagbox) and not ledger.overlaps(tagbox,r):
                            tag=(at,tagbox)
                            break
                    if tag is None:
                        reason='associated label does not fit on the chain band'
                if reason:
                    begin,rstart,dstart,lstart,sstart=checkpoint
                    for member in rail[begin:]:
                        if member['chain_id']!=key:
                            break
                        unplaced.append(dict(member,reason=reason,lane_mm=line,
                                             blocked_by_scope=row['scope']))
                    del ledger.boxes[rstart:]
                    del dimensions[dstart:]
                    del labels[lstart:]
                    del strokes[sstart:]
                    blocked_chain=key
                    continue
                ledger.reserve(r)
                dimensions.append(dict(row,lane_mm=line,text_position=n,text_box=r))
                if tag:
                    ledger.reserve(tag[1])
                    labels.append(dict(uid=row.get('label_scope',row['scope']),label=row['label'],position=tag[0],
                                       text_box=tag[1],lane_mm=line,side=side,chain_id=key))
                rail_points=((line,a),(line,b)) if axis else ((a,line),(b,line))
                strokes.append(('rail',*rail_points))
                for v in (a,b):
                    x,y=(line,v) if axis else (v,line)
                    witness=(edges[side],v) if axis else (v,edges[side])
                    strokes.append(('witness',witness,(x,y)))
                    strokes.append(('tick',(x-.45,y+.45),(x+.45,y-.45)))
    return dimensions,labels,strokes,unplaced,ledger.boxes


def draw_strokes(canvas,strokes,obstacles,py):
    """Use the Cote line/obstacle test for witness gaps at occupied text boxes."""
    seen=set()
    for kind,a,b in strokes:
        p=(a[0]*mm,py(a[1]))
        q=(b[0]*mm,py(b[1]))
        key=(kind,*sorted((p,q)))
        if key in seen:
            continue
        seen.add(key)
        canvas.setStrokeGray(136/255 if kind=='witness' else 85/255)
        canvas.setLineWidth((.08 if kind=='witness' else .10)*mm)
        if kind!='witness':
            canvas.line(*p,*q)
            continue
        axis=0 if p[1]==q[1] else 1
        lo,hi=sorted((p[axis],q[axis]))
        gaps=sorted((r[axis]-.55,r[2+axis]+.55) for r in obstacles
                    if AnnotationLayout.stroke_hits_box(p,q,r,padding=.55))
        for u,v in gaps+[(hi,hi)]:
            if u>lo:
                a1,b1=list(p),list(p)
                a1[axis],b1[axis]=lo,min(u,hi)
                canvas.line(*a1,*b1)
            lo=max(lo,v)
            if lo>=hi:
                break


def annotate(canvas,plan,basis,segments,place,box,font,py,label_font=None,*,dry=False):
    label_font=label_font or font
    dimensions,labels,strokes,unplaced,obstacles=arrange(plan,basis,place,box,font,py,label_font)
    if not dry:
        canvas.saveState()
        draw_strokes(canvas,strokes,obstacles,py)
        canvas.setFillGray(85/255)
        for row in dimensions:
            x,y=row['text_position']
            canvas.saveState()
            canvas.setFont(font,DIM_FONT)
            canvas.translate(x*mm,py(y))
            if row['axis']:
                canvas.rotate(90)
            dimension_label(canvas,0,0,row['display'],())
            canvas.restoreState()
        canvas.setFont(label_font,MODULE_FONT)
        for tag in labels:
            dimension_label(canvas,tag['position'][0]*mm,py(tag['position'][1]),tag['label'],())
        canvas.restoreState()
    return dict(dimensions=dimensions,labels=labels,deferred=unplaced,redundancies=plan['redundant'],
                chains=plan['chains'],geometric_origin=plan['origin'],structural_bounds=plan['structural_bounds'],
                physical_bounds=plan['bounds'],reserve_mm=plan['reserve'],unassigned=plan['unassigned'],
                transferred_sources=SOURCE)
