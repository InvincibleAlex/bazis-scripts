"""BAZIS 2022 XML evidence and publication receipt for an Export Cote run."""
from collections import defaultdict
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
from hashlib import sha256
from pathlib import Path
import json

from export_performance import measured, stage


class ReconciliationError(ValueError):
    pass


# Both native 2022.12.21.36090 captures show XML with up to three decimal
# places and stripped trailing zeroes. Exact half steps remain unproven.
PROVEN_VERSION = '2022.12.21.36090'
XML_STEP = Decimal('0.001')
OK, UNKNOWN, CONFLICT = 'demonstrated', 'incomplete', 'contradiction'


def value(node, tag):
    return (node.findtext(tag) or '').strip()


def plate_rows(product):
    families = (('Длина', 'Ширина'), ('Длина_детали_без_облицовки', 'Ширина_детали_без_облицовки'),
                ('Длина_готовой_детали', 'Ширина_готовой_детали'))

    def tree(node):
        return [node.tag, sorted([key, value] for key, value in node.attrib.items()),
                (node.text or '').strip(), [tree(child) for child in node]]

    def walk(parent, path, ancestors, multiplier):
        for index, node in enumerate(parent.findall('./СписокЭлементов/*')):
            current = f'{path}/{index}'
            kind = value(node, 'ТипОбъекта')
            if kind in ('Составная фурнитура', 'Фурнитура', 'Сборка', 'Комплект сборок'):
                continue
            raw = value(node, 'Количество') or ('' if kind == 'Панель' else '1')
            try:
                quantity = Decimal(raw)
                capacity = multiplier * int(quantity) if (multiplier is not None and quantity.is_finite()
                           and quantity > 0 and quantity == int(quantity)) else None
            except (ArithmeticError, ValueError):
                capacity = None
            mark, name = value(node, 'Обозначение'), value(node, 'Наименование')
            if kind == 'Панель':
                rows.append(dict(path=current, mark=mark, ancestors=ancestors, capacity=capacity,
                    material=value(node, 'ОсновнойМатериал/Наименование'), article=value(node, 'ОсновнойМатериал/Код'),
                    dimensions=[[value(node, tag) for tag in family] for family in families],
                    thickness=value(node, 'ОсновнойМатериал/Толщина'), total=value(node, 'ОбщаяТолщина'),
                    rectangular=value(node,'Прямоугольная')=='Y',
                    texture=value(node,'ОриентацияТекстуры'),
                    bands=[[value(b,'Код'),value(b,'Толщина')] for e in node
                           if e.tag.startswith('СписокКромок') for b in e if b.tag=='Кромка'],
                    layers=[[value(layer,'Код'),value(layer,'Толщина')] for face in node
                            if face.tag in ('ОблицовкаПласти1','ОблицовкаПласти2')
                            for layer in face if layer.tag=='Пласть'],
                    technology=tree(node)))
            walk(node, current, ancestors+[[mark, name]], capacity)
    rows = []
    walk(product, 'product', [], 1)
    return rows


def decimal(value):
    try:
        number = Decimal(str(value))
        return number if number.is_finite() and number > 0 else None
    except (InvalidOperation, ValueError):
        return None


def numeric(native, xml, version):
    a,b=decimal(native),decimal(xml)
    if a is None or b is None:
        return UNKNOWN
    if a==b:
        return OK
    if version!=PROVEN_VERSION:
        return UNKNOWN
    try:
        if b != b.quantize(XML_STEP) or a % XML_STEP == XML_STEP/2:
            return UNKNOWN
        return OK if a.quantize(XML_STEP,rounding=ROUND_HALF_UP)==b else CONFLICT
    except InvalidOperation:
        return UNKNOWN


def combine(states):
    return CONFLICT if CONFLICT in states else UNKNOWN if UNKNOWN in states else OK


