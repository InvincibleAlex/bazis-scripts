"""Bind explicitly supplied, archived native evidence to a Wireframe replay."""
import argparse
import hashlib
import json
from pathlib import Path
from wf.articles import split_native


def attach(geometry, report, source_digest, textures):
    panels={str(p['uid']):p for p in report['panels']}
    captured={o['uid']:o for o in geometry['objects'] if o['role']=='panel'}
    hardware={str(p['uid']):p for p in report['hardware']}
    drawn_hardware={o['uid']:o for o in geometry['objects'] if o['role']=='hardware'}
    if (geometry['source']['identity']!=report['model'] or panels.keys()!=captured.keys()
            or hardware.keys()!=drawn_hardware.keys()):
        raise ValueError('Archived evidence domain incompatible with the drawing')
    for uid,p in [*panels.items(),*hardware.items()]:
        obj=(captured if uid in panels else drawn_hardware)[uid]
        if any(obj.get(k)!=p.get(k) for k in ('name','designation','frame','edges','parent')):
            raise ValueError(f'Archived geometry evidence mismatch {uid}')
    rows=[]
    uncertain={'materials':[],'edges':[],'hardware':[]}
    for uid,p in panels.items():
        raw=p.get('technical_material')
        name,code=split_native(raw)
        if name:
            rows.append(dict(section='materials',name=name,code=code,uid=uid,
                thickness=p.get('thickness'),kind='substrate',texture=textures.get(raw),
                native_attributes={k:p.get(k) for k in ('technical_material','thickness','appearance','dimension_properties')},
                source='BAZIS panel.MaterialName (archived)'))
        else:
            uncertain['materials'].append(uid)
        comparison=p.get('module_comparison') or {}
        for key,section,kind in (('bands','edges','edge'),('layers','materials','layer')):
            if comparison.get('complete') is not True or not isinstance(comparison.get(key),list):
                uncertain[section].append(uid)
            for index,item in enumerate(comparison.get(key) or []):
                name,code=split_native(item.get('Material'))
                if not name:
                    uncertain[section].append(uid)
                rows.append(dict(section=section,name=name,code=code,uid=uid,element=item.get('ElemIndex',index),
                    thickness=item.get('Thickness'),kind=kind,
                    variant=[item.get(k) for k in ('Sign','Width')] if key=='bands' else [],
                    texture=textures.get(item.get('Material')) if key=='layers' else None,
                    native_attributes=item,source='BAZIS '+key+' (archived)'))
    xml=report.get('_native_xml') or {}
    if xml.get('scope')!='whole_model' or xml.get('model')!=report['model'] or not xml.get('xml_sha256'):
        raise ValueError('Archived XML evidence incompatible with the drawing')
    profile_uids={str(o['uid']) for o in geometry['objects'] if o['role']=='profile'}
    native_profiles=set()
    for profile in report.get('native_profile_cut',[]):
        uid=str(profile.get('uid'))
        if uid not in profile_uids:
            continue
        name,code=split_native(profile.get('material_raw'))
        if not name:
            uncertain['materials'].append(uid)
            continue
        native_profiles.add((name,code))
        rows.append(dict(section='materials',name=name,code=code,uid=uid,
            kind='profile_material',native_attributes=profile,source='BAZIS profile material (archived)'))
    for profile in xml.get('profile_cut_xml',[]):
        name,code=profile.get('material'),profile.get('article')
        if name and code and (name,code) not in native_profiles:
            rows.append(dict(section='materials',name=name,code=code,kind='profile_material',
                native_attributes=profile,source='BAZIS XML profile (archived)',document={'path':profile.get('path'),
                    'xml':xml['xml'],'sha256':xml['xml_sha256']}))
    for row in xml['hardware']:
        _,code,name,_=row
        # Object candidates are helpful diagnostics, but do not prove a commercial relationship.
        candidates=[uid for uid,p in hardware.items() if p.get('article')==code and p.get('name')==name and code]
        rows.append(dict(section='hardware',name=name,code=code,kind='commercial',
            native_attributes={'name':name,'code':code},source='BAZIS XML commercial rows (archived PAIC receipt)',
            document={'xml':xml['xml'],'sha256':xml['xml_sha256'],'row':row[0],'candidate_uids':candidates}))
    uncertain['hardware']=[{'type':x.get('kind'),'name':x.get('name'),'code':x.get('article')}
                            for x in xml.get('exceptions',[])]
    uncertain['hardware'] += [dict(type='native_carrier_unreconciled',uid=uid,
        parent=p.get('parent'),name=p.get('name'),code=p.get('article')) for uid,p in hardware.items()]
    states={k:('incomplete' if v or k=='hardware' else 'captured') for k,v in uncertain.items()}
    if states['edges']=='captured' and not any(r['section']=='edges' for r in rows):
        states['edges']='empty'
    geometry['article_evidence']=dict(rows=rows,states=states,unresolved=uncertain,
        provenance={'capture_sha256':source_digest,'native_revision_proven':False,
                    'archived_xml_revision':xml.get('revision')})
    return geometry


if __name__=='__main__':
    parser=argparse.ArgumentParser()
    for key in ('geometry','archive','output'):
        parser.add_argument(key,type=Path)
    parser.add_argument('--verified-texture',type=Path)
    parser.add_argument('--verified-product-views',type=Path)
    a=parser.parse_args()
    raw=a.archive.read_bytes()
    textures=json.loads(a.verified_texture.read_bytes()) if a.verified_texture else {}
    result=attach(json.loads(a.geometry.read_bytes()),json.loads(raw)['report'],hashlib.sha256(raw).hexdigest(),textures)
    if a.verified_product_views:
        proof=json.loads(a.verified_product_views.read_bytes())
        archived=json.loads(raw)['report']['_native_xml']
        if proof['model']!=result['source']['identity'] or proof['saved_model_sha256']!=archived['model_sha256']:
            raise ValueError('Product geometry evidence is outside the archived model identity')
        result['article_evidence']['product_views']=proof['views']
    with a.output.open('x',encoding='utf-8') as f:
        json.dump(result,f,ensure_ascii=False,separators=(',',':'))
