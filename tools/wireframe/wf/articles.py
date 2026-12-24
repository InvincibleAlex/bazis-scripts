"""Identity and visual evidence for F01, independent of the drawing inventory."""
from hashlib import sha256
from collections import defaultdict
from decimal import Decimal, InvalidOperation
from io import BytesIO
import json
from pathlib import Path
import math
import re
import unicodedata
import xml.etree.ElementTree as ET

from PIL import Image
from wf.projection import views
from wf.capture import dot

SECTIONS={'materials':'MATERIALE','edges':'CANTURI','hardware':'FERONERIE'}


def split_native(raw):
    name, sep, code=str(raw or '').partition('\r')
    return name.strip(), code.strip() if sep else ''


def native_field(fields, key):
    item=(fields or {}).get(key,{})
    return item.get('value') if item.get('state')=='available' else None


def native_color_sample(name, code, rows):
    colors = []
    for row in rows:
        evidence = row.get('native_attributes') or {}
        fields = (evidence.get('material') or {}).get('fields', {})
        declared = native_field(fields, 'MaterialName')
        if split_native(declared) != (name, code):
            continue
        if (row.get('texture') or any(row.get('textures') or [])) and not (
                native_field(fields,'Path') or native_field(fields,'PathAbsolute')):
            return None
        texture = fields.get('TextureObject', {}).get('state')
        value = native_field(fields, 'DiffuseColor')
        if texture != 'absent':
            return None
        if native_field(fields, 'ColorUse') is not True or type(value) is not int or not 0 <= value <= 0xFFFFFF:
            return None
        colors.append((value, row.get('uid')))
    if not colors or len({value for value, _ in colors}) != 1:
        return None
    value = colors[0][0]
    rgb = [(value >> shift) & 255 for shift in (0, 8, 16)]
    return dict(status='verified', kind='native_color', rgb=rgb, diffuse_color=value,
                source='BAZIS Material.DiffuseColor', encoding='Windows COLORREF',
                uids=[uid for _, uid in colors],
                sha256=sha256(bytes(rgb)).hexdigest(),
                selection_rule='ColorUse active; DiffuseColor available; no native TextureObject',
                texture_references_preserved=True)


def profile_identity(proof):
    """Exact native section, material identity and appearance. Length is separate."""
    section=proof.get('profile_section')
    material=proof.get('material',{})
    if not section or material.get('identity_match') is not True:
        return None
    fields=material.get('fields',{})
    keys=('MaterialName','Path','ColorUse','DiffuseColor','TransparentValue')
    if any(fields.get(key,{}).get('state')!='available' for key in keys):
        return None
    return sha256(json.dumps([section,[native_field(fields,key) for key in keys]],
                             ensure_ascii=False,separators=(',',':')).encode()).hexdigest()


def hardware_components(inventory, root_uid):
    """Retain the native tree and select coded physical components bottom up."""
    nodes=inventory.get('nodes', [])
    children=[[] for _ in nodes]
    issues=[]
    rows=[]
    if inventory.get('state')!='read' or not nodes:
        issues.append(dict(uid=root_uid,reason='incomplete_hardware_inventory'))
    for index,node in enumerate(nodes):
        parent=node.get('parent')
        if type(parent) is int and 0<=parent<index:
            children[parent].append(index)
        elif index or parent is not None:
            issues.append(dict(uid=node.get('uid'),reason='invalid_hardware_parent'))
    covered=set()
    for index in reversed(range(len(nodes))):
        node=nodes[index]
        if node.get('auxiliary'):
            continue
        name,code=split_native(node.get('name'))
        uid=node.get('uid')
        has_component=any(child in covered for child in children[index])
        physical=type(node.get('edges')) is int and node['edges']>0
        issue=node.get('issue')
        if issue or node.get('children',0)!=len(children[index]):
            issues.append(dict(uid=uid,reason=issue or 'incomplete_children'))
        if has_component:
            covered.add(index)
            continue
        if name and code and (physical or node.get('fastener') is True) and not issue:
            rows.append(dict(section='hardware',name=name,code=code,uid=uid,kind='commercial',
                             source='BAZIS hardware component Name',root_uid=root_uid,node=index,
                             variant=[node['material']] if node.get('material') else []))
            covered.add(index)
        elif not children[index] and not issue:
            issues.append(dict(uid=uid,reason='physical_or_commercial_identity_unconfirmed'))
    return rows,issues


