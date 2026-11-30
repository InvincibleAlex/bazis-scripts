"""Read-only topological evidence for panel and machining geometries."""
from collections import Counter, defaultdict
from fractions import Fraction
import math

from export_performance import measured


def number(value):
    return type(value) in (int,float) and math.isfinite(value)


def point(data):
    if isinstance(data,dict) and all(number(data.get(k)) for k in ('x','y')):
        return float(data['x']),float(data['y'])
    return None


def orient(a,b,c):
    # Exact sign for the binary64 coordinates, with no scale-dependent epsilon.
    ax,ay=map(Fraction,a)
    bx,by=map(Fraction,b)
    cx,cy=map(Fraction,c)
    return (bx-ax)*(cy-ay)-(by-ay)*(cx-ax)


def contact(a,b,c,d):
    signs=[orient(a,b,c),orient(a,b,d),orient(c,d,a),orient(c,d,b)]
    if signs[0]*signs[1]<0 and signs[2]*signs[3]<0:
        return 'crossing'
    for u,v,w,o in ((a,b,c,signs[0]),(a,b,d,signs[1]),(c,d,a,signs[2]),(c,d,b,signs[3])):
        if o==0 and all(min(x,y)<=z<=max(x,y) for x,y,z in zip(u,v,w)):
            return 'contact'
    return None


def squared_distance(a,b):
    return sum((Fraction(x)-Fraction(y))**2 for x,y in zip(a,b))


def segment_distance_squared(a,b,c):
    u=[Fraction(y)-Fraction(x) for x,y in zip(a,b)]
    v=[Fraction(x)-Fraction(y) for x,y in zip(c,a)]
    length=sum(x*x for x in u)
    t=max(0,min(1,sum(x*y for x,y in zip(u,v))/length))
    return sum((x-t*y)**2 for x,y in zip(v,u))


def near_endpoint_contact(a,b,c,d,hit,resolution):
    # For nonparallel segments there is at most one intersection. It is
    # uncertain only if that very intersection is near endpoints of both.
    u=[Fraction(y)-Fraction(x) for x,y in zip(a,b)]
    v=[Fraction(y)-Fraction(x) for x,y in zip(c,d)]
    cross=lambda x,y:x[0]*y[1]-x[1]*y[0]
    denom=cross(u,v)
    close=Fraction(resolution)**2
    if denom:
        w=[Fraction(y)-Fraction(x) for x,y in zip(a,c)]
        t=cross(w,v)/denom
        intersection=[Fraction(x)+t*y for x,y in zip(a,u)]
        return all(min(squared_distance(p,intersection) for p in pair)<=close for pair in ((a,b),(c,d)))
    if hit!='contact':
        return False
    axis=max(range(2),key=lambda i:abs(u[i]))
    left=max(min(a[axis],b[axis]),min(c[axis],d[axis]))
    right=min(max(a[axis],b[axis]),max(c[axis],d[axis]))
    return 0 <= right-left <= resolution and min(squared_distance(x,y) for x in (a,b) for y in (c,d))<=close


