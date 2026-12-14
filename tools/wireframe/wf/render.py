"""Vector preview renderer. Output staging is handled by the CLI."""
from dataclasses import asdict
from hashlib import sha256
from io import BytesIO
import os
from pathlib import Path
from struct import unpack
from time import perf_counter
from xml.etree import ElementTree
from reportlab.lib.units import mm
from reportlab.lib.rl_accel import fp_str
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont, TTFError
from reportlab.pdfgen.canvas import Canvas
from reportlab.pdfgen.pathobject import PDFPathObject as CanvasPath
from PIL import Image, ImageChops, ImageOps, UnidentifiedImageError
from wf.layout import (PAGE, Box, columns, fit, placement, sheet_boxes, fit_orthogonal, annotation_slot,
                       fit_material_views, brand_box, content_top, footer_box, LEFT, WIDTH)
from wf.projection import views, project
from wf import editorial

CAPTIONS={'front':'Vedere din față','top':'Vedere aeriană','left':'Vedere din stânga','right':'Vedere din dreapta'}
IDENTITY={'01':'Specificație generală','02':'Materialitate','03':'Geometrie și încadrare'}


def brand_logo(path, crop_bottom=1):
    """Keep only the wordmark at the top of the full logo and trim the blank margins."""
    if path.suffix.lower()=='.svg':
        # The PAIC SVG contains closed polygon contours in image coordinates.
        svg=ElementTree.parse(path).getroot()
        outline=svg.find('{http://www.w3.org/2000/svg}path')
        contours=[
            [tuple(map(float,point.split(','))) for point in contour.strip().removeprefix('M').split()]
            for contour in outline.attrib['d'].strip().rstrip('Z').split('Z')
        ]
        points=[point for contour in contours for point in contour]
        left=min(x for x,y in points)
        top=min(y for x,y in points)
        width=max(x for x,y in points)-left
        height=max(y for x,y in points)-top
        drawing=CanvasPath()
        for contour in contours:
            first,*rest=contour
            drawing.moveTo((first[0]-left)/width,1-(first[1]-top)/height)
            for x,y in rest:
                drawing.lineTo((x-left)/width,1-(y-top)/height)
            drawing.close()
        return drawing,width/height
    from reportlab.lib.utils import ImageReader
    with Image.open(path) as source:
        image=source.convert('RGBA')
    w,h=image.size
    if 0<crop_bottom<1:
        image=image.crop((0,0,w,max(1,round(h*crop_bottom))))
    # Trim on alpha and on white, whichever the file uses for its background.
    ink=ImageChops.multiply(image.getchannel('A'),ImageOps.invert(image.convert('L')))
    box=ink.point(lambda v:255 if v>16 else 0).getbbox()
    if box:
        image=image.crop(box)
    stream=BytesIO()
    image.save(stream,'PNG')
    stream.seek(0)
    return ImageReader(stream),image.width/image.height


def choose_font(settings, base):
    face=settings.get('prototype') or {}
    fontfile=face.get('file')
    if fontfile:
        p=Path(fontfile)
        if not p.is_absolute():
            p=base/p
        pdfmetrics.registerFont(TTFont('WFPrototype',str(p)))
        return 'WFPrototype'
    return 'Helvetica'