def profile_products(objects):
    """Purchased products built only from profiles: {profile id: product object}.

    The capture opens such a product like an assembly so that its profiles can be drawn;
    its native name still carries the article code."""
    children=defaultdict(list)
    for obj in objects:
        children[obj.get('parent')].append(obj)
    owners={}
    for obj in objects:
        name,code=split_native(obj.get('name'))
        parts=children.get(obj.get('id'),[]) if obj.get('id') is not None else []
        if obj.get('role')=='assembly' and name and code and parts and all(x.get('role')=='profile' for x in parts):
            owners.update({part['id']:obj for part in parts})
    return owners


def from_capture(payload):
    products=profile_products(payload['objects'])
    listed=set()
    rows=[]
    unknown={k:[] for k in SECTIONS}
    panels=0
    hardware_trees=[]
    geometry_only=[]
    for obj in payload['objects']:
        uid=obj.get('uid')
        if obj['role'] not in ('panel','hardware','profile','solid'):
            continue
        product=products.get(obj.get('id'))
        if product is not None:
            # The bought article is listed, not the profiles it is made of.
            if product['id'] not in listed:
                listed.add(product['id'])
                name,code=split_native(product['name'])
                rows.append(dict(section='hardware',name=name,code=code,uid=product.get('uid'),kind='commercial',
                                 source='BAZIS purchased product Name',root_uid=product.get('uid'),
                                 profile_product=True))
                if payload.get('source', {}).get('scope') == 'selection':
                    rows[-1]['selected_component']=True
            continue
        proof=obj.get('appearance',{})
        common=proof.get('object',{})
        if obj['role']=='hardware':
            if 'hardware_inventory' in obj:
                inventory=obj['hardware_inventory']
                components,issues=hardware_components(inventory,uid)
                if payload.get('source', {}).get('scope') == 'selection':
                    for component in components:
                        component['selected_component'] = True
                rows.extend(components)
                hardware_trees.append(dict(uid=uid,inventory=inventory,issues=issues))
                if issues or not components:
                    unknown['hardware'].append(uid)
                continue
            name, code=split_native(obj.get('name'))
            rows.append(dict(section='hardware',name=name,code=code,uid=uid,
                             source='BAZIS object.Name',kind='native_carrier_unreconciled'))
            unknown['hardware'].append(uid)
            continue
        if obj['role']=='solid':
            diagnostic=obj.get('native_type_diagnostic') or {}
            if (diagnostic.get('state')=='native_edges_unclassified_solid'
                    and len(obj.get('edges',()))==1 and not obj.get('faces')
                    and not native_field(common,'MaterialName')):
                geometry_only.append(dict(uid=uid,name=obj.get('name'),
                                          reason='isolated native line without commercial material evidence'))
                continue
            rows.append(dict(section='materials',uid=uid,name=obj.get('name'),kind='undetermined_solid',source='BAZIS solid carrier'))
            continue
        if obj['role']=='panel':
            panels+=1
        raw=native_field(common,'MaterialName')
        name,code=split_native(raw)
        mat=proof.get('material',{}).get('fields',{})
        same_material=bool(raw and native_field(mat,'MaterialName')==raw)
        textures=[native_field(mat,k) for k in ('Path','PathAbsolute')] if same_material else []
        if name:
            rows.append(dict(section='materials',name=name,code=code,uid=uid,
                             thickness=native_field(common,'Thickness') if obj['role']=='panel' else None,textures=textures,
                             native_attributes=proof,source='BAZIS MaterialName',kind='substrate' if obj['role']=='panel' else 'profile_material'))
            if obj['role']=='profile':
                rows[-1].update(profile_identity=profile_identity(proof),
                               native_thickness=native_field(common,'Thickness'),
                               native_length=native_field(common,'GetRealLength'))
        else:
            if obj['role']=='profile':
                rows.append(dict(section='materials',kind='profile_material',name=obj.get('name'),uid=uid,
                    source='BAZIS profile carrier; material identity unavailable'))
                unknown['hardware'].append(uid)
            else:
                unknown['materials'].append(uid)
        if obj['role']!='panel':
            continue
        for key,section in (('Butts','edges'),('Plastics','materials')):
            group=proof.get(key,{})
            if group.get('state') not in ('available','empty') or (
                    group.get('state')=='available' and len(group.get('items',[]))!=group.get('count',{}).get('value')):
                unknown[section].append(uid)
            for entry in group.get('items',[]):
                fields=entry.get('fields',{})
                name,code=split_native(native_field(fields,'Material'))
                if not name:
                    unknown[section].append(uid)
                    continue
                rows.append(dict(section=section,name=name,code=code,uid=uid,
                    kind='edge' if key=='Butts' else 'layer',source='BAZIS panel.'+key,
                    element=entry['index'],native_attributes=fields,thickness=native_field(fields,'Thickness'),
                    variant=[native_field(fields,k) for k in ('Sign','Width') if k in fields]))
    states={key:'incomplete' for key in SECTIONS}
    for section in ('materials','edges'):
        if panels and not unknown[section]:
            states[section]='captured' if any(r['section']==section and
                r['kind'] in ('substrate','layer','edge') for r in rows) else 'empty'
    return dict(rows=rows,states=states,unresolved=unknown,hardware_trees=hardware_trees,
                geometry_only=geometry_only,provenance='Native carriers; commercial coverage unverified')


