"""Native projection, interval visibility and contributor-preserving vector ledger."""
from collections import Counter, defaultdict
from math import sqrt, sin, cos, atan, asin, hypot, gcd, ulp
from time import perf_counter

from wf.capture import dot, cross
from wf.visibility import projected_hidden, partition, XY_EPS, DEPTH_EPS

REFERENCE_SLOPES=(0.2258,0.5769)
CLASSES=('hidden','unproven','secondary','principal','silhouette')


def views():
    shallow,steep=REFERENCE_SLOPES
    yaw,elevation=atan(sqrt(shallow/steep)),asin(sqrt(shallow*steep))
    horizontal=(cos(yaw),0,-sin(yaw))
    observer=(sin(yaw)*cos(elevation),sin(elevation),cos(yaw)*cos(elevation))
    return {'iso':(horizontal,cross(observer,horizontal)),
            'front':((1,0,0),(0,1,0)), 'top':((1,0,0),(0,0,-1)),
            'left':((0,0,1),(0,1,0)), 'right':((0,0,-1),(0,1,0))}


def outline(points):
    ordered=sorted(set(points))
    if len(ordered)<=1:
        return ordered
    def side(sequence):
        hull=[]
        for p in sequence:
            while len(hull)>1:
                a,b=hull[-2:]
                if (b[0]-a[0])*(p[1]-a[1])-(b[1]-a[1])*(p[0]-a[0])>0:
                    break
                hull.pop()
            hull.append(p)
        return hull[:-1]
    return side(ordered)+side(reversed(ordered))


class LineLedger(dict):
    def __init__(self):
        super().__init__()
        self.diagnostic={}
        self.visible=set()


def key2(a,b,grid=XY_EPS):
    return tuple(sorted(tuple(round(x/grid) for x in p[:2]) for p in (a,b)))


def unite_overlaps(states, trace=None):
    """Partition coincident grid lines and carry original fragment IDs."""
    groups=defaultdict(list)
    for line,value in states.items():
        a,b=line
        dx,dy=b[0]-a[0],b[1]-a[1]
        divisor=gcd(dx,dy)
        if not divisor:
            continue
        dx,dy=dx//divisor,dy//divisor
        groups[dx,dy,a[0]*dy-a[1]*dx].append((a,b,value,line))
    result={}
    provenance={} if trace is not None else None
    removed=0
    for intervals in groups.values():
        if len(intervals)==1:
            a,b,style,line=intervals[0]
            result[a,b]=style
            if provenance is not None:provenance[a,b]=trace[line]
            continue
        events=defaultdict(list)
        for i,(a,b,style,line) in enumerate(intervals):
            events[a].append((i,True))
            events[b].append((i,False))
        active={}
        counts=Counter()
        previous=None
        for point,changes in sorted(events.items()):
            if previous is not None and active:
                result[previous,point]=max(counts)
                if provenance is not None:
                    provenance[previous,point]=[ref for line in active.values() for ref in trace[line]]
                removed+=len(active)-1
            for i,add in changes:
                _,_,style,line=intervals[i]
                if add:
                    active[i]=line
                    counts[style]+=1
                else:
                    del active[i]
                    counts[style]-=1
                    if not counts[style]:del counts[style]
            previous=point
    return result,removed,provenance


def unite_axis_overlaps(states):
    # Compatibility for the previous test-facing helper. New code uses the
    # general sweep on integer coordinates, including oblique directions.
    merged,count,_=unite_overlaps({key2(*line):v for line,v in states.items()})
    return {tuple(tuple(round(x*XY_EPS,7) for x in p) for p in line):value
            for line,value in merged.items()},count


