"""F03 dimensions from native model-space vertices, with paper-space placement."""
from math import isfinite

from reportlab.lib.units import mm
from reportlab.pdfbase import pdfmetrics

from wf.capture import dot


def dimension_groups(geometry):
    """Keep every explicitly marked assembly and its nearest marked parent."""
    replay = (getattr(geometry, 'native_inventory', None) or {}).get('objects', ())
    rows = {str(row['uid']): row for row in replay if row.get('uid') is not None}
    live = {row['id']: row for row in geometry.inventory}
    groups = {}
    unassigned = []
    for key, role, _, edges in geometry:
        if role not in ('panel', 'profile', 'solid'):
            continue
        uid = geometry.uids[key]
        history = uid in rows
        index = rows if history else live
        parent = 'parent_uid' if history else 'parent'
        node = index[uid if history else key]
        owners = []
        visited = set()
        while node.get(parent) is not None:
            ancestor = str(node[parent])
            if ancestor in visited or ancestor not in index:
                owners.clear()
                break
            visited.add(ancestor)
            node = index[ancestor]
            if node.get('assembly_unit') is True and (
                    node.get('native_type') == 'assembly' if history else node['role'] == 'assembly'):
                owners.append(node)
        if not owners:
            unassigned.append(uid)
            continue
        identities = [str(node.get('uid') or node.get('id')) for node in owners]
        for level, owner in enumerate(owners):
            parent_id = identities[level+1] if level+1 < len(owners) else None
            group = groups.setdefault(identities[level], dict(uid=owner.get('uid'), name=owner.get('name'),
                                     designation=owner.get('designation'), parent=parent_id, members=[]))
            group['members'].append((uid, edges, geometry.edge_indexes[key]))
    return groups, unassigned


def extrema(members, axis, toward=None):
    def candidates():
        for uid, edges, references in members:
            for edge, (a, b) in zip(references, edges):
                for end, point in enumerate((a, b)):
                    yield dict(value=dot(point, axis), uid=uid, edge=edge, end=end, point=point)
    points = iter(candidates())
    low = high = next(points)
    def nearer(point, other):
        return toward is not None and dot(point['point'], toward) > dot(other['point'], toward)
    for point in points:
        if point['value'] < low['value'] or (point['value'] == low['value'] and nearer(point,low)):
            low = point
        if point['value'] > high['value'] or (point['value'] == high['value'] and nearer(point,high)):
            high = point
    return low, high


def intersects(segment, rect):
    """Closed segment/rectangle intersection, including oblique crossings."""
    (x, y), (u, v) = segment
    lo, hi = 0., 1.
    for start, delta, lower, upper in ((x, u-x, rect[0], rect[2]),
                                      (y, v-y, rect[1], rect[3])):
        if not delta:
            if not lower <= start <= upper:
                return False
            continue
        a, b = sorted(((lower-start)/delta, (upper-start)/delta))
        lo, hi = max(lo, a), min(hi, b)
        if lo > hi:
            return False
    return True


