"""Independent entry/exit proximity to native surface triangles, without using the drill axis."""
import math
from collections import Counter

def subtract(a,b): return [v-w for v,w in zip(a,b)]
def dot(a,b): return sum(x*y for x,y in zip(a,b))
def cross(a,b): return [a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]]

def segment(p,a,b):
    delta=subtract(b,a); ap=subtract(p,a); size=dot(delta,delta)
    t=max(0,min(1,dot(ap,delta)/size)) if size else 0
    return [x+t*d for x,d in zip(a,delta)]

def project(p,prepared_triangle):
    i,a,b,c,ab,ac,n=prepared_triangle
    signed=dot(subtract(p,a),n)
    foot=[x-signed*d for x,d in zip(p,n)]
    edges=[(a,b),(b,c),(c,a)]
    inside=all(dot(cross(subtract(v,u),subtract(foot,u)),n)>=0 for u,v in edges)
    def dist2(q):
        delta=subtract(p,q)
        return dot(delta,delta)
    closest=foot if inside else min((segment(p,u,v) for u,v in edges),key=dist2)
    return dist2(closest),i,closest,n,inside


from export_performance import measured
from holes import finite_vector as _finite_vector


def finite_vector(value):
    return _finite_vector(value) and all(type(v) in (float,int) for v in value)


def prepare_mesh(raw):
    if raw is None:
        return [],dict(state='unavailable',issues=[])
    if isinstance(raw,dict):
        vertices,faces=raw.get('vertices'),raw.get('indices')
        if not isinstance(vertices,list) or not isinstance(faces,list):
            return [],dict(state='invalid',issues=[{'reason':'invalid_indexed_mesh_structure'}])
        if any(not finite_vector(v) for v in vertices):
            return [],dict(state='invalid',issues=[{'reason':'invalid_vertex','vertex':i}
                for i,v in enumerate(vertices) if not finite_vector(v)])
    else:
        vertices,faces=None,raw
    if not isinstance(faces,list):
        return [],dict(state='invalid',issues=[{'reason':'invalid_triangle_collection'}])
    if not faces:
        return [],dict(state='unavailable',issues=[])
    result=[];issues=[]
    for i,face in enumerate(faces):
        reason=None
        if not isinstance(face,list) or len(face)!=3:
            reason='invalid_triangle_structure'
        elif vertices is not None:
            if any(type(j) is not int or j<0 or j>=len(vertices) for j in face):
                reason='invalid_vertex_index'
            else:
                face=[vertices[j] for j in face]
        if reason is None and not all(finite_vector(v) for v in face):
            reason='invalid_triangle_coordinate'
        if reason is None:
            a,b,c=face
            ab,ac=subtract(b,a),subtract(c,a)
            n=cross(ab,ac)
            scale=math.hypot(*n)
            if not math.isfinite(scale):
                reason='nonfinite_triangle_arithmetic'
            elif scale==0:
                reason='degenerate_triangle'
            else:
                result.append((i,a,b,c,ab,ac,[k/scale for k in n]))
        if reason:
            issues.append(dict(triangle=i,reason=reason))
    return result,dict(state='invalid' if issues else 'available',issues=issues)


def prepared(triangles):
    # Compatibility with the offline synthetic harness.
    return iter(prepare_mesh(triangles)[0])


def surface(point, triangles):
    if not triangles:
        return dict(state='unavailable',reason='native_mesh_unavailable')
    # Floating-point allowance derived from coordinate representation; this
    # only marks a sampled triangle as coincident with the native point.
    bound=64*math.ulp(max(1.,*(abs(v) for v in point),
              *(abs(v) for _,a,b,c,*_ in triangles for p in (a,b,c) for v in p)))
    nearest=None
    matches=[]
    for tri in triangles:
        item=project(point,tri)
        if nearest is None or item[0]<nearest[0]:
            nearest=item
        if item[0]<=bound*bound:
            matches.append(item)
    if not matches:
        return dict(state='undetermined',reason='point_not_confirmed_on_sampled_surface',
                    nearest_distance_mm=math.sqrt(nearest[0]))
    base=matches[0][3]
    divergent=any(any(abs(a-b)>64*math.ulp(1.) for a,b in zip(base,k[3])) for k in matches)
    if divergent:
        return dict(state='ambiguous',triangle_indices=[k[1] for k in matches],
                    candidate_normals_world=[k[3] for k in matches])
    return dict(state='geometric_evidence',triangle_indices=[k[1] for k in matches],
                normal_world=base,residual_mm=math.sqrt(nearest[0]))


