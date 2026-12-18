"""WF-03.2 surface transfer validation without inferred topology."""
import math

SURFACE_STATES = {'native', 'absent', 'inaccessible', 'empty', 'invalid', 'limited', 'unavailable'}


def validate_surface(obj, faces, uid, frame_info, vector, require):
    mesh = obj.get('surface_mesh')
    if mesh is None:
        return {}
    status = obj.get('surface_status')
    require(status in SURFACE_STATES and isinstance(mesh, dict), f'Contract suprafețe invalid {uid}')
    require(mesh.get('grouping') == 'native_triangle_list'
            and mesh.get('local_space') == 'object_local'
            and mesh.get('global_space') == 'global', f'Proveniență suprafețe invalidă {uid}')
    groups, local = mesh.get('groups'), mesh.get('local_triangles')
    require(isinstance(groups,list) and isinstance(local,list) and len(local)==len(faces)
            and bool(faces)==(status=='native') and (bool(groups) or not faces),
            f'Canale de suprafață inconsecvente {uid}')
    attrs=mesh.get('triangle_attributes')
    require(isinstance(attrs,list) and len(attrs)==len(faces), f'Atribute de triunghi incomplete {uid}')
    attribute_states={}
    for index, row in enumerate(attrs):
        require(isinstance(row,dict), f'Atribute de triunghi invalide {uid}/{index}')
        for key in ('Normal','Normal1','Normal2','Normal3','TexCoord1','TexCoord2','TexCoord3'):
            field=row.get(key)
            require(isinstance(field,dict) and field.get('state') in ('available','absent','invalid','inaccessible'),
                    f'Stare atribut invalidă {uid}/{index}/{key}')
            state=field['state']
            if state=='available':
                value=field.get('value')
                size=2 if key.startswith('TexCoord') else 3
                require(isinstance(value,list) and len(value)==size and
                        all(type(v) in (float,int) and math.isfinite(v) for v in value),
                        f'Valoare atribut invalidă {uid}/{index}/{key}')
                if size==3 and not any(value):
                    state='zero_normal'
            counts=attribute_states.setdefault(key,{})
            counts[state]=counts.get(state,0)+1
    offset=0
    for index, group in enumerate(groups):
        require(isinstance(group,dict) and group.get('list_index')==index
                and group.get('start')==offset and type(group.get('count')) is int
                and group['count']>=0, f'Interval de triunghiuri invalid {uid}/{index}')
        offset+=group['count']
    require(offset==len(faces), f'Liste de suprafețe incomplete {uid}')
    edge_uses={}
    mismatched=[]
    normal_signs={'aligned_winding':0,'opposed_winding':0,'zero_dot':0}
    if faces:
        origin, axes, determinant=frame_info(obj.get('frame'))
        for index,(raw, world) in enumerate(zip(local,faces)):
            require(isinstance(raw,list) and len(raw)==3 and isinstance(world,list) and len(world)==3,
                    f'Triunghi local/global invalid {uid}/{index}')
            a,b,c=map(vector,raw)
            ab=[y-x for x,y in zip(a,b)]
            ac=[y-x for x,y in zip(a,c)]
            normal=(ab[1]*ac[2]-ab[2]*ac[1],ab[2]*ac[0]-ab[0]*ac[2],ab[0]*ac[1]-ab[1]*ac[0])
            require(all(map(math.isfinite,normal)), f'Normală locală nedefinită {uid}/{index}')
            if any(normal):
                for start,end in ((a,b),(b,c),(c,a)):
                    edge=tuple(sorted((start,end)))
                    edge_uses[edge]=edge_uses.get(edge,0)+1
                native=attrs[index]['Normal'].get('value')
                if native:
                    sign=math.fsum(x*y for x,y in zip(normal,native))
                    label='aligned_winding' if sign>0 else 'opposed_winding' if sign<0 else 'zero_dot'
                    normal_signs[label]+=1
            agrees=True
            for point,target in zip((a,b,c),map(vector,world)):
                for axis in range(3):
                    terms=[origin[axis],*(point[i]*axes[i][axis] for i in range(3))]
                    calculated=math.fsum(terms)
                    # Unit basis recovered by subtracting two global points.
                    # Include propagation of that subtraction through the vertex.
                    resolution=32*(math.ulp(max(map(abs,[*terms,target[axis]])))
                        +sum(abs(value) for value in point)*math.ulp(abs(origin[axis])+1))
                    if abs(calculated-target[axis])>resolution:
                        agrees=False
            # BAZIS sometimes reports local triangles in another space (e.g. bodies inside a
            # subtraction or mirrored blocks). The drawing uses the global triangles, so record
            # the disagreement instead of stopping the export.
            if not agrees:
                mismatched.append(index)
    else:
        determinant=None
    return {'carrier':mesh.get('source'),'group_count':len(groups),
            'reason':mesh.get('reason'),'failed_list':mesh.get('failed_list'),
            'failed_triangle':mesh.get('failed_triangle'),'channels':mesh.get('channels'),
            'attribute_states':attribute_states,'normal_sign_vs_local_winding':normal_signs,
            'exact_edge_incidence':{'single':sum(n==1 for n in edge_uses.values()),
                'paired':sum(n==2 for n in edge_uses.values()),'multiple':sum(n>2 for n in edge_uses.values())},'determinant':determinant,
            'local_transform_mismatch':{'count':len(mismatched),'first':mismatched[:5]},'topology':'unverified','outward_normals':'unverified'}