def plain(text):
    """Group names and codes compared without case, diacritics or extra spaces."""
    folded=unicodedata.normalize('NFKD',str(text or '').casefold())
    return ' '.join(''.join(c for c in folded if not unicodedata.combining(c)).split())


def hide_connectors(evidence, groups, rules):
    """Drop connectors (screws, dowels, Minifix...) from the F1 hardware list.

    groups: {BAZIS material id: [group names, from the item's own group up to the root]};
    rules: {"ascunde_grupe": [...], "arata_grupe": [...], "ascunde_coduri": [...], "arata_coduri": [...]}.
    A row is hidden when every material id behind it sits in a hidden group (at any level)
    and in no group to show,
    or when its code is listed to hide; a code listed to show always stays.
    Returns the hidden rows; evidence['rows'] keeps the others."""
    hidden_groups={plain(x) for x in rules.get('ascunde_grupe') or []}
    show_groups={plain(x) for x in rules.get('arata_grupe') or []}
    hide_codes={plain(x) for x in rules.get('ascunde_coduri') or []}
    show_codes={plain(x) for x in rules.get('arata_coduri') or []}
    kept,hidden=[],[]
    for row in evidence['rows']:
        if row.get('section')!='hardware':
            kept.append(row)
            continue
        code=plain(row.get('code'))
        chains=[groups.get(str(i)) for i in row.get('material_ids') or []]
        by_group=bool(chains) and all(chain and any(plain(g) in hidden_groups for g in chain)
                                      and not any(plain(g) in show_groups for g in chain) for chain in chains)
        if code and code in show_codes:
            kept.append(row)
        elif (code and code in hide_codes) or by_group:
            hidden.append(dict(code=row.get('code'),name=row.get('name'),
                               groups=next((c for c in chains if c),None)))
        else:
            kept.append(row)
    evidence['rows']=kept
    evidence['hidden_hardware']=hidden
    return hidden


def restrict_commercial_xml(data, selection):
    """Keep only uniquely identified native blocks, using their XML subtrees."""
    root=ET.fromstring(data)
    products=root.findall('Изделие')
    if len(products)!=1 or not selection:
        raise ValueError('Selecția nu poate fi identificată în XML.')
    product=products[0]
    children=product.find('СписокЭлементов')
    if children is None:
        raise ValueError('XML-ul nu conține ierarhia modelului.')
    blocks=product.findall('.//СписокЭлементов/*')
    matches=[]
    for item in selection:
        name=item['name'].strip()
        mark=item['designation'].strip()
        candidates=[node for node in blocks if node.findtext('ТипОбъекта')=='Блок'
                    and node.findtext('Обозначение','').strip()==mark
                    and node.findtext('Наименование','').strip()==name]
        if (item['role']!='assembly' or not mark or not name or len(candidates)!=1
                or candidates[0].findtext('Количество','1').strip()!='1'
                or candidates[0] in matches):
            raise ValueError(f'Modulul {name!r} ({mark}) nu are o asociere unică în XML.')
        matches.append(candidates[0])
    product.remove(children)
    for material in product.findall('ОсновнойМатериал'):
        product.remove(material)
    ET.SubElement(product,'СписокЭлементов').extend(matches)
    return ET.tostring(root, encoding='utf-8')


