"""Adapt an explicitly supplied PAIC evidence capture without loading Export Cote."""
import argparse
import hashlib
import json
from pathlib import Path
import sys
sys.path.insert(0,str(Path(__file__).resolve().parent))
from wf.capture import SCHEMA, normalize


def adapt(data, source_hash):
    entities = {}
    groups = ('panels','hardware','profile_geometry')
    explicit = {obj['id'] for group in groups for obj in data[group]}
    for node in data['nodes']:
        if node['id'] not in explicit:
            entities[node['id']] = dict(id=node['id'],role='assembly',parent=node.get('parent'),
                                        frame=node.get('frame'),visible=True)
    for group, role in zip(groups,('panel','hardware','profile')):
        for obj in data[group]:
            if obj['id'] in entities:
                raise ValueError('Identificator repetat în sursă')
            approximate = bool(obj.get('approximate_components')) or (
                role == 'panel' and obj.get('geometry_source') != 'BAZIS Edges.GVertices')
            entities[obj['id']] = dict(id=obj['id'],uid=str(obj['uid']) if obj.get('uid') is not None else None,parent=obj.get('parent'),
                name=obj.get('name'),designation=obj.get('designation'),role=role,
                frame=obj.get('frame'),visible=not bool(obj.get('hidden') or obj.get('source_hidden')),
                edge_status='unavailable' if approximate else 'native',edges=obj.get('edges'),
                faces=obj.get('native_faces') or obj.get('drill_surface_triangles') or [],
                evidence=dict(native_type=obj.get('native_type'),contour=obj.get('native_contour'),
                              layer_count=len((obj.get('module_comparison') or {}).get('layers',[])),
                              mesh_absence_reason=(None if obj.get('native_faces') or obj.get('drill_surface_triangles') else
                                  'hardware_renderer_capture_has_no_surface_channel' if role=='hardware' else
                                  'panel_no_drilling_surface_capture_not_requested' if role=='panel' and not obj.get('holes') else
                                  'native_surface_capture_failed_or_not_recorded'),
                              mesh_source=('native_faces' if obj.get('native_faces') else
                                  'drill_surface_triangles' if obj.get('drill_surface_triangles') else None)))
    raw = dict(schema=SCHEMA, units='mm', edge_space='global', objects=list(entities.values()),
               native_inventory=data.get('_panel_inventory'),
               source=dict(identity=data['model'], label=data.get('order',{}).get('product_name') or 'Model',
                           mode='replay_pasiv_PAIC', build='BAZIS 2022.12.21.36090',
                           scope='whole_model', configuration='necunoscută', sha256=source_hash))
    normalize(raw)
    return raw


def main():
    p=argparse.ArgumentParser()
    p.add_argument('source',type=Path)
    p.add_argument('capture',type=Path)
    a=p.parse_args()
    raw=a.source.read_bytes()
    result=adapt(json.loads(raw),hashlib.sha256(raw).hexdigest())
    with a.capture.open('x',encoding='utf8') as f:
        json.dump(result,f,ensure_ascii=False,separators=(',',':'))


if __name__=='__main__':
    main()