def declared_references(geometry, basis):
    """Interpret only explicit references to native edge endpoints."""
    rows = getattr(geometry,'f03_references',[])
    lookup = {geometry.uids[key]:(edges,geometry.edge_indexes[key])
              for key,_,_,edges in geometry}
    if not isinstance(rows,list):
        raise ValueError('Registru de montaj F03 invalid')

    def resolve(ref,axis):
        if not isinstance(ref,dict) or not isinstance(ref.get('uid'),str):
            raise ValueError('Reper nativ F03 invalid')
        uid=ref['uid']
        end=ref.get('end')
        if uid not in lookup or type(end) is not int or end not in (0,1):
            raise ValueError('Capăt al reperului F03 nedemonstrat')
        edges,refs=lookup[uid]
        indexes=[i for i,r in enumerate(refs) if r==ref.get('edge')]
        if len(indexes)!=1:
            raise ValueError('Muchie a reperului F03 nedemonstrată')
        point=edges[indexes[0]][end]
        return dict(uid=uid,edge=ref['edge'],end=end,point=point,value=dot(point,axis))

    for row in rows:
        if not isinstance(row,dict) or row.get('level') not in ('installation','cumulative'):
            raise ValueError('Nivel al reperului F03 invalid')
        index=row.get('axis')
        if type(index) is not int or index not in (0,1,2) or not isinstance(row.get('purpose'),str) or not row['purpose'].strip():
            raise ValueError('Axă sau rol de montaj F03 nedeclarat')
        origin=row.get('origin')
        if row['level']=='cumulative' and (not isinstance(origin,str) or not origin.strip()):
            raise ValueError('Origine cumulativă F03 nedeclarată')
        axis=tuple(int(i==index) for i in range(3))
        pair=[resolve(row.get(field),axis) for field in ('start','target')]
        if row['level']=='cumulative' and pair[1]['value']<=pair[0]['value']:
            raise ValueError('Reper cumulativ F03 în afara sensului declarat')
        for i,direction in enumerate(basis):
            if abs(direction[index])==1:
                projected=[dict(point,value=dot(point['point'],direction)) for point in pair]
                yield row,i,tuple(sorted(projected,key=lambda p:p['value']))


def structural_references(geometry, members, basis):
    """Recognize supported horizontal panels and clear spans in model axes."""
    axes=((1,0,0),(0,1,0),(0,0,1))
    uid_roles={geometry.uids[key]:role for key,role,_,_ in geometry}
    parts=[]
    for member in members:
        if uid_roles[member[0]] not in ('panel','profile'):
            continue
        limits=[extrema([member],axis) for axis in axes]
        spans=[b['value']-a['value'] for a,b in limits]
        parts.append((member,limits,spans))

    def low(part,axis): return part[1][axis][0]['value']
    def high(part,axis): return part[1][axis][1]['value']
    def overlap(a,b,axis):
        return max(low(a,axis),low(b,axis)) < min(high(a,axis),high(b,axis))

    boards=[p for p in parts if uid_roles[p[0][0]]=='panel' and 0<p[2][1]<min(p[2][0],p[2][2])]
    uprights=[p for p in parts if p[2][1]>max(p[2][0],p[2][2])]
    stacks={}
    for board in boards:
        supports=[p for p in uprights if overlap(p,board,2)
                  and high(p,1)>=low(board,1) and low(p,1)<low(board,1)
                  and low(p,0)<=high(board,0) and high(p,0)>=low(board,0)]
        if len(supports)<2 or max(low(p,0) for p in supports)<=min(high(p,0) for p in supports):
            continue
        signature=tuple(sorted(p[0][0] for p in supports))
        stacks.setdefault(signature,[]).append(board)
    keys=set()

    def emit(role,index,a,b):
        for i,direction in enumerate(basis):
            if abs(direction[index])!=1:
                continue
            points=tuple(sorted((dict(p,value=dot(p['point'],direction)) for p in (a,b)),key=lambda p:p['value']))
            token=(role,i,points[0]['value'],points[1]['value'])
            if token not in keys:
                keys.add(token)
                yield role,i,points

    for signature,stack in stacks.items():
        stack.sort(key=lambda p:low(p,1))
        supports=[p for p in uprights if p[0][0] in signature]
        foot=min((p[1][1][0] for p in supports),key=lambda p:p['value'])
        for board in stack:
            for axis,role in ((0,'supported_panel_width'),(2,'supported_panel_depth')):
                yield from emit(role,axis,*board[1][axis])
            if low(board,1)>foot['value']:
                yield from emit('shelf_from_module_base',1,foot,board[1][1][0])
        for a,b in zip(stack,stack[1:]):
            if overlap(a,b,0) and overlap(a,b,2) and high(a,1)<low(b,1):
                yield from emit('clear_shelf_spacing',1,a[1][1][1],b[1][1][0])
                for axis in (0,2):
                    for end in (0,1):
                        ab=a[1][axis][end]
                        bb=b[1][axis][end]
                        if ab['value']!=bb['value']:
                            yield from emit('supported_panel_edge_offset',axis,ab,bb)
        top_board=stack[-1]
        if all(high(p,1)<=high(top_board,1) for p in supports) and any(
                high(p,1)==low(top_board,1) for p in supports):
            yield from emit('upper_closing_panel_thickness',1,*top_board[1][1])
        supports.sort(key=lambda part:low(part,0))
        first,last=supports[0],supports[-1]
        if high(first,0)<low(last,0):
            yield from emit('clear_upright_span',0,first[1][0][1],last[1][0][0])
        base=stack[0]
        if foot['value']<low(base,1):
            yield from emit('height_to_first_supported_panel',1,foot,base[1][1][0])