def compare(panel, row, version):
    x,y=panel.get('width'),panel.get('height')
    native_total=panel.get('z_limits',{}).get('ZThickness')
    model=dict(finished_xy=[x,y], support_thickness=panel.get('thickness'),total_thickness=native_total)
    bare=blank=UNKNOWN
    snapshot=panel.get('module_comparison',{})
    contour=panel.get('native_contour',{})
    elements=contour.get('elements',[])
    if (snapshot.get('complete') and panel.get('dimension_properties',{}).get('Bent') is False
            and row.get('rectangular') and contour.get('complete') and len(elements)==4):
        axes={}
        for index,element in enumerate(elements):
            start,end=element.get('start'),element.get('end')
            if element.get('type')=='line' and start and end:
                if start['x']==end['x'] and start['y']!=end['y']:
                    axes[index]=0
                elif start['y']==end['y'] and start['x']!=end['x']:
                    axes[index]=1
        native_bands=snapshot.get('bands',[])
        indices=[b.get('ElemIndex') for b in native_bands]
        if (len(axes)==4 and len(set(indices))==len(indices)
                and all(b.get('ElemIndex') in axes and b.get('Allowance')==0
                        and b.get('ClipPanel') is True and decimal(b.get('Thickness')) is not None
                        for b in native_bands) and decimal(x) is not None and decimal(y) is not None):
            trim=[Decimal(0),Decimal(0)]
            for b in native_bands:
                trim[axes[b['ElemIndex']]]+=decimal(b['Thickness'])
            measured=[decimal(a)-t for a,t in zip((x,y),trim)]
            bare=combine([numeric(a,b,version) for a,b in zip(measured,row['dimensions'][1])])
    def materials(kind):
        expected=row.get(kind)
        native=snapshot.get(kind)
        if not snapshot.get('complete') or expected is None or native is None:
            return UNKNOWN
        have=[(b.get('Material','').partition('\r')[2],decimal(b.get('Thickness'))) for b in native]
        want=[(code,decimal(thick)) for code,thick in expected]
        from collections import Counter
        if any(not code or size is None for code,size in have+want):
            return UNKNOWN
        return OK if Counter(have)==Counter(want) else UNKNOWN

    finished=combine([numeric(a,b,version) for a,b in zip((x,y),row['dimensions'][2])])
    # The local contour-to-finished correspondence is demonstrated on the two
    # native 2022 fixtures, but cannot be assumed for bent or non-clipped edges.
    if (panel.get('dimension_properties',{}).get('Bent') is not False or not snapshot.get('complete')
            or any(b.get('ClipPanel') is not True for b in snapshot.get('bands',[]))):
        finished=UNKNOWN
    return dict(uid=panel['uid'],path=row['path'],native=model,
       evidence=dict(finished_xy=finished,support_thickness=numeric(model['support_thickness'],row['thickness'],version),
         total_thickness=numeric(native_total,row['total'],version),bare_xy=bare,blank_xy=blank,
         edge_material_thickness=materials('bands'),face_material_thickness=materials('layers'),
         contour_edge_mapping=UNKNOWN,face_layer_order=UNKNOWN,operations=UNKNOWN),
       technology_inputs=dict(bands=snapshot.get('bands'),layers=snapshot.get('layers'),
          cuts=len(panel.get('machining',{}).get('cuts',[])),holes=len(panel.get('holes',[])),
          grain=panel.get('appearance',{}).get('orientation_name')))


def key(mark, ancestors, material, article):
    return (mark,tuple(tuple(item) for item in ancestors),material,article)


@measured('reconciliere_bidirectionala_XML')
def reconcile(report, source):
    nodes={n['id']:n for n in report.get('nodes',[])}
    native,xml=defaultdict(list),defaultdict(list)
    for p in report['panels']:
        chain=[[nodes[i]['designation'],nodes[i]['name']] for i in p.get('ancestors',[])[1:]]
        mat,_,code=p.get('technical_material','').partition('\r')
        native[key(p.get('designation',''),chain,mat,code)].append(p)
    for row in source['plate_rows']:
        xml[key(row['mark'],row['ancestors'],row['material'],row['article'])].append(row)
    # Missing material metadata can be associated with a single compatible
    # identity on the other side, while the material check stays incomplete.
    uncertain=set()
    for side,other in ((native,xml),(xml,native)):
        for identity in list(side):
            if identity[2] or identity in other:
                continue
            options=[k for k in other if k[:2]==identity[:2] and k[2]]
            if len(options)==1:
                target=options[0]
                side[target].extend(side.pop(identity))
                uncertain.add(target)
    groups=[]
    for identity in sorted(native.keys()|xml.keys()):
        members,rows=native[identity],xml[identity]
        valid=bool(rows) and all(type(r['capacity']) is int and r['capacity']>0 for r in rows)
        capacity=sum(r['capacity'] for r in rows) if valid else None
        known_identity=bool(identity[2])
        identity_state=OK if members and rows and known_identity and identity not in uncertain else UNKNOWN
        checks=[compare(p,r,source['version']) for p in members for r in rows]
        quantity=(OK if capacity==len(members) else CONFLICT) if valid else UNKNOWN
        identity_conflict=bool(not members or not rows) and known_identity
        # A key without comparable material cannot explain a missing group; keep
        # the known excess/shortage independently of its cause.
        if identity_conflict:
            identity_state=CONFLICT
        compatible={p['uid']:[i for i,r in enumerate(rows)
          if all(s!=CONFLICT for s in checks[k*len(rows)+i]['evidence'].values())]
          for k,p in enumerate(members)}
        impossible=bool(rows and members) and any(not v for v in compatible.values())
        if not impossible and quantity==OK and members and rows:
            impossible=not can_allocate(compatible,[r['capacity'] for r in rows])
        groups.append(dict(identity=[identity[0],[list(a) for a in identity[1]],identity[2],identity[3]],uids=[p['uid'] for p in members],rows=rows,
            identity_status=identity_state,capacity_status=quantity,capacity=capacity,observations=checks,
            uid_xml_path=rows[0]['path'] if len(rows)==len(members)==1 else None,
            uid_status=OK if members and all(p.get('uid') is not None for p in members) else UNKNOWN,
            group_only=len(rows)>1 or len(members)>1,
            association_status=(CONFLICT if impossible else UNKNOWN if quantity!=OK or not members else OK),
            technology_equivalence=UNKNOWN,
            blocking=identity_conflict or not valid or quantity==CONFLICT or impossible))
    return dict(eligible=not any(g['blocking'] for g in groups),groups=groups,
                model_quantity=len(report['panels']),production_validated=False,
                commercial_status='deferred_PAIC19-05')


