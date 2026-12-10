"""Self-contained HTML layout editor built from what the export drew (see wf.layout_recorder)."""
from base64 import b64encode
from datetime import datetime
import json
from pathlib import Path

from wf.layout import LEFT, PAGE, WIDTH

TEMPLATE=Path(__file__).resolve().parents[1]/'resources'/'layout_editor.html'
SECTION_LABELS={'materials':'Materiale','edges':'Canturi','hardware':'Feronerie'}


def page_label(key):
    sheet,_,number=key.partition('.')
    return f'F{int(sheet)}'+(f' · pagina {number}' if number else '')


def sections(page):
    """F1 lists: one zone per section around its cards, including the section heading above them."""
    found={}
    for name,box in page.get('item_boxes',{}).items():
        section=name.split('.')[0]
        if section not in SECTION_LABELS:
            continue
        x0,y0,x1,y1=found.get(section,(box['x'],box['top'],box['x']+box['width'],box['top']+box['height']))
        found[section]=(min(x0,box['x']),min(y0,box['top']),max(x1,box['x']+box['width']),
                        max(y1,box['top']+box['height']))
    result={}
    for section,(x0,y0,x1,y1) in found.items():
        height=(page.get('editorial') or {}).get(section,{}).get('height_mm')
        top=min(y0,y1-height) if height else y0
        result[section]=dict(x=min(x0,LEFT),top=top,width=max(x1,LEFT+WIDTH)-min(x0,LEFT),height=y1-top)
    return result


def groups(elements):
    found={}
    for element in elements:
        if element.get('g'):
            x0,y0,x1,y1=element['bbox']
            a=found.get(element['g'],(x0,y0,x1,y1))
            found[element['g']]=(min(a[0],x0),min(a[1],y0),max(a[2],x1),max(a[3],y1))
    return {name:dict(x=x0,top=y0,width=x1-x0,height=y1-y0) for name,(x0,y0,x1,y1) in found.items()}


def font_faces(fonts):
    faces={}
    for name,filename in fonts.items():
        if not filename:
            continue
        try:
            path=Path(filename)
            if path.stat().st_size>8_000_000:
                continue
            kind='opentype' if path.suffix.lower()=='.otf' else 'truetype'
            faces[name]=f'data:font/{kind};base64,'+b64encode(path.read_bytes()).decode()
        except OSError:
            pass
    return faces


def build(layout, settings, source, pdf_name, now=None):
    pages=[]
    for (key,report),elements in zip(layout['boxes'].items(),layout['pages']):
        slots={f'{name}.desen':value['slot'] for name,value in report.get('projections',{}).items()
               if isinstance(value,dict) and value.get('slot')}
        pages.append(dict(key=key,label=page_label(key),boxes=report.get('boxes',{}),
                          sections=sections(report),groups=groups(elements),items=report.get('item_boxes',{}),slots=slots,
                          elements=elements))
    pages_settings=settings.get('pages',{})
    editable=json.loads(json.dumps({key:settings[key] for key in ('size_scale','pages','brand','f01') if key in settings}))
    # The selected profile is a copy of one in type_profiles: edit it there.
    editable.get('f01',{}).pop('type_profile',None)
    data=dict(schema='paic.wireframe.layout-editor/1',pdf=pdf_name,model=source.get('label') or '',
              created=(now or datetime.now()).strftime('%d.%m.%Y %H:%M'),size=list(PAGE),
              margins=dict(left=LEFT,right=PAGE[0]-LEFT-WIDTH,top=pages_settings.get('brand_top_mm',8),
                           bottom=pages_settings.get('footer_bottom_mm',5)),
              pages=pages,images=layout['images'],fonts=font_faces(layout['fonts']),
              settings=editable)
    encoded=json.dumps(data,ensure_ascii=False,separators=(',',':')).replace('</','<\\/')
    return TEMPLATE.read_text(encoding='utf-8').replace('/*__DATA__*/null',encoded,1)