def native_fonts():
    faces={'regular':'Avenir Next Regular','medium':'Avenir Next Medium',
           'demi':'Avenir Next Demi','hardware_name':'Avenir Next Semi Condensed Regular',
           'hardware_code':'Avenir Next Semi Condensed Medium'}
    roots=[Path(p) for p in (os.getenv('PAIC_WF_FONT_DIR'),os.getenv('LOCALAPPDATA'),
                            os.getenv('WINDIR')) if p]
    roots=[folder for root in roots for folder in
           (root,root/'Microsoft/Windows/Fonts',root/'Fonts') if folder.is_dir()]

    def open_face(role, filename, expected):
        filenames=(filename,filename.removesuffix('.ttf')+'.otf')
        path=next((folder/item for item in filenames for folder in roots if (folder/item).is_file()),None)
        if path is None:
            raise ValueError(f'Font indisponibil pe stație: {filename}')
        font=TTFont('WF_'+role,str(path))
        face=font.face
        name=face.name.decode('ascii')
        if name.replace('-','').casefold() not in expected:
            raise ValueError(f'Identitate tipografică neașteptată: {name}')
        if any(not face.charToGlyph.get(ord(char)) for char in 'ĂÂÎȘȚăâîșțØ×°—'):
            raise ValueError(f'Caractere tehnice absente în {name}')
        flags=unpack('>H',face.get_table('OS/2')[8:10])[0]
        if flags & 0x302:
            raise ValueError(f'Încorporarea subsetului este restricționată pentru {name}')
        pdfmetrics.registerFont(font)
        return font.fontName,name

    try:
        selected={}
        for role,label in faces.items():
            name=label.replace(' ','').casefold()
            expected={name}
            if role=='regular' or role=='hardware_name':
                expected.add(name.removesuffix('regular'))
            selected[role]=open_face(role,label+'.ttf',expected)
        return selected,None
    except (ValueError,TTFError) as exc:
        fallback=open_face('regular','AvenirNextCyr-Regular.ttf',{'avenirnextcyrregular'})
        return dict.fromkeys(faces,fallback),str(exc)


def inspect_viewport_picture(path):
    report={}
    try:
        data=path.read_bytes()
    except OSError as error:
        return None,dict(status='unusable',category='read',message=f'F02: imagine inaccesibilă ({error}).')
    report['sha256']=sha256(data).hexdigest()
    try:
        with Image.open(BytesIO(data)) as source:
            report.update(format=source.format,source_pixels=list(source.size),mode=source.mode)
            if source.format not in ('PNG','BMP','JPEG'):
                return None,dict(report,status='unusable',category='format',
                                 message='F02: format incompatibil. Folosește PNG, BMP sau JPEG.')
            image=ImageOps.exif_transpose(source).convert('RGBA')
    except (UnidentifiedImageError,OSError,ValueError,Image.DecompressionBombError):
        return None,dict(report,status='unusable',category='format',
                         message='F02: imaginea nu poate fi decodată integral.')
    w,h=image.size
    report['oriented_pixels']=[w,h]
    if min(w,h)<2:
        return None,dict(report,status='unusable',category='resolution',
                         message=f'F02: dimensiuni inutilizabile ({w} × {h} px).')
    corners=((0,0),(0,h-1),(w-1,0),(w-1,h-1))
    transparent=all(image.getpixel(p)[3]==0 for p in corners)
    alpha_bounds=image.getchannel('A').getbbox() if transparent else None
    white=Image.new('RGBA',image.size,'white')
    white.alpha_composite(image)
    image=white.convert('RGB')
    samples=[list(image.getpixel(p)) for p in corners]
    background='transparent' if transparent else 'white' if all(c==[255,255,255] for c in samples) else 'other'
    report.update(background=background,corner_rgb=samples)
    if all(lo==hi for lo,hi in image.getextrema()):
        return None,dict(report,status='unusable',category='content',message='F02: imagine uniformă, fără mobilier vizibil.')
    crop=alpha_bounds or (0,0,w,h)
    method='native_alpha' if alpha_bounds else 'preserve_full_capture'
    if background=='other' and w>=4:
        # Verify the recorded viewport gradient against both outer columns.
        # Remove only empty exterior bands; preserve every pixel inside.
        left=image.crop((0,0,1,h))
        if any(lo!=hi for lo,hi in left.getextrema()) and all(
                not ImageChops.difference(left,image.crop((x,0,x+1,h))).getbbox()
                for x in (1,w-2,w-1)):
            background_rows=left.resize((w,h),Image.Resampling.NEAREST)
            useful=ImageChops.difference(image,background_rows).getbbox()
            if useful and useful!=crop:
                crop=useful
                method='exact_symmetric_gradient_exterior_crop'
    content=crop
    if method!='preserve_full_capture':
        x,y,u,v=content
        margin=max(2,round(min(u-x,v-y)*.012))
        crop=(max(0,x-margin),max(0,y-margin),min(w,u+margin),min(h,v+margin))
    report.update(crop_pixels=list(crop),content_pixels=[content[0]-crop[0],content[1]-crop[1],
                   content[2]-crop[0],content[3]-crop[1]],
                   status='usable' if background!='other' else 'confirmation_required')
    report['crop_method']=method
    if background=='other':
        report.update(category='background',
                      message='F02: fundal nealb. Imaginea poate fi păstrată integral, cu acordul tău.')
    prepared=image.crop(crop)
    if method=='exact_symmetric_gradient_exterior_crop' and content!=crop:
        padded=Image.new('RGB',prepared.size,'white')
        padded.paste(image.crop(content),tuple(report['content_pixels'][:2]))
        prepared=padded
        report['white_background_scope']='verified_exterior_bands_only'
    return prepared,report


