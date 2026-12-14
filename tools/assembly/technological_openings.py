"""Expose native planar through cuts on individual board sheets only."""
from math import atan2, cos, hypot, isfinite, sin, tau
from export_dimensions import flatten, to_local, xy

# Same continuity threshold as closed_loops; used for matching native edges,
# never to derive manufacturing dimensions.
EPS=.001


def covered(intervals, length, tolerance):
    reach=0
    for a,b in sorted(intervals):
        if a>reach+tolerance:return False
        reach=max(reach,b)
        if reach>=length-tolerance:return True
    return False


def arc_measure(element):
    center=xy(element['center'])
    if element['type']=='circle':
        return center,element['radius'],0,tau,1
    a,b=(xy(element[k]) for k in ('start','end'))
    radius=hypot(a[0]-center[0],a[1]-center[1])
    start=atan2(a[1]-center[1],a[0]-center[0])
    sign=1 if element['counterclockwise'] else -1
    end=atan2(b[1]-center[1],b[0]-center[0])
    return center,radius,start,(sign*(end-start))%tau,sign


def exact_extrema(elements):
    result=[]
    for e in elements:
        if e['type']!='circle':result.extend(xy(e[k]) for k in ('start','end'))
        if e['type']=='line':continue
        center,radius,start,length,sign=arc_measure(e)
        for i in range(4):
            angle=i*tau/4
            if (sign*(angle-start))%tau<=length:
                result.append([center[0]+radius*cos(angle),center[1]+radius*sin(angle)])
    return result


def element_on_rim(element, rim):
    kind=element['type']
    if kind=='line':
        a,b=(xy(element[k]) for k in ('start','end'))
        dx,dy=b[0]-a[0],b[1]-a[1]
        length=hypot(dx,dy)
        if length<=EPS:return False
        intervals=[]
        for segment in rim:
            points=[(x-a[0],y-a[1]) for x,y in segment]
            if any(abs(x*dy-y*dx)>EPS*length for x,y in points):continue
            u,v=sorted((x*dx+y*dy)/length for x,y in points)
            if v>=0 and u<=length:intervals.append((max(0,u),min(length,v)))
        return covered(intervals,length,EPS)
    center,radius,start,length,sign=arc_measure(element)
    if not isfinite(radius) or radius<=EPS or length<=0:return False
    angular_tol=EPS/radius
    intervals=[];samples=set()
    for segment in rim:
        points=[(x-center[0],y-center[1]) for x,y in segment]
        if any(abs(hypot(x,y)-radius)>EPS for x,y in points):continue
        u,v=sorted((sign*(atan2(y,x)-start))%tau for x,y in points)
        if v-u>tau/2:u,v=v,u+tau
        for shift in (0,-tau):
            if v+shift>=0 and u+shift<=length:
                a,b=max(0,u+shift),min(length,v+shift)
                if b-a>angular_tol:
                    intervals.append((a,b))
                    samples.update((round(a/angular_tol),round(b/angular_tol)))
    return len(samples)>=(4 if kind=='circle' else 3) and covered(intervals,length,angular_tol)


def rim_for(points):
    return list(zip(points,points[1:]))


def intersects(a,b,c,d):
    if any(max(min(a[i],b[i]),min(c[i],d[i]))>min(max(a[i],b[i]),max(c[i],d[i])) for i in range(2)):
        return False
    def area(p,q,r):return (q[0]-p[0])*(r[1]-p[1])-(r[0]-p[0])*(q[1]-p[1])
    return area(a,b,c)*area(a,b,d)<=0 and area(c,d,a)*area(c,d,b)<=0


def same_opening(loop, other):
    # Keep the native primitives for both comparisons. A sampled match in one
    # direction alone does not establish equality of two closed openings.
    return (all(element_on_rim(e,rim_for(other['points'])) for e in loop['elements'])
            and all(element_on_rim(e,rim_for(loop['points'])) for e in other['elements']))