def annotate(canvas, geometry, grouping, basis, segments, place, box, font, text_scale, py, view=None):
    groups, unassigned = grouping
    nominal = [(geometry.uids[key], edges, geometry.edge_indexes[key])
               for key, role, _, edges in geometry]
    paper = [(place(a), place(b)) for a, b in segments]
    bounds = [extrema(nominal, axis) for axis in basis]
    left, top = place((bounds[0][0]['value'], bounds[1][1]['value']))
    right, bottom = place((bounds[0][1]['value'], bounds[1][0]['value']))
    occupied = []
    lines = []
    witness_lines = set()
    dimensions, tags, deferred = [], [], []
    similar = {}
    redundancies = []
    ticks = set()
    size = 7 * text_scale
    height = size / mm
    module_lanes=(bottom+10,bottom+14,top-4) if view=='front' else (bottom+5,bottom+9,top-4)

    def rect(cx, cy, width, height):
        return (cx-width/2, cy-height/2, cx+width/2, cy+height/2)

    def available(region, check_geometry=True):
        x, y, u, v = region
        return (box.x+.6 <= x <= u <= box.x+box.width-.6
                and box.top+.6 <= y <= v <= box.top+box.height-5
                and not any(x <= d and u >= a and y <= e and v >= b for a,b,d,e in occupied)
                and not any(intersects(line, region) for line in lines)
                and (not check_geometry or not any(intersects(edge, region) for edge in paper)))

    def line(a, b):
        canvas.line(a[0]*mm, py(a[1]), b[0]*mm, py(b[1]))
        lines.append((a,b))

    def dimension(scope, index, pair, lanes, priority='useful', level='modular', origin=None, purpose=None):
        g0, g1 = pair
        value = g1['value']-g0['value']
        if not isfinite(value) or value <= 0:
            return
        interval = (index,g0['value'],g1['value'],origin,purpose)
        # A common span conveys the same coordinates. Preserve every contributor.
        covered=similar.get(interval)
        reason='same_projected_endpoints'
        if covered is None and level=='modular' and scope in groups:
            # An existing envelope can carry coincident modular levels at the
            # approved printed coordinate resolution. Keep the exact residuals
            # and do not infer manufacturing equivalence from this decision.
            for item in dimensions:
                if item['axis']!=index or item['level'] not in ('overall','modular'):
                    continue
                old=item['endpoints']
                if (all(float(format(p['value'],'.2f'))==float(format(q['value'],'.2f'))
                        for p,q in zip(old,pair))
                        and format(item['value_mm'],'.2f')==format(value,'.2f')):
                    covered=item
                    reason='same_envelope_at_display_resolution'
                    break
        if covered is not None:
            covered['contributors'].append(dict(scope=scope,endpoints=pair,level=level,priority=priority))
            redundancies.append(dict(scope=scope, axis=index, level=level, priority=priority, reason=reason,
                                     represented_by=covered['scope'],endpoints=pair,
                                     residuals_mm=[p['value']-q['value'] for p,q in zip(pair,covered['endpoints'])]))
            return
        # Preserve the established WF-06 display precision. Raw coordinates
        # and dimensions in the ledger are never rounded.
        label = f'{value:.2f}'.rstrip('0').rstrip('.')
        if label == '0':
            deferred.append(dict(scope=scope, axis=index, level=level, priority=priority, reason='sub_display_precision', endpoints=pair))
            return
        if level in ('installation','cumulative'):
            label = f'{origin or purpose} · {label}'
        width = pdfmetrics.stringWidth(label,font,size)/mm
        anchors = [place(tuple(dot(point['point'], axis) for axis in basis)) for point in pair]
        a,b = sorted(point[index] for point in anchors)
        center=(a+b)/2
        for lane in lanes:
            cx,cy = (center,lane-1.65) if index==0 else (lane-1.65,center)
            region = rect(cx,cy,width+1,height+1) if index==0 else rect(cx,cy,height+1,width+1)
            baseline = ((a,lane),(b,lane)) if index==0 else ((lane,a),(lane,b))
            if b-a < width+1 or not available(region):
                continue
            if any(intersects(baseline, other) for other in occupied):
                continue
            x,y = baseline[0]
            u,v = baseline[1]
            band = (x+.55,y-.15,u-.55,v+.15) if index==0 else (x-.15,y+.55,u+.15,v-.55)
            if any(intersects(edge, band) for edge in lines) or any(intersects(edge, band) for edge in paper):
                continue
            extensions=[]
            for point in anchors:
                tip=(point[0],lane) if index==0 else (lane,point[1])
                if index == 0:
                    sign=1 if lane>point[1] else -1
                    start=(point[0],point[1]+sign*min(.9,abs(lane-point[1])))
                else:
                    sign=1 if lane>point[0] else -1
                    start=(point[0]+sign*min(.9,abs(lane-point[0])),point[1])
                extensions.append((start,tip))
            if any(intersects(extension, other) for extension in extensions for other in occupied):
                continue
            line(*baseline)
            for start,tip in extensions:
                if (start,tip) not in lines:
                    line(start,tip)
                    witness_lines.add((start,tip))
                x,y=tip
                if tip not in ticks:
                    line((x-.45,y+.45),(x+.45,y-.45))
                    ticks.add(tip)
            canvas.saveState()
            canvas.translate(cx*mm,py(cy))
            if index==1:
                canvas.rotate(90)
            canvas.drawCentredString(0,-.3*size,label)
            canvas.restoreState()
            occupied.append(region)
            record=dict(scope=scope,axis=index,value_mm=value,display=label,endpoints=pair,
                        paper_box_mm=region,lane_mm=lane,priority=priority,level=level,origin=origin,
                        purpose=purpose,contributors=[])
            dimensions.append(record)
            similar[interval]=record
            return
        deferred.append(dict(scope=scope,axis=index,priority=priority,level=level,origin=origin,reason='no_clear_slot',endpoints=pair))

    canvas.saveState()
    canvas.setStrokeGray(1/3)
    canvas.setFillGray(1/3)
    canvas.setLineWidth(.10*mm)
    canvas.setFont(font,size)
    dimension('assembly',0,extrema(nominal,basis[0],basis[1]),(top-9,top-7,bottom+9),'mandatory','overall')
    dimension('assembly',1,extrema(nominal,basis[1],tuple(-x for x in basis[0])),(left-9,right+9),'mandatory','overall')

    module_limits = {key: [extrema(group['members'],axis) for axis in basis]
                     for key, group in groups.items()}
    ordered = sorted((key for key in groups if groups[key]['parent'] is None),
                     key=lambda key:module_limits[key][0][0]['value'])
    envelopes = {}
    for key in ordered:
        horizontal,vertical=module_limits[key]
        x0,y0=place((horizontal[0]['value'],vertical[1]['value']))
        x1,y1=place((horizontal[1]['value'],vertical[0]['value']))
        envelopes[key]=(x0,y0,x1,y1)
    def module_dimensions(key):
        group=groups[key]
        required = 'mandatory' if group['parent'] is None else 'useful'
        limits=module_limits[key]
        x0,y0 = place((limits[0][0]['value'],limits[1][1]['value']))
        x1,y1 = place((limits[0][1]['value'],limits[1][0]['value']))
        bottom_axis=tuple(-x for x in basis[1])
        dimension(key,0,extrema(group['members'],basis[0],bottom_axis),
                  module_lanes if required=='mandatory' else (y1+3,y0-3,bottom+9),required)
        dimension(key,1,extrema(group['members'],basis[1],basis[0]),
                  (right+4,left-4,right+8) if required=='mandatory' else (x1+3.5,x0-3.5,right+8),required)
    explicit = list(declared_references(geometry,basis))
    for row,index,pair in explicit:
        lanes=(bottom+9,top-4,bottom+5) if index==0 else (right+8,left-4,right+4)
        dimension(row['purpose'],index,pair,lanes,'mandatory',row['level'],row.get('origin'),row['purpose'])
    structural=[entry for entry,(_,role,_,_) in zip(nominal,geometry)
                if role in ('panel','profile','solid')]
    datum=extrema(structural or nominal,(0,1,0),(-1,0,0))[0]
    gx,gy=place(tuple(dot(datum['point'],axis) for axis in basis))
    geometric_origin=dict(kind='assembly_geometry',id='G0',native=datum,visible=False)
    for dx,dy in ((-5,4),(5,4),(-5,-4),(5,-4),(-10,3),(10,3),(0,5)):
        region=rect(gx+dx,gy+dy,4.8,height+1)
        if not available(region):
            continue
        tip=(gx+dx,gy+dy)
        pointer=(gx+dx*.59,gy+dy*.59)
        if any(intersects((pointer,(gx,gy)),r) for r in occupied):
            continue
        canvas.circle(gx*mm,py(gy),.55*mm,stroke=1,fill=0)
        line((gx,gy),pointer)
        canvas.drawCentredString(tip[0]*mm,py(tip[1])-.3*size,'G0')
        occupied.append(region)
        geometric_origin.update(visible=True,paper_box_mm=region)
        break
    for key in ordered:
        group=groups[key]
        limits = module_limits[key]
        x0,y0 = place((limits[0][0]['value'],limits[1][1]['value']))
        x1,y1 = place((limits[0][1]['value'],limits[1][0]['value']))
        cx,cy = (x0+x1)/2,(y0+y1)/2
        label = ' '.join((group['name'] or group['designation'] or '').split())
        if label:
            width = pdfmetrics.stringWidth(label,font,size)/mm
            positions=[(cx,cy),(cx,(y0+cy)/2),(cx,(cy+y1)/2),((x0+cx)/2,cy),((cx+x1)/2,cy)]
            # Find an actual segment intersection for a short vertical leader.
            # Projected points in a hole or outside the module never serve as anchors.
            member_lines=[(place(tuple(dot(a,d) for d in basis)),place(tuple(dot(b,d) for d in basis)))
                          for _,edges,_ in group['members'] for a,b in edges]
            candidates=[(rect(x,y,width+1,height+1),x,y,None) for x,y in positions]
            for x in (cx,(x0+cx)/2,(cx+x1)/2):
                hits=[]
                for (a,b),(u,v) in member_lines:
                    if a!=u and min(a,u)<=x<=max(a,u):
                        hits.append(b+(x-a)*(v-b)/(u-a))
                if hits:
                    if view=='front':
                        y=bottom+4
                        edge=y-(height+1)/2
                        anchor=max(hits)
                        if edge>anchor:
                            candidates.insert(0,(rect(x,y,width+1,height+1),x,y,(edge,anchor,1)))
                    for anchor,sign in ((min(hits),-1),(max(hits),1)):
                        for gap in (1.4,2.5,5.0,7.5):
                            y=anchor+sign*(gap+(height+1)/2)
                            edge=y-sign*(height+1)/2
                            candidates.append((rect(x,y,width+1,height+1),x,y,(edge,anchor,sign)))
            for region,x,y,leader in candidates:
                l,t,r,b=region
                inside = x0<=l and y0<=t and r<=x1 and b<=y1
                overlap=any(other!=key and l<u and r>a and t<v and b>s
                            for other,(a,s,u,v) in envelopes.items())
                if overlap or not available(region):
                    continue
                if leader:
                    edge,anchor,sign=leader
                    start,end=sorted((edge,anchor))
                    band=(x-.12,start,x+.12,end)
                    if any(other!=key and intersects(((x,edge),(x,anchor)),bounds)
                           for other,bounds in envelopes.items()):
                        continue
                    short=sorted((edge,anchor+sign*.5))
                    if any(intersects(s,(x-.12,short[0],x+.12,short[1])) for s in paper):
                        continue
                    crossings=[s for s in lines if intersects(s,band)]
                    if any(s not in witness_lines or s[0][1]!=s[1][1] for s in crossings
                           ) or any(intersects(((x,edge),(x,anchor)),r) for r in occupied):
                        continue
                    cursor=start
                    for crossing in sorted({s[0][1] for s in crossings}):
                        if crossing-.30>cursor:
                            line((x,cursor),(x,crossing-.30))
                        cursor=max(cursor,crossing+.30)
                    if cursor<end:
                        line((x,cursor),(x,end))
                    if crossings:
                        canvas.circle(x*mm,py(anchor),.25*mm,stroke=1,fill=0)
                elif not inside:
                    continue
                canvas.setStrokeGray(.65)
                canvas.rect(region[0]*mm,py(region[3]),(region[2]-region[0])*mm,
                            (region[3]-region[1])*mm,stroke=1,fill=0)
                canvas.setStrokeGray(1/3)
                canvas.drawCentredString(x*mm,py(y)-.3*size,label)
                occupied.append(region)
                tags.append(dict(scope=key,uid=group['uid'],label=label,paper_box_mm=region,
                                 placement='native_edge_leader' if leader else 'exclusive_projected_envelope',
                                 anchor_mm=(x,leader[1]) if leader else None))
                break
            else:
                deferred.append(dict(scope=key,label=label,reason='no_clear_exclusive_label_slot',
                                     priority='mandatory' if group['parent'] is None else 'useful'))
        else:
            deferred.append(dict(scope=key,reason='native_label_unavailable'))
    for key in ordered:
        module_dimensions(key)
    # A projected gap is dimensioned only between disjoint module unions.
    # Overlapping modules do not create a false gap in this view.
    spans = sorted((module_limits[key][0] for key in ordered if groups[key]['parent'] is None),
                   key=lambda pair:pair[0]['value'])
    if spans:
        previous = spans[0][1]
        for low, high in spans[1:]:
            if low['value'] > previous['value']:
                dimension('projected_module_gap',0,(previous,low),module_lanes,'mandatory')
            if high['value'] > previous['value']:
                previous = high
    cumulative_candidates=[[],[]]
    for key in ordered:
        x0,y0,x1,y1=envelopes[key]
        for role,index,pair in structural_references(geometry,groups[key]['members'],basis):
            lanes=(y0-3,y1+3,bottom+9) if index==0 else (x0+4,x1-4,right+8)
            dimension(role+':'+key,index,pair,lanes,'useful','constructive')
            if role in ('clear_upright_span','height_to_first_supported_panel'):
                cumulative_candidates[index].append(pair[0] if role=='clear_upright_span' else pair[1])
    if geometric_origin['visible']:
        for axis,targets in enumerate(cumulative_candidates):
            origin=dict(datum,value=dot(datum['point'],basis[axis]))
            valid=[p for p in targets if p['value']!=origin['value']]
            if not valid:
                continue
            target=min(valid,key=lambda p:abs(p['value']-origin['value']))
            pair=tuple(sorted((origin,target),key=lambda p:p['value']))
            lanes=(bottom+14,top-4,top-13) if axis==0 else (right+8,left-5,right+11)
            dimension('assembly_position',axis,pair,lanes,'useful','cumulative','G0','assembly_geometry')
    canvas.restoreState()
    return dict(dimensions=dimensions, labels=tags, deferred=deferred, redundancies=redundancies,
                geometric_origin=geometric_origin,
                reference_status=dict(installation='declared' if any(r[0]['level']=='installation' for r in explicit)
                                      else 'no_declared_installation_points_in_view',
                                      cumulative='declared' if any(r[0]['level']=='cumulative' for r in explicit)
                                      else 'no_declared_origin_and_target_in_view'),
                undimensioned_module_members=unassigned,
                modules={k:{**{a:b for a,b in item.items() if a!='members'},
                            'members':[m[0] for m in item['members']]} for k,item in groups.items()})
