"""Editorial cards and single-page D09 planning, in mm."""
from io import BytesIO
from hashlib import sha256
from math import ceil
import os
from pathlib import Path
from struct import error as StructError, pack, unpack
from tempfile import NamedTemporaryFile
from time import perf_counter
from PIL import Image
from reportlab.lib.units import mm
from reportlab.pdfbase import pdfmetrics
from reportlab.lib.utils import ImageReader
from wf.layout import Box, columns, LEFT, WIDTH
from wf.articles import SECTIONS

GAP=3
class CapacityError(ValueError):
    pass


class Page(dict):
    """Sections of one F1 page. `continued` names sections that started on an earlier page."""
    def __init__(self,*args,**kwargs):
        super().__init__(*args,**kwargs)
        self.continued=set()


ART_HEIGHT={'materials':9,'edges':4,'hardware':10}
LAYOUTS={
    'editorial':dict(head=8,pad=3,leading=1.18,missing=None,card=29),
    'compact':dict(head=7,pad=2,leading=1.13,missing=3,card=25),
    'dense':dict(head=6,pad=1.5,leading=1.10,missing=3,card=21),
}


def wrap(value,width,font,size):
    def fits(s):
        return pdfmetrics.stringWidth(s,font,size)<=width*mm
    result=[]
    line=''
    for word in str(value).split():
        if line and not fits(line+' '+word):
            result.append(line)
            line=''
        if line:
            line+=' '+word
            continue
        chunk=''
        for char in word:
            if chunk and not fits(chunk+char):
                result.append(chunk)
                chunk=''
            if not fits(char):
                raise ValueError('Glyph exceeds editorial slot')
            chunk+=char
        line=chunk
    if line:
        result.append(line)
    return result


def measure_rows(section, rows, count, font, sizes, leading, style, full_visuals, hardware_fonts=None):
    fonts=hardware_fonts or {}
    name_font=fonts.get('hardware_name',font) if section=='hardware' else font
    code_font=fonts.get('hardware_code',font) if section=='hardware' else font
    gap = style.get('gap', GAP)
    groups = [rows[i:i+count] for i in range(0, len(rows), count)]
    if section == 'hardware' and rows:
        number = len(groups)
        base, remainder = divmod(len(rows), number)
        groups = []
        start = 0
        for i in range(number):
            end = start + base + (i < remainder)
            groups.append(rows[start:end])
            start = end
        count = len(groups[0])
    boxes = columns(Box(LEFT,0,WIDTH,1),count,gap)
    # Incomplete rows stay left-aligned so every card sits in the same column as the rows above.
    cells = [box for group in groups for box in boxes[:len(group)]]
    items=[]
    for row,cell in zip(rows,cells):
        image_width=min(15,cell.width*.32) if section=='hardware' else cell.width
        text_width=cell.width-image_width-2 if section=='hardware' else cell.width
        display=row.get('display') or {}
        lines=[(line,'name') for line in wrap(display.get('name') or row['name'],text_width,name_font,sizes["name"])]
        code=row['code'] or 'Cod indisponibil'
        if section == 'hardware' and row.get('selected_xml_quantities'):
            code += ' · ' + ', '.join(f'{value} {unit}' for value,unit in row['selected_xml_quantities'])
        elif section == 'hardware' and row.get('selected_piece_count'):
            code += f" · {row['selected_piece_count']} buc."
        lines.extend((line,'code') for line in wrap(code,text_width,code_font,sizes["code"]))
        attrs=[display[k] for k in ('manufacturer','type','variant') if display.get(k)]
        if section!='hardware':
            size_mm=row['thickness']
            attrs.append(format(size_mm,'g').replace('.',',')+' mm' if size_mm is not None else 'grosime indisponibilă')
        if section=='edges' and len(row['variant'])>1 and type(row['variant'][1]) in (int,float):
            attrs.append('lățime '+format(row['variant'][1],'g').replace('.',',')+' mm')
        role={'substrate':'Suport','layer':'Placare','substrate_and_layer':'Suport / Placare','profile_material':'Profil'}.get(row['kind'])
        if role:
            attrs.append(role)
        lines.extend((line,'attr') for line in wrap(' · '.join(attrs),text_width,font,sizes['attr']))
        visual=row['visual']
        h=ART_HEIGHT[section] if full_visuals or visual['status'] in ('verified','candidate_preview') or style['missing'] is None else style['missing']
        if section=='hardware' and not full_visuals and visual['status'] not in ('verified','candidate_preview'):
            h=max(h,len(wrap('Fără imagine',image_width,font,sizes['missing']))*leading['missing'])
        items.append((row,lines,cell,h))
    measured = []
    start = 0
    for group in groups:
        batch = items[start:start + len(group)]
        height = max((max if section == 'hardware' else sum_pair)(
            item[3], sum(leading[role] for _, role in item[1])) for item in batch)
        measured.append((style['pad'] + height, batch))
        start += len(group)
    return measured


