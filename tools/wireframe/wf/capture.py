"""WF-02 immutable capture and validation. Coordinates are millimetres."""
import math
from .surface import validate_surface

SCHEMA = 'paic.wireframe.capture/1'
ROLES = {'assembly', 'panel', 'hardware', 'profile', 'solid', 'auxiliary', 'unclassified'}


def require(condition, reason):
    if not condition:
        raise ValueError(reason)


def vector(point):
    require(isinstance(point, list) and len(point) == 3 and all(
        type(value) in (int, float) and math.isfinite(value) for value in point),
        'Coordonate 3D invalide')
    return tuple(point)


def dot(a, b):
    return sum(x*y for x, y in zip(a, b))


def cross(a, b):
    x, y, z = a
    u, v, w = b
    return y*w-z*v, z*u-x*w, x*v-y*u


def frame_info(frame):
    require(isinstance(frame, dict), 'Cadru absent sau invalid')
    origin = vector(frame.get('origin'))
    axes = [vector(axis) for axis in frame.get('axes', [])]
    require(len(axes) == 3, 'Cadrul necesită trei axe')
    # Source frames from BAZIS may contain cancellation residuals. Do not
    # repair them or compare technological lengths using this threshold.
    require(all(abs(dot(axis, other)-(i == j)) <= 1e-6
                for i, axis in enumerate(axes) for j, other in enumerate(axes)),
            'Cadrul nu este ortonormal')
    return origin, axes, dot(axes[0], cross(axes[1], axes[2]))


class Geometry(list):
    def __init__(self):
        super().__init__()
        self.faces = {}
        self.edge_indexes = {}
        self.uids = {}
        self.inventory = []
        self.mesh_diagnostics = {}