def review_openings(panel, loops):
    from dimension_sheets import closed_loops, contains
    added=[];findings=[]
    limits=panel.get('z_limits') or {}
    low,high=limits.get('LowZ'),limits.get('HighZ')
    rims=None
    for ordinal,cut in enumerate(panel.get('machining',{}).get('cuts',[])):
        trajectory=cut.get('trajectory') or {}
        if trajectory.get('elements'):continue  # Swept milling is outside this path.
        props=cut.get('properties') or {}
        depth=props.get('Thickness')
        if isinstance(depth,(float,int)) and isfinite(depth) and abs(depth)<panel['thickness']:
            continue  # Blind pocket, or a swept operation without a valid path.
        row=dict(uid=panel.get('uid'),id=panel['id'],code=panel.get('designation'),
                 operation=cut.get('index',ordinal),native_type=props.get('CutType'),
                 name=props.get('Name'),signed_depth_mm=depth,status='unresolved')
        findings.append(row)
        if cut.get('_paic19_04_topology') in ('invalid','incomplete'):
            row['reason']='PAIC19-04: topologia profilului sau traiectoriei nu este confirmată'
            continue
        if not trajectory.get('complete') or not isinstance(depth,(float,int)) or not isfinite(depth):
            row['reason']='Traiectoria sau adâncimea nativă nu este confirmată'
            continue
        if not all(isinstance(v,(float,int)) and isfinite(v) for v in (low,high)) or high<=low or abs(depth)<high-low-EPS:
            row['reason']='Limitele Z sau străpungerea nu sunt confirmate'
            continue
        section=cut.get('section') or {}
        elements=list(flatten(section))
        if (not section.get('complete') or not elements
                or any(e.get('type') not in ('line','circle','arc') for e in elements)
                or any(e['type']=='arc' and not isinstance(e.get('counterclockwise'),bool) for e in elements)):
            row['reason']='Contur nativ incomplet sau tip de curbă indisponibil în desen'
            continue
        try:
            candidate=closed_loops([section])
        except (KeyError,TypeError,ValueError,ZeroDivisionError):
            candidate=[]
        if len(candidate)!=1 or len(candidate[0]['elements'])!=len(elements):
            row['reason']='Operațiunea nu oferă un contur interior continuu și unic'
            continue
        loop=candidate[0]
        if any(same_opening(loop,other) for other in loops+added if other['interior']):
            row['status']='already_drawn'
            continue
        boundaries=[other for other in loops if not other['interior']]
        if not any(all(contains(other['points'],p) for p in loop['points']) for other in boundaries):
            row['reason']='Conturul atinge exteriorul sau nu este integral în material'
            continue
        segments=rim_for(loop['points'])
        if any(intersects(a,b,c,d) for i,(a,b) in enumerate(segments)
               for j,(c,d) in enumerate(segments) if i+1<j and (i!=0 or j!=len(segments)-1)):
            row['reason']='Conturul operațiunii se autointersectează'
            continue
        if any(intersects(a,b,c,d) for other in loops+added for a,b in segments
               for c,d in rim_for(other['points'])) or any(
               contains(loop['points'],other['points'][0]) or contains(other['points'],loop['points'][0])
               for other in loops+added if other['interior']):
            row['reason']='Decupajul intersectează un contur existent; lipsesc limitele rezultatului final'
            continue
        if rims is None:
            rims=[[],[]]
            if panel.get('geometry_source')=='BAZIS Edges.GVertices' and panel.get('frame'):
                for edge in panel.get('edges',[]):
                    local=[to_local(panel,p) for p in edge]
                    for face,level in enumerate((low,high)):
                        if all(abs(p[2]-level)<=EPS for p in local):
                            rims[face].append([p[:2] for p in local])
        if not all(all(element_on_rim(e,rim) for e in loop['elements']) for rim in rims):
            row['reason']='Conturul nu coincide cu muchiile rezultate pe ambele fețe'
            continue
        extrema=exact_extrema(loop['elements'])
        loop.update(interior=True,technological=True,extrema=extrema)
        added.append(loop)
        row.update(status='added',source='BAZIS panel.Cuts.Contour + Edges.GVertices pe ambele fețe',
                   local_bounds_mm=dict(min=[min(p[i] for p in extrema) for i in range(2)],
                                        max=[max(p[i] for p in extrema) for i in range(2)]),
                   types=sorted({e['type'] for e in loop['elements']}))
        lines=[e for e in loop['elements'] if e['type']=='line']
        axis_rectangle=len(lines)==len(loop['elements'])==4 and all(
            any(abs(xy(e['start'])[i]-xy(e['end'])[i])<=EPS for i in range(2)) for e in lines)
        if not axis_rectangle and not (len(elements)==1 and elements[0]['type']=='circle'):
            row['limitation']='Contur nativ desenat; cotarea existentă poate să nu definească toate unghiurile sau centrele'
    return added,findings