def project(objects,basis,trace_writer=None,*,architectural=False):
    times=dict(proiectie_s=0.,pregatire_suprafete_s=0.,intersectii_s=0.,
               clasificare_s=0.,comasare_s=0.,scriere_trasabilitate_s=0.)
    started=perf_counter()
    u,v=basis
    look=cross(u,v)
    def coord(p):return dot(p,u),dot(p,v),dot(p,look)
    surfaces=getattr(objects,'faces',{})
    # Dot products involve three additions/products. Reserve extra ULPs for
    # depth subtraction and interval endpoint reconstruction.
    magnitude=max(abs(t) for _,_,_,edges in objects for line in edges for p in line for t in p)
    xy=max(XY_EPS,32*ulp(max(1.,magnitude)))
    dz=max(DEPTH_EPS,64*ulp(max(1.,magnitude)))
    triangles=[]
    silhouettes={}
    for obj,rows in surfaces.items():
        indexed={p:coord(p) for tri in rows for p in tri}
        adjacent=defaultdict(set)
        for tri in rows:
            q=tuple(indexed[p] for p in tri)
            triangles.append(q)
            a,b,c=q
            sign=(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0])
            # Opposite projected signs mark a silhouette candidate in the native mesh.
            for a,b in zip(q,q[1:]+q[:1]):
                edge=tuple(sorted((tuple(round(x/xy) for x in a),tuple(round(x/xy) for x in b))))
                adjacent[edge].add((sign>0)-(sign<0))
        silhouettes[obj]={k for k,d in adjacent.items() if 1 in d and -1 in d}
    times['pregatire_suprafete_s']+=perf_counter()-started
    started=perf_counter()
    distinct={}
    object_stats={}
    collapsed=0
    incomplete=any(obj not in surfaces for obj,_,_,_ in objects)
    hardware_uids=set()
    for obj,role,_,segments in objects:
        uid=getattr(objects,'uids',{}).get(obj,obj)
        if role=='hardware':
            hardware_uids.add(uid)
        projected={p:coord(p) for line in segments for p in line}
        front=max(p[2] for p in projected.values())
        hull=outline(p[:2] for p in projected.values()) if role!='hardware' and obj not in surfaces else []
        outline_set={key2(a,b,xy) for a,b in zip(hull,hull[1:]+hull[:1])}
        stats=Counter(input=len(segments))
        object_stats[uid]=stats
        for native_index,(a,b) in enumerate(segments):
            x,y=projected[a],projected[b]
            if hypot(x[0]-y[0],x[1]-y[1])<=xy:
                collapsed+=1
                stats['point_projection']+=1
                continue
            edge=tuple(sorted((x,y)))
            grid_edge=tuple(tuple(round(t/xy) for t in p) for p in edge)
            if role!='hardware' and grid_edge in silhouettes.get(obj,()):
                category=4
            elif role!='hardware' and (obj in surfaces or key2(x,y,xy) in outline_set or
                        (abs(x[2]-front)<=xy and abs(y[2]-front)<=xy)):
                category=3
            else:
                category=1 if incomplete else 2
            source_index=getattr(objects,'edge_indexes',{}).get(obj)
            distinct.setdefault(edge,[]).append((uid,source_index[native_index] if source_index else native_index,
                                                  category,x!=edge[0]))
    edges=list(distinct)
    times['proiectie_s']=perf_counter()-started
    hidden=projected_hidden(edges,triangles,xy_eps=xy,depth_eps=dz,timings=times)
    started=perf_counter()
    states={}
    provenance=defaultdict(list) if trace_writer else None
    duplicated=partial=occluded=0
    for i,(a,b) in enumerate(edges):
        entries=distinct[(a,b)]
        fragments=list(partition(hidden.get(i,()),hypot(b[0]-a[0],b[1]-a[1]),xy))
        was_hidden=any(row[2] for row in fragments)
        was_visible=any(not row[2] for row in fragments)
        partial+=was_hidden and was_visible
        occluded+=was_hidden and not was_visible
        for uid,_,_,_ in entries:
            stats=object_stats[uid]
            stats['partial']+=was_hidden and was_visible
            stats['occluded']+=was_hidden and not was_visible
            stats['projected']+=1
        for lo,hi,covered in fragments:
            ends=[tuple(a[k]+(b[k]-a[k])*t for k in (0,1)) for t in (lo,hi)]
            key=key2(*ends,xy)
            if key[0]==key[1]:
                continue
            style=0 if covered else max(c for _,_,c,_ in entries)
            if architectural:
                style=(0 if all(uid in hardware_uids for uid,_,_,_ in entries) else 1) if covered else (
                    4 if style==4 else 3 if style>=2 else 2)
            if provenance is not None:
                provenance[key].extend((uid,index,1-lo if reverse else lo,1-hi if reverse else hi,
                                         'hidden' if covered else 'unproven' if incomplete else 'clear',
                                         CLASSES[0 if covered else cat],key)
                    for uid,index,cat,reverse in entries)
            duplicated+=key in states
            states[key]=max(states.get(key,0),style)
    times['clasificare_s']=perf_counter()-started
    started=perf_counter()
    states,overlaps,contributors=unite_overlaps(states,provenance)
    ledger=LineLedger()
    ledger.styles={}
    classes=('hidden_hardware','hidden','unproven','visible','silhouette') if architectural else CLASSES
    counts=Counter()
    for key,style in states.items():
        line=tuple(tuple(round(t*xy,7) if xy==XY_EPS else t*xy for t in p) for p in key)
        ledger[line]=style>=3
        ledger.styles[line]=classes[style]
        counts[classes[style]]+=1
        if style>=(2 if architectural else 1):ledger.visible.add(line)
    times['comasare_s']=perf_counter()-started
    if trace_writer:
        started=perf_counter()
        for key,style in states.items():
            refs=[]
            for uid,index,t0,t1,certainty,cls,original in contributors[key]:
                dim=0 if original[0][0]!=original[1][0] else 1
                first,delta=original[0][dim],original[1][dim]-original[0][dim]
                interval=[t0+(t1-t0)*(p[dim]-first)/delta for p in key]
                refs.append((uid,index,*interval,certainty,cls))
            trace_writer(tuple(tuple(round(t*xy,7) if xy==XY_EPS else t*xy for t in p)
                               for p in key),classes[style],refs)
        times['scriere_trasabilitate_s']=perf_counter()-started
    ledger.diagnostic=dict(input_edges=sum(s['input'] for s in object_stats.values()),
        point_projections=collapsed,native_triangles=len(triangles),objects_with_surfaces=len(surfaces),
        partial_edges=partial,fully_occluded_edges=occluded,
        redundant_3d=sum(len(x)-1 for x in distinct.values()),redundant_projected=duplicated,
        redundant_collinear_interval_contributions=overlaps,hidden_drawn=counts['hidden'],
        classes=dict(counts),visibility_coverage='partial' if incomplete else 'triangles_present_only',
        xy_resolution_mm=xy,depth_guard_mm=dz, timings=times,object_stats=object_stats)
    if not ledger:
        raise ValueError('Vedere fără segmente proiectate')
    xs,ys=zip(*(p for edge in ledger for p in edge))
    return (min(xs),min(ys),max(xs),max(ys)),ledger