def sum_pair(a,b):
    return a+b


def raster_image(data, width_mm, height_mm, cover, cache_dir=None):
    """Crop editorial samples before resampling and preserve alpha for product images."""
    cache=None
    if cache_dir:
        key=sha256(b'paic-raster-v1'+pack('>dd?',width_mm,height_mm,cover)+data).hexdigest()
        cache=Path(cache_dir)/f'{key}.bin'
        try:
            stored=cache.read_bytes()
            w,h=unpack('>dd',stored[:16])
            if sha256(stored[48:]).digest()!=stored[16:48] or not (0<w<=width_mm and 0<h<=height_mm):
                raise ValueError('Invalid cached image')
            return ImageReader(BytesIO(stored[48:])),w,h
        except (OSError,ValueError,StructError):
            pass
    with Image.open(BytesIO(data)) as source:
        image=source.copy()
    w,h=image.size
    if cover:
        if w*height_mm>h*width_mm:
            crop_width=max(1,h*width_mm/height_mm)
            image=image.crop(((w-crop_width)/2,0,(w+crop_width)/2,h))
        else:
            crop_height=max(1,w*height_mm/width_mm)
            image=image.crop((0,(h-crop_height)/2,w,(h+crop_height)/2))
    else:
        _,_,width_mm,height_mm=sample_rect(w,h,width_mm,height_mm,False)
    alpha='A' in image.getbands() or 'transparency' in image.info
    image=image.convert('RGBA' if alpha else 'RGB')
    image.thumbnail((ceil(width_mm/25.4*300),ceil(height_mm/25.4*300)),Image.Resampling.LANCZOS)
    stream=BytesIO()
    image.save(stream,format='PNG' if alpha else 'JPEG',**({} if alpha else {'quality':92,'subsampling':0}))
    if cache:
        temporary=None
        try:
            cache.parent.mkdir(parents=True,exist_ok=True)
            with NamedTemporaryFile(dir=cache.parent,delete=False) as out:
                temporary=Path(out.name)
                encoded=stream.getvalue()
                out.write(pack('>dd',width_mm,height_mm)+sha256(encoded).digest()+encoded)
            os.replace(temporary,cache)
        except OSError:
            pass
        finally:
            if temporary:
                try:
                    temporary.unlink(missing_ok=True)
                except OSError:
                    pass
    stream.seek(0)
    return ImageReader(stream),width_mm,height_mm


def paginate(page,mode,first_mm,next_mm):
    """Split measured sections over F1 and continuation pages, keeping whole card rows."""
    head=LAYOUTS[mode]['head']
    pages=[Page()]
    free=first_mm
    for section,rows in page.items():
        if not rows:
            if free<head:
                pages.append(Page())
                free=next_mm
            pages[-1][section]=[]
            free-=head
            continue
        index=0
        while index<len(rows):
            height=rows[index][0]
            if head+height>next_mm:
                raise CapacityError(f'D09: un rând din {section} nu încape nici pe o pagină de continuare.')
            if head+height>free:
                pages.append(Page())
                free=next_mm
            current=pages[-1]
            if section in current:
                raise AssertionError('section split inside one page')
            current[section]=[]
            if index:
                current.continued.add(section)
            free-=head
            while index<len(rows) and rows[index][0]<=free:
                current[section].append(rows[index])
                free-=rows[index][0]
                index+=1
    return pages