def inspect(contour, *, closed, empty=False):
    issues=[]
    def add(state,reason,**values):
        issues.append(dict(state=state,reason=reason,**values))
    if not isinstance(contour,dict) or not isinstance(contour.get('elements'),list):
        return dict(state='incomplete',issues=[dict(state='incomplete',reason='geometry_unavailable')])
    elements=[]
    def walk(obj,prefix):
        if obj.get('complete') is not True:
            add('incomplete','capture_incomplete',path=prefix)
        children=obj.get('elements')
        if not isinstance(children,list):
            add('incomplete','element_list_unavailable',path=prefix)
            return
        for i,e in enumerate(children):
            path=prefix+[i]
            if not isinstance(e,dict):
                add('invalid','malformed_element',path=path)
            elif e.get('type')=='list' and isinstance(e.get('contour'),dict):
                walk(e['contour'],path)
            else:
                elements.append((path,e))
    walk(contour,[])
    if not elements:
        if not empty and not issues:add('incomplete','empty_required_contour')
        return verdict(issues,0)
    segments=[]; circles=[]; seen={}
    for path,e in elements:
        kind=e.get('type')
        if kind not in ('line','arc','circle'):
            add('incomplete','unsupported_or_unreadable_element',path=path,element_type=kind,native_type=e.get('raw_type'))
            continue
        c=point(e.get('center'))
        if kind=='circle':
            r=e.get('radius')
            if c is None or not number(r) or r<=0:
                add('invalid','invalid_circle',path=path)
                continue
            key=(kind,c,r)
            circles.append((path,c,r))
        else:
            a,b=point(e.get('start')),point(e.get('end'))
            if a is None or b is None:
                add('invalid','invalid_endpoint',path=path)
                continue
            if a==b:
                add('invalid','degenerate_segment',path=path)
                continue
            pair=tuple(sorted((a,b)))
            key=(kind,pair)
            if kind=='arc':
                if c is None or c==a or c==b:
                    add('invalid','invalid_arc_center',path=path)
                    continue
                direction=e.get('counterclockwise')
                if type(direction) is not bool:
                    add('incomplete','arc_direction_unavailable',path=path)
                    continue
                key+=(c,direction if a==pair[0] else not direction)
                ra,rb=math.dist(c,a),math.dist(c,b)
                # Budget scales with the stored coordinates, not the project.
                bound=sum(math.ulp(abs(v)) for p in (a,b,c,c) for v in p)+math.ulp(ra)+math.ulp(rb)
                if abs(ra-rb)>bound:
                    add('incomplete','arc_radius_consistency_unproven',path=path,residual=abs(ra-rb))
            segments.append((path,kind,a,b))
        if key in seen:
            add('invalid','duplicate_element',path=path,other=seen[key])
        else:seen[key]=path
    # Preserve exact endpoints; near pairs at exporter precision are uncertain,
    # never welded. The renderer's existing 0.001 mm association is unchanged.
    degrees=Counter(v for _,_,a,b in segments for v in (a,b))
    odd=[v for v,n in degrees.items() if n%2]
    comparable=len(segments)+len(circles)==len(elements) and not any(i['reason']=='capture_incomplete' for i in issues)
    if any(n>2 for n in degrees.values()):
        add('invalid','touching_or_branching_geometry')
    if comparable and ((closed and odd) or (not closed and len(odd)>2)):
        if all(any(p!=q and math.dist(p,q)<=.001 for q in odd) for p in odd) or (
                not closed and sum(not any(p!=q and math.dist(p,q)<=.001 for q in odd) for p in odd)==2):
            add('incomplete','endpoint_identity_at_renderer_resolution_unproven',endpoints=odd)
        else:
            add('invalid','open_contour' if closed else 'discontinuous_trajectory',endpoints=odd)
    if segments and not closed:
        adjacent=defaultdict(set)
        for _,_,a,b in segments:
            adjacent[a].add(b);adjacent[b].add(a)
        reached=set(); todo=[segments[0][2]]
        while todo:
            v=todo.pop()
            if v not in reached:
                reached.add(v);todo.extend(adjacent[v]-reached)
        if len(reached)!=len(adjacent) or circles:
            add('incomplete','trajectory_component_continuity_unproven')
    if comparable and closed and not odd and not circles and all(k=='line' for _,k,_,_ in segments):
        # Reject straight-only collinear loops without assigning signed area
        # to a mixture of disconnected outer and inner rings.
        adjacent=defaultdict(set)
        for _,_,a,b in segments:
            adjacent[a].add(b);adjacent[b].add(a)
        remaining=set(adjacent)
        while remaining:
            a=next(iter(remaining)); component={a}; todo=[a]
            while todo:
                for v in adjacent[todo.pop()]-component:
                    component.add(v);todo.append(v)
            remaining.difference_update(component)
            b=next(iter(adjacent[a]))
            if all(orient(a,b,c)==0 for c in component):
                add('invalid','degenerate_collinear_loop')
    for i,(p,kind,a,b) in enumerate(segments):
        if kind!='line':continue
        for q,k,c,d in segments[i+1:]:
            if k!='line' or any(max(x,y)<min(z,w) or max(z,w)<min(x,y) for x,y,z,w in zip(a,b,c,d)):continue
            common={a,b}&{c,d}
            hit=contact(a,b,c,d)
            if hit and (not common or (len(common)==1 and orient(a,b,c)==orient(a,b,d)==0 and (
                    any(min(x,y)<z<max(x,y) for v in ({c,d}-common) for x,y,z in zip(a,b,v)) or
                    any(min(x,y)<z<max(x,y) for v in ({a,b}-common) for x,y,z in zip(c,d,v))))):
                if not closed or near_endpoint_contact(a,b,c,d,hit,.001):
                    add('incomplete','contact_requires_native_topology',path=p,other=q)
                else:
                    add('invalid','intersecting_or_overlapping_segments',path=p,other=q)
    for i,(p,a,r) in enumerate(circles):
        r=Fraction(r)
        for q,b,s in circles[i+1:]:
            s=Fraction(s)
            if (r-s)**2<=squared_distance(a,b)<=(r+s)**2:
                add('invalid' if closed else 'incomplete','touching_or_crossing_circles',path=p,other=q)
        for q,kind,c,d in segments:
            if kind=='line' and segment_distance_squared(c,d,a)<=r*r<=max(
                    squared_distance(a,c),squared_distance(a,d)):
                add('invalid' if closed else 'incomplete','circle_segment_contact',path=p,other=q)
    if any(k=='arc' for _,k,_,_ in segments):
        add('incomplete','analytic_relationships_between_curves_not_certified')
    record=verdict(issues,len(elements))
    if closed and record['state']=='demonstrated':
        links=defaultdict(list)
        for _,_,a,b in segments:
            links[a].append(b);links[b].append(a)
        rings=[]
        while links:
            first=next(iter(links)); polygon=[first]; previous=None; current=first
            while True:
                following=next(p for p in links.pop(current) if p!=previous)
                polygon.append(following)
                if following==first:break
                previous,current=current,following
            rings.append(polygon)
        def inside(p,polygon):
            x,y=map(Fraction,p)
            hits=0
            for a,b in zip(polygon,polygon[1:]):
                u,v=map(Fraction,a);w,z=map(Fraction,b)
                if (v>y)!=(z>y) and x<u+(w-u)*(y-v)/(z-v):hits+=1
            return hits%2
        depths=[sum(inside(polygon[0],other) for other in rings if other is not polygon)
                +sum(squared_distance(polygon[0],center)<Fraction(r)**2 for _,center,r in circles)
                for polygon in rings]
        for path,center,r in circles:
            # A point on the circle, rather than its center, distinguishes
            # nesting when another ring lies entirely inside the circle.
            boundary=[Fraction(center[0])+Fraction(r),Fraction(center[1])]
            depths.append(sum(inside(boundary,polygon) for polygon in rings)
              +sum(squared_distance(boundary,other)<Fraction(radius)**2
                   for q,other,radius in circles if q!=path))
        record['nesting_depths']=depths
    return record