def apply_commercial_specification(evidence, data, expected_hash, *, thumbnails=None, scoped=False, all_hardware=False):
    """Hardware (M3) and purchased products with their hierarchical quantities.

    A purchased product ('Сборка' with its own material) counts as one article whatever its
    material class; its contents are not listed separately."""
    if sha256(data).hexdigest()!=expected_hash:
        raise ValueError('Amprenta specificației comerciale native diferă de captură.')
    root=ET.fromstring(data)
    products=root.findall('Изделие')
    if (root.tag!='Проект' or not root.get('Версия') or len(products)!=1 or
            products[0].findtext('ТипОбъекта')!='Модель' or
            Decimal(products[0].findtext('Количество','0').strip())!=1):
        raise ValueError('Specificația comercială nu descrie un model integral.')

    def number(value):
        try:
            n=Decimal(value.strip())
        except InvalidOperation:
            raise ValueError('Cantitate comercială nativă invalidă.') from None
        if not n.is_finite() or n<0:
            raise ValueError('Cantitate comercială nativă invalidă.')
        return n

    totals=defaultdict(Decimal)
    material_ids=defaultdict(set)
    profiles=defaultdict(Decimal)
    unspecified=[]
    model_units=[]
    manufacturers=defaultdict(set)
    inside=set()
    pending=[(products[0],Decimal(1),'0')]
    while pending:
        element,multiplier,position=pending.pop()
        item=element.find('ОсновнойМатериал')
        purchased=(element.findtext('ТипОбъекта')=='Сборка' and item is not None
                   and bool(item.findtext('Наименование','').strip()))
        count=multiplier*number(element.findtext('Количество','').strip() or '1')
        if item is not None:
            def value(key):
                return item.findtext(key,'').strip()
            if element.findtext('ТипОбъекта')=='Профиль':
                code,name=value('Код'),value('Наименование')
                if code and name and count:
                    profiles[code,name]+=count
            elif value('Класс')=='M3' or purchased:
                name,code,unit=value('Наименование'),value('Код'),value('ЕдИзм')
                # A purchase without a database link can still carry a native
                # model unit. Only use it for an unchanged, model-only quantity.
                if (purchased and not unit and value('ЕдИзмСМодели') in ('buc.','set')
                        and value('Количество') and value('КоличествоСМодели')
                        and number(value('Количество'))==number(value('КоличествоСМодели'))
                        and number(value('КоличествоПоСопут') or '0')==0
                        and number(value('Коэффициент') or '1')==1):
                    unit=value('ЕдИзмСМодели')
                    model_units.append(dict(code=code,name=name,node=position,unit=unit,
                                            source='ЕдИзмСМодели',quantity=value('Количество')))
                if name and (bool(unit) if all_hardware else unit in ('buc.','set')) and value('Количество'):
                    key=code,name,unit,value('SyncID') or value('ID')
                    totals[key]+=multiplier*number(value('Количество'))
                    material_ids[key].add(value('ID'))
                    maker=value('Производитель')
                    if maker:
                        manufacturers[key].add(maker)
                else:
                    unspecified.append(dict(code=code,name=name,node=position))
        if purchased:
            inside.update((x.findtext('Код','').strip(),x.findtext('Наименование','').strip())
                          for x in element.findall('./СписокЭлементов//ОсновнойМатериал'))
            continue
        children=element.findall('./СписокЭлементов/*')
        pending.extend((child,count,f'{position}/{i}') for i,child in reversed(list(enumerate(children))))

    native=defaultdict(list)
    for row in evidence['rows']:
        if row['section']=='hardware':
            native[row['code'],row['name']].append(row)
    confirmed=[]
    identities=set()
    for key,count in totals.items():
        if not count:
            continue
        code,name,unit,material_id=key
        identities.add((code,name))
        refs=native.get((code,name),[])
        confirmed.append(dict(section='hardware',kind='commercial',code=code,name=name,
            source='BAZIS MakeXMLSpecification',document=expected_hash,commercial_id=(unit,material_id),
            quantity=format(count,'f'),unit=unit,native_refs=[dict(uid=r.get('uid'),root_uid=r.get('root_uid'))
                for r in refs],manufacturer=next(iter(manufacturers[key])) if len(manufacturers[key])==1 else None,
            # BAZIS material ids, for the group filter of the F1 hardware list.
            material_ids=sorted(i for i in material_ids[key] if i)))
        if thumbnails and len(material_ids[key])==1:
            local_id=next(iter(material_ids[key]))
            if local_id and (thumbnail:=thumbnails.get((local_id,name))):
                confirmed[-1]['bazis_thumbnail']=thumbnail
    evidence['commercial_reconciliation']=dict(sha256=expected_hash, source='native_xml_same_run',
        native_only=[dict(code=k[0],name=k[1],uids=[r.get('uid') for r in refs])
                     for k,refs in native.items() if k not in identities],
        xml_only=[dict(code=r['code'],name=r['name']) for r in confirmed if not r['native_refs']],
        incomplete_xml=unspecified,model_unit_fallbacks=model_units)
    if scoped:
        for row in confirmed:
            row['selected_xml_quantity']=True
    # Native rows the XML does not mention stay for a selection and for products made of profiles.
    evidence['rows']=[r for r in evidence['rows'] if r['section']!='hardware' or
                      ((scoped or r.get('profile_product')) and
                       (r['code'],r['name']) not in identities|inside)]+confirmed
    native_profiles=defaultdict(list)
    for row in evidence['rows']:
        if row['kind']=='profile_material':
            native_profiles[row.get('code'),row.get('name')].append(row)
    for (code,name),count in profiles.items():
        refs=native_profiles.get((code,name),[])
        documentary=dict(quantity=format(count,'f'),unit='buc.',document=expected_hash)
        if refs:
            refs[0].update(documentary)
        else:
            evidence['rows'].append(dict(documentary,section='materials',kind='profile_material',
                code=code,name=name,source='BAZIS MakeXMLSpecification (profil)'))
    evidence['states']['hardware']='incomplete' if unspecified else 'captured' if confirmed else 'empty'
    return evidence