def can_allocate(candidates, capacities):
    from collections import deque
    owners=[set() for _ in capacities]
    for uid in candidates:
        pending=deque([uid])
        paths={uid:None}
        visited=set()
        found=None
        while pending and found is None:
            current=pending.popleft()
            for slot in candidates[current]:
                if slot in visited:
                    continue
                visited.add(slot)
                if len(owners[slot])<capacities[slot]:
                    found=current,slot
                    break
                for owner in sorted(owners[slot]):
                    if owner not in paths:
                        paths[owner]=(current,slot)
                        pending.append(owner)
        if found is None:
            return False
        current,slot=found
        while paths[current] is not None:
            owners[slot].add(current)
            previous,slot=paths[current]
            owners[slot].remove(current)
            current=previous
        owners[slot].add(current)
    return True
def receipt_path(input_path):
    return Path(str(Path(input_path).resolve())+'.job.xml-receipt')


def fingerprint(raw):
    return sha256(raw).hexdigest()


def ensure_context(report, source, output, input_path):
    if (source['scope'] != 'whole_model' or report.get('_xml_scope') != source['scope']
            or (source['dirty'] is not None and source['dirty'] is not False)
            or not Path(report['model']).samefile(source['model'])
            or report['order'] != source['order']
            or Path(output).resolve() != Path(source['destination']).resolve()
            or str(receipt_path(input_path)) != source['receipt_path']
            or report.get('_xml_run_id') != source['run_id']):
        raise ReconciliationError('Contextul XML diferă de model, domeniu, destinație sau rulare.')


def issue_receipt(report, source, raw, input_path, confirm, verify):
    with stage('validare_identitate_revizie_XML'):
        ensure_context(report, source, source['destination'], input_path)
        verify(source)
    result = reconcile(report, source)
    generated = source.get('generated_in_run') is True
    receipt = dict(schema=1, run_id=source['run_id'], receipt_path=source['receipt_path'],
                   input_sha256=fingerprint(raw), model=source['model'], order=source['order'],
                   model_sha256=source['model_sha256'], scope=source['scope'],
                   xml=source['xml'], xml_sha256=source['xml_sha256'], destination=source['destination'],
                   reconciliation=result, dirty_state=source['dirty'],
                   native_revision='generated_in_run' if generated else 'unconfirmed',
                   confirmation_required=not generated,
                   manual_confirmation='not_requested', eligible=False)
    if result['eligible']:
        if not generated:
            receipt['manual_confirmation']='accepted' if confirm(source) else 'refused'
        with stage('validare_identitate_revizie_XML'):
            verify(source)
            if Path(input_path).read_bytes()!=raw:
                raise ReconciliationError('Datele transferate s-au schimbat în timpul confirmării.')
        receipt['eligible']=generated or receipt['manual_confirmation']=='accepted'
    return receipt


def validate_receipt(report, raw, input_path, output, verify, *, previous=None):
    source = report.get('_native_xml')
    try:
        path = receipt_path(input_path)
        receipt = json.loads(path.read_bytes())
        ensure_context(report, source, output, input_path)
        generated = source.get('generated_in_run') is True
        fixed = ('run_id','receipt_path','model','order','model_sha256','scope','xml','xml_sha256','destination')
        if (type(receipt['schema']) is not int or receipt['schema']!=1
                or any(receipt[key]!=source[key] for key in fixed)
                or receipt['input_sha256']!=fingerprint(raw)
                or receipt['eligible'] is not True or receipt['confirmation_required'] is not (not generated)
                or receipt['native_revision']!=('generated_in_run' if generated else 'unconfirmed')
                or receipt['manual_confirmation']!=('not_requested' if generated else 'accepted')
                or receipt['dirty_state'] is not source['dirty']):
            raise ReconciliationError('Recipisă XML incompatibilă, neeligibilă sau fără confirmare.')
        if previous is None:
            expected = reconcile(report, source)
            if not expected['eligible'] or receipt['reconciliation'] != expected:
                raise ReconciliationError('Bilanțul recipisei diferă de reconcilierea datelor efective.')
        elif receipt != previous or Path(input_path).read_bytes()!=raw:
            raise ReconciliationError('Intrarea sau recipisa s-a schimbat înainte de publicare.')
        verify(source)
        return receipt
    except (OSError, ValueError, KeyError, TypeError, AttributeError) as error:
        raise ReconciliationError(f'PAIC19-02: publicarea PDF a fost oprită. {error}') from error