def verdict(issues,count):
    return dict(state='invalid' if any(i['state']=='invalid' for i in issues) else
               'incomplete' if issues else 'demonstrated',issues=issues,element_count=count)


@measured('validare_contur_PAIC19_04')
def validate(report):
    findings=[]; counts=Counter()
    for p in report.get('panels',[]):
        if not any(k in p for k in ('native_contour','machining')):
            continue # Legacy synthetic renderer fixtures have no extraction payload.
        loops=inspect(p.get('native_contour'),closed=True)
        operation_list=p.get('machining') or {}
        ops=[]
        for i,op in enumerate(operation_list.get('cuts',[])):
            path=inspect(op.get('trajectory'),closed=False,empty=True)
            section=inspect(op.get('section'),closed=True)
            state='invalid' if 'invalid' in (path['state'],section['state']) else (
                'incomplete' if 'incomplete' in (path['state'],section['state']) else 'demonstrated')
            op['_paic19_04_topology']=state
            ops.append(dict(index=op.get('index',i),state=state,trajectory=path,section=section,
                nominal=op.get('params'),native_properties=op.get('properties')))
            counts['operation_'+state]+=1
        tree=[]
        def visit(node,indices):
            if not isinstance(node,dict):return
            audit=inspect(node.get('geometry'),closed=True,empty=True)
            if node.get('child_count')!=len(node.get('children',[])):
                audit['issues'].append(dict(state='incomplete',reason='contour_tree_child_count_unconfirmed'))
                if audit['state']!='invalid':audit['state']='incomplete'
            tree.append(dict(path=indices,**audit))
            for i,child in enumerate(node.get('children',[])):visit(child,indices+[i])
        visit(p.get('contour_tree'),[])
        blockers=[]
        required_outline={'capture_incomplete','geometry_unavailable','empty_required_contour',
                          'element_list_unavailable'}
        def collect(audit,geometry,operation=None,tree_path=None):
            for issue in audit['issues']:
                reason=issue['reason']
                if reason=='unsupported_or_unreadable_element':
                    category='required_geometry_unrepresentable'
                elif issue['state']=='invalid':
                    category='invalid_geometry'
                elif geometry=='outline' and reason in required_outline:
                    category='required_geometry_unrepresentable'
                else:
                    continue
                blockers.append(dict(issue,category=category,geometry=geometry,
                                     operation=operation,tree_path=tree_path))
        collect(loops,'outline')
        for audit in tree:
            collect(audit,'contour_tree',tree_path=audit['path'])
        for op in ops:
            collect(op['trajectory'],'trajectory',operation=op['index'])
            collect(op['section'],'section',operation=op['index'])
        blocking=bool(blockers)
        counts['blocking']+=int(blocking)
        counts['contour_'+loops['state']]+=1
        findings.append(dict(uid=p.get('uid'),designation=p.get('designation'),blocking=blocking,blockers=blockers,
            outline=loops,contour_tree=tree,cut_list_state='read' if operation_list.get('complete') else 'incomplete',
            operations=ops))
    return dict(schema=1,can_render=not counts['blocking'],counts=dict(counts),panels=findings,
                production_validated=False)