def visual(root, paths):
    if not paths:
        return dict(status='no_verified_path')
    relative=next(iter(sorted(paths)))
    if not root:
        return dict(status='root_not_configured',native_path=relative,native_paths=sorted(paths))
    root=Path(root).resolve()
    resolved={(root/ref).resolve() for ref in paths}
    if len(resolved)!=1:
        return dict(status='conflicting_native_paths',native_paths=sorted(paths))
    path=resolved.pop()
    if not path.is_relative_to(root):
        return dict(status='outside_library',native_path=relative)
    reference=dict(native_path=relative,native_paths=sorted(paths),path=str(path))
    try:
        data=path.read_bytes()
    except FileNotFoundError:
        return dict(reference,status='missing_file')
    except OSError as exc:
        return dict(reference,status='inaccessible_file',error=type(exc).__name__)
    try:
        with Image.open(BytesIO(data)) as image:
            image.verify()
        with Image.open(BytesIO(data)) as image:
            image.load()
            w,h=image.size
            orientation=image.getexif().get(274,1)
    except (OSError,ValueError,Image.DecompressionBombError) as exc:
        return dict(reference,status='undecodable_file',sha256=sha256(data).hexdigest(),error=type(exc).__name__)
    return dict(reference,status='verified',sha256=sha256(data).hexdigest(),
                size=[w,h],orientation_metadata=orientation,kind='image',bytes=data)


def special_sample(section,name,rows):
    if section!='materials' or not any(r.get('source') in ('BAZIS MaterialName','BAZIS panel.Plastics')
                                      and r.get('native_attributes') for r in rows):
        return None
    label=''.join(c for c in unicodedata.normalize('NFKD',name.casefold()) if not unicodedata.combining(c))
    marker=re.match(r'^(oglinda|sticla)\b',label)
    if not marker:
        return None
    kind='mirror' if marker[1]=='oglinda' else (
        'smoked_glass' if re.search(r'\bfumur',label) else
        'colored_glass' if re.search(r'\bcolorat',label) else
        'clear_glass' if re.search(r'\b(transparent|clara)',label) else None)
    if not kind:
        return None
    return dict(status='verified',kind='conventional_material',material_class=kind,
                method='native_material_designation',photographic=False)