def plan(catalog,font,factor,min_iso=85,min_font=7.8,min_card=21,mode="editorial",typography=None,
         full_visuals=False,hardware_fonts=None,section_span_mm=220,continuation_span_mm=None):
    typography=typography or {}
    style={**LAYOUTS[mode],**typography.get('spacing',{})}
    sizes={role:typography.get(role,7.8*factor) for role in ('name','code','attr','missing','native')}
    if not 0<min_iso<220 or not 0<min_card<=WIDTH or not 0<min_font<=min(sizes.values()):
        raise CapacityError('D09: praguri editoriale incompatibile cu fontul nominal sau aria A4')
    leading={role:size*style['leading']/mm for role,size in sizes.items()}
    gap=style.get('gap',GAP)
    page={}
    for key in SECTIONS:
        rows=catalog['sections'][key]
        if not rows:
            if catalog['states'][key]!='empty':
                page[key]=[]
            continue
        limit=min(len(rows),int((WIDTH+gap)/(max(min_card,style['card'])+gap)))
        if not limit:
            raise CapacityError(f'D09: nicio casetă disponibilă pentru {key}.')
        if key == 'hardware':
            page[key] = measure_rows(key, rows, min(7, limit), font, sizes, leading, style,
                                     full_visuals, hardware_fonts)
            continue
        preferred={'materials':4,'edges':3}[key]
        candidates=[measure_rows(key,rows,n,font,sizes,leading,style,full_visuals,hardware_fonts)
                    for n in range(1,limit+1)]
        # Preserve the reference density when layouts have equal height.
        _,page[key]=min(enumerate(candidates,1),key=lambda variant:(
            sum(height for height,_ in variant[1]),abs(variant[0]-preferred)))
    available=section_span_mm-min_iso
    required=section_height(page,mode)
    if required>available:
        if continuation_span_mm:
            return paginate(page,mode,available,continuation_span_mm),sizes if typography else sizes["name"],leading
        counts=', '.join(f'{key}={len(catalog["sections"][key])}' for key in SECTIONS)
        raise CapacityError(f'D09: F01 depășește o pagină lizibilă. Centralizatoare {required:.1f} mm, '
                         f'disponibil {available:.1f} mm cu izometrie minimă {min_iso:g} mm ({counts}).')
    return [Page(page)],sizes if typography else sizes["name"],leading


def section_height(page,mode='editorial'):
    return sum(LAYOUTS[mode]['head']+sum(h for h,_ in rows) for rows in page.values())