def record_effects(check,report,*,measured_rows=None):
    from export_dimensions import milling_for
    from collections import defaultdict
    by_uid={p['uid']:p for p in report['panels'] if p.get('uid') is not None}
    findings=defaultdict(list)
    for i in (3,4,5):
        for row in report.get(f'_paic0{i}_findings',[]):
            if 'operation' in row:
                findings[row.get('uid'),row['operation']].append(dict(mechanism=f'PAIC-0{i}',**row))
    for panel in check['panels']:
        native=by_uid.get(panel['uid'],{})
        minimum=(native.get('local_bounds') or {}).get('min')
        rows=defaultdict(list)
        if measured_rows is not None:
            actual=measured_rows.get(panel['uid'],[])
        else:
            actual=milling_for(native,[minimum['x'],minimum['y']]) if minimum and panel['operations'] else []
        for row in actual:
            rows[row['source_index']].append(row)
        for i,op in enumerate(panel['operations']):
            verdicts=findings[panel['uid'],op['index']]
            op['effective_findings']=verdicts
            op['confirmed_footprints']=[{k:r.get(k) for k in ('corners','through','face','profile_depth','length','width')}
                for r in rows[i] if r.get('verified_rectangle')]
            op['effective_state']=('no_effect_demonstrated' if any(r.get('no_effect') for r in rows[i])
                or any(r.get('status')=='no_effect' for r in verdicts)
                else 'demonstrated' if op['confirmed_footprints'] or any(r.get('status') in ('added','already_drawn')
                for r in verdicts) else 'incomplete')