def catalog(evidence, texture_root, combine_panel_roles=False, library=None):
    from collections import defaultdict
    buckets=defaultdict(list)
    for i,row in enumerate(evidence['rows']):
        native_section=row['section']
        kind=row.get('kind')
        section={'substrate':'materials','layer':'materials','edge':'edges',
                 'profile_material':'hardware','commercial':'hardware',
                 'native_carrier_unreconciled':'hardware'}.get(kind)
        if section is None:
            raise ValueError(f'F01: rol editorial nedeterminat pentru {row.get("name")} '
                             f'(UID {row.get("uid")}, tip {kind}, categorie {native_section}).')
        name=row.get('name') or 'Denumire indisponibilă'
        code=row.get('code') or ''
        size=row.get('thickness')
        if type(size) not in (int,float) or not math.isfinite(size) or size<=0:
            size=None
        # Repeated native instances with the same explicit code, full name
        # and variant share one editorial card. Their UIDs remain separate.
        profile_key=row.get('profile_identity') if kind=='profile_material' and not code else None
        distinct=i if not code and not row.get('commercial_id') and not profile_key else None
        group_kind=kind
        if combine_panel_roles and kind in ('substrate','layer') and code and size is not None:
            group_kind='panel_material'
        # Resource evidence is resolved after identity grouping.
        display=tuple(sorted((row.get('display') or {}).items()))
        key=(section,name,code,size,group_kind,tuple(row.get('variant') or ()),distinct,display,
             tuple(row.get('commercial_id') or ()),profile_key)
        buckets[key].append(row)
    sections={k:[] for k in SECTIONS}
    for key,rows in buckets.items():
        section,name,code,size,kind,variant,distinct,display,commercial_id,profile_key=key
        roles=sorted({r['kind'] for r in rows})
        if kind=='panel_material':
            kind=roles[0] if len(roles)==1 else 'substrate_and_layer'
        paths={ref for r in rows for ref in [r.get('texture'),*(r.get('textures') or [])] if ref}
        sample=native_color_sample(name,code,rows) if section in ('materials','edges') else None
        if sample:
            asset=dict(sample,native_paths=sorted(paths))
        else:
            previews={r['bazis_thumbnail'] for r in rows if r.get('bazis_thumbnail')}
            thumbnail=None
            # The picture set in the BAZIS database comes first; the editorial register
            # is only a fallback when the database has no usable picture.
            if len(previews)==1:
                thumbnail=library.read_visual(previews) if library else visual(texture_root,previews)
            explicit=None
            if not (thumbnail and thumbnail['status']=='verified'):
                explicit=library.explicit_visual(section,name,code,variant) if library and section=='hardware' else None
            if thumbnail and thumbnail['status']=='verified':
                asset=dict(thumbnail,method='bazis_material_id_texture')
            elif explicit:
                asset=explicit
            else:
                asset=library.resolve(section,name,code,paths,variant) if library else visual(texture_root,paths)
            if asset['status']!='verified':
                conventional=special_sample(section,name,rows)
                if conventional:
                    asset=dict(conventional,previous_visual=asset['status'])
        if not paths and asset['status']!='verified' and section=='hardware' and code:
            matches=[p for p in evidence.get('product_views',[]) if (p['code'],p['name'])==(code,name)]
            if len(matches)==1:
                asset=product_wireframe(matches[0])
            elif len(matches)>1:
                asset=dict(status='ambiguous_product_geometry')
        sections[section].append(dict(name=name,code=code,thickness=size,kind=kind,
            manufacturers=sorted({r['manufacturer'] for r in rows if r.get('manufacturer')}),
            quantities=[dict(value=r['quantity'],unit=r['unit']) for r in rows if 'quantity' in r],
            selected_xml_quantities=[(r['quantity'],r['unit']) for r in rows if r.get('selected_xml_quantity')],
            selected_piece_count=sum(bool(r.get('selected_component')) for r in rows),
            profile_instances=[dict(uid=r['uid'],Thickness=r.get('native_thickness'),
                                    GetRealLength=r.get('native_length')) for r in rows if
                               r['kind']=='profile_material' and r.get('uid')],
            profile_identity=profile_key,
            variant=variant,visual=asset,editorial_section=section,native_kind=kind,native_roles=roles,display=dict(display),
            classification_reason={'substrate_and_layer':'exact_material_identity_with_multiple_native_roles','substrate':'panel_substrate','layer':'panel_lamination','edge':'edge_band',
                'profile_material':'native_or_xml_profile','commercial':'commercial_hardware',
                'native_carrier_unreconciled':'native_hardware_carrier_commercial_identity_pending'}[kind],refs=[{k:r[k] for k in ('source','uid','element','document','section','kind','native_attributes','root_uid','node','native_refs','commercial_id') if k in r} for r in rows],
            identity_status='unresolved' if distinct is not None or kind=='native_carrier_unreconciled' else 'documentary' if all('document' in row for row in rows) else 'native',
            rule='individual_evidence' if distinct is not None else 'section_name_code_thickness_kind_variant'))
    if library:
        from wf.library_index import editorial_edge_decor
        for edge in sections['edges']:
            if edge['visual']['status'] not in ('no_verified_path','candidate_only','missing_file'):
                continue
            prior=edge['visual']
            sample,reason=editorial_edge_decor(edge,sections['materials'])
            edge['visual']=dict(sample,prior_status=prior['status']) if sample else dict(prior,edge_decor_reason=reason)
    for rows in sections.values():
        rows.sort(key=lambda x:(x['name'].casefold(),x['code'],x['thickness'] or 0))
    return dict(sections=sections,states=evidence['states'],unresolved=evidence.get('unresolved',{}),
                hardware_trees=evidence.get('hardware_trees',[]),
                geometry_only=evidence.get('geometry_only',[]),
                commercial_reconciliation=evidence.get('commercial_reconciliation'),
                provenance=evidence.get('provenance'))