def rigid_frame_budget(frame):
    if (not isinstance(frame,dict) or not finite_vector(frame.get('origin'))
            or not isinstance(frame.get('axes'),list) or len(frame['axes'])!=3):
        return None
    axes=frame['axes']; origin=frame['origin']
    if not all(finite_vector(a) for a in axes):
        return None
    resolution=max(math.ulp(x) for x in origin)
    budgets=[[resolution+max(resolution,math.ulp(o+x))+math.ulp(x) for o,x in zip(origin,a)] for a in axes]
    closure=0.
    for i,a in enumerate(axes):
        for j,b in enumerate(axes):
            products=[x*y for x,y in zip(a,b)]
            product_sum=sum(products)
            limit=math.ulp(product_sum)+math.ulp(sum(products[:2]))
            for x,y,dx,dy,product in zip(a,b,budgets[i],budgets[j],products):
                limit+=abs(x)*dy+abs(y)*dx+dx*dy+math.ulp(product)
            residual=abs(product_sum-int(i==j))
            if not math.isfinite(limit) or residual>limit:
                return None
            closure=max(closure,residual)
    return budgets,closure


def project_local(frame, value, *, direction=False):
    if rigid_frame_budget(frame) is None:
        return None
    point=value if direction else subtract(value,frame['origin'])
    return [dot(point,axis) for axis in frame['axes']]


def coordinate_relation(frame, budget, world, local, *, direction):
    # objectFrame extracts each basis component as ToGlobal(e_i)-ToGlobal(0).
    # At each component we propagate one ULP of the operands and result of
    # that subtraction, then one ULP at each native value/product/sum.
    # Axis extraction uses the largest world-coordinate resolution across
    # components. Account also for measured loss of closure A^T A-I between
    # the sampled basis and the rigid transform. These terms scale with
    # the local operands; no distance cutoff is taken from the fixtures.
    # For vectors the world prediction never adds the origin.
    if budget is None:
        return dict(state='unavailable',reason='native_rigid_frame_unavailable_or_invalid')
    basis_budgets,closure=budget
    if local is None:
        point=world if direction else subtract(world,frame['origin'])
        derived=[dot(point,axis) for axis in frame['axes']]
        return dict(state='derived',local=derived) if finite_vector(derived) else dict(
            state='unavailable',reason='frame_arithmetic_not_finite')
    bounds=[];residuals=[]
    for j,actual in enumerate(world):
        origin=frame['origin'][j]
        translation=0. if direction else origin
        bound=math.ulp(actual)+(0 if direction else math.ulp(origin))
        predicted=translation
        for axis,local_component,axis_budget in zip(frame['axes'],local,basis_budgets):
            basis=axis[j]
            basis_bound=axis_budget[j]+closure
            value=basis*local_component
            bound+=abs(local_component)*basis_bound+abs(basis)*math.ulp(local_component)+math.ulp(value)
            predicted+=value
            bound+=math.ulp(predicted)
        bounds.append(bound)
        residuals.append(abs(predicted-actual))
    if not all(math.isfinite(x) for x in (*bounds,*residuals)):
        return dict(state='unavailable',reason='frame_arithmetic_not_finite')
    return dict(state='contradiction' if any(a>b for a,b in zip(residuals,bounds)) else 'consistent',
                residual_world=residuals,arithmetic_bound_world=bounds,local=local)