def draw(page,c,font,size,leading,catalog,top,py,rule,text,mode='editorial',full_visuals=False,
         hardware_fonts=None,raster_cache=None,section_pt=9):
    sizes=size if isinstance(size,dict) else dict.fromkeys(('name','code','attr','missing','native'),size)
    heading=LAYOUTS[mode]['head']
    cells={}
    samples={}
    for section,rows in page.items():
        area=Box(LEFT,top,WIDTH,heading)
        rule(area)
        title=catalog.get('titles',{}).get(section,SECTIONS[section])
        if section in getattr(page,'continued',()):
            title+=' (continuare)'
        status=''
        if not rows:
            status='Date indisponibile'
        elif catalog['states'][section]=='incomplete':
            status='Inventar incomplet'
        header_font=(hardware_fonts or {}).get('medium',font)
        separate=(pdfmetrics.stringWidth(title,header_font,section_pt)+
                  pdfmetrics.stringWidth(status,font,7.8)+2*mm>area.width*mm)
        if hardware_fonts:
            text(title,area,3.5 if separate else 5,section_pt,role='medium')
        else:
            text(title,area,3.5 if separate else 5,section_pt)
        text(status,area,6.5 if separate else 5,7.8,right=True)
        top+=heading
        for height,row in rows:
            for article,lines,cell,h in row:
                x=cell.x
                width=min(15,cell.width*.32) if section=='hardware' else cell.width
                image_top=top+(height-LAYOUTS[mode]['pad']-h)/2 if section=='hardware' else top

                img=article['visual']
                if full_visuals:
                    c.setStrokeGray(.65)
                    c.setLineWidth(.12*mm)
                    c.rect(x*mm,py(image_top+h),width*mm,h*mm)
                elif img['status'] in ('verified','candidate_preview'):
                    if img['kind']=='native_wireframe':
                        draw_product(c,img['segments'],x,image_top,width,h-3,py)
                        c.setFont(font,sizes["native"])
                        c.setFillGray(.43)
                        c.drawCentredString((x+width/2)*mm,py(image_top+h),'Contur nativ')
                    elif img['kind']=='native_color':
                        c.saveState()
                        c.setFillColorRGB(*(value / 255 for value in img['rgb']))
                        c.rect(x*mm,py(image_top+h),width*mm,h*mm,stroke=0,fill=1)
                        c.restoreState()
                    elif img['kind']=='conventional_material':
                        fill={'mirror':(.89,.92,.96),'clear_glass':(.95,.97,.98),
                              'smoked_glass':(.64,.66,.69),'colored_glass':(.85,.85,.85)}
                        c.saveState()
                        c.setFillColorRGB(*fill[img['material_class']])
                        c.rect(x*mm,py(image_top+h),width*mm,h*mm,stroke=0,fill=1)
                        c.setFillGray(.16)
                        c.setFont(font,sizes['native'])
                        c.drawCentredString((x+width/2)*mm,py(image_top+h*.57),'Mostră convențională')
                        c.restoreState()
                    else:
                        key=(img.get('sha256') or id(img['bytes']),width,h,section!='hardware')
                        if key not in samples:
                            start=perf_counter()
                            samples[key]=raster_image(img['bytes'],width,h,cover=section!='hardware',
                                                      cache_dir=raster_cache)
                            img['raster_preparation_seconds']=perf_counter()-start
                        picture,w,h1=samples[key]
                        px,py_pixels=picture.getSize()
                        img['embedded_raster']=dict(pixels=[px,py_pixels],
                            target_dpi=300,effective_dpi=[px*25.4/w,py_pixels*25.4/h])
                        c.drawImage(picture,(x+(width-w)/2)*mm,
                                    py(image_top+(h+h1)/2),width=w*mm,height=h1*mm,mask='auto')
                else:
                    c.setFont(font,sizes["missing"])
                    c.setFillGray(.43)
                    for i,line in enumerate(wrap('Fără imagine',width,font,sizes["missing"]),1):
                        c.drawString(x*mm,py(image_top+i*leading['missing']),line)
                c.setFillGray(.24)
                baseline=top+h
                text_x=x
                if section=='hardware':
                    text_x+=width+2
                    baseline=top+(height-LAYOUTS[mode]['pad']-sum(leading[role] for _,role in lines))/2
                for line,role in lines:
                    baseline+=leading[role]
                    face=(hardware_fonts or {}).get('hardware_'+role,font) if section=='hardware' else font
                    c.setFont(face,sizes[role])
                    c.setFillGray(.22 if role=='name' else .08 if role=='code' else .42)
                    c.drawString(text_x*mm,py(baseline),line)
                cells[f'{section}.{len(cells)+1}']=Box(x,top,cell.width,height)
            top+=height
    return cells




def sample_rect(width,height,slot_width,slot_height,cover):
    ratio=(max if cover else min)(slot_width/width,slot_height/height)
    w,h=width*ratio,height*ratio
    return (slot_width-w)/2,(slot_height-h)/2,w,h


def draw_product(c,segments,x,top,width,height,py):
    xs,ys=zip(*(p for segment in segments for p in segment))
    xmin,ymax=min(xs),max(ys)
    wx,hy=max(xs)-xmin,ymax-min(ys)
    ratio=min(w/s for w,s in zip((width-3,height-1),(wx,hy)) if s)
    ox=x+(width-wx*ratio)/2
    oy=top+(height-hy*ratio)/2
    path=c.beginPath()
    for a,b in segments:
        path.moveTo((ox+(a[0]-xmin)*ratio)*mm,py(oy+(ymax-a[1])*ratio))
        path.lineTo((ox+(b[0]-xmin)*ratio)*mm,py(oy+(ymax-b[1])*ratio))
    c.saveState()
    c.setLineWidth(.13*mm)
    c.setStrokeGray(.18)
    c.drawPath(path)
    c.restoreState()