def load_viewport_picture(path, provenance):
    image,report=inspect_viewport_picture(path)
    provenance=provenance or {}
    if provenance.get('sha256') and provenance['sha256']!=report.get('sha256'):
        raise ValueError('F02: imaginea s-a schimbat după validarea capturii.')
    if image is None or (report['status']=='confirmation_required' and
                         provenance.get('background_accepted') is not True):
        raise ValueError(report['message'])
    stream=BytesIO()
    image.save(stream,'PNG')
    return stream.getvalue(),dict(provenance,**report,projection='visual_review_required',
                                 scale='not_geometrically_verified')


def render(path, source, objects, sheets, settings, base, debug=False, trace=None, articles=None,
           f02=None, progress=None, native_picture=None, brand=None):
    if settings.get('native_fonts'):
        faces,reason=native_fonts()
        fonts={role:entry[0] for role,entry in faces.items()}
        settings['effective_fonts']={role:entry[1] for role,entry in faces.items()}
        if reason:
            settings['native_font_limitation']=reason
            if progress:
                progress('Tipografie provizorie: Avenir Next Cyr Regular. '+reason)
    else:
        fonts=dict.fromkeys(('regular','medium','demi','hardware_name','hardware_code'),
                            choose_font(settings,base))
    font=fonts['regular']
    c=Canvas(str(path), pagesize=(PAGE[0]*mm,PAGE[1]*mm), pageCompression=1,invariant=1,
             initialFontName=font)
    c.setTitle('Export Wireframe / Cadru')
    text_scale=settings.get('size_scale',1.0)
    if not isinstance(text_scale,(int,float)) or not 0.8<=text_scale<=1.2:
        raise ValueError('Factor tipografic invalid')
    report={}
    cameras=views()
    def py(top):
        return (PAGE[1]-top)*mm
    def measure(label,size):
        # Single-line slots reserve font leading. Text widths are measured
        # below, and the same face/size are used by the renderer.
        return size*text_scale*1.3/mm
    def text(label,box,offset=3.5,size=9,right=False,role='regular'):
        size*=text_scale
        label=str(label)
        available=box.width*mm
        face=fonts[role]
        if pdfmetrics.stringWidth(label,face,size)>available:
            raise ValueError(f'Text în afara casetei: {label}')
        if not label:
            return
        c.setFillColorRGB(.24,.24,.24)
        c.setFont(face,size)
        (c.drawRightString if right else c.drawString)(
            (box.x+box.width if right else box.x)*mm,py(box.top+offset),label)
    def rule(box):
        c.setStrokeGray(.5)
        c.setLineWidth(.12*mm)
        c.line(box.x*mm,py(box.top),(box.x+box.width)*mm,py(box.top))
    def fitted(label,width,size,role='regular'):
        """Shorten a label with an ellipsis so it never leaves its box."""
        face=fonts[role]
        label=str(label)
        limit=width*mm
        if pdfmetrics.stringWidth(label,face,size*text_scale)<=limit:
            return label
        while label and pdfmetrics.stringWidth(label+'…',face,size*text_scale)>limit:
            label=label[:-1]
        return label.rstrip()+'…' if label else ''
    brand=brand or {}
    brand_settings=settings.get('brand',{})
    logo=None
    if brand.get('logo'):
        logo=brand_logo(Path(brand['logo']),brand_settings.get('logo_crop_bottom',1))
    def cap_height(size):
        face=pdfmetrics.getFont(fonts['regular']).face
        cap=getattr(face,'capHeight',700) or 700
        return cap/1000*size*text_scale/mm
    def draw_brand():
        """Logo centred on the sheet, project / order on the left, on the same line."""
        area=brand_box(settings.get('pages',{}))
        logo_box=None
        if logo:
            reader,ratio=logo
            width=area.height*ratio
            logo_box=Box(area.x+(area.width-width)/2,area.top,width,area.height)
            if isinstance(reader,CanvasPath):
                c.saveState()
                c.translate(logo_box.x*mm,py(area.top+area.height))
                c.scale(width*mm,area.height*mm)
                c.setFillColorRGB(0,0,0)
                c.drawPath(reader,stroke=0,fill=1,fillMode=0)
                c.restoreState()
            else:
                c.drawImage(reader,logo_box.x*mm,py(area.top+area.height),width=width*mm,height=area.height*mm,
                            mask='auto')
        label=brand.get('project') or ''
        if label:
            size=brand_settings.get('header_pt',9)
            # The text may use the space left of the logo; without a logo, the whole line.
            free=(logo_box.x-area.x-4) if logo_box else area.width
            # Text is centred vertically on the middle of the logo.
            text(fitted(label,free,size),Box(area.x,area.top,free,area.height),
                 area.height/2+cap_height(size)/2,size)
        boxes={'brand':asdict(area),**({'logo':asdict(logo_box)} if logo_box else {})}
        footer=draw_footer()
        if footer:
            boxes['footer']=asdict(footer)
        return boxes
    def draw_footer():
        """Address on the left, e-mail and site on the right as links. No page numbers."""
        data=brand.get('footer') or {}
        def items(side):
            # A line is plain text or {"text", "url", "underline"}; both sides can hold links.
            rows=[]
            for x in data.get(side) or []:
                row=dict(x) if isinstance(x,dict) else {'text':x}
                if str(row.get('text') or '').strip():
                    rows.append(row)
            return rows
        left,right=items('left'),items('right')
        if not left and not right:
            return None
        area=footer_box(settings.get('pages',{}))
        size=brand_settings.get('footer_pt',7.5)
        # No padding below: the descent of the last line sits on the footer's bottom edge.
        face=pdfmetrics.getFont(fonts['regular']).face
        descent=abs(getattr(face,'descent',-250) or -250)/1000*size*text_scale/mm
        leading=size*text_scale*1.3/mm
        def baseline_of(i,count):
            return area.height-descent-(count-1-i)*leading
        half=area.width/2-2
        for rows,on_right in ((left,False),(right,True)):
            for i,item in enumerate(rows):
                label=fitted(str(item['text']),half,size)
                box=Box(area.x+area.width-half if on_right else area.x,area.top,half,area.height)
                baseline=baseline_of(i,len(rows))
                text(label,box,baseline,size,right=on_right)
                width=pdfmetrics.stringWidth(label,fonts['regular'],size*text_scale)
                x0=(area.x+area.width)*mm-width if on_right else area.x*mm
                y=py(area.top+baseline)
                if item.get('underline'):
                    c.setStrokeColorRGB(.24,.24,.24)
                    c.setLineWidth(.15)
                    c.line(x0,y-1.2,x0+width,y-1.2)
                url=str(item.get('url') or '')
                if url.startswith(('https://','http://','mailto:')):
                    c.linkURL(url,(x0,y-2,x0+width,y+size*text_scale*.8),relative=0)
        return area
    titles=settings.get('titles',{})
    model_pt=titles.get('model_pt',10)
    sheet_pt=titles.get('sheet_pt',9)
    caption_pt=titles.get('caption_pt',8.5)
    section_pt=titles.get('section_pt',9)
    def identity_line(info,title):
        """Rule, model name (BAZIS article) on the left and sheet title on the right."""
        rule(info)
        # Same space above and below the letters: between this rule and where the content
        # starts (2 mm under the identity zone, where F3 draws the next line).
        def baseline(size):
            return (info.height+2+cap_height(size))/2
        text(title,info,baseline(sheet_pt),sheet_pt,right=True,role='demi')
        free=info.width-pdfmetrics.stringWidth(title,fonts['demi'],sheet_pt*text_scale)/mm-6
        if free>10:
            text(fitted(source.get('label') or 'Model',free,model_pt),Box(info.x,info.top,free,info.height),
                 baseline(model_pt),model_pt)
    reservations=settings.get('annotation_reservations_mm',{})
    f01=settings.get('f01',{})
    local=os.getenv('LOCALAPPDATA')
    raster_cache=Path(local)/'PAIC/Wireframe/rasters-v1' if local and settings.get('native_fonts') else None
    mode=f01.get('layout','editorial')
    full_visuals=f01.get('full_visuals',False)
    type_profile=f01.get('type_profile')
    pages=settings.get('pages',{})
    content_bottom=PAGE[1]-pages.get('bottom_mm',15)
    iso_top=content_top(pages)+10
    catalogs=editorial.plan(articles,font,text_scale,f01.get('min_iso_mm',85),
                            type_profile.get('minimum',5) if type_profile else f01.get('min_font_pt',7.8),
                            f01.get('min_card_mm',21),mode,type_profile,full_visuals,
                            hardware_fonts=fonts,section_span_mm=content_bottom-iso_top-9,
                            continuation_span_mm=content_bottom-iso_top
                            ) if articles is not None and '01' in sheets else None
    f01_pages=len(catalogs[0]) if catalogs else 1
    for sheet in sheets:
        if progress:
            progress('Generarea planșei F'+sheet)
        layout_start=perf_counter()
        boxes=sheet_boxes(sheet,measure,pages)
        if catalogs and sheet=='01':
            used=editorial.section_height(catalogs[0][0],mode)
            boxes['caption']=Box(LEFT,content_bottom-used-7,WIDTH,5)
            boxes['iso']=Box(LEFT,iso_top,WIDTH,boxes['caption'].top-iso_top-2)
            if boxes['iso'].height<f01.get('min_iso_mm',85):
                raise editorial.CapacityError('D09: rezerva Pages nu permite izometria minimă F01.')
            for section in editorial.SECTIONS:
                boxes.pop(section)
        boxes.update({k:Box(**v) for k,v in draw_brand().items()})
        info=boxes['identity']
        identity_line(info,'Ansamblu Mobilier / '+IDENTITY[sheet])
        if sheet=='01':
            keys=('iso',)
        elif sheet=='03':
            keys=tuple(CAPTIONS)
        else:
            keys=('iso','front') if f02 else ()
            if not f02 and not native_picture:
                text('Casetă pregătită — materialitate neimplementată',boxes['fill'],9)
        started=perf_counter()
        layout_seconds=started-layout_start
        sheet_cameras=cameras
        projected={key:project(f02[0] if sheet=='02' and f02 else objects,sheet_cameras[key],None if trace is None else
                   lambda segment,category,refs,k=key:trace(sheet,k,segment,category,refs),
                   architectural=sheet=='03') for key in keys}
        projection_seconds=perf_counter()-started
        layout_start=perf_counter()
        if sheet=='03':
            # Dimensions: the shared tier module of Export Cote (tier_dimensions), via wf.cote_tiers.
            from wf import cote_views, cote_tiers
            levels=cote_tiers.bodies_by_tier(objects)
            body_box=cote_tiers.model_box(objects)
            plans={key:cote_tiers.Plan(levels,sheet_cameras[key],projected[key][0],body_box) for key in keys}
            reservations={key:plans[key].reserve() for key in keys}
            # Chains that only show the overall at the likely scale need no space around the view.
            view_bounds={key:value[0] for key,value in projected.items()}
            trial=fit_orthogonal(boxes,view_bounds,reservations)
            trial_scale=cote_views.common_scale(fit({key:annotation_slot(trial[key],reservations[key])
                                                      for key in keys},view_bounds))
            for key in keys:
                plans[key].settle(trial_scale*mm,cote_views.cote()['fmt'])
            reservations={key:plans[key].reserve() for key in keys}
            boxes=fit_orthogonal(boxes,view_bounds,reservations)
        bounds_by_view={key:value[0] for key,value in projected.items()}
        if sheet=='02' and f02:
            caption_leading=measure('Caption',caption_pt)
            slots,scale=fit_material_views(boxes['fill'].inset(2),bounds_by_view,caption_leading+1)
        else:
            slots={key:(annotation_slot(boxes[key],reservations.get(key,(13,4,11,10)))
                        if sheet=='03' else boxes[key].inset(2)) for key in keys}
            scale=fit(slots,bounds_by_view) if keys else None
        if sheet=='03':
            scale=cote_views.common_scale(scale)

        if sheet=='01' and catalogs:
            x0,y0,x1,y1=projected['iso'][0]
            if max(x1-x0,y1-y0)*scale < f01.get('min_iso_draw_mm',50):
                raise editorial.CapacityError('D09: izometria proiectată este sub dimensiunea lizibilă configurată.')
        layout_seconds+=perf_counter()-layout_start
        pdf_start=perf_counter()
        draw={}
        for key,(bounds,segments) in projected.items():
            to_page=placement(slots[key],bounds,scale)
            visible_only=sheet=='02' and f02 is not None
            if visible_only:
                from wf.materiality import texture_layer
                slot=slots[key]
                texture_layer(c,f02,sheet_cameras[key],to_page,
                              (slot.x,slot.top,slot.x+slot.width,slot.top+slot.height),py)
            styles=(('hidden_hardware',196/255,.08),('hidden',170/255,.10),
                    ('unproven',.52,.12),('visible',68/255,.15),('silhouette',34/255,.25)) if sheet=='03' else (
                    (False,.60,.13),(True,0,.20))
            style_widths={category:width for category,_,width in styles}
            strongest={}
            for (a,b),main in segments.items():
                category=segments.styles[(a,b)] if sheet=='03' else main
                if category not in style_widths or (visible_only and (a,b) not in segments.visible):
                    continue
                x,y=to_page(a)
                start_point=(x*mm,py(y))
                x,y=to_page(b)
                end_point=(x*mm,py(y))
                segment_key=tuple(sorted((fp_str(start_point),fp_str(end_point))))
                previous=strongest.get(segment_key)
                if previous is None or style_widths[category]>style_widths[previous[0]]:
                    strongest[segment_key]=(category,start_point,end_point)
            for principal,gray,width in styles:
                p=c.beginPath()
                path_segments=0
                c.setStrokeGray(gray)
                c.setLineWidth(width*mm)
                for category,start_point,end_point in strongest.values():
                    if category!=principal:
                        continue
                    p.moveTo(*start_point)
                    p.lineTo(*end_point)
                    path_segments+=1
                    if path_segments==512:
                        c.drawPath(p)
                        p=c.beginPath()
                        path_segments=0
                if path_segments:
                    c.drawPath(p)
            draw[key]={'scale_mm_per_mm':scale,'projected_bounds_mm':bounds,'segments':len(segments),
                       'principal':sum(segments.values()),'secondary':len(segments)-sum(segments.values()),
                       'pdf_segments':len(strongest),'visibility':segments.diagnostic,'slot':asdict(slots[key]),
                       'paper_corners_mm':[to_page((bounds[0],bounds[3])),to_page((bounds[2],bounds[1]))]}
            if sheet=='02' and f02:
                draw[key]['framing_reference']='common F02 scale for both views'
                draw[key]['camera_basis']=sheet_cameras[key]
                label='Vedere izometrică / Materialitate' if key=='iso' else 'Vedere din față / Materialitate'
                _,bottom=draw[key]['paper_corners_mm'][1]
                # Captions sit flush with the right edge of the sheet's drawing area, as on F1 and F3.
                caption=Box(boxes['fill'].x,bottom+1,boxes['fill'].width,caption_leading)
                text(label,caption,caption_leading*.75,caption_pt,right=True,role='medium')
            if sheet=='03':
                region=boxes[key]
                draw[key]['annotations']=cote_tiers.annotate(c,plans[key],to_page,scale,py)
                label=Box(region.x,region.top+region.height-2,region.width,2)
                text(CAPTIONS[key],label,0,caption_pt,right=True,role='medium')
                rule(region)
        cells={}
        if catalogs and sheet=='01':
            batch,size,leading=catalogs
            top=boxes['caption'].top+7
            text('Vedere izometrică / Wireframe',boxes['caption'],4,caption_pt,right=True,role='medium')
            cells=editorial.draw(batch[0],c,font,size,leading,articles,top,py,rule,text,mode,full_visuals,
                                 hardware_fonts=fonts,raster_cache=raster_cache,section_pt=section_pt)
        elif sheet=='01':
            text('Vedere izometrică / Wireframe',boxes['caption'],4,caption_pt,right=True,role='medium')
            for name,label,count in (('materials','MATERIALE',4),('edges','CANTURI',3),('hardware','FERONERIE',6)):
                region=boxes[name]
                rule(region)
                text(label,region,5,9)
                text('Centralizator rezervat — conținut neimplementat',region,11,7.5)
                area=Box(region.x,region.top+12,region.width,region.height-12)
                for i,cell in enumerate(columns(area,count,3),1):
                    cells[f'{name}.{i}']=cell
        elif sheet=='02':
            if native_picture and not f02:
                data,provenance=native_picture
                leading=measure('Caption',caption_pt)
                area=boxes['fill'].inset(2)
                slot=Box(area.x,area.top,area.width,area.height-leading-1)
                f01_bounds=report.get('01',{}).get('projections',{}).get('iso',{}).get('paper_corners_mm')
                px,py0,px1,py1=provenance['content_pixels']
                x0,y0,x1,y1=provenance['crop_pixels']
                rw,rh=x1-x0,y1-y0
                scale_limit=min(slot.width/rw,slot.height/rh)
                if f01_bounds:
                    scale_limit=min(scale_limit,
                        abs(f01_bounds[1][0]-f01_bounds[0][0])/(px1-px),
                        abs(f01_bounds[1][1]-f01_bounds[0][1])/(py1-py0))
                width,height=rw*scale_limit,rh*scale_limit
                image,w,h=editorial.raster_image(data,width,height,False,cache_dir=raster_cache)
                left=max(slot.x,min(slot.x+slot.width-w,slot.x+slot.width/2-(px+px1)*w/(2*rw)))
                top=max(slot.top,min(slot.top+slot.height-h,slot.top+slot.height/2-(py0+py1)*h/(2*rh)))
                c.drawImage(image,left*mm,py(top+h),width=w*mm,height=h*mm)
                caption=Box(boxes['fill'].x,top+h+1,boxes['fill'].width,leading)
                text('Vedere izometrică / Materialitate',caption,leading*.75,caption_pt,right=True,role='medium')
                pixels=image.getSize()
                effective=[pixels[0]*25.4/w,pixels[1]*25.4/h]
                draw['iso']=dict(provenance,printed_mm=[w,h],
                    printed_content_mm=[(px1-px)*w/rw,(py1-py0)*h/rh],f01_envelope_used=bool(f01_bounds),
                    effective_dpi=effective,encoded_pixels=list(pixels),
                    framing_reference='F01 printed envelope' if f01_bounds else 'F02 available sheet area')
                if progress and min(effective)<299:
                    progress(f'F02: {min(effective):.0f} DPI efectivi. Ținta este 300 DPI.')
        if debug:
            c.setStrokeColorRGB(.08,.48,.71)
            c.setLineWidth(.15*mm)
            c.setDash(2,2)
            for box in [*boxes.values(),*slots.values(),*cells.values()]:
                c.rect(box.x*mm,py(box.top+box.height),box.width*mm,box.height*mm,fill=0)
            c.setDash()
        report[sheet]={'boxes':{k:asdict(v) for k,v in boxes.items()},
                       'item_boxes':{k:asdict(v) for k,v in cells.items()},'projections':draw,
                       'projection_seconds':projection_seconds,'layout_seconds':layout_seconds,
                       'pdf_draw_seconds':perf_counter()-pdf_start}
        if sheet=='01' and catalogs:
            report[sheet]['editorial']={key:{'rows':len(rows),
                'columns':max((len(cards) for _,cards in rows),default=0),
                'height_mm':editorial.LAYOUTS[mode]['head']+sum(h for h,_ in rows),
                'font_pt':catalogs[1],'sample_heights_mm':sorted({h for _,cards in rows for _,_,_,h in cards})}
                for key,rows in catalogs[0][0].items()}
        if sheet=='02' and f02:
            report[sheet]['materiality']=f02[2]
            report[sheet]['materiality']['timings']['vector_projection_visibility_s']=projection_seconds
        c.showPage()
        if sheet=='01' and f01_pages>1:
            # Lists that do not fit on F1 continue on extra pages, before F2.
            batch,size,leading=catalogs
            for number,page in enumerate(batch[1:],2):
                if progress:
                    progress(f'F01: pagina de continuare {number} din {f01_pages}')
                pdf_start=perf_counter()
                extra=sheet_boxes('01',measure,pages)
                brand_boxes=draw_brand()
                info=extra['identity']
                identity_line(info,f'Ansamblu Mobilier / {IDENTITY["01"]}')
                cells=editorial.draw(page,c,font,size,leading,articles,iso_top,py,rule,text,mode,full_visuals,
                                     hardware_fonts=fonts,raster_cache=raster_cache,section_pt=section_pt)
                if debug:
                    c.setStrokeColorRGB(.08,.48,.71)
                    c.setLineWidth(.15*mm)
                    c.setDash(2,2)
                    for box in [info,*cells.values()]:
                        c.rect(box.x*mm,py(box.top+box.height),box.width*mm,box.height*mm,fill=0)
                    c.setDash()
                report[f'01.{number}']={'boxes':{'identity':asdict(info),**brand_boxes},
                    'item_boxes':{k:asdict(v) for k,v in cells.items()},'projections':{},
                    'continuation_of':'01','continued_sections':sorted(page.continued),
                    'editorial':{key:{'rows':len(rows),'height_mm':editorial.LAYOUTS[mode]['head']+sum(h for h,_ in rows)}
                                 for key,rows in page.items()},
                    'pdf_draw_seconds':perf_counter()-pdf_start}
                c.showPage()
    output_start=perf_counter()
    if progress:
        progress('Finalizarea documentului PDF')
    try:
        c.save()
    except Exception as error:
        raise RuntimeError(f'Finalizarea documentului PDF: {error}') from error
    report[sheets[-1]]['pdf_save_seconds']=perf_counter()-output_start
    return report