def open_cut_outline(panel, loops):
    """Recover the machined perimeter from nominal primitives and both native rims."""
    from dimension_sheets import closed_loops
    exterior=[loop for loop in loops if not loop['interior']]
    limits=panel.get('z_limits') or {}
    low,high=limits.get('LowZ'),limits.get('HighZ')
    if (len(exterior)!=1 or panel.get('geometry_source')!='BAZIS Edges.GVertices'
            or not panel.get('frame') or low is None or high is None or high<=low):
        return None
    nominal=exterior[0]['elements']
    candidates=[]
    for ordinal,cut in enumerate(panel.get('machining',{}).get('cuts',[])):
        trajectory=cut.get('trajectory') or {}
        section=cut.get('section') or {}
        depth=(cut.get('properties') or {}).get('Thickness')
        if (trajectory.get('complete') is not True or trajectory.get('elements')
                or section.get('complete') is not True or not isinstance(depth,(float,int))
                or not isfinite(depth) or abs(depth)<high-low-EPS
                or cut.get('_paic19_04_topology')=='invalid'):
            continue
        elements=list(flatten(section))
        if (not elements or any(e['type'] not in ('line','arc') or
                (e['type']=='arc' and not isinstance(e.get('counterclockwise'),bool)) for e in elements)):
            continue
        candidates.append((cut.get('index',ordinal),elements))
    if not candidates:
        return None
    rims=[[],[]]
    for edge in panel.get('edges',[]):
        a,b=[to_local(panel,p) for p in edge]
        for rim,z in zip(rims,(low,high)):
            if abs(a[2]-z)<=EPS and abs(b[2]-z)<=EPS:
                rim.append((a[:2],b[:2]))

    def confirmed_parts(element):
        if all(element_on_rim(element,rim) for rim in rims):
            return [element]
        if element['type']!='line':
            return []
        a,b=(xy(element[k]) for k in ('start','end'))
        dx,dy=b[0]-a[0],b[1]-a[1]
        length=hypot(dx,dy)
        if length<=EPS:
            return []
        intervals=[]
        for p,q in rims[0]:
            offsets=[(x-a[0],y-a[1]) for x,y in (p,q)]
            if any(abs(x*dy-y*dx)>EPS*length for x,y in offsets):
                continue
            start,end=sorted((x*dx+y*dy)/length for x,y in offsets)
            start,end=max(0,start),min(length,end)
            if end-start>EPS:
                intervals.append((start,end))
        merged=[]
        for start,end in sorted(intervals):
            if merged and start<=merged[-1][1]+EPS:
                merged[-1]=(merged[-1][0],max(end,merged[-1][1]))
            else:
                merged.append((start,end))

        def point(distance):
            return [a[0]+dx*distance/length,a[1]+dy*distance/length]

        parts=[dict(type='line',start=point(start),end=point(end)) for start,end in merged]
        return [part for part in parts if element_on_rim(part,rims[1])]

    perimeter=[part for e in nominal for part in confirmed_parts(e)]
    if perimeter==nominal:
        return None
    contributing={}
    for index,elements in candidates:
        parts=[part for e in elements for part in confirmed_parts(e)
               if not element_on_rim(part,rim_for(exterior[0]['points']))]
        if parts:
            perimeter.extend(parts)
            contributing[index]=parts
    if not contributing:
        return None
    rebuilt=closed_loops([{'elements':perimeter}])
    if len(rebuilt)!=1 or len(rebuilt[0]['elements'])!=len(perimeter):
        return None
    rebuilt[0]['interior']=False
    return rebuilt[0],contributing