def normalize(raw, picture_only=False):
    require(isinstance(raw, dict) and raw.get('schema') == SCHEMA, 'Schema capturii este necunoscută')
    require(raw.get('units') == 'mm' and raw.get('edge_space') == 'global', 'Unități sau spațiu incompatibil')
    source = raw.get('source')
    require(isinstance(source, dict) and all(isinstance(source.get(k), str) and source[k]
            for k in ('identity', 'build', 'mode', 'configuration', 'scope', 'sha256')),
            'Proveniență incompletă')
    require(source['scope'] in ('whole_model', 'selection') and source['configuration'] in ('montaj','ofertare','necunoscută'),
            'Scop sau configurație incompatibilă')
    require(len(source['sha256']) == 64 and all(c in '0123456789abcdef' for c in source['sha256']),
            'Amprentă de sursă invalidă')
    objects = raw.get('objects')
    require(isinstance(objects, list) and objects, 'Inventar invalid')
    ids = {}
    native_inventory=raw.get('native_inventory')
    require(native_inventory is None or isinstance(native_inventory,dict) and
            native_inventory.get('complete') is True and isinstance(native_inventory.get('objects'),list),
            'Inventar nativ atașat incomplet')
    uids = set()
    draw = Geometry()
    draw.native_inventory = native_inventory
    draw.f03_references = raw.get('f03_references', [])
    for obj in objects:
        require(isinstance(obj, dict), 'Obiect invalid')
        key, role, uid = obj.get('id'), obj.get('role'), obj.get('uid')
        require(isinstance(key, str) and key and key not in ids and role in ROLES, 'ID duplicat sau rol invalid')
        require('parent' in obj, f'Proprietar nespecificat {key}')
        if uid is not None:
            require(isinstance(uid, str) and uid and uid not in uids, f'UID invalid sau duplicat {key}')
            uids.add(uid)
        ids[key] = obj
        draw.inventory.append(dict(id=key,uid=uid,parent=obj['parent'],role=role,visible=obj.get('visible'),surface_status=obj.get('surface_status') or ('native' if obj.get('faces') else 'unavailable')))
        if obj.get('native_type_diagnostic'):
            draw.inventory[-1]['native_type_diagnostic']=obj['native_type_diagnostic']
        if role == 'assembly' and obj.get('assembly_unit') is True:
            draw.inventory[-1].update(assembly_unit=True, name=obj.get('name'), designation=obj.get('designation'))
        if uid is not None:draw.uids[key]=uid
        frame = obj.get('frame')
        handedness = frame_info(frame)[2] if frame is not None else None
        require(type(obj.get('visible')) is bool, f'Vizibilitate necunoscută {key}')
        if role in ('assembly','auxiliary','unclassified') or not obj['visible']:
            continue
        require(uid is not None, f'UID absent {key}')
        lines = obj.get('edges')
        edge_status=obj.get('edge_status')
        edge_capture=obj.get('edge_capture')
        if role=='hardware' and edge_status=='inventory_only':
            require(lines==[] and obj.get('edge_refs')==[] and isinstance(edge_capture,dict)
                    and edge_capture.get('status')=='inventory_only' and edge_capture.get('missing_components'),
                    f'Diagnostic de geometrie incomplet pentru feronerie UID {uid}')
            faces=obj.get('faces',[])
            require(isinstance(faces,list),f'Suprafețe invalide {uid}')
            surface_report=validate_surface(obj,faces,uid,frame_info,vector,require)
            draw.inventory[-1].update(edge_status=edge_status,edge_capture=edge_capture)
            draw.mesh_diagnostics[uid]=dict(role=role,native_transfer=surface_report,
                                          edge_status=edge_status,edge_capture=edge_capture)
            continue
        mesh_source=(role=='hardware' or (role=='solid' and (obj.get('native_type_diagnostic') or {}).get('state')=='native_mesh_unclassified_solid'))
        mesh_wire=(mesh_source and edge_status=='mesh_boundary' and isinstance(edge_capture,dict)
                   and edge_capture.get('status')=='mesh_boundary'
                   and type(edge_capture.get('recovered_segments')) is int
                   and edge_capture['recovered_segments']>0)
        require((edge_status=='native' or mesh_wire) and isinstance(lines,list) and lines,
                f'Geometrie nativă obligatorie indisponibilă pentru UID {uid}')
        segments = []
        native_refs=obj.get('edge_refs')
        require(native_refs is None or isinstance(native_refs,list) and len(native_refs)==len(lines)
                and all(isinstance(ref,list) and len(ref)==3 and all(type(i) is int and i>=0 for i in ref)
                        for ref in native_refs),f'Referințe de muchii invalide {uid}')
        edge_indexes=[]
        for native_index,line in enumerate(lines):
            require(isinstance(line, list) and len(line) == 2, f'Segment invalid {uid}')
            a, b = map(vector,line)
            if a != b:
                segments.append((a,b))
                edge_indexes.append(native_refs[native_index] if native_refs is not None else native_index)
        require(segments, f'Geometrie degenerată {uid}')
        faces=obj.get('faces',[])
        require(isinstance(faces,list),f'Suprafețe invalide {uid}')
        if source.get('surface_contract') is not None:
            require(source['surface_contract']=='paic.wireframe.surface/1' and 'surface_mesh' in obj
                    and isinstance(obj.get('appearance'),dict),f'Extensie de suprafață incompletă {uid}')
        surface_report=validate_surface(obj,faces,uid,frame_info,vector,require)
        clean=[]
        for triangle in faces:
            require(isinstance(triangle,list) and len(triangle)==3,f'Triunghi invalid {uid}')
            a,b,c=map(vector,triangle)
            normal=cross(tuple(y-x for x,y in zip(a,b)),tuple(y-x for x,y in zip(a,c)))
            require(all(map(math.isfinite,normal)),f'Normală nedefinită {uid}')
            if any(normal):clean.append((a,b,c))
        if clean:draw.faces[key]=clean
        draw.edge_indexes[key]=edge_indexes
        draw.mesh_diagnostics[uid]=dict(role=role,degenerate_edges=len(lines)-len(segments),
                                        reason=(obj.get('evidence') or {}).get('mesh_absence_reason'),
                                        input_triangles=len(faces),eligible_triangles=len(clean),degenerate_triangles=len(faces)-len(clean),
                                        source=(obj.get('evidence') or {}).get('mesh_source'),
                                        surface_status=obj.get('surface_status') or (
                                            'native' if clean else 'invalid' if faces else 'unavailable'))
        if edge_capture:
            draw.inventory[-1].update(edge_status=edge_status,edge_capture=edge_capture)
            draw.mesh_diagnostics[uid].update(edge_status=edge_status,edge_capture=edge_capture)
        if surface_report:
            draw.mesh_diagnostics[uid]['native_transfer']=surface_report
            if faces and len(clean)!=len(faces):
                draw.mesh_diagnostics[uid]['surface_status']='invalid' if not clean else 'partial'

        draw.append((key, role, handedness, segments))
    require(sum(o['parent'] is None for o in objects) == 1, 'Rădăcină unică obligatorie')
    for key in ids:
        seen = set()
        current = key
        while current is not None:
            require(isinstance(current,str) and current in ids and current not in seen, f'Ierarhie invalidă la {key}')
            seen.add(current)
            current = ids[current]['parent']
    require(draw or (picture_only and len(objects)==1 and objects[0]['role']=='assembly'),
            'Captură fără geometrie reprezentabilă')
    return source, draw