def hardware_title(articles):
    # Fixed F1 heading; manufacturers are no longer appended to the title.
    return 'FERONERIE PREMIUM'


def public_report(value):
    return dict(value,sections={k:[dict(row,visual={k:v for k,v in row['visual'].items() if k not in ('bytes','segments')})
                    for row in rows] for k,rows in value['sections'].items()})




def product_wireframe(proof):
    """Project a single independently identified leaf with all native edge slots."""
    geometry=proof['geometry']
    edges=geometry.get('edges',[])
    if (proof.get('child_count')!=0 or geometry.get('coordinate_space')!='global'
            or not edges or [e['index'] for e in edges]!=list(range(geometry.get('count',-1)))):
        return dict(status='incomplete_product_geometry')
    segments=[]
    count=0
    axes=views()['iso']
    for edge in edges:
        points=edge['points_global_mm']
        count+=len(points)
        if len(points)<2 and edge.get('native_data',{}).get('values',{}).get('Count')!=len(points):
            return dict(status='incomplete_product_geometry')
        projected=[]
        for point in points:
            values=[point.get(a) for a in 'xyz']
            if not all(type(v) in (int,float) and math.isfinite(v) for v in values):
                return dict(status='invalid_product_geometry')
            projected.append(tuple(dot(values,axis) for axis in axes))
        segments.extend((a,b) for a,b in zip(projected,projected[1:]) if a!=b)
    if not segments or count!=geometry.get('vertex_count'):
        return dict(status='incomplete_product_geometry')
    canonical=repr(segments).encode('ascii')
    return dict(status='verified',kind='native_wireframe',uid=proof['uid'],source=proof['source'],
                segment_count=len(segments),sha256=sha256(canonical).hexdigest(),segments=segments)





def apply_candidate_preview(catalog_result, candidates, root):
    for candidate in candidates:
        key=(candidate['name'],candidate['code'],candidate['thickness'])
        matches=[r for r in catalog_result['sections']['materials']
                 if (r['name'],r['code'],r['thickness'])==key]
        if len(matches)!=1 or matches[0]['visual']['status'] in ('verified','candidate_preview'):
            raise ValueError('Previzualizare: identitate absentă, ambiguă sau resursă deja confirmată')
        asset=visual(root,{candidate['path']})
        if asset['status']!='verified' or asset['sha256']!=candidate['sha256']:
            raise ValueError('Previzualizare: fișierul candidat nu corespunde dovezii')
        matches[0]['visual']=dict(asset,status='candidate_preview',association='not_confirmed')
    if not candidates:
        raise ValueError('Previzualizare: lista de candidați este goală')
    catalog_result['candidate_preview']=True