@measured('validare_gauriri_PAIC19_03')
def validate(report):
    from holes import bore_edges
    counts=Counter()
    panels=[]
    for panel in report.get('panels',[]):
        ops=[]
        frame=panel.get('frame')
        budget=rigid_frame_budget(frame)
        triangles,mesh=prepare_mesh(panel.get('drill_surface_triangles'))
        extraction=panel.get('drill_surface_status')
        if extraction:
            if extraction.get('state')=='invalid':
                mesh=dict(state='invalid',issues=mesh['issues']+[extraction])
            elif mesh['state']=='unavailable':
                mesh['issues'].append(extraction)
        for i,h in enumerate(panel.get('holes',[])):
            errors={}
            relations={}
            for field in ('diameter_mm','depth_mm'):
                value=h.get(field)
                if value is None:
                    errors[field]='missing_required_value'
                elif type(value) not in (int,float) or not math.isfinite(value) or value<=0:
                    errors[field]='invalid_required_value'
            for field in ('position_global_mm','direction_global'):
                if not finite_vector(h.get(field)):
                    errors[field]='missing_or_invalid_required_vector'
            if h.get('panel_uid')!=panel.get('uid') or h.get('coordinate_space_verified') is not True:
                errors['body_or_coordinate_space']='association_unconfirmed'
            if h.get('source')!='BAZIS NewHoleDrilling':
                errors['source']='operation_origin_unconfirmed'
            if not errors:
                for field,global_key,is_direction in (
                    ('position_panel_local_mm','position_global_mm',False),
                    ('direction_panel_local','direction_global',True)):
                    local=h.get(field)
                    if local is not None and not finite_vector(local):
                        errors[field]='invalid_local_vector'
                        continue
                    result=coordinate_relation(frame,budget,h[global_key],local,direction=is_direction)
                    relations[field]=result
                    if result['state']=='contradiction':
                        errors[field]='contradictory_local_and_global_coordinates'
                    elif result['state']=='unavailable':
                        errors[field]='coordinate_relation_unavailable'
                    elif is_direction and abs(dot(result['local'],result['local'])-1)>1e-5:
                        errors[field]='invalid_unit_vector'
                if abs(dot(h['direction_global'],h['direction_global'])-1)>1e-5:
                    errors['direction_global']='invalid_unit_vector'
            # Geometry is computed with the existing renderer. No row or Gxx
            # may be released if the existing bore representation cannot exist.
            if not errors and not bore_edges(h):
                errors['geometry']='circular_representation_unconstructible'
            if mesh['state']=='invalid':
                entry={'state':'invalid','reason':'invalid_native_surface_data'}
            elif not errors:
                entry=surface(h['position_global_mm'],triangles)
            else:
                entry={'state':'unavailable','reason':'invalid_operation_parameters'}
            if entry.get('normal_world') is not None:
                entry['normal_local']=[dot(entry['normal_world'],a) for a in frame['axes']] if budget is not None else None
            if h.get('contour_element_count') not in (None,0):
                errors['contour']='special_geometry_has_no_supported_representation'
            contour='unavailable' if h.get('contour_element_count') is None else 'known_empty' if h.get('contour_element_count')==0 else 'special'
            counts[entry['state']]+=1
            status='blocked' if errors else 'representable_with_unverified_evidence' if (
                contour=='unavailable' or entry['state']!='geometric_evidence') else 'representable'
            counts[status]+=1
            ops.append(dict(native_index=i,tag=f'G{i+1:02}',status=status,errors=errors,coordinate_relations=relations,
                 native_issues=h.get('paic19_03_native_issues',[]),
                 source=h.get('source'),fastener_uid=h.get('fastener_uid'),entry=entry,
                 entry_world=h.get('position_global_mm'),direction_world=h.get('direction_global'),
                 effective_diameter_mm=h.get('diameter_mm'),effective_depth_mm=h.get('depth_mm'),
                 computed_drill_mode=h.get('drill_mode'),old_hole=h.get('paic19_03_old_hole'),
                 contour_state=contour))
        if ops:
            panels.append(dict(uid=panel.get('uid'),designation=panel.get('designation'),surface_mesh=mesh,operations=ops))
    return dict(schema=1,can_render=counts['blocked']==0,counts=dict(counts),panels=panels,
                production_validated=False)
